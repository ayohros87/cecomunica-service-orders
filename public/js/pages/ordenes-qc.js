// @ts-nocheck
/* ========================================
 * ORDENES QC - Control de calidad del taller
 * Checklist de QC (jefe_taller/admin) sobre órdenes en COMPLETADO (EN
 * OFICINA), previo a la entrega. Checklist según tipo_de_servicio
 * (programación vs reparación), aprobación con todos los ítems marcados
 * (OK o N/A) o rechazo con motivo → la orden vuelve a ASIGNADO para que
 * el técnico corrija. El resultado vive en `qc` (último) + `qc_historial`
 * (todas las pasadas, base de métricas por técnico/motivo).
 * `qc_requerido: true` lo estampa completeOrder: órdenes completadas
 * ANTES del despliegue no lo tienen y quedan exentas del candado
 * (corte legacy, mismo patrón que seriales).
 * Modal dinámico (patrón ordenes-visita.js).
 * ======================================== */

(function () {
  const esc = (s) => escapeHtml(String(s ?? ''));

  // Checklists por tipo — espejo del proceso validado con la jefa de
  // taller (correo QC jul-2026). Las keys son estables: alimentan
  // qc.checklist y las métricas; no renombrar sin migrar.
  // `sim_ok` (jefatura de taller, 2026-12-22) va en los dos: un radio PoC
  // puede salir de programación o de reparación con la SIM desconectada o sin
  // datos. Un radio sin SIM lo marca N/A. Agregar un punto obliga a subir el
  // mínimo de qcAprobadoTraeChecklist en firestore.rules (lo exige un test).
  const QC_CHECKLISTS = {
    programacion: [
      { key: 'programacion_verificada', label: 'Programación cargada y verificada en el equipo', corto: 'Programación' },
      { key: 'grupos_ok',               label: 'Grupos correctamente configurados',              corto: 'Grupos' },
      { key: 'gps_ok',                  label: 'GPS funcionando correctamente',                  corto: 'GPS' },
      { key: 'sim_ok',                  label: 'SIM card funciona correctamente',                corto: 'SIM card' },
      { key: 'estado_fisico',           label: 'Estado físico del equipo revisado',              corto: 'Estado físico' },
      { key: 'limpieza',                label: 'Limpieza y presentación (pantalla y exterior)',  corto: 'Limpieza' },
    ],
    reparacion: [
      { key: 'enciende_opera',  label: 'El equipo enciende y opera correctamente',        corto: 'Operación' },
      { key: 'falla_resuelta',  label: 'La falla reportada quedó resuelta',               corto: 'Falla reportada' },
      { key: 'sim_ok',          label: 'SIM card funciona correctamente',                 corto: 'SIM card' },
      { key: 'componentes_ok',  label: 'Componentes físicos completos y en buen estado', corto: 'Componentes' },
      { key: 'limpieza',        label: 'Limpieza del equipo',                             corto: 'Limpieza' },
    ],
  };

  // Motivos de FALLA por punto del checklist (propuesta de control de calidad,
  // Solangel 2026-12-15). Antes cada punto solo aceptaba OK o N/A: lo que
  // fallaba se escribía en observaciones —incluso en órdenes aprobadas— y no se
  // podía contar ni comparar. Ahora cada punto admite "Falla" con un motivo de
  // esta lista, y eso es lo que alimenta el historial por serial y la alerta de
  // falla repetida (domain/historialTaller.js compara punto + motivo). Las keys
  // son estables: agregar motivos está bien; renombrar uno rompe la comparación
  // con las fallas ya guardadas.
  const MOTIVOS_FALLA = {
    programacion_verificada: [
      { key: 'no_carga',   label: 'No carga la programación' },
      { key: 'incorrecta', label: 'Programación incorrecta o desactualizada' },
      { key: 'canales',    label: 'Canales o frecuencias mal configurados' },
    ],
    grupos_ok: [
      { key: 'falta',       label: 'Falta un grupo' },
      { key: 'equivocado',  label: 'Grupo equivocado' },
      { key: 'no_comunica', label: 'No escucha o no transmite en el grupo' },
    ],
    gps_ok: [
      { key: 'no_fija',    label: 'No fija posición' },
      { key: 'incorrecta', label: 'Posición incorrecta' },
      { key: 'no_reporta', label: 'No reporta a la plataforma' },
    ],
    sim_ok: [
      { key: 'desconectada', label: 'Desconectada' },
      { key: 'sin_datos',    label: 'Sin datos' },
    ],
    estado_fisico: [
      { key: 'carcasa',  label: 'Carcasa rota o rajada' },
      { key: 'pantalla', label: 'Pantalla dañada' },
      { key: 'teclado',  label: 'Teclado o botones' },
      { key: 'antena',   label: 'Antena dañada' },
    ],
    limpieza: [
      { key: 'sucio',    label: 'Sucio' },
      { key: 'residuos', label: 'Etiquetas o residuos' },
    ],
    enciende_opera: [
      { key: 'no_enciende',  label: 'No enciende' },
      { key: 'se_apaga',     label: 'Se apaga o reinicia' },
      { key: 'no_transmite', label: 'No transmite' },
      { key: 'no_recibe',    label: 'No recibe o sin audio' },
      { key: 'bateria',      label: 'Batería o carga' },
    ],
    falla_resuelta: [
      { key: 'persiste',   label: 'La falla reportada persiste' },
      { key: 'no_replica', label: 'No se pudo replicar la falla' },
      { key: 'nueva',      label: 'Apareció otra falla' },
    ],
    componentes_ok: [
      { key: 'falta_accesorio', label: 'Falta clip o accesorio' },
      { key: 'pieza_segunda',   label: 'Pieza de segunda o no original' },
      { key: 'antena',          label: 'Antena' },
      { key: 'bateria',         label: 'Batería' },
    ],
  };
  const MOTIVO_OTRO = { key: 'otro', label: 'Otro (escribir)' };
  const motivosFallaDe = (itemKey) => [...(MOTIVOS_FALLA[itemKey] || []), MOTIVO_OTRO];

  // Una falla tal como se guarda (por_equipo[].fallas y el historial):
  // { punto, punto_label, motivo, motivo_label, texto, label }.
  // `label` ya viene armado ("GPS: no fija posición") para que el historial y el
  // correo no necesiten este catálogo.
  function _fallaDoc(item, sel) {
    const m = motivosFallaDe(item.key).find(x => x.key === sel.motivo) || null;
    const texto = String(sel.texto || '').trim();
    const motivoLabel = sel.motivo === 'otro' ? texto : (m ? m.label : '');
    const corto = item.corto || item.label;
    return {
      punto: item.key, punto_label: corto,
      motivo: sel.motivo || '', motivo_label: motivoLabel,
      texto: sel.motivo === 'otro' ? texto : '',
      label: motivoLabel ? `${corto}: ${motivoLabel.charAt(0).toLowerCase()}${motivoLabel.slice(1)}` : corto,
    };
  }

  // Fallas marcadas en el estado de UN equipo (puntos en 'falla').
  function fallasDeEstado(st, items) {
    return items
      .filter(it => st.checklist[it.key] === 'falla')
      .map(it => _fallaDoc(it, (st.fallas || {})[it.key] || {}));
  }

  // ¿Qué le falta a un equipo para quedar resuelto? '' = listo. Puro (lo
  // ejercita functions/test/qcFallas.test.js).
  //   · aprobado: todos los puntos marcados; si alguno es Falla, el radio sale
  //     igual pero con la condición escrita (queda pegada al serial). Así una
  //     falla menor —pantalla de segunda por falta de piezas— queda registrada
  //     en vez de ir a observaciones.
  //   · denegado y descartado: al menos un punto en Falla (propuesta: "Denegado
  //     y Descartado exigen al menos una Falla"). La nota pasa a ser opcional:
  //     la falla con su motivo es el porqué.
  //   · descartado: además destino y causa, y un radio de Cecomunica no se
  //     "devuelve sin reparar".
  function faltaEquipo(st, items, { propio = false } = {}) {
    if (!st || !st.resultado) return 'Elige el resultado.';
    const enFalla = items.filter(it => st.checklist[it.key] === 'falla');
    for (const it of enFalla) {
      const sel = (st.fallas || {})[it.key] || {};
      if (!sel.motivo) return `Elige qué falló en «${it.corto || it.label}».`;
      if (sel.motivo === 'otro' && !String(sel.texto || '').trim()) return `Escribe qué falló en «${it.corto || it.label}».`;
    }
    if (st.resultado === 'aprobado') {
      const marcados = items.every(it => ['ok', 'na', 'falla'].includes(st.checklist[it.key]));
      if (!marcados) return 'Marca todos los puntos (OK, Falla o N/A).';
      if (enFalla.length && !(st.conCondicion && String(st.condicion || '').trim())) {
        return 'Sale con una falla: escribe la condición con que se entrega.';
      }
      if (st.conCondicion && !String(st.condicion || '').trim()) return 'Escribe cuál es la condición.';
      return '';
    }
    if (!enFalla.length) return 'Marca en «Falla» el punto que no pasó.';
    if (st.resultado === 'descartado') {
      if (st.destino === 'cliente' && propio) return 'El radio es de Cecomunica: se queda para su baja.';
      if (!st.destino) return 'Indica dónde queda el radio.';
      if (!st.causa) return 'Indica la causa del descarte.';
    }
    return '';
  }

  // Datos técnicos opcionales por equipo (mejora 5 de la propuesta). Se
  // guardan solo los que se llenaron.
  const DATOS_TECNICOS = [
    { key: 'firmware',    label: 'Firmware',               tipo: 'texto', ph: 'Ej.: V5.6.15' },
    { key: 'perfil',      label: 'Perfil de programación', tipo: 'texto', ph: 'Ej.: Seprosa Q4' },
    { key: 'sim',         label: 'SIM',                    tipo: 'texto', ph: 'Número o ICCID' },
    { key: 'bateria',     label: 'Batería',                tipo: 'opcion', opciones: ['Buena', 'Regular', 'Reemplazar'] },
    { key: 'llamada',     label: 'Llamada de prueba',      tipo: 'opcion', opciones: ['Hecha', 'No hecha'] },
    { key: 'accesorios',  label: 'Accesorios',             tipo: 'texto', ph: 'Ej.: clip, antena, cargador' },
  ];

  // Categorías de motivo de rechazo — chips de un tap; alimentan las
  // métricas de rechazo por motivo (fase 2).
  // VOCABULARIO (2026-12-11): en pantalla y en el correo esto se llama
  // «devolver para corregir», no «rechazar». La jefatura de taller evitaba
  // usarlo (7 devoluciones en 230 revisiones, y problemas anotados en
  // observaciones de órdenes aprobadas): «rechazado» se lee como una
  // acusación al técnico. Los datos NO cambian: qc.resultado sigue siendo
  // 'rechazado', el log QC_RECHAZADO y las reglas igual.
  const MOTIVOS_RECHAZO = [
    { key: 'programacion', label: 'Programación' },
    { key: 'grupos',       label: 'Grupos' },
    { key: 'gps',          label: 'GPS' },
    { key: 'falla',        label: 'Falla no resuelta' },
    { key: 'fisico',       label: 'Físico / componentes' },
    { key: 'limpieza',     label: 'Limpieza' },
    { key: 'otro',         label: 'Otro' },
  ];

  // Suplencia: además de admin/jefe_taller, los emails habilitados en
  // empresa/config.qc_revisores_extra pueden firmar QC (mismo patrón que
  // seriales_editores_extra). Sin esto la cola de entregas se detiene
  // cuando la jefa de taller no está — hoy firma el 100% de los QC.
  // Se precarga una vez porque puedeHacerQc() se llama desde el render
  // síncrono de botones; falla cerrado si la config no se puede leer.
  let _revisoresExtra = null;
  async function precargarRevisoresExtra() {
    if (_revisoresExtra) return _revisoresExtra;
    let lista = [];
    try {
      if (typeof EmpresaService !== 'undefined') {
        const cfg = await EmpresaService.getConfig();
        lista = Array.isArray(cfg.qc_revisores_extra) ? cfg.qc_revisores_extra : [];
      }
    } catch (e) { console.warn('[OrdenesQC] no se pudo leer qc_revisores_extra:', e); }
    _revisoresExtra = new Set(lista.map(e => String(e).toLowerCase()));
    return _revisoresExtra;
  }

  // Tipo de checklist según tipo_de_servicio (misma normalización que
  // tipoChip en ordenes-state.js). Mantenimiento y tipos sin clasificar
  // usan el checklist de reparación (cubre lo esencial: opera + físico).
  function qcTipoDe(orden) {
    const t = String(orden?.tipo_de_servicio || '').toUpperCase()
      .normalize('NFD').replace(/[̀-ͯ]/g, '');
    return t.includes('PROGRAM') ? 'programacion' : 'reparacion';
  }

  // El estado del QC (aprobado / caducado / pendiente) vive en
  // PendientesDomain (js/domain/pendientes.js), espejo del módulo del
  // servidor con test de sincronía. Estas funciones eran una de las CUATRO
  // copias del mismo criterio — y la caducidad por sustitución de serial
  // había nacido solo en esta, invisible para el cron y las señales. Ahora
  // solo delegan; el porqué de cada regla está documentado en el dominio.
  function qcRequerido(orden) {
    return orden?.qc_requerido === true;
  }
  function qcAprobado(orden) {
    return PendientesDomain.qcAprobado(orden);
  }
  function qcCaducado(orden) {
    return PendientesDomain.qcCaducado(orden);
  }
  function qcPendiente(orden) {
    return PendientesDomain.qcPendiente(orden);
  }
  function puedeHacerQc(rol) {
    if (rol === ROLES.ADMIN || rol === ROLES.JEFE_TALLER) return true;
    const email = String(firebase.auth().currentUser?.email || '').toLowerCase();
    return !!email && !!_revisoresExtra && _revisoresExtra.has(email);
  }

  // Correo de rechazo al técnico asignado — best-effort: si falla (sin
  // email, sin permisos, red) el rechazo ya quedó guardado y el técnico
  // igual lo ve en su cola (botón "Corregir N" / "Devuelta por QC" en ASIGNADO).
  async function _notificarRechazo(ordenId, orden, { motivos, observaciones, equipos }) {
    try {
      if (!orden.tecnico_uid || typeof MailService === 'undefined') return;
      const uDoc = await firebase.firestore().collection('usuarios').doc(orden.tecnico_uid).get();
      const email = uDoc.exists ? (uDoc.data().email || '') : '';
      if (!email) return;

      const motivosLbl = (motivos || [])
        .map(k => (MOTIVOS_RECHAZO.find(m => m.key === k) || { label: k }).label)
        .join(', ');

      // Qué radio hay que corregir, y por qué. Antes el correo decía "QC
      // rechazado" para toda la orden: con 10 equipos el técnico no sabía cuál
      // revisar y tenía que abrirlos uno a uno.
      const pe = equipos?.por_equipo || null;
      const denegados = pe ? Object.values(pe).filter(d => d.resultado === 'denegado') : [];
      const descartados = pe ? Object.values(pe).filter(d => d.resultado === 'descartado') : [];
      const listaHtml = (arr, titulo, color) => arr.length ? `
        <p style="margin-bottom:4px;"><strong style="color:${color};">${titulo}</strong></p>
        <ul style="margin-top:0;">${arr.map(d => `
          <li><strong>${escapeHtml(d.serial || '(sin serial)')}</strong>${d.modelo ? ' · ' + escapeHtml(d.modelo) : ''}
          ${(d.fallas || []).length ? ' — ' + escapeHtml(d.fallas.map(f => f.label).join(', ')) : ''}
          ${d.nota ? ' — ' + escapeHtml(d.nota) : ''}</li>`).join('')}</ul>` : '';

      await MailService.enqueue({
        to: email,
        subject: `Orden ${ordenId} devuelta para corregir — control de calidad`,
        preheader: denegados.length
          ? `${denegados.length} equipo(s) por corregir en la orden ${ordenId}`
          : `La orden ${ordenId} volvió a tu cola por control de calidad`,
        bodyContent: `
          <p>Hola ${escapeHtml(orden.tecnico_asignado || '')},</p>
          <p>Control de calidad <strong>devolvió para corregir</strong> la orden
          <strong>${escapeHtml(ordenId)}</strong>: ya está de nuevo en tu cola (ASIGNADO).</p>
          ${listaHtml(denegados, 'Equipos por corregir:', '#991B1B')}
          ${listaHtml(descartados, 'Equipos descartados (no los trabajes, ya salieron de circulación):', '#991B1B')}
          ${motivosLbl ? `<p><strong>Motivo:</strong> ${escapeHtml(motivosLbl)}</p>` : ''}
          ${observaciones ? `<p><strong>Observaciones:</strong> ${escapeHtml(observaciones)}</p>` : ''}
          <p>Cuando corrijas, marca la orden como completada para que pase de nuevo por QC.</p>`,
        ctaUrl: `${window.location.origin}/ordenes/index.html`,
        ctaLabel: 'Ver mis órdenes'
      });
    } catch (e) {
      console.warn('[OrdenesQC] correo de rechazo no enviado:', e);
    }
  }

  function _itemRowHtml(item, valor, eqKey = '') {
    // valor: 'ok' | 'falla' | 'na' | '' — chips mutuamente excluyentes por ítem.
    // eqKey: clave del equipo al que pertenece la fila (vacío = checklist de
    // orden, el camino legacy para órdenes sin equipos: ahí no hay "Falla",
    // porque no hay a qué radio pegarla).
    const conFalla = !!eqKey;
    const motivos = conFalla ? motivosFallaDe(item.key) : [];
    return `
      <div class="qc-item-row" data-key="${esc(item.key)}" data-eq="${esc(eqKey)}"
           style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid var(--line,#eee);">
        <span style="flex:1 1 auto;">${esc(item.label)}</span>
        <div style="display:flex;gap:6px;flex:0 0 auto;">
          <button type="button" class="btn ${valor === 'ok' ? 'btn-primary' : 'btn-secondary'} qc-chip" data-valor="ok"
                  style="padding:6px 14px;">OK</button>
          ${conFalla ? `<button type="button" class="btn btn-secondary qc-chip" data-valor="falla"
                  title="Este punto no pasa: elige qué falló">Falla</button>` : ''}
          <button type="button" class="btn ${valor === 'na' ? 'btn-primary' : 'btn-secondary'} qc-chip" data-valor="na"
                  style="padding:6px 10px;" title="No aplica a este equipo">N/A</button>
        </div>
        ${conFalla ? `
        <div class="qc-falla-wrap">
          <select class="form-input qc-falla-motivo">
            <option value="">¿Qué falló?</option>
            ${motivos.map(m => `<option value="${esc(m.key)}">${esc(m.label)}</option>`).join('')}
          </select>
          <input type="text" class="form-input qc-falla-texto" hidden placeholder="Escribe qué falló">
        </div>` : ''}
      </div>`;
  }

  // Clave estable de un equipo dentro de la orden. `id` es un UUID que ponen
  // los tres puntos de alta (agregar-equipo, nuevo-batch, nueva-orden), pero
  // las órdenes viejas traen equipos sin él: para esas se cae al índice, que
  // es estable dentro de UNA pasada de QC (que es lo único que hace falta —
  // el registro guarda además el serial).
  function _eqKey(eq, i) {
    return String(eq?.id || `idx_${i}`);
  }

  // Los tres desenlaces posibles de un equipo. Son excluyentes a propósito:
  // "descartado" no es "denegado con una nota", es una salida distinta (el
  // radio no vuelve al técnico, se da por perdido y entra al registro de
  // descartados que consulta bodega).
  const RESULTADOS_EQUIPO = [
    { key: 'aprobado',   label: 'Aprobado',   clase: 'btn-primary',
      title: 'El equipo pasa el control y puede entregarse' },
    { key: 'denegado',   label: 'Denegado',   clase: 'btn-danger',
      title: 'No pasa: la orden vuelve al técnico para corregir este equipo' },
    { key: 'descartado', label: 'Descartado', clase: 'btn-danger',
      title: 'El equipo no tiene arreglo. Queda registrado por serial y se alertará si alguien lo vuelve a ingresar' },
  ];

  // Destino y causa de un descartado (petición Solangel 2026-10-08). El
  // destino decide si el radio sale en lo que firma el cliente y adónde va en
  // el inventario al entregar (ver domain/descarteEntrega.js); la causa es la
  // misma distinción garantía/daño del reemplazo. Las dos son obligatorias.
  const DESTINOS_DESCARTE = [
    { key: 'cecomunica', label: 'Se queda en Cecomunica',
      title: 'No sale en la entrega: el cliente no firma por él y al entregar la orden queda en cuarentena para su baja' },
    { key: 'cliente', label: 'Se devuelve sin reparar',
      title: 'Radio propio que el cliente no quiere reparar: sale en la entrega marcado "se devuelve sin reparar"' },
  ];
  const CAUSAS_DESCARTE = [
    { key: 'garantia', label: 'Falla (garantía)', title: 'Falla del equipo por uso normal o defecto' },
    { key: 'dano_cliente', label: 'Daño del cliente', title: 'Golpe, líquido, carcasa o pantalla rota, sellos violados' },
  ];

  function _descarteOpcionesHtml() {
    const grupo = (campo, titulo, opciones) => `
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:6px;">
        <span style="font-size:var(--fs-caption);font-weight:600;min-width:90px;">${titulo}</span>
        ${opciones.map(o => `
          <button type="button" class="btn btn-secondary qc-eq-opcion" data-campo="${campo}" data-valor="${o.key}"
                  title="${esc(o.title)}" style="padding:4px 10px;font-size:var(--fs-caption);">${o.label}</button>`).join('')}
      </div>`;
    return `
        <div class="qc-eq-descarte-wrap" style="display:none;margin-top:4px;">
          ${grupo('destino', '¿Dónde queda?', DESTINOS_DESCARTE)}
          ${grupo('causa', 'Causa:', CAUSAS_DESCARTE)}
          <div class="qc-eq-descarte-info muted" style="font-size:var(--fs-caption);margin-top:6px;"></div>
        </div>`;
  }

  // Tarjeta de un equipo: contexto (serial, modelo, intervención del técnico),
  // su checklist propio y su desenlace. Antes esto era UNA sola lista para toda
  // la orden: con 10 radios, la firma decía "aprobado" sin poder decir qué se
  // revisó en cada uno.
  function _equipoCardHtml(eq, key, items, idx, condReg = null) {
    const serial = String(eq.numero_de_serie || eq.serial || '').trim();
    const t = (eq.trabajo_tecnico || '').trim();
    const nd = eq.intervencion_no_disponible;
    const detalle = nd
      ? `<span style="color:#92400E;">no disponible${eq.motivo_no_disponible ? ': ' + esc(eq.motivo_no_disponible) : ''}</span>`
      : (t ? esc(t.length > 160 ? t.slice(0, 160) + '…' : t)
           : '<span style="color:#B91C1C;font-weight:600;">SIN intervención registrada</span>');

    // Condición particular (petición Solangel 2026-09-04). Dos cosas distintas:
    //   · la YA registrada por serial (condReg) — se muestra resaltada y se
    //     puede levantar si en esta orden se resolvió;
    //   · la que el técnico marcó en ESTA orden (eq.condicion_especial) — viene
    //     pre-marcada para que quien firma la confirme; al firmar "aprobado"
    //     queda registrada por serial.
    const marcada = !!(eq.condicion_especial && String(eq.condicion_texto || '').trim());
    const bannerReg = condReg ? `
        <div class="qc-eq-cond-reg" style="margin:4px 0 6px;font-size:var(--fs-caption);background:#FFFBEB;border:1px solid #FCD34D;color:#92400E;border-radius:6px;padding:6px 8px;line-height:1.45;">
          ⚠ <b>Condición registrada:</b> ${esc(condReg.condicion || '')}
          <span style="opacity:.8;"> · ${esc([condReg.por_email, condReg.orden_id ? 'orden ' + condReg.orden_id : ''].filter(Boolean).join(' · '))}</span>
          <label style="display:flex;align-items:center;gap:6px;margin-top:5px;cursor:pointer;">
            <input type="checkbox" class="qc-eq-cond-levantar"> Se resolvió en esta orden — levantar la condición al firmar
          </label>
        </div>` : '';
    const condBlock = `
        <div class="qc-eq-cond-wrap" style="margin-top:8px;">
          <label style="display:flex;align-items:center;gap:6px;font-size:var(--fs-dense);cursor:pointer;color:#92400E;">
            <input type="checkbox" class="qc-eq-cond-chk" ${marcada ? 'checked' : ''}>
            <span>Funciona, pero con una condición particular${marcada ? ' <span class="muted">(la marcó el técnico)</span>' : ''}</span>
          </label>
          <input type="text" class="form-input qc-eq-cond-txt" style="font-size:var(--fs-body-s);margin-top:4px;${marcada ? '' : 'display:none;'}"
                 value="${esc(marcada ? eq.condicion_texto : '')}"
                 placeholder="Cuál (obligatorio) — queda pegada al serial y avisa en bodega, taller y contratos">
        </div>`;

    return `
      <div class="qc-equipo-card" data-eq="${esc(key)}"
           style="border:1px solid var(--line,#E5E7EB);border-radius:10px;padding:10px 12px;margin-bottom:10px;">
        <div style="display:flex;align-items:baseline;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <div style="font-size:var(--fs-body-s);">
            <span class="muted">#${idx + 1}</span>
            <span style="font-family:var(--font-mono,monospace);font-weight:700;color:var(--accent,#0091D7);">${esc(serial || '(sin serial)')}</span>
            ${eq.modelo ? `<span class="muted"> · ${esc(eq.modelo)}</span>` : ''}
          </div>
          <button type="button" class="btn btn-secondary btn-sm qc-eq-todo-ok" style="padding:4px 10px;font-size:var(--fs-caption);"
                  title="Marca todos los puntos de ESTE equipo como OK y lo deja aprobado">Todo OK</button>
        </div>
        <div style="font-size:var(--fs-caption);line-height:1.45;margin:4px 0 6px;">${detalle}</div>
        <div class="qc-eq-reingreso-slot"></div>
        ${bannerReg}

        <div class="qc-eq-checklist">
          ${items.map(it => _itemRowHtml(it, '', key)).join('')}
        </div>

        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:8px;">
          <span style="font-size:var(--fs-caption);font-weight:600;">Resultado:</span>
          ${RESULTADOS_EQUIPO.map(r => `
            <button type="button" class="btn btn-secondary qc-eq-resultado" data-resultado="${r.key}"
                    title="${esc(r.title)}" style="padding:5px 12px;font-size:var(--fs-dense);">${r.label}</button>`).join('')}
        </div>

        <div class="qc-eq-nota-wrap" style="display:none;margin-top:8px;">
          <input type="text" class="form-input qc-eq-nota" style="font-size:var(--fs-body-s);"
                 placeholder="Nota para el técnico (opcional)">
        </div>
        ${_descarteOpcionesHtml()}
        ${condBlock}
        <div class="qc-eq-falta" hidden></div>
        <details class="qc-eq-datos">
          <summary>Datos técnicos (opcional)</summary>
          <div class="qc-datos-grid">
            ${DATOS_TECNICOS.map(d => `
              <label>
                <span class="muted">${esc(d.label)}</span>
                ${d.tipo === 'opcion'
                  ? `<select class="form-input qc-dato" data-campo="${d.key}">
                       <option value="">—</option>${d.opciones.map(o => `<option>${esc(o)}</option>`).join('')}
                     </select>`
                  : `<input type="text" class="form-input qc-dato" data-campo="${d.key}" placeholder="${esc(d.ph || '')}">`}
              </label>`).join('')}
          </div>
        </details>
      </div>`;
  }

  // Checklist de ORDEN derivado del de cada equipo. No es decorativo: la regla
  // qcAprobadoTraeChecklist() de firestore.rules cuenta las claves de
  // qc.checklist (≥5 programación, ≥4 reparación) y progreso-tecnicos.js lee
  // ese mismo mapa plano. Mantenerlo evita migrar reglas y tablero a la vez.
  // Criterio: 'na' solo si TODOS los equipos que marcaron ese punto lo pusieron
  // N/A; en cualquier otro caso 'ok'. El detalle fiel vive en qc.por_equipo —
  // este mapa es el resumen, no la fuente de verdad.
  function _rollupChecklist(items, porEquipo, eqs) {
    const out = {};
    items.forEach(it => {
      const vals = eqs.map(({ key }) => porEquipo[key]?.checklist?.[it.key]).filter(Boolean);
      // 'falla' manda: si un solo radio falló ese punto, el resumen no puede
      // decir OK. La regla de Firestore cuenta claves, no valores.
      out[it.key] = vals.includes('falla') ? 'falla'
        : ((!vals.length || vals.every(v => v === 'na')) ? 'na' : 'ok');
    });
    return out;
  }

  // Escribe en el registro de descartados los equipos marcados como tales.
  // A diferencia del correo de rechazo, esto NO es best-effort silencioso: si
  // falla, bodega no recibe la alerta y el radio vuelve a circular. Devuelve
  // los seriales que no se pudieron registrar para avisarlo en pantalla.
  async function _registrarDescartes(ordenId, orden, porEquipoDoc) {
    if (typeof EquiposDescartadosService === 'undefined') return [];
    const fallos = [];
    for (const d of Object.values(porEquipoDoc || {})) {
      if (d.resultado !== 'descartado') continue;
      try {
        await EquiposDescartadosService.registrar({
          serial: d.serial,
          modelo: d.modelo,
          orden_id: ordenId,
          equipo_id: d.equipo_id,
          cliente: orden.cliente_nombre || orden.cliente || orden.nombre_cliente || '',
          // Sin nota escrita, el motivo del registro son las fallas marcadas.
          motivo: d.nota || (d.fallas || []).map(f => f.label).join(', '),
          checklist: d.checklist,
          destino: d.destino,
          causa: d.causa,
        });
        // El chip del campo de serial cachea 60 s: sin esto, quien teclee el
        // serial en el minuto siguiente no vería la alerta recién creada.
        if (window.SerialField) SerialField.invalidar(d.serial);
      } catch (e) {
        console.error('[OrdenesQC] no se registró el descarte de', d.serial, e);
        fallos.push(d.serial || '(sin serial)');
      }
    }
    return fallos;
  }

  // Escribe en el registro por serial las condiciones particulares de los
  // equipos APROBADOS (y levanta las que se marcaron como resueltas). Mismo
  // fail-soft que los descartes: devuelve los seriales que no se pudieron
  // registrar para avisarlo en pantalla.
  async function _registrarCondiciones(ordenId, orden, porEquipoDoc) {
    if (typeof EquiposCondicionesService === 'undefined') return [];
    const fallos = [];
    for (const d of Object.values(porEquipoDoc || {})) {
      if (d.resultado !== 'aprobado' || !d.serial) continue;
      if (!d.condicion && !d.levantar_condicion) continue;
      try {
        if (d.condicion) {
          await EquiposCondicionesService.registrar({
            serial: d.serial,
            condicion: d.condicion,
            modelo: d.modelo,
            orden_id: ordenId,
            equipo_id: d.equipo_id,
            cliente: orden.cliente_nombre || orden.cliente || orden.nombre_cliente || '',
            origen: 'qc',
          });
        } else {
          await EquiposCondicionesService.levantar(d.serial, `Resuelta en la orden ${ordenId} (control de calidad)`);
        }
        if (window.SerialField) SerialField.invalidar(d.serial);
      } catch (e) {
        console.error('[OrdenesQC] no se registró la condición de', d.serial, e);
        fallos.push(d.serial);
      }
    }
    return fallos;
  }

  // "Se queda en Cecomunica · Daño del cliente". Un descarte anterior al
  // 2026-10-08 no trae destino: se lee como "se queda" (el caso normal).
  function _descarteEtiqueta(d) {
    const dest = DESTINOS_DESCARTE.find(x => x.key === (d.destino || 'cecomunica'));
    const causa = CAUSAS_DESCARTE.find(x => x.key === d.causa);
    return [dest ? dest.label : '', causa ? causa.label : ''].filter(Boolean).join(' · ');
  }

  // Resumen por equipo de una pasada ya firmada (modo consulta).
  function _porEquipoResumenHtml(qc) {
    const pe = qc?.por_equipo;
    if (!pe || !Object.keys(pe).length) return '';
    const items = QC_CHECKLISTS[qc.tipo === 'programacion' ? 'programacion' : 'reparacion'];
    const ICONO = { aprobado: '✅', denegado: '❌', descartado: '⛔' };
    const filas = Object.values(pe).map(d => {
      const marcas = items.map(it => {
        const v = (d.checklist || {})[it.key];
        return `<span title="${esc(it.label)}">${v === 'ok' ? '✅' : (v === 'falla' ? '⚠️' : (v === 'na' ? '·' : '—'))}</span>`;
      }).join(' ');
      return `<div style="padding:6px 0;border-bottom:1px solid var(--line,#eee);font-size:var(--fs-dense);">
          <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <span>
              <span style="font-family:var(--font-mono,monospace);font-weight:700;">${esc(d.serial || '(sin serial)')}</span>
              ${d.modelo ? `<span class="muted"> · ${esc(d.modelo)}</span>` : ''}
            </span>
            <span><span style="letter-spacing:2px;">${marcas}</span>
              &nbsp;<b>${ICONO[d.resultado] || ''} ${esc(d.resultado || '')}</b></span>
          </div>
          ${(d.fallas || []).length ? `<div class="qc-falla-txt">Falla: ${esc(d.fallas.map(f => f.label).join(', '))}</div>` : ''}
          ${d.nota ? `<div class="muted" style="color:#991B1B;">${esc(d.nota)}</div>` : ''}
          ${d.datos_tecnicos && Object.keys(d.datos_tecnicos).length ? `<div class="muted">${esc(DATOS_TECNICOS
            .filter(x => d.datos_tecnicos[x.key]).map(x => `${x.label}: ${d.datos_tecnicos[x.key]}`).join(' · '))}</div>` : ''}
          ${d.resultado === 'descartado' ? `<div class="muted" style="color:#991B1B;">${esc(_descarteEtiqueta(d))}</div>` : ''}
          ${d.condicion ? `<div class="muted" style="color:#92400E;">⚠ Con condición: ${esc(d.condicion)}</div>` : ''}
          ${d.levantar_condicion ? '<div class="muted" style="color:#065F46;">✓ Condición levantada en esta orden</div>' : ''}
        </div>`;
    }).join('');
    return `
      <div style="margin-bottom:10px;">
        <div style="font-weight:600;font-size:var(--fs-body-s);margin-bottom:4px;">Revisión por equipo (${Object.keys(pe).length})</div>
        <div style="border:1px solid var(--line,#eee);border-radius:8px;padding:6px 10px;">${filas}</div>
        <div class="muted" style="font-size:var(--fs-caption);margin-top:4px;">
          Orden de los puntos: ${items.map(it => esc(it.label)).join(' · ')}
        </div>
      </div>`;
  }

  function _resumenQcHtml(qc) {
    const tipo = qc.tipo === 'programacion' ? 'programacion' : 'reparacion';
    const items = QC_CHECKLISTS[tipo];
    const filas = items.map(it => {
      const v = (qc.checklist || {})[it.key];
      const chip = v === 'na'
        ? '<span class="muted">N/A</span>'
        : (v === 'ok' ? '✅' : '—');
      return `<div style="display:flex;justify-content:space-between;gap:8px;padding:4px 0;">
                <span>${esc(it.label)}</span><span>${chip}</span>
              </div>`;
    }).join('');
    const fecha = qc.fecha?.toDate ? formatFechaHora(qc.fecha) : (qc.fecha_iso ? formatFechaHora(qc.fecha_iso) : '');
    const motivosLbl = (qc.motivos || [])
      .map(k => (MOTIVOS_RECHAZO.find(m => m.key === k) || { label: k }).label)
      .join(', ');
    // Qué unidades cubrió la firma — el checklist es por orden, así que sin
    // esta lista una aprobación sobre 10 radios no dice cuáles se revisaron.
    const seriales = Array.isArray(qc.seriales) ? qc.seriales : [];
    // Con revisión por equipo, el detalle por radio ES el resumen; el checklist
    // plano de abajo queda como derivado y sobra en pantalla.
    const detallePorEquipo = _porEquipoResumenHtml(qc);
    if (detallePorEquipo) {
      return `
      ${detallePorEquipo}
      ${motivosLbl ? `<div style="margin-bottom:8px;color:#991b1b;"><b>Motivo de la devolución:</b> ${esc(motivosLbl)}</div>` : ''}
      ${qc.observaciones ? `<div class="muted" style="margin-bottom:8px;"><b>Observaciones:</b> ${esc(qc.observaciones)}</div>` : ''}
      <div class="muted" style="font-size:var(--fs-caption);">Revisado por ${esc(qc.por_email || '')}${qc.autoverificado ? ' <b>(autoverificado)</b>' : ''}${fecha ? ` · ${esc(fecha)}` : ''}</div>`;
    }
    return `
      <div style="border:1px solid var(--line,#eee);border-radius:8px;padding:10px 12px;margin-bottom:10px;">
        ${filas}
      </div>
      ${motivosLbl ? `<div style="margin-bottom:8px;color:#991b1b;"><b>Motivo de la devolución:</b> ${esc(motivosLbl)}</div>` : ''}
      ${qc.observaciones ? `<div class="muted" style="margin-bottom:8px;"><b>Observaciones:</b> ${esc(qc.observaciones)}</div>` : ''}
      ${seriales.length ? `<div class="muted" style="margin-bottom:8px;font-size:var(--fs-caption);">
        <b>Equipos cubiertos (${seriales.length}):</b> ${esc(seriales.join(', '))}</div>` : ''}
      <div class="muted" style="font-size:var(--fs-caption);">Revisado por ${esc(qc.por_email || '')}${qc.autoverificado ? ' <b>(autoverificado)</b>' : ''}${fecha ? ` · ${esc(fecha)}` : ''}</div>`;
  }

  // Pasadas anteriores. El resumen de arriba solo pinta `qc` (la última), así
  // que sobre una orden rechazada y luego aprobada el rechazo desaparecía de
  // la vista aunque siguiera en qc_historial.
  function _historialHtml(orden) {
    const hist = Array.isArray(orden?.qc_historial) ? orden.qc_historial : [];
    if (hist.length < 2) return '';
    const filas = hist.slice().reverse().map(h => {
      const f = h.fecha_iso ? formatFechaHora(h.fecha_iso) : '';
      const motivos = (h.motivos || [])
        .map(k => (MOTIVOS_RECHAZO.find(m => m.key === k) || { label: k }).label)
        .join(', ');
      return `<div style="padding:6px 0;border-bottom:1px solid var(--line,#eee);font-size:var(--fs-caption);">
          <b>${h.resultado === 'aprobado' ? '✅ Aprobado' : '↩️ Devuelta para corregir'}</b>
          <span class="muted"> · ${esc(f)} · ${esc(h.por_email || '')}${h.autoverificado ? ' (autoverificado)' : ''}</span>
          ${(h.fallas_equipos || []).length ? `<div class="qc-falla-txt">${esc(h.fallas_equipos
            .map(fe => `${fe.serial}: ${(fe.fallas || []).map(x => x.label).join(', ')}`).join(' · '))}</div>` : ''}
          ${motivos ? `<div style="color:#991b1b;">${esc(motivos)}</div>` : ''}
          ${h.observaciones ? `<div class="muted">${esc(h.observaciones)}</div>` : ''}
        </div>`;
    }).join('');
    return `
      <details style="margin-top:10px;">
        <summary style="cursor:pointer;font-weight:600;">Historial de QC (${hist.length} pasadas)</summary>
        <div style="margin-top:6px;">${filas}</div>
      </details>`;
  }

  async function abrir(ordenId, { forzarEdicion = false } = {}) {
    let orden;
    try {
      await precargarRevisoresExtra();
      orden = await OrdenesService.getOrder(ordenId);
    } catch (e) {
      console.error('[OrdenesQC.abrir]', e);
      Toast.show('Error cargando la orden', 'bad');
      return;
    }
    if (!orden) { Toast.show('Orden no encontrada', 'bad'); return; }

    const rol = APP.state.userRole || '';
    const estado = String(orden.estado_reparacion || '').toUpperCase();
    // Solo se ejecuta QC sobre COMPLETADO y con rol autorizado; en cualquier
    // otro caso el modal es de consulta (muestra el último resultado).
    // Con una aprobación VIGENTE el modal también abre en consulta —el botón
    // dice "Ver QC"— y repetirla es un acto explícito ("Repetir QC"), no un
    // checklist en blanco que aparece sin pedirlo.
    const puedeEjecutar = puedeHacerQc(rol) && estado === 'COMPLETADO (EN OFICINA)';
    const soloLectura = !puedeEjecutar || (qcAprobado(orden) && !forzarEdicion);

    const tipo = qcTipoDe(orden);
    const items = QC_CHECKLISTS[tipo];
    const qcPrev = orden.qc || null;
    const rechazoPrevio = qcPrev && qcPrev.resultado === 'rechazado';
    const caducado = qcCaducado(orden);
    const equiposAhora = Array.isArray(orden.equipos) ? orden.equipos.length : 0;

    // Los equipos a revisar, uno por uno. `eliminado` es borrado lógico: no se
    // revisa lo que ya no sale de taller. Si la orden no tiene equipos (o son
    // todos eliminados) se cae al checklist plano de siempre — hay órdenes así
    // y dejarlas sin forma de firmar QC bloquearía la entrega.
    const eqs = (orden.equipos || [])
      .filter(x => !x.eliminado)
      .map((eq, i) => ({ eq, key: _eqKey(eq, i) }));
    const porEquipoUI = eqs.length > 0;

    // Condiciones YA registradas por serial (equipos_condiciones): quien
    // firma la salida de taller tiene que verlas resaltadas en la tarjeta de
    // cada radio (petición Solangel 2026-09-04). Best-effort.
    // En paralelo, los descartes YA registrados (equipos_descartados): si el
    // radio se vuelve a descartar, el motivo, el destino y la causa de la
    // vez anterior salen precargados (petición Solangel 2026-10-08).
    const serialesEqs = eqs.map(({ eq }) => String(eq.numero_de_serie || eq.serial || ''));
    // Y las fichas del pool, para saber de quién es cada radio: uno de
    // Cecomunica descartado no se "devuelve sin reparar" — se queda para su
    // baja (Solangel 2026-11-26, PANDEPORTES 24220A2188, orden 2026111105).
    const [condiciones, descartesReg, fichasPool] = await Promise.all([
      (typeof EquiposCondicionesService !== 'undefined' && eqs.length)
        ? EquiposCondicionesService.buscarVarios(serialesEqs).catch(() => new Map()) : new Map(),
      (porEquipoUI && !soloLectura && typeof EquiposDescartadosService !== 'undefined')
        ? EquiposDescartadosService.descartadosDe(serialesEqs).catch(() => new Map()) : new Map(),
      (porEquipoUI && !soloLectura && typeof EquiposPoolService !== 'undefined')
        ? EquiposPoolService.findBySeriales(serialesEqs).catch(() => new Map()) : new Map(),
    ]);
    // De Cecomunica solo si TODAS las fichas del serial lo dicen (un serial
    // repartido entre modelos o sin ficha no se presume nuestro).
    const esDeCecomunica = (eq) => {
      if (typeof EquiposPoolService === 'undefined') return false;
      const fs = fichasPool.get(EquiposPoolService.normalizarSerial(String(eq.numero_de_serie || eq.serial || ''))) || [];
      return fs.length > 0 && fs.every(f => f.propiedad === 'cecomunica');
    };
    const descRegDe = (eq) => typeof EquiposDescartadosService === 'undefined' ? null
      : (descartesReg.get(EquiposDescartadosService.normalizar(String(eq.numero_de_serie || eq.serial || ''))) || null);
    const condRegDe = (eq) => typeof EquiposCondicionesService === 'undefined' ? null
      : (condiciones.get(EquiposCondicionesService.normalizar(String(eq.numero_de_serie || eq.serial || ''))) || null);

    let overlay = null, sheetApi = null;

    // Autoverificado (mejora 4 de la propuesta de QC, 2026-12-15): quien firma
    // es quien trabajó o completó la orden. No se bloquea —la jefa de taller
    // también trabaja órdenes— pero la firma queda marcada así en el historial
    // (lo estampa OrdenesService.saveQc*; esto solo lo avisa antes).
    const yoUid = firebase.auth().currentUser?.uid || '';
    const autoTipo = !yoUid ? ''
      : (orden.tecnico_uid === yoUid ? 'tecnico'
        : (orden.completado_por_uid === yoUid ? 'completo' : ''));
    const autoAvisoHtml = autoTipo === 'tecnico'
      ? `<div class="qc-aviso" data-tono="info">
           Esta orden está a tu nombre como técnico: tu firma queda marcada como <b>autoverificada</b> en el historial.</div>`
      : (autoTipo === 'completo'
        ? `<div class="qc-aviso" data-tono="aviso">
             Completaste tú esta orden${orden.tecnico_asignado ? `, que está asignada a <b>${esc(orden.tecnico_asignado)}</b>` : ''}. Lo correcto es que la complete el técnico.
             Tu firma queda marcada como <b>autoverificada</b>.</div>`
        : '');

    const tituloTipo = tipo === 'programacion' ? 'Programación' : 'Reparación';

    Modal.sheet({
      title: `Control de calidad — Orden ${ordenId}`, icon: 'clipboard-check', size: 'md',
      html: `
          <div class="muted" style="margin-bottom:10px;display:flex;gap:10px;flex-wrap:wrap;">
            <span><b>Tipo:</b> ${esc(orden.tipo_de_servicio || tituloTipo)}</span>
            ${orden.tecnico_asignado ? `<span><b>Técnico:</b> ${esc(orden.tecnico_asignado)}</span>` : ''}
          </div>

          ${(() => {
            // Contexto (auditoría órdenes P1.11): el jefe revisaba A CIEGAS —
            // el modal no mostraba equipos ni intervenciones y había que
            // alternar con la fila expandida detrás.
            // En modo edición este bloque sobra: cada tarjeta de equipo ya trae
            // su serial, su modelo y su intervención encima del checklist.
            if (!soloLectura && porEquipoUI) return '';
            if (!eqs.length) return '';
            return `
            <details open style="margin-bottom:10px;border:1px solid var(--line,#E5E7EB);border-radius:8px;padding:8px 10px;">
              <summary style="cursor:pointer;font-weight:600;font-size:var(--fs-body-s);">Equipos e intervenciones (${eqs.length})</summary>
              <div style="margin-top:6px;display:flex;flex-direction:column;gap:6px;max-height:180px;overflow:auto;">
                ${eqs.map(({ eq }) => {
                  const t = (eq.trabajo_tecnico || '').trim();
                  const nd = eq.intervencion_no_disponible;
                  const detalle = nd
                    ? `<span style="color:#92400E;">no disponible${eq.motivo_no_disponible ? ': ' + esc(eq.motivo_no_disponible) : ''}</span>`
                    : (t ? esc(t.length > 120 ? t.slice(0, 120) + '…' : t)
                         : '<span style="color:#B91C1C;font-weight:600;">SIN intervención registrada</span>');
                  return `<div style="font-size:var(--fs-dense);line-height:1.45;">
                    <span style="font-family:var(--font-mono,monospace);font-weight:600;color:var(--accent,#0091D7);">${esc(eq.numero_de_serie || eq.serial || '-')}</span>
                    ${eq.modelo ? ' · ' + esc(eq.modelo) : ''} — ${detalle}
                  </div>`;
                }).join('')}
              </div>
            </details>`;
          })()}

          ${soloLectura && qcPrev ? `
            <div style="margin-bottom:8px;font-weight:600;">
              Resultado: ${qcPrev.resultado === 'aprobado' ? '✅ Aprobado' : '↩️ Devuelta para corregir'}
              ${caducado ? ' <span style="color:#92400e;">(caducado — cambiaron los equipos)</span>' : ''}
            </div>
            ${_resumenQcHtml(qcPrev)}
            ${_historialHtml(orden)}
          ` : soloLectura ? `
            <div class="muted">Esta orden no tiene control de calidad registrado.</div>
          ` : `
            ${autoAvisoHtml}
            <div id="qcReingresosResumen" class="qc-aviso" hidden></div>
            ${caducado ? `
              <div style="background:#fffbeb;border:1px solid #fcd34d;color:#92400e;border-radius:8px;padding:8px 10px;margin-bottom:10px;font-size:var(--fs-body-s);">
                <b>El QC aprobado caducó.</b> La orden tenía ${esc(qcPrev.equipos_n)} equipo(s)
                cuando se firmó y ahora tiene ${esc(equiposAhora)}. Repita el control
                para cubrir los equipos que se agregaron o quitaron.
              </div>` : ''}
            ${rechazoPrevio ? `
              <div style="background:#fef2f2;border:1px solid #fecaca;color:#991b1b;border-radius:8px;padding:8px 10px;margin-bottom:10px;font-size:var(--fs-body-s);">
                <b>Devuelta para corregir anteriormente</b>${qcPrev.observaciones ? `: ${esc(qcPrev.observaciones)}` : ''}.
                Verifique de nuevo el checklist completo.
              </div>` : ''}

            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
              <span style="font-weight:600;font-size:var(--fs-body-s);">
                ${porEquipoUI ? `Revisión equipo por equipo (${eqs.length})` : 'Checklist de la orden'}
              </span>
              <button type="button" class="btn btn-secondary btn-sm" id="qcTodoOkBtn"
                      title="${porEquipoUI
                        ? 'Marca TODOS los equipos como aprobados con el checklist completo en OK'
                        : 'Marca todos los puntos del checklist como OK — el registro queda igual de completo'}">
                <i data-lucide="check-check"></i> ${porEquipoUI ? 'Aprobar todos' : 'Marcar todo OK'}
              </button>
            </div>
            <div id="qcChecklist">
              ${porEquipoUI
                ? eqs.map(({ eq, key }, i) => _equipoCardHtml(eq, key, items, i, condRegDe(eq))).join('')
                : items.map(it => _itemRowHtml(it, '')).join('')}
            </div>

            <div id="qcResumenSel" class="muted" style="font-size:var(--fs-dense);margin-top:2px;"></div>

            <div class="form-field" style="margin-top:12px;">
              <label class="form-label">Motivo de la devolución <span class="muted" style="font-weight:400;">(solo si la devuelve para corregir)</span></label>
              <div id="qcMotivos" style="display:flex;gap:6px;flex-wrap:wrap;">
                ${MOTIVOS_RECHAZO.map(m => `
                  <button type="button" class="btn btn-secondary qc-motivo-chip" data-motivo="${m.key}"
                          style="padding:6px 12px;">${m.label}</button>`).join('')}
              </div>
            </div>

            <div class="form-field" style="margin-top:10px;">
              <label class="form-label" for="qcObservaciones">Observaciones</label>
              <textarea class="form-input form-textarea" id="qcObservaciones" rows="3"
                placeholder="Observaciones para el técnico o para el registro (obligatorias al devolver si no marca motivo)"></textarea>
            </div>
          `}`,
      footerHtml: `
          <button class="btn btn-secondary" data-close="1">${soloLectura ? 'Cerrar' : 'Cancelar'}</button>
          ${soloLectura && puedeEjecutar ? `
            <button class="btn btn-secondary" id="qcRepetirBtn"><i data-lucide="rotate-ccw"></i> Repetir QC</button>
          ` : ''}
          ${soloLectura ? '' : `
            <button class="btn btn-danger" id="qcRechazarBtn"><i data-lucide="undo-2"></i> Devolver para corregir</button>
            <button class="btn btn-primary" id="qcAprobarBtn" disabled
                    title="Marque todos los puntos (OK o N/A) para aprobar">
              <i data-lucide="check-circle"></i> Aprobar QC
            </button>
          `}`,
      onMount: (root, api) => {
        overlay = root; sheetApi = api;
        root.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) api.close(null); });
      },
    });

    const cleanup = () => sheetApi.close(null);

    // Estado del formulario. `checklist` es el camino legacy (orden sin
    // equipos); con equipos manda `porEquipo`, y el checklist de orden se
    // deriva de él al guardar (ver _rollupChecklist) para no romper ni la
    // regla de Firestore ni las métricas por técnico, que siguen leyendo
    // qc.checklist como un mapa plano.
    const checklist = {};   // key → 'ok' | 'na'
    const porEquipo = {};   // eqKey → { checklist:{}, resultado:'', nota:'', conCondicion, condicion, levantar }
    eqs.forEach(({ eq, key }) => {
      // La condición que el técnico marcó en la intervención viene pre-cargada
      // para que quien firma la confirme (o la quite si no aplica).
      const marcada = !!(eq.condicion_especial && String(eq.condicion_texto || '').trim());
      porEquipo[key] = {
        checklist: {}, resultado: '', nota: '',
        fallas: {},   // itemKey → { motivo, texto } de los puntos en 'falla'
        datos: {},    // datos técnicos opcionales
        serial: String(eq.numero_de_serie || eq.serial || '').trim(),
        destino: '', causa: '',   // solo si resultado === 'descartado'
        conCondicion: marcada,
        condicion: marcada ? String(eq.condicion_texto || '').trim() : '',
        levantar: false,   // "se resolvió en esta orden" sobre una condición ya registrada
      };
    });
    const motivosSel = new Set();

    // Un equipo está resuelto cuando tiene desenlace y el respaldo que ese
    // desenlace exige: aprobar pide el checklist completo (es lo que certifica
    // la firma); denegar y descartar piden el motivo escrito (es lo que lee
    // después el técnico o bodega). Exigir el checklist completo para descartar
    // un radio que ni enciende sería puro ritual.
    // Las reglas viven en faltaEquipo() (arriba, puro y con prueba).
    function _faltaDe(key) {
      const it = eqs.find(x => x.key === key);
      return faltaEquipo(porEquipo[key], items, { propio: !!(it && esDeCecomunica(it.eq)) });
    }
    function _equipoResuelto(key) {
      return !!porEquipo[key] && !_faltaDe(key);
    }

    // Aprobar un radio con un punto en Falla = sale con una condición. Se
    // marca sola y se precarga con las fallas para no pedirle a quien firma que
    // escriba dos veces lo mismo; puede editarla.
    function _sincronizarCondicion(key) {
      const st = porEquipo[key];
      if (!st || st.resultado !== 'aprobado') return;
      const fallas = fallasDeEstado(st, items).filter(f => f.motivo_label);
      if (!fallas.length) return;
      const card = overlay.querySelector(`.qc-equipo-card[data-eq="${CSS.escape(key)}"]`);
      const chk = card && card.querySelector('.qc-eq-cond-chk');
      const txt = card && card.querySelector('.qc-eq-cond-txt');
      if (!st.conCondicion) {
        st.conCondicion = true;
        if (chk) chk.checked = true;
        if (txt) txt.style.display = '';
        const lev = card && card.querySelector('.qc-eq-cond-levantar');
        if (lev) { lev.checked = false; st.levantar = false; }
      }
      if (!String(st.condicion || '').trim()) {
        st.condicion = fallas.map(f => f.label).join(', ');
        if (txt) txt.value = st.condicion;
      }
    }

    // ── Reingreso (mejora 3): el historial de cada serial se lee en segundo
    // plano y la franja se pinta cuando llega. Se recalcula al marcar una
    // falla: si coincide con la de la vez anterior, pasa a "Falla repetida".
    const historialPorKey = {};
    function _pintarReingreso(key) {
      const fs = historialPorKey[key];
      const card = overlay && overlay.querySelector(`.qc-equipo-card[data-eq="${CSS.escape(key)}"]`);
      const slot = card && card.querySelector('.qc-eq-reingreso-slot');
      if (!slot || !fs || !window.HistorialTaller || !window.HistorialTallerUI) return;
      const alerta = HistorialTaller.reingreso(fs, ordenId, fallasDeEstado(porEquipo[key], items));
      slot.innerHTML = HistorialTallerUI.bannerHtml(alerta, porEquipo[key].serial);
      _resumenReingresos();
    }
    function _resumenReingresos() {
      const el = overlay && overlay.querySelector('#qcReingresosResumen');
      if (!el) return;
      const rojos = overlay.querySelectorAll('.qc-reingreso[data-nivel="rojo"]').length;
      const amar = overlay.querySelectorAll('.qc-reingreso[data-nivel="amarillo"]').length;
      const antes = overlay.querySelectorAll('.qc-reingreso[data-nivel="info"]').length;
      el.hidden = !rojos && !amar && !antes;
      if (el.hidden) return;
      el.dataset.tono = rojos ? 'alerta' : (amar ? 'aviso' : 'info');
      const partes = [rojos ? `${rojos} en rojo (15 días o menos, o misma falla)` : '',
        amar ? `${amar} en amarillo (60 días o menos)` : '', antes ? `${antes} hace más de 60 días` : ''].filter(Boolean);
      el.textContent = `${rojos + amar + antes} radio(s) de esta orden ya pasaron por el taller: ${partes.join(', ')}. Mira la franja en su tarjeta.`;
    }
    async function _cargarReingresos() {
      if (!window.HistorialTallerUI || !porEquipoUI) return;
      // De a 6: una programación puede traer 80 radios.
      const cola = eqs.filter(({ key }) => porEquipo[key].serial);
      const trabajar = async () => {
        while (cola.length) {
          const { key } = cola.shift();
          try {
            historialPorKey[key] = await HistorialTallerUI.cargar(porEquipo[key].serial);
            _pintarReingreso(key);
          } catch (e) { console.warn('[OrdenesQC] historial de', porEquipo[key].serial, e); }
        }
      };
      await Promise.all(Array.from({ length: 6 }, trabajar));
    }

    // Al marcar "Descartado" se precarga lo que ya se sabe del radio:
    //   · del registro de descartados (si ya se había descartado antes):
    //     motivo, destino y causa;
    //   · del reemplazo propuesto desde la fila del equipo: la causa
    //     (falla → garantía, daño → daño del cliente).
    // Solo llena lo que está vacío — nunca pisa lo que el revisor escribió.
    function _precargarDescarte(eqKey) {
      const st = porEquipo[eqKey];
      const item = eqs.find(x => x.key === eqKey);
      if (!st || !item) return '';
      const reg = descRegDe(item.eq);
      const serial = String(item.eq.numero_de_serie || item.eq.serial || '');
      const prop = typeof window.propuestaReemplazoDe === 'function' ? window.propuestaReemplazoDe(orden, serial) : null;
      const avisos = [];
      const propio = esDeCecomunica(item.eq);
      if (reg) {
        if (!st.nota.trim() && reg.motivo) st.nota = String(reg.motivo);
        if (!st.destino && (reg.destino === 'cecomunica' || (reg.destino === 'cliente' && !propio))) st.destino = reg.destino;
        if (!st.causa && (reg.causa === 'garantia' || reg.causa === 'dano_cliente')) st.causa = reg.causa;
        avisos.push(`Ya estaba descartado${reg.orden_id && reg.orden_id !== ordenId ? ` (orden ${esc(reg.orden_id)})` : ''}: se recuperó el motivo; puedes editarlo.`);
      }
      if (prop && prop.gestion_id) {
        if (!st.causa) st.causa = prop.causa === 'dano_cliente' ? 'dano_cliente' : 'garantia';
        avisos.push(`Reemplazo propuesto: ${esc(prop.gestion_id)}.`);
      }
      if (propio) {
        st.destino = 'cecomunica';
        avisos.push('El radio es de Cecomunica: se queda para su baja.');
      }
      return avisos.join(' ');
    }

    const _refrescarEstado = () => {
      const btnOk = overlay.querySelector('#qcAprobarBtn');
      const btnNo = overlay.querySelector('#qcRechazarBtn');
      const resumen = overlay.querySelector('#qcResumenSel');

      if (!porEquipoUI) {
        if (btnOk) btnOk.disabled = !items.every(it => checklist[it.key] === 'ok' || checklist[it.key] === 'na');
        return;
      }

      const estados = eqs.map(({ key }) => porEquipo[key].resultado);
      const aprobados   = estados.filter(r => r === 'aprobado').length;
      const denegados   = estados.filter(r => r === 'denegado').length;
      const descartados = estados.filter(r => r === 'descartado').length;
      const conCond     = eqs.filter(({ key }) => porEquipo[key].resultado === 'aprobado' && porEquipo[key].conCondicion).length;
      const pendientes  = eqs.filter(({ key }) => !_equipoResuelto(key)).length;

      if (resumen) {
        resumen.innerHTML = pendientes
          ? `<span style="color:#92400E;">Faltan ${pendientes} equipo(s) por resolver.</span>`
          : `${aprobados} aprobado(s)`
            + (conCond ? ` · <b style="color:#92400E;">${conCond} con condición</b>` : '')
            + (denegados ? ` · <b style="color:#991B1B;">${denegados} denegado(s)</b>` : '')
            + (descartados ? ` · <b style="color:#991B1B;">${descartados} descartado(s)</b>` : '');
      }

      if (btnOk) {
        // Un solo equipo denegado manda la orden entera de vuelta al técnico:
        // no se puede firmar "aprobado" sobre una orden con trabajo pendiente.
        // Los descartados NO bloquean — ese equipo ya no vuelve al técnico.
        btnOk.disabled = pendientes > 0 || denegados > 0;
        btnOk.title = denegados
          ? 'Hay equipos denegados: la orden tiene que volver al técnico (Devolver para corregir)'
          : (pendientes ? 'Resuelva todos los equipos para aprobar' : 'Firmar el control de calidad');
      }
      if (btnNo) {
        btnNo.classList.toggle('btn-danger', true);
        btnNo.style.outline = denegados ? '2px solid #991B1B' : '';
      }
    };
    // Alias conservado: había llamadas al nombre viejo en los handlers.
    const _refreshAprobar = _refrescarEstado;

    function _pintarItem(row, valor) {
      row.querySelectorAll('.qc-chip').forEach(b => {
        const activo = b.dataset.valor === valor;
        const rojo = activo && valor === 'falla';
        b.classList.toggle('btn-primary', activo && !rojo);
        b.classList.toggle('btn-danger', rojo);
        b.classList.toggle('btn-secondary', !activo);
      });
      const fw = row.querySelector('.qc-falla-wrap');
      if (fw) {
        fw.classList.toggle('is-abierta', valor === 'falla');
        const st = porEquipo[row.dataset.eq];
        const sel = st && st.fallas[row.dataset.key];
        const selEl = fw.querySelector('.qc-falla-motivo');
        const txEl = fw.querySelector('.qc-falla-texto');
        if (selEl) selEl.value = (sel && sel.motivo) || '';
        if (txEl) { txEl.value = (sel && sel.texto) || ''; txEl.hidden = !(sel && sel.motivo === 'otro'); }
        if (valor === 'falla' && selEl && !selEl.value) setTimeout(() => selEl.focus(), 0);
      }
    }

    function _pintarResultado(eqKey) {
      const card = overlay.querySelector(`.qc-equipo-card[data-eq="${CSS.escape(eqKey)}"]`);
      if (!card) return;
      const sel = porEquipo[eqKey].resultado;
      card.querySelectorAll('.qc-eq-resultado').forEach(b => {
        const r = RESULTADOS_EQUIPO.find(x => x.key === b.dataset.resultado);
        const activo = b.dataset.resultado === sel;
        b.classList.toggle('btn-secondary', !activo);
        b.classList.toggle('btn-primary', activo && r.clase === 'btn-primary');
        b.classList.toggle('btn-danger', activo && r.clase === 'btn-danger');
      });
      // El motivo solo se pide cuando hay algo que explicar.
      const wrap = card.querySelector('.qc-eq-nota-wrap');
      const pide = sel === 'denegado' || sel === 'descartado';
      wrap.style.display = pide ? '' : 'none';
      const inp = wrap.querySelector('.qc-eq-nota');
      inp.placeholder = sel === 'descartado'
        ? 'Nota del descarte (opcional) — sin nota, el registro de bodega dice las fallas marcadas'
        : 'Nota para el técnico (opcional) — la falla marcada ya le dice qué corregir';
      const faltaEl = card.querySelector('.qc-eq-falta');
      if (faltaEl) {
        const falta = sel ? _faltaDe(eqKey) : '';
        faltaEl.textContent = falta;
        faltaEl.hidden = !falta;
      }
      // Aviso explícito: descartar deja huella fuera de esta orden.
      let aviso = card.querySelector('.qc-eq-aviso-descarte');
      if (sel === 'descartado' && !aviso) {
        aviso = document.createElement('div');
        aviso.className = 'qc-eq-aviso-descarte';
        aviso.style.cssText = 'margin-top:6px;font-size:var(--fs-caption);background:#FEF2F2;border:1px solid #FECACA;color:#991B1B;border-radius:6px;padding:6px 8px;';
        aviso.textContent = 'Al firmar, este serial queda en el registro de equipos descartados: si alguien lo teclea en bodega o taller, saltará una alerta.';
        wrap.appendChild(aviso);
      } else if (sel !== 'descartado' && aviso) {
        aviso.remove();
      }
      // Destino y causa del descarte.
      const st = porEquipo[eqKey];
      const descWrap = card.querySelector('.qc-eq-descarte-wrap');
      if (descWrap) {
        descWrap.style.display = sel === 'descartado' ? '' : 'none';
        const propio = (() => { const it = eqs.find(x => x.key === eqKey); return it ? esDeCecomunica(it.eq) : false; })();
        descWrap.querySelectorAll('.qc-eq-opcion').forEach(b => {
          // Radio de Cecomunica: "se devuelve sin reparar" no aplica.
          if (b.dataset.campo === 'destino' && b.dataset.valor === 'cliente') {
            b.disabled = propio;
            if (propio) b.title = 'El radio es de Cecomunica: no se le devuelve al cliente, se queda para su baja';
          }
          const activo = st[b.dataset.campo] === b.dataset.valor;
          b.classList.toggle('btn-primary', activo);
          b.classList.toggle('btn-secondary', !activo);
        });
      }
      if (aviso && sel === 'descartado') {
        aviso.textContent = st.destino === 'cliente'
          ? 'Al firmar, este serial queda en el registro de equipos descartados. En la entrega sale marcado "se devuelve sin reparar".'
          : (st.destino === 'cecomunica'
            ? 'Al firmar, este serial queda en el registro de equipos descartados. No sale en lo que firma el cliente y, al entregar la orden, queda en cuarentena para que bodega le dé de baja.'
            : 'Al firmar, este serial queda en el registro de equipos descartados: si alguien lo teclea en bodega o taller, saltará una alerta.');
      }
      // El verde señala RESUELTO, no "elegí aprobado": marcar el desenlace sin
      // completar el checklist dejaba la tarjeta en verde mientras el resumen
      // de abajo seguía diciendo que faltaba resolverla.
      card.style.borderColor = _equipoResuelto(eqKey) ? '#86EFAC'
        : (pide || sel ? '#FCD34D' : 'var(--line,#E5E7EB)');
    }

    // El motivo por equipo se teclea, no se clickea: va por 'input'.
    overlay.addEventListener('input', (e) => {
      const ftx = e.target.closest('.qc-falla-texto');
      if (ftx) {
        const row = ftx.closest('.qc-item-row');
        const st = porEquipo[row.dataset.eq];
        st.fallas[row.dataset.key] = { ...(st.fallas[row.dataset.key] || {}), texto: ftx.value };
        _pintarResultado(row.dataset.eq);
        _refrescarEstado();
        return;
      }
      const dato = e.target.closest('input.qc-dato');
      if (dato) { porEquipo[dato.closest('.qc-equipo-card').dataset.eq].datos[dato.dataset.campo] = dato.value; return; }
      const nota = e.target.closest('.qc-eq-nota');
      const cond = e.target.closest('.qc-eq-cond-txt');
      if (!nota && !cond) return;
      const eqK = e.target.closest('.qc-equipo-card').dataset.eq;
      if (nota) porEquipo[eqK].nota = nota.value;
      else porEquipo[eqK].condicion = cond.value;
      _pintarResultado(eqK);   // el motivo escrito es lo que resuelve la tarjeta
      _refrescarEstado();
    });

    // Condición particular: marcarla y "se resolvió" a la vez se contradicen,
    // así que una desmarca la otra.
    overlay.addEventListener('change', (e) => {
      const fsel = e.target.closest('.qc-falla-motivo');
      if (fsel) {
        const row = fsel.closest('.qc-item-row');
        const eqK = row.dataset.eq;
        const st = porEquipo[eqK];
        st.fallas[row.dataset.key] = { motivo: fsel.value, texto: fsel.value === 'otro' ? ((st.fallas[row.dataset.key] || {}).texto || '') : '' };
        const tx = row.querySelector('.qc-falla-texto');
        if (tx) { tx.hidden = fsel.value !== 'otro'; if (fsel.value === 'otro') setTimeout(() => tx.focus(), 0); }
        _sincronizarCondicion(eqK);
        _pintarResultado(eqK);
        _pintarReingreso(eqK);
        _refrescarEstado();
        return;
      }
      const dsel = e.target.closest('select.qc-dato');
      if (dsel) { porEquipo[dsel.closest('.qc-equipo-card').dataset.eq].datos[dsel.dataset.campo] = dsel.value; return; }
      const chk = e.target.closest('.qc-eq-cond-chk');
      const lev = e.target.closest('.qc-eq-cond-levantar');
      if (!chk && !lev) return;
      const card = e.target.closest('.qc-equipo-card');
      const eqK = card.dataset.eq;
      const st = porEquipo[eqK];
      const txt = card.querySelector('.qc-eq-cond-txt');
      if (chk) {
        st.conCondicion = chk.checked;
        if (txt) txt.style.display = chk.checked ? '' : 'none';
        if (chk.checked) {
          st.condicion = txt ? txt.value : '';
          const l = card.querySelector('.qc-eq-cond-levantar');
          if (l) { l.checked = false; st.levantar = false; }
          setTimeout(() => txt?.focus(), 0);
        }
      } else {
        st.levantar = lev.checked;
        if (lev.checked) {
          const c = card.querySelector('.qc-eq-cond-chk');
          if (c && c.checked) { c.checked = false; st.conCondicion = false; if (txt) txt.style.display = 'none'; }
        }
      }
      _pintarResultado(eqK);
      _refrescarEstado();
    });

    overlay.addEventListener('click', async (e) => {
      if (e.target === overlay || e.target.closest('[data-close]')) { cleanup(); return; }

      // "Todo OK" / "Aprobar todos" (auditoría P1.11): con 0 rechazos en 33
      // firmas, marcar los ítems uno a uno era ritual — un click deja el
      // registro igual de completo; denegar y descartar siguen exigiendo motivo.
      // Con N equipos el ahorro es N veces mayor, así que aquí también deja
      // cada equipo en "aprobado".
      if (e.target.closest('#qcTodoOkBtn')) {
        // Un radio en el que ya se marcó una falla, o que ya se denegó o
        // descartó, no se toca: "aprobar todos" es para los que están bien.
        const intocable = (k) => !!k && !!porEquipo[k] && (
          Object.values(porEquipo[k].checklist).includes('falla')
          || ['denegado', 'descartado'].includes(porEquipo[k].resultado));
        overlay.querySelectorAll('.qc-item-row').forEach(row => {
          const eqK = row.dataset.eq;
          if (intocable(eqK)) return;
          if (eqK && porEquipo[eqK]) porEquipo[eqK].checklist[row.dataset.key] = 'ok';
          else checklist[row.dataset.key] = 'ok';
          _pintarItem(row, 'ok');
        });
        if (porEquipoUI) {
          eqs.forEach(({ key }) => {
            if (intocable(key)) return;
            porEquipo[key].resultado = 'aprobado';
            _pintarResultado(key);
          });
        }
        _refrescarEstado();
        return;
      }

      // "Todo OK" de UN equipo — el caso común es 9 radios bien y 1 con falla.
      const todoOkEq = e.target.closest('.qc-eq-todo-ok');
      if (todoOkEq) {
        const card = todoOkEq.closest('.qc-equipo-card');
        const eqK = card.dataset.eq;
        porEquipo[eqK].fallas = {};
        card.querySelectorAll('.qc-item-row').forEach(row => {
          porEquipo[eqK].checklist[row.dataset.key] = 'ok';
          _pintarItem(row, 'ok');
        });
        porEquipo[eqK].resultado = 'aprobado';
        _pintarResultado(eqK);
        _pintarReingreso(eqK);
        _refrescarEstado();
        return;
      }

      const verHist = e.target.closest('.qc-ver-historial');
      if (verHist) {
        if (window.EquipoFicha) EquipoFicha.abrir(verHist.dataset.serial);
        return;
      }

      const chip = e.target.closest('.qc-chip');
      if (chip) {
        const row = chip.closest('.qc-item-row');
        const key = row.dataset.key;
        const eqK = row.dataset.eq;
        const valor = chip.dataset.valor;
        if (eqK && porEquipo[eqK]) {
          porEquipo[eqK].checklist[key] = valor;
          if (valor !== 'falla') delete porEquipo[eqK].fallas[key];
        } else checklist[key] = valor;
        _pintarItem(row, valor);
        if (eqK && porEquipo[eqK]) {
          _sincronizarCondicion(eqK);
          _pintarResultado(eqK);
          _pintarReingreso(eqK);
        }
        _refrescarEstado();
        return;
      }

      // Desenlace de un equipo. Al marcar denegado/descartado aparece el campo
      // de motivo: sin él no se puede cerrar la pasada (lo exige _equipoResuelto).
      const res = e.target.closest('.qc-eq-resultado');
      if (res) {
        const card = res.closest('.qc-equipo-card');
        const eqK = card.dataset.eq;
        // Segundo click sobre el mismo desenlace lo deselecciona — arrepentirse
        // no debería obligar a elegir otro para poder volver atrás.
        porEquipo[eqK].resultado = porEquipo[eqK].resultado === res.dataset.resultado
          ? '' : res.dataset.resultado;
        _sincronizarCondicion(eqK);
        if (porEquipo[eqK].resultado === 'descartado') {
          const info = _precargarDescarte(eqK);
          const inp = card.querySelector('.qc-eq-nota');
          if (inp && !inp.value.trim()) inp.value = porEquipo[eqK].nota;
          const infoEl = card.querySelector('.qc-eq-descarte-info');
          if (infoEl) infoEl.innerHTML = info;
        }
        _pintarResultado(eqK);
        _refrescarEstado();
        return;
      }

      // Destino / causa de un descartado: un valor por campo.
      const opcion = e.target.closest('.qc-eq-opcion');
      if (opcion) {
        const eqK = opcion.closest('.qc-equipo-card').dataset.eq;
        porEquipo[eqK][opcion.dataset.campo] = opcion.dataset.valor;
        _pintarResultado(eqK);
        _refrescarEstado();
        return;
      }

      const motivo = e.target.closest('.qc-motivo-chip');
      if (motivo) {
        const k = motivo.dataset.motivo;
        if (motivosSel.has(k)) motivosSel.delete(k); else motivosSel.add(k);
        motivo.classList.toggle('btn-primary', motivosSel.has(k));
        motivo.classList.toggle('btn-secondary', !motivosSel.has(k));
        return;
      }
    });

    const btnAprobar  = overlay.querySelector('#qcAprobarBtn');
    const btnRechazar = overlay.querySelector('#qcRechazarBtn');
    const btnRepetir  = overlay.querySelector('#qcRepetirBtn');

    // Repetir sobre una aprobación vigente: reabre el mismo modal en modo
    // edición con el checklist en blanco (una pasada nueva se verifica entera).
    if (btnRepetir) btnRepetir.onclick = () => { cleanup(); abrir(ordenId, { forzarEdicion: true }); };

    // Arma el bloque por equipo que se guarda en `qc.por_equipo` y las listas
    // de seriales por desenlace (lo que permite decir CUÁLES se aprobaron y
    // cuáles se descartaron sin abrir la orden).
    function _payloadEquipos() {
      if (!porEquipoUI) return null;
      const por_equipo = {};
      const aprobados = [], denegados = [], descartados = [], con_condicion = [];
      eqs.forEach(({ eq, key }) => {
        const st = porEquipo[key];
        const serial = String(eq.numero_de_serie || eq.serial || '').trim();
        // La condición solo cuenta sobre un radio APROBADO: uno denegado
        // vuelve al técnico y se registra en la pasada siguiente.
        const condicion = st.resultado === 'aprobado' && st.conCondicion ? st.condicion.trim() : '';
        por_equipo[key] = {
          equipo_id: String(eq.id || ''),
          serial,
          modelo: String(eq.modelo || ''),
          checklist: { ...st.checklist },
          resultado: st.resultado,
          nota: st.nota.trim(),
          // Qué falló, con su motivo de la lista (mejora 1). Lo lee el
          // historial por serial y la alerta de falla repetida.
          fallas: fallasDeEstado(st, items),
          ...(() => {
            const dt = {};
            DATOS_TECNICOS.forEach(d => { const v = String(st.datos[d.key] || '').trim(); if (v) dt[d.key] = v; });
            return Object.keys(dt).length ? { datos_tecnicos: dt } : {};
          })(),
          // Destino y causa solo existen en un descartado. Los lee
          // domain/descarteEntrega.js (navegador y servidor) al entregar.
          ...(st.resultado === 'descartado' ? { destino: st.destino, causa: st.causa } : {}),
          condicion,
          levantar_condicion: st.resultado === 'aprobado' && !condicion && !!st.levantar,
        };
        if (!serial) return;
        if (st.resultado === 'aprobado') aprobados.push(serial);
        else if (st.resultado === 'denegado') denegados.push(serial);
        else if (st.resultado === 'descartado') descartados.push(serial);
        if (condicion) con_condicion.push(serial);
      });
      return {
        por_equipo, aprobados, denegados, descartados, con_condicion,
        equipos_revisados_n: eqs.length,
        checklist: _rollupChecklist(items, porEquipo, eqs),
      };
    }

    if (btnAprobar) btnAprobar.onclick = async () => {
      const obs = overlay.querySelector('#qcObservaciones').value.trim();
      const pe = _payloadEquipos();
      // Descartar equipos es irreversible de hecho (el radio se da por perdido
      // y bodega quedará avisada), así que se confirma aparte de la firma.
      if (pe && pe.descartados.length) {
        // Modal.confirm inserta `message` como HTML (no lo escapa): el salto va
        // con <br> y los seriales pasan por esc().
        const desc = Object.values(pe.por_equipo).filter(d => d.resultado === 'descartado' && d.serial);
        const quedan = desc.filter(d => d.destino !== 'cliente').map(d => d.serial);
        const vuelven = desc.filter(d => d.destino === 'cliente').map(d => d.serial);
        const ok = await Modal.confirm({
          message: `Se descartarán ${pe.descartados.length} equipo(s): <b>${esc(pe.descartados.join(', '))}</b>.<br><br>`
            + (quedan.length ? `Se quedan en Cecomunica (no salen en la entrega): <b>${esc(quedan.join(', '))}</b>.<br>` : '')
            + (vuelven.length ? `Se devuelven al cliente sin reparar: <b>${esc(vuelven.join(', '))}</b>.<br>` : '')
            + '<br>Quedarán registrados por serial y saltará una alerta si alguien los vuelve a ingresar en bodega o taller. ¿Continuar?',
          danger: true
        });
        if (!ok) return;
      }
      btnAprobar.disabled = true;
      btnAprobar.textContent = 'Guardando…';
      try {
        await OrdenesService.saveQcAprobado(ordenId, {
          tipo,
          checklist: pe ? pe.checklist : { ...checklist },
          observaciones: obs,
          equipos: pe,
        });
        const fallos = pe ? await _registrarDescartes(ordenId, orden, pe.por_equipo) : [];
        const fallosCond = pe ? await _registrarCondiciones(ordenId, orden, pe.por_equipo) : [];
        window.HistorialTallerUI?.invalidar(eqs.map(({ key }) => porEquipo[key].serial));
        cleanup();
        window.Uso?.accion('ordenes.qc-orden:ok');   // resultado del paso (ver ordenes-flujo.js)
        if (fallos.length) {
          Toast.show(`QC aprobado, pero NO se registró el descarte de ${fallos.join(', ')}. Regístrelo a mano en Inventario · Descartados.`, 'bad');
        } else if (fallosCond.length) {
          Toast.show(`QC aprobado, pero NO se registró la condición de ${fallosCond.join(', ')}. Regístrala a mano desde la ficha del equipo.`, 'bad');
        } else if (pe && pe.con_condicion.length) {
          Toast.show(`✅ QC aprobado — ${pe.con_condicion.length} equipo(s) con condición quedaron registrados por serial`, 'ok');
        } else {
          Toast.show('✅ Control de calidad aprobado — la orden puede entregarse', 'ok');
        }
      } catch (err) {
        console.error('[OrdenesQC] aprobar', err);
        Toast.show('❌ Error al guardar el QC: ' + err.message, 'bad');
        btnAprobar.disabled = false;
        btnAprobar.innerHTML = '<i data-lucide="check-circle"></i> Aprobar QC';
        APP.utils.lucideRefresh(btnAprobar);
      }
    };

    if (btnRechazar) btnRechazar.onclick = async () => {
      const obs = overlay.querySelector('#qcObservaciones').value.trim();
      const pe = _payloadEquipos();
      // Con revisión por equipo, el motivo ya está escrito en cada radio
      // denegado; exigir además un motivo de orden sería pedirlo dos veces.
      const hayMotivoPorEquipo = !!(pe && pe.denegados.length);
      if (!motivosSel.size && !obs && !hayMotivoPorEquipo) {
        Toast.show('Indique el motivo de la devolución (marque los equipos denegados, o use los chips/observaciones)', 'bad');
        return;
      }
      const detalle = pe && pe.denegados.length
        ? `<br><br>Equipos denegados: <b>${esc(pe.denegados.join(', '))}</b>.` : '';
      const detalleDesc = pe && pe.descartados.length
        ? `<br><br>Además se descartarán ${pe.descartados.length} equipo(s): <b>${esc(pe.descartados.join(', '))}</b> — quedarán registrados por serial con alerta al reingresarlos.`
        : '';
      const ok = await Modal.confirm({
        message: `¿Devolver la orden ${ordenId} para corregir? Volverá al técnico${orden.tecnico_asignado ? ` (${orden.tecnico_asignado})` : ''} para corrección.${detalle}${detalleDesc}`,
        danger: true
      });
      if (!ok) return;
      btnRechazar.disabled = true;
      btnRechazar.textContent = 'Guardando…';
      try {
        const payload = {
          tipo,
          checklist: pe ? pe.checklist : { ...checklist },
          motivos: [...motivosSel],
          observaciones: obs,
          equipos: pe,
        };
        await OrdenesService.saveQcRechazado(ordenId, payload);
        const fallos = pe ? await _registrarDescartes(ordenId, orden, pe.por_equipo) : [];
        // Los radios APROBADOS dentro de un rechazo sí registran su condición:
        // ya no vuelven al técnico.
        const fallosCond = pe ? await _registrarCondiciones(ordenId, orden, pe.por_equipo) : [];
        await _notificarRechazo(ordenId, orden, payload);
        window.HistorialTallerUI?.invalidar(eqs.map(({ key }) => porEquipo[key].serial));
        cleanup();
        window.Uso?.accion('ordenes.qc-orden:rechazo');
        if (fallos.length) {
          Toast.show(`Orden devuelta al técnico, pero NO se registró el descarte de ${fallos.join(', ')}. Regístrelo a mano en Inventario · Descartados.`, 'bad');
        } else if (fallosCond.length) {
          Toast.show(`Orden devuelta al técnico, pero NO se registró la condición de ${fallosCond.join(', ')}. Regístrala a mano desde la ficha del equipo.`, 'bad');
        } else {
          Toast.show('Orden devuelta al técnico para corregir, con el motivo', 'ok');
        }
      } catch (err) {
        console.error('[OrdenesQC] rechazar', err);
        Toast.show('❌ Error al guardar la devolución: ' + err.message, 'bad');
        btnRechazar.disabled = false;
        btnRechazar.innerHTML = '<i data-lucide="undo-2"></i> Devolver para corregir';
        APP.utils.lucideRefresh(btnRechazar);
      }
    };

    // Pinta de una vez "Faltan N equipo(s) por resolver": sin esto el modal
    // abre mudo y no se ve por qué "Aprobar QC" está deshabilitado.
    if (!soloLectura) {
      _refrescarEstado();
      _cargarReingresos();
    }
  }

  window.OrdenesQC = {
    abrir, qcTipoDe, qcRequerido, qcAprobado, qcCaducado, qcPendiente,
    puedeHacerQc, precargarRevisoresExtra,
    // Expuestos para functions/test/qcPorEquipo.test.js: el roll-up alimenta
    // una regla de Firestore que cuenta claves, y los checklists fijan ese
    // mínimo. Son el acoplamiento que el test congela.
    QC_CHECKLISTS, RESULTADOS_EQUIPO, _rollupChecklist,
    // Falla por punto (2026-12-15): functions/test/qcFallas.test.js.
    MOTIVOS_FALLA, faltaEquipo, fallasDeEstado, _fallaDoc,
  };
})();

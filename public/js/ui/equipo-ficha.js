// Ficha del equipo — consulta de SOLO LECTURA de una unidad del pool, abrible
// desde cualquier página y para CUALQUIER rol autenticado (las reglas permiten
// read a todo usuario logueado; la gestión sigue viviendo en Inventario ·
// Equipos por serial, que mantiene su propio gate de roles).
//
// Motiva su existencia el hallazgo de la auditoría 2026-07-24: los chips de
// estado enlazaban al kardex de inventario/equipos.html, página que expulsa a
// técnicos/recepción/vendedores — el link era un callejón sin salida para la
// mayoría de su audiencia.
//
// API:
//   EquipoFicha.abrir(serialRaw)   — resuelve por serial_norm; si hay varias
//                                    fichas (serial compartido) muestra selector.
//   EquipoFicha.abrirPorId(docId)  — abre una ficha exacta.
//
// Dependencias: firebase compat (global), EquiposPoolService, clases
// .eqpool-chip de ceco-ui.css. El overlay es propio (mismo look del Modal kit).
window.EquipoFicha = {

  _ROLES_INVENTARIO: ['administrador', 'inventario', 'gerente'],
  // Acciones de escritura: mismo gate que la página de Equipos (gerente lee).
  _ROLES_ACCIONES: ['administrador', 'inventario'],
  // Hook de refresco: la página que abrió la ficha lo asigna para re-pintar
  // sus listas cuando una acción cambia el estado de la unidad.
  onCambio: null,

  MOV_LABELS: {
    migracion:            'Alta por migración',
    ingreso_bodega:       'Ingreso a bodega',
    asignacion_contrato:  'Asignado a contrato',
    liberacion:           'Liberación',
    entrega:              'Entrega al cliente',
    ingreso_taller:       'Ingreso a taller',
    salida_taller:        'Salida de taller',
    prestamo_poc:         'Registro en plataforma POC',
    registro_poc:         'Registro en plataforma POC',
    devolucion:           'Devolución',
    reemplazo:            'Reemplazo',
    baja:                 'Baja',
    reactivacion:         'Reactivación',
    venta:                'Venta directa',
    orden_programacion:   'Orden de programación',
    orden_descartada:     'Orden de programación descartada',
    correccion_migracion: 'Corrección de migración',
    reasignacion:         'Reasignación',
    cambio_estado:        'Cambio de estado',
    fusion_duplicado:     'Fusión de ficha duplicada',
    conflicto_revisado:   'Conflicto de modelo resuelto',
    conflicto_reabierto:  'Conflicto de modelo reabierto',
    correccion_serial:    'Corrección de serial',
    correccion_modelo:    'Corrección de modelo',
    correccion_propiedad: 'Corrección de propiedad',
    // Bodega declaró dónde está el radio (Corregir ubicación, 2026-10-07).
    // No es `correccion_*` a propósito: SÍ mueve el radio.
    reubicacion:          'Ubicación corregida por bodega',
    // Pick & confirm de Almacén · Asignar (auditoría UX 2026-09-28): bodega
    // no encontró la unidad al verificar la lista y la sustituyó.
    picklist_no_encontrado: 'No estaba en el estante al verificar la lista',
    // Descartados (2026-10-08): no salen al cliente ni a bodega; a cuarentena.
    descarte_qc:          'Descartado en control de calidad',
    descarte_revision:    'Descartado en la revisión de entrada',
  },

  _esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, m => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;',
    }[m]));
  },

  _fecha(ts) {
    const d = ts && typeof ts.toDate === 'function' ? ts.toDate() : null;
    if (!d) return '—';
    return d.toLocaleDateString('es-PA', { day: '2-digit', month: 'short', year: 'numeric' })
      + ' · ' + d.toLocaleTimeString('es-PA', { hour: '2-digit', minute: '2-digit' });
  },

  async abrir(serialRaw) {
    const norm = EquiposPoolService.normalizarSerial(serialRaw);
    if (!norm) return;
    let docs = [];
    try {
      const snap = await firebase.firestore().collection('equipos_pool')
        .where('serial_norm', '==', norm).limit(5).get();
      docs = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    } catch (e) { return; }

    if (!docs.length) {
      // Sin ficha en el pool la condición igual se muestra: vive por serial,
      // no por ficha (equipo del cliente que nunca entró a bodega).
      const [condicionHtml, tallerHtml] = await Promise.all([
        this._condicionHtml(serialRaw), this._tallerHtml(serialRaw)]);
      this._render(`
        <div style="padding:18px 6px; text-align:center; color:var(--fg-3); line-height:1.6;">
          <div style="font-family:var(--mono, monospace); font-size:var(--fs-lead); color:var(--text);">${this._esc(serialRaw)}</div>
          Este serial no está registrado en el inventario de equipos.<br>
          Se registrará automáticamente la próxima vez que toque un contrato, una orden o bodega.
        </div>
        ${condicionHtml}
        ${tallerHtml}`);
      return;
    }
    if (docs.length > 1) {
      // Serial compartido: el usuario elige la ficha (unidad-modelo) que busca.
      const filas = docs.map(d => `
        <button class="btn btn-ghost" style="display:flex; width:100%; justify-content:space-between; align-items:center; gap:10px; text-align:left;"
                onclick="EquipoFicha.abrirPorId('${this._esc(d.id)}')">
          <span>${this._esc(d.modelo_label || d.modelo_id || 'sin modelo')}</span>
          ${EquiposPoolService.chipEstadoHtml(d.estado)}
        </button>`).join('');
      this._render(`
        <div style="padding:6px 2px;">
          <p style="margin:0 0 10px; font-size:var(--fs-body-s); color:var(--fg-3);">
            El serial <span style="font-family:var(--mono, monospace); color:var(--text);">${this._esc(serialRaw)}</span>
            tiene <b>${docs.length} fichas</b> (modelos distintos registrados por fuentes distintas). Elige cuál ver:
          </p>
          <div style="display:flex; flex-direction:column; gap:6px;">${filas}</div>
        </div>`);
      return;
    }
    await this._ficha(docs[0]);
  },

  // "Paso por taller" (propuesta de control de calidad, Solangel 2026-12-15):
  // todas las órdenes del serial con lo que reportó el cliente, lo que hizo el
  // técnico y lo que encontró QC — para ver si un radio vuelve por lo mismo.
  // Vive por serial, no por ficha: sale también para radios del cliente que
  // nunca entraron a bodega. Best-effort: si no se puede leer, no se pinta.
  async _tallerHtml(serial) {
    if (!window.HistorialTallerUI || !window.HistorialTaller) return '';
    let fs;
    try { fs = await HistorialTallerUI.cargar(serial); } catch (e) { console.warn('[EquipoFicha] historial de taller', e); return ''; }
    return `<div class="ht-titulo">Paso por taller</div>${HistorialTallerUI.tablaHtml(fs)}`;
  },

  async abrirPorId(docId) {
    try {
      const d = await firebase.firestore().collection('equipos_pool').doc(docId).get();
      if (d.exists) await this._ficha({ id: d.id, ...d.data() });
    } catch (e) { /* solo lectura, best-effort */ }
  },

  async _ficha(eq) {
    const esc = this._esc.bind(this);
    let movs = [];
    try { movs = await EquiposPoolService.getMovimientos(eq.id); } catch (e) { /* sin historia */ }
    const [condicionHtml, tallerHtml] = await Promise.all([
      this._condicionHtml(eq.serial || eq.serial_norm), this._tallerHtml(eq.serial || eq.serial_norm)]);

    const asig = eq.asignacion || null;
    // Franja de contexto (auditoría de módulos 2026-09-30, 08 P8): cliente y
    // contrato abren en el Centro de gestión —la pantalla de trabajo— para
    // los roles que lo ven (MODULOS, misma fuente que el rail); los demás
    // siguen a la ficha de solo lectura y al archivo de contratos.
    const rolActual = window.userRole || (window.Sesion?.cacheAnonima?.()?.rol) || '';
    const alCentro = !!(asig && asig.cliente_id && window.MODULOS && MODULOS.puedeVer(rolActual, 'centro'));
    const hrefCentro = alCentro ? `/clientes/centro.html?id=${encodeURIComponent(asig.cliente_id)}` : '';
    const linkCliente = asig && asig.cliente_id
      ? `<a href="${hrefCentro || `/clientes/editar.html?id=${encodeURIComponent(asig.cliente_id)}`}">${esc(asig.cliente_nombre || '—')}</a>`
      : esc((asig && asig.cliente_nombre) || '—');
    const linkContrato = asig && asig.contrato_id
      ? `<a href="${alCentro && asig.contrato_doc_id
          ? `${hrefCentro}&contrato=${encodeURIComponent(asig.contrato_doc_id)}`
          : `/contratos/index.html?buscar=${encodeURIComponent(asig.contrato_id)}`}">${esc(asig.contrato_id)}</a>` : '—';
    const linkOrden = eq.orden_actual_id
      ? `<a href="/ordenes/index.html?ids=${encodeURIComponent(eq.orden_actual_id)}">${esc(eq.orden_actual_id)}</a>` : '—';

    const chips = [
      EquiposPoolService.chipEstadoHtml(eq.estado),
      (typeof EquiposPoolService.chipPendienteDevolucionHtml === 'function'
        ? EquiposPoolService.chipPendienteDevolucionHtml(eq) : ''),
      // Mismas clases y MISMO texto que en Inventario y junto a los inputs
      // (auditoría 2026-08-04, A4: una condición con cuatro nombres distintos).
      // Con decisión tomada el chip baja de tono y deja de mandar a la cola:
      // en la cola de Conflictos (Almacén · Hoy) solo está lo pendiente; el
      // resuelto se reabre desde esta misma ficha ("Reabrir conflicto").
      // Mandarlo a ciegas hacía parecer que el dato se perdió.
      eq.serial_compartido
        ? (eq.conflicto_revisado === true
            ? '<span class="eqpool-compartido" style="background:#fef3c7;color:#92400e;" title="Confirmado: dos radios físicos distintos comparten esta numeración (típico Kenwood NX-420 / NX-920). Verifica el modelo antes de operar. Si la decisión fue equivocada, usa «Reabrir conflicto» aquí abajo.">2+ modelos · confirmado</span>'
            : '<span class="eqpool-compartido" title="Este serial existe en más de una ficha y nadie lo ha revisado — verifica el modelo. Se resuelve en la cola de Conflictos de Almacén · Hoy.">2+ modelos</span>')
        : '',
      eq.verificado === false ? '<span class="eqpool-noverif" title="Creado por migración automática — pendiente de confirmación física">Sin verificar</span>' : '',
    ].join(' ');

    const meta = [
      ['Asignado a', linkCliente],
      ['Contrato', linkContrato],
      ['Orden actual', linkOrden],
      // "Tipo" y no "Condición" (auditoría UX 2026-09-28, T1): "condición"
      // ya nombra la condición particular del radio (equipos_condiciones).
      ['Tipo', eq.condicion === 'reuso' ? 'Refurbished' : 'Nuevo'],
      ['Propiedad', window.EquiposPoolService?.chipPropiedadHtml
        ? EquiposPoolService.chipPropiedadHtml(eq)
        : (eq.propiedad === 'cliente' ? 'Del cliente' : 'Sin clasificar')],
      // Radio que trajo el cliente (Almacén · Equipos del cliente): el dueño
      // queda aunque todavía no esté en ningún contrato.
      eq.propietario?.cliente_id ? ['Dueño', `<a href="/clientes/centro.html?id=${encodeURIComponent(eq.propietario.cliente_id)}">${esc(eq.propietario.cliente_nombre || eq.propietario.cliente_id)}</a> <span style="font-size:var(--fs-caption); color:var(--fg-3);">· lo trajo el cliente</span>`] : null,
      ['Plataforma POC', eq.poc_device_id ? 'Registrado' : '—'],
      // Cómo llegó aquí: el saliente al que sustituye y, sobre todo, la orden
      // con que se entregó — el contrato firmado conserva el serial original y
      // la entrega es la prueba del cambio (2026-09-17).
      eq.reemplaza_a ? ['Reemplaza a', `<span style="font-family:var(--mono, monospace);">${esc(eq.reemplaza_a)}</span>`
        + (eq.reemplazo_origen?.orden_entrega_id
          ? ` <span style="font-size:var(--fs-caption); color:var(--fg-3);">· entregado con la <a href="/ordenes/index.html?ids=${encodeURIComponent(eq.reemplazo_origen.orden_entrega_id)}">orden ${esc(eq.reemplazo_origen.orden_entrega_id)}</a></span>`
          : '')] : null,
      (eq.venta && eq.venta.factura) ? ['Factura QBO', esc(eq.venta.factura)] : null,
      eq.baja_motivo ? ['Motivo de baja', esc(eq.baja_motivo)] : null,
    ].filter(Boolean).map(([k, v]) => `
      <div>
        <div style="font-size:var(--fs-micro); text-transform:uppercase; letter-spacing:.07em; color:var(--fg-3); margin-bottom:2px;">${k}</div>
        <div style="font-size:var(--fs-body-s);">${v}</div>
      </div>`).join('');

    const historia = movs.length ? movs.map(m => {
      const tipoLabel = this.MOV_LABELS[m.tipo] || (m.tipo || '').replace(/_/g, ' ');
      const deA = (m.de_estado || m.a_estado)
        ? `<span style="color:var(--fg-3);">${esc(EquiposPoolService.ESTADO_LABELS[m.de_estado] || m.de_estado || '·')} → ${esc(EquiposPoolService.ESTADO_LABELS[m.a_estado] || m.a_estado || '·')}</span>` : '';
      const refHtml = m.ref && m.ref.tipo === 'orden' && m.ref.id
        ? ` · <a href="/ordenes/index.html?ids=${encodeURIComponent(m.ref.id)}">${esc(m.ref.label || m.ref.id)}</a>`
        : (m.ref && m.ref.label ? ` · ${esc(m.ref.label)}` : '');
      return `
        <li style="position:relative; padding:0 0 12px 18px; font-size:var(--fs-dense); line-height:1.5;">
          <span style="position:absolute; left:0; top:5px; width:7px; height:7px; border-radius:50%; background:var(--fg-3);"></span>
          <span style="font-family:var(--mono, monospace); font-size:var(--fs-micro); color:var(--fg-3); display:block;">${this._fecha(m.at)}</span>
          <b>${esc(tipoLabel)}</b> ${deA}${refHtml}
          ${m.notas ? `<div style="color:var(--fg-3);">${esc(m.notas)}</div>` : ''}
        </li>`;
    }).join('') : '<li style="font-size:var(--fs-dense); color:var(--fg-3); list-style:none;">Sin movimientos registrados.</li>';

    const puedeInventario = this._ROLES_INVENTARIO.includes(window.userRole);
    // La lista avanzada (Almacén · Avanzado): editar proveedor/notas, lotes,
    // exportar. kardexUrl a secas volvería a abrir esta misma ficha.
    const footerInv = puedeInventario
      ? `<a class="btn btn-ghost" href="${EquiposPoolService.kardexUrl(eq.serial || eq.serial_norm, { avanzado: true })}">Ver en la lista por serial</a>`
      : '';
    // Fase A (propuesta Almacén 2026-08): la ficha deja de ser solo-lectura.
    // Acciones contextuales por estado, llamando directo al servicio — el
    // mismo que usan las acciones de fila de Equipos por serial.
    const footerAcciones = this._accionesHtml(eq);

    this._render(`
      <div style="display:flex; flex-wrap:wrap; align-items:center; gap:8px;">
        <span style="font-family:var(--mono, monospace); font-size:17px; font-weight:600;">${esc(eq.serial || eq.serial_norm)}</span>
        ${chips}
      </div>
      <div style="font-size:var(--fs-dense); color:var(--fg-3); margin:2px 0 12px;">${esc(eq.modelo_label || eq.modelo_id || 'Modelo sin registrar')}</div>
      <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(140px, 1fr)); gap:10px 16px; margin-bottom:14px;">${meta}</div>
      ${condicionHtml}
      ${tallerHtml}
      <div style="font-size:var(--fs-micro); text-transform:uppercase; letter-spacing:.07em; color:var(--fg-3); margin-bottom:8px;">Historia</div>
      <ul style="list-style:none; margin:0; padding:0; max-height:290px; overflow-y:auto;">${historia}</ul>`,
      footerAcciones + footerInv);
  },

  // ── Acciones contextuales (Fase A) ─────────────────────────────────────
  _accionesHtml(eq) {
    if (!this._ROLES_ACCIONES.includes(window.userRole)) return '';
    const btn = (accion, label, cls = 'btn-ghost') =>
      `<button type="button" class="btn ${cls}" onclick="EquipoFicha._accion('${this._esc(eq.id)}','${accion}')">${label}</button>`;
    const a = [];
    if (eq.estado === 'devuelto_revision') {
      a.push(btn('inspeccion_ok', '✓ Inspección OK → bodega', 'btn-accent'));
      a.push(btn('baja', 'Dar de baja'));
    } else if (eq.estado === 'por_clasificar') {
      a.push(btn('corregir', 'Corregir a bodega', 'btn-accent'));
      a.push(btn('baja', 'Dar de baja'));
    } else if (eq.estado === 'en_bodega') {
      // Un radio que trajo el cliente ya es suyo: no se vende.
      if (window.AsistenteVenta && !EquiposPoolService.propietarioCliente?.(eq)) a.push(btn('vender', 'Registrar venta'));
      a.push(btn('baja', 'Dar de baja'));
    } else if (eq.estado === 'vendido') {
      // Sin esta puerta, una venta mal registrada (factura equivocada, serial
      // tecleado de más) dejaba el radio congelado: `vendido` no tenía acción
      // aquí y el asignador de Almacén lo rechaza. Caso Solís 2026-09-15.
      a.push(btn('anular_venta', 'Anular venta → bodega', 'btn-accent'));
    } else if (eq.estado === 'baja') {
      a.push(btn('reactivar', 'Reactivar → bodega', 'btn-accent'));
    }
    // Corregir ubicación (2026-10-07): hasta hoy la única corrección era "a
    // bodega", y con el radio en la calle eso lo dejaba DISPONIBLE (LIGO,
    // INNOVACIÓN, CEMENTO BAYANO, CONCORD). Bodega declara dónde está.
    if (!['vendido', 'baja'].includes(eq.estado) && EquiposPoolService.corregirUbicacion) {
      a.push(btn('ubicacion', 'Corregir ubicación…'));
    }
    if (eq.verificado === false) a.push(btn('verificar', 'Marcar verificado'));
    // Un conflicto de modelo ya cerrado ("son radios distintos") se reabre
    // desde aquí: la cola de Almacén · Hoy solo muestra pendientes, y este era
    // el único camino de vuelta cuando la decisión resultó equivocada.
    if (eq.serial_compartido && eq.conflicto_revisado === true && window.ConflictosPoolService) {
      a.push(btn('reabrir_conflicto', 'Reabrir conflicto'));
    }
    // Corregir serial desde la ficha (auditoría UX 2026-09-28, flujo f): antes
    // obligaba a salir a equipos.html (~8 pasos). Mismo servicio y la misma
    // revisión + confirmación que allá; vale en cualquier estado.
    a.push(btn('corregir_serial', 'Corregir serial'));
    return a.join('');
  },

  async _accion(docId, accion) {
    const user = firebase.auth().currentUser;
    const doc = await firebase.firestore().collection('equipos_pool').doc(docId).get();
    if (!doc.exists) return;
    const eq = { id: doc.id, ...doc.data() };
    const serial = eq.serial || eq.serial_norm;
    const aviso = (msg, tipo = 'ok') => { if (window.Toast) Toast.show(msg, tipo); };
    try {
      if (accion === 'inspeccion_ok') {
        // Descartado por el taller (Solangel 2026-11-26): aviso con el motivo.
        const desc = window.EquiposDescartadosService ? await EquiposDescartadosService.vigentePara(eq) : null;
        if (desc) {
          if (!await EquiposDescartadosService.confirmarLiberacion(eq)) return;
        } else if (!await Modal.confirm({ title: 'Inspección OK', confirmLabel: 'A bodega', message: `¿Inspección OK? ${serial} regresa a bodega como disponible (tipo Refurbished).` })) return;
        await EquiposPoolService.liberar(eq.id, { notas: 'Inspección OK desde la ficha (Almacén)', esperado: EquiposPoolService.ESTADOS.DEVUELTO, aunDescartado: !!desc }, user);
        aviso(`${serial} → en bodega.`);
      } else if (accion === 'corregir') {
        const motivo = await Modal.prompt({ title: 'Corregir a bodega', confirmLabel: 'Corregir', message: `Corregir ${serial} a bodega — la unidad está físicamente en bodega y su estado era heredado. Motivo (opcional):` });
        if (motivo === null) return;
        await EquiposPoolService.corregirABodega(eq.id, motivo || 'Corrección desde la ficha (Almacén)', user, { esperado: eq.estado || null });
        aviso(`${serial} → en bodega (verificado).`);
      } else if (accion === 'baja') {
        const motivo = await Modal.prompt({ title: 'Dar de baja', confirmLabel: 'Dar de baja', message: `Dar de baja ${serial} — sale de la flota (reversible con "Reactivar"). Motivo (obligatorio):` });
        if (!motivo) return;
        await EquiposPoolService.darDeBaja(eq.id, motivo, user, { esperado: eq.estado || null });
        aviso(`${serial} dado de baja.`);
      } else if (accion === 'reactivar') {
        const motivo = await Modal.prompt({ title: 'Reactivar', confirmLabel: 'Reactivar', message: `Reactivar ${serial} — regresa a bodega como disponible. Motivo:` });
        if (!motivo) return;
        await EquiposPoolService.reactivar(eq.id, motivo, user);
        aviso(`${serial} → en bodega.`);
      } else if (accion === 'anular_venta') {
        const fact = eq.venta?.factura ? ` (factura ${eq.venta.factura})` : '';
        const motivo = await Modal.prompt({
          title: 'Anular venta', confirmLabel: 'Anular venta',
          message: `Anular la venta de ${serial}${fact} — el radio vuelve a bodega`
            + ' y deja de figurar como del cliente. El número de factura se borra'
            + ' de la ficha (queda en el historial). Motivo (obligatorio):',
        });
        if (!motivo) return;
        await EquiposPoolService.anularVenta(eq.id, motivo, user);
        aviso(`${serial} → en bodega (venta anulada).`);
      } else if (accion === 'corregir_serial') {
        const nuevo = await Modal.prompt({
          title: 'Corregir serial',
          message: `Serial actual: ${serial || '¿?'} (${eq.modelo_label || 'modelo ?'}). Escribe el serial CORRECTO tal como aparece en la etiqueta del equipo. La corrección queda en el kardex.`,
          defaultValue: eq.serial || '',
          placeholder: 'Serial correcto',
          confirmLabel: 'Revisar',
        });
        if (nuevo == null) return;
        const limpio = nuevo.trim();
        if (!limpio) { aviso('Serial vacío.', 'warn'); return; }
        if (EquiposPoolService.normalizarSerial(limpio) === EquiposPoolService.normalizarSerial(eq.serial || eq.serial_norm || '')) {
          aviso('Es el mismo serial (solo cambia formato). Nada que corregir.', 'warn'); return;
        }
        const ok = await Modal.confirm({
          title: 'Confirmar corrección',
          message: `${serial || '¿?'} → ${limpio}. La ficha conserva su historia y el movimiento queda en el kardex. Si el serial figura en un contrato vigente, corrígelo también en Seriales del contrato. ¿Aplicar?`,
          confirmLabel: 'Corregir serial',
        });
        if (!ok) return;
        await EquiposPoolService.corregirSerial(eq.id, limpio, 'Corregido desde la ficha (Almacén).', user);
        if (window.SerialField) { SerialField.invalidar(serial); SerialField.invalidar(limpio); }
        aviso(`Serial corregido: ${limpio}`);
      } else if (accion === 'ubicacion') {
        const r = await this._corregirUbicacion(eq, user);
        if (!r) return;
        aviso(r.mensaje);
      } else if (accion === 'verificar') {
        await EquiposPoolService.verificar(eq.id, user);
        aviso(`${serial} marcado como verificado.`);
      } else if (accion === 'reabrir_conflicto') {
        // Todas las fichas del serial vuelven a la cola de pendientes. No se
        // borra la marca: se pone en false y el porqué queda en el kardex.
        const snapG = await firebase.firestore().collection('equipos_pool')
          .where('serial_norm', '==', eq.serial_norm || EquiposPoolService.normalizarSerial(serial)).limit(10).get();
        const grupo = ConflictosPoolService.agrupar(
          snapG.docs.map(d => ({ id: d.id, ...d.data() })), { incluirRevisados: true }).find(g => g.revisado);
        if (!grupo) { aviso('Este serial ya no tiene un conflicto cerrado.', 'warn'); return; }
        const motivo = await Modal.prompt({
          title: 'Reabrir conflicto', confirmLabel: 'Reabrir',
          message: `Las ${grupo.docs.length} fichas del serial ${serial} vuelven a la cola de Conflictos de Almacén · Hoy. ¿Por qué se reabre?`,
          placeholder: 'Ej.: bodega revisó de nuevo y es un solo radio con el modelo mal capturado',
        });
        if (motivo === null) return;
        await ConflictosPoolService.marcarRevisado(grupo, false, `Conflicto reabierto. ${(motivo || '').trim()}`.trim());
        aviso(`${serial}: conflicto devuelto a la cola.`);
      } else if (accion === 'vender') {
        this._cerrar();
        if (window.AsistenteVenta) {
          AsistenteVenta.abrir({ user, serialesPrefill: [serial], onDone: () => { if (typeof this.onCambio === 'function') this.onCambio(); } });
        }
        return;
      } else {
        return;
      }
      await this.abrirPorId(eq.id);                       // re-pinta la ficha ya movida
      if (typeof this.onCambio === 'function') this.onCambio();
    } catch (e) {
      aviso(e.message || String(e), 'bad');
    }
  },

  // ── Corregir ubicación (bodega, 2026-10-07) ────────────────────────────
  // Una hoja: dónde está el radio de verdad (bodega / con el cliente / por
  // revisar / en taller con una orden), quién, y por qué. El servicio hace la
  // transición con kardex `reubicacion`. Devuelve { mensaje } o null si se
  // canceló. Si el radio cuelga de una gestión viva, manda al expediente.
  async _corregirUbicacion(eq, user) {
    const esc = this._esc.bind(this);
    const S = EquiposPoolService;
    const serial = eq.serial || eq.serial_norm || eq.id;
    const estadoActual = eq.estado || '';
    const D = S.DESTINOS_UBICACION;
    const opciones = Object.keys(D).filter(k => k !== estadoActual
      || k === 'en_cliente');   // en_cliente se repite para cambiar la custodia
    const clientePrevio = eq.asignacion?.cliente_nombre || eq.propietario?.cliente_nombre || '';
    const clientePrevioId = eq.asignacion?.cliente_id || eq.propietario?.cliente_id || '';
    const html = `
      <p style="margin:0 0 10px;font-size:var(--fs-body-s);line-height:1.45;">
        <b style="font-family:var(--mono,monospace);">${esc(serial)}</b> · ${esc(eq.modelo_label || 'modelo ?')}
        · ahora: <b>${esc(S.ESTADO_LABELS[estadoActual] || estadoActual || '—')}</b>${eq.asignacion?.contrato_id ? ` (${esc(eq.asignacion.contrato_id)})` : ''}
      </p>
      <p style="margin:0 0 10px;font-size:var(--fs-dense);color:var(--fg-3);line-height:1.45;">
        Dónde está el radio <b>de verdad</b>. No es una deducción del sistema: lo que marques aquí manda sobre lo que decían la orden o el contrato, y queda en el kardex con tu nombre.
      </p>
      <div id="efuDestinos" style="display:flex;flex-direction:column;gap:6px;margin-bottom:10px;">
        ${opciones.map(k => `
          <label style="display:flex;gap:8px;align-items:flex-start;padding:8px 10px;border:1px solid var(--border-subtle,#e5e7eb);border-radius:8px;cursor:pointer;font-size:var(--fs-body-s);">
            <input type="radio" name="efuDestino" value="${esc(k)}" style="margin-top:3px;">
            <span>${esc(D[k])}</span>
          </label>`).join('')}
      </div>
      <div id="efuCliente" style="display:none;margin-bottom:10px;">
        <label style="font-size:var(--fs-dense);color:var(--fg-3);display:block;margin-bottom:4px;">¿Qué cliente lo tiene?</label>
        <input type="text" class="form-input" id="efuClienteInput" placeholder="Nombre del cliente (tiene que existir en Clientes)" value="${esc(clientePrevio)}" style="width:100%;height:36px;" autocomplete="off">
        <div id="efuClienteNota" style="font-size:var(--fs-caption);color:var(--fg-3);margin-top:4px;">
          ${eq.asignacion?.contrato_id ? `Si es el mismo cliente, el radio sigue en el contrato ${esc(eq.asignacion.contrato_id)}. ` : ''}Sin contrato queda en <b>custodia</b> del cliente; el contrato se amarra después desde Almacén · Asignar.
        </div>
      </div>
      <div id="efuOrden" style="display:none;margin-bottom:10px;">
        <label style="font-size:var(--fs-dense);color:var(--fg-3);display:block;margin-bottom:4px;">Número de la orden abierta que lo tiene</label>
        <input type="text" class="form-input" id="efuOrdenInput" placeholder="Ej.: 2026100701" value="${esc(eq.orden_actual_id || '')}" style="width:100%;height:36px;font-family:var(--mono,monospace);" autocomplete="off">
      </div>
      <label style="font-size:var(--fs-dense);color:var(--fg-3);display:block;margin-bottom:4px;">Motivo (obligatorio)</label>
      <textarea class="form-input" id="efuMotivo" rows="2" placeholder="Ej.: el cliente lo tiene desde la programación de agosto; la orden nunca registró la entrega" style="width:100%;resize:vertical;"></textarea>
      <div id="efuAviso" role="alert" style="display:none;margin-top:10px;padding:8px 12px;border:1px solid #FCD34D;background:#FFFBEB;color:#92400E;border-radius:6px;font-size:var(--fs-body-s);"></div>`;

    let clienteSel = clientePrevioId ? { id: clientePrevioId, nombre: clientePrevio } : null;
    let clientes = null;
    const cargarClientes = async (fresh = false) => {
      if (clientes && !fresh) return clientes;
      if (window.AsistenteVenta?._cargarClientesCache) clientes = await AsistenteVenta._cargarClientesCache(fresh);
      else if (window.ClientesService?.getAllClientes) {
        const cs = await ClientesService.getAllClientes({ fresh });
        clientes = cs.map(c => ({ id: c.id, nombre: String(c.nombre || '') }));
      } else clientes = [];
      return clientes;
    };

    const res = await Modal.sheet({
      title: 'Corregir ubicación', icon: 'map-pin', size: 'md',
      html,
      buttons: [{ action: 'cancelar', label: 'Cancelar' }, { action: 'aplicar', label: 'Corregir ubicación', primary: true, icon: 'check' }],
      onMount: (root) => {
        const radios = root.querySelectorAll('input[name="efuDestino"]');
        const bloqueCli = root.querySelector('#efuCliente');
        const bloqueOrd = root.querySelector('#efuOrden');
        const refrescar = () => {
          const v = root.querySelector('input[name="efuDestino"]:checked')?.value;
          bloqueCli.style.display = v === 'en_cliente' ? '' : 'none';
          bloqueOrd.style.display = v === 'en_taller' ? '' : 'none';
          if (v === 'en_cliente') root.querySelector('#efuClienteInput')?.focus();
          if (v === 'en_taller') root.querySelector('#efuOrdenInput')?.focus();
        };
        radios.forEach(r => r.addEventListener('change', refrescar));
        // Combo de clientes cuando la página lo trae (Almacén); si no, el
        // nombre se resuelve exacto contra la lista al aplicar.
        const input = root.querySelector('#efuClienteInput');
        input.addEventListener('input', () => { if (clienteSel && input.value.trim() !== clienteSel.nombre) clienteSel = null; });
        if (window.EntityCombo && input) {
          cargarClientes().then(lista => {
            let refrescado = false;
            const combo = EntityCombo.montar(null, {
              input, items: lista || [], limite: 30,
              id: (c) => c.id, label: (c) => c.nombre, campos: (c) => [c.nombre],
              vacio: (q) => {
                if (!refrescado && q && q.trim().length >= 2) {
                  refrescado = true;
                  cargarClientes(true).then(l => combo.setItems(l || [])).catch(() => {});
                  return '<div class="combo-empty">Buscando en el servidor…</div>';
                }
                return '<div class="combo-empty">No hay un cliente con ese nombre.</div>';
              },
              onSelect: (id, c) => { clienteSel = c ? { id: c.id, nombre: c.nombre } : null; },
            });
          }).catch(e => console.warn('[EquipoFicha] clientes:', e));
        }
      },
      onAction: async (action, root) => {
        if (action !== 'aplicar') return null;
        const avisoEl = root.querySelector('#efuAviso');
        const avisar = (m) => { avisoEl.textContent = m; avisoEl.style.display = ''; return false; };
        const destino = root.querySelector('input[name="efuDestino"]:checked')?.value;
        if (!destino) return avisar('Marca dónde está el radio.');
        const motivo = root.querySelector('#efuMotivo').value.trim();
        if (motivo.length < 8) return avisar('Escribe el motivo (al menos unas palabras: quién lo tiene, desde cuándo, por qué el sistema decía otra cosa).');
        const payload = { destino, motivo };
        if (destino === 'en_cliente') {
          const nombre = root.querySelector('#efuClienteInput').value.trim();
          if (!nombre) return avisar('Escribe el cliente que tiene el radio.');
          if (!clienteSel || clienteSel.nombre !== nombre) {
            const lista = await cargarClientes().catch(() => []);
            const norm = (s) => FMT.normalizeNombre(s);
            const hit = (lista || []).find(c => norm(c.nombre) === norm(nombre));
            if (!hit) return avisar('Ese cliente no existe tal cual en Clientes. Elígelo de la lista.');
            clienteSel = { id: hit.id, nombre: hit.nombre };
          }
          payload.cliente = clienteSel;
        }
        if (destino === 'en_taller') {
          const num = root.querySelector('#efuOrdenInput').value.trim();
          if (!num) return avisar('Escribe el número de la orden.');
          const snap = await firebase.firestore().collection('ordenes_de_servicio').doc(num).get().catch(() => null);
          if (!snap || !snap.exists || snap.data().eliminado === true) return avisar(`No existe la orden ${num}.`);
          const est = snap.data().estado_reparacion || '';
          if (/^(ENTREGADO|CERRADA|ANULADA)/.test(est)) return avisar(`La orden ${num} ya está ${est}; el radio no puede estar "en taller" con ella.`);
          payload.orden = { id: snap.id, numero: snap.id };
        }
        return payload;
      },
    });
    if (!res || res === 'cancelar') return null;

    try {
      const r = await S.corregirUbicacion(eq.id, res, user);
      const label = D[res.destino] || res.destino;
      const extra = res.destino === 'en_cliente'
        ? (r.con_contrato ? ' Sigue en su contrato.' : ' Queda en custodia del cliente, sin contrato.')
        : (r.a_revision ? ` A revisión y no a bodega: lo sustituyó ${r.entrante}.` : '');
      return { mensaje: `${serial} → ${label}.${extra}` };
    } catch (e) {
      if (e?.code === 'gestion-viva') {
        const ir = await Modal.confirm({
          title: 'Este radio está en una gestión abierta',
          message: `${e.message} ¿Abrir el expediente?`, confirmLabel: 'Abrir expediente', cancelLabel: 'Ahora no',
        });
        if (ir) window.location.href = `/almacen/index.html?tab=asignar&g=${encodeURIComponent(e.gestion_id)}&corregir=1`;
        return null;
      }
      throw e;
    }
  },

  // ── Condición particular (petición Solangel 2026-09-04) ────────────────
  // Vive en equipos_condiciones, por serial, aparte del pool: el radio sirve
  // pero arrastra una limitación (auricular dañado, etc.). Aquí se ve la
  // vigente con su historial, se registra una nueva y se levanta cuando el
  // radio se repara de verdad. Las reglas mandan; los roles de abajo solo
  // deciden qué botones pintar.
  _ROLES_CONDICION_LEVANTAR: ['administrador', 'jefe_taller', 'inventario'],
  _ROLES_CONDICION_REGISTRAR: ['administrador', 'jefe_taller', 'inventario', 'tecnico', 'tecnico_operativo', 'recepcion'],

  _rolActual() {
    return window.userRole || (window.APP && APP.state && APP.state.userRole) || '';
  },

  async _condicionHtml(serial) {
    if (typeof EquiposCondicionesService === 'undefined') return '';
    const esc = this._esc.bind(this);
    let c = null;
    try { c = await EquiposCondicionesService.buscarCompleto(serial); } catch (e) { c = null; }
    const rol = this._rolActual();
    const puedeLevantar = this._ROLES_CONDICION_LEVANTAR.includes(rol)
      || (window.OrdenesQC && typeof OrdenesQC.puedeHacerQc === 'function' && OrdenesQC.puedeHacerQc(rol));
    const puedeRegistrar = this._ROLES_CONDICION_REGISTRAR.includes(rol) || puedeLevantar;
    const serialAttr = esc(serial);
    const btnRegistrar = puedeRegistrar
      ? `<button type="button" class="btn btn-ghost btn-sm" onclick="EquipoFicha._registrarCondicion('${serialAttr}')">${c && c.vigente !== false ? 'Corregir la condición' : 'Registrar condición'}</button>`
      : '';

    if (!c || c.vigente === false) {
      // Sin condición vigente: solo el botón (y, si la hubo, la traza).
      const hist = (c && Array.isArray(c.historial) && c.historial.length)
        ? `<details style="margin-top:6px;"><summary style="cursor:pointer; font-size:var(--fs-caption); color:var(--fg-3);">Tuvo una condición, ya levantada (${c.historial.length} movimiento(s))</summary>${this._condicionHistorialHtml(c)}</details>`
        : '';
      if (!btnRegistrar && !hist) return '';
      return `
        <div style="margin:0 0 14px; display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;">
          <div style="font-size:var(--fs-micro); text-transform:uppercase; letter-spacing:.07em; color:var(--fg-3);">Condición particular</div>
          ${btnRegistrar}
        </div>
        ${hist ? `<div style="margin:-8px 0 14px;">${hist}</div>` : ''}`;
    }

    const cuando = this._fecha(c.registrado_at);
    const btnLevantar = puedeLevantar
      ? `<button type="button" class="btn btn-secondary btn-sm" onclick="EquipoFicha._levantarCondicion('${serialAttr}')" title="El radio ya no tiene esta limitación: el aviso deja de salir y queda la traza">Levantar (se resolvió)</button>`
      : '';
    return `
      <div style="margin:0 0 14px; background:#FFFBEB; border:1px solid #FCD34D; border-radius:10px; padding:10px 12px;">
        <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;">
          <div style="font-size:var(--fs-micro); text-transform:uppercase; letter-spacing:.07em; color:#92400E;">⚠ Condición particular vigente</div>
          <div style="display:flex; gap:6px;">${btnRegistrar}${btnLevantar}</div>
        </div>
        <div style="font-size:var(--fs-body-s); color:#78350F; margin-top:4px; line-height:1.5;">${esc(c.condicion)}</div>
        <div style="font-size:var(--fs-caption); color:#92400E; margin-top:4px;">
          ${[c.por_email, cuando, c.orden_id ? `orden ${c.orden_id}` : ''].filter(Boolean).map(esc).join(' · ')}
        </div>
        ${Array.isArray(c.historial) && c.historial.length > 1
          ? `<details style="margin-top:6px;"><summary style="cursor:pointer; font-size:var(--fs-caption); color:#92400E;">Historial (${c.historial.length})</summary>${this._condicionHistorialHtml(c)}</details>`
          : ''}
      </div>`;
  },

  _condicionHistorialHtml(c) {
    const esc = this._esc.bind(this);
    const items = [...(c.historial || [])].reverse().map(h => {
      const f = h.fecha_iso ? new Date(h.fecha_iso).toLocaleString('es-PA', { dateStyle: 'medium', timeStyle: 'short' }) : '';
      const que = h.tipo === 'levantamiento'
        ? `<b>Levantada</b>${h.motivo ? ': ' + esc(h.motivo) : ''}`
        : `<b>Registrada</b>: ${esc(h.condicion || '')}`;
      return `<li style="font-size:var(--fs-caption); line-height:1.5; padding:2px 0;">${que}
        <span style="color:var(--fg-3);">· ${esc(h.por_email || '')}${f ? ' · ' + f : ''}${h.orden_id ? ' · orden ' + esc(h.orden_id) : ''}</span></li>`;
    }).join('');
    return `<ul style="margin:4px 0 0; padding-left:16px;">${items}</ul>`;
  },

  async _registrarCondicion(serial) {
    if (!window.Modal || typeof EquiposCondicionesService === 'undefined') return;
    const texto = await Modal.prompt({
      title: 'Condición particular del equipo',
      message: `El radio ${serial} funciona, pero con una limitación que hay que tener en cuenta antes de asignarlo o de volver a diagnosticarlo. Queda pegada al serial.`,
      placeholder: 'Cuál — ej.: conector de auricular dañado, no repara en taller',
    });
    if (!texto || !texto.trim()) return;
    try {
      await EquiposCondicionesService.registrar({ serial, condicion: texto.trim(), origen: 'ficha' });
      if (window.SerialField) SerialField.invalidar(serial);
      if (window.Toast) Toast.show('Condición registrada', 'ok');
      await this.abrir(serial);
      if (typeof this.onCambio === 'function') this.onCambio();
    } catch (e) {
      if (window.Toast) Toast.show('No se pudo registrar: ' + (e.message || e), 'bad');
    }
  },

  async _levantarCondicion(serial) {
    if (!window.Modal || typeof EquiposCondicionesService === 'undefined') return;
    const motivo = await Modal.prompt({
      title: 'Levantar la condición',
      message: `El aviso sobre ${serial} dejará de salir. El registro no se borra: queda quién la levantó y por qué.`,
      placeholder: 'Motivo (obligatorio) — ej.: se cambió el conector fuera del taller',
    });
    if (!motivo || !motivo.trim()) return;
    try {
      await EquiposCondicionesService.levantar(serial, motivo.trim());
      if (window.SerialField) SerialField.invalidar(serial);
      if (window.Toast) Toast.show('Condición levantada', 'ok');
      await this.abrir(serial);
      if (typeof this.onCambio === 'function') this.onCambio();
    } catch (e) {
      if (window.Toast) Toast.show('No se pudo levantar: ' + (e.message || e), 'bad');
    }
  },

  // Hoja del kit (Modal.sheet, 2026-09-08). Una ficha a la vez: abrir otra
  // cierra la anterior. El id se conserva para quien busque el overlay.
  _render(bodyHtml, footerExtra = '') {
    this._cerrar();
    let api = null;
    Modal.sheet({
      title: 'Ficha del equipo', icon: 'radio', size: 'md',
      html: bodyHtml,
      footerHtml: footerExtra,
      buttons: [{ action: 'cerrar', label: 'Cerrar', primary: true }],
      onMount: (root, a) => {
        api = a; this._api = a;
        root.id = 'equipoFichaOverlay';
        root.addEventListener('click', (e) => { if (e.target.closest('[data-action="cerrar"]')) a.close(null); });
      },
    }).then(() => { if (this._api === api) this._api = null; });
  },

  _cerrar() {
    const api = this._api;
    this._api = null;
    if (api) api.close(null);
  },
};

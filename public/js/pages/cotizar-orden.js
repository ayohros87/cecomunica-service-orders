// @ts-nocheck
// Cotizar orden — formulario manual y directo que parte de la nota de entrega
// con intervenciones: muestra la orden + sus equipos con intervención, permite
// agregar piezas (nº pieza / descripción / cant. / precio) por equipo y genera
// una cotización REAL (borrador COT-AAAA-NNNN) reutilizando todo el módulo de
// cotizaciones (toDoc, totales, correo de aprobación, detalle/impresión/envío).
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = FMT.esc; // helper canónico (core/formatting.js)
  const T = window.CotizacionTotales;

  const params = new URLSearchParams(location.search);
  const ordenId = params.get('id');

  let user = null;
  let rolUsuario = null;     // rol del usuario actual (para textos/avisos)
  let orden = null;
  let esVisita = false;      // VISITA TECNICA: el trabajo vive en informe_visita
  let equipos = [];          // [{ id, serial, modelo, nombre, intervencion }]
  let catalogos = null;      // { clientes, clientesById, ejecutivos, emisor }
  let piezas = [];           // inventario_piezas activas (catálogo + autocompletar)
  let consumosPorEquipo = {};// { [equipoId]: [{ pieza_nombre, sku, qty, precio_unit, tipo }] }

  // Estado del formulario
  let form = {
    clienteId: '',
    ejecutivoId: '',
    fecha: new Date().toISOString().slice(0, 10),
    // La validez de la empresa (admin · Configuración), como en ventas. El 15
    // fijo que había aquí ignoraba esa configuración.
    validezDias: Number(window.EMPRESA_CONFIG?.cotizacion_validez_dias) || 15,
    // Condiciones de una REPARACIÓN (2026-09-25): nada de "tiempo de entrega"
    // ni "forma de pago" de una venta de equipos. Se pueden corregir aquí.
    condiciones: JSON.parse(JSON.stringify(window.CotizacionTaller?.CONDICIONES_TALLER || [])),
    itbmsPct: Math.round(FMT.ITBMS_RATE * 100),
    descuentoPct: 0,
    intro: '',
    // A quién va (vacío = representante y correo de la ficha del cliente).
    dirigidoA: '',
    dirigidoEmail: '',
    dirigidoOrigen: '',   // texto de ayuda: de dónde salió el contacto precargado
  };
  // Líneas de pieza por equipo: { [equipoId]: [{ id, sku, nombre, cant, precio }] }
  const lineas = {};

  const uid = () => 'l' + Math.random().toString(36).slice(2, 9);

  // ── Borrador (autoguardado) ────────────────────────────────────────────────
  // Cada mutación de form/lineas llama touch(); el borrador se persiste con
  // debounce en ordenes_de_servicio/{id}/borradores_cotizacion/{uid} para
  // sobrevivir cierre de pestaña y cambio de dispositivo (los técnicos usan
  // iPad). Se borra al generar la cotización con éxito.
  // Debounce de 2.5 s (auditoría de módulos 2026-09-30, P6): con 600 ms cada
  // pausa entre campo y campo era una escritura del borrador entero (34 por
  // cotización, 679 al mes: la segunda acción más frecuente del sistema por
  // puro ruido). Lo que no alcanza a guardarse por el debounce sale al
  // cambiar de pestaña o ventana (blur / visibilitychange) y al cerrar
  // (pagehide), así que no se pierde nada.
  const DRAFT_DEBOUNCE_MS = 2500;
  const DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // borradores más viejos se descartan
  let draftTimer = null;
  let draftDirty = false;
  // IDs de consumos del técnico ya incorporados a las líneas (por precarga o
  // por los botones "Agregar cobrables"). Viaja en el borrador para que, al
  // restaurar, solo se precarguen los consumos NUEVOS (registrados después).
  let consumosVistos = new Set();
  let draftSinVistos = false; // borrador legacy sin consumos_vistos → no precargar sobre él

  function touch() {
    draftDirty = true;
    clearTimeout(draftTimer);
    draftTimer = setTimeout(saveDraft, DRAFT_DEBOUNCE_MS);
  }

  async function saveDraft() {
    if (!user || !ordenId || !draftDirty) return;
    draftDirty = false;
    try {
      await OrdenesService.setBorradorCotizacion(ordenId, user.uid, {
        form: { ...form },
        lineas: JSON.parse(JSON.stringify(lineas)),
        consumos_vistos: [...consumosVistos],
        orden_id: ordenId,
      });
    } catch (e) {
      draftDirty = true; // reintenta en la próxima mutación
      console.warn('No se pudo autoguardar el borrador:', e);
    }
  }

  async function discardDraft() {
    try { await OrdenesService.deleteBorradorCotizacion(ordenId, user.uid); }
    catch (e) { console.warn('No se pudo borrar el borrador:', e); }
  }

  // Restaura form/lineas desde un borrador guardado (lineas es const: se muta).
  function applyDraft(d) {
    if (d.form && typeof d.form === 'object') form = { ...form, ...d.form };
    Object.keys(lineas).forEach(k => delete lineas[k]);
    if (d.lineas && typeof d.lineas === 'object') {
      Object.entries(d.lineas).forEach(([k, v]) => { if (Array.isArray(v)) lineas[k] = v; });
    }
    const vistos = Array.isArray(d.consumos_vistos) ? d.consumos_vistos : null;
    draftSinVistos = !vistos;
    consumosVistos = new Set(vistos || []);
  }

  // Si hay un borrador reciente del usuario, ofrece restaurarlo; si lo rechaza,
  // se descarta para no volver a preguntar.
  async function maybeRestoreDraft(borradorEnVuelo = null) {
    let d = null;
    try { d = await (borradorEnVuelo || OrdenesService.getBorradorCotizacion(ordenId, user.uid)); }
    catch (e) { console.warn('No se pudo leer el borrador:', e); }
    if (!d) return false;
    const ts = d.updated_at?.toDate?.() || null;
    if (ts && (Date.now() - ts.getTime()) > DRAFT_MAX_AGE_MS) { discardDraft(); return false; }
    const cuando = ts
      ? ts.toLocaleString('es-PA', { dateStyle: 'medium', timeStyle: 'short' })
      : 'una sesión anterior';
    const restaurar = await Modal.confirm({
      title: 'Borrador encontrado',
      message: `Tienes una cotización sin terminar para esta orden (guardada el ${cuando}). ¿Quieres restaurarla?`,
      confirmLabel: 'Restaurar borrador',
      cancelLabel: 'Empezar de cero',
    });
    if (restaurar) { applyDraft(d); return true; }
    discardDraft();
    return false;
  }

  // Flush al salir de la página o al dejar de mirarla si quedó un guardado
  // pendiente del debounce.
  function flushDraft() { if (!draftDirty) return; clearTimeout(draftTimer); saveDraft(); }
  window.addEventListener('pagehide', flushDraft);
  window.addEventListener('blur', flushDraft);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushDraft(); });

  // ── Dedup de equipos (mismo criterio que prepararEquiposParaNota) ──────────
  function prepararEquipos(od) {
    const list = Array.isArray(od?.equipos) ? od.equipos : [];
    const out = [];
    const seen = new Set();
    list.forEach((e) => {
      if (!e || e.eliminado === true) return;
      const serial = String(e.numero_de_serie || '').trim();
      // Mismos fallbacks de campo que el escritor de analytics
      // (ordenes-equipos._modeloNormEquipo) — equipos legacy usan MODEL.
      const modelo = String(e.modelo || e.MODEL || e.modelo_nombre || '').trim();
      const id = String(e.id || '').trim();
      const key = id ? `id:${id}` : `sm:${serial.toLowerCase()}|${modelo.toLowerCase()}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({
        id: id || key,
        serial, modelo,
        marca: String(e.marca || e.fabricante || '').trim(),
        nombre: String(e.nombre || '').trim(),
        intervencion: String(e.trabajo_tecnico || '').trim(),
      });
    });
    return out;
  }

  // ── Render principal ───────────────────────────────────────────────────────
  function render() {
    const fecha = orden.fecha_creacion?.toDate ? orden.fecha_creacion.toDate().toISOString().slice(0, 10) : '—';
    const estado = (orden.estado_reparacion || '').toUpperCase();
    $('cotizarMount').innerHTML = `
      <nav class="app-breadcrumbs" aria-label="Breadcrumb">
        <a href="index.html">Órdenes</a>
        <span class="app-breadcrumbs-sep"><i data-lucide="chevron-right"></i></span>
        <span class="app-breadcrumbs-current">Cotizar ${esc(ordenId)}</span>
      </nav>

      <div class="app-page-header">
        <div>
          <h1>Cotizar orden ${esc(ordenId)}</h1>
          <p>Servicio <strong>${esc(orden.tipo_de_servicio || '—')}</strong> · Creada ${esc(fecha)}${estado ? ' · ' + esc(estado) : ''}</p>
        </div>
        <div class="app-page-header-actions">
          <button class="btn btn-ghost" id="btnCancelar"><i data-lucide="x"></i> Cancelar</button>
          <button class="btn btn-secondary" id="btnPreview"><i data-lucide="eye"></i> Vista previa</button>
          <button class="btn btn-primary" id="btnGenerar"><i data-lucide="receipt"></i> Preparar cotización</button>
        </div>
      </div>

      <div class="cc-editor-grid">
        <div>
          <!-- Cliente y datos -->
          <div class="cc-panel">
            <div class="cc-panel-head"><h3><i data-lucide="building-2"></i> Cliente y datos</h3></div>
            <div class="cc-panel-body" id="panelCliente"></div>
          </div>

          <!-- Equipos + piezas -->
          <div class="cc-panel">
            <div class="cc-panel-head">
              <h3><i data-lucide="package"></i> Equipos e intervenciones</h3>
              <span id="equiposMeta" style="font-size:var(--fs-caption); color:var(--fg-3);"></span>
            </div>
            <div class="cc-panel-body" id="panelEquipos"></div>
          </div>
        </div>

        <!-- Sidebar resumen -->
        <div class="cc-summary">
          <div class="cc-panel">
            <div class="cc-panel-head"><h3><i data-lucide="calculator"></i> Resumen</h3></div>
            <div class="cc-panel-body" id="panelResumen"></div>
          </div>
        </div>
      </div>
    `;

    renderCliente();
    renderEquipos();
    renderResumen();
    $('btnCancelar').addEventListener('click', () => { location.href = 'index.html'; });
    $('btnGenerar').addEventListener('click', generar);
    $('btnPreview').addEventListener('click', abrirPreview);
    if (typeof lucide !== 'undefined') lucide.createIcons();
  }

  // ── Consumos del taller (piezas registradas por el técnico) ────────────────
  // Indexados por equipoId; se intenta casar por id y, como respaldo, por serial
  // (equipos legacy sin id guardaban consumos bajo el número de serie).
  function consumosDe(eq) {
    return consumosPorEquipo[eq.id] || consumosPorEquipo[eq.serial] || [];
  }

  // Contacto de Reparaciones recordado: el "Atención a" y el correo de la
  // última cotización de taller del cliente. Solo llena lo que está vacío
  // (un borrador restaurado o lo que se tecleó mandan). Best-effort: si el
  // rol no puede listar cotizaciones ajenas, se queda con la ficha.
  async function precargarContactoTaller() {
    if (!form.clienteId || form.dirigidoA || form.dirigidoEmail) return false;
    const clienteAlPedir = form.clienteId;
    let ultima = null;
    try { ultima = await CotizacionesService.ultimaDeTallerPorCliente(clienteAlPedir); }
    catch (e) { console.warn('[cotizar-orden] sin contacto de taller previo:', e?.code || e); return false; }
    if (!ultima || form.clienteId !== clienteAlPedir || form.dirigidoA || form.dirigidoEmail) return false;
    const cli = catalogos?.clientesById?.[form.clienteId] || {};
    const a = String(ultima.dirigido_a || '').trim(), em = String(ultima.dirigido_email || '').trim();
    // Si lo último fue exactamente la ficha, no hay nada que recordar.
    if ((!a || a === (cli.representante || '')) && (!em || em === (cli.email || ''))) return false;
    form.dirigidoA = a; form.dirigidoEmail = em;
    form.dirigidoOrigen = `Contacto de la última cotización de taller (${ultima.cotizacion_id || ultima.id}). Cámbialo si va a otra persona.`;
    return true;
  }

  // ── Cliente / meta ─────────────────────────────────────────────────────────
  function renderCliente() {
    const cli = catalogos.clientesById[form.clienteId] || {};
    const sinCliente = !form.clienteId;
    $('panelCliente').innerHTML = `
      ${sinCliente ? `<div class="form-hint" style="color:#92400e; background:#fffbeb; border:1px solid #fde68a; border-radius:6px; padding:6px 8px; margin-bottom:10px; font-size:var(--fs-caption);">
        Esta orden no tiene un cliente vinculado. Selecciona uno para poder generar la cotización.
      </div>` : ''}
      <div class="form-field">
        <label class="form-label">Cliente (Para) <span class="req"></span></label>
        <div id="comboCliente"></div>
        <div class="cc-dp-ln" style="margin-top:8px;">
          ${cli.representante ? `<b>Representante:</b> ${esc(cli.representante)}<br>` : ''}
          RUC <span class="mono">${esc(cli.ruc || '—')}</span> · Tel <span class="mono">${esc(cli.tel || '—')}</span><br>
          ${esc(cli.email || '')}
        </div>
      </div>

      <!-- A quién va (2026-10-13, Solangel): el contacto de Reparaciones no es
           el de Ventas, y antes había que editar la cotización ya creada solo
           para cambiarlo. Se precarga con el de la última cotización de taller
           de este cliente; vacío = el representante y el correo de la ficha. -->
      <div class="cc-meta-grid" style="margin-top:12px;">
        <div class="form-field">
          <label class="form-label">Atención a</label>
          <input type="text" class="form-input" id="inpDirigidoA" value="${esc(form.dirigidoA || '')}" placeholder="${esc(cli.representante || 'Nombre del contacto')}" autocomplete="off">
        </div>
        <div class="form-field">
          <label class="form-label">Correo del destinatario</label>
          <input type="email" class="form-input" id="inpDirigidoEmail" value="${esc(form.dirigidoEmail || '')}" placeholder="${esc(cli.email || 'correo@empresa.com')}" autocomplete="off">
        </div>
      </div>
      <div class="form-hint" id="hintDirigido" style="font-size:var(--fs-caption); color:var(--fg-3); margin-top:-6px;">${esc(form.dirigidoOrigen || 'Si lo dejas vacío va al representante y al correo de la ficha del cliente.')}</div>

      <div class="cc-meta-grid" style="margin-top:16px;">
        <div class="form-field">
          <label class="form-label">Fecha</label>
          <input type="date" class="form-input" id="inpFecha" value="${esc(form.fecha)}">
        </div>
        <div class="form-field">
          <label class="form-label">Validez (días)</label>
          <input type="number" class="form-input" id="inpValidez" min="1" value="${esc(form.validezDias)}">
        </div>
        <div class="form-field">
          <label class="form-label">Ejecutivo (firmante)</label>
          <select class="form-select" id="selEjec">
            <option value="">—</option>
            ${catalogos.ejecutivos.map(e => `<option value="${esc(e.id)}" ${e.id === form.ejecutivoId ? 'selected' : ''}>${esc(e.nombre)}</option>`).join('')}
          </select>
        </div>
      </div>

      <div class="form-field" style="margin-top:16px;">
        <label class="form-label">Texto de introducción</label>
        <textarea class="form-textarea" rows="2" id="inpIntro">${esc(form.intro)}</textarea>
      </div>

      <div class="form-field" style="margin-top:16px;">
        <label class="form-label">Condiciones del servicio</label>
        <div id="condRows" style="display:flex; flex-direction:column; gap:6px;">
          ${(form.condiciones || []).map((c, i) => `
            <div style="display:flex; gap:6px; align-items:center;">
              <input class="form-input" style="flex:0 0 38%;" data-cond-k="${i}" value="${esc(c.k)}" placeholder="Ej.: Garantía de la reparación">
              <input class="form-input" style="flex:1;" data-cond-v="${i}" value="${esc(c.v)}" placeholder="Ej.: 30 días sobre el trabajo realizado">
              <button type="button" class="btn btn-ghost btn-icon btn-sm" data-cond-del="${i}" title="Quitar esta condición"><i data-lucide="x"></i></button>
            </div>`).join('')}
        </div>
        <button type="button" class="btn btn-ghost btn-sm" id="btnCondAdd" style="margin-top:6px;"><i data-lucide="plus"></i> Agregar condición</button>
        <div class="form-hint" style="font-size:var(--fs-caption); color:var(--fg-3); margin-top:4px;">
          Es lo que el cliente lee en el documento. Las de venta (tiempo de entrega, forma de pago…) no aplican a una reparación.</div>
      </div>
    `;

    CotState.mountClienteCombo('comboCliente', {
      clientes: catalogos.clientes,
      selectedId: form.clienteId,
      onSelect: (newId) => {
        form.clienteId = newId;
        const cli2 = catalogos.clientesById[form.clienteId];
        if (cli2) form.itbmsPct = cli2.itbms_exento ? 0 : Math.round(FMT.ITBMS_RATE * 100);
        // Otro cliente, otro contacto: se vuelve a buscar el de su taller.
        form.dirigidoA = ''; form.dirigidoEmail = ''; form.dirigidoOrigen = '';
        touch();
        renderCliente(); renderResumen();
        precargarContactoTaller().then((hubo) => { if (hubo) renderCliente(); });
      },
    });
    $('inpFecha').addEventListener('change', (e) => { form.fecha = e.target.value; touch(); });
    $('inpValidez').addEventListener('input', (e) => { form.validezDias = Number(e.target.value || 0); touch(); });
    $('selEjec').addEventListener('change', (e) => { form.ejecutivoId = e.target.value; touch(); });
    $('inpIntro').addEventListener('input', (e) => { form.intro = e.target.value; touch(); });
    $('inpDirigidoA').addEventListener('input', (e) => { form.dirigidoA = e.target.value; form.dirigidoOrigen = ''; touch(); });
    $('inpDirigidoEmail').addEventListener('input', (e) => { form.dirigidoEmail = e.target.value; form.dirigidoOrigen = ''; touch(); });
    const pc = $('panelCliente');
    pc.querySelectorAll('[data-cond-k]').forEach(inp => inp.addEventListener('input', (e) => {
      form.condiciones[Number(e.target.dataset.condK)].k = e.target.value; touch();
    }));
    pc.querySelectorAll('[data-cond-v]').forEach(inp => inp.addEventListener('input', (e) => {
      form.condiciones[Number(e.target.dataset.condV)].v = e.target.value; touch();
    }));
    pc.querySelectorAll('[data-cond-del]').forEach(b => b.addEventListener('click', () => {
      form.condiciones.splice(Number(b.dataset.condDel), 1); touch(); renderCliente();
    }));
    $('btnCondAdd').addEventListener('click', () => {
      form.condiciones.push({ k: '', v: '' }); touch(); renderCliente();
      pc.querySelector(`[data-cond-k="${form.condiciones.length - 1}"]`)?.focus();
    });
    pintarIconos(pc);
  }

  // ¿Este radio ya va a REPOSICIÓN POR DAÑO? Entonces se cobra la reposición
  // (su propia cotización, la arma el sistema al aprobarse) y no una
  // reparación encima: el aviso está para no cobrarle dos veces al cliente.
  function reposicionDe(eq) {
    const k = window.Serial?.norm ? Serial.norm(eq.serial) : String(eq.serial || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const m = (orden?.reemplazos_propuestos || {})[k];
    return m && m.causa === 'dano_cliente' ? m : null;
  }

  // ── Equipos + líneas de pieza ──────────────────────────────────────────────
  function renderEquipos() {
    $('equiposMeta').textContent = equipos.length + (equipos.length === 1 ? ' equipo' : ' equipos');
    const cont = $('panelEquipos');
    if (!equipos.length) {
      cont.innerHTML = '<div class="co-empty">Esta orden no tiene equipos.</div>';
      return;
    }
    cont.innerHTML = equipos.map(eq => equipoHtml(eq)).join('');
    cont.querySelectorAll('.co-equipo').forEach(wrap => bindEquipo(wrap));
    pintarIconos(cont);
  }

  function equipoHtml(eq) {
    const ls = lineas[eq.id] || [];
    const filas = ls.map(l => lineaHtml(eq.id, l)).join('');
    const cons = consumosDe(eq);
    const cobrables = cons.filter(c => (c.tipo || 'cobro') === 'cobro').length;
    const consHtml = cons.length ? `
      <div class="co-consumos">
        <div class="co-consumos-hd">
          <strong><i data-lucide="wrench"></i> Piezas / accesorios registrados por el técnico</strong>
          ${cobrables ? `<button class="btn btn-secondary btn-sm" data-add-cons-all="${esc(eq.id)}"><i data-lucide="plus"></i> Agregar cobrables (${cobrables})</button>` : ''}
        </div>
        <ul class="co-consumos-list">
          ${cons.map((c, i) => `<li>
            <span class="co-cons-main">${esc(c.pieza_nombre || 'Pieza')}${c.sku ? ' · <span class="mono">' + esc(c.sku) + '</span>' : ''}</span>
            <span class="co-cons-meta">${Number(c.qty || 0)} × ${FMT.money(c.precio_unit || 0)} <span class="co-cons-tipo tipo-${esc(c.tipo || 'cobro')}">${esc(c.tipo || 'cobro')}</span>${c.fuera_catalogo ? ' <span class="co-cons-tipo tipo-fc" title="El técnico la escribió a mano: no está en el catálogo de piezas">fuera de catálogo</span>' : ''}</span>
            <button class="btn btn-ghost btn-icon btn-sm" data-add-cons="${esc(eq.id)}" data-cons-idx="${i}" title="Agregar a la cotización"><i data-lucide="plus"></i></button>
          </li>`).join('')}
        </ul>
      </div>` : '';
    return `
      <div class="co-equipo" data-eq="${esc(eq.id)}">
        <div class="co-equipo-hd">
          <span class="serie">Serie: ${esc(eq.serial || '—')}</span>
          <span class="modelo">Modelo: ${esc(eq.modelo || '—')}</span>
          <button class="btn btn-ghost btn-sm co-cat-btn" data-cat="${esc(eq.id)}" style="margin-left:auto;"><i data-lucide="puzzle"></i> Catálogo de piezas</button>
        </div>
        <div class="co-interv ${eq.intervencion ? '' : 'vacia'}">
          <strong>Intervención:</strong> ${eq.intervencion ? esc(eq.intervencion) : 'Sin intervención registrada'}
        </div>
        ${reposicionDe(eq) ? `<div class="form-hint" style="margin:8px 0; padding:8px 10px; border-radius:6px; background:#FFFBEB; border:1px solid #FDE68A; color:#92400e; font-size:var(--fs-caption);">
          <b>Este radio va a reposición por daño</b> (${esc(reposicionDe(eq).gestion_id || '')}): la reposición se cobra en su propia cotización.
          No le agregues la reparación aquí, o se le cobraría dos veces.</div>` : ''}
        ${consHtml}
        <table class="co-lineas">
          <thead>
            <tr>
              <th class="co-w-sku">Nº pieza</th>
              <th>Descripción</th>
              <th class="co-w-cant num">Cant.</th>
              <th class="co-w-precio num">Precio</th>
              <th class="co-w-total num">Total</th>
              <th class="co-w-acc"></th>
            </tr>
          </thead>
          <tbody data-rows="${esc(eq.id)}">${filas || ''}</tbody>
        </table>
        <button class="btn btn-secondary btn-sm" data-add="${esc(eq.id)}" style="margin-top:8px;"><i data-lucide="plus"></i> Agregar pieza</button>
      </div>
    `;
  }

  function lineaHtml(eqId, l) {
    const total = FMT.money(Number(l.cant || 0) * Number(l.precio || 0));
    return `
      <tr data-line="${esc(l.id)}">
        <td class="co-cell-rel">
          <input class="form-input co-sku" value="${esc(l.sku)}" placeholder="SKU / Nº" autocomplete="off">
          <div class="co-pza-pop" hidden></div>
        </td>
        <td><input class="form-input co-desc" value="${esc(l.nombre)}" placeholder="Descripción de la pieza/servicio"></td>
        <td class="num"><input class="form-input num co-cant" type="number" min="0" step="1" value="${esc(l.cant)}"></td>
        <td class="num"><input class="form-input num co-precio" type="number" min="0" step="0.01" value="${esc(l.precio)}"></td>
        <td class="num co-total">${total}</td>
        <td class="num"><button class="btn btn-ghost btn-icon btn-sm co-del" title="Quitar"><i data-lucide="trash-2"></i></button></td>
      </tr>
    `;
  }

  function bindEquipo(wrap) {
    const eqId = wrap.dataset.eq;
    const eq = equipos.find(x => x.id === eqId);
    wrap.querySelector('[data-add]')?.addEventListener('click', () => {
      (lineas[eqId] = lineas[eqId] || []).push({ id: uid(), sku: '', nombre: '', cant: 1, precio: 0 });
      touch();
      renderEquipos(); renderResumen();
      // Foco en la última fila agregada de este equipo (tras el re-render)
      const w2 = [...document.querySelectorAll('.co-equipo')].find(x => x.dataset.eq === eqId);
      w2?.querySelector('tbody')?.lastElementChild?.querySelector('.co-sku')?.focus();
    });
    // Catálogo de piezas (facturación) para este equipo
    wrap.querySelector('[data-cat]')?.addEventListener('click', () => abrirCatalogo(eqId));
    // Consumos del técnico → agregar a la cotización
    wrap.querySelectorAll('[data-add-cons]').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.consIdx);
        const c = eq ? consumosDe(eq)[idx] : null;
        if (c) { addConsumoLine(eqId, c); }
      });
    });
    wrap.querySelector('[data-add-cons-all]')?.addEventListener('click', () => {
      if (!eq) return;
      consumosDe(eq).filter(c => (c.tipo || 'cobro') === 'cobro').forEach(c => addConsumoLine(eqId, c, { silent: true }));
      renderEquipos(); renderResumen();
      Toast.show('Piezas cobrables agregadas', 'ok');
    });
    // Drop target para arrastrar piezas del catálogo a este equipo
    wrap.addEventListener('dragover', (e) => {
      if (e.dataTransfer?.types?.includes('text/pieza-id')) { e.preventDefault(); wrap.classList.add('co-drop'); }
    });
    wrap.addEventListener('dragleave', (e) => { if (!wrap.contains(e.relatedTarget)) wrap.classList.remove('co-drop'); });
    wrap.addEventListener('drop', (e) => {
      const pid = e.dataTransfer?.getData('text/pieza-id');
      wrap.classList.remove('co-drop');
      if (!pid) return;
      e.preventDefault();
      const p = piezas.find(x => x.id === pid);
      if (p) addPiezaLine(eqId, p);
    });
    wrap.querySelectorAll('tr[data-line]').forEach(row => bindLinea(eqId, row));
  }

  // Agrega una línea a partir de una pieza del catálogo (inventario_piezas).
  function addPiezaLine(eqId, p, { silent } = {}) {
    (lineas[eqId] = lineas[eqId] || []).push({
      id: uid(), sku: p.sku || '', nombre: p.nombre || p.descripcion || 'Pieza',
      cant: 1, precio: Number(p.precio_venta || 0),
    });
    touch();
    if (!silent) { renderEquipos(); renderResumen(); Toast.show('Pieza agregada a la cotización', 'ok'); }
  }

  // Agrega una línea a partir de un consumo registrado por el técnico.
  function addConsumoLine(eqId, c, { silent } = {}) {
    (lineas[eqId] = lineas[eqId] || []).push({
      id: uid(), sku: c.sku || '', nombre: c.pieza_nombre || 'Pieza',
      cant: Number(c.qty || 1), precio: Number(c.precio_unit || 0),
    });
    if (c.id) consumosVistos.add(c.id); // el borrador recuerda qué consumos ya entraron
    touch();
    if (!silent) { renderEquipos(); renderResumen(); Toast.show('Pieza agregada a la cotización', 'ok'); }
  }

  function bindLinea(eqId, row) {
    const lineId = row.dataset.line;
    const get = () => (lineas[eqId] || []).find(x => x.id === lineId);
    const recalc = () => {
      const l = get(); if (!l) return;
      row.querySelector('.co-total').textContent = FMT.money(Number(l.cant || 0) * Number(l.precio || 0));
      renderResumen();
    };
    const skuInput = row.querySelector('.co-sku');
    skuInput.addEventListener('input', (e) => { const l = get(); if (l) l.sku = e.target.value; touch(); openPop(row, eqId, lineId, e.target.value); });
    skuInput.addEventListener('focus', (e) => openPop(row, eqId, lineId, e.target.value));
    skuInput.addEventListener('keydown', (e) => onPopKeydown(e, row, eqId, lineId));
    row.querySelector('.co-desc').addEventListener('input', (e) => { const l = get(); if (l) l.nombre = e.target.value; touch(); });
    row.querySelector('.co-cant').addEventListener('input', (e) => { const l = get(); if (l) l.cant = Number(e.target.value || 0); touch(); recalc(); });
    row.querySelector('.co-precio').addEventListener('input', (e) => { const l = get(); if (l) l.precio = Number(e.target.value || 0); touch(); recalc(); });
    row.querySelector('.co-del').addEventListener('click', () => {
      lineas[eqId] = (lineas[eqId] || []).filter(x => x.id !== lineId);
      touch();
      renderEquipos(); renderResumen();
    });
  }

  // ── Autocompletar piezas (inventario_piezas activas) ───────────────────────
  // Cuántas piezas ofrece el autocompletar. Eran 8 y con un catálogo de
  // accesorios (baterías y antenas de decenas de modelos) el resultado correcto
  // se caía de la lista.
  const MAX_SUGERENCIAS = 12;

  function buscarPiezas(term) {
    // MISMO buscador que usa el técnico en el modal de materiales de la orden
    // (ordenes-equipos.js → PiezaSearch.search). Aquí había un segundo matcher,
    // más pobre: solo nombre y SKU. Buscar "hp786" o "hytera" no devolvía nada
    // aunque la pieza los tuviera en `equipos_asociados` o en `marca` — y una
    // búsqueda que no encuentra es exactamente lo que lleva a teclear el número
    // de pieza a mano.
    if (typeof PiezaSearch !== 'undefined') {
      return PiezaSearch.search(piezas, term, MAX_SUGERENCIAS);
    }
    const q = (term || '').trim().toLowerCase();
    if (!q) return [];
    return piezas
      .filter(p => (p.nombre || '').toLowerCase().includes(q) || (p.sku || '').toLowerCase().includes(q))
      .slice(0, MAX_SUGERENCIAS);
  }
  function openPop(row, eqId, lineId, term) {
    const pop = row.querySelector('.co-pza-pop');
    const matches = buscarPiezas(term);
    if (!matches.length) {
      // Antes el popover simplemente se escondía. Sin señal, el técnico no
      // sabía si el catálogo no tiene la pieza o si escribió mal, y seguía de
      // largo escribiéndola a mano. Decirlo permite avisar a inventario.
      const q = (term || '').trim();
      if (q.length < 2) { pop.hidden = true; pop.innerHTML = ''; return; }
      pop.innerHTML = `<div class="co-pza-item co-pza-vacio" style="cursor:default;">
          <span>Sin coincidencias en el catálogo</span>
          <span class="meta">se escribirá a mano — avisa a inventario para darla de alta</span>
        </div>`;
      pop.hidden = false;
      return;
    }
    pop.innerHTML = matches.map((p, i) => {
      // Marca y categoría desambiguan entre accesorios casi homónimos
      // ("Batería" de seis modelos distintos). El stock evita cotizar algo que
      // bodega no tiene.
      const ctx = [p.marca, p.categoria].filter(Boolean).join(' · ');
      const stock = p.sin_control_inventario ? '' : ` · stock ${Number(p.cantidad || 0)}`;
      return `
      <div class="co-pza-item${i === 0 ? ' active' : ''}" data-pid="${esc(p.id)}"
           title="${esc([p.nombre, p.descripcion].filter(Boolean).join(' — '))}">
        <span>${esc(p.nombre || '—')}</span>
        <span class="meta">${esc(p.sku || '')}${ctx ? ' · ' + esc(ctx) : ''} · ${FMT.money(p.precio_venta || 0)}${esc(stock)}</span>
      </div>`;
    }).join('');
    pop.hidden = false;
    pop.querySelectorAll('.co-pza-item[data-pid]').forEach(el => {
      el.addEventListener('mousedown', (ev) => { ev.preventDefault(); pickPieza(row, eqId, lineId, el.dataset.pid); });
    });
  }
  function pickPieza(row, eqId, lineId, pid) {
    const p = piezas.find(x => x.id === pid);
    if (!p) return;
    const l = (lineas[eqId] || []).find(x => x.id === lineId);
    if (!l) return;
    l.sku = p.sku || '';
    l.nombre = p.nombre || l.nombre;
    if (Number(p.precio_venta || 0) > 0) l.precio = Number(p.precio_venta);
    row.querySelector('.co-sku').value = l.sku;
    row.querySelector('.co-desc').value = l.nombre;
    row.querySelector('.co-precio').value = l.precio;
    row.querySelector('.co-total').textContent = FMT.money(Number(l.cant || 0) * Number(l.precio || 0));
    row.querySelector('.co-pza-pop').hidden = true;
    touch();
    renderResumen();
  }
  function onPopKeydown(e, row, eqId, lineId) {
    const pop = row.querySelector('.co-pza-pop');
    if (pop.hidden) return;
    // Solo las filas seleccionables: el aviso de "sin coincidencias" es texto,
    // y sin este filtro Enter intentaba elegirlo (pickPieza con pid undefined).
    const items = [...pop.querySelectorAll('.co-pza-item[data-pid]')];
    if (!items.length) { if (e.key === 'Escape') pop.hidden = true; return; }
    const idx = items.findIndex(el => el.classList.contains('active'));
    if (e.key === 'ArrowDown') { e.preventDefault(); const n = Math.min(idx + 1, items.length - 1); items.forEach(i => i.classList.remove('active')); items[n]?.classList.add('active'); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); const n = Math.max(idx - 1, 0); items.forEach(i => i.classList.remove('active')); items[n]?.classList.add('active'); }
    else if (e.key === 'Enter') { e.preventDefault(); const act = items.find(i => i.classList.contains('active')); if (act) pickPieza(row, eqId, lineId, act.dataset.pid); }
    else if (e.key === 'Escape') { pop.hidden = true; }
  }
  // Cierra popovers al click fuera
  document.addEventListener('mousedown', (e) => {
    document.querySelectorAll('.co-cell-rel').forEach(cell => {
      if (!cell.contains(e.target)) { const p = cell.querySelector('.co-pza-pop'); if (p) p.hidden = true; }
    });
  });

  // ── Resumen / totales ──────────────────────────────────────────────────────
  function itemsDeForm() {
    // Aplana las líneas por equipo en renglones de cotización, en orden de equipo.
    //
    // El renglón lleva ADEMÁS `equipo` (id, serial, modelo, intervención) como
    // dato estructurado. Antes el equipo solo sobrevivía como texto dentro de
    // `spec` ("Equipo: Serie … · Modelo …"), así que el documento que ve el
    // cliente era un bloque plano con ese contexto repetido en gris bajo cada
    // fila, y agrupar exigía parsear el string (lo hacía el correo de
    // aprobación, partiendo por `spec`). `spec` se conserva tal cual para las
    // cotizaciones ya emitidas y para el editor manual, que lo edita a mano.
    const items = [];
    equipos.forEach(eq => {
      (lineas[eq.id] || []).forEach(l => {
        const tieneContenido = (l.sku || '').trim() || (l.nombre || '').trim() || Number(l.precio) > 0;
        if (!tieneContenido) return;
        const ctx = `Equipo: Serie ${eq.serial || '—'} · Modelo ${eq.modelo || '—'}` +
          (eq.intervencion ? ` · Intervención: ${eq.intervencion}` : '');
        items.push({
          id: CotState.uid(),
          modelo: (l.sku || '').trim(),
          nombre: (l.nombre || '').trim() || (l.sku || '').trim() || 'Pieza',
          spec: ctx,
          equipo: {
            id: String(eq.id || ''),
            serial: eq.serial || '',
            modelo: eq.modelo || '',
            marca: eq.marca || '',
            intervencion: eq.intervencion || '',
          },
          cant: Number(l.cant || 0),
          precio: Number(l.precio || 0),
          desc: 0,
        });
      });
    });
    return items;
  }

  function uiActual() {
    return {
      items: itemsDeForm(),
      descuentoPct: Number(form.descuentoPct || 0),
      itbmsPct: Number(form.itbmsPct || 0),
    };
  }

  function renderResumen() {
    const t = T.calcTotales(uiActual());
    const cli = catalogos.clientesById[form.clienteId] || {};
    const itbmsRatePct = Math.round(FMT.ITBMS_RATE * 100);
    const exentoHint = cli.itbms_exento
      ? `<span class="form-hint" style="font-size:var(--fs-micro); color:var(--accent-text);">Cliente exento de ITBMS</span>` : '';
    $('panelResumen').innerHTML = `
      <div class="cc-sum-controls">
        <div class="form-field">
          <label class="form-label">Descuento global %</label>
          <input type="number" class="form-input" id="inpDesc" min="0" max="100" value="${esc(form.descuentoPct)}">
        </div>
        <div class="form-field">
          <label class="form-label">ITBMS</label>
          <select class="form-select" id="selItbms">
            <option value="${itbmsRatePct}" ${form.itbmsPct > 0 ? 'selected' : ''}>${itbmsRatePct}%</option>
            <option value="0" ${form.itbmsPct === 0 ? 'selected' : ''}>0% (exento)</option>
          </select>
          ${exentoHint}
        </div>
      </div>
      <div class="cc-sum-row"><span>Subtotal</span><span class="v">${FMT.money(t.subtotal)}</span></div>
      ${form.descuentoPct > 0 ? `<div class="cc-sum-row disc"><span>Descuento (${form.descuentoPct}%)</span><span class="v">−${FMT.money(t.descGlobal)}</span></div>` : ''}
      <div class="cc-sum-row"><span>${form.itbmsPct > 0 ? 'ITBMS (' + form.itbmsPct + '%)' : 'ITBMS exento'}</span><span class="v">${FMT.money(t.itbms)}</span></div>
      <div class="cc-sum-total"><span class="lbl">Total</span><span class="v">${FMT.money(t.total)}</span></div>

      <div style="display:flex; flex-direction:column; gap:8px; margin-top:20px;">
        <button class="btn btn-secondary" id="btnPreview2" style="width:100%;"><i data-lucide="eye"></i> Vista previa</button>
        <button class="btn btn-primary" id="btnGenerar2" style="width:100%;"><i data-lucide="receipt"></i> Preparar cotización</button>
      </div>
      <p class="form-hint" style="font-size:var(--fs-micro); color:var(--fg-3); margin-top:10px; line-height:1.5;">
        Se creará una cotización en borrador y se notificará a los aprobadores configurados para su revisión y envío al cliente. La <b>vista previa</b> no guarda ni notifica.
      </p>
    `;
    $('inpDesc').addEventListener('input', (e) => { form.descuentoPct = Number(e.target.value || 0); touch(); renderResumen(); });
    $('selItbms').addEventListener('change', (e) => { form.itbmsPct = Number(e.target.value); touch(); renderResumen(); });
    $('btnGenerar2').addEventListener('click', generar);
    $('btnPreview2').addEventListener('click', abrirPreview);
    pintarIconos($('panelResumen'));
  }

  // ── Generar la cotización (borrador real) ──────────────────────────────────
  let generando = false;
  async function generar(ev) {
    if (generando) return;
    if (!form.clienteId) { Toast.show('Selecciona un cliente.', 'warn'); return; }
    const items = itemsDeForm();
    if (!items.length) { Toast.show('Agrega al menos una pieza con precio.', 'warn'); return; }

    // "Generando…" en el botón tocado (auditoría UX 2026-09-28, T3): sin
    // texto de espera el usuario volvía a tocar. `generando` sigue siendo el
    // candado entre los dos botones (barra superior y panel lateral).
    const btn = ev?.currentTarget || null;
    const candado = window.withBusy || ((_b, fn) => fn());
    generando = true;
    return candado(btn, async () => {
    try {
      const ui = CotState.nuevaCotizacion({ ejecutivoId: form.ejecutivoId, clienteId: form.clienteId });
      ui.id = await CotState.nextCotizacionId();
      ui.estado = 'borrador';
      ui.fecha = form.fecha;
      ui.validezDias = Number(form.validezDias || 15);
      ui.itbmsPct = Number(form.itbmsPct || 0);
      ui.descuentoPct = Number(form.descuentoPct || 0);
      // A quién va: vacío → toDoc cae al representante y correo de la ficha.
      ui.dirigido_a = String(form.dirigidoA || '').trim();
      ui.dirigido_email = String(form.dirigidoEmail || '').trim();
      ui.intro = form.intro || (esVisita
        ? `Cotización correspondiente a la visita técnica${orden.visita?.sitio ? ' en ' + orden.visita.sitio : ''} (orden ${ordenId}).`
        : `Cotización correspondiente a la orden de servicio ${ordenId}.`);
      ui.items = items;
      // Condiciones del SERVICIO, las que quedaron en pantalla (sin filas vacías).
      ui.condiciones = (form.condiciones || [])
        .map(c => ({ k: String(c.k || '').trim(), v: String(c.v || '').trim() }))
        .filter(c => c.k && c.v);
      ui.creado_por_uid = user.uid;
      ui.creado_por_email = user.email || null;

      const doc = CotState.toDoc(ui, { catalogos });
      doc.fecha_creacion = firebase.firestore.FieldValue.serverTimestamp();
      doc.fecha_modificacion = firebase.firestore.FieldValue.serverTimestamp();
      // Trazabilidad orden ↔ cotización
      doc.orden_id = ordenId;
      doc.origen = 'orden';

      // Solo pide aprobación si quien la prepara NO puede aprobarla: la jefa de
      // taller se mandaba la solicitud a sí misma. El flag queda estampado
      // (señal SAP y rules) — auditoría UX 2026-09-28, #13.
      const puedeAprobar = typeof puedeAprobarCotizacion === 'function' && puedeAprobarCotizacion(rolUsuario, doc);
      doc.requiere_aprobacion = !puedeAprobar;
      const ref = await CotizacionesService.addCotizacion(doc);

      // La cotización ya existe: el borrador de autoguardado sobra.
      clearTimeout(draftTimer);
      draftDirty = false;
      await discardDraft();

      // Solicitud a la jefatura de taller (mismo correo que una cotización nueva).
      if (!puedeAprobar) {
        try { await CotState.enqueueAprobacionMail({ doc, docId: ref.id, user }); }
        catch (e) { console.warn('No se pudo encolar el correo de aprobación:', e); }
      }

      // Enlaza la cotización en la orden (no rompe si falla).
      try {
        await OrdenesService.updateOrder(ordenId, {
          cotizacion_doc_id: ref.id,
          cotizacion_id: ui.id,
          cotizaciones_ids: firebase.firestore.FieldValue.arrayUnion(ref.id),
        });
      } catch (e) { console.warn('No se pudo enlazar la cotización en la orden:', e); }

      Toast.show(puedeAprobar
        ? 'Cotización ' + ui.id + ' creada · revísala y envíala al cliente con "Aprobar y enviar"'
        : 'Cotización ' + ui.id + ' creada · la jefatura de taller la revisa y la envía al cliente', 'ok');
      setTimeout(() => { location.href = '../cotizaciones/detalle-cotizacion.html?id=' + encodeURIComponent(ref.id); }, 700);
    } catch (err) {
      console.error(err);
      Toast.show('Error al generar la cotización: ' + (err?.message || err), 'bad');
      generando = false;
    }
    }, { label: 'Generando…' });
  }

  // ── Catálogo de piezas (drawer lateral, arrastrable a un equipo) ───────────
  let catalogoTargetEq = null;
  let catalogoEl = null;
  const sugeridasCache = new Map();   // eqId → piezas sugeridas por analytics
  const categoriasColapsadas = new Set();

  async function cargarSugeridas(eq) {
    if (!eq) return [];
    if (sugeridasCache.has(eq.id)) return sugeridasCache.get(eq.id);
    try {
      let out = [];
      // Misma clave que el escritor de analytics (helper único en el service).
      const mnorm = PiezasService.modeloNormDeEquipo(eq);
      if (mnorm) {
        const rows = await PiezasService.getTopByModelo(mnorm, 8);
        const byId = new Map(piezas.map(p => [p.id, p]));
        out = (rows || []).map(r => byId.get(r.pieza_id)).filter(Boolean);
      }
      sugeridasCache.set(eq.id, out); // solo se cachea el éxito: un fallo transitorio reintenta en la próxima apertura
      return out;
    } catch (e) {
      console.warn('No se pudieron cargar las piezas sugeridas:', e);
      return [];
    }
  }

  function ensureCatalogo() {
    if (catalogoEl) return catalogoEl;
    const el = document.createElement('div');
    el.className = 'co-cat-drawer';
    el.hidden = true;
    el.innerHTML = `
      <div class="co-cat-overlay" data-close="1"></div>
      <aside class="co-cat-panel" aria-label="Catálogo de piezas">
        <header class="co-cat-head">
          <div>
            <strong>Catálogo de piezas</strong>
            <div class="co-cat-target" style="font-size:var(--fs-caption); color:var(--fg-3);"></div>
          </div>
          <button class="btn btn-ghost btn-icon btn-sm" data-close="1" title="Cerrar"><i data-lucide="x"></i></button>
        </header>
        <div class="co-cat-search">
          <input type="text" class="form-input" placeholder="Buscar por nombre o SKU…">
        </div>
        <div class="co-cat-list"></div>
        <p class="co-cat-hint">Haz clic en <b>＋</b> o arrastra una pieza sobre un equipo para agregarla.</p>
      </aside>`;
    document.body.appendChild(el);
    el.querySelectorAll('[data-close]').forEach(c => c.addEventListener('click', cerrarCatalogo));
    el.querySelector('.co-cat-search input').addEventListener('input', (e) => renderCatalogoList(e.target.value));
    // Este panel NO es un diálogo a propósito: el backdrop deja pasar el
    // puntero para poder arrastrar piezas sobre los equipos de atrás, no
    // atrapa el foco y no bloquea la página. Por eso no lleva role="dialog"
    // ni usa Modal: cierra por el botón X o por Escape.
    // Escape solo actúa si no hay un diálogo del kit encima, que tiene
    // prioridad (2026-09-10).
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || el.hidden) return;
      if (document.querySelector('.modal-backdrop.open, .overlay')) return;
      cerrarCatalogo();
    });
    catalogoEl = el;
    return el;
  }

  function abrirCatalogo(eqId) {
    catalogoTargetEq = eqId;
    const el = ensureCatalogo();
    const eq = equipos.find(x => x.id === eqId);
    el.querySelector('.co-cat-target').textContent = eq ? `Agregar a: Serie ${eq.serial || '—'} · ${eq.modelo || '—'}` : '';
    el.querySelector('.co-cat-search input').value = '';
    renderCatalogoList('');
    el.hidden = false;
    pintarIconos(el);
    setTimeout(() => el.querySelector('.co-cat-search input')?.focus(), 30);
    // Las sugeridas por modelo llegan async — re-render cuando estén (solo si
    // el drawer sigue abierto sobre el mismo equipo y sin búsqueda activa).
    if (eq && !sugeridasCache.has(eq.id)) {
      cargarSugeridas(eq).then(() => {
        const term = el.querySelector('.co-cat-search input')?.value || '';
        if (!el.hidden && catalogoTargetEq === eqId && !term.trim()) renderCatalogoList(term);
      });
    }
  }

  function cerrarCatalogo() { if (catalogoEl) catalogoEl.hidden = true; catalogoTargetEq = null; }

  function itemCatalogoHtml(p) {
    const nombre = p.nombre || p.descripcion || 'Pieza';
    return `
      <div class="co-cat-item" draggable="true" data-pid="${esc(p.id)}" title="${esc(nombre)}">
        <div class="co-cat-item-main">
          <span class="co-cat-item-name">${esc(nombre)}</span>
          <span class="co-cat-item-meta">${esc(p.sku || '—')}${p.marca ? ' · ' + esc(p.marca) : ''} · ${FMT.money(p.precio_venta || 0)}${(p.cantidad != null) ? ' · stock ' + Number(p.cantidad) : ''}</span>
        </div>
        <button class="btn btn-secondary btn-icon btn-sm" data-add-pid="${esc(p.id)}" title="Agregar"><i data-lucide="plus"></i></button>
      </div>`;
  }

  function renderCatalogoList(term) {
    const list = catalogoEl.querySelector('.co-cat-list');
    const q = (term || '').trim().toLowerCase();

    let html = '';
    if (q) {
      // Búsqueda: filtra globalmente (lista plana, sin grupos) con el MISMO
      // buscador del autocompletar y del modal de materiales del técnico
      // (PiezaSearch). Suma marca y `equipos_asociados` a lo que ya cubría
      // —nombre, descripción larga de QBO y SKU—, que es lo que hace que
      // buscar el modelo del radio devuelva sus accesorios.
      const rows = (typeof PiezaSearch !== 'undefined')
        ? PiezaSearch.search(piezas, q, 200)
        : piezas.filter(p => (p.nombre || '').toLowerCase().includes(q)
            || (p.descripcion || '').toLowerCase().includes(q)
            || (p.sku || '').toLowerCase().includes(q)).slice(0, 200);
      html = rows.length ? rows.map(itemCatalogoHtml).join('')
        : `<div class="co-cat-empty">Sin coincidencias en el catálogo.<br>
             <span style="font-size:var(--fs-caption);">Si el accesorio existe pero no está dado de alta, avisa a inventario
             (Inventario · Piezas) en vez de escribirlo a mano.</span></div>`;
    } else {
      // Arriba: sugeridas para el modelo del equipo destino (analytics de uso).
      const eq = equipos.find(x => x.id === catalogoTargetEq);
      const sugeridas = (eq && sugeridasCache.get(eq.id)) || [];
      if (sugeridas.length) {
        html += `<div class="co-cat-sugeridas-hd">Sugeridas para ${esc(eq.modelo || 'el modelo')}</div>`;
        html += sugeridas.map(itemCatalogoHtml).join('');
      }
      // Luego: grupos colapsables por categoría ("Sin categoría" al final).
      const grupos = new Map();
      piezas.forEach(p => {
        const cat = String(p.categoria || '').trim() || 'Sin categoría';
        if (!grupos.has(cat)) grupos.set(cat, []);
        grupos.get(cat).push(p);
      });
      const cats = [...grupos.keys()].sort((a, b) => {
        if (a === 'Sin categoría') return 1;
        if (b === 'Sin categoría') return -1;
        return a.localeCompare(b, 'es', { sensitivity: 'base' });
      });
      // Tope por grupo: mantiene el DOM acotado en catálogos grandes (el
      // render viejo capaba a 200 en total); el resto se alcanza buscando.
      const MAX_POR_GRUPO = 100;
      html += cats.map(cat => {
        const items = grupos.get(cat);
        const collapsed = categoriasColapsadas.has(cat);
        const visibles = items.slice(0, MAX_POR_GRUPO);
        const resto = items.length - visibles.length;
        return `
          <button type="button" class="co-cat-group" data-cat-group="${esc(cat)}">
            <span>${esc(cat)} <span class="co-cat-group-n">(${items.length})</span></span>
            <span class="co-cat-caret">${collapsed ? '▸' : '▾'}</span>
          </button>
          <div class="co-cat-group-body${collapsed ? ' collapsed' : ''}">
            ${visibles.map(itemCatalogoHtml).join('')}
            ${resto > 0 ? `<div class="co-cat-empty">+${resto} más — usa la búsqueda para encontrarlas</div>` : ''}
          </div>`;
      }).join('');
      if (!piezas.length) html = '<div class="co-cat-empty">Catálogo vacío.</div>';
    }

    list.innerHTML = html;
    list.querySelectorAll('.co-cat-item').forEach(item => {
      const pid = item.dataset.pid;
      item.addEventListener('dragstart', (e) => {
        e.dataTransfer.setData('text/pieza-id', pid);
        e.dataTransfer.effectAllowed = 'copy';
      });
    });
    list.querySelectorAll('[data-add-pid]').forEach(btn => {
      btn.addEventListener('click', () => {
        const p = piezas.find(x => x.id === btn.dataset.addPid);
        if (p && catalogoTargetEq) addPiezaLine(catalogoTargetEq, p);
      });
    });
    list.querySelectorAll('[data-cat-group]').forEach(btn => {
      btn.addEventListener('click', () => {
        // Colapsar/expandir sin re-render: solo alterna la clase del cuerpo
        // del grupo (re-armar todo el catálogo por un toggle es un derroche).
        const cat = btn.dataset.catGroup;
        const body = btn.nextElementSibling;
        const collapsed = !categoriasColapsadas.has(cat);
        if (collapsed) categoriasColapsadas.add(cat);
        else categoriasColapsadas.delete(cat);
        if (body?.classList.contains('co-cat-group-body')) body.classList.toggle('collapsed', collapsed);
        const caret = btn.querySelector('.co-cat-caret');
        if (caret) caret.textContent = collapsed ? '▸' : '▾';
      });
    });
    pintarIconos(list);
  }

  // ── Vista previa (no guarda ni notifica) ───────────────────────────────────
  function abrirPreview() {
    const t = T.calcTotales(uiActual());
    const cli = catalogos.clientesById[form.clienteId] || {};
    const ejec = catalogos.ejecutivos.find(e => e.id === form.ejecutivoId);
    const equiposHtml = equipos.map(eq => {
      const ls = (lineas[eq.id] || []).filter(l => (l.sku || '').trim() || (l.nombre || '').trim() || Number(l.precio) > 0);
      const cons = consumosDe(eq);
      const consHtml = cons.length ? `
        <div class="cv-cons"><b>Accesorios / piezas intervenidas:</b>
          <ul>${cons.map(c => `<li>${esc(c.pieza_nombre || 'Pieza')}${c.sku ? ' (' + esc(c.sku) + ')' : ''} — ${Number(c.qty || 0)} u. · ${esc(c.tipo || 'cobro')}</li>`).join('')}</ul>
        </div>` : '';
      const lineasHtml = ls.length ? `
        <table class="cv-table">
          <thead><tr><th>Nº pieza</th><th>Descripción</th><th class="num">Cant.</th><th class="num">Precio</th><th class="num">Total</th></tr></thead>
          <tbody>${ls.map(l => `<tr>
            <td>${esc(l.sku || '—')}</td><td>${esc(l.nombre || '—')}</td>
            <td class="num">${Number(l.cant || 0)}</td><td class="num">${FMT.money(l.precio || 0)}</td>
            <td class="num">${FMT.money(Number(l.cant || 0) * Number(l.precio || 0))}</td>
          </tr>`).join('')}</tbody>
        </table>` : '<p class="cv-muted">Sin renglones para este equipo.</p>';
      return `
        <section class="cv-eq">
          <h4>Serie ${esc(eq.serial || '—')} · Modelo ${esc(eq.modelo || '—')}</h4>
          <p class="cv-interv"><b>Intervención del técnico:</b> ${eq.intervencion ? esc(eq.intervencion) : '<i>Sin intervención registrada</i>'}</p>
          ${consHtml}
          ${lineasHtml}
        </section>`;
    }).join('');

    // Hoja del kit (Modal.sheet, 2026-09-10). El overlay propio que había
    // aquí duplicaba .modal-backdrop. La impresión sigue saliendo por
    // body.co-previewing, que ahora apunta al nodo del kit.
    document.body.classList.add('co-previewing');
    Modal.sheet({
      title: 'Vista previa — no se ha guardado ni enviado', icon: 'eye', size: 'lg',
      html: `
          <div class="cv-meta">
            <div><b>Cliente:</b> ${esc(cli.razon || '—')}${cli.ruc ? ' · RUC ' + esc(cli.ruc) : ''}</div>
            <div><b>Orden:</b> ${esc(ordenId)} · <b>Fecha:</b> ${esc(form.fecha)} · <b>Validez:</b> ${esc(form.validezDias)} días</div>
            <div><b>Ejecutivo:</b> ${esc(ejec?.nombre || '—')}</div>
            ${form.intro ? `<div><b>Introducción:</b> ${esc(form.intro)}</div>` : ''}
          </div>
          ${equiposHtml || '<p class="cv-muted">Esta orden no tiene equipos.</p>'}
          <div class="cv-tot">
            <div><span>Subtotal</span><span>${FMT.money(t.subtotal)}</span></div>
            ${form.descuentoPct > 0 ? `<div><span>Descuento (${form.descuentoPct}%)</span><span>−${FMT.money(t.descGlobal)}</span></div>` : ''}
            <div><span>${form.itbmsPct > 0 ? 'ITBMS (' + form.itbmsPct + '%)' : 'ITBMS exento'}</span><span>${FMT.money(t.itbms)}</span></div>
            <div class="cv-tot-total"><span>Total</span><span>${FMT.money(t.total)}</span></div>
          </div>`,
      buttons: [
        { action: 'imprimir', label: 'Imprimir', icon: 'printer' },
        { action: 'cerrar', label: 'Cerrar', primary: true },
      ],
      onAction: (a) => { if (a === 'imprimir') { window.print(); return false; } return null; },
    }).then(() => document.body.classList.remove('co-previewing'));
  }

  // Iconos SOLO del panel repintado (2026-09-30): createIcons() sin root
  // recorría toda la página en cada repintado, y el resumen se repinta en
  // cada tecla de descuento o ITBMS.
  function pintarIconos(root) {
    if (window.Icons && root) Icons.pintar(root);
    else if (typeof lucide !== 'undefined') lucide.createIcons(root ? { root } : undefined);
  }

  // ── Bootstrap ──────────────────────────────────────────────────────────────
  verificarAccesoYAplicarVisibilidad(async (rol) => {
    if (!canRole(rol, 'preparar-cotizacion')) { Toast.show('Sin acceso', 'bad'); location.href = 'index.html'; return; }
    rolUsuario = rol;

    user = firebase.auth().currentUser;
    if (!ordenId) { Toast.show('Falta el id de la orden', 'bad'); location.href = 'index.html'; return; }

    // Todo lo que solo depende del id de la orden y del usuario sale AL MISMO
    // TIEMPO que la orden (2026-09-30): antes eran ~6 viajes en serie
    // (orden → consumos → catálogos → piezas → jefes → borrador) antes del
    // primer pintado. Cada promesa trae su propio catch: la que falle no
    // tumba a las demás y conserva el comportamiento de antes.
    const consumosEnVuelo = OrdenesService.getConsumos(ordenId)
      .catch(e => { console.warn('No se pudieron cargar las piezas del taller (consumos):', e); return null; });
    const catalogosEnVuelo = CotState.bootstrapCatalogos();
    const piezasEnVuelo = PiezasService.getPiezas();
    const jefesEnVuelo = UsuariosService.getUsuariosByRol([ROLES.JEFE_TALLER])
      .catch(e => { console.warn('No se pudieron cargar supervisores de taller:', e); return null; });
    const borradorEnVuelo = OrdenesService.getBorradorCotizacion(ordenId, user.uid)
      .catch(e => { console.warn('No se pudo leer el borrador:', e); return null; });
    [catalogosEnVuelo, piezasEnVuelo].forEach(p => p.catch(() => {})); // si la orden no existe, nadie las espera

    orden = await OrdenesService.getOrder(ordenId);
    if (!orden) { Toast.show('Orden no encontrada', 'bad'); location.href = 'index.html'; return; }
    equipos = prepararEquipos(orden);
    // Sin intervención registrada y sin haber pasado por el taller (auditoría
    // de módulos 2026-09-30, C10): el ⋯ de la bandeja ya no ofrece Cotizar en
    // ese caso; por URL directa se avisa y se deja seguir (presupuesto previo).
    {
      const estadoU = String(orden.estado_reparacion || '').toUpperCase();
      const conIntervencion = equipos.some(e => e.intervencion) || !!(orden.informe_visita?.trabajo_realizado || '').trim();
      if (!conIntervencion && !/COMPLETADO|ENTREGAD|CERRADA/.test(estadoU)) {
        Toast.show('Esta orden no tiene intervención registrada todavía: lo que cotices aquí no sale del trabajo del técnico.', 'warn');
      }
    }

    // ¿Ya hay cotización? (auditoría UX 2026-09-28, 4.2 #4): "Cotizar" no
    // revisaba cotizacion_doc_id y se armaban cotizaciones duplicadas de la
    // misma orden. Si la vinculada sigue viva (no descartada ni eliminada)
    // se ofrece abrirla; preparar otra queda como decisión explícita.
    if (orden.cotizacion_doc_id) {
      let previa = null;
      try { previa = await CotizacionesService.getCotizacion(orden.cotizacion_doc_id); }
      catch (e) { console.warn('No se pudo leer la cotización vinculada:', e); }
      const viva = previa && previa.deleted !== true && previa.estado !== 'descartada';
      if (viva) {
        const escH = (v) => String(v ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[m]));
        const num = orden.cotizacion_id || previa.cotizacion_id || previa.id || '';
        const estadoTxt = (window.CotState?.estadoLabel ? CotState.estadoLabel(previa.estado, previa) : previa.estado) || 'borrador';
        const r = await Modal.sheet({
          title: 'Esta orden ya tiene cotización',
          icon: 'receipt',
          size: 'sm',
          html: `<p style="margin:0;line-height:1.5;">La orden <strong>${escH(ordenId)}</strong> ya tiene la cotización <strong>${escH(num)}</strong> (${escH(estadoTxt)}). Ábrela para revisarla o enviarla; prepara otra solo si de verdad hace falta una segunda.</p>`,
          // El detalle de cotizaciones no admite técnicos: a ellos solo se
          // les avisa (y siguen si de verdad hace falta otra).
          buttons: [ROLES.ADMIN, ROLES.VENDEDOR, ROLES.JEFE_TALLER, ROLES.RECEPCION, ROLES.GERENTE].includes(rolUsuario)
            ? [
                { action: 'otra', label: 'Preparar otra' },
                { action: 'ver', label: 'Ver cotización', primary: true, icon: 'receipt' },
              ]
            : [
                { action: 'volver', label: 'Volver a la orden' },
                { action: 'otra', label: 'Preparar otra', primary: true },
              ],
          closable: false,
        });
        if (r === 'ver') {
          location.href = '../cotizaciones/detalle-cotizacion.html?id=' + encodeURIComponent(orden.cotizacion_doc_id);
          return;
        }
        if (r === 'volver') { location.href = 'index.html?orden=' + encodeURIComponent(ordenId); return; }
      }
    }

    // Visita técnica (2026-09-04): el trabajo se documenta en informe_visita,
    // no en equipos[].trabajo_tecnico, y una visita a torre/repetidor puede no
    // tener equipos con serial. Sin esto el cotizador decía "Esta orden no
    // tiene equipos" y no había dónde colgar una línea.
    esVisita = /visita/i.test(String(orden.tipo_de_servicio || ''));
    if (esVisita) {
      const inf = orden.informe_visita || {};
      const trabajo = String(inf.trabajo_realizado || '').trim();
      const sitio = String(orden.visita?.sitio || '').trim();
      equipos.forEach(eq => { if (!eq.intervencion && trabajo) eq.intervencion = trabajo; });
      if (!equipos.length) {
        const elementos = (Array.isArray(inf.elementos) ? inf.elementos : [])
          .map(el => [el?.tipo, el?.detalle].filter(Boolean).join(' '))
          .filter(Boolean);
        equipos = [{
          id: 'visita-sitio',
          serial: '',
          modelo: 'Visita técnica' + (sitio ? ' — ' + sitio : ''),
          marca: '',
          nombre: elementos.join(', '),
          intervencion: trabajo,
        }];
      }
    }

    // Piezas/accesorios que el técnico ya registró en el taller (consumos),
    // para mostrarlas y poder jalarlas a la cotización sin reescribir.
    const [allCons, catalogosListos, piezasTodas, jefes] =
      await Promise.all([consumosEnVuelo, catalogosEnVuelo, piezasEnVuelo, jefesEnVuelo]);
    if (allCons) {
      consumosPorEquipo = {};
      allCons.forEach(c => { const k = c.equipoId || 'X'; (consumosPorEquipo[k] = consumosPorEquipo[k] || []).push(c); });
    }

    catalogos = catalogosListos;
    piezas = (piezasTodas || []).filter(p => p.activo !== false);

    // El firmante de una cotización de SERVICIO es el supervisor de taller
    // (jefe_taller), no un vendedor. Lo sumamos al catálogo de ejecutivos para
    // que salga en el selector y su nombre se resuelva en la impresión.
    let supervisores = [];
    try {
      supervisores = (jefes || []).map(CotState.mapVendedorToEjec);
      const yaIds = new Set(catalogos.ejecutivos.map(e => e.id));
      supervisores.forEach(s => { if (s.id && !yaIds.has(s.id)) catalogos.ejecutivos.push(s); });
      catalogos.ejecutivos.sort((a, b) => (a.nombre || '').localeCompare(b.nombre || '', 'es', { sensitivity: 'base' }));
    } catch (e) { console.warn('No se pudieron cargar supervisores de taller:', e); }

    // Cliente por defecto: el vinculado a la orden (si existe en el catálogo).
    if (orden.cliente_id && catalogos.clientesById[orden.cliente_id]) {
      form.clienteId = orden.cliente_id;
      const cli = catalogos.clientesById[form.clienteId];
      if (cli) form.itbmsPct = cli.itbms_exento ? 0 : Math.round(FMT.ITBMS_RATE * 100);
    }
    // Motivo de ingreso precargado (2026-10-13, Solangel): el "detalle de la
    // entrada" que tecleaba a mano es lo que recepción escribió en las
    // observaciones de la orden. Va en la introducción; ella lo corrige.
    {
      const obs = String(orden.observaciones || '').trim();
      if (!form.intro && obs && !esVisita) {
        form.intro = `Cotización correspondiente a la orden de servicio ${ordenId}. Motivo de ingreso: ${obs}`;
      }
    }
    // Contacto de Reparaciones recordado (antes del borrador, que manda).
    await precargarContactoTaller();

    // Firmante por defecto: el usuario actual si es ejecutivo/supervisor; si no
    // (p.ej. un técnico) el supervisor de taller. Nunca un vendedor arbitrario.
    form.ejecutivoId = catalogos.ejecutivos.find(e => e.id === user.uid)?.id
                    || supervisores[0]?.id
                    || '';

    // La configuración de la empresa puede llegar después de que se armó
    // `form`: la validez se relee aquí, antes del borrador (que manda).
    const validezCfg = Number(window.EMPRESA_CONFIG?.cotizacion_validez_dias);
    if (validezCfg > 0) form.validezDias = validezCfg;

    // Borrador autoguardado: se ofrece restaurar DESPUÉS de aplicar los
    // defaults, para que lo restaurado tenga la última palabra.
    const restaurado = await maybeRestoreDraft(borradorEnVuelo);

    // Precarga automática de los consumos de cobro del técnico:
    // - Sin borrador: entran todos (y no dispara el autosave — no es un
    //   cambio del usuario).
    // - Con borrador restaurado: entran SOLO los no vistos por el borrador
    //   (consumos_vistos) — piezas registradas después de la última edición.
    //   Estos sí persisten al borrador (touch corre en addConsumoLine).
    // - Borrador legacy sin consumos_vistos: no se precarga nada (no hay
    //   forma segura de saber qué incluyó; queda "Agregar cobrables (n)").
    if (!restaurado || !draftSinVistos) {
      let precargadas = 0;
      equipos.forEach(eq => {
        consumosDe(eq)
          .filter(c => (c.tipo || 'cobro') === 'cobro')
          .filter(c => !restaurado || (c.id && !consumosVistos.has(c.id)))
          .forEach(c => { addConsumoLine(eq.id, c, { silent: true }); precargadas++; });
      });
      if (precargadas) {
        if (!restaurado) {
          clearTimeout(draftTimer);
          draftDirty = false;
        }
        const msg = restaurado
          ? `Se agregaron ${precargadas} pieza${precargadas === 1 ? '' : 's'} nueva${precargadas === 1 ? '' : 's'} registrada${precargadas === 1 ? '' : 's'} por el técnico — revisa y ajusta`
          : `Se precargaron ${precargadas} pieza${precargadas === 1 ? '' : 's'} registradas por el técnico — revisa y ajusta`;
        setTimeout(() => Toast.show(msg, 'ok'), 400);
      }
    }

    render();
  });
})();

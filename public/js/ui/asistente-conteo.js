// Asistente de CONTEO FÍSICO — absorbe inventario/cargar-inventario.html
// (propuesta Almacén 2026-08, fase B). Cierra el circuito completo de F2:
//   1) capturar cantidades por modelo (a ciegas, sin ver el pool — el conteo
//      físico es verificación independiente),
//   2) revisar el diff contra el pool ANTES de guardar (StockAgg, mismo join
//      del tablero y la bandeja),
//   3) guardar (InventarioService.guardarInventario) → las diferencias caen
//      a la bandeja "Hoy" como trabajo.
// window.AsistenteConteo.abrir({ user, onDone }). La página gatea el rol.
window.AsistenteConteo = (() => {

  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, s =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[s]));

  const ctx = { modelos: [], cantidades: {}, opts: null };

  function abrir(opts = {}) {
    ctx.opts = opts;
    ctx.cantidades = {};
    render(`<p style="color:var(--fg-3); font-size:var(--fs-body-s);">Cargando catálogo…</p>`);
    ModelosService.getModelos().then(ms => {
      ctx.modelos = (ms || []).filter(m => m.activo !== false)
        .sort((a, b) => `${a.marca || ''} ${a.modelo || ''}`.localeCompare(`${b.marca || ''} ${b.modelo || ''}`));
      paso1();
    }).catch(e => render(`<p style="color:#b91c1c;">No se pudo cargar el catálogo: ${esc(e.message || e)}</p>`));
  }

  // ── Paso 1: captura ─────────────────────────────────────────────────────
  function _filasCaptura(filtro = '') {
    const q = String(filtro || '').toLowerCase().trim();
    return ctx.modelos
      .filter(m => !q || `${m.marca || ''} ${m.modelo || ''}`.toLowerCase().includes(q))
      .map(m => `
        <tr>
          <td class="td-primary">${esc(m.modelo || '—')}<small style="display:block; font-weight:400; color:var(--fg-3);">${esc(m.marca || '—')}</small></td>
          <td style="text-align:right; white-space:nowrap;">
            <input type="number" min="0" inputmode="numeric" data-conteo-modelo="${esc(m.id)}"
              value="${ctx.cantidades[m.id] ?? ''}" placeholder="—"
              style="width:82px; text-align:right;" class="cc-input"
              oninput="AsistenteConteo._setCantidad('${esc(m.id)}', this.value)"
              onkeydown="AsistenteConteo._teclaCantidad(event, this)">
          </td>
        </tr>`).join('')
      || '<tr><td colspan="2" style="color:var(--fg-3);">Sin modelos con ese filtro.</td></tr>';
  }

  function paso1(filtro = '') {
    render(`
      <p style="font-size:var(--fs-dense); color:var(--fg-3); margin:0 0 8px;">
        Cuenta lo físico en bodega y teclea la cantidad por modelo. Deja vacío lo que no
        contaste (no se toca su conteo anterior). Lo registrado no se muestra a propósito:
        el conteo es la verificación independiente. <b>Enter</b> pasa al siguiente modelo.
      </p>
      <input type="search" class="cc-input" placeholder="Filtrar modelo… (Enter va a la cantidad)" style="width:100%; margin-bottom:8px;"
        value="${esc(filtro)}" oninput="AsistenteConteo._filtrar(this.value)"
        onkeydown="if(event.key==='Enter'){event.preventDefault();AsistenteConteo._focoCantidad(0);}">
      <!-- Dos columnas (modelo con la marca debajo, cantidad): en teléfono la
           tercera columna quedaba fuera de pantalla sin pista de scroll y no
           se podía contar (auditoría de módulos 2026-09-30, R4). -->
      <div style="max-height:46vh; overflow-y:auto;">
        <table class="app-table compact" style="width:100%; table-layout:fixed;">
          <thead><tr><th>Modelo</th><th style="text-align:right; width:120px;">Cantidad contada</th></tr></thead>
          <tbody id="conteoTbodyCaptura">${_filasCaptura(filtro)}</tbody>
        </table>
      </div>`,
      `<button class="btn btn-primary" onclick="AsistenteConteo._revisar()">Revisar diferencias →</button>`);
  }

  // Enter en una cantidad → la del siguiente modelo (auditoría UX 2026-09-28,
  // T12): contar con teclado numérico sin tocar el ratón. En la última, Enter
  // lleva al botón "Revisar diferencias".
  function _teclaCantidad(e, inp) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const todos = [...document.querySelectorAll('#conteoTbodyCaptura input[data-conteo-modelo]')];
    const i = todos.indexOf(inp);
    if (i >= 0 && i < todos.length - 1) _focoCantidad(i + 1);
    else document.querySelector('#asistenteConteoOverlay .modal-footer .btn-primary')?.focus();
  }

  function _focoCantidad(i) {
    const todos = document.querySelectorAll('#conteoTbodyCaptura input[data-conteo-modelo]');
    const el = todos[i];
    if (el) { el.focus(); el.select?.(); el.scrollIntoView({ block: 'nearest' }); }
  }

  function _setCantidad(modeloId, v) {
    if (v === '' || v === null) delete ctx.cantidades[modeloId];
    else ctx.cantidades[modeloId] = Math.max(0, Number(v) || 0);
  }

  // Solo repinta el <tbody>: recrear el overlay entero en cada tecla (lo que
  // hacía antes) destruía el propio input del filtro — perdía el foco Y el
  // texto tecleado, así que filtrar "NX-410" exigía un click y una letra por
  // ciclo. Las cantidades sobreviven en ctx.cantidades.
  function _filtrar(v) {
    const tbody = document.getElementById('conteoTbodyCaptura');
    if (tbody) tbody.innerHTML = _filasCaptura(v);
    else paso1(v);
  }

  // ── Paso 2: diff contra el pool ANTES de guardar ────────────────────────
  async function _revisar() {
    const entradas = Object.entries(ctx.cantidades);
    if (!entradas.length) { if (window.Toast) Toast.show('No tecleaste ninguna cantidad.', 'warn'); return; }
    render('<p style="color:var(--fg-3); font-size:var(--fs-body-s);">Comparando contra lo registrado…</p>');
    let poolMap;
    try {
      poolMap = await EquiposPoolService.contarBodegaPorModelo();
    } catch (e) { poolMap = new Map(); }
    const mapa = {}; ctx.modelos.forEach(m => { mapa[m.id] = m; });
    const filas = StockAgg.join({
      conteos: entradas.map(([id, cantidad]) => ({ id, cantidad })),
      poolMap,
      labelDeModelo: id => mapa[id]?.modelo || '',
    }).filter(f => !f.sinConteo);
    const nDif = filas.filter(f => f.dif !== 0).length;
    render(`
      <p style="font-size:var(--fs-dense); color:var(--fg-3); margin:0 0 8px;">
        ${filas.length} modelos contados · <b>${nDif === 0 ? 'todo cuadra' : `${nDif} con diferencia`}</b>.
        Dif = registrado − conteo: positiva, el registro tiene unidades que no viste (¿doble registro?);
        negativa, contaste unidades que faltan en el registro (captúralas con "Recibir · toma física").
        Al guardar, las diferencias quedan como trabajo en la bandeja Hoy.
      </p>
      <div style="max-height:46vh; overflow-y:auto;">
        <table class="app-table compact">
          <thead><tr><th>Modelo</th><th style="text-align:right;">Contado</th><th style="text-align:right;">Registrado</th><th style="text-align:right;">Dif.</th></tr></thead>
          <tbody>${filas.map(f => `
            <tr>
              <td>${esc(f.label)}</td>
              <td style="text-align:right;">${f.conteo}</td>
              <td style="text-align:right;">${f.seriales}</td>
              <td style="text-align:right; font-weight:600; color:${f.dif === 0 ? '#15803d' : '#b91c1c'};">${f.dif > 0 ? '+' : ''}${f.dif}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>`,
      `<button class="btn btn-ghost" onclick="AsistenteConteo._volverPaso1()">← Corregir</button>
       <button class="btn btn-primary" onclick="AsistenteConteo._guardar(this)">Guardar conteo</button>`);
  }

  function _volverPaso1() { paso1(); }

  async function _guardar(btn) {
    btn.disabled = true;
    try {
      const entries = Object.entries(ctx.cantidades).map(([modeloId, cantidad]) => ({ modeloId, cantidad }));
      await InventarioService.guardarInventario(entries);
      if (window.Toast) Toast.show(`Conteo guardado (${entries.length} modelos).`, 'ok');
      cerrar();
      if (typeof ctx.opts?.onDone === 'function') ctx.opts.onDone();
    } catch (e) {
      btn.disabled = false;
      if (window.Toast) Toast.show(/permission.denied/i.test(`${e?.code || ''} ${e?.message || e || ''}`)
        ? 'No tienes permiso para guardar conteos: es de bodega y administración.'
        : 'No se pudo guardar: ' + (e.message || e), 'bad');
    }
  }

  // ── Hoja del kit (Modal.sheet, 2026-09-08): una sola hoja que se repinta
  // en cada paso, en vez de un overlay nuevo por pantalla.
  let hoja = null;   // { root, api }
  function render(bodyHtml, footerHtml = '') {
    const pie = `${footerHtml}<button class="btn btn-ghost" data-action="cerrar">Cancelar</button>`;
    if (hoja && hoja.root.isConnected) {
      hoja.root.querySelector('.modal-body').innerHTML = bodyHtml;
      hoja.root.querySelector('.modal-footer').innerHTML = pie;
      if (typeof lucide !== 'undefined') lucide.createIcons();
      return;
    }
    let propia = null;
    Modal.sheet({
      title: 'Conteo físico de radios', icon: 'clipboard-list', size: 'lg',
      html: bodyHtml,
      footerHtml: pie,
      onMount: (root, api) => {
        propia = hoja = { root, api };
        root.id = 'asistenteConteoOverlay';
        root.addEventListener('click', (e) => { if (e.target.closest('[data-action="cerrar"]')) api.close(null); });
      },
    }).then(() => { if (hoja === propia) hoja = null; });
  }

  function cerrar() { if (hoja) hoja.api.close(null); }

  return { abrir, _setCantidad, _teclaCantidad, _focoCantidad, _filtrar, _revisar, _volverPaso1, _guardar };
})();

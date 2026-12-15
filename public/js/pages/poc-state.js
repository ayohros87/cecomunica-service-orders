// @ts-nocheck
// POC shared state, lookup maps, role helpers
window.PocState = {
  listaOperadores: [],
  listaModelos:    [],
  clientesMap:     {},
  modelosMap:      {},
  rolActual:       ROLES.VISTA,
  COL: {
    checkbox:   0,
    cliente:    1,
    operador:   2,
    activo:     3,
    serial:     4,
    ip:         5,
    unit_id:    6,
    radio_name: 7,
    modelo:     8,
    grupos:     9,
    sim_tel:    10,
    acciones:   11
  },

  // Solo administrador y recepción escriben en la Base PoC; cualquier otro rol
  // con acceso (técnico, vista, jefe de taller, gerente) la ve en solo lectura.
  // Lista blanca en vez de negra para que un rol nuevo no herede escritura
  // (auditoría UX 2026-09-28, P0 #24).
  esLectura() {
    return this.rolActual !== ROLES.ADMIN && this.rolActual !== ROLES.RECEPCION;
  },

  obtenerModeloTexto(d = {}) {
    return (d.modelo_id && this.modelosMap[d.modelo_id])
      || (d.modeloId  && this.modelosMap[d.modeloId])
      || (d.model_id  && this.modelosMap[d.model_id])
      || (d.modelId   && this.modelosMap[d.modelId])
      || d.modelo_label || d.modeloLabel || d.Modelo || d.modelo
      || d.model_label  || d.modelLabel  || d.model
      || '';
  },

  // Resolve the canonical modelo ID for a device doc. Prefers any FK field;
  // if only a free-text label exists (legacy poc-edit), tries to match it
  // against listaModelos by label so the dropdown can pre-select correctly.
  obtenerModeloId(d = {}) {
    const direct = d.modelo_id || d.modeloId || d.model_id || d.modelId;
    if (direct) return direct;
    const txt = (d.modelo_label || d.modeloLabel || d.Modelo || d.modelo ||
                 d.model_label  || d.modelLabel  || d.model || '').toString().trim();
    if (!txt) return '';
    const lc = txt.toLowerCase();
    const match = (this.listaModelos || []).find(m => (m.label || '').toLowerCase() === lc);
    return match ? match.id : '';
  },

  // Build the inner <option>s for a modelo dropdown, pre-selecting `currentId`.
  // If the current value points to an inactive/removed modelo it is still
  // surfaced (marked "inactivo") so the user sees what is assigned.
  buildModeloOptionsHTML(currentId = '') {
    let lista = this.listaModelos || [];
    if (currentId && !lista.some(m => m.id === currentId)) {
      const label = this.modelosMap[currentId] || currentId;
      lista = [{ id: currentId, label: `${label} (inactivo)` }, ...lista];
    }
    return [
      '<option value="">— Selecciona modelo —</option>',
      ...lista.map(m => `<option value="${m.id}"${m.id === currentId ? ' selected' : ''}>${m.label}</option>`)
    ].join('');
  },

  // Choques de Unit ID contra la colección, con la misma regla que el lote y
  // la consola (poc-nueva-consola.js unitIdEnUso): un Unit ID no se repite
  // entre equipos NO cerrados del mismo cliente. `items` = [{ id, unit_id,
  // cliente_id, cliente }] con el Unit ID NUEVO; solo se pasan los que
  // cambiaron. Devuelve [{ item, otro }] (otro = doc que ya lo usa o el otro
  // item del mismo guardado). Antes el cajón y la masiva no validaban
  // (auditoría UX 2026-09-28, 4.7 #4).
  async choquesUnitId(items = []) {
    const norm = v => String(v ?? '').trim().toUpperCase();
    const grupos = new Map();
    for (const it of items) {
      if (!norm(it.unit_id)) continue;
      const k = it.cliente_id ? 'id:' + it.cliente_id : 'n:' + (it.cliente || '');
      if (!grupos.has(k)) grupos.set(k, []);
      grupos.get(k).push(it);
    }
    const choques = [];
    for (const lista of grupos.values()) {
      const ref = lista[0];
      const devs = await PocService.getByCliente({ clienteId: ref.cliente_id || null, clienteNombre: ref.cliente || null, fresh: true });
      const propios = new Set(lista.map(i => i.id));
      const enUso = new Map();
      devs.forEach(d => {
        if (d.deleted === true || propios.has(d.id)) return;
        const u = norm(d.unit_id);
        if (u && !enUso.has(u)) enUso.set(u, d);
      });
      for (const it of lista) {
        const u = norm(it.unit_id);
        if (enUso.has(u)) choques.push({ item: it, otro: enUso.get(u) });
        else enUso.set(u, it);
      }
    }
    return choques;
  },

  // Texto corto para nombrar un equipo en avisos.
  etiquetaEquipo(d = {}) {
    return d.radio_name || (d.serial ? 'serial ' + d.serial : '') || d.id || 'otro equipo';
  },

  nombreClienteDe(d) {
    const id = d?.cliente_id;
    // cliente_nombre: lo que escriben los lotes nuevos (el snapshot `cliente`
    // es de las fichas legacy). Sin él, el primer paint salía sin nombre
    // hasta que el mapa de clientes resolvía.
    return (id && this.clientesMap[id]) || d?.cliente || d?.cliente_nombre || '';
  },

  // Cabecera con contexto (auditoría de módulos 2026-10-01, PoC P4/C1/C2).
  // Antes decía "50 equipos ✅50 ⚠️47": contaba lo pintado (la página) y
  // "incompleta" marcaba sin SIM/operador/IP, o sea todo lote nuevo.
  // Ahora: qué se está contando (esta página / la búsqueda / el contrato),
  // activos e inactivos, cuántos sin SIM (eso sí es un pendiente de captura
  // frecuente), incompletos solo si los hay (sin cliente, sin serial o sin
  // Unit ID) y los seleccionados en vivo. Sin filtro, además, los totales
  // de la base del servidor (count(), 3 lecturas, una vez por página).
  actualizarResumen({ total = 0, activos = 0, incompletos = 0, sinSim = 0, contexto = 'busqueda' } = {}) {
    const footer = document.getElementById('resumenEquipos');
    const top    = document.getElementById('resumenEquiposTop');
    // El aviso "última carga del contrato" solo acompaña a esa vista.
    if (contexto !== 'contrato') window.PocList?._pintarAvisoContrato?.(null);

    if (!total) {
      if (footer) footer.textContent = 'No se encontraron resultados.';
      if (top)    top.textContent    = 'No se encontraron resultados.';
      return;
    }

    const inactivos = Math.max(0, total - activos);
    const donde = { pagina: 'en esta página', busqueda: 'en la búsqueda', contrato: 'en el contrato' }[contexto] || '';
    const base = `
      <strong title="Radios listados (activos e inactivos)">${total}</strong>
      <span style="color:var(--muted);font-size:var(--fs-caption);">radio${total === 1 ? '' : 's'}${donde ? ' ' + donde : ''}</span>
      <span class="badge completo" title="Activos: en servicio con el cliente">${activos} activo${activos === 1 ? '' : 's'}</span>
      <span class="badge" title="Inactivos: la ficha sigue abierta pero el equipo no está en servicio">${inactivos} inactivo${inactivos === 1 ? '' : 's'}</span>
      ${sinSim ? `<span class="badge asignado" title="Fichas vivas sin SIM">${sinSim} sin SIM</span>` : ''}
      ${incompletos ? `<span class="badge" style="color:var(--status-critical);" title="Sin cliente, sin serial o sin Unit ID">${incompletos} incompleto${incompletos === 1 ? '' : 's'}</span>` : ''}`;
    const totales = contexto === 'pagina' ? this.textoTotalesBase() : '';

    if (footer) footer.innerHTML = base + totales;
    // The top strip mirrors the footer and adds a live "seleccionados" tally
    // so the user can compare total vs. selected without scrolling/printing.
    if (top) top.innerHTML = base +
      `\n      <span class="badge" id="resumenSeleccionados" title="Equipos seleccionados">0 seleccionados</span>` + totales;

    // Reflect any current checkbox selection (normally 0 right after a render).
    window.PocList?.actualizarSeleccion?.();
    if (contexto === 'pagina' && !this._totalesBase) this.cargarTotalesBase();
  },

  // Totales de la base del servidor: vivas, activas y cerradas. count() del
  // SDK modular (FbAgg); si no está disponible, no se baja nada para contar.
  _totalesBase: null,
  _totalesCargando: false,
  textoTotalesBase() {
    const t = this._totalesBase;
    if (!t) return '';
    const n = (v) => Number(v).toLocaleString('es-PA');
    return `<span style="color:var(--muted);font-size:var(--fs-caption);margin-left:8px;" title="Totales de toda la Base PoC (servidor)">· Base: <strong style="font-size:var(--fs-body-s);color:var(--fg-2);">${n(t.vivas)}</strong> vivos · ${n(t.activas)} activos · ${n(t.cerradas)} cerrados</span>`;
  },
  async cargarTotalesBase() {
    if (this._totalesCargando || this._totalesBase) return;
    this._totalesCargando = true;
    try {
      for (let i = 0; i < 20 && !(window.FbAgg && FbAgg.disponible); i++) await new Promise(r => setTimeout(r, 150));
      if (!(window.FbAgg && FbAgg.disponible)) return;
      const [total, cerradas, activasTotal, activasCerradas] = await Promise.all([
        FbAgg.count('poc_devices', []),
        FbAgg.count('poc_devices', [['deleted', '==', true]]),
        FbAgg.count('poc_devices', [['activo', '==', true]]),
        FbAgg.count('poc_devices', [['activo', '==', true], ['deleted', '==', true]]),
      ]);
      this._totalesBase = { vivas: total - cerradas, activas: activasTotal - activasCerradas, cerradas };
      // Si la lista sigue sin filtro, se añade el texto sin repintar la tabla.
      const v = document.getElementById('filtroValor')?.value.trim();
      if (!v && !window.PocList?._dupVista) {
        ['resumenEquipos', 'resumenEquiposTop'].forEach(id => {
          const el = document.getElementById(id);
          if (el && el.querySelector('strong') && !el.innerHTML.includes('Base:')) el.insertAdjacentHTML('beforeend', this.textoTotalesBase());
        });
      }
    } catch (e) {
      console.warn('[PocState] totales de la base no disponibles:', e?.code || e);
    } finally {
      this._totalesCargando = false;
    }
  },

  async cargarModelosMap() {
    try {
      // Cache-first (persistencia local habilitada en firebase-init): visitas
      // repetidas no pagan los ~109 docs. Un mapa levemente desactualizado es
      // inofensivo — los devices llevan modelo_label de respaldo.
      let modelos = [];
      try { modelos = await ModelosService.getModelos({ source: 'cache' }); } catch (_) { /* cache miss */ }
      if (!modelos.length) modelos = await ModelosService.getModelos();
      this.modelosMap = {};
      modelos.forEach(m => {
        const label = `${(m.marca || '').trim()} ${(m.modelo || '').trim()}`.trim();
        this.modelosMap[m.id] = label || m.modelo || m.marca || m.id;
      });
      // Active-only list, sorted, used to populate dropdowns (drawer + bulk)
      this.listaModelos = modelos
        .filter(m => m.activo !== false)
        .map(m => ({ id: m.id, label: this.modelosMap[m.id] }))
        .sort((a, b) => a.label.localeCompare(b.label, 'es', { sensitivity: 'base' }));
    } catch (e) {
      console.error('Error al cargar modelos:', e);
      this.modelosMap = {};
      this.listaModelos = [];
    }
  },

  async cargarClientesMap() {
    try {
      // Solo se necesita id→nombre: lectura cache-first directa (~413 docs del
      // servidor solo la primera vez). Nombre desactualizado es inofensivo —
      // nombreClienteDe cae al d.cliente snapshoteado en el device.
      const db = firebase.firestore();
      let snap;
      try {
        snap = await db.collection('clientes').get({ source: 'cache' });
        if (snap.empty) snap = await db.collection('clientes').get();
      } catch (_) {
        snap = await db.collection('clientes').get();
      }
      this.clientesMap = {};
      snap.forEach(doc => {
        this.clientesMap[doc.id] = (doc.data().nombre || '').trim() || doc.id;
      });
    } catch (e) {
      console.error('Error al cargar clientes:', e);
      this.clientesMap = {};
    }
  },

  async cargarOperadores() {
    try {
      let arr = [];
      const snap = await EmpresaService.getOperadores();
      if (snap) {
        if (Array.isArray(snap.list))       arr = snap.list;
        else if (Array.isArray(snap.operadores)) arr = snap.operadores;
      }
      if (!arr.length) {
        // Fallback de emergencia — empresa/operadores está sembrado
        // (2026-07-21), así que esto no debería correr; si corre, lee hasta
        // 1,000 poc_devices y la página se siente lenta.
        console.warn('[PocState] empresa/operadores vacío — derivando de poc_devices (lento)');
        arr = await PocService.getUniqueOperadores(1000);
      }
      this.listaOperadores = (arr || [])
        .map(v => v.toString().trim())
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' }));
    } catch (e) {
      console.error('Error al cargar operadores:', e);
      this.listaOperadores = [];
    }
  },

  aplicarPermisosRol() {
    if (this.esLectura()) {
      document.getElementById('btnBatch')?.remove();
      document.getElementById('btnSim')?.remove();
      document.getElementById('btnSimPool')?.remove();
      document.getElementById('btnImportar')?.remove();
      // Nueva consola y Preparar lote tienen guard propio que rebota a los
      // roles de lectura: no mostrar entradas que terminan en "No autorizado".
      document.getElementById('btnNuevaConsola')?.remove();
      document.getElementById('btnVendedoresBatch')?.remove();
      document.getElementById('btnAdminGrupos')?.remove();  // solo admin/recepcion administran grupos
      document.getElementById('btnDarDeBaja')?.remove();    // dar de baja escribe en las fichas
      document.getElementById('btnReconectar')?.remove();   // reconectar también
      document.getElementById('btnAgregarGrupos')?.remove();
      document.getElementById('btnPedirPlataforma')?.remove(); // pide Recepción; los demás le dan seguimiento en Plataforma PoC
      document.querySelector('.check-all')?.setAttribute('disabled', 'disabled');
      document.querySelector('.check-activos')?.setAttribute('disabled', 'disabled');
      document.getElementById('pocContratosWrap')?.remove(); // selección masiva por contrato: mismo criterio que el check-all
    }
  }
};

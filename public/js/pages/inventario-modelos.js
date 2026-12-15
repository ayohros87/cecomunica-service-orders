// @ts-nocheck
// Modelos y Tarifas — hoja de cálculo (auto-guardado por celda). Edita tarifas
// (alquiler/frecuencia) y el mapeo a QuickBooks (item/bundle) en línea; la
// identidad (marca/modelo/tipo) se crea/edita en el modal. Solo admin/contabilidad.

/* ===== Estado ===== */
let listaModelos = [];
let modeloEditId = null;
let showInactivos = false;   // por defecto ocultos para despejar la vista
let soloConfig = false;
let soloAlquiler = true;     // por defecto solo los modelos que se alquilan (vista limpia)
let _terminoBusqueda = '';   // último término tecleado — lo reusa el alta desde el estado vacío
let _soloLectura = false;    // bodega: consulta sin precios, mapeo QBO ni edición (D18)
const _savedTimers = {};
const qboItems = { alquileres: [], bundles: [], servicios: [], loaded: false, loading: false };
// Frecuencia y Mantenimiento usan el MISMO ítem de QBO para todos los modelos:
// se mapean una vez, globalmente (empresa/facturacion_config), y cada fila lo muestra.
const factConfig = { qbo_item_frecuencia_id: '', qbo_item_mantenimiento_id: '' };

/* ===== Util ===== */
function debounce(fn, t = 220){ let id; return (...a)=>{ clearTimeout(id); id=setTimeout(()=>fn(...a),t); }; }
function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function mapTipo(v){ return v==='P'?'Portátil':v==='B'?'Base':v==='C'?'Cámara':'—'; }
function setVal(id,v){ const el=document.getElementById(id); if(el) el.value=v; }

/* ===== Auth ===== */
firebase.auth().onAuthStateChanged(async (user) => {
  if (!user) return window.location.href = "../login.html";
  try{
    const userDoc = await Sesion.miPerfil(user);
    const rol = userDoc ? userDoc.rol : null;
    // Catálogo + tarifas (info sensible) → admin y contabilidad. Bodega
    // (inventario) lo ve en SOLO LECTURA y sin precios ni mapeo QBO
    // (decisión de Alberto 2026-10-01, auditoría de módulos D18): es el
    // catálogo que decide el tipo (Nuevo/Refurbished) de lo que recibe.
    const esBodega = rol === ROLES.INVENTARIO;
    if (!userDoc || (rol !== ROLES.ADMIN && rol !== ROLES.CONTABILIDAD && !esBodega)) {
      MODULOS.rechazar(); // guarda única (2026-10-09)
      return;
    }
    const q = document.getElementById('q');
    if (q) q.addEventListener('input', debounce(render, 200));
    // ?q=PNC460-R: el enlace "Mapeo" de Activación llega al modelo que falta.
    const qUrl = new URLSearchParams(location.search).get('q');
    if (q && qUrl && !q.value) q.value = qUrl;
    if (esBodega) {
      _soloLectura = true;
      document.body.classList.add('md-solo-lectura');
      // Las pestañas de Finanzas no son de bodega: en su lugar, el camino de vuelta.
      const ws = document.getElementById('wsTabs-mount');
      if (ws) ws.innerHTML = '<p style="margin:0 0 var(--sp-3); font-size:var(--fs-body-s); color:var(--fg-3);"><a href="/almacen/index.html">← Almacén</a> · Catálogo de modelos (solo consulta: marca, modelo, tipo y si se alquila). Los precios y la facturación los administra Finanzas.</p>';
      const sub = document.getElementById('wsSubTabs-mount');
      if (sub) sub.innerHTML = '';
      await cargarModelos();
      render();
      return;
    }

    document.addEventListener('change', (e)=>{
      if (e.target.id === 'chk-inactivos'){ showInactivos = e.target.checked; render(); }
      if (e.target.id === 'chk-solo-config'){ soloConfig = e.target.checked; render(); }
    });

    qboItems.loading = true;  // la lista de QBO llega en 2º plano (ver abajo)
    // Catálogo y mapeo global en paralelo (2026-09-30), antes en serie.
    await Promise.all([cargarModelos(), loadFactConfig()]);
    render();                 // pinta el catálogo YA desde Firestore (rápido)
    renderSalud().catch(e => console.warn('[modelos] salud del catálogo:', e?.message || e));

    // La lista de QuickBooks solo llena los NOMBRES de los desplegables de mapeo
    // (el ID ya está guardado en cada modelo). Se carga en segundo plano para que
    // la página abra al instante en vez de esperar la API de QBO; al llegar se
    // repinta la tabla y el mapeo global.
    const hint = document.getElementById('qboHint');
    if (hint) hint.textContent = 'Cargando lista de QuickBooks…';
    loadQboItems().then(() => { render(); refreshGlobalDisplay(); }).catch(() => {});
  }catch(e){
    console.error(e); Toast.show('Error validando usuario','bad');
  }
});

/* ===== Carga ===== */
async function cargarModelos(){
  try{ listaModelos = await ModelosService.getModelos(); }
  catch(e){ console.error(e); Toast.show('Error cargando modelos','bad'); listaModelos=[]; }
}

async function loadQboItems(){
  const hint = document.getElementById('qboHint');
  qboItems.loading = true;
  try{
    const res = await firebase.functions().httpsCallable('listQBOItems')();
    qboItems.alquileres = res.data.alquileres || [];
    qboItems.bundles    = res.data.bundles || [];
    qboItems.servicios  = res.data.servicios || [];   // para mapear Frecuencia y Mantenimiento
    qboItems.loaded     = true;
    if (hint) hint.textContent = `QuickBooks: ${qboItems.alquileres.length} "Alquiler" · ${qboItems.bundles.length} bundles · ${qboItems.servicios.length} servicios`;
  }catch(e){
    console.error('listQBOItems', e);
    qboItems.loaded = false;
    if (hint) hint.textContent = '⚠ No se pudo cargar la lista de QuickBooks (se conserva el ID guardado).';
  }finally{
    qboItems.loading = false;
  }
}

/* ===== Estado de mapeo ===== */
function mapeoBadge(m){
  const alq = Number(m.precio_alquiler) || 0;
  // Decisión 15 de Alberto (1-oct-2026): QuickBooks factura POR MODELO. Una
  // fila -R toma tarifa, ítem y bundle de su base (ModeloFamilia.facturacionDe)
  // sin que nadie los copie aquí: el badge lo dice en vez de pedir que se mapee
  // dos veces lo mismo. (Activación, preview y cron leen del mismo resolver.)
  if (window.ModeloFamilia?.facturacionDe && (m.estado||'N').toUpperCase()==='R') {
    const f = ModeloFamilia.facturacionDe({ modelo_id: m.id });
    if (f.ok && f.heredado && f.base) return { cls:'map-ok', label:`✓ del modelo base (${f.base.modelo})` };
  }
  if(!alq && !m.qbo_item_alquiler_id && !m.qbo_bundle_id) return { cls:'map-none', label:'—' };
  if(!alq)                      return { cls:'map-warn', label:'⚠ sin tarifa' };
  if(!m.qbo_item_alquiler_id)   return { cls:'map-warn', label:'⚠ sin item' };
  if(!m.qbo_bundle_id)          return { cls:'map-warn', label:'⚠ sin bundle' };
  return { cls:'map-ok', label:'✓ mapeado' };
}

function qboOptions(list, selectedId){
  const sid = selectedId==null ? '' : String(selectedId);
  const opts = ['<option value="">— ninguno —</option>'];
  let found = false;
  (list||[]).forEach(it=>{
    const on = String(it.id)===sid; if(on) found = true;
    opts.push(`<option value="${esc(it.id)}"${on?' selected':''}>${esc(it.name)} (${esc(it.id)})</option>`);
  });
  if(sid && !found){
    const aviso = qboItems.loaded ? 'no encontrado en QBO' : (qboItems.loading ? 'cargando…' : 'QBO no disponible');
    opts.push(`<option value="${esc(sid)}" selected>ID ${esc(sid)} (${aviso})</option>`);
  }
  return opts.join('');
}

// Nombre legible de un ítem de servicio de QBO (para mostrar el mapeo global por fila).
function itemNombre(id){
  if(!id) return '<span style="color:var(--fg-4);">— sin definir —</span>';
  const it = (qboItems.servicios||[]).find(x=>String(x.id)===String(id));
  return it ? esc(it.name) : ('ID '+esc(id));
}

// Config global: Frecuencia y Mantenimiento comparten el MISMO ítem de QBO para todos.
async function loadFactConfig(){
  try{
    // Memo de sesión vía EmpresaService (guardar un mapeo lo invalida).
    const c = (window.EmpresaService?.getDoc
      ? await EmpresaService.getDoc('facturacion_config')
      : (await firebase.firestore().collection('empresa').doc('facturacion_config').get()).data()) || {};
    factConfig.qbo_item_frecuencia_id    = c.qbo_item_frecuencia_id || '';
    factConfig.qbo_item_mantenimiento_id = c.qbo_item_mantenimiento_id || '';
  }catch(e){ console.warn('factConfig', e); }
  refreshGlobalDisplay();
}

// Muestra el mapeo global como texto (read-only) + oculta el select, para que NO se
// cambie por accidente. Se edita con el botón ✏️ y confirmación.
function refreshGlobalDisplay(){
  const map = { Frec: factConfig.qbo_item_frecuencia_id, Mant: factConfig.qbo_item_mantenimiento_id };
  for(const s of ['Frec','Mant']){
    const lbl = document.getElementById('lbl'+s);
    const sel = document.getElementById('global'+s);
    if(lbl){
      const it = (qboItems.servicios||[]).find(x=>String(x.id)===String(map[s]));
      lbl.innerHTML = !map[s] ? '<span style="color:var(--fg-4);">— sin definir —</span>'
        : (it ? `${esc(it.name)} <span style="color:var(--fg-3);">(${esc(it.id)})</span>` : ('ID '+esc(map[s])));
      lbl.style.display='';
    }
    if(sel){ sel.innerHTML = qboOptions(qboItems.servicios, map[s]); sel.style.display='none'; }
    const btn = document.getElementById('btn'+s); if(btn) btn.style.display='';
  }
}

function editarGlobal(sufijo){
  const sel = document.getElementById('global'+sufijo);
  const lbl = document.getElementById('lbl'+sufijo);
  const btn = document.getElementById('btn'+sufijo);
  if(sel){ sel.style.display=''; sel.focus(); }
  if(lbl) lbl.style.display='none';
  if(btn) btn.style.display='none';
}

async function setGlobalItem(campo, value){
  const sufijo = campo==='qbo_item_frecuencia_id' ? 'Frec' : 'Mant';
  if(String(value) === String(factConfig[campo]||'')){ refreshGlobalDisplay(); return; }
  if(!await Modal.confirm({ title: 'Ítem global', confirmLabel: 'Cambiar', danger: true, message: 'Vas a cambiar el ítem global — afecta a TODOS los modelos. ¿Continuar?' })){
    refreshGlobalDisplay(); return; // revertir sin guardar
  }
  factConfig[campo] = value;
  try{
    window.Sesion?.olvidar?.('empresa:facturacion_config');
    await firebase.firestore().collection('empresa').doc('facturacion_config')
      .set({ [campo]: value, actualizado_at: firebase.firestore.FieldValue.serverTimestamp() }, { merge:true });
    Toast.show('Mapeo global guardado','ok');
    refreshGlobalDisplay();
    render();
  }catch(e){ console.error(e); Toast.show('No se pudo guardar el mapeo global','bad'); refreshGlobalDisplay(); }
}
window.setGlobalItem = setGlobalItem;
window.editarGlobal = editarGlobal;

/* ===== Render ===== */
function render(){
  const tbody = document.getElementById('tablaModelos');
  // El badge de mapeo resuelve el -R a su base por catálogo (123 filas: barato).
  if (window.ModeloFamilia && listaModelos) ModeloFamilia.cargar(listaModelos);
  const termRaw = (document.getElementById('q')?.value || '').trim();
  const term = termRaw.toLowerCase();
  _terminoBusqueda = termRaw;   // lo usa el atajo "Crear «…»" del estado vacío

  let data = (listaModelos||[]).filter(m => showInactivos ? true : (m.activo !== false));
  if (soloAlquiler) data = data.filter(m => m.es_alquiler === true);
  if (term) data = data.filter(m =>
    (m.modelo||'').toLowerCase().includes(term) || (m.marca||'').toLowerCase().includes(term));
  if (soloConfig) data = data.filter(m => mapeoBadge(m).cls === 'map-warn');

  data.sort((a,b)=> String(a.modelo||'').localeCompare(String(b.modelo||''), 'es', {numeric:true, sensitivity:'base'}));

  tbody.innerHTML = '';
  if (data.length === 0){
    // Buscar algo que no existe es EL momento en que se quiere crear: el estado
    // vacío ofrece el alta con el término ya escrito, en vez de dejar al usuario
    // a buscar el botón. Si el filtro "De alquiler" es el que esconde la fila,
    // primero se ofrece ampliar a "Todos" — crear un duplicado sería peor.
    let hint, cta = '';
    if (term && soloAlquiler){
      hint = `Ningún modelo <b>de alquiler</b> coincide con “${esc(termRaw)}”.`;
      cta = `<button type="button" class="btn btn-sm" onclick="setFiltroAlquiler(false)"><i data-lucide="list"></i> Buscar en todo el catálogo</button>
             <button type="button" class="btn btn-sm primary md-edit" onclick="crearDesdeBusqueda()"><i data-lucide="plus"></i> Crear “${esc(termRaw)}”</button>`;
    } else if (term){
      hint = `Ningún modelo coincide con “${esc(termRaw)}”.`;
      cta = `<button type="button" class="btn btn-sm primary md-edit" onclick="crearDesdeBusqueda()"><i data-lucide="plus"></i> Crear “${esc(termRaw)}”</button>`;
    } else if (soloAlquiler){
      hint = 'No hay modelos marcados como "Se alquila". Apaga <b>Solo alquiler</b> arriba y prende el toggle <b>¿Alquiler?</b> en los que se rentan.';
    } else {
      hint = 'Todavía no hay modelos en el catálogo.';
      cta = `<button type="button" class="btn btn-sm primary md-edit" onclick="abrirModal()"><i data-lucide="plus"></i> Nuevo modelo</button>`;
    }
    tbody.innerHTML = `<tr><td colspan="14" style="padding:24px; text-align:center; color:var(--fg-3);">
        <p style="margin:0 0 12px;">${hint}</p>
        <div style="display:flex; gap:8px; justify-content:center; flex-wrap:wrap;">${cta}</div>
      </td></tr>`;
    actualizarResumen();
    if (window.lucide) lucide.createIcons();
    return;
  }
  data.forEach(m => tbody.appendChild(renderRow(m)));
  actualizarResumen();
  if (window.lucide) lucide.createIcons();
}

function renderRow(m){
  const id = m.id;
  const b = mapeoBadge(m);
  const tr = document.createElement('tr');
  tr.dataset.id = id;
  const pocDis = m.es_poc===true;
  // Chip del vínculo variante→base: deja ver de un vistazo qué refurbished siguen
  // sin vincular a su modelo base (plan 07_modelos_variante_refurbished, paso 4).
  let varChip = '';
  if ((m.estado||'').toUpperCase() === 'R') {
    const base = m.variante_de ? (listaModelos||[]).find(x=>x.id===m.variante_de) : null;
    varChip = base
      ? `<span class="var-chip" title="Variante refurbished de ${esc(`${base.marca||''} ${base.modelo||''}`.trim())}">R → ${esc(base.modelo||'')}</span>`
      : `<span class="var-chip falta" title="Refurbished sin vincular a su modelo base">R sin vincular</span>`;
  }
  tr.innerHTML = `
    <td class="sticky-col modelo-cell">
      <span class="row-status"></span>
      ${esc(m.modelo||'—')}${varChip}<span class="modelo-sub">${esc(m.marca||'')}</span>
    </td>
    <td>${mapTipo(m.tipo)}</td>
    <td style="text-align:center"><label class="toggle-switch" title="¿Se alquila?"><input type="checkbox" data-field="es_alquiler" ${m.es_alquiler===true?'checked':''} ${_soloLectura?'disabled':''}><span class="toggle-track"></span><span class="toggle-thumb"></span></label></td>
    <td style="text-align:center"><label class="toggle-switch" title="¿Es POC? (POC no lleva frecuencia)"><input type="checkbox" data-field="es_poc" ${pocDis?'checked':''} ${_soloLectura?'disabled':''}><span class="toggle-track"></span><span class="toggle-thumb"></span></label></td>
    <td><input type="number" step="any" min="0" class="td-input td-num" data-field="precio_venta"
          value="${Number.isFinite(m.precio_venta)?m.precio_venta:''}" placeholder="0.00"
          title="Precio sugerido de venta — el editor de cotizaciones lo propone al elegir este modelo"></td>
    <td><input type="number" step="any" min="0" class="td-input td-num" data-field="precio_alquiler"
          value="${Number.isFinite(m.precio_alquiler)?m.precio_alquiler:''}" placeholder="0.00"></td>
    <td><input type="number" step="any" min="0" class="td-input td-num" data-field="precio_frecuencia"
          value="${Number.isFinite(m.precio_frecuencia)?m.precio_frecuencia:''}" placeholder="0.00" ${pocDis?'disabled title="POC no lleva frecuencia"':''}></td>
    <td><select class="td-select" data-field="qbo_item_alquiler_id" style="min-width:170px;">${qboOptions(qboItems.alquileres, m.qbo_item_alquiler_id)}</select></td>
    <td style="font-size:var(--fs-caption); color:var(--fg-2);">${pocDis ? '<span style="color:var(--fg-4);">— (POC)</span>' : itemNombre(factConfig.qbo_item_frecuencia_id)}</td>
    <td style="font-size:var(--fs-caption); color:var(--fg-2);">${itemNombre(factConfig.qbo_item_mantenimiento_id)}</td>
    <td><select class="td-select" data-field="qbo_bundle_id" style="min-width:170px;">${qboOptions(qboItems.bundles, m.qbo_bundle_id)}</select></td>
    <td class="map-cell"><span class="map-badge ${b.cls}">${b.label}</span></td>
    <td style="text-align:center"><label class="toggle-switch" title="Activo"><input type="checkbox" data-field="activo" ${m.activo!==false?'checked':''} ${_soloLectura?'disabled':''}><span class="toggle-track"></span><span class="toggle-thumb"></span></label></td>
    <td style="text-align:center"><button class="btn sm btn-ghost" title="Editar identidad" onclick="abrirModal('${id}')"><i data-lucide="pencil"></i></button></td>`;

  // Listeners inline (auto-guardado por celda)
  tr.querySelectorAll('input[type="number"]').forEach(inp=>{
    inp.addEventListener('input', ()=>{
      setRowStatus(id,'saving');
      onInlineUpdate(id, { [inp.dataset.field]: Math.max(0, Number(inp.value||0)) });
    });
  });
  tr.querySelectorAll('select[data-field]').forEach(sel=>{
    sel.addEventListener('change', ()=>{
      setRowStatus(id,'saving');
      onInlineUpdate(id, { [sel.dataset.field]: (sel.value||'').trim() });
    });
  });
  tr.querySelectorAll('input[type="checkbox"][data-field]').forEach(chk=>{
    chk.addEventListener('change', ()=>{
      setRowStatus(id,'saving');
      if(chk.dataset.field==='es_poc'){
        // POC no lleva frecuencia: refleja en memoria, limpia el monto y re-renderiza
        // (la celda de frecuencia queda deshabilitada / "— (POC)").
        const m = listaModelos.find(x=>x.id===id);
        if(m){ m.es_poc = chk.checked; if(chk.checked) m.precio_frecuencia = 0; }
        onInlineUpdate(id, chk.checked ? { es_poc:true, precio_frecuencia:0 } : { es_poc:false });
        render();
      } else {
        onInlineUpdate(id, { [chk.dataset.field]: !!chk.checked });
      }
    });
  });

  return tr;
}

function actualizarResumen(){
  const total = (listaModelos||[]).length;
  const alquiler = (listaModelos||[]).filter(m => m.es_alquiler === true).length;
  const conTarifa = (listaModelos||[]).filter(m => m.es_alquiler === true && Number(m.precio_alquiler) > 0).length;
  const pend = (listaModelos||[]).filter(m => m.es_alquiler === true && mapeoBadge(m).cls === 'map-warn').length;
  // Cobertura del precio de venta: es lo que el editor de cotizaciones propone
  // al elegir un modelo, y sin él el vendedor teclea cada precio a mano.
  const activos = (listaModelos||[]).filter(m => m.activo !== false);
  const conVenta = activos.filter(m => Number(m.precio_venta) > 0).length;
  const faltaVenta = activos.length - conVenta;
  if (_soloLectura) {
    // Bodega: sin tarifas ni cobertura de precios (información financiera).
    document.getElementById('resumenModelos').innerHTML = `<b>${total}</b> modelos · <b>${alquiler}</b> de alquiler`;
    return;
  }
  document.getElementById('resumenModelos').innerHTML =
    `<b>${total}</b> modelos · <b>${alquiler}</b> de alquiler · <b>${conTarifa}</b> con tarifa · `
    + `<span style="color:#92400E"><b>${pend}</b> sin configurar</span> · `
    + `<b>${conVenta}</b>/${activos.length} activos con precio de venta`
    + (faltaVenta ? ` <span style="color:#92400E">(faltan ${faltaVenta})</span>` : '');
}

/* ===== Guardado inline ===== */
function setRowStatus(id, state){
  const tr = document.querySelector(`#tablaModelos tr[data-id="${id}"]`);
  const dot = tr && tr.querySelector('.row-status');
  if(!dot) return;
  dot.classList.remove('saving','saved','error');
  if(state) dot.classList.add(state);
  if(_savedTimers[id]){ clearTimeout(_savedTimers[id]); delete _savedTimers[id]; }
  if(state==='saved'){ _savedTimers[id] = setTimeout(()=>{ dot.classList.remove('saved'); delete _savedTimers[id]; }, 1600); }
}

const onInlineUpdate = debounce(async (id, partial)=>{
  try{
    await ModelosService.updateModelo(id, partial);
    // Refleja en memoria y refresca el badge de esa fila.
    const m = listaModelos.find(x=>x.id===id);
    if(m){ Object.assign(m, partial);
      const tr = document.querySelector(`#tablaModelos tr[data-id="${id}"]`);
      const cell = tr && tr.querySelector('.map-cell');
      if(cell){ const b = mapeoBadge(m); cell.innerHTML = `<span class="map-badge ${b.cls}">${b.label}</span>`; }
    }
    setRowStatus(id,'saved');
    actualizarResumen();
  }catch(e){ console.error(e); setRowStatus(id,'error'); Toast.show('No se pudo guardar: '+e.message,'bad'); }
}, 600);

/* ===== Modal de identidad (crear / editar) ===== */
function abrirModal(id=null){
  modeloEditId = id;
  const creando = (id===null);
  document.getElementById('modalTitle').textContent = creando ? 'Nuevo modelo' : 'Editar modelo';
  const btnEl = document.getElementById('btnEliminar');
  if (btnEl) btnEl.style.display = creando ? 'none' : 'inline-flex';
  setVal('f-marca',''); setVal('f-modelo','');
  document.getElementById('f-tipo').value='P';
  document.getElementById('f-estado').value='N';
  setVal('f-minimo','5');
  document.getElementById('f-es-alquiler').checked = creando ? true : false; // en esta página, nuevo = de alquiler
  document.getElementById('f-alto').checked=false;
  document.getElementById('f-activo').checked=true;
  document.getElementById('f-sin-serial').checked=false;
  setVal('f-aliases','');
  setVal('f-descripcion','');
  setVal('f-notas','');

  if(!creando){
    const m = listaModelos.find(x=>x.id===id);
    if (m){
      setVal('f-marca', m.marca||''); setVal('f-modelo', m.modelo||'');
      document.getElementById('f-tipo').value = m.tipo||'P';
      document.getElementById('f-estado').value = m.estado||'N';
      setVal('f-minimo', Number.isFinite(m.minimo)?m.minimo:5);
      document.getElementById('f-es-alquiler').checked = m.es_alquiler===true;
      document.getElementById('f-alto').checked = m.alto_movimiento===true;
      document.getElementById('f-activo').checked = m.activo!==false;
      document.getElementById('f-sin-serial').checked = m.sin_serial===true;
      setVal('f-aliases', Array.isArray(m.aliases) ? m.aliases.join(', ') : (m.aliases||m.alias||''));
      setVal('f-descripcion', m.descripcion||'');
      setVal('f-notas', m.notas||'');
    }
  }
  // Vínculo variante→base: se puebla con el tipo ya fijado y solo se muestra si es R.
  const mEdit = creando ? null : (listaModelos.find(x=>x.id===id) || null);
  poblarVarianteDe(mEdit ? (mEdit.variante_de||'') : '', document.getElementById('f-tipo').value || '');
  onEstadoChange();

  Modal.open('overlay');
  if (window.lucide) lucide.createIcons();
}
function cerrarModal(){ Modal.close('overlay'); modeloEditId=null; }

// Alta desde el estado vacío: arranca con lo que se estaba buscando ya escrito
// en Modelo y el foco en Marca, que es lo único que falta por decidir.
function crearDesdeBusqueda(){
  const termino = _terminoBusqueda;
  abrirModal();
  setVal('f-modelo', termino);
  document.getElementById('f-marca')?.focus();
}

/* ===== Vínculo variante refurbished → base (plan 07_modelos_variante_refurbished) =====
   El doc refurbished conserva SU propio precio_alquiler y mapeo QBO (el ítem "R"
   con costo 0). `variante_de` solo declara de qué modelo base es la versión
   refurbished, para que la unidad facturable pueda nacer como (base + condición). */

// Llena el selector con los modelos base (estado N, activos), priorizando el
// mismo tipo. Excluye el propio doc y los que ya son variantes (sin cadenas).
function poblarVarianteDe(seleccion='', tipoActual=''){
  const sel = document.getElementById('f-variante-de');
  if (!sel) return;
  const bases = (listaModelos||[])
    .filter(m => (m.estado||'N').toUpperCase()==='N' && m.activo!==false && !m.variante_de && m.id!==modeloEditId)
    .sort((a,b)=>{
      const ta=(a.tipo||'')===tipoActual?0:1, tb=(b.tipo||'')===tipoActual?0:1;
      if(ta!==tb) return ta-tb;
      return `${a.marca||''} ${a.modelo||''}`.localeCompare(`${b.marca||''} ${b.modelo||''}`,'es',{sensitivity:'base'});
    });
  sel.innerHTML = '<option value="">— Sin vincular —</option>' + bases.map(m => {
    const nom = `${(m.marca||'').trim()} ${(m.modelo||'').trim()}`.trim();
    const distinto = (m.tipo||'') !== tipoActual ? ` · ${m.tipo||'?'}` : '';
    return `<option value="${m.id}" ${m.id===seleccion?'selected':''}>${esc(nom)}${distinto}</option>`;
  }).join('');
}

// Base sugerida para un refurbished: la fila N activa con el mismo nombre sin
// el sufijo -R (misma marca si hay varias). null si no existe.
function sugerirBase(modelo, marca){
  const tight = (s) => String(s||'').normalize('NFD').replace(/[^\x00-\x7f]/g,'').toUpperCase().replace(/[^A-Z0-9]/g,'');
  const nombre = tight(String(modelo||'').trim().replace(/[\s-]R$/i, ''));
  if (!nombre) return null;
  const cands = (listaModelos||[]).filter(m => m.id !== modeloEditId && m.activo !== false
    && (m.estado||'N').toUpperCase() === 'N' && !m.variante_de && tight(m.modelo) === nombre);
  if (!cands.length) return null;
  return cands.find(m => tight(m.marca) === tight(marca)) || cands[0];
}

// Muestra el selector solo para refurbished (estado R).
function onEstadoChange(){
  const esR = (document.getElementById('f-estado')||{}).value === 'R';
  const wrap = document.getElementById('wrap-variante');
  if (wrap) wrap.style.display = esR ? '' : 'none';
  if (esR) poblarVarianteDe(
    (document.getElementById('f-variante-de')||{}).value || '',
    (document.getElementById('f-tipo')||{}).value || ''
  );
}

async function guardarModelo(){
  const marca=(document.getElementById('f-marca').value||'').trim();
  const modelo=(document.getElementById('f-modelo').value||'').trim();
  if(!marca || !modelo){ Toast.show('Marca y Modelo son requeridos','warn'); return; }
  const payload = {
    marca, modelo,
    tipo: document.getElementById('f-tipo').value,
    estado: document.getElementById('f-estado').value,
    minimo: Math.max(0, Number(document.getElementById('f-minimo').value||0)),
    es_alquiler: document.getElementById('f-es-alquiler').checked,
    alto_movimiento: document.getElementById('f-alto').checked,
    activo: document.getElementById('f-activo').checked,
    // Accesorio sin serial (fuentes, cargadores): el pool lo ignora, así que el
    // cierre de una ENTRADA no lo reporta como "no existe en inventario".
    sin_serial: document.getElementById('f-sin-serial').checked,
    // Aliases: grafías alternativas (coma/; separadas), sin duplicados ni vacíos.
    // Las usa el backfill linkModeloIdPoc para enlazar equipos con nombre viejo.
    aliases: [...new Set((document.getElementById('f-aliases').value||'')
      .split(/[,;]/).map(s=>s.trim()).filter(Boolean))],
    notas: (document.getElementById('f-notas').value||'').trim(),
    // Descripción: la ÚNICA de estos campos que ve el cliente. cot-editor-state
    // la copia al `spec` del renglón y sale impresa en la propuesta.
    descripcion: (document.getElementById('f-descripcion').value||'').trim().slice(0, 140),
  };
  // Candado -R vs estado: el nombre "-R" es la convención de refurbished, pero lo
  // que manda en los puntos de captura es `estado` — un "-R" guardado como Nuevo
  // hace que cada radio que se reciba entre con condición "nuevo" en silencio
  // (pasó con el DGP8550-R el 2026-08-21). Se puede seguir, pero a conciencia.
  if (/[\s-]r$/i.test(modelo) && payload.estado !== 'R') {
    const ok = await Modal.confirm({
      title: 'El nombre termina en -R pero el estado es Nuevo',
      message: `<b>${esc(marca)} ${esc(modelo)}</b> termina en <b>-R</b>, que en el catálogo significa refurbished, pero está por guardarse con estado <b>Nuevo</b>. Todo radio que se reciba de este modelo entrará como "nuevo". Si es refurbished, cancela y cambia el estado a Refurbished.`,
      confirmLabel: 'Guardar como Nuevo igual',
      danger: true,
    });
    if (!ok) return;
  }
  // Vínculo variante→base: solo tiene sentido en refurbished. En "Nuevo" se limpia
  // para que no queden vínculos colgando si se cambia el estado.
  let varSel = (document.getElementById('f-variante-de')||{}).value || '';
  if (payload.estado === 'R') {
    // Candado "una familia, dos filas" (2026-09-07): una fila R con base en el
    // catálogo (mismo nombre sin -R) queda vinculada SIEMPRE — sin vínculo el
    // pareo N/R de contratos, tarifas y Anexo A no la reconoce.
    if (!varSel) {
      const base = sugerirBase(modelo, marca);
      if (base) { varSel = base.id; Toast.show(`Vinculado a su modelo base ${esc(`${base.marca||''} ${base.modelo||''}`.trim())}`, 'ok'); }
    }
    if (varSel === modeloEditId) { Toast.show('Un modelo no puede ser variante de sí mismo','warn'); return; }
    const destino = (listaModelos||[]).find(x => x.id === varSel);
    if (varSel && !destino) { Toast.show('El modelo base elegido ya no existe','warn'); return; }
    if (destino && (destino.estado||'N').toUpperCase() !== 'N') { Toast.show('La base debe ser un modelo Nuevo (estado N)','warn'); return; }
    if (destino && destino.variante_de) { Toast.show('La base no puede ser a su vez una variante','warn'); return; }
    payload.variante_de = varSel;
  } else {
    payload.variante_de = '';
  }
  try{
    if (modeloEditId===null){ await ModelosService.addModelo(payload); Toast.show('Modelo creado','ok'); }
    else { await ModelosService.updateModelo(modeloEditId, payload); Toast.show('Modelo actualizado','ok'); }
    cerrarModal();
    await cargarModelos();
    render();
  }catch(e){ console.error(e); Toast.show('Error al guardar','bad'); }
}

// Cuántos documentos apuntan a este modelo por modelo_id (tope 500 por
// colección: basta para decidir). null = no se pudo leer (rules o red).
async function contarReferenciasModelo(id){
  const TOPE = 500;
  const contar = async (col, label) => {
    try {
      const snap = await firebase.firestore().collection(col).where('modelo_id', '==', id).limit(TOPE).get();
      return { label, n: snap.size, tope: snap.size >= TOPE };
    } catch (e) { console.warn('[modelos] no se pudo contar', col, e); return { label, n: null }; }
  };
  const [pool, poc] = await Promise.all([
    contar('equipos_pool', 'equipo(s) en Almacén'),
    contar('poc_devices', 'ficha(s) en la Base PoC'),
  ]);
  const variantes = (listaModelos || []).filter(x => x.variante_de === id).length;
  return [pool, poc, { label: 'modelo(s) del catálogo que lo tienen como base (variantes)', n: variantes }];
}

// Eliminar (permanente) — pensado para consolidar duplicados del catálogo.
async function eliminarModelo(){
  if (modeloEditId===null) return;
  const m = listaModelos.find(x=>x.id===modeloEditId);
  const nombre = m ? `${(m.marca||'').trim()} ${(m.modelo||'').trim()}`.trim() : 'este modelo';
  // Contar las referencias ANTES de confirmar: "si está en uso" sin decir
  // cuánto obligaba a adivinar cuál de los duplicados borrar (auditoría UX
  // 2026-09-28). Los contratos guardan el modelo dentro del arreglo `equipos`
  // y no se pueden contar con una consulta: se advierte aparte.
  const refs = await contarReferenciasModelo(modeloEditId);
  const refsHtml = refs.map(r => `<li>${r.n === null ? 'no se pudo contar' : `<b>${r.n}${r.tope ? '+' : ''}</b>`} ${r.label}</li>`).join('');
  const enUso = refs.some(r => r.n);
  const ok = await Modal.confirm({
    title: 'Eliminar modelo',
    message: `Vas a eliminar <b>${esc(nombre)}</b> del catálogo de forma permanente. Úsalo para consolidar duplicados.<br><br>`
      + `Referencias a este modelo:<ul style="margin:6px 0 0 18px;">${refsHtml}</ul>`
      + `<p style="margin:8px 0 0;">Los contratos también pueden usarlo (va dentro de sus líneas de equipo y no se cuenta aquí).</p>`
      + (enUso ? `<p style="margin:8px 0 0;color:var(--status-critical,#b91c1c);"><b>Está en uso:</b> esas referencias quedarán sin catálogo. Deja la fila que esté en uso y borra la repetida.</p>` : ''),
    confirmLabel: enUso ? 'Eliminar de todos modos' : 'Eliminar',
    danger: true,
  });
  if (!ok) return;
  try{
    await ModelosService.deleteModelo(modeloEditId);
    Toast.show('Modelo eliminado','ok');
    cerrarModal();
    await cargarModelos();
    render();
  }catch(e){ console.error(e); Toast.show('No se pudo eliminar el modelo','bad'); }
}

/* ===== Exportar ===== */
async function exportarExcel(){
  await cargarXLSX();   // SheetJS bajo demanda
  const wb = XLSX.utils.book_new();
  const ws = [["Marca","Modelo","Tipo","Alquiler","Frecuencia","Item QBO","Bundle QBO","Mapeo","Activo"]];
  (listaModelos||[]).forEach(m=>{
    ws.push([ m.marca||'', m.modelo||'', mapTipo(m.tipo),
      Number.isFinite(m.precio_alquiler)?m.precio_alquiler:'', Number.isFinite(m.precio_frecuencia)?m.precio_frecuencia:'',
      m.qbo_item_alquiler_id||'', m.qbo_bundle_id||'', mapeoBadge(m).label, (m.activo!==false)?'Sí':'No' ]);
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(ws), "Modelos");
  XLSX.writeFile(wb, `Modelos_Tarifas_${new Date().toISOString().split('T')[0]}.xlsx`);
}

/* ===== Importar desde QuickBooks (revisar → aprobar → ingresar) ===== */
let qboCandidatos = [];

async function importarDeQBO(){
  document.getElementById('btnImportarQbo').disabled = true;
  document.getElementById('qboBody').innerHTML = '<p style="color:var(--fg-3);">Consultando QuickBooks…</p>';
  Modal.open('overlayQbo');
  if (window.lucide) lucide.createIcons();
  try{
    const res = await firebase.functions().httpsCallable('listQBOEquipos')();
    qboCandidatos = (res.data && res.data.equipos) || [];
    renderQboPreview();
  }catch(e){
    console.error('listQBOEquipos', e);
    document.getElementById('qboBody').innerHTML = `<p style="color:#b91c1c;">No se pudo consultar QuickBooks: ${esc(e.message||'')}</p>`;
  }
}

function _normMod(s){ return String(s||'').trim().toLowerCase(); }

// Detecta modelos ya existentes por qbo_item_alquiler_id (preferente) o nombre.
function _existingModelosIndex(){
  const byId = new Set(), byName = new Set();
  (listaModelos||[]).forEach(m=>{
    if(m.qbo_item_alquiler_id) byId.add(String(m.qbo_item_alquiler_id));
    if(m.modelo) byName.add(_normMod(m.modelo));
  });
  return { byId, byName };
}

function renderQboPreview(){
  const { byId, byName } = _existingModelosIndex();
  const rows = qboCandidatos.map((c, idx)=>{
    const existe = byId.has(String(c.qbo_item_alquiler_id)) || byName.has(_normMod(c.modelo));
    return { ...c, idx, existe };
  });
  const nuevas = rows.filter(r=>!r.existe).length;
  const body = document.getElementById('qboBody');
  const btn = document.getElementById('btnImportarQbo');

  if(!rows.length){
    body.innerHTML = '<p style="color:var(--fg-3);">No hay items "Alquiler - …" en QuickBooks.</p>';
    btn.disabled = true; return;
  }
  btn.disabled = (nuevas === 0);
  body.innerHTML = `
    <p style="margin:0 0 10px; font-size:var(--fs-body-s); color:var(--fg-3);">
      <b>${rows.length}</b> modelos en QuickBooks · <b style="color:#065F46;">${nuevas}</b> nuevos · <b>${rows.length-nuevas}</b> ya existen.
      Revisa y desmarca los que no quieras antes de aprobar. La marca y el tipo se completan después.
    </p>
    <div class="table-scroll" style="max-height:55vh; overflow:auto;">
      <table class="app-table" style="font-size:var(--fs-body-s);">
        <thead><tr>
          <th style="width:34px;"><input type="checkbox" id="qbo-all" checked onchange="toggleAllQbo(this.checked)"></th>
          <th>Modelo</th><th style="text-align:right;">Alquiler $</th>
          <th>Item QBO "Alquiler"</th><th>Bundle "Mensualidad"</th><th>Estado</th>
        </tr></thead>
        <tbody>${rows.map(r=>`
          <tr style="${r.existe?'opacity:.55;':''}">
            <td><input type="checkbox" class="qbo-chk" data-idx="${r.idx}" ${r.existe?'disabled':'checked'}></td>
            <td style="font-weight:600;">${esc(r.modelo)}</td>
            <td style="text-align:right; font-family:var(--font-mono);">$${Number(r.precio_alquiler||0).toFixed(2)}</td>
            <td>${esc(r.qbo_item_alquiler_name||'—')}</td>
            <td>${r.qbo_bundle_id ? esc(r.qbo_bundle_name) : '<span class="map-badge map-warn">⚠ sin bundle</span>'}</td>
            <td>${r.existe?'<span class="map-badge map-none">ya existe</span>':'<span class="map-badge map-ok">nuevo</span>'}</td>
          </tr>`).join('')}</tbody>
      </table>
    </div>`;
  if (window.lucide) lucide.createIcons();
}

function toggleAllQbo(on){
  document.querySelectorAll('.qbo-chk:not(:disabled)').forEach(c=> c.checked = on);
}

async function confirmarImportQbo(){
  const seleccion = [...document.querySelectorAll('.qbo-chk:checked')]
    .map(c=> qboCandidatos[Number(c.dataset.idx)]).filter(Boolean);
  if(!seleccion.length){ Toast.show('No hay modelos seleccionados','warn'); return; }
  const rows = seleccion.map(c=>({
    marca: '',
    modelo: c.modelo,
    es_alquiler: true,
    activo: true,
    precio_alquiler: Number(c.precio_alquiler||0),
    qbo_item_alquiler_id: c.qbo_item_alquiler_id||'',
    qbo_bundle_id: c.qbo_bundle_id||'',
    origen: 'quickbooks',
  }));
  const btn = document.getElementById('btnImportarQbo'); btn.disabled = true;
  try{
    const uid = firebase.auth().currentUser?.uid || null;
    await ModelosService.importModelos(rows, uid);
    Toast.show(`${rows.length} modelo(s) importados`,'ok');
    cerrarQbo();
    await cargarModelos();
    render();
  }catch(e){ console.error(e); Toast.show('Error al importar: '+e.message,'bad'); btn.disabled = false; }
}

function cerrarQbo(){ Modal.close('overlayQbo'); }

/* ===== Proponer mapeo QBO a modelos existentes (verificar → aprobar) ===== */
let mapeoPropuestas = [];

async function proponerMapeoQBO(){
  document.getElementById('btnAplicarMapeo').disabled = true;
  document.getElementById('mapeoBody').innerHTML = '<p style="color:var(--fg-3);">Consultando QuickBooks…</p>';
  Modal.open('overlayMapeo');
  if (window.lucide) lucide.createIcons();
  try{
    const res = await firebase.functions().httpsCallable('listQBOEquipos')();
    const cands = (res.data && res.data.equipos) || [];
    const byName = {};
    cands.forEach(c => { byName[_normMod(c.modelo)] = c; });
    // Propone para los modelos existentes que tienen equivalente y donde cambia algo.
    mapeoPropuestas = (listaModelos||[]).map(m=>{
      const c = byName[_normMod(m.modelo)];
      if(!c) return null;
      const itemProp = String(c.qbo_item_alquiler_id||''), itemActual = String(m.qbo_item_alquiler_id||'');
      const bundleProp = String(c.qbo_bundle_id||''),      bundleActual = String(m.qbo_bundle_id||'');
      const itemChange = !!itemProp && itemProp !== itemActual;
      const bundleChange = !!bundleProp && bundleProp !== bundleActual;
      if(!itemChange && !bundleChange) return null;
      return { id:m.id, modelo:m.modelo,
        item_id:itemProp, item_name:c.qbo_item_alquiler_name||'', itemChange, itemActual,
        bundle_id:bundleProp, bundle_name:c.qbo_bundle_name||'', bundleChange, bundleActual };
    }).filter(Boolean);
    renderMapeoPreview();
  }catch(e){
    console.error('proponerMapeoQBO', e);
    document.getElementById('mapeoBody').innerHTML = `<p style="color:#b91c1c;">No se pudo consultar QuickBooks: ${esc(e.message||'')}</p>`;
  }
}

function renderMapeoPreview(){
  const body = document.getElementById('mapeoBody');
  const btn = document.getElementById('btnAplicarMapeo');
  if(!mapeoPropuestas.length){
    body.innerHTML = '<p style="color:var(--fg-3);">Los modelos con equivalente en QuickBooks ya están mapeados. No hay cambios por proponer.</p>';
    btn.disabled = true; return;
  }
  btn.disabled = false;
  const tag = (change, prop, actual) => !prop ? '' : (!change ? '<span class="map-badge map-ok">= actual</span>'
    : (actual ? '<span class="map-badge map-warn">reemplaza</span>' : '<span class="map-badge map-ok">nuevo</span>'));
  body.innerHTML = `
    <p style="margin:0 0 10px; font-size:var(--fs-body-s); color:var(--fg-3);">
      <b>${mapeoPropuestas.length}</b> modelo(s) con mapeo propuesto (match por nombre con QuickBooks).
      Verifica el item de <b>Alquiler</b> y el bundle de <b>Mensualidad</b>, desmarca lo que no quieras y aplica.
    </p>
    <div class="table-scroll" style="max-height:55vh; overflow:auto;">
      <table class="app-table" style="font-size:var(--fs-body-s);">
        <thead><tr>
          <th style="width:34px;"><input type="checkbox" id="mapeo-all" checked onchange="toggleAllMapeo(this.checked)"></th>
          <th>Modelo</th>
          <th>Item "Alquiler" propuesto</th>
          <th>Bundle "Mensualidad" propuesto</th>
        </tr></thead>
        <tbody>${mapeoPropuestas.map((p,idx)=>`
          <tr>
            <td><input type="checkbox" class="mapeo-chk" data-idx="${idx}" checked></td>
            <td style="font-weight:600;">${esc(p.modelo)}</td>
            <td>${p.item_id ? esc(p.item_name) : '—'} ${tag(p.itemChange, p.item_id, p.itemActual)}</td>
            <td>${p.bundle_id ? (esc(p.bundle_name)+' '+tag(p.bundleChange, p.bundle_id, p.bundleActual)) : '<span class="map-badge map-warn">⚠ sin bundle</span>'}</td>
          </tr>`).join('')}</tbody>
      </table>
    </div>`;
  if (window.lucide) lucide.createIcons();
}

function toggleAllMapeo(on){
  document.querySelectorAll('.mapeo-chk:not(:disabled)').forEach(c=> c.checked = on);
}

async function confirmarMapeo(){
  const seleccion = [...document.querySelectorAll('.mapeo-chk:checked')]
    .map(c=> mapeoPropuestas[Number(c.dataset.idx)]).filter(Boolean);
  if(!seleccion.length){ Toast.show('No hay mapeos seleccionados','warn'); return; }
  const btn = document.getElementById('btnAplicarMapeo'); btn.disabled = true;
  try{
    for(const p of seleccion){
      const upd = {};
      if(p.item_id)   upd.qbo_item_alquiler_id = p.item_id;
      if(p.bundle_id) upd.qbo_bundle_id = p.bundle_id;
      if(Object.keys(upd).length) await ModelosService.updateModelo(p.id, upd);
    }
    Toast.show(`Mapeo aplicado a ${seleccion.length} modelo(s)`,'ok');
    cerrarMapeo();
    await cargarModelos();
    render();
  }catch(e){ console.error(e); Toast.show('Error al aplicar: '+e.message,'bad'); btn.disabled = false; }
}

function cerrarMapeo(){ Modal.close('overlayMapeo'); }

/* ===== Exponer ===== */
// Se llama desde el interruptor y también desde el estado vacío ("Ver todos los
// modelos"), así que sincroniza el control además de re-pintar.
function setFiltroAlquiler(v){
  soloAlquiler = v;
  const chk = document.getElementById('chkSoloAlquiler');
  if (chk) chk.checked = v;
  document.getElementById('filtroAlquiler')?.classList.toggle('is-on', v);
  render();
}
window.setFiltroAlquiler = setFiltroAlquiler;
window.abrirModal = abrirModal;
window.crearDesdeBusqueda = crearDesdeBusqueda;
window.cerrarModal = cerrarModal;
window.guardarModelo = guardarModelo;
window.eliminarModelo = eliminarModelo;
window.exportarExcel = exportarExcel;
window.importarDeQBO = importarDeQBO;
window.toggleAllQbo = toggleAllQbo;
window.confirmarImportQbo = confirmarImportQbo;
window.cerrarQbo = cerrarQbo;
window.proponerMapeoQBO = proponerMapeoQBO;
window.toggleAllMapeo = toggleAllMapeo;
window.confirmarMapeo = confirmarMapeo;
window.cerrarMapeo = cerrarMapeo;
function cerrarSesion(){ firebase.auth().signOut().then(()=>window.location.href="../login.html"); }
window.cerrarSesion = cerrarSesion;

/* ===== Salud del catálogo — "una familia, dos filas" (2026-09-07) =====
   Lo que rompe el pareo N/R o la facturación, en un solo lugar. Las
   comprobaciones de catálogo salen de listaModelos (en vivo); las que cruzan el
   pool y los contratos vienen del reporte diario admin_reportes/salud_catalogo
   (lo arma el job agregadoPoolDiario de las 05:30). Solo administrador y contabilidad ven esta página. */
async function renderSalud(){
  const box = document.getElementById('saludCatalogo');
  if (!box || !window.ModeloFamilia) return;
  ModeloFamilia.cargar(listaModelos || []);
  const activos = (listaModelos||[]).filter(m => m.activo !== false);
  const nombre = (m) => `${m.marca||''} ${m.modelo||''}`.trim();
  const esR = (m) => (m.estado||'N').toUpperCase() === 'R';
  const rSinBase = activos.filter(m => esR(m) && !m.variante_de && ModeloFamilia.familiaDe({ modelo_id: m.id }) !== m.id);
  // Propio o heredado de la base (decisión 15): solo es problema si ninguno lo tiene.
  const fact = (m) => ModeloFamilia.facturacionDe({ modelo_id: m.id });
  const rSinQbo = activos.filter(m => esR(m) && m.es_alquiler === true && !fact(m).qbo_item_alquiler_id);
  const rSinPrecio = activos.filter(m => esR(m) && m.es_alquiler === true && !fact(m).precio_alquiler);
  const nombreR = activos.filter(m => !esR(m) && /[\s-]R$/i.test(String(m.modelo||'').trim()));

  let rep = null;
  try {
    const snap = await firebase.firestore().collection('admin_reportes').doc('salud_catalogo').get();
    rep = snap.exists ? snap.data() : null;
  } catch (e) { /* sin permiso o sin reporte: se muestra solo lo del catálogo */ }

  const filas = [];
  const fila = (n, txt, cls, detalle) => filas.push({ n, txt, cls, detalle });
  fila(rSinBase.length, 'refurbished sin vincular a su modelo base (existe por nombre)', 'bad',
    rSinBase.map(m => `${esc(nombre(m))} → ${esc(ModeloFamilia.familiaLabel(ModeloFamilia.familiaDe({ modelo_id: m.id })))}`).join(' · '));
  fila(nombreR.length, 'con nombre "-R" pero estado Nuevo', 'bad', nombreR.map(m => esc(nombre(m))).join(' · '));
  fila(rSinQbo.length, 'refurbished que se alquilan sin ítem de QuickBooks (ni propio ni del modelo base)', 'warn', rSinQbo.map(m => esc(nombre(m))).join(' · '));
  fila(rSinPrecio.length, 'refurbished que se alquilan sin precio de alquiler (ni propio ni del modelo base)', 'warn', rSinPrecio.map(m => esc(nombre(m))).join(' · '));
  if (rep) {
    fila(Number(rep.fichas_condicion_total||0), 'fichas del pool cuya condición contradice su fila', 'bad',
      (rep.fichas_condicion||[]).map(x => `${esc(x.modelo)}: ${x.n} (fila ${x.fila}, ficha ${x.ficha})`).join(' · '));
    fila((rep.fichas_sin_fila_r||[]).reduce((s,x)=>s+x.n,0), 'radios refurbished en familias sin fila -R', 'warn',
      (rep.fichas_sin_fila_r||[]).map(x => `${esc(x.modelo)}: ${x.n}`).join(' · '));
    fila(Number(rep.contratos_sin_linea_total||0), 'radios de contratos vivos sin línea ni por familia', 'bad',
      (rep.contratos_sin_linea||[]).map(x => `<a href="../clientes/centro.html?id=${encodeURIComponent(x.cliente_id||'')}">${esc(x.contrato_id)}</a> ${esc(x.cliente)}: ${x.n}`).join(' · '));
    fila(Number(rep.contratos_puente_total||0), 'radios que casan con su línea solo por familia N/R (informativo)', 'info',
      (rep.contratos_puente||[]).slice(0, 12).map(x => `${esc(x.contrato_id)}: ${x.n}`).join(' · '));
  }
  const conProblema = filas.filter(f => f.n > 0);
  const gen = rep?.generado_at?.toDate ? rep.generado_at.toDate().toLocaleString('es-PA') : null;
  const color = { bad: 'var(--bad, #A03030)', warn: 'var(--warn-deep, #8A6415)', info: 'var(--fg-3)' };
  box.style.display = '';
  box.innerHTML = `
    <div style="padding:var(--sp-3) var(--sp-4); display:flex; gap:12px; align-items:baseline; flex-wrap:wrap;">
      <b style="font-size:var(--fs-body-s);">Salud del catálogo</b>
      <span style="font-size:var(--fs-caption); color:var(--fg-3);">${conProblema.length ? `${conProblema.length} punto(s) por atender` : 'todo en orden'}${gen ? ` · pool y contratos al ${esc(gen)}` : ' · el cruce con pool y contratos llega con el reporte diario'}</span>
    </div>
    ${conProblema.length ? `<div style="padding:0 var(--sp-4) var(--sp-3); display:grid; gap:6px;">${conProblema.map(f => `
      <details style="font-size:var(--fs-body-s);">
        <summary style="cursor:pointer; color:${color[f.cls]};"><b style="font-variant-numeric:tabular-nums;">${f.n}</b> ${f.txt}</summary>
        <div style="margin:4px 0 0 18px; font-size:var(--fs-dense); color:var(--fg-3); line-height:1.6;">${f.detalle || '—'}</div>
      </details>`).join('')}</div>` : ''}`;
}

// --- Puente window (F1, docs/plans/PLAN_MIGRACION_MODULAR.md) ---
// Estos nombres los usan otros archivos o el HTML (onclick / inline). Hoy son
// globales porque el archivo es un <script> clásico; al empaquetarse como
// módulo ES dejarían de serlo. El puente los publica de forma explícita.
Object.assign(window, {
  onEstadoChange
});

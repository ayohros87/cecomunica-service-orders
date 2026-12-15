// @ts-nocheck
// Centro de gestión de clientes — Plan de seriales de la renovación (2026-09-04).
// Sección de clientes-centro.js (partido el 2026-09-28, auditoría UX §4.3 #13).
// centro-core.js define window.Centro; aquí se le suman estos métodos. El
// orden de carga lo fija js/entry/clientes-centro.js.
Object.assign(window.Centro, {
  /* ═════════ Plan de seriales de la renovación (2026-09-04) ═════════
   * Reclamo de Alberto (caso CENTRO CULTURAL CHINO PANAMEÑO): la renovación
   * no aclaraba QUÉ seriales siguen con el cliente. La tabla solo listaba las
   * fichas colgadas de un contrato de origen del sistema — y los contratos
   * viejos (legacy) no tienen seriales, así que salía vacía mientras el pool
   * tenía 22 fichas amarradas al cliente por la migración POC, sin verificar.
   *
   * Ahora la tabla es LA CUENTA COMPLETA: todo lo que el pool dice que el
   * cliente tiene (contrato de origen, custodia sin contrato, migración sin
   * verificar), con destino por serial — continúa / se devuelve / se
   * reemplaza / el cliente NO lo tiene — más los seriales que el vendedor
   * AGREGA porque el cliente sí los tiene y el sistema no lo sabía. Al
   * aprobarse, functions/src/lib/planRenovacion.js lo aplica: los
   * 'continúa' entran como filas del contrato (→ Anexo A), los 'no lo
   * tiene' se sueltan del cliente (→ por clasificar). */

  // Unidades del pool que el sistema le atribuye al cliente. `fuente` dice
  // de dónde viene la atribución (rastro para el aprobador y el kardex).
  //
  // Los radios EN TALLER que cuelgan de un contrato también son de la cuenta
  // (Alberto, 2026-12-09). Antes no salían: el 2026-11-25 una renovación de
  // una cuenta con sus 21 radios en taller mostró "el sistema no le atribuye
  // ningún serial a este cliente", se marcó "Confirmo que el cliente no tiene
  // equipos", el contrato nació sin plan y hubo que anularlo. El radio está
  // en nuestro taller por una orden, pero sigue siendo del contrato: entra con
  // "Continúa" puesto. Al aprobarse, onSerialWrite solo le cambia el contrato
  // (noTocarDesde en_taller): el estado lo sigue llevando la orden.
  // Un radio en taller SIN contrato (custodia) sigue fuera: es una reparación
  // de un equipo suelto, no parte de lo que se renueva.
  _wcEnTaller(e) {
    return !!e && e.estado === 'en_taller' && !!e.asignacion?.contrato_doc_id;
  },
  _wcUnidadesCuenta(origenIds) {
    const ids = origenIds || [];
    return this.equipos
      .filter(e => ['en_cliente', 'asignado_contrato', 'por_clasificar'].includes(e.estado) || this._wcEnTaller(e))
      .map(e => {
        const cid = e.asignacion?.contrato_doc_id || null;
        const fuente = e.estado === 'por_clasificar' || e.verificado === false && e.origen === 'migracion_poc' && !cid
          ? 'migracion' : cid ? 'origen' : 'custodia';
        return { u: e, fuente, deOrigen: !!cid && ids.includes(cid), enTaller: this._wcEnTaller(e) };
      })
      // Primero las del origen que se renueva, luego custodia, luego migración.
      .sort((a, b) => (['origen', 'custodia', 'migracion'].indexOf(a.fuente) - ['origen', 'custodia', 'migracion'].indexOf(b.fuente))
        || String(a.u.serial || a.u.id).localeCompare(String(b.u.serial || b.u.id)));
  },

  _wcFuenteHtml(fuente, u) {
    if (fuente === 'origen') return `<span class="cg-mono">${this.esc(u.asignacion?.contrato_id || 'contrato')}</span>`;
    if (fuente === 'custodia') return '<span style="color:var(--fg-3);">en campo · sin contrato</span>';
    if (fuente === 'agregado') return '<span style="color:var(--ok-deep, #065F46);">agregado por ti</span>';
    return '<span style="color:var(--warn-deep, #92400E);" title="La ficha llegó de la migración POC y nadie la verificó con el cliente">migración · sin verificar</span>';
  },

  // Celda de destino de un serial: el destino es OBLIGATORIO (arranca en
  // "— elige —"; Alberto 2026-09-04: "este paso tiene que ser obligatorio
  // para el vendedor"). 'Se reemplaza' siempre está y pregunta POR QUÉ: uno
  // nuevo del mismo modelo o de OTRO modelo del catálogo. 'Continúa' ofrece
  // el check de refurbished por serial.
  //
  // En taller (st.enTaller): arranca en "Continúa" y no ofrece "El cliente no
  // lo tiene" — es verdad que no lo tiene, está con nosotros, y esa opción
  // significa otra cosa (se suelta de la cuenta y queda por clasificar).
  _wcDestinoCelda(id, st = {}) {
    const opts = st.enTaller
      ? [['continua', 'Continúa'], ['reemplaza', 'Se reemplaza'], ['devuelve', 'Se devuelve']]
      : [['', '— elige —'], ['continua', 'Continúa'], ['reemplaza', 'Se reemplaza'], ['devuelve', 'Se devuelve'], ['no_tiene', 'El cliente no lo tiene']];
    const d = opts.some(o => o[0] === st.destino) ? st.destino : (st.enTaller ? 'continua' : '');
    const modelos = (this.modelos || []).map(m => `<option value="${this.esc(m.id)}" ${st.reemplazo === m.id ? 'selected' : ''}>${this.esc(m.label)}</option>`).join('');
    return `<div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
      <select class="form-select" data-wcp="${this.esc(id)}" onchange="Centro._wcDestinoChange(this)" style="min-width:170px; ${d ? '' : 'border-color:var(--warn, #F59E0B);'}">
        ${opts.map(([v, l]) => `<option value="${v}" ${v === d ? 'selected' : ''}${v ? ` title="${this.esc(l + ': ' + TransicionPlan.DESTINO_AYUDA[v])}"` : ''}>${l}</option>`).join('')}</select>
      <select class="form-select" data-wcpr="${this.esc(id)}" onchange="Centro._wcConciliar()" title="Por qué se reemplaza" style="min-width:190px; ${d === 'reemplaza' ? '' : 'display:none;'}">
        <option value="">por uno nuevo del mismo modelo</option>${modelos}</select>
      <label class="cg-toggle" data-wcpf-wrap="${this.esc(id)}" style="font-size:var(--fs-caption); padding:3px 8px; ${d === 'continua' ? '' : 'display:none;'}" title="Refurbished de batería, antena, clip y piezas para este radio">
        <input type="checkbox" data-wcpf="${this.esc(id)}" ${st.refurbished ? 'checked' : ''} onchange="Centro._wcConciliar()"> refurbished</label>
    </div>`;
  },
  // Destino de un serial AGREGADO a mano: el cliente lo tiene, así que
  // continúa, se reemplaza o se devuelve (no hay "no lo tiene"). Antes era
  // "Continúa" fijo y una renovación con reemplazo de TODOS los radios no
  // podía meter el que faltaba (FALCON 2026-11-16, 22806A0233).
  _wcDestinoAgregadoCelda(a, i) {
    const d = ['continua', 'reemplaza', 'devuelve'].includes(a.destino) ? a.destino : 'continua';
    const opts = [['continua', 'Continúa'], ['reemplaza', 'Se reemplaza'], ['devuelve', 'Se devuelve']];
    const modelos = (this.modelos || []).map(m => `<option value="${this.esc(m.id)}" ${a.reemplazo === m.id ? 'selected' : ''}>${this.esc(m.label)}</option>`).join('');
    return `<span style="display:inline-flex; gap:6px; align-items:center; flex-wrap:wrap;">
      <select class="form-select" data-wcpad="${i}" onchange="Centro._wcDestinoAgregadoChange(this)" style="min-width:150px;">
        ${opts.map(([v, l]) => `<option value="${v}" ${v === d ? 'selected' : ''} title="${this.esc(l + ': ' + TransicionPlan.DESTINO_AYUDA[v])}">${l}</option>`).join('')}</select>
      <select class="form-select" data-wcpar="${i}" onchange="Centro._wcDestinoAgregadoChange(this)" title="Por qué se reemplaza" style="min-width:190px; ${d === 'reemplaza' ? '' : 'display:none;'}">
        <option value="">por uno nuevo del mismo modelo</option>${modelos}</select>
      <label class="cg-toggle" data-wcpaf-wrap="${i}" style="font-size:var(--fs-caption); padding:3px 8px; ${d === 'continua' ? '' : 'display:none;'}" title="Refurbished de batería, antena, clip y piezas para este radio">
        <input type="checkbox" data-wcpaf="${i}" ${a.refurbished ? 'checked' : ''} onchange="Centro._wcConciliar()"> refurbished</label>
    </span>`;
  },
  _wcDestinoAgregadoChange(sel) {
    const i = sel.dataset.wcpad ?? sel.dataset.wcpar;
    const a = this._wcPlanState.agregados[Number(i)];
    if (!a) return;
    const dSel = document.querySelector(`select[data-wcpad="${i}"]`);
    const rSel = document.querySelector(`select[data-wcpar="${i}"]`);
    a.destino = dSel?.value || 'continua';
    a.reemplazo = rSel?.value || '';
    if (rSel) rSel.style.display = a.destino === 'reemplaza' ? '' : 'none';
    const f = document.querySelector(`[data-wcpaf-wrap="${i}"]`);
    if (f) f.style.display = a.destino === 'continua' ? '' : 'none';
    this._wcConciliar();
  },

  // Qué significa cada destino, arriba de la tabla. "Se reemplaza" y "Se
  // devuelve" se usaban como sinónimos (Alberto, 2026-10-21).
  _wcLeyendaDestinos() {
    const A = TransicionPlan.DESTINO_AYUDA, L = TransicionPlan.DESTINO_LABEL;
    const li = (k) => `<li><b>${L[k]}</b>: ${this.esc(A[k])}</li>`;
    return `<ul style="font-size:var(--fs-dense); color:var(--fg-2); margin:0 0 8px; padding-left:18px; line-height:1.5;">
      ${['continua', 'reemplaza', 'devuelve', 'no_tiene'].map(li).join('')}</ul>`;
  },

  // Los ids del pool son alfanuméricos (serial normalizado); el escape es
  // solo por si un doc sufijado (colisión __modelo) o un jsdom sin CSS.escape.
  _cssEsc(s) { return (window.CSS && CSS.escape) ? CSS.escape(s) : String(s).replace(/["\\]/g, '\\$&'); },
  _wcDestinoChange(sel) {
    const id = sel.dataset.wcp;
    const q = (attr) => document.querySelector(`[${attr}="${this._cssEsc(id)}"]`);
    const r = q('data-wcpr'); if (r) r.style.display = sel.value === 'reemplaza' ? '' : 'none';
    const f = q('data-wcpf-wrap'); if (f) f.style.display = sel.value === 'continua' ? '' : 'none';
    sel.style.borderColor = sel.value ? '' : 'var(--warn, #F59E0B)';
    this._wcConciliar();
    this._ssContar('wcp');
  },

  // Estado vivo del plan mientras el wizard está abierto: destino, modelo de
  // reemplazo y refurbished por pool_id (sobreviven a re-pintados) y seriales
  // agregados a mano.
  _wcPlanState: { destinos: {}, reemplazos: {}, refurb: {}, agregados: [] },
  _wcCapturarEstado() {
    const S = this._wcPlanState;
    document.querySelectorAll('select[data-wcp]').forEach(s => { S.destinos[s.dataset.wcp] = s.value; });
    document.querySelectorAll('select[data-wcpr]').forEach(s => { S.reemplazos[s.dataset.wcpr] = s.value; });
    document.querySelectorAll('input[data-wcpf]').forEach(i => { S.refurb[i.dataset.wcpf] = i.checked; });
    document.querySelectorAll('input[data-wcpaf]').forEach(i => { const a = S.agregados[Number(i.dataset.wcpaf)]; if (a) a.refurbished = i.checked; });
  },

  _wcSyncPlan() {
    const cont = document.getElementById('wcPlan');
    if (!cont) return;
    const sel = { accion: document.getElementById('wcAccion')?.value, codigo_tipo: document.getElementById('wcTipo')?.value };
    if (!TransicionPlan.aplica(sel)) { cont.innerHTML = ''; return; }
    // Recoge lo elegido antes de re-pintar (cambio de origen, de modalidad…).
    this._wcCapturarEstado();
    const S = this._wcPlanState;
    const ids = this._wcOrigenIds();
    const unidades = this._wcUnidadesCuenta(ids);
    const agregados = S.agregados;
    // Selector compartido (P4): buscador, un grupo por contrato de origen,
    // luego custodia y migración; "Todos continúan" también por grupo. Con
    // 273 radios el modal medía 18,956 px y nadie revisaba 273 destinos.
    // Radios de un contrato vigente que NO se marcó como origen (2026-10-20,
    // Zuleika, FETRATEDA: 14 radios, renueva 12 — la adición y el reemplazo de
    // junio siguen en sus propios contratos). No entran en el plan: se ven,
    // sin destino, y "Incluirlo en la renovación" los vuelve a meter. Antes
    // no había destino para "sigue en su contrato" y la línea nunca cuadraba.
    const fuera = ({ fuente, deOrigen }) => fuente === 'origen' && !deOrigen;
    const grupoDe = (fuente, u, deOrigen) => fuente === 'origen'
      ? { grupo: u.asignacion?.contrato_doc_id || '__sin', orden: deOrigen ? 0 : 7e8,
          grupoLabel: `Contrato ${u.asignacion?.contrato_id || ''}`.trim() + (deOrigen ? '' : ' · sigue en su contrato, fuera de esta renovación') }
      : fuente === 'custodia' ? { grupo: '__custodia', grupoLabel: 'En campo · sin contrato', orden: 8e8 }
      : { grupo: '__migracion', grupoLabel: 'Migración · sin verificar', orden: 8.5e8 };
    const filas = [
      ...unidades.map((x) => ({
        ...grupoDe(x.fuente, x.u, x.deOrigen), ok: true,
        busca: `${x.u.serial || x.u.id} ${x.u.modelo_label || ''} ${x.u.asignacion?.contrato_id || ''}`,
        celdas: `
        <td class="cg-mono">${this.esc(x.u.serial || x.u.id)}</td>
        <td>${this.esc(x.u.modelo_label || '—')}${x.u.propiedad === 'cliente' ? ' <span style="color:var(--fg-3); font-size:var(--fs-micro);">del cliente</span>' : ''}</td>
        <td style="font-size:var(--fs-dense);">${this._wcFuenteHtml(x.fuente, x.u)}${x.enTaller
          ? ' <span data-wcp-taller style="color:var(--warn-deep, #92400E); white-space:nowrap;" title="Está en nuestro taller por una orden. Sigue siendo del contrato: al renovar solo cambia de contrato, la orden lo sigue llevando.">· en taller</span>' : ''}</td>
        <td>${fuera(x)
          ? '<span style="font-size:var(--fs-dense); color:var(--fg-3);">Sigue en su contrato — no entra en esta renovación</span>'
          : this._wcDestinoCelda(x.u.id, { destino: S.destinos[x.u.id] || '', reemplazo: S.reemplazos[x.u.id] || '', refurbished: !!S.refurb[x.u.id], enTaller: x.enTaller })}</td>`,
      })),
      ...agregados.map((a, i) => ({
        grupo: '__agregados', grupoLabel: 'Agregados por ti', orden: -1, grupoAbierto: true, ok: true,
        busca: `${a.serial} ${a.modelo || ''}`,
        celdas: `
        <td class="cg-mono">${this.esc(a.serial)}</td>
        <td>${a.pool ? this.esc(a.modelo || '—') : this._selModelo(`data-wcpa-modelo="${i}" onchange="Centro._wcConciliar()" style="min-width:180px;"`, a.modelo_id, a.modelo)}
          ${a.aviso ? `<div style="font-size:var(--fs-caption); color:var(--warn-deep, #92400E);">${this.esc(a.aviso)}</div>` : ''}</td>
        <td style="font-size:var(--fs-dense);">${this._wcFuenteHtml('agregado', a)}</td>
        <td style="white-space:nowrap;">${this._wcDestinoAgregadoCelda(a, i)}
          <button type="button" class="btn btn-ghost" style="padding:2px 8px; margin-left:6px;" title="Quitar"
            onclick="Centro._wcQuitarAgregado(${i})">✕</button></td>`,
      })),
    ];
    const vacio = !filas.length;
    const ss = vacio ? { barra: '', cuerpo: '' } : this._ssHtml('wcp', filas, { colspan: 4, modo: 'destinos', placeholder: 'Serial, modelo o contrato…',
      accionesGrupo: (k) => {
        if (k === '__agregados') return '';
        const btn = (on, txt) => `<button type="button" class="btn btn-ghost cg-act" style="padding:1px 8px; font-size:var(--fs-caption);" onclick="${on}">${txt}</button>`;
        // Un contrato del sistema se mete o se saca de la renovación desde su
        // grupo (es el mismo check de "Contratos que se renuevan"). Con el
        // contrato ya aprobado (_wcSoloPlan) el origen no se toca.
        const contrato = !k.startsWith('__') && document.querySelector(`input[data-wco][value="${this._cssEsc(k)}"]`);
        if (contrato && !ids.includes(k)) return this._wcSoloPlan ? '' : btn(`Centro._wcOrigenToggle('${this.esc(k)}', true)`, 'Incluirlo en la renovación');
        return btn(`Centro._wcMarcarGrupo('${this.esc(k)}','continua')`, 'Todos continúan')
          + btn(`Centro._wcMarcarGrupo('${this.esc(k)}','no_tiene')`, 'Ninguno lo tiene')
          + (contrato && !this._wcSoloPlan ? btn(`Centro._wcOrigenToggle('${this.esc(k)}', false)`, 'Dejarlo fuera (sigue en su contrato)') : '');
      } });
    cont.innerHTML = `
      ${vacio ? `<p style="font-size:var(--fs-dense); color:var(--fg-3); margin:0 0 8px;">El sistema no le atribuye ningún serial a este cliente. Agrega abajo los que tiene, o confirma que la cuenta no tiene equipos con serial.</p>
          <label class="cg-toggle" style="margin-bottom:8px;"><input type="checkbox" id="wcSinSeriales" ${S.sinSeriales ? 'checked' : ''} onchange="Centro._wcPlanState.sinSeriales=this.checked; Centro._wcConciliar()"> Confirmo que el cliente no tiene equipos con serial que declarar</label>`
        : `${this._wcLeyendaDestinos()}${ss.barra}<table class="cg-tabla"><thead><tr>
            <th>Serial</th><th>Modelo</th><th>Según el sistema</th><th>Destino <span style="font-weight:400; text-transform:none; letter-spacing:0;">(obligatorio en cada serial)</span></th></tr></thead>
          <tbody data-sscuerpo="wcp">${ss.cuerpo}</tbody></table>`}
      <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap; margin-top:8px;">
        <input class="form-input" id="wcSerialNuevo" placeholder="Serial que el cliente tiene y no aparece…" style="max-width:280px;"
          aria-label="Serial a agregar" onkeydown="if(event.key==='Enter'){event.preventDefault();Centro._wcAgregarSerial();}">
        <button type="button" class="btn btn-ghost cg-act" onclick="Centro._wcAgregarSerial()">+ Agregar serial</button>
        ${unidades.length ? `<span style="flex:1;"></span>
          <button type="button" class="btn btn-ghost cg-act" onclick="Centro._wcMarcarTodos('continua')">Todos continúan</button>
          <button type="button" class="btn btn-ghost cg-act" onclick="Centro._wcMarcarTodos('no_tiene')">Ninguno lo tiene</button>` : ''}
      </div>
      <div id="wcPlanConc" style="margin-top:8px;"></div>`;
    if (!vacio) this._ssMontar('wcp');
    this._wcConciliar();
  },

  _wcMarcarTodos(destino) {
    document.querySelectorAll('select[data-wcp]').forEach(s => {
      if ([...s.options].some(o => o.value === destino)) { s.value = destino; this._wcDestinoChange(s); }
    });
    this._wcConciliar();
    this._ssContar('wcp');
  },
  // Lo mismo, para un solo grupo del selector (un contrato de origen, la custodia…).
  _wcMarcarGrupo(k, destino) {
    document.querySelectorAll(`[data-sscuerpo="wcp"] tr[data-ssg="${this._cssEsc(k)}"] select[data-wcp]`).forEach(s => {
      if ([...s.options].some(o => o.value === destino)) { s.value = destino; this._wcDestinoChange(s); }
    });
    this._wcConciliar();
    this._ssContar('wcp');
  },

  // Marca o desmarca un contrato como origen de la renovación desde su grupo
  // del plan y re-pinta. Sin ningún origen marcado, OrigenContrato pide al
  // guardar el escape "contrato de papel" con su referencia.
  _wcOrigenToggle(docId, incluir) {
    const chk = document.querySelector(`input[data-wco][value="${this._cssEsc(docId)}"]`);
    if (!chk) return;
    chk.checked = !!incluir;
    this._wcSyncPlan();
    if (!incluir && !this._wcOrigenIds().length && !document.getElementById('wcLegacy')?.checked) {
      Toast.show('Ya no queda ningún contrato del sistema en la renovación: marca «El contrato original es de papel» y anota su referencia', 'warn');
    }
  },

  _wcQuitarAgregado(i) {
    this._wcPlanState.agregados.splice(i, 1);
    this._wcSyncPlan();
  },

  // Agrega un serial que el cliente tiene y el sistema no le atribuye. Se
  // busca en el pool: si existe, se toma su modelo y se AVISA dónde dice el
  // sistema que está (otro cliente, bodega, taller…) — se permite igual,
  // porque regularizar es justamente corregir eso, pero el aprobador lo ve.
  async _wcAgregarSerial() {
    const inp = document.getElementById('wcSerialNuevo');
    const raw = (inp?.value || '').trim();
    if (!raw) return;
    const norm = EquiposPoolService.normalizarSerial(raw);
    if (!EquiposPoolService.esSerialValido(norm)) { Toast.show('Ese serial no parece válido', 'warn'); return; }
    const ya = this._wcPlanState.agregados.some(a => a.serial_norm === norm)
      || this.equipos.some(e => e.id === norm || EquiposPoolService.normalizarSerial(e.serial) === norm);
    if (ya) { Toast.show(`${norm} ya está en la lista`, 'warn'); return; }
    let ficha = null;
    try { ficha = await EquiposPoolService.fichaPorSerial(raw); } catch (_) { /* sin red: se agrega sin ficha */ }
    const L = EquiposPoolService.ESTADO_LABELS || {};
    let aviso = '';
    if (ficha) {
      const otro = ficha.asignacion?.cliente_id && ficha.asignacion.cliente_id !== this.cliente.id
        ? ` · asignado a ${ficha.asignacion.cliente_nombre || 'otro cliente'}${ficha.asignacion.contrato_id ? ` (${ficha.asignacion.contrato_id})` : ''}` : '';
      aviso = `Según el sistema: ${L[ficha.estado] || ficha.estado || '—'}${otro}`;
      if (ficha.estado === 'baja') { Toast.show(`${norm} está dado de BAJA — no se puede reactivar desde aquí`, 'bad'); return; }
    } else {
      aviso = 'Sin ficha en el pool: nace con este contrato — elige el modelo';
    }
    this._wcPlanState.agregados.push({
      serial: ficha ? (ficha.serial || raw) : raw, serial_norm: norm, pool: !!ficha, pool_id: ficha ? ficha.id : null,
      modelo_id: ficha?.modelo_id || null, modelo: ficha?.modelo_label || '',
      propiedad: ficha?.propiedad || null, aviso,
      corregible: !!(ficha && this._wcModeloCorregible(ficha)),
    });
    this._wcSyncPlan();
    document.getElementById('wcSerialNuevo')?.focus();
  },

  // ¿La línea del contrato puede corregir el modelo de esta ficha? Sí cuando
  // no tiene modelo, o cuando el que tiene lo puso una migración y nadie lo
  // verificó (2026-10-07, caso ACODECO). Un modelo verificado o capturado por
  // bodega/órdenes NO se toca desde la venta: ese serial sigue saliendo sin
  // línea, como siempre.
  _wcModeloCorregible(e) {
    if (!e) return false;
    if (!e.modelo_id && !String(e.modelo_label || '').trim()) return true;
    return /^migracion/.test(String(e.origen || '')) && e.verificado !== true;
  },

  // Lee el plan tal como está en pantalla (o null si no aplica / vacío).
  _wcLeerPlan(origenIds) {
    const unidades = [...document.querySelectorAll('select[data-wcp]')].map(s => {
      const e = this.equipos.find(x => x.id === s.dataset.wcp);
      if (!e) return null;
      const cid = e.asignacion?.contrato_doc_id || null;
      const fuente = e.estado === 'por_clasificar' ? 'migracion' : cid ? 'origen' : 'custodia';
      const idSel = this._cssEsc(e.id);
      const rSel = document.querySelector(`select[data-wcpr="${idSel}"]`);
      const rm = s.value === 'reemplaza' && rSel?.value ? this._modeloDeSelect(rSel) : null;
      const refurbished = s.value === 'continua' && !!document.querySelector(`input[data-wcpf="${idSel}"]`)?.checked;
      // Modelo que el vendedor ELIGIÓ para un serial sin modelo (o con uno de
      // migración sin verificar) — caso FALCON 2026-11-16: con 10 radios sin
      // modelo y las líneas sin cupo, "la línea pone el modelo" no tenía en
      // cuál meterlos y "Cuadrar" no hacía nada. Se elige por serial; el
      // servidor corrige la ficha con `modelo_corregido` (lib/planRenovacion).
      const elegido = s.value === 'continua' && this._wcModeloCorregible(e)
        ? (this._wcPlanState.modeloElegido || {})[e.id] : null;
      return { pool_id: e.id, serial: e.serial || e.id, serial_norm: e.id,
        modelo_id: elegido ? elegido.id : (e.modelo_id || null), modelo: elegido ? elegido.label : (e.modelo_label || ''),
        destino: s.value, fuente,
        modalidad: e.propiedad === 'cliente' ? 'propio' : 'alquiler',
        ...(elegido ? { modelo_corregido: { de_id: e.modelo_id || null, de: e.modelo_label || '' } }
          : this._wcModeloCorregible(e) ? { modelo_corregible: true } : {}),
        ...(rm ? { reemplazo_modelo_id: rm.id, reemplazo_modelo: rm.label } : {}),
        ...(refurbished ? { refurbished: true } : {}) };
    }).filter(Boolean);
    // Destino obligatorio: se cuenta lo que falta y esas filas NO entran al
    // plan (construirSerial las convertiría en 'devuelve' por defecto).
    this._wcSinDestino = unidades.filter(u => !u.destino).length;
    const conDestino = unidades.filter(u => u.destino);
    this._wcPlanState.agregados.forEach((a, i) => {
      let modelo_id = a.modelo_id, modelo = a.modelo;
      if (!a.pool) {
        const m = this._modeloDeSelect(document.querySelector(`select[data-wcpa-modelo="${i}"]`));
        modelo_id = m?.id || null; modelo = m?.label || '';
      }
      const destino = ['continua', 'reemplaza', 'devuelve'].includes(a.destino) ? a.destino : 'continua';
      const refurbished = destino === 'continua' && !!document.querySelector(`input[data-wcpaf="${i}"]`)?.checked;
      const rm = destino === 'reemplaza' && a.reemplazo ? (this.modelos || []).find(m => m.id === a.reemplazo) : null;
      // Ficha sin modelo (o de migración sin verificar): el modelo que el
      // vendedor eligió en el aviso, igual que en las filas del pool.
      const elegido = destino === 'continua' && a.pool && a.corregible && a.pool_id
        ? (this._wcPlanState.modeloElegido || {})[a.pool_id] : null;
      conDestino.push({ pool_id: a.pool_id, serial: a.serial, serial_norm: a.serial_norm,
        modelo_id: elegido ? elegido.id : modelo_id, modelo: elegido ? elegido.label : modelo,
        destino, fuente: 'agregado', modalidad: a.propiedad === 'cliente' ? 'propio' : 'alquiler',
        ...(elegido ? { modelo_corregido: { de_id: a.modelo_id || null, de: a.modelo || '' } }
          : a.pool && a.corregible ? { modelo_corregible: true } : {}),
        ...(rm ? { reemplazo_modelo_id: rm.id, reemplazo_modelo: rm.label } : {}),
        ...(refurbished ? { refurbished: true } : {}) });
    });
    if (!conDestino.length) return null;
    return TransicionPlan.construirSerial(conDestino, origenIds || []);
  },

  // Aviso vivo: por línea, cuántos continúan + cuántos entran por reemplazo
  // vs. la cantidad de la línea. La línea tiene que cubrir al menos esos
  // (si no, la cuenta no cuadra — "Cuadrar" la iguala); lo que sobre son
  // radios NUEVOS (venta dentro de la renovación). De ahí se DERIVA la
  // modalidad: sin equipo / con reemplazos / con radios nuevos / refurbished.
  _wcConciliar() {
    const box = document.getElementById('wcPlanConc');
    if (!box) return { ok: true, sinDestino: 0 };
    let plan = this._wcLeerPlan(this._wcOrigenIds());
    const sinDestino = this._wcSinDestino || 0;
    const modBox = document.getElementById('wcModalidad');
    if (!plan) {
      box.innerHTML = sinDestino ? `<div style="color:var(--warn-deep, #92400E); font-size:var(--fs-dense);">Elige el destino de los ${sinDestino} serial(es).</div>` : '';
      if (modBox) modBox.textContent = 'La modalidad (sin equipo / con reemplazos / refurbished) sale de lo que declares por serial en el paso 2.';
      return { ok: !sinDestino, sinDestino, plan: null, sinLinea: [], faltaModelo: false, desajuste: false, modalidad: null, otraModalidad: [] };
    }
    const lineas = this._lineasModelo('wcm');
    const r = TransicionPlan.conciliarLineas(plan, lineas);
    // Los seriales sin modelo (o con el de una migración sin verificar)
    // toman el de la línea: el plan que se guarda ya lo lleva.
    plan = TransicionPlan.aplicarModeloDeLinea(plan, r);
    const partes = [];
    let desajuste = false;
    r.porLinea.forEach(({ idx, continuan, reemplazan }) => {
      const l = lineas[idx];
      const cant = Number(l.cantidad || 0);
      const min = continuan + reemplazan;
      const ok = cant >= min;
      if (!ok) desajuste = true;
      const nuevos = Math.max(0, cant - min);
      partes.push(`<span style="${ok ? '' : 'color:var(--warn-deep, #92400E); font-weight:600;'}">${this.esc(l.modelo)}${l.modalidad === 'propio' ? ' (del cliente)' : ''}: ${continuan} continúa${continuan === 1 ? '' : 'n'}${reemplazan ? ` + ${reemplazan} reemplazo${reemplazan === 1 ? '' : 's'}` : ''}${nuevos ? ` + ${nuevos} nuevo${nuevos === 1 ? '' : 's'}` : ''} · línea ${cant}</span>`);
    });
    // "Se devuelve" + radios nuevos a la vez: casi siempre era un reemplazo
    // mal marcado (ASESORÍA, 2026-10-21: 21 devueltos y 21 nuevos). Se
    // pregunta, no se corrige: puede ser cierto que devuelva unos y compre otros.
    const nDevuelven = plan.unidades.filter(u => u.destino === 'devuelve').length;
    const nNuevos = r.porLinea.reduce((s, { idx, continuan, reemplazan }) =>
      s + Math.max(0, Number(lineas[idx].cantidad || 0) - continuan - reemplazan), 0);
    const devuelveYNuevos = nDevuelven && nNuevos
      ? `<div style="color:var(--warn-deep, #92400E); font-size:var(--fs-dense); margin-top:4px;"><b>Marcaste ${nDevuelven} “Se devuelve” y entran ${nNuevos} radio(s) nuevo(s).</b>
          ¿Los nuevos van <b>en lugar</b> de los que salen? Entonces márcalos <b>“Se reemplaza”</b>: así recepción recibe su programación.
          “Se devuelve” es solo cuando el cliente entrega el radio y no recibe otro a cambio.</div>` : '';
    // Solo el agregado SIN ficha trae su selector de modelo en la fila; uno
    // con ficha sin modelo se resuelve en el aviso "¿qué modelo es?".
    const faltaModelo = plan.unidades.some(u => u.fuente === 'agregado' && !u.pool_id && !u.modelo && !u.modelo_id);
    // Sin línea por NO tener modelo (o uno de migración sin verificar): se
    // pregunta el modelo serial por serial, entre las líneas del contrato.
    // Lo demás (modelo verificado que no está en ninguna línea) sigue
    // pidiendo agregar la línea.
    const sinModelo = r.sinLinea.filter(u => this._wcEsSinModelo(u));
    const otrosSinLinea = r.sinLinea.filter(u => !sinModelo.includes(u));
    const sinLinea = (sinModelo.length ? this._wcSinModeloHtml(sinModelo, lineas) : '')
      + this._wcOtrosSinLineaHtml(otrosSinLinea);
    // Seriales que entraron en una línea de OTRA modalidad (segundo pase de
    // conciliarLineas): se dice, no se bloquea. La ficha del pool suele venir
    // de una migración sin verificar y la línea es lo que el vendedor declara.
    const otraMod = this._wcOtraModalidadHtml(r.otraModalidad);
    const corrige = this._wcModeloCorregidoHtml(r.modeloCorregido);
    const modalidad = TransicionPlan.derivarModalidad(plan, lineas);
    if (modBox) {
      modBox.innerHTML = `<b>${modalidad.sin_equipo ? 'Renovación sin equipo' : 'Renovación con equipo'}</b> — ${modalidad.continuan} continúa${modalidad.continuan === 1 ? '' : 'n'}${modalidad.reemplazos ? ` · ${modalidad.reemplazos} reemplazo${modalidad.reemplazos === 1 ? '' : 's'}` : ''}${modalidad.nuevos ? ` · ${modalidad.nuevos} radio${modalidad.nuevos === 1 ? '' : 's'} nuevo${modalidad.nuevos === 1 ? '' : 's'}` : ''} · refurbished: ${modalidad.refurbished ? `<b>sí</b> (${modalidad.refurbished_n})` : 'no'}`;
    }
    box.innerHTML = `
      ${sinDestino ? `<div style="color:var(--warn-deep, #92400E); font-size:var(--fs-dense); margin-bottom:4px;"><b>Faltan ${sinDestino} serial(es) por decidir</b> — cada uno necesita destino.</div>` : ''}
      <div style="font-size:var(--fs-dense); color:var(--fg-3);">${this.esc(TransicionPlan.resumen(plan))}</div>
      ${partes.length ? `<div style="display:flex; gap:14px; flex-wrap:wrap; font-size:var(--fs-dense); margin-top:4px;">${partes.join('')}
        ${desajuste && !this._wcSoloPlan ? `<button type="button" class="btn btn-ghost cg-act" onclick="Centro._wcCuadrar()">Cuadrar cantidades con los seriales</button>` : ''}</div>` : ''}
      ${desajuste && !this._wcSoloPlan ? `<div style="font-size:var(--fs-caption); color:var(--fg-3); margin-top:2px;">“Cuadrar” sube la línea a los seriales. ¿Renuevas <b>menos</b>? Los radios de un contrato que sigue aparte se sacan con “Dejarlo fuera” en su grupo; los que salen, con “Se devuelve”.</div>` : ''}
      ${devuelveYNuevos}${corrige}${sinLinea}${otraMod}
      ${faltaModelo ? '<div style="color:var(--warn-deep, #92400E); font-size:var(--fs-dense); margin-top:4px;">Elige el modelo de cada serial agregado sin ficha.</div>' : ''}`;
    return { ok: !sinDestino && !desajuste && !r.sinLinea.length && !faltaModelo, plan, desajuste, sinLinea: r.sinLinea, faltaModelo, sinDestino, modalidad, otraModalidad: r.otraModalidad || [], modeloCorregido: r.modeloCorregido || [] };
  },

  // El guardado frenado por el paso 2 dice DÓNDE (2026-12-09, del registro de
  // envíos frenados: Zuleika 6 veces "Faltan N serial(es) por decidir" el 19 y
  // 20 de octubre, Andrea 6 veces "Declara los seriales de la cuenta" el 25 de
  // noviembre). El aviso ya se ve con el modal abierto (3451fbf0); faltaba
  // llevar al control, como hace _faltaCampo en reemplazos: con muchos radios
  // el que falta está dentro de un grupo cerrado, o tapado por el buscador.
  _wcSenalarSinDestino() {
    const sel = [...document.querySelectorAll('select[data-wcp]')].find(s => !s.value);
    if (!sel) return null;
    const st = this._ss && this._ss.wcp;
    const k = sel.closest('tr[data-ssg]')?.dataset.ssg;
    if (st && k) {
      st.abiertos[k] = true;
      if (st.term) { st.term = ''; const q = this._ssBarra('wcp')?.querySelector('[data-ssq]'); if (q) q.value = ''; }
      this._ssAplicar('wcp');
    }
    this._faltaCampo(sel);
    this._wcAlCentro(sel);
    return sel;
  },
  // Al CENTRO del cuerpo del modal, no al borde: el aviso fijo "No se envió
  // todavía" (IntentoEnvio) aparece después, encima de los botones, y tapaba
  // justo la fila que _faltaCampo acababa de dejar pegada abajo.
  _wcAlCentro(el) {
    try { el?.scrollIntoView({ block: 'center' }); } catch (_) { /* jsdom */ }
  },
  // Sin plan y sin la confirmación: el texto dice lo que HAY en pantalla. La
  // casilla "Confirmo que el cliente no tiene equipos…" solo existe cuando el
  // sistema no le atribuye ningún radio; si los tiene pero ninguno entra en
  // esta renovación (siguen en otro contrato), la salida es incluirlos o
  // agregar el serial, y decir "confirma que no tiene" mandaba a buscar una
  // casilla que no estaba.
  _wcSenalarDeclarar() {
    const chk = document.getElementById('wcSinSeriales');
    const inp = document.getElementById('wcSerialNuevo');
    this._faltaCampo(chk ? (chk.closest('label') || chk) : inp);
    this._wcAlCentro(chk || inp);
    if (chk) { try { chk.focus({ preventScroll: true }); } catch (_) { /* jsdom */ } }
    return this._wcMsgDeclarar();
  },
  // El texto solo, sin mover la pantalla: cuando faltan varias cosas se listan
  // todas y se señala únicamente la primera.
  _wcMsgDeclarar() {
    return document.getElementById('wcSinSeriales')
      ? '⚠️ Paso 2: agrega los seriales que el cliente tiene o marca “Confirmo que el cliente no tiene equipos con serial que declarar”'
      : '⚠️ Paso 2: ningún radio entra en esta renovación — usa “Incluirlo en la renovación” en el contrato que toca, o agrega el serial que el cliente tiene';
  },

  // ¿Este serial está sin línea SOLO porque no se sabe su modelo? Continúa
  // con ficha sin modelo (o de migración sin verificar), o se reemplaza "por
  // uno del mismo modelo" sin que se sepa cuál es ese modelo.
  _wcEsSinModelo(u) {
    if (!u) return false;
    if (u.destino === 'continua') return u.modelo_corregible === true;
    if (u.destino === 'reemplaza') return !u.reemplazo_modelo_id && !u.reemplazo_modelo
      && !u.modelo_id && !String(u.modelo || '').trim();
    return false;
  },

  // Seriales con modelo CONOCIDO que ninguna línea cubre (Karla, PANDEPORTES
  // 2026-11-18: las líneas decían NX-420 / NX-920 como la orden de compra y
  // el radio era un HYTERA PNC460 verificado; el aviso pedía "agrega su
  // modelo" sin decir CUÁL era). Se agrupa por el modelo que falta, se dice
  // con nombre y un botón agrega esa línea con la cantidad justa.
  _wcOtrosSinLineaHtml(unidades) {
    if (!Array.isArray(unidades) || !unidades.length) return '';
    const grupos = new Map();
    for (const u of unidades) {
      const entra = u.destino === 'reemplaza' && (u.reemplazo_modelo_id || u.reemplazo_modelo);
      const id = entra ? (u.reemplazo_modelo_id || '') : (u.modelo_id || '');
      const label = entra ? (u.reemplazo_modelo || '') : (u.modelo || '');
      const modalidad = u.modalidad || 'alquiler';
      const k = `${id || label}|${modalidad}|${entra ? 'r' : 'c'}`;
      const g = grupos.get(k) || { id, label, modalidad, reemplazo: !!entra, seriales: [] };
      g.seriales.push(u.serial || u.serial_norm || '');
      grupos.set(k, g);
    }
    return [...grupos.values()].map(g => `<div style="color:var(--warn-deep, #92400E); font-size:var(--fs-dense); margin-top:4px;">
      <b>${g.seriales.length} serial(es) sin línea en el contrato</b>: ${this.esc(g.seriales.join(', '))} —
      ${g.label
        ? `${g.reemplazo ? 'se reemplaza(n) por' : (g.seriales.length === 1 ? 'es un' : 'son')} <b>${this.esc(g.label)}</b> y ninguna línea de “Equipos y tarifas” es de ese modelo.`
        : 'agrega su modelo en “Equipos y tarifas”.'}
      ${g.label && !this._wcSoloPlan ? this._wcBtnLinea(g, `+ Agregar la línea ${g.label}`) : ''}
      <span style="color:var(--fg-3);">${g.label && !this._wcSoloPlan ? 'O cámbiales el destino.' : 'Agrégala o cámbiales el destino.'}</span></div>`).join('');
  },

  _wcBtnLinea(g, texto) {
    return `<button type="button" class="btn btn-ghost cg-act" style="margin:2px 4px;"
      data-modelo-id="${this.esc(g.id || '')}" data-modelo="${this.esc(g.label || '')}"
      data-cant="${g.seriales.length}" data-modalidad="${this.esc(g.modalidad || 'alquiler')}"
      onclick="Centro._wcAgregarLinea(this)">${this.esc(texto)}</button>`;
  },

  // Agrega a “Equipos y tarifas” la línea del modelo REAL de esos seriales,
  // con su cantidad. El precio lo pone el vendedor (queda con el foco).
  _wcAgregarLinea(btn) {
    const cont = document.getElementById('wcLineas');
    if (!cont || !btn) return;
    cont.insertAdjacentHTML('beforeend', this._lineaModeloPre('wcm', true, {
      modelo_id: btn.dataset.modeloId || null, modelo: btn.dataset.modelo || '',
      cantidad: Number(btn.dataset.cant) || 1, precio: '', modalidad: btn.dataset.modalidad || 'alquiler' }));
    // Sube (nunca baja) las líneas a sus seriales: a la nueva pueden caerle
    // más radios de la misma familia (el verificado, la variante -R).
    this._wcCuadrar({ soloSubir: true });
    const c = this._wcConciliar();
    const fila = cont.lastElementChild;
    fila?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    fila?.querySelector('input[data-wcm-precio]')?.focus({ preventScroll: true });
    const sobran = (c.modalidad && c.modalidad.nuevos) || 0;
    Toast.show(`Línea ${btn.dataset.modelo} agregada — ponle su precio mensual${sobran
      ? `. Ojo: las líneas traen ${sobran} radio(s) más que los seriales; baja o quita la que ya no aplique` : ''}`, sobran ? 'warn' : 'ok');
  },

  // Seriales SIN modelo que no caben en ninguna línea: un
  // selector por serial con los modelos de las líneas. Elegir sube la línea
  // (si no es la corrección post-aprobación, donde las líneas no se tocan).
  _wcSinModeloHtml(unidades, lineas) {
    const vistos = new Set();
    const opts = (lineas || []).filter(l => {
      const k = l.modelo_id || l.modelo;
      if (!k || vistos.has(k)) return false;
      vistos.add(k); return true;
    });
    const sel = (u) => `<select class="form-select" data-wcpsm="${this.esc(u.pool_id || u.serial_norm)}" data-wcpsm-destino="${this.esc(u.destino)}" onchange="Centro._wcElegirModelo(this)"
        style="width:auto; min-width:180px; padding:2px 6px; font-size:var(--fs-dense);" aria-label="Modelo de ${this.esc(u.serial)}">
        <option value="">${u.destino === 'reemplaza' ? '— se reemplaza por… —' : '— ¿qué modelo es? —'}</option>
        ${opts.map(l => `<option value="${this.esc(l.modelo_id || '')}" data-label="${this.esc(l.modelo)}">${this.esc(l.modelo)}</option>`).join('')}
      </select>`;
    return `<div style="color:var(--warn-deep, #92400E); font-size:var(--fs-dense); margin-top:6px;">
      <b>${unidades.length} serial(es) sin modelo en el sistema</b> — dinos qué modelo es cada uno${this._wcSoloPlan ? '' : ' y su línea sube sola'}.
      Si el modelo no está en la lista, agrégalo primero en “Equipos y tarifas”.
      <div style="display:grid; grid-template-columns:max-content max-content; gap:4px 10px; margin-top:6px; align-items:center;">
        ${unidades.map(u => `<span class="cg-mono">${this.esc(u.serial)}</span>${sel(u)}`).join('')}
      </div></div>`;
  },

  _wcElegirModelo(s) {
    const id = s.dataset.wcpsm;
    const o = s.selectedOptions[0];
    if (!id || !s.value || !o) return;
    const S = this._wcPlanState;
    if (s.dataset.wcpsmDestino === 'reemplaza') {
      // Se reemplaza sin modelo conocido: lo elegido es el modelo que ENTRA
      // — el mismo "por qué se reemplaza" de la fila, ya contestado.
      const a = S.agregados.find(x => (x.pool_id || x.serial_norm) === id);
      if (a) {
        a.reemplazo = s.value;
        const i = S.agregados.indexOf(a);
        const r = document.querySelector(`select[data-wcpar="${i}"]`); if (r) r.value = s.value;
      } else {
        S.reemplazos[id] = s.value;
        const r = document.querySelector(`select[data-wcpr="${this._cssEsc(id)}"]`); if (r) r.value = s.value;
      }
    } else {
      S.modeloElegido = S.modeloElegido || {};
      S.modeloElegido[id] = { id: s.value, label: o.dataset.label || o.textContent.trim() };
    }
    // Solo SUBE la línea elegida a lo que necesita: no baja ninguna (puede
    // traer radios nuevos a propósito).
    if (!this._wcSoloPlan) this._wcCuadrar({ soloSubir: true });
    else this._wcConciliar();
  },

  // Aviso (no bloquea) al vendedor: le está CAMBIANDO el modelo a estos
  // equipos. Agrupado por "lo que decía la ficha → lo que dice la línea".
  _wcModeloCorregidoHtml(lista) {
    if (!Array.isArray(lista) || !lista.length) return '';
    const grupos = new Map();
    for (const x of lista) {
      const k = `${x.de}→${x.a}`;
      const g = grupos.get(k) || { de: x.de, a: x.a, id: x.de_id, label: x.de,
        modalidad: x.unidad.modalidad || 'alquiler', seriales: [] };
      g.seriales.push(x.unidad.serial || x.unidad.serial_norm || '');
      grupos.set(k, g);
    }
    // Con modelo en la ficha, la salida para "no, el radio SÍ es ese" es un
    // botón: su propia línea (PANDEPORTES 2026-11-18 — las líneas copiaban la
    // orden de compra y 30 HYTERA iban a quedar como KENWOOD en el inventario).
    return [...grupos.values()].map(g => `<div style="color:var(--warn-deep, #92400E); font-size:var(--fs-dense); margin-top:4px;">
      <b>Vas a cambiar el modelo de ${g.seriales.length} equipo(s) en el inventario</b>:
      ${g.de ? `el sistema los tiene como <b>${this.esc(g.de)}</b> (de una migración que nadie verificó)` : 'el sistema no tiene su modelo'}
      y quedarán como <b>${this.esc(g.a)}</b>, el modelo de la línea del contrato.
      <span style="color:var(--fg-3);">${this.esc(g.seriales.join(', '))}</span>
      — ${g.de && !this._wcSoloPlan
        ? `la línea lleva el modelo del radio que el cliente tiene en la mano, no el texto de la orden de compra. ¿De verdad son ${this.esc(g.de)}? ${this._wcBtnLinea(g, `Son ${g.de}: ponerlos en su línea`)}`
        : 'si no es ese modelo, cámbiales el destino o corrige la línea.'}</div>`).join('');
  },

  // Aviso (nunca bloqueo) de los seriales que cayeron en una línea de otra
  // modalidad: qué dice la ficha del pool, qué dice la línea y qué manda.
  _wcOtraModalidadHtml(lista) {
    if (!Array.isArray(lista) || !lista.length) return '';
    const como = (m) => m === 'propio' ? 'del cliente' : 'de alquiler';
    const grupos = new Map();
    for (const x of lista) {
      const k = `${x.ficha}→${x.linea}`;
      const g = grupos.get(k) || { ficha: x.ficha, linea: x.linea, seriales: [] };
      g.seriales.push(x.unidad.serial || x.unidad.serial_norm || '');
      grupos.set(k, g);
    }
    return [...grupos.values()].map(g => `<div style="color:var(--fg-3); font-size:var(--fs-dense); margin-top:4px;">
      <b>${g.seriales.length} serial(es) que el sistema tiene como equipo ${como(g.ficha)}</b> entran en una línea
      ${como(g.linea)}: ${this.esc(g.seriales.join(', '))}. Manda la línea del contrato — casi siempre la ficha viene
      de una migración que nadie verificó. Si de verdad son ${como(g.ficha)}, agrégales una línea con esa modalidad.</div>`).join('');
  },

  // ── Corregir los seriales de una renovación YA APROBADA, antes de la firma
  // (caso SERV20260904-01, Chino Panameño: se aprobó sin plan). Misma tabla
  // del wizard; solo se guarda `transicion_plan` — el trigger onPlanRenovacion
  // aplica la diferencia (filas del Anexo A, fichas que se sueltan). Tras la
  // firma no se ofrece: el Anexo A firmado queda congelado y cualquier cambio
  // va por anexo. Las líneas se muestran para conciliar, no se editan aquí. ──
  async wizSerialesRenovacion(id) {
    const c = this.contratos.find(x => x.id === id);
    if (!c || c.accion !== 'Renovación') return;
    if (c.estado !== 'aprobado' || c.firmado) { Toast.show('Los seriales se corrigen con el contrato aprobado y antes de la firma', 'warn'); return; }
    if (!this.puedeCrearGestion()) { Toast.show('Tu rol no edita contratos desde aquí', 'warn'); return; }
    this._cerrarModal();
    await this._cargarModelos();
    const origenIds = Array.isArray(c.contrato_origen_ids) ? c.contrato_origen_ids : (c.contrato_origen_id ? [c.contrato_origen_id] : []);
    // Prefill desde el plan guardado.
    const plan = c.transicion_plan?.nivel === 'serial' ? c.transicion_plan : null;
    const destinos = {}; const reemplazos = {}; const refurb = {}; const agregados = [];
    (plan?.unidades || []).forEach(u => {
      if (u.fuente === 'agregado' || (u.pool_id && !this.equipos.some(e => e.id === u.pool_id))) {
        agregados.push({ serial: u.serial, serial_norm: u.serial_norm, pool: !!u.pool_id, pool_id: u.pool_id || null,
          modelo_id: u.modelo_id || null, modelo: u.modelo || '', propiedad: u.modalidad === 'propio' ? 'cliente' : null, aviso: '',
          refurbished: u.refurbished === true,
          destino: ['continua', 'reemplaza', 'devuelve'].includes(u.destino) ? u.destino : 'continua',
          reemplazo: u.reemplazo_modelo_id || '' });
      } else if (u.pool_id) {
        destinos[u.pool_id] = u.destino;
        if (u.reemplazo_modelo_id) reemplazos[u.pool_id] = u.reemplazo_modelo_id;
        if (u.refurbished) refurb[u.pool_id] = true;
      }
    });
    this._wcPlanState = { destinos, reemplazos, refurb, agregados };
    this._ssReset('wcp');
    this._wcSoloPlan = true;
    this._abrirModalA({
      titulo: `Seriales de la cuenta — <span class="cg-mono">${this.esc(c.contrato_id || c.id)}</span>`,
      cuerpo: `
      <p style="margin:0 0 12px; font-size:var(--fs-body-s); color:var(--fg-3); max-width:72ch;">
        Renovación aprobada y sin firmar. Decide cada serial: continúa (con refurbished o no), se reemplaza
        (por uno nuevo igual o de otro modelo), se devuelve, o el cliente <b>no lo tiene</b> (sale de la cuenta y queda
        por clasificar); agrega los que le faltan al sistema. Al guardar, los que continúan pasan al Anexo A que el
        cliente firma. La modalidad de la renovación se deriva de aquí.</p>
      <div id="wcModalidad" style="font-size:var(--fs-dense); color:var(--fg-3); margin:0 0 10px;"></div>
      <select id="wcAccion" class="hidden" aria-hidden="true"><option value="Renovación" selected>Renovación</option></select>
      <select id="wcTipo" class="hidden" aria-hidden="true"><option value="${this.esc(c.codigo_tipo || 'SERV')}" selected></option></select>
      ${origenIds.map(o => `<input type="checkbox" data-wco value="${this.esc(o)}" checked class="hidden" aria-hidden="true">`).join('')}
      <div class="cg-paso">
        <div class="cg-paso-t"><span class="n">1</span> Líneas del contrato <span class="hint">solo lectura — para conciliar</span></div>
        <div id="wcLineas">${(c.equipos || []).map(l => this._lineaModeloPre('wcm', true, l)).join('')}</div>
      </div>
      <div class="cg-paso">
        <div class="cg-paso-t"><span class="n">2</span> Seriales de la cuenta</div>
        <div id="wcPlan" class="cg-twrap"></div>
      </div>`,
      footer: `
        <span class="sep"></span>
        <button class="btn btn-ghost" onclick="Centro._wcSoloPlan=false; Centro._cerrarModal()">Cancelar</button>
        <button class="btn btn-primary" id="wcGuardarPlan" onclick="Centro.guardarPlanRenovacion('${this.esc(c.id)}')">Guardar seriales</button>`,
    });
    // Las líneas no se editan aquí (el contrato ya está aprobado).
    document.querySelectorAll('#wcLineas input, #wcLineas select, #wcLineas button').forEach(el => { el.disabled = true; });
    this._wcSyncPlan();
  },

  async guardarPlanRenovacion(id) {
    const c = this.contratos.find(x => x.id === id);
    if (!c) return;
    const conc = this._wcConciliar();
    const plan = conc.plan || null;
    if (conc.sinDestino) {
      this._wcSenalarSinDestino();
      Toast.show(`⚠️ Faltan ${conc.sinDestino} serial(es) por decidir — elige el destino de cada uno (te llevé al primero)`, 'warn');
      return;
    }
    if (!plan) { Toast.show('Declara al menos un serial (o agrega los que el cliente tiene)', 'warn'); return; }
    const v = TransicionPlan.validar(plan);
    if (!v.ok) { Toast.show(`⚠️ ${v.mensaje}`, 'warn'); return; }
    if (conc.faltaModelo) { Toast.show('⚠️ Elige el modelo de cada serial agregado sin ficha', 'warn'); return; }
    if (conc.sinLinea.length) { Toast.show(`⚠️ ${conc.sinLinea.length} serial(es) sin línea en el contrato — cámbiales el destino o pide editar el contrato`, 'warn'); return; }
    const btn = document.getElementById('wcGuardarPlan');
    if (btn) btn.disabled = true;
    const m = conc.modalidad;
    // Un contrato aprobado "sin equipo" al que ahora se le declaran
    // reemplazos: bodega tiene que enterarse (la solicitud de seriales salió
    // al aprobar sin nada que pedir). Se avisa; el ajuste fino va por Almacén.
    const nuevoConEquipo = !!(c.renovacion_sin_equipo && m && !m.sin_equipo);
    try {
      await ContratosService.updateContrato(id, {
        transicion_plan: plan,
        renovacion_refurbished_componentes: !!(m && m.refurbished),
        ...(m && c.renovacion_sin_equipo !== m.sin_equipo ? {
          renovacion_sin_equipo: m.sin_equipo,
          renovacion_modalidad: m.sin_equipo ? 'Renovación sin equipo' : 'Renovación con equipo',
        } : {}),
        transicion_plan_actualizado_at: firebase.firestore.FieldValue.serverTimestamp(),
        transicion_plan_actualizado_por_uid: this.uid,
        fecha_modificacion: new Date(),
      });
      this._wcSoloPlan = false;
      this._cerrarModal();
      Toast.show(nuevoConEquipo
        ? 'Seriales guardados — la renovación pasa a CON equipo (reemplazos/nuevos): avisa a bodega que asigne esos seriales en Almacén · Asignar'
        : conc.desajuste
          ? 'Seriales guardados — ojo: alguna línea trae menos unidades que los seriales que continúan más los reemplazos (edita el contrato si aplica)'
          : 'Seriales guardados — el Anexo A se actualiza solo', (nuevoConEquipo || conc.desajuste) ? 'warn' : 'ok');
      await this.abrir(this.cliente.id, { push: false });
    } catch (e) {
      console.error(e); Toast.show('No se pudieron guardar los seriales', 'bad');
      if (btn) btn.disabled = false;
    }
  },

  _wcCuadrar(opts) {
    const plan = this._wcLeerPlan(this._wcOrigenIds());
    if (!plan) return;
    const lineas = this._lineasModelo('wcm');
    const r = TransicionPlan.conciliarLineas(plan, lineas);
    const soloSubir = !!(opts && opts.soloSubir);
    // Seriales sin modelo que no caben en ninguna línea: "Cuadrar" no sabe
    // en cuál meterlos — se dice, en vez de no hacer nada (caso FALCON).
    const sinModelo = r.sinLinea.filter(u => this._wcEsSinModelo(u)).length;
    if (sinModelo && !soloSubir) Toast.show(`Hay ${sinModelo} serial(es) sin modelo: elige qué modelo es cada uno (en el aviso de seriales) y su línea sube sola`, 'warn');
    const cants = [...document.querySelectorAll('input[data-wcm-cant]')];
    const selects = [...document.querySelectorAll('select[data-wcm-modelo]')];
    // _lineasModelo salta los selects sin modelo: mapea idx → input real.
    const reales = selects.map((s, i) => this._modeloDeSelect(s) ? i : -1).filter(i => i >= 0);
    r.porLinea.forEach(({ idx, continuan, reemplazan }) => {
      const inp = cants[reales[idx]];
      const min = continuan + reemplazan;
      if (inp && min > 0 && (!soloSubir || Number(inp.value || 0) < min)) inp.value = min;
    });
    this._wcPreview();
    this._wcConciliar();
  },

  _wcPreview() {
    const cont = document.getElementById('wcTot');
    if (!cont) return;
    const cargos = [...document.querySelectorAll('#wcCargos .wa-cargo')].length
      ? this._aumCargos() : [];
    const t = this._totAumento(this._lineasModelo('wcm'), cargos,
      document.getElementById('wcItbms')?.checked !== false);
    cont.innerHTML = this._tarifarioHtml(t);
  },

  // ── Validación del representante legal (Zuleika, 2026-09-03) ─────────────
  // Se pedía solo en el formulario clásico; al retirarse nuevo-contrato.html
  // (2026-09-09) el control se habría perdido, así que vive aquí. Mismo
  // criterio y mismo módulo de dominio (js/domain/repValidacion.js): sin el
  // check, "Guardar contrato" queda deshabilitado.
  //
  // El problema que resuelve: contratos confeccionados y luego ANULADOS porque
  // el representante de la ficha ya no era el vigente.
  _wcRepHtml() {
    const c = this.cliente || {};
    const rep = (c.representante || '').trim();
    const ficha = `../clientes/centro.html?id=${encodeURIComponent(c.id || '')}`;
    return rep
      ? `<div>${this.esc(rep)}${c.representante_cedula ? ` — ${this.esc(window.DocIdentidad
           ? DocIdentidad.frase(c.representante_cedula, c.representante_doc_tipo) : 'céd. ' + c.representante_cedula)}` : ''}</div>
         <div id="wcRepCtx" class="hint" style="margin:4px 0 8px;">Consultando la ficha…</div>
         <label class="cg-toggle">
           <input type="checkbox" id="wcRepValidado" onchange="Centro._wcRepGate()">
           Validé con el cliente que <b>${this.esc(rep)}</b> sigue siendo el representante legal.
         </label>`
      : `<div><b>⚠️ Este cliente no tiene representante legal registrado</b> — el contrato se imprime con ese espacio en blanco.</div>
         <label class="cg-toggle" style="margin-top:8px;">
           <input type="checkbox" id="wcRepValidado" onchange="Centro._wcRepGate()">
           Confirmé con el cliente quién es el representante legal vigente.
         </label>
         <div class="hint" style="margin-top:6px;"><a href="${ficha}">Completar la ficha</a></div>`;
  },

  _wcRepGate() {
    const btn = document.getElementById('wcGuardar');
    const chk = document.getElementById('wcRepValidado');
    if (!btn) return;
    const falta = !(chk && chk.checked);
    btn.disabled = falta;
    btn.title = falta ? 'Marca la validación del representante legal para continuar' : '';
    // El motivo del gris, al lado del botón y con camino (auditoría de
    // módulos 2026-09-30, C4): el check vivía 878 px más abajo en un cuerpo
    // de 565 y el clic en el botón gris era silencio.
    document.getElementById('wcGuardarMotivo')?.classList.toggle('hidden', !falta);
  },
  _wcIrAlCheck() {
    const chk = document.getElementById('wcRepValidado');
    if (!chk) return;
    chk.closest('.cg-paso, label')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => chk.focus(), 350);
  },

  // Contexto que hace útil el check: la última validación estampada en la
  // ficha o el último cambio del representante en el historial. Best-effort:
  // sin dato legible, la línea queda en el texto neutro del dominio.
  async _wcRepMontar() {
    this._wcRepGate();
    const n = document.getElementById('wcRepCtx');
    if (!n) return;
    let hist = [];
    try {
      const qs = await firebase.firestore().collection('clientes').doc(this.cliente.id)
        .collection('historial').orderBy('at', 'desc').limit(30).get();
      hist = qs.docs.map((d) => d.data());
    } catch (_) { /* sin historial legible, la validación previa aún aplica */ }
    const r = RepValidacion.resumen(this.cliente, hist, Date.now());
    const nodo = document.getElementById('wcRepCtx');
    if (!nodo) return;                      // el modal se cerró o re-renderizó
    nodo.textContent = r.texto;
    nodo.dataset.tono = r.tono;
  },

  // Envuelto en IntentoEnvio (2026-10-05, caso GOLY): si se frena, el motivo
  // queda fijo encima de "Guardar contrato" y en intentos_fallidos.
  crearContrato() {
    const fn = () => this._crearContrato();
    return window.IntentoEnvio
      ? IntentoEnvio.vigilar({ ...this._intento('crearContrato', 'Contrato nuevo'), btn: document.getElementById('wcGuardar') }, fn)
      : fn();
  },
  async _crearContrato() {
    if (this._wcGuardando) return;
    // Segundo candado del check (el botón ya sale deshabilitado): esta función
    // es la única vía de creación y no debe depender de que la llamen bien.
    const chkRep = document.getElementById('wcRepValidado');
    if (!chkRep || !chkRep.checked) {
      Toast.show('⚠️ Valida el representante legal con el cliente antes de guardar.', 'warn');
      return;
    }
    const tipo = document.getElementById('wcTipo')?.value || '';
    const tipoNombre = this.TIPOS_CONTRATO[tipo] || tipo;
    const accion = document.getElementById('wcAccion')?.value || 'Nuevo';
    const durN = parseInt(document.getElementById('wcMeses')?.value || '0', 10);
    const durUnidad = (tipo === 'TEMP' && document.getElementById('wcDurUnidad')?.value === 'dias') ? 'dias' : 'meses';
    const meses = durUnidad === 'meses' ? durN : 0;
    // TODO lo que falta, de una vez (2026-12-11, revisión de uso). Estas
    // comprobaciones iban en fila y cada una cortaba con su aviso: el botón
    // está habilitado, así que cada clic en "Guardar contrato" descubría UN
    // motivo más (58 envíos frenados en 13 episodios; uno de 24 en 53
    // minutos). Ahora se juntan todas las que aplican, la lista queda fija
    // encima del botón (IntentoEnvio.frenar) y la pantalla va a la primera.
    //   falta(msg, ir)  — `ir` lleva al control; solo corre el de la primera.
    const faltas = [];
    const falta = (msg, ir) => faltas.push({ msg, ir });
    if (!tipo) falta('Elige el tipo de contrato', () => document.getElementById('wcTipo')?.focus());
    if (!(durN > 0)) falta(`Indica la duración en ${durUnidad === 'dias' ? 'días' : 'meses'}`, () => document.getElementById('wcMeses')?.focus());
    // Contrato nuevo con cuenta vigente (decisión 6, 1-oct-2026): la razón de
    // no hacerlo por anexo o renovación es obligatoria y queda en el contrato.
    const nuevoConVigente = !!this._wcOpts?.nuevoConVigente;
    const motivoNuevo = (document.getElementById('wcMotivoNuevo')?.value || '').trim();
    if (nuevoConVigente && motivoNuevo.length < 10) {
      falta('Escribe por qué va un contrato nuevo y no un anexo o renovación (mínimo 10 caracteres)',
        () => document.getElementById('wcMotivoNuevo')?.focus());
    }

    const lineas = this._lineasModelo('wcm');
    const conPrecio = ['SERV', 'ALQ', 'PROP'].includes(tipo);
    if (!lineas.length) {
      falta('Indica al menos un modelo (de la lista)');
    } else {
      if (conPrecio && lineas.some(l => !(l.precio > 0))) falta('Cada línea necesita su precio mensual');
      if (conPrecio && this._lineasSinModalidad(lineas)) {
        falta(this.MSG_SIN_MODALIDAD, () => document.querySelector('select[data-wcm-modalidad]:not([disabled])')?.focus());
      }
    }

    const candidatos = this._wcCandidatos();
    const origenIds = this._wcOrigenIds();
    const origenSel = {
      accion, codigo_tipo: tipo,
      legacy: !!document.getElementById('wcLegacy')?.checked,
      legacy_ref: (document.getElementById('wcLegacyRef')?.value || '').trim(),
      origen_ids: origenIds,
      origen_refs: origenIds.map(id => {
        const c = candidatos.find(x => x.id === id);
        return c ? (c.contrato_id || c.id) : id;
      }),
      candidatos: candidatos.length,
    };
    // El origen y el paso de seriales dependen del tipo: sin tipo no se sabe
    // si aplican, así que no se opina de ellos todavía.
    let plan = null;
    let modalidad = null;
    if (tipo) {
      const vOrigen = OrigenContrato.validar(origenSel);
      if (!vOrigen.ok) {
        falta(`⚠️ ${vOrigen.mensaje}`, () => {
          const ref = document.getElementById('wcLegacyRef');
          if (ref && !ref.value.trim() && ref.offsetParent !== null) { this._faltaCampo(ref); this._wcAlCentro(ref); }
        });
      } else if (TransicionPlan.aplica(origenSel)) {
        // Paso OBLIGATORIO en toda renovación (Alberto 2026-09-04): cada
        // serial con destino, o la confirmación explícita de que no hay.
        const conc = this._wcConciliar();
        plan = conc.plan || null;
        if (conc.sinDestino) {
          falta(`⚠️ Faltan ${conc.sinDestino} serial(es) por decidir — elige el destino de cada uno (paso 2${faltas.length ? '' : '; te llevé al primero'})`,
            () => this._wcSenalarSinDestino());
        } else if (!plan && !this._wcPlanState.sinSeriales) {
          falta(this._wcMsgDeclarar(), () => this._wcSenalarDeclarar());
        }
        if (plan) {
          // Lo que sigue ya está a la vista en el aviso del paso 2 (con sus
          // botones "+ Agregar la línea…" y "Cuadrar cantidades"): `ir` lleva ahí.
          const alAviso = () => this._wcAlCentro(document.getElementById('wcPlanConc'));
          if (!conc.sinDestino) {
            const vPlan = TransicionPlan.validar(plan);
            if (!vPlan.ok) falta(`⚠️ ${vPlan.mensaje}`, alAviso);
          }
          if (conc.faltaModelo) falta('⚠️ Elige el modelo de cada serial agregado sin ficha', alAviso);
          if (conc.sinLinea.length) {
            const sm = conc.sinLinea.filter(u => this._wcEsSinModelo(u)).length;
            falta(sm === conc.sinLinea.length
              ? `⚠️ ${sm} serial(es) sin modelo — elige qué modelo es cada uno en el aviso del paso 2`
              : `⚠️ ${conc.sinLinea.length} serial(es) sin línea en el contrato — usa “+ Agregar la línea…” en el aviso del paso 2 (o agrega su modelo en “Equipos y tarifas”), o cámbiales el destino`, alAviso);
          }
          if (conc.desajuste) falta('⚠️ Alguna línea trae menos unidades que los seriales que continúan más los reemplazos — usa “Cuadrar cantidades”', alAviso);
          modalidad = conc.modalidad;
        }
      }
    }
    if (faltas.length) {
      try { faltas[0].ir?.(); } catch (_) { /* señalar es una ayuda: nunca frena el aviso */ }
      const msgs = faltas.map(f => f.msg);
      if (window.IntentoEnvio?.frenar) window.IntentoEnvio.frenar(msgs, { para: 'guardar el contrato' });
      else msgs.forEach(m => Toast.show(m, 'warn'));
      return;
    }

    // B1 (2026-10-07): un contrato NUEVO (sin origen declarado) con los mismos
    // equipos que uno vivo de la cuenta. Aviso con decisión, no bloqueo. Va
    // después de las comprobaciones: no se pregunta por un duplicado de algo
    // que todavía no se puede guardar.
    if (accion === 'Nuevo' && !origenIds.length && !this._wcDuplicadoVisto && this._wcContratoVivoIgual) {
      const dup = this._wcContratoVivoIgual(lineas);
      if (dup) {
        const r = await this._wcPreguntarDuplicado(dup);
        if (!r || r === 'cancelar') return;
        this._wcDuplicadoVisto = true;
        this._wcSustituyeA = r === 'sustituye' ? dup : null;
      }
    }

    this._wcGuardando = true;
    const btn = document.getElementById('wcGuardar');
    if (btn) btn.disabled = true;
    try {
      // Correlativo {TIPO}{YYYYMMDD}-{NN}: mismo doble mecanismo del
      // formulario clásico (piso best-effort + reserva atómica en contadores/).
      const hoy = new Date();
      const fechaStr = ContratosService.fechaStrLocal(hoy);
      const inicio = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
      const fin = new Date(inicio); fin.setDate(fin.getDate() + 1);
      let piso = 0;
      try { piso = await ContratosService.maxSufijoPorTipoYFecha(tipo, inicio, fin); } catch (_) { /* piso 0 */ }
      const seq = await ContratosService.reservarSufijo(tipo, fechaStr, piso);
      const contrato_id = tipo + fechaStr + '-' + String(seq).padStart(2, '0');

      const cli = this.cliente;
      const contrato = ContratoTarifario.construirDoc({
        contrato_id,
        searchTokens: ContratosService.buildSearchTokens({ cliente_nombre: cli.nombre || '', contrato_id }),
        cliente: {
          id: cli.id, nombre: cli.nombre || '', direccion: cli.direccion || '',
          telefono: cli.telefono || '', ruc: cli.ruc || '', dv: cli.dv || '',
          representante: cli.representante || '', representante_cedula: cli.representante_cedula || '',
          representante_doc_tipo: cli.representante_doc_tipo || '',
        },
        codigo_tipo: tipo,
        tipo_contrato: tipoNombre,
        accion,
        // Derivadas del plan por serial (ya no se preguntan). Sin plan (la
        // cuenta no tiene seriales que declarar) es una renovación sin equipo
        // salvo que las líneas traigan unidades.
        renovacion_sin_equipo: accion === 'Renovación' && (modalidad ? modalidad.sin_equipo
          : !lineas.some(l => Number(l.cantidad) > 0)),
        renovacion_refurbished_componentes: !!(modalidad && modalidad.refurbished),
        origenSel,
        transicion_plan: plan,
        // El Centro produce el documento v2 (Anexo A por serial, firma
        // digital): el correo a activaciones enlaza a ese documento y no
        // adjunta el PDF del formato anterior (functions/lib/documentoContrato).
        documento_version: 'v2',
        // Quién validó con el cliente qué nombre al confeccionar (Zuleika
        // 2026-09-03). construirDoc le pone el `at`.
        representante_validacion: RepValidacion.construir(cli, { uid: this.uid, email: this.email || null }),
        reemplaza_seriales: null,
        duracion: durUnidad === 'dias' ? `${durN} día${durN === 1 ? '' : 's'}` : `${durN} meses`,
        duracion_meses: meses,
        ...(durUnidad === 'dias' ? { duracion_dias: durN } : {}),
        observaciones: document.getElementById('wcObs')?.value || '',
        equipos: lineas,
        cargos: [...document.querySelectorAll('#wcCargos .wa-cargo')].length ? this._aumCargos() : [],
        itbms_aplica: document.getElementById('wcItbms')?.checked !== false,
        creado_por_uid: this.uid,
      });

      // Estampa de regularización (plan 2026-09-08): el contrato nace sobre
      // una cuenta con deuda → queda dicho; DEMO/TEMP se estampan pero no
      // cuentan como puntuales (Regularizacion.esPuntual).
      Object.assign(contrato, Centro._estampaReg());
      // Orden de compra en vez de firma (2026-11-18): el contrato —y la
      // renovación, que nace por aquí mismo— copia lo que dice la ficha del
      // cliente. Se puede cambiar en el contrato puntual desde el Centro.
      const formalizacion = window.ContratoFirma?.formalizacionDeCliente(cli);
      if (formalizacion && ContratoFirma.lleva(contrato)) contrato.formalizacion = formalizacion;
      if (nuevoConVigente) {
        Object.assign(contrato, { motivo_contrato_nuevo: motivoNuevo, motivo_contrato_nuevo_por_uid: this.uid || null });
      }
      if (this._wcSustituyeA) {
        Object.assign(contrato, {
          sustituye_a_pendiente_id: this._wcSustituyeA.id,
          sustituye_a_pendiente_contrato_id: this._wcSustituyeA.contrato_id || '',
          sustituye_a_pendiente_por_uid: this.uid || null,
        });
      }
      const docRef = await ContratosService.addContrato(contrato);

      // La ficha recuerda la validación: el próximo contrato de este cliente
      // muestra "Validado por última vez hace N" en vez de pedir fe ciega.
      // Best-effort — el contrato ya quedó guardado y esto no debe estorbar.
      try {
        await firebase.firestore().collection('clientes').doc(cli.id).update({
          representante_validacion: {
            ...RepValidacion.construir(cli, { uid: this.uid, email: this.email || null }),
            at: firebase.firestore.FieldValue.serverTimestamp(),
          },
        });
      } catch (e) { console.warn('No se pudo estampar la validación del representante:', e); }

      try {
        const equiposHtml = contrato.equipos.map(e =>
          `<li>${e.modelo} – ${e.cantidad} × $${Number(e.precio || 0).toFixed(2)}</li>`).join('');
        const obsEsc = (contrato.observaciones || '-').replace(/[<>&]/g, s => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[s]));
        await MailService.enqueue({
          to: 'ventas@cecomunica.com',
          cc: firebase.auth().currentUser?.email || null,
          subject: `Nuevo contrato creado: ${contrato.contrato_id} – ${contrato.cliente_nombre}`,
          preheader: `Contrato pendiente de aprobación: ${contrato.cliente_nombre}`,
          bodyContent: `
            <h2 style="margin:0 0 12px;font:700 22px Arial,sans-serif;color:#111827;">Nuevo contrato creado</h2>
            <p style="margin:0 0 12px;font:14px/1.5 Arial,sans-serif;">
              Se ha registrado un nuevo contrato con el ID <b>${contrato.contrato_id}</b> desde el Centro de gestión.
            </p>
            ${contrato.accion === 'Renovación' ? `<div style="margin:0 0 14px;padding:12px 14px;border:2px solid #0074AC;border-radius:10px;background:#E6F4FB;font:700 15px Arial,sans-serif;color:#0B2A47;">Modalidad de renovación: ${contrato.renovacion_sin_equipo ? 'RENOVACIÓN SIN EQUIPO' : 'RENOVACIÓN CON EQUIPO'}</div>` : ''}
            <table role="presentation" width="100%" style="font:14px Arial,sans-serif;margin:12px 0 16px;">
              <tr><td style="padding:6px 0;border-bottom:1px solid #eee;"><b>Cliente</b></td><td style="padding:6px 0;border-bottom:1px solid #eee;">${contrato.cliente_nombre}</td></tr>
              <tr><td style="padding:6px 0;border-bottom:1px solid #eee;"><b>Tipo</b></td><td style="padding:6px 0;border-bottom:1px solid #eee;">${contrato.tipo_contrato}</td></tr>
              <tr><td style="padding:6px 0;border-bottom:1px solid #eee;"><b>Acción</b></td><td style="padding:6px 0;border-bottom:1px solid #eee;">${contrato.accion}</td></tr>
              <tr><td style="padding:6px 0;border-bottom:1px solid #eee;"><b>Duración</b></td><td style="padding:6px 0;border-bottom:1px solid #eee;">${contrato.duracion || '-'}</td></tr>
              <tr><td style="padding:6px 0;border-bottom:1px solid #eee;"><b>Observaciones</b></td><td style="padding:6px 0;border-bottom:1px solid #eee;">${obsEsc}</td></tr>
              <tr><td style="padding:6px 0;border-bottom:1px solid #eee;"><b>Total con ITBMS</b></td><td style="padding:6px 0;border-bottom:1px solid #eee;">$${Number(contrato.total_con_itbms || 0).toFixed(2)}</td></tr>
            </table>
            ${equiposHtml ? `<h4 style="margin:0 0 8px;font:600 16px Arial,sans-serif;">Equipos</h4><ul style="margin:0 0 16px;padding-left:18px;font:14px/1.5 Arial,sans-serif;">${equiposHtml}</ul>` : ''}
          `,
          // CTA al CENTRO (2026-08-28): el correo mandaba al módulo viejo a
          // aprobar; ahora aterriza en la ficha del cliente, donde "Ver" del
          // contrato ofrece "Aprobar contrato" y luego "Enviar para firma".
          ctaUrl: `${location.origin}/clientes/centro.html?id=${encodeURIComponent(contrato.cliente_id)}`,
          ctaLabel: 'Revisar y aprobar en el Centro',
          meta: {
            created_at: firebase.firestore.FieldValue.serverTimestamp(),
            created_by: this.uid,
            source: 'centro-gestion',
          },
          status: 'queued',
        });
      } catch (e) { console.warn('No se pudo encolar el correo:', e); }

      this._cerrarModal();
      // CTA "Ver documento" en el aviso (auditoría UX 2026-09-28): para
      // revisarlo o imprimirlo sin buscar el contrato en la ficha.
      const urlDoc = this._urlDocumento({ ...contrato, id: docRef.id, fecha_creacion: new Date() });
      this._toastAccion(`✅ Contrato ${contrato_id} creado — pendiente de aprobación`, 'Ver documento',
        () => window.open(urlDoc, '_blank', 'noopener'), 'ok', 10000);
      await this.abrir(this.cliente.id, { push: false });
    } catch (e) {
      console.error(e);
      Toast.show('No se pudo crear el contrato', 'bad');
    } finally {
      this._wcGuardando = false;
      const b = document.getElementById('wcGuardar');
      if (b) b.disabled = false;
    }
  },
});

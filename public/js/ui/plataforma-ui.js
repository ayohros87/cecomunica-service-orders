// @ts-nocheck
// Solicitudes a plataforma — lo que se VE de una solicitud y los diálogos de
// cada paso. Lo comparten la bandeja (POC/plataforma.html), la Base PoC (el
// botón "Pedir a plataforma"), el alta de lotes y la hoja de programación de
// la orden de taller: un solo dibujo y un solo diálogo por paso.
//
// Reglas en domain/solicitudPlataforma.js; lecturas y callable en
// services/plataformaService.js. Estilos: css/plataforma.css (.pl-).
// Sin onclick en línea: los botones llevan data-pl-* y `cablear` delega.
window.PlataformaUI = (() => {
  const P = () => window.SolicitudPlataforma;
  const S = () => window.PlataformaService;
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, s =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[s]));
  const iconos = (root) => {
    if (window.Icons?.pintar) Icons.pintar(root);
    else if (window.lucide?.createIcons) lucide.createIcons({ nodes: [root] });
  };
  const aviso = (msg, tipo) => { if (window.Toast) Toast.show(msg, tipo || 'ok'); };
  const fallo = (e) => { console.error('[plataforma]', e); aviso(e?.message || 'No se pudo guardar.', 'bad'); };
  const ms = (t) => (t?.toMillis ? t.toMillis() : (t instanceof Date ? t.getTime() : (t?.seconds ? t.seconds * 1000 : 0)));

  function fecha(t) {
    const m = ms(t);
    if (!m) return '';
    const d = new Date(m);
    const hoy = new Date();
    const hora = d.toLocaleTimeString('es-PA', { hour: 'numeric', minute: '2-digit' });
    if (d.toDateString() === hoy.toDateString()) return `hoy ${hora}`;
    return `${d.toLocaleDateString('es-PA', { day: 'numeric', month: 'short' })} ${hora}`;
  }
  // "hace 3 h" · "hace 2 días": cuánto lleva esperando.
  function hace(t) {
    const m = ms(t);
    if (!m) return '';
    const h = Math.floor((Date.now() - m) / 3600000);
    if (h < 1) return 'hace un momento';
    if (h < 24) return `hace ${h} h`;
    const d = Math.floor(h / 24);
    return d === 1 ? 'hace 1 día' : `hace ${d} días`;
  }

  // ── piezas ──────────────────────────────────────────────────────────────
  function chip(s) {
    const e = P().ESTADOS[s.estado] || { label: s.estado, tono: 'neutro' };
    return `<span class="bj-chip bj-chip--${e.tono}">${esc(e.label)}</span>`;
  }

  function gruposHtml(lista, { faltan = [] } = {}) {
    const f = new Set(faltan.map(P().clave));
    if (!lista.length) return '<span class="pl-nada">Sin grupos</span>';
    return `<span class="pl-grupos">${lista.map(g =>
      `<span class="pl-grupo${f.has(P().clave(g)) ? ' pl-grupo--falta' : ''}">${esc(g)}</span>`).join('')}</span>`;
  }

  // Tabla de radios. `solo`: Set de seriales normalizados (la orden muestra
  // solo los suyos). Los grupos van por fila únicamente si difieren.
  function equiposHtml(s, { solo = null, max = 0 } = {}) {
    let eq = s.equipos || [];
    if (solo) eq = eq.filter(e => solo.has(P().serialNorm(e.serial)));
    const total = eq.length;
    if (max && total > max) eq = eq.slice(0, max);
    // Desconectar o reconectar: plataforma busca por Unit ID y nombre; el SIM
    // va de referencia y los grupos no cuentan.
    if (!P().vaATaller(s)) {
      const conSim = eq.some(e => e.sim);
      const variosS = new Set(eq.map(e => e.ip)).size > 1;
      const colsD = ['minmax(70px,.7fr)', 'minmax(110px,1.4fr)', 'minmax(104px,1.1fr)', 'minmax(90px,1.1fr)',
        ...(conSim ? ['minmax(150px,1.5fr)'] : []), ...(variosS ? ['minmax(120px,1.3fr)'] : [])].join(' ');
      const h = (t) => `<span role="columnheader">${t}</span>`;
      const c = (x, cls = '') => `<span role="cell"${cls ? ` class="${cls}"` : ''}>${x}</span>`;
      return `<div class="pl-tabla-wrap"><div class="pl-tabla" role="table" style="--pl-cols:${colsD}">
      <div class="pl-tr pl-th" role="row">${h('Unit ID')}${h('Nombre')}${h('Serial')}${h('Modelo')}${conSim ? h('SIM') : ''}${variosS ? h('Servidor') : ''}</div>
      ${eq.map(e => `<div class="pl-tr" role="row">${c(`<b>${esc(e.unit_id) || '—'}</b>`, 'pl-mono')}${c(esc(e.radio_name))}${c(esc(e.serial), 'pl-mono')}${c(esc(e.modelo))}${conSim ? c(esc(e.sim || ''), 'pl-mono') : ''}${variosS ? c(esc(e.ip)) : ''}</div>`).join('')}
    </div></div>${max && total > max ? `<p class="pl-mas">… y ${total - max} más.</p>` : ''}`;
    }
    const iguales = P().gruposIguales({ equipos: eq });
    const variosServ = new Set(eq.map(e => e.ip)).size > 1;
    // Rejilla de <div>, no <table>: dentro de la fila desplegada de una orden
    // los estilos de la tabla de órdenes se meterían en una tabla anidada.
    const cols = ['minmax(104px,1.1fr)', 'minmax(70px,.7fr)', 'minmax(90px,1.2fr)', 'minmax(110px,1.4fr)', '44px',
      ...(variosServ ? ['minmax(120px,1.3fr)'] : []), ...(iguales ? [] : ['minmax(180px,2.4fr)'])].join(' ');
    const th = (t) => `<span role="columnheader">${t}</span>`;
    const td = (h, cls = '') => `<span role="cell"${cls ? ` class="${cls}"` : ''}>${h}</span>`;
    return `<div class="pl-tabla-wrap"><div class="pl-tabla" role="table" style="--pl-cols:${cols}">
      <div class="pl-tr pl-th" role="row">${th('Serial')}${th('Unit ID')}${th('Nombre')}${th('Modelo')}${th('GPS')}${variosServ ? th('Servidor') : ''}${iguales ? '' : th('Grupos')}</div>
      ${eq.map(e => `<div class="pl-tr" role="row">${td(esc(e.serial), 'pl-mono')}${td(`<b>${esc(e.unit_id) || '—'}</b>`, 'pl-mono')}${td(esc(e.radio_name))}${td(esc(e.modelo))}${td(e.gps ? 'Sí' : 'No')}${variosServ ? td(esc(e.ip)) : ''}${iguales ? '' : td(gruposHtml(e.grupos || []))}</div>`).join('')}
    </div></div>${max && total > max ? `<p class="pl-mas">… y ${total - max} más.</p>` : ''}`;
  }

  function historialHtml(s) {
    const h = Array.isArray(s.historial) ? s.historial : [];
    if (!h.length) return '';
    return `<ol class="pl-historial">${h.map(p => `<li>
      <span class="pl-h-cuando">${esc(fecha(p.at))}</span>
      <span class="pl-h-que"><b>${esc(p.por_nombre || '')}</b> · ${esc(p.accion || '')}${p.nota ? `<span class="pl-h-nota">${esc(p.nota)}</span>` : ''}</span>
    </li>`).join('')}</ol>`;
  }

  const ACCION = {
    procesar:   { label: 'Marcar procesada', icono: 'check', cls: 'btn-primary' },
    verificar:  { label: 'Coincide: verificada', icono: 'check-check', cls: 'btn-accent' },
    devolver:   { label: 'No coincide', icono: 'undo-2', cls: 'btn-ghost pl-btn-alerta' },
    no_procede: { label: 'No procede', icono: 'ban', cls: 'btn-ghost' },
    cancelar:   { label: 'Cancelar la solicitud', icono: 'x', cls: 'btn-ghost' },
  };
  // Desconectar o reconectar no pasan por el taller: "procesar" es dejarla hecha.
  const etiqueta = (a, s) => (a === 'procesar' && !P().vaATaller(s) ? 'Marcar hecha' : ACCION[a].label);
  function botonesHtml(s, yo, cfg, { solo = null } = {}) {
    let acc = P().acciones(s, yo, cfg);
    if (solo) acc = acc.filter(a => solo.includes(a));
    return acc.map(a => `<button type="button" class="btn btn-sm ${ACCION[a].cls}" data-pl-accion="${a}" data-pl-id="${esc(s.id)}">`
      + `<i data-lucide="${ACCION[a].icono}"></i> ${esc(etiqueta(a, s))}</button>`).join('');
  }

  // Los recuadros que explican en qué quedó: la nota, lo que no coincidió,
  // la corrección de plataforma, el motivo.
  function notasHtml(s) {
    const out = [];
    if (s.nota) out.push(`<p class="pl-nota"><b>${s.tipo === 'desconectar' ? 'Motivo' : 'Nota de quien la pidió'}:</b> ${esc(s.nota)}</p>`);
    if (s.estado === 'devuelta' && s.diferencias) {
      out.push(`<p class="pl-nota pl-nota--alerta"><b>No coincide con el radio</b>${s.devuelta?.por_nombre ? ` (${esc(s.devuelta.por_nombre)})` : ''}: ${esc(P().textoDiferencias(s.diferencias))}</p>`);
    }
    const c = P().textoCorreccion(s.correccion);
    if (c && ['procesada', 'verificada'].includes(s.estado)) out.push(`<p class="pl-nota pl-nota--info"><b>Corrección de plataforma:</b> ${esc(c)}</p>`);
    if (s.estado === 'no_procede' && s.no_procede_motivo) out.push(`<p class="pl-nota"><b>No procede:</b> ${esc(s.no_procede_motivo)}</p>`);
    if (s.estado === 'hecha' && s.correccion?.nota) out.push(`<p class="pl-nota pl-nota--info"><b>Nota de plataforma:</b> ${esc(s.correccion.nota)}</p>`);
    if (s.estado === 'cancelada' && s.cancelada_motivo) out.push(`<p class="pl-nota"><b>Cancelada:</b> ${esc(s.cancelada_motivo)}</p>`);
    return out.join('');
  }

  // La solicitud completa (bandeja).
  function detalleHtml(s, yo, cfg) {
    const taller = P().vaATaller(s);
    const grupos = taller ? P().gruposDe(s) : [];
    const iguales = P().gruposIguales(s);
    const faltan = s.estado === 'devuelta' && s.diferencias ? (s.diferencias.faltan || []) : [];
    const ref = [
      s.gestion_id ? `Gestión <b>${esc(s.gestion_id)}</b>` : '',
      s.contrato_id ? `Contrato <b>${esc(s.contrato_id)}</b>` : '',
      P().servidores(s).length ? `Servidor <b>${esc(P().servidores(s).join(' y '))}</b>` : '',
      s.pedida?.por_nombre ? `Pidió ${esc(s.pedida.por_nombre)}, ${esc(fecha(s.pedida.at))}` : '',
    ].filter(Boolean).join(' · ');
    return `<div class="pl-det" data-pl-det="${esc(s.id)}">
      <p class="pl-ref">${ref}</p>
      ${notasHtml(s)}
      ${iguales && grupos.length ? `<div class="pl-bloque">
        <div class="pl-bloque-t"><span>Grupos (${grupos.length}), los mismos en todos los radios</span>
          <button type="button" class="pl-link" data-pl-copiar="grupos" data-pl-id="${esc(s.id)}"><i data-lucide="copy"></i> Copiar</button></div>
        ${gruposHtml(grupos, { faltan })}
      </div>` : ''}
      <div class="pl-bloque">
        <div class="pl-bloque-t"><span>Radios (${(s.equipos || []).length})</span>
          <button type="button" class="pl-link" data-pl-copiar="tabla" data-pl-id="${esc(s.id)}"><i data-lucide="copy"></i> Copiar la tabla</button></div>
        ${equiposHtml(s)}
      </div>
      <div class="pl-acciones">${botonesHtml(s, yo, cfg)}</div>
      <details class="pl-hist"><summary>Historial (${(s.historial || []).length})</summary>${historialHtml(s)}</details>
    </div>`;
  }

  // ── copiar (para pegar en la plataforma) ────────────────────────────────
  async function copiar(que, s) {
    let txt = '';
    if (que === 'grupos') txt = P().gruposDe(s).join('\n');
    else if (!P().vaATaller(s)) {
      txt = ['Unit ID\tNombre\tSerial\tModelo\tSIM',
        ...(s.equipos || []).map(e => [e.unit_id, e.radio_name, e.serial, e.modelo, e.sim || ''].join('\t'))].join('\n');
    } else {
      txt = ['Serial\tUnit ID\tNombre\tModelo\tGPS\tServidor\tGrupos',
        ...(s.equipos || []).map(e => [e.serial, e.unit_id, e.radio_name, e.modelo, e.gps ? 'Sí' : 'No', e.ip, (e.grupos || []).join(', ')].join('\t'))].join('\n');
    }
    try {
      await navigator.clipboard.writeText(txt);
      aviso(que === 'grupos' ? 'Grupos copiados.' : 'Tabla copiada.');
    } catch (e) { aviso('No se pudo copiar.', 'bad'); }
  }

  // ── los diálogos de cada paso ───────────────────────────────────────────
  // Todos devuelven la respuesta del servidor, o null si se cerró sin hacer nada.
  const ocupado = (root, si) => root.querySelectorAll('.modal-footer .btn').forEach(b => { b.disabled = !!si; });
  const cabecera = (s) => `<p class="pl-dlg-cab"><b>${esc(s.numero || '')}</b> · ${esc(s.cliente_nombre || '')} · ${esc(P().titulo(s))}</p>`;

  // Desconectar o reconectar: plataforma confirma que ya lo hizo. No hay
  // taller que verifique: queda hecha y se le avisa a quien la pidió.
  async function hecha(s) {
    const n = (s.equipos || []).length;
    const re = s.tipo === 'reconectar';
    return Modal.sheet({
      title: 'Marcar como hecha', icon: 'check', size: 'sm',
      html: `<div class="pl-dlg">${cabecera(s)}
        <p class="pl-dlg-txt">Confirmas que ya <b>${re ? 'reconectaste' : 'desconectaste'}</b> en plataforma ${n === 1 ? 'el radio' : `los <b>${n}</b> radios`}. Quien la pidió recibe el aviso.</p>
        <label class="form-label" for="plHechaNota">Nota <span class="optional">opcional</span></label>
        <textarea class="form-textarea" id="plHechaNota" rows="2" maxlength="600" placeholder="Ej.: dos ya estaban desconectados"></textarea></div>`,
      buttons: [{ action: 'no', label: 'Todavía no' }, { action: 'ok', label: 'Marcar hecha', icon: 'check', primary: true }],
      onAction: async (action, root) => {
        if (action !== 'ok') return null;
        ocupado(root, true);
        try {
          const r = await S().llamar('procesar', { id: s.id, correccion: { nota: root.querySelector('#plHechaNota')?.value || '' } });
          aviso(`${s.numero} hecha. Se le avisó a quien la pidió.`);
          return r;
        } catch (e) { fallo(e); ocupado(root, false); return false; }
      },
    });
  }

  async function procesar(s) {
    if (!P().vaATaller(s)) return hecha(s);
    const grupos = P().gruposDe(s);
    const opciones = grupos.map(g => `<option value="${esc(g)}">${esc(g)}</option>`).join('');
    const fila = () => `<div class="pl-ren">
        <select class="form-select" data-pl-ren-de aria-label="Grupo como se pidió"><option value="">Grupo como se pidió…</option>${opciones}</select>
        <span class="pl-ren-f" aria-hidden="true">→</span>
        <input class="form-input" data-pl-ren-a placeholder="Nombre correcto en plataforma" aria-label="Nombre correcto en plataforma" maxlength="60">
      </div>`;
    const dif = s.estado === 'devuelta' && s.diferencias
      ? `<p class="pl-nota pl-nota--alerta"><b>Taller dice que no coincide:</b> ${esc(P().textoDiferencias(s.diferencias))}</p>` : '';
    return Modal.sheet({
      title: 'Marcar como procesada', icon: 'check', size: 'md',
      html: `<div class="pl-dlg">${cabecera(s)}${dif}
        <p class="pl-dlg-txt">Al marcarla, Taller y quien la pidió reciben el aviso de que ya se puede programar.</p>
        <details class="pl-corr"${dif ? ' open' : ''}>
          <summary>Tuve que corregir algo, o quiero dejar una nota</summary>
          ${grupos.length ? `<label class="form-label">¿Un grupo se llama distinto en plataforma?</label>
          <div data-pl-rens>${fila()}</div>
          <button type="button" class="pl-link" data-pl-ren-mas><i data-lucide="plus"></i> Otro grupo</button>
          <p class="pl-ayuda">El nombre correcto cambia también en la Base PoC y en la hoja del técnico.</p>` : ''}
          <label class="form-label" for="plProcNota">Nota para Taller y Recepción <span class="optional">opcional</span></label>
          <textarea class="form-textarea" id="plProcNota" rows="2" maxlength="600" placeholder="Ej.: quedó en el servidor gob; el GPS se activa mañana"></textarea>
        </details></div>`,
      buttons: [{ action: 'no', label: 'Todavía no' }, { action: 'ok', label: 'Marcar procesada', icon: 'check', primary: true }],
      onMount: (root) => {
        root.addEventListener('click', (e) => {
          if (!e.target.closest('[data-pl-ren-mas]')) return;
          root.querySelector('[data-pl-rens]').insertAdjacentHTML('beforeend', fila());
        });
      },
      onAction: async (action, root) => {
        if (action !== 'ok') return null;
        const renombres = [...root.querySelectorAll('.pl-ren')].map(f => ({
          de: f.querySelector('[data-pl-ren-de]').value, a: f.querySelector('[data-pl-ren-a]').value,
        })).filter(r => r.de || r.a.trim());
        if (renombres.some(r => !r.de || !r.a.trim())) { aviso('Para corregir un grupo elige cuál y escribe el nombre correcto.', 'warn'); return false; }
        const nota = root.querySelector('#plProcNota')?.value || '';
        ocupado(root, true);
        try {
          const r = await S().llamar('procesar', { id: s.id, correccion: { nota, renombres } });
          aviso(`${s.numero} procesada. Taller ya fue avisado.`);
          return r;
        } catch (e) { fallo(e); ocupado(root, false); return false; }
      },
    });
  }

  // `seriales`: los radios desde donde se abrió (una orden); llegan marcados.
  async function devolver(s, { seriales = [] } = {}) {
    const grupos = P().gruposDe(s);
    const eq = s.equipos || [];
    const pre = new Set(seriales.map(P().serialNorm));
    const algunos = pre.size > 0 && pre.size < eq.length;
    return Modal.sheet({
      title: 'No coincide con el radio', icon: 'undo-2', size: 'lg',
      html: `<div class="pl-dlg">${cabecera(s)}
        <p class="pl-dlg-txt">Di qué encontraste distinto, con el radio en mano. Va directo a plataforma, con copia a quien la pidió.</p>
        ${grupos.length ? `<label class="form-label">Grupos que <b>faltan</b> en el radio</label>
        <div class="pl-checks">${grupos.map(g => `<label class="pl-check"><input type="checkbox" data-pl-falta value="${esc(g)}"> ${esc(g)}</label>`).join('')}</div>` : ''}
        <label class="form-label" for="plDevSobran">Grupos que <b>sobran</b> (están en el radio y no en la lista) <span class="optional">separados por coma</span></label>
        <input class="form-input" id="plDevSobran" maxlength="400" placeholder="Ej.: PRUEBA 1, BODEGA VIEJA">
        ${eq.length > 1 ? `<label class="form-label">¿En cuáles radios?</label>
        <div class="pl-cuales">
          <label class="pl-check"><input type="radio" name="plDevCuales" value="todos"${algunos ? '' : ' checked'}> En los ${eq.length}</label>
          <label class="pl-check"><input type="radio" name="plDevCuales" value="algunos"${algunos ? ' checked' : ''}> Solo en algunos</label>
        </div>
        <div class="pl-checks pl-checks--radios" data-pl-radios${algunos ? '' : ' hidden'}>${eq.map(e =>
          `<label class="pl-check"><input type="checkbox" data-pl-serial value="${esc(e.serial)}"${pre.has(P().serialNorm(e.serial)) ? ' checked' : ''}> <span class="pl-mono">${esc(e.serial)}</span> · ${esc(e.unit_id)} · ${esc(e.radio_name)}</label>`).join('')}</div>` : ''}
        <label class="form-label" for="plDevNota">Algo más <span class="optional">selector, GPS, nombre, no entra…</span></label>
        <textarea class="form-textarea" id="plDevNota" rows="2" maxlength="600"></textarea></div>`,
      buttons: [{ action: 'no', label: 'Cancelar' }, { action: 'ok', label: 'Devolver a plataforma', icon: 'undo-2', danger: true }],
      onMount: (root) => {
        root.addEventListener('change', (e) => {
          if (e.target.name !== 'plDevCuales') return;
          root.querySelector('[data-pl-radios]').hidden = e.target.value !== 'algunos';
        });
      },
      onAction: async (action, root) => {
        if (action !== 'ok') return null;
        const soloAlgunos = root.querySelector('input[name="plDevCuales"]:checked')?.value === 'algunos';
        const d = {
          faltan: [...root.querySelectorAll('[data-pl-falta]:checked')].map(i => i.value),
          sobran: root.querySelector('#plDevSobran').value,
          nota: root.querySelector('#plDevNota').value,
          seriales: soloAlgunos ? [...root.querySelectorAll('[data-pl-serial]:checked')].map(i => i.value) : [],
        };
        const { errores } = P().diferencias(d, s);
        if (errores.length) { aviso(errores[0], 'warn'); return false; }
        if (soloAlgunos && !d.seriales.length) { aviso('Marca en cuáles radios.', 'warn'); return false; }
        ocupado(root, true);
        try {
          const r = await S().llamar('devolver', { id: s.id, diferencias: d });
          aviso(`${s.numero} devuelta a plataforma.`);
          return r;
        } catch (e) { fallo(e); ocupado(root, false); return false; }
      },
    });
  }

  async function verificar(s) {
    const n = (s.equipos || []).length;
    const si = await Modal.confirm({
      title: 'Coincide con el radio',
      message: `Confirmas, con el radio en mano, que ${n === 1 ? 'el radio' : `los <b>${n}</b> radios`} de <b>${esc(s.numero || '')}</b> (${esc(s.cliente_nombre || '')}) ${n === 1 ? 'tiene' : 'tienen'} el Unit ID, el nombre y los grupos de la hoja.`,
      confirmLabel: 'Sí, coincide',
    });
    if (!si) return null;
    try {
      const r = await S().llamar('verificar', { id: s.id });
      aviso(`${s.numero} verificada.`);
      return r;
    } catch (e) { fallo(e); return null; }
  }

  async function noProcede(s) {
    const motivo = await Modal.prompt({
      title: 'No procede', message: `¿Por qué no procede ${s.numero || ''}? Es lo que lee quien la pidió.`,
      placeholder: 'Ej.: el cliente desistió; ese ID ya existe con otro radio', confirmLabel: 'Responder', multiline: true,
    });
    if (motivo == null) return null;
    if (!motivo) { aviso('Escribe por qué no procede.', 'warn'); return null; }
    try {
      const r = await S().llamar('no_procede', { id: s.id, motivo });
      aviso(`${s.numero}: respondida como "no procede".`);
      return r;
    } catch (e) { fallo(e); return null; }
  }

  async function cancelar(s) {
    const motivo = await Modal.prompt({
      title: 'Cancelar la solicitud', message: `Plataforma recibe el aviso de que ${s.numero || ''} ya no hay que hacerla. ¿Por qué se cancela?`,
      placeholder: 'Opcional', confirmLabel: 'Cancelar la solicitud', cancelLabel: 'Dejarla como está', multiline: true,
    });
    if (motivo == null) return null;
    try {
      const r = await S().llamar('cancelar', { id: s.id, motivo });
      aviso(`${s.numero} cancelada.`);
      return r;
    } catch (e) { fallo(e); return null; }
  }

  function accion(nombre, s, opts) {
    if (nombre === 'procesar') return procesar(s);
    if (nombre === 'devolver') return devolver(s, opts);
    if (nombre === 'verificar') return verificar(s);
    if (nombre === 'no_procede') return noProcede(s);
    if (nombre === 'cancelar') return cancelar(s);
    return Promise.resolve(null);
  }

  // ── pedir (desde la Base PoC o al guardar un lote) ──────────────────────
  //   devices: registros de poc_devices ({ id, serial, unit_id, grupos, … })
  // Devuelve { id, numero } o null.
  async function pedir(devices, { tipo = 'crear' } = {}) {
    const lista = (devices || []).filter(Boolean);
    const previa = P().armar({ tipo: 'crear' }, lista);
    const deCliente = previa.errores.find(e => /un solo cliente|al menos un radio|hasta \d+ radios|ficha cerrada|repetido/.test(e));
    if (deCliente) { aviso(deCliente, 'warn'); return null; }
    const s = previa.doc;
    const n = s.equipos.length;
    const sinId = s.equipos.filter(e => !e.unit_id).length;
    return Modal.sheet({
      title: 'Pedir a plataforma', icon: 'send', size: 'lg',
      html: `<div class="pl-dlg"><p class="pl-dlg-cab"><b>${esc(s.cliente_nombre || 'Cliente')}</b> · ${esc(P().resumen(s))}</p>
        <div class="pl-tipos" role="radiogroup" aria-label="Qué se pide">
          <label class="pl-tipo"><input type="radio" name="plTipo" value="crear"${tipo === 'crear' ? ' checked' : ''}>
            <span><b>Crear ${n === 1 ? 'el ID' : `los ${n} IDs`}</b><small>Radios nuevos: Unit ID, nombre y grupos como están en la Base PoC.</small></span></label>
          <label class="pl-tipo"><input type="radio" name="plTipo" value="cambio"${tipo === 'cambio' ? ' checked' : ''}>
            <span><b>Cambiar algo en ${n === 1 ? 'un radio que ya existe' : 'radios que ya existen'}</b><small>Grupos, selector, GPS, nombre. Primero deja la Base PoC como debe quedar.</small></span></label>
          <label class="pl-tipo"><input type="radio" name="plTipo" value="desconectar"${tipo === 'desconectar' ? ' checked' : ''}>
            <span><b>Desconectar ${n === 1 ? 'el radio' : `los ${n} radios`}</b><small>Quitarle el servicio en plataforma. "Dar de baja" ya lo pide solo: esto es para lo que quedó por fuera.</small></span></label>
          <label class="pl-tipo"><input type="radio" name="plTipo" value="reconectar"${tipo === 'reconectar' ? ' checked' : ''}>
            <span><b>Reconectar ${n === 1 ? 'el radio' : `los ${n} radios`}</b><small>Devolverle el servicio. "Reconectar" ya lo pide solo.</small></span></label>
        </div>
        ${P().gruposIguales(s) && P().gruposDe(s).length ? `<div class="pl-bloque"><div class="pl-bloque-t"><span>Grupos (${P().gruposDe(s).length})</span></div>${gruposHtml(P().gruposDe(s))}</div>` : ''}
        ${equiposHtml(s, { max: 8 })}
        ${sinId ? `<p class="pl-nota pl-nota--alerta" data-pl-sin-id>${sinId === 1 ? 'Un radio no tiene' : `${sinId} radios no tienen`} Unit ID en la Base PoC: para crear IDs hay que ponerlo primero.</p>` : ''}
        <label class="form-label" for="plPedNota">Nota para plataforma <span class="optional" data-pl-nota-op>opcional</span></label>
        <textarea class="form-textarea" id="plPedNota" rows="2" maxlength="600" placeholder="Ej.: se entrega el miércoles; reemplaza al radio 24220A2188, que se desactiva al entregar"></textarea>
        <p class="pl-ayuda" data-pl-ayuda>Plataforma recibe el aviso con esta tabla. Cuando la marque procesada, Taller la ve en la orden y confirma, con el radio en mano, que coincide.</p></div>`,
      buttons: [{ action: 'no', label: 'Ahora no' }, { action: 'ok', label: 'Pedir a plataforma', icon: 'send', primary: true }],
      onMount: (root) => {
        const pinta = () => {
          const t = root.querySelector('input[name="plTipo"]:checked')?.value;
          const op = root.querySelector('[data-pl-nota-op]');
          op.textContent = t === 'cambio' ? 'di qué hay que cambiar' : t === 'desconectar' ? 'el motivo' : 'opcional';
          const ay = root.querySelector('[data-pl-ayuda]');
          if (ay) ay.textContent = t === 'desconectar' || t === 'reconectar'
            ? 'Plataforma recibe el aviso con los radios. Cuando la marque hecha, te llega el aviso a ti.'
            : 'Plataforma recibe el aviso con esta tabla. Cuando la marque procesada, Taller la ve en la orden y confirma, con el radio en mano, que coincide.';
          const al = root.querySelector('[data-pl-sin-id]');
          if (al) al.hidden = t !== 'crear';
        };
        root.addEventListener('change', (e) => { if (e.target.name === 'plTipo') pinta(); });
        pinta();
      },
      onAction: async (action, root) => {
        if (action !== 'ok') return null;
        const t = root.querySelector('input[name="plTipo"]:checked')?.value || 'crear';
        const nota = root.querySelector('#plPedNota').value;
        const { errores } = P().armar({ tipo: t, nota }, lista);
        if (errores.length) { aviso(errores[0], 'warn'); return false; }
        ocupado(root, true);
        try {
          const r = await S().llamar('pedir', { tipo: t, device_ids: lista.map(d => d.id), nota });
          aviso(r.numero ? `Pedido a plataforma: ${r.numero}.`
            : (r.canceladas || []).length ? `Plataforma no había atendido lo contrario (${r.canceladas.join(', ')}): se canceló y no hay nada que hacer allá.`
            : `Eso ya estaba pedido a plataforma${(r.ya || []).length ? ` (${r.ya.join(', ')})` : ''}.`, r.numero ? 'ok' : 'warn');
          if (window.Uso) Uso.accion('plataforma.pedir');
          return r;
        } catch (e) { fallo(e); ocupado(root, false); return false; }
      },
    });
  }

  // ── cableado ────────────────────────────────────────────────────────────
  // Delegación de los botones data-pl-accion / data-pl-copiar dentro de root.
  //   buscar(id)      → la solicitud (o una promesa)
  //   alCambiar(r, s) → se llamó al servidor con éxito
  //   seriales(btn)   → radios desde los que se abrió "No coincide" (opcional)
  function cablear(root, { buscar, alCambiar, seriales } = {}) {
    if (!root || root.dataset.plCableado) return;
    root.dataset.plCableado = '1';
    root.addEventListener('click', async (e) => {
      const cp = e.target.closest('[data-pl-copiar]');
      if (cp && root.contains(cp)) {
        const s = await buscar(cp.dataset.plId);
        if (s) copiar(cp.dataset.plCopiar, s);
        return;
      }
      const b = e.target.closest('[data-pl-accion]');
      if (!b || !root.contains(b) || b.disabled) return;
      const s = await buscar(b.dataset.plId);
      if (!s) { aviso('Esa solicitud ya no está. Recarga la lista.', 'warn'); return; }
      b.disabled = true;
      try {
        const r = await accion(b.dataset.plAccion, s, { seriales: seriales ? seriales(b) : [] });
        if (r && alCambiar) await alCambiar(r, s);
      } finally { b.disabled = false; }
    });
  }

  return { chip, gruposHtml, equiposHtml, historialHtml, botonesHtml, notasHtml, detalleHtml, fecha, hace, accion, pedir, copiar, cablear, iconos, esc };
})();

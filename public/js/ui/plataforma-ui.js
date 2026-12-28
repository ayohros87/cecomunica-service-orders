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

  // ── Sondas de uso (2026-12-09) ──────────────────────────────────────────
  // Cada clic que importa suma 1 en uso_diario.acciones (window.Uso, de
  // firebase-init) y se lee en admin/uso.html, como en el resto del app.
  // Todas empiezan por "plataforma."; `origen` dice desde dónde: base (Base
  // PoC), lote (hoja "Lote guardado"), bandeja (Plataforma PoC) u orden (la
  // hoja de programación). Un botón que abre un diálogo deja DOS sondas: el
  // clic y, si llegó al servidor, la misma con ":ok"; la resta son los
  // diálogos que se cerraron sin hacer nada.
  //   <origen>.pedir                 abrió "Pedir a plataforma"
  //   <origen>.pedir-<tipo>:ok       nació la solicitud (:ya = ya estaba pedida)
  //   lote.sin-pedir                 salió de "Lote guardado" sin pedir
  //   auto.<tipo>  ·  auto.<tipo>:no la baja, la reconexión o la consola nueva
  //                                  la pidieron al guardar · desmarcó la casilla
  //   <origen>.<accion>  ·  …:ok     procesar, verificar, devolver, no_procede, cancelar
  //   <origen>.copiar-tabla · -grupos
  //   bandeja.filtro.<id> · bandeja.abrir · bandeja.buscar · bandeja.desde-correo
  //   orden.hoja                     una orden mostró su hoja de programación
  //   <origen>.programacion          abrió "Programación" (la hoja completa)
  //   <origen>.etiquetas             abrió las etiquetas de entrega
  //   base.como-funciona             vio la tarjeta "cómo funciona" del botón nuevo
  //   ver-consola · consola.copiar-usuario · consola.copiar-clave · consola.generar
  const uso = (slug) => { try { window.Uso?.accion(`plataforma.${slug}`); } catch (_) { /* telemetría: nunca estorba */ } };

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

  // El tipo de solicitud, con su color (Brenda, 2026-12-11: en la lista todo
  // salía en gris y había que leer cada una): crear verde, cambio violeta,
  // desconectar rojo, reconectar azul.
  function tipoHtml(s) {
    return `<span class="pl-tt pl-tt--${P().tonoTipo(s)}">${esc(P().titulo(s))}</span>`;
  }

  function gruposHtml(lista, { faltan = [] } = {}) {
    const f = new Set(faltan.map(P().clave));
    if (!lista.length) return '<span class="pl-nada">Sin grupos</span>';
    return `<span class="pl-grupos">${lista.map(g =>
      `<span class="pl-grupo${f.has(P().clave(g)) ? ' pl-grupo--falta' : ''}">${esc(g)}</span>`).join('')}</span>`;
  }

  // Tabla de radios. `solo`: Set de seriales normalizados (la orden muestra
  // solo los suyos). Los grupos van por fila únicamente si difieren.
  //   sim:false      sin el SIM ni la telefónica (el diálogo de pedir, que es angosto)
  //   completa:true  también el teléfono del SIM y las notas ("Programación")
  function equiposHtml(s, { solo = null, max = 0, sim = true, completa = false } = {}) {
    let eq = s.equipos || [];
    if (solo) eq = eq.filter(e => solo.has(P().serialNorm(e.serial)));
    const total = eq.length;
    if (max && total > max) eq = eq.slice(0, max);
    // Una consola (o varias, al pedirlas): Unit ID, nombre y servidor. Los
    // grupos van en su bloque.
    if (P().paraConsolas(s) || (eq.length && eq.every(e => P().esConsola(e)))) {
      const h = (t) => `<span role="columnheader">${t}</span>`;
      const c = (x, cls = '') => `<span role="cell"${cls ? ` class="${cls}"` : ''}>${x}</span>`;
      return `<div class="pl-tabla-wrap"><div class="pl-tabla" role="table" style="--pl-cols:minmax(90px,1fr) minmax(140px,1.8fr) minmax(130px,1.4fr)">
      <div class="pl-tr pl-th" role="row">${h('Unit ID')}${h('Nombre de la consola')}${h('Servidor')}</div>
      ${eq.map(e => `<div class="pl-tr" role="row">${c(`<b>${esc(e.unit_id) || '—'}</b>`, 'pl-mono')}${c(esc(e.radio_name))}${c(esc(e.ip))}</div>`).join('')}
    </div></div>`;
    }
    // Desconectar o reconectar: plataforma busca por Unit ID y nombre; el SIM
    // va de referencia y los grupos no cuentan. (Un cambio remoto sí lleva
    // la tabla completa: es lo que plataforma tiene que dejar igual.)
    if (!P().deProgramacion(s)) {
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
    const th = (t) => `<span role="columnheader">${t}</span>`;
    const td = (h, cls = '') => `<span role="cell"${cls ? ` class="${cls}"` : ''}>${h}</span>`;
    // Rejilla de <div>, no <table>: dentro de la fila desplegada de una orden
    // los estilos de la tabla de órdenes se meterían en una tabla anidada.
    // Cada columna: [título, ancho de rejilla, mínimo en px, celda].
    const columnas = [
      ['Serial', 'minmax(104px,1.1fr)', 104, e => td(esc(e.serial), 'pl-mono')],
      ['Unit ID', 'minmax(70px,.7fr)', 70, e => td(`<b>${esc(e.unit_id) || '—'}</b>`, 'pl-mono')],
      ['Nombre', 'minmax(90px,1.2fr)', 90, e => td(esc(e.radio_name))],
      ['Modelo', 'minmax(110px,1.4fr)', 110, e => td(esc(e.modelo))],
      ['GPS', '44px', 44, e => td(e.gps ? 'Sí' : 'No')],
      variosServ && ['Servidor', 'minmax(120px,1.3fr)', 120, e => td(esc(e.ip))],
      // El SIM Card y la telefónica de cada radio: quien prepara los SIM lo
      // consulta aquí, y es lo que lleva la etiqueta de entrega.
      // `sim_al_dia`: se asignó después de pedir; sale de la Base PoC (Brenda, 2026-12-18).
      sim && eq.some(e => e.sim) && ['SIM Card', 'minmax(160px,1.5fr)', 160, e => td(e.sim_al_dia
        ? `${esc(e.sim)} <span class="pl-sim-nuevo" title="Se asignó después de pedir: sale de la Base PoC">al día</span>` : esc(e.sim || ''), 'pl-mono')],
      sim && eq.some(e => e.operador) && ['Telefónica', 'minmax(76px,.8fr)', 76, e => td(esc(e.operador || ''))],
      completa && eq.some(e => e.telefono) && ['Teléfono', 'minmax(80px,.8fr)', 80, e => td(esc(e.telefono || ''), 'pl-mono')],
      !iguales && ['Grupos', 'minmax(180px,2.4fr)', 180, e => td(gruposHtml(e.grupos || []))],
      completa && eq.some(e => e.notas) && ['Notas', 'minmax(140px,1.6fr)', 140, e => td(esc(e.notas || ''))],
    ].filter(Boolean);
    const ancho = columnas.reduce((a, c) => a + c[2] + 12, 20);
    // data-pl-fila: lo que busca el filtro de "Programación".
    const pajar = (e) => esc([e.serial, e.unit_id, e.radio_name, e.sim, e.modelo].filter(Boolean).join(' ').toLowerCase());
    return `<div class="pl-tabla-wrap"><div class="pl-tabla" role="table" style="--pl-cols:${columnas.map(c => c[1]).join(' ')};min-width:${Math.max(520, ancho)}px">
      <div class="pl-tr pl-th" role="row">${columnas.map(c => th(c[0])).join('')}</div>
      ${eq.map(e => `<div class="pl-tr" role="row" data-pl-fila="${pajar(e)}">${columnas.map(c => c[3](e)).join('')}</div>`).join('')}
    </div></div>${max && total > max ? `<p class="pl-mas">… y ${total - max} más.</p>` : ''}`;
  }

  function historialHtml(s) {
    const h = Array.isArray(s.historial) ? s.historial : [];
    if (!h.length) return '';
    return `<ol class="pl-historial">${h.map(p => `<li>
      <span class="pl-h-cuando">${esc(fecha(p.at))}</span>
      <span class="pl-h-que"><b>${esc(p.por_nombre || '')}</b> · ${esc(p.accion || '')}${p.nota ? `<span class="pl-h-nota pl-fmt">${P().notaHtml(p.nota)}</span>` : ''}</span>
    </li>`).join('')}</ol>`;
  }

  const ACCION = {
    procesar:   { label: 'Marcar procesada', icono: 'check', cls: 'btn-primary' },
    verificar:  { label: 'Coincide: verificada', icono: 'check-check', cls: 'btn-accent' },
    devolver:   { label: 'No coincide', icono: 'undo-2', cls: 'btn-ghost pl-btn-alerta' },
    no_procede: { label: 'No procede', icono: 'ban', cls: 'btn-ghost' },
    cancelar:   { label: 'Cancelar la solicitud', icono: 'x', cls: 'btn-ghost' },
    // Un cambio en radios que no están en el taller (Brenda, 2026-12-14).
    remoto:     { label: 'Los radios están con el cliente', icono: 'map-pin', cls: 'btn-ghost' },
  };
  // Desconectar, reconectar o un cambio remoto no pasan por el taller:
  // "procesar" es dejarla hecha.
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
    if (P().esRemoto(s)) out.push(`<p class="pl-nota pl-nota--info" data-pl-remoto><b>Cambio remoto:</b> ${(s.equipos || []).length === 1 ? 'el radio está' : 'los radios están'} con el cliente. No pasa por Taller${s.remota?.por_nombre ? ` (lo indicó ${esc(s.remota.por_nombre)})` : ''}.</p>`);
    // Las notas conservan sus renglones, viñetas y negritas (Brenda, 2026-12-18).
    const n = (rotulo, t, cls = '') => `<div class="pl-nota pl-fmt${cls ? ` ${cls}` : ''}"><b class="pl-nota-t">${rotulo}</b>${P().notaHtml(t)}</div>`;
    if (s.nota) out.push(n(s.tipo === 'desconectar' ? 'Motivo de la desconexión' : s.tipo === 'cambio' ? 'Qué hay que cambiar' : 'Nota de quien la pidió', s.nota));
    const consola = P().esDeConsola(s);
    if (s.estado === 'devuelta' && s.diferencias) {
      out.push(n(`No coincide con ${consola ? 'la consola' : 'el radio'}${s.devuelta?.por_nombre ? ` (${esc(s.devuelta.por_nombre)})` : ''}`, P().textoDiferencias(s.diferencias), 'pl-nota--alerta'));
    }
    const c = P().textoCorreccion(s.correccion);
    if (c && ['procesada', 'verificada'].includes(s.estado)) out.push(n(consola ? 'Nota de quien la creó' : 'Corrección de plataforma', c, 'pl-nota--info'));
    if (s.estado === 'no_procede' && s.no_procede_motivo) out.push(n('No procede', s.no_procede_motivo));
    if (s.estado === 'hecha' && s.correccion?.nota) out.push(n('Respuesta de plataforma', s.correccion.nota, 'pl-nota--info'));
    if (s.estado === 'cancelada' && s.cancelada_motivo) out.push(n('Cancelada', s.cancelada_motivo));
    return out.join('');
  }

  // El usuario y la clave de una consola: guardados en la bóveda. Aquí solo
  // va el botón; los valores los trae `verCredencial` y entran por textContent.
  function credencialHtml(s, yo, cfg) {
    if (!P().esDeConsola(s)) return '';
    if (!s.credencial) {
      // Ya hecho el cambio y sin credencial: se dice, en vez de no enseñar nada.
      if (s.tipo !== 'consola_cambio' || !['procesada', 'verificada'].includes(s.estado)) return '';
      return `<div class="pl-bloque pl-cred">
      <div class="pl-bloque-t"><span>Usuario y clave de la consola</span></div>
      <p class="pl-ayuda">${esc(P().SIN_CREDENCIAL)}</p>
    </div>`;
    }
    const quien = `${s.credencial.por_nombre ? `${esc(s.credencial.por_nombre)}, ` : ''}${esc(fecha(s.credencial.at))}`;
    const puede = P().puedeVerCredencial(s, yo, cfg);
    return `<div class="pl-bloque pl-cred" data-pl-cred="${esc(s.id)}">
      <div class="pl-bloque-t"><span>Usuario y clave de la consola</span></div>
      <div data-pl-cred-cuerpo>${puede
        ? `<button type="button" class="btn btn-sm btn-secondary" data-pl-cred-ver data-pl-id="${esc(s.id)}"><i data-lucide="key"></i> Ver usuario y clave</button>
        <p class="pl-ayuda">Guardados en la bóveda (${quien}). No van por correo; cada consulta queda registrada con tu nombre.</p>`
        : `<p class="pl-ayuda">Guardados en la bóveda (${quien}). Los ve quien pidió la consola, quien la creó y administración.</p>`}</div>
    </div>`;
  }

  // Trae el usuario y la clave (una consulta, con su rastro) y los deja a la
  // vista un minuto, cada uno con su botón de copiar.
  const CRED_S = 60;
  async function verCredencial(btn) {
    const caja = btn.closest('[data-pl-cred]');
    const cuerpo = caja?.querySelector('[data-pl-cred-cuerpo]');
    if (!cuerpo) return;
    const antes = cuerpo.innerHTML;
    btn.disabled = true;
    let r;
    try {
      r = await S().llamar('ver_consola', { id: btn.dataset.plId });
    } catch (e) { fallo(e); btn.disabled = false; return; }
    const fila = (k, rotulo) => `<div class="pl-cred-fila"><span class="pl-cred-l">${rotulo}</span><code class="pl-cred-v" data-pl-cred-v="${k}"></code>
      <button type="button" class="btn btn-sm btn-secondary" data-pl-cred-copiar="${k}"><i data-lucide="copy"></i> Copiar</button></div>`;
    cuerpo.innerHTML = `${fila('u', 'Usuario')}${fila('c', 'Clave')}
      <p class="pl-ayuda"><span data-pl-cred-cuenta>Se oculta sola en ${CRED_S} s</span> · <button type="button" class="pl-link" data-pl-cred-ocultar>Ocultar ya</button></p>`;
    // Nunca por innerHTML.
    cuerpo.querySelector('[data-pl-cred-v="u"]').textContent = r.usuario;
    cuerpo.querySelector('[data-pl-cred-v="c"]').textContent = r.clave;
    iconos(cuerpo);
    let quedan = CRED_S;
    let t = null;
    const cerrar = () => { clearInterval(t); if (cuerpo.isConnected) { cuerpo.innerHTML = antes; iconos(cuerpo); } };
    t = setInterval(() => {
      quedan -= 1;
      if (quedan <= 0 || !cuerpo.isConnected) { cerrar(); return; }
      const el = cuerpo.querySelector('[data-pl-cred-cuenta]');
      if (el) el.textContent = `Se oculta sola en ${quedan} s`;
    }, 1000);
    cuerpo.onclick = async (e) => {
      if (e.target.closest('[data-pl-cred-ocultar]')) { cerrar(); cuerpo.onclick = null; return; }
      const cp = e.target.closest('[data-pl-cred-copiar]');
      if (!cp) return;
      const que = cp.dataset.plCredCopiar === 'u' ? 'Usuario' : 'Clave';
      uso(`consola.copiar-${que.toLowerCase()}`);
      try {
        await navigator.clipboard.writeText(cp.dataset.plCredCopiar === 'u' ? r.usuario : r.clave);
        aviso(`${que} ${que === 'Clave' ? 'copiada' : 'copiado'}.`);
      } catch (err) { aviso('El navegador no dejó copiar. Selecciónalo y cópialo a mano.', 'warn'); }
    };
    uso('ver-consola');
  }

  // Los grupos que se le agregan a una consola que ya existe. A una consola
  // se le agregan grupos, no IDs (Alberto, 2026-12-21).
  function agregarHtml(s) {
    const g = P().gruposAgregarDe(s);
    if (!g.length) return '';
    return `<div class="pl-bloque" data-pl-agregar>
      <div class="pl-bloque-t"><span>Grupos que se le agregan a la consola (${g.length})</span>
        <button type="button" class="pl-link" data-pl-copiar="agregar" data-pl-id="${esc(s.id)}"><i data-lucide="copy"></i> Copiar</button></div>
      ${gruposHtml(g)}
    </div>`;
  }

  // Casillas con los grupos del cliente que la consola todavía no tiene.
  function casillasGrupos(cands, marcados = []) {
    if (!cands.length) return '<p class="pl-ayuda">La consola ya tiene todos los grupos del cliente que hay en la Base PoC. Si falta uno, primero hay que crearlo en plataforma con un cambio de radio.</p>';
    const m = new Set(marcados.map(g => P().clave(g)));
    return `<div class="pl-cuales" role="group" aria-label="Grupos que se le agregan">${cands.map(g =>
      `<label class="pl-check"><input type="checkbox" name="plGrupoAg" value="${esc(g)}"${m.has(P().clave(g)) ? ' checked' : ''}> ${esc(g)}</label>`).join('')}</div>`;
  }
  const gruposMarcados = (root) => [...root.querySelectorAll('input[name="plGrupoAg"]:checked')].map(i => i.value);

  // La solicitud completa (bandeja).
  function detalleHtml(s, yo, cfg) {
    const consola = P().esDeConsola(s);
    const taller = P().vaATaller(s);
    const grupos = P().deProgramacion(s) || consola ? P().gruposDe(s) : [];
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
        <div class="pl-bloque-t"><span>${consola ? `Grupos que debe ver la consola (${grupos.length})` : `Grupos (${grupos.length}), los mismos en todos los radios`}</span>
          <button type="button" class="pl-link" data-pl-copiar="grupos" data-pl-id="${esc(s.id)}"><i data-lucide="copy"></i> Copiar</button></div>
        ${gruposHtml(grupos, { faltan })}
      </div>` : ''}
      ${credencialHtml(s, yo, cfg)}
      ${agregarHtml(s)}
      <div class="pl-bloque">
        <div class="pl-bloque-t"><span>${consola ? 'Consola' : P().paraConsolas(s) ? `Consolas (${(s.equipos || []).length})` : `Radios (${(s.equipos || []).length})`}</span>
          <button type="button" class="pl-link" data-pl-copiar="tabla" data-pl-id="${esc(s.id)}"><i data-lucide="copy"></i> Copiar la tabla</button></div>
        ${equiposHtml(s)}
      </div>
      <div class="pl-acciones">${claveHtml(s)}${botonesHtml(s, yo, cfg)}${taller ? `<button type="button" class="btn btn-sm btn-ghost" data-pl-etiquetas data-pl-id="${esc(s.id)}" title="Las etiquetas de entrega de estos radios, listas para imprimir"><i data-lucide="tags"></i> Etiquetas</button>` : ''}</div>
      <details class="pl-hist"><summary>Historial (${(s.historial || []).length})</summary>${historialHtml(s)}</details>
    </div>`;
  }

  // La clave PoC del cliente, donde se trabaja (2026-12-22): quien crea los
  // IDs la copia desde la solicitud y el técnico desde "Programación". Abre el
  // mismo cajón de Base PoC (js/ui/clave-poc.js); `solo-clave-poc` la esconde a
  // quien no está en la lista, y las páginas sin el cajón no la pintan.
  const claveHtml = (s) => (window.ClavePoc && s.cliente_id && P().deProgramacion(s)
    ? `<button type="button" class="btn btn-sm btn-secondary solo-clave-poc" data-pl-clave data-pl-id="${esc(s.id)}" title="La clave con la que los radios de este cliente entran a WalkieFleet"><i data-lucide="key"></i> Clave PoC</button>` : '');

  // ── copiar (para pegar en la plataforma) ────────────────────────────────
  async function copiar(que, s) {
    let txt = '';
    if (que === 'grupos') txt = P().gruposDe(s).join('\n');
    else if (que === 'agregar') txt = P().gruposAgregarDe(s).join('\n');
    else if (P().paraConsolas(s)) {
      txt = ['Unit ID\tNombre\tServidor\tGrupos',
        ...(s.equipos || []).map(e => [e.unit_id, e.radio_name, e.ip, (e.grupos || []).join(', ')].join('\t'))].join('\n');
    } else if (!P().deProgramacion(s)) {
      txt = ['Unit ID\tNombre\tSerial\tModelo\tSIM',
        ...(s.equipos || []).map(e => [e.unit_id, e.radio_name, e.serial, e.modelo, e.sim || ''].join('\t'))].join('\n');
    } else {
      // Las columnas de siempre primero (quien pega en plataforma no pierde
      // el orden); después el SIM, la telefónica, el teléfono y las notas.
      txt = ['Serial\tUnit ID\tNombre\tModelo\tGPS\tServidor\tGrupos\tSIM Card\tTelefónica\tTeléfono\tNotas',
        ...(s.equipos || []).map(e => [e.serial, e.unit_id, e.radio_name, e.modelo, e.gps ? 'Sí' : 'No', e.ip, (e.grupos || []).join(', '),
          e.sim || '', e.operador || '', e.telefono || '', e.notas || ''].join('\t'))].join('\n');
    }
    try {
      await navigator.clipboard.writeText(txt);
      aviso(que === 'grupos' ? 'Grupos copiados.' : 'Tabla copiada.');
    } catch (e) { aviso('No se pudo copiar.', 'bad'); }
  }

  // ── las etiquetas de entrega ────────────────────────────────────────────
  // La plantilla que el taller llenaba a mano copiando de la tabla del correo
  // (Empresa, Serial, Nombre, Telefónica, SIM Card): POC/etiquetas.html la
  // arma sola. `seriales`: solo los radios de una orden.
  function urlEtiquetas(s, seriales = []) {
    const q = new URLSearchParams({ s: s.id });
    if (seriales.length) q.set('seriales', seriales.join(','));
    return `/POC/etiquetas.html?${q}`;
  }
  function etiquetas(s, { seriales = [], origen = 'bandeja' } = {}) {
    uso(`${origen}.etiquetas`);
    window.open(urlEtiquetas(s, seriales), '_blank', 'noopener');
  }

  // ── "Programación": la hoja completa (Brenda, 2026-12-11) ───────────────
  // En la orden queda un renglón con el botón; aquí se abre todo lo que antes
  // viajaba en la tabla del correo: el cliente, cada radio con su Unit ID,
  // nombre, modelo, SIM Card, telefónica y teléfono, los grupos y las notas.
  // `seriales`: los de la orden desde la que se abrió (vacío = todos).
  // Con muchos radios la tabla se recorre con su propio scroll y un filtro.
  async function programacion(s0, { seriales = [], origen = 'orden', ordenId = null } = {}) {
    let s = s0;
    // Las solicitudes anteriores no guardaban telefónica, teléfono ni notas:
    // salen de la Base PoC.
    try { s = await S().completar(s0); } catch (e) { console.warn('[plataforma] completar', e); }
    const solo = seriales.length ? new Set(seriales.map(P().serialNorm)) : null;
    const eq = (s.equipos || []).filter(e => !solo || solo.has(P().serialNorm(e.serial)));
    const deAqui = { ...s, equipos: eq };
    const grupos = P().gruposDe(deAqui);
    const iguales = P().gruposIguales(deAqui);
    const faltan = s.estado === 'devuelta' && s.diferencias ? (s.diferencias.faltan || []) : [];
    const otros = (s.equipos || []).length - eq.length;
    const ref = [
      `Solicitud <b>${esc(s.numero || '')}</b>`,
      s.gestion_id ? `Gestión <b>${esc(s.gestion_id)}</b>` : '',
      s.contrato_id ? `Contrato <b>${esc(s.contrato_id)}</b>` : '',
      P().servidores(deAqui).length ? `Servidor <b>${esc(P().servidores(deAqui).join(' y '))}</b>` : '',
      s.pedida?.por_nombre ? `Pidió ${esc(s.pedida.por_nombre)}, ${esc(fecha(s.pedida.at))}` : '',
    ].filter(Boolean).join(' · ');
    uso(`${origen}.programacion`);
    return Modal.sheet({
      title: 'Programación', icon: 'folder-open', size: 'xl',
      html: `<div class="pl-dlg pl-prog" data-pl-prog="${esc(s.id)}">
        <div class="pl-prog-cab">
          <div class="pl-prog-quien"><span class="pl-prog-k">Cliente</span><b>${esc(s.cliente_nombre || 'Cliente sin nombre')}</b></div>
          ${tipoHtml(deAqui)} ${chip(s)} ${claveHtml(s)}
        </div>
        <p class="pl-ref">${ref}</p>
        ${notasHtml(s)}
        ${iguales && grupos.length ? `<div class="pl-bloque">
          <div class="pl-bloque-t"><span>Grupos (${grupos.length})${eq.length > 1 ? ', los mismos en todos los radios' : ''}</span>
            <button type="button" class="pl-link" data-pl-copiar="grupos" data-pl-id="${esc(s.id)}"><i data-lucide="copy"></i> Copiar</button></div>
          ${gruposHtml(grupos, { faltan })}
        </div>` : ''}
        <div class="pl-bloque">
          <div class="pl-bloque-t"><span>Radios (${eq.length})</span>
            ${eq.length > 8 ? '<input type="search" class="form-input pl-prog-filtro" data-pl-filtro placeholder="Serial, Unit ID, nombre, SIM…" aria-label="Filtrar los radios">' : ''}
            <button type="button" class="pl-link" data-pl-copiar="tabla" data-pl-id="${esc(s.id)}"><i data-lucide="copy"></i> Copiar la tabla</button></div>
          ${equiposHtml(deAqui, { completa: true })}
          <p class="pl-mas" data-pl-filtro-n hidden></p>
        </div>
        ${otros > 0 ? `<p class="pl-mas">La solicitud ${esc(s.numero || '')} trae ${otros} radio${otros === 1 ? '' : 's'} más, que no ${otros === 1 ? 'está' : 'están'} en esta orden.</p>` : ''}
      </div>`,
      buttons: [{ action: 'etiquetas', label: 'Etiquetas', icon: 'tags' }, { action: 'cerrar', label: 'Cerrar', primary: true }],
      onMount: (root) => {
        // Hoja ancha: caben el SIM, la telefónica y las notas sin recortar.
        const caja = root.querySelector('.modal');
        if (caja) caja.style.maxWidth = 'min(1180px, 96vw)';
        cablear(root, { origen, ordenId, buscar: () => deAqui });
        root.addEventListener('input', (e) => {
          if (!e.target.matches('[data-pl-filtro]')) return;
          const t = e.target.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
          let n = 0;
          root.querySelectorAll('[data-pl-fila]').forEach(f => {
            const ve = t.every(x => f.dataset.plFila.includes(x));
            f.hidden = !ve;
            if (ve) n++;
          });
          const pie = root.querySelector('[data-pl-filtro-n]');
          pie.hidden = !t.length;
          pie.textContent = n ? `${n} de ${eq.length} radios.` : 'Ningún radio coincide.';
        });
      },
      onAction: (action) => {
        if (action !== 'etiquetas') return null;
        etiquetas(s, { seriales: solo ? eq.map(e => e.serial) : [], origen });
        return false;   // la hoja sigue abierta
      },
    });
  }

  // ── la barra de formato de una nota (Brenda, 2026-12-18) ─────────────────
  // Párrafos, viñetas, numeración y negrita, como en un correo. Se guarda el
  // texto con sus renglones y marcas sencillas (**negrita**, "- ", "1. "):
  // P().notaHtml lo pinta en el app y en el aviso. Botones de texto, sin
  // iconos nuevos en el vendor a medida.
  function formatear(ta, f) {
    const v = ta.value;
    const a = ta.selectionStart ?? v.length;
    const z = ta.selectionEnd ?? v.length;
    if (f === 'b') {
      const sel = v.slice(a, z) || 'texto';
      ta.setRangeText(`**${sel}**`, a, z, 'end');
      ta.setSelectionRange(a + 2, a + 2 + sel.length);
      return;
    }
    // Viñetas o numeración: a los renglones que toca la selección (o donde
    // está el cursor). Si ya la llevan todos, se la quita.
    const ini = v.lastIndexOf('\n', a - 1) + 1;
    let fin = v.indexOf('\n', z > a && v[z - 1] === '\n' ? z - 1 : z);
    if (fin < 0) fin = v.length;
    const marca = /^(\s*)([-•*]\s+|\d{1,3}[.)]\s+)/;
    const renglones = v.slice(ini, fin).split('\n');
    const llenos = renglones.filter(l => l.trim());
    const ya = llenos.length > 0 && llenos.every(l => (f === 'ul' ? /^\s*[-•*]\s+/ : /^\s*\d{1,3}[.)]\s+/).test(l));
    let k = 0;
    const nuevos = renglones.map(l => {
      if (!l.trim() && renglones.length > 1) return l;
      const limpio = l.replace(marca, '$1');
      if (ya) return limpio;
      k += 1;
      return `${f === 'ul' ? '- ' : `${k}. `}${limpio.trimStart()}`;
    });
    const txt = nuevos.join('\n');
    ta.setRangeText(txt, ini, fin, 'end');
    ta.setSelectionRange(ini + txt.length, ini + txt.length);
  }
  function barraFormato(ta) {
    if (!ta || ta.dataset.plFmt) return;
    ta.dataset.plFmt = '1';
    ta.setAttribute('maxlength', String(P().MAX_NOTA));
    const barra = document.createElement('div');
    barra.className = 'pl-fmt-barra';
    barra.setAttribute('role', 'toolbar');
    barra.setAttribute('aria-label', 'Formato de la nota');
    barra.innerHTML = `<button type="button" class="pl-fmt-btn" data-pl-fmt="b" title="Negrita (Ctrl+B)" aria-label="Negrita"><b>N</b></button>`
      + '<button type="button" class="pl-fmt-btn" data-pl-fmt="ul" title="Viñetas" aria-label="Viñetas">• Viñetas</button>'
      + '<button type="button" class="pl-fmt-btn" data-pl-fmt="ol" title="Numeración" aria-label="Numeración">1. Numeración</button>'
      + '<span class="pl-fmt-ayuda">Enter separa los renglones: así le llega a quien la lee.</span>';
    ta.before(barra);
    // El clic no le quita la selección al texto.
    barra.addEventListener('mousedown', (e) => { if (e.target.closest('[data-pl-fmt]')) e.preventDefault(); });
    barra.addEventListener('click', (e) => {
      const b = e.target.closest('[data-pl-fmt]');
      if (!b) return;
      ta.focus();
      formatear(ta, b.dataset.plFmt);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      uso(`nota.formato-${b.dataset.plFmt}`);
    });
    ta.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'b') { e.preventDefault(); formatear(ta, 'b'); }
    });
  }
  // Pone la barra a todas las notas de un diálogo.
  const conFormato = (root) => root.querySelectorAll('textarea[data-pl-nota]').forEach(barraFormato);

  // ── los diálogos de cada paso ───────────────────────────────────────────
  // Todos devuelven la respuesta del servidor, o null si se cerró sin hacer nada.
  const ocupado = (root, si) => root.querySelectorAll('.modal-footer .btn').forEach(b => { b.disabled = !!si; });
  const cabecera = (s) => `<p class="pl-dlg-cab"><b>${esc(s.numero || '')}</b> · ${esc(s.cliente_nombre || '')} · ${esc(P().titulo(s))}</p>`;

  // Desconectar o reconectar: plataforma confirma que ya lo hizo. No hay
  // taller que verifique: queda hecha y se le avisa a quien la pidió.
  async function hecha(s) {
    const n = (s.equipos || []).length;
    const re = s.tipo === 'reconectar';
    const remoto = P().esRemoto(s);
    const cuales = P().paraConsolas(s)
      ? (n === 1 ? 'la consola' : `las <b>${n}</b> consolas`)
      : (n === 1 ? 'el radio' : `los <b>${n}</b> radios`);
    return Modal.sheet({
      title: 'Marcar como hecha', icon: 'check', size: 'sm',
      html: `<div class="pl-dlg">${cabecera(s)}
        <p class="pl-dlg-txt">${remoto
          ? `Confirmas que ya <b>hiciste el cambio</b> en plataforma en ${cuales}. ${n === 1 ? 'Está' : 'Están'} con el cliente: no pasa por Taller. Quien la pidió recibe el aviso.`
          : `Confirmas que ya <b>${re ? 'reconectaste' : 'desconectaste'}</b> en plataforma ${cuales}. Quien la pidió recibe el aviso.`}</p>
        <label class="form-label" for="plHechaNota">Nota <span class="optional">opcional</span></label>
        <textarea class="form-textarea" id="plHechaNota" data-pl-nota rows="3" maxlength="1500" placeholder="${remoto ? 'Ej.: el cliente debe apagar y encender el radio' : 'Ej.: dos ya estaban desconectados'}"></textarea></div>`,
      buttons: [{ action: 'no', label: 'Todavía no' }, { action: 'ok', label: 'Marcar hecha', icon: 'check', primary: true }],
      onMount: (root) => conFormato(root),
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

  // Una clave para la consola, sin los caracteres que se confunden al leerla
  // (0 O 1 l I): el cliente sí la teclea. La genera el navegador de quien crea
  // la consola; al servidor llega al marcar la solicitud, y allá se cifra.
  const ALFABETO_CLAVE = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  function claveNueva(largo = 12) {
    const tope = 256 - (256 % ALFABETO_CLAVE.length);
    let out = '';
    while (out.length < largo) {
      const b = crypto.getRandomValues(new Uint8Array(largo * 2));
      for (const x of b) { if (x < tope && out.length < largo) out += ALFABETO_CLAVE[x % ALFABETO_CLAVE.length]; }
    }
    return out;
  }

  // Consola: quien la crea deja el usuario y la clave (a la bóveda, no al
  // correo). Obligatorios la primera vez; después, solo si cambiaron.
  async function procesarConsola(s) {
    const c = (s.equipos || [])[0] || {};
    const cambio = s.tipo === 'consola_cambio';
    const primera = !cambio && !s.credencial;
    const sugerido = primera && c.unit_id && !/\s/.test(c.unit_id) ? c.unit_id : '';
    const dif = s.estado === 'devuelta' && s.diferencias
      ? `<div class="pl-nota pl-nota--alerta pl-fmt"><b class="pl-nota-t">Recepción dice que no coincide</b>${P().notaHtml(P().textoDiferencias(s.diferencias))}</div>` : '';
    const campos = `<div class="pl-cred-form">
        <label class="form-label" for="plConUsuario">Usuario de la consola</label>
        <input class="form-input pl-cred-in" id="plConUsuario" maxlength="60" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(sugerido)}" placeholder="Ej.: MEDLEGAL1">
        <label class="form-label" for="plConClave">Clave</label>
        <div class="pl-cred-clave">
          <input class="form-input pl-cred-in" id="plConClave" maxlength="${P().CLAVE_MAX}" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Genérala o escribe la que le pusiste">
          <button type="button" class="btn btn-secondary btn-sm" data-pl-con-generar><i data-lucide="key"></i> Generar</button>
          <button type="button" class="btn btn-secondary btn-sm" data-pl-con-copiar><i data-lucide="copy"></i> Copiar</button>
        </div>
      </div>`;
    return Modal.sheet({
      title: 'Marcar como procesada', icon: 'check', size: 'md',
      html: `<div class="pl-dlg">${cabecera(s)}${dif}
        ${primera ? `<p class="pl-dlg-txt">Crea la consola en plataforma con este usuario y esta clave. Al marcarla quedan guardados en la bóveda: quien la pidió los ve desde la solicitud y <b>no viajan por correo</b>.</p>${campos}`
          : `<p class="pl-dlg-txt">Al marcarla, quien la pidió recibe el aviso y entra a la consola a confirmar que ve los grupos.</p>
        <details class="pl-corr"><summary>${s.credencial ? 'Cambié el usuario o la clave' : 'Quiero dejar el usuario y la clave en la bóveda'}</summary>${campos}
          <p class="pl-ayuda">${s.credencial ? 'Déjalos vacíos si siguen igual. Los anteriores quedan guardados en el historial de la bóveda.' : 'Opcional: quien pidió el cambio los ve desde la solicitud.'}</p></details>`}
        <label class="form-label" for="plProcNota">Nota para quien la pidió <span class="optional">opcional</span></label>
        <textarea class="form-textarea" id="plProcNota" data-pl-nota rows="3" maxlength="1500" placeholder="Ej.: quedó en el servidor gob; ya ve los 4 grupos"></textarea></div>`,
      buttons: [{ action: 'no', label: 'Todavía no' }, { action: 'ok', label: 'Marcar procesada', icon: 'check', primary: true }],
      onMount: (root) => {
        conFormato(root);
        root.addEventListener('click', async (e) => {
          const clave = root.querySelector('#plConClave');
          if (e.target.closest('[data-pl-con-generar]')) { clave.value = claveNueva(); clave.focus(); clave.select(); uso('consola.generar'); return; }
          if (!e.target.closest('[data-pl-con-copiar]')) return;
          if (!clave.value.trim()) { aviso('Primero genera o escribe la clave.', 'warn'); return; }
          try { await navigator.clipboard.writeText(clave.value.trim()); aviso('Clave copiada. Pégala en plataforma.'); }
          catch (err) { aviso('El navegador no dejó copiar. Selecciónala y cópiala a mano.', 'warn'); }
        });
      },
      onAction: async (action, root) => {
        if (action !== 'ok') return null;
        const { errores, credencial } = P().credencial({ usuario: root.querySelector('#plConUsuario').value, clave: root.querySelector('#plConClave').value });
        if (errores.length) { aviso(errores[0], 'warn'); return false; }
        if (primera && !credencial) { aviso('Deja el usuario y la clave de la consola: quedan en la bóveda.', 'warn'); return false; }
        const nota = root.querySelector('#plProcNota')?.value || '';
        ocupado(root, true);
        try {
          const r = await S().llamar('procesar', { id: s.id, ...(credencial ? { credencial } : {}), correccion: { nota } });
          aviso(`${s.numero} procesada. Se le avisó a quien la pidió.`);
          return r;
        } catch (e) { fallo(e); ocupado(root, false); return false; }
      },
    });
  }

  async function procesar(s) {
    if (P().esDeConsola(s)) return procesarConsola(s);
    if (!P().vaATaller(s)) return hecha(s);
    const grupos = P().gruposDe(s);
    const opciones = grupos.map(g => `<option value="${esc(g)}">${esc(g)}</option>`).join('');
    const fila = () => `<div class="pl-ren">
        <select class="form-select" data-pl-ren-de aria-label="Grupo como se pidió"><option value="">Grupo como se pidió…</option>${opciones}</select>
        <span class="pl-ren-f" aria-hidden="true">→</span>
        <input class="form-input" data-pl-ren-a placeholder="Nombre correcto en plataforma" aria-label="Nombre correcto en plataforma" maxlength="60">
      </div>`;
    const dif = s.estado === 'devuelta' && s.diferencias
      ? `<div class="pl-nota pl-nota--alerta pl-fmt"><b class="pl-nota-t">Taller dice que no coincide</b>${P().notaHtml(P().textoDiferencias(s.diferencias))}</div>` : '';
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
          <textarea class="form-textarea" id="plProcNota" data-pl-nota rows="3" maxlength="1500" placeholder="Ej.: quedó en el servidor gob; el GPS se activa mañana"></textarea>
        </details></div>`,
      buttons: [{ action: 'no', label: 'Todavía no' }, { action: 'ok', label: 'Marcar procesada', icon: 'check', primary: true }],
      onMount: (root) => {
        conFormato(root);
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
    // La consola la revisa Recepción entrando a ella, no el taller con un radio.
    const consola = P().esDeConsola(s);
    const donde = consola ? 'la consola' : 'el radio';
    return Modal.sheet({
      title: `No coincide con ${donde}`, icon: 'undo-2', size: 'lg',
      html: `<div class="pl-dlg">${cabecera(s)}
        <p class="pl-dlg-txt">${consola ? 'Di qué encontraste distinto al entrar a la consola. Va directo a quien la creó.' : 'Di qué encontraste distinto, con el radio en mano. Va directo a plataforma, con copia a quien la pidió.'}</p>
        ${grupos.length ? `<label class="form-label">Grupos que <b>faltan</b> en ${donde}</label>
        <div class="pl-checks">${grupos.map(g => `<label class="pl-check"><input type="checkbox" data-pl-falta value="${esc(g)}"> ${esc(g)}</label>`).join('')}</div>` : ''}
        <label class="form-label" for="plDevSobran">Grupos que <b>sobran</b> (están en ${donde} y no en la lista) <span class="optional">separados por coma</span></label>
        <input class="form-input" id="plDevSobran" maxlength="400" placeholder="Ej.: PRUEBA 1, BODEGA VIEJA">
        ${eq.length > 1 ? `<label class="form-label">¿En cuáles radios?</label>
        <div class="pl-cuales">
          <label class="pl-check"><input type="radio" name="plDevCuales" value="todos"${algunos ? '' : ' checked'}> En los ${eq.length}</label>
          <label class="pl-check"><input type="radio" name="plDevCuales" value="algunos"${algunos ? ' checked' : ''}> Solo en algunos</label>
        </div>
        <div class="pl-checks pl-checks--radios" data-pl-radios${algunos ? '' : ' hidden'}>${eq.map(e =>
          `<label class="pl-check"><input type="checkbox" data-pl-serial value="${esc(e.serial)}"${pre.has(P().serialNorm(e.serial)) ? ' checked' : ''}> <span class="pl-mono">${esc(e.serial)}</span> · ${esc(e.unit_id)} · ${esc(e.radio_name)}</label>`).join('')}</div>` : ''}
        <label class="form-label" for="plDevNota">Algo más <span class="optional">${consola ? 'no entra con esa clave, el nombre, el servidor…' : 'selector, GPS, nombre, no entra…'}</span></label>
        <textarea class="form-textarea" id="plDevNota" data-pl-nota rows="3" maxlength="1500"></textarea></div>`,
      buttons: [{ action: 'no', label: 'Cancelar' }, { action: 'ok', label: consola ? 'Devolver a quien la creó' : 'Devolver a plataforma', icon: 'undo-2', danger: true }],
      onMount: (root) => {
        conFormato(root);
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
          aviso(consola ? `${s.numero} devuelta a quien creó la consola.` : `${s.numero} devuelta a plataforma.`);
          return r;
        } catch (e) { fallo(e); ocupado(root, false); return false; }
      },
    });
  }

  async function verificar(s) {
    const n = (s.equipos || []).length;
    const g = P().gruposDe(s).length;
    const si = await Modal.confirm(P().esDeConsola(s) ? {
      title: 'La consola coincide',
      message: `Confirmas que entraste a la consola de <b>${esc(s.numero || '')}</b> (${esc(s.cliente_nombre || '')}) con el usuario y la clave de la solicitud, y que ${g ? `ve ${g === 1 ? 'el grupo' : `los <b>${g}</b> grupos`} de la lista` : 'quedó como se pidió'}.`,
      confirmLabel: 'Sí, coincide',
    } : {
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

  // Un cambio que resultó ser de radios que están con el cliente: no hay
  // radio que comparar en el taller. Si plataforma ya lo hizo, queda hecha.
  async function remoto(s) {
    const n = (s.equipos || []).length;
    const ya = s.estado === 'procesada';
    const si = await Modal.confirm({
      title: n === 1 ? 'El radio está con el cliente' : 'Los radios están con el cliente',
      message: `El cambio de <b>${esc(s.numero || '')}</b> (${esc(s.cliente_nombre || '')}) se hace remoto: Taller no tiene ${n === 1 ? 'el radio' : 'los radios'} para comparar. ${ya
        ? 'Plataforma ya lo hizo, así que la solicitud <b>queda hecha</b> y sale de la lista de Taller.'
        : 'Cuando plataforma la marque hecha, queda cerrada sin pasar por Taller.'}`,
      confirmLabel: ya ? 'Sí, dejarla hecha' : 'Sí, es remoto',
    });
    if (!si) return null;
    try {
      const r = await S().llamar('remoto', { id: s.id });
      aviso(r.estado === 'hecha' ? `${s.numero} hecha: cambio remoto. Taller ya no tiene que verificarla.` : `${s.numero} es un cambio remoto: no pasará por Taller.`);
      return r;
    } catch (e) { fallo(e); return null; }
  }

  function accion(nombre, s, opts) {
    if (nombre === 'remoto') return remoto(s);
    if (nombre === 'procesar') return procesar(s);
    if (nombre === 'devolver') return devolver(s, opts);
    if (nombre === 'verificar') return verificar(s);
    if (nombre === 'no_procede') return noProcede(s);
    if (nombre === 'cancelar') return cancelar(s);
    return Promise.resolve(null);
  }

  // " 2 radios pasaron a inactivo en la Base PoC." — lo que el pedido cambió allá.
  function textoEstado(tipo, r, cosa = ['radio', 'radios']) {
    const n = (r?.estado_cambiado || []).length;
    if (!n) return '';
    const baja = tipo === 'desconectar';
    return ` ${n === 1 ? `1 ${cosa[0]} ${baja ? 'pasó a inactivo' : 'volvió a activo'}` : `${n} ${cosa[1]} ${baja ? 'pasaron a inactivo' : 'volvieron a activo'}`} en la Base PoC.`;
  }

  // ── pedir (desde la Base PoC o al guardar un lote) ──────────────────────
  //   devices: registros de poc_devices ({ id, serial, unit_id, grupos, … })
  // Devuelve { id, numero } o null.
  // Consolas: una solicitud por consola, a quien las crea. Devuelve la última
  // respuesta del servidor (con `numeros`: todas las que nacieron), o null.
  async function pedirConsolas(lista, { tipo = 'consola', origen = 'base' } = {}) {
    const previa = P().armar({ tipo: 'desconectar' }, lista);   // solo para la foto y lo que es del cliente
    const deCliente = previa.errores.find(e => /un solo cliente|ficha cerrada|repetido/.test(e));
    if (deCliente) { aviso(deCliente, 'warn'); return null; }
    const s = previa.doc;
    const n = s.equipos.length;
    const grupos = P().gruposDe(s);
    const AYUDA = {
      consola: 'Quien crea las consolas recibe el aviso. Al marcarla deja el usuario y la clave en la solicitud (no por correo): los ves tú desde ahí, entras a la consola y confirmas que ve los grupos.',
      consola_cambio: 'Quien crea las consolas recibe el aviso. Cuando lo marque, entras a la consola y confirmas que quedó.',
      desconectar: 'Quien crea las consolas recibe el aviso (no plataforma). Cuando la marque hecha, te llega el aviso a ti.',
      reconectar: 'Quien crea las consolas recibe el aviso (no plataforma). Cuando la marque hecha, te llega el aviso a ti.',
    };
    uso(`${origen}.pedir`);
    return Modal.sheet({
      title: 'Pedir a plataforma', icon: 'send', size: 'lg',
      html: `<div class="pl-dlg"><p class="pl-dlg-cab"><b>${esc(s.cliente_nombre || 'Cliente')}</b> · ${n === 1 ? esc(s.equipos[0].radio_name || 'una consola') : `${n} consolas`}</p>
        <div class="pl-tipos" role="radiogroup" aria-label="Qué se pide">
          <label class="pl-tipo"><input type="radio" name="plTipo" value="consola"${tipo === 'consola' ? ' checked' : ''}>
            <span><b>Crear ${n === 1 ? 'la consola' : `las ${n} consolas`}</b><small>Consola nueva: Unit ID, nombre y grupos como están en la Base PoC.</small></span></label>
          <label class="pl-tipo"><input type="radio" name="plTipo" value="consola_cambio"${tipo === 'consola_cambio' ? ' checked' : ''}>
            <span><b>${n === 1 ? 'Agregarle grupos o cambiar algo en la consola' : 'Cambiar algo en consolas que ya existen'}</b><small>${n === 1 ? 'Marca abajo los grupos que debe ver. A una consola se le agregan grupos, no IDs: meter un radio en un grupo se le pide a plataforma.' : 'El nombre, la clave. Para agregarle grupos, marca una consola a la vez.'}</small></span></label>
          <label class="pl-tipo"><input type="radio" name="plTipo" value="desconectar"${tipo === 'desconectar' ? ' checked' : ''}>
            <span><b>Desconectar ${n === 1 ? 'la consola' : `las ${n} consolas`}</b><small>Quitarle el servicio en plataforma.</small></span></label>
          <label class="pl-tipo"><input type="radio" name="plTipo" value="reconectar"${tipo === 'reconectar' ? ' checked' : ''}>
            <span><b>Reconectar ${n === 1 ? 'la consola' : `las ${n} consolas`}</b><small>Devolverle el servicio.</small></span></label>
        </div>
        ${P().gruposIguales(s) && grupos.length ? `<div class="pl-bloque"><div class="pl-bloque-t"><span>Grupos que debe ver (${grupos.length})</span></div>${gruposHtml(grupos)}</div>`
          : (!grupos.length ? '<p class="pl-nota pl-nota--aviso">La consola no tiene grupos en la Base PoC: no va a escuchar a nadie. Si debe verlos, ponlos antes de pedirla.</p>' : '')}
        ${equiposHtml(s, { max: 8, sim: false })}
        ${n === 1 ? `<div data-pl-grupos-ag hidden>
          <label class="form-label">Grupos que se le agregan a la consola</label>
          <div data-pl-grupos-lista><p class="pl-ayuda">Buscando los grupos del cliente…</p></div>
        </div>` : ''}
        <label class="form-label" for="plPedNota">Nota <span class="optional" data-pl-nota-op>opcional</span></label>
        <textarea class="form-textarea" id="plPedNota" data-pl-nota rows="3" maxlength="1500" placeholder="Ej.: se instala el lunes en la PC de garita"></textarea>
        <p class="pl-ayuda" data-pl-ayuda></p></div>`,
      buttons: [{ action: 'no', label: 'Ahora no' }, { action: 'ok', label: 'Pedir a plataforma', icon: 'send', primary: true }],
      onMount: (root) => {
        conFormato(root);
        const pinta = () => {
          const t = root.querySelector('input[name="plTipo"]:checked')?.value || 'consola';
          root.querySelector('[data-pl-nota-op]').textContent = t === 'consola_cambio' ? (n === 1 ? 'si no es agregar grupos, di qué hay que cambiar' : 'di qué hay que cambiar') : t === 'desconectar' ? 'el motivo' : 'opcional';
          root.querySelector('[data-pl-ayuda]').textContent = AYUDA[t];
          const ga = root.querySelector('[data-pl-grupos-ag]');
          if (ga) ga.hidden = t !== 'consola_cambio';
        };
        root.addEventListener('change', (e) => { if (e.target.name === 'plTipo') pinta(); });
        pinta();
        // Los grupos del cliente que la consola todavía no tiene.
        const caja = root.querySelector('[data-pl-grupos-lista]');
        if (caja) S().consolasYGrupos(s.cliente_id).then(({ radios, catalogo }) => {
          if (caja.isConnected) caja.innerHTML = casillasGrupos(P().gruposParaConsola(lista[0], radios, catalogo));
        }).catch((e) => { console.warn('[plataforma] grupos del cliente', e); if (caja.isConnected) caja.innerHTML = '<p class="pl-ayuda">No se pudieron leer los grupos del cliente. Cierra y vuelve a intentar.</p>'; });
      },
      onAction: async (action, root) => {
        if (action !== 'ok') return null;
        const t = root.querySelector('input[name="plTipo"]:checked')?.value || 'consola';
        const nota = root.querySelector('#plPedNota').value;
        const grupos_agregar = t === 'consola_cambio' && n === 1 ? gruposMarcados(root) : [];
        const extra = grupos_agregar.length ? { grupos_agregar } : {};
        // Las consolas van una por solicitud; desconectar o reconectar, todas en una.
        const tandas = P().esDeConsola({ tipo: t }) ? lista.map(d => [d]) : [lista];
        for (const tanda of tandas) {
          const { errores } = P().armar({ tipo: t, nota, ...extra }, tanda);
          if (errores.length) { aviso(errores[0], 'warn'); return false; }
        }
        ocupado(root, true);
        const numeros = [];
        let ultima = null;
        try {
          for (const tanda of tandas) {
            ultima = await S().llamar('pedir', { tipo: t, device_ids: tanda.map(d => d.id), nota, ...extra });
            if (ultima.numero) numeros.push(ultima.numero);
          }
        } catch (e) {
          fallo(e);
          // Lo que sí alcanzó a pedirse ya está pedido: se cierra para no repetirlo.
          if (!numeros.length) { ocupado(root, false); return false; }
        }
        aviso((numeros.length ? `Pedido a plataforma: ${numeros.join(', ')}.`
          : (ultima?.canceladas || []).length ? `No se había atendido lo contrario (${ultima.canceladas.join(', ')}): se canceló y no hay nada que hacer allá.`
          : 'Eso ya estaba pedido a plataforma.') + textoEstado(t, ultima, ['consola', 'consolas']), numeros.length ? 'ok' : 'warn');
        uso(`${origen}.pedir-${t}:${numeros.length ? 'ok' : 'ya'}`);
        if (grupos_agregar.length && numeros.length) uso(`${origen}.pedir-consola-grupos:ok`);
        return { ...(ultima || {}), numeros, tipo: t };
      },
    });
  }

  // `consola`: la consola marcada junto a los radios: se le agregan sus grupos.
  async function pedir(devices, { tipo = 'crear', origen = 'base', consola = null } = {}) {
    const lista = (devices || []).filter(Boolean);
    // Las consolas no son radios: van aparte, a quien las crea.
    const consolas = lista.filter(d => P().esConsola(d)).length;
    // Una consola marcada junto con radios: es agregarle a la consola los
    // grupos de esos radios (Brenda, 2026-12-18; a una consola se le agregan
    // grupos, no IDs). Con dos consolas no se sabe a cuál.
    let consolaMarcada = null;
    if (consolas === 1 && lista.length > 1) {
      consolaMarcada = lista.find(d => P().esConsola(d));
      tipo = 'consola_grupos';
    } else if (consolas && consolas < lista.length) {
      aviso('Marcaste radios y varias consolas a la vez. Para agregarle grupos a una consola, márcala sola junto con los radios.', 'warn');
      return null;
    }
    if (consolas && !consolaMarcada) return pedirConsolas(lista, P().esDeConsola({ tipo }) || P().OPUESTO[tipo] ? { tipo, origen } : { origen });
    if (consolaMarcada) return pedir(lista.filter(d => d !== consolaMarcada), { tipo, origen, consola: consolaMarcada });
    // Fichas cerradas (el radio volvió en una devolución): de ellas solo se
    // pide la desconexión, sin reabrirlas (Brenda, 2026-12-18).
    const cerradas = lista.filter(d => d.deleted === true).length;
    if (cerradas) tipo = 'desconectar';
    const previa = P().armar({ tipo: cerradas ? 'desconectar' : 'crear' }, lista);
    const deCliente = previa.errores.find(e => /un solo cliente|al menos un radio|hasta \d+ radios|ficha cerrada|repetido/.test(e));
    if (deCliente) { aviso(deCliente, 'warn'); return null; }
    const s = previa.doc;
    const n = s.equipos.length;
    const sinId = s.equipos.filter(e => !e.unit_id).length;
    // Pedir la desconexión deja inactivos en la Base PoC los que seguían
    // activos (y reconectar, activos los inactivos): ya no hay que darlos de
    // baja a mano antes (Brenda, 2026-12-11).
    const nBaja = P().cambianDeEstado('desconectar', lista).length;
    const nAlta = P().cambianDeEstado('reconectar', lista).length;
    const AYUDA = {
      desconectar: `Plataforma recibe el aviso con los radios. ${nBaja ? `${nBaja === 1 ? (n === 1 ? 'El radio pasa' : 'El que sigue activo pasa') : (nBaja === n ? `Los ${n} pasan` : `Los ${nBaja} que siguen activos pasan`)} a inactivo en la Base PoC, con la fecha y el motivo.` : cerradas ? `La ficha${cerradas === 1 ? '' : 's'} cerrada${cerradas === 1 ? '' : 's'} no se reabre${cerradas === 1 ? '' : 'n'}.` : 'En la Base PoC ya están inactivos.'} Cuando la marque hecha, te llega el aviso a ti.`,
      // Agregar grupos a una consola que ya existe: a quien crea las consolas (Brenda, 2026-12-18).
      consola_grupos: 'No va a plataforma: le llega a quien crea las consolas, con los grupos marcados. Cuando la marque procesada, los grupos quedan en la ficha de la consola en la Base PoC; tú entras a la consola y confirmas que los ve.',
      reconectar: `Plataforma recibe el aviso con los radios. ${nAlta ? `${nAlta === 1 ? (n === 1 ? 'El radio vuelve' : 'El que está inactivo vuelve') : (nAlta === n ? `Los ${n} vuelven` : `Los ${nAlta} inactivos vuelven`)} a activo en la Base PoC.` : 'En la Base PoC ya están activos.'} Cuando la marque hecha, te llega el aviso a ti.`,
    };
    uso(`${origen}.pedir`);
    return Modal.sheet({
      title: 'Pedir a plataforma', icon: 'send', size: 'lg',
      html: `<div class="pl-dlg"><p class="pl-dlg-cab"><b>${esc(s.cliente_nombre || 'Cliente')}</b> · ${esc(P().resumen(s))}</p>
        <div class="pl-tipos" role="radiogroup" aria-label="Qué se pide">
          <label class="pl-tipo"><input type="radio" name="plTipo" value="crear"${tipo === 'crear' ? ' checked' : ''}${cerradas ? ' disabled' : ''}>
            <span><b>Crear ${n === 1 ? 'el ID' : `los ${n} IDs`}</b><small>Radios nuevos: Unit ID, nombre y grupos como están en la Base PoC.</small></span></label>
          <label class="pl-tipo"><input type="radio" name="plTipo" value="cambio"${tipo === 'cambio' ? ' checked' : ''}${cerradas ? ' disabled' : ''}>
            <span><b>Cambiar algo en ${n === 1 ? 'un radio que ya existe' : 'radios que ya existen'}</b><small>Grupos, selector, GPS, nombre. Primero deja la Base PoC como debe quedar.</small></span></label>
          <label class="pl-tipo"><input type="radio" name="plTipo" value="desconectar"${tipo === 'desconectar' ? ' checked' : ''}>
            <span><b>Desconectar ${n === 1 ? 'el radio' : `los ${n} radios`}</b><small>Quitarle el servicio en plataforma. En la Base PoC ${n === 1 ? 'queda inactivo' : 'quedan inactivos'}, igual que con "Dar de baja".</small></span></label>
          <label class="pl-tipo"><input type="radio" name="plTipo" value="reconectar"${tipo === 'reconectar' ? ' checked' : ''}${cerradas ? ' disabled' : ''}>
            <span><b>Reconectar ${n === 1 ? 'el radio' : `los ${n} radios`}</b><small>Devolverle el servicio. En la Base PoC ${n === 1 ? 'vuelve' : 'vuelven'} a activo.</small></span></label>
          <label class="pl-tipo"><input type="radio" name="plTipo" value="consola_grupos"${tipo === 'consola_grupos' ? ' checked' : ''}${cerradas ? ' disabled' : ''}>
            <span><b>Agregar grupos a una consola</b><small>Que la consola de despacho del cliente vea ${n === 1 ? 'el grupo de este radio' : 'los grupos de estos radios'}. Le llega a quien crea las consolas, no a plataforma. Meter un radio en un grupo es "Cambiar algo".</small></span></label>
        </div>
        <div data-pl-consola hidden>
          <label class="form-label" for="plPedConsola">¿A qué consola?</label>
          <select class="form-select" id="plPedConsola" disabled><option value="">Buscando las consolas del cliente…</option></select>
          <p class="pl-ayuda" data-pl-consola-nota hidden></p>
          <label class="form-label">Grupos que se le agregan</label>
          <div data-pl-grupos-lista><p class="pl-ayuda">Elige la consola.</p></div>
        </div>
        ${cerradas ? `<p class="pl-nota pl-nota--aviso" data-pl-cerradas>${cerradas === n ? (n === 1 ? 'La ficha está cerrada' : `Las ${n} fichas están cerradas`) : `${cerradas} de los ${n} radios tienen la ficha cerrada`} en la Base PoC (el radio volvió): de una ficha cerrada solo se pide la desconexión, y no hace falta reabrirla.</p>` : ''}
        <div data-pl-solo-radios>
        ${P().gruposIguales(s) && P().gruposDe(s).length ? `<div class="pl-bloque"><div class="pl-bloque-t"><span>Grupos (${P().gruposDe(s).length})</span></div>${gruposHtml(P().gruposDe(s))}</div>` : ''}
        ${equiposHtml(s, { max: 8, sim: false })}
        </div>
        <div data-pl-donde hidden>
          <label class="form-label">¿Dónde ${n === 1 ? 'está el radio' : 'están los radios'}?</label>
          <div class="pl-cuales" role="radiogroup" aria-label="Dónde están los radios">
            <label class="pl-check"><input type="radio" name="plDonde" value="taller"> En bodega o taller</label>
            <label class="pl-check"><input type="radio" name="plDonde" value="cliente"> Con el cliente (cambio remoto)</label>
          </div>
        </div>
        <div data-pl-baja hidden>
          <label class="form-label" for="plPedMotivo">Motivo de la baja</label>
          <select class="form-select" id="plPedMotivo">${P().MOTIVOS_BAJA.map(m => `<option value="${esc(m.v)}"${cerradas && m.v === 'devolucion' ? ' selected' : ''}>${esc(m.t)}</option>`).join('')}</select>
        </div>
        ${sinId ? `<p class="pl-nota pl-nota--alerta" data-pl-sin-id>${sinId === 1 ? 'Un radio no tiene' : `${sinId} radios no tienen`} Unit ID en la Base PoC: para crear IDs hay que ponerlo primero.</p>` : ''}
        <label class="form-label" for="plPedNota"><span data-pl-nota-label>Nota para plataforma</span> <span class="optional" data-pl-nota-op>opcional</span></label>
        <textarea class="form-textarea" id="plPedNota" data-pl-nota rows="4" maxlength="1500" placeholder="Ej.: se entrega el miércoles; reemplaza al radio 24220A2188, que se desactiva al entregar"></textarea>
        <p class="pl-ayuda" data-pl-ayuda>Plataforma recibe el aviso con esta tabla. Cuando la marque procesada, Taller la ve en la orden y confirma, con el radio en mano, que coincide.</p></div>`,
      buttons: [{ action: 'no', label: 'Ahora no' }, { action: 'ok', label: 'Pedir a plataforma', icon: 'send', primary: true }],
      onMount: (root) => {
        conFormato(root);
        const pinta = () => {
          const t = root.querySelector('input[name="plTipo"]:checked')?.value;
          const op = root.querySelector('[data-pl-nota-op]');
          op.textContent = t === 'cambio' ? 'di qué hay que cambiar' : t === 'desconectar' ? 'el detalle, si hace falta' : 'opcional';
          root.querySelector('[data-pl-baja]').hidden = t !== 'desconectar';
          // Un cambio puede ser de radios que ya están con el cliente: se
          // hace remoto y no espera la verificación del taller.
          root.querySelector('[data-pl-donde]').hidden = t !== 'cambio';
          root.querySelector('[data-pl-consola]').hidden = t !== 'consola_grupos';
          root.querySelector('[data-pl-nota-label]').textContent = t === 'consola_grupos' ? 'Nota para quien crea las consolas' : 'Nota para plataforma';
          // La tabla de radios no viaja en esta solicitud: solo los grupos.
          root.querySelectorAll('[data-pl-solo-radios]').forEach(x => { x.hidden = t === 'consola_grupos'; });
          const remoto = t === 'cambio' && root.querySelector('input[name="plDonde"]:checked')?.value === 'cliente';
          const ay = root.querySelector('[data-pl-ayuda]');
          if (ay) ay.textContent = AYUDA[t]
            || (remoto ? 'Plataforma recibe el aviso con esta tabla. Como el cambio es remoto, no pasa por Taller: cuando plataforma la marque hecha, te llega el aviso a ti.'
              : 'Plataforma recibe el aviso con esta tabla. Cuando la marque procesada, Taller la ve en la orden y confirma, con el radio en mano, que coincide.');
          const al = root.querySelector('[data-pl-sin-id]');
          if (al) al.hidden = t !== 'crear';
        };
        root.addEventListener('change', (e) => { if (e.target.name === 'plTipo' || e.target.name === 'plDonde') pinta(); });
        pinta();
        // Las consolas del cliente y sus grupos, para "Agregar grupos a una consola".
        const sel = root.querySelector('#plPedConsola');
        const notaC = root.querySelector('[data-pl-consola-nota]');
        const caja = root.querySelector('[data-pl-grupos-lista]');
        // De entrada, marcados los grupos de los radios que la consola no tiene.
        const deLosRadios = P().gruposDe(s);
        let datos = null;
        const pintaGrupos = () => {
          const c = datos && datos.todas.find(x => x.id === sel.value);
          caja.innerHTML = c ? casillasGrupos(P().gruposParaConsola(c, datos.radios, datos.catalogo), deLosRadios) : '<p class="pl-ayuda">Elige la consola.</p>';
        };
        sel.addEventListener('change', pintaGrupos);
        S().consolasYGrupos(s.cliente_id).then(({ consolas: lst, radios, catalogo }) => {
          if (!sel.isConnected) return;
          const todas = consola && !lst.some(c => c.id === consola.id) ? [consola, ...lst] : lst;
          datos = { todas, radios, catalogo };
          if (!todas.length) {
            sel.innerHTML = '<option value="">Este cliente no tiene consola en la Base PoC</option>';
            notaC.hidden = false;
            notaC.textContent = 'Si la consola existe en plataforma pero no en la Base PoC, dala de alta con "Nueva consola" y vuelve a pedir.';
            return;
          }
          sel.innerHTML = (todas.length > 1 && !consola ? '<option value="">Elige la consola…</option>' : '')
            + todas.map(c => `<option value="${esc(c.id)}"${consola && c.id === consola.id ? ' selected' : ''}>${esc(c.radio_name || c.unit_id || 'Consola')}${c.unit_id ? ` · ${esc(c.unit_id)}` : ''}${c.ip ? ` · ${esc(c.ip)}` : ''}</option>`).join('');
          sel.disabled = false;
          pintaGrupos();
        }).catch((e) => {
          console.warn('[plataforma] consolas del cliente', e);
          if (sel.isConnected) sel.innerHTML = '<option value="">No se pudieron leer las consolas. Cierra y vuelve a intentar.</option>';
        });
      },
      onAction: async (action, root) => {
        if (action !== 'ok') return null;
        const t = root.querySelector('input[name="plTipo"]:checked')?.value || 'crear';
        const escrito = root.querySelector('#plPedNota').value;
        if (t === 'consola_grupos') {
          const cid = root.querySelector('#plPedConsola').value;
          if (!cid) { aviso('Elige a qué consola se le agregan los grupos.', 'warn'); return false; }
          const grupos_agregar = gruposMarcados(root);
          if (!grupos_agregar.length) { aviso('Marca los grupos que se le agregan a la consola.', 'warn'); return false; }
          ocupado(root, true);
          try {
            const r = await S().llamar('pedir', { tipo: 'consola_cambio', device_ids: [cid], grupos_agregar, nota: escrito });
            aviso(`Pedido a quien crea las consolas: ${r.numero}.`);
            uso(`${origen}.pedir-consola-grupos:ok`);
            return { ...r, tipo: 'consola_cambio' };
          } catch (e) { fallo(e); ocupado(root, false); return false; }
        }
        // La desconexión lleva el motivo de la baja, como "Dar de baja": es
        // el sello que queda en la ficha y lo que lee plataforma.
        const baja = t === 'desconectar' ? P().baja({ motivo: root.querySelector('#plPedMotivo').value, detalle: escrito }) : null;
        const nota = baja ? [P().motivoBaja(baja.motivo), escrito.trim()].filter(Boolean).join(' — ') : escrito;
        const { errores } = P().armar({ tipo: t, nota }, lista);
        if (errores.length) { aviso(errores[0], 'warn'); return false; }
        // Un cambio: ¿los radios están aquí (Taller verifica) o con el cliente (remoto)?
        const donde = t === 'cambio' ? (root.querySelector('input[name="plDonde"]:checked')?.value || '') : '';
        if (t === 'cambio' && !donde) { aviso(`Di dónde ${n === 1 ? 'está el radio' : 'están los radios'}: en bodega o taller, o con el cliente.`, 'warn'); return false; }
        const remoto = donde === 'cliente';
        ocupado(root, true);
        try {
          const r = await S().llamar('pedir', { tipo: t, device_ids: lista.map(d => d.id), nota, ...(baja ? { baja } : {}), ...(remoto ? { remoto: true } : {}) });
          aviso((r.numero ? `Pedido a plataforma: ${r.numero}.`
            : (r.canceladas || []).length ? `Plataforma no había atendido lo contrario (${r.canceladas.join(', ')}): se canceló y no hay nada que hacer allá.`
            : `Eso ya estaba pedido a plataforma${(r.ya || []).length ? ` (${r.ya.join(', ')})` : ''}.`) + textoEstado(t, r)
            // Otra gestión sobre radios que ya tenían una pendiente: pasa, y la nota lo dice.
            + ((r.otras || []).length ? ` También ${r.otras.length === 1 ? 'sigue pendiente' : 'siguen pendientes'} ${r.otras.join(', ')}: quedó dicho en la nota.` : ''), r.numero ? 'ok' : 'warn');
          uso(`${origen}.pedir-${t}:${r.numero ? 'ok' : 'ya'}`);
          if (remoto && r.numero) uso(`${origen}.pedir-remoto`);
          return { ...r, tipo: t, baja, remoto };
        } catch (e) { fallo(e); ocupado(root, false); return false; }
      },
    });
  }

  // ── cableado ────────────────────────────────────────────────────────────
  // Delegación de los botones data-pl-accion / data-pl-copiar dentro de root.
  //   buscar(id)      → la solicitud (o una promesa)
  //   alCambiar(r, s) → se llamó al servidor con éxito
  //   seriales(btn)   → radios desde los que se abrió "No coincide" (opcional)
  //   origen          → 'bandeja' | 'orden': desde dónde se pulsa (sondas de uso)
  function cablear(root, { buscar, alCambiar, seriales, ordenId = null, origen = 'bandeja' } = {}) {
    if (!root || root.dataset.plCableado) return;
    root.dataset.plCableado = '1';
    root.addEventListener('click', async (e) => {
      const cv = e.target.closest('[data-pl-cred-ver]');
      if (cv && root.contains(cv) && !cv.disabled) { verCredencial(cv); return; }
      const ck = e.target.closest('[data-pl-clave]');
      if (ck && root.contains(ck)) {
        const s = await buscar(ck.dataset.plId);
        if (s) { uso(`${origen}.clave`); ClavePoc.abrir({ clienteId: s.cliente_id, clienteNombre: s.cliente_nombre || '', ordenId }); }
        return;
      }
      const cp = e.target.closest('[data-pl-copiar]');
      if (cp && root.contains(cp)) {
        const s = await buscar(cp.dataset.plId);
        if (s) { copiar(cp.dataset.plCopiar, s); uso(`${origen}.copiar-${cp.dataset.plCopiar}`); }
        return;
      }
      const pg = e.target.closest('[data-pl-programacion], [data-pl-etiquetas]');
      if (pg && root.contains(pg)) {
        const s = await buscar(pg.dataset.plId);
        if (!s) { aviso('Esa solicitud ya no está. Recarga la lista.', 'warn'); return; }
        const de = { seriales: seriales ? seriales(pg) : [], origen, ordenId };
        if (pg.hasAttribute('data-pl-etiquetas')) etiquetas(s, de);
        else programacion(s, de);
        return;
      }
      const b = e.target.closest('[data-pl-accion]');
      if (!b || !root.contains(b) || b.disabled) return;
      const s = await buscar(b.dataset.plId);
      if (!s) { aviso('Esa solicitud ya no está. Recarga la lista.', 'warn'); return; }
      b.disabled = true;
      uso(`${origen}.${b.dataset.plAccion}`);
      try {
        const r = await accion(b.dataset.plAccion, s, { seriales: seriales ? seriales(b) : [] });
        if (r) uso(`${origen}.${b.dataset.plAccion}:ok`);
        if (r && alCambiar) await alCambiar(r, s);
      } finally { b.disabled = false; }
    });
  }

  return { chip, tipoHtml, gruposHtml, equiposHtml, historialHtml, botonesHtml, notasHtml, detalleHtml, credencialHtml, fecha, hace, accion, pedir, pedirConsolas, copiar,
    programacion, etiquetas, urlEtiquetas, cablear, iconos, esc, uso };
})();

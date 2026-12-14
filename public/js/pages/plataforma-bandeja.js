// @ts-nocheck
// Plataforma PoC — la bandeja de solicitudes a plataforma (2026-12-07).
//
// Una lista para los tres que intervienen:
//   · quien atiende la plataforma ve lo que tiene por procesar (y lo que el
//     taller le devolvió porque no coincide);
//   · el taller ve lo que ya se procesó y falta verificar con el radio en mano;
//   · Recepción le da seguimiento a lo que pidió, sin escribirle a nadie;
//   · las consolas (fase 3) las atiende quien las crea y las verifica Recepción.
// Se pide desde la Base PoC (botón "Pedir a plataforma"). Reglas en
// domain/solicitudPlataforma.js; cada paso lo hace el servidor.
(() => {
  const $ = (id) => document.getElementById(id);
  const P = () => window.SolicitudPlataforma;
  const S = () => window.PlataformaService;
  const U = () => window.PlataformaUI;
  const esc = (v) => U().esc(v);

  let yo = null;
  let cfg = {};
  let todas = [];
  let filtro = 'mias';
  let abierta = null;     // id de la tarjeta desplegada
  let busca = '';

  const FILTROS = [
    { id: 'plataforma', label: 'En plataforma', tono: 'aviso', title: 'Pendientes de procesar, y las que se devolvieron porque no coinciden' },
    { id: 'taller', label: 'Por verificar', tono: 'info', title: 'Procesadas: falta que el taller las programe y verifique (las consolas las verifica Recepción)' },
    { id: 'cerradas', label: 'Cerradas', tono: 'neutro', title: 'Las últimas verificadas, hechas, canceladas o que no procedían' },
  ];

  function deFiltro(id) {
    if (id === 'mias') return todas.filter(s => P().meToca(s, yo, cfg));
    if (id === 'plataforma') return todas.filter(s => P().DE_PLATAFORMA.includes(s.estado));
    if (id === 'taller') return todas.filter(s => s.estado === 'procesada');
    return todas.filter(s => !P().ABIERTAS.includes(s.estado));
  }
  const coincide = (s) => {
    if (!busca) return true;
    const pajar = [s.numero, s.cliente_nombre, s.gestion_id, s.contrato_id,
      ...(s.equipos || []).flatMap(e => [e.serial, e.unit_id, e.radio_name])].join(' ').toLowerCase();
    return busca.split(/\s+/).every(t => pajar.includes(t));
  };
  // Lo abierto: lo que más lleva esperando, arriba. Lo cerrado: lo último, arriba.
  function visibles() {
    const lista = (busca ? todas : deFiltro(filtro)).filter(coincide);
    const ms = S().ms;
    if (!busca && filtro !== 'cerradas') return [...lista].sort((a, b) => ms(a.esperando_desde) - ms(b.esperando_desde));
    return [...lista].sort((a, b) => ms(b.updated_at) - ms(a.updated_at));
  }

  // Cuánto lleva esperando: ámbar desde un día, rojo desde tres.
  function esperaHtml(s) {
    const t = P().esperaA(s);
    if (!t) {
      // Una hecha la cerró quien dio el último paso: plataforma al marcarla,
      // o quien indicó después que el cambio era remoto.
      const ult = (a, b) => (!a ? b : !b ? a : (S().ms(b.at) > S().ms(a.at) ? b : a));
      const c = s.verificada || s.cerrada || (s.estado === 'hecha' ? ult(s.procesada, s.remota) : null);
      return c ? `<span class="pl-card-espera">${esc(c.por_nombre || '')} · ${esc(U().fecha(c.at))}</span>` : '';
    }
    const h = (Date.now() - S().ms(s.esperando_desde)) / 3600000;
    const cls = h >= 72 ? ' es-muy-tarde' : h >= 24 ? ' es-tarde' : '';
    return `<span class="pl-card-espera${cls}">${esc(t)} · ${esc(U().hace(s.esperando_desde))}</span>`;
  }

  function tarjeta(s) {
    const open = abierta === s.id;
    const mia = P().meToca(s, yo, cfg);
    return `<article class="pl-card${open ? ' is-open' : ''}${mia ? ' is-mia' : ''}" data-pl-card="${esc(s.id)}">
      <button type="button" class="pl-card-h" data-pl-abrir="${esc(s.id)}" aria-expanded="${open ? 'true' : 'false'}">
        <span class="pl-card-num">${esc(s.numero || '')}</span>
        <span class="pl-card-main">
          <b>${esc(s.cliente_nombre || 'Cliente sin nombre')}</b>
          <span class="pl-card-sub">${U().tipoHtml(s)} ${esc(P().resumen(s))}${s.gestion_id ? ` · ${esc(s.gestion_id)}` : ''}</span>
          ${esperaHtml(s)}
        </span>
        ${(Number(s.vueltas) || 0) > 0 && P().ABIERTAS.includes(s.estado) ? `<span class="bj-chip bj-chip--neutro" title="Veces que se devolvió porque no coincidía">${s.vueltas === 1 ? '1 vuelta' : `${s.vueltas} vueltas`}</span>` : ''}
        ${U().chip(s)}
        <span class="pl-card-chev" aria-hidden="true"><i data-lucide="chevron-down"></i></span>
      </button>
      ${open ? `<div class="pl-card-b">${U().detalleHtml(s, yo, cfg)}</div>` : ''}
    </article>`;
  }

  const VACIO = {
    mias: 'No tienes nada pendiente aquí.',
    plataforma: 'Plataforma no tiene nada pendiente.',
    taller: 'Nada espera verificación.',
    cerradas: 'Todavía no hay solicitudes cerradas.',
  };

  function pintarFiltros() {
    const items = [{ id: 'mias', label: 'Me tocan', n: deFiltro('mias').length, all: true, active: !busca && filtro === 'mias' },
      ...FILTROS.map(f => ({ id: f.id, label: f.label, title: f.title, tono: f.tono, active: !busca && filtro === f.id,
        n: f.id === 'cerradas' ? null : deFiltro(f.id).length }))];
    $('plFiltros').innerHTML = items.map(Bandeja.filtro).join('');
  }

  function pintarAviso() {
    const el = $('plAviso');
    if (P().responsables(cfg).length) { el.hidden = true; return; }
    el.hidden = false;
    el.innerHTML = `<span>Falta decir <b>quién atiende la plataforma</b>: mientras tanto las solicitudes le llegan a administración.${yo.rol === 'administrador' ? '' : ' Lo fija administración.'}</span>
      ${yo.rol === 'administrador' ? '<a class="btn btn-ghost btn-sm" href="/admin/config.html">Configurar</a>' : ''}`;
  }

  function pintar() {
    pintarFiltros();
    pintarAviso();
    const lista = visibles();
    const cont = $('plLista');
    if (!lista.length) {
      const pedir = P().puedePedir(yo) && !busca && filtro !== 'cerradas'
        ? ' Para pedir algo, marca los radios en la <a href="index.html">Base PoC</a> y usa "Pedir a plataforma".' : '';
      cont.innerHTML = `<div class="pl-vacio">${busca ? 'Ninguna solicitud coincide con la búsqueda.' : VACIO[filtro]}${pedir}</div>`;
      return;
    }
    cont.innerHTML = lista.map(tarjeta).join('');
    U().iconos(cont);
  }

  async function cargar() {
    todas = await S().lista();
    pintar();
  }

  document.addEventListener('DOMContentLoaded', () => {
    $('plFiltros').addEventListener('click', (e) => {
      const b = e.target.closest('[data-f]');
      if (!b) return;
      filtro = b.dataset.f; busca = ''; $('plBuscar').value = ''; abierta = null; pintar();
      U().uso(`bandeja.filtro.${filtro}`);
    });
    $('plBuscar').addEventListener('input', (e) => {
      const antes = busca;
      busca = e.target.value.trim().toLowerCase(); abierta = null; pintar();
      if (!antes && busca) U().uso('bandeja.buscar');   // una vez por búsqueda, no por tecla
    });
    $('plLista').addEventListener('click', (e) => {
      const b = e.target.closest('[data-pl-abrir]');
      if (!b) return;
      abierta = abierta === b.dataset.plAbrir ? null : b.dataset.plAbrir;
      pintar();
      if (abierta) U().uso('bandeja.abrir');
    });
    U().cablear($('plLista'), {
      buscar: (id) => todas.find(s => s.id === id) || null,
      // El contador del menú también cambia (services/tocaService.js).
      alCambiar: async () => { await cargar(); window.Layout?.toca?.().then(T => T && T.refrescar()).catch(() => {}); },
    });

    firebase.auth().onAuthStateChanged(async (user) => {
      if (!user) { window.location.href = '../login.html'; return; }
      try {
        const p = await Sesion.miPerfil(user);
        window.userRole = p.rol || '';
        if (!MODULOS.exigir(window.userRole, 'plataforma')) return;
        yo = { uid: user.uid, rol: p.rol, nombre: p.nombre || user.displayName || '', email: user.email || '' };
        cfg = await S().config();
        await cargar();
        const q = new URLSearchParams(location.search);
        // Sin nada que me toque, mejor mostrar lo que hay en curso.
        if (!deFiltro('mias').length) {
          const con = FILTROS.find(f => f.id !== 'cerradas' && deFiltro(f.id).length);
          filtro = con ? con.id : 'plataforma';
        }
        // El enlace del correo: la solicitud abierta, en el filtro de su paso.
        const id = q.get('s');
        let s = id && todas.find(x => x.id === id);
        if (id && !s) { s = await S().get(id).catch(() => null); if (s) todas.push(s); }
        if (s) {
          filtro = P().meToca(s, yo, cfg) ? 'mias' : P().DE_PLATAFORMA.includes(s.estado) ? 'plataforma' : s.estado === 'procesada' ? 'taller' : 'cerradas';
          abierta = s.id;
          U().uso('bandeja.desde-correo');
        }
        pintar();
        if (s) document.querySelector(`[data-pl-card="${CSS.escape(s.id)}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
      } catch (e) {
        console.error('[plataforma] arranque:', e);
        $('plLista').innerHTML = '<div class="pl-vacio">No se pudo cargar. Revisa la conexión y recarga.</div>';
      }
    });
  });
})();

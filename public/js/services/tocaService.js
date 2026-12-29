// @ts-nocheck
// Lo que le toca a quien entró, en Caja menuda, en Solicitudes de pago
// (2026-12-03) y en Compras (2026-12-04). Antes la única señal era el correo: el contador del menú solo
// salía estando ya dentro de Caja menuda, y el inicio no decía nada.
//
// Un solo conteo para los dos sitios donde se ve:
//   · el contador del menú lateral, en TODAS las páginas (lo pide layout.js,
//     que carga este archivo solo si el rol tiene "caja" o "pagos");
//   · las tarjetas del inicio (señales PAG y CAJ de home-signals.js).
//
// Qué cuenta — las mismas funciones del dominio que usan las pantallas:
//   pagos  SolicitudesPago.meToca: lo que espera mi revisión o mi aprobación;
//          y para contabilidad (o quien la preparó), los borradores, las que
//          hay que llevar al Vo.Bo. y las que están por pagar.
//   caja   lo que espera mi aprobación (CajaMenuda.esAprobador) y, para
//          contabilidad, lo que hay que pagar o entregar, pedirle solicitud
//          de pago (ACH) o cerrar. Administración también custodia el fondo,
//          pero pagar es trabajo de contabilidad: a ella no se le suma.
//   compras Compras.meToca: las órdenes que esperan mi aprobación, y las
//          mías que siguen en borrador o ya aprobadas sin mandar al proveedor.
//
//   plataforma SolicitudPlataforma.meToca: a quien atiende la plataforma PoC,
//          lo pendiente y lo que el taller devolvió; al taller, lo procesado
//          que falta verificar con el radio en mano (2026-12-07).
//
// Caché de 5 minutos por pestaña (sessionStorage): navegar entre páginas no
// vuelve a consultar. Las dos pantallas llaman refrescar() cuando algo cambia,
// y el inicio siempre cuenta de nuevo (es donde se mira qué hay pendiente: lo
// que otra persona acaba de enviar tiene que salir al entrar).
window.TocaService = (() => {
  const TTL_MS = 5 * 60 * 1000;
  const clave = (uid) => `ccToca:v4:${uid}`;
  const db = () => firebase.firestore();

  const _cargas = {};
  const _script = (src) => (_cargas[src] = _cargas[src] || new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.onload = res; s.onerror = () => { delete _cargas[src]; rej(new Error('No cargó ' + src)); };
    document.head.appendChild(s);
  }));
  // En las páginas de caja y de pagos el dominio ya viene en su paquete; en
  // las demás se trae aquí (dos archivos chicos, sin dependencias).
  async function _dominios(caja, pagos, compras, plataforma) {
    if (plataforma && !window.SolicitudPlataforma) await _script('/js/domain/solicitudPlataforma.js?v=toca6');
    if (caja && !window.CajaMenuda) await _script('/js/domain/cajaMenuda.js?v=toca2');
    if (pagos && !window.SolicitudesPago) await _script('/js/domain/solicitudesPago.js?v=toca2');
    if (compras && !window.Compras) await _script('/js/domain/compras.js?v=toca2');
  }

  function _leer(uid) {
    try {
      const c = JSON.parse(sessionStorage.getItem(clave(uid)) || 'null');
      return c && Date.now() - c.t < TTL_MS ? c : null;
    } catch { return null; }
  }
  function _guardar(uid, datos) {
    try { sessionStorage.setItem(clave(uid), JSON.stringify({ ...datos, t: Date.now() })); } catch { /* sin storage */ }
  }
  function invalidar() {
    const uid = firebase.auth().currentUser?.uid;
    try { if (uid) sessionStorage.removeItem(clave(uid)); } catch { /* sin storage */ }
  }

  const deSnap = (s) => s.docs.map(d => ({ id: d.id, ...d.data() }));

  async function _caja(yo) {
    const C = window.CajaMenuda;
    // ¿Cubre la caja estos días? (usuarios/{uid}.caja_suplente)
    if (!C.esCustodio(yo.rol)) {
      const u = await db().collection('usuarios').doc(yo.uid).get().catch(() => null);
      if (u?.exists && u.data().caja_suplente) yo = { ...yo, activo: u.data().activo, caja_suplente: u.data().caja_suplente };
    }
    const col = db().collection('caja_menuda');
    const porAprobar = yo.rol === 'administrador'
      ? col.where('estado', '==', 'solicitado')
      : col.where('aprobador_uid', '==', yo.uid).where('estado', '==', 'solicitado');
    const [a, c] = await Promise.all([
      porAprobar.get(),
      yo.rol === 'contabilidad' || C.esSuplente(yo) ? col.where('estado', 'in', ['aprobado', 'rendido']).get() : Promise.resolve(null),
    ]);
    const aprobar = deSnap(a).filter(g => C.esAprobador(g, yo)).length;
    // Un ACH que ya tiene su solicitud de pago sigue su camino allá.
    const conta = c ? deSnap(c).filter(g => g.estado === 'rendido' || g.via !== 'ach' || !g.solicitud_pago_id).length : 0;
    return { aprobar, conta };
  }

  async function _pagos(yo) {
    const C = window.SolicitudesPago;
    const [cfgSnap, abiertas] = await Promise.all([
      db().collection('empresa').doc('solicitudes_pago').get(),
      db().collection('solicitudes_pago').where('estado', 'in', C.ABIERTAS).get(),
    ]);
    const cfg = C.config(cfgSnap.exists ? cfgSnap.data() : {});
    return deSnap(abiertas).filter(s => C.meToca(s, yo, cfg)).length;
  }

  async function _compras(yo) {
    const C = window.Compras;
    const [cfgSnap, vivas] = await Promise.all([
      db().collection('empresa').doc('compras').get(),
      db().collection('compras').where('estado', 'in', ['borrador', 'aprobacion', 'aprobada']).get(),
    ]);
    const cfg = C.config(cfgSnap.exists ? cfgSnap.data() : {});
    return deSnap(vivas).filter(o => C.meToca(o, yo, cfg)).length;
  }

  // Solo consulta quien puede tener algo: quien atiende la plataforma (o
  // administración, si nadie la atiende) y el taller. Recepción pide y espera.
  async function _plataforma(yo) {
    const P = window.SolicitudPlataforma;
    let cfg = {};
    if (!P.esTaller(yo)) {
      const c = await db().collection('empresa').doc('config').get();
      cfg = c.exists ? c.data() : {};
      // Recepción y administración sí consultan: verifican las consolas que
      // pidieron, y administración atiende lo que no tiene responsable.
      if (!P.esResponsable(yo, cfg) && !P.esDeConsolas(yo, cfg) && !P.puedePedir(yo)) return 0;
    }
    const ab = await db().collection('solicitudes_plataforma').where('abierta', '==', true).get();
    return deSnap(ab).filter(s => P.meToca(s, yo, cfg)).length;
  }

  function _insignias(t) {
    if (!t || !window.Layout?.setRailBadge) return;
    Layout.setRailBadge('caja', t.caja);
    Layout.setRailBadge('pagos', t.pagos);
    Layout.setRailBadge('compras', t.compras || 0);
    Layout.setRailBadge('plataforma', t.plataforma || 0);
  }

  let _enCurso = null;
  // → { caja, pagos, compras, plataforma, caja_aprobar, caja_conta } (null si no hay sesión).
  // Un módulo que el rol no tiene vale 0. `fresco` salta la caché.
  async function contar({ fresco = false } = {}) {
    if (typeof firebase === 'undefined' || !window.Sesion || !window.MODULOS) return null;
    const user = firebase.auth().currentUser;
    if (!user) return null;
    if (!fresco) { const c = _leer(user.uid); if (c) return c; }
    if (_enCurso) return _enCurso;
    _enCurso = (async () => {
      const p = await Sesion.miPerfil(user);
      const yo = { uid: user.uid, rol: p.rol || '', email: user.email || '' };
      const mods = MODULOS.deRol(yo.rol);
      const conCaja = mods.includes('caja'), conPagos = mods.includes('pagos'), conCompras = mods.includes('compras');
      const conPlat = mods.includes('plataforma');
      const out = { caja: 0, pagos: 0, compras: 0, plataforma: 0, caja_aprobar: 0, caja_conta: 0 };
      if (conCaja || conPagos || conCompras || conPlat) {
        await _dominios(conCaja, conPagos, conCompras, conPlat);
        // Que plataforma no se pueda contar no deja sin contador a lo demás.
        const [c, n, k, pl] = await Promise.all([conCaja ? _caja(yo) : null, conPagos ? _pagos(yo) : 0, conCompras ? _compras(yo) : 0,
          conPlat ? _plataforma(yo).catch((e) => { console.warn('[toca] plataforma:', e?.message || e); return 0; }) : 0]);
        out.plataforma = pl;
        if (c) { out.caja_aprobar = c.aprobar; out.caja_conta = c.conta; out.caja = c.aprobar + c.conta; }
        out.pagos = n;
        out.compras = k;
      }
      _guardar(user.uid, out);
      _insignias(out); // un conteo nuevo corrige el contador del menú, lo pida quien lo pida
      return out;
    })();
    try { return await _enCurso; } finally { _enCurso = null; }
  }

  // Pinta los contadores del menú lateral.
  async function pintar(opts) {
    try {
      const t = await contar(opts);
      _insignias(t);
      return t;
    } catch (e) { console.warn('[toca] no se pudo contar:', e?.message || e); return null; }
  }
  const refrescar = () => pintar({ fresco: true });

  return { contar, pintar, refrescar, invalidar };
})();

// @ts-nocheck
// Solicitudes a plataforma — lecturas, y la puerta a la callable.
//
// El navegador no escribe en solicitudes_plataforma/{id}: cada paso (pedir,
// procesar, no procede, verificar, devolver, cancelar) lo hace el servidor
// (callable solicitudesPlataforma), que además manda el aviso a quien le toca.
// Qué puede hacer cada quien lo decide domain/solicitudPlataforma.js.
window.PlataformaService = (() => {
  const COL = 'solicitudes_plataforma';
  const db = () => firebase.firestore();
  const P = () => window.SolicitudPlataforma;
  const deSnap = (s) => s.docs.map(d => ({ id: d.id, ...d.data() }));
  const ms = (t) => (t?.toMillis ? t.toMillis() : (t instanceof Date ? t.getTime() : 0));

  // Quién atiende la plataforma (empresa/config.plataforma_responsables). Se
  // lee del servidor: si administración cambia la lista, nadie se queda media
  // hora con la vieja.
  let _cfg = null;
  async function config({ fresh = false } = {}) {
    if (_cfg && !fresh) return _cfg;
    try {
      const s = await db().collection('empresa').doc('config').get();
      _cfg = s.exists ? s.data() : {};
    } catch (e) {
      console.warn('[plataforma] empresa/config no leído', e);
      _cfg = window.EMPRESA_CONFIG || {};
    }
    return _cfg;
  }

  async function get(id) {
    const d = await db().collection(COL).doc(id).get();
    return d.exists ? { id: d.id, ...d.data() } : null;
  }

  // Lo abierto (alguien debe algo) + lo último que se movió, cerrado o no.
  async function lista({ recientes = 60 } = {}) {
    const [a, r] = await Promise.all([
      db().collection(COL).where('abierta', '==', true).get(),
      db().collection(COL).orderBy('updated_at', 'desc').limit(recientes).get(),
    ]);
    const porId = new Map();
    for (const s of [...deSnap(a), ...deSnap(r)]) porId.set(s.id, s);
    return [...porId.values()].sort((x, y) => ms(y.created_at) - ms(x.created_at));
  }

  // Solo lo abierto (para contar lo que le toca a alguien).
  async function abiertas() {
    return deSnap(await db().collection(COL).where('abierta', '==', true).get());
  }

  // Las solicitudes que traen alguno de estos seriales (la hoja de
  // programación de una orden). array-contains-any admite pocos valores por
  // consulta: va en tandas.
  async function porSeriales(seriales) {
    const norm = [...new Set((seriales || []).map(s => P().serialNorm(s)).filter(Boolean))];
    if (!norm.length) return [];
    const tandas = [];
    for (let i = 0; i < norm.length; i += 10) tandas.push(norm.slice(i, i + 10));
    const snaps = await Promise.all(tandas.map(t => db().collection(COL).where('seriales_norm', 'array-contains-any', t).get()));
    const porId = new Map();
    for (const sn of snaps) for (const s of deSnap(sn)) porId.set(s.id, s);
    return [...porId.values()];
  }

  // La foto, al día con la Base PoC: el SIM, la telefónica y el teléfono que
  // se asignaron DESPUÉS de pedir (Brenda, 2026-12-18: la programación se
  // pide a veces antes de tener el SIM, y la etiqueta salía sin él), y lo que
  // las solicitudes anteriores al 2026-12-11 no guardaban (telefónica,
  // teléfono, notas). Lo usan "Programación" y las etiquetas. No cambia la
  // solicitud. Regla en P().alDia.
  async function completar(s) {
    const eq = (s && s.equipos) || [];
    const ids = [...new Set(eq.map(e => e.device_id).filter(id => /^[A-Za-z0-9_-]{1,64}$/.test(id || '')))];
    if (!ids.length) return s;
    const fichas = new Map();
    const porId = firebase.firestore.FieldPath.documentId();
    const tandas = [];
    for (let i = 0; i < ids.length; i += 30) tandas.push(ids.slice(i, i + 30));
    const snaps = await Promise.all(tandas.map(t => db().collection('poc_devices').where(porId, 'in', t).get()));
    for (const sn of snaps) sn.forEach(d => fichas.set(d.id, { id: d.id, ...d.data() }));
    return { ...s, equipos: eq.map(e => P().alDia(e, fichas.get(e.device_id))) };
  }

  // Las consolas de despacho (vivas) de un cliente en la Base PoC, sus radios
  // vivos y su catálogo de grupos: para "Agregar grupos a una consola".
  async function consolasYGrupos(clienteId) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(clienteId || '')) return { consolas: [], radios: [], catalogo: [] };
    const [sn, cl] = await Promise.all([
      db().collection('poc_devices').where('cliente_id', '==', clienteId).get(),
      db().collection('clientes').doc(clienteId).get().catch(() => null),
    ]);
    const vivos = deSnap(sn).filter(d => d.deleted !== true);
    const catalogo = cl && cl.exists && Array.isArray(cl.data().poc_grupos) ? cl.data().poc_grupos : [];
    return {
      consolas: vivos.filter(d => P().esConsola(d)).sort((a, b) => String(a.radio_name || '').localeCompare(String(b.radio_name || ''), 'es')),
      radios: vivos.filter(d => !P().esConsola(d)),
      catalogo,
    };
  }

  // ── El servidor ─────────────────────────────────────────────────────────
  async function llamar(accion, datos = {}) {
    const fn = firebase.functions().httpsCallable('solicitudesPlataforma');
    const r = await fn({ accion, ...datos });
    return r.data;
  }

  return { config, get, lista, abiertas, porSeriales, completar, consolasYGrupos, llamar, ms };
})();

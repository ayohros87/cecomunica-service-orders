// @ts-nocheck
// Solicitudes de pago — lecturas, y la puerta a la callable.
//
// El navegador no escribe en solicitudes_pago/{id}: cada paso (preparar,
// enviar el lote, revisar, aprobar, devolver, Vo.Bo., pagar, anular) lo hace
// el servidor (callable solicitudesPago), que mueve varias juntas y manda un
// solo correo a quien le toca. Qué puede hacer cada quien lo decide
// domain/solicitudesPago.js.
window.SolicitudesPagoService = (() => {
  const COL = 'solicitudes_pago';
  const db = () => firebase.firestore();
  const FV = () => firebase.firestore.FieldValue;
  const C = () => window.SolicitudesPago;

  let _yo = null; // { uid, rol, nombre, email }
  function usar(yo) { _yo = yo; }
  function yo() {
    if (!_yo || !_yo.uid) throw new Error('Sin sesión.');
    return _yo;
  }

  // ── Quién revisa, quién aprueba y quién pone el Vo.Bo. ──────────────────
  // Se lee cada vez (un documento): si administración cambia quién aprueba,
  // nadie se queda diez minutos con la lista vieja.
  async function config() {
    const s = await db().collection('empresa').doc('solicitudes_pago').get();
    return C().config(s.exists ? s.data() : {});
  }

  // Solo administración (regla de empresa/{doc}).
  async function guardarConfig(cfg) {
    const c = C().config(cfg);
    await db().collection('empresa').doc('solicitudes_pago').set({
      ...c, updated_at: FV().serverTimestamp(), updated_by: yo().uid,
    }, { merge: true });
    return c;
  }

  // Quiénes pueden revisar o aprobar: la gente de administración.
  async function administradores() {
    const s = await db().collection('usuarios').where('rol', '==', 'administrador').get();
    return s.docs.map(d => ({ uid: d.id, ...d.data() })).filter(u => u.activo !== false)
      .map(u => ({ uid: u.uid, nombre: u.nombre || u.email || u.uid }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre));
  }

  // ── Lecturas ────────────────────────────────────────────────────────────
  const ms = (t) => (t?.toMillis ? t.toMillis() : 0);
  const deSnap = (s) => s.docs.map(d => ({ id: d.id, ...d.data() }));

  async function get(id) {
    const d = await db().collection(COL).doc(id).get();
    return d.exists ? { id: d.id, ...d.data() } : null;
  }

  // Todo lo abierto + lo terminado desde `desde` (Date).
  async function lista({ desde = null } = {}) {
    const [a, c] = await Promise.all([
      db().collection(COL).where('estado', 'in', C().ABIERTAS).get(),
      desde ? db().collection(COL).where('created_at', '>=', desde).get() : Promise.resolve(null),
    ]);
    const porId = new Map();
    for (const s of deSnap(a)) porId.set(s.id, s);
    if (c) for (const s of deSnap(c)) porId.set(s.id, s);
    return [...porId.values()].sort((x, y) => ms(y.created_at) - ms(x.created_at));
  }

  // ── El servidor ─────────────────────────────────────────────────────────
  async function llamar(accion, datos = {}) {
    const fn = firebase.functions().httpsCallable('solicitudesPago');
    const r = await fn({ accion, ...datos });
    return r.data;
  }

  // ── Adjuntos: la factura, la orden de compra, el comprobante ────────────
  async function _comprimir(file, maxLado = 1800, calidad = 0.82) {
    const url = await new Promise((res, rej) => {
      const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file);
    });
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const esc = Math.min(1, maxLado / Math.max(img.width || maxLado, img.height || maxLado));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * esc); c.height = Math.round(img.height * esc);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('No se pudo leer la imagen.'))), 'image/jpeg', calidad));
  }

  async function subirAdjunto(file) {
    const esPdf = file.type === 'application/pdf';
    if (!esPdf && !/^image\//.test(file.type || '')) throw new Error('El adjunto tiene que ser un PDF o una foto.');
    const cuerpo = esPdf ? file : await _comprimir(file);
    if (cuerpo.size >= 10 * 1024 * 1024) throw new Error('El archivo pasa de 10 MB.');
    const nombre = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${esPdf ? 'pdf' : 'jpg'}`;
    const path = `solicitudes_pago_adjuntos/${yo().uid}/${nombre}`;
    await firebase.storage().ref(path).put(cuerpo, { contentType: esPdf ? 'application/pdf' : 'image/jpeg' });
    return { path, tipo: esPdf ? 'application/pdf' : 'image/jpeg', nombre: String(file.name || '').slice(0, 80) };
  }

  const _urls = new Map();
  function urlAdjunto(path) {
    if (!_urls.has(path)) {
      const p = firebase.storage().ref(path).getDownloadURL();
      p.catch(() => _urls.delete(path));
      _urls.set(path, p);
    }
    return _urls.get(path);
  }

  return { usar, config, guardarConfig, administradores, get, lista, llamar, subirAdjunto, urlAdjunto };
})();

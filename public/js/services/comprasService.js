// @ts-nocheck
// Compras (órdenes de compra a proveedores) — lecturas, el maestro de
// proveedores y la puerta a las callables.
//
// El navegador no escribe en compras/{id} ni en compras_recepcion/{id}: cada
// paso lo hace el servidor (callable compras). La solicitud de pago de una o
// varias órdenes la crea la callable solicitudesPago (origen "compras"). Lo
// único que se escribe desde aquí es el maestro de proveedores y, solo
// administración, quién aprueba (empresa/compras).
window.ComprasService = (() => {
  const COL = 'compras';
  const db = () => firebase.firestore();
  const FV = () => firebase.firestore.FieldValue;
  const C = () => window.Compras;

  let _yo = null; // { uid, rol, nombre, email }
  function usar(yo) { _yo = yo; }
  function yo() {
    if (!_yo || !_yo.uid) throw new Error('Sin sesión.');
    return _yo;
  }

  // ── Quién aprueba ───────────────────────────────────────────────────────
  async function config() {
    const s = await db().collection('empresa').doc('compras').get();
    return C().config(s.exists ? s.data() : {});
  }
  // Solo administración (regla de empresa/{doc}).
  async function guardarConfig(cfg) {
    const c = C().config(cfg);
    await db().collection('empresa').doc('compras').set({
      ...c, updated_at: FV().serverTimestamp(), updated_by: yo().uid,
    }, { merge: true });
    return c;
  }
  async function administradores() {
    const s = await db().collection('usuarios').where('rol', '==', 'administrador').get();
    return s.docs.map(d => ({ uid: d.id, ...d.data() })).filter(u => u.activo !== false)
      .map(u => ({ uid: u.uid, nombre: u.nombre || u.email || u.uid }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre));
  }

  // ── Proveedores ─────────────────────────────────────────────────────────
  async function proveedores() {
    const s = await db().collection('proveedores').get();
    return s.docs.map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => String(a.nombre || '').localeCompare(String(b.nombre || '')));
  }
  async function guardarProveedor(id, datos) {
    const p = C().contenidoProveedor(datos);
    const sello = { updated_at: FV().serverTimestamp(), updated_by: yo().uid };
    if (id) {
      await db().collection('proveedores').doc(id).update({ ...p, ...sello });
      return { id, ...p };
    }
    const ref = db().collection('proveedores').doc();
    await ref.set({ ...p, ...sello, created_at: FV().serverTimestamp(), created_by: yo().uid });
    return { id: ref.id, ...p };
  }

  // ── Lecturas ────────────────────────────────────────────────────────────
  const ms = (t) => (t?.toMillis ? t.toMillis() : 0);
  const deSnap = (s) => s.docs.map(d => ({ id: d.id, ...d.data() }));

  async function get(id) {
    const d = await db().collection(COL).doc(id).get();
    return d.exists ? { id: d.id, ...d.data() } : null;
  }

  // Todo lo que sigue vivo (sin recibir, o recibido y sin terminar de pagar)
  // + lo que se preparó desde `desde` (Date), para las terminadas del mes.
  async function lista({ desde = null } = {}) {
    const [a, b, c] = await Promise.all([
      db().collection(COL).where('estado', 'in', C().ABIERTAS).get(),
      db().collection(COL).where('estado', '==', 'recibida').where('saldada', '==', false).get(),
      desde ? db().collection(COL).where('created_at', '>=', desde).get() : Promise.resolve(null),
    ]);
    const porId = new Map();
    for (const s of [a, b, c]) if (s) for (const o of deSnap(s)) porId.set(o.id, o);
    return [...porId.values()].sort((x, y) => ms(y.created_at) - ms(x.created_at));
  }

  // Lo que ve bodega: las órdenes que ya tiene el proveedor, SIN precios.
  async function porRecibir() {
    const s = await db().collection('compras_recepcion').where('estado', 'in', C().EN_CAMINO).get();
    return deSnap(s).sort((x, y) => String(x.entrega_estimada || '9999').localeCompare(String(y.entrega_estimada || '9999'))
      || String(x.numero || '').localeCompare(String(y.numero || '')));
  }
  // Lo último que llegó completo (para volver a imprimir una constancia).
  async function recibidas({ limite = 15 } = {}) {
    // Sin índice compuesto: las últimas que se movieron, y de esas las completas.
    const s = await db().collection('compras_recepcion').orderBy('updated_at', 'desc').limit(limite * 3).get();
    return deSnap(s).filter(o => o.estado === 'recibida').slice(0, limite);
  }
  async function espejo(id) {
    const d = await db().collection('compras_recepcion').doc(id).get();
    return d.exists ? { id: d.id, ...d.data() } : null;
  }

  // ── El servidor ─────────────────────────────────────────────────────────
  async function llamar(accion, datos = {}) {
    const fn = firebase.functions().httpsCallable('compras');
    const r = await fn({ accion, ...datos });
    return r.data;
  }
  // Una solicitud de pago para una o varias órdenes del mismo proveedor.
  // `aplicacion` = [{ id, monto, factura? }].
  async function solicitarPago({ aplicacion, mediante, monto = null, concepto = '' }) {
    const fn = firebase.functions().httpsCallable('solicitudesPago');
    const r = await fn({ accion: 'guardar', origen: { tipo: 'compras', aplicacion, mediante, monto, concepto } });
    return r.data;
  }

  // ── Adjuntos: la cotización, la orden firmada, la factura, las fotos ────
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
    const path = `compras_adjuntos/${yo().uid}/${nombre}`;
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

  // ── Catálogo para los renglones (modelos y piezas) ──────────────────────
  // Se trae una vez, la primera vez que alguien escribe un renglón: sugiere
  // el número de parte y deja el renglón amarrado al catálogo (`ref_id`).
  let _catalogo = null;
  function catalogo() {
    if (!_catalogo) {
      _catalogo = (async () => {
        const [modelos, piezas] = await Promise.all([
          db().collection('modelos').get().then(deSnap).catch(() => []),
          db().collection('inventario_piezas').get().then(deSnap).catch(() => []),
        ]);
        const out = [];
        for (const m of modelos) {
          if (m.activo === false) continue;
          const parte = String(m.modelo || m.nombre || '').trim();
          if (parte) out.push({ tipo: 'equipo', ref_id: m.id, parte, descripcion: [m.marca, m.descripcion].filter(Boolean).join(' ').trim() });
        }
        for (const p of piezas) {
          const parte = String(p.sku || '').trim();
          if (parte) out.push({ tipo: 'pieza', ref_id: p.id, parte, descripcion: String(p.nombre || p.descripcion || '').trim() });
        }
        return out;
      })();
      _catalogo.catch(() => { _catalogo = null; });
    }
    return _catalogo;
  }

  return { usar, config, guardarConfig, administradores, proveedores, guardarProveedor, get, lista,
    porRecibir, recibidas, espejo, llamar, solicitarPago, subirAdjunto, urlAdjunto, catalogo };
})();

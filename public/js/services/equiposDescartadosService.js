// Registro de equipos DESCARTADOS en control de calidad — colección
// `equipos_descartados`, un doc por unidad con el serial normalizado como ID
// (mismo patrón que equipos_pool y sim_cards: el dedup es natural y la
// consulta "¿este serial está descartado?" es UN get por doc-ID, sin índice).
//
// Por qué colección propia y no una bandera en equipos_pool:
//   1. `jefe_taller` NO está en puedeGestionarSeriales() (firestore.rules), así
//      que no puede escribir el pool desde el navegador — y es justamente quien
//      firma el QC. Meter el descarte en el pool obligaba a un trigger.
//   2. El descarte debe quedar registrado aunque el serial no tenga ficha en el
//      pool (equipo del cliente que nunca entró a bodega, serial mal transcrito
//      que igual hay que marcar). El pool solo admite `create` de admin/inventario.
//
// El descarte NUNCA se borra: revocarlo escribe `revocado: true` y deja la traza
// en `historial[]` (append-only). Así un descarte revocado por error sigue siendo
// auditable, y la alerta al teclear el serial deja de salir sin perder el rastro.
//
// Consumidores: SerialField (alerta al teclear un serial en Bodega o Taller),
// ordenes-qc.js (lo escribe al marcar "Equipo descartado") e
// inventario/descartados.html (el listado consultable).
const EquiposDescartadosService = {

  COL: 'equipos_descartados',

  // Misma normalización que el pool — es el ID del doc, así que tienen que
  // coincidir carácter por carácter o la alerta no encuentra el registro.
  normalizar(raw) {
    return typeof EquiposPoolService !== 'undefined'
      ? EquiposPoolService.normalizarSerial(raw)
      : (raw ?? '').toString().trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  },

  esSerialValido(norm) {
    return typeof EquiposPoolService !== 'undefined'
      ? EquiposPoolService.esSerialValido(norm)
      : /^[A-Z0-9]{3,30}$/.test(norm) && /\d/.test(norm);
  },

  _col() { return firebase.firestore().collection(this.COL); },

  _autoria() {
    const u = firebase.auth().currentUser;
    return { por_uid: u?.uid || '', por_email: u?.email || '' };
  },

  /**
   * Registra (o re-registra) un serial como descartado. Idempotente: si el
   * serial ya estaba descartado se refresca la referencia y se apila la nueva
   * entrada en el historial, no se duplica el doc.
   *
   * Se llama desde el QC por equipo (ordenes-qc.js). `motivo` es texto libre
   * del revisor — el checklist marcado va en `checklist` para que el listado
   * pueda decir POR QUÉ se descartó sin abrir la orden.
   *
   * @param {Object} p
   * @param {string} p.serial       - serial tal como se tecleó (se normaliza)
   * @param {string} [p.modelo]     - etiqueta del modelo, para el listado
   * @param {string} [p.modelo_id]
   * @param {string} [p.orden_id]   - orden en cuyo QC se descartó
   * @param {string} [p.equipo_id]  - id del equipo dentro de orden.equipos[]
   * @param {string} [p.cliente]    - nombre del cliente de la orden
   * @param {string} [p.motivo]     - observación del revisor
   * @param {Object} [p.checklist]  - checklist del equipo en esa pasada de QC
   * @returns {Promise<string|null>} serial normalizado, o null si no era serial
   */
  async registrar({ serial, modelo = '', modelo_id = '', orden_id = '',
                    equipo_id = '', cliente = '', motivo = '', checklist = null,
                    destino = '', causa = '' } = {}) {
    const norm = this.normalizar(serial);
    // Sin serial válido no hay a qué colgar el descarte. No es un error: el
    // campo serial se usa de cajón de sastre (consolas, cargadores) igual que
    // en el pool — el descarte igual queda en qc.por_equipo de la orden.
    if (!norm || !this.esSerialValido(norm)) return null;

    const ref = this._col().doc(norm);
    // Destino ('cecomunica' | 'cliente') y causa ('garantia' | 'dano_cliente')
    // del descarte en QC (2026-10-08). El registro manual y el de la
    // revisión de ENTRADA no los traen: el radio ya está aquí.
    const extra = {};
    if (destino === 'cecomunica' || destino === 'cliente') extra.destino = destino;
    if (causa === 'garantia' || causa === 'dano_cliente') extra.causa = causa;
    const entrada = {
      fecha_iso: new Date().toISOString(),   // serverTimestamp no vale en arrayUnion
      orden_id, equipo_id, motivo,
      checklist: checklist || {},
      ...extra,
      ...this._autoria()
    };

    await ref.set({
      serial_norm: norm,
      serial: String(serial ?? '').trim(),
      modelo, modelo_id, cliente,
      orden_id, equipo_id, motivo,
      checklist: checklist || {},
      ...extra,
      revocado: false,
      // Se limpian los campos de una revocación anterior: si el serial se
      // vuelve a descartar, el registro tiene que quedar vigente otra vez.
      revocado_motivo: '',
      revocado_por_email: '',
      descartado_at: firebase.firestore.FieldValue.serverTimestamp(),
      historial: firebase.firestore.FieldValue.arrayUnion({ tipo: 'descarte', ...entrada }),
      ...this._autoria()
    }, { merge: true });

    this._invalidar(norm);
    return norm;
  },

  /**
   * Alta MANUAL desde Almacén · Descartados (auditoría UX 2026-09-28, P0 #23):
   * el cierre de ENTRADA pedía "regístralo a mano" y la página no tenía alta.
   * Escribe el MISMO doc que el QC (vía registrar); modelo y cliente se toman
   * de la ficha del registro de equipos si existe, para que el listado no
   * quede con "—". Devuelve el serial normalizado; lanza si no es un serial.
   */
  async registrarManual({ serial, motivo = '', orden_id = '' } = {}) {
    const norm = this.normalizar(serial);
    if (!norm || !this.esSerialValido(norm)) {
      const e = new Error('Serial inválido'); e.code = 'serial-invalido'; throw e;
    }
    let modelo = '', modelo_id = '', cliente = '';
    try {
      if (typeof EquiposPoolService !== 'undefined' && EquiposPoolService.findBySerial) {
        const eq = (await EquiposPoolService.findBySerial(norm))[0];
        if (eq) {
          modelo = eq.modelo_label || '';
          modelo_id = eq.modelo_id || '';
          cliente = eq.asignacion?.cliente_nombre || eq.cliente_nombre || '';
        }
      }
    } catch (e) { console.warn('[EquiposDescartados] sin ficha para completar el alta:', e?.message || e); }
    return this.registrar({
      serial: String(serial).trim(), modelo, modelo_id, cliente,
      orden_id: String(orden_id || '').trim(),
      motivo: String(motivo || '').trim() || 'Registro manual en Almacén · Descartados',
    });
  },

  /**
   * Revoca un descarte (se descartó por error, o el equipo se recuperó). No
   * borra: deja `revocado: true` y apila la traza. La alerta deja de salir.
   */
  async revocar(serialNorm, motivo = '') {
    const norm = this.normalizar(serialNorm);
    if (!norm) throw new Error('Serial inválido');
    const a = this._autoria();
    await this._col().doc(norm).update({
      revocado: true,
      revocado_motivo: motivo,
      revocado_por_email: a.por_email,
      revocado_at: firebase.firestore.FieldValue.serverTimestamp(),
      historial: firebase.firestore.FieldValue.arrayUnion({
        tipo: 'revocacion', motivo, fecha_iso: new Date().toISOString(), ...a
      })
    });
    this._invalidar(norm);
  },

  // ---- Consulta -----------------------------------------------------------

  // Caché corta compartida: SerialField consulta en cada blur y el mismo serial
  // se teclea varias veces por sesión (batch de seriales, correcciones).
  _cache: new Map(),   // norm → { doc, at }
  _TTL_MS: 60 * 1000,

  _invalidar(norm) { this._cache.delete(norm); },

  /**
   * ¿Este serial está descartado y vigente? Devuelve el doc o null.
   * Un get por doc-ID: sin índice y sin coste de query.
   */
  async buscar(serial) {
    const norm = this.normalizar(serial);
    if (!norm || !this.esSerialValido(norm)) return null;

    const hit = this._cache.get(norm);
    if (hit && Date.now() - hit.at < this._TTL_MS) return hit.doc;

    let doc = null;
    try {
      const snap = await this._col().doc(norm).get();
      // Un registro revocado se trata como inexistente para la alerta; el
      // listado sí lo muestra (con su traza) si se pide explícitamente.
      if (snap.exists) {
        const d = { id: snap.id, ...snap.data() };
        doc = d.revocado === true ? null : d;
      }
    } catch (e) {
      // Falla abierto a propósito: un problema de red no puede dejar el campo
      // de serial inutilizable. Se avisa en consola y se sigue.
      console.warn('[EquiposDescartados] lookup falló:', e);
      return null;
    }
    this._cache.set(norm, { doc, at: Date.now() });
    return doc;
  },

  /**
   * Descarte que sigue en pie para una ficha del pool (Solangel 2026-11-26):
   * vigente y POSTERIOR a la última vez que bodega liberó el radio
   * (`liberado_at`). Un descarte viejo de un radio que bodega ya revisó y
   * volvió a circular no vuelve a frenarlo. Mismo criterio que el cierre de
   * ENTRADA en el servidor (domain/descarteEntrega.descarteVigente).
   * Sin red devuelve null (fail-open, como buscar()).
   */
  async vigentePara(eq) {
    if (!eq) return null;
    const d = await this.buscar(eq.serial_norm || eq.serial || eq.id);
    if (!d) return null;
    const t = d.descartado_at?.toMillis?.() || 0;
    const lib = eq.liberado_at?.toMillis?.() || 0;
    return (lib && t && lib > t) ? null : d;
  },

  /** "en la orden X el dd/mm/aaaa: motivo" — para avisos y chips. */
  detalleDescarte(d) {
    if (!d) return '';
    const f = d.descartado_at?.toDate?.();
    const fecha = f ? f.toLocaleDateString('es-PA', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
    return [d.orden_id ? `en la orden ${d.orden_id}` : '', fecha ? `el ${fecha}` : '']
      .filter(Boolean).join(' ') + (d.motivo ? `: ${d.motivo}` : '');
  },

  /**
   * Antes de un "Inspección OK" de UNA unidad: si el taller la descartó, lo
   * dice y pide confirmar a sabiendas. true = seguir (no descartada, o
   * bodega confirmó). Los lotes no preguntan: liberar() los rechaza.
   */
  async confirmarLiberacion(eq) {
    const d = await this.vigentePara(eq);
    if (!d) return true;
    const esc = (s) => (window.FMT?.esc ? FMT.esc(s) : String(s ?? ''));
    return Modal.confirm({
      title: 'Este radio está descartado',
      danger: true,
      confirmLabel: 'Liberar de todas formas',
      cancelLabel: 'No liberar',
      message: `El taller descartó <b>${esc(eq.serial || eq.serial_norm || eq.id)}</b> ${esc(this.detalleDescarte(d))}.<br><br>`
        + 'Lo normal es <b>darlo de baja</b>. Libéralo solo si lo revisaste y de verdad sirve: '
        + 'regresa a bodega como disponible (Refurbished).',
    });
  },

  /**
   * Consulta en LOTE (auditoría UX 2026-09-28, T12): ¿cuáles de estos seriales
   * están descartados y vigentes? Consultas `in` de 10 por doc-ID (el ID es el
   * serial normalizado). Devuelve Map norm → doc vigente (solo los que están).
   * Mismo criterio fail-open que buscar(): si una tanda falla, se sigue sin
   * ella — un problema de red no puede trancar Recibir ni el asignador.
   * `onProgreso(hechos, total)` opcional para "Validando i/N".
   */
  async descartadosDe(seriales, { onProgreso = null } = {}) {
    const out = new Map();
    const pendientes = [];
    for (const s of new Set((seriales || []).map(x => this.normalizar(x)))) {
      if (!s || !this.esSerialValido(s)) continue;
      const hit = this._cache.get(s);
      if (hit && Date.now() - hit.at < this._TTL_MS) { if (hit.doc) out.set(s, hit.doc); continue; }
      pendientes.push(s);
    }
    const FP = firebase.firestore.FieldPath;
    for (let i = 0; i < pendientes.length; i += 10) {
      const tanda = pendientes.slice(i, i + 10);
      try {
        const snap = await this._col().where(FP.documentId(), 'in', tanda).get();
        const vistos = new Set();
        snap.forEach(d => {
          vistos.add(d.id);
          const data = { id: d.id, ...d.data() };
          const vigente = data.revocado === true ? null : data;
          this._cache.set(d.id, { doc: vigente, at: Date.now() });
          if (vigente) out.set(d.id, vigente);
        });
        tanda.forEach(n => { if (!vistos.has(n)) this._cache.set(n, { doc: null, at: Date.now() }); });
      } catch (e) {
        console.warn('[EquiposDescartados] consulta en lote falló:', e);
      }
      if (onProgreso) { try { onProgreso(Math.min(i + 10, pendientes.length), pendientes.length); } catch (_) {} }
    }
    return out;
  },

  // Texto del motivo de bloqueo, el mismo en los cuatro puntos que consultan
  // (Recibir, Importador, asignador, estante).
  motivoBloqueo(doc) {
    const ts = doc?.descartado_at;
    const d = ts?.toDate ? ts.toDate() : (doc?.historial?.[0]?.fecha_iso ? new Date(doc.historial[0].fecha_iso) : null);
    const f = d ? d.toLocaleDateString('es-PA') : '';
    return `descartado en QC${f ? ` el ${f}` : ''}${doc?.motivo ? ` (${doc.motivo})` : ''}`;
  },

  /**
   * Listado consultable. `incluirRevocados` los trae para auditoría.
   * Ordenado por fecha de descarte, más reciente primero.
   */
  // `source: 'cache'` lee SOLO la caché local (IndexedDB, firebase-init):
  // las páginas pintan al instante lo visto la última vez y el servidor lo
  // corrige enseguida (arranque rápido 2026-09-29). Sin caché, rechaza.
  async listar({ incluirRevocados = false, limite = 500, source } = {}) {
    let q = this._col().orderBy('descartado_at', 'desc').limit(limite);
    const snap = await (source ? q.get({ source }) : q.get());
    const rows = [];
    snap.forEach(d => {
      const data = { id: d.id, ...d.data() };
      if (!incluirRevocados && data.revocado === true) return;
      rows.push(data);
    });
    return rows;
  },
};

window.EquiposDescartadosService = EquiposDescartadosService;

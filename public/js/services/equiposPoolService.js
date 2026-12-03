// Pool de equipos serializados — colección `equipos_pool`, un doc por unidad
// física con el serial normalizado como ID del documento (dedup natural, mismo
// patrón que sim_cards). Plan: docs/plans/PLAN_POOL_EQUIPOS_SERIAL.md.
//
// Failsafe de colisión entre modelos: hay seriales reales repetidos entre
// modelos distintos (p. ej. Kenwood NX420 y NX920 con el mismo serial). El
// serial sigue siendo el ID, pero si al dar de alta ya existe con OTRO modelo,
// el nuevo doc se crea con ID sufijado `${serial}__${modeloKey}` y AMBOS docs
// se marcan `serial_compartido: true`. Por eso la búsqueda canónica por serial
// es la query por el campo `serial_norm` (findBySerial) — nunca asumir que el
// doc-ID es el serial.
//
// El kardex vive en la subcolección `movimientos` (append-only): cada
// transición de estado escribe un movimiento con quién, cuándo y la referencia
// (contrato/orden/cancelación). Las transiciones que nacen en otros flujos
// (seriales de contrato, órdenes, POC, entregas) las escriben Cloud Functions
// con Admin SDK — ver functions/src/domain/equiposPool.js, que duplica la
// normalización de este archivo (mantener sincronizadas).
const EquiposPoolService = {

  ESTADOS: {
    EN_BODEGA:  'en_bodega',
    ASIGNADO:   'asignado_contrato',
    EN_CLIENTE: 'en_cliente',
    EN_TALLER:  'en_taller',
    // en_poc ELIMINADO (2026-07-24): POC es la plataforma de airtime, no una
    // ubicación física — la membresía POC vive en poc_device_id, no en estado.
    DEVUELTO:   'devuelto_revision',
    // Ubicación desconocida — ver equiposPool.js (functions) para el criterio.
    POR_CLASIFICAR: 'por_clasificar',
    // Venta directa sin contrato (facturada en QuickBooks): sale de bodega y
    // pasa a propiedad del cliente. No es terminal como baja — el radio
    // vendido puede volver a taller por una orden de servicio.
    VENDIDO:    'vendido',
    // El cliente no la devolvió y hay que cobrarla — ver equiposPool.js
    // (functions) para el criterio completo. El avance del cobro vive en
    // cobros_equipos, no aquí.
    PENDIENTE_COBRO: 'pendiente_cobro',
    // El radio del CLIENTE que quedó listo y nunca vino a buscarlo: está en
    // NUESTRO estante pero es SUYO — el reverso de pendiente_cobro. Ver
    // equiposPool.js (functions) para por qué no es en_taller ni en_bodega.
    NO_RETIRADO: 'no_retirado',
    // Salió de bodega con un técnico para una VISITA (2026-11-18). Ver
    // equiposPool.js (functions) y el callable salidaRadiosVisita.
    CON_TECNICO: 'con_tecnico',
    BAJA:       'baja',
  },

  // Etiqueta OPERATIVA de cada estado. Una palabra por concepto (auditoría
  // 2026-08-04, A2): `devuelto_revision` decía "Entrada", que ya nombra un TIPO
  // DE ORDEN del taller — tres palabras vecinas (DEVOLUCIÓN el tiquete, ENTRADA
  // la orden, "Entrada" el estado) para tres cosas distintas. El estado pasa a
  // "Devuelto · por inspeccionar", que además calza con el nombre del dato.
  // Si agregas un estado aquí, agrega su color en .eqpool-chip-* (ceco-ui.css).
  ESTADO_LABELS: {
    en_bodega:         'En bodega',
    asignado_contrato: 'Asignado a contrato',
    en_cliente:        'En cliente',
    en_taller:         'En taller',
    en_poc:            'En POC (histórico)', // solo para kardex/docs sin migrar
    devuelto_revision: 'Devuelto · por inspeccionar',
    por_clasificar:    'Por clasificar (ubicación desconocida)',
    vendido:           'Vendido',
    pendiente_cobro:   'No devuelto · por cobrar',
    no_retirado:       'Listo · el cliente no lo retiró',
    con_tecnico:       'Con técnico · salida a visita',
    baja:              'Baja',
  },

  // Serial normalizado: mayúsculas, solo [A-Z0-9]. Es el ID del doc (salvo
  // colisión — ver failsafe) y el campo de búsqueda canónico `serial_norm`.
  // La regla vive en js/core/serial.js (Serial.norm) desde 2026-09-08; aquí
  // solo se expone con el nombre histórico.
  normalizarSerial(raw) {
    return Serial.norm(raw);
  },

  // 3-30 alfanuméricos Y al menos un dígito. Lo del dígito (2026-07-27): el
  // campo serial se usa de cajón de sastre para lo que no es radio ("CONSOLA"
  // estaba en 55 devices POC de clientes distintos y el pool los colapsaba en
  // una sola ficha; igual "GPS", "DEMO", "MICROFONO"). Sin dígito no es serial
  // y no entra al pool. DUPLICADO en functions/src/domain/equiposPool.js —
  // functions/test/poolNormalizacion.test.js exige que sigan idénticos.
  esSerialValido(serialNorm) {
    return Serial.valido(serialNorm);
  },

  // Componente de modelo para el ID sufijado del failsafe. La normalización
  // quita TODO lo no alfanumérico ("NX-420" == "NX 420" == "NX420"), mismo
  // criterio que _tightModelo del backfill linkModeloIdPoc.
  modeloKey(modeloId, modeloLabel) {
    if (modeloId) return modeloId;
    const norm = this._tightLabel(modeloLabel);
    return norm ? `m_${norm}` : 'sinmodelo';
  },

  _tightLabel(label) {
    return (label || '').toString().toLowerCase()
      .normalize('NFD').replace(/[^\x00-\x7f]/g, '')
      .replace(/[^a-z0-9]+/g, '');
  },

  // ¿Es la misma unidad-modelo? Comparación TOLERANTE a datos desparejos entre
  // fuentes (== functions/src/domain/equiposPool.js — mantener sincronizadas):
  // labels normalizados ignorando el sufijo de reuso ("PNC360S-R" ≡ "PNC360S":
  // el catálogo modela N/R como filas distintas pero es el mismo radio físico);
  // ids solo desempatan cuando falta el label; si a un lado le falta todo el
  // dato de modelo se asume la misma unidad (adoptar > duplicar — una colisión
  // real tipo Kenwood trae modelo en ambos lados).
  _mismoModelo(data, modeloId, modeloLabel) {
    // Misma fila del catálogo → misma unidad, sin importar cómo esté el label.
    if (data.modelo_id && modeloId && data.modelo_id === modeloId) return true;
    const la = this._tightLabel(data.modelo_label).replace(/r$/, '');
    const lb = this._tightLabel(modeloLabel).replace(/r$/, '');
    if (la && lb) {
      if (la === lb) return true;
      // Texto de modelo desparejo entre fuentes: con marca o sin marca ("HYTERA
      // PNC360S" vs "PNC360S"), truncado ("PD6" vs "PD606"), o variantes G/U/S
      // ("PD606G" vs "PD606"). Con el MISMO serial, un texto contenido en el
      // otro (≥3 chars) es la misma unidad; la colisión real tipo Kenwood
      // (NX420 vs NX920) no tiene contención.
      const [corto, largo] = la.length <= lb.length ? [la, lb] : [lb, la];
      return corto.length >= 3 && largo.includes(corto);
    }
    // Sin labels comparables: desempata por id; sin ningún dato → misma unidad.
    if (data.modelo_id && modeloId) return data.modelo_id === modeloId;
    return true;
  },

  _autoria(user) {
    return {
      updated_at:       firebase.firestore.FieldValue.serverTimestamp(),
      updated_by:       user?.uid   || null,
      updated_by_email: user?.email || null,
    };
  },

  // Payload completo de un equipo nuevo — única definición del esquema del doc.
  _docNuevo({ serial, serial_norm, modelo_id = null, modelo_label = '',
              condicion = 'nuevo', estado, asignacion = null,
              poc_device_id = null, orden_actual_id = null,
              propiedad = 'cecomunica', proveedor = '', notas = '' }, origen, user) {
    return {
      serial: (serial || '').toString().trim(),
      serial_norm,
      serial_compartido: false,
      modelo_id:    modelo_id || null,
      modelo_label: (modelo_label || '').toString().trim(),
      condicion,
      // 'cecomunica' (flota propia) | 'cliente' (equipo del cliente: contratos
      // "Propio"/venta o traído a taller) | 'desconocida'. Lo que entra por
      // bodega es flota propia por definición.
      propiedad,
      estado,
      asignacion,
      poc_device_id,
      orden_actual_id,
      origen,
      verificado: origen !== 'migracion_contrato'
               && origen !== 'migracion_poc'
               && origen !== 'migracion_orden',
      ingreso_bodega_at: estado === this.ESTADOS.EN_BODEGA
        ? firebase.firestore.FieldValue.serverTimestamp() : null,
      proveedor: (proveedor || '').toString().trim(),
      notas:     (notas || '').toString().trim(),
      baja_motivo: null,
      created_at:       firebase.firestore.FieldValue.serverTimestamp(),
      creado_por_uid:   user?.uid   || null,
      creado_por_email: user?.email || null,
      ...this._autoria(user),
    };
  },

  _movimiento({ tipo, de_estado = null, a_estado = null, ref = null, notas = '' }, user) {
    return {
      at:  firebase.firestore.FieldValue.serverTimestamp(),
      por: user?.uid || 'system',
      por_email: user?.email || null,
      tipo, de_estado, a_estado,
      ref: ref || null,
      notas: (notas || '').toString().trim(),
    };
  },

  // ── Lecturas ─────────────────────────────────────────────────────────

  async getDoc(id) {
    const db = firebase.firestore();
    const doc = await db.collection('equipos_pool').doc(id).get();
    return doc.exists ? { id: doc.id, ...doc.data() } : null;
  },

  // Búsqueda canónica por serial: query por campo (cubre docs con ID limpio y
  // sufijado por colisión). Devuelve [] | [doc] | [docs] (colisión).
  async findBySerial(serial) {
    const norm = this.normalizarSerial(serial);
    if (!norm) return [];
    const db = firebase.firestore();
    const snap = await db.collection('equipos_pool')
      .where('serial_norm', '==', norm).get();
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
  },

  // UNA ficha por serial (o null): la que no está de baja, si hay colisión.
  // Los wizards del Centro trataban el arreglo de findBySerial como si fuera
  // la ficha (caso FALCON 2026-11-16: "Según el sistema: —", sin pool_id y
  // sin modelo — el contrato no se podía guardar).
  async fichaPorSerial(serial) {
    const docs = await this.findBySerial(serial);
    return docs.find(d => d.estado !== 'baja') || docs[0] || null;
  },

  // Búsqueda por PREFIJO de serial normalizado (auditoría de módulos
  // 2026-09-30, L1): Avanzado bajaba el pool completo (7,800 lecturas) para
  // buscar un serial en el navegador. Un rango sobre serial_norm cuesta lo
  // que devuelve. Cubre docs con ID limpio y sufijado (el campo es el mismo).
  // Devuelve [] si el texto no parece serial (menos de 3 alfanuméricos).
  async buscarPorPrefijoSerial(texto, { limite = 100 } = {}) {
    const norm = this.normalizarSerial(texto);
    if (!norm || norm.length < 3) return [];
    const db = firebase.firestore();
    const snap = await db.collection('equipos_pool')
      .where('serial_norm', '>=', norm)
      .where('serial_norm', '<', norm + '\uf8ff')
      .limit(limite).get();
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
  },

  // findBySerial en LOTE (auditoría UX 2026-09-28, T12): `serial_norm in [...]`
  // de 10 en 10 en vez de una consulta por serial — validar 20 seriales eran
  // 20 idas y vueltas. Devuelve Map serial_norm → docs[] (vacío = no existe).
  // Si una tanda falla, se reintenta serial a serial para no dar "no existe"
  // por un error de red. `onProgreso(hechos, total)` para "Validando i/N".
  async findBySeriales(seriales, onProgreso = null) {
    const porNorm = new Map();
    const fallidos = [];
    const claves = [...new Set((seriales || []).map(s => this.normalizarSerial(s)).filter(Boolean))];
    claves.forEach(k => porNorm.set(k, []));
    const db = firebase.firestore();
    for (let i = 0; i < claves.length; i += 10) {
      const tanda = claves.slice(i, i + 10);
      if (onProgreso) { try { onProgreso(Math.min(i + tanda.length, claves.length), claves.length); } catch (_) {} }
      try {
        const snap = await db.collection('equipos_pool').where('serial_norm', 'in', tanda).get();
        snap.docs.forEach(d => { const data = { id: d.id, ...d.data() }; porNorm.get(data.serial_norm)?.push(data); });
      } catch (e) {
        for (const k of tanda) {
          try { porNorm.set(k, await this.findBySerial(k)); } catch (_) { fallidos.push(k); }
        }
      }
    }
    // Un serial que no se pudo consultar NO es un serial inexistente
    // (2026-09-30): antes quedaba con [] y los llamadores decían "no está en
    // el inventario" / "no está en bodega" por un error de red. Ahora se
    // lanza, y quien llama muestra que la validación no se pudo hacer.
    if (fallidos.length) {
      const e = new Error(`No se pudo consultar el inventario para ${fallidos.length} serial(es): ${fallidos.slice(0, 5).join(', ')}${fallidos.length > 5 ? '…' : ''}.`);
      e.code = 'pool/consulta-incompleta';
      e.fallidos = fallidos;
      throw e;
    }
    return porNorm;
  },

  // Resuelve la unidad de un serial+modelo (_mismoModelo ya es tolerante a
  // datos desparejos; si no hay match es una colisión real entre modelos).
  async resolver(serial, modeloId, modeloLabel) {
    const docs = await this.findBySerial(serial);
    return docs.find(d => this._mismoModelo(d, modeloId, modeloLabel)) || null;
  },

  async listar({ estado = null, modeloId = null } = {}) {
    const db = firebase.firestore();
    let q = db.collection('equipos_pool');
    if (estado)   q = q.where('estado', '==', estado);
    if (modeloId) q = q.where('modelo_id', '==', modeloId);
    const snap = await q.get();
    return snap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.modelo_label || '').localeCompare(b.modelo_label || '')
        || (a.serial || '').localeCompare(b.serial || ''));
  },

  // Todas las fichas de ciertas FILAS del catálogo, en cualquier ubicación —
  // el filtro de modelo de la lista avanzada (una familia son 1-3 filas).
  // Mismo orden que listar(). Si una tanda falla, LANZA: nunca media familia.
  async listarPorModelos(modeloIds) {
    const ids = [...new Set((modeloIds || []).filter(Boolean))];
    if (!ids.length) return [];
    const db = firebase.firestore();
    const tandas = [];
    for (let i = 0; i < ids.length; i += 30) tandas.push(ids.slice(i, i + 30));
    const snaps = await Promise.all(tandas.map(t =>
      db.collection('equipos_pool').where('modelo_id', 'in', t).get()));
    return snaps.flatMap(s => s.docs.map(d => ({ id: d.id, ...d.data() })))
      .sort((a, b) => (a.modelo_label || '').localeCompare(b.modelo_label || '')
        || (a.serial || '').localeCompare(b.serial || ''));
  },

  // ── Resumen precalculado por modelo ──────────────────────────────────
  // `agregados_pool` lo mantiene el trigger onPoolAgregado (ver
  // functions/src/domain/agregadoPool.js). Un doc por modeloKey con los
  // conteos por estado ya hechos: ~111 lecturas en vez de las 7,600 del pool
  // entero. Nació de la auditoría de consumo 2026-09-10, donde abrir
  // Existencias costaba una barrida completa CADA vez.
  //
  // Sirve para PINTAR conteos. No para decidir una mutación: el trigger
  // aplica deltas y la reconciliación de las 05:30 corrige la deriva, así que
  // un número puede estar corrido por un rato. Lo que se toca se lee del pool.
  // `source: 'cache'` → solo la caché local (Existencias pinta al instante y
  // luego corrige con el servidor).
  // Single-flight de 3 s: Hoy lo pide tres veces por carga (bodega, por
  // clasificar, diferencias) y Existencias/Avanzado otra vez; todas comparten
  // el mismo viaje (medido en el emulador, 2026-09-29). Cada llamador recibe
  // su propia copia del arreglo.
  _resumenVuelo: null,
  async resumenPorModelo({ source = null } = {}) {
    if (source) return this._leerResumen({ source });
    if (!this._resumenVuelo) {
      this._resumenVuelo = this._leerResumen({})
        .then(r => (r.length ? r : this._reintentarResumenVacio()))
        .finally(() => setTimeout(() => { this._resumenVuelo = null; }, 3000));
    }
    return (await this._resumenVuelo).slice();
  },
  // Resumen vacío = cada llamador cae a leer el pool (7,846 fichas). Auditoría
  // de lecturas 2026-10-21: en el navegador de bodega (Firefox 115) Existencias
  // llegaba aquí ~10 veces al día con `agregados_pool` lleno (115 docs) — el
  // 25% de las lecturas del día. Antes de rendirse se pregunta una vez al
  // SERVIDOR, sin pasar por la caché local, y queda anotado en uso_diario para
  // saber si fue la caché (reintento-ok) o un resumen de verdad vacío.
  async _reintentarResumenVacio() {
    let r = [];
    try { r = await this._leerResumen({ source: 'server' }); } catch (e) { console.warn('[pool] resumen (servidor):', e?.code || e); }
    try { window.Uso?.accion(r.length ? 'almacen.resumen-vacio.reintento-ok' : 'almacen.resumen-vacio.pool-completo'); } catch (_) { /* telemetría */ }
    return r;
  },

  async _leerResumen({ source = null } = {}) {
    const db = firebase.firestore();
    const q = db.collection('agregados_pool');
    const snap = source ? await q.get({ source }) : await q.get();
    return snap.docs.map(d => {
      const v = d.data() || {};
      return {
        key: d.id,
        modelo_id: v.modelo_id || null,
        modelo_label: v.modelo_label || '',
        est: v.est || {},
      };
    });
  },

  // Las unidades de UN grupo del resumen — lo que se carga al expandir una
  // fila, en vez de traer el pool entero por si acaso.
  //
  // El grupo sin modelo (`sinmodelo`) son fichas con `modelo_id: null`, que
  // Firestore SÍ sabe consultar porque el campo está escrito en null y no
  // ausente. El filtro por modeloKey al final es el que garantiza que la fila
  // pintada y las unidades traídas sean el mismo grupo, aunque mañana
  // aparezcan fichas sin id pero con etiqueta.
  // Unidades EN BODEGA de ciertos modelos, por FAMILIA del catálogo
  // (ModeloFamilia: el modelo, su variante N/R y nada más). Reemplaza en
  // Asignar y en "Tomar de bodega" a la lista COMPLETA de bodega (2,861 fichas,
  // 1.9 MB por apertura) filtrada con el pareo difuso por texto, que además
  // inflaba los disponibles: "HYT-P50" casaba con HYT-P50 PRO, "PD606-R" con
  // PD606G y las fichas sin modelo casaban con TODO (medido 2026-09-30 sobre
  // producción: las 27 líneas pendientes contaban de más).
  //
  // refs: [{ modelo_id, modelo }]. Devuelve:
  //   unidades   las fichas leídas (en_bodega)
  //   deRef(ref) las de la familia de esa referencia
  //   sinFicha   radios en bodega SIN modelo_id (no se ofrecen: no se sabe
  //              qué son) — null si el resumen no se pudo leer
  //   porFamilia false si alguna referencia no está en el catálogo y hubo que
  //              caer a la lista completa + pareo por texto (camino viejo)
  // Si una consulta falla, LANZA: nunca devuelve una lista parcial como si
  // fuera el estante entero.
  async listarBodegaDe(refs) {
    const E = this.ESTADOS.EN_BODEGA;
    let catalogo = [];
    try { catalogo = window.ModelosService ? await ModelosService.catalogo() : []; }
    catch (e) { console.warn('[pool] catálogo no disponible — pareo por texto:', e?.code || e); }
    const MF = window.ModeloFamilia;
    const famDe = (ref) => {
      if (!MF || !catalogo.length) return null;
      const f = MF.familiaDe(ref);
      return f && !String(f).startsWith('~') ? f : null;
    };
    const idsPorFam = new Map();
    let porTexto = false;
    for (const r of (refs || [])) {
      const ref = { modelo_id: r.modelo_id || null, modelo: r.modelo || '' };
      const fam = famDe(ref);
      if (!fam) { porTexto = true; continue; }
      if (!idsPorFam.has(fam)) {
        const ids = new Set([fam]);
        catalogo.forEach(m => { if (famDe({ modelo_id: m.id }) === fam) ids.add(m.id); });
        idsPorFam.set(fam, ids);
      }
    }
    const orden = (a, b) => (a.modelo_label || '').localeCompare(b.modelo_label || '')
      || (a.serial || '').localeCompare(b.serial || '');
    let unidades;
    if (porTexto) {
      unidades = await this.listar({ estado: E });
    } else {
      const ids = [...new Set([...idsPorFam.values()].flatMap(s => [...s]))];
      const db = firebase.firestore();
      const tandas = [];
      for (let i = 0; i < ids.length; i += 30) tandas.push(ids.slice(i, i + 30));
      const snaps = await Promise.all(tandas.map(t => db.collection('equipos_pool')
        .where('estado', '==', E).where('modelo_id', 'in', t).get()));
      unidades = snaps.flatMap(s => s.docs.map(d => ({ id: d.id, ...d.data() }))).sort(orden);
    }
    let sinFicha = null;
    try {
      const resumen = await this.resumenPorModelo();
      sinFicha = resumen.length
        ? resumen.filter(r => !r.modelo_id).reduce((n, r) => n + Number((r.est || {})[E] || 0), 0)
        : null;
    } catch (_) { /* sin resumen: no se afirma nada sobre las fichas sin modelo */ }
    const deRef = (r) => {
      const ref = { modelo_id: r.modelo_id || null, modelo: r.modelo || '' };
      const fam = famDe(ref);
      if (fam) {
        const ids = idsPorFam.get(fam) || new Set([fam]);
        return unidades.filter(u => ids.has(u.modelo_id));
      }
      return unidades.filter(u => this._mismoModelo(u, ref.modelo_id, ref.modelo));
    };
    return { unidades, deRef, sinFicha, porFamilia: !porTexto };
  },

  async listarPorModeloKey(key, modeloId = null) {
    if (!key) return [];
    const db = firebase.firestore();
    const snap = await db.collection('equipos_pool')
      .where('modelo_id', '==', modeloId || null).get();
    return snap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .filter(d => this.modeloKey(d.modelo_id, d.modelo_label) === key)
      .sort((a, b) => (a.serial || a.id || '').localeCompare(b.serial || b.id || ''));
  },

  // Disponibles de un modelo, para el picker "Tomar del pool".
  async disponiblesDeModelo(modeloId, modeloLabel) {
    const todos = await this.listar({ estado: this.ESTADOS.EN_BODEGA });
    return todos.filter(d => this._mismoModelo(d, modeloId, modeloLabel));
  },

  // Unidades actualmente asignadas a un contrato / con un cliente — para los
  // paneles "Equipos" en contrato y cliente. Solo asignación VIGENTE (liberar/
  // baja limpian `asignacion`, así que lo histórico no aparece).
  async listarPorContrato(contratoDocId) {
    if (!contratoDocId) return [];
    const db = firebase.firestore();
    const snap = await db.collection('equipos_pool')
      .where('asignacion.contrato_doc_id', '==', contratoDocId).get();
    return snap.docs.map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.modelo_label || '').localeCompare(b.modelo_label || '')
        || (a.serial || '').localeCompare(b.serial || ''));
  },

  // `fresh` fuerza la lectura al servidor (get default puede resolver del
  // caché de IndexedDB cuando la pestaña es secundaria y la primaria está
  // congelada — el deep-link de correo del Centro de gestión).
  async listarPorCliente(clienteId, { fresh = false } = {}) {
    if (!clienteId) return [];
    const db = firebase.firestore();
    const q = db.collection('equipos_pool')
      .where('asignacion.cliente_id', '==', clienteId);
    const snap = await (fresh ? q.get({ source: 'server' }) : q.get());
    return snap.docs.map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.modelo_label || '').localeCompare(b.modelo_label || '')
        || (a.serial || '').localeCompare(b.serial || ''));
  },

  // Chip de estado compartido (clases .eqpool-chip en ceco-ui.css) — mismo
  // lenguaje visual del estado en todas las páginas que muestran unidades.
  chipEstadoHtml(estado) {
    const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, s =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[s]));
    const cls = this.ESTADO_LABELS[estado] ? estado : 'desconocido';
    return `<span class="eqpool-chip eqpool-chip-${esc(cls)}">${esc(this.ESTADO_LABELS[estado] || estado || '—')}</span>`;
  },

  // ── Propiedad: ¿el radio es nuestro o del cliente? ───────────────────
  // UNA sola voz en todo el sistema (2026-09-09). Antes había tres
  // vocabularios para lo mismo: "Flota"/"Cliente"/"?" en inventario, "Flota
  // Cecomunica"/"Del cliente" en la ficha del equipo y "Alquiler"/"Del
  // cliente" en el modal de equipos. Con la cuenta manejada POR SERIAL el
  // tipo de contrato (ALQ/PROP) ya no responde la pregunta: esta etiqueta es
  // la única respuesta, y es la MISMA que decide el backend (la devolución
  // nunca reclama un equipo del cliente — functions/src/lib/devolucion.js).
  // La flota se llama "Alquiler" solo cuando está CON el cliente: un radio en
  // bodega no está alquilado a nadie.
  propiedadLabel(e) {
    const obj = e && typeof e === 'object';
    const p = (obj ? e.propiedad : e) || 'desconocida';
    if (p === 'cliente') return 'Del cliente';
    if (p !== 'cecomunica') return 'Sin clasificar';
    const conCliente = obj && [this.ESTADOS.EN_CLIENTE, this.ESTADOS.ASIGNADO].includes(e.estado);
    return conCliente ? 'Alquiler' : 'Flota';
  },
  propiedadTitulo(e) {
    const p = ((e && typeof e === 'object') ? e.propiedad : e) || 'desconocida';
    if (p === 'cliente') return 'Equipo propiedad del cliente — no se recupera al terminar el contrato';
    if (p === 'cecomunica') return 'Equipo de la flota de CECOMUNICA — se recupera al terminar el contrato';
    return 'Propiedad sin clasificar — hay que definirla en la ficha del equipo';
  },
  // Chip de propiedad (clases .eqpool-prop en ceco-ui.css), mismo lenguaje
  // visual del chip de estado.
  chipPropiedadHtml(e) {
    const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, s =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[s]));
    const p = ((e && typeof e === 'object') ? e.propiedad : e) || 'desconocida';
    const cls = ['cliente', 'cecomunica'].includes(p) ? p : 'desconocida';
    return `<span class="eqpool-prop eqpool-prop-${cls}" title="${esc(this.propiedadTitulo(e))}">${esc(this.propiedadLabel(e))}</span>`;
  },
  // Conteo por propiedad de una lista de unidades, para los resúmenes
  // ("5 en alquiler · 3 del cliente").
  resumenPropiedad(items) {
    const r = { alquiler: 0, cliente: 0, sin: 0, total: 0 };
    for (const e of (items || [])) {
      r.total++;
      if (e?.propiedad === 'cliente') r.cliente++;
      else if (e?.propiedad === 'cecomunica') r.alquiler++;
      else r.sin++;
    }
    return r;
  },
  resumenPropiedadTexto(items) {
    const r = this.resumenPropiedad(items);
    if (!r.total) return '';
    const partes = [];
    if (r.alquiler) partes.push(`${r.alquiler} en alquiler`);
    if (r.cliente) partes.push(`${r.cliente} del cliente`);
    if (r.sin) partes.push(`${r.sin} sin clasificar`);
    return partes.join(' · ');
  },

  // Link al kardex de una unidad: Almacén · Existencias con ?serial= abre la
  // ficha (auditoría UX 2026-09-28, P2 #14: equipos.html se absorbió en el
  // espacio Almacén). Ruta absoluta: sirve igual desde la raíz o una carpeta;
  // el segundo argumento se conserva por firma (`desdeRaiz` ya no hace falta).
  // `avanzado: true` lleva a la lista por serial (pestaña Avanzado) con el
  // serial buscado — para editar proveedor/notas o seleccionarlo en un lote.
  kardexUrl(serial, { avanzado = false } = {}) {
    const s = encodeURIComponent((serial || '').toString().trim());
    return avanzado
      ? `/almacen/index.html?tab=serial&serial=${s}`
      : `/almacen/index.html?tab=existencias&serial=${s}`;
  },

  // "Disponible" ≠ "en bodega" (auditoría UX 2026-09-28, P2 #15). Una unidad
  // en bodega NO se ofrece para asignar si el importador la marcó DAÑADA (la
  // marca es la nota que escribe AsistenteImportar: "DAÑADA — reportada por
  // bodega…"; se quita editando la nota), si arrastra una condición
  // particular vigente o si QC la descartó. Esas dos últimas viven en otras
  // colecciones: el llamador pasa lo que ya consultó (Map/Set por serial
  // normalizado). Devuelve el motivo, o null si está disponible.
  esDanada(eq) {
    return /^\s*DA[NÑ]ADA\b/i.test(String(eq?.notas || ''));
  },
  // `clienteId`: el cliente del trabajo. Un radio que trajo un cliente
  // (propietarioCliente) solo está disponible para ESE cliente; sin clienteId
  // (venta, flujos sin cliente) nunca se ofrece.
  motivoNoDisponible(eq, { descartados = null, condiciones = null, clienteId = null } = {}) {
    const dueno = this.propietarioCliente(eq);
    if (dueno && dueno.cliente_id !== clienteId) {
      return `es del cliente ${dueno.cliente_nombre || dueno.cliente_id} (lo trajo para su contrato)`;
    }
    const k = this.normalizarSerial(eq?.serial || eq?.serial_norm || '');
    const dsc = descartados && k ? descartados.get(k) : null;
    if (dsc) {
      return (typeof EquiposDescartadosService !== 'undefined' && EquiposDescartadosService.motivoBloqueo)
        ? EquiposDescartadosService.motivoBloqueo(dsc) : 'descartado en QC';
    }
    if (this.esDanada(eq)) return 'marcada DAÑADA por bodega en el conteo';
    const c = condiciones && k ? condiciones.get(k) : null;
    if (c) return `condición particular: ${String(c.condicion || c || '').slice(0, 60)}`;
    return null;
  },

  // "Cómo llegó aquí" — la unidad entró por un REEMPLAZO.
  //
  // El contrato firmado NO se reescribe (decisión de Alberto, 2026-09-17): sus
  // seriales son los que el cliente firmó. La prueba de que hoy tiene otro
  // radio es la ENTREGA, así que esta línea nombra el radio sustituido, la
  // gestión que lo autorizó y la orden con la que se entregó — que es donde
  // está la firma. Sin esto, el serial del sistema y el del contrato no
  // cuadraban y nadie podía explicar por qué sin abrir el kardex.
  //
  // `reemplazo_origen` lo estampa el trigger onOrdenWriteGestion al registrarse
  // la entrega; `reemplaza_a` solo (unidades anteriores a ese campo) alcanza
  // para nombrar al saliente.
  origenReemplazoHtml(eq, { desdeRaiz = false } = {}) {
    if (!eq?.reemplaza_a && !eq?.reemplazo_origen) return '';
    const o = eq.reemplazo_origen || {};
    const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, c => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const saliente = o.saliente || eq.reemplaza_a || '';
    const base = desdeRaiz ? 'ordenes/index.html' : '../ordenes/index.html';
    const orden = o.orden_entrega_id
      ? ` · entregado con la <a href="${base}?ids=${encodeURIComponent(o.orden_entrega_id)}" onclick="event.stopPropagation()">orden ${esc(o.orden_entrega_id)}</a>`
      : '';
    const gestion = o.gestion_id ? ` (${esc(o.gestion_id)})` : '';
    return `<div class="eq-sub" style="font-size:11.5px; color:var(--fg-3);"
      title="El contrato firmado conserva el serial original; este radio llegó por un reemplazo y la prueba es la entrega">
      sustituye a <span style="font-family:var(--mono, monospace);">${esc(saliente)}</span>${gestion}${orden}</div>`;
  },

  // Chip "pendiente de devolución" (transición renovación/reemplazo). Solo
  // aplica mientras la unidad sigue con el cliente: al registrarse la ENTRADA
  // la unidad pasa a devuelto_revision y el flag deja de mostrarse (no hay
  // limpieza — la condición es computada).
  chipPendienteDevolucionHtml(eq) {
    if (!eq?.pendiente_devolucion) return '';
    if (eq.estado !== this.ESTADOS.EN_CLIENTE && eq.estado !== this.ESTADOS.ASIGNADO) return '';
    return '<span class="eqpool-chip" style="background:#fef3c7;color:#92400e;" title="En transición de renovación/reemplazo — el cliente aún lo tiene; registra su devolución como Entrada">pendiente de devolución</span>';
  },

  async getMovimientos(id) {
    const db = firebase.firestore();
    const snap = await db.collection('equipos_pool').doc(id)
      .collection('movimientos').orderBy('at', 'desc').limit(100).get();
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
  },

  // Conteo de en_bodega agrupado por modelo — para KPIs y conciliación contra
  // inventario_actual. Retorna Map<modeloKey, {modelo_id, modelo_label, n}>.
  // Bodega por modelo: Map<modeloKey, {modelo_id, modelo_label, n}>.
  //
  // Sale del resumen (2026-09-25): antes se leían las ~2,870 fichas de bodega
  // solo para contarlas. Lo usan Almacén · Hoy (la sección de diferencias) y
  // el asistente de conteo (el diff ANTES de guardar). Ninguno de los dos
  // escribe este número: lo MUESTRAN — y es lo único para lo que sirve el
  // resumen, que puede ir un par de segundos atrasado respecto del pool. El
  // asistente guarda solo lo que el usuario tecleó ({modeloId, cantidad}).
  //
  // Verificado contra el pool en producción antes del cambio: cero modelos
  // con diferencia (2,874 fichas). La clave del resumen ES el modeloKey.
  async contarBodegaPorModelo() {
    const resumen = await this.resumenPorModelo();
    if (resumen.length) {
      const porModelo = new Map();
      for (const r of resumen) {
        const n = Number((r.est || {})[this.ESTADOS.EN_BODEGA] || 0);
        if (n) porModelo.set(r.key, { modelo_id: r.modelo_id, modelo_label: r.modelo_label, n });
      }
      return porModelo;
    }
    // Sin resumen (aún sin construir, o vacío por un fallo): el camino viejo,
    // exacto. Más caro, pero una diferencia de inventario mal contada es peor.
    console.warn('[pool] agregados_pool vacío — contando la bodega sobre el pool');
    const enBodega = await this.listar({ estado: this.ESTADOS.EN_BODEGA });
    const porModelo = new Map();
    for (const d of enBodega) {
      const key = this.modeloKey(d.modelo_id, d.modelo_label);
      const cur = porModelo.get(key) || { modelo_id: d.modelo_id, modelo_label: d.modelo_label, n: 0 };
      cur.n++;
      porModelo.set(key, cur);
    }
    return porModelo;
  },

  // "Por clasificar" para la nota de Almacén · Hoy: { n, sinModelo }.
  //
  // La bandeja NO pinta esas fichas, a propósito (es deuda de migración y
  // mostrarla entera sería una lista de reproches): solo dice cuántas son y
  // cuántas sin modelo. Antes se leían las ~1,240 fichas para esos dos números.
  //
  // "Sin modelo" = el grupo `sinmodelo` del resumen: sin modelo_id Y sin
  // etiqueta. Antes se contaba `!modelo_label`, que además incluiría una ficha
  // con modelo_id de catálogo pero sin etiqueta — esa SÍ tiene modelo. Hoy las
  // dos cuentas dan lo mismo (1,043 = 1,043; cero fichas con id sin etiqueta).
  async contarPorClasificar() {
    const resumen = await this.resumenPorModelo();
    if (resumen.length) {
      let n = 0, sinModelo = 0;
      for (const r of resumen) {
        const k = Number((r.est || {})[this.ESTADOS.POR_CLASIFICAR] || 0);
        n += k;
        if (r.key === 'sinmodelo') sinModelo += k;
      }
      return { n, sinModelo };
    }
    console.warn('[pool] agregados_pool vacío — contando "por clasificar" sobre el pool');
    const docs = await this.listar({ estado: this.ESTADOS.POR_CLASIFICAR });
    return { n: docs.length, sinModelo: docs.filter(d => !d.modelo_id && !d.modelo_label).length };
  },

  // ── Alta (con failsafe de colisión) ──────────────────────────────────

  // Alta de UNA unidad. Transaccional:
  //   · el ID limpio no existe            → se crea con ID = serial_norm
  //   · existe con el MISMO modelo        → error 'serial-existe'
  //   · existe con OTRO modelo (colisión) → doc sufijado `${serial}__${modeloKey}`
  //     y ambos docs quedan serial_compartido:true
  // Retorna { id, colision }.
  async agregar({ serial, modelo_id = null, modelo_label = '', condicion = 'nuevo',
                  estado = null, asignacion = null, proveedor = '', notas = '',
                  origen = 'bodega' }, user) {
    const norm = this.normalizarSerial(serial);
    if (!this.esSerialValido(norm)) {
      const e = new Error('Serial inválido'); e.code = 'serial-invalido'; throw e;
    }
    const db = firebase.firestore();
    const limpioRef = db.collection('equipos_pool').doc(norm);
    const estadoFinal = estado || this.ESTADOS.EN_BODEGA;

    return db.runTransaction(async tx => {
      const limpio = await tx.get(limpioRef);

      let ref = limpioRef;
      let colision = false;

      if (limpio.exists) {
        if (this._mismoModelo(limpio.data(), modelo_id, modelo_label)) {
          const e = new Error(`El serial ${norm} ya está registrado en este modelo`);
          e.code = 'serial-existe'; throw e;
        }
        // Colisión legítima entre modelos → failsafe con ID sufijado.
        const sufijadoRef = db.collection('equipos_pool')
          .doc(`${norm}__${this.modeloKey(modelo_id, modelo_label)}`);
        const sufijado = await tx.get(sufijadoRef);
        if (sufijado.exists) {
          const e = new Error(`El serial ${norm} ya está registrado en este modelo`);
          e.code = 'serial-existe'; throw e;
        }
        ref = sufijadoRef;
        colision = true;
        tx.update(limpioRef, { serial_compartido: true, ...this._autoria(user) });
      }

      const doc = this._docNuevo({
        serial, serial_norm: norm, modelo_id, modelo_label, condicion,
        estado: estadoFinal, asignacion, proveedor, notas,
      }, origen, user);
      if (colision) doc.serial_compartido = true;
      tx.set(ref, doc);
      tx.set(ref.collection('movimientos').doc(), this._movimiento({
        tipo: estadoFinal === this.ESTADOS.EN_BODEGA ? 'ingreso_bodega' : 'migracion',
        a_estado: estadoFinal,
        notas: colision ? 'Alta con colisión de serial entre modelos' : '',
      }, user));
      return { id: ref.id, colision };
    });
  },

  // Separa los seriales que YA existen en dos grupos: los del mismo modelo
  // (nada que hacer) y los que chocan con otro modelo. Pura a propósito —
  // poolColisionRecepcion.test.js la ejercita sin Firestore.
  //
  // La colisión tiene dos causas que se ven idénticas y terminan distinto:
  //   · serie realmente compartida entre modelos (Kenwood NX-420 / NX-920):
  //     son dos radios físicos → la ficha aparte es correcta.
  //   · modelo mal capturado en el conteo: es el MISMO radio → la ficha aparte
  //     duplica el inventario (2026-07/08: 8 fichas así, 5 en circulación y
  //     una llegó a facturarse).
  // El sistema no puede distinguirlas; quien cuenta, sí. Por eso se devuelven
  // para que la UI pregunte en vez de partir la ficha en silencio.
  clasificarColisiones(items, existentesData, modeloId, modeloLabel) {
    const mismoModelo = [], colisiones = [];
    for (const v of items || []) {
      const data = existentesData.get(v.norm);
      if (!data) continue;
      if (this._mismoModelo(data, modeloId, modeloLabel)) {
        mismoModelo.push(v);
      } else {
        colisiones.push({
          serial: v.raw, norm: v.norm,
          modelo_existente: (data.modelo_label || '').trim() || '(sin modelo)',
          estado_existente: data.estado || '',
        });
      }
    }
    return { mismoModelo, colisiones };
  },

  // Estados desde los que un conteo físico PUEDE traer una unidad de vuelta a
  // bodega. Son las ubicaciones que el sistema cree saber y el estante
  // desmiente. Fuera quedan a propósito:
  //   · baja / vendido → resucitar por una caja de pegado es demasiado; tienen
  //     su propio flujo (revivir) y una decisión detrás.
  //   · devuelto_revision → físicamente SÍ está en el estante, pero sale a
  //     bodega cuando el taller le da "Inspección OK"; adelantarlo la pondría
  //     disponible para entrega sin revisar (convención 2026-08-05).
  REUBICABLES_DESDE: ['asignado_contrato', 'en_cliente', 'en_taller', 'por_clasificar'],

  // De los seriales que YA tienen ficha del mismo modelo, cuáles hay que mover.
  // Pura a propósito, igual que clasificarColisiones.
  //
  // Existe porque la recepción masiva sólo daba de alta lo que NO existía: un
  // conteo de 44 radios que ya tenían ficha decía "44 ya existían" y no movía
  // nada, con lo que bodega no tenía forma de corregir el inventario desde el
  // app (agosto 2026 — los conteos salían por script).
  clasificarReubicacion(items, existentesData) {
    const enBodega = [], reubicables = [], bloqueados = [];
    for (const v of items || []) {
      const data = existentesData.get(v.norm);
      if (!data) continue;
      const estado = data.estado || '';
      if (estado === this.ESTADOS.EN_BODEGA) { enBodega.push(v); continue; }
      const info = {
        serial: v.raw, norm: v.norm, estado,
        cliente: (data.asignacion && data.asignacion.cliente_nombre) || '',
        contrato: (data.asignacion && data.asignacion.contrato_id) || '',
      };
      if (this.REUBICABLES_DESDE.includes(estado)) reubicables.push(info);
      else bloqueados.push(info);
    }
    return { enBodega, reubicables, bloqueados };
  },

  // De lo que YA está en bodega, cuáles tienen la ficha sin modelo. Pura, igual
  // que sus dos hermanas.
  //
  // Una ficha sin modelo es invisible para el inventario: todas las vistas
  // agrupan por `modeloKey`, así que cae en un cubo "(sin modelo)" y no suma
  // bajo ninguno. Contarla tampoco lo arreglaba — `clasificarReubicacion` la
  // manda a `enBodega`, que no escribe nada, y el conteo respondía "ya estaba"
  // dejando el hueco igual. Bodega lo reportó al revés: "está en bodega y en
  // sistema, pero no me deja verificar y no suma en el total".
  //
  // Nacen así las fichas de `migracion_poc` (el device de la plataforma POC no
  // trae modelo): 2,399 en total, 54 de ellas en bodega — corregidas por script
  // el 2026-08-11 cruzándolas contra órdenes y contratos.
  //
  // Completar el modelo es ADOPTAR, no reclasificar: `clasificarColisiones` ya
  // apartó todo lo que tiene OTRO modelo, así que aquí nunca se pisa un dato.
  clasificarSinModelo(items, existentesData) {
    return (items || []).filter(v => {
      const d = existentesData.get(v.norm);
      return !!d && !d.modelo_id && !(d.modelo_label || '').toString().trim();
    });
  },

  // ── Equipos que TRAE el cliente (2026-10-07) ──────────────────────────
  // Un cliente con radios propios que se meten a su contrato (línea "Del
  // cliente"). Bodega los registra en Almacén · Más: quedan EN BODEGA porque
  // físicamente están en el estante (se programan y se entregan como
  // cualquiera), pero con `propiedad: 'cliente'` y `propietario` — el dueño.
  // `propietario` es lo que los aparta del estante de Cecomunica: solo se
  // ofrecen y se asignan en contratos/gestiones de ESE cliente
  // (motivoNoDisponible) y solo en líneas "Del cliente" (Asignar).
  //
  // Clientes con ficha previa (un radio que pasó por taller, uno que nos
  // compró): se traen a bodega con el dueño puesto, salvo que la ficha diga
  // que es flota nuestra, que está en un contrato o en una orden, o que es de
  // OTRO cliente — eso no lo decide bodega desde aquí.
  //
  // Pura: devuelve { nuevos, reclamables, yaEstaban, bloqueados:[{serial, motivo}] }.
  // `porNorm` = Map(norm → docs[]) de findBySeriales.
  DESDE_CLIENTE_RECLAMABLE: ['en_bodega', 'en_cliente', 'vendido', 'no_retirado', 'por_clasificar'],
  clasificarDelCliente(items, porNorm, { modelo_id = null, modelo_label = '', cliente_id = '' } = {}) {
    const out = { nuevos: [], reclamables: [], yaEstaban: [], bloqueados: [] };
    const label = (e) => this.ESTADO_LABELS[e] || e || 'sin estado';
    for (const v of items || []) {
      const docs = porNorm.get(v.norm) || [];
      if (!docs.length) { out.nuevos.push(v); continue; }
      const d = docs.find(x => this._mismoModelo(x, modelo_id, modelo_label));
      if (!d) {
        out.bloqueados.push({ serial: v.raw, motivo: `ya existe como ${docs.map(x => x.modelo_label || 'sin modelo').join(', ')} — revisa el modelo` });
        continue;
      }
      const dueno = d.propietario?.cliente_id || d.venta?.cliente_id || d.asignacion?.cliente_id || '';
      const duenoNombre = d.propietario?.cliente_nombre || d.venta?.cliente_nombre || d.asignacion?.cliente_nombre || '';
      if (d.estado === this.ESTADOS.EN_BODEGA && d.propiedad === 'cliente' && dueno === cliente_id) {
        out.yaEstaban.push({ ...v, id: d.id }); continue;
      }
      if (d.propiedad === 'cecomunica') {
        out.bloqueados.push({ serial: v.raw, motivo: `figura como flota de Cecomunica (${label(d.estado)}). Si de verdad es del cliente, lo corrige administración en la ficha del equipo` });
        continue;
      }
      if (d.asignacion?.contrato_doc_id && [this.ESTADOS.ASIGNADO, this.ESTADOS.EN_CLIENTE].includes(d.estado)) {
        out.bloqueados.push({ serial: v.raw, motivo: `está en el contrato ${d.asignacion.contrato_id || ''} de ${d.asignacion.cliente_nombre || 'otro cliente'}`.replace('  ', ' ') });
        continue;
      }
      if (!this.DESDE_CLIENTE_RECLAMABLE.includes(d.estado)) {
        out.bloqueados.push({ serial: v.raw, motivo: `está ${label(d.estado)}${d.orden_actual_id ? ` (orden ${d.orden_actual_id})` : ''}` });
        continue;
      }
      if (dueno && cliente_id && dueno !== cliente_id) {
        out.bloqueados.push({ serial: v.raw, motivo: `figura de otro cliente: ${duenoNombre || dueno}` });
        continue;
      }
      out.reclamables.push({ ...v, id: d.id, estado: d.estado });
    }
    return out;
  },

  // Registra en bodega los radios que trae el cliente (ver clasificarDelCliente).
  // Retorna { nuevos, reclamados, existentes, bloqueados, invalidos_lista, repetidos_lista }.
  async registrarDelCliente(seriales, { modelo_id = null, modelo_label = '', condicion = 'nuevo',
                                        cliente_id, cliente_nombre = '', notas = '' }, user) {
    if (!cliente_id) { const e = new Error('Falta el cliente dueño de los equipos'); e.code = 'sin-cliente'; throw e; }
    const db = firebase.firestore();
    const res = { nuevos: 0, reclamados: 0, existentes: 0, bloqueados: [],
                  invalidos_lista: [], repetidos_lista: [] };
    const vistos = new Set();
    const validos = [];
    for (const raw of seriales || []) {
      const norm = this.normalizarSerial(raw);
      if (!this.esSerialValido(norm)) { res.invalidos_lista.push((raw ?? '').toString().trim()); continue; }
      if (vistos.has(norm)) { if (!res.repetidos_lista.includes(norm)) res.repetidos_lista.push(norm); continue; }
      vistos.add(norm);
      validos.push({ raw: (raw || '').toString().trim(), norm });
    }
    if (!validos.length) return res;

    const porNorm = await this.findBySeriales(validos.map(v => v.norm));
    const cls = this.clasificarDelCliente(validos, porNorm, { modelo_id, modelo_label, cliente_id });
    res.bloqueados = cls.bloqueados;
    res.existentes = cls.yaEstaban.length;

    const propietario = {
      cliente_id, cliente_nombre: (cliente_nombre || '').toString().trim(),
      registrado_at: firebase.firestore.FieldValue.serverTimestamp(),
      registrado_por: user?.uid || null, registrado_por_email: user?.email || null,
    };
    const nota = `Equipo del cliente ${propietario.cliente_nombre || cliente_id}: lo trae para su contrato.`
      + (notas ? ` ${notas}` : '');

    for (let i = 0; i < cls.nuevos.length; i += 200) {
      const batch = db.batch();
      for (const v of cls.nuevos.slice(i, i + 200)) {
        const ref = db.collection('equipos_pool').doc(v.norm);
        batch.set(ref, { ...this._docNuevo({
          serial: v.raw, serial_norm: v.norm, modelo_id, modelo_label, condicion,
          estado: this.ESTADOS.EN_BODEGA, propiedad: 'cliente', notas,
        }, 'cliente', user), propietario });
        batch.set(ref.collection('movimientos').doc(), this._movimiento({
          tipo: 'ingreso_cliente', a_estado: this.ESTADOS.EN_BODEGA, notas: nota,
        }, user));
      }
      await batch.commit();
      res.nuevos += Math.min(200, cls.nuevos.length - i);
    }

    // Fichas que ya existían: transacción por unidad, re-verificando el estado
    // (otra sesión pudo moverla entre la consulta y aquí).
    for (const v of cls.reclamables) {
      try {
        await this.cambiarEstado(v.id, this.ESTADOS.EN_BODEGA, {
          esperado: v.estado, tipo: 'ingreso_cliente', notas: nota,
          extra: {
            propiedad: 'cliente', propietario, asignacion: null, orden_actual_id: null,
            verificado: true, ingreso_bodega_at: firebase.firestore.FieldValue.serverTimestamp(),
            pendiente_devolucion: firebase.firestore.FieldValue.delete(),
          },
        }, user);
        res.reclamados++;
      } catch (e) {
        res.bloqueados.push({ serial: v.raw, motivo: e.message || String(e) });
      }
    }
    return res;
  },

  // ¿Es un radio del cliente apartado en bodega (registrado por "Equipos del
  // cliente")? Devuelve { cliente_id, cliente_nombre } o null.
  propietarioCliente(eq) {
    if (!eq || eq.propiedad !== 'cliente' || !eq.propietario?.cliente_id) return null;
    return { cliente_id: eq.propietario.cliente_id, cliente_nombre: eq.propietario.cliente_nombre || '' };
  },

  // Recepción masiva de un modelo (pegado multilínea / lector de código de
  // barras / import Excel / toma física). Dedup contra la colección con
  // documentId() in (patrón sim_cards); los seriales que ya existen se
  // clasifican con `clasificarColisiones`.
  //
  // Las colisiones NO se escriben en la primera pasada: vuelven en
  // `colisiones_pendientes` para que la UI las confirme una por una. Con
  // `confirmarColisiones: true` (segunda llamada) sí se crean, sufijadas.
  //
  // Los seriales que ya tienen ficha del MISMO modelo pero no están en bodega
  // vuelven igual en `reubicables_pendientes`: contar un radio es afirmar dónde
  // está, así que la UI lo pregunta y con `confirmarReubicacion: true` se los
  // trae a bodega por `corregirABodega` (la misma función que usa la acción en
  // lote de la página — nunca una segunda ruta de escritura).
  // Los que ya están en bodega con la ficha SIN modelo se completan sin
  // preguntar (`clasificarSinModelo`): no hay dato que pisar y era el único
  // caso en que contar una unidad no cambiaba nada.
  // Retorna { nuevos, existentes, colisiones, invalidos, repetidos, reubicados,
  //           modelo_completado, colisiones_pendientes, reubicables_pendientes,
  //           bloqueados, invalidos_lista, repetidos_lista }.
  // `repetidos` va APARTE de `invalidos` desde la auditoría UX 2026-09-28
  // (T12): antes se sumaban juntos y "3 inválidos" podía ser un serial
  // escaneado dos veces, que no es un error del serial.
  async recibir(seriales, { modelo_id = null, modelo_label = '', condicion = 'nuevo',
                            proveedor = '', notas = '', origen = 'bodega',
                            confirmarColisiones = false, confirmarReubicacion = false,
                            motivo = '' }, user, onProgress = null) {
    const db = firebase.firestore();
    const resultado = { nuevos: 0, existentes: 0, colisiones: 0, invalidos: 0, repetidos: 0, reubicados: 0,
      modelo_completado: 0,
      colisiones_pendientes: [], reubicables_pendientes: [], bloqueados: [],
      invalidos_lista: [], repetidos_lista: [] };

    const vistos = new Set();
    const validos = [];
    for (const raw of seriales || []) {
      const norm = this.normalizarSerial(raw);
      if (!this.esSerialValido(norm)) {
        resultado.invalidos++;
        resultado.invalidos_lista.push((raw ?? '').toString().trim());
        continue;
      }
      if (vistos.has(norm)) {
        resultado.repetidos++;
        if (!resultado.repetidos_lista.includes(norm)) resultado.repetidos_lista.push(norm);
        continue;
      }
      vistos.add(norm);
      validos.push({ raw: (raw || '').toString().trim(), norm });
    }
    if (!validos.length) return resultado;

    // Existencia del ID limpio en chunks de 10 (1 lectura por chunk). Se
    // guardan los datos, no solo el id: el modelo de la ficha existente decide
    // si esto es una colisión que hay que consultar.
    const existentes = new Map();
    const chunks = [];
    for (let i = 0; i < validos.length; i += 10) {
      chunks.push(validos.slice(i, i + 10).map(v => v.norm));
    }
    const snaps = await Promise.all(chunks.map(ids =>
      db.collection('equipos_pool')
        .where(firebase.firestore.FieldPath.documentId(), 'in', ids).get()
    ));
    snaps.forEach(snap => snap.docs.forEach(d => existentes.set(d.id, d.data())));

    // Los inexistentes entran en batches (doc + movimiento = 2 writes c/u).
    const nuevos = validos.filter(v => !existentes.has(v.norm));
    const CHUNK = 200;
    for (let i = 0; i < nuevos.length; i += CHUNK) {
      const batch = db.batch();
      for (const v of nuevos.slice(i, i + CHUNK)) {
        const ref = db.collection('equipos_pool').doc(v.norm);
        batch.set(ref, this._docNuevo({
          serial: v.raw, serial_norm: v.norm, modelo_id, modelo_label,
          condicion, estado: this.ESTADOS.EN_BODEGA, proveedor, notas,
        }, origen, user));
        batch.set(ref.collection('movimientos').doc(), this._movimiento({
          tipo: 'ingreso_bodega', a_estado: this.ESTADOS.EN_BODEGA,
          notas: origen === 'toma_fisica' ? 'Toma física inicial' : '',
        }, user));
      }
      await batch.commit();
      resultado.nuevos += Math.min(CHUNK, nuevos.length - i);
      if (onProgress) onProgress(resultado.nuevos, validos.length, 'guardando');
    }

    // Los que ya existen: mismo modelo = nada que hacer; modelo distinto =
    // decisión de quien cuenta.
    const yaEstaban = validos.filter(x => existentes.has(x.norm));
    const { mismoModelo, colisiones } = this.clasificarColisiones(
      yaEstaban, existentes, modelo_id, modelo_label);

    // Del mismo modelo: las que ya están en bodega no dan trabajo; las que el
    // sistema tenía en otro lado hay que traerlas — con confirmación.
    const { enBodega, reubicables, bloqueados } =
      this.clasificarReubicacion(mismoModelo, existentes);
    resultado.existentes += enBodega.length;
    resultado.bloqueados = bloqueados;

    // Fichas sin modelo que el conteo puede completar. Se juntan las dos vías:
    // lo que ya estaba en bodega, y lo que la reubicación acaba de traer
    // (`corregirABodega` mueve la unidad pero no le pone modelo).
    const completar = (modelo_id || modelo_label)
      ? this.clasificarSinModelo(enBodega, existentes) : [];

    if (confirmarReubicacion) {
      const nota = motivo || 'Toma física de bodega: la unidad está en el estante';
      for (const v of reubicables) {
        try {
          await this.corregirABodega(v.norm, nota, user);
          resultado.reubicados++;
          if (modelo_id || modelo_label) completar.push(...this.clasificarSinModelo([v], existentes));
        } catch (e) {
          // Otra sesión pudo moverla entre el conteo y la confirmación: se
          // reporta como bloqueada en vez de tumbar la tanda entera.
          bloqueados.push({ ...v, error: e.message || String(e) });
        }
        if (onProgress) onProgress(resultado.reubicados, reubicables.length, 'reubicando');
      }
    } else {
      resultado.reubicables_pendientes = reubicables;
    }

    // Completar el modelo no se pregunta: no se pisa ningún dato (las fichas
    // con OTRO modelo ya salieron por `clasificarColisiones`) y sin esto contar
    // la unidad no cambiaba nada. Queda en el kardex como cualquier corrección.
    for (let i = 0; i < completar.length; i += 200) {
      const batch = db.batch();
      for (const v of completar.slice(i, i + 200)) {
        const ref = db.collection('equipos_pool').doc(v.norm);
        batch.update(ref, { modelo_id, modelo_label, condicion, ...this._autoria(user) });
        batch.set(ref.collection('movimientos').doc(), this._movimiento({
          tipo: 'correccion_modelo',
          de_estado: this.ESTADOS.EN_BODEGA, a_estado: this.ESTADOS.EN_BODEGA,
          notas: `Modelo completado por el conteo: ${modelo_label || modelo_id} (${condicion}).`
            + ' La ficha no tenía modelo.',
        }, user));
      }
      await batch.commit();
      resultado.modelo_completado += Math.min(200, completar.length - i);
    }

    if (!confirmarColisiones) {
      resultado.colisiones_pendientes = colisiones;
      return resultado;
    }

    // Confirmadas: se crean sufijadas por el failsafe de `agregar` (una a una,
    // en transacción — puede haber ya una sufijada de ese mismo modelo).
    for (const c of colisiones) {
      try {
        const r = await this.agregar({
          serial: c.serial, modelo_id, modelo_label, condicion, proveedor, notas, origen,
        }, user);
        if (r.colision) resultado.colisiones++; else resultado.nuevos++;
      } catch (e) {
        if (e.code === 'serial-existe') resultado.existentes++;
        else throw e;
      }
    }
    return resultado;
  },

  // ── Transiciones ─────────────────────────────────────────────────────

  // Transición genérica con movimiento en la misma transacción. `esperado`
  // (opcional) re-verifica el estado actual — dos usuarias no pueden tomar la
  // misma unidad (lanza 'estado-cambio' si otro la movió primero).
  async cambiarEstado(id, aEstado, { esperado = null, tipo = null, ref = null,
                                     notas = '', extra = {} } = {}, user) {
    const db = firebase.firestore();
    const docRef = db.collection('equipos_pool').doc(id);
    return db.runTransaction(async tx => {
      const snap = await tx.get(docRef);
      if (!snap.exists) { const e = new Error('El equipo no existe en el pool'); e.code = 'no-existe'; throw e; }
      const de = snap.data().estado;
      if (esperado && de !== esperado) {
        const e = new Error(`El equipo ya no está "${this.ESTADO_LABELS[esperado] || esperado}" (ahora: ${this.ESTADO_LABELS[de] || de})`);
        e.code = 'estado-cambio'; throw e;
      }
      // Un radio que salió con un técnico a una visita solo se mueve por sus
      // dos puertas (callables): bodega lo recibe de vuelta o el técnico lo
      // deja en sitio. Movido a mano desde aquí, la visita lo seguiría
      // mostrando como "llevado" y la ficha conservaría `salida_visita`.
      if (de === this.ESTADOS.CON_TECNICO) {
        const v = snap.data().salida_visita?.orden_id;
        const e = new Error(`Este radio salió con un técnico${v ? ` a la visita ${v}` : ''}. Recíbelo en Almacén → Hoy → "Recibir de vuelta"; si se dejó con el cliente, el técnico lo registra en la visita.`);
        e.code = 'con-tecnico'; throw e;
      }
      tx.update(docRef, { estado: aEstado, ...extra, ...this._autoria(user) });
      tx.set(docRef.collection('movimientos').doc(), this._movimiento({
        tipo: tipo || 'cambio_estado', de_estado: de, a_estado: aEstado, ref, notas,
      }, user));
      return { de, a: aEstado };
    });
  },

  // Reserva una unidad en_bodega para un contrato (picker "Tomar del pool").
  // `contrato` = { contrato_doc_id, contrato_id, cliente_id, cliente_nombre }.
  async asignarAContrato(id, contrato, user) {
    return this.cambiarEstado(id, this.ESTADOS.ASIGNADO, {
      esperado: this.ESTADOS.EN_BODEGA,
      tipo: 'asignacion_contrato',
      ref: { tipo: 'contrato', id: contrato.contrato_doc_id, label: contrato.contrato_id || '' },
      extra: {
        asignacion: {
          contrato_doc_id: contrato.contrato_doc_id,
          contrato_id:     contrato.contrato_id || '',
          cliente_id:      contrato.cliente_id || '',
          cliente_nombre:  contrato.cliente_nombre || '',
        },
      },
    }, user);
  },

  // Devuelve una unidad al pool (se soltó de un contrato, o pasó inspección).
  // Limpia pendiente_devolucion: la unidad ya regresó, el flag de los mapeos
  // de transición cumplió su propósito.
  // "Una familia, dos filas" (2026-09-07, decisión de Alberto): un radio que
  // pasa la inspección al volver es refurbished → además de `condicion:
  // reuso` se REPUNTA a la fila -R de su familia (modelo_id + label), para
  // que stock, Anexo A y facturación vean lo mismo. Si la página no cargó
  // ModeloFamilia/ModelosService, o la familia no tiene fila -R, solo cambia
  // la condición (y queda `familia_sin_fila_r` para el reporte de salud).
  // `esperado` (opcional, auditoría UX 2026-09-28): el estado en que DEBE
  // estar la unidad para liberarla. Lo pasa la inspección en lote para que una
  // unidad que cambió entre la carga y el clic (o que entró al taller) no se
  // regrese a bodega por encima; la transacción de cambiarEstado lo verifica.
  // `aunDescartado` (Solangel 2026-11-26): un radio que el taller descartó NO
  // se libera por inercia. Sin la bandera, liberar() lo rechaza con
  // code 'descartado' — así un lote lo salta y lo reporta. La pantalla de una
  // sola unidad pregunta antes (EquiposDescartadosService.confirmarLiberacion)
  // y pasa la bandera solo si bodega confirmó a sabiendas. Casos MAS VIDA
  // B6711370 y Medicina Legal 26814A0951: liberados sin saber del descarte.
  // `liberado_at` marca la decisión: un descarte anterior ya no frena.
  async liberar(id, { ref = null, notas = '', esperado = null, aunDescartado = false } = {}, user) {
    const extra = { asignacion: null, orden_actual_id: null, condicion: 'reuso',
                    pendiente_devolucion: firebase.firestore.FieldValue.delete(),
                    liberado_at: firebase.firestore.FieldValue.serverTimestamp() };
    let notaR = '';
    let ficha = null;
    try {
      const s = await firebase.firestore().collection('equipos_pool').doc(id).get();
      ficha = s.exists ? { id: s.id, ...s.data() } : null;
    } catch (e) { console.warn('[pool.liberar] no se pudo leer la ficha:', e?.message || e); }
    if (ficha && window.EquiposDescartadosService) {
      const d = await EquiposDescartadosService.vigentePara(ficha);
      if (d && !aunDescartado) {
        const e = new Error(`Descartado por el taller ${EquiposDescartadosService.detalleDescarte(d)} — se da de baja, no se libera`);
        e.code = 'descartado'; throw e;
      }
      if (d) notas = [notas, `Liberado a sabiendas: el taller lo había descartado ${EquiposDescartadosService.detalleDescarte(d)}`]
        .filter(Boolean).join(' — ').slice(0, 300);
    }
    try {
      if (window.ModeloFamilia && window.ModelosService?.catalogo) {
        await ModelosService.catalogo();
        const eq = ficha;
        const filaR = eq ? ModeloFamilia.filaRefurbishedDe({ modelo_id: eq.modelo_id, modelo_label: eq.modelo_label }) : null;
        if (filaR && eq.modelo_id !== filaR.id) {
          extra.modelo_id = filaR.id;
          extra.modelo_label = `${filaR.marca || ''} ${filaR.modelo || ''}`.trim();
          extra.familia_sin_fila_r = firebase.firestore.FieldValue.delete();
          notaR = `Refurbished: pasa a ${extra.modelo_label}${eq.modelo_label ? ` (antes ${eq.modelo_label})` : ''}`;
        } else if (eq && !filaR && eq.modelo_id) {
          extra.familia_sin_fila_r = true;
        }
      }
    } catch (e) { console.warn('[pool.liberar] sin repunte a fila -R:', e?.message || e); }
    return this.cambiarEstado(id, this.ESTADOS.EN_BODEGA, {
      esperado, tipo: 'liberacion', ref, notas: [notas, notaR].filter(Boolean).join(' — '),
      extra,
    }, user);
  },

  // `esperado` (auditoría de módulos 2026-09-30, B4): el estado que la
  // pantalla vio al ofrecer la acción; si otra pestaña movió la unidad
  // mientras tanto, la transacción lanza 'estado-cambio' en vez de pisarla.
  async darDeBaja(id, motivo, user, { esperado = null } = {}) {
    return this.cambiarEstado(id, this.ESTADOS.BAJA, {
      esperado, tipo: 'baja', notas: motivo,
      extra: { baja_motivo: motivo, asignacion: null, orden_actual_id: null,
               pendiente_devolucion: firebase.firestore.FieldValue.delete() },
    }, user);
  },

  // Reversa de una baja registrada por error: la unidad regresa a bodega como
  // disponible. `esperado: BAJA` — solo se revive lo que está de baja. La baja
  // ya limpió asignación/orden, así que si la unidad seguía comprometida hay
  // que re-asignarla por el flujo normal. El kardex conserva la baja y esta
  // reactivación: la historia completa queda a la vista.
  async reactivar(id, motivo, user) {
    return this.cambiarEstado(id, this.ESTADOS.EN_BODEGA, {
      esperado: this.ESTADOS.BAJA,
      tipo: 'reactivacion', notas: motivo,
      extra: { baja_motivo: null },
    }, user);
  },

  // Corrección de un estado heredado mal por la migración por contacto: el
  // dato fuente estaba viejo (POC nunca devuelto, typo de serial en contrato,
  // orden que no se cerró) y la unidad REALMENTE está en bodega. Único destino
  // permitido: en_bodega — cualquier otro estado real se registra por su flujo
  // normal (seriales de contrato / orden / device POC), que arma los vínculos
  // correctos y pisa el estado heredado en la dirección correcta. Limpia los
  // vínculos falsos, deja movimiento 'correccion_migracion' y marca la unidad
  // como verificada (corregir el estado ES verificarla). No toca `condicion`:
  // la unidad nunca salió de bodega.
  //
  // Excepción (2026-10-01): el radio que un REEMPLAZO sacó de su contrato y
  // que sigue pegado a ESE contrato no va a bodega sino a revisión. Salió por
  // daño: "en bodega" lo ofrecía para alquilar (SERV20260918-01, 22806A0291/
  // 0294 — 12 días disponibles tras una corrección a mano). El resultado trae
  // `a_revision` y el entrante para que quien llama lo diga.
  // `esperado` (B4): ver darDeBaja.
  async corregirABodega(id, motivo, user, { esperado = null } = {}) {
    const entrante = await this._sustituidoEnSuContrato(id).catch(() => null);
    if (entrante) {
      const r = await this.cambiarEstado(id, this.ESTADOS.DEVUELTO, {
        esperado, tipo: 'correccion_migracion',
        notas: `${motivo} — a revisión y no a bodega: lo sustituyó ${entrante} en un reemplazo`,
        extra: { asignacion: null, poc_device_id: null, orden_actual_id: null,
                 pendiente_devolucion: firebase.firestore.FieldValue.delete() },
      }, user);
      return { ...r, a_revision: true, entrante };
    }
    return this.cambiarEstado(id, this.ESTADOS.EN_BODEGA, {
      esperado, tipo: 'correccion_migracion', notas: motivo,
      extra: { asignacion: null, poc_device_id: null, orden_actual_id: null,
               verificado: true,
               pendiente_devolucion: firebase.firestore.FieldValue.delete() },
    }, user);
  },

  // ¿Un reemplazo sacó este radio del MISMO contrato al que sigue pegado? La
  // prueba es el entrante: `reemplaza_a` + `reemplazo_origen.contrato_doc_id`
  // (los estampa onOrdenWriteGestion al entregarlo). Devuelve su serial o null.
  async _sustituidoEnSuContrato(id) {
    const db = firebase.firestore();
    const snap = await db.collection('equipos_pool').doc(id).get();
    const d = snap.exists ? snap.data() : null;
    const cid = d?.asignacion?.contrato_doc_id;
    if (!cid || ![this.ESTADOS.EN_CLIENTE, this.ESTADOS.ASIGNADO].includes(d.estado)) return null;
    const q = await db.collection('equipos_pool').where('reemplaza_a', '==', id).limit(5).get();
    const ent = q.docs.find(x => x.data()?.reemplazo_origen?.contrato_doc_id === cid);
    return ent ? (ent.data().serial || ent.id) : null;
  },

  // ── Corregir ubicación (bodega, 2026-10-07) ─────────────────────────────
  // Hasta hoy la única corrección de bodega era "Corregir a bodega": cuando el
  // radio estaba en la calle (LIGO, INNOVACIÓN, CEMENTO BAYANO, CONCORD), la
  // corrección lo dejaba DISPONIBLE y el siguiente contrato se lo llevaba en
  // papel. Aquí bodega declara dónde está el radio de verdad — lo tiene o no
  // lo tiene en el estante; no se deduce —, con motivo y kardex `reubicacion`
  // (NO `correccion_*`: para `reubicadaTrasEntrada` esto SÍ mueve el radio, y
  // así una ENTRADA vieja que se cierre después no lo devuelve a bodega).
  //
  //   destino: 'en_bodega' | 'en_cliente' | 'devuelto_revision' | 'en_taller'
  //   cliente: { id, nombre }  (en_cliente)   orden: { id, numero } (en_taller)
  //
  // Lo que NO hace: amarrar el radio a un contrato. Si ya colgaba de uno y el
  // cliente es el mismo, el vínculo se conserva; si no, queda en custodia del
  // cliente y el contrato se liga por Almacén · Asignar (el camino pool←contrato
  // tiene UN dueño: la fila de seriales del contrato y onSerialWrite).
  DESTINOS_UBICACION: {
    en_bodega:         'En bodega (en el estante)',
    en_cliente:        'Con el cliente',
    devuelto_revision: 'Devuelto, por revisar (lo decide el taller)',
    en_taller:         'En taller, con una orden abierta',
  },
  async corregirUbicacion(id, { destino, motivo = '', cliente = null, orden = null } = {}, user) {
    const E = this.ESTADOS;
    const db = firebase.firestore();
    const snap = await db.collection('equipos_pool').doc(id).get();
    if (!snap.exists) { const e = new Error('El equipo no existe en el pool'); e.code = 'no-existe'; throw e; }
    const eq = { id: snap.id, ...snap.data() };
    if (!this.DESTINOS_UBICACION[destino]) throw new Error(`Destino desconocido: ${destino}`);
    if ([E.VENDIDO, E.BAJA].includes(eq.estado)) {
      const e = new Error(`Un radio ${this.ESTADO_LABELS[eq.estado] || eq.estado} no se reubica desde aquí: usa "Anular venta" o "Reactivar".`);
      e.code = 'estado-no-reubicable'; throw e;
    }
    // Un radio que cuelga de una gestión viva (aumento/demo/reemplazo asignado
    // pero no entregado) se corrige desde la gestión: ahí viajan la OS y los
    // seriales declarados; moverlo suelto dejaría la gestión diciendo otra cosa.
    const gid = eq.asignacion?.gestion_doc_id;
    if (gid && destino !== 'en_cliente') {
      const g = await db.collection('gestiones').doc(gid).get().catch(() => null);
      const estadoG = g?.exists ? g.data().estado : null;
      if (estadoG && !['cerrada', 'anulada'].includes(estadoG)) {
        const e = new Error(`Este radio está asignado en la gestión ${g.data().numero || gid} (${estadoG}). Corrígelo desde el expediente con "Corregir seriales…".`);
        e.code = 'gestion-viva'; e.gestion_id = gid; e.gestion_numero = g.data().numero || ''; throw e;
      }
    }
    const motivoTxt = (motivo || '').trim() || 'Ubicación corregida por bodega';
    const esperado = eq.estado || null;
    const FV = firebase.firestore.FieldValue;

    if (destino === 'en_bodega') {
      return this.corregirABodega(id, motivoTxt, user, { esperado });
    }
    if (destino === 'devuelto_revision') {
      const r = await this.cambiarEstado(id, E.DEVUELTO, {
        esperado, tipo: 'reubicacion',
        notas: `${motivoTxt} — a revisión: lo decide el taller`,
        extra: { asignacion: null, poc_device_id: null, orden_actual_id: null, verificado: false,
                 pendiente_devolucion: FV.delete() },
      }, user);
      return { ...r, destino };
    }
    if (destino === 'en_cliente') {
      if (!cliente?.id) throw new Error('Falta el cliente que tiene el radio.');
      const mismaCuenta = eq.asignacion?.cliente_id === cliente.id;
      const asignacion = (mismaCuenta && eq.asignacion?.contrato_doc_id)
        ? { ...eq.asignacion }                                       // conserva el contrato
        : { contrato_doc_id: null, contrato_id: '', cliente_id: cliente.id, cliente_nombre: cliente.nombre || '' };
      const r = await this.cambiarEstado(id, E.EN_CLIENTE, {
        esperado, tipo: 'reubicacion',
        ref: asignacion.contrato_doc_id
          ? { tipo: 'contrato', id: asignacion.contrato_doc_id, label: asignacion.contrato_id || '' }
          : { tipo: 'cliente', id: cliente.id, label: cliente.nombre || '' },
        notas: `${motivoTxt} — con el cliente ${cliente.nombre || cliente.id}${asignacion.contrato_id ? ` (${asignacion.contrato_id})` : ' (custodia sin contrato)'}`,
        extra: { asignacion, orden_actual_id: null, verificado: false,
                 custodia_faltante: FV.delete(), pendiente_devolucion: FV.delete() },
      }, user);
      return { ...r, destino, con_contrato: !!asignacion.contrato_doc_id };
    }
    // en_taller
    if (!orden?.id) throw new Error('Falta la orden abierta que tiene el radio.');
    const r = await this.cambiarEstado(id, E.EN_TALLER, {
      esperado, tipo: 'reubicacion',
      ref: { tipo: 'orden', id: orden.id, label: orden.numero || orden.id },
      notas: `${motivoTxt} — en taller con la orden ${orden.numero || orden.id}`,
      extra: { orden_actual_id: orden.id, verificado: false },
    }, user);
    return { ...r, destino };
  },

  // ── Salidas de `no_retirado` ────────────────────────────────────────────
  // Un radio del cliente que quedó listo y nadie vino a buscarlo. La orden ya
  // se archivó (CERRADA (SIN RETIRAR)); lo que falta es decidir qué se hace
  // con el aparato. Tres puertas, todas explícitas y todas con motivo: si
  // sacar algo de aquí fuera un clic sin explicación, esto se volvería otra
  // gaveta donde limpiar la lista.

  // El cliente apareció y se lo llevó. Sin firma digital: la orden que lo
  // amparaba ya está cerrada, así que el rastro es el motivo (quién lo retiró
  // y cuándo) más la autoría y el kardex. Si hace falta un papel firmado, lo
  // correcto es NO usar esta puerta y reabrir una entrega.
  async retiradoPorCliente(id, motivo, user) {
    return this.cambiarEstado(id, this.ESTADOS.EN_CLIENTE, {
      esperado: this.ESTADOS.NO_RETIRADO,
      tipo: 'salida_taller', notas: motivo,
      extra: { orden_actual_id: null },
    }, user);
  },

  // Era flota NUESTRA (alquiler bajo contrato): vuelve al estante. Entra a la
  // cola de "verificar" como cualquier otro regreso a bodega — nadie la miró
  // técnicamente al guardarla.
  async noRetiradoABodega(id, motivo, user) {
    return this.cambiarEstado(id, this.ESTADOS.EN_BODEGA, {
      esperado: this.ESTADOS.NO_RETIRADO,
      tipo: 'ingreso_bodega', notas: motivo,
      extra: { orden_actual_id: null, verificado: false },
    }, user);
  },

  // Ubicación desconocida: el radio no está donde el sistema dice, y quien
  // cuenta tampoco lo tiene en el estante. `verificado: false` porque eso es
  // justo lo que dejó de ser cierto. La asignación se CONSERVA a propósito: es
  // la única evidencia de dónde figuraba y por dónde empezar a buscarlo (mismo
  // criterio que scripts/mueve-a-por-clasificar-lista.js).
  async mandarAPorClasificar(id, motivo, user) {
    return this.cambiarEstado(id, this.ESTADOS.POR_CLASIFICAR, {
      tipo: 'reclasificacion', notas: motivo,
      extra: { verificado: false },
    }, user);
  },

  // Venta directa sin contrato: la factura ya se emitió en QuickBooks y aquí
  // solo se descuenta la unidad de bodega. `esperado: EN_BODEGA` evita vender
  // dos veces (o vender algo que otro flujo ya movió). La asignación guarda a
  // quién se vendió; cliente_id llega del autocompletado de la página y va
  // vacío solo en ventas por excepción (comprador QBO sin ficha en la app),
  // que quedan marcadas con cliente_excepcion. `venta` conserva el vínculo a
  // la factura.
  // `pedido_id`: la venta viene de un pedido de recepción (pedidos_venta,
  // 2026-10-07) — queda el vínculo en venta.pedido_id.
  async vender(id, { factura = '', cliente_id = '', cliente_nombre = '', cliente_excepcion = false, notas = '', pedido_id = null } = {}, user) {
    const fact  = (factura || '').toString().trim();
    const cli   = (cliente_nombre || '').toString().trim();
    const cliId = (cliente_id || '').toString().trim();
    const actual = await this.getDoc(id).catch(() => null);
    const dueno = this.propietarioCliente(actual);
    if (dueno) {
      const e = new Error(`Es del cliente ${dueno.cliente_nombre || dueno.cliente_id}: lo trajo para su contrato y no se vende.`);
      e.code = 'equipo-del-cliente'; throw e;
    }
    return this.cambiarEstado(id, this.ESTADOS.VENDIDO, {
      esperado: this.ESTADOS.EN_BODEGA,
      tipo: 'venta',
      ref: fact ? { tipo: 'factura_qbo', id: fact, label: fact } : null,
      notas: notas || `Venta directa${cli ? ` a ${cli}` : ''}${fact ? ` — factura QBO ${fact}` : ''}`,
      extra: {
        propiedad: 'cliente',
        asignacion: { contrato_doc_id: null, contrato_id: '', cliente_id: cliId, cliente_nombre: cli },
        venta: {
          factura: fact,
          cliente_id: cliId,
          cliente_nombre: cli,
          cliente_excepcion: !!cliente_excepcion,
          ...(pedido_id ? { pedido_id } : {}),
          // null explícito (no ausente): el feed "Órdenes por crear" del home
          // consulta == null para hallar ventas sin orden de programación —
          // Firestore no puede consultar "campo ausente". Lo llena
          // vincularOrdenProgramacion; ventas previas al campo no aparecen
          // en el feed (corte legacy).
          orden_programacion_id: null,
          at: firebase.firestore.FieldValue.serverTimestamp(),
        },
      },
    }, user);
  },

  // Anular la venta: la unidad vuelve al estante y deja de ser del cliente.
  // Es la ÚNICA salida de `vendido` (caso Solís 2026-09-15: registró la venta
  // con la factura equivocada y el radio quedó congelado — `vendido` no tenía
  // ninguna acción en la ficha y el asignador de Almacén lo rechaza, así que
  // no había forma de deshacerlo desde la app).
  // El bloque `venta` se borra a propósito: dejar un número de factura falso
  // es peor que no tener ninguno. El rastro queda en el kardex, que sí guarda
  // la factura anulada y el motivo.
  async anularVenta(id, motivo, user) {
    const db = firebase.firestore();
    const snap = await db.collection('equipos_pool').doc(id).get();
    const fact = snap.exists ? (snap.data().venta?.factura || '') : '';
    return this.cambiarEstado(id, this.ESTADOS.EN_BODEGA, {
      esperado: this.ESTADOS.VENDIDO,
      tipo: 'correccion_venta',
      ref: fact ? { tipo: 'factura_qbo', id: fact, label: fact } : null,
      notas: `Venta anulada${fact ? ` (factura ${fact})` : ''} — ${motivo}`,
      extra: {
        propiedad: 'cecomunica',
        asignacion: null,
        orden_actual_id: null,
        verificado: false,
        venta: firebase.firestore.FieldValue.delete(),
      },
    }, user);
  },

  // Venta CON contrato ("Propio"): el contrato ya tiene los seriales asignados
  // y Recepción registra la factura QBO después. La unidad NO cambia de estado
  // (sigue asignado_contrato / en_cliente — el ciclo del contrato manda): solo
  // gana el vínculo contable en `venta.*` vía dot-paths (preserva
  // orden_programacion_id si existiera) + propiedad cliente + línea de kardex.
  // NO estampa venta.orden_programacion_id: la orden de estas ventas nace del
  // contrato, no del feed "Órdenes por crear" (que además filtra por estado
  // 'vendido'). Espejo server-side: equiposPool.facturaVentaPatch (functions) —
  // mantener sincronizados.
  // NO pisa la factura de OTRA venta (SHEBANDOWAN 2026-12-03): un radio
  // vendido antes por pedidos_venta y luego agregado al contrato trae su
  // propia factura → 'otra-factura', sin tocarlo. Solo se sustituye la que el
  // contrato tenía antes (`reemplaza`, corrección de un número mal escrito).
  async estamparFacturaContrato(id, { factura = '', cliente_id = '', cliente_nombre = '',
                                      contrato_doc_id = '', contrato_id = '',
                                      reemplaza = '' } = {}, user) {
    const fact = (factura || '').toString().trim();
    if (!fact) throw new Error('Falta el número de la factura QBO.');
    const db = firebase.firestore();
    const ref = db.collection('equipos_pool').doc(id);
    return db.runTransaction(async tx => {
      const snap = await tx.get(ref);
      if (!snap.exists) { const e = new Error('El equipo no existe en el pool'); e.code = 'no-existe'; throw e; }
      const d = snap.data();
      const previa = (d.venta?.factura || '').toString().trim();
      if (previa === fact) return 'sin-cambio';
      if (previa && previa !== (reemplaza || '').toString().trim()) return 'otra-factura';
      const correccion = !!previa;
      tx.update(ref, {
        'venta.factura':         fact,
        'venta.cliente_id':      (cliente_id || '').toString().trim(),
        'venta.cliente_nombre':  (cliente_nombre || '').toString().trim(),
        'venta.contrato_doc_id': contrato_doc_id || null,
        'venta.contrato_id':     (contrato_id || '').toString().trim(),
        'venta.origen':          'contrato',
        'venta.at':              firebase.firestore.FieldValue.serverTimestamp(),
        propiedad: 'cliente',
        ...this._autoria(user),
      });
      tx.set(ref.collection('movimientos').doc(), this._movimiento({
        tipo: 'factura_venta',
        ref: { tipo: 'factura_qbo', id: fact, label: fact },
        notas: (correccion ? `Corrección: antes factura ${d.venta.factura}. ` : '')
          + `Factura QBO ${fact} registrada desde el contrato ${contrato_id || contrato_doc_id || ''}`,
      }, user));
      return correccion ? 'corregido' : 'estampado';
    });
  },

  // Amarra la venta con su orden de PROGRAMACIÓN (CTA post-venta en
  // inventario/equipos.html → nueva-orden con ?origen=venta). No cambia el
  // estado — la unidad sigue 'vendido' — solo deja la traza factura↔orden en
  // el doc y una línea en el kardex.
  async vincularOrdenProgramacion(id, ordenId, user) {
    const db = firebase.firestore();
    const ref = db.collection('equipos_pool').doc(id);
    const batch = db.batch();
    batch.update(ref, { 'venta.orden_programacion_id': ordenId, ...this._autoria(user) });
    batch.set(ref.collection('movimientos').doc(), this._movimiento({
      tipo: 'orden_programacion',
      ref: { tipo: 'orden', id: ordenId, label: ordenId },
      notas: `Orden de programación ${ordenId} creada desde la venta`,
    }, user));
    return batch.commit();
  },

  // La venta NO va a generar orden de programación: recepción la saca del feed
  // "Órdenes por crear" del home con un motivo. No cambia el estado — la unidad
  // sigue 'vendido' y la venta sigue sin orden — solo marca que ya se decidió
  // que no la lleva. Se escribe por unidad (una venta = varias unidades) y deja
  // línea en el kardex, igual que vincularOrdenProgramacion: la historia de la
  // unidad debe explicar por qué nunca hubo orden.
  async descartarOrdenProgramacion(id, { motivo = 'otro', nota = '' } = {}, user) {
    const db = firebase.firestore();
    const ref = db.collection('equipos_pool').doc(id);
    const txt = (nota || '').toString().trim();
    const batch = db.batch();
    batch.update(ref, {
      'venta.orden_descartada': {
        motivo,
        nota: txt,
        at: firebase.firestore.FieldValue.serverTimestamp(),
        por: user?.uid || null,
        por_email: user?.email || null,
      },
      ...this._autoria(user),
    });
    batch.set(ref.collection('movimientos').doc(), this._movimiento({
      tipo: 'orden_descartada',
      notas: `No se creará orden de programación para esta venta — ${motivo}${txt ? `: ${txt}` : ''}`,
    }, user));
    return batch.commit();
  },

  // Reversa del descarte: la venta vuelve al feed "Órdenes por crear".
  async reactivarOrdenProgramacion(id, user) {
    const db = firebase.firestore();
    const ref = db.collection('equipos_pool').doc(id);
    const batch = db.batch();
    batch.update(ref, {
      'venta.orden_descartada': firebase.firestore.FieldValue.delete(),
      ...this._autoria(user),
    });
    batch.set(ref.collection('movimientos').doc(), this._movimiento({
      tipo: 'orden_descartada',
      notas: 'Descarte revertido: la venta vuelve a pedir orden de programación',
    }, user));
    return batch.commit();
  },

  // Confirmación humana de un doc creado por migración automática.
  async verificar(id, user) {
    const db = firebase.firestore();
    return db.collection('equipos_pool').doc(id)
      .update({ verificado: true, ...this._autoria(user) });
  },

  // Corrección de datos de captura (modelo, condición, propiedad, notas, serial).
  async actualizar(id, fields, user) {
    const db = firebase.firestore();
    const permitidos = {};
    ['modelo_id', 'modelo_label', 'condicion', 'propiedad', 'proveedor', 'notas', 'serial']
      .forEach(k => { if (fields[k] !== undefined) permitidos[k] = fields[k]; });
    return db.collection('equipos_pool').doc(id)
      .update({ ...permitidos, ...this._autoria(user) });
  },

  // ── Correcciones CON kardex ──────────────────────────────────────────
  // `actualizar` de arriba pisa el dato y no deja rastro: sirve para arreglar
  // un typo recién capturado, no para cambiar qué ES una unidad o de quién.
  // Estas tres escriben el movimiento en la misma tanda, con los MISMOS tipos
  // que usan los scripts equivalentes (repunta-modelo-lista, corrige-propiedad
  // -lista, anota-lista) para que el kardex se lea igual venga de donde venga.
  // Sin la nota, el próximo backfill vuelve a "corregir" al revés.

  _conKardex(id, campos, mov, user) {
    const db = firebase.firestore();
    const ref = db.collection('equipos_pool').doc(id);
    const batch = db.batch();
    batch.update(ref, { ...campos, ...this._autoria(user) });
    batch.set(ref.collection('movimientos').doc(), this._movimiento(mov, user));
    return batch.commit();
  },

  // Corrige un serial mal transcrito SIN partir la historia (auditoría UX
  // 2026-08-13): el remedio anterior era baja + alta, que dejaba el kardex
  // repartido en dos fichas. El doc conserva su ID — un ID viejo es tolerado
  // porque la búsqueda canónica es por el CAMPO serial_norm (ver failsafe de
  // colisión arriba) — y se reescriben serial + serial_norm EN LA MISMA tanda
  // (ningún trigger los re-deriva: dejar serial_norm viejo rompería
  // findBySerial para el serial corregido).
  async corregirSerial(id, serialNuevo, motivo, user) {
    const serial = String(serialNuevo || '').trim();
    const norm = this.normalizarSerial(serial);
    if (!norm) throw new Error('Serial vacío o inválido.');
    if (!/\d/.test(norm)) throw new Error('El serial debe contener al menos un dígito.');
    // Si el serial corregido ya existe en OTRA ficha, esto no es un typo:
    // es un duplicado a fusionar, no a pisar.
    const existentes = await this.findBySerial(serial);
    const choque = (existentes || []).find(d => d.id !== id);
    if (choque) {
      throw new Error(`Ya existe una ficha con ese serial (${choque.modelo_label || choque.modelo_id || 'modelo ?'} · estado ${choque.estado || '?'}). Si son la misma unidad hay que fusionarlas, no corregir el serial.`);
    }
    const ref = firebase.firestore().collection('equipos_pool').doc(id);
    const snap = await ref.get();
    if (!snap.exists) throw new Error('La ficha ya no existe.');
    const d = snap.data();
    return this._conKardex(id,
      { serial, serial_norm: norm },
      { tipo: 'correccion_serial', de_estado: d.estado || null, a_estado: d.estado || null,
        notas: `Serial corregido: ${d.serial || '¿?'} → ${serial}.` + (motivo ? ` ${motivo}` : '') },
      user);
  },

  // Cambia QUÉ es la unidad. La condición la impone la fila del catálogo (-R →
  // reuso), nunca se elige aparte: una ficha no puede decir "reuso" con un
  // modelo que el catálogo tiene como nuevo.
  // `estadoActual` solo alimenta el movimiento; no se toca dónde está la unidad.
  async reclasificarModelo(id, { modelo_id, modelo_label, condicion, estadoActual = null, antes = '' }, motivo, user) {
    return this._conKardex(id,
      { modelo_id: modelo_id || null, modelo_label: (modelo_label || '').trim(), condicion },
      { tipo: 'correccion_modelo', de_estado: estadoActual, a_estado: estadoActual,
        notas: `Reclasificado a ${modelo_label} (${condicion}).`
          + (antes ? ` Antes: ${antes}.` : '') + (motivo ? ` ${motivo}` : '') },
      user);
  },

  // Cambia de QUIÉN es. El motivo no es decorativo: es la única memoria de por
  // qué, y la regla 4 de backfill-propiedad.js marcó "del cliente" todo radio
  // que entró solo por una orden de servicio — 47 fichas en bodega así.
  async corregirPropiedad(id, propiedad, { estadoActual = null, antes = '' } = {}, motivo, user) {
    return this._conKardex(id, { propiedad },
      { tipo: 'correccion_propiedad', de_estado: estadoActual, a_estado: estadoActual,
        notas: `Propiedad ${antes || '(vacía)'} → ${propiedad}.` + (motivo ? ` ${motivo}` : '') },
      user);
  },

  // Nota visible en la ficha, para lo que el conteo observa y el pool no
  // modela — el caso que lo motivó son las bases marcadas DAÑADA: el radio
  // está en el estante (así que va a bodega como cualquiera) pero no sirve, y
  // eso no cabe en `estado`, que es una ubicación.
  async anotar(id, nota, { estadoActual = null, antes = '' } = {}, user) {
    return this._conKardex(id, { notas: (nota || '').toString().trim() },
      { tipo: 'nota', de_estado: estadoActual, a_estado: estadoActual,
        notas: (nota || '') + (antes ? ` (antes: "${antes}")` : '') },
      user);
  },

  // Solo kardex, sin tocar campos (pick & confirm de Almacén · Asignar,
  // auditoría UX 2026-09-28): "no estaba en el estante al verificar la lista"
  // es un hecho de la unidad que vale registrar aunque su estado no cambie.
  async registrarMovimiento(id, { tipo = 'nota', notas = '', ref = null, estadoActual = null } = {}, user) {
    return this._conKardex(id, {}, { tipo, de_estado: estadoActual, a_estado: estadoActual, notas, ref }, user);
  },
};

window.EquiposPoolService = EquiposPoolService;

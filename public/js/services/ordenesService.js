/**
 * ordenesService.js
 * Service layer for Firestore operations related to orders
 * Separates data access from UI logic
 */

/**
 * Cobertura de una pasada de control de calidad: cuántos equipos tenía la
 * orden al firmarse y cuáles (por serial).
 *
 * ⚠️ El conteo NO filtra `eliminado` a propósito: la regla de entrega compara
 * contra `equipos.size()` del documento, que tampoco puede filtrar. Filtrar
 * aquí haría caducar el QC de toda orden que ya tuviera un equipo borrado.
 * @param {Object} orden - Documento de la orden
 * @returns {{equipos_n:number, seriales:string[]}}
 */
function qcCoberturaDe(orden) {
  const equipos = Array.isArray(orden?.equipos) ? orden.equipos : [];
  return {
    equipos_n: equipos.length,
    seriales: equipos
      .map(e => String(e?.numero_de_serie || e?.serial || '').trim())
      .filter(Boolean)
  };
}

/**
 * Bloque por-equipo de una pasada de QC, tal como se guarda en `qc`.
 *
 * El QC nació siendo UNA revisión por orden: `qc.checklist` era un mapa plano y
 * una firma sobre 10 radios no podía decir qué se revisó en cada uno. Desde el
 * checklist por equipo, el detalle fiel vive aquí (`por_equipo`, indexado por
 * el `id` del equipo dentro de `orden.equipos[]`) y `qc.checklist` queda como
 * resumen derivado — lo siguen leyendo la regla qcAprobadoTraeChecklist() y las
 * métricas de progreso-tecnicos.js.
 *
 * Devuelve `{}` cuando la orden no tiene equipos (camino legacy) para no
 * estampar claves vacías en el documento.
 * @param {Object|null} equipos - payload armado por ordenes-qc.js
 */
function qcPorEquipoDe(equipos) {
  if (!equipos || !equipos.por_equipo) return {};
  return {
    por_equipo: equipos.por_equipo,
    equipos_revisados_n: equipos.equipos_revisados_n || 0,
    equipos_aprobados: equipos.aprobados || [],
    equipos_denegados: equipos.denegados || [],
    equipos_descartados: equipos.descartados || [],
  };
}

/**
 * Versión COMPACTA para `qc_historial`. El historial es un array que crece con
 * cada pasada (arrayUnion) dentro del mismo documento: meter el detalle por
 * equipo multiplicaría su tamaño por el número de radios y acerca el doc al
 * tope de 1 MiB de Firestore. El detalle completo de la pasada vigente ya está
 * en `qc`; aquí basta el recuento y qué seriales se descartaron, que es lo
 * único del historial que se consulta después.
 * @param {Object|null} equipos
 */
function qcPorEquipoHistorialDe(equipos) {
  if (!equipos || !equipos.por_equipo) return {};
  return {
    equipos_revisados_n: equipos.equipos_revisados_n || 0,
    aprobados_n:   (equipos.aprobados   || []).length,
    denegados_n:   (equipos.denegados   || []).length,
    descartados_n: (equipos.descartados || []).length,
    equipos_denegados:   equipos.denegados   || [],
    equipos_descartados: equipos.descartados || [],
    // Solo los radios con alguna falla, y de cada falla lo justo para
    // compararla después (domain/historialTaller.js: falla repetida). Una
    // pasada devuelta y corregida deja aquí lo que se encontró; en `qc` solo
    // queda la última.
    fallas_equipos: Object.values(equipos.por_equipo)
      .filter(d => d && d.serial && Array.isArray(d.fallas) && d.fallas.length)
      .map(d => ({ serial: d.serial, fallas: d.fallas.map(f => ({ punto: f.punto || '', motivo: f.motivo || '', label: f.label || '' })) })),
  };
}

/**
 * ¿La firma de QC es AUTOVERIFICADA? (propuesta de control de calidad,
 * 2026-12-15, mejora 4). Lo es cuando quien firma es el técnico asignado o
 * quien presionó «Completar». No se bloquea —la jefa de taller también trabaja
 * órdenes— pero queda dicho en `qc` y en `qc_historial`, para que el registro
 * distinga una segunda mirada de una autorrevisión.
 * @returns {{autoverificado: boolean, autoverificado_por?: string}}
 */
function qcAutoverificadoDe(orden, uid) {
  if (!uid) return { autoverificado: false };
  if (orden?.tecnico_uid === uid) return { autoverificado: true, autoverificado_por: 'tecnico' };
  if (orden?.completado_por_uid === uid) return { autoverificado: true, autoverificado_por: 'completo' };
  return { autoverificado: false };
}

const OrdenesService = {
  /**
   * Internal helper: builds the orders query with role-based filtering
   * + orderBy. Used by both loadOrders (one-shot) and subscribeFirstPage
   * (live). Kept in sync via this single source.
   * @private
   */
  _buildOrdersQuery({ userRole = null, userId = null, limit = 50, soloMias = false }) {
    const db = firebase.firestore();
    let queryRef = db.collection("ordenes_de_servicio");

    // Role-based filtering. Other roles see all orders and rely on
    // client-side filters (soloMias toggle, etc).
    if (userRole === "vendedor" && userId) {
      queryRef = queryRef.where("vendedor_asignado", "==", userId);
    } else if (userRole === "tecnico_operativo" && userId) {
      queryRef = queryRef.where("tecnico_uid", "==", userId);
    } else if (userRole === "tecnico" && userId && soloMias) {
      // Auditoría órdenes P1.10: con "Mis órdenes" activo (el default del
      // rol) el técnico bajaba las órdenes de TODOS de 15 en 15 y filtraba
      // en cliente — percepción de lentitud y riesgo de no ver las suyas
      // viejas. Con el toggle APAGADO vuelve a la query general (necesita
      // ver POR ASIGNAR para tomar órdenes). Mismo índice que
      // tecnico_operativo (tecnico_uid + fecha_creacion).
      queryRef = queryRef.where("tecnico_uid", "==", userId);
    }

    // Soft-deleted FUERA en el servidor (auditoría P3.19): antes se
    // descargaban y se botaban en cliente (72 docs muertos por página en el
    // peor caso). Requiere que el campo EXISTA en todos los docs — backfill
    // 2026-08-19 (716 legacy) + todos los creadores lo estampan. Índices:
    // (eliminado, fecha_creacion) y variantes con vendedor/tecnico. El
    // filtro de cliente en subscribeFirstPage/loadOrders queda como
    // cinturón — un doc nuevo sin el campo simplemente no aparece.
    queryRef = queryRef.where("eliminado", "==", false);

    return queryRef.orderBy("fecha_creacion", "desc").limit(limit);
  },

  /**
   * Subscribe to live updates on the first page of orders.
   * Replaces the previous one-shot loadOrders + setTimeout(1000)
   * reload pattern that waited on Cloud Functions to settle.
   * ORDENES_INDEX_IMPROVEMENTS.md §3.1.
   *
   * The listener receives Firestore-pushed updates on:
   *   - Order CREATE: a new doc enters the limit window, oldest drops
   *   - Order UPDATE: any field change on a doc inside the window
   *   - Order DELETE / soft-delete (eliminado=true): doc removed from list
   *
   * Older paginated orders (loaded via subsequent loadOrders calls
   * past the cursor) are NOT live — they're a one-shot snapshot from
   * "Cargar más". Recently-active orders typically live in the first
   * page anyway, so this captures the bulk of the value.
   *
   * @param {Object} options
   * @param {string} options.userRole
   * @param {string} options.userId
   * @param {number} options.limit
   * @param {(payload: {orders: Array, lastSnapshot: firebase.firestore.DocumentSnapshot|null}) => void} options.onUpdate
   * @param {(err: Error) => void} [options.onError]
   * @returns {() => void} unsubscribe function — call when leaving the page
   */
  subscribeFirstPage({ userRole = null, userId = null, limit = 50, soloMias = false, onUpdate, onError } = {}) {
    const queryRef = this._buildOrdersQuery({ userRole, userId, limit, soloMias });
    return queryRef.onSnapshot(
      snapshot => {
        const orders = [];
        let lastDoc = null;
        snapshot.forEach(doc => {
          const data = doc.data();
          if (data.eliminado !== true) {
            orders.push({ ordenId: doc.id, ...data });
          }
          lastDoc = doc;
        });
        onUpdate?.({ orders, lastSnapshot: lastDoc, fromCache: snapshot.metadata.fromCache });
      },
      err => {
        console.error("[OrdenesService.subscribeFirstPage]", err);
        onError?.(err);
      }
    );
  },

  /**
   * Load orders from Firestore with pagination (one-shot read).
   * Used for "Cargar más" past the first page; the first page itself
   * runs via subscribeFirstPage for live updates.
   * @param {Object} options - Query options
   * @param {firebase.firestore.DocumentSnapshot} options.lastSnapshot - Last document for pagination
   * @param {string} options.userRole - User role for filtering
   * @param {string} options.userId - User ID for filtering
   * @param {number} options.limit - Number of orders to fetch
   * @returns {Promise<{orders: Array, lastSnapshot: firebase.firestore.DocumentSnapshot}>}
   */
  async loadOrders({ lastSnapshot = null, userRole = null, userId = null, limit = 50, soloMias = false } = {}) {
    let queryRef = this._buildOrdersQuery({ userRole, userId, limit, soloMias });

    if (lastSnapshot) {
      queryRef = queryRef.startAfter(lastSnapshot);
    }

    const snapshot = await queryRef.get();

    if (snapshot.empty) {
      return { orders: [], lastSnapshot: null };
    }

    const orders = [];
    snapshot.forEach(doc => {
      const data = doc.data();
      if (data.eliminado !== true) {
        orders.push({ ordenId: doc.id, ...data });
      }
    });

    return {
      orders,
      lastSnapshot: snapshot.docs[snapshot.docs.length - 1]
    };
  },

  // ── Correlativo del día (auditoría A5) ────────────────────────────────
  // Antes el número salía de un listAll() de TODA la colección fuera de
  // transacción: lento a escala, con carrera real (dos creadores simultáneos
  // obtenían el mismo número y setOrder pisaba el doc) y tope de 99/día por
  // el slice(-2). Mismo patrón que contratos.reservarSufijo / correlativo COT.

  // Piso para sembrar el contador el primer día que se usa (las órdenes
  // previas no dejaron contador): max sufijo de HOY con una query por rango
  // del doc ID (los ids empiezan por YYYYMMDD).
  async maxSufijoOrdenDelDia(fechaStr) {
    const db = firebase.firestore();
    const snap = await db.collection("ordenes_de_servicio")
      .where(firebase.firestore.FieldPath.documentId(), ">=", fechaStr)
      .where(firebase.firestore.FieldPath.documentId(), "<", fechaStr + "")
      .get();
    let max = 0;
    const re = new RegExp("^" + fechaStr + "(\\d+)$");
    snap.forEach(d => {
      const m = d.id.match(re);
      if (m) max = Math.max(max, Number(m[1]));
    });
    return max;
  },

  // Reserva atómica en contadores/ordenes_{YYYYMMDD} (rules: contadores/ ya
  // permite create/update a todos los roles que crean órdenes).
  async reservarNumeroOrden(fechaStr, piso = 0) {
    const db = firebase.firestore();
    const ref = db.collection("contadores").doc(`ordenes_${fechaStr}`);
    return db.runTransaction(async (t) => {
      const snap = await t.get(ref);
      const actual = snap.exists ? Number(snap.data().seq || 0) : 0;
      const siguiente = Math.max(actual, piso) + 1;
      t.set(ref, {
        seq: siguiente,
        fecha: fechaStr,
        actualizado_en: firebase.firestore.FieldValue.serverTimestamp(),
      }, { merge: true });
      return siguiente;
    });
  },

  /**
   * Get a single order by ID
   * @param {string} ordenId - Order ID
   * @returns {Promise<Object|null>}
   */
  async getOrder(ordenId) {
    const db = firebase.firestore();
    const doc = await db.collection("ordenes_de_servicio").doc(ordenId).get();
    
    if (!doc.exists) return null;
    
    const data = doc.data();
    if (data.eliminado === true) return null;
    
    return { ordenId: doc.id, ...data };
  },

  /**
   * Assign technician to order. Also appends an `os_logs` audit entry
   * for the timeline view in the expanded row (§5.7).
   * @param {string} ordenId - Order ID
   * @param {string} tecnicoUid - Technician user ID
   * @param {string} tecnicoNombre - Technician name
   * @returns {Promise<void>}
   */
  async assignTechnician(ordenId, tecnicoUid, tecnicoNombre, { saltoRecepcion = false } = {}) {
    const db = firebase.firestore();
    const user = firebase.auth().currentUser;
    await db.collection("ordenes_de_servicio").doc(ordenId).update({
      estado_reparacion: "ASIGNADO",
      tecnico_asignado: tecnicoNombre,
      tecnico_uid: tecnicoUid,
      fecha_asignacion: firebase.firestore.FieldValue.serverTimestamp(),
      os_logs: firebase.firestore.FieldValue.arrayUnion({
        action: 'ASIGNAR',
        by: user?.uid || '',
        // Asignada directo desde POR ASIGNAR = nunca pasó por RECIBIDO EN
        // MOSTRADOR. La marca hace medible el atajo (auditoría órdenes P2:
        // 34 saltos en 90 días que eran invisibles en la bitácora).
        ...(saltoRecepcion ? { salto_recepcion: true } : {})
      })
    });
  },

  /**
   * Reassign an order to a different technician WITHOUT changing the
   * order's state (unlike assignTechnician, which forces ASIGNADO).
   * Backs the occasional "Cambiar técnico" action available to
   * administrador / jefe_taller. Records a REASIGNAR `os_logs` entry
   * capturing the previous → new technician so the change is auditable,
   * and re-stamps `fecha_asignacion` so the timeline reflects the
   * current effective assignment.
   * @param {string} ordenId - Order ID
   * @param {string} tecnicoUid - New technician user ID
   * @param {string} tecnicoNombre - New technician name
   * @param {{prevUid?: string, prevNombre?: string}} [prev] - Previous técnico, for the audit entry
   * @returns {Promise<void>}
   */
  async reassignTechnician(ordenId, tecnicoUid, tecnicoNombre, { prevUid = "", prevNombre = "" } = {}) {
    const db = firebase.firestore();
    const user = firebase.auth().currentUser;
    await db.collection("ordenes_de_servicio").doc(ordenId).update({
      tecnico_asignado: tecnicoNombre,
      tecnico_uid: tecnicoUid,
      fecha_asignacion: firebase.firestore.FieldValue.serverTimestamp(),
      os_logs: firebase.firestore.FieldValue.arrayUnion({
        action: 'REASIGNAR',
        by: user?.uid || '',
        from: prevNombre || prevUid || '',
        to: tecnicoNombre || tecnicoUid || ''
      })
    });
  },

  // ── Dividir una orden de ENTRADA o de PROGRAMACIÓN ───────────────────
  // Petición de Brenda (2026-09-08, Gamboa: 34 NX-420-R en la 2026090806):
  // una devolución grande cae completa en UNA orden de inspección y, como la
  // orden tiene UN técnico, un solo técnico carga con los 34 radios. Dividir
  // reparte los equipos en órdenes hermanas —mismo cliente, devolución,
  // acuse y contrato— para que cada una se asigne a su técnico.
  //
  // PROGRAMACIÓN (Brenda, 2026-10-13): se ingresan todos los seriales de una
  // vez y después se separan por modelo o por lo que pida el cliente. Las
  // hermanas heredan contrato y gestión; en el servidor, el contrato y la
  // gestión se dan por entregados con la ÚLTIMA hermana (onOrdenEntregada /
  // onOrdenWriteGestion + domain/ordenDividida.js). El pool: la madre
  // devuelve los equipos movidos a su origen y la hija los vuelve a meter al
  // taller (dos movimientos de kardex, estado final consistente).
  //
  // Solo en POR ASIGNAR y sin técnico: es el mismo candado con el que las
  // tandas nuevas de la devolución siguen entrando a la orden
  // (ESTADOS_APPEND_ENTRADA en onOrdenDevolucionWrite). Una vez tomada, la
  // orden es del técnico y no se toca.
  //
  // Los equipos SALEN físicamente del array de la orden madre (no se marcan
  // `eliminado`): un equipo eliminado sigue contando en `equipos.size()` y
  // el pool lo seguiría viendo enlazado a la madre. onOrdenWritePool trata
  // a la hija igual que a la madre (`entrada_inspeccion` copiado): no mueve
  // inventario, solo re-apunta `orden_actual_id`; al cerrar cada hija, sus
  // equipos aterrizan en bodega por separado.
  //
  // Transacción: si otra tanda de la devolución agrega equipos entre el
  // modal y el guardado, la relectura los deja en la madre y el reparto
  // solo mueve los ids que se eligieron.
  //
  // @param {string}   ordenId  orden madre
  // @param {string[][]} grupos  ids de `equipos[]` por orden hija (≥1 cada uno)
  // @returns {Promise<{nuevas:string[], restantes:number}>}
  async dividirOrden(ordenId, grupos) {
    const db = firebase.firestore();
    const user = firebase.auth().currentUser;
    const gruposLimpios = (grupos || [])
      .map(g => [...new Set((g || []).filter(Boolean))])
      .filter(g => g.length);
    if (!gruposLimpios.length) throw new Error("Nada que dividir: elige al menos un equipo.");
    const todosIds = gruposLimpios.flat();
    if (new Set(todosIds).size !== todosIds.length) throw new Error("Un equipo no puede ir a dos órdenes.");

    // Números reservados ANTES de la transacción (cada reserva es su propia
    // transacción sobre contadores/, igual que nueva-orden). Un número que
    // se reserva y no se usa —si la transacción de abajo falla— solo deja
    // un hueco en el correlativo del día, nunca un duplicado.
    const f = new Date();
    const p2 = (n) => String(n).padStart(2, '0');
    const fechaStr = `${f.getFullYear()}${p2(f.getMonth() + 1)}${p2(f.getDate())}`;
    let piso = 0;
    try { piso = await this.maxSufijoOrdenDelDia(fechaStr); } catch (_) { /* piso 0 */ }
    const nuevas = [];
    for (let i = 0; i < gruposLimpios.length; i++) {
      const seq = await this.reservarNumeroOrden(fechaStr, piso);
      piso = seq;
      nuevas.push(`${fechaStr}${String(seq).padStart(2, '0')}`);
    }

    const RE_OBS_AUTO = /^Orden creada automáticamente: inspección de \d+ equipos?(?:\(s\))? devueltos?(?:\(s\))?\./i;
    const frase = (n) => { const s = n === 1 ? "" : "s"; return `${n} equipo${s} devuelto${s}`; };
    const lista = (ids) => ids.length === 1 ? `la orden ${ids[0]}` : `las órdenes ${ids.join(", ")}`;
    const obsHija = (obs, n, madre) => {
      const base = RE_OBS_AUTO.test(obs)
        ? obs.replace(RE_OBS_AUTO, `Orden creada automáticamente: inspección de ${frase(n)}.`)
        : `Inspección de ${frase(n)}.${obs ? " " + obs : ""}`;
      return `${base} Dividida de la orden ${madre} para repartir la inspección entre técnicos.`;
    };
    // PROGRAMACIÓN (Brenda, 2026-10-13): la observación de la madre describe
    // la gestión o el contrato y vale igual para la hija; solo se anota de
    // dónde salió y cuántos equipos trae.
    const obsHijaProg = (obs, n, madre) =>
      `${obs}${obs ? " " : ""}Dividida de la orden ${madre}: ${n} equipo${n === 1 ? "" : "s"} de la programación.`;
    const obsMadre = (obs, n, hijas, movidos) => {
      const base = RE_OBS_AUTO.test(obs)
        ? obs.replace(RE_OBS_AUTO, `Orden creada automáticamente: inspección de ${frase(n)}.`)
        : obs;
      return `${base}${base ? " " : ""}Dividida: ${movidos} equipo${movidos === 1 ? "" : "s"} pasaron a ${lista(hijas)}.`;
    };

    const madreRef = db.collection("ordenes_de_servicio").doc(ordenId);
    let restantes = 0;
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(madreRef);
      if (!snap.exists) throw new Error("La orden ya no existe.");
      const o = snap.data();
      if (o.eliminado === true) throw new Error("La orden está eliminada.");
      // ENTRADA (2026-09-08) y PROGRAMACIÓN (2026-10-13): las dos nacen con
      // todos los equipos en una sola orden y se reparten antes de que el
      // taller las tome. El acento se normaliza porque el tipo viene escrito
      // de varias formas en las órdenes viejas.
      const tipo = String(o.tipo_de_servicio || "").toUpperCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
      const esEntrada = tipo === "ENTRADA";
      const esProgramacion = tipo.startsWith("PROGRAMA");
      if (!esEntrada && !esProgramacion) throw new Error("Solo se dividen órdenes de ENTRADA o PROGRAMACIÓN.");
      if ((o.estado_reparacion || "POR ASIGNAR").toUpperCase() !== "POR ASIGNAR" || o.tecnico_uid || o.tecnico_asignado) {
        throw new Error("La orden ya fue tomada por el taller: no se puede dividir.");
      }
      const equipos = Array.isArray(o.equipos) ? o.equipos : [];
      const porId = new Map(equipos.filter(e => e && e.id && !e.eliminado).map(e => [e.id, e]));
      for (const id of todosIds) {
        if (!porId.has(id)) throw new Error("Un equipo elegido ya no está en la orden. Vuelve a abrir el reparto.");
      }
      const movidos = new Set(todosIds);
      const quedan = equipos.filter(e => !(e && movidos.has(e.id)));
      restantes = quedan.filter(e => e && !e.eliminado).length;
      if (!restantes) throw new Error("La orden madre debe quedarse con al menos un equipo.");

      const now = firebase.firestore.FieldValue.serverTimestamp();
      const uid = user?.uid || "";
      const email = user?.email || null;
      // Lo que una hija hereda: identidad de la orden (cliente, tipo,
      // contrato, gestión) y, SOLO en una ENTRADA, la devolución de origen y
      // la recepción sellada por el acuse (mismos campos que copia
      // onOrdenDevolucionWrite). Una PROGRAMACIÓN no trae nada de eso: sus
      // radios salen de bodega, no los recibió el mostrador — y heredar
      // `entrada_inspeccion` haría que onOrdenWritePool la tratara como
      // inspección (no movería inventario al entregar). NO hereda notas
      // técnicas, fotos ni searchTokens (los regenera onWriteSearchTokens).
      const heredado = {
        cliente_id: o.cliente_id || "",
        cliente_nombre: o.cliente_nombre || "",
        vendedor_asignado: o.vendedor_asignado || "",
        tipo_de_servicio: o.tipo_de_servicio,
        estado_reparacion: "POR ASIGNAR",
        contrato: o.contrato || { aplica: false, contrato_doc_id: null, contrato_id: null, motivo_no_aplica: null },
        ...(o.gestion ? { gestion: o.gestion } : {}),
        ...(esEntrada ? {
          entrada_inspeccion: o.entrada_inspeccion || { tipo: "entrada", ref_id: null },
          fecha_recepcion: o.fecha_recepcion || now,
          recepcion_por_uid: o.recepcion_por_uid || "system",
          recepcion_por_email: o.recepcion_por_email || null,
          ...(o.receptor_recepcion_nombre !== undefined ? { receptor_recepcion_nombre: o.receptor_recepcion_nombre } : {}),
          ...(o.firma_recepcion_url !== undefined ? { firma_recepcion_url: o.firma_recepcion_url } : {}),
          ...(o.recepcion_sin_firma !== undefined ? { recepcion_sin_firma: o.recepcion_sin_firma } : {}),
          ...(o.recepcion_sin_firma_motivo !== undefined ? { recepcion_sin_firma_motivo: o.recepcion_sin_firma_motivo } : {}),
        } : {}),
      };
      const obsOriginal = String(o.observaciones || "");
      gruposLimpios.forEach((ids, i) => {
        const hijaId = nuevas[i];
        const eqs = ids.map(id => porId.get(id));
        tx.set(db.collection("ordenes_de_servicio").doc(hijaId), {
          ...heredado,
          equipos: eqs,
          observaciones: esEntrada ? obsHija(obsOriginal, eqs.length, ordenId) : obsHijaProg(obsOriginal, eqs.length, ordenId),
          dividida_de: ordenId,
          fecha_creacion: now,
          fecha_modificacion: now,
          creado_por_uid: uid,
          creado_por_email: email,
          eliminado: false,
          os_logs: [{ action: "CREAR", by: uid, dividida_de: ordenId, at: firebase.firestore.Timestamp.now() }],
        });
      });
      tx.update(madreRef, {
        equipos: quedan,
        observaciones: obsMadre(obsOriginal, restantes, nuevas, todosIds.length),
        dividida_en: firebase.firestore.FieldValue.arrayUnion(...nuevas),
        fecha_modificacion: now,
        os_logs: firebase.firestore.FieldValue.arrayUnion({
          action: "DIVIDIR", by: uid, en: nuevas, equipos_movidos: todosIds.length,
          at: firebase.firestore.Timestamp.now(),
        }),
      });
    });
    return { nuevas, restantes };
  },

  /**
   * Mark order as completed. Captures `completado_por_email` so the
   * timeline can attribute the action, and appends an `os_logs` entry.
   * @param {string} ordenId - Order ID
   * @param {{qcRequerido?: boolean}} [opts] - qcRequerido:false para órdenes
   *   de ENTRADA (inspección de devueltos): no hay entrega posterior que
   *   proteger con QC — su terminal es CERRADA (ENTRADA).
   * @returns {Promise<void>}
   */
  async completeOrder(ordenId, { qcRequerido = true } = {}) {
    const db = firebase.firestore();
    const user = firebase.auth().currentUser;
    await db.collection("ordenes_de_servicio").doc(ordenId).update({
      estado_reparacion: "COMPLETADO (EN OFICINA)",
      fecha_completado: firebase.firestore.FieldValue.serverTimestamp(),
      completado_por_uid: user?.uid || '',
      completado_por_email: user?.email || '',
      // Candado de QC: a partir de aquí la entrega exige qc.resultado ==
      // 'aprobado' (rules + UI). Las órdenes completadas ANTES del despliegue
      // no llevan la marca y quedan exentas (corte legacy). Visitas y
      // devoluciones nunca pasan por completeOrder; las ENTRADA sí pasan
      // pero quedan exentas (qcRequerido:false — cierran sin entrega).
      qc_requerido: qcRequerido,
      os_logs: firebase.firestore.FieldValue.arrayUnion({
        action: 'COMPLETAR',
        by: user?.uid || ''
      })
    });
  },

  /**
   * Control de calidad — aprobar. Estampa `qc` (resultado vigente que
   * habilita la entrega) y agrega la pasada a `qc_historial` (métricas
   * por técnico/motivo). Solo jefe_taller/admin (rules protegen el campo).
   * @param {string} ordenId
   * @param {{tipo:string, checklist:Object, observaciones?:string}} payload
   */
  async saveQcAprobado(ordenId, { tipo, checklist, observaciones = '', equipos = null }) {
    const db = firebase.firestore();
    const user = firebase.auth().currentUser;
    const orden = (await db.collection("ordenes_de_servicio").doc(ordenId).get()).data() || {};
    const cobertura = qcCoberturaDe(orden);
    const auto = qcAutoverificadoDe(orden, user?.uid || '');
    await db.collection("ordenes_de_servicio").doc(ordenId).update({
      qc: {
        resultado: 'aprobado',
        tipo,
        checklist,
        observaciones,
        ...qcPorEquipoDe(equipos),
        // Qué cubrió esta firma. equipos_n lo compara la regla de entrega
        // (qcCubreLosEquipos): si después se agregan equipos, el QC caduca.
        // seriales deja el rastro de QUÉ unidades se revisaron — el checklist
        // es por orden, así que sin esto una firma sobre 10 radios no podía
        // decir cuáles.
        equipos_n: cobertura.equipos_n,
        seriales: cobertura.seriales,
        ...auto,
        por_uid: user?.uid || '',
        por_email: user?.email || '',
        fecha: firebase.firestore.FieldValue.serverTimestamp()
      },
      // serverTimestamp no es válido dentro de arrayUnion → fecha ISO local.
      qc_historial: firebase.firestore.FieldValue.arrayUnion({
        resultado: 'aprobado',
        tipo,
        checklist,
        observaciones,
        ...qcPorEquipoHistorialDe(equipos),
        equipos_n: cobertura.equipos_n,
        tecnico_uid: orden.tecnico_uid || '',
        tecnico: orden.tecnico_asignado || '',
        ...auto,
        por_email: user?.email || '',
        fecha_iso: new Date().toISOString()
      }),
      os_logs: firebase.firestore.FieldValue.arrayUnion({
        action: 'QC_APROBADO',
        by: user?.uid || ''
      })
    });
  },

  /**
   * Control de calidad — rechazar. Registra el rechazo (motivos por
   * categoría + observaciones) y devuelve la orden a ASIGNADO para que
   * el técnico corrija; la transición COMPLETADO→ASIGNADO solo es legal
   * en rules cuando el mismo write estampa qc.resultado='rechazado'.
   * @param {string} ordenId
   * @param {{tipo:string, checklist:Object, motivos:string[], observaciones?:string}} payload
   */
  async saveQcRechazado(ordenId, { tipo, checklist, motivos, observaciones = '', equipos = null }) {
    const db = firebase.firestore();
    const user = firebase.auth().currentUser;
    const orden = (await db.collection("ordenes_de_servicio").doc(ordenId).get()).data() || {};
    const cobertura = qcCoberturaDe(orden);
    const auto = qcAutoverificadoDe(orden, user?.uid || '');
    await db.collection("ordenes_de_servicio").doc(ordenId).update({
      estado_reparacion: "ASIGNADO",
      qc: {
        resultado: 'rechazado',
        tipo,
        checklist,
        motivos,
        observaciones,
        ...qcPorEquipoDe(equipos),
        equipos_n: cobertura.equipos_n,
        seriales: cobertura.seriales,
        ...auto,
        por_uid: user?.uid || '',
        por_email: user?.email || '',
        fecha: firebase.firestore.FieldValue.serverTimestamp()
      },
      qc_historial: firebase.firestore.FieldValue.arrayUnion({
        resultado: 'rechazado',
        tipo,
        checklist,
        motivos,
        observaciones,
        ...qcPorEquipoHistorialDe(equipos),
        equipos_n: cobertura.equipos_n,
        tecnico_uid: orden.tecnico_uid || '',
        tecnico: orden.tecnico_asignado || '',
        ...auto,
        por_email: user?.email || '',
        fecha_iso: new Date().toISOString()
      }),
      os_logs: firebase.firestore.FieldValue.arrayUnion({
        action: 'QC_RECHAZADO',
        by: user?.uid || ''
      })
    });
  },

  /**
   * Acknowledge receipt of equipment when the client drops it off at the
   * counter. Records the signed acknowledgement (firma + nombre del que
   * entrega) and transitions the order from POR ASIGNAR to
   * RECIBIDO EN MOSTRADOR so the timeline reflects the physical handoff.
   * The order still needs a technician assigned afterwards — the flujo
   * continues normally from there.
   * @param {string} ordenId
   * @param {{receptorNombre:string, firmaUrl:string}} payload
   */
  async receiveAtCounter(ordenId, { receptorNombre, firmaUrl, sinFirma = false, sinFirmaMotivo = '', cedula = '' }) {
    const db = firebase.firestore();
    const user = firebase.auth().currentUser;
    await db.collection("ordenes_de_servicio").doc(ordenId).update({
      estado_reparacion: "RECIBIDO EN MOSTRADOR",
      fecha_recepcion: firebase.firestore.FieldValue.serverTimestamp(),
      recepcion_por_uid: user?.uid || '',
      recepcion_por_email: user?.email || '',
      firma_recepcion_url: firmaUrl || null,
      receptor_recepcion_nombre: receptorNombre,
      // Cédula de quien entrega — hoy solo la captura la firma en tablet.
      receptor_recepcion_cedula: cedula || null,
      recepcion_sin_firma: !!sinFirma,
      recepcion_sin_firma_motivo: sinFirma ? sinFirmaMotivo : null,
      os_logs: firebase.firestore.FieldValue.arrayUnion({
        action: 'RECIBIR_MOSTRADOR',
        by: user?.uid || ''
      })
    });
  },

  /**
   * Pide la copia por correo de la nota de una tanda. Solo marca la solicitud;
   * el correo lo arma y lo encola el backend (onOrdenEntregada →
   * lib/notaTandaEntrega.js) y onMailQueued espeja el resultado real del SMTP
   * de vuelta a `envio.status`. Mismo circuito que el acuse de devolución: el
   * front nunca escribe en mail_queue, así el reenvío tras un fallo es un
   * cambio de estado y no un correo duplicado.
   *
   * En transacción porque reescribe el array completo (no hay forma de tocar
   * un solo elemento) y otra pestaña pudo agregar una tanda entre medio.
   *
   * @param {string} ordenId
   * @param {string} numero  el `numero` de la tanda ({ordenId}-E{n})
   * @param {string} to      correo del cliente
   */
  async solicitarEnvioTanda(ordenId, numero, to) {
    const correo = String(to || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) {
      throw new Error("El correo del cliente no tiene un formato válido.");
    }
    const db = firebase.firestore();
    const ref = db.collection("ordenes_de_servicio").doc(ordenId);
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new Error("La orden ya no existe.");
      const arr = EntregaTandas.tandas(snap.data()).map(t => ({ ...t }));
      const i = arr.findIndex(t => (t.numero || `${ordenId}-E${t.n}`) === numero);
      if (i < 0) throw new Error("Esa entrega ya no está en la orden.");
      const st = arr[i].envio?.status;
      if (st === 'solicitado' || st === 'encolado') {
        throw new Error("Esa nota ya está en camino.");
      }
      arr[i].envio = {
        status: 'solicitado', to: correo,
        at: firebase.firestore.Timestamp.now(), error: null,
      };
      tx.update(ref, { "entrega.tandas": arr });
    });
  },

  /**
   * Cierre por NO RETIRO — la válvula de casos viejos.
   *
   * El cliente nunca vino por sus radios y la orden lleva meses viva sonando
   * en el recordatorio. Se archiva CON los equipos todavía en el estante: por
   * eso NO es una entrega (marcarla ENTREGADO haría que onOrdenWritePool
   * jurara que el cliente los tiene) y tiene terminal propio,
   * CERRADA (SIN RETIRAR). El trigger deja las unidades pendientes en
   * `no_retirado`, a la espera de una decisión de inventario.
   *
   * El motivo es obligatorio y lo exigen también las rules (≥10 chars):
   * cerrar un caso sin decir por qué es como no cerrarlo.
   *
   * @param {string} ordenId
   * @param {{motivo:string, contactos?:string}} payload
   */
  async cerrarSinRetirar(ordenId, { motivo, contactos = '' }) {
    const texto = String(motivo || '').trim();
    if (texto.length < 10) {
      throw new Error("Explica en una frase por qué se cierra sin retirar (mínimo 10 caracteres).");
    }
    const db = firebase.firestore();
    const user = firebase.auth().currentUser;
    const orden = (await db.collection("ordenes_de_servicio").doc(ordenId).get()).data() || {};
    // Qué queda físicamente aquí. Lo que ya salió en una tanda NO entra: ese
    // radio está con el cliente y el pool ya lo sabe.
    const pendientes = (typeof EntregaTandas !== 'undefined')
      ? EntregaTandas.equiposPendientes(orden)
      : (orden.equipos || []).filter(e => e && !e.eliminado);
    await db.collection("ordenes_de_servicio").doc(ordenId).update({
      estado_reparacion: "CERRADA (SIN RETIRAR)",
      sin_retirar: {
        motivo: texto,
        contactos: String(contactos || '').trim() || null,
        fecha: firebase.firestore.Timestamp.now(),
        por_uid: user?.uid || '',
        por_email: user?.email || null,
        // Congelado de lo que quedó en la casa: la orden es el papel al que
        // se vuelve cuando el cliente aparezca dentro de un año.
        equipos: pendientes.map(e => ({
          id: e.id || null,
          serial: e.numero_de_serie || e.serial || null,
          modelo: e.modelo || null,
        })),
      },
      fecha_cierre_sin_retirar: firebase.firestore.FieldValue.serverTimestamp(),
      os_logs: firebase.firestore.FieldValue.arrayUnion({
        action: 'CERRAR_SIN_RETIRAR', by: user?.uid || '',
        equipos: pendientes.length, at: firebase.firestore.Timestamp.now(),
      }),
    });
    return { equipos: pendientes.length };
  },

  /**
   * Registrar una ENTREGA TARDÍA (recepción, 2026-10-07). La orden quedó en
   * COMPLETADO (EN OFICINA) pero el cliente se llevó los radios hace días o
   * meses (CEMENTO BAYANO 2026070104, CONCORD 2026080705). Marcarla ENTREGADO
   * por el camino normal no sirve: manda el correo de entrega de hoy y, peor,
   * onOrdenWritePool solo saca a `en_cliente` lo que sigue `en_taller` y
   * amarrado a esta orden — un radio que bodega ya "corrigió" a bodega no se
   * mueve. Aquí el pool se mueve PRIMERO desde el navegador (kardex
   * `salida_taller` con la fecha real) y después la orden pasa a ENTREGADO con
   * `correccion_terminal` (sin correo, fuera de las estadísticas del día).
   *
   * Qué radios se mueven y cuáles no (y se devuelven en `omitidos`):
   *   · en_taller / asignado_contrato → en_cliente (si cuelgan de OTRA orden
   *     abierta, no se tocan);
   *   · en_bodega / devuelto_revision / por_clasificar / no_retirado → en_cliente
   *     solo si no están con otro cliente;
   *   · en_cliente → ya está; con OTRO cliente se deja y se avisa;
   *   · vendido / baja → no se tocan.
   * La custodia es la del cliente de la orden; si la ficha ya colgaba de un
   * contrato de ese cliente, lo conserva.
   *
   * Con el contrato SIN FIRMAR (2026-12-03): `contratoSinFirma` es la misma
   * marca de la entrega con la firma pendiente — las rules se la exigen a
   * recepción en este write y onOrdenEntregada la lleva al contrato. Va
   * también en el pool-primero: sin ella las rules rechazarían la orden con
   * los radios ya movidos. `notaFirmada` es la nota en papel ya subida.
   * `anexoSinFirma` (2026-12-11) es lo mismo para el anexo de un aumento: la
   * marca nombra la gestión y onOrdenWriteGestion la lleva al expediente.
   *
   * @param {string} ordenId
   * @param {{fecha:Date, receptor?:string, notas?:string,
   *   contratoSinFirma?:{contrato_doc_id:string, contrato_id?:string, via?:string}|null,
   *   anexoSinFirma?:{gestion_id:string, contrato_id?:string, via?:string}|null,
   *   notaFirmada?:{url:string, path:string}|null}} payload
   */
  async registrarEntregaTardia(ordenId, { fecha, receptor = '', notas = '', contratoSinFirma = null, anexoSinFirma = null, notaFirmada = null }) {
    if (!(fecha instanceof Date) || Number.isNaN(fecha.getTime())) throw new Error('Indica la fecha real de la entrega.');
    if (fecha.getTime() > Date.now() + 60_000) throw new Error('La fecha de entrega no puede ser futura.');
    const db = firebase.firestore();
    const user = firebase.auth().currentUser;
    const S = window.EquiposPoolService;
    const snapO = await db.collection('ordenes_de_servicio').doc(ordenId).get();
    if (!snapO.exists) throw new Error('Orden no encontrada.');
    const orden = snapO.data() || {};
    const estadoDe = orden.estado_reparacion || '';
    if (estadoDe !== 'COMPLETADO (EN OFICINA)') throw new Error(`La orden está "${estadoDe}", no en COMPLETADO (EN OFICINA).`);
    const fechaTxt = fecha.toLocaleDateString('es-PA', { timeZone: 'America/Panama' });
    const clienteId = orden.cliente_id || '';
    const clienteNombre = orden.cliente_nombre || orden.cliente || '';

    // 1) Pool primero. Lo que ya salió en una tanda no entra.
    const equipos = (typeof EntregaTandas !== 'undefined')
      ? EntregaTandas.equiposPendientes(orden)
      : (orden.equipos || []).filter(e => e && !e.eliminado);
    const movidos = [], omitidos = [];
    if (S) {
      const E = S.ESTADOS;
      for (const e of equipos) {
        const serial = e.numero_de_serie || e.serial || '';
        if (!serial) continue;
        let docs = [];
        try { docs = await S.findBySerial(serial); } catch (_) { docs = []; }
        const ficha = docs.length > 1
          ? (docs.find(d => S._mismoModelo(d, e.modelo_id || null, e.modelo || '')) || null)
          : (docs[0] || null);
        if (!ficha) { omitidos.push({ serial, motivo: 'sin ficha en el pool' }); continue; }
        const est = ficha.estado;
        const otroCliente = ficha.asignacion?.cliente_id && clienteId && ficha.asignacion.cliente_id !== clienteId;
        if (est === E.EN_CLIENTE) {
          if (otroCliente) omitidos.push({ serial, motivo: `figura con ${ficha.asignacion.cliente_nombre || 'otro cliente'}` });
          continue;                                     // ya está con el cliente
        }
        if ([E.VENDIDO, E.BAJA].includes(est)) { omitidos.push({ serial, motivo: S.ESTADO_LABELS[est] || est }); continue; }
        if ([E.EN_TALLER, E.ASIGNADO].includes(est) && ficha.orden_actual_id && ficha.orden_actual_id !== ordenId) {
          omitidos.push({ serial, motivo: `en taller con la orden ${ficha.orden_actual_id}` }); continue;
        }
        if (otroCliente) { omitidos.push({ serial, motivo: `asignado a ${ficha.asignacion.cliente_nombre || 'otro cliente'}` }); continue; }
        const asignacion = (ficha.asignacion?.contrato_doc_id && !otroCliente)
          ? { ...ficha.asignacion }
          : { contrato_doc_id: null, contrato_id: '', cliente_id: clienteId, cliente_nombre: clienteNombre };
        try {
          await S.cambiarEstado(ficha.id, E.EN_CLIENTE, {
            esperado: est, tipo: 'salida_taller',
            ref: { tipo: 'orden', id: ordenId, label: ordenId },
            notas: `Entrega tardía registrada por recepción: el cliente lo tiene desde el ${fechaTxt}.`,
            extra: { asignacion, orden_actual_id: null, verificado: false,
                     custodia_faltante: firebase.firestore.FieldValue.delete(),
                     pendiente_devolucion: firebase.firestore.FieldValue.delete() },
          }, user);
          movidos.push({ serial, de: est });
        } catch (err) {
          omitidos.push({ serial, motivo: err.message || String(err) });
        }
      }
    }

    // 2) La orden. `fecha_entrega` lleva la fecha REAL (las métricas la leen).
    const hoy = firebase.firestore.Timestamp.now();
    await db.collection('ordenes_de_servicio').doc(ordenId).set({
      estado_reparacion: 'ENTREGADO AL CLIENTE',
      fecha_entrega: firebase.firestore.Timestamp.fromDate(fecha),
      no_recibido: true,                       // sin firma digital: entrega registrada a posteriori
      receptor_nombre: String(receptor || '').trim() || null,
      notas_entrega: String(notas || '').trim() || null,
      entrega_por_uid: user?.uid || '',
      entrega_por_email: user?.email || null,
      correccion_terminal: true,
      correccion_terminal_at: hoy,
      correccion_terminal_de: estadoDe,
      ...(contratoSinFirma?.contrato_doc_id ? { entrega_contrato_sin_firma: {
        contrato_doc_id: contratoSinFirma.contrato_doc_id,
        contrato_id: contratoSinFirma.contrato_id || null,
        via: contratoSinFirma.via || 'recepcion',
        por_uid: user?.uid || '', por_email: user?.email || null, at: hoy,
      } } : {}),
      ...(anexoSinFirma?.gestion_id ? { entrega_anexo_sin_firma: {
        gestion_id: anexoSinFirma.gestion_id,
        contrato_id: anexoSinFirma.contrato_id || null,
        via: anexoSinFirma.via || 'recepcion',
        por_uid: user?.uid || '', por_email: user?.email || null, at: hoy,
      } } : {}),
      ...(notaFirmada?.url ? {
        nota_firmada_url: notaFirmada.url, nota_firmada_path: notaFirmada.path || null, nota_firmada_at: hoy,
      } : {}),
      entrega_tardia: {
        registrada_at: hoy, fecha_real: firebase.firestore.Timestamp.fromDate(fecha),
        receptor: String(receptor || '').trim() || null,
        por_uid: user?.uid || '', por_email: user?.email || null,
        movidos: movidos.map(m => m.serial), omitidos,
      },
      os_logs: firebase.firestore.FieldValue.arrayUnion({
        action: 'ENTREGA_TARDIA', by: user?.uid || '', at: hoy,
        nota: `Entregado el ${fechaTxt}${receptor ? ` a ${String(receptor).trim()}` : ''}. ${movidos.length} radio(s) pasaron al cliente` + (omitidos.length ? `; ${omitidos.length} sin mover` : '') + '.',
      }),
    }, { merge: true });
    return { movidos, omitidos };
  },

  // ── El contrato de la orden se anuló: las dos salidas (2026-09-15) ────────
  // Anular un contrato dejaba su orden viva y sin destino: no se puede
  // entregar (el candado de firma deniega bajo un contrato anulado), el editor
  // de cabecera solo abre en POR ASIGNAR, y "CERRADA (SIN RETIRAR)" mentiría
  // diciendo que el cliente no vino a buscar unos radios que ni contrato
  // tienen. El trigger de la anulación ya reparte lo que puede solo
  // (functions/src/domain/ordenesAnulacion.js) y SEÑALA —sin tocar el estado—
  // las que tienen equipos preparados, porque ahí adivinar cuesta caro. Estas
  // dos son la decisión humana que faltaba.

  /**
   * PUERTA 1 — el papel se rehizo: la orden pasa al contrato nuevo.
   * El trabajo es el mismo (los mismos radios, la misma programación); lo
   * único que cambia es bajo qué contrato se entregan. No toca el estado: la
   * orden sigue donde estaba y la entrega sale por el camino normal.
   *
   * @param {string} ordenId
   * @param {{contratoDocId:string, contratoId?:string, motivo?:string}} payload
   */
  async repuntarContratoOrden(ordenId, { contratoDocId, contratoId = '', motivo = '' }) {
    if (!contratoDocId) throw new Error('Indica a qué contrato pasa la orden.');
    const db = firebase.firestore();
    const user = firebase.auth().currentUser;
    const orden = (await db.collection('ordenes_de_servicio').doc(ordenId).get()).data() || {};
    const anterior = orden.contrato?.contrato_id || orden.contrato?.contrato_doc_id || '—';
    if (orden.contrato?.contrato_doc_id === contratoDocId) {
      throw new Error('La orden ya está bajo ese contrato.');
    }
    await db.collection('ordenes_de_servicio').doc(ordenId).update({
      contrato: { aplica: true, contrato_doc_id: contratoDocId, contrato_id: contratoId || '', motivo_no_aplica: null },
      contrato_repuntado_desde: anterior,
      contrato_repuntado_at: firebase.firestore.FieldValue.serverTimestamp(),
      // La marca del trigger se apaga: ya se decidió.
      contrato_anulado_revisar: firebase.firestore.FieldValue.delete(),
      os_logs: firebase.firestore.FieldValue.arrayUnion({
        action: 'REPUNTAR_CONTRATO', by: user?.uid || '', at: firebase.firestore.Timestamp.now(),
        nota: `De ${anterior} a ${contratoId || contratoDocId}${motivo ? ` — ${motivo}` : ''}`,
      }),
    });
    return { de: anterior, a: contratoId || contratoDocId };
  },

  /**
   * PUERTA 2 — el contrato no va a proceder: la orden se ANULA.
   * Terminal con motivo escrito, igual que el cierre sin retirar: cerrar un
   * caso sin decir por qué es como no cerrarlo. Los radios que nunca salieron
   * vuelven a bodega — lo hace onOrdenWritePool al ver el estado, no esta
   * función: el pool tiene un solo camino de escritura.
   *
   * @param {string} ordenId
   * @param {{motivo:string}} payload
   */
  async anularOrden(ordenId, { motivo }) {
    const texto = String(motivo || '').trim();
    if (texto.length < 10) {
      throw new Error('Explica en una frase por qué se anula la orden (mínimo 10 caracteres).');
    }
    const db = firebase.firestore();
    const user = firebase.auth().currentUser;
    const orden = (await db.collection('ordenes_de_servicio').doc(ordenId).get()).data() || {};
    const pendientes = (typeof EntregaTandas !== 'undefined')
      ? EntregaTandas.equiposPendientes(orden)
      : (orden.equipos || []).filter(e => e && !e.eliminado);
    await db.collection('ordenes_de_servicio').doc(ordenId).update({
      estado_reparacion: 'ANULADA',
      estado_previo: orden.estado_reparacion || null,
      anulada_motivo: texto,
      anulada_por_contrato: orden.contrato?.contrato_id || null,
      anulada_at: firebase.firestore.FieldValue.serverTimestamp(),
      contrato_anulado_revisar: firebase.firestore.FieldValue.delete(),
      os_logs: firebase.firestore.FieldValue.arrayUnion({
        action: 'ANULAR', by: user?.uid || '', at: firebase.firestore.Timestamp.now(),
        equipos: pendientes.length, nota: texto,
      }),
    });
    return { equipos: pendientes.length };
  },

  /**
   * Entrega PARCIAL — registra una tanda de equipos que el cliente se lleva
   * hoy, dejando el resto en el taller. NO toca `estado_reparacion`: la orden
   * sigue COMPLETADO (EN OFICINA) y solo el camino normal (confirmarEntrega)
   * la cierra, cuando salga lo último. Ver domain/entregaTandas.js.
   *
   * En transacción porque el mostrador puede tener dos pestañas abiertas (o
   * dos personas atendiendo): sin ella, dos tandas simultáneas se pisarían el
   * correlativo y podrían entregar el mismo radio dos veces. El array se lee
   * y se reescribe completo — arrayUnion no sirve, hay que numerar contra lo
   * que ya está.
   *
   * @param {string} ordenId
   * @param {{equipoIds:string[], receptorNombre:string, receptorCedula?:string,
   *          firmaUrl?:string, sinId?:boolean, sinIdMotivo?:string, notas?:string}} payload
   * @returns {Promise<{n:number, numero:string, pendientes:number}>}
   */
  async registrarTandaEntrega(ordenId, {
    equipoIds, receptorNombre, receptorCedula = '', firmaUrl = null,
    sinId = false, sinIdMotivo = '', notas = '', idVerificada = false,
  }) {
    const db = firebase.firestore();
    const user = firebase.auth().currentUser;
    const pedidos = [...new Set((equipoIds || []).filter(Boolean).map(String))];
    if (!pedidos.length) throw new Error("Marca al menos un equipo para entregar.");
    if (!String(receptorNombre || '').trim()) throw new Error("Falta el nombre de quien recibe.");

    const ref = db.collection("ordenes_de_servicio").doc(ordenId);
    let salida = null;
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new Error("La orden ya no existe.");
      const o = snap.data();
      if (o.eliminado === true) throw new Error("La orden está eliminada.");
      if (!EntregaTandas.admiteTandas(o)) {
        throw new Error("La entrega parcial es solo para órdenes de REPARACIÓN.");
      }
      if ((o.estado_reparacion || "").toUpperCase() !== "COMPLETADO (EN OFICINA)") {
        throw new Error("La orden no está lista para entregar.");
      }

      // Los pendientes se recalculan DENTRO de la transacción: entre que se
      // abrió la hoja y se confirmó, otra tanda pudo llevarse alguno.
      const pendientes = EntregaTandas.equiposPendientes(o);
      const porClave = new Map(pendientes.map(e => [EntregaTandas.claveEquipo(e), e]));
      const elegidos = [];
      for (const id of pedidos) {
        const e = porClave.get(id);
        if (!e) throw new Error("Un equipo marcado ya se entregó o salió de la orden. Vuelve a abrir la entrega.");
        elegidos.push(e);
      }
      // La ÚLTIMA no se registra como tanda: esa es la entrega de siempre,
      // que además cierra la orden y dispara pool/facturación. Dejarla pasar
      // por aquí crearía un segundo camino de cierre.
      if (elegidos.length >= pendientes.length) {
        throw new Error("Estás marcando todo lo que queda: eso es la entrega completa, usa el botón Entregar.");
      }

      const previas = EntregaTandas.tandas(o);
      const { n, numero } = EntregaTandas.siguienteTanda(o, ordenId);
      const tanda = {
        n, numero,
        // serverTimestamp no es válido dentro de un array → Timestamp.now().
        fecha: firebase.firestore.Timestamp.now(),
        por_uid: user?.uid || '',
        por_email: user?.email || null,
        receptor_nombre: String(receptorNombre).trim(),
        receptor_cedula: String(receptorCedula || '').trim() || null,
        firma_url: firmaUrl || null,
        sin_id: !!sinId,
        sin_id_motivo: sinId ? String(sinIdMotivo || '').trim() : null,
        // Quién verificó la cédula física y cuándo (2026-11-17).
        id_verificada: (idVerificada && !sinId) ? {
          por_uid: user?.uid || '',
          por_email: user?.email || null,
          at: firebase.firestore.Timestamp.now(),
        } : null,
        notas: String(notas || '').trim() || null,
        equipos: elegidos.map(e => ({
          id: e.id || null,
          serial: e.numero_de_serie || e.serial || null,
          modelo: e.modelo || null,
        })),
      };
      tx.update(ref, {
        "entrega.tandas": [...previas, tanda],
        fecha_modificacion: firebase.firestore.FieldValue.serverTimestamp(),
        os_logs: firebase.firestore.FieldValue.arrayUnion({
          action: 'ENTREGA_PARCIAL', by: user?.uid || '', tanda: numero,
          equipos: elegidos.length, at: firebase.firestore.Timestamp.now(),
        }),
      });
      salida = { n, numero, pendientes: pendientes.length - elegidos.length };
    });
    return salida;
  },

  /**
   * Soft delete order. El motivo y la autoría quedan en el doc y en la
   * bitácora (os_logs) — las rules exigen motivo (≥10 chars), rol
   * admin/recepción y estado NO terminal (auditoría órdenes P2).
   * @param {string} ordenId - Order ID
   * @param {{motivo?: string}} [opts]
   * @returns {Promise<void>}
   */
  async deleteOrder(ordenId, { motivo = "" } = {}) {
    const db = firebase.firestore();
    const user = firebase.auth().currentUser;
    await db.collection("ordenes_de_servicio").doc(ordenId).update({
      eliminado: true,
      fecha_eliminacion: firebase.firestore.FieldValue.serverTimestamp(),
      eliminado_motivo: motivo,
      eliminado_por_uid: user?.uid || "",
      eliminado_por_email: user?.email || "",
      os_logs: firebase.firestore.FieldValue.arrayUnion({
        action: 'ELIMINAR',
        by: user?.uid || '',
        motivo: motivo
      })
    });
  },

  /**
   * Update equipment field
   * @param {string} ordenId - Order ID
   * @param {string} equipoId - Equipment ID
   * @param {string} campo - Field name
   * @param {any} valor - New value
   * @returns {Promise<void>}
   */
  async updateEquipmentField(ordenId, equipoId, campo, valor) {
    const db = firebase.firestore();
    const ordenRef = db.collection("ordenes_de_servicio").doc(ordenId);
    const ordenSnap = await ordenRef.get();
    
    if (!ordenSnap.exists) {
      throw new Error("Orden no encontrada");
    }
    
    const equipos = ordenSnap.data().equipos || [];
    const equipoIndex = equipos.findIndex(e => e.id === equipoId);
    
    if (equipoIndex === -1) {
      throw new Error("Equipo no encontrado");
    }
    
    const anterior = equipos[equipoIndex][campo];
    equipos[equipoIndex][campo] = valor;
    // El serial vive bajo DOS claves (`serial` es la que leen los triggers del
    // pool y los renders; `numero_de_serie` es el alias legacy de escritura).
    // Editar solo una dejaba al pool rastreando el serial viejo — se
    // sincronizan siempre juntas.
    const esSerial = campo === "numero_de_serie" || campo === "serial";
    if (esSerial) {
      equipos[equipoIndex].serial = valor;
      equipos[equipoIndex].numero_de_serie = valor;
    }

    // Cambiar un serial deja rastro. Antes esta función hacía un
    // `update({equipos})` pelado: ni `fecha_modificacion` ni `os_logs`, así que
    // el cambio era INDEMOSTRABLE — ni quién ni cuándo.
    //
    // Costó un caso real (TIL PANAMA, 2026-08): la tanda creó la fila con
    // "B8C10597", alguien la editó a "B8C1697" desde aquí, y al cerrar la
    // ENTRADA el equipo se quedó en cuarentena porque ese serial no existía en
    // el pool. Reconstruir qué había pasado exigió descartar hipótesis una por
    // una contra el kardex, y aun así nunca se supo QUIÉN lo editó.
    //
    // Solo el serial se registra: modelo y observaciones se corrigen a cada
    // rato y llenarían la bitácora de ruido. El serial es la identidad del
    // equipo — cambiarlo re-apunta el inventario.
    const patch = { equipos };
    if (esSerial) {
      patch.fecha_modificacion = firebase.firestore.FieldValue.serverTimestamp();
      patch.os_logs = firebase.firestore.FieldValue.arrayUnion({
        action: "EDITAR_SERIAL",
        by: firebase.auth().currentUser?.uid || "",
        by_email: firebase.auth().currentUser?.email || "",
        // ISO y no serverTimestamp: Firestore no admite sentinelas dentro de
        // un array (mismo patrón que el historial de equipos descartados).
        at_iso: new Date().toISOString(),
        de: String(anterior ?? ""),
        a: String(valor ?? ""),
      });
    }
    await ordenRef.update(patch);
  },

  /**
   * Soft delete equipment
   * @param {string} ordenId - Order ID
   * @param {string} equipoId - Equipment ID
   * @returns {Promise<void>}
   */
  async deleteEquipment(ordenId, equipoId) {
    const db = firebase.firestore();
    const ordenRef = db.collection("ordenes_de_servicio").doc(ordenId);
    const ordenSnap = await ordenRef.get();
    
    if (!ordenSnap.exists) {
      throw new Error("Orden no encontrada");
    }
    
    const equipos = ordenSnap.data().equipos || [];
    const equipoIndex = equipos.findIndex(e => e.id === equipoId);
    
    if (equipoIndex === -1) {
      throw new Error("Equipo no encontrado");
    }
    
    equipos[equipoIndex].eliminado = true;
    await ordenRef.update({ equipos });
  },

  /**
   * Batch update equipment accessories
   * @param {string} ordenId - Order ID
   * @param {Object} updates - Map of equipoId.campo => value
   * @returns {Promise<void>}
   */
  async batchUpdateAccessories(ordenId, updates) {
    const db = firebase.firestore();
    const ordenRef = db.collection("ordenes_de_servicio").doc(ordenId);
    const ordenSnap = await ordenRef.get();
    
    if (!ordenSnap.exists) {
      throw new Error("Orden no encontrada");
    }
    
    const equipos = ordenSnap.data().equipos || [];
    
    Object.keys(updates).forEach(key => {
      const [equipoId, campo] = key.split(".");
      const equipo = equipos.find(e => e.id === equipoId);
      if (equipo) {
        equipo[campo] = updates[key];
      }
    });
    
    await ordenRef.update({ equipos });
  },

  /**
   * Update technical note
   * @param {string} ordenId - Order ID
   * @param {string} nota - Technical note text
   * @returns {Promise<void>}
   */
  async updateTechnicalNote(ordenId, nota) {
    const db = firebase.firestore();
    await db.collection("ordenes_de_servicio").doc(ordenId).update({
      nota_tecnica: nota
    });
  },

  /**
   * Save the structured site-visit report (órdenes de VISITA TECNICA).
   * Replaces the old habit of dumping the field work narrative into
   * `nota_tecnica`: fecha real de la visita, motivo, trabajo/hallazgos
   * separados y elementos de sitio intervenidos (sin serial obligatorio,
   * y FUERA del array `equipos` para no contaminar equipos_pool).
   * @param {string} ordenId
   * @param {{fecha_visita:string, motivo:string, trabajo_realizado:string,
   *          hallazgos:string, elementos:Array<{tipo:string,detalle:string,serial:string}>}} informe
   */
  async saveInformeVisita(ordenId, informe) {
    const db = firebase.firestore();
    const user = firebase.auth().currentUser;
    await db.collection("ordenes_de_servicio").doc(ordenId).update({
      informe_visita: {
        fecha_visita:      informe.fecha_visita || null,
        motivo:            informe.motivo || null,
        trabajo_realizado: informe.trabajo_realizado || "",
        hallazgos:         informe.hallazgos || "",
        elementos:         Array.isArray(informe.elementos) ? informe.elementos : [],
        updated_at:        firebase.firestore.Timestamp.now(),
        updated_by_uid:    user?.uid || "",
        updated_by_email:  user?.email || ""
      },
      os_logs: firebase.firestore.FieldValue.arrayUnion({
        action: 'INFORME_VISITA',
        by: user?.uid || ''
      })
    });
  },

  /**
   * Close a VISITA TECNICA order in the field. Terminal state for visitas
   * (no delivery phase follows): requires either the signature of the
   * client's on-site staff (firmaUrl + receptor) or an explicit waiver
   * reason. Also stamps `fecha_completado`/`completado_por_*` so existing
   * sorts and timelines keep working.
   * @param {string} ordenId
   * @param {{firmaUrl:string|null, receptorNombre:string, receptorCargo:string,
   *          sinFirma:boolean, sinFirmaMotivo:string}} payload
   */
  async closeVisita(ordenId, { firmaUrl = null, receptorNombre = "", receptorCargo = "", sinFirma = false, sinFirmaMotivo = "" }) {
    const db = firebase.firestore();
    const user = firebase.auth().currentUser;
    await db.collection("ordenes_de_servicio").doc(ordenId).update({
      estado_reparacion: "CERRADA (VISITA)",
      fecha_cierre_visita: firebase.firestore.FieldValue.serverTimestamp(),
      fecha_completado: firebase.firestore.FieldValue.serverTimestamp(),
      completado_por_uid: user?.uid || '',
      completado_por_email: user?.email || '',
      firma_visita_url: firmaUrl || null,
      firma_visita_receptor: receptorNombre || null,
      firma_visita_cargo: receptorCargo || null,
      visita_sin_firma: !!sinFirma,
      visita_sin_firma_motivo: sinFirma ? sinFirmaMotivo : null,
      os_logs: firebase.firestore.FieldValue.arrayUnion({
        action: 'CERRAR_VISITA',
        by: user?.uid || ''
      })
    });
  },

  /**
   * Close an ENTRADA order (inspección de equipos devueltos). Terminal
   * state for entradas — no delivery phase follows: the units stay under
   * inventory control (bodega/baja se decide por serial en Equipos por
   * serial). `fecha_completado` ya la estampó completeOrder, no se toca.
   * @param {string} ordenId
   * @param {{observaciones?: string}} [payload]
   */
  async closeEntrada(ordenId, { observaciones = "" } = {}) {
    const db = firebase.firestore();
    const user = firebase.auth().currentUser;
    await db.collection("ordenes_de_servicio").doc(ordenId).update({
      estado_reparacion: "CERRADA (ENTRADA)",
      fecha_cierre_entrada: firebase.firestore.FieldValue.serverTimestamp(),
      cierre_entrada_por_uid: user?.uid || '',
      cierre_entrada_por_email: user?.email || '',
      cierre_entrada_observaciones: observaciones || null,
      os_logs: firebase.firestore.FieldValue.arrayUnion({
        action: 'CERRAR_ENTRADA',
        by: user?.uid || ''
      })
    });
  },

  /**
   * Load technicians for assignment dropdown. Incluye jefe_taller
   * (supervisor de taller): también trabaja órdenes y puede asignárselas
   * a sí mismo igual que un técnico.
   * @returns {Promise<Array<{uid: string, nombre: string, rol: string}>>}
   */
  _techCache: null,
  async loadTechnicians() {
    // Caché 5 min (auditoría órdenes P0): se leía en el boot de los filtros
    // Y de nuevo en cada apertura del modal Asignar — la plantilla de
    // técnicos casi nunca cambia dentro de una sesión.
    if (this._techCache && (Date.now() - this._techCache.ts) < 300000) {
      return this._techCache.data;
    }
    const leer = async () => {
      const db = firebase.firestore();
      const snapshot = await db.collection("usuarios")
        .where("rol", "in", ["tecnico", "tecnico_operativo", "jefe_taller"])
        .get();
      const technicians = [];
      snapshot.forEach(doc => {
        const data = doc.data();
        technicians.push({
          uid: doc.id,
          nombre: data.nombre || data.email || doc.id,
          rol: data.rol || ""
        });
      });
      return technicians.sort((a, b) =>
        a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' }));
    };
    // Y además memo de sesión (30 min): la caché en memoria muere en cada
    // navegación, y esta lectura iba en serie en el arranque de la bandeja.
    const data = window.Sesion?.memo
      ? await Sesion.memo("tecnicos", 30 * 60 * 1000, leer)
      : await leer();
    this._techCache = { ts: Date.now(), data };
    return data;
  },

  /**
   * Búsqueda de órdenes en el servidor (auditoría UX 2026-09-28, T6 / 4.2 #16).
   *
   * Sirve para órdenes de CUALQUIER antigüedad y combina texto + estado +
   * rango de fecha_creacion + paginación:
   *   · Texto → `searchTokens array-contains-any` con UNA palabra ancla (la
   *     más larga = la más selectiva). El índice guarda prefijos 3..8 de
   *     número/cliente/técnico (functions/src/lib/searchTokens.js), así que
   *     "hospi" o "202609" encuentran. Palabras de más de 8 letras se
   *     consultan por sus primeros 8 (y por sus últimos 8, que es el sufijo
   *     de serial más largo) y se verifican contra el texto.
   *   · Todas las palabras se verifican contra el texto crudo de la orden
   *     (AND): "hospital santo" ya no trae todo lo que tenga "santo".
   *   · Estado y fechas van al servidor cuando hay índice (ver
   *     firestore.indexes.json: searchTokens+fecha_creacion y
   *     searchTokens+estado_reparacion+fecha_creacion). Si el índice todavía
   *     no está (failed-precondition) se repite sin ellos y se filtra aquí.
   *   · Sin texto: estado y/o fechas solos, con los índices de siempre.
   *
   * @param {Object} p
   * @param {string} [p.filtroOrden]
   * @param {string} [p.filtroCliente]
   * @param {string} [p.filtroSerial]
   * @param {boolean} [p.quickSearch] - true: el mismo texto en todos los campos
   * @param {string} [p.estado] - estado_reparacion exacto
   * @param {Date|null} [p.desde] - fecha_creacion >= desde
   * @param {Date|null} [p.hasta] - fecha_creacion <= hasta
   * @param {number} [p.limit=100] - tamaño de página del servidor
   * @param {*} [p.cursor] - último doc de la página anterior (Cargar más)
   * @returns {Promise<{orders: Array, hayMas: boolean, cursor: *, filtradoEnCliente: boolean}>}
   */
  async buscarOrdenes({ filtroOrden = "", filtroCliente = "", filtroSerial = "", quickSearch = false,
                        estado = "", desde = null, hasta = null, limit = 100, cursor = null } = {}) {
    const db = firebase.firestore();

    // Espejo de functions/src/lib/searchTokens.js (normalize / prefijoConsulta).
    const PREFIX_MAX = 8;
    const normalize = (s) => String(s || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
    const palabras = (s) => normalize(s).split(/\s+/).filter(w => w.length >= 2);

    const campos = quickSearch
      ? { todo: palabras(filtroOrden || filtroCliente || filtroSerial) }
      : { orden: palabras(filtroOrden), cliente: palabras(filtroCliente), serial: palabras(filtroSerial) };
    const todas = [...new Set(Object.values(campos).flat())];
    const ancla = todas.slice().sort((a, b) => b.length - a.length)[0] || "";
    const valoresAncla = ancla
      ? [...new Set([ancla, ancla.slice(0, PREFIX_MAX), ancla.slice(-PREFIX_MAX)])]
      : [];

    const ms = (v) => {
      if (!v) return null;
      if (typeof v.toMillis === "function") return v.toMillis();
      if (v instanceof Date) return v.getTime();
      if (typeof v.seconds === "number") return v.seconds * 1000;
      const t = Date.parse(v);
      return Number.isNaN(t) ? null : t;
    };
    const desdeMs = desde ? desde.getTime() : null;
    const hastaMs = hasta ? hasta.getTime() : null;

    const EB = window.EstadosBandeja;
    const estadosServidor = estado ? (EB ? EB.estadosDe(estado) : [estado]) : [];
    const coincideEstado = (data) => EB
      ? EB.coincide(data, estado)
      : String(data.estado_reparacion || "POR ASIGNAR").trim().toUpperCase() === estado;

    // Verificación contra el texto crudo: el índice solo propone candidatos.
    const cumple = (data, id, { conEstadoYFecha }) => {
      if (data.eliminado === true) return false;
      if (ancla) {
        const txtOrden   = normalize(id);
        const txtCliente = normalize(data.cliente_nombre || data.cliente || "");
        const txtTecnico = normalize(data.tecnico_asignado || "");
        const txtTipo    = normalize(data.tipo_de_servicio || "");
        const seriales   = (data.equipos || []).filter(e => !e?.eliminado)
          .map(e => normalize(e?.numero_de_serie || e?.serial || e?.SERIAL || ""));
        const enSerial = (w) => seriales.some(s => s.includes(w));
        if (quickSearch) {
          const ok = campos.todo.every(w => txtOrden.includes(w) || txtCliente.includes(w)
            || txtTecnico.includes(w) || txtTipo.includes(w) || enSerial(w));
          if (!ok) return false;
        } else {
          if (!campos.orden.every(w => txtOrden.includes(w))) return false;
          if (!campos.cliente.every(w => txtCliente.includes(w))) return false;
          if (!campos.serial.every(enSerial)) return false;
        }
      }
      if (conEstadoYFecha) {
        if (estado && !coincideEstado(data)) return false;
        const f = ms(data.fecha_creacion);
        if (desdeMs != null && (f == null || f < desdeMs)) return false;
        if (hastaMs != null && (f == null || f > hastaMs)) return false;
      }
      return true;
    };

    const armar = ({ servidor }) => {
      let q = db.collection("ordenes_de_servicio");
      if (valoresAncla.length) q = q.where("searchTokens", "array-contains-any", valoresAncla);
      if (servidor) {
        // Una vista de dos estados (por_asignar) no cabe en un == junto al
        // array-contains-any de los tokens: se verifica en cliente (cumple).
        if (estado && estadosServidor.length === 1) q = q.where("estado_reparacion", "==", estadosServidor[0]);
        if (desde) q = q.where("fecha_creacion", ">=", desde);
        if (hasta) q = q.where("fecha_creacion", "<=", hasta);
        q = q.orderBy("fecha_creacion", "desc");
      }
      q = q.limit(limit);
      if (cursor) q = q.startAfter(cursor);
      return q;
    };

    const correr = async (servidor) => {
      const snap = await armar({ servidor }).get();
      const orders = [];
      snap.forEach(doc => {
        const data = doc.data();
        // Aun con filtro en servidor se re-verifica estado/fecha: es barato y
        // cubre docs legacy con fecha_creacion en otro tipo.
        if (cumple(data, doc.id, { conEstadoYFecha: true })) orders.push({ ordenId: doc.id, ...data });
      });
      const ultimo = snap.docs[snap.docs.length - 1] || null;
      return {
        orders: estado ? this._sinDevolucionSiPorAsignar(estado, orders) : orders,
        hayMas: snap.size >= limit,
        cursor: ultimo,
        filtradoEnCliente: !servidor,
      };
    };

    try {
      return await correr(true);
    } catch (err) {
      // Índice compuesto aún no desplegado: misma consulta sin estado/fecha
      // en el servidor. Las páginas quedan sin orden por fecha, pero nadie se
      // queda sin resultados mientras se construye el índice.
      if (err?.code !== "failed-precondition" || !valoresAncla.length) throw err;
      console.warn("[buscarOrdenes] falta índice compuesto, filtro estado/fecha en cliente:", err?.message);
      return await correr(false);
    }
  },

  /**
   * Compatibilidad: búsqueda de una sola página (la usa el palette Ctrl+K,
   * busquedaGlobalService). Devuelve solo el arreglo.
   * @returns {Promise<Array>}
   */
  async searchOrders({ filtroOrden = "", filtroCliente = "", filtroSerial = "", quickSearch = false } = {}) {
    if (![filtroOrden, filtroCliente, filtroSerial].some(s => String(s || "").trim())) return [];
    try {
      const r = await this.buscarOrdenes({ filtroOrden, filtroCliente, filtroSerial, quickSearch });
      return r.orders;
    } catch (err) {
      console.warn("[searchOrders] búsqueda indexada falló:", err?.code || err?.message);
      return [];
    }
  },

  // Memo de 60s por estado (2026-09-02, factura de agosto): los chips de la
  // bandeja llaman esto en cada clic y cada clic bajaba hasta 200 docs de
  // 8KB. Un chip repetido dentro del minuto sirve lo ya bajado; el costo es
  // que un cambio de OTRO usuario tarda ≤60s en reflejarse en el chip.
  _fbsMemo: new Map(),

  // "POR ASIGNAR" es la cola de ASIGNACIÓN de taller (2026-09-02, pedido del
  // dueño): las DEVOLUCIÓN viven en ese estado pero jamás llevan técnico —
  // fuera de esta vista. Misma convención que PendientesDomain.esColaDeTaller
  // (inline para no obligar a cargar pendientes.js en todas las páginas).
  _sinDevolucionSiPorAsignar(estado, rows) {
    if (String(estado || "").trim().toUpperCase() !== "POR ASIGNAR") return rows;
    return rows.filter(o => (o.tipo_de_servicio || "").toUpperCase() !== "DEVOLUCION");
  },

  /**
   * Filter orders by status
   * @param {string} estado - Status to filter by
   * @param {number} limit - Maximum results
   * @returns {Promise<Array>}
   */
  async filterByStatus(estado, limit = 200) {
    const memoKey = `${estado}|${limit}`;
    const hit = this._fbsMemo.get(memoKey);
    if (hit && (Date.now() - hit.at) < 60_000) return hit.rows;

    // Chips que son VISTAS (por_recibir / por_asignar, domain/estadosBandeja.js):
    // se consulta cada estado guardado, se filtra con la misma regla que la
    // etiqueta de la fila y se vuelve a ordenar por fecha.
    const EB = window.EstadosBandeja;
    if (EB && EB.esVista(estado)) {
      const partes = await Promise.all(EB.estadosDe(estado).map(e => this._filterByEstadoCrudo(e, limit)));
      const ms = (o) => {
        const f = o.fecha_creacion;
        if (!f) return 0;
        if (typeof f.toMillis === "function") return f.toMillis();
        if (typeof f.seconds === "number") return f.seconds * 1000;
        const t = new Date(f).getTime();
        return Number.isFinite(t) ? t : 0;
      };
      const rows = partes.flat().filter(o => EB.coincide(o, estado))
        .sort((a, b) => ms(b) - ms(a)).slice(0, limit);
      this._fbsMemo.set(memoKey, { at: Date.now(), rows });
      return rows;
    }
    const rows = await this._filterByEstadoCrudo(estado, limit);
    this._fbsMemo.set(memoKey, { at: Date.now(), rows });
    return rows;
  },

  // Una consulta por estado GUARDADO (sin memo: lo pone filterByStatus).
  async _filterByEstadoCrudo(estado, limit) {
    const db = firebase.firestore();

    try {
      // Try with index first
      const snap = await db.collection("ordenes_de_servicio")
        .where("estado_reparacion", "==", estado)
        .orderBy("fecha_creacion", "desc")
        .limit(limit)
        .get();

      let resultados = [];
      snap.forEach(doc => {
        const data = doc.data();
        if (data.eliminado === true) return;
        resultados.push({ ordenId: doc.id, ...data });
      });
      return this._sinDevolucionSiPorAsignar(estado, resultados);
    } catch (e) {
      // Fallback if index is missing (failed-precondition)
      if (e?.code === "failed-precondition") {
        console.log("🔄 Index missing, using fallback JS filter");

        const snapFallback = await db.collection("ordenes_de_servicio")
          .orderBy("fecha_creacion", "desc")
          .limit(limit)
          .get();

        const allDocs = [];
        snapFallback.forEach(doc => {
          const data = doc.data();
          if (data.eliminado === true) return;
          allDocs.push({ ordenId: doc.id, ...data });
        });

        const filtrados = this._sinDevolucionSiPorAsignar(estado,
          allDocs.filter(o => o.estado_reparacion === estado));
        return filtrados;
      }
      
      throw e; // Re-throw if not index issue
    }
  },

  /**
   * Cola de control de calidad, CONSULTADA AL SERVIDOR.
   *
   * Por qué existe (reporte jefa de taller 2026-08-19): el chip "QC" y el CTA
   * `?qc=1` del correo diario filtraban en cliente sobre la primera página —
   * las 40 órdenes MÁS RECIENTES. Pero una orden entra en cola de QC después de
   * completarse, así que las que el correo enumera son justamente las viejas:
   * el correo decía "5 órdenes esperando" y la página respondía "No se
   * encontraron coincidencias". Esta query no depende de esa ventana.
   *
   * Mismo criterio (y mismo índice compuesto qc_requerido+estado_reparacion)
   * que SenalesService.countOrdenesQcPendiente, que cuenta lo mismo en el home.
   * @param {number} [limit=200]
   * @returns {Promise<Array>} órdenes pendientes de QC, sin ordenar
   */
  async listQcPendientes(limit = 200) {
    const db = firebase.firestore();
    const snap = await db.collection("ordenes_de_servicio")
      .where("qc_requerido", "==", true)
      .where("estado_reparacion", "==", "COMPLETADO (EN OFICINA)")
      .limit(limit)
      .get();

    const out = [];
    snap.forEach(doc => {
      const o = { ordenId: doc.id, ...(doc.data() || {}) };
      // Predicado compartido con el cron y las señales (PendientesDomain:
      // espejo del servidor + test de sincronía). Aquí vivía la CUARTA copia
      // del criterio, que además no sabía detectar la sustitución de serial.
      if (PendientesDomain.esQcColaOperativa(o)) out.push(o);
    });
    return out;
  },

  /**
   * Órdenes por ID de documento, en un solo viaje por lote.
   *
   * Existe para el deep-link `?ids=` de los correos: la bandeja solo trae las
   * 40 más recientes y las órdenes que un correo enumera son por definición las
   * viejas, así que hay que pedirlas por nombre. Se usa `documentId() in [...]`,
   * que Firestore limita a 30 valores por consulta — de ahí los lotes.
   *
   * Los IDs inexistentes (una orden borrada desde que salió el correo)
   * simplemente no vuelven; no es un error.
   * @param {string[]} ids
   * @returns {Promise<Array>}
   */
  async listByIds(ids) {
    const limpios = [...new Set((ids || []).map(s => String(s).trim()).filter(Boolean))];
    if (!limpios.length) return [];

    const db = firebase.firestore();
    const col = db.collection("ordenes_de_servicio");
    const TAM = 30;
    const lotes = [];
    for (let i = 0; i < limpios.length; i += TAM) lotes.push(limpios.slice(i, i + TAM));

    const out = [];
    const snaps = await Promise.all(lotes.map(lote =>
      col.where(firebase.firestore.FieldPath.documentId(), "in", lote).get()));
    snaps.forEach(snap => snap.forEach(doc => {
      const d = doc.data() || {};
      // Una orden borrada (lógicamente) no se muestra aunque el correo la
      // nombrara: el correo es una foto del día anterior.
      if (d.eliminado === true) return;
      out.push({ ordenId: doc.id, ...d });
    }));
    return out;
  },

  /**
   * Update trabajo tecnico for a specific equipment in an order
   * @param {Object} params
   * @param {string} params.ordenId - Order ID
   * @param {number} params.equipoIdx - Index of equipment (in non-deleted array)
   * @param {string} params.texto - Technical work text
   * @param {string} params.uid - User ID
   * @param {string} params.email - User email
   * @returns {Promise<Array>} Updated equipos array
   */
  async updateTrabajoTecnico({ ordenId, equipoIdx, equipoIdxs = null, texto, uid, email }) {
    const db = firebase.firestore();
    const ordenRef = db.collection("ordenes_de_servicio").doc(ordenId);
    const snap = await ordenRef.get();

    if (!snap.exists) throw new Error("Orden no encontrada");

    const data = snap.data() || {};
    const equiposAll = Array.isArray(data.equipos) ? data.equipos : [];

    // Lote en UN write (auditoría órdenes P1.8): antes el "aplicar también a
    // estos seriales" llamaba esta función en serie — get+update del doc
    // completo POR EQUIPO (~2N viajes y la espera "Aplicando 3/5…").
    // equipoIdxs (índices sobre la lista sin eliminados) aplica el mismo
    // texto a todos en una sola lectura + una sola escritura.
    const objetivo = new Set(
      Array.isArray(equipoIdxs) && equipoIdxs.length ? equipoIdxs : [equipoIdx]
    );

    let nonDeletedIndex = -1;
    let aplicados = 0;
    equiposAll.forEach(e => {
      if (e?.eliminado) return;
      nonDeletedIndex++;
      if (!objetivo.has(nonDeletedIndex)) return;
      e.trabajo_tecnico = texto;
      e.trabajo_tecnico_updated_at = firebase.firestore.Timestamp.now();
      e.trabajo_tecnico_uid = uid;
      e.trabajo_tecnico_nombre = email;
      if (texto && texto.trim()) {
        e.intervencion_no_disponible = false;
        e.motivo_no_disponible = "";
      }
      aplicados++;
    });

    if (aplicados === 0) throw new Error("Equipo no encontrado");

    await ordenRef.update({ equipos: equiposAll });

    return equiposAll;
  },

  /**
   * Update no disponible status for a specific equipment in an order
   * @param {Object} params
   * @param {string} params.ordenId - Order ID
   * @param {string} params.equipoId - Equipment ID
   * @param {boolean} params.noDisponible - Flag for no disponible
   * @param {string} params.motivo - Free-text reason
   * @param {string} params.uid - User ID
   * @param {string} params.email - User email
   * @returns {Promise<Array>} Updated equipos array
   */
  async updateEquipoNoDisponible({ ordenId, equipoId, noDisponible, motivo, uid, email }) {
    const db = firebase.firestore();
    const ordenRef = db.collection("ordenes_de_servicio").doc(ordenId);
    const snap = await ordenRef.get();

    if (!snap.exists) throw new Error("Orden no encontrada");

    const data = snap.data() || {};
    const equiposAll = Array.isArray(data.equipos) ? data.equipos : [];
    const realIndex = equiposAll.findIndex(e => !e?.eliminado && e?.id === equipoId);

    if (realIndex === -1) throw new Error("Equipo no encontrado");

    equiposAll[realIndex].intervencion_no_disponible = !!noDisponible;
    equiposAll[realIndex].motivo_no_disponible = noDisponible ? (motivo || "") : "";
    equiposAll[realIndex].intervencion_no_disponible_updated_at = firebase.firestore.Timestamp.now();
    equiposAll[realIndex].intervencion_no_disponible_uid = uid;
    equiposAll[realIndex].intervencion_no_disponible_nombre = email;

    if (noDisponible) {
      equiposAll[realIndex].trabajo_tecnico = "";
      equiposAll[realIndex].trabajo_tecnico_updated_at = null;
      equiposAll[realIndex].trabajo_tecnico_uid = "";
      equiposAll[realIndex].trabajo_tecnico_nombre = "";
    }

    await ordenRef.update({ equipos: equiposAll });

    return equiposAll;
  },

  /**
   * Marca (o desmarca) un equipo como DESCARTADO durante la revisión de una
   * orden de ENTRADA — la inspección de devueltos no lleva QC, así que este
   * es su equivalente del "resultado: descartado" del QC. Solo estampa el
   * equipo dentro de la orden (el técnico sí puede escribirla); el registro
   * central en `equipos_descartados` lo hace el CIERRE de la entrada, igual
   * que en QC lo hace la firma.
   */
  async updateEquipoDescartado({ ordenId, equipoId, descartado, motivo, uid, email }) {
    const db = firebase.firestore();
    const ordenRef = db.collection("ordenes_de_servicio").doc(ordenId);
    const snap = await ordenRef.get();

    if (!snap.exists) throw new Error("Orden no encontrada");

    const data = snap.data() || {};
    const equiposAll = Array.isArray(data.equipos) ? data.equipos : [];
    const realIndex = equiposAll.findIndex(e => !e?.eliminado && e?.id === equipoId);

    if (realIndex === -1) throw new Error("Equipo no encontrado");

    equiposAll[realIndex].descartado_revision = !!descartado;
    equiposAll[realIndex].descarte_motivo = descartado ? (motivo || "") : "";
    equiposAll[realIndex].descarte_updated_at = firebase.firestore.Timestamp.now();
    equiposAll[realIndex].descarte_uid = uid;
    equiposAll[realIndex].descarte_email = email;

    await ordenRef.update({ equipos: equiposAll });

    return equiposAll;
  },

  /**
   * Marca (o desmarca) un equipo con una CONDICIÓN PARTICULAR desde la
   * intervención del técnico (petición Solangel 2026-09-04): el radio
   * funciona, pero arrastra una limitación que el taller no puede resolver.
   * Solo estampa el equipo dentro de la orden; el registro central por serial
   * en `equipos_condiciones` lo escribe la firma del QC (o el cierre de una
   * ENTRADA), igual que con el descarte.
   */
  async updateEquipoCondicion({ ordenId, equipoId, condicion, texto, uid, email }) {
    const db = firebase.firestore();
    const ordenRef = db.collection("ordenes_de_servicio").doc(ordenId);
    const snap = await ordenRef.get();

    if (!snap.exists) throw new Error("Orden no encontrada");

    const data = snap.data() || {};
    const equiposAll = Array.isArray(data.equipos) ? data.equipos : [];
    const realIndex = equiposAll.findIndex(e => !e?.eliminado && e?.id === equipoId);

    if (realIndex === -1) throw new Error("Equipo no encontrado");

    equiposAll[realIndex].condicion_especial = !!condicion;
    equiposAll[realIndex].condicion_texto = condicion ? (texto || "") : "";
    equiposAll[realIndex].condicion_updated_at = firebase.firestore.Timestamp.now();
    equiposAll[realIndex].condicion_uid = uid;
    equiposAll[realIndex].condicion_email = email;

    await ordenRef.update({ equipos: equiposAll });

    return equiposAll;
  },

  // ── Fotos de la orden: UNA galería, dos orígenes históricos ──────────────
  // (auditoría UX 2026-09-28, 4.2 #16). Había dos juegos de fotos que no se
  // veían entre sí: fotos_taller[] en la orden (galería del menú ⋯, con tipo
  // antes/después/detalle) y equipos[i].fotos[] (modal de intervención por
  // equipo), con permisos distintos y dos contadores. Desde ahora:
  //   · LECTURA: fotosDeOrden() junta los dos orígenes; la foto de un equipo
  //     trae equipo_id/equipo_serial como etiqueta.
  //   · ESCRITURA: siempre en fotos_taller[] (addFotoOrden), con la etiqueta
  //     de equipo opcional. equipos[i].fotos[] no recibe fotos nuevas; las
  //     viejas se siguen leyendo y se pueden dar de baja (softDeleteFotoOrden
  //     busca en los dos orígenes).
  //   · CONTADOR: fotos_taller_count = activas de AMBOS orígenes.
  //   · PERMISOS: puedeEliminarFoto() — un solo criterio para las dos vistas.

  _normSerialFoto(s) {
    return String(s || "").trim().toUpperCase().replace(/[\s-]+/g, "");
  },

  /**
   * Todas las fotos de la orden (activas y borradas), normalizadas y con su
   * origen. Las de equipos[i].fotos[] salen etiquetadas con el equipo.
   * @param {Object} data - documento de la orden
   * @returns {Array<Object>}
   */
  fotosDeOrden(data) {
    const norm = (f, extra) => ({
      id: f.id || "",
      url: f.url || "",
      path: f.path || "",
      tipo: f.tipo || "detalle",
      equipo_id: f.equipo_id || extra.equipo_id || null,
      equipo_serial: f.equipo_serial || extra.equipo_serial || null,
      nota: f.nota || "",
      uploaded_by_uid: f.uploaded_by_uid || "",
      uploaded_by_email: f.uploaded_by_email || "",
      uploaded_at: f.uploaded_at || null,
      deleted: f.deleted === true,
      deleted_by_uid: f.deleted_by_uid || null,
      deleted_by_email: f.deleted_by_email || null,
      deleted_at: f.deleted_at || null,
      origen: extra.origen,
    });
    const out = [];
    const deOrden = Array.isArray(data?.fotos_taller) ? data.fotos_taller : [];
    deOrden.forEach(f => { if (f) out.push(norm(f, { origen: "orden" })); });
    const equipos = Array.isArray(data?.equipos) ? data.equipos : [];
    equipos.forEach(e => {
      if (!e || e.eliminado) return;
      const fotos = Array.isArray(e.fotos) ? e.fotos : [];
      const serial = String(e.numero_de_serie || e.serial || e.SERIAL || "").trim() || null;
      fotos.forEach(f => { if (f) out.push(norm(f, { origen: "equipo", equipo_id: e.id || null, equipo_serial: serial })); });
    });
    return out;
  },

  /** Fotos vivas (no borradas, con URL) de los dos orígenes. */
  fotosActivasDeOrden(data) {
    return this.fotosDeOrden(data).filter(f => f.deleted !== true && !!f.url);
  },

  /**
   * Fotos vivas etiquetadas con un equipo (por id o, si la etiqueta vieja solo
   * trae serial, por serial normalizado).
   */
  fotosDeEquipo(data, equipo) {
    if (!equipo) return [];
    const id = equipo.id || null;
    const serial = this._normSerialFoto(equipo.numero_de_serie || equipo.serial || equipo.SERIAL || "");
    return this.fotosActivasDeOrden(data).filter(f =>
      (id && f.equipo_id === id) || (serial && this._normSerialFoto(f.equipo_serial) === serial));
  },

  /** Contador único de la orden (lo que muestra el badge de la fila). */
  contarFotosOrden(data) {
    return this.fotosActivasDeOrden(data).length;
  },

  /**
   * ¿Puede este usuario dar de baja esta foto? Un solo criterio para la
   * galería de la orden y el modal del equipo (antes eran dos listas
   * distintas): administración, jefatura y técnicos de taller, o quien la
   * subió.
   * @param {Object} foto
   * @param {{rol?: string, uid?: string}} quien
   */
  puedeEliminarFoto(foto, { rol = "", uid = "" } = {}) {
    const R = (typeof ROLES !== "undefined" && ROLES) || {};
    const r = String(rol || "").toLowerCase();
    const permitidos = [R.ADMIN || "administrador", R.JEFE_TALLER || "jefe_taller",
      R.TECNICO || "tecnico", R.TECNICO_OPERATIVO || "tecnico_operativo"]
      .map(x => String(x || "").toLowerCase());
    if (permitidos.includes(r)) return true;
    return !!(uid && foto?.uploaded_by_uid && foto.uploaded_by_uid === uid);
  },

  /**
   * Sube el registro de una foto a la orden (el archivo ya está en Storage).
   * Escribe SIEMPRE en fotos_taller[]; `equipo` (opcional) la etiqueta.
   * Devuelve la orden fresca, con el contador ya actualizado.
   * @param {{ordenId:string, foto:Object, equipo?:{id?:string, serial?:string}|null, user?:{uid?:string, email?:string}}} p
   */
  async addFotoOrden({ ordenId, foto, equipo = null, user = null }) {
    const db = firebase.firestore();
    const ordenRef = db.collection("ordenes_de_servicio").doc(ordenId);
    const ahora = firebase.firestore.Timestamp.now();
    const meta = {
      id: foto.id || `ft_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
      url: foto.url || "",
      path: foto.path || "",
      tipo: foto.tipo || "detalle",
      equipo_id: equipo?.id || foto.equipo_id || null,
      equipo_serial: equipo?.serial || foto.equipo_serial || null,
      nota: foto.nota || "",
      uploaded_by_uid: user?.uid || foto.uploaded_by_uid || "",
      uploaded_by_email: user?.email || foto.uploaded_by_email || "",
      uploaded_at: foto.uploaded_at || ahora,
      deleted: false,
    };
    await ordenRef.update({
      fotos_taller: firebase.firestore.FieldValue.arrayUnion(meta),
      os_logs: firebase.firestore.FieldValue.arrayUnion({
        action: "SUBIR_FOTO_TALLER", by: meta.uploaded_by_uid, email: meta.uploaded_by_email,
        tipo: meta.tipo, equipo_serial: meta.equipo_serial, ts: ahora,
      }),
      fotos_taller_updated_at: firebase.firestore.FieldValue.serverTimestamp(),
    });
    // Recuento sobre lectura fresca: arrayUnion no sabe cuántas quedaron.
    const fresh = await ordenRef.get();
    const data = fresh.exists ? (fresh.data() || {}) : {};
    const count = this.contarFotosOrden(data);
    await ordenRef.update({ fotos_taller_count: count });
    return { ordenId, ...data, fotos_taller_count: count };
  },

  /**
   * Da de baja (soft-delete) una foto, esté en fotos_taller[] o en
   * equipos[i].fotos[] (histórico). Devuelve la orden fresca.
   */
  async softDeleteFotoOrden({ ordenId, fotoId, uid = "", email = "" }) {
    const db = firebase.firestore();
    const ordenRef = db.collection("ordenes_de_servicio").doc(ordenId);
    const snap = await ordenRef.get();
    if (!snap.exists) throw new Error("Orden no encontrada");
    const data = snap.data() || {};
    const ahora = firebase.firestore.Timestamp.now();
    const baja = (f) => ({ ...f, deleted: true, deleted_by_uid: uid || "", deleted_by_email: email || "", deleted_at: ahora });

    let tipo = "";
    let found = false;
    const cambios = {};

    const deOrden = Array.isArray(data.fotos_taller) ? data.fotos_taller : [];
    const fotosOrden = deOrden.map(f => {
      if (!f || f.id !== fotoId || f.deleted === true) return f;
      found = true; tipo = f.tipo || "";
      return baja(f);
    });
    if (found) cambios.fotos_taller = fotosOrden;

    let equiposAll = Array.isArray(data.equipos) ? data.equipos : [];
    if (!found) {
      equiposAll = equiposAll.map(e => {
        if (!e || e.eliminado || !Array.isArray(e.fotos)) return e;
        let hit = false;
        const fotos = e.fotos.map(f => {
          if (!f || f.id !== fotoId || f.deleted === true) return f;
          hit = true; found = true; tipo = f.tipo || "";
          return baja(f);
        });
        return hit ? { ...e, fotos, fotos_updated_at: ahora } : e;
      });
      if (found) cambios.equipos = equiposAll;
    }
    if (!found) throw new Error("Foto no encontrada");

    const nuevo = { ...data, ...cambios };
    cambios.fotos_taller_count = this.contarFotosOrden(nuevo);
    cambios.fotos_taller_updated_at = firebase.firestore.FieldValue.serverTimestamp();
    cambios.os_logs = firebase.firestore.FieldValue.arrayUnion({
      action: "ELIMINAR_FOTO_TALLER", by: uid || "", email: email || "", tipo, ts: ahora,
    });
    await ordenRef.update(cambios);
    return { ordenId, ...nuevo, fotos_taller_count: cambios.fotos_taller_count };
  },

  /**
   * Get user data by UID
   * @param {string} uid - User ID
   * @returns {Promise<Object>}
   */
  // Memo de sesión (30 min, revalidación en segundo plano): la bandeja de
  // órdenes lo esperaba en serie ANTES de pedir las órdenes, aunque el rol
  // ya estaba en sessionStorage (Sesion). Misma política de 30 min que el rol.
  async getUserData(uid) {
    const leer = async () => {
      const db = firebase.firestore();
      const doc = await db.collection("usuarios").doc(uid).get();
      return doc.exists ? doc.data() : null;
    };
    if (!window.Sesion?.memo) return leer();
    return Sesion.memo(`usuario:${uid}`, 30 * 60 * 1000, leer);
  },

  // Clave bajo la que se guardan los consumos de un equipo: su id o, para
  // equipos legacy sin id, su número de serie. Única fuente para el ESCRITOR
  // (registro de materiales en ordenes-equipos). Los lectores (precarga de
  // cotizar-orden, snapshot de correo en ordenes-flujo) casan por id Y por
  // serial porque conviven consumos escritos bajo ambas claves.
  consumoKeyDe(equipo) {
    if (!equipo) return null;
    return equipo.id
      || String(equipo.numero_de_serie || equipo.serial || equipo.SERIAL || '').trim()
      || null;
  },

  async getConsumos(ordenId, { tipo, equipoId, orderByField } = {}) {
    const db = firebase.firestore();
    let q = db.collection("ordenes_de_servicio").doc(ordenId).collection("consumos");
    if (tipo) q = q.where("tipo", "==", tipo);
    if (equipoId) q = q.where("equipoId", "==", equipoId);
    if (orderByField) q = q.orderBy(orderByField, "desc");
    const snap = await q.get();
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
  },

  async getConsumo(ordenId, lineaId) {
    const db = firebase.firestore();
    const doc = await db.collection("ordenes_de_servicio").doc(ordenId).collection("consumos").doc(lineaId).get();
    if (!doc.exists) return null;
    return { id: doc.id, ...doc.data() };
  },

  async addConsumo(ordenId, data) {
    const db = firebase.firestore();
    return db.collection("ordenes_de_servicio").doc(ordenId).collection("consumos").add(data);
  },

  async updateConsumo(ordenId, lineaId, fields) {
    const db = firebase.firestore();
    return db.collection("ordenes_de_servicio").doc(ordenId).collection("consumos").doc(lineaId).update(fields);
  },

  async deleteConsumo(ordenId, lineaId) {
    const db = firebase.firestore();
    return db.collection("ordenes_de_servicio").doc(ordenId).collection("consumos").doc(lineaId).delete();
  },

  async updateOrder(id, fields) {
    const db = firebase.firestore();
    return db.collection("ordenes_de_servicio").doc(id).update(fields);
  },

  async mergeOrder(id, data) {
    const db = firebase.firestore();
    return db.collection("ordenes_de_servicio").doc(id).set(data, { merge: true });
  },

  async setOrder(id, data) {
    const db = firebase.firestore();
    return db.collection("ordenes_de_servicio").doc(id).set(data);
  },

  async listAll() {
    const db = firebase.firestore();
    const snap = await db.collection("ordenes_de_servicio").get();
    return snap.docs.map(doc => ({ ordenId: doc.id, ...doc.data() }));
  },

  // Sin orderBy en el servidor (auditoría UX 2026-09-28, P0 #6): ordenar por
  // `fecha_entrada` (campo que solo escribe el importador de Excel) dejaba
  // fuera TODAS las órdenes creadas en la app, porque Firestore excluye los
  // docs que no tienen el campo del orderBy. Se ordena aquí, más reciente
  // primero, por fecha_creacion con fecha_entrada de respaldo.
  async filterByStatuses(statuses) {
    const db = firebase.firestore();
    const snap = await db.collection("ordenes_de_servicio")
      .where("estado_reparacion", "in", statuses)
      .get();
    const ms = (o) => {
      const f = o.fecha_creacion || o.fecha_entrada;
      if (!f) return 0;
      if (typeof f.toMillis === "function") return f.toMillis();
      if (typeof f.seconds === "number") return f.seconds * 1000;
      const t = new Date(f).getTime();
      return Number.isFinite(t) ? t : 0;
    };
    return snap.docs
      .filter(doc => doc.data().eliminado !== true)
      .map(doc => ({ ordenId: doc.id, ...doc.data() }))
      .sort((a, b) => ms(b) - ms(a));
  },

  async getEquipoMeta(ordenId, equipoId) {
    const db = firebase.firestore();
    const doc = await db.collection("ordenes_de_servicio").doc(ordenId)
      .collection("equipos_meta").doc(equipoId).get();
    return doc.exists ? { id: doc.id, ...doc.data() } : null;
  },

  subscribeConsumos(ordenId, equipoId, callback) {
    const db = firebase.firestore();
    return db.collection("ordenes_de_servicio").doc(ordenId)
      .collection("consumos")
      .where("equipoId", "==", equipoId)
      .orderBy("added_at", "desc")
      .onSnapshot(snap => callback(snap.docs.map(d => ({ id: d.id, ...d.data() }))));
  },

  async setEquipoMeta(ordenId, equipoId, data, opts = { merge: true }) {
    const db = firebase.firestore();
    return db.collection("ordenes_de_servicio").doc(ordenId)
      .collection("equipos_meta").doc(equipoId).set(data, opts);
  },

  // ── Borradores de cotización (autoguardado de cotizar-orden) ──────────────
  // Un doc por usuario: ordenes_de_servicio/{ordenId}/borradores_cotizacion/{uid}

  async getBorradorCotizacion(ordenId, uid) {
    const db = firebase.firestore();
    const doc = await db.collection("ordenes_de_servicio").doc(ordenId)
      .collection("borradores_cotizacion").doc(uid).get();
    return doc.exists ? doc.data() : null;
  },

  async setBorradorCotizacion(ordenId, uid, data) {
    const db = firebase.firestore();
    return db.collection("ordenes_de_servicio").doc(ordenId)
      .collection("borradores_cotizacion").doc(uid).set({
        ...data,
        updated_at: firebase.firestore.FieldValue.serverTimestamp(),
      });
  },

  async deleteBorradorCotizacion(ordenId, uid) {
    const db = firebase.firestore();
    return db.collection("ordenes_de_servicio").doc(ordenId)
      .collection("borradores_cotizacion").doc(uid).delete();
  },
};

// Export to window for global access
window.OrdenesService = OrdenesService;

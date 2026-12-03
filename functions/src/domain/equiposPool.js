// Pool de equipos serializados — helpers server-side (Admin SDK) para la
// "migración por contacto": cada vez que un serial toca el sistema por los
// flujos existentes (seriales de contrato, órdenes de servicio, POC, entregas)
// estos helpers lo dan de alta o lo transicionan en `equipos_pool`.
// Plan: docs/plans/PLAN_POOL_EQUIPOS_SERIAL.md.
//
// La normalización de serial y la clave de modelo DUPLICAN las del frontend
// (public/js/services/equiposPoolService.js) — mantener sincronizadas: una
// divergencia produce docs duplicados del mismo equipo físico.
const { admin, db } = require("../lib/admin");
const ModeloFamilia = require("./modeloFamilia");

const ESTADOS = {
  EN_BODEGA:  "en_bodega",
  ASIGNADO:   "asignado_contrato",
  EN_CLIENTE: "en_cliente",
  EN_TALLER:  "en_taller",
  // en_poc ELIMINADO (2026-07-24): POC es la plataforma de airtime, no una
  // ubicación física — la membresía POC vive en poc_device_id, no en estado.
  DEVUELTO:   "devuelto_revision",
  // Ubicación desconocida: la ficha decía en_cliente pero nada la respalda
  // (ni contrato ni orden), o la puso ahí un flujo que resultó estar mal.
  // NO es una ubicación física — es la bandeja de "hay que ir a buscarlo".
  // Sale por donde corresponda: bodega si aparece en el estante, o asignada
  // si se confirma con un cliente.
  POR_CLASIFICAR: "por_clasificar",
  // Venta directa sin contrato (facturada en QuickBooks): la unidad sale de
  // bodega y pasa a propiedad del cliente. NO es terminal como baja — el radio
  // vendido puede volver a taller por una orden de servicio (contacto normal).
  VENDIDO:    "vendido",
  // El cliente NO devolvió la unidad y hay que cobrársela (finiquito, pérdida,
  // se la quedó). Es una ubicación real —está con el cliente— pero NO puede
  // seguir viéndose como `en_cliente`: ahí se confunde con un radio sano de un
  // contrato vivo y nadie lo vuelve a mirar. Así se perdieron los 4 radios del
  // finiquito de TIL PANAMA, que solo existían como una frase en
  // `observaciones`. Sale por una de cuatro puertas, todas explícitas:
  // facturado (→ vendido), condonado (→ baja, solo admin), recuperado
  // (→ en_bodega) o sigue abierto y sale en el correo diario.
  // El avance del cobro NO vive aquí: vive en cobros_equipos.etapa. El pool
  // dice DÓNDE está el equipo; el renglón dice CÓMO va la cobranza.
  // Plan: docs/plans/PLAN_EQUIPOS_NO_DEVUELTOS.md.
  PENDIENTE_COBRO: "pendiente_cobro",
  // El radio del CLIENTE que quedó listo en el taller y el cliente nunca vino
  // a buscarlo. Es el reverso exacto de pendiente_cobro: aquí la unidad está
  // en NUESTRO estante pero es SUYA. Por eso no puede ser ninguno de los dos
  // vecinos obvios:
  //   · `en_taller` sin orden viva es INVISIBLE — nadie vuelve a mirarlo, que
  //     es justo como se pierden los radios (ver el caso TIL PANAMA arriba).
  //   · `en_bodega` diría que es nuestro y que está disponible para alquilar.
  // Lo estampa el cierre por no retiro de una orden de REPARACIÓN
  // (CERRADA (SIN RETIRAR)). Sale por tres puertas explícitas: el cliente
  // aparece y lo retira (→ en_cliente, con firma), era flota nuestra y vuelve
  // al estante (→ en_bodega) o se da por abandonado (→ baja, solo admin).
  // Plan: docs/plans/PLAN_ENTREGA_PARCIAL.md §3.
  NO_RETIRADO: "no_retirado",
  // El radio SALIÓ de bodega con un técnico para una VISITA (2026-11-18,
  // MACELLO: Jesús se llevó 3 radios que seguían "en bodega" y bodega no
  // sabía que no estaban). No está disponible para alquilar ni con ningún
  // cliente. `salida_visita` dice con qué visita salió. Sale por dos puertas,
  // las dos por el callable salidaRadiosVisita / regularizarReemplazoOrden:
  // se dejó con el cliente (cambio en sitio → en_cliente) o volvió sin usar
  // (bodega lo recibe → en_bodega).
  CON_TECNICO: "con_tecnico",
  BAJA:       "baja",
};

// Serial normalizado: mayúsculas, solo [A-Z0-9]. (== frontend normalizarSerial)
function normSerial(raw) {
  return (raw ?? "").toString().trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

// Un serial es 3-30 alfanuméricos Y lleva al menos un dígito. La segunda mitad
// (2026-07-27) existe porque el campo "serial" se usa como cajón de sastre para
// lo que no es radio: "CONSOLA" aparecía en 55 devices POC de otros tantos
// clientes y el pool los colapsaba en UNA ficha; también "GPS", "DEMO",
// "MICROFONO", "CARGADORESYFUENTE", "CELULARCLIENTE". Sin dígito no entra al
// pool (el doc de origen no se toca: la línea del equipo sigue en su orden o
// contrato). Verificado contra las 4 fuentes: 13 textos sin dígito, los 13
// basura — cero seriales reales perdidos. (== frontend esSerialValido)
function esSerialValido(serialNorm) {
  return /^[A-Z0-9]{3,30}$/.test(serialNorm) && /\d/.test(serialNorm);
}

// Clave de modelo para el ID sufijado del failsafe. (== frontend modeloKey)
function modeloKey(modeloId, modeloLabel) {
  if (modeloId) return modeloId;
  const norm = _tightLabel(modeloLabel);
  return norm ? `m_${norm}` : "sinmodelo";
}

function _tightLabel(label) {
  return (label || "").toString().toLowerCase()
    // eslint-disable-next-line no-control-regex -- intencional: recorta todo lo no-ASCII
    .normalize("NFD").replace(/[^\x00-\x7f]/g, "")
    .replace(/[^a-z0-9]+/g, "");
}

// ¿Es la misma unidad-modelo? Las fuentes traen datos desparejos (contrato con
// FK al catálogo, POC/órdenes a veces solo texto; el catálogo además modela
// NUEVO y REUSO como filas distintas: "PNC360S" vs "PNC360S-R"), así que la
// identidad de la unidad se compara por LABEL normalizado ignorando el sufijo
// de reuso — el mismo serial como "PNC360S" en el contrato y "PNC360S-R" en
// POC es el mismo radio físico (la condición vive en `condicion`, no parte la
// identidad). Los ids solo desempatan cuando falta el label; si a un lado le
// falta todo dato de modelo se asume la misma unidad (adoptar > duplicar; una
// colisión real tipo Kenwood NX420/NX920 trae modelo en ambos lados).
function mismoModelo(data, modeloId, modeloLabel) {
  // Misma fila del catálogo → misma unidad, sin importar cómo esté el label.
  if (data.modelo_id && modeloId && data.modelo_id === modeloId) return true;
  const la = _tightLabel(data.modelo_label).replace(/r$/, "");
  const lb = _tightLabel(modeloLabel).replace(/r$/, "");
  if (la && lb) {
    if (la === lb) return true;
    // Texto de modelo desparejo entre fuentes: con marca o sin marca ("HYTERA
    // PNC360S" vs "PNC360S"), truncado ("PD6" vs "PD606"), o variantes G/U/S
    // ("PD606G" vs "PD606"). Con el MISMO serial, un texto contenido en el
    // otro (≥3 chars) es la misma unidad — dos radios distintos compartiendo
    // serial exacto Y texto contenido es prácticamente imposible; la colisión
    // real tipo Kenwood (NX420 vs NX920) no tiene contención.
    const [corto, largo] = la.length <= lb.length ? [la, lb] : [lb, la];
    return corto.length >= 3 && largo.includes(corto);
  }
  // Sin labels comparables: desempata por id; sin ningún dato → misma unidad.
  if (data.modelo_id && modeloId) return data.modelo_id === modeloId;
  return true;
}

// Invariante de custodia (informe tracking 2026-08-12, P3.2): una unidad
// en_cliente sin cliente en la asignación es un radio "en la calle sin dueño
// registrado" — la brecha que dejó 1,918 unidades sin contrato y 16 sin nada.
// No se bloquea el flujo (avisar, nunca bloquear): se estampa
// `custodia_faltante: true` para que la conciliación y las bandejas lo vean,
// y se borra sola en cuanto una asignación con cliente aparece o el estado
// deja de ser en_cliente. Función pura (test/poolCustodia.test.js).
// `actual` = doc existente ({} en creación — un create no admite delete()).
function custodiaPatch(estadoFinal, asignacionEfectiva, actual = {}) {
  const tiene = !!(asignacionEfectiva
    && (asignacionEfectiva.cliente_id || asignacionEfectiva.cliente_nombre));
  if (estadoFinal === ESTADOS.EN_CLIENTE && !tiene) return { custodia_faltante: true };
  if (actual.custodia_faltante) return { custodia_faltante: admin.firestore.FieldValue.delete() };
  return {};
}

function _movimiento({ tipo, de_estado = null, a_estado = null, ref = null, notas = "" }) {
  return {
    at:  admin.firestore.FieldValue.serverTimestamp(),
    por: "system",
    por_email: null,
    tipo, de_estado, a_estado,
    ref: ref || null,
    notas: (notas || "").toString().trim(),
  };
}

function _docNuevo({ serial, serialNorm, modelo_id, modelo_label, estado,
                     asignacion = null, poc_device_id = null, orden_actual_id = null,
                     propiedad = "desconocida", origen, notas = "" }) {
  return {
    serial: (serial || "").toString().trim(),
    serial_norm: serialNorm,
    serial_compartido: false,
    modelo_id:    modelo_id || null,
    modelo_label: (modelo_label || "").toString().trim(),
    // Condición según la FILA del catálogo (estado R → reuso); si el modelo
    // no está en el catálogo (o no se cargó), por el sufijo -R del texto.
    condicion: ModeloFamilia.condicionDerivada({ modelo_id: modelo_id || null, modelo: modelo_label || "" }),
    // 'cecomunica' (flota propia: alquiler/demo/POC/bodega) | 'cliente' (equipo
    // del cliente: contratos "Propio"/venta, o traído a taller) | 'desconocida'
    propiedad,
    estado,
    asignacion,
    poc_device_id,
    orden_actual_id,
    origen,
    verificado: false,            // migración automática: pendiente de confirmación
    ingreso_bodega_at: null,
    proveedor: "",
    notas: (notas || "").toString().trim(),
    baja_motivo: null,
    created_at:       admin.firestore.FieldValue.serverTimestamp(),
    creado_por_uid:   null,
    creado_por_email: null,
    updated_at:       admin.firestore.FieldValue.serverTimestamp(),
    updated_by:       null,
    updated_by_email: null,
  };
}

// Resuelve el doc del pool para un serial+modelo. Devuelve
// { ref, data|null, colisionConId|null }:
//   · data != null            → doc existente de ESTA unidad (mismo modelo, o
//                               doc sin modelo que se adopta, o único doc)
//   · data == null, colisionConId → el serial existe pero en OTRO(s) modelo(s);
//                               ref apunta al doc sufijado a crear
//   · data == null, sin colisión → no existe; ref apunta al ID limpio
//
// opts.adoptarSiExiste: el desacuerdo de modelo NO parte la ficha — se adopta
// la que ya existe. Lo usan las fuentes cuyo texto de modelo no manda sobre la
// unidad física (hoy solo POC — decisión "el contrato manda sobre POC",
// 2026-07-27: 35 de los 64 conflictos eran POC contradiciendo al contrato con
// el mismo radio). Las colisiones reales de serial (Kenwood NX420/NX920)
// llegan por contrato u orden, que siguen partiendo la ficha.
async function resolver(serial, modeloId, modeloLabel, opts = {}) {
  const norm = normSerial(serial);
  const col = db.collection("equipos_pool");
  const snap = await col.where("serial_norm", "==", norm).get();
  const docs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));

  if (!docs.length) return { ref: col.doc(norm), data: null, colisionConId: null };

  // mismoModelo ya es tolerante (adopta docs/flujos sin datos de modelo).
  const exacto = docs.find((d) => mismoModelo(d, modeloId, modeloLabel));
  if (exacto) return { ref: col.doc(exacto.id), data: exacto, colisionConId: null };

  if (opts.adoptarSiExiste) {
    // Sin coincidencia de modelo se adopta la ficha principal del serial (la de
    // ID limpio; si ya estaba partido, la primera). El modelo del llamante NO
    // pisa el de la ficha: upsertContacto solo rellena campos vacíos.
    const principal = docs.find((d) => d.id === norm) || docs[0];
    return { ref: col.doc(principal.id), data: principal, colisionConId: null };
  }

  // Colisión entre modelos (caso Kenwood NX420/NX920): el nuevo doc va sufijado.
  const sufijado = `${norm}__${modeloKey(modeloId, modeloLabel)}`;
  return { ref: col.doc(sufijado), data: null, colisionConId: norm };
}

// ¿La propiedad declarada por la línea del contrato pisa la de la ficha?
// Sí, salvo un radio que TRAJO el cliente (Almacén · Equipos del cliente,
// 2026-10-07): `propietario` lo registró bodega con el radio en la mano, y una
// línea "alquiler" no lo vuelve flota nuestra — sería un error de la línea, no
// una declaración. Almacén ya bloquea ese caso; esto cubre las demás vías.
function declaracionManda(actual, nueva, declarada) {
  if (!declarada || !nueva) return false;
  const a = actual || {};
  if (a.propiedad === "cliente" && nueva !== "cliente" && a.propietario && a.propietario.cliente_id) return false;
  return true;
}

// Upsert idempotente desde un flujo de contacto.
// opts = {
//   serial, modelo_id, modelo_label,
//   estado,                 // estado destino
//   noTocarDesde: [...],    // estados actuales que NO se transicionan (solo se
//                           //   actualizan los campos extra) — p.ej. en_taller
//   tipo, refMov, notas,    // movimiento
//   origen,                 // migracion_contrato | migracion_orden | migracion_poc
//   extra,                  // campos a fusionar (asignacion, poc_device_id, ...)
//   adoptarSiExiste,        // true: un modelo distinto NO parte la ficha (POC)
//   propiedadDeclarada,     // true: extra.propiedad viene de la MODALIDAD de la
//                           //   línea del contrato (declaración, no inferencia)
//                           //   y sí pisa la propiedad que tenga la ficha.
// }
// Retorna 'creado' | 'transicion' | 'actualizado' | 'sin-cambio' | 'ignorado'.
async function upsertContacto(opts) {
  const norm = normSerial(opts.serial);
  if (!esSerialValido(norm)) return "ignorado";

  const { ref, colisionConId } = await resolver(
    opts.serial, opts.modelo_id, opts.modelo_label,
    { adoptarSiExiste: opts.adoptarSiExiste === true });

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);

    if (!snap.exists) {
      const extraCreate = { ...(opts.extra || {}) };
      if (extraCreate.asignacionSiFalta) {
        extraCreate.asignacion = extraCreate.asignacion || extraCreate.asignacionSiFalta;
        delete extraCreate.asignacionSiFalta;
      }
      const doc = _docNuevo({
        serial: opts.serial, serialNorm: norm,
        modelo_id: opts.modelo_id, modelo_label: opts.modelo_label,
        estado: opts.estado, origen: opts.origen, notas: opts.notas || "",
        ...extraCreate,
      });
      Object.assign(doc, custodiaPatch(opts.estado, doc.asignacion));
      if (colisionConId) {
        doc.serial_compartido = true;
        tx.set(db.collection("equipos_pool").doc(colisionConId),
          { serial_compartido: true }, { merge: true });
      }
      tx.set(ref, doc);
      tx.set(ref.collection("movimientos").doc(), _movimiento({
        tipo: "migracion", a_estado: opts.estado, ref: opts.refMov || null,
        notas: opts.notas || `Alta por contacto (${opts.origen})`,
      }));
      return "creado";
    }

    const actual = snap.data();
    const de = actual.estado;
    const update = { ...(opts.extra || {}), updated_at: admin.firestore.FieldValue.serverTimestamp() };
    // Enriquecer modelo cuando el doc lo tiene incompleto y el flujo lo trae.
    if (!actual.modelo_id && opts.modelo_id) update.modelo_id = opts.modelo_id;
    if (!(actual.modelo_label || "").trim() && (opts.modelo_label || "").trim()) {
      update.modelo_label = opts.modelo_label.trim();
    }
    // La propiedad INFERIDA solo se estampa si el doc no la tiene definida —
    // nunca pisa una clasificación existente (pudo ponerla un humano).
    // `propiedadDeclarada` es la excepción (2026-09-09, Alberto): cuando sale
    // de la MODALIDAD DE LA LÍNEA del contrato no es una inferencia, es una
    // declaración del vendedor, y esa manda. Nació de la cuenta FORTUNATO
    // MANGRAVITA: backfill-propiedad marcó "del cliente" a todo serial que
    // solo había pasado por una orden y no estaba en POC (819 fichas, 82
    // cuentas) — radios de la flota entre ellos, porque su contrato es legacy
    // y no tenía filas de seriales. Sin esto la marca falsa era para siempre.
    const declarada = declaracionManda(actual, update.propiedad, opts.propiedadDeclarada === true);
    if (update.propiedad && actual.propiedad && actual.propiedad !== "desconocida" && !declarada) {
      delete update.propiedad;
    }
    // Corregir la propiedad NO puede ser silencioso: queda en el kardex.
    const cambioPropiedad = declarada && actual.propiedad && actual.propiedad !== update.propiedad
      ? `Propiedad corregida por la línea del contrato: ${actual.propiedad} → ${update.propiedad}` : "";
    // asignacionSiFalta: custodia (cliente sin contrato) que solo aplica si el
    // doc no tiene ya una asignación — nunca pisa la de un contrato.
    if (update.asignacionSiFalta) {
      if (!actual.asignacion) update.asignacion = update.asignacionSiFalta;
      delete update.asignacionSiFalta;
    }

    // La baja es terminal: nunca se revive por contacto (se resuelve a mano).
    if (de === ESTADOS.BAJA) return "sin-cambio";

    // Reasignación: la nueva asignación pisa la de OTRO contrato. Por decisión
    // de negocio (2026-07-22) esto se permite — los flujos viejos no daban
    // seguimiento a seriales y el traspaso directo es común — pero tiene que
    // quedar en el historial quién tenía la unidad antes, para conciliación.
    const asigVieja = actual.asignacion;
    const reasignado = update.asignacion && asigVieja
      && (asigVieja.contrato_doc_id || asigVieja.cliente_id)
      && update.asignacion.contrato_doc_id !== asigVieja.contrato_doc_id;
    const notaReasignacion = reasignado
      ? `Reasignado: antes con ${asigVieja.cliente_nombre || "cliente sin nombre"}`
        + (asigVieja.contrato_id ? ` (${asigVieja.contrato_id})` : " (sin contrato)")
      : "";

    // Custodia: la asignación EFECTIVA es la que va a quedar en el doc.
    const asigEfectiva = ("asignacion" in update) ? update.asignacion : actual.asignacion;

    const noTocar = opts.noTocarDesde || [];
    if (de === opts.estado || noTocar.includes(de)) {
      Object.assign(update, custodiaPatch(de, asigEfectiva, actual));
      tx.set(ref, update, { merge: true });
      // Sin transición de estado no habría movimiento: la reasignación silenciosa
      // dejaría al cliente anterior sin rastro. Se registra aparte.
      if (reasignado || cambioPropiedad) {
        tx.set(ref.collection("movimientos").doc(), _movimiento({
          tipo: reasignado ? "reasignacion" : "correccion", de_estado: de, a_estado: de,
          ref: opts.refMov || null,
          notas: [notaReasignacion, cambioPropiedad].filter(Boolean).join(" — "),
        }));
      }
      return de === opts.estado ? "sin-cambio" : "actualizado";
    }

    // La unidad regresó (entrada/bodega): el flag puesto por los mapeos de
    // transición ya cumplió — se borra para no dejar dato obsoleto en el doc.
    if ((opts.estado === ESTADOS.DEVUELTO || opts.estado === ESTADOS.EN_BODEGA) && actual.pendiente_devolucion) {
      update.pendiente_devolucion = admin.firestore.FieldValue.delete();
    }
    Object.assign(update, custodiaPatch(opts.estado, asigEfectiva, actual));
    tx.set(ref, { estado: opts.estado, ...update }, { merge: true });
    tx.set(ref.collection("movimientos").doc(), _movimiento({
      tipo: opts.tipo || "cambio_estado", de_estado: de, a_estado: opts.estado,
      ref: opts.refMov || null,
      notas: [opts.notas || "", notaReasignacion, cambioPropiedad].filter(Boolean).join(" — "),
    }));
    return "transicion";
  });
}

// Transición condicionada de un doc EXISTENTE (no crea). `soloDesde` limita los
// estados de partida; si el estado actual no está ahí, no toca nada.
// `condicion(data)` opcional: guard extra sobre el doc (p.ej. mismo contrato).
// Retorna 'transicion' | 'sin-cambio' | 'no-existe'.
async function transicionar(serial, modeloId, modeloLabel,
                            { aEstado, soloDesde = null, condicion = null,
                              tipo, refMov = null, notas = "", extra = {} }) {
  const norm = normSerial(serial);
  if (!esSerialValido(norm)) return "no-existe";
  const { ref, data } = await resolver(serial, modeloId, modeloLabel);
  if (!data) return "no-existe";

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return "no-existe";
    const actual = snap.data();
    const de = actual.estado;
    if (de === aEstado) return "sin-cambio";
    if (de === ESTADOS.BAJA) return "sin-cambio";
    if (soloDesde && !soloDesde.includes(de)) return "sin-cambio";
    if (condicion && !condicion(actual)) return "sin-cambio";

    const cambios = { ...extra };
    if (cambios.asignacionSiFalta) {
      if (!actual.asignacion) cambios.asignacion = cambios.asignacionSiFalta;
      delete cambios.asignacionSiFalta;
    }
    // La unidad regresó (entrada/bodega): el flag puesto por los mapeos de
    // transición ya cumplió — se borra para no dejar dato obsoleto en el doc.
    if ((aEstado === ESTADOS.DEVUELTO || aEstado === ESTADOS.EN_BODEGA) && actual.pendiente_devolucion) {
      cambios.pendiente_devolucion = admin.firestore.FieldValue.delete();
    }
    Object.assign(cambios, custodiaPatch(aEstado,
      ("asignacion" in cambios) ? cambios.asignacion : actual.asignacion, actual));
    tx.set(ref, { estado: aEstado, ...cambios, updated_at: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
    tx.set(ref.collection("movimientos").doc(), _movimiento({
      tipo, de_estado: de, a_estado: aEstado, ref: refMov, notas,
    }));
    return "transicion";
  });
}

// ¿La unidad es un radio VENDIDO a este cliente? Es lo que deja que un aumento
// tome un radio que el cliente ya compró (SHEBANDOWAN 2026-12-03: factura
// 11598 primero, anexo después). Función pura (test/aumentoViaVenta.test.js);
// espejo en almacen-asignar.js (permitirGestion).
function esVendidoDelCliente(unidad, clienteId) {
  if (!unidad || !clienteId || unidad.estado !== ESTADOS.VENDIDO) return false;
  return unidad.venta?.cliente_id === clienteId || unidad.asignacion?.cliente_id === clienteId;
}

// Amarra un radio VENDIDO al contrato de un aumento SIN moverle el estado: la
// venta es un hecho de propiedad y el radio sigue su propia orden de venta.
// La factura (venta.*) no se toca. Al entregarse el aumento pasa a en_cliente
// (lib/entregaAumento.asentarVendidos).
// Retorna { r: 'asignado'|'sin-cambio'|'no-existe', vendido, orden, factura }.
async function asignarVendidoAGestion(serial, modeloId, modeloLabel,
                                      { clienteId, asignacion, refMov = null, notas = "" }) {
  const { ref, data } = await resolver(serial, modeloId, modeloLabel);
  if (!data) return { r: "no-existe", vendido: false, orden: null, factura: null };
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const d = snap.exists ? snap.data() : null;
    if (!esVendidoDelCliente(d, clienteId)) return { r: "sin-cambio", vendido: false, orden: null, factura: null };
    const info = { vendido: true, orden: d.venta?.orden_programacion_id || null, factura: d.venta?.factura || null };
    if (d.asignacion?.gestion_doc_id === asignacion.gestion_doc_id) return { r: "sin-cambio", ...info };
    tx.set(ref, { asignacion, updated_at: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
    tx.set(ref.collection("movimientos").doc(), _movimiento({
      tipo: "asignacion_gestion", de_estado: d.estado, a_estado: d.estado, ref: refMov, notas,
    }));
    return { r: "asignado", ...info };
  });
}

// Suelta la asignación a un contrato SIN mover el estado. Existe porque
// transicionar() exige un cambio de estado: cuando el serial deja de estar en
// el contrato pero la unidad está donde dice estar (en_taller por una orden
// viva, vendida, por_clasificar…), no había forma de soltar la asignación y
// quedaba contratada para siempre. Así se duplicaron los equipos de
// PROP20260731-01 y -02 (2026-08-03): se corrigieron los seriales con la orden
// de programación ya abierta, los viejos estaban en_taller, y el contrato
// terminó con el doble de unidades de las que vendió.
// Retorna 'liberado' | 'sin-cambio' | 'no-existe'.
async function desasignarContrato(serial, modeloId, modeloLabel,
                                  { cid, refMov = null, notas = "", extra = {} }) {
  const norm = normSerial(serial);
  if (!esSerialValido(norm)) return "no-existe";
  const { ref, data } = await resolver(serial, modeloId, modeloLabel);
  if (!data) return "no-existe";

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return "no-existe";
    const actual = snap.data();
    if (actual.estado === ESTADOS.BAJA) return "sin-cambio";
    // Devolución en curso: la asignación es el hilo que la persigue
    // (onMapeoWrite, recordatorioOperativo C2). No se suelta por una edición
    // de seriales — se resuelve cuando el equipo vuelve.
    if (actual.pendiente_devolucion) return "sin-cambio";
    if (actual.asignacion?.contrato_doc_id !== cid) return "sin-cambio";

    tx.set(ref, { asignacion: null, ...extra,
      updated_at: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
    tx.set(ref.collection("movimientos").doc(), _movimiento({
      tipo: "liberacion", de_estado: actual.estado, a_estado: actual.estado,
      ref: refMov, notas,
    }));
    return "liberado";
  });
}

// Suelta una unidad DEL CLIENTE (no de un contrato): el vendedor declaró en la
// renovación que el cliente NO tiene ese equipo (2026-09-04, caso Chino
// Panameño — 20 fichas PNC360S amarradas al cliente por la migración POC que
// nadie verificó). La ficha deja de colgar del cliente y cae a POR_CLASIFICAR
// (ubicación desconocida: hay que ir a buscarla), con `verificado:false` y el
// rastro de quién la tenía en `ultima_asignacion` para que la conciliación y
// la bandeja de por-clasificar sepan de dónde viene. Solo parte de estados en
// los que "está con el cliente" era la única evidencia (en_cliente,
// asignado_contrato, por_clasificar). Una devolución en curso o una baja no se
// tocan. Retorna 'liberado' | 'sin-cambio' | 'no-existe'.
async function soltarDelCliente(serial, modeloId, modeloLabel,
                                { cliente_id, refMov = null, notas = "",
                                  motivo = "no_tiene_en_renovacion" }) {
  const norm = normSerial(serial);
  if (!esSerialValido(norm) || !cliente_id) return "no-existe";
  const { ref, data } = await resolver(serial, modeloId, modeloLabel, { adoptarSiExiste: true });
  if (!data) return "no-existe";

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return "no-existe";
    const actual = snap.data();
    const de = actual.estado;
    if (de === ESTADOS.BAJA) return "sin-cambio";
    if (actual.pendiente_devolucion) return "sin-cambio";
    if (![ESTADOS.EN_CLIENTE, ESTADOS.ASIGNADO, ESTADOS.POR_CLASIFICAR].includes(de)) return "sin-cambio";
    if ((actual.asignacion?.cliente_id || null) !== cliente_id) return "sin-cambio";

    const cambios = {
      estado: ESTADOS.POR_CLASIFICAR,
      asignacion: null,
      verificado: false,
      ultima_asignacion: {
        ...(actual.asignacion || {}),
        soltada_at: admin.firestore.FieldValue.serverTimestamp(),
        soltada_motivo: motivo,
        soltada_ref: refMov || null,
      },
      updated_at: admin.firestore.FieldValue.serverTimestamp(),
    };
    Object.assign(cambios, custodiaPatch(ESTADOS.POR_CLASIFICAR, null, actual));
    tx.set(ref, cambios, { merge: true });
    tx.set(ref.collection("movimientos").doc(), _movimiento({
      tipo: "liberacion", de_estado: de, a_estado: ESTADOS.POR_CLASIFICAR,
      ref: refMov, notas,
    }));
    return "liberado";
  });
}

// Espejo contable de una venta con contrato ("Propio") sobre la unidad del
// pool: la factura QBO vive en contratos.factura_venta y cada unidad asignada
// la hereda en `venta.*` SIN tocar su estado (el ciclo del contrato manda).
// Dot-paths a propósito: preservan venta.orden_programacion_id si existiera.
// NO estampa orden_programacion_id — la orden de estas ventas nace del
// contrato, no del feed "Órdenes por crear" (que además filtra estado
// 'vendido'). Devuelve null si no hay nada que estampar (factura vacía o la
// misma ya puesta — idempotente: onSerialWrite corre en cada edición).
//
// NO pisa la factura de OTRA venta (SHEBANDOWAN 2026-12-03): el orden no es
// fijo — a veces el radio se vende primero (pedidos_venta, factura propia) y
// luego entra al contrato, y a veces el contrato va primero y la factura llega
// después. Un PROP con un aumento junta radios de facturas distintas (los 12
// originales con la 10043, los 9 del anexo con la 11598). Si la unidad ya
// trae otra factura, se respeta. Única excepción: `reemplaza` = la factura
// que el contrato tenía antes (corrección de un número mal escrito), que sí
// se sustituye en las unidades que la heredaron.
// Función pura (test/facturaVentaContrato.test.js). Espejo del frontend
// equiposPoolService.estamparFacturaContrato — mantener sincronizados.
function facturaVentaPatch(actual, { factura, cliente_id = "", cliente_nombre = "",
                                     contrato_doc_id = null, contrato_id = "",
                                     reemplaza = "" } = {}) {
  const fact = (factura || "").toString().trim();
  if (!fact) return null;
  const previa = ((actual || {}).venta?.factura || "").toString().trim();
  if (previa === fact) return null;
  if (previa && previa !== (reemplaza || "").toString().trim()) return null;
  return {
    "venta.factura":         fact,
    "venta.cliente_id":      (cliente_id || "").toString().trim(),
    "venta.cliente_nombre":  (cliente_nombre || "").toString().trim(),
    "venta.contrato_doc_id": contrato_doc_id || null,
    "venta.contrato_id":     (contrato_id || "").toString().trim(),
    "venta.origen":          "contrato",
    propiedad: "cliente",
  };
}

// Aplica facturaVentaPatch a la unidad de un serial (la que resuelve por
// serial+modelo, igual que las demás transiciones) y deja línea de kardex.
// Retorna 'estampado' | 'sin-cambio' | 'no-existe'.
async function estamparVentaContrato(serial, modeloId, modeloLabel, opts = {}) {
  const norm = normSerial(serial);
  if (!esSerialValido(norm)) return "no-existe";
  const { ref, data } = await resolver(serial, modeloId, modeloLabel);
  if (!data) return "no-existe";
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return "no-existe";
    const patch = facturaVentaPatch(snap.data(), opts);
    if (!patch) return "sin-cambio";
    tx.update(ref, { ...patch,
      "venta.at": admin.firestore.FieldValue.serverTimestamp(),
      updated_at: admin.firestore.FieldValue.serverTimestamp() });
    tx.set(ref.collection("movimientos").doc(), _movimiento({
      tipo: "factura_venta",
      ref: { tipo: "factura_qbo", id: patch["venta.factura"], label: patch["venta.factura"] },
      notas: `Factura QBO ${patch["venta.factura"]} heredada del contrato `
        + (opts.contrato_id || opts.contrato_doc_id || ""),
    }));
    return "estampado";
  });
}

// Estado desde el que la unidad entró al taller por ESTA orden. El kardex ya lo
// guarda (de_estado del movimiento ingreso_taller), así que deshacer no
// necesita campo nuevo. Los movimientos por ficha son pocos: se filtran en
// memoria para no exigir un índice compuesto.
// Retorna el estado previo o null si no hay rastro.
async function estadoPrevioAOrden(ref, ordenId) {
  try {
    const snap = await ref.collection("movimientos").get();
    let mejor = null;
    snap.forEach((d) => {
      const m = d.data();
      if (m.tipo !== "ingreso_taller" || !m.de_estado) return;
      if (!m.ref || m.ref.id !== ordenId) return;
      const t = m.at && m.at.toMillis ? m.at.toMillis() : 0;
      if (!mejor || t >= mejor.t) mejor = { t, de: m.de_estado };
    });
    return mejor ? mejor.de : null;
  } catch {
    return null;
  }
}

// ¿A dónde va una unidad que SALE del taller sin haberse entregado (se quitó de
// la orden, o la orden se eliminó)? Antes iba siempre a en_cliente — el modelo
// mental era "radio del cliente que vino a reparación y se lo devuelven". Pero
// el caso frecuente es una CORRECCIÓN de la orden (serial mal tecleado o
// cambiado): el radio nunca se entregó, y marcarlo en_cliente lo saca del
// inventario disponible sin que nadie lo note. Los 12 fantasma de
// PROP20260731-01 y los 3 de -02 salieron justo por aquí.
// Función pura (se prueba en test/poolSalidaOrden.test.js).
function destinoAlSalirDeOrden(ficha, estadoPrevio) {
  const tieneContrato = !!(ficha && ficha.asignacion && ficha.asignacion.contrato_doc_id);
  if (estadoPrevio && estadoPrevio !== ESTADOS.EN_TALLER) {
    // asignado_contrato sin contrato es imposible: la asignación se soltó
    // mientras la unidad estaba en el taller (onSerialWrite) → bodega.
    if (estadoPrevio === ESTADOS.ASIGNADO && !tieneContrato) return ESTADOS.EN_BODEGA;
    return estadoPrevio;
  }
  // Sin rastro en el kardex se infiere de la propia ficha.
  if (tieneContrato) return ESTADOS.ASIGNADO;
  if (ficha && ficha.propiedad === "cliente") return ESTADOS.EN_CLIENTE;
  return ESTADOS.EN_BODEGA;
}

// Transición por ID de doc — para flujos que ya identificaron la unidad exacta
// (p.ej. el checklist de entrada al cerrar una enmienda, que lista las unidades
// del pool y manda sus doc IDs). Mismo contrato de retorno que transicionar().
async function transicionarPorId(docId, { aEstado, soloDesde = null, tipo,
                                          refMov = null, notas = "", extra = {} }) {
  const ref = db.collection("equipos_pool").doc(docId);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return "no-existe";
    const actual = snap.data();
    const de = actual.estado;
    if (de === aEstado) return "sin-cambio";
    if (de === ESTADOS.BAJA) return "sin-cambio";
    if (soloDesde && !soloDesde.includes(de)) return "sin-cambio";
    const cambios = { ...extra };
    if ((aEstado === ESTADOS.DEVUELTO || aEstado === ESTADOS.EN_BODEGA) && actual.pendiente_devolucion) {
      cambios.pendiente_devolucion = admin.firestore.FieldValue.delete();
    }
    Object.assign(cambios, custodiaPatch(aEstado,
      ("asignacion" in cambios) ? cambios.asignacion : actual.asignacion, actual));
    tx.set(ref, { estado: aEstado, ...cambios, updated_at: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
    tx.set(ref.collection("movimientos").doc(), _movimiento({
      tipo, de_estado: de, a_estado: aEstado, ref: refMov, notas,
    }));
    return "transicion";
  });
}

// "Una familia, dos filas" (2026-09-07): declarar un radio refurbished lo
// REPUNTA a la fila R de su familia (modelo_id + label + condición) con
// movimiento en el kardex. Si la familia no tiene fila R, conserva la fila y
// queda `condicion: reuso` + `familia_sin_fila_r: true` para el reporte de
// salud del catálogo. Lo llaman el plan de renovación (refurbished por
// serial), el cierre de ENTRADA y la inspección OK. Requiere el catálogo
// cargado (domain/modeloCatalogo.catalogo()) — sin él no hay familias y no
// se toca nada. Retorna 'repuntada' | 'sin-fila-r' | 'sin-cambio' | 'no-existe'.
async function marcarRefurbishedPorRef(ref, { refMov = null, notas = "" } = {}) {
  if (!ModeloFamilia.listo()) return "sin-cambio";
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return "no-existe";
    const actual = snap.data();
    const filaR = ModeloFamilia.filaRefurbishedDe({ modelo_id: actual.modelo_id, modelo_label: actual.modelo_label });
    const yaR = !!(filaR && actual.modelo_id === filaR.id && actual.condicion === "reuso");
    if (yaR) return "sin-cambio";
    const cambios = { condicion: "reuso", updated_at: admin.firestore.FieldValue.serverTimestamp() };
    let nota;
    if (filaR) {
      cambios.modelo_id = filaR.id;
      cambios.modelo_label = `${filaR.marca || ""} ${filaR.modelo || ""}`.trim();
      cambios.familia_sin_fila_r = admin.firestore.FieldValue.delete();
      nota = `Refurbished: pasa a ${cambios.modelo_label}` + (actual.modelo_label && actual.modelo_label !== cambios.modelo_label ? ` (antes ${actual.modelo_label})` : "");
    } else {
      if (actual.condicion === "reuso" && actual.familia_sin_fila_r) return "sin-cambio";
      cambios.familia_sin_fila_r = true;
      nota = `Refurbished, pero el catálogo no tiene fila -R para ${actual.modelo_label || "este modelo"}: queda en su fila con condición reuso`;
    }
    tx.set(ref, cambios, { merge: true });
    tx.set(ref.collection("movimientos").doc(), _movimiento({
      tipo: "cambio_condicion", de_estado: actual.estado, a_estado: actual.estado, ref: refMov,
      notas: [nota, notas].filter(Boolean).join(" — "),
    }));
    return filaR ? "repuntada" : "sin-fila-r";
  });
}
// La LÍNEA del contrato le pone el modelo a una ficha (2026-10-07, caso
// ACODECO: 22 radios de la migración POC sin modelo trancaban la renovación).
// Solo si la ficha no tiene modelo o si el que tiene vino de una migración y
// nadie lo verificó — un modelo capturado por bodega u órdenes no se pisa
// desde la venta. La condición la impone la fila del catálogo (R → reuso).
// Siempre con movimiento en el kardex. Por id de ficha (`ref`): el serial
// puede estar partido entre modelos y aquí se corrige UNA unidad concreta.
// Retorna 'corregida' | 'sin-cambio' | 'protegida' | 'no-existe'.
function modeloCorregiblePorLinea(ficha) {
  const f = ficha || {};
  if (!f.modelo_id && !String(f.modelo_label || "").trim()) return true;
  return /^migracion/.test(String(f.origen || "")) && f.verificado !== true;
}
async function corregirModeloPorLinea(ref, { modelo_id, modelo_label, refMov = null, notas = "" } = {}) {
  if (!modelo_id && !String(modelo_label || "").trim()) return "sin-cambio";
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return "no-existe";
    const actual = snap.data();
    if (modelo_id && actual.modelo_id === modelo_id) return "sin-cambio";
    if (!modeloCorregiblePorLinea(actual)) return "protegida";
    const label = String(modelo_label || "").trim();
    const condicion = ModeloFamilia.condicionDerivada({ modelo_id: modelo_id || null, modelo_label: label, modelo: label });
    tx.set(ref, {
      modelo_id: modelo_id || null, modelo_label: label, condicion,
      updated_at: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });
    const antes = actual.modelo_label || actual.modelo_id
      ? `${actual.modelo_label || actual.modelo_id} (de ${actual.origen || "origen desconocido"}, sin verificar)`
      : "sin modelo";
    tx.set(ref.collection("movimientos").doc(), _movimiento({
      tipo: "correccion_modelo", de_estado: actual.estado || null, a_estado: actual.estado || null, ref: refMov,
      notas: [`Modelo corregido por la línea del contrato: ${antes} → ${label} (${condicion})`, notas].filter(Boolean).join(" — "),
    }));
    return "corregida";
  });
}

async function marcarRefurbished(serial, modeloId, modeloLabel, opts = {}) {
  const { ref, data } = await resolver(serial, modeloId, modeloLabel, { adoptarSiExiste: true });
  if (!data) return "no-existe";
  return marcarRefurbishedPorRef(ref, opts);
}

module.exports = { ESTADOS, normSerial, esSerialValido, modeloKey, mismoModelo, resolver,
  upsertContacto, declaracionManda, transicionar, transicionarPorId, custodiaPatch,
  marcarRefurbished, marcarRefurbishedPorRef, modeloCorregiblePorLinea, corregirModeloPorLinea,
  desasignarContrato, soltarDelCliente, estadoPrevioAOrden, destinoAlSalirDeOrden,
  facturaVentaPatch, estamparVentaContrato,
  esVendidoDelCliente, asignarVendidoAGestion };

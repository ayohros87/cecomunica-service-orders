// Bodega CIERRA un reemplazo con la orden por la que el radio ya salió
// (2026-12-14, correo de Solangel: 9 pendientes en Almacén · Asignar que José
// "ya gestionó").
//
// EL HUECO. El taller propone el reemplazo (GR…), administración lo aprueba y
// queda esperando a bodega. Pero cuando el cliente paga el radio, recepción
// registra la VENTA FACTURADA, bodega asigna en la venta y la venta crea su
// propia orden de PROGRAMACIÓN ("Venta directa — factura QBO …"). El radio
// llega al cliente y la gestión nunca se entera: queda en pendiente_bodega
// para siempre, con recordatorios diarios, y bodega no tiene nada que asignar
// porque el radio ya se fue.
//
// LA SALIDA. Desde Almacén · Asignar, bodega elige la orden por la que salió y
// qué radio de esa orden sustituye a cada saliente. El navegador solo deja el
// pedido (`cierre_por_orden_pendiente`, mismo patrón que la corrección de
// seriales); onGestionWrite lo consume en una transacción con este plan:
//   · la gestión queda asignada (serial_nuevo por ítem), con la orden como su
//     OS de programación — así la sección C NO crea otra orden;
//   · la orden queda marcada con `reemplazos_absorbidos[gid]` — el mismo
//     enganche de la orden de origen (2026-11-20): al entregarse (o en el acto
//     si ya se entregó) onOrdenWriteGestion registra la entrega, el linaje y lo
//     demás, y la gestión cierra sola. Anularla después no elimina esa orden.
//
// Lógica pura: decide y valida. Quien llama lee y escribe.

const ENTREGADO = "ENTREGADO AL CLIENTE";
const norm = (s) => String(s == null ? "" : s).trim().toUpperCase();
// Mismo criterio que domain/equiposPool.normSerial (los ids del pool).
const normSerial = (s) => norm(s).replace(/[^A-Z0-9]/g, "");
const esProgramacion = (o) => norm(o && o.tipo_de_servicio).startsWith("PROGRAMA");
const normNombre = (s) => norm(s).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Z0-9]+/g, " ").trim();

/** Serial de una fila de equipos de la orden. */
function serialDeEquipo(e) {
  return normSerial(e && (e.numero_de_serie || e.serial || e.SERIAL || ""));
}

/** Radios vivos de la orden (sin filas eliminadas), con su serial normalizado. */
function radiosDeOrden(orden) {
  return (Array.isArray(orden && orden.equipos) ? orden.equipos : [])
    .filter((e) => e && !e.eliminado && serialDeEquipo(e))
    .map((e) => ({ serial: serialDeEquipo(e), modelo: e.modelo || e.MODEL || "", modelo_id: e.modelo_id || null, pool_doc_id: e.pool_doc_id || null }));
}

/** Entrantes que la orden ya le dio a OTRA gestión. */
function entrantesTomados(orden, gid) {
  const out = new Set();
  for (const [g2, ab] of Object.entries((orden && orden.reemplazos_absorbidos) || {})) {
    if (g2 === gid || !ab) continue;
    if (ab.entrante) out.add(normSerial(ab.entrante));
    for (const p of ab.pares || []) if (p && p.entrante) out.add(normSerial(p.entrante));
  }
  return out;
}

/** ¿Es la orden del mismo cliente que la gestión? */
function mismoCliente(g, orden) {
  if (g.cliente_id && orden.cliente_id) return g.cliente_id === orden.cliente_id;
  const a = normNombre(g.cliente_nombre), b = normNombre(orden.cliente_nombre || orden.cliente);
  return !!a && a === b;
}

/**
 * ¿Puede bodega cerrar ESTA gestión con una orden? (para ofrecer el botón y
 * para validar el pedido). Devuelve null si sí, o el motivo si no.
 */
function motivoNoCerrable(g) {
  if (!g) return "La gestión no existe.";
  if (g.tipo !== "reemplazo") return "Solo un reemplazo se cierra con una orden que ya salió.";
  if (["cerrada", "anulada"].includes(g.estado)) return `La gestión está ${g.estado}.`;
  if (!["pendiente_bodega", "en_proceso"].includes(g.estado)) return "La gestión todavía no está en bodega.";
  if (g.cierre && g.cierre.asignacion === true) return "Bodega ya asignó esta gestión.";
  if (g.ordenes && (g.ordenes.programacion_id || g.ordenes.programacion_en_curso)) return "La gestión ya tiene su orden de programación.";
  if (!(g.items || []).length) return "La gestión no tiene radios que sustituir.";
  return null;
}

/**
 * Plan del cierre.
 * @param {object} g        gestión
 * @param {string} gid
 * @param {object} orden    orden elegida (datos)
 * @param {string} ordenId
 * @param {Array<{saliente:string, entrante:string}>} pares
 * @returns {{ok:false, motivo:string} | {ok:true, items:object[], pares:object[], absorbido:object, entregada:boolean}}
 */
function planCierrePorOrden(g, gid, orden, ordenId, pares) {
  const no = (motivo) => ({ ok: false, motivo });
  const m = motivoNoCerrable(g);
  if (m) return no(m);
  if (!orden || orden.eliminado) return no(`La orden ${ordenId} no existe o está eliminada.`);
  if (!esProgramacion(orden)) return no(`La orden ${ordenId} no es de PROGRAMACIÓN.`);
  if (!mismoCliente(g, orden)) return no(`La orden ${ordenId} es de otro cliente.`);
  if (orden.gestion && orden.gestion.id && orden.gestion.id !== gid) return no(`La orden ${ordenId} pertenece a la gestión ${orden.gestion.id}.`);

  const radios = new Map(radiosDeOrden(orden).map((r) => [r.serial, r]));
  const tomados = entrantesTomados(orden, gid);
  const porSaliente = new Map();
  for (const p of Array.isArray(pares) ? pares : []) {
    const s = normSerial(p && p.saliente);
    if (s) porSaliente.set(s, normSerial(p.entrante));
  }
  const usados = new Set();
  const items = [];
  const listos = [];
  for (const it of g.items || []) {
    const sal = normSerial(it.serial_saliente || it.serial);
    const ent = porSaliente.get(sal);
    if (!ent) return no(`Falta decir qué radio de la orden sustituye a ${sal || "un saliente"}.`);
    if (!radios.has(ent)) return no(`El radio ${ent} no está en la orden ${ordenId}.`);
    if (usados.has(ent)) return no(`El radio ${ent} está puesto para dos salientes.`);
    if (tomados.has(ent)) return no(`El radio ${ent} de la orden ${ordenId} ya cerró otro reemplazo.`);
    usados.add(ent);
    const r = radios.get(ent);
    // El modelo que dice la orden; quien llama lo corrige con la ficha del radio.
    items.push({ ...it, serial_nuevo: ent, pool_doc_id_nuevo: r.pool_doc_id || ent,
      modelo_id_nuevo: r.modelo_id || null, modelo_nuevo: r.modelo || null });
    listos.push({ saliente: sal, entrante: ent, modelo: r.modelo || it.modelo || "" });
  }
  return {
    ok: true,
    items,
    pares: listos,
    absorbido: { saliente: listos[0].saliente, entrante: listos[0].entrante, pares: listos, via: "bodega" },
    entregada: norm(orden.estado_reparacion) === ENTREGADO,
  };
}

module.exports = { planCierrePorOrden, motivoNoCerrable, radiosDeOrden, entrantesTomados, mismoCliente, serialDeEquipo };

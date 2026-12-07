// Lo que el app le pide SOLO a plataforma (fase 2, 2026-12-07).
//
// Al entregarse un reemplazo, el radio que sale deja un Unit ID activo en la
// plataforma PoC. Hasta hoy alguien se acordaba días después y mandaba el
// correo "desactivar el ID viejo" (Instituto Panameño de Deportes, nov. 2026).
// El app ya sabe qué serial sale (gestiones/{GR}.items[].serial_saliente): al
// registrarse la entrega crea la solicitud de DESCONEXIÓN con la ficha PoC de
// ese radio, y plataforma la ve en su bandeja como cualquier otra.
//
// Cuándo NO se pide:
//   · el radio saliente no tiene ficha PoC con Unit ID de ese cliente (no es
//     PoC, o nunca se registró);
//   · su ficha viva ya estaba inactiva (se dio de baja antes: esa baja pidió
//     su propia desconexión);
//   · su ficha se cerró hace más de 30 días (ese ID ya se atendió, o ya es de
//     otro radio);
//   · OTRA ficha viva tiene ese mismo Unit ID: el técnico le puso al
//     reemplazo el ID del que sale ("colocar su ID"), así que el ID sigue en
//     uso y desconectarlo dejaría al cliente sin radio;
//   · esta misma gestión ya lo pidió (el trigger corrió dos veces).
//
// Nunca lanza: la entrega del reemplazo no depende de esto.
"use strict";

const logger = require("firebase-functions/logger");
const { db } = require("./admin");

const { fichasADesconectar, DIAS_FICHA_CERRADA } = require("../domain/plataformaSalientes");
const normSerial = (s) => (s ?? "").toString().trim().toUpperCase().replace(/[^A-Z0-9]/g, "");

// Todas las fichas del serial, vivas o cerradas. `poc_devices` no tiene el
// serial normalizado: se busca como está escrito y por el enlace del pool.
async function fichasDelSerial(serial, poolDocId) {
  const porId = new Map();
  const formas = [...new Set([String(serial || "").trim(), normSerial(serial)])].filter(Boolean);
  for (const s of formas) {
    const snap = await db.collection("poc_devices").where("serial", "==", s).get();
    snap.forEach((d) => porId.set(d.id, { id: d.id, ...d.data() }));
  }
  if (poolDocId) {
    const u = await db.collection("equipos_pool").doc(String(poolDocId)).get();
    const pocId = u.exists ? u.data().poc_device_id : null;
    if (pocId && !porId.has(pocId)) {
      const f = await db.collection("poc_devices").doc(String(pocId)).get();
      if (f.exists && normSerial(f.data().serial) === normSerial(serial)) porId.set(f.id, { id: f.id, ...f.data() });
    }
  }
  return [...porId.values()];
}

// ¿Otra ficha viva usa ese Unit ID? (El reemplazo heredó el ID.)
async function idEnUsoPorOtro(ficha) {
  const snap = await db.collection("poc_devices").where("unit_id", "==", ficha.unit_id).get();
  const otro = snap.docs.find((d) => d.id !== ficha.id && d.data().deleted !== true);
  return otro ? (otro.data().serial || otro.id) : null;
}

async function yaPedidaPorGestion(deviceId, gid) {
  const snap = await db.collection("solicitudes_plataforma").where("device_ids", "array-contains", deviceId).get();
  return snap.docs.some((d) => {
    const s = d.data();
    return s.tipo === "desconectar" && s.origen && s.origen.gestion_id === gid;
  });
}

/**
 * Pide a plataforma desconectar los radios que salen en el reemplazo `gid`.
 * → { numero, id, seriales: [...], omitidos: [{ serial, motivo }] } | null
 */
async function desconectarSalientes(gid, g, ordenId) {
  try {
    const items = (g && g.tipo === "reemplazo" ? g.items || [] : [])
      .filter((it) => it && String(it.serial_saliente || "").trim() && String(it.serial_nuevo || "").trim());
    if (!items.length) return null;
    const ids = [];
    const pares = [];
    const seriales = [];
    const omitidos = [];
    for (const it of items) {
      const saliente = String(it.serial_saliente).trim();
      const entrante = String(it.serial_nuevo).trim();
      const todas = await fichasDelSerial(saliente, it.pool_doc_id_saliente || null);
      const { fichas, motivo } = fichasADesconectar(todas, { clienteId: g.cliente_id || null, clienteNombre: g.cliente_nombre || "" });
      if (!fichas.length) { omitidos.push({ serial: saliente, motivo }); continue; }
      let alguna = false;
      for (const f of fichas) {
        const otro = await idEnUsoPorOtro(f);
        if (otro) { omitidos.push({ serial: saliente, motivo: `el Unit ID ${f.unit_id} sigue en uso (${otro})` }); continue; }
        if (await yaPedidaPorGestion(f.id, gid)) { omitidos.push({ serial: saliente, motivo: "ya se había pedido" }); continue; }
        if (!ids.includes(f.id)) ids.push(f.id);
        alguna = true;
      }
      if (alguna) { seriales.push(saliente); pares.push(`${saliente} lo sustituye ${entrante}`); }
    }
    if (!ids.length) {
      logger.info("[plataformaAuto] reemplazo entregado: nada que desconectar en plataforma", { gid, ordenId, omitidos });
      return null;
    }
    const { pedirDeSistema } = require("../callable/solicitudesPlataforma");
    const nota = `Sale${ids.length === 1 ? "" : "n"} por el reemplazo ${gid}${ordenId ? `, entregado con la orden ${ordenId}` : ""}: ${pares.join("; ")}.`;
    const r = await pedirDeSistema({
      tipo: "desconectar", device_ids: ids, nota, gestion_id: gid,
      origen: { tipo: "reemplazo", gestion_id: gid, orden_id: ordenId || "" },
    });
    logger.info("[plataformaAuto] desconexión del saliente pedida a plataforma", { gid, ordenId, numero: r.numero, seriales, omitidos });
    return { ...r, seriales, omitidos };
  } catch (e) {
    logger.warn("[plataformaAuto] no se pudo pedir la desconexión del saliente", { gid, ordenId, message: e.message });
    return null;
  }
}

module.exports = { desconectarSalientes, fichasADesconectar, DIAS_FICHA_CERRADA };

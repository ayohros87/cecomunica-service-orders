// La credencial de una consola de despacho (usuario + clave), en la bóveda
// (fase 3 de las solicitudes a plataforma, 2026-12-07).
//
// Antes viajaba por correo ("consola creada. Contraseña: …") y Recepción la
// copiaba en las notas de la Base PoC, a la vista de todo el que entra. Ahora
// quien crea la consola la deja al marcar la solicitud como procesada, y se
// guarda aquí CIFRADA, con la misma llave maestra y el mismo cifrado que las
// claves PoC de los clientes (domain/clavePoc.js, POC_CLAVES_KEY).
//
//   poc_consolas_credenciales/{device_id}            cabecera, sin secretos
//   poc_consolas_credenciales/{device_id}/versiones  una por cada vez que se
//                                                    guardó; ninguna se borra
// El navegador no lee ni escribe esta colección (firestore.rules): se guarda
// al procesar y se consulta con { accion: "ver_consola" } de la callable
// solicitudesPlataforma.
//
// Quién la ve lo decide domain/solicitudPlataforma.puedeVerCredencial:
// administración, quien crea las consolas, los lectores de la bóveda y quien
// pidió la consola. Cada consulta gasta del mismo tope por hora que las
// claves PoC y deja su rastro en poc_claves_audit, en la MISMA transacción
// que entrega la clave. La clave nunca va al rastro, al log ni a la solicitud.
"use strict";

const { HttpsError } = require("firebase-functions/v2/https");
const logger = require("firebase-functions/logger");
const { FieldValue } = require("firebase-admin/firestore");
const { db } = require("./admin");
const C = require("../domain/clavePoc");

const COL = "poc_consolas_credenciales";
const AUDIT = "poc_claves_audit";
const LIMITE = "poc_claves_limite";

const ref = (deviceId) => db.collection(COL).doc(deviceId);
const versionRef = (deviceId, n) => ref(deviceId).collection("versiones").doc(C.idVersion(n));
// Amarra el texto cifrado a ESTA consola y ESTA versión.
const aadDe = (deviceId) => `consola:${deviceId}`;
const consolaDe = (s) => ((s && s.equipos) || [])[0] || {};

function filaAudit(actor, accion, s, extra = {}) {
  const c = consolaDe(s);
  return {
    accion,
    cliente_id: (s && s.cliente_id) || "",
    cliente_nombre: (s && s.cliente_nombre) || "",
    version: null, motivo: "", orden_id: null,
    detalle: `consola ${c.radio_name || c.unit_id || ""} · ${(s && s.numero) || ""}`.trim(),
    ...extra,
    actor_uid: actor.uid || "",
    actor_email: C.correo(actor.email),
    actor_nombre: actor.nombre || "",
    actor_rol: actor.rol || "",
    ts: FieldValue.serverTimestamp(),
  };
}

// Un intento negado también deja rastro; si el rastro falla, la negativa sale igual.
async function denegar(actor, s, detalle, codigo, mensaje) {
  try {
    const fila = filaAudit(actor, "CLAVE_POC_DENEGADA", s);
    fila.detalle = `${fila.detalle} · ${detalle}`;
    await db.collection(AUDIT).add(fila);
  } catch (e) {
    logger.error("[consolaCredencial] no se pudo auditar la negativa", { message: e.message });
  }
  throw new HttpsError(codigo, mensaje);
}

// Dentro de una transacción: primero se lee (antes de cualquier escritura)…
const leerCabecera = (tx, deviceId) => tx.get(ref(deviceId));

// …y después se guarda. Devuelve lo que la solicitud anota de la credencial:
// que existe, su versión y quién la dejó. Nada secreto.
function guardar(tx, { llave, cabecera, deviceId, s, cred, actor, ahora }) {
  const antes = cabecera.exists ? cabecera.data() : null;
  const n = (antes ? Number(antes.version) || 0 : 0) + 1;
  const quien = actor.nombre || C.correo(actor.email) || actor.uid;
  const c = consolaDe(s);
  tx.set(versionRef(deviceId, n), {
    version: n,
    ...C.cifrar(llave, JSON.stringify({ u: cred.usuario, c: cred.clave }), aadDe(deviceId), n),
    solicitud_id: s.id, numero: s.numero || "",
    por_uid: actor.uid, por_email: C.correo(actor.email), por_nombre: actor.nombre || "", at: ahora,
  });
  const datos = {
    device_id: deviceId, cliente_id: s.cliente_id || "", cliente_nombre: s.cliente_nombre || "",
    consola: c.radio_name || "", unit_id: c.unit_id || "",
    version: n, versiones_total: n, solicitud_id: s.id, numero: s.numero || "",
    actualizada_at: ahora, actualizada_por: quien, actualizada_por_uid: actor.uid,
  };
  if (antes) tx.update(ref(deviceId), datos);
  else tx.set(ref(deviceId), { ...datos, creada_at: ahora, creada_por: quien, creada_por_uid: actor.uid });
  tx.set(db.collection(AUDIT).doc(), filaAudit(actor, "CLAVE_CONSOLA_GUARDAR", s, { version: n }));
  return { version: n, at: ahora, por_nombre: actor.nombre || "" };
}

// Entrega el usuario y la clave vigentes de la consola de la solicitud `s`.
// Quien llama ya comprobó el permiso (P.puedeVerCredencial).
//   → { usuario, clave, version, consultas_restantes }
async function ver({ actor, s, llave }) {
  const deviceId = consolaDe(s).device_id;
  if (!C.idOk(deviceId)) throw new HttpsError("not-found", "Esa solicitud no tiene consola.");
  const limRef = db.collection(LIMITE).doc(actor.uid);
  let espera = 0;
  const r = await db.runTransaction(async (tx) => {
    espera = 0;
    const cab = await tx.get(ref(deviceId));
    if (!cab.exists) throw new HttpsError("not-found", "Esta consola todavía no tiene usuario y clave guardados.");
    const n = Number(cab.data().version) || 0;
    const vSnap = await tx.get(versionRef(deviceId, n));
    const lSnap = await tx.get(limRef);
    if (!vSnap.exists) throw new HttpsError("not-found", "Esta consola todavía no tiene usuario y clave guardados.");
    const v = C.ventana(lSnap.exists ? lSnap.data() : null, Date.now());
    if (!v.permitido) { espera = v.espera_s; return null; }
    let dato;
    try {
      dato = JSON.parse(C.descifrar(llave, vSnap.data(), aadDe(deviceId), n));
    } catch (e) {
      logger.error("[consolaCredencial] una credencial guardada no descifra", { deviceId, version: n, message: e.message });
      throw new HttpsError("data-loss", "El usuario y la clave guardados no se pudieron leer. Avísale a administración.");
    }
    // Tope y rastro en la misma transacción que entrega la clave.
    tx.set(limRef, { ...v.nuevo, updated_at: FieldValue.serverTimestamp() });
    tx.set(db.collection(AUDIT).doc(), filaAudit(actor, "CLAVE_CONSOLA_VER", s, { version: n }));
    return { usuario: String(dato.u || ""), clave: String(dato.c || ""), version: n,
      consultas_restantes: Math.max(0, C.LIMITE_POR_HORA - v.nuevo.cuenta) };
  });
  if (r) return r;
  const min = Math.max(1, Math.ceil(espera / 60));
  await denegar(actor, s, "ver: tope de consultas por hora", "resource-exhausted",
    `Llegaste al tope de ${C.LIMITE_POR_HORA} consultas de clave por hora. Vuelve a intentar en ${min} min.`);
  return null;
}

module.exports = { COL, leerCabecera, guardar, ver, denegar, aadDe };

// clavePoc — bóveda de claves PoC por cliente (2026-12-07).
//
// Cada cliente tiene una clave con la que sus radios entran a WalkieFleet. El
// navegador NO lee ni escribe `poc_credenciales` (firestore.rules lo niega a
// todos, administración incluida): todo entra por aquí.
//
//   { accion: "estado",   clienteId }                  → { existe, version, versiones[], puede, puede_generar, en_servicio, configurada }
//   { accion: "ver",      clienteId, version?, ordenId? } → { clave, version, vigente }
//   { accion: "generar",  clienteId }                  la primera clave: administración, o quien atiende
//                                                      la plataforma si el cliente es nuevo
//   { accion: "rotar",    clienteId, motivo }          solo administración; clave nueva, la vieja queda
//   { accion: "revertir", clienteId, version, motivo } solo administración; vuelve a una anterior
//
// Quién ve: administración, y los correos de empresa/config.poc_claves_lectores
// (quien crea los usuarios en WalkieFleet y los técnicos que programan). Un
// lector ve la vigente y la inmediata anterior; administración, todas.
//
// Las claves viejas no se borran nunca: cada cambio es una versión nueva en
// poc_credenciales/{cliente}/versiones. Volver a una anterior crea OTRA versión
// con el mismo secreto (el historial solo crece).
//
// Auditoría (`poc_claves_audit`, la lee solo administración): cada consulta,
// cada cambio y cada intento negado. La consulta y su rastro van en la MISMA
// transacción: si el rastro no se puede escribir, la clave no sale. La clave
// nunca va al rastro ni al log.
//
// La llave maestra vive en Secret Manager (POC_CLAVES_KEY, 32 bytes en
// base64). Sin ella la bóveda se niega: no hay llave de relleno.
//
// Este app no toca WalkieFleet: la clave se copia aquí y se pega allá.
"use strict";

const { onCall, HttpsError } = require("firebase-functions/v2/https");
const logger = require("firebase-functions/logger");
const { FieldValue, Timestamp } = require("firebase-admin/firestore");
const { db } = require("../lib/admin");
const C = require("../domain/clavePoc");

const COL = "poc_credenciales";
const AUDIT = "poc_claves_audit";
const LIMITE = "poc_claves_limite";
const AUDIT_DE = { generar: "CLAVE_POC_GENERAR", rotar: "CLAVE_POC_ROTAR", revertir: "CLAVE_POC_REVERTIR" };

const cred = (clienteId) => db.collection(COL).doc(clienteId);
const versionRef = (clienteId, n) => cred(clienteId).collection("versiones").doc(C.idVersion(n));
const ms = (t) => (t && typeof t.toMillis === "function" ? t.toMillis() : null);

function filaAudit(actor, accion, extra = {}) {
  return {
    accion,
    cliente_id: "", cliente_nombre: "", version: null, motivo: "", detalle: "", orden_id: null,
    ...extra,
    actor_uid: actor.uid || "",
    actor_email: C.correo(actor.email),
    actor_nombre: actor.nombre || "",
    actor_rol: actor.rol || "",
    ts: FieldValue.serverTimestamp(),
  };
}

// Un intento negado también deja rastro. Si el rastro falla se anota en el
// log, pero la negativa sale igual.
async function denegar(actor, ctx, detalle, codigo, mensaje) {
  try {
    await db.collection(AUDIT).add(filaAudit(actor, "CLAVE_POC_DENEGADA", { ...ctx, detalle }));
  } catch (e) {
    logger.error("[clavePoc] no se pudo auditar la negativa", { message: e.message });
  }
  throw new HttpsError(codigo, mensaje);
}

// La orden desde la que se consulta solo se anota si es de ese cliente.
async function ordenDe(ordenId, clienteId) {
  if (!C.idOk(ordenId)) return null;
  try {
    const s = await db.collection("ordenes_de_servicio").doc(ordenId).get();
    return s.exists && s.data().cliente_id === clienteId ? ordenId : null;
  } catch {
    return null;
  }
}

// La clave va pegada a la ficha del cliente. Si esa ficha se fusionó en otra
// (duplicados) o se trasladó (cambio de razón social), la ficha que queda la
// hereda la primera vez que alguien la consulta: mismos radios, misma clave.
// Solo cuando hay UNA candidata; con varias no se adivina.
async function heredar(clienteId, actor, ctx) {
  const [fus, tras] = await Promise.all([
    db.collection("clientes").where("merged_into", "==", clienteId).get(),
    db.collection("clientes").where("trasladado_a", "==", clienteId).get(),
  ]);
  const ids = [...new Set([...fus.docs, ...tras.docs].map((d) => d.id))].filter((id) => id !== clienteId).slice(0, 20);
  if (!ids.length) return false;
  const snaps = await db.getAll(...ids.map(cred));
  const vivas = snaps.filter((s) => s.exists && !s.data().movida_a);
  if (vivas.length !== 1) {
    if (vivas.length > 1) logger.warn("[clavePoc] varias fichas viejas con clave: no se hereda ninguna", { clienteId, fichas: vivas.map((s) => s.id) });
    return false;
  }
  const viejoId = vivas[0].id;
  return db.runTransaction(async (tx) => {
    const [nuevo, viejo] = await tx.getAll(cred(clienteId), cred(viejoId));
    if (nuevo.exists || !viejo.exists || viejo.data().movida_a) return false;
    const vers = await tx.get(cred(viejoId).collection("versiones"));
    const ahora = Timestamp.now();
    const v = viejo.data();
    tx.set(cred(clienteId), { ...v, cliente_id: clienteId, aad_id: v.aad_id || viejoId, heredada_de: viejoId, heredada_at: ahora });
    vers.docs.forEach((d) => tx.set(cred(clienteId).collection("versiones").doc(d.id), d.data()));
    tx.update(cred(viejoId), { movida_a: clienteId, movida_at: ahora });
    tx.set(db.collection(AUDIT).doc(), filaAudit(actor, "CLAVE_POC_HEREDADA", { ...ctx, version: v.version || null, detalle: `de la ficha ${viejoId}` }));
    return true;
  });
}

async function credencial(clienteId, actor, ctx) {
  let s = await cred(clienteId).get();
  if (!s.exists && await heredar(clienteId, actor, ctx)) s = await cred(clienteId).get();
  if (!s.exists || s.data().movida_a) return null;
  return s.data();
}

// Cuántos radios del cliente ya funcionan con otra clave.
async function enServicio(clienteId) {
  const [fichas, sols] = await Promise.all([
    db.collection("poc_devices").where("cliente_id", "==", clienteId).select("serial", "deleted").get(),
    db.collection("solicitudes_plataforma").where("cliente_id", "==", clienteId).get(),
  ]);
  return C.radiosEnServicio(fichas.docs.map((d) => ({ id: d.id, ...d.data() })), sols.docs.map((d) => d.data()));
}

async function estado({ actor, perm, config, clienteId, ctx, llave }) {
  const base = { configurada: !!llave, puede: perm, limite_por_hora: C.LIMITE_POR_HORA };
  const c = await credencial(clienteId, actor, ctx);
  if (!c) {
    const n = await enServicio(clienteId);
    return { ...base, existe: false, version: null, versiones: [], en_servicio: n, puede_generar: C.puedeGenerar(perm, actor, config, n) };
  }
  const snap = await cred(clienteId).collection("versiones").orderBy("version", "desc").limit(perm.administrar ? 60 : 2).get();
  const versiones = snap.docs.map((d) => d.data())
    .filter((v) => C.puedeVerVersion(perm, v.version, c.version))
    .map((v) => ({
      version: v.version, vigente: v.version === c.version, origen: v.origen || "",
      revertida_de: v.revertida_de || null, motivo: v.motivo || "",
      por: v.por_nombre || v.por_email || "", at: ms(v.at),
    }));
  return { ...base, existe: true, version: c.version, actualizada_at: ms(c.actualizada_at), actualizada_por: c.actualizada_por || "", versiones };
}

function leer(llave, vDoc, aadId, n, clienteId) {
  try {
    return C.descifrar(llave, vDoc, aadId, n);
  } catch (e) {
    logger.error("[clavePoc] una clave guardada no descifra", { clienteId, version: n, message: e.message });
    throw new HttpsError("data-loss", "La clave guardada no se pudo leer. Avísale a administración.");
  }
}

async function verClave({ actor, perm, clienteId, ctx, llave, version }) {
  await credencial(clienteId, actor, ctx);           // hereda si le toca
  const limRef = db.collection(LIMITE).doc(actor.uid);
  let freno = null;
  const r = await db.runTransaction(async (tx) => {
    freno = null;
    const cSnap = await tx.get(cred(clienteId));
    if (!cSnap.exists || cSnap.data().movida_a) throw new HttpsError("not-found", "Este cliente todavía no tiene clave PoC.");
    const c = cSnap.data();
    const n = version == null ? c.version : Number(version);
    if (!C.puedeVerVersion(perm, n, c.version)) { freno = { tipo: "version", n }; return null; }
    const vSnap = await tx.get(versionRef(clienteId, n));
    const lSnap = await tx.get(limRef);
    if (!vSnap.exists) throw new HttpsError("not-found", "Esa versión de la clave no existe.");
    const v = C.ventana(lSnap.exists ? lSnap.data() : null, Date.now());
    if (!v.permitido) { freno = { tipo: "limite", espera_s: v.espera_s }; return null; }
    const clave = leer(llave, vSnap.data(), c.aad_id || clienteId, n, clienteId);
    // Tope y rastro en la misma transacción que entrega la clave.
    tx.set(limRef, { ...v.nuevo, updated_at: FieldValue.serverTimestamp() });
    tx.set(db.collection(AUDIT).doc(), filaAudit(actor, n === c.version ? "CLAVE_POC_VER" : "CLAVE_POC_VER_ANTERIOR", { ...ctx, version: n }));
    return { clave, version: n, vigente: n === c.version, consultas_restantes: Math.max(0, C.LIMITE_POR_HORA - v.nuevo.cuenta) };
  });
  if (r) return r;
  if (freno && freno.tipo === "limite") {
    const min = Math.max(1, Math.ceil(freno.espera_s / 60));
    await denegar(actor, ctx, "ver: tope de consultas por hora", "resource-exhausted",
      `Llegaste al tope de ${C.LIMITE_POR_HORA} consultas de clave por hora. Vuelve a intentar en ${min} min.`);
  }
  await denegar(actor, { ...ctx, version: freno ? freno.n : null }, "ver: versión fuera de su alcance", "permission-denied",
    "Esa versión de la clave solo la ve administración.");
  return null;
}

// generar · rotar · revertir: siempre una versión NUEVA; las anteriores quedan.
async function nuevaVersion({ actor, clienteId, ctx, llave, accion, motivo, desde }) {
  const quien = actor.nombre || C.correo(actor.email) || actor.uid;
  return db.runTransaction(async (tx) => {
    const cSnap = await tx.get(cred(clienteId));
    const c = cSnap.exists ? cSnap.data() : null;
    if (c && c.movida_a) throw new HttpsError("failed-precondition", "La clave de esta ficha pasó a otra ficha del mismo cliente.");
    let n; let aadId; let clave; let origen; let revertidaDe = null;
    if (accion === "generar") {
      if (c) throw new HttpsError("failed-precondition", "Este cliente ya tiene clave PoC. Para cambiarla, rótala.");
      n = 1; aadId = clienteId; clave = C.generarClave(); origen = "generada";
    } else {
      if (!c) throw new HttpsError("not-found", "Este cliente todavía no tiene clave PoC.");
      n = c.version + 1; aadId = c.aad_id || clienteId;
      if (accion === "rotar") {
        clave = C.generarClave(); origen = "rotada";
      } else {
        if (!Number.isInteger(desde) || desde < 1 || desde >= c.version) {
          throw new HttpsError("invalid-argument", "Elige una clave anterior a la vigente.");
        }
        const vSnap = await tx.get(versionRef(clienteId, desde));
        if (!vSnap.exists) throw new HttpsError("not-found", "Esa versión de la clave no existe.");
        clave = leer(llave, vSnap.data(), aadId, desde, clienteId);
        origen = "revertida"; revertidaDe = desde;
      }
    }
    const ahora = Timestamp.now();
    tx.set(versionRef(clienteId, n), {
      version: n, ...C.cifrar(llave, clave, aadId, n), origen, revertida_de: revertidaDe, motivo: motivo || "",
      por_uid: actor.uid, por_email: C.correo(actor.email), por_nombre: actor.nombre || "", at: ahora,
    });
    const cabecera = { cliente_id: clienteId, aad_id: aadId, version: n, versiones_total: n, ultimo_origen: origen,
      actualizada_at: ahora, actualizada_por: quien, actualizada_por_uid: actor.uid };
    if (c) tx.update(cred(clienteId), cabecera);
    else tx.set(cred(clienteId), { ...cabecera, creada_at: ahora, creada_por: quien, creada_por_uid: actor.uid });
    tx.set(db.collection(AUDIT).doc(), filaAudit(actor, AUDIT_DE[accion], {
      ...ctx, version: n, motivo: motivo || "", detalle: revertidaDe ? `vuelve a la clave de la versión ${revertidaDe}` : "",
    }));
    return { ok: true, version: n, origen, revertida_de: revertidaDe };
  });
}

/**
 * Núcleo, sin el envoltorio de la callable (lo usa la prueba del emulador).
 * actor = { uid, email, rol, nombre, activo }
 */
async function ejecutar({ actor, accion, datos = {}, secreto }) {
  if (!actor || !actor.uid) throw new HttpsError("unauthenticated", "Inicia sesión.");
  if (!C.ACCIONES.includes(accion)) throw new HttpsError("invalid-argument", "Acción desconocida.");
  const clienteId = datos && datos.clienteId;
  if (!C.idOk(clienteId)) throw new HttpsError("invalid-argument", "Falta el cliente.");

  const [cfgSnap, cliSnap] = await Promise.all([
    db.collection("empresa").doc("config").get(),
    db.collection("clientes").doc(clienteId).get(),
  ]);
  const config = cfgSnap.exists ? cfgSnap.data() : null;
  const perm = C.permisos(actor, C.lectoresDe(config));
  const cliente = cliSnap.exists ? cliSnap.data() : null;
  const ctx = { cliente_id: clienteId, cliente_nombre: (cliente && cliente.nombre) || "", orden_id: null };

  if (!perm.ver) {
    await denegar(actor, ctx, `${accion}: sin permiso`, "permission-denied", "No tienes permiso para ver las claves PoC.");
  }
  if (C.SOLO_ADMIN.includes(accion) && !perm.administrar) {
    await denegar(actor, ctx, `${accion}: solo administración`, "permission-denied",
      "Rotar o volver a una clave anterior lo hace administración.");
  }
  if (accion === "generar" && !perm.administrar && !C.puedeGenerar(perm, actor, config, 0)) {
    await denegar(actor, ctx, "generar: no atiende la plataforma", "permission-denied",
      "La clave la genera administración o quien atiende la plataforma.");
  }
  ctx.orden_id = await ordenDe(datos.ordenId, clienteId);

  const llave = C.llaveDesde(secreto);
  if (accion === "estado") return estado({ actor, perm, config, clienteId, ctx, llave });
  if (!llave) {
    logger.error("[clavePoc] POC_CLAVES_KEY falta o no mide 32 bytes: la bóveda se niega");
    throw new HttpsError("failed-precondition", "La bóveda de claves PoC todavía no está configurada. Avísale a administración.");
  }
  if (accion === "ver") return verClave({ actor, perm, clienteId, ctx, llave, version: datos.version });

  let motivo = "";
  if (accion !== "generar") {
    motivo = C.motivoLimpio(datos.motivo);
    if (!motivo) throw new HttpsError("invalid-argument", "Escribe el motivo: queda en la auditoría.");
  } else {
    if (!cliente) throw new HttpsError("not-found", "Ese cliente no existe.");
    if (cliente.deleted === true || cliente.merged_into || cliente.trasladado_a) {
      throw new HttpsError("failed-precondition", "Esa ficha está fusionada o trasladada: la clave va en la ficha vigente del cliente.");
    }
  }
  if (accion === "generar" && !perm.administrar) {
    const n = await enServicio(clienteId);
    if (!C.puedeGenerar(perm, actor, config, n)) {
      await denegar(actor, ctx, `generar: el cliente ya tiene radios en servicio (${n})`, "failed-precondition",
        `Este cliente ya tiene ${n} ${n === 1 ? "radio" : "radios"} en servicio con la clave de siempre. Usa esa; pasarlo a una clave propia lo decide administración.`);
    }
  }
  await credencial(clienteId, actor, ctx);            // si hereda, "generar" se niega solo
  const r = await nuevaVersion({ actor, clienteId, ctx, llave, accion, motivo, desde: Number(datos.version) });
  logger.info("[clavePoc]", { accion, clienteId, version: r.version, por: actor.uid });
  return r;
}

module.exports = onCall(
  { region: "us-central1", memory: "256MiB", timeoutSeconds: 30, secrets: ["POC_CLAVES_KEY"] },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "Inicia sesión.");
    const uSnap = await db.collection("usuarios").doc(uid).get();
    const u = uSnap.exists ? uSnap.data() : null;
    if (!u || u.activo === false) throw new HttpsError("permission-denied", "Tu usuario no está activo.");
    const { accion, ...datos } = request.data || {};
    return ejecutar({
      // El correo sale del token (lo firma Firebase Auth), no del documento.
      actor: { uid, email: request.auth.token?.email || "", rol: u.rol || "", nombre: u.nombre || "", activo: u.activo },
      accion,
      datos,
      secreto: process.env.POC_CLAVES_KEY,
    });
  },
);
module.exports.ejecutar = ejecutar;

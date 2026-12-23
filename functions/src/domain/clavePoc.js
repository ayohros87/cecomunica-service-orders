// Bóveda de claves PoC (2026-12-07): lógica pura, sin Firestore.
//
// Cada cliente tiene UNA clave con la que sus radios entran a WalkieFleet. La
// genera el app, se guarda cifrada y se copia y pega: en el servidor (quien
// crea los usuarios) y en el programa de programación (el técnico). Nunca se
// teclea ni se imprime.
//
// Las claves viejas NO se borran: cada generación, rotación o vuelta atrás es
// una versión nueva y las anteriores quedan guardadas. "Volver a una clave" no
// retrocede el contador: crea otra versión con el mismo secreto, para que el
// historial sea una sola línea que solo crece.
//
// Cifrado: AES-256-GCM, IV aleatorio de 12 bytes por cifrado, etiqueta de 16.
// El AAD amarra cada texto cifrado a SU credencial y SU versión: copiar la
// versión de un cliente al documento de otro no descifra.
"use strict";

const crypto = require("node:crypto");

// Sin los que se confunden al leerlos en pantalla: 0 O 1 l I.
const ALFABETO = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
const LARGO = 16;
const CLAVE_ID = "k1";             // identifica la llave maestra (por si un día se rota)
const LIMITE_POR_HORA = 30;        // consultas de clave por usuario
const VENTANA_MS = 60 * 60 * 1000;
const MOTIVO_MIN = 3;
const MOTIVO_MAX = 300;

const ACCIONES = Object.freeze(["estado", "ver", "generar", "rotar", "revertir"]);
// Generar no está aquí: la primera clave de un cliente NUEVO también la genera
// quien atiende la plataforma (`puedeGenerar`).
const SOLO_ADMIN = Object.freeze(["rotar", "revertir"]);

function generarClave(largo = LARGO, azar = crypto.randomInt) {
  let s = "";
  for (let i = 0; i < largo; i++) s += ALFABETO[azar(ALFABETO.length)];
  return s;
}

// La llave maestra llega del Secret Manager en base64 (32 bytes). Si falta o
// está mal, NO hay bóveda: nada de llaves de relleno.
function llaveDesde(secreto) {
  const txt = typeof secreto === "string" ? secreto.trim() : "";
  if (!txt) return null;
  let buf;
  try { buf = Buffer.from(txt, "base64"); } catch { return null; }
  if (buf.length !== 32) return null;
  // base64 tolera basura: si no vuelve al mismo texto, no era una llave.
  if (buf.toString("base64").replace(/=+$/, "") !== txt.replace(/=+$/, "")) return null;
  return buf;
}

const aadDe = (aadId, version) => Buffer.from(`${aadId}:${version}`, "utf8");

function cifrar(llave, texto, aadId, version) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", llave, iv);
  c.setAAD(aadDe(aadId, version));
  const cuerpo = Buffer.concat([c.update(String(texto), "utf8"), c.final()]);
  return {
    clave_cifrada: cuerpo.toString("base64"),
    iv: iv.toString("base64"),
    tag: c.getAuthTag().toString("base64"),
    clave_id: CLAVE_ID,
  };
}

// Lanza si el texto, el IV, la etiqueta, la credencial o la versión no cuadran.
function descifrar(llave, doc, aadId, version) {
  const iv = Buffer.from(String(doc.iv || ""), "base64");
  const tag = Buffer.from(String(doc.tag || ""), "base64");
  if (iv.length !== 12 || tag.length !== 16) throw new Error("clave PoC: registro incompleto");
  const d = crypto.createDecipheriv("aes-256-gcm", llave, iv);
  d.setAAD(aadDe(aadId, version));
  d.setAuthTag(tag);
  return Buffer.concat([d.update(Buffer.from(String(doc.clave_cifrada || ""), "base64")), d.final()]).toString("utf8");
}

const correo = (s) => String(s == null ? "" : s).trim().toLowerCase();

function lectoresDe(config) {
  const l = config && Array.isArray(config.poc_claves_lectores) ? config.poc_claves_lectores : [];
  return l.map(correo).filter(Boolean);
}

// Quién puede qué. Ver: administración o un correo de la lista. Generar, rotar
// y volver atrás: solo administración.
function permisos(actor, lectores) {
  const a = actor || {};
  if (a.activo === false) return { ver: false, administrar: false };
  const administrar = a.rol === "administrador";
  const email = correo(a.email);
  const ver = administrar || (!!email && (lectores || []).includes(email));
  return { ver, administrar };
}

// Quién genera la PRIMERA clave de un cliente (Alberto, 2026-12-22):
// administración siempre; y quien atiende la plataforma
// (empresa/config.plataforma_responsables) si además está en la lista de
// lectores y el cliente es nuevo, o sea, sin radios que ya estén en servicio.
// Una sola clave por cliente: generarla para uno que ya tiene radios obliga a
// cambiarlos todos, y eso lo decide administración.
function puedeGenerar(perm, actor, config, enServicio) {
  if (!perm || !perm.ver) return false;
  if (perm.administrar) return true;
  const l = config && Array.isArray(config.plataforma_responsables) ? config.plataforma_responsables.map(correo) : [];
  const email = correo(actor && actor.email);
  return !!email && l.includes(email) && enServicio === 0;
}

// Los radios del cliente que ya funcionan con otra clave: toda ficha abierta
// (activa o suspendida) que no sea consola ni esté en una solicitud de "crear
// IDs" que plataforma todavía no atiende.
//   fichas       [{ id, serial, deleted }]
//   solicitudes  [{ tipo, estado, equipos: [{ device_id }] }]
function radiosEnServicio(fichas, solicitudes) {
  const porCrear = new Set();
  for (const s of solicitudes || []) {
    if (!s || s.tipo !== "crear" || !["pendiente", "devuelta"].includes(s.estado)) continue;
    for (const e of s.equipos || []) if (e && e.device_id) porCrear.add(e.device_id);
  }
  return (fichas || []).filter((f) => f && f.deleted !== true
    && String(f.serial == null ? "" : f.serial).trim().toUpperCase() !== "CONSOLA" && !porCrear.has(f.id)).length;
}

// Un lector ve la vigente y la inmediata anterior (la que todavía tienen los
// radios sin reprogramar); administración ve todo el historial.
function puedeVerVersion(perm, version, actual) {
  if (!perm || !perm.ver) return false;
  if (!Number.isInteger(version) || version < 1 || version > actual) return false;
  if (perm.administrar) return true;
  return version === actual || version === actual - 1;
}

// Tope de consultas por usuario: ventana fija de una hora.
function ventana(limite, ahoraMs, tope = LIMITE_POR_HORA) {
  const inicio = Number(limite && limite.inicio_ms) || 0;
  const cuenta = Number(limite && limite.cuenta) || 0;
  if (!inicio || ahoraMs - inicio >= VENTANA_MS) return { permitido: true, nuevo: { inicio_ms: ahoraMs, cuenta: 1 }, espera_s: 0 };
  if (cuenta >= tope) return { permitido: false, nuevo: { inicio_ms: inicio, cuenta }, espera_s: Math.ceil((inicio + VENTANA_MS - ahoraMs) / 1000) };
  return { permitido: true, nuevo: { inicio_ms: inicio, cuenta: cuenta + 1 }, espera_s: 0 };
}

function motivoLimpio(m) {
  const t = String(m == null ? "" : m).trim().replace(/\s+/g, " ").slice(0, MOTIVO_MAX);
  return t.length >= MOTIVO_MIN ? t : "";
}

// Un id de documento usable: sin barras ni vacío (los de clientes y órdenes
// no siempre son autogenerados).
const idOk = (x) => typeof x === "string" && x.length >= 1 && x.length <= 128 && !/[/\s]/.test(x) && x !== "." && x !== "..";

const idVersion = (n) => `v${n}`;

module.exports = {
  ALFABETO, LARGO, CLAVE_ID, LIMITE_POR_HORA, VENTANA_MS, MOTIVO_MIN, MOTIVO_MAX, ACCIONES, SOLO_ADMIN,
  generarClave, llaveDesde, cifrar, descifrar, lectoresDe, permisos, puedeGenerar, radiosEnServicio, puedeVerVersion, ventana, motivoLimpio, idOk, idVersion, correo,
};

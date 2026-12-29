// Gestiones por cliente — helpers compartidos de la Ola 2 (reemplazo y demo).
// docs/ARQUITECTURA_GESTIONES_POR_CLIENTE_2026-08-25.md §4.4.
//
// Una gestión (gestiones/{gid}) es el expediente del CLIENTE; el contrato es
// solo la envoltura de facturación de cada ítem. La cadena completa:
//   crear → correo a Bodega → Bodega asigna serial → OS PROGRAMACIÓN (correo a
//   Recepción + CC vendedor) → entrega desde la OS → orden DEVOLUCIÓN del
//   saliente → check-in → ENTRADA (cadena existente) → cierre automático 4/4.
// Todo el avance es por triggers: nadie "regresa" a la gestión a apretar nada.
const crypto = require("crypto");
const logger = require("firebase-functions/logger");
const { admin, db } = require("./admin");
const { APP_BASE_URL } = require("./inventario");
const { configEmailTo, bodegaEmailTo } = require("./mailRecipients");

const escapeHtml = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, s => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[s]
));
const isEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || "").trim());

const TIPO_LABEL = { reemplazo: "Reemplazo", demo: "Demo", baja: "Baja de equipos", aumento: "Aumento de equipos", cambio_serial: "Cambio de serial" };

// Deep-link al expediente dentro del Centro de gestión.
// Enlace de BODEGA: la pestaña Asignar de Almacén con la gestión abierta
// (2026-09-03). Bodega ya no trabaja en la ficha del cliente.
function urlBodegaGestion(gid) {
  return `${APP_BASE_URL}/almacen/index.html?tab=asignar&g=${encodeURIComponent(gid)}`;
}

function urlGestion(g, gid) {
  return `${APP_BASE_URL}/clientes/centro.html?id=${encodeURIComponent(g.cliente_id || "")}&g=${encodeURIComponent(gid)}`;
}

// Número de orden AAAAMMDDNN (misma aritmética que ordenEntrada/ordenDevolucion;
// tercera copia consciente — extraerla a lib común es limpieza pendiente).
async function _siguienteOrdenId() {
  const hoy = new Date();
  const local = new Date(hoy.getTime() - 5 * 60 * 60 * 1000); // Panamá UTC-5 sin DST
  const fechaBase = `${local.getUTCFullYear()}${String(local.getUTCMonth() + 1).padStart(2, "0")}${String(local.getUTCDate()).padStart(2, "0")}`;
  const snap = await db.collection("ordenes_de_servicio")
    .where(admin.firestore.FieldPath.documentId(), ">=", `${fechaBase}00`)
    .where(admin.firestore.FieldPath.documentId(), "<=", `${fechaBase}99`)
    .get();
  const usados = snap.docs.map(d => parseInt(d.id.slice(-2), 10)).filter(n => !Number.isNaN(n));
  return { fechaBase, siguiente: usados.length ? Math.max(...usados) + 1 : 1 };
}

// Recepción (config o rol) + vendedor asignado del cliente. Nunca lanza.
async function destinatariosRecepcionVendedor(clienteId) {
  const emails = new Set();
  try {
    const cfg = await configEmailTo("recepcion", "");
    if (cfg) cfg.split(",").map(s => s.trim().toLowerCase()).filter(isEmail).forEach(e => emails.add(e));
  } catch { /* fallback abajo */ }
  if (!emails.size) {
    try {
      const snap = await db.collection("usuarios").where("rol", "==", "recepcion").get();
      snap.forEach(d => { const e = d.data()?.email; if (isEmail(e)) emails.add(e.trim().toLowerCase()); });
    } catch (e) { logger.warn("[gestiones] usuarios de recepción ilegibles", { error: e.message }); }
  }
  try {
    if (clienteId) {
      const cli = await db.collection("clientes").doc(clienteId).get();
      const vendUid = cli.exists ? cli.data().vendedor_asignado : null;
      if (vendUid) {
        const v = await db.collection("usuarios").doc(vendUid).get();
        const e = v.exists ? v.data().email : null;
        if (isEmail(e)) emails.add(e.trim().toLowerCase());
      }
    }
  } catch (e) { logger.warn("[gestiones] vendedor del cliente ilegible", { clienteId, error: e.message }); }
  return [...emails];
}

// Administradores (para la aprobación de la excepción por servicio al cliente).
async function adminEmails() {
  const emails = new Set();
  try {
    const snap = await db.collection("usuarios").where("rol", "==", "administrador").get();
    snap.forEach(d => { const e = d.data()?.email; if (isEmail(e)) emails.add(e.trim().toLowerCase()); });
  } catch (e) { logger.warn("[gestiones] usuarios admin ilegibles", { error: e.message }); }
  return [...emails];
}

// Email del vendedor asignado de un cliente (o null). Nunca lanza.
async function vendedorEmailDeCliente(clienteId) {
  try {
    if (!clienteId) return null;
    const cli = await db.collection("clientes").doc(clienteId).get();
    const uid = cli.exists ? cli.data().vendedor_asignado : null;
    if (!uid) return null;
    const u = await db.collection("usuarios").doc(uid).get();
    const e = u.exists ? u.data().email : null;
    return isEmail(e) ? e.trim().toLowerCase() : null;
  } catch (e) {
    logger.warn("[gestiones] vendedor del cliente ilegible", { clienteId, error: e.message });
    return null;
  }
}

// Aprobadores de bajas: administración y gerencia (mismo criterio que las
// enmiendas clásicas de solicitudes_cancelacion).
async function aprobadoresEmails() {
  const emails = new Set();
  try {
    const snap = await db.collection("usuarios").where("rol", "in", ["administrador", "gerente"]).get();
    snap.forEach(d => { const e = d.data()?.email; if (isEmail(e)) emails.add(e.trim().toLowerCase()); });
  } catch (e) { logger.warn("[gestiones] usuarios aprobadores ilegibles", { error: e.message }); }
  return [...emails];
}

// Buzón de TODAS las solicitudes de aprobación (regla de Alberto 2026-08-28):
// van a ventas@cecomunica.com — los aprobadores individuales quedan en copia.
// Configurable con empresa/config.email_aprobaciones.
async function aprobacionesTo() {
  return configEmailTo("aprobaciones", "ventas@cecomunica.com");
}

// Devuelve el id del doc en mail_queue (la bandeja de facturación lo enlaza
// para mostrar si el correo salió y reenviarlo si falló).
// `attachments` (2026-11-30, copia firmada del cliente): formato de nodemailer.
// lib/mail.sanitizeAttachments solo deja pasar `content` en línea o un `path`
// https de Firebase Storage.
// `bcc` (2026-12-07): copia oculta — ventas recibe lo mismo que el cliente sin
// que el cliente vea el buzón interno.
async function encolarCorreo({ to, cc, bcc, subject, preheader, bodyContent, ctaUrl, ctaLabel, meta, attachments }) {
  const ref = await db.collection("mail_queue").add({
    to,
    cc: cc || null,
    ...(bcc ? { bcc } : {}),
    subject, preheader, bodyContent,
    ctaUrl, ctaLabel,
    ...(Array.isArray(attachments) && attachments.length ? { attachments } : {}),
    meta: { created_at: admin.firestore.FieldValue.serverTimestamp(), source: "gestiones", ...(meta || {}) },
    status: "queued",
  });
  return ref.id;
}

function tablaHtml(headers, rows) {
  const th = headers.map(h => `<th style="text-align:left;padding:6px 8px;border-bottom:2px solid #e5e7eb;">${escapeHtml(h)}</th>`).join("");
  const trs = rows.map(cols =>
    `<tr>${cols.map(c => `<td style="padding:6px 8px;border-bottom:1px solid #eee;">${c}</td>`).join("")}</tr>`).join("");
  return `<table role="presentation" width="100%" style="border-collapse:collapse;font:14px Arial,sans-serif;margin:8px 0 4px;">
    <thead><tr>${th}</tr></thead><tbody>${trs}</tbody></table>`;
}

// Bitácora del expediente (append-only, autor system).
async function registrarEvento(gid, accion, detalle) {
  try {
    await db.collection("gestiones").doc(gid).collection("eventos").add({
      accion, detalle: detalle || "",
      at: admin.firestore.FieldValue.serverTimestamp(),
      por_uid: "system", por_email: null,
    });
  } catch (e) { logger.warn("[gestiones] evento no registrado", { gid, accion, error: e.message }); }
}

// El modelo del ENTRANTE de un reemplazo es el de SU ficha, no el que se pidió
// (2026-09-29, GR20260923-01 / TRANSPORTE LIGO). `modelo_solicitado` es la
// referencia; el radio que bodega pone puede ser de otra familia (un PNC460-R
// por un PNC550-R). Con el modelo pedido, resolver() no casaba el serial con
// su ficha: la asignación rebotaba ('no-existe'), la OS de programación partía
// una ficha fantasma SERIAL__modelo en taller y la entrega dejaba el radio real
// "en bodega" estando con el cliente.
function modeloEntrante(it) {
  return {
    modelo_id: it?.modelo_id_nuevo || it?.modelo_solicitado_id || it?.modelo_id || null,
    modelo: String(it?.modelo_nuevo || it?.modelo_solicitado || it?.modelo || "").trim(),
  };
}

// Estampa modelo_id_nuevo / modelo_nuevo desde la ficha del pool en los ítems
// que ya tienen serial_nuevo y no lo traen (clientes con el bundle viejo,
// gestiones en vuelo). Devuelve { items, cambio }. La ficha se busca por
// pool_doc_id_nuevo; si no hay, por serial cuando la ficha es ÚNICA — con dos
// fichas (colisión real Kenwood) no se adivina y queda el modelo pedido.
async function completarModeloEntrante(items) {
  const pool = require("../domain/equiposPool");
  let cambio = false;
  const out = [];
  for (const it of (items || [])) {
    const serial = String(it?.serial_nuevo || "").trim();
    if (!serial || it.modelo_id_nuevo) { out.push(it); continue; }
    let ficha = null;
    try {
      if (it.pool_doc_id_nuevo) {
        const s = await db.collection("equipos_pool").doc(it.pool_doc_id_nuevo).get();
        if (s.exists) ficha = s.data();
      }
      if (!ficha) {
        const q = await db.collection("equipos_pool").where("serial_norm", "==", pool.normSerial(serial)).get();
        if (q.size === 1) ficha = q.docs[0].data();
      }
    } catch (e) { logger.warn("[gestiones] ficha del entrante ilegible", { serial, error: e.message }); }
    if (ficha?.modelo_id) {
      out.push({ ...it, modelo_id_nuevo: ficha.modelo_id, modelo_nuevo: ficha.modelo_label || "" });
      cambio = true;
    } else out.push(it);
  }
  return { items: out, cambio };
}

// ── Cambio de MODELO en un reemplazo = decisión de administración ──────────
// (Alberto, 2026-09-29). El reemplazo se aprueba con el modelo pedido y el
// precio del cliente sale de ese modelo; si bodega pone uno de otra familia
// (un PNC460-R por un PNC550-R porque no había PNC550 en buen estado), nadie
// había decidido si la tarifa sigue igual. Ahora la gestión vuelve a
// `pendiente_aprobacion` y no se programa hasta que administración lo decida.
// La DETECCIÓN es del servidor —el modelo real sale de la ficha del radio—,
// así que no depende de que el navegador avise; la DECISIÓN vive en
// `cambio_modelo`, que las reglas solo dejan escribir a administración.
//
// `cambio_modelo` = { [serial_norm del entrante]: {
//     estado: 'pendiente'|'aprobado'|'rechazado', serial, saliente,
//     de, de_id, a, a_id, motivo, tarifa_de, tarifa_a,
//     tarifa: 'se_mantiene'|'se_ajusta', nota, decidido_por_email, decidido_at } }
//
// Desde 2026-11-27 (Brenda, GR20261125-01 MEDICINA LEGAL: un P50PRO cambiado
// por un PNC460-R) el cambio se mide contra el modelo del radio que SALE —lo
// que el cliente tenía y por lo que paga—, no contra el pedido. Antes, si el
// VENDEDOR pedía otro modelo y bodega ponía justo ese, nadie lo veía: no pasaba
// por la decisión de tarifa y el correo a recepción decía "la facturación no
// cambia". `origen` dice quién lo cambió: 'vendedor' (lo pidió así) o 'bodega'.
function modeloSaliente(it) {
  const id = it?.modelo_id || null;
  const label = String(it?.modelo || "").trim();
  if (id || label) return { id, label };
  // Ítems viejos sin el modelo del saliente: el pedido es lo único que hay.
  return { id: it?.modelo_solicitado_id || null, label: String(it?.modelo_solicitado || "").trim() };
}

function cambiosDeModelo(g) {
  if (g?.tipo !== "reemplazo") return [];
  const pool = require("../domain/equiposPool");
  const out = [];
  for (const it of (g.items || [])) {
    const serial = String(it?.serial_nuevo || "").trim();
    // Sin modelo real estampado no se decide nada (completarModeloEntrante
    // corre antes): no se inventa un cambio que no se puede demostrar.
    if (!serial || !it.modelo_id_nuevo) continue;
    const sal = modeloSaliente(it);
    if (!sal.id && !sal.label) continue;
    const entrante = { modelo_id: it.modelo_id_nuevo, modelo_label: it.modelo_nuevo || "" };
    // Mismo criterio que el asignador: N/R de una familia es el mismo modelo.
    if (pool.mismoModelo(entrante, sal.id, sal.label)) continue;
    const pedidoId = it.modelo_solicitado_id || null;
    const pedido = String(it.modelo_solicitado || "").trim();
    const comoPedido = (pedidoId || pedido) && pool.mismoModelo(entrante, pedidoId, pedido);
    out.push({
      clave: pool.normSerial(serial), serial,
      saliente: String(it.serial_saliente || "").trim() || null,
      de: sal.label, de_id: sal.id, a: it.modelo_nuevo || "", a_id: it.modelo_id_nuevo,
      pedido: pedido || null, pedido_id: pedidoId,
      origen: comoPedido ? "vendedor" : "bodega",
      motivo: String(it.cambio_modelo_motivo || "").trim() || null,
      contrato_doc_id: it.contrato_doc_id || null,
    });
  }
  return out;
}

// Cambios de modelo PEDIDOS al crear el reemplazo (el vendedor eligió otro
// modelo que el del saliente). Se ven ANTES de que bodega asigne: el correo de
// aprobación los marca y administración decide la tarifa al aprobar
// (`cambio_modelo_pedido`, por serial SALIENTE). Clave = serial_norm del saliente.
function cambiosPedidos(g) {
  if (g?.tipo !== "reemplazo") return [];
  const pool = require("../domain/equiposPool");
  const out = [];
  for (const it of (g.items || [])) {
    const saliente = String(it?.serial_saliente || "").trim();
    const pedidoId = it?.modelo_solicitado_id || null;
    const pedido = String(it?.modelo_solicitado || "").trim();
    if (!saliente || (!pedidoId && !pedido) || (!it.modelo_id && !it.modelo)) continue;
    if (pool.mismoModelo({ modelo_id: pedidoId, modelo_label: pedido }, it.modelo_id || null, it.modelo || "")) continue;
    out.push({
      clave: pool.normSerial(saliente), saliente,
      de: String(it.modelo || "").trim(), de_id: it.modelo_id || null,
      a: pedido, a_id: pedidoId, contrato_doc_id: it.contrato_doc_id || null,
    });
  }
  return out;
}

// Al asignar bodega: un cambio sin decidir cuyo modelo es JUSTO el que
// administración ya aprobó al aprobar el reemplazo (cambio_modelo_pedido) no
// vuelve a preguntarse — hereda esa decisión. Devuelve el parche de
// `cambio_modelo` (vacío si no hay nada que heredar). Puro.
function decisionesHeredadas(g) {
  const pool = require("../domain/equiposPool");
  const pedidas = g?.cambio_modelo_pedido || {};
  const patch = {};
  for (const c of estadoCambiosModelo(g).sinDecidir) {
    const p = c.saliente ? pedidas[pool.normSerial(c.saliente)] : null;
    if (!p || p.estado !== "aprobado") continue;
    if (!pool.mismoModelo({ modelo_id: c.a_id, modelo_label: c.a }, p.a_id || null, p.a || "")) continue;
    patch[c.clave] = {
      estado: "aprobado", serial: c.serial, saliente: c.saliente,
      de: c.de, de_id: c.de_id, a: c.a, a_id: c.a_id, origen: c.origen,
      tarifa: p.tarifa || null, nota: p.nota || null,
      contrato_doc_id: c.contrato_doc_id,
      decidido_por_email: p.decidido_por_email || null,
      decidido_por_uid: p.decidido_por_uid || null,
      decidido_at: p.decidido_at || null,
      decidido_en: "aprobacion",
    };
  }
  return patch;
}

// ENTRADA / SALIDA en los correos de un reemplazo (2026-12-03, pedido de
// Brenda). Los correos decían "Sale" por el radio que deja de estar en el
// contrato y "Entra" por el que lo sustituye — el punto de vista del papel.
// Recepción, Taller y Bodega lo dicen al revés, desde el mostrador: ENTRADA es
// el radio que recibimos del cliente (el que llega con la orden de ENTRADA) y
// SALIDA el que sale de Bodega hacia el cliente. Con dos vocabularios
// cruzados, el mismo correo se podía leer como el cambio contrario. Manda el
// del mostrador, y cada columna lleva su aclaración para que no dependa de
// saberlo. Una sola fuente: no escribir "Sale"/"Entra" a mano en un correo.
const COL_ENTRADA = "Entrada (lo devuelve el cliente)";
const COL_SALIDA = "Salida (se le entrega)";

// Texto de la decisión para correos e historial.
function tarifaDecididaTxt(d) {
  if (!d || d.estado === "pendiente") return "tarifa POR DECIDIR (administración)";
  if (d.estado === "rechazado") return "rechazado por administración";
  if (d.estado !== "aprobado") return "sin decidir";
  return d.tarifa === "se_ajusta"
    ? "la tarifa SE AJUSTA (con una gestión de Ajuste de tarifa aparte)"
    : "la tarifa se mantiene";
}

// Reparte los cambios según lo que administración ya decidió. Una decisión
// vale para ESE serial con ESE modelo: si bodega cambia el radio, se decide
// de nuevo.
function estadoCambiosModelo(g) {
  const dec = g?.cambio_modelo || {};
  const r = { sinDecidir: [], rechazados: [], aprobados: [] };
  for (const c of cambiosDeModelo(g)) {
    const d = dec[c.clave];
    if (d && d.a_id === c.a_id && d.estado === "aprobado") r.aprobados.push(c);
    else if (d && d.a_id === c.a_id && d.estado === "rechazado") r.rechazados.push(c);
    else r.sinDecidir.push(c);
  }
  return r;
}

// ¿Hay un cambio de modelo esperando a administración? (para no confundir su
// salida de pendiente_aprobacion con la aprobación inicial del reemplazo).
function cambioModeloEnEspera(g) {
  return Object.values(g?.cambio_modelo || {}).some((d) => d && d.estado === "pendiente");
}

// El radio YA SALIÓ con otro modelo (bodega cierra con una orden existente,
// 2026-12-28): no hay nada que frenar, pero la tarifa la sigue decidiendo
// administración. Hereda lo ya aprobado y dice qué queda por decidir. Un
// rechazo anterior se vuelve a preguntar: el radio está con el cliente. Puro.
function cambiosModeloYaSalidos(g) {
  const heredadas = decisionesHeredadas(g);
  const e = estadoCambiosModelo({ ...g, cambio_modelo: { ...(g?.cambio_modelo || {}), ...heredadas } });
  return { heredadas, pendientes: [...e.sinDecidir, ...e.rechazados] };
}

// Tarifa que el cliente paga hoy por cada modelo en el contrato del saliente
// (línea equipos[] del contrato). null = no hay contrato en el sistema o el
// contrato no tiene ese modelo: se dice así, no se inventa un precio.
async function tarifasContrato(contratoDocId, ...modeloIds) {
  const out = {};
  if (!contratoDocId) return out;
  try {
    const s = await db.collection("contratos").doc(contratoDocId).get();
    const eq = (s.exists && Array.isArray(s.data().equipos)) ? s.data().equipos : [];
    for (const id of modeloIds) {
      const l = eq.find((e) => e && e.modelo_id === id && Number(e.precio) > 0);
      out[id] = l ? Number(l.precio) : null;
    }
  } catch (e) { logger.warn("[gestiones] tarifas del contrato ilegibles", { contratoDocId, error: e.message }); }
  return out;
}

/**
 * Crea la(s) orden(es) de PROGRAMACIÓN de una gestión con seriales asignados.
 * Reemplazo: UNA orden por contrato afectado (los ítems pueden cruzar
 * contratos y la orden lleva el vínculo de facturación del suyo); cada equipo
 * indica el serial saliente cuya configuración se toma de referencia.
 * Demo: una sola orden sin contrato (motivo_no_aplica: 'demo').
 * Devuelve la lista de ids creadas.
 */
async function crearOrdenesProgramacion(gid, g) {
  const ordenes = [];
  const grupos = [];

  // Vendedor de la orden (2026-09-07): la OS nacía con vendedor_asignado
  // vacío, así que el rol vendedor no la veía en su lista (query por
  // vendedor_asignado), "Mis órdenes" no la marcaba y el correo de orden
  // completada no lo copiaba. El equivalente de "quien elaboró el contrato"
  // en una gestión es quien la abrió en el Centro (responsable_uid); la ficha
  // del cliente es el respaldo.
  let vendedorUid = g.responsable_uid || "";
  if (!vendedorUid && g.cliente_id) {
    try {
      const cli = await db.collection("clientes").doc(g.cliente_id).get();
      vendedorUid = (cli.exists && cli.data().vendedor_asignado) || "";
    } catch (e) { logger.warn("[gestiones] vendedor de la ficha ilegible", { gid, error: e.message }); }
  }
  const esPapel = g.tipo === "aumento" && g.aumento?.contrato_papel === true && !g.aumento?.contrato_doc_id;
  if (g.tipo === "reemplazo") {
    const porContrato = new Map();
    for (const it of (g.items || [])) {
      const k = it.contrato_doc_id || "__sin__";
      if (!porContrato.has(k)) porContrato.set(k, []);
      porContrato.get(k).push(it);
    }
    for (const [cid, items] of porContrato) grupos.push({ contratoDocId: cid === "__sin__" ? null : cid, items });
  } else if (g.tipo === "aumento") {
    // Aumento por enmienda firmada: todas las unidades van al contrato destino
    // del anexo; la vigencia del tramo la estampa onOrdenWriteGestion al entregar.
    grupos.push({
      contratoDocId: g.aumento?.contrato_doc_id || null,
      contratoIdForzado: g.aumento?.contrato_id || null,
      items: (g.aumento?.seriales_asignados || []).map(s => ({ ...s, esLinea: true })),
    });
  } else {
    grupos.push({ contratoDocId: null, items: (g.demo?.seriales_asignados || []).map(s => ({ ...s, esDemo: true })) });
  }

  for (const grupo of grupos) {
    const contratoId = grupo.contratoIdForzado || grupo.items.find(i => i.contrato_id)?.contrato_id || null;
    const equipos = grupo.items.map(it => {
      const serial = String((it.esDemo || it.esLinea) ? it.serial : it.serial_nuevo || "").trim();
      return {
        id: crypto.randomUUID(),
        modelo_id: ((it.esDemo || it.esLinea) ? it.modelo_id : modeloEntrante(it).modelo_id) || null,
        modelo: String((it.esDemo || it.esLinea) ? it.modelo : modeloEntrante(it).modelo).trim(),
        serial,
        numero_de_serie: serial,
        observaciones: it.esDemo
          ? `Programación para DEMO (gestión ${gid}).`
          : it.esLinea
            ? `Programación de AUMENTO (enmienda ${gid}) — equipo nuevo del contrato ${contratoId || "—"} con vigencia propia.`
            : `REEMPLAZA al serial ${it.serial_saliente || "—"}: copiar su configuración, colocar su ID y confirmar. Motivo: ${it.motivo_detalle || it.motivo_codigo || "reemplazo"}.`,
        eliminado: false,
      };
    }).filter(e => e.serial);
    if (!equipos.length) continue;

    const data = {
      cliente_id: g.cliente_id || "",
      cliente_nombre: g.cliente_nombre || "",
      vendedor_asignado: vendedorUid,
      tipo_de_servicio: "PROGRAMACIÓN",
      estado_reparacion: "POR ASIGNAR",
      fecha_creacion: admin.firestore.FieldValue.serverTimestamp(),
      observaciones: g.tipo === "reemplazo"
        ? `Orden creada automáticamente por la gestión ${gid} (reemplazo): programar ${equipos.length} equipo(s). Cada equipo indica el serial que sustituye — la programación toma como referencia la configuración del radio reemplazado.`
        : g.tipo === "aumento"
          ? `Orden creada automáticamente por la enmienda de aumento ${gid}: programar ${equipos.length} equipo(s) nuevos del contrato ${contratoId || "—"} (vigencia propia del tramo).`
          : `Orden creada automáticamente por la gestión ${gid} (demo): programar ${equipos.length} equipo(s) para demostración.`,
      equipos,
      // Sin contrato interno (demo, adenda a contrato en papel, reemplazo de
      // un equipo en custodia): el amarre operativo es la gestión. El número
      // de papel se conserva en contrato_id (acuse de la tablet, recordatorio)
      // y el motivo es legible en la lista de órdenes (2026-09-07).
      contrato: grupo.contratoDocId
        ? { aplica: true, contrato_doc_id: grupo.contratoDocId, contrato_id: contratoId, motivo_no_aplica: null }
        : {
            aplica: false, contrato_doc_id: null,
            contrato_id: esPapel ? (contratoId || null) : null,
            motivo_no_aplica: g.tipo === "demo"
              ? `Demo ${gid} — sin contrato por diseño`
              : esPapel
                ? `Contrato de papel (fuera del sistema)${contratoId ? ` — ${contratoId}` : ""}`
                : `Gestión ${gid} — equipo sin contrato interno`,
          },
      gestion: { id: gid, tipo: g.tipo },
      creado_por_uid: "system",
      creado_por_email: null,
      eliminado: false,
      os_logs: [{ action: "CREAR", by: "system:gestiones" }],
    };

    let ordenId = null;
    const { fechaBase, siguiente } = await _siguienteOrdenId();
    for (let i = 0; i < 5 && !ordenId; i++) {
      const candidato = `${fechaBase}${String(siguiente + i).padStart(2, "0")}`;
      try {
        await db.collection("ordenes_de_servicio").doc(candidato).create(data);
        ordenId = candidato;
      } catch (e) {
        if (e.code !== 6 && !/already exists/i.test(e.message || "")) throw e;
      }
    }
    if (ordenId) {
      ordenes.push(ordenId);
      logger.info("[gestiones] OS de programación creada", { gid, ordenId, equipos: equipos.length });
    } else {
      logger.error("[gestiones] no se pudo reservar número para la OS de programación", { gid });
    }
  }
  return ordenes;
}

// ── Reemplazo que entra en la orden de ORIGEN (Brenda, 2026-11-20) ──────────
// El taller revisa los radios de un contrato que aún NO se ha entregado, uno
// falla y propone el reemplazo. Hasta hoy el entrante nacía en una OS aparte:
// para UNA entrega bajo UN contrato, recepción armaba dos órdenes, dos notas
// y el cliente firmaba dos veces (MENZIES: 4 radios en la 2026111701 y 1 en
// la 2026112001); además quitaba a mano el radio dañado de la primera.
//
// Ahora, si la propuesta nació en una PROGRAMACIÓN que sigue viva, el entrante
// ocupa el lugar del saliente EN ESA orden: hereda sus accesorios y su
// descripción, y si la orden ya estaba completada vuelve al técnico (hay un
// radio sin programar; el QC caduca solo porque cambiaron los equipos). La
// gestión queda apuntando a esa orden y se cierra cuando se entregue
// (`reemplazos_absorbidos` → onOrdenWriteGestion).
//
// Lo que NO cambia: el reemplazo de un radio que ya está con el cliente (lo
// pide el vendedor) y el que nace en una reparación — esos siguen con su OS.
const ACCESORIOS_EQUIPO = ["bateria", "clip", "cargador", "fuente", "antena", "cubrepolvo"];
const ORDEN_ORIGEN_VIVA = new Set(["POR ASIGNAR", "RECIBIDO EN MOSTRADOR", "ASIGNADO", "COMPLETADO (EN OFICINA)"]);
const _up = (s) => String(s || "").normalize("NFD").replace(/\p{M}/gu, "").toUpperCase().trim();
const _serialEq = (e) => String((e && (e.numero_de_serie || e.serial)) || "").trim();

/**
 * PURA. Decide si el entrante de la gestión entra en la orden de origen y
 * cómo queda la orden. Devuelve null cuando no aplica (y la gestión sigue el
 * camino de siempre: su propia OS).
 * @returns {null|{equipos:Array, regresa:boolean, saliente:string, entrante:string, salienteEnOrden:boolean}}
 */
function planAbsorcionEnOrigen(orden, g, gid, { nuevoId } = {}) {
  if (!orden || !g || g.tipo !== "reemplazo" || g.origen?.tipo !== "taller") return null;
  const items = g.items || [];
  if (items.length !== 1) return null;
  const it = items[0];
  const entrante = String(it.serial_nuevo || "").trim();
  const saliente = String(it.serial_saliente || g.origen?.serial || "").trim();
  if (!entrante || !saliente) return null;
  if (orden.eliminado === true) return null;
  if (!_up(orden.tipo_de_servicio).startsWith("PROGRAMA")) return null;
  if (!ORDEN_ORIGEN_VIVA.has(_up(orden.estado_reparacion || "POR ASIGNAR"))) return null;
  if (!g.cliente_id || orden.cliente_id !== g.cliente_id) return null;
  // El saliente es de OTRO contrato que el de la orden: no es "el mismo
  // trámite"; se queda con su OS.
  const cOrden = orden.contrato?.aplica ? (orden.contrato.contrato_doc_id || null) : null;
  if (it.contrato_doc_id && cOrden && it.contrato_doc_id !== cOrden) return null;

  const norm = (x) => _up(x).replace(/[^A-Z0-9]/g, "");
  const equipos = Array.isArray(orden.equipos) ? orden.equipos.map((e) => ({ ...e })) : [];
  // Idempotencia: si el entrante ya está en la orden, no se agrega otra vez.
  if (equipos.some((e) => e && !e.eliminado && norm(_serialEq(e)) === norm(entrante))) return null;
  const viejo = equipos.find((e) => e && !e.eliminado
    && ((g.origen?.equipo_id && e.id === g.origen.equipo_id) || norm(_serialEq(e)) === norm(saliente))) || null;
  // El de referencia para heredar accesorios y descripción: la fila viva, o
  // la que recepción ya quitó a mano.
  const ref = viejo || equipos.find((e) => e && norm(_serialEq(e)) === norm(saliente)) || {};
  const mod = modeloEntrante(it);
  const obsVieja = String(ref.observaciones || "").trim();
  const nuevo = {
    id: nuevoId || crypto.randomUUID(),
    modelo_id: mod.modelo_id || null,
    modelo: String(mod.modelo || "").trim(),
    serial: entrante,
    numero_de_serie: entrante,
    observaciones: `REEMPLAZA al serial ${saliente} (${gid}): copiar su configuración, colocar su ID y confirmar.${obsVieja ? ` · ${obsVieja}` : ""}`,
    eliminado: false,
    reemplaza_a: saliente,
    reemplazo_gestion: gid,
  };
  for (const k of ACCESORIOS_EQUIPO) if (typeof ref[k] === "boolean") nuevo[k] = ref[k];
  if (viejo) {
    viejo.eliminado = true;
    viejo.reemplazado_por = entrante;
    viejo.reemplazo_gestion = gid;
    // En el lugar del saliente, para que la orden se lea en el mismo orden.
    equipos.splice(equipos.indexOf(viejo) + 1, 0, nuevo);
  } else {
    equipos.push(nuevo);
  }
  return {
    equipos, saliente, entrante, salienteEnOrden: !!viejo,
    regresa: _up(orden.estado_reparacion) === "COMPLETADO (EN OFICINA)",
  };
}

/**
 * Mete el entrante en la orden de origen (ver planAbsorcionEnOrigen). Devuelve
 * { orden_id, saliente, entrante, regresa } o null si no aplica — nunca lanza:
 * ante cualquier duda la gestión crea su OS como siempre.
 */
async function absorberEnOrdenOrigen(gid, g) {
  const oid = String(g?.origen?.orden_id || "").trim();
  if (!oid || g.tipo !== "reemplazo" || g.origen?.tipo !== "taller") return null;
  const pool = require("../domain/equiposPool");
  const oRef = db.collection("ordenes_de_servicio").doc(oid);
  let plan = null;
  try {
    const ahora = admin.firestore.Timestamp.now();
    plan = await db.runTransaction(async (tx) => {
      const s = await tx.get(oRef);
      if (!s.exists) return null;
      const p = planAbsorcionEnOrigen(s.data(), g, gid);
      if (!p) return null;
      tx.set(oRef, {
        equipos: p.equipos,
        reemplazos_absorbidos: { [gid]: { saliente: p.saliente, entrante: p.entrante, at: ahora } },
        ...(p.regresa ? {
          estado_reparacion: "ASIGNADO",
          reabierta_por_reemplazo: { gestion_id: gid, saliente: p.saliente, entrante: p.entrante, at: ahora },
        } : {}),
        os_logs: admin.firestore.FieldValue.arrayUnion({
          action: "REEMPLAZO_EN_ORDEN", by: "system:gestiones", at: ahora,
          nota: `${p.entrante} entra en lugar de ${p.saliente} (${gid})${p.regresa ? " — vuelve al técnico" : ""}`,
        }),
      }, { merge: true });
      return p;
    });
  } catch (e) {
    logger.warn("[gestiones] el reemplazo no pudo entrar en la orden de origen; sigue con su propia OS", { gid, oid, message: e.message });
    return null;
  }
  if (!plan) return null;

  // El radio que falló sale de la orden Y del contrato: va a revisión, nunca
  // a bodega (es el que salió por daño). Cubre las dos carreras con el trigger
  // del pool: si este llega primero lo encuentra en_taller; si el trigger ya
  // lo devolvió "a de donde salió", lo encuentra asignado al contrato.
  try {
    const it = (g.items || [])[0] || {};
    await pool.transicionar(plan.saliente, it.modelo_id || null, it.modelo || "", {
      aEstado: pool.ESTADOS.DEVUELTO,
      soloDesde: [pool.ESTADOS.EN_TALLER, pool.ESTADOS.ASIGNADO],
      condicion: (d) => (d.estado === pool.ESTADOS.EN_TALLER && d.orden_actual_id === oid)
        || (d.estado === pool.ESTADOS.ASIGNADO && !d.orden_actual_id
            && (!it.contrato_doc_id || d.asignacion?.contrato_doc_id === it.contrato_doc_id)),
      tipo: "reemplazo",
      refMov: { tipo: "gestion", id: gid, label: gid },
      notas: `Sustituido por ${plan.entrante} antes de la entrega (orden ${oid}): sale de la orden y queda por revisar`,
      extra: { orden_actual_id: null, asignacion: null },
    });
  } catch (e) {
    logger.warn("[gestiones] saliente no pasó a revisión al entrar el reemplazo en la orden", { gid, oid, message: e.message });
  }
  logger.info("[gestiones] reemplazo incorporado a la orden de origen", { gid, oid, entrante: plan.entrante, saliente: plan.saliente, regresa: plan.regresa });
  return { orden_id: oid, saliente: plan.saliente, entrante: plan.entrante, regresa: plan.regresa };
}

// ── El saliente que se quedó en la orden de taller (Brenda, 2026-11-26) ────
// Cuando el taller propone el reemplazo de un radio que entró a REPARACIÓN,
// el radio malo ya está en la casa: la gestión no abre devolución y deja "su
// disposición en la orden de taller que lo trajo". Pero esa orden no tenía
// cómo terminar: se quedaba en COMPLETADO con el botón "Entregar" (Asamblea
// Nacional 2026111104, SEPROSA 2026112002 y 5 más), y entregarla habría
// mandado al cliente, en inventario, el radio que ya le cambiamos.
//
// Ahora, al ENTREGARSE el reemplazo:
//   · la fila del saliente sale de la orden (eliminado + reemplazado_por), igual
//     que en la absorción — no cuenta para entregar ni para la firma;
//   · el radio pasa a revisión (devuelto_revision): el taller lo repara o lo
//     descarta desde ahí, sin tener la orden del cliente abierta por eso;
//   · si en la orden ya no queda nada por entregarle al cliente, la orden se
//     cierra sola: CERRADA (REEMPLAZADO). Si quedan otros radios, sigue abierta
//     solo por ellos.
const CERRADA_REEMPLAZO = "CERRADA (REEMPLAZADO)";
const _normS = (x) => _up(x).replace(/[^A-Z0-9]/g, "");

/**
 * PURA. Qué le pasa a la orden de origen cuando se entrega el reemplazo.
 * Devuelve null si no aplica (la orden no existe, ya cerró, es de otro
 * cliente, es la misma orden de la entrega o no es de taller).
 * @returns {null|{equipos:Array, salientes:string[], entrantes:string[], cierra:boolean, pendientes:string[]}}
 */
function planSalienteEnOrdenOrigen(orden, g, gid, { ordenEntregaId = null } = {}) {
  if (!orden || !g || g.tipo !== "reemplazo" || g.origen?.tipo !== "taller") return null;
  if (g.ordenes?.en_orden_origen) return null;
  if (orden.eliminado === true) return null;
  if (!/PROGRAMA|REPARA/.test(_up(orden.tipo_de_servicio))) return null;
  if (!ORDEN_ORIGEN_VIVA.has(_up(orden.estado_reparacion || "POR ASIGNAR"))) return null;
  if (!g.cliente_id || orden.cliente_id !== g.cliente_id) return null;
  if (ordenEntregaId && String(ordenEntregaId) === String(g.origen?.orden_id || "")) return null;

  const items = (g.items || []).filter((it) => it && it.saliente_en_casa
    && String(it.serial_saliente || "").trim() && String(it.serial_nuevo || "").trim());
  if (!items.length) return null;

  const equipos = Array.isArray(orden.equipos) ? orden.equipos.map((e) => ({ ...e })) : [];
  const salientes = [];
  const entrantes = [];
  for (const it of items) {
    const sal = _normS(it.serial_saliente);
    const fila = equipos.find((e) => e && !e.eliminado
      && ((items.length === 1 && g.origen?.equipo_id && e.id === g.origen.equipo_id) || _normS(_serialEq(e)) === sal));
    if (!fila) continue;
    fila.eliminado = true;
    fila.reemplazado_por = String(it.serial_nuevo).trim();
    fila.reemplazo_gestion = gid;
    salientes.push(String(it.serial_saliente).trim());
    entrantes.push(String(it.serial_nuevo).trim());
  }

  // Lo que todavía hay que entregarle al cliente: filas vivas que no sean un
  // descarte que se queda en Cecomunica ni algo que ya salió en una tanda.
  const descarte = require("../domain/descarteEntrega");
  const seQuedan = descarte.serialesQueSeQuedan(orden);
  const enTandas = new Set();
  for (const t of (Array.isArray(orden.entrega?.tandas) ? orden.entrega.tandas : [])) {
    for (const u of (Array.isArray(t?.equipos) ? t.equipos : [])) enTandas.add(_normS(u?.serial));
  }
  const pendientes = equipos
    .filter((e) => e && !e.eliminado)
    .map((e) => _serialEq(e) || "(sin serial)")
    .filter((s) => !seQuedan.has(_normS(s)) && !enTandas.has(_normS(s)));

  // Nada que marcar y algo pendiente → no hay nada que hacer aquí.
  if (!salientes.length && pendientes.length) return null;
  // Nada que marcar y nada pendiente: solo se cierra si la fila del saliente
  // ya no está viva (recepción la quitó a mano) — es la misma situación.
  if (!salientes.length) {
    const algunaDeEsta = equipos.some((e) => e && items.some((it) => _normS(_serialEq(e)) === _normS(it.serial_saliente)));
    if (!algunaDeEsta) return null;
  }
  return { equipos, salientes, entrantes, cierra: pendientes.length === 0, pendientes };
}

/**
 * Aplica planSalienteEnOrdenOrigen: saca al saliente de la orden de taller, lo
 * manda a revisión y cierra la orden si ya no queda nada por entregar. Nunca
 * lanza; devuelve { orden_id, salientes, cierra } o null.
 */
async function cerrarSalienteEnOrdenOrigen(gid, g, { ordenEntregaId = null, por = "system:gestiones" } = {}) {
  const oid = String(g?.origen?.orden_id || "").trim();
  if (!oid || g.tipo !== "reemplazo" || g.origen?.tipo !== "taller") return null;
  const pool = require("../domain/equiposPool");
  const oRef = db.collection("ordenes_de_servicio").doc(oid);
  try {
    const s0 = await oRef.get();
    if (!s0.exists) return null;
    const p0 = planSalienteEnOrdenOrigen(s0.data(), g, gid, { ordenEntregaId });
    if (!p0) return null;

    // El radio primero, la orden después: así, cuando el trigger del pool vea
    // la fila quitada, el radio ya no está "en taller con esta orden" y no lo
    // devuelve "a de donde salió" (que sería el cliente).
    for (const sal of p0.salientes) {
      const it = (g.items || []).find((x) => _normS(x.serial_saliente) === _normS(sal)) || {};
      try {
        await pool.transicionar(sal, it.modelo_id || null, it.modelo || "", {
          aEstado: pool.ESTADOS.DEVUELTO,
          soloDesde: [pool.ESTADOS.EN_TALLER],
          condicion: (d) => !d.orden_actual_id || d.orden_actual_id === oid,
          tipo: "reemplazo",
          refMov: { tipo: "gestion", id: gid, label: gid },
          notas: `Sustituido por ${it.serial_nuevo || "—"} (entregado${ordenEntregaId ? ` con la orden ${ordenEntregaId}` : ""}): sale de la orden ${oid} y queda por revisar en Cecomunica`,
          extra: { orden_actual_id: null, asignacion: null },
        });
      } catch (e) {
        logger.warn("[gestiones] el saliente no pasó a revisión al entregarse el reemplazo", { gid, oid, saliente: sal, message: e.message });
      }
    }

    const ahora = admin.firestore.Timestamp.now();
    const res = await db.runTransaction(async (tx) => {
      const s = await tx.get(oRef);
      if (!s.exists) return null;
      const p = planSalienteEnOrdenOrigen(s.data(), g, gid, { ordenEntregaId });
      if (!p) return null;
      const nota = p.salientes.length
        ? `${p.salientes.join(", ")} reemplazado(s) por ${p.entrantes.join(", ")} (${gid}${ordenEntregaId ? `, entregado con la orden ${ordenEntregaId}` : ""}): no se entrega${p.cierra ? " — orden cerrada" : ""}`
        : `Reemplazo ${gid} entregado${ordenEntregaId ? ` con la orden ${ordenEntregaId}` : ""}: no queda nada por entregar — orden cerrada`;
      tx.set(oRef, {
        equipos: p.equipos,
        reemplazos_entregados: { [gid]: {
          salientes: p.salientes, entrantes: p.entrantes,
          orden_entrega_id: ordenEntregaId || null, at: ahora,
        } },
        ...(p.cierra ? {
          estado_reparacion: CERRADA_REEMPLAZO,
          cerrada_reemplazo: { gestion_id: gid, orden_entrega_id: ordenEntregaId || null, at: ahora, por },
          fecha_cierre: ahora,
        } : {}),
        fecha_modificacion: ahora,
        os_logs: admin.firestore.FieldValue.arrayUnion({
          action: p.cierra ? "CERRADA_REEMPLAZO" : "SALIENTE_REEMPLAZADO", by: por, at: ahora, nota,
        }),
      }, { merge: true });
      return { orden_id: oid, salientes: p.salientes, cierra: p.cierra };
    });
    if (res) {
      await registrarEvento(gid, "entrega", res.cierra
        ? `La orden de taller ${oid} se cerró (CERRADA (REEMPLAZADO)): el cliente ya tiene el reemplazo y no le queda nada por retirar.${res.salientes.length ? ` ${res.salientes.join(", ")} queda(n) por revisar en Cecomunica.` : ""}`
        : `${res.salientes.join(", ")} salió/salieron de la orden de taller ${oid} y queda(n) por revisar en Cecomunica; la orden sigue abierta por los otros radios del cliente.`);
      logger.info("[gestiones] saliente retirado de la orden de taller", { gid, ...res });
    }
    return res;
  } catch (e) {
    logger.warn("[gestiones] no se pudo cerrar el saliente en la orden de taller", { gid, oid, message: e.message });
    return null;
  }
}

/**
 * Limpieza al ANULAR una gestión (pedido 2026-08-27, caso P223344): revierte
 * los efectos que la gestión dejó regados — sin tocar lo que ya ocurrió en el
 * mundo físico (entregas y check-ins se revisan a mano, no se des-hacen).
 *   · Orden de DEVOLUCIÓN sin ningún check-in → eliminada (soft-delete).
 *   · OS de PROGRAMACIÓN aún abiertas (POR ASIGNAR/RECIBIDO/ASIGNADO) → ídem.
 *   · Salientes: se les quita pendiente_devolucion (con movimiento en kardex).
 *   · Entrantes asignados por la gestión y aún en asignado_contrato → vuelven
 *     a bodega (liberación); si tenían reemplaza_a de esta gestión, se borra.
 *   · Baja: se recalculan los derivados de los contratos afectados (la lib ya
 *     excluye gestiones anuladas). Aumento derivado sin entregar: se retiran
 *     las líneas/cargos de la enmienda.
 * Devuelve la lista de acciones (queda en la bitácora del expediente).
 */
async function limpiarAnulacion(gid, g) {
  const pool = require("../domain/equiposPool");
  const acciones = [];
  const ABIERTOS = ["POR ASIGNAR", "RECIBIDO EN MOSTRADOR", "ASIGNADO"];

  // 0) ENLACE DE FIRMA vivo: lo primero, porque es lo único que está FUERA
  //    de la empresa. Una gestión anulada con el enlace en la calle se podía
  //    firmar igual: el cliente recibía la constancia de un anexo que ya no
  //    existe. La página también lo retira al anular (respuesta inmediata);
  //    esto cubre cualquier otra vía y es idempotente — solo toca la
  //    solicitud si sigue 'pendiente'.
  if (g.firma_solicitud_id && g.firma_solicitud_estado === "pendiente") {
    try {
      const fRef = db.collection("firma_solicitudes").doc(g.firma_solicitud_id);
      const fSnap = await fRef.get();
      if (fSnap.exists && fSnap.data().estado === "pendiente") {
        await fRef.update({ estado: "cancelado" });
        // El expediente queda diciendo lo mismo que la solicitud. Esta
        // escritura re-dispara onGestionWrite, que sale de una porque el
        // estado sigue siendo 'anulada' (mismo before y after).
        await db.collection("gestiones").doc(gid).update({ firma_solicitud_estado: "cancelado" });
        acciones.push("enlace de firma retirado (el cliente verá “enlace no válido”)");
      }
    } catch (e) { logger.warn("[gestiones] retiro del enlace de firma falló", { gid, message: e.message }); }
  }

  // 1) Orden de DEVOLUCIÓN
  const devId = g.ordenes?.devolucion_id;
  if (devId) {
    try {
      const ref = db.collection("ordenes_de_servicio").doc(devId);
      const s = await ref.get();
      const o = s.exists ? s.data() : null;
      if (o && !o.eliminado) {
        const resueltos = (o.devolucion?.esperados || []).filter(e => e.resolucion).length;
        if (resueltos === 0 && (o.estado_reparacion || "") !== "CERRADA (DEVOLUCION)") {
          await ref.update({
            eliminado: true,
            eliminado_motivo: `Gestión ${gid} anulada`,
            os_logs: admin.firestore.FieldValue.arrayUnion({ action: "ELIMINAR", by: "system:gestiones", motivo: `Gestión ${gid} anulada`, at_iso: new Date().toISOString() }),
          });
          acciones.push(`devolución ${devId} eliminada`);
        } else {
          acciones.push(`devolución ${devId} tiene check-ins — revisar a mano`);
        }
      }
    } catch (e) { logger.warn("[gestiones] limpieza devolución falló", { gid, devId, message: e.message }); }
  }

  // 2) OS de PROGRAMACIÓN abiertas
  const progIds = g.ordenes?.programacion_ids || (g.ordenes?.programacion_id ? [g.ordenes.programacion_id] : []);
  for (const pid of progIds) {
    try {
      const ref = db.collection("ordenes_de_servicio").doc(pid);
      const s = await ref.get();
      const o = s.exists ? s.data() : null;
      // Reemplazo que entró en la orden de ORIGEN (2026-11-20): esa orden es
      // la del contrato del cliente, no una OS de esta gestión — anular el
      // reemplazo no puede llevársela. Se deja dicho qué radio revisar.
      // Aumento con radios ya vendidos (2026-12-03): la OS es la de la VENTA,
      // que el cliente compró aparte. Anular el anexo no deshace la venta.
      if (o && !o.eliminado && (g.aumento?.via_venta?.ordenes || []).includes(pid)) {
        acciones.push(`la orden ${pid} es la de la venta de los radios — no se elimina`);
        continue;
      }
      if (o && !o.eliminado && (g.ordenes?.en_orden_origen === true || o.reemplazos_absorbidos?.[gid])) {
        const ab = o.reemplazos_absorbidos?.[gid] || {};
        if (ab.via === "bodega") {
          acciones.push(`la orden ${pid} ya existía (bodega cerró el reemplazo con ella: el radio ${ab.entrante || "—"} salió por ahí) — no se elimina`);
          continue;
        }
        acciones.push(`la orden ${pid} es la del contrato (el radio ${ab.entrante || "de reemplazo"} entró en ella en lugar del ${ab.saliente || "saliente"}) — no se elimina; retirar ese radio a mano si ya no procede`);
        continue;
      }
      if (o && !o.eliminado) {
        if (ABIERTOS.includes((o.estado_reparacion || "").toUpperCase())) {
          await ref.update({
            eliminado: true,
            eliminado_motivo: `Gestión ${gid} anulada`,
            os_logs: admin.firestore.FieldValue.arrayUnion({ action: "ELIMINAR", by: "system:gestiones", motivo: `Gestión ${gid} anulada`, at_iso: new Date().toISOString() }),
          });
          acciones.push(`OS ${pid} eliminada`);
        } else {
          acciones.push(`OS ${pid} ya trabajada (${o.estado_reparacion}) — revisar a mano`);
        }
      }
    } catch (e) { logger.warn("[gestiones] limpieza OS falló", { gid, pid, message: e.message }); }
  }

  const movAnulacion = (notas) => ({
    at: admin.firestore.FieldValue.serverTimestamp(),
    por: "system", por_email: null,
    tipo: "gestion_anulada", de_estado: null, a_estado: null,
    ref: { tipo: "gestion", id: gid, label: gid },
    notas,
  });

  // 3) Salientes: quitar pendiente_devolucion
  for (const it of (g.items || [])) {
    const serial = String(it.serial_saliente || it.serial || "").trim();
    if (!serial) continue;
    try {
      const r = await pool.resolver(serial, it.modelo_id || null, it.modelo || "");
      if (r.data?.pendiente_devolucion) {
        await r.ref.set({
          pendiente_devolucion: admin.firestore.FieldValue.delete(),
          updated_at: admin.firestore.FieldValue.serverTimestamp(),
        }, { merge: true });
        await r.ref.collection("movimientos").add(movAnulacion(`Gestión ${gid} anulada — ya no está pendiente de devolución`));
        acciones.push(`${serial}: pendiente_devolucion retirado`);
      }
    } catch (e) { logger.warn("[gestiones] limpieza saliente falló", { gid, serial, message: e.message }); }
  }

  // 4) Entrantes asignados por la gestión
  const entrantes = [
    ...(g.items || []).map(it => ({ serial: it.serial_nuevo, ...modeloEntrante(it), saliente: it.serial_saliente })),
    ...((g.demo?.seriales_asignados || [])),
    ...((g.aumento?.seriales_asignados || [])),
  ].filter(u => String(u.serial || "").trim());
  for (const u of entrantes) {
    try {
      const r = await pool.resolver(u.serial, u.modelo_id || null, u.modelo || "");
      if (!r.data) continue;
      if (u.saliente && r.data.reemplaza_a === pool.normSerial(u.saliente)) {
        await r.ref.set({ reemplaza_a: admin.firestore.FieldValue.delete(), updated_at: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
      }
      if (r.data.asignacion?.gestion_doc_id === gid && r.data.estado === pool.ESTADOS.ASIGNADO) {
        const t = await pool.transicionar(u.serial, u.modelo_id || null, u.modelo || "", {
          aEstado: pool.ESTADOS.EN_BODEGA,
          soloDesde: [pool.ESTADOS.ASIGNADO],
          tipo: "liberacion",
          refMov: { tipo: "gestion", id: gid, label: gid },
          notas: `Gestión ${gid} anulada — vuelve a bodega`,
          extra: { asignacion: null },
        });
        if (t === "transicion") acciones.push(`${u.serial}: liberado a bodega`);
      } else if (r.data.asignacion?.gestion_doc_id === gid && r.data.estado === pool.ESTADOS.EN_CLIENTE) {
        acciones.push(`${u.serial}: YA ENTREGADO — recuperar a mano`);
      }
    } catch (e) { logger.warn("[gestiones] limpieza entrante falló", { gid, serial: u.serial, message: e.message }); }
  }

  // 5) Baja: recalcular derivados (la lib excluye gestiones anuladas)
  if (g.tipo === "baja" && Array.isArray(g.contratos_afectados)) {
    const { derivarBajaContrato } = require("./bajas");
    for (const cid of g.contratos_afectados) {
      await derivarBajaContrato(cid);
    }
    if (g.contratos_afectados.length) acciones.push(`derivados de baja recalculados en ${g.contratos_afectados.length} contrato(s)`);
  }

  // 6) Aumento derivado y sin entregar: retirar líneas/cargos de la enmienda.
  //    El anexo de REGULARIZACIÓN es la excepción a "vigente = intocable": sus
  //    líneas nacen vigentes pero sus equipos no salieron de bodega, así que
  //    la anulación sí puede revertirlo completo (des-amarre + sobrantes de
  //    vuelta a la conciliación).
  if (g.tipo === "aumento" && g.cierre?.derivacion && g.aumento?.contrato_doc_id) {
    const esReg = g.aumento?.es_regularizacion === true;
    try {
      const cRef = db.collection("contratos").doc(g.aumento.contrato_doc_id);
      let revertido = false;
      await db.runTransaction(async (tx) => {
        const s = await tx.get(cRef);
        if (!s.exists) return;
        const c = s.data();
        const propias = (c.equipos || []).filter(l => l.enmienda_id === gid);
        if (!esReg && propias.some(l => l.vigencia?.estado === "vigente")) {
          acciones.push("líneas del aumento YA ENTREGADAS — revisar el contrato a mano");
          return;
        }
        const patch = {
          equipos: (c.equipos || []).filter(l => l.enmienda_id !== gid),
          ...(Array.isArray(c.cargos) ? { cargos: c.cargos.filter(x => x.enmienda_id !== gid) } : {}),
          enmiendas_aumento: admin.firestore.FieldValue.arrayRemove(gid),
        };
        if (esReg && c.regularizacion?.ultima_por === `anexo:${gid}`) {
          // Los seriales vuelven a la lista de sobrantes (sin_linea) para que
          // el trámite/bandeja los sigan reclamando.
          const r = c.regularizacion || {};
          const devueltos = (g.aumento.regulariza_seriales || []).map(x => String(x.serial || "")).filter(Boolean);
          const sl = [...new Set([...(r.sin_linea_seriales || []), ...devueltos])];
          patch.regularizacion = {
            ...r,
            amarradas: Math.max(0, Number(r.amarradas || 0) - devueltos.length),
            sin_linea: sl.length, sin_linea_seriales: sl,
            ultima_por: `anulacion:${gid}`,
          };
        }
        tx.set(cRef, patch, { merge: true });
        revertido = true;
        if (propias.length) acciones.push(`${propias.length} línea(s) del aumento retiradas del contrato`);
      });
      if (esReg && revertido) {
        let sueltos = 0;
        for (const sr of (g.aumento.regulariza_seriales || [])) {
          if (!sr.pool_doc_id) continue;
          try {
            const pSnap = await db.collection("equipos_pool").doc(sr.pool_doc_id).get();
            // Solo se des-amarra lo que ESTE anexo amarró (gestion_doc_id).
            if (pSnap.exists && pSnap.data().asignacion?.gestion_doc_id === gid) {
              await pSnap.ref.update({
                "asignacion.contrato_doc_id": null,
                "asignacion.contrato_id": "",
                "asignacion.gestion_doc_id": admin.firestore.FieldValue.delete(),
              });
              sueltos++;
            }
          } catch (e) { logger.warn("[gestiones] des-amarre de regularización falló", { gid, serial: sr.serial, message: e.message }); }
        }
        if (sueltos) acciones.push(`${sueltos} equipo(s) des-amarrados — vuelven como sobrantes de la conciliación`);
      }
    } catch (e) { logger.warn("[gestiones] limpieza aumento falló", { gid, message: e.message }); }
  }

  await registrarEvento(gid, "anulacion_limpieza", acciones.length ? acciones.join(" · ") : "Sin efectos que revertir.");
  logger.info("[gestiones] anulación limpiada", { gid, acciones: acciones.length });
  return acciones;
}

// ── Aviso unificado a RECEPCIÓN (buzón "activaciones") ──────────────────────
// Decisión Alberto 2026-09-02: cada vez que algo se vuelve COMERCIALMENTE
// EFECTIVO — contrato/renovación activo, tramo de aumento entregado, ajuste o
// regularización firmados, baja aprobada, terminación completada — recepción
// recibe EL MISMO correo de acción: QuickBooks (manual, aún sin integración),
// POC y taller. CC: el vendedor del cliente. Cuando QBO se integre, estos
// cinco puntos son el enchufe de la automatización.
// 2026-09-04 (bandeja "Facturación pendiente"): el pie ya no lista acciones —
// dice dónde se marcan. "Pasar a taller" salió: la OS llega a taller sola.
const CHECKLIST_FACTURACION = `
  <p style="margin:14px 0 0;font:13px/1.6 Arial,sans-serif;color:#40525f;border-top:1px solid #e5e7eb;padding-top:10px;">
    Marca <b>QuickBooks</b> y <b>POC</b> como hechos en la bandeja <b>Facturación pendiente</b> (Finanzas).
    Si este aviso no aplica, descártalo ahí con el motivo.</p>`;

// `aviso` (opcional): datos estructurados para crear el renglón en
// facturacion_avisos ANTES de encolar el correo — el correo puede fallar y el
// aviso existe igual. Ver lib/facturacionAvisos.js. Si viene, el CTA del
// correo apunta a la fila de la bandeja (el contrato/expediente se abren desde
// ahí) y el aviso queda enlazado al doc de mail_queue.
// `pie` (opcional): reemplaza el pie de acción. Un contrato activo que ESPERA
// la entrega no tiene nada que marcar todavía (la bandeja ni lo permite), y
// "Marca QuickBooks y POC" se leía como "factura ya" (Brenda, 2026-10-06).
async function avisoFacturacion({ subject, titulo, cuerpo, cliente_id, cliente_nombre = "",
  responsable_uid = null, responsable_email = null, ctaUrl, ctaLabel, meta, aviso = null,
  pie = null, preheader = null }) {
  let avisoId = null;
  try {
    const cc = await vendedorEmailDeCliente(cliente_id);
    if (aviso) {
      try {
        const FA = require("./facturacionAvisos");
        const r = await FA.crearAviso({ ...aviso, cliente_id, cliente_nombre, vendedor_email: cc || null,
          source: meta?.source || meta?.paso || null });
        avisoId = r.id;
      } catch (e0) { logger.error("[gestiones] facturacion_avisos no creado", { message: e0.message, subject }); }
    }
    const { activacionesEmailTo } = require("./mailRecipients");
    const to = await activacionesEmailTo();
    const mailId = await encolarCorreo({
      to, cc: cc || null, subject,
      preheader: preheader || "Acción de facturación / servicio",
      bodyContent: `<h2 style="margin:0 0 12px;font:700 22px Arial,sans-serif;color:#0B2A47;">${titulo}</h2>${cuerpo}${pie ?? CHECKLIST_FACTURACION}`,
      ctaUrl: avisoId ? `${APP_BASE_URL}/facturacion/bandeja.html?aviso=${encodeURIComponent(avisoId)}` : ctaUrl,
      ctaLabel: avisoId ? "Abrir en Facturación pendiente" : ctaLabel,
      meta: { ...(meta || {}), ...(avisoId ? { aviso_id: avisoId } : {}) },
    });
    if (avisoId && mailId) {
      try { await require("./facturacionAvisos").vincularCorreo(avisoId, mailId); }
      catch (e1) { logger.warn("[gestiones] aviso sin enlace al correo", { avisoId, message: e1.message }); }
    }

    // Ficha SIN vendedor asignado (2026-09-02, decisión Alberto tras el caso
    // FANLYC): el aviso salió sin CC al vendedor — se alerta a RECEPCIÓN
    // (cecrecep) con copia al ELABORADOR para que la ficha se corrija.
    if (!cc && cliente_id) {
      try {
        const { recepcionEmails } = require("./mailRecipients");
        const recep = await recepcionEmails();
        const toAlerta = (recep && recep.length) ? recep.join(",") : "cecrecep@cecomunica.com";
        let elaborador = responsable_email || null;
        if (!elaborador && responsable_uid) {
          const u = await db.collection("usuarios").doc(responsable_uid).get().catch(() => null);
          elaborador = u?.exists ? (u.data().email || null) : null;
        }
        if (elaborador && (!isEmail(elaborador) || String(elaborador).endsWith("@sin.email.cecomunica.com"))) elaborador = null;
        await encolarCorreo({
          to: toAlerta, cc: elaborador,
          subject: `Cuenta sin vendedor asignado: ${cliente_nombre || cliente_id}`,
          preheader: "El aviso de facturación salió sin copia al vendedor",
          bodyContent: `
            <h2 style="margin:0 0 12px;font:700 22px Arial,sans-serif;color:#92400e;">Ficha sin vendedor asignado</h2>
            <p style="margin:0 0 12px;font:14px/1.5 Arial,sans-serif;">
              El aviso «${escapeHtml(subject)}» salió <b>sin copia al vendedor</b> porque la ficha de
              <b>${escapeHtml(cliente_nombre || cliente_id)}</b> no tiene <b>vendedor asignado</b>.
              Asignen el vendedor en la ficha del cliente para que los próximos avisos lo copien solos.</p>`,
          ctaUrl: `${APP_BASE_URL}/clientes/centro.html?id=${encodeURIComponent(cliente_id)}`,
          ctaLabel: "Abrir la ficha del cliente",
          meta: { ...(meta || {}), paso: "alerta_sin_vendedor" },
        });
      } catch (e2) { logger.warn("[gestiones] alerta sin-vendedor no encolada", { message: e2.message }); }
    }
  } catch (e) { logger.warn("[gestiones] avisoFacturacion no encolado", { message: e.message, subject }); }
}

// Tipo de contrato legible a partir del prefijo del número. Los contratos del
// Centro nacen SERV (servicio: alquiler o propio se decide POR LÍNEA, ver la
// fila Modalidad); ALQ/PROP son los históricos, donde el prefijo sí decía la
// modalidad. Mismos códigos que lib/vigencia.js; null si no se reconoce.
const TIPO_POR_PREFIJO = {
  SERV: "Servicio (la modalidad va por línea)", ALQ: "Alquiler (histórico)",
  PROP: "Equipos propios del cliente (histórico)",
  TEMP: "Temporal (evento)", REEMP: "Reemplazo", DEMO: "Demo",
};
function tipoContratoDeNumero(numero) {
  const m = /^([A-Z]+)/.exec(String(numero || "").trim().toUpperCase());
  return (m && TIPO_POR_PREFIJO[m[1]]) || null;
}

// Cuadro "Trámite" del correo de OS de programación (pedido de Brenda,
// recepción, 2026-09-08): ella llena el archivo de activaciones a partir de
// ese correo y necesita saber, sin abrir nada, QUÉ trámite es (adición,
// reemplazo, demo), a qué contrato pertenece y de qué tipo (alquiler, propio,
// papel). Montos NO: van en el aviso de facturación a activaciones
// (need-to-know). Devuelve { titulo, filas, html }.
function tramiteResumen(gid, g = {}) {
  const a = g.aumento || {};
  const filas = [];
  let titulo = "";
  if (g.tipo === "aumento") {
    const esPapel = a.contrato_papel === true && !a.contrato_doc_id;
    const tipo = tipoContratoDeNumero(a.contrato_id);
    titulo = esPapel
      ? "ADICIÓN DE EQUIPOS — adenda a contrato en papel"
      : "ADICIÓN DE EQUIPOS — anexo a contrato vigente";
    filas.push(["Contrato", esPapel
      ? `${a.contrato_id || "—"} (contrato en papel, fuera del sistema)`
      : `${a.contrato_id || "—"}${tipo ? ` — ${tipo}` : ""}`]);
    const lineas = a.lineas || [];
    const cnt = (f) => lineas.filter(f).reduce((s, l) => s + Number(l.cantidad || 0), 0);
    const nProp = cnt(l => l.modalidad === "propio");
    const nAlq = cnt(l => l.modalidad !== "propio");
    const nTotal = nProp + nAlq || (a.seriales_asignados || []).length;
    const modalidad = nProp && nAlq
      ? `${nAlq} en alquiler + ${nProp} propio(s) del cliente`
      : nProp ? `${nProp} equipo(s) propio(s) del cliente (servicio)`
        : `${nTotal} equipo(s) nuevo(s) en alquiler`;
    filas.push(["Modalidad", modalidad]);
    if (Number(a.duracion_meses) > 0) filas.push(["Vigencia del tramo", `${Number(a.duracion_meses)} meses desde la entrega`]);
  } else if (g.tipo === "reemplazo") {
    // Cambio de MODELO (Brenda, 2026-11-27): "reemplazo" a secas dice que la
    // facturación no cambia, y con otro modelo eso no es verdad por defecto.
    // El título lo dice y cada cambio va en su fila con la tarifa decidida
    // (sin montos: need-to-know).
    const cambios = cambiosDeModelo(g);
    const dec = g.cambio_modelo || {};
    if (cambios.length) {
      const ds = cambios.map(c => dec[c.clave]);
      const ajusta = ds.some(d => d?.estado === "aprobado" && d.tarifa === "se_ajusta");
      const todas = ds.every(d => d?.estado === "aprobado");
      titulo = "REEMPLAZO CON CAMBIO DE MODELO — "
        + (ajusta ? "la tarifa SE AJUSTA (gestión aparte)" : todas ? "mismo contrato, la tarifa se mantiene" : "tarifa POR DECIDIR");
    } else {
      titulo = "REEMPLAZO DE EQUIPOS — mismo modelo; el contrato y la facturación no cambian";
    }
    const contratos = [...new Set((g.items || []).map(it => it.contrato_id).filter(Boolean))];
    filas.push(["Contrato(s)", contratos.length
      ? contratos.map(c => `${c}${tipoContratoDeNumero(c) ? ` — ${tipoContratoDeNumero(c)}` : ""}`).join(", ")
      : "sin contrato interno (equipo en custodia)"]);
    filas.push(["Equipos", `${(g.items || []).length} radio(s) sustituido(s) — cada uno indica el serial que devuelve el cliente`]);
    for (const c of cambios) {
      filas.push(["Cambio de modelo", `el cliente devuelve ${c.saliente || "—"} (${c.de || "—"}) → recibe ${c.serial} (${c.a || "—"})`
        + `${c.origen === "vendedor" ? " — pedido por el vendedor" : " — puesto por bodega"} · ${tarifaDecididaTxt(dec[c.clave])}`]);
    }
  } else {
    titulo = "DEMO — sin contrato ni facturación";
    filas.push(["Contrato", "no aplica (demostración)"]);
    if (g.demo?.fecha_devolucion_estimada) filas.push(["Devolución estimada", String(g.demo.fecha_devolucion_estimada)]);
  }
  // Estampa de deuda de la cuenta (PLAN_REGULARIZACION_CUENTAS §4.4, F1):
  // cuando la gestión nazca con `cuenta_regularizacion`, el cuadro lo dice
  // aquí mismo — una sola voz, sin párrafo aparte. Hasta F1 el campo no
  // existe y la fila no sale.
  const cr = g.cuenta_regularizacion;
  if (cr && cr.nivel && cr.nivel !== "al_dia") {
    const nivel = { leve: "detalle por regularizar", por_regularizar: "POR REGULARIZAR", critica: "SIN REGULARIZAR (crítica)" }[cr.nivel] || cr.nivel;
    filas.push(["Cuenta", `${nivel}${Number(cr.puntos) > 0 ? ` · ${Number(cr.puntos)} punto(s)` : ""}${Number(cr.puntual_n) > 0 ? ` · gestión puntual #${Number(cr.puntual_n)}` : ""}`]);
  }
  filas.push(["Gestión", `${gid} · <a href="${urlGestion(g, gid)}" style="color:#0091D7;">ver el expediente</a>`]);
  // Un cambio de modelo va en ámbar: es lo que recepción tiene que notar.
  const alerta = titulo.startsWith("REEMPLAZO CON CAMBIO DE MODELO");
  const html = `
    <div style="margin:0 0 14px;padding:12px 14px;border:2px solid ${alerta ? "#d97706" : "#2563eb"};border-radius:10px;background:${alerta ? "#fffbeb" : "#eff6ff"};">
      <div style="font:700 15px Arial,sans-serif;color:${alerta ? "#78350f" : "#1e3a8a"};margin:0 0 6px;">Trámite: ${escapeHtml(titulo)}</div>
      <table role="presentation" style="font:13px/1.5 Arial,sans-serif;color:#1f2937;border-collapse:collapse;">
        ${filas.map(([k, v]) => `<tr><td style="padding:2px 10px 2px 0;white-space:nowrap;"><b>${escapeHtml(k)}</b></td><td style="padding:2px 0;">${k === "Gestión" ? v : escapeHtml(v)}</td></tr>`).join("")}
      </table>
    </div>`;
  return { titulo, filas, html };
}

// Detalle completo de un anexo/aumento (líneas con modalidad, cargos con sus
// seriales, tarifas renegociadas, total) — compartido por los correos de
// aprobación, cierre y los avisos de facturación.
function detalleAumentoHtml(a = {}) {
  let html = "";
  if ((a.lineas || []).length) {
    html += tablaHtml(["Cant.", "Equipo", "Precio/mes"], a.lineas.map(l => [
      String(Number(l.cantidad || 0)),
      escapeHtml(l.modelo || "—") + (l.modalidad === "propio" ? " — equipo del cliente" : ""),
      `$${Number(l.precio || 0).toFixed(2)}`,
    ]));
  }
  if ((a.cargos || []).length) {
    html += tablaHtml(["Cant.", "Cargo / servicio", "Tipo", "Monto", "Equipos"], a.cargos.map(cg => [
      String(Number(cg.cantidad || 1)),
      escapeHtml(cg.concepto || "—"),
      cg.recurrente ? "Mensual" : "Único",
      `$${Number(cg.monto || 0).toFixed(2)}`,
      (cg.seriales || []).length ? `<code>${cg.seriales.map(escapeHtml).join(", ")}</code>` : "—",
    ]));
  }
  if ((a.ajustes_precio || []).length) {
    html += `<p style="margin:12px 0 4px;font:14px Arial,sans-serif;"><b>Tarifas renegociadas:</b></p>`
      + tablaHtml(["Línea", "Cant.", "Antes", "Ahora"], a.ajustes_precio.map(x => [
          escapeHtml(x.modelo || "—"), String(Number(x.cantidad || 0)),
          `$${Number(x.precio_anterior || 0).toFixed(2)}`, `<b>$${Number(x.precio_nuevo || 0).toFixed(2)}</b>`,
        ]));
  }
  const t = a.totales || {};
  if (t.total_mensual != null) {
    html += `<p style="margin:8px 0 0;font:14px Arial,sans-serif;">Total mensual del anexo:
      <b>$${Number(t.total_mensual || 0).toFixed(2)}</b>${Number(t.cargos_uni || 0) > 0
        ? ` · Primer pago: <b>$${Number(t.primer_pago || 0).toFixed(2)}</b>` : ""}</p>`;
  }
  return html || `<p style="font:13px Arial,sans-serif;color:#666;">(sin detalle registrado)</p>`;
}

// Candado del anexo de REGULARIZACIÓN (verificación 2026-09-08): cierra sin
// bodega, OS ni entrega, así que NO puede llevar radios nuevos — la suma de
// cantidades de las líneas tiene que ser exactamente el número de seriales
// que el cliente ya tiene. El wizard lo exige al guardar; esto es el piso
// server-side para documentos armados fuera del wizard o editados a mano.
function regularizacionConsistente(aumento) {
  const a = aumento || {};
  if (a.es_regularizacion !== true) return { ok: true, aplica: false, total: 0, seriales: 0 };
  const total = (a.lineas || []).reduce((s, l) => s + (Number(l && l.cantidad) || 0), 0);
  const seriales = (Array.isArray(a.regulariza_seriales) ? a.regulariza_seriales : [])
    .filter(s => s && String(s.serial || "").trim()).length;
  if (!seriales) return { ok: false, aplica: true, total, seriales, motivo: "sin seriales declarados" };
  if (total !== seriales) return { ok: false, aplica: true, total, seriales, motivo: `las líneas suman ${total} equipo(s) y los seriales regularizados son ${seriales}` };
  return { ok: true, aplica: true, total, seriales };
}

// Cómo quedó autorizada una gestión: la regla vive en
// domain/gestionAutorizacion.js, compartida byte a byte con el navegador —
// el texto sale del expediente y nunca del camino que tomó el código.
const autorizacionTexto = (g) => require("../domain/gestionAutorizacion").texto(g);

// ── Salientes de reemplazo de un contrato ────────────────────────────────
// Los seriales que una gestión de reemplazo declaró como SUSTITUIDOS en este
// contrato. Cuando uno de ellos vuelve no es una devolución: el cliente se
// quedó con el entrante y el contrato sigue vivo. Lo pregunta el cierre de la
// ENTRADA (triggers/ordenes/onOrdenWritePool.js) antes de marcar el contrato
// "por cancelar" — caso ALQ20260902-01 / SilverKing, 2026-09-17.
//
// Se leen TODAS las gestiones de reemplazo del contrato, incluso las cerradas:
// el radio saliente puede volver semanas después del cierre del trámite y
// sigue siendo un sustituido. Las anuladas no cuentan — ahí el cambio no pasó.
// Devuelve null si la lectura falla: quien pregunta decide en la duda (marca).
async function salientesDeReemplazo(contratoDocId) {
  if (!contratoDocId) return [];
  try {
    const snap = await db.collection("gestiones")
      .where("contratos_afectados", "array-contains", contratoDocId).get();
    const out = [];
    for (const d of snap.docs) {
      const g = d.data();
      if (g.tipo !== "reemplazo" || g.deleted === true || g.estado === "anulada") continue;
      for (const it of (g.items || [])) {
        const s = String(it.serial_saliente || "").trim();
        if (s) out.push(s);
      }
    }
    return out;
  } catch (e) {
    logger.warn("[gestiones] No se pudieron leer los reemplazos del contrato",
      { contrato: contratoDocId, message: e.message });
    return null;
  }
}

module.exports = {
  regularizacionConsistente,
  limpiarAnulacion,
  avisoFacturacion, detalleAumentoHtml, tramiteResumen, tipoContratoDeNumero, autorizacionTexto,
  TIPO_LABEL, escapeHtml, isEmail, urlGestion, urlBodegaGestion, tablaHtml,
  destinatariosRecepcionVendedor, vendedorEmailDeCliente, adminEmails, aprobadoresEmails, aprobacionesTo, encolarCorreo,
  configEmailTo,
  registrarEvento, crearOrdenesProgramacion, siguienteOrdenId: _siguienteOrdenId,
  planAbsorcionEnOrigen, absorberEnOrdenOrigen,
  planSalienteEnOrdenOrigen, cerrarSalienteEnOrdenOrigen, CERRADA_REEMPLAZO,
  modeloEntrante, completarModeloEntrante,
  cambiosDeModelo, estadoCambiosModelo, cambioModeloEnEspera, cambiosModeloYaSalidos, tarifasContrato,
  modeloSaliente, cambiosPedidos, decisionesHeredadas, tarifaDecididaTxt, COL_ENTRADA, COL_SALIDA,
  bodegaEmailTo,
  salientesDeReemplazo,
};

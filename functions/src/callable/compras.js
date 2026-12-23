const { onCall, HttpsError } = require("firebase-functions/v2/https");
const logger = require("firebase-functions/logger");
const { FieldValue, Timestamp } = require("firebase-admin/firestore");
const { db } = require("../lib/admin");
const { escapeHtml } = require("../domain/emailRenderer");
const { APP_BASE_URL } = require("../lib/inventario");
const { bodegaEmailTo } = require("../lib/mailRecipients");
const C = require("../domain/compras");

/**
 * compras — todo lo que le pasa a una orden de compra al proveedor.
 *
 * El navegador no escribe en compras ni en compras_recepcion
 * (firestore.rules): cada paso entra por aquí, con su consecutivo, su correo
 * a quien le toca y el espejo SIN precios que ve bodega.
 *
 *   { accion: "guardar",  id?, datos }                 → { id, numero }
 *       crea (20261013-01: la fecha de Panamá y el consecutivo del día) o
 *       corrige un borrador. Si el proveedor usa el formulario de Hytera, sus
 *       datos fijos (razón social, banco, lugar de firma…) se copian aquí del
 *       maestro: lo que mande la pantalla en esos campos no cuenta.
 *   { accion: "enviar",   ids }                        a aprobación
 *   { accion: "aprobar",  ids }                        quien aprueba (según el monto)
 *   { accion: "devolver", ids, motivo }                quien aprueba → borrador
 *   { accion: "enviada",  id, numero_proveedor?, entrega_estimada? }
 *       ya se le mandó al proveedor: bodega la empieza a esperar
 *   { accion: "recibir",  id, recepcion }              bodega anota lo que llegó
 *   { accion: "cerrar",   id, motivo }                 lo que falta ya no llega
 *   { accion: "adjuntar", id, adjuntos }               la orden firmada, la factura…
 *   { accion: "anular",   id, motivo? }
 *
 * Quién aprueba está en empresa/compras (lo fija administración). Qué puede
 * hacer cada quien lo decide domain/compras.js (acciones): la misma función
 * que usa la pantalla.
 *
 * Precios: solo administración y contabilidad. Bodega (rol inventario) solo
 * entra a "recibir", y lo que lee es compras_recepcion/{id}, sin precios.
 *
 * El pago no vive aquí: la solicitud de pago de una o varias órdenes la crea
 * la callable solicitudesPago (origen "compras"), que es la que lleva la
 * cadena de revisión, aprobación y Vo.Bo.
 */

const COL = "compras";
const col = () => db.collection(COL);
const espejo = (id) => db.collection("compras_recepcion").doc(id);
const idOk = (x) => typeof x === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(x);
const texto = (s, max) => String(s == null ? "" : s).trim().replace(/\s+/g, " ").slice(0, max);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Los adjuntos se suben a la carpeta de cada quien (storage.rules).
function adjuntosOk(lista, uid) {
  return (Array.isArray(lista) ? lista : []).every((a) => a && typeof a.path === "string"
    && (uid ? a.path.startsWith(`compras_adjuntos/${uid}/`) : a.path.startsWith("compras_adjuntos/")));
}

async function emailsDe(uids) {
  const unicos = [...new Set(uids.filter(Boolean))];
  if (!unicos.length) return [];
  const snaps = await db.getAll(...unicos.map((u) => db.collection("usuarios").doc(String(u))));
  return snaps.filter((s) => s.exists && s.data().activo !== false && s.data().email)
    .map((s) => String(s.data().email).trim().toLowerCase());
}

async function emailsDeRol(rol) {
  const s = await db.collection("usuarios").where("rol", "==", rol).get();
  return s.docs.map((d) => d.data()).filter((u) => u.activo !== false && EMAIL_RE.test(String(u.email || "").trim()))
    .map((u) => String(u.email).trim().toLowerCase());
}

// Un correo por paso, con todas las órdenes que se movieron juntas.
async function avisar(paso, ocs, ctx, to) {
  try {
    const av = C.aviso(paso, ocs, ctx);
    if (!av) return;
    const dest = [...new Set((to || []).map((e) => String(e || "").trim().toLowerCase()).filter((e) => EMAIL_RE.test(e)))];
    if (!dest.length) {
      logger.warn("[compras] aviso sin destinatarios", { paso, ids: ocs.map((o) => o.id) });
      return;
    }
    const td = "padding:5px 12px 5px 0;vertical-align:top;";
    const bodyContent = `
      <p style="margin:0 0 12px;font:14px/1.5 Arial,sans-serif;">${escapeHtml(av.intro)}</p>
      <table role="presentation" style="border-collapse:collapse;font:14px Arial,sans-serif;margin:0 0 4px;">
        ${av.filas.map(([n, que, dato]) => `<tr><td style="${td}color:#6b7280;white-space:nowrap;">${escapeHtml(n)}</td><td style="${td}">${escapeHtml(que)}</td><td style="${td}text-align:right;white-space:nowrap;"><b>${escapeHtml(dato)}</b></td></tr>`).join("")}
      </table>`;
    const url = `${APP_BASE_URL}${av.cta.path}`;
    await db.collection("mail_queue").add({
      to: dest[0],
      cc: dest.length > 1 ? dest.slice(1).join(",") : null,
      subject: av.asunto,
      preheader: av.intro,
      bodyContent,
      ctaUrl: url,
      ctaLabel: av.cta.label,
      text: [av.intro, "", ...av.filas.map((f) => f.join(" · ")), "", `${av.cta.label}: ${url}`].join("\n"),
      meta: {
        created_at: FieldValue.serverTimestamp(),
        source: "compras",
        aviso: paso,
        ids: ocs.map((o) => o.id).slice(0, C.MAX_LOTE),
      },
      status: "queued",
    });
  } catch (e) {
    // El paso ya quedó hecho: que falle el correo no lo deshace.
    logger.error("[compras] no se pudo avisar", { paso, message: e.message });
  }
}

const firmaDe = (yo, ahora) => ({ por_uid: yo.uid, por_nombre: yo.nombre, at: ahora });

// ── guardar: crear o corregir un borrador ────────────────────────────────
async function guardar(yo, d) {
  if (d.id != null && !idOk(d.id)) throw new HttpsError("invalid-argument", "Orden inválida.");
  const crudo = d.datos && typeof d.datos === "object" ? d.datos : {};
  const prov = idOk(crudo.proveedor_id) ? await db.collection("proveedores").doc(crudo.proveedor_id).get() : null;
  const completo = { ...crudo, ...C.fijosDe(prov && prov.exists ? prov.data() : {}) };
  const errores = C.validar(completo);
  if (errores.length) throw new HttpsError("invalid-argument", errores[0]);
  const datos = C.contenido(completo);
  if (!C.puedePreparar(yo.rol, datos.tipo)) {
    throw new HttpsError("permission-denied", "Las órdenes a proveedores internacionales las prepara administración.");
  }
  if (!adjuntosOk(datos.adjuntos)) throw new HttpsError("invalid-argument", "Uno de los adjuntos no es válido.");

  return db.runTransaction(async (tx) => {
    const ahora = Timestamp.now();
    const firma = firmaDe(yo, ahora);
    if (d.id) {
      const ref = col().doc(d.id);
      const s = await tx.get(ref);
      if (!s.exists) throw new HttpsError("not-found", "Esa orden ya no existe.");
      const oc = { id: s.id, ...s.data() };
      if (!C.acciones(oc, yo, {}).includes("editar")) {
        throw new HttpsError("failed-precondition", "Ya se envió a aprobación: no se puede cambiar. Si hay que corregirla, que la devuelvan.");
      }
      const numero = C.renumerar(oc.numero, datos.formato);
      tx.update(ref, { ...datos, numero, historial: FieldValue.arrayUnion({ ...firma, accion: "editada" }), updated_at: FieldValue.serverTimestamp() });
      return { id: ref.id, numero };
    }
    const hoy = C.fechaPanama(ahora.toMillis());
    const cRef = db.collection("contadores").doc(`compras_${hoy.replace(/-/g, "")}`);
    const c = await tx.get(cRef);
    const n = (c.exists ? Number(c.data().ultimo) || 0 : 0) + 1;
    const numero = C.numero(hoy, n, datos.formato);
    const ref = col().doc();
    tx.set(cRef, { ultimo: n, updated_at: FieldValue.serverTimestamp() }, { merge: true });
    tx.set(ref, {
      numero,
      fecha: hoy,
      estado: "borrador",
      ...datos,
      pagado: 0,
      // `saldada` la mantiene solicitudesPago al registrar cada pago: con ella
      // la lista encuentra las recibidas que todavía deben algo.
      saldada: false,
      pagos: [],
      recepciones: [],
      preparado: { ...firma, por_email: yo.email },
      historial: [{ ...firma, accion: "preparada" }],
      created_at: FieldValue.serverTimestamp(),
      updated_at: FieldValue.serverTimestamp(),
    });
    return { id: ref.id, numero };
  });
}

// ── enviar · aprobar · devolver: una o varias ────────────────────────────
async function mover(yo, accion, d, cfg) {
  const ids = Array.isArray(d.ids) ? [...new Set(d.ids.filter(idOk))] : [];
  if (!ids.length) throw new HttpsError("invalid-argument", "Elige al menos una orden.");
  if (ids.length > C.MAX_LOTE) throw new HttpsError("invalid-argument", `Máximo ${C.MAX_LOTE} órdenes a la vez.`);
  const motivo = texto(d.motivo, 300);
  if (accion === "devolver" && motivo.length < 3) throw new HttpsError("invalid-argument", "Escribe por qué la devuelves.");
  if (accion === "enviar" && !C.configLista(cfg)) {
    throw new HttpsError("failed-precondition", "Falta decir quién aprueba las órdenes de compra. Lo fija administración en Compras · Quién aprueba.");
  }

  const ocs = await db.runTransaction(async (tx) => {
    const snaps = await tx.getAll(...ids.map((id) => col().doc(id)));
    const lista = snaps.map((s) => (s.exists ? { id: s.id, ...s.data() } : null));
    if (lista.some((o) => !o)) throw new HttpsError("not-found", "Una de las órdenes ya no existe. Recarga la lista.");
    for (const oc of lista) {
      if (!C.acciones(oc, yo, cfg).includes(accion)) {
        throw new HttpsError("failed-precondition", `La orden ${oc.numero || ""} ya cambió de paso o no te toca a ti. Recarga la lista.`);
      }
    }
    const firma = firmaDe(yo, Timestamp.now());
    for (const oc of lista) {
      let cambio;
      let nota = "";
      if (accion === "enviar") {
        cambio = { estado: "aprobacion", envio: firma, devolucion: FieldValue.delete(), aprobacion: FieldValue.delete() };
      } else if (accion === "aprobar") {
        cambio = { estado: "aprobada", aprobacion: firma };
        nota = C.dinero(C.totalDe(oc), oc.moneda);
      } else {
        cambio = { estado: "borrador", devolucion: { ...firma, motivo }, aprobacion: FieldValue.delete() };
        nota = motivo;
      }
      const etiqueta = { enviar: "enviada a aprobación", aprobar: "aprobada", devolver: "devuelta" }[accion];
      tx.update(col().doc(oc.id), {
        ...cambio,
        historial: FieldValue.arrayUnion({ ...firma, accion: etiqueta, ...(nota ? { nota } : {}) }),
        updated_at: FieldValue.serverTimestamp(),
      });
    }
    return lista;
  });

  const ctx = { por: yo.nombre, motivo };
  if (accion === "enviar") {
    // A cada quien, las suyas: la que pasa del tope va a quien aprueba todo.
    const porAprobador = new Map();
    for (const oc of ocs) {
      for (const uid of C.quienesAprueban(oc, cfg)) {
        if (uid === yo.uid) continue; // la preparó quien la aprueba: no se escribe a sí mismo
        if (!porAprobador.has(uid)) porAprobador.set(uid, []);
        porAprobador.get(uid).push(oc);
      }
    }
    for (const [uid, lista] of porAprobador) await avisar("aprobacion", lista, ctx, await emailsDe([uid]));
  } else {
    const preparo = ocs.map((o) => o.preparado && o.preparado.por_uid).filter((u) => u && u !== yo.uid);
    if (preparo.length) await avisar(accion === "aprobar" ? "aprobada" : "devuelta", ocs, ctx, await emailsDe(preparo));
  }
  return { ids: ocs.map((o) => o.id), n: ocs.length };
}

// ── enviada: ya la tiene el proveedor ────────────────────────────────────
// Desde aquí bodega la ve (sin precios) en compras_recepcion/{id}.
async function enviada(yo, d, cfg) {
  if (!idOk(d.id)) throw new HttpsError("invalid-argument", "Orden inválida.");
  const numeroProveedor = texto(d.numero_proveedor, 40);
  const entrega = /^\d{4}-\d{2}-\d{2}$/.test(String(d.entrega_estimada || "")) ? String(d.entrega_estimada) : "";

  const oc = await db.runTransaction(async (tx) => {
    const ref = col().doc(d.id);
    const s = await tx.get(ref);
    if (!s.exists) throw new HttpsError("not-found", "Esa orden ya no existe.");
    const antes = { id: s.id, ...s.data() };
    if (!C.acciones(antes, yo, cfg).includes("enviada")) {
      throw new HttpsError("failed-precondition", `La orden ${antes.numero || ""} todavía no está aprobada, o ya se había enviado.`);
    }
    const firma = firmaDe(yo, Timestamp.now());
    const cambio = {
      estado: "enviada",
      enviada: firma,
      ...(numeroProveedor ? { numero_proveedor: numeroProveedor } : {}),
      ...(entrega ? { entrega_estimada: entrega } : {}),
    };
    tx.update(ref, { ...cambio, historial: FieldValue.arrayUnion({ ...firma, accion: "enviada al proveedor" }), updated_at: FieldValue.serverTimestamp() });
    const despues = { ...antes, ...cambio };
    tx.set(espejo(antes.id), { ...C.paraBodega(despues), created_at: FieldValue.serverTimestamp(), updated_at: FieldValue.serverTimestamp() });
    return despues;
  });

  const bodega = String(await bodegaEmailTo() || "").split(",");
  await avisar("por_recibir", [oc], { por: yo.nombre }, bodega);
  return { id: oc.id, numero: oc.numero };
}

// ── recibir: bodega anota lo que llegó ───────────────────────────────────
async function recibir(yo, d, cfg) {
  if (!idOk(d.id)) throw new HttpsError("invalid-argument", "Orden inválida.");
  const hoy = C.fechaPanama(Date.now());
  if (d.recepcion && String(d.recepcion.fecha || "") > hoy) throw new HttpsError("invalid-argument", "La fecha en que llegó no puede ser futura.");

  const res = await db.runTransaction(async (tx) => {
    const ref = col().doc(d.id);
    const s = await tx.get(ref);
    if (!s.exists) throw new HttpsError("not-found", "Esa orden ya no existe.");
    const antes = { id: s.id, ...s.data() };
    if (!C.acciones(antes, yo, cfg).includes("recibir")) {
      throw new HttpsError("failed-precondition", `La orden ${antes.numero || ""} ya no espera mercancía.`);
    }
    const errores = C.validarRecepcion(antes, d.recepcion);
    if (errores.length) throw new HttpsError("invalid-argument", errores[0]);
    const r = C.contenidoRecepcion(d.recepcion);
    if (!adjuntosOk(r.adjuntos, yo.uid)) throw new HttpsError("invalid-argument", "Uno de los adjuntos no es válido.");
    const firma = firmaDe(yo, Timestamp.now());
    const recepcion = { ...r, numero: `R${(antes.recepciones || []).length + 1}`, ...firma };
    const { lineas, estado } = C.aplicarRecepcion(antes, r);
    const unidades = r.lineas.reduce((a, x) => a + x.cantidad, 0);
    const nota = [`${recepcion.numero}: ${unidades} ${unidades === 1 ? "unidad" : "unidades"}`,
      r.factura ? `factura ${r.factura}` : "", r.diferencias.length ? `${r.diferencias.length} ${r.diferencias.length === 1 ? "diferencia" : "diferencias"}` : ""]
      .filter(Boolean).join(" · ");
    tx.update(ref, {
      lineas, estado,
      recepciones: FieldValue.arrayUnion(recepcion),
      historial: FieldValue.arrayUnion({ ...firma, accion: estado === "recibida" ? "recibida completa" : "recibida en parte", nota }),
      updated_at: FieldValue.serverTimestamp(),
    });
    const despues = { ...antes, lineas, estado, recepciones: [...(antes.recepciones || []), recepcion] };
    tx.set(espejo(antes.id), { ...C.paraBodega(despues), updated_at: FieldValue.serverTimestamp() }, { merge: true });
    return { oc: despues, recepcion };
  });

  const { oc, recepcion } = res;
  const to = [...await emailsDe([oc.preparado && oc.preparado.por_uid]), ...await emailsDeRol("contabilidad")];
  await avisar("recibida", [oc], { por: yo.nombre, recepcion }, to);
  return { id: oc.id, numero: oc.numero, recepcion: recepcion.numero, estado: oc.estado, diferencias: recepcion.diferencias.length };
}

// ── cerrar: lo que falta ya no va a llegar ───────────────────────────────
async function cerrar(yo, d, cfg) {
  if (!idOk(d.id)) throw new HttpsError("invalid-argument", "Orden inválida.");
  const motivo = texto(d.motivo, 300);
  if (motivo.length < 3) throw new HttpsError("invalid-argument", "Escribe por qué se cierra con mercancía pendiente.");
  return db.runTransaction(async (tx) => {
    const ref = col().doc(d.id);
    const s = await tx.get(ref);
    if (!s.exists) throw new HttpsError("not-found", "Esa orden ya no existe.");
    const oc = { id: s.id, ...s.data() };
    if (!C.acciones(oc, yo, cfg).includes("cerrar")) throw new HttpsError("failed-precondition", "Solo se cierra una orden que llegó en parte.");
    const firma = firmaDe(yo, Timestamp.now());
    tx.update(ref, {
      estado: "recibida",
      cierre: { ...firma, motivo },
      historial: FieldValue.arrayUnion({ ...firma, accion: "cerrada con faltante", nota: motivo }),
      updated_at: FieldValue.serverTimestamp(),
    });
    tx.set(espejo(oc.id), { estado: "recibida", cerrada_con_faltante: true, updated_at: FieldValue.serverTimestamp() }, { merge: true });
    return { id: oc.id, numero: oc.numero };
  });
}

// ── adjuntar: la orden firmada, la factura del proveedor… ────────────────
async function adjuntar(yo, d) {
  if (!idOk(d.id)) throw new HttpsError("invalid-argument", "Orden inválida.");
  const nuevos = (Array.isArray(d.adjuntos) ? d.adjuntos : []).filter((a) => a && typeof a.path === "string" && a.path)
    .map((a) => ({ path: String(a.path).slice(0, 300), tipo: texto(a.tipo, 60), nombre: texto(a.nombre, 80) }));
  if (!nuevos.length) throw new HttpsError("invalid-argument", "Elige el archivo.");
  if (!adjuntosOk(nuevos, yo.uid)) throw new HttpsError("invalid-argument", "El adjunto no es válido.");
  return db.runTransaction(async (tx) => {
    const ref = col().doc(d.id);
    const s = await tx.get(ref);
    if (!s.exists) throw new HttpsError("not-found", "Esa orden ya no existe.");
    const oc = s.data();
    if (oc.estado === "anulada") throw new HttpsError("failed-precondition", "La orden está anulada.");
    const todos = [...(oc.adjuntos || []), ...nuevos];
    if (todos.length > C.MAX_ADJUNTOS) throw new HttpsError("failed-precondition", `Máximo ${C.MAX_ADJUNTOS} adjuntos por orden.`);
    const firma = firmaDe(yo, Timestamp.now());
    tx.update(ref, {
      adjuntos: todos,
      historial: FieldValue.arrayUnion({ ...firma, accion: "adjunto", nota: nuevos.map((a) => a.nombre).filter(Boolean).join(", ") }),
      updated_at: FieldValue.serverTimestamp(),
    });
    return { id: s.id, numero: oc.numero, adjuntos: todos.length };
  });
}

// ── anular ───────────────────────────────────────────────────────────────
async function anular(yo, d, cfg) {
  if (!idOk(d.id)) throw new HttpsError("invalid-argument", "Orden inválida.");
  const motivo = texto(d.motivo, 300);
  return db.runTransaction(async (tx) => {
    const ref = col().doc(d.id);
    const s = await tx.get(ref);
    if (!s.exists) throw new HttpsError("not-found", "Esa orden ya no existe.");
    const oc = { id: s.id, ...s.data() };
    if (!C.acciones(oc, yo, cfg).includes("anular")) {
      throw new HttpsError("failed-precondition", "Esta orden ya no se puede anular: está en aprobación, o ya llegó mercancía o tiene pagos.");
    }
    if (oc.estado !== "borrador" && motivo.length < 3) throw new HttpsError("invalid-argument", "Escribe por qué se anula.");
    const firma = firmaDe(yo, Timestamp.now());
    tx.update(ref, {
      estado: "anulada",
      anulacion: { ...firma, motivo },
      historial: FieldValue.arrayUnion({ ...firma, accion: "anulada", ...(motivo ? { nota: motivo } : {}) }),
      updated_at: FieldValue.serverTimestamp(),
    });
    // Si bodega ya la estaba esperando, deja de verla.
    if (oc.estado === "enviada") tx.set(espejo(oc.id), { estado: "anulada", updated_at: FieldValue.serverTimestamp() }, { merge: true });
    return { id: oc.id, numero: oc.numero };
  });
}

module.exports = onCall(
  { region: "us-central1", memory: "256MiB", timeoutSeconds: 60 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "Inicia sesión.");
    const u = await db.collection("usuarios").doc(uid).get();
    const ud = u.exists ? u.data() : null;
    const d = request.data || {};
    const accion = String(d.accion || "");
    const permitidos = accion === "recibir" ? C.ROLES_RECIBEN : C.ROLES;
    if (!ud || ud.activo === false || !permitidos.includes(ud.rol)) {
      throw new HttpsError("permission-denied", accion === "recibir"
        ? "La mercancía la recibe bodega."
        : "Las órdenes de compra son de administración y contabilidad.");
    }
    const yo = { uid, rol: ud.rol, nombre: ud.nombre || ud.email || "", email: String(ud.email || "").trim().toLowerCase() };
    const cSnap = await db.collection("empresa").doc("compras").get();
    const cfg = C.config(cSnap.exists ? cSnap.data() : {});

    let res;
    if (accion === "guardar") res = await guardar(yo, d);
    else if (["enviar", "aprobar", "devolver"].includes(accion)) res = await mover(yo, accion, d, cfg);
    else if (accion === "enviada") res = await enviada(yo, d, cfg);
    else if (accion === "recibir") res = await recibir(yo, d, cfg);
    else if (accion === "cerrar") res = await cerrar(yo, d, cfg);
    else if (accion === "adjuntar") res = await adjuntar(yo, d);
    else if (accion === "anular") res = await anular(yo, d, cfg);
    else throw new HttpsError("invalid-argument", "Acción desconocida.");

    logger.info("[compras]", { uid, accion, ...res });
    return res;
  }
);

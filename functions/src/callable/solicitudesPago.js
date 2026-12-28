const { onCall, HttpsError } = require("firebase-functions/v2/https");
const logger = require("firebase-functions/logger");
const { randomInt } = require("node:crypto");
const { FieldValue, Timestamp } = require("firebase-admin/firestore");
const { db } = require("../lib/admin");
const { escapeHtml } = require("../domain/emailRenderer");
const { APP_BASE_URL } = require("../lib/inventario");
const S = require("../domain/solicitudesPago");
const Co = require("../domain/compras");

/**
 * solicitudesPago — todo lo que le pasa a una solicitud de pago.
 *
 * El navegador no escribe en solicitudes_pago (firestore.rules): cada paso
 * entra por aquí, porque casi siempre se mueven VARIAS a la vez (el lote) y
 * tienen que cambiar juntas, con su consecutivo y con UN solo correo a quien
 * le toca (Alberto, 2026-11-27: "contabilidad debe enviar las solicitudes en
 * baches y no una a una… y le debe llegar un email a quien tiene que
 * aprobarlo para que no se estanque").
 *
 *   { accion: "guardar",  id?, datos?, origen? }      → { id, numero }
 *       crea (SP-0001) o corrige un borrador. `origen` = { tipo, id } la saca
 *       de caja menuda: "caja_gasto" (reembolso por ACH ya con el visto bueno
 *       del jefe) o "caja_reposicion" (el cheque que repone el fondo).
 *       `origen` = { tipo: "compras", aplicacion: [{ id, monto, factura? }],
 *       mediante, monto?, concepto? } la saca de una o varias órdenes de
 *       compra del mismo proveedor: pago total o abono de cada una.
 *   { accion: "enviar",   ids, urgente? }             contabilidad → revisión
 *       (si la envía quien revisa, pasa directo a aprobación: saltaRevision)
 *   { accion: "revisar",  ids }                       quien revisa → aprobación
 *   { accion: "aprobar",  ids }                       quien aprueba → Vo.Bo. (papel) o pago
 *   { accion: "devolver", ids, motivo }               quien revisa o aprueba → borrador
 *   { accion: "vobo",     ids }                       contabilidad anota el Vo.Bo. en papel
 *   { accion: "pagar",    id, fecha, referencia, comprobante? }
 *   { accion: "anular",   id, motivo? }               solo un borrador
 *
 * Quién revisa y quién aprueba está en empresa/solicitudes_pago (lo fija
 * administración). Qué puede hacer cada quien lo decide
 * domain/solicitudesPago.js (acciones): la misma función que usa la pantalla.
 *
 * Solo administración y contabilidad (información financiera).
 */

const COL = "solicitudes_pago";
const col = () => db.collection(COL);
const idOk = (x) => typeof x === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(x);
const texto = (s, max) => String(s == null ? "" : s).trim().replace(/\s+/g, " ").slice(0, max);
// Cada firma lleva su código: 6 caracteres al azar que solo da el servidor
// (no se calculan a partir de nada). Sale en la hoja impresa y en el
// historial, para comparar el papel con el sistema (Alberto, 2026-12-10).
const codigo = () => Array.from({ length: 6 }, () => S.CODIGO_LETRAS[randomInt(S.CODIGO_LETRAS.length)]).join("");
const firmaDe = (yo, at) => ({ por_uid: yo.uid, por_nombre: yo.nombre, at, codigo: codigo() });

async function emailsDe(uids) {
  const unicos = [...new Set(uids.filter(Boolean))];
  if (!unicos.length) return [];
  const snaps = await db.getAll(...unicos.map((u) => db.collection("usuarios").doc(String(u))));
  return snaps.filter((s) => s.exists && s.data().activo !== false && s.data().email)
    .map((s) => String(s.data().email).trim().toLowerCase());
}

// A quién le toca lo aprobado: a quien lo preparó, y lo que preparó quien
// revisa, a contabilidad (S.sigueContabilidad). Sin nadie en contabilidad le
// llega a quien lo preparó: el aviso no se pierde.
async function sigueLoAprobado(sps, cfg) {
  const prepararon = (lista) => lista.map((s) => s.preparado && s.preparado.por_uid);
  const deConta = sps.filter((s) => S.sigueContabilidad(s, cfg));
  if (!deConta.length) return prepararon(sps);
  const snap = await db.collection("usuarios").where("rol", "==", "contabilidad").get();
  const conta = snap.docs.filter((x) => x.data().activo !== false && x.data().email).map((x) => x.id);
  return [...prepararon(sps.filter((s) => !deConta.includes(s))), ...(conta.length ? conta : prepararon(deConta))];
}

// UN correo por envío: el lote entero, con su total.
async function avisar(paso, sps, ctx, uids) {
  try {
    const av = S.aviso(paso, sps, ctx);
    if (!av) return;
    const to = [...new Set(await emailsDe(typeof uids === "function" ? await uids() : uids))];
    if (!to.length) {
      logger.warn("[solicitudesPago] aviso sin destinatarios", { paso, ids: sps.map((s) => s.id) });
      return;
    }
    const td = "padding:5px 12px 5px 0;vertical-align:top;";
    const bodyContent = `
      <p style="margin:0 0 12px;font:14px/1.5 Arial,sans-serif;">${escapeHtml(av.intro)}</p>
      <table role="presentation" style="border-collapse:collapse;font:14px Arial,sans-serif;margin:0 0 4px;">
        ${av.filas.map(([n, que, monto]) => `<tr><td style="${td}color:#6b7280;white-space:nowrap;">${escapeHtml(n)}</td><td style="${td}">${escapeHtml(que)}</td><td style="${td}text-align:right;white-space:nowrap;"><b>${escapeHtml(monto)}</b></td></tr>`).join("")}
        ${av.n > 1 ? `<tr><td style="${td}"></td><td style="${td}border-top:1px solid #d1d5db;"><b>Total</b></td><td style="${td}border-top:1px solid #d1d5db;text-align:right;white-space:nowrap;"><b>${escapeHtml(S.dinero(av.total))}</b></td></tr>` : ""}
      </table>`;
    const url = `${APP_BASE_URL}${av.cta.path}`;
    await db.collection("mail_queue").add({
      to: to[0],
      cc: to.length > 1 ? to.slice(1).join(",") : null,
      subject: av.asunto,
      preheader: av.intro,
      bodyContent,
      ctaUrl: url,
      ctaLabel: av.cta.label,
      text: [av.intro, "", ...av.filas.map((f) => f.join(" · ")), ...(av.n > 1 ? [`Total: ${S.dinero(av.total)}`] : []), "",
        `${av.cta.label}: ${url}`].join("\n"),
      meta: {
        created_at: FieldValue.serverTimestamp(),
        source: "solicitudes_pago",
        aviso: paso,
        ids: sps.map((s) => s.id).slice(0, S.MAX_LOTE),
      },
      status: "queued",
    });
  } catch (e) {
    // El paso ya quedó hecho: que falle el correo no lo deshace.
    logger.error("[solicitudesPago] no se pudo avisar", { paso, message: e.message });
  }
}

// ── guardar desde Compras: una solicitud para una o varias órdenes ───────
// Cada orden queda con su renglón en `pagos` ("en_solicitud"); al pagarse la
// solicitud pasa a "pagado" y suma a `pagado` (así se ve el saldo de la orden).
async function guardarDeCompras(yo, d) {
  const o = d.origen || {};
  const ap = (Array.isArray(o.aplicacion) ? o.aplicacion : [])
    .map((a) => ({ id: a && a.id, monto: S.num(a && a.monto), factura: texto(a && a.factura, 40) }));
  if (!ap.length || ap.length > 10 || ap.some((a) => !idOk(a.id) || !(a.monto > 0)) || new Set(ap.map((a) => a.id)).size !== ap.length) {
    throw new HttpsError("invalid-argument", "Elige las órdenes de compra y cuánto se le paga a cada una.");
  }
  if (!S.MEDIANTE[o.mediante]) throw new HttpsError("invalid-argument", "Elige cómo se paga.");
  const centavos = (v) => Math.round((Number(v) || 0) * 100);

  return db.runTransaction(async (tx) => {
    const ahora = Timestamp.now();
    const firma = firmaDe(yo, ahora);
    const snaps = await tx.getAll(...ap.map((a) => db.collection("compras").doc(a.id)));
    const ocs = snaps.map((s) => (s.exists ? { id: s.id, ...s.data() } : null));
    if (ocs.some((x) => !x)) throw new HttpsError("not-found", "Una de las órdenes de compra ya no existe. Recarga la lista.");
    const proveedor = (ocs[0].proveedor && ocs[0].proveedor.nombre) || "";
    const moneda = ocs[0].moneda || "USD";
    ocs.forEach((oc, i) => {
      if (!Co.acciones(oc, yo, {}).includes("pagar")) {
        throw new HttpsError("failed-precondition", `La orden ${oc.numero || ""} no tiene saldo por solicitar, o todavía no se le ha enviado al proveedor.`);
      }
      if (((oc.proveedor && oc.proveedor.nombre) || "") !== proveedor || (oc.moneda || "USD") !== moneda) {
        throw new HttpsError("failed-precondition", "Una solicitud de pago es para un solo proveedor y una sola moneda.");
      }
      if (centavos(ap[i].monto) > centavos(Co.porSolicitarDe(oc))) {
        throw new HttpsError("failed-precondition", `A la orden ${oc.numero || ""} solo le quedan ${Co.dinero(Co.porSolicitarDe(oc), oc.moneda)} por solicitar.`);
      }
    });
    const datos = S.desdeCompras(ocs, ap, { mediante: o.mediante, monto: o.monto, concepto: o.concepto });
    if (moneda !== "USD" && !(datos.monto > 0)) {
      throw new HttpsError("invalid-argument", "La orden no es en dólares: escribe cuánto sale del banco en B/.");
    }
    const errores = S.validar(datos);
    if (errores.length) throw new HttpsError("invalid-argument", errores[0]);

    const cRef = db.collection("contadores").doc("solicitudes_pago");
    const c = await tx.get(cRef);
    const n = (c.exists ? Number(c.data().ultimo) || 0 : 0) + 1;
    const numero = S.numero(n);
    const ref = col().doc();
    const ordenes = ocs.map((oc) => `OC ${oc.numero || ""}`).join(", ");
    tx.set(cRef, { ultimo: n, updated_at: FieldValue.serverTimestamp() }, { merge: true });
    tx.set(ref, {
      numero,
      estado: "borrador",
      urgente: false,
      ...datos,
      origen: { tipo: "compras", numero: ordenes,
        aplicacion: ap.map((a, i) => ({ id: a.id, numero: ocs[i].numero || "", monto: a.monto, moneda })) },
      preparado: firma,
      historial: [{ ...firma, accion: "preparada", nota: `de ${ordenes}` }],
      created_at: FieldValue.serverTimestamp(),
      updated_at: FieldValue.serverTimestamp(),
    });
    ocs.forEach((oc, i) => {
      tx.update(db.collection("compras").doc(oc.id), {
        pagos: [...(Array.isArray(oc.pagos) ? oc.pagos : []),
          { sp_id: ref.id, sp_numero: numero, monto: ap[i].monto, estado: "en_solicitud", por_nombre: yo.nombre, at: ahora }],
        historial: FieldValue.arrayUnion({ ...firma, accion: "solicitud de pago", nota: `${numero} · ${Co.dinero(ap[i].monto, oc.moneda)}` }),
        updated_at: FieldValue.serverTimestamp(),
      });
    });
    return { id: ref.id, numero };
  });
}

// Las órdenes de compra de una solicitud (dentro de la transacción).
async function comprasDe(tx, sp) {
  const ap = sp.origen && sp.origen.tipo === "compras" && Array.isArray(sp.origen.aplicacion) ? sp.origen.aplicacion.filter((a) => idOk(a.id)) : [];
  if (!ap.length) return [];
  const snaps = await tx.getAll(...ap.map((a) => db.collection("compras").doc(a.id)));
  return snaps.filter((s) => s.exists).map((s) => ({ id: s.id, ...s.data() }));
}

// ── guardar: crear o corregir un borrador ────────────────────────────────
async function guardar(yo, d) {
  if (!d.id && d.origen && d.origen.tipo === "compras") return guardarDeCompras(yo, d);
  const origen = d.origen && ["caja_gasto", "caja_reposicion"].includes(d.origen.tipo) && idOk(d.origen.id)
    ? { tipo: d.origen.tipo, id: d.origen.id } : null;
  if (d.id != null && !idOk(d.id)) throw new HttpsError("invalid-argument", "Solicitud inválida.");
  if (!d.id && !origen) {
    const errores = S.validar(d.datos);
    if (errores.length) throw new HttpsError("invalid-argument", errores[0]);
  }

  return db.runTransaction(async (tx) => {
    const ahora = Timestamp.now();
    const firma = firmaDe(yo, ahora);
    const paso = (accion, nota) => ({ ...firma, accion, ...(nota ? { nota } : {}) });

    if (d.id) {
      const ref = col().doc(d.id);
      const s = await tx.get(ref);
      if (!s.exists) throw new HttpsError("not-found", "Esa solicitud ya no existe.");
      const sp = s.data();
      if (sp.estado !== "borrador") throw new HttpsError("failed-precondition", "Ya se envió: no se puede cambiar. Si hay que corregirla, que la devuelvan.");
      // La que nació de caja menuda trae el monto y el concepto del gasto:
      // aquí solo se completa (mes que se paga y adjuntos).
      const nuevo = sp.origen
        ? { ...S.contenido({ ...sp, ...(d.datos || {}), beneficiario: sp.beneficiario, monto: sp.monto, mediante: sp.mediante,
          concepto: sp.concepto, solicitado_por: sp.solicitado_por, facturas: sp.facturas }) }
        : S.contenido(d.datos);
      const errores = S.validar(nuevo);
      if (errores.length) throw new HttpsError("invalid-argument", errores[0]);
      tx.update(ref, { ...nuevo, historial: FieldValue.arrayUnion(paso("editada")), updated_at: FieldValue.serverTimestamp() });
      return { id: ref.id, numero: sp.numero };
    }

    let datos;
    let oRef = null;
    let oNumero = "";
    if (origen && origen.tipo === "caja_gasto") {
      oRef = db.collection("caja_menuda").doc(origen.id);
      const g = await tx.get(oRef);
      if (!g.exists) throw new HttpsError("not-found", "Ese gasto de caja menuda ya no existe.");
      const gd = g.data();
      if (gd.via !== "ach" || gd.estado !== "aprobado") {
        throw new HttpsError("failed-precondition", "Solo un reembolso por ACH que ya tiene el visto bueno del jefe lleva solicitud de pago.");
      }
      if (gd.solicitud_pago_id) throw new HttpsError("failed-precondition", `Ese gasto ya tiene la solicitud ${gd.solicitud_pago_numero || ""}.`);
      datos = S.desdeGasto(gd);
      oNumero = gd.numero || "";
    } else if (origen) {
      oRef = db.collection("caja_menuda_reposiciones").doc(origen.id);
      const r = await tx.get(oRef);
      if (!r.exists) throw new HttpsError("not-found", "Esa reposición ya no existe.");
      const rd = r.data();
      if (rd.tipo !== "reposicion") throw new HttpsError("failed-precondition", "Un arqueo no pide cheque.");
      if (rd.solicitud_pago_id) throw new HttpsError("failed-precondition", `Esa reposición ya tiene la solicitud ${rd.solicitud_pago_numero || ""}.`);
      datos = S.desdeReposicion(rd);
      oNumero = rd.numero || "";
    } else {
      datos = S.contenido(d.datos);
    }

    const cRef = db.collection("contadores").doc("solicitudes_pago");
    const c = await tx.get(cRef);
    const n = (c.exists ? Number(c.data().ultimo) || 0 : 0) + 1;
    const numero = S.numero(n);
    const ref = col().doc();
    tx.set(cRef, { ultimo: n, updated_at: FieldValue.serverTimestamp() }, { merge: true });
    tx.set(ref, {
      numero,
      estado: "borrador",
      urgente: false,
      ...datos,
      origen: origen ? { ...origen, numero: oNumero } : null,
      preparado: firma,
      historial: [paso("preparada", origen ? `de ${oNumero}` : "")],
      created_at: FieldValue.serverTimestamp(),
      updated_at: FieldValue.serverTimestamp(),
    });
    if (oRef) {
      const marca = { solicitud_pago_id: ref.id, solicitud_pago_numero: numero, updated_at: FieldValue.serverTimestamp() };
      if (origen.tipo === "caja_gasto") marca.historial = FieldValue.arrayUnion(paso("solicitud de pago", numero));
      tx.update(oRef, marca);
    }
    return { id: ref.id, numero };
  });
}

// ── enviar · revisar · aprobar · devolver · vobo: se mueven en lote ──────
async function mover(yo, accion, d, cfg) {
  const ids = Array.isArray(d.ids) ? [...new Set(d.ids.filter(idOk))] : [];
  if (!ids.length) throw new HttpsError("invalid-argument", "Elige al menos una solicitud.");
  if (ids.length > S.MAX_LOTE) throw new HttpsError("invalid-argument", `Máximo ${S.MAX_LOTE} solicitudes por envío.`);
  const motivo = texto(d.motivo, 300);
  if (accion === "devolver" && motivo.length < 3) throw new HttpsError("invalid-argument", "Escribe por qué la devuelves.");
  if (accion === "enviar" && !S.configLista(cfg)) {
    throw new HttpsError("failed-precondition", "Falta decir quién revisa y quién aprueba (y no pueden ser la misma persona). Lo fija administración en Solicitudes de pago · Quién aprueba.");
  }
  const urgente = d.urgente === true;
  // Si envía quien revisa, su envío cuenta como revisión: va directo a aprobar.
  const directo = accion === "enviar" && S.saltaRevision(yo, cfg);

  const movidas = await db.runTransaction(async (tx) => {
    const snaps = await tx.getAll(...ids.map((id) => col().doc(id)));
    const sps = snaps.map((s) => (s.exists ? { id: s.id, ...s.data() } : null));
    if (sps.some((s) => !s)) throw new HttpsError("not-found", "Una de las solicitudes ya no existe. Recarga la lista.");
    for (const sp of sps) {
      if (!S.acciones(sp, yo, cfg).includes(accion)) {
        throw new HttpsError("failed-precondition", `${sp.numero || "Una solicitud"} ya cambió de paso o no te toca a ti. Recarga la lista.`);
      }
    }
    const ahora = Timestamp.now();
    let lote = "";
    if (accion === "enviar") {
      const cRef = db.collection("contadores").doc("solicitudes_pago");
      const c = await tx.get(cRef);
      const n = (c.exists ? Number(c.data().ultimo_lote) || 0 : 0) + 1;
      lote = S.numeroLote(n);
      tx.set(cRef, { ultimo_lote: n, updated_at: FieldValue.serverTimestamp() }, { merge: true });
    }
    const out = [];
    for (const sp of sps) {
      // Su propia firma: el código es de ESTA solicitud, no del lote.
      const firma = firmaDe(yo, ahora);
      let cambio;
      let nota = "";
      if (directo) {
        // Dos firmas, cada una con su código: la del envío y la de la revisión.
        const rev = { ...firmaDe(yo, ahora), al_enviar: true };
        cambio = { estado: "aprobacion", urgente, lote, envio: firma, revision: rev,
          devolucion: FieldValue.delete(), aprobacion: FieldValue.delete() };
        tx.update(col().doc(sp.id), {
          ...cambio,
          historial: FieldValue.arrayUnion(
            { ...firma, accion: "enviada a aprobación", nota: urgente ? `${lote} · urgente` : lote },
            { ...rev, accion: "revisada", nota: "la envió quien revisa" }),
          updated_at: FieldValue.serverTimestamp(),
        });
        out.push({ ...sp, urgente });
        continue;
      } else if (accion === "enviar") {
        cambio = { estado: "revision", urgente, lote, envio: firma, devolucion: FieldValue.delete(),
          revision: FieldValue.delete(), aprobacion: FieldValue.delete() };
        nota = urgente ? `${lote} · urgente` : lote;
      } else if (accion === "revisar") {
        cambio = { estado: "aprobacion", revision: firma };
      } else if (accion === "aprobar") {
        cambio = { estado: "aprobada", aprobacion: firma };
      } else if (accion === "devolver") {
        cambio = { estado: "borrador", urgente: false, devolucion: { ...firma, motivo, paso: sp.estado },
          revision: FieldValue.delete(), aprobacion: FieldValue.delete() };
        nota = motivo;
      } else {
        const firmante = S.voboDe(sp, cfg);
        cambio = { estado: "por_pagar", vobo: { ...firma, firmante } };
        nota = firmante;
      }
      const etiqueta = { enviar: "enviada a revisión", revisar: "revisada", aprobar: "aprobada", devolver: "devuelta", vobo: "Vo.Bo. recibido" }[accion];
      tx.update(col().doc(sp.id), {
        ...cambio,
        historial: FieldValue.arrayUnion({ ...firma, accion: etiqueta, ...(nota ? { nota } : {}) }),
        updated_at: FieldValue.serverTimestamp(),
      });
      out.push({ ...sp, urgente: accion === "enviar" ? urgente : sp.urgente === true });
    }
    return { sps: out, lote };
  });

  const { sps, lote } = movidas;
  const ctx = { por: yo.nombre, motivo, urgente, directo };
  if (directo) await avisar("aprobacion", sps, ctx, [cfg.aprobador_uid]);
  else if (accion === "enviar") await avisar("revision", sps, ctx, [cfg.revisor_uid]);
  if (accion === "revisar") await avisar("aprobacion", sps, ctx, [cfg.aprobador_uid]);
  if (accion === "aprobar") await avisar("aprobada", sps, ctx, () => sigueLoAprobado(sps, cfg));
  if (accion === "devolver") await avisar("devuelta", sps, ctx, sps.map((s) => s.preparado && s.preparado.por_uid));
  return { ids: sps.map((s) => s.id), n: sps.length, lote, directo };
}

// ── pagar ────────────────────────────────────────────────────────────────
// Lo que Cheila deja anotado: fecha, método, referencia del banco (o número
// de cheque) y el comprobante. Si la solicitud nació de un gasto de caja
// menuda, el gasto queda pagado en el mismo paso (y a quien pidió le llega
// su aviso por el trigger de caja).
async function pagar(yo, d, cfg) {
  if (!idOk(d.id)) throw new HttpsError("invalid-argument", "Solicitud inválida.");
  const fecha = String(d.fecha || "");
  const hoy = S.fechaPanama(Date.now());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || fecha > hoy) throw new HttpsError("invalid-argument", "Pon la fecha del pago (no puede ser futura).");
  const referencia = texto(d.referencia, 60);
  if (!referencia) throw new HttpsError("invalid-argument", "Escribe la referencia del banco o el número del cheque.");
  const cp = d.comprobante && typeof d.comprobante.path === "string" && d.comprobante.path
    ? { path: String(d.comprobante.path).slice(0, 300), tipo: texto(d.comprobante.tipo, 60), nombre: texto(d.comprobante.nombre, 80) }
    : null;

  return db.runTransaction(async (tx) => {
    const ref = col().doc(d.id);
    const s = await tx.get(ref);
    if (!s.exists) throw new HttpsError("not-found", "Esa solicitud ya no existe.");
    const sp = { id: s.id, ...s.data() };
    if (!S.acciones(sp, yo, cfg).includes("pagar")) throw new HttpsError("failed-precondition", `${sp.numero || "La solicitud"} todavía no está para pagar.`);
    const gRef = sp.origen && sp.origen.tipo === "caja_gasto" ? db.collection("caja_menuda").doc(sp.origen.id) : null;
    const g = gRef ? await tx.get(gRef) : null;
    const ocs = await comprasDe(tx, sp);
    const ahora = Timestamp.now();
    const firma = firmaDe(yo, ahora);
    const nota = `${S.MEDIANTE[sp.mediante] || ""} ${referencia}`.trim();
    // Cada orden de compra anota su pago y baja su saldo.
    for (const oc of ocs) {
      const pagos = (Array.isArray(oc.pagos) ? oc.pagos : []).map((p) => (p && p.sp_id === sp.id
        ? { ...p, estado: "pagado", fecha, referencia, metodo: sp.mediante } : p));
      const pagado = pagos.filter((p) => p && p.estado === "pagado").reduce((n, p) => n + Math.round((Number(p.monto) || 0) * 100), 0) / 100;
      const mio = pagos.find((p) => p && p.sp_id === sp.id);
      tx.update(db.collection("compras").doc(oc.id), {
        pagos, pagado,
        saldada: Math.round(pagado * 100) >= Math.round(Co.totalDe(oc) * 100),
        historial: FieldValue.arrayUnion({ ...firma, accion: "pago registrado", nota: `${sp.numero} · ${mio ? Co.dinero(mio.monto, oc.moneda) : ""} · ${nota}` }),
        updated_at: FieldValue.serverTimestamp(),
      });
    }
    tx.update(ref, {
      estado: "pagada",
      pago: { ...firma, fecha, metodo: sp.mediante, referencia, comprobante: cp },
      historial: FieldValue.arrayUnion({ ...firma, accion: "pagada", nota }),
      updated_at: FieldValue.serverTimestamp(),
    });
    if (g && g.exists && g.data().estado === "aprobado") {
      tx.update(gRef, {
        estado: "pagado",
        entrega: { ...firma, monto: sp.monto, metodo: sp.mediante === "ach" ? "ach" : "cheque", referencia },
        historial: FieldValue.arrayUnion({ ...firma, accion: "pagado", nota: `${nota} · ${sp.numero}` }),
        updated_at: FieldValue.serverTimestamp(),
      });
    }
    return { id: sp.id, numero: sp.numero };
  });
}

// ── anular: solo un borrador (lo enviado se devuelve primero) ────────────
async function anular(yo, d, cfg) {
  if (!idOk(d.id)) throw new HttpsError("invalid-argument", "Solicitud inválida.");
  const motivo = texto(d.motivo, 300);
  return db.runTransaction(async (tx) => {
    const ref = col().doc(d.id);
    const s = await tx.get(ref);
    if (!s.exists) throw new HttpsError("not-found", "Esa solicitud ya no existe.");
    const sp = { id: s.id, ...s.data() };
    if (!S.acciones(sp, yo, cfg).includes("anular")) throw new HttpsError("failed-precondition", "Solo se anula un borrador. Si ya se envió, que la devuelvan primero.");
    const ocs = await comprasDe(tx, sp);
    const firma = firmaDe(yo, Timestamp.now());
    // Las órdenes de compra recuperan ese monto para otra solicitud.
    for (const oc of ocs) {
      tx.update(db.collection("compras").doc(oc.id), {
        pagos: (Array.isArray(oc.pagos) ? oc.pagos : []).filter((p) => !(p && p.sp_id === sp.id)),
        historial: FieldValue.arrayUnion({ ...firma, accion: "solicitud de pago anulada", nota: sp.numero || "" }),
        updated_at: FieldValue.serverTimestamp(),
      });
    }
    tx.update(ref, {
      estado: "anulada",
      anulacion: { ...firma, motivo },
      historial: FieldValue.arrayUnion({ ...firma, accion: "anulada", ...(motivo ? { nota: motivo } : {}) }),
      updated_at: FieldValue.serverTimestamp(),
    });
    // El gasto o la reposición quedan libres para otra solicitud.
    if (sp.origen && idOk(sp.origen.id)) {
      const oRef = db.collection(sp.origen.tipo === "caja_gasto" ? "caja_menuda" : "caja_menuda_reposiciones").doc(sp.origen.id);
      tx.update(oRef, { solicitud_pago_id: FieldValue.delete(), solicitud_pago_numero: FieldValue.delete(), updated_at: FieldValue.serverTimestamp() });
    }
    return { id: sp.id, numero: sp.numero };
  });
}

module.exports = onCall(
  { region: "us-central1", memory: "256MiB", timeoutSeconds: 60 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "Inicia sesión.");
    const u = await db.collection("usuarios").doc(uid).get();
    const ud = u.exists ? u.data() : null;
    if (!ud || ud.activo === false || !S.ROLES.includes(ud.rol)) {
      throw new HttpsError("permission-denied", "Las solicitudes de pago son de administración y contabilidad.");
    }
    const yo = { uid, rol: ud.rol, nombre: ud.nombre || ud.email || "" };
    const d = request.data || {};
    const accion = String(d.accion || "");
    const cSnap = await db.collection("empresa").doc("solicitudes_pago").get();
    const cfg = S.config(cSnap.exists ? cSnap.data() : {});

    let res;
    if (accion === "guardar") res = await guardar(yo, d);
    else if (["enviar", "revisar", "aprobar", "devolver", "vobo"].includes(accion)) res = await mover(yo, accion, d, cfg);
    else if (accion === "pagar") res = await pagar(yo, d, cfg);
    else if (accion === "anular") res = await anular(yo, d, cfg);
    else throw new HttpsError("invalid-argument", "Acción desconocida.");

    logger.info("[solicitudesPago]", { uid, accion, ...res });
    return res;
  }
);

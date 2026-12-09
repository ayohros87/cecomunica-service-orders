// Aplica a Firestore el cambio de seriales de un contrato que todavía no se
// firma — el porqué está en domain/anexoSinFirmar.js (caso FETRATEDA).
//
// Lo llaman las secciones de onGestionWrite que cambian el radio de un
// contrato ANTES de la firma:
//   · C  — el reemplazo quedó asignado (el radio nuevo ya tiene serial);
//   · C2 — un cambio de serial (GC) ya reescribió la fila (`filasHechas`);
//   · C3 — bodega corrigió el radio nuevo de un reemplazo que ya habíamos
//          pasado al contrato (la fila tiene el anterior).
// Nunca lanza: el reemplazo sigue su camino aunque esto falle.
const logger = require("firebase-functions/logger");
const { admin, db } = require("./admin");
const { APP_BASE_URL } = require("./inventario");
const G = require("./gestiones");
const D = require("../domain/anexoSinFirmar");

const FV = admin.firestore.FieldValue;

// Quien elaboró el contrato (es quien lo imprime o manda el enlace); si no
// tiene buzón, el vendedor del cliente; de último, el buzón de aprobaciones.
// El vendedor del cliente va en copia cuando es otra persona.
async function destinatarios(c) {
  let to = null;
  if (c.creado_por_uid) {
    try {
      const u = await db.collection("usuarios").doc(c.creado_por_uid).get();
      const e = u.exists ? u.data().email : null;
      if (G.isEmail(e)) to = e.trim().toLowerCase();
    } catch { /* cae al vendedor del cliente */ }
  }
  const vend = await G.vendedorEmailDeCliente(c.cliente_id);
  if (!to) to = vend;
  if (!to) to = await G.aprobacionesTo();
  return { to, cc: vend && vend !== to ? [vend] : null };
}

async function correo({ cid, c, cambios, enlaceRetirado, gid }) {
  const { to, cc } = await destinatarios(c);
  if (!to) { logger.warn("[anexoSinFirmar] sin buzón para el aviso", { cid }); return; }
  const legible = c.contrato_id || cid;
  const n = cambios.length;
  const filas = cambios.map((x) => [
    `<code>${G.escapeHtml(x.sale)}</code>`,
    `<code>${G.escapeHtml(x.entra)}</code>`,
    G.escapeHtml(x.modelo || "—"),
  ]);
  await G.encolarCorreo({
    to, cc,
    subject: `Contrato ${legible} — cambiaron ${n === 1 ? "un radio" : `${n} radios`} antes de la firma: envía la copia nueva`,
    preheader: `La copia que se envió a ${c.cliente_nombre || "el cliente"} ya no coincide con los radios que va a recibir`,
    bodyContent: `
      <h2 style="margin:0 0 12px;font:700 22px Arial,sans-serif;color:#111827;">La copia del contrato que se envió quedó vieja</h2>
      <p style="margin:0 0 12px;font:14px/1.5 Arial,sans-serif;">
        El contrato <b>${G.escapeHtml(legible)}</b> de <b>${G.escapeHtml(c.cliente_nombre || "—")}</b> todavía no está
        firmado, y ${n === 1 ? "uno de sus radios se cambió" : `${n} de sus radios se cambiaron`} antes de la entrega
        (${G.escapeHtml(gid)}). El cliente va a recibir ${n === 1 ? "este radio" : "estos radios"}:
      </p>
      ${G.tablaHtml(["Sale (no llega al cliente)", "Entra (se le entrega)", "Modelo"], filas)}
      <p style="margin:12px 0 0;font:14px/1.5 Arial,sans-serif;">
        El contrato ya quedó corregido en el sistema.
        ${enlaceRetirado
    ? "<b>El enlace de firma que se había enviado se retiró</b> porque listaba el radio anterior. Genera uno nuevo desde la ficha del cliente y reenvíalo."
    : "Si el cliente tiene una copia impresa, <b>imprime el documento otra vez</b> y cámbiasela antes de que la firme."}
      </p>`,
    ctaUrl: enlaceRetirado
      ? `${APP_BASE_URL}/clientes/centro.html?id=${encodeURIComponent(c.cliente_id || "")}&contrato=${encodeURIComponent(cid)}`
      : `${APP_BASE_URL}/contratos/documento.html?id=${encodeURIComponent(cid)}`,
    ctaLabel: enlaceRetirado ? "Generar el enlace nuevo" : "Abrir el documento corregido",
    meta: { gestion_id: gid, contrato_doc_id: cid, paso: "anexo_sin_firmar_cambio" },
  });
}

/**
 * @param {Object} o
 * @param {string} o.cid
 * @param {Array<{sale,entra,modelo,modelo_id}>} o.pares
 * @param {string} o.gid           gestión que provocó el cambio
 * @param {boolean} [o.filasHechas] la fila ya se reescribió (cambio de serial)
 * @returns {Promise<{aplica:boolean, porQue?:string, cambios?:Array, enlaceRetirado?:boolean}>}
 */
async function alCambiarSeriales({ cid, pares, gid, filasHechas = false }) {
  try {
    if (!cid || !Array.isArray(pares) || !pares.length) return { aplica: false, porQue: "sin cambios" };
    const cRef = db.collection("contratos").doc(cid);
    const cSnap = await cRef.get();
    const c = cSnap.exists ? cSnap.data() : null;
    const ok = D.puedeCorregirse(c);
    if (!ok.aplica) return { aplica: false, porQue: ok.porQue };

    // 1) Filas del contrato: el radio que sale deja su lugar al que entra.
    //    onSerialWrite suelta al que sale (ya está en revisión o en taller:
    //    solo pierde el vínculo) y liga al que entra sin moverle el estado.
    let cambios;
    if (filasHechas) {
      cambios = pares.map((p) => ({ sale: p.sale, entra: p.entra, modelo: p.modelo || "" }));
    } else {
      const snap = await cRef.collection("seriales").get();
      const filas = snap.docs.map((d) => ({ id: d.id, serial: d.data()?.serial }));
      cambios = D.filasACambiar(filas, pares);
      for (const x of cambios) {
        await cRef.collection("seriales").doc(x.filaId).set({
          serial: x.entra,
          ...(x.modelo ? { modelo: x.modelo } : {}),
          ...(x.modelo_id ? { modelo_id: x.modelo_id } : {}),
          sustituye_a: x.sale,
          sustituido_por_gestion: gid,
          source: "reemplazo_antes_de_firma",
          updated_by: "system:gestiones",
          updated_at: FV.serverTimestamp(),
        }, { merge: true });
        // Sobrescribir la fila borra el valor anterior: el rastro queda en el
        // historial de seriales del contrato (mismo sitio que el cambio GC).
        await cRef.collection("seriales_historial").add({
          origen: "reemplazo_antes_de_firma",
          gestion_id: gid,
          agregados: [{ serial: x.entra, modelo: x.modelo || "" }],
          eliminados: [{ serial: x.sale, modelo: x.modelo || "" }],
          at: FV.serverTimestamp(),
          por: "system",
        });
      }
    }
    if (!cambios.length) return { aplica: true, cambios: [], enlaceRetirado: false };

    // 2) Un enlace de firma pendiente que congeló el radio que salió se retira.
    let enlaceRetirado = false;
    if (c.firma_solicitud_id && c.firma_solicitud_estado === "pendiente") {
      const sRef = db.collection("firma_solicitudes").doc(c.firma_solicitud_id);
      try {
        enlaceRetirado = await db.runTransaction(async (tx) => {
          const s = await tx.get(sRef);
          if (!s.exists || !D.enlaceObsoleto(s.data(), cambios.map((x) => x.sale))) return false;
          tx.update(sRef, D.patchRetirarEnlace(FV.serverTimestamp(), cambios));
          return true;
        });
      } catch (e) {
        logger.warn("[anexoSinFirmar] el enlace de firma no se pudo retirar", { cid, message: e.message });
      }
    }

    // 3) La marca que lee el documento (aviso "no imprimas la copia vieja").
    const at = new Date().toISOString();
    await cRef.set({
      anexo_cambios: FV.arrayUnion(...cambios.map((x) => ({
        at_iso: at, gestion_id: gid, sale: x.sale, entra: x.entra, enlace_retirado: enlaceRetirado,
      }))),
      ...(enlaceRetirado ? { firma_solicitud_estado: "cancelado" } : {}),
    }, { merge: true });

    // 4) Bitácora y aviso a quien elaboró el contrato.
    const txt = cambios.map((x) => `${x.sale} → ${x.entra}`).join(", ");
    await G.registrarEvento(gid, "anexo_sin_firmar",
      `El contrato ${c.contrato_id || cid} no estaba firmado: su lista de equipos pasó a ${txt}.`
      + (enlaceRetirado ? " Se retiró el enlace de firma pendiente (listaba el radio anterior)." : "")
      + " Se avisó a quien elaboró el contrato para que envíe la copia nueva.");
    try { await correo({ cid, c, cambios, enlaceRetirado, gid }); } catch (e) {
      logger.warn("[anexoSinFirmar] aviso no encolado", { cid, message: e.message });
    }
    logger.info("[anexoSinFirmar] Anexo A corregido antes de la firma", { cid, gid, cambios: txt, enlaceRetirado });
    return { aplica: true, cambios, enlaceRetirado };
  } catch (e) {
    logger.error("[anexoSinFirmar] falló", { cid, gid, message: e.message });
    return { aplica: false, porQue: `error: ${e.message}` };
  }
}

/** Todos los contratos de un reemplazo recién asignado. */
async function alAsignarReemplazo(gid, g) {
  const out = [];
  for (const [cid, pares] of D.porContrato(D.paresDeReemplazo(g, G.modeloEntrante))) {
    out.push({ cid, ...(await alCambiarSeriales({ cid, pares, gid })) });
  }
  return out;
}

module.exports = { alCambiarSeriales, alAsignarReemplazo };

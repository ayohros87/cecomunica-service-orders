const { onDocumentWritten } = require("firebase-functions/v2/firestore");
const logger = require("firebase-functions/logger");
const { FieldValue } = require("firebase-admin/firestore");
const { db } = require("../../lib/admin");
const { escapeHtml } = require("../../domain/emailRenderer");
const { APP_BASE_URL } = require("../../lib/inventario");
const { descartesEmailTo } = require("../../lib/mailRecipients");
const { aviso } = require("../../domain/descarteAviso");

// Equipo descartado → correo a quien hace el ajuste (2026-12-11).
//
// El registro `equipos_descartados/{serial}` lo escribe el navegador al firmar
// el QC, al cerrar una ENTRADA con un radio descartado en la revisión y en el
// alta manual de Almacén · Descartados. Este trigger escucha ese registro —un
// solo punto para las tres puertas— y encola UN correo por descarte nuevo
// (domain/descarteAviso.js decide cuándo lo es).
//
// Destinatarios: empresa/config.email_descartes y, si está vacío, los de
// bodega (lib/mailRecipients.descartesEmailTo).
//
// Sin duplicados: el id del correo sale del id del evento, así que un
// reintento del trigger choca con el doc ya creado y no encola otro.

module.exports = onDocumentWritten(
  { document: "equipos_descartados/{serial}", region: "us-central1" },
  async (event) => {
    const serialId = event.params.serial;
    const antes = event.data?.before?.exists ? event.data.before.data() : null;
    const despues = event.data?.after?.exists ? event.data.after.data() : null;
    const av = aviso(antes, despues, serialId);
    if (!av) return null;

    try {
      const to = [...new Set(String(await descartesEmailTo() || "").split(",")
        .map((e) => e.trim().toLowerCase()).filter(Boolean))];
      if (!to.length) {
        logger.warn("[onEquipoDescartadoWrite] aviso sin destinatarios", { serial: serialId });
        return null;
      }
      const bodyContent = `
        <p style="margin:0 0 12px;font:14px/1.5 Arial,sans-serif;">${escapeHtml(av.intro)}</p>
        <table role="presentation" style="border-collapse:collapse;font:14px Arial,sans-serif;margin:0 0 4px;">
          ${av.filas.map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#6b7280;white-space:nowrap;vertical-align:top;">${escapeHtml(k)}</td><td style="padding:4px 0;">${escapeHtml(v)}</td></tr>`).join("")}
        </table>`;
      const url = `${APP_BASE_URL}${av.cta.path}`;
      const ref = db.collection("mail_queue").doc(`descarte-${event.id || `${serialId}-${Date.now()}`}`);
      await ref.create({
        to: to[0],
        cc: to.length > 1 ? to.slice(1).join(",") : null,
        subject: av.asunto,
        preheader: av.intro,
        bodyContent,
        ctaUrl: url,
        ctaLabel: av.cta.label,
        text: [av.intro, "", ...av.filas.map(([k, v]) => `${k}: ${v}`), "", `${av.cta.label}: ${url}`].join("\n"),
        meta: {
          created_at: FieldValue.serverTimestamp(),
          source: "equipo_descartado",
          serial: serialId,
          ordenId: despues.orden_id || null,
          destino: av.sinReparar ? "cliente" : "cecomunica",
        },
        status: "queued",
        createdAt: FieldValue.serverTimestamp(),
      });
      logger.info("[onEquipoDescartadoWrite] aviso de descarte encolado", { serial: serialId, ordenId: despues.orden_id || null, destinatarios: to.length });
    } catch (e) {
      // 6 = ALREADY_EXISTS: reintento del mismo evento, el correo ya está en cola.
      if (e.code === 6) return null;
      logger.error("[onEquipoDescartadoWrite] no se pudo avisar", { serial: serialId, message: e.message });
    }
    return null;
  }
);

// La copia firmada del cliente, en PDF y por correo (2026-11-30).
//
// Se dispara cuando la solicitud de firma queda 'activado' — es decir, cuando
// onFirmaContrato ya activó el contrato (o aplicó el anexo), sea porque firmó
// el representante registrado o porque administración aceptó al firmante.
// Función APARTE a propósito: aquí arranca Chromium (1 GiB, segundos de
// arranque en frío) y eso no tiene por qué pesarle a la activación.
//
// Todo lo que hace vive en lib/copiaFirmada.js; aquí solo se conecta.
const { onDocumentUpdated } = require("firebase-functions/v2/firestore");
const logger = require("firebase-functions/logger");
const { admin, db } = require("../../lib/admin");
const { enviarCopia } = require("../../lib/copiaFirmada");
const { htmlAPdf } = require("../../lib/htmlPdf");
const G = require("../../lib/gestiones");
const { APP_BASE_URL } = require("../../lib/inventario");

module.exports = onDocumentUpdated(
  { document: "firma_solicitudes/{sid}", region: "us-central1", memory: "1GiB", timeoutSeconds: 180 },
  async (event) => {
    const before = event.data.before?.data() || {};
    const after = event.data.after?.data() || {};
    // Solo la transición A 'activado'. Nuestra propia escritura de
    // `copia_cliente` vuelve a disparar esta función y sale aquí.
    if (after.estado !== "activado" || before.estado === "activado") return null;
    const sid = event.params.sid;
    const r = await enviarCopia(sid, {
      db,
      bucket: admin.storage().bucket(),
      htmlAPdf,
      encolarCorreo: G.encolarCorreo,
      registrarEvento: G.registrarEvento,
      copiaOculta: G.aprobacionesTo, // ventas, en CCO
      ahora: () => admin.firestore.Timestamp.now(),
      appBaseUrl: APP_BASE_URL,
      logger,
    });
    logger.info("[onFirmaCopiaCliente] copia del cliente", { sid, ...r, at: undefined });
    return null;
  }
);

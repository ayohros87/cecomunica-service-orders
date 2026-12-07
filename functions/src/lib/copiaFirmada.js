// La copia firmada del cliente: PDF + correo (2026-11-30).
//
// Corre cuando la solicitud de firma queda 'activado' (onFirmaCopiaCliente),
// APARTE de onFirmaContrato: generar el PDF arranca Chromium, y eso no puede
// demorar ni tumbar la activación del contrato. Si el PDF falla, el correo sale
// igual con el enlace — el cliente nunca se queda sin su copia por un PDF.
//
// Pasos:
//   1. Reserva `copia_cliente` en una transacción ANTES de hacer nada: una
//      re-entrega del evento (o el eco de nuestras propias escrituras) no
//      manda el correo dos veces.
//   2. Arma el PDF desde el texto CONGELADO de la solicitud y lo guarda en
//      Storage (`firmas_constancia/{sid}/…` — sin regla = nadie lo lee desde
//      el navegador; se adjunta por URL firmada).
//   3. Encola el correo a quien firmó y al correo de la ficha, con ventas en
//      copia OCULTA (2026-12-07): la casa se queda con el mismo correo y el
//      mismo PDF que recibió el cliente, sin que el cliente vea el buzón.
//   4. Deja en `copia_cliente` cómo terminó. La solicitud se lee SIN sesión
//      (enlace portador): ahí NO se guardan las direcciones, solo cuántas.
//
// Sin dependencias de firebase al cargar: todo entra por `deps` (test/copiaFirmada.test.js).
"use strict";

const C = require("../domain/constanciaFirma");
const DocumentoFirma = require("../domain/documentoFirma");

// Tope de la URL firmada v4. Cubre de sobra la cola de correo (segundos) y un
// "Reintentar" desde Salud en los días siguientes.
const URL_DIAS = 7;
// Si la URL firmada falla, un PDF chico viaja dentro del doc de la cola
// (Firestore admite 1 MiB por documento; base64 infla un tercio).
const INLINE_MAX_BYTES = 500 * 1024;

async function enviarCopia(sid, deps) {
  const { db, bucket, htmlAPdf, encolarCorreo, registrarEvento, copiaOculta, ahora, appBaseUrl, logger } = deps;
  const ref = db.collection("firma_solicitudes").doc(sid);

  // 1 · Reserva.
  const s = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const d = snap.data();
    if (d.estado !== "activado" || d.copia_cliente) return null;
    tx.update(ref, { copia_cliente: { estado: "en_curso", at: ahora() } });
    return d;
  });
  if (!s) return { estado: "omitida" };

  const fin = { estado: "fallo", at: ahora() };
  try {
    let cliente = null;
    if (s.cliente_id) {
      const cli = await db.collection("clientes").doc(s.cliente_id).get();
      cliente = cli.exists ? cli.data() : null;
    }
    const para = C.destinatariosCopia(cliente, s.firma);
    const esAnexo = DocumentoFirma.esAnexo(s);
    fin.destinatarios = para.length;

    // La verificación pública del contrato (la estampa onContratoActivado al
    // aprobarse — cuando se firma ya existe). El anexo no tiene una propia.
    let verificacionUrl = "";
    if (!esAnexo && s.contrato_doc_id) {
      try {
        const con = await db.collection("contratos").doc(s.contrato_doc_id).get();
        verificacionUrl = (con.exists && con.data().firma_url) || "";
      } catch (e) { logger.warn("[copiaFirmada] verificación del contrato no leída", { sid, message: e.message }); }
    }

    // 2 · PDF. Solo desde el texto congelado: nunca con el texto de hoy.
    let adjunto = null;
    if (!DocumentoFirma.tieneTextoCongelado(s)) {
      fin.pdf_error = "La solicitud no trae el texto congelado (enlace anterior al 2026-08-31).";
    } else {
      try {
        const archivo = C.nombreArchivo(s);
        const pdf = await htmlAPdf(
          C.paginaPdfHtml(s, { sid, appBaseUrl, cliente, hash: s.hash, verificacionUrl }),
          { rotulo: `${DocumentoFirma.titulo(s)} — copia del cliente` });
        const path = `firmas_constancia/${sid}/${archivo}`;
        const file = bucket.file(path);
        await file.save(pdf, {
          contentType: "application/pdf", resumable: false,
          metadata: { metadata: { firma_solicitud: sid, contrato_id: String(s.contrato_id || "") } },
        });
        fin.pdf_path = path;
        fin.pdf_bytes = pdf.length;
        try {
          const [url] = await file.getSignedUrl({
            version: "v4", action: "read", expires: Date.now() + URL_DIAS * 24 * 3600 * 1000 });
          adjunto = { filename: archivo, path: url, contentType: "application/pdf" };
        } catch (e) {
          logger.warn("[copiaFirmada] URL firmada no disponible", { sid, message: e.message });
          if (pdf.length <= INLINE_MAX_BYTES) {
            adjunto = { filename: archivo, content: pdf.toString("base64"), encoding: "base64", contentType: "application/pdf" };
          } else {
            fin.pdf_error = "PDF guardado, pero no se pudo adjuntar (sin URL firmada y muy grande para la cola).";
          }
        }
      } catch (e) {
        logger.error("[copiaFirmada] PDF no generado", { sid, message: e.message });
        fin.pdf_error = String(e.message || e).slice(0, 300);
      }
    }

    // 3 · Correo.
    if (!para.length) {
      fin.estado = "sin_correo";
      logger.info("[copiaFirmada] nadie a quien enviar la copia", { sid, cliente: s.cliente_id || null });
    } else {
      const m = C.correoCopia(s, { sid, appBaseUrl, conPdf: !!adjunto, cliente, hash: s.hash });
      // Copia oculta a la casa. Si el buzón no se puede leer, la copia del
      // cliente sale igual: lo que no puede faltar es SU correo.
      let oculta = [];
      if (copiaOculta) {
        try {
          const yaVan = new Set(para.map((e) => e.toLowerCase()));
          oculta = [...new Set(String((await copiaOculta()) || "").split(/[,;]/)
            .map((e) => e.trim().toLowerCase()).filter(C.correoValido))]
            .filter((e) => !yaVan.has(e));
        } catch (e) { logger.warn("[copiaFirmada] copia oculta no resuelta", { sid, message: e.message }); }
      }
      fin.mail_id = await encolarCorreo({
        to: para.join(","), cc: null,
        ...(oculta.length ? { bcc: oculta.join(",") } : {}),
        subject: m.subject, preheader: m.preheader, bodyContent: m.bodyContent,
        ctaUrl: m.ctaUrl, ctaLabel: m.ctaLabel,
        ...(adjunto ? { attachments: [adjunto] } : {}),
        meta: { firma_solicitud: sid, paso: "copia_cliente", con_pdf: !!adjunto },
      });
      fin.estado = "enviada";
      fin.con_pdf = !!adjunto;
    }

    // El expediente del anexo cuenta a dónde fue (ahí sí: es interno).
    if (esAnexo && s.gestion_id && registrarEvento) {
      await registrarEvento(s.gestion_id, "firma", para.length
        ? `Copia firmada enviada al cliente (${para.join(", ")})${adjunto ? " con el PDF adjunto" : " — sin PDF, solo el enlace"}.`
        : "Copia firmada NO enviada: ni la ficha ni quien firmó tienen correo. Hay que hacerle llegar el enlace de su copia.");
    }
  } catch (e) {
    logger.error("[copiaFirmada] fallo enviando la copia", { sid, message: e.message });
    fin.error = String(e.message || e).slice(0, 300);
  }

  // 4 · Cómo terminó. Si esto falla queda 'en_curso': se ve y no se repite.
  try { await ref.update({ copia_cliente: fin }); }
  catch (e) { logger.warn("[copiaFirmada] resultado no guardado", { sid, message: e.message }); }
  return fin;
}

module.exports = { enviarCopia, URL_DIAS, INLINE_MAX_BYTES };

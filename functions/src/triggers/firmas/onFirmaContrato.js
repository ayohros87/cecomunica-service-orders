// Firma digital del contrato (2026-08-28) — el ejecutor de firma_solicitudes.
//
// Flujo: el vendedor genera el ENLACE (doc con id-portador + snapshot del
// contrato), el cliente lo abre sin sesión, dibuja su firma y declara quién
// es. Este trigger reacciona a las dos transiciones:
//
//   pendiente → firmado (la firma del cliente, escrita por rules públicas):
//     · firmante COINCIDE con el representante registrado (lib/firmas —
//       la cédula manda) → el contrato se marca firmado digital y, si estaba
//       'aprobado', pasa a 'activo' EN EL MISMO ACTO (onContratoActivado
//       estampa la verificación HMAC + QR como con cualquier activación).
//       Correo informativo a ventas + vendedor.
//     · NO coincide (apoderado, gerente, representante desactualizado) → la
//       firma queda REGISTRADA con todo su rastro y el contrato en
//       "firmado — pendiente de validar firmante": correo a ventas con el
//       contraste y el visto bueno se da desde la ficha (Centro).
//
//   validacion → aceptado (ventas, autenticado): activa el contrato y, si se
//     marcó actualizar_ficha, corrige el representante en clientes/ — cada
//     trámite deja el directorio mejor que como lo encontró.
//
// La foto de WhatsApp queda como respaldo (contratos-upload con multi-foto).
const { onDocumentUpdated } = require("firebase-functions/v2/firestore");
const logger = require("firebase-functions/logger");
const { admin, db } = require("../../lib/admin");
const { firmanteCoincide, hashFirma, etiquetaDocumento } = require("../../lib/firmas");
const { resumenAnexoHtml, destinatariosCopia } = require("../../domain/constanciaFirma");
const G = require("../../lib/gestiones");
const { APP_BASE_URL } = require("../../lib/inventario");

// Documento que autoriza a un firmante distinto al representante (poder,
// Registro Público, acta — obligatorio en /firmar/ desde el 2026-09-24).
// Espejo de las etiquetas de public/js/domain/firmante.js.
const ETIQUETA_AUTORIZACION = {
  poder: "Poder", registro_publico: "Certificado del Registro Público",
  acta: "Acta de junta directiva", otro: "Otro documento",
};
// Tipo con el que entra al expediente del cliente (ClienteDocumentosService.TIPOS).
const TIPO_EXPEDIENTE = { poder: "poder", registro_publico: "registro_publico" };

// Al aceptar al firmante, su documento de autorización se COPIA al expediente
// legal del cliente: la próxima vez que firme, ya consta. Best-effort — la
// copia nunca frena la activación. Idempotente por id derivado del sid.
async function copiarAutorizacionAlExpediente(sid, s) {
  const f = s.firma || {};
  if (!f.autorizacion_path || !s.cliente_id) return;
  if (!String(f.autorizacion_path).startsWith(`firmas_identidad/${sid}/`)) return;
  try {
    const docId = `firma-${sid}`;
    const docRef = db.collection("clientes").doc(s.cliente_id).collection("documentos").doc(docId);
    if ((await docRef.get()).exists) return;
    const ext = f.autorizacion_content_type === "application/pdf" ? "pdf" : "jpg";
    const destino = `clientes_documentos/${s.cliente_id}/${docId}.${ext}`;
    await admin.storage().bucket().file(f.autorizacion_path).copy(destino);
    await docRef.set({
      tipo: TIPO_EXPEDIENTE[f.autorizacion_tipo] || "otro",
      nombre_archivo: `${ETIQUETA_AUTORIZACION[f.autorizacion_tipo] || "Autorización"} — ${f.nombre || "firmante"}.${ext}`,
      storage_path: destino,
      content_type: f.autorizacion_content_type || null,
      size: null,
      subido_por: s.validado_por_uid || null,
      subido_en: admin.firestore.FieldValue.serverTimestamp(),
      deleted: false,
      origen: { firma_solicitud: sid, firmante: f.nombre || "", tipo_declarado: f.autorizacion_tipo || "otro" },
    });
  } catch (e) {
    logger.warn("[onFirmaContrato] autorización no copiada al expediente", { sid, message: e.message });
  }
}

// La cédula que el REPRESENTANTE fotografía al firmar también es la "copia de
// cédula del representante legal" que pide el expediente (decisión de Alberto,
// 2026-11-25): se copia allá y el cliente no tiene que mandarla aparte.
//
// Solo cuando el firmante lo AUTORIZÓ: hasta el 2026-11-25 el consentimiento
// de /firmar/ decía "únicamente para verificar mi identidad como firmante de
// este documento", así que las firmas hechas con ese texto NO se copian (ni
// se hace backfill). Desde ese día el texto agrega "y para el expediente de
// mi empresa como cliente" (aprobado por Alberto) y la página estampa
// `firma.consent_expediente: true`; sin esa marca aquí no pasa nada.
//
// Y solo si quien firmó ES el representante registrado (o pasó a serlo al
// aceptarlo con "actualizar la ficha"): la cédula de un apoderado no es la del
// representante. Entra "por revisar", como todo lo que no subió el personal.
// Best-effort e idempotente por id derivado del sid.
async function copiarCedulaAlExpediente(sid, s) {
  const f = s.firma || {};
  if (f.consent_expediente !== true || !f.cedula_path || !s.cliente_id) return false;
  if (!String(f.cedula_path).startsWith(`firmas_identidad/${sid}/`)) return false;
  try {
    const docId = `cedula-firma-${sid}`;
    const docRef = db.collection("clientes").doc(s.cliente_id).collection("documentos").doc(docId);
    if ((await docRef.get()).exists) return false;
    const destino = `clientes_documentos/${s.cliente_id}/${docId}.jpg`;
    await admin.storage().bucket().file(f.cedula_path).copy(destino);
    await docRef.set({
      tipo: "cedula_representante",
      nombre_archivo: `Cédula — ${f.nombre || "representante"} (firma ${s.contrato_id || s.gestion_id || ""}).jpg`,
      storage_path: destino,
      content_type: "image/jpeg",
      size: null,
      subido_por: null,
      subido_en: admin.firestore.FieldValue.serverTimestamp(),
      deleted: false,
      origen: { cliente: true, firma_solicitud: sid, nombre: f.nombre || "", cedula_de_firma: true },
      revision: { estado: "pendiente" },
    });
    return true;
  } catch (e) {
    logger.warn("[onFirmaContrato] cédula no copiada al expediente", { sid, error: e.message });
    return false;
  }
}

async function activarContrato(sid, s, extraFirmado = {}) {
  const cRef = db.collection("contratos").doc(s.contrato_doc_id);
  const cSnap = await cRef.get();
  if (!cSnap.exists) { logger.error("[onFirmaContrato] contrato no existe", { sid }); return null; }
  const c = cSnap.data();
  const ahora = admin.firestore.Timestamp.now();
  const f = s.firma || {};
  const hash = hashFirma({
    contrato_id: c.contrato_id || s.contrato_doc_id,
    firmante_nombre: f.nombre, firmante_cedula: f.cedula,
    firmado_at: f.firmado_at?.toDate ? f.firmado_at.toDate().toISOString() : String(f.firmado_at || ""),
    total_mensual: c.total_mensual,
    texto_version: s.documento?.texto_version || null,
  });
  const upd = {
    firmado: true,
    firmado_tipo: "digital",
    firmado_fecha: ahora,
    firmado_digital: {
      solicitud_id: sid,
      firmante_nombre: f.nombre || "",
      firmante_cedula: f.cedula || "",
      firmante_cargo: f.cargo || "",
      firmado_at: f.firmado_at || ahora,
      hash,
      // La versión del texto legal que el firmante leyó (copia congelada en
      // la solicitud); null = firma anterior al congelado (solo resumen).
      texto_version: s.documento?.texto_version || null,
      coincide_representante: s.firmante_coincide !== false,
      ...extraFirmado,
    },
    firmado_pendiente_validacion: admin.firestore.FieldValue.delete(),
    firma_solicitud_estado: "activado",
    fecha_modificacion: new Date(),
  };
  if (c.estado === "aprobado") {
    upd.estado_previo = c.estado;
    upd.estado = "activo";
    upd.fecha_activacion = ahora;
  }
  await cRef.update(upd);
  return { c, hash };
}

// Anexo de aumento firmado digitalmente: la transición pendiente_firma →
// pendiente_bodega + cierre.firma es EXACTAMENTE la que onGestionWrite (B3)
// espera — él aplica las líneas al contrato y avisa a bodega; aquí solo se
// registra la firma con su rastro.
async function aplicarAnexo(sid, s, extraFirma = {}) {
  const gRef = db.collection("gestiones").doc(s.gestion_id);
  const gSnap = await gRef.get();
  if (!gSnap.exists) { logger.error("[onFirmaContrato] gestión del anexo no existe", { sid }); return null; }
  const g = gSnap.data();
  const f = s.firma || {};
  const hash = hashFirma({
    contrato_id: `${s.gestion_id}|${s.contrato_id || ""}`,
    firmante_nombre: f.nombre, firmante_cedula: f.cedula,
    firmado_at: f.firmado_at?.toDate ? f.firmado_at.toDate().toISOString() : String(f.firmado_at || ""),
    total_mensual: s.resumen?.total_mensual,
    texto_version: s.documento?.texto_version || null,
  });
  const upd = {
    "cierre.firma": true,
    anexo_firma_digital: {
      solicitud_id: sid,
      firmante_nombre: f.nombre || "",
      firmante_cedula: f.cedula || "",
      firmante_cargo: f.cargo || "",
      firmado_at: f.firmado_at || admin.firestore.Timestamp.now(),
      hash,
      texto_version: s.documento?.texto_version || null,
      coincide_representante: s.firmante_coincide !== false,
      ...extraFirma,
    },
    firma_solicitud_estado: "activado",
    firma_pendiente_validacion: admin.firestore.FieldValue.delete(),
  };
  if (g.estado === "pendiente_firma") upd.estado = "pendiente_bodega";
  await gRef.update(upd);
  await G.registrarEvento(s.gestion_id, "firma",
    `Anexo firmado DIGITALMENTE por ${f.nombre || "—"} (${etiquetaDocumento(f.doc_tipo)} ${f.cedula || "—"}) — hash ${hash.slice(0, 12)}…; pasa a bodega.`);
  return { g, hash };
}

async function correo(to, cc, subject, cuerpo, ctaUrl, ctaLabel, meta) {
  try {
    await G.encolarCorreo({ to, cc, subject, preheader: subject, bodyContent: cuerpo, ctaUrl, ctaLabel, meta });
  } catch (e) { logger.warn("[onFirmaContrato] correo no encolado", { message: e.message }); }
}

// La COPIA del cliente (2026-09-01, pedido de Alberto) ya no sale de aquí: desde
// el 2026-11-30 la manda onFirmaCopiaCliente cuando la solicitud queda
// 'activado', con el PDF adjunto (lib/copiaFirmada.js). Aquí solo se le cuenta
// a ventas a dónde va — o que no hay a dónde: antes eso quedaba en un log y
// nadie se enteraba de que el cliente no recibió su copia.
async function avisoCopiaHtml(sid, s) {
  try {
    const cli = s.cliente_id ? await db.collection("clientes").doc(s.cliente_id).get() : null;
    const para = destinatariosCopia(cli?.exists ? cli.data() : null, s.firma);
    if (para.length) {
      return `<p style="margin:10px 0 0;font:13px/1.5 Arial,sans-serif;color:#374151;">La copia firmada, con el PDF
        adjunto, le llega al cliente a: <b>${para.map(G.escapeHtml).join(", ")}</b>. Ventas recibe ese mismo correo en copia oculta.</p>`;
    }
    return `<p style="margin:10px 0 0;font:13px/1.5 Arial,sans-serif;color:#92400e;"><b>El cliente no recibió su copia:</b>
      la ficha no tiene correo y quien firmó no dejó uno. Hazle llegar este enlace, que es su copia:
      ${G.escapeHtml(`${APP_BASE_URL}/firmar/?s=${sid}`)}</p>`;
  } catch (e) {
    logger.warn("[onFirmaContrato] aviso de la copia no armado", { sid, message: e.message });
    return "";
  }
}

const fn = onDocumentUpdated(
  { document: "firma_solicitudes/{sid}", region: "us-central1" },
  async (event) => {
    const before = event.data.before?.data() || {};
    const after  = event.data.after?.data()  || {};
    const sid = event.params.sid;
    const ref = event.data.after.ref;

    // ── Firma recibida ──
    if (before.estado === "pendiente" && after.estado === "firmado") {
      try {
        const coincide = firmanteCoincide(after.representante, after.firma);
        const ventas = await G.aprobacionesTo();
        const vendedor = await G.vendedorEmailDeCliente(after.cliente_id);
        const urlFicha = `${APP_BASE_URL}/clientes/centro.html?id=${encodeURIComponent(after.cliente_id || "")}`;
        const f = after.firma || {};
        const tabla = G.tablaHtml(["", "Registrado", "Firmó"], [
          ["Nombre", G.escapeHtml(after.representante?.nombre || "—"), G.escapeHtml(f.nombre || "—")],
          ["Documento", G.escapeHtml(after.representante?.cedula || "—"), G.escapeHtml(f.cedula || "—")],
          ["Cargo", "representante legal", G.escapeHtml(f.cargo || "—")],
        ]);
        const autHtml = f.autorizacion_path
          ? `<p style="margin:10px 0 0;font:14px/1.5 Arial,sans-serif;">Adjuntó el documento que lo autoriza:
               <b>${G.escapeHtml(ETIQUETA_AUTORIZACION[f.autorizacion_tipo] || "documento de autorización")}</b>
               — se revisa en la ventana de validar, junto con su cédula y el expediente del cliente.</p>`
          : `<p style="margin:10px 0 0;font:14px/1.5 Arial,sans-serif;color:#92400e;"><b>No adjuntó documento
               de autorización.</b> Para aceptarlo hay que escribir el motivo.</p>`;

        // ── Anexo de aumento ──
        if (after.tipo === "anexo_aumento") {
          if (coincide) {
            const r = await aplicarAnexo(sid, { ...after, firmante_coincide: true });
            await ref.update({ estado: "activado", firmante_coincide: true, hash: r?.hash || null,
              procesado_at: admin.firestore.FieldValue.serverTimestamp() });
            await correo(ventas, vendedor, `Anexo ${after.gestion_id} FIRMADO digitalmente — ${after.cliente_nombre || ""}`,
              `<h2 style="margin:0 0 12px;font:700 22px Arial,sans-serif;color:#065F46;">Anexo de aumento firmado</h2>
               <p style="margin:0 0 12px;font:14px/1.5 Arial,sans-serif;">
                 El anexo <b>${G.escapeHtml(after.gestion_id || "")}</b> al contrato <b>${G.escapeHtml(after.contrato_id || "")}</b>
                 de <b>${G.escapeHtml(after.cliente_nombre || "—")}</b> fue firmado digitalmente por
                 <b>${G.escapeHtml(f.nombre || "—")}</b> — coincide con el representante registrado.
                 ${after.es_ajuste
                   ? "El ajuste de tarifa/servicios se aplicó al contrato — no requiere bodega ni entrega."
                   : after.es_regularizacion
                   ? "Los equipos (ya en poder del cliente) quedaron amarrados al contrato — sin bodega ni entrega."
                   : "Las líneas se aplicaron al contrato y Bodega ya tiene la asignación en su bandeja."}</p>
               ${resumenAnexoHtml(after)}
               ${await avisoCopiaHtml(sid, after)}`,
              urlFicha, "Abrir la ficha del cliente", { firma_solicitud: sid, resultado: "activado" });
            await copiarCedulaAlExpediente(sid, after);
            logger.info("[onFirmaContrato] anexo firmado", { sid, gestion: after.gestion_id });
          } else {
            await ref.update({ estado: "validacion", firmante_coincide: false,
              procesado_at: admin.firestore.FieldValue.serverTimestamp() });
            await db.collection("gestiones").doc(after.gestion_id).update({
              firma_pendiente_validacion: true,
              firma_solicitud_id: sid,
              firma_solicitud_estado: "validacion",
            });
            await correo(ventas, vendedor, `Validar firmante: anexo ${after.gestion_id} firmado por persona distinta al representante`,
              `<h2 style="margin:0 0 12px;font:700 22px Arial,sans-serif;color:#92400e;">Firma del anexo recibida — falta validar al firmante</h2>
               <p style="margin:0 0 12px;font:14px/1.5 Arial,sans-serif;">
                 El anexo <b>${G.escapeHtml(after.gestion_id || "")}</b> de <b>${G.escapeHtml(after.cliente_nombre || "—")}</b>
                 fue firmado, pero el firmante <b>no coincide</b> con el representante registrado. Se aplica cuando
                 ventas acepte al firmante (botón en el expediente de la gestión).</p>
               ${tabla}
               ${autHtml}
               <p style="margin:12px 0 4px;font:14px Arial,sans-serif;"><b>Qué contiene el anexo:</b></p>
               ${resumenAnexoHtml(after)}`,
              urlFicha, "Revisar y aceptar firmante", { firma_solicitud: sid, resultado: "validacion" });
            logger.info("[onFirmaContrato] anexo en validación", { sid, gestion: after.gestion_id });
          }
          return null;
        }

        if (coincide) {
          const r = await activarContrato(sid, { ...after, firmante_coincide: true });
          await ref.update({ estado: "activado", firmante_coincide: true, hash: r?.hash || null,
            procesado_at: admin.firestore.FieldValue.serverTimestamp() });
          await correo(ventas, vendedor, `Contrato ${after.contrato_id} FIRMADO digitalmente y activado — ${after.cliente_nombre || ""}`,
            `<h2 style="margin:0 0 12px;font:700 22px Arial,sans-serif;color:#065F46;">Contrato firmado y activado</h2>
             <p style="margin:0 0 12px;font:14px/1.5 Arial,sans-serif;">
               <b>${G.escapeHtml(after.contrato_id || "")}</b> de <b>${G.escapeHtml(after.cliente_nombre || "—")}</b> fue firmado
               digitalmente por <b>${G.escapeHtml(f.nombre || "—")}</b> (${etiquetaDocumento(f.doc_tipo)} ${G.escapeHtml(f.cedula || "—")}) — coincide con el
               representante registrado — y quedó <b>activo</b>. La firma, el rastro y el sello de verificación quedaron en el contrato.</p>
             ${resumenAnexoHtml(after)}
             ${await avisoCopiaHtml(sid, after)}`,
            urlFicha, "Abrir la ficha del cliente", { firma_solicitud: sid, resultado: "activado" });
          await copiarCedulaAlExpediente(sid, after);
          logger.info("[onFirmaContrato] firmado y activado", { sid, contrato: after.contrato_id });
        } else {
          await ref.update({ estado: "validacion", firmante_coincide: false,
            procesado_at: admin.firestore.FieldValue.serverTimestamp() });
          await db.collection("contratos").doc(after.contrato_doc_id).update({
            firmado_pendiente_validacion: true,
            firma_solicitud_id: sid,
            firma_solicitud_estado: "validacion",
            fecha_modificacion: new Date(),
          });
          await correo(ventas, vendedor, `Validar firmante: contrato ${after.contrato_id} firmado por persona distinta al representante`,
            `<h2 style="margin:0 0 12px;font:700 22px Arial,sans-serif;color:#92400e;">Firma recibida — falta validar al firmante</h2>
             <p style="margin:0 0 12px;font:14px/1.5 Arial,sans-serif;">
               El contrato <b>${G.escapeHtml(after.contrato_id || "")}</b> de <b>${G.escapeHtml(after.cliente_nombre || "—")}</b>
               fue firmado digitalmente, pero el firmante <b>no coincide</b> con el representante legal registrado.
               La firma quedó registrada con su rastro completo; el contrato se activa cuando ventas acepte al firmante
               (botón en la ficha del cliente, vista del contrato).</p>
             ${tabla}
             ${autHtml}
             <p style="margin:12px 0 4px;font:14px Arial,sans-serif;"><b>Qué contiene el contrato:</b></p>
             ${resumenAnexoHtml(after)}`,
            urlFicha, "Revisar y aceptar firmante", { firma_solicitud: sid, resultado: "validacion" });
          logger.info("[onFirmaContrato] firma en validación", { sid, contrato: after.contrato_id });
        }
      } catch (e) {
        logger.error("[onFirmaContrato] fallo procesando la firma", { sid, message: e.message });
      }
      return null;
    }

    // ── Ventas aceptó al firmante ──
    if (before.estado === "validacion" && after.estado === "aceptado") {
      try {
        // Con qué se sostuvo la aceptación queda en el rastro del documento.
        const extra = {
          validado_por_uid: after.validado_por_uid || null,
          ...(after.validacion_motivo ? { validacion_motivo: String(after.validacion_motivo).slice(0, 500) } : {}),
          ...(after.firma?.autorizacion_path ? { autorizacion_tipo: after.firma.autorizacion_tipo || "otro" } : {}),
        };
        const r = after.tipo === "anexo_aumento"
          ? await aplicarAnexo(sid, { ...after, firmante_coincide: false }, extra)
          : await activarContrato(sid, { ...after, firmante_coincide: false }, extra);
        await ref.update({ estado: "activado", hash: r?.hash || null,
          procesado_at: admin.firestore.FieldValue.serverTimestamp() });
        await copiarAutorizacionAlExpediente(sid, after);
        if (after.actualizar_ficha === true && after.cliente_id && after.firma?.nombre) {
          // El directorio se corrige solo: el firmante aceptado pasa a ser el
          // representante registrado del cliente.
          await db.collection("clientes").doc(after.cliente_id).update({
            representante: after.firma.nombre,
            representante_cedula: after.firma.cedula || "",
            // Qué documento declaró (2026-09-18). Las firmas viejas no lo
            // traen: ahí la ficha conserva el tipo que ya tenía.
            ...(["cedula", "pasaporte"].includes(after.firma.doc_tipo)
              ? { representante_doc_tipo: after.firma.doc_tipo } : {}),
          }).catch((e) => logger.warn("[onFirmaContrato] ficha no actualizada", { message: e.message }));
          // El firmante aceptado pasó a ser el representante: su cédula es la del expediente.
          await copiarCedulaAlExpediente(sid, after);
        }
        const vendedor = await G.vendedorEmailDeCliente(after.cliente_id);
        const ventas = await G.aprobacionesTo();
        const esAnexo = after.tipo === "anexo_aumento";
        await correo(ventas, vendedor,
          esAnexo ? `Anexo ${after.gestion_id} APLICADO — firmante validado`
                  : `Contrato ${after.contrato_id} ACTIVADO — firmante validado`,
          `<h2 style="margin:0 0 12px;font:700 22px Arial,sans-serif;color:#065F46;">Firmante validado</h2>
           <p style="margin:0 0 12px;font:14px/1.5 Arial,sans-serif;">
             Ventas aceptó a <b>${G.escapeHtml(after.firma?.nombre || "—")}</b> como firmante
             ${esAnexo
               ? `del anexo <b>${G.escapeHtml(after.gestion_id || "")}</b> al contrato <b>${G.escapeHtml(after.contrato_id || "")}</b>${after.es_ajuste ? " (ajuste de tarifa/servicios — sin bodega)" : after.es_regularizacion ? " (regularización — sin bodega)" : ": las líneas se aplicaron y Bodega ya tiene la asignación"}.`
               : `del contrato <b>${G.escapeHtml(after.contrato_id || "")}</b> de <b>${G.escapeHtml(after.cliente_nombre || "—")}</b>; el contrato quedó <b>activo</b>.`}
             ${after.actualizar_ficha ? " La ficha del cliente se actualizó con el nuevo representante." : ""}</p>
           ${resumenAnexoHtml(after)}
           ${await avisoCopiaHtml(sid, after)}`,
          `${APP_BASE_URL}/clientes/centro.html?id=${encodeURIComponent(after.cliente_id || "")}`,
          "Abrir la ficha del cliente", { firma_solicitud: sid, resultado: "aceptado" });
        logger.info("[onFirmaContrato] firmante aceptado y contrato activado", { sid, contrato: after.contrato_id });
      } catch (e) {
        logger.error("[onFirmaContrato] fallo aceptando firmante", { sid, message: e.message });
      }
      return null;
    }

    return null;
  }
);

fn._interno = { copiarCedulaAlExpediente };
module.exports = fn;

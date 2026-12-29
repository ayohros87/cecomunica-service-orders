// Recordatorio de lunes a viernes, 8:00 a. m.: a cada quien, lo que espera su
// revisión o su aprobación desde el día anterior en Solicitudes de pago,
// Compras, Caja menuda, Contratos, Gestiones y Cotizaciones. Un correo por persona (mail_queue → onMailQueued).
// Quien da la aprobación final de los pagos (empresa/solicitudes_pago.aprobador_uid)
// lo recibe todos los días hábiles, aunque no tenga nada.
//
// La decisión —a quién, qué y desde cuándo— vive en
// domain/recordatorioAprobaciones.js; aquí solo se lee y se encola. No escribe
// en los documentos: mientras algo siga esperando, vuelve a salir al día
// hábil siguiente.
//
// retryCount 0: un reintento después de encolar la mitad repetiría correos.

const { onSchedule } = require("firebase-functions/v2/scheduler");
const logger = require("firebase-functions/logger");
const { FieldValue } = require("firebase-admin/firestore");
const { db } = require("../../lib/admin");
const { APP_BASE_URL } = require("../../lib/inventario");
const R = require("../../domain/recordatorioAprobaciones");

const deSnap = (s) => s.docs.map((d) => ({ id: d.id, ...d.data() }));

async function leer() {
  const [sp, oc, cm, ct, ge, co, cfgP, cfgC, us] = await Promise.all([
    db.collection("solicitudes_pago").where("estado", "in", ["revision", "aprobacion"]).get(),
    db.collection("compras").where("estado", "==", "aprobacion").get(),
    db.collection("caja_menuda").where("estado", "==", "solicitado").get(),
    db.collection("contratos").where("estado", "==", "pendiente_aprobacion").get(),
    db.collection("gestiones").where("estado", "==", "pendiente_aprobacion").get(),
    db.collection("cotizaciones").where("estado", "==", "borrador").where("requiere_aprobacion", "==", true).get(),
    db.collection("empresa").doc("solicitudes_pago").get(),
    db.collection("empresa").doc("compras").get(),
    db.collection("usuarios").get(),
  ]);
  const usuarios = {};
  us.forEach((d) => { const u = d.data() || {}; usuarios[d.id] = { email: u.email || "", nombre: u.nombre || "", rol: u.rol || "", activo: u.activo }; });
  return {
    solicitudes: deSnap(sp), ordenes: deSnap(oc), gastos: deSnap(cm),
    contratos: deSnap(ct), gestiones: deSnap(ge), cotizaciones: deSnap(co),
    cfgPagos: cfgP.exists ? cfgP.data() : {}, cfgCompras: cfgC.exists ? cfgC.data() : {},
    usuarios,
  };
}

async function correr(ahora = new Date()) {
  const datos = await leer();
  const personas = R.pendientes({ ahora, ...datos, diarios: [datos.cfgPagos.aprobador_uid] });
  let enviados = 0;
  for (const p of personas) {
    try {
      const c = R.correo(p, APP_BASE_URL);
      await db.collection("mail_queue").add({
        to: p.email,
        cc: null,
        subject: c.subject,
        preheader: c.preheader,
        bodyContent: c.bodyContent,
        ctaUrl: c.ctaUrl,
        ctaLabel: c.ctaLabel,
        text: c.text,
        meta: {
          created_at: FieldValue.serverTimestamp(),
          source: "recordatorioAprobaciones",
          uid: p.uid,
          total: c.total,
          grupos: c.grupos,
        },
        createdAt: FieldValue.serverTimestamp(),
        status: "queued",
      });
      enviados++;
    } catch (e) {
      logger.error("[recordatorioAprobaciones] no se pudo encolar", { uid: p.uid, message: e.message });
    }
  }
  logger.info("[recordatorioAprobaciones] fin", {
    enRevisionOAprobacion: datos.solicitudes.length, ordenes: datos.ordenes.length, gastos: datos.gastos.length,
    // Leídos, con los eliminados incluidos (el dominio los descarta).
    contratos: datos.contratos.length, gestiones: datos.gestiones.length, cotizaciones: datos.cotizaciones.length,
    personas: personas.length, enviados,
  });
  return { personas: personas.length, enviados };
}

const fn = onSchedule(
  {
    schedule: "0 8 * * 1-5",
    timeZone: "America/Panama",
    region: "us-central1",
    retryCount: 0,
  },
  async () => { await correr(); return null; }
);
fn._interno = { correr, leer };
module.exports = fn;

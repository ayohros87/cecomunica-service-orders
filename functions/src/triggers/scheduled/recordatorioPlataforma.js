// Recordatorio de lunes a viernes, 8:00 a. m.: a quien atiende la plataforma
// PoC, las solicitudes que esperan desde el día anterior (pendientes y las que
// el taller devolvió porque no coinciden), con copia a quien supervisa
// (empresa/config.plataforma_copia). UN correo (mail_queue → onMailQueued).
//
// La decisión —qué entra y cómo se dice— vive en
// domain/recordatorioPlataforma.js; aquí solo se lee y se encola. No escribe
// en las solicitudes: mientras algo siga esperando, vuelve a salir al día
// hábil siguiente.
//
// retryCount 0: un reintento después de encolar repetiría el correo.

const { onSchedule } = require("firebase-functions/v2/scheduler");
const logger = require("firebase-functions/logger");
const { FieldValue } = require("firebase-admin/firestore");
const { db } = require("../../lib/admin");
const { APP_BASE_URL } = require("../../lib/inventario");
const P = require("../../domain/solicitudPlataforma");
const R = require("../../domain/recordatorioPlataforma");

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Sin nadie configurado, la cola es de administración (igual que los avisos).
async function administradores() {
  const snap = await db.collection("usuarios").where("rol", "==", "administrador").get();
  const out = [];
  snap.forEach((d) => {
    const u = d.data() || {};
    const e = P.correo(u.email);
    if (u.activo !== false && EMAIL_RE.test(e)) out.push(e);
  });
  return [...new Set(out)];
}

async function correr(ahora = new Date()) {
  const [ab, cSnap] = await Promise.all([
    db.collection("solicitudes_plataforma").where("abierta", "==", true).get(),
    db.collection("empresa").doc("config").get(),
  ]);
  const solicitudes = ab.docs.map((d) => ({ id: d.id, ...d.data() }));
  const c = R.correo({ ahora, solicitudes, baseUrl: APP_BASE_URL });
  if (!c) {
    logger.info("[recordatorioPlataforma] nada espera desde ayer", { abiertas: solicitudes.length });
    return { enviados: 0, total: 0 };
  }
  const cfg = cSnap.exists ? cSnap.data() : {};
  let to = P.responsables(cfg);
  if (!to.length) to = await administradores();
  if (!to.length) {
    logger.warn("[recordatorioPlataforma] sin destinatarios", { total: c.total });
    return { enviados: 0, total: c.total };
  }
  const cc = R.copia(cfg).filter((e) => !to.includes(e));
  await db.collection("mail_queue").add({
    to: to.join(","),
    cc: cc.length ? cc.join(",") : null,
    subject: c.subject,
    preheader: c.preheader,
    bodyContent: c.bodyContent,
    ctaUrl: c.ctaUrl,
    ctaLabel: c.ctaLabel,
    text: c.text,
    meta: { created_at: FieldValue.serverTimestamp(), source: "recordatorioPlataforma", total: c.total, mas_viejo: c.masViejo },
    createdAt: FieldValue.serverTimestamp(),
    status: "queued",
  });
  logger.info("[recordatorioPlataforma] fin", { abiertas: solicitudes.length, total: c.total, masViejo: c.masViejo, to: to.length, cc: cc.length });
  return { enviados: 1, total: c.total };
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
fn._interno = { correr };
module.exports = fn;

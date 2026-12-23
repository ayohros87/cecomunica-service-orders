/**
 * corrige-representante-falcon-SERV20261118-01.js
 *
 * Karla Ferrer (2026-12-22, a pedido de Elvia): el contrato SERV20261118-01 de
 * FALCON SERVICIOS INTEGRALES, S.A. se confeccionó con Sharon Engel Osorio como
 * representante legal; después Andrea registró en la ficha a Carlos Grajales
 * como el nuevo. Piden corregirlo en el contrato ya creado para que el cliente
 * firme sin anularlo y hacer otro.
 *
 * El documento del contrato y la solicitud de firma leen el representante del
 * CONTRATO (y solo si falta, de la ficha): por eso se copian a él los tres
 * campos de la ficha. `representante_validacion` del contrato se deja como
 * está (es el registro de lo que validó Elvia al crearlo) y se agrega
 * `representante_correccion` con el antes, el después y el motivo.
 *
 * Solo corre si el contrato sigue aprobado y SIN firmar, sin una solicitud de
 * firma pendiente, y con el representante viejo. Idempotente. No manda correos:
 * la firma se vuelve a enviar desde el Centro (la anterior quedó cancelada).
 *
 * USAGE (desde functions/):
 *   node scripts/corrige-representante-falcon-SERV20261118-01.js          # dry-run
 *   node scripts/corrige-representante-falcon-SERV20261118-01.js --write
 */
const admin = require("firebase-admin");
admin.initializeApp({ projectId: "cecomunica-service-orders" });
const db = admin.firestore();

const WRITE = process.argv.includes("--write");
const CONTRATO_DOC = "2KzogcydINTXawVQlFLx";
const CONTRATO_ID = "SERV20261118-01";
const VIEJO = "Sharon Engel Osorio";
const POR = "script:corrige-representante-falcon-SERV20261118-01";
const MOTIVO = "Correo de Karla Ferrer (2026-12-22, a pedido de Elvia): la ficha del cliente ya tiene al representante vigente "
  + "(lo registró Andrea); se corrige en el contrato antes de enviarlo a firmar.";
const norm = (s) => String(s || "").trim().replace(/\s+/g, " ").toLowerCase();

(async () => {
  const cRef = db.collection("contratos").doc(CONTRATO_DOC);
  const c = (await cRef.get()).data();
  if (!c || c.contrato_id !== CONTRATO_ID) throw new Error("No es el contrato esperado");
  const cli = (await db.collection("clientes").doc(c.cliente_id).get()).data() || {};
  const nuevo = {
    representante: cli.representante || "",
    representante_cedula: cli.representante_cedula || "",
    representante_doc_tipo: cli.representante_doc_tipo || "cedula",
  };
  console.log(`Contrato ${CONTRATO_ID} · ${c.cliente_nombre} · estado ${c.estado} · firma ${c.firma_solicitud_estado || "—"}`);
  console.log(`   en el contrato: ${c.representante} (${c.representante_cedula})`);
  console.log(`   en la ficha:    ${nuevo.representante} (${nuevo.representante_cedula})`);

  if (norm(c.representante) === norm(nuevo.representante) && norm(c.representante_cedula) === norm(nuevo.representante_cedula)) {
    console.log("\nYa estaba hecho."); process.exit(0);
  }
  if (norm(c.representante) !== norm(VIEJO)) throw new Error("El contrato ya no tiene al representante viejo: se revisa a mano");
  if (!nuevo.representante || !nuevo.representante_cedula || norm(nuevo.representante) === norm(VIEJO)) {
    throw new Error("La ficha no tiene un representante nuevo completo: se revisa a mano");
  }
  if (c.estado !== "aprobado" || c.firmado === true || c.deleted === true) {
    throw new Error(`El contrato cambió (estado ${c.estado}, firmado ${c.firmado}): se revisa a mano`);
  }
  const pend = await db.collection("firma_solicitudes").where("contrato_doc_id", "==", CONTRATO_DOC).get();
  const vivas = pend.docs.filter((d) => ["pendiente", "por_validar", "firmado"].includes(d.data().estado));
  if (vivas.length) throw new Error(`Hay solicitudes de firma vivas: ${vivas.map((d) => `${d.id} (${d.data().estado})`).join(", ")}`);
  console.log(`   solicitudes de firma: ${pend.size} (${pend.docs.map((d) => d.data().estado).join(", ") || "ninguna"})`);

  if (!WRITE) { console.log("\nDRY-RUN — con --write se copian al contrato los tres campos de la ficha y queda la nota de corrección."); process.exit(0); }

  await cRef.update({
    ...nuevo,
    representante_correccion: {
      anterior: { representante: c.representante, representante_cedula: c.representante_cedula || "", representante_doc_tipo: c.representante_doc_tipo || "" },
      nuevo, por: POR, motivo: MOTIVO, at: admin.firestore.FieldValue.serverTimestamp(),
    },
    fecha_modificacion: admin.firestore.FieldValue.serverTimestamp(),
  });
  const d = (await cRef.get()).data();
  console.log(`\n✔ Contrato ${CONTRATO_ID}: representante ${d.representante} (${d.representante_doc_tipo} ${d.representante_cedula}).`);
  process.exit(0);
})().catch((e) => { console.error("ERROR:", e.message); process.exit(1); });

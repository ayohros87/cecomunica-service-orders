/**
 * caja-suplente.js — da, cambia o quita la suplencia de caja menuda.
 *
 * La persona conserva su rol: usuarios/{uid}.caja_suplente = { desde, hasta }
 * la hace custodia de la caja entre esas fechas y vence sola (firestore.rules
 * custodiaCaja, domain/cajaMenuda.js custodia). Fechas de Panamá, las dos
 * incluidas. Deja rastro en usuarios_audit. No manda correos.
 *
 * USAGE (desde functions/):
 *   node scripts/caja-suplente.js --email=x@y --desde=2030-01-07 --hasta=2030-02-05          # dry-run
 *   node scripts/caja-suplente.js --email=x@y --desde=2030-01-07 --hasta=2030-02-05 --write
 *   node scripts/caja-suplente.js --email=x@y --quitar --write
 */
const admin = require("firebase-admin");
admin.initializeApp({ projectId: "cecomunica-service-orders" });
const db = admin.firestore();

const arg = (k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || "").slice(k.length + 3);
const QUITAR = process.argv.includes("--quitar");
const WRITE = process.argv.includes("--write");
// Medianoche de Panamá (UTC−5 todo el año).
const dia = (iso, mas = 0) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) throw new Error("Las fechas van como AAAA-MM-DD");
  return admin.firestore.Timestamp.fromMillis(Date.parse(`${iso}T05:00:00Z`) + mas * 86400000);
};

(async () => {
  const email = arg("email").toLowerCase();
  if (!email) throw new Error("Falta --email");
  const q = await db.collection("usuarios").where("email", "==", email).get();
  if (q.size !== 1) throw new Error(`${q.size} usuarios con ese correo`);
  const ref = q.docs[0].ref;
  const u = q.docs[0].data();
  if (!QUITAR && u.activo === false) throw new Error("La cuenta está desactivada");
  const nueva = QUITAR ? null : { desde: dia(arg("desde")), hasta: dia(arg("hasta"), 1) };
  if (nueva && nueva.hasta.toMillis() <= nueva.desde.toMillis()) throw new Error("--hasta va antes que --desde");
  if (nueva && nueva.hasta.toMillis() - nueva.desde.toMillis() > 62 * 86400000) throw new Error("Una suplencia no pasa de 62 días");
  const txt = (s) => (s ? `${s.desde.toDate().toISOString()} → ${s.hasta.toDate().toISOString()}` : "ninguna");
  console.log(`${u.nombre} · rol ${u.rol} (no cambia)\n  antes: ${txt(u.caja_suplente)}\n  queda: ${txt(nueva)}`);
  if (!WRITE) { console.log("DRY-RUN: agrega --write"); process.exit(0); }
  const b = db.batch();
  b.update(ref, { caja_suplente: nueva || admin.firestore.FieldValue.delete() });
  b.set(db.collection("usuarios_audit").doc(), {
    actor_uid: "script:caja-suplente", target_uid: ref.id, action: "USUARIO_CAJA_SUPLENTE",
    before: { caja_suplente: u.caja_suplente || null }, after: { caja_suplente: nueva },
    ts: admin.firestore.FieldValue.serverTimestamp(),
  });
  await b.commit();
  console.log("✔ Hecho");
  process.exit(0);
})().catch((e) => { console.error("ERROR:", e.message); process.exit(1); });

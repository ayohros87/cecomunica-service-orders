// ingresosQbo — admin-only callable del clasificador de ingresos del informe
// ejecutivo (admin/kpi-ingresos.html).
//
//   { action: "leer", mes: "YYYY-MM" } → { renglones, facturas, notas, total }
//     Lee de QuickBooks las facturas y notas de crédito del mes (lib/ingresosQbo)
//     y guarda la foto en kpi_ingresos/{mes}/lineas/{n} (trozos de 300 renglones).
//     Reemplaza la lectura anterior; los cambios manuales del mes (overrides por
//     clave TxnId:LineId) se conservan en el doc del mes. Un mes cerrado no se
//     vuelve a leer.
//
// El token de QBO nunca toca el navegador.

const { onCall, HttpsError } = require("firebase-functions/v2/https");
const logger = require("firebase-functions/logger");
const { admin, db } = require("../lib/admin");
const { OAUTH_SECRETS } = require("../lib/quickbooks/config");
const { leerMes } = require("../lib/ingresosQbo");

const TROZO = 300;

async function requireAdmin(uid) {
  if (!uid) throw new HttpsError("unauthenticated", "Inicia sesión.");
  const snap = await db.collection("usuarios").doc(uid).get();
  const d = snap.exists ? snap.data() : null;
  if (!d || d.rol !== "administrador" || d.activo === false) {
    throw new HttpsError("permission-denied", "Solo administradores.");
  }
}

module.exports = onCall(
  { region: "us-central1", secrets: OAUTH_SECRETS, memory: "512MiB", timeoutSeconds: 120 },
  async (request) => {
    const uid = request.auth?.uid;
    await requireAdmin(uid);
    const { action, mes } = request.data || {};
    if (action !== "leer") throw new HttpsError("invalid-argument", "Acción desconocida.");
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(mes || ""))) throw new HttpsError("invalid-argument", "Mes inválido (YYYY-MM).");

    const ref = db.collection("kpi_ingresos").doc(mes);
    const actual = await ref.get();
    if (actual.exists && actual.data().cerrado) {
      throw new HttpsError("failed-precondition", "El mes está cerrado. Ábralo antes de volver a leer QuickBooks.");
    }

    let lectura;
    try {
      lectura = await leerMes(mes);
    } catch (err) {
      logger.error("[ingresosQbo] lectura", { mes, error: err.message });
      throw new HttpsError("unavailable", `No se pudo leer QuickBooks: ${err.message}`);
    }
    const { lineas, facturas, notas } = lectura;
    const total = Math.round(lineas.reduce((a, l) => a + l.imp, 0) * 100) / 100;

    // Foto nueva: borra los trozos anteriores y escribe los nuevos.
    const nTrozos = Math.ceil(lineas.length / TROZO);
    const viejos = await ref.collection("lineas").listDocuments();
    const ops = [];
    viejos.filter((d) => !(Number(d.id) < nTrozos)).forEach((d) => ops.push((b) => b.delete(d)));
    for (let i = 0; i < nTrozos; i++) {
      const parte = lineas.slice(i * TROZO, (i + 1) * TROZO);
      ops.push((b) => b.set(ref.collection("lineas").doc(String(i).padStart(3, "0")), { i, lineas: parte }));
    }
    ops.push((b) => b.set(ref, {
      mes,
      fuente: "qbo",
      leido_at: admin.firestore.FieldValue.serverTimestamp(),
      leido_por: uid,
      lectura: { renglones: lineas.length, facturas, notas, total, trozos: nTrozos },
    }, { merge: true }));
    for (let i = 0; i < ops.length; i += 400) {
      const b = db.batch();
      ops.slice(i, i + 400).forEach((op) => op(b));
      await b.commit();
    }
    logger.info("[ingresosQbo] leído", { mes, renglones: lineas.length, total });
    return { renglones: lineas.length, facturas, notas, total };
  }
);

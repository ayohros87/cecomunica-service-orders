/**
 * kadima-reposicion-cotizacion-previa-2026-12-16.js — Caso KADIMA, orden
 * 2026121001, gestión GR20261215-01 (radio 23418A0396).
 *
 * QUÉ PASÓ
 *   La jefa de taller cotizó la reposición antes de pedir el reemplazo
 *   (COT-2026-0316: $150 con 10 % → $135 + ITBMS = $144.45). El cliente la
 *   aceptó y ya se facturó. Al aprobarse el reemplazo con cargo ($180), el
 *   sistema no la vio y armó COT-2026-0321 en borrador ($180 + ITBMS). La
 *   gestión se quedó en `pendiente_cliente` y Bodega nunca recibió el aviso.
 *   Desde 72eed2ea el servidor adopta la cotización previa. Este script deja
 *   el caso como lo habría dejado ese código.
 *
 * QUÉ HACE
 *   1. COT-2026-0321 → descartada por duplicada (sin cerrar la gestión ni
 *      mandar nada a cobranza: descartar no es rechazar).
 *   2. COT-2026-0316 → cobra la gestión (gestion_ids + reposicion_adoptada).
 *   3. Gestión → se cobra en la 0316, `cobro.monto` = $135 (lo facturado; el
 *      $180 aprobado queda en `monto_aprobado_inicial`), aceptada, y pasa a
 *      `pendiente_bodega`. Ese flanco le manda a Bodega el aviso (trigger).
 *   NO toca la fila de facturación de la 0316 (ya está hecha).
 *
 * USO (desde functions/):  node scripts/kadima-reposicion-cotizacion-previa-2026-12-16.js [--execute]
 */
const admin = require("firebase-admin");
admin.initializeApp({ projectId: "cecomunica-service-orders" });
const db = admin.firestore();
const FV = admin.firestore.FieldValue;

const GID = "GR20261215-01";
const PREVIA = "dJkCItMZZR2Vih5Pv8jC"; // COT-2026-0316
const DUPLICADA = "OAiqJtbDCdtZ4VFEMevl"; // COT-2026-0321
const EXECUTE = process.argv.includes("--execute");

(async () => {
  const gRef = db.collection("gestiones").doc(GID);
  const pRef = db.collection("cotizaciones").doc(PREVIA);
  const dRef = db.collection("cotizaciones").doc(DUPLICADA);
  const [gS, pS, dS] = await Promise.all([gRef.get(), pRef.get(), dRef.get()]);
  const g = gS.data(); const p = pS.data(); const d = dS.data();

  const problemas = [];
  if (g.estado !== "pendiente_cliente") problemas.push(`la gestión está "${g.estado}"`);
  if (p.estado !== "convertida") problemas.push(`COT-2026-0316 está "${p.estado}"`);
  if (d.estado !== "borrador") problemas.push(`COT-2026-0321 está "${d.estado}"`);
  if (g.cobro?.cotizacion_doc_id !== DUPLICADA) problemas.push(`la gestión apunta a ${g.cobro?.cotizacion_doc_id}`);
  if (problemas.length) { console.log("NO SE HACE NADA:", problemas.join("; ")); process.exit(1); }

  console.log("Gestión:", GID, g.estado, "cobro:", JSON.stringify({ monto: g.cobro.monto, estado: g.cobro.estado, cot: g.cobro.cotizacion_id }));
  console.log("Se descarta:", d.cotizacion_id, d.estado, "total", d.total_con_itbms);
  console.log("Se adopta:  ", p.cotizacion_id, p.estado, "total", p.total_con_itbms);
  if (!EXECUTE) { console.log("\nEnsayo. Para aplicar: --execute"); process.exit(0); }

  const batch = db.batch();
  batch.update(dRef, {
    estado: "descartada",
    cierre_motivo: "Duplicada: la reposición ya estaba cotizada, aceptada y facturada en COT-2026-0316",
    fecha_descarte: admin.firestore.Timestamp.now(),
    descartada_por_uid: "system",
    unida_a: { cotizacion_doc_id: PREVIA, cotizacion_id: "COT-2026-0316", por_email: "system:saneo-kadima-2026-12-16" },
  });
  batch.update(pRef, { gestion_ids: FV.arrayUnion(GID), reposicion_adoptada: true });
  batch.update(gRef, {
    estado: "pendiente_bodega",
    "cierre.cotizacion": true,
    "cobro.cotizacion_doc_id": PREVIA,
    "cobro.cotizacion_id": "COT-2026-0316",
    "cobro.cotizacion_adoptada": true,
    "cobro.monto_cotizado": 135,
    "cobro.monto_aprobado_inicial": g.cobro.monto ?? null,
    "cobro.monto": 135,
    "cobro.estado": "aceptada",
    "cobro.aceptada_at": FV.serverTimestamp(),
    "cobro.aceptacion": { medio: p.aceptacion?.medio || null, nota: p.aceptacion?.nota || "", por_email: p.aceptacion?.por_email || null },
  });
  await batch.commit();

  const ev = (accion, detalle) => gRef.collection("eventos").add({
    accion, detalle, at: FV.serverTimestamp(), por_uid: "system", por_email: "system:saneo-kadima-2026-12-16",
  });
  await ev("cotizacion_reposicion_adoptada",
    "La reposición se cobra en COT-2026-0316, que el taller había hecho antes de pedir el reemplazo y el cliente ya aceptó y se facturó ($135 + ITBMS). "
    + `COT-2026-0321 ($${Number(g.cobro.monto || 0).toFixed(2)} + ITBMS), que el sistema armó al aprobarse, se descartó por duplicada. El monto queda en $135, lo facturado.`);
  await ev("reposicion_aceptada", "El cliente ya había aceptado COT-2026-0316: pasa a Bodega para asignar el radio de reposición. La facturación ya estaba hecha.");
  const after = (await gRef.get()).data();
  console.log("Hecho. Gestión:", after.estado, JSON.stringify({ monto: after.cobro.monto, estado: after.cobro.estado, cot: after.cobro.cotizacion_id }));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

// Aumento con radios que el cliente YA COMPRÓ (SHEBANDOWAN 2026-12-03).
//
// El orden no es fijo: a veces se factura primero (pedidos_venta → radios
// `vendido` con su orden de programación de venta) y el anexo del aumento va
// después. Congela:
//   1) todos vendidos → el aumento NO abre OS propia: amarra los radios al
//      contrato sin moverles el estado ni la factura, y apunta a la OS de venta;
//   2) la entrega del aumento (tramo + cierre) espera las DOS cosas: anexo
//      firmado y venta entregada, en cualquier orden; es idempotente;
//   3) mixto (vendidos + bodega) → OS del aumento solo con los de bodega;
//   4) un aumento normal (todo de bodega) sigue igual.
//
// Corre con (desde la raíz del repo):
//   firebase emulators:exec --only firestore --project demo-aumento-venta \
//     "node functions/test-emulator/aumento-via-venta.js"
const assert = require("node:assert/strict");
const admin = require("firebase-admin");

process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080";
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || "demo-aumento-venta";
admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT });
const { db } = require("../src/lib/admin");
const onGestionWrite = require("../src/triggers/gestiones/onGestionWrite");
const onOrdenWriteGestion = require("../src/triggers/gestiones/onOrdenWriteGestion");

let n = 0; const ok = (m) => { n++; console.log("  PASS", m); };
const CLI = "cli-sheb";
const CID = "contrato-prop";
const ENTREGADO = "ENTREGADO AL CLIENTE";

async function eventoGestion(gid, antes, despues) {
  const ref = db.doc(`gestiones/${gid}`);
  if (antes) await ref.set(antes); else await ref.delete();
  const before = await ref.get();
  await ref.set(despues);
  const after = await ref.get();
  await onGestionWrite.run({ data: { before, after }, params: { gid } });
}
async function cambiarGestion(gid, patch) {
  const ref = db.doc(`gestiones/${gid}`);
  const before = await ref.get();
  await ref.set(patch, { merge: true });
  const after = await ref.get();
  await onGestionWrite.run({ data: { before, after }, params: { gid } });
}
async function entregarOrden(ordenId) {
  const ref = db.doc(`ordenes_de_servicio/${ordenId}`);
  const before = await ref.get();
  await ref.set({ estado_reparacion: ENTREGADO }, { merge: true });
  const after = await ref.get();
  await onOrdenWriteGestion.run({ data: { before, after }, params: { ordenId } });
}
const g = async (gid) => (await db.doc(`gestiones/${gid}`).get()).data();
const u = async (s) => (await db.doc(`equipos_pool/${s}`).get()).data();
const osDeGestion = async (gid) => (await db.collection("ordenes_de_servicio").where("gestion.id", "==", gid).get())
  .docs.filter(d => !d.data().eliminado).map(d => ({ id: d.id, ...d.data() }));

const vendido = (serial, orden, factura = "11598") => db.doc(`equipos_pool/${serial}`).set({
  serial, serial_norm: serial, modelo_id: "p50", modelo_label: "HYT-P50", estado: "vendido",
  propiedad: "cliente", asignacion: { cliente_id: CLI, cliente_nombre: "SHEBANDOWAN" },
  venta: { factura, cliente_id: CLI, cliente_nombre: "SHEBANDOWAN", orden_programacion_id: orden },
  orden_actual_id: null,
});
const enBodega = (serial) => db.doc(`equipos_pool/${serial}`).set({
  serial, serial_norm: serial, modelo_id: "p50", modelo_label: "HYT-P50", estado: "en_bodega",
  propiedad: "cecomunica", verificado: true,
});
const ordenVenta = (id, estado) => db.doc(`ordenes_de_servicio/${id}`).set({
  tipo_de_servicio: "PROGRAMACIÓN", estado_reparacion: estado, cliente_id: CLI,
  origen_venta: { factura_qbo: "11598" }, contrato: { aplica: false }, equipos: [],
});
const aumento = (seriales, extra = {}) => ({
  tipo: "aumento", estado: "pendiente_firma", cliente_id: CLI, cliente_nombre: "SHEBANDOWAN",
  responsable_uid: "vend-1", responsable_email: "zuleika.diaz@cecomunica.com",
  aprobacion: { requiere: true, aprobado_por_email: "alberto.yohros@cecomunica.com" },
  cierre: { aprobacion: true },
  aumento: {
    contrato_doc_id: CID, contrato_id: "PROP20260731-01", duracion_meses: 18,
    lineas: [{ modelo: "HYTERA HYT-P50", modelo_id: "p50", cantidad: seriales.length, precio: 10, modalidad: "propio" }],
    seriales_asignados: seriales.map(s => ({ serial: s, pool_doc_id: s, modelo: "HYT-P50", modelo_id: "p50" })),
  },
  ...extra,
});
const sinSeriales = (a) => ({ ...a, aumento: { ...a.aumento, seriales_asignados: [] } });

(async () => {
  await db.doc(`contratos/${CID}`).set({
    contrato_id: "PROP20260731-01", tipo_contrato: "Propio", estado: "activo", cliente_id: CLI,
    equipos: [{ modelo: "HYT-P50", modelo_id: "p50", cantidad: 12, precio: 10 },
      // Línea del anexo GA1 (la deriva la firma): la entrega le estampa el tramo.
      { modelo: "HYT-P50", modelo_id: "p50", cantidad: 2, precio: 10, enmienda_id: "GA1", estado_linea: "pendiente_entrega" }],
  });

  // ── 1) Factura primero, anexo después: todos vendidos, venta sin entregar ──
  await vendido("26314A2001", "OSV1"); await vendido("26314A2002", "OSV1");
  await ordenVenta("OSV1", "COMPLETADO");
  const A1 = aumento(["26314A2001", "26314A2002"]);
  await eventoGestion("GA1", sinSeriales(A1), A1);
  let g1 = await g("GA1");
  assert.deepEqual(g1.aumento.via_venta?.ordenes, ["OSV1"]);
  assert.equal((await osDeGestion("GA1")).length, 0, "no abre OS propia");
  assert.equal(g1.ordenes?.programacion_id, "OSV1");
  assert.equal(g1.cierre?.asignacion, true);
  assert.notEqual(g1.cierre?.entrega, true);
  ok("todos vendidos → sin OS del aumento; apunta a la orden de venta");
  let v1 = await u("26314A2001");
  assert.equal(v1.estado, "vendido");
  assert.equal(v1.venta.factura, "11598");
  assert.equal(v1.asignacion?.gestion_doc_id, "GA1");
  assert.equal(v1.asignacion?.contrato_doc_id, CID);
  ok("el radio vendido se amarra al contrato sin cambiar estado ni factura");

  // Firma del anexo: la venta aún no se entrega → no hay entrega todavía.
  await cambiarGestion("GA1", { cierre: { firma: true } });
  assert.notEqual((await g("GA1")).cierre?.entrega, true);
  ok("anexo firmado pero venta sin entregar → el aumento espera");

  // Se entrega la venta → ahora sí.
  await entregarOrden("OSV1");
  g1 = await g("GA1");
  assert.equal(g1.cierre?.entrega, true);
  assert.equal(g1.cierre?.programacion, true);
  v1 = await u("26314A2001");
  assert.equal(v1.estado, "en_cliente");
  assert.equal(v1.venta.factura, "11598");
  const linea = (await db.doc(`contratos/${CID}`).get()).data().equipos.find(l => l.enmienda_id === "GA1");
  assert.equal(linea.vigencia?.duracion_meses, 18);
  assert.equal(linea.vigencia?.estado, "vigente");
  ok("venta entregada + anexo firmado → entrega del aumento con su tramo; radios en_cliente con su factura");
  const ev1 = (await db.collection("gestiones/GA1/eventos").get()).size;
  await entregarOrden("OSV1");          // eco / re-entrega
  await cambiarGestion("GA1", { notas: "eco" });
  assert.equal((await db.collection("gestiones/GA1/eventos").get()).size >= ev1, true);
  assert.equal((await g("GA1")).ordenes?.entrega_reclamada_por, "via_venta");
  ok("idempotente: el eco no repite la entrega");

  // ── 2) Orden inverso: la venta ya entregada, la firma llega de última ──
  await vendido("26314A2003", "OSV2");
  await ordenVenta("OSV2", ENTREGADO);
  const A2 = aumento(["26314A2003"]);
  await eventoGestion("GA2", sinSeriales(A2), A2);
  assert.notEqual((await g("GA2")).cierre?.entrega, true);
  ok("venta entregada sin firma → espera la firma");
  await cambiarGestion("GA2", { cierre: { firma: true } });
  assert.equal((await g("GA2")).cierre?.entrega, true);
  assert.equal((await u("26314A2003")).estado, "en_cliente");
  ok("llega la firma → entrega del aumento");

  // ── 3) Mixto: un vendido + uno de bodega → OS solo con el de bodega ──
  await vendido("26314A2004", "OSV3"); await ordenVenta("OSV3", "COMPLETADO");
  await enBodega("26314A2101");
  const A3 = aumento(["26314A2004", "26314A2101"]);
  await eventoGestion("GA3", sinSeriales(A3), A3);
  const os3 = await osDeGestion("GA3");
  assert.equal(os3.length, 1);
  assert.deepEqual(os3[0].equipos.map(e => e.serial), ["26314A2101"]);
  assert.equal((await u("26314A2101")).estado, "asignado_contrato");
  assert.equal((await u("26314A2004")).estado, "vendido");
  assert.equal((await u("26314A2004")).asignacion?.gestion_doc_id, "GA3");
  assert.equal((await g("GA3")).aumento?.via_venta, undefined);
  ok("mixto → la OS del aumento lleva solo el de bodega; el vendido sigue con su venta");

  // ── 4) Aumento normal: todo de bodega, igual que siempre ──
  await enBodega("26314A2102");
  const A4 = aumento(["26314A2102"]);
  await eventoGestion("GA4", sinSeriales(A4), A4);
  const os4 = await osDeGestion("GA4");
  assert.equal(os4.length, 1);
  assert.deepEqual(os4[0].equipos.map(e => e.serial), ["26314A2102"]);
  assert.equal((await g("GA4")).aumento?.via_venta, undefined);
  ok("aumento normal → su OS de siempre");
  await db.doc("gestiones/GA4").set({ cierre: { firma: true } }, { merge: true });
  await entregarOrden(os4[0].id);
  assert.equal((await g("GA4")).cierre?.entrega, true);
  assert.equal((await g("GA4")).ordenes?.entrega_reclamada_por, undefined);
  ok("aumento normal → al entregar su OS registra la entrega como siempre");

  console.log(`\n${n} PASS`);
  process.exit(0);
})().catch((e) => { console.error("FALLA:", e); process.exit(1); });

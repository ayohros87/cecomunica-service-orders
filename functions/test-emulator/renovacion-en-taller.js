// Renovar una cuenta con radios EN TALLER (2026-12-09, Alberto: "yes" a que
// los radios en taller entren al paso de seriales, en "Continúa").
//
// Caso real del 2026-11-25: una cuenta con sus 21 radios en_taller. El wizard
// no los listaba ("el sistema no le atribuye ningún serial"), se confirmó que
// el cliente no tenía equipos, el contrato nació sin plan y se anuló. Ahora el
// wizard los manda en el plan como cualquier otro. Esto congela, contra
// Firestore real, lo que hace el servidor con ese plan:
//   1) 'continua' sobre un radio en_taller → la fila del contrato nuevo nace y
//      onSerialWrite le cambia el CONTRATO a la ficha sin sacarla del taller
//      (el estado lo lleva la orden); queda en el kardex de quién venía;
//   2) 'continua' sobre uno en_cliente → igual que siempre;
//   3) 'reemplaza' sobre uno en_taller → aquí no pasa nada (lo ejecuta la
//      entrega) y la ficha sigue en taller, en su contrato de origen;
//   4) a la hora de la entrega no hay nada que ir a buscar: el que se
//      reemplaza ya está con nosotros.
//
// Corre con (desde la raíz del repo):
//   firebase emulators:exec --only firestore --project demo-renovacion-taller \
//     "node functions/test-emulator/renovacion-en-taller.js"
const assert = require("node:assert/strict");
const admin = require("firebase-admin");

process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080";
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || "demo-renovacion-taller";
admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT });
const { db } = require("../src/lib/admin");
const { aplicarPlanRenovacion } = require("../src/lib/planRenovacion");
const { decidirSalientes } = require("../src/lib/transicionPlanExec");
const onSerialWrite = require("../src/triggers/contratos/onSerialWrite");
assert.equal(typeof onSerialWrite.run, "function", "el trigger v2 debe exponer .run(event)");

const A = "cto-origen", B = "cto-renovacion";
const M = { id: "m1", label: "HYTERA PNC360S" };
let n = 0; const ok = (m) => { n++; console.log("  PASS", m); };
const leer = async (s) => (await db.doc(`equipos_pool/${s}`).get()).data();
const kardex = async (s) => (await db.collection(`equipos_pool/${s}/movimientos`).get()).docs.map((d) => d.data());

(async () => {
  await db.doc(`modelos/${M.id}`).set({ marca: "HYTERA", modelo: "PNC360S", estado: "N" });
  const asigA = { contrato_doc_id: A, contrato_id: "SERV20261008-01", cliente_id: "cli-1", cliente_nombre: "CLIENTE EN TALLER" };
  const ficha = (serial, estado) => db.doc(`equipos_pool/${serial}`).set({ serial, serial_norm: serial, modelo_id: M.id,
    modelo_label: M.label, condicion: "nuevo", propiedad: "cecomunica", verificado: true, estado, asignacion: asigA,
    ...(estado === "en_taller" ? { orden_actual_id: "2026112401" } : {}) });
  await ficha("TALLER0001", "en_taller");
  await ficha("TALLER0002", "en_taller");
  await ficha("CAMPO00001", "en_cliente");
  await db.doc(`contratos/${A}`).set({ contrato_id: "SERV20261008-01", cliente_id: "cli-1", cliente_nombre: "CLIENTE EN TALLER", estado: "activo" });

  const u = (serial, destino) => ({ pool_id: serial, serial, serial_norm: serial, modelo_id: M.id, modelo: M.label,
    destino, fuente: "origen", modalidad: "alquiler" });
  const contrato = {
    contrato_id: "SERV20261125-01", accion: "Renovación", codigo_tipo: "SERV", estado: "aprobado",
    cliente_id: "cli-1", cliente_nombre: "CLIENTE EN TALLER", contrato_origen_ids: [A],
    equipos: [{ modelo_id: M.id, modelo: M.label, cantidad: 3, precio: 30, modalidad: "alquiler" }],
    transicion_plan: { nivel: "serial", origenes: [A], unidades: [
      u("TALLER0001", "continua"), u("TALLER0002", "reemplaza"), u("CAMPO00001", "continua"),
    ] },
  };
  const ref = db.doc(`contratos/${B}`);
  await ref.set(contrato);

  // Lo que pasa al aprobar: el plan crea las filas de lo que continúa…
  const r = await aplicarPlanRenovacion(ref, contrato, B);
  assert.equal(r.creadas, 2, "una fila por cada 'continua' (el de taller incluido)");
  assert.equal(r.soltadas, 0);
  // …y cada fila nueva dispara onSerialWrite (aquí, a mano, con snapshots reales).
  const noExiste = await ref.collection("seriales").doc("fila-que-no-existe").get();
  const filas = await ref.collection("seriales").get();
  for (const d of filas.docs) await onSerialWrite.run({ data: { before: noExiste, after: d }, params: { cid: B, sid: d.id } });

  let f = await leer("TALLER0001");
  assert.equal(f.estado, "en_taller", "sigue en taller: el estado lo lleva la orden, no el contrato");
  assert.equal(f.orden_actual_id, "2026112401", "la orden que lo tiene no se toca");
  assert.equal(f.asignacion.contrato_doc_id, B, "pero ya es del contrato nuevo");
  assert.equal(f.asignacion.contrato_id, "SERV20261125-01");
  assert.equal(f.asignacion.cliente_id, "cli-1");
  const k = await kardex("TALLER0001");
  assert.ok(k.some((m) => m.tipo === "reasignacion" && m.de_estado === "en_taller" && m.a_estado === "en_taller"
    && /SERV20261008-01/.test(m.notas)), "el kardex dice de qué contrato venía");
  ok("1) en taller + continúa → cambia de contrato, se queda en taller, con rastro");

  f = await leer("CAMPO00001");
  assert.equal(f.estado, "en_cliente");
  assert.equal(f.asignacion.contrato_doc_id, B);
  assert.equal((await ref.get()).data().seriales_count, 2);
  ok("2) en campo + continúa → como siempre; el contrato nuevo cuenta 2 seriales");

  f = await leer("TALLER0002");
  assert.equal(f.estado, "en_taller");
  assert.equal(f.asignacion.contrato_doc_id, A, "el que se reemplaza no entra al contrato nuevo");
  assert.equal((await kardex("TALLER0002")).length, 0);
  ok("3) en taller + se reemplaza → sin fila y sin tocar la ficha al aprobar");

  // La entrega (onEntregaTransicion) solo mira lo que está CON EL CLIENTE del
  // origen: asignado_contrato o en_cliente. A estas alturas del origen solo
  // cuelga TALLER0002, en taller: no entra, y no hay nada que reclamar.
  const delOrigen = (await db.collection("equipos_pool").where("asignacion.contrato_doc_id", "==", A).get())
    .docs.map((d) => ({ id: d.id, ...d.data() }));
  assert.deepEqual(delOrigen.map((x) => x.id), ["TALLER0002"]);
  const conElCliente = delOrigen.filter((x) => ["asignado_contrato", "en_cliente"].includes(x.estado));
  const dec = decidirSalientes(contrato.transicion_plan, conElCliente, []);
  assert.equal(dec.reclamar.length, 0, "no se abre una recuperación de un radio que está en nuestro taller");
  ok("4) en la entrega no se le reclama al cliente el radio que ya está en taller");

  // Idempotente: aplicar el mismo plan otra vez no duplica filas.
  const de_nuevo = await aplicarPlanRenovacion(ref, (await ref.get()).data(), B);
  assert.equal(de_nuevo, null);
  assert.equal((await ref.collection("seriales").get()).size, 2);
  ok("5) el mismo plan no se aplica dos veces");

  console.log(`\n${n} PASS`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

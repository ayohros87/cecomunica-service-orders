// Radios cambiados ANTES de la firma del contrato (Zuleika, 27-oct-2026,
// FETRATEDA SERV20261020-01), contra Firestore real y con los triggers de
// verdad. El contrato de renovación salió a firma con sus seriales y el
// taller descartó dos radios ese mismo día: el papel y el enlace quedaron
// listando radios que el cliente nunca iba a recibir.
//
// Congela:
//   1) contrato aprobado SIN firmar + reemplazo del taller (saliente en casa):
//      la fila del contrato pasa al radio nuevo, con rastro en el historial;
//   2) el enlace de firma pendiente que congeló el radio viejo se retira, con
//      el motivo que lee /firmar/;
//   3) el contrato guarda `anexo_cambios` y quien lo elaboró recibe el aviso;
//   4) onSerialWrite no le mueve el estado a ninguno de los dos radios;
//   5) re-entregar el evento no duplica nada;
//   6) bodega corrige el radio nuevo: la fila del contrato lo sigue;
//   7) contrato FIRMADO: no se toca nada (la regla de siempre);
//   8) firmado por enlace y en validación: tampoco.
//
// Corre con (desde la raíz del repo):
//   firebase emulators:exec --only firestore --project demo-anexo-sin-firmar \
//     "node functions/test-emulator/anexo-sin-firmar.js"
const assert = require("node:assert/strict");
const admin = require("firebase-admin");

process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080";
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || "demo-anexo-sin-firmar";
admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT });
const { db } = require("../src/lib/admin");
const onGestionWrite = require("../src/triggers/gestiones/onGestionWrite");
const onSerialWrite = require("../src/triggers/contratos/onSerialWrite");

let n = 0; const ok = (m) => { n++; console.log("  PASS", m); };
const MOD = { id: "x7hlVuYhyf22JhzR4hqz", label: "HYTERA PNC360S-R" };
const CLI = "cli-fetrateda";
const CID = "cto-serv";
const CONTRATO = "SERV20261020-01";
const GID = "GR20261027-01";
const OS = "2026102209";
const SID = "sol-1";
const SALIENTE = "22806A0295";
const ENTRANTE = "23411A1032";
const ENTRANTE2 = "26123A0765";
const OTROS = ["23706A0432", "24220A2310"];

const asig = () => ({ contrato_doc_id: CID, contrato_id: CONTRATO, cliente_id: CLI, cliente_nombre: "FETRATEDA" });
const ficha = (serial, estado, extra = {}) => db.doc(`equipos_pool/${serial}`).set({
  serial, serial_norm: serial, modelo_id: MOD.id, modelo_label: MOD.label,
  estado, propiedad: "cecomunica", verificado: true, ...extra,
});
const leer = async (serial) => (await db.doc(`equipos_pool/${serial}`).get()).data();
const contrato = async () => (await db.doc(`contratos/${CID}`).get()).data();
const filas = async () => (await db.collection(`contratos/${CID}/seriales`).get()).docs.map((d) => ({ id: d.id, ...d.data() }));
const correos = async () => (await db.collection("mail_queue").get()).docs.map((d) => d.data())
  .filter((m) => m.meta?.paso === "anexo_sin_firmar_cambio");
const eq = (serial) => ({ id: `eq-${serial}`, serial, numero_de_serie: serial, modelo: "PNC360S-R", modelo_id: MOD.id, eliminado: false });

async function limpiar() {
  for (const c of ["equipos_pool", "gestiones", "contratos", "ordenes_de_servicio", "mail_queue", "firma_solicitudes", "clientes", "usuarios"]) {
    const s = await db.collection(c).get();
    for (const d of s.docs) {
      for (const sub of await d.ref.listCollections()) {
        const ss = await sub.get(); await Promise.all(ss.docs.map((x) => x.ref.delete()));
      }
      await d.ref.delete();
    }
  }
}

async function sembrar(contratoExtra = {}) {
  await limpiar();
  await db.doc(`clientes/${CLI}`).set({ nombre: "FETRATEDA", vendedor_asignado: "vend-1", activo: true });
  await db.doc("usuarios/zuleika").set({ rol: "administrador", email: "zuleika.diaz@cecomunica.com" });
  await db.doc("usuarios/vend-1").set({ rol: "vendedor", email: "vendedor@cecomunica.com" });
  await db.doc(`contratos/${CID}`).set({
    contrato_id: CONTRATO, estado: "aprobado", cliente_id: CLI, cliente_nombre: "FETRATEDA",
    creado_por_uid: "zuleika", firma_solicitud_id: SID, firma_solicitud_estado: "pendiente", ...contratoExtra,
  });
  for (const s of [...OTROS, SALIENTE]) {
    await db.collection(`contratos/${CID}/seriales`).add({
      serial: s, modelo: MOD.label, modelo_id: MOD.id, contrato_doc_id: CID, contrato_id: CONTRATO,
      cliente_id: CLI, cliente_nombre: "FETRATEDA", source: "manual",
    });
    await ficha(s, "en_taller", { asignacion: asig(), orden_actual_id: OS });
  }
  await ficha(ENTRANTE, "en_bodega");
  await ficha(ENTRANTE2, "en_bodega");
  await db.doc(`firma_solicitudes/${SID}`).set({
    estado: "pendiente", contrato_doc_id: CID, contrato_id: CONTRATO,
    documento: { anexo: [...OTROS, SALIENTE].map((s) => ({ serial: s, modelo: MOD.label })) },
  });
  await db.doc(`ordenes_de_servicio/${OS}`).set({
    cliente_id: CLI, cliente_nombre: "FETRATEDA", tipo_de_servicio: "PROGRAMACIÓN", estado_reparacion: "COMPLETADO (EN OFICINA)",
    eliminado: false, contrato: { aplica: true, contrato_doc_id: CID, contrato_id: CONTRATO },
    equipos: [eq(OTROS[0]), eq(SALIENTE), eq(OTROS[1])],
  });
}

const gestionBase = () => ({
  tipo: "reemplazo", estado: "pendiente_bodega", cliente_id: CLI, cliente_nombre: "FETRATEDA",
  responsable_uid: "zuleika", responsable_email: "zuleika.diaz@cecomunica.com",
  contratos_afectados: [CID], cierre: { aprobacion: true },
  origen: { tipo: "taller", orden_id: OS, equipo_id: `eq-${SALIENTE}`, serial: SALIENTE, saliente_en_casa: true },
  items: [{
    serial_saliente: SALIENTE, pool_doc_id_saliente: SALIENTE, saliente_en_casa: true,
    modelo: MOD.label, modelo_id: MOD.id, modelo_solicitado: MOD.label, modelo_solicitado_id: MOD.id,
    contrato_id: CONTRATO, contrato_doc_id: CID, motivo_codigo: "dano_no_reparable", elegibilidad: "alquiler",
  }],
});
const conSerial = () => {
  const g = gestionBase();
  Object.assign(g.items[0], { serial_nuevo: ENTRANTE, pool_doc_id_nuevo: ENTRANTE, modelo_nuevo: MOD.label, modelo_id_nuevo: MOD.id });
  return g;
};

// Corre onGestionWrite y, con el antes/después REAL de cada fila del contrato
// que cambió, onSerialWrite (en el emulador de Firestore los triggers no
// corren solos).
async function asignar(antes, despues) {
  const ref = db.doc(`gestiones/${GID}`);
  const filasAntes = new Map((await db.collection(`contratos/${CID}/seriales`).get()).docs.map((d) => [d.id, d]));
  await ref.set(antes); const before = await ref.get();
  await ref.set(despues); const after = await ref.get();
  await onGestionWrite.run({ data: { before, after }, params: { gid: GID } });
  await correrOnSerialWrite(filasAntes);
}
async function correrOnSerialWrite(filasAntes) {
  for (const [id, b] of filasAntes) {
    const a = await db.doc(`contratos/${CID}/seriales/${id}`).get();
    if (a.data()?.serial !== b.data()?.serial) {
      await onSerialWrite.run({ data: { before: b, after: a }, params: { cid: CID, sid: id } });
    }
  }
}

(async () => {
  console.log("Radios cambiados antes de la firma del contrato");

  // ── 1–4) contrato sin firmar ──────────────────────────────────────────
  await sembrar();
  await asignar(gestionBase(), conSerial());

  const fs = await filas();
  const seriales = fs.map((f) => f.serial).sort();
  assert.deepEqual(seriales, [...OTROS, ENTRANTE].sort(), `el contrato lista el radio nuevo (quedó ${seriales})`);
  const fila = fs.find((f) => f.serial === ENTRANTE);
  assert.equal(fila.sustituye_a, SALIENTE);
  assert.equal(fila.sustituido_por_gestion, GID);
  const hist = (await db.collection(`contratos/${CID}/seriales_historial`).get()).docs.map((d) => d.data());
  assert.equal(hist.length, 1);
  assert.equal(hist[0].eliminados[0].serial, SALIENTE);
  assert.equal(hist[0].agregados[0].serial, ENTRANTE);
  ok("la fila del contrato pasa al radio nuevo, con rastro en el historial");

  const sol = (await db.doc(`firma_solicitudes/${SID}`).get()).data();
  assert.equal(sol.estado, "cancelado");
  assert.equal(sol.cancelado_motivo, "seriales_cambiaron");
  let c = await contrato();
  assert.equal(c.firma_solicitud_estado, "cancelado");
  ok("el enlace de firma que congeló el radio viejo se retira, con su motivo");

  assert.equal(c.anexo_cambios.length, 1);
  assert.equal(c.anexo_cambios[0].sale, SALIENTE);
  assert.equal(c.anexo_cambios[0].entra, ENTRANTE);
  assert.equal(c.anexo_cambios[0].enlace_retirado, true);
  let ms = await correos();
  assert.equal(ms.length, 1, "un solo aviso");
  assert.equal(ms[0].to, "zuleika.diaz@cecomunica.com", "a quien elaboró el contrato");
  assert.deepEqual(ms[0].cc, ["vendedor@cecomunica.com"], "con el vendedor del cliente en copia");
  assert.match(ms[0].subject, /SERV20261020-01/);
  assert.match(ms[0].bodyContent, /22806A0295/);
  assert.match(ms[0].bodyContent, /enlace de firma que se había enviado se retiró/);
  const ev = (await db.collection(`gestiones/${GID}/eventos`).get()).docs.map((d) => d.data());
  assert.ok(ev.some((e) => e.accion === "anexo_sin_firmar"), "queda en la bitácora del expediente");
  ok("el contrato recuerda el cambio y quien lo elaboró recibe el aviso");

  const s = await leer(SALIENTE);
  assert.equal(s.estado, "devuelto_revision", `el radio que sale queda por revisar (quedó ${s.estado})`);
  assert.equal(s.asignacion, null);
  const e = await leer(ENTRANTE);
  assert.equal(e.asignacion?.contrato_doc_id, CID, "el radio nuevo queda ligado al contrato");
  assert.notEqual(e.estado, "en_bodega", "y no vuelve al estante");
  ok(`onSerialWrite no le mueve el estado a ninguno (saliente ${s.estado}, entrante ${e.estado})`);

  // ── 5) el mismo evento otra vez ───────────────────────────────────────
  await asignar(gestionBase(), conSerial());
  assert.equal((await contrato()).anexo_cambios.length, 1);
  assert.equal((await correos()).length, 1);
  assert.equal((await db.collection(`contratos/${CID}/seriales_historial`).get()).size, 1);
  ok("re-entregar el evento no duplica fila, historial ni aviso");

  // ── 6) bodega corrige el radio nuevo ──────────────────────────────────
  {
    const ref = db.doc(`gestiones/${GID}`);
    const filasAntes = new Map((await db.collection(`contratos/${CID}/seriales`).get()).docs.map((d) => [d.id, d]));
    const before = await ref.get();
    await ref.set({ correccion_seriales_pendiente: {
      pares: [{ anterior: ENTRANTE, nuevo: ENTRANTE2, modelo: MOD.label, modelo_id: MOD.id }],
      por_email: "bodega@cecomunica.com", at: new Date().toISOString(),
    } }, { merge: true });
    const after = await ref.get();
    await onGestionWrite.run({ data: { before, after }, params: { gid: GID } });
    await correrOnSerialWrite(filasAntes);
  }
  assert.deepEqual((await filas()).map((f) => f.serial).sort(), [...OTROS, ENTRANTE2].sort());
  c = await contrato();
  assert.equal(c.anexo_cambios.length, 2);
  assert.equal(c.anexo_cambios[1].sale, ENTRANTE);
  assert.equal(c.anexo_cambios[1].enlace_retirado, false, "el enlace ya estaba retirado");
  assert.equal((await leer(ENTRANTE2)).asignacion?.contrato_doc_id, CID);
  ms = await correos();
  assert.equal(ms.length, 2);
  assert.match(ms[1].bodyContent, /imprime el documento otra vez/);
  ok("la corrección de bodega lleva la fila del contrato al radio corregido");

  // ── 7) contrato FIRMADO ───────────────────────────────────────────────
  await sembrar({ firmado: true, estado: "activo", firma_solicitud_estado: "aceptado" });
  await db.doc(`firma_solicitudes/${SID}`).set({ estado: "aceptado" }, { merge: true });
  await asignar(gestionBase(), conSerial());
  assert.ok((await filas()).some((f) => f.serial === SALIENTE), "el contrato firmado sigue listando el radio que firmó");
  assert.equal((await contrato()).anexo_cambios, undefined);
  assert.equal((await db.doc(`firma_solicitudes/${SID}`).get()).data().estado, "aceptado");
  assert.equal((await correos()).length, 0);
  ok("contrato firmado: no se toca nada");

  // ── 8) firmado por enlace, falta validar ──────────────────────────────
  await sembrar({ firmado_pendiente_validacion: true, firma_solicitud_estado: "validacion" });
  await db.doc(`firma_solicitudes/${SID}`).set({ estado: "validacion" }, { merge: true });
  await asignar(gestionBase(), conSerial());
  assert.ok((await filas()).some((f) => f.serial === SALIENTE));
  assert.equal((await correos()).length, 0);
  ok("firmado por enlace y en validación: tampoco");

  console.log(`\n${n} comprobaciones OK`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

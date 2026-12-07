// Solicitudes a plataforma: el núcleo de la callable `solicitudesPlataforma`
// contra el emulador de Firestore (8080), y las reglas de su colección:
//   firebase emulators:exec --only firestore --project demo-plataforma \
//     "node functions/test-emulator/solicitudes-plataforma.js"
// Vive FUERA de test/ para que `npm test` no lo levante.
//
// Qué protege:
//   · la foto de los equipos sale de poc_devices en el SERVIDOR, con su
//     consecutivo (PL-0001), y el aviso le llega a quien atiende la plataforma;
//   · lo que plataforma todavía no ha procesado no se pide dos veces;
//   · cada paso lo hace solo quien le toca, y nadie se salta la verificación;
//   · la corrección del nombre de un grupo cambia la foto, los radios en la
//     Base PoC y el catálogo del cliente, en la misma transacción;
//   · "no coincide" vuelve a plataforma con copia a quien la pidió, sin que
//     nadie reenvíe nada; la verificación cierra sin correo;
//   · quien hace el paso no se manda el aviso a sí mismo;
//   · desde el navegador nadie escribe la colección; el personal la lee.
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const admin = require("firebase-admin");

process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080";
const PROYECTO = process.env.GCLOUD_PROJECT || "demo-plataforma";
admin.initializeApp({ projectId: PROYECTO });
const { ejecutar } = require("../src/callable/solicitudesPlataforma");
const db = admin.firestore();

const BRENDA = { uid: "u-brenda", email: "Recepcion@Empresa.com", rol: "recepcion", nombre: "Brenda Martinez" };
const VICTOR = { uid: "u-victor", email: "victor@empresa.com", rol: "recepcion", nombre: "Victor Mariche" };
const MARCOS = { uid: "u-marcos", email: "marcos@empresa.com", rol: "tecnico", nombre: "Marcos Pérez" };
const SOLANGEL = { uid: "u-solangel", email: "taller@empresa.com", rol: "jefe_taller", nombre: "Solangel Ho Sang" };
const ADMIN = { uid: "u-admin", email: "admin@empresa.com", rol: "administrador", nombre: "Alberto" };
const VENDEDOR = { uid: "u-ventas", email: "ventas@empresa.com", rol: "vendedor", nombre: "Elvia" };
const GENTE = [BRENDA, VICTOR, MARCOS, SOLANGEL, ADMIN, VENDEDOR];

const COLS = ["solicitudes_plataforma", "poc_devices", "clientes", "empresa", "usuarios", "mail_queue", "contadores"];
async function limpiar() {
  for (const c of COLS) for (const d of (await db.collection(c).get()).docs) await d.ref.delete();
}
const llamar = (actor, accion, datos) => ejecutar({ actor, accion, datos });
const rechaza = async (promesa, codigo, re) => {
  let err = null;
  try { await promesa; } catch (e) { err = e; }
  assert.ok(err, `debía rechazar (${codigo})`);
  assert.equal(err.code, codigo, err.message);
  if (re) assert.match(String(err.message), re);
};
const sol = async (id) => (await db.collection("solicitudes_plataforma").doc(id).get()).data();
const correos = async () => (await db.collection("mail_queue").get()).docs.map((d) => d.data())
  .sort((a, b) => String(a.meta.aviso).localeCompare(String(b.meta.aviso)));
const vaciarCorreos = async () => { for (const d of (await db.collection("mail_queue").get()).docs) await d.ref.delete(); };
const lista = (s) => String(s || "").split(",").filter(Boolean).sort();

const dev = (n, o = {}) => ({ cliente_id: "cli-1", cliente_nombre: "INSTITUTO PANAMENO DE DEPORTES", serial: `24522A06${String(n).padStart(2, "0")}`,
  unit_id: String(275900 + n), unit_id_num: 275900 + n, radio_name: `BRAVO*${n}`, modelo: "PNC360S-R", modelo_label: "HYTERA PNC360S-R",
  ip: "main.cecomunica.net", gps: true, grupos: ["GENERAL (Pan-Deportes)", "LOGISTICA"], gestion_id: "GR20261126-02", contrato_id: "SERV20261118-02",
  activo: true, deleted: false, ...o });

async function sembrar() {
  await limpiar();
  for (const u of GENTE) await db.collection("usuarios").doc(u.uid).set({ rol: u.rol, email: u.email.toLowerCase(), nombre: u.nombre, activo: true });
  await db.collection("empresa").doc("config").set({ plataforma_responsables: ["Victor@Empresa.com"] });
  await db.collection("clientes").doc("cli-1").set({ nombre: "INSTITUTO PANAMENO DE DEPORTES", poc_grupos: ["GENERAL (Pan-Deportes)", "LOGISTICA", "ADMIN"] });
  for (const n of [1, 2, 3, 4]) await db.collection("poc_devices").doc(`d${n}`).set(dev(n));
  await db.collection("poc_devices").doc("d-otro").set(dev(9, { cliente_id: "cli-2", cliente_nombre: "OTRO CLIENTE" }));
  await db.collection("poc_devices").doc("d-sin-id").set(dev(8, { unit_id: "" }));
}

let n = 0;
const ok = (m) => { n++; console.log("  PASS", m); };

async function reglas() {
  const { initializeTestEnvironment, assertSucceeds, assertFails } = require("@firebase/rules-unit-testing");
  const { doc, setDoc, getDoc, getDocs, updateDoc, deleteDoc, collection, addDoc, query, where } = require("firebase/firestore");
  const testEnv = await initializeTestEnvironment({
    projectId: PROYECTO,
    firestore: { rules: fs.readFileSync(path.join(__dirname, "../../firestore.rules"), "utf8"), host: "127.0.0.1", port: Number(process.env.EMU_FS_PORT) || 8080 },
  });
  const id = (await db.collection("solicitudes_plataforma").limit(1).get()).docs[0].id;
  const as = (u) => testEnv.authenticatedContext(u.uid, { email: u.email.toLowerCase() }).firestore();
  const anon = testEnv.unauthenticatedContext().firestore();
  for (const u of GENTE) {
    const f = as(u);
    await assertSucceeds(getDoc(doc(f, `solicitudes_plataforma/${id}`)));
    await assertSucceeds(getDocs(query(collection(f, "solicitudes_plataforma"), where("abierta", "==", true))));
    await assertFails(updateDoc(doc(f, `solicitudes_plataforma/${id}`), { estado: "verificada", abierta: false }));
    await assertFails(setDoc(doc(f, "solicitudes_plataforma/nueva"), { estado: "pendiente", abierta: true }));
    await assertFails(addDoc(collection(f, "solicitudes_plataforma"), { estado: "procesada" }));
    await assertFails(deleteDoc(doc(f, `solicitudes_plataforma/${id}`)));
  }
  await assertFails(getDoc(doc(anon, `solicitudes_plataforma/${id}`)));
  await assertFails(getDocs(collection(anon, "solicitudes_plataforma")));
  for (const u of GENTE.filter((x) => x.rol !== "administrador")) {
    await assertFails(updateDoc(doc(as(u), "empresa/config"), { plataforma_responsables: [u.email.toLowerCase()] }));
  }
  await assertSucceeds(updateDoc(doc(as(ADMIN), "empresa/config"), { plataforma_responsables: ["victor@empresa.com", "otra@empresa.com"] }));
  await db.collection("empresa").doc("config").set({ plataforma_responsables: ["Victor@Empresa.com"] });
  await testEnv.cleanup();
}

(async () => {
  await sembrar();

  // ── Pedir ──
  await rechaza(llamar({}, "pedir", { tipo: "crear", device_ids: ["d1"] }), "unauthenticated");
  await rechaza(llamar(MARCOS, "pedir", { tipo: "crear", device_ids: ["d1"] }), "permission-denied", /Recepción/);
  await rechaza(llamar(VENDEDOR, "pedir", { tipo: "crear", device_ids: ["d1"] }), "permission-denied");
  await rechaza(llamar(BRENDA, "pedir", { tipo: "crear", device_ids: [] }), "invalid-argument", /al menos un radio/);
  await rechaza(llamar(BRENDA, "pedir", { tipo: "crear", device_ids: ["d1", "no-existe"] }), "not-found");
  await rechaza(llamar(BRENDA, "pedir", { tipo: "crear", device_ids: ["d1", "d-otro"] }), "invalid-argument", /un solo cliente/);
  await rechaza(llamar(BRENDA, "pedir", { tipo: "crear", device_ids: ["d1", "d-sin-id"] }), "invalid-argument", /Unit ID/);
  await rechaza(llamar(BRENDA, "pedir", { tipo: "cambio", device_ids: ["d1"] }), "invalid-argument", /qué hay que cambiar/);
  await rechaza(llamar(BRENDA, "borrar", { id: "x" }), "invalid-argument");
  assert.equal((await db.collection("solicitudes_plataforma").get()).size, 0);
  assert.equal((await correos()).length, 0);
  ok("pide Recepción o administración, radios de un solo cliente y con Unit ID; lo rechazado no deja nada");

  // El navegador manda SOLO los ids: lo demás se lee de la Base PoC.
  const r1 = await llamar(BRENDA, "pedir", { tipo: "crear", device_ids: ["d1", "d2", "d1"], nota: " Entrega el  miércoles ", equipos: [{ unit_id: "999" }], cliente_nombre: "FALSO" });
  assert.equal(r1.numero, "PL-0001");
  let s = await sol(r1.id);
  assert.equal(s.estado, "pendiente");
  assert.equal(s.abierta, true);
  assert.equal(s.cliente_nombre, "INSTITUTO PANAMENO DE DEPORTES");
  assert.equal(s.gestion_id, "GR20261126-02");
  assert.equal(s.nota, "Entrega el miércoles");
  assert.equal(s.n_equipos, 2);
  assert.deepEqual(s.equipos.map((e) => [e.device_id, e.serial, e.unit_id, e.radio_name, e.modelo, e.gps]),
    [["d1", "24522A0601", "275901", "BRAVO*1", "HYTERA PNC360S-R", true], ["d2", "24522A0602", "275902", "BRAVO*2", "HYTERA PNC360S-R", true]]);
  assert.deepEqual(s.seriales_norm, ["24522A0601", "24522A0602"]);
  assert.equal(s.pedida.por_uid, "u-brenda");
  assert.equal(s.historial.length, 1);
  assert.equal(s.historial[0].accion, "pedida");
  let q = await correos();
  assert.equal(q.length, 1);
  assert.equal(q[0].to, "victor@empresa.com");
  assert.equal(q[0].cc, null);
  assert.equal(q[0].subject, "PL-0001 · INSTITUTO PANAMENO DE DEPORTES: crear 2 IDs");
  assert.match(q[0].bodyContent, /275901/);
  assert.match(q[0].bodyContent, /GENERAL \(Pan-Deportes\), LOGISTICA/);
  assert.match(q[0].ctaUrl, new RegExp(`/POC/plataforma\\.html\\?s=${r1.id}$`));
  assert.equal(q[0].status, "queued");
  ok("la foto sale de poc_devices en el servidor, con su consecutivo, y el aviso va a quien atiende la plataforma");

  await rechaza(llamar(BRENDA, "pedir", { tipo: "crear", device_ids: ["d2", "d3"] }), "already-exists", /24522A0602 ya está pedido en PL-0001/);
  const r2 = await llamar(ADMIN, "pedir", { tipo: "crear", device_ids: ["d3"] });
  assert.equal(r2.numero, "PL-0002");
  ok("lo que plataforma todavía no ha procesado no se pide dos veces; lo demás sigue su consecutivo");

  // ── Nadie se salta el orden ──
  await rechaza(llamar(MARCOS, "verificar", { id: r1.id }), "failed-precondition", /no te toca/);
  await rechaza(llamar(MARCOS, "devolver", { id: r1.id, diferencias: { nota: "x" } }), "failed-precondition");
  await rechaza(llamar(BRENDA, "procesar", { id: r1.id }), "failed-precondition", /no te toca/);
  await rechaza(llamar(MARCOS, "procesar", { id: r1.id }), "failed-precondition");
  await rechaza(llamar(VICTOR, "procesar", { id: "no-existe" }), "not-found");
  await rechaza(llamar(VICTOR, "procesar", { id: "a/b" }), "invalid-argument");
  await rechaza(llamar(VICTOR, "no_procede", { id: r1.id, motivo: "" }), "failed-precondition", /por qué no procede/);
  assert.equal((await sol(r1.id)).estado, "pendiente");
  ok("procesa solo plataforma; el taller no verifica lo que plataforma no ha procesado");

  // ── Procesada con corrección: el caso IPD ("el nombre correcto del grupo es GENERAL PD") ──
  await vaciarCorreos();
  const p1 = await llamar(VICTOR, "procesar", { id: r1.id, correccion: { renombres: [{ de: "general (pan-deportes)", a: "GENERAL PD" }] } });
  assert.equal(p1.estado, "procesada");
  s = await sol(r1.id);
  assert.equal(s.abierta, true, "sigue abierta: falta la verificación del taller");
  assert.equal(s.procesada.por_uid, "u-victor");
  assert.deepEqual(s.equipos.map((e) => e.grupos), [["GENERAL PD", "LOGISTICA"], ["GENERAL PD", "LOGISTICA"]]);
  assert.deepEqual(s.correccion.renombres, [{ de: "general (pan-deportes)", a: "GENERAL PD" }]);
  assert.deepEqual((await db.collection("poc_devices").doc("d1").get()).data().grupos, ["GENERAL PD", "LOGISTICA"]);
  assert.deepEqual((await db.collection("poc_devices").doc("d2").get()).data().grupos, ["GENERAL PD", "LOGISTICA"]);
  assert.equal((await db.collection("poc_devices").doc("d1").get()).data().updated_by, "u-victor");
  assert.deepEqual((await db.collection("poc_devices").doc("d4").get()).data().grupos, ["GENERAL (Pan-Deportes)", "LOGISTICA"], "un radio que no es de la solicitud no se toca");
  assert.deepEqual((await db.collection("clientes").doc("cli-1").get()).data().poc_grupos, ["ADMIN", "GENERAL PD", "LOGISTICA"]);
  q = await correos();
  assert.equal(q.length, 1);
  assert.deepEqual(lista(q[0].to), ["marcos@empresa.com", "recepcion@empresa.com", "taller@empresa.com"]);
  assert.match(q[0].subject, /procesada, ya se puede programar/);
  assert.match(q[0].bodyContent, /Corrección de plataforma: El grupo &quot;general \(pan-deportes\)&quot; se llama &quot;GENERAL PD&quot;/);
  ok("la corrección del nombre de un grupo cambia la foto, la Base PoC y el catálogo; el taller y quien pidió se enteran");

  await rechaza(llamar(VICTOR, "procesar", { id: r1.id }), "failed-precondition");
  await rechaza(llamar(BRENDA, "cancelar", { id: r1.id }), "failed-precondition");
  await rechaza(llamar(BRENDA, "verificar", { id: r1.id }), "failed-precondition", /no te toca/);
  await rechaza(llamar(VENDEDOR, "devolver", { id: r1.id, diferencias: { nota: "x" } }), "failed-precondition");
  ok("una procesada ya no se cancela ni se procesa de nuevo; Recepción no la verifica");

  // ── No coincide: vuelve a plataforma, con copia a quien la pidió ──
  await vaciarCorreos();
  await rechaza(llamar(MARCOS, "devolver", { id: r1.id, diferencias: {} }), "failed-precondition", /qué no coincide/);
  const dv = await llamar(MARCOS, "devolver", { id: r1.id, diferencias: { seriales: ["24522a-0602"], faltan: ["LOGISTICA"], sobran: "PRUEBA", nota: "" } });
  assert.equal(dv.estado, "devuelta");
  s = await sol(r1.id);
  assert.deepEqual(s.diferencias, { seriales: ["24522A0602"], faltan: ["LOGISTICA"], sobran: ["PRUEBA"], nota: "" });
  assert.equal(s.vueltas, 1);
  assert.equal(s.devuelta.por_nombre, "Marcos Pérez");
  q = await correos();
  assert.equal(q.length, 1);
  assert.equal(q[0].to, "victor@empresa.com");
  assert.equal(q[0].cc, "recepcion@empresa.com");
  assert.match(q[0].subject, /no coincide con el radio/);
  assert.match(q[0].bodyContent, /Falta: LOGISTICA · Sobra: PRUEBA · En 1 radio: 24522A0602/);
  ok("\"no coincide\" va directo a plataforma con copia a quien la pidió: nadie reenvía nada");

  // Lo devuelto vuelve a estar "sin procesar": no se pide de nuevo, se corrige.
  await rechaza(llamar(BRENDA, "pedir", { tipo: "cambio", device_ids: ["d2"], nota: "Agregar LOGISTICA" }), "already-exists");

  // ── Segunda vuelta y verificación ──
  await vaciarCorreos();
  await llamar(VICTOR, "procesar", { id: r1.id, correccion: { nota: "Ya quedó LOGISTICA en los dos" } });
  await vaciarCorreos();
  const v = await llamar(SOLANGEL, "verificar", { id: r1.id, nota: "Probados los dos" });
  assert.equal(v.estado, "verificada");
  s = await sol(r1.id);
  assert.equal(s.abierta, false);
  assert.equal(s.verificada.por_uid, "u-solangel");
  assert.deepEqual(s.historial.map((h) => h.accion), ["pedida", "procesada", "devuelta: no coincide", "procesada", "verificada"]);
  assert.deepEqual(s.historial.map((h) => h.por_nombre), ["Brenda Martinez", "Victor Mariche", "Marcos Pérez", "Victor Mariche", "Solangel Ho Sang"]);
  assert.equal(s.historial[3].nota, "Ya quedó LOGISTICA en los dos");
  assert.equal((await correos()).length, 0, "la verificación cierra sin correo");
  for (const [quien, accion] of [[VICTOR, "procesar"], [MARCOS, "verificar"], [MARCOS, "devolver"], [BRENDA, "cancelar"], [ADMIN, "no_procede"]]) {
    await rechaza(llamar(quien, accion, { id: r1.id, motivo: "x", diferencias: { nota: "x" } }), "failed-precondition", /ya está cerrada/);
  }
  // Cerrada: los mismos radios se pueden volver a pedir (un cambio posterior).
  const r3 = await llamar(BRENDA, "pedir", { tipo: "cambio", device_ids: ["d1"], nota: "Activar el botón de pánico" });
  assert.equal(r3.numero, "PL-0003");
  ok("el historial cuenta toda la vuelta; la verificada queda cerrada y sin correo, y el radio se puede volver a pedir");

  // ── No procede y cancelar ──
  await vaciarCorreos();
  await llamar(VICTOR, "no_procede", { id: r3.id, motivo: "El cliente desistió" });
  s = await sol(r3.id);
  assert.equal(s.estado, "no_procede");
  assert.equal(s.abierta, false);
  assert.equal(s.no_procede_motivo, "El cliente desistió");
  q = await correos();
  assert.equal(q.length, 1);
  assert.equal(q[0].to, "recepcion@empresa.com");

  await vaciarCorreos();
  await llamar(BRENDA, "cancelar", { id: r2.id, motivo: "Se pidió por error" });
  s = await sol(r2.id);
  assert.equal(s.estado, "cancelada");
  assert.equal(s.cerrada.por_uid, "u-brenda");
  q = await correos();
  assert.equal(q.length, 1);
  assert.equal(q[0].to, "victor@empresa.com");
  assert.match(q[0].subject, /cancelada, ya no hay que hacerla/);
  ok("\"no procede\" le responde a quien pidió; cancelar le avisa a plataforma que ya no la haga");

  // ── Quien hace el paso no se escribe a sí mismo; sin responsables va a administración ──
  await vaciarCorreos();
  await db.collection("empresa").doc("config").set({ plataforma_responsables: [] });
  const r4 = await llamar(BRENDA, "pedir", { tipo: "crear", device_ids: ["d4"] });
  q = await correos();
  assert.equal(q.length, 1);
  assert.equal(q[0].to, "admin@empresa.com");
  await vaciarCorreos();
  await llamar(ADMIN, "procesar", { id: r4.id });
  await vaciarCorreos();
  await llamar(ADMIN, "devolver", { id: r4.id, diferencias: { nota: "No entra al grupo" } });
  q = await correos();
  assert.equal(q.length, 1);
  assert.equal(q[0].to, "recepcion@empresa.com", "administración atiende la plataforma y fue quien devolvió: el aviso le queda a quien pidió");
  assert.equal(q[0].cc, null);
  await db.collection("empresa").doc("config").set({ plataforma_responsables: ["Victor@Empresa.com"] });
  ok("sin nadie configurado el aviso va a administración; quien hace el paso no se lo manda a sí mismo");

  // ── Las reglas ──
  await reglas();
  ok("desde el navegador nadie escribe la colección; el personal la lee; la lista de responsables la cambia solo administración");

  console.log(`\nsolicitudes-plataforma: ${n} bloques en verde`);
  process.exit(0);
})().catch((e) => { console.error("\nFALLÓ:", e); process.exit(1); });

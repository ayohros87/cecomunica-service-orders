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

  // ══ Fase 2: desconectar y reconectar ══════════════════════════════════════
  // d1 y d2 ya no tienen nada abierto (PL-0001 verificada, PL-0003 no procede).
  await vaciarCorreos();
  await db.collection("poc_devices").doc("d1").update({ sim_number: "89507010000000001" });
  await rechaza(llamar(MARCOS, "pedir", { tipo: "desconectar", device_ids: ["d1"] }), "permission-denied");
  const b1 = await llamar(BRENDA, "pedir", { tipo: "desconectar", device_ids: ["d1", "d2"], nota: "Falta de pago — factura 11234" });
  assert.match(b1.numero, /^PL-\d{4}$/);
  assert.deepEqual([b1.canceladas, b1.ya], [[], []]);
  s = await sol(b1.id);
  assert.equal(s.tipo, "desconectar");
  assert.equal(s.estado, "pendiente");
  assert.equal(s.nota, "Falta de pago — factura 11234");
  assert.equal(s.equipos[0].sim, "89507010000000001", "la foto guarda el SIM");
  q = await correos();
  assert.equal(q.length, 1);
  assert.equal(q[0].to, "victor@empresa.com");
  assert.equal(q[0].subject, `${b1.numero} · INSTITUTO PANAMENO DE DEPORTES: desconectar 2 radios`);
  assert.match(q[0].bodyContent, /Motivo: Falta de pago — factura 11234/);
  assert.match(q[0].bodyContent, /89507010000000001/);
  assert.doesNotMatch(q[0].bodyContent, /Grupos/, "para desconectar los grupos no cuentan");
  ok("dar de baja pide la desconexión: una solicitud con el Unit ID, el nombre y el SIM, y el aviso a plataforma");

  // Pedir lo mismo otra vez no crea nada.
  await vaciarCorreos();
  const antes = (await db.collection("solicitudes_plataforma").get()).size;
  const b1b = await llamar(BRENDA, "pedir", { tipo: "desconectar", device_ids: ["d2", "d1"] });
  assert.deepEqual([b1b.id, b1b.numero, b1b.ya], [null, null, [b1.numero]]);
  assert.equal((await db.collection("solicitudes_plataforma").get()).size, antes);
  assert.equal((await correos()).length, 0);

  // El cliente pagó antes de que plataforma los desconectara: la reconexión
  // cancela la baja y no pide nada. Los radios quedan como estaban.
  const rc = await llamar(BRENDA, "pedir", { tipo: "reconectar", device_ids: ["d1", "d2"] });
  assert.deepEqual([rc.id, rc.canceladas], [null, [b1.numero]]);
  assert.equal((await db.collection("solicitudes_plataforma").get()).size, antes);
  s = await sol(b1.id);
  assert.equal(s.estado, "cancelada");
  assert.equal(s.abierta, false);
  assert.match(s.cancelada_motivo, /Se reconectaron en la Base PoC antes de que se atendiera esta desconexión/);
  assert.equal(s.historial[s.historial.length - 1].accion, "cancelada");
  q = await correos();
  assert.equal(q.length, 1);
  assert.equal(q[0].to, "victor@empresa.com");
  assert.match(q[0].subject, /cancelada, ya no hay que hacerla/);
  assert.match(q[0].bodyContent, /Si ya los habías desconectado en plataforma, vuelve a conectarlos/);
  ok("lo ya pedido no se repite; si se reconecta antes de que plataforma atienda la baja, la baja se cancela sola y se le dice por qué");

  // A medias: la baja sigue y la reconexión de uno se pide, dejándolo dicho.
  await vaciarCorreos();
  const b2 = await llamar(BRENDA, "pedir", { tipo: "desconectar", device_ids: ["d1", "d2"], nota: "Falta de pago" });
  const rc2 = await llamar(BRENDA, "pedir", { tipo: "reconectar", device_ids: ["d1"] });
  assert.ok(rc2.id && rc2.numero !== b2.numero);
  assert.deepEqual(rc2.canceladas, []);
  assert.equal((await sol(b2.id)).estado, "pendiente");
  assert.equal((await sol(rc2.id)).nota, `Ojo: un radio sigue en ${b2.numero}, sin atender.`);

  // Plataforma la marca hecha: no pasa por el taller; se entera quien la pidió.
  await rechaza(llamar(MARCOS, "procesar", { id: b2.id }), "failed-precondition", /no te toca/);
  await rechaza(llamar(BRENDA, "procesar", { id: b2.id }), "failed-precondition");
  await vaciarCorreos();
  const h = await llamar(VICTOR, "procesar", { id: b2.id, correccion: { nota: "Listo", renombres: [{ de: "GENERAL PD", a: "OTRO" }] } });
  assert.equal(h.estado, "hecha");
  s = await sol(b2.id);
  assert.equal(s.abierta, false, "hecha es un cierre: nadie más tiene que hacer nada");
  assert.equal(s.procesada.por_uid, "u-victor");
  assert.deepEqual(s.correccion, { nota: "Listo", renombres: [] });
  assert.deepEqual((await db.collection("poc_devices").doc("d1").get()).data().grupos, ["GENERAL PD", "LOGISTICA"], "una desconexión no renombra grupos");
  assert.equal(s.historial[s.historial.length - 1].accion, "desconectados en plataforma");
  q = await correos();
  assert.equal(q.length, 1);
  assert.equal(q[0].to, "recepcion@empresa.com");
  assert.equal(q[0].cc, null);
  assert.equal(q[0].subject, `${b2.numero} · INSTITUTO PANAMENO DE DEPORTES: desconectados en plataforma`);
  for (const [quien, accion] of [[MARCOS, "verificar"], [MARCOS, "devolver"], [VICTOR, "procesar"], [BRENDA, "cancelar"]]) {
    await rechaza(llamar(quien, accion, { id: b2.id, diferencias: { nota: "x" } }), "failed-precondition", /ya está cerrada/);
  }
  await llamar(VICTOR, "procesar", { id: rc2.id });
  assert.equal((await sol(rc2.id)).estado, "hecha");
  ok("plataforma la marca hecha y queda cerrada: el taller no interviene y el aviso le llega a quien la pidió");

  // ══ Fase 2: el app pide desconectar el radio que sale en un reemplazo ════
  const PA = require("../src/lib/plataformaAuto");
  const g = { tipo: "reemplazo", cliente_id: "cli-1", cliente_nombre: "INSTITUTO PANAMENO DE DEPORTES",
    items: [{ serial_saliente: "24522A-0602", serial_nuevo: "24522A0650" }] };
  // El serial de la gestión viene con guion; la ficha (d2) lo tiene sin él.
  await vaciarCorreos();
  const au = await PA.desconectarSalientes("GR20261207-01", g, "2026120705");
  assert.ok(au && au.numero, "se pidió la desconexión del saliente");
  assert.deepEqual(au.seriales, ["24522A-0602"]);
  s = await sol(au.id);
  assert.equal(s.tipo, "desconectar");
  assert.deepEqual(s.device_ids, ["d2"]);
  assert.equal(s.gestion_id, "GR20261207-01");
  assert.deepEqual(s.origen, { tipo: "reemplazo", gestion_id: "GR20261207-01", orden_id: "2026120705" });
  assert.equal(s.pedida.por_uid, null);
  assert.equal(s.pedida.por_nombre, "El app");
  assert.match(s.nota, /Sale por el reemplazo GR20261207-01, entregado con la orden 2026120705: 24522A-0602 lo sustituye 24522A0650\./);
  q = await correos();
  assert.equal(q.length, 1);
  assert.equal(q[0].to, "victor@empresa.com");
  assert.match(q[0].subject, /desconectar 1 radio$/);
  // El trigger corre dos veces: no se pide dos veces (ni después de hecha).
  assert.equal(await PA.desconectarSalientes("GR20261207-01", g, "2026120705"), null);
  await vaciarCorreos();
  await llamar(VICTOR, "procesar", { id: au.id });
  q = await correos();
  assert.equal(q.length, 1, "la pidió el app: el aviso de hecha va a Recepción");
  assert.equal(q[0].to, "recepcion@empresa.com");
  assert.equal(await PA.desconectarSalientes("GR20261207-01", g, "2026120705"), null);
  ok("al entregarse un reemplazo el app pide desconectar el radio que sale, una sola vez, con la gestión y la orden");

  // El técnico le puso al reemplazo el ID del que sale: el ID sigue en uso.
  await db.collection("poc_devices").doc("d-entra").set(dev(50, { unit_id: "275903", radio_name: "BRAVO*3" }));
  const heredado = { ...g, items: [{ serial_saliente: "24522A0603", serial_nuevo: "24522A0650" }] };
  assert.equal(await PA.desconectarSalientes("GR20261207-02", heredado, "2026120706"), null, "no se desconecta un ID que usa otro radio");
  // Ya volvió: la devolución cerró la ficha hace poco y soltó el SIM.
  await db.collection("poc_devices").doc("d-cerrada").set(dev(60, { deleted: true, activo: false, sim_number: "",
    cierre: { at: admin.firestore.Timestamp.now(), motivo: "El radio volvió", sim_number: "89507010000000060" } }));
  const volvio = await PA.desconectarSalientes("GR20261207-03", { ...g, items: [{ serial_saliente: "24522A0660", serial_nuevo: "24522A0661" }] }, "");
  assert.ok(volvio && volvio.numero);
  s = await sol(volvio.id);
  assert.equal(s.equipos[0].sim, "89507010000000060", "el SIM que tenía al cerrarse la ficha");
  assert.doesNotMatch(s.nota, /entregado con la orden/);
  // Sin ficha PoC, de otro cliente, o gestión que no es reemplazo: nada, y sin tronar.
  assert.equal(await PA.desconectarSalientes("GR-X", { ...g, items: [{ serial_saliente: "NO-EXISTE", serial_nuevo: "Y" }] }, "1"), null);
  assert.equal(await PA.desconectarSalientes("GR-X", { ...g, cliente_id: "cli-9", cliente_nombre: "OTRO" }, "1"), null);
  assert.equal(await PA.desconectarSalientes("GA-X", { ...g, tipo: "aumento" }, "1"), null);
  assert.equal(await PA.desconectarSalientes("GR-X", null, "1"), null);
  ok("no se pide si el ID lo heredó el reemplazo, si no hay ficha PoC o si es de otro cliente; una ficha recién cerrada sí cuenta");

  // ══ Fase 2: el recordatorio de cada mañana ════════════════════════════════
  const { correr } = require("../src/triggers/scheduled/recordatorioPlataforma")._interno;
  await db.collection("empresa").doc("config").set({ plataforma_responsables: ["Victor@Empresa.com"], plataforma_copia: ["Admin@Empresa.com", "victor@empresa.com"] });
  await vaciarCorreos();
  const hoy = await correr(new Date());
  assert.deepEqual(hoy, { enviados: 0, total: 0 }, "lo de hoy ya tuvo su aviso de hoy");
  assert.equal((await correos()).length, 0);
  const pendientesHoy = (await db.collection("solicitudes_plataforma").where("abierta", "==", true).get()).docs
    .filter((d) => ["pendiente", "devuelta"].includes(d.data().estado)).length;
  assert.ok(pendientesHoy >= 2, "hay cola en plataforma");
  const manana = await correr(new Date(Date.now() + 3 * 86400000));
  assert.deepEqual(manana, { enviados: 1, total: pendientesHoy });
  q = await correos();
  assert.equal(q.length, 1);
  assert.equal(q[0].to, "victor@empresa.com");
  assert.equal(q[0].cc, "admin@empresa.com", "la copia no repite a quien ya lo recibe");
  assert.match(q[0].subject, new RegExp(`^Plataforma PoC · esperan ${pendientesHoy} solicitudes \\(la más vieja, hace 3 días\\)$`));
  assert.match(q[0].bodyContent, /No coincide/);
  assert.equal(q[0].meta.source, "recordatorioPlataforma");
  // Sin nadie configurado, la cola es de administración.
  await db.collection("empresa").doc("config").set({ plataforma_responsables: [] });
  await vaciarCorreos();
  await correr(new Date(Date.now() + 3 * 86400000));
  q = await correos();
  assert.equal(q[0].to, "admin@empresa.com");
  assert.equal(q[0].cc, null);
  await db.collection("empresa").doc("config").set({ plataforma_responsables: ["Victor@Empresa.com"] });
  ok("cada mañana plataforma recibe UN correo con lo que espera desde ayer, con copia a quien supervisa");

  // ── Las reglas ──
  await reglas();
  ok("desde el navegador nadie escribe la colección; el personal la lee; la lista de responsables la cambia solo administración");

  console.log(`\nsolicitudes-plataforma: ${n} bloques en verde`);
  process.exit(0);
})().catch((e) => { console.error("\nFALLÓ:", e); process.exit(1); });

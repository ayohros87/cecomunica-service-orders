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
//   · desde el navegador nadie escribe la colección; el personal la lee;
//   · mejoras del 2026-12-11 (Brenda): pedir la desconexión deja los radios
//     inactivos en la Base PoC, con su sello y su rastro, en la misma
//     transacción (y la reconexión los devuelve); todos los avisos llevan la
//     tabla de equipos, quién la pidió y su nota; el de crear IDs con SIM va
//     con copia a quien prepara los SIM Cards;
//   · fase 3, consolas: se piden aparte y una por solicitud; las atiende
//     quien crea las consolas y las verifica Recepción; el usuario y la clave
//     quedan CIFRADOS en la bóveda (ni en la solicitud, ni en el correo, ni
//     en el rastro), los ve solo quien debe, con tope y rastro, y la bóveda
//     no se lee desde el navegador.
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const crypto = require("node:crypto");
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

const SOLIS = { uid: "u-solis", email: "inventario@empresa.com", rol: "inventario", nombre: "Jose Solis" };
const COLS = ["solicitudes_plataforma", "poc_devices", "poc_logs", "clientes", "empresa", "usuarios", "mail_queue", "contadores",
  "poc_consolas_credenciales", "poc_claves_audit", "poc_claves_limite"];
async function limpiar() {
  // recursiveDelete: la bóveda de consolas guarda sus versiones en una subcolección.
  for (const c of COLS) await db.recursiveDelete(db.collection(c));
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
  // La bóveda de consolas: nadie la lee ni la escribe desde el navegador, administración incluida.
  assert.ok((await db.collection("poc_consolas_credenciales").doc("con-1").get()).exists, "hay una credencial que proteger");
  for (const u of GENTE) {
    const f = as(u);
    await assertFails(getDoc(doc(f, "poc_consolas_credenciales/con-1")));
    await assertFails(getDoc(doc(f, "poc_consolas_credenciales/con-1/versiones/v1")));
    await assertFails(getDocs(collection(f, "poc_consolas_credenciales")));
    await assertFails(setDoc(doc(f, "poc_consolas_credenciales/con-1"), { version: 9 }));
    await assertFails(setDoc(doc(f, "poc_consolas_credenciales/con-1/versiones/v9"), { version: 9 }));
  }
  await assertFails(getDoc(doc(anon, "poc_consolas_credenciales/con-1")));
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
  assert.match(q[0].bodyContent, /Corrección de plataforma<\/div>[\s\S]*?El grupo &quot;general \(pan-deportes\)&quot; se llama &quot;GENERAL PD&quot;/);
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

  // Lo devuelto vuelve a estar "sin procesar". (Otra gestión distinta sobre
  // ese radio sí se puede pedir: ver "Observaciones de Brenda, 2026-12-18".)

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
  const ficha = async (id) => (await db.collection("poc_devices").doc(id).get()).data();
  const rastro = async (id) => (await db.collection("poc_logs").where("equipo_id", "==", id).get()).docs.map((x) => x.data());
  // Lo rechazado no cambia el estado de nadie.
  await rechaza(llamar(BRENDA, "pedir", { tipo: "desconectar", device_ids: ["d1", "d-otro"], nota: "x" }), "invalid-argument", /un solo cliente/);
  assert.equal((await ficha("d1")).activo, true);
  assert.equal((await db.collection("poc_logs").get()).size, 0);
  const b1 = await llamar(BRENDA, "pedir", { tipo: "desconectar", device_ids: ["d1", "d2"], nota: "Falta de pago — factura 11234", baja: { motivo: "falta_pago", detalle: "factura 11234" } });
  assert.match(b1.numero, /^PL-\d{4}$/);
  assert.deepEqual([b1.canceladas, b1.ya], [[], []]);
  // Brenda, 2026-12-11: pidió desconectar dos radios (PL-0012) y siguieron en
  // verde. Ahora quedan inactivos en el mismo paso, con el sello de la baja.
  assert.deepEqual([...b1.estado_cambiado].sort(), ["d1", "d2"]);
  for (const id of ["d1", "d2"]) {
    const f = await ficha(id);
    assert.equal(f.activo, false, `${id} sigue activo después de pedir su desconexión`);
    assert.equal(f.inactivo_motivo, "falta_pago");
    assert.equal(f.inactivo_detalle, "factura 11234");
    assert.equal(f.inactivo_por, "recepcion@empresa.com");
    assert.ok(f.inactivo_desde && typeof f.inactivo_desde.toMillis === "function");
    assert.equal(f.updated_by, "u-brenda");
    const l = await rastro(id);
    assert.equal(l.length, 1);
    assert.deepEqual([l[0].accion, l[0].origen, l[0].motivo, l[0].cambios], ["baja", "plataforma", "Falta de pago — factura 11234", { antes: { activo: true }, despues: { activo: false } }]);
  }
  assert.equal((await ficha("d3")).activo, true, "los que no se pidieron no se tocan");
  s = await sol(b1.id);
  assert.equal(s.tipo, "desconectar");
  assert.equal(s.estado, "pendiente");
  assert.equal(s.nota, "Falta de pago — factura 11234");
  assert.equal(s.equipos[0].sim, "89507010000000001", "la foto guarda el SIM");
  q = await correos();
  assert.equal(q.length, 1);
  assert.equal(q[0].to, "victor@empresa.com");
  assert.equal(q[0].subject, `${b1.numero} · INSTITUTO PANAMENO DE DEPORTES: desconectar 2 radios`);
  assert.match(q[0].bodyContent, /Motivo de la desconexión<\/div>[\s\S]*?Falta de pago — factura 11234/);
  assert.match(q[0].bodyContent, /89507010000000001/);
  assert.doesNotMatch(q[0].bodyContent, /Grupos/, "para desconectar los grupos no cuentan");
  assert.equal(q[0].cc, null, "una desconexión no es de quien prepara los SIM");
  ok("dar de baja pide la desconexión: una solicitud con el Unit ID, el nombre y el SIM, y el aviso a plataforma");
  ok("pedir la desconexión deja los radios inactivos en la Base PoC, con el motivo, la fecha, quién y su rastro");

  // Pedir lo mismo otra vez no crea nada.
  await vaciarCorreos();
  const antes = (await db.collection("solicitudes_plataforma").get()).size;
  const b1b = await llamar(BRENDA, "pedir", { tipo: "desconectar", device_ids: ["d2", "d1"] });
  assert.deepEqual([b1b.id, b1b.numero, b1b.ya], [null, null, [b1.numero]]);
  assert.equal((await db.collection("solicitudes_plataforma").get()).size, antes);
  assert.equal((await correos()).length, 0);
  assert.deepEqual(b1b.estado_cambiado, [], "ya estaban inactivos: no se sella dos veces");
  assert.equal((await rastro("d1")).length, 1);

  // El cliente pagó antes de que plataforma los desconectara: la reconexión
  // cancela la baja y no pide nada. Los radios quedan como estaban.
  const rc = await llamar(BRENDA, "pedir", { tipo: "reconectar", device_ids: ["d1", "d2"] });
  assert.deepEqual([rc.id, rc.canceladas], [null, [b1.numero]]);
  // …y vuelven a activo, sin el sello de la baja.
  assert.deepEqual([...rc.estado_cambiado].sort(), ["d1", "d2"]);
  for (const id of ["d1", "d2"]) {
    const f = await ficha(id);
    assert.equal(f.activo, true);
    for (const k of ["inactivo_desde", "inactivo_por", "inactivo_motivo", "inactivo_detalle"]) assert.ok(!(k in f), `${id} conserva ${k} después de reconectarse`);
    assert.deepEqual((await rastro(id)).map((l) => l.accion).sort(), ["baja", "reconexion"]);
  }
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
  // Sin motivo aparte (una versión vieja de la pantalla): la nota es el detalle.
  const b2 = await llamar(BRENDA, "pedir", { tipo: "desconectar", device_ids: ["d1", "d2"], nota: "Falta de pago" });
  assert.deepEqual([(await ficha("d2")).inactivo_motivo, (await ficha("d2")).inactivo_detalle], ["otro", "Falta de pago"]);
  const rc2 = await llamar(BRENDA, "pedir", { tipo: "reconectar", device_ids: ["d1"] });
  assert.deepEqual(rc2.estado_cambiado, ["d1"]);
  assert.deepEqual([(await ficha("d1")).activo, (await ficha("d2")).activo], [true, false], "uno vuelve; el otro sigue de baja");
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
  // Brenda, 2026-12-11: "ya desconectó el radio de SEPROSA" no decía cuál.
  // El aviso de lo procesado lleva la tabla, quién la pidió y por qué.
  for (const dato of [/24522A0601/, /24522A0602/, /275901/, /BRAVO\*2/, /HYTERA PNC360S-R/, /89507010000000001/, /Pidió: Brenda Martinez/, /Motivo de la desconexión<\/div>[\s\S]*?Falta de pago/]) {
    assert.match(q[0].bodyContent, dato, `al aviso de "hecha" le falta ${dato}`);
  }
  for (const dato of [/24522A0601/, /275902/, /89507010000000001/]) assert.match(q[0].text, dato, "la versión de texto también lleva los equipos");
  for (const [quien, accion] of [[MARCOS, "verificar"], [MARCOS, "devolver"], [VICTOR, "procesar"], [BRENDA, "cancelar"]]) {
    await rechaza(llamar(quien, accion, { id: b2.id, diferencias: { nota: "x" } }), "failed-precondition", /ya está cerrada/);
  }
  await llamar(VICTOR, "procesar", { id: rc2.id });
  assert.equal((await sol(rc2.id)).estado, "hecha");
  ok("plataforma la marca hecha y queda cerrada: el taller no interviene y el aviso le llega a quien la pidió");

  // El cliente se puso al día con el otro: d2 vuelve antes del reemplazo.
  await llamar(BRENDA, "pedir", { tipo: "reconectar", device_ids: ["d2"] }).then((r) => llamar(VICTOR, "procesar", { id: r.id }));
  assert.equal((await ficha("d2")).activo, true);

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
  assert.equal((await ficha("d2")).activo, true, "lo que pide el app solo no cambia el estado: eso es de quien cierra la ficha");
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

  // ══ Fase 3: las consolas de despacho ══════════════════════════════════════
  // (antes: "CLIENTE // CREAR CONSOLA" por correo, y de vuelta "consola creada. Contraseña: …")
  const SECRETO = crypto.randomBytes(32).toString("base64");
  const llamarC = (actor, accion, datos, secreto = SECRETO) => ejecutar({ actor, accion, datos, secreto });
  const OTRA = { uid: "u-otra", email: "otra@empresa.com", rol: "recepcion", nombre: "Otra de Recepción" };
  await db.collection("usuarios").doc(OTRA.uid).set({ rol: OTRA.rol, email: OTRA.email, nombre: OTRA.nombre, activo: true });
  await db.collection("empresa").doc("config").set({ plataforma_responsables: ["Victor@Empresa.com"], poc_claves_lectores: ["marcos@empresa.com"] });
  await db.collection("poc_devices").doc("con-1").set(dev(50, { serial: "CONSOLA", unit_id: "IPD1", unit_id_num: null, radio_name: "CONSOLA IPD",
    modelo: "", modelo_label: "", gps: false, gestion_id: "" }));
  const idRadios = (await db.collection("solicitudes_plataforma").where("tipo", "==", "crear").limit(1).get()).docs[0].id;
  await vaciarCorreos();

  await rechaza(llamarC(BRENDA, "pedir", { tipo: "crear", device_ids: ["con-1"] }), "invalid-argument", /Las consolas se piden aparte/);
  await rechaza(llamarC(BRENDA, "pedir", { tipo: "consola", device_ids: ["d-otro"] }), "invalid-argument", /no es una consola/);
  await rechaza(llamarC(MARCOS, "pedir", { tipo: "consola", device_ids: ["con-1"] }), "permission-denied");
  const conPed = await llamarC(BRENDA, "pedir", { tipo: "consola", device_ids: ["con-1"], nota: "se instala el lunes" });
  let con = await sol(conPed.id);
  assert.equal(con.tipo, "consola");
  assert.equal(con.estado, "pendiente");
  assert.deepEqual(con.seriales_norm, [], '"CONSOLA" no es un serial');
  assert.equal(con.equipos[0].radio_name, "CONSOLA IPD");
  q = await correos();
  assert.equal(q.length, 1);
  assert.equal(q[0].to, "admin@empresa.com", "sin lista de quién crea las consolas, va a administración (no a quien atiende la plataforma)");
  assert.match(q[0].subject, /INSTITUTO PANAMENO DE DEPORTES: crear consola$/);
  assert.match(q[0].bodyContent, /Grupos que debe ver \(2\)/);
  assert.match(q[0].bodyContent, /no viajan por correo/);
  await rechaza(llamarC(BRENDA, "pedir", { tipo: "consola", device_ids: ["con-1"] }), "already-exists", /La consola CONSOLA IPD ya está pedida/);
  ok("consola: se pide aparte de los radios, una por solicitud, y le llega a quien crea las consolas");

  // Procesar: solo quien crea las consolas, y dejando con qué se entra.
  const CRED = { usuario: "IPD1", clave: "Kp7mWq3xTz9a" };
  await rechaza(llamarC(VICTOR, "procesar", { id: conPed.id, credencial: CRED }), "failed-precondition", /no te toca/);
  await rechaza(llamarC(ADMIN, "procesar", { id: conPed.id }), "failed-precondition", /Deja el usuario y la clave de la consola/);
  await rechaza(llamarC(ADMIN, "procesar", { id: conPed.id, credencial: { usuario: "IPD1", clave: "abc" } }), "failed-precondition", /entre 6 y 64/);
  await rechaza(llamarC(ADMIN, "procesar", { id: conPed.id, credencial: CRED }, ""), "failed-precondition", /bóveda de claves PoC todavía no está configurada/);
  assert.equal((await sol(conPed.id)).estado, "pendiente", "sin la llave maestra no se procesa ni se guarda nada");
  assert.equal((await db.collection("poc_consolas_credenciales").get()).size, 0);
  await vaciarCorreos();
  await llamarC(ADMIN, "procesar", { id: conPed.id, credencial: CRED, correccion: { nota: "quedó en main" } });
  con = await sol(conPed.id);
  assert.equal(con.estado, "procesada");
  assert.equal(con.credencial.version, 1);
  assert.equal(con.credencial.por_nombre, "Alberto");
  assert.equal(con.historial[con.historial.length - 1].nota, "usuario y clave en la bóveda · quedó en main");
  q = await correos();
  assert.equal(q.length, 1, "un aviso: a quien la pidió");
  assert.equal(q[0].to, "recepcion@empresa.com");
  assert.match(q[0].subject, /consola creada, falta verificar$/);
  // Fuera de la bóveda no hay nada secreto; dentro, va cifrado.
  const cabCon = await db.collection("poc_consolas_credenciales").doc("con-1").get();
  const versCon = (await cabCon.ref.collection("versiones").get()).docs.map((d) => d.data());
  const rastroCon = async () => (await db.collection("poc_claves_audit").get()).docs.map((d) => d.data());
  assert.equal(versCon.length, 1);
  assert.ok(versCon[0].clave_cifrada && versCon[0].iv && versCon[0].tag, "la versión va cifrada");
  assert.doesNotMatch(JSON.stringify([con, q, cabCon.data(), versCon, await rastroCon()]), /Kp7mWq3xTz9a/, "la clave no aparece en claro en ningún lado");
  assert.doesNotMatch(JSON.stringify([con, q]), /"usuario":"IPD1"/, "ni el usuario, en la solicitud o el correo");
  ok("consola: al procesarla, el usuario y la clave quedan cifrados en la bóveda; ni la solicitud ni el correo los llevan");

  // Ver: quien la pidió, quien las crea, administración y los lectores de la bóveda.
  let cred = await llamarC(BRENDA, "ver_consola", { id: conPed.id });
  assert.deepEqual([cred.usuario, cred.clave, cred.version], ["IPD1", "Kp7mWq3xTz9a", 1]);
  cred = await llamarC(MARCOS, "ver_consola", { id: conPed.id });
  assert.equal(cred.clave, "Kp7mWq3xTz9a", "un lector de la bóveda también");
  await rechaza(llamarC(OTRA, "ver_consola", { id: conPed.id }), "permission-denied", /quien la pidió, quien la creó y administración/);
  await rechaza(llamarC(VICTOR, "ver_consola", { id: conPed.id }), "permission-denied");
  await rechaza(llamarC(SOLANGEL, "ver_consola", { id: conPed.id }), "permission-denied");
  await rechaza(llamarC(BRENDA, "ver_consola", { id: conPed.id }, ""), "failed-precondition", /bóveda/);
  await rechaza(llamarC(BRENDA, "ver_consola", { id: conPed.id }, crypto.randomBytes(32).toString("base64")), "data-loss", /no se pudieron leer/);
  await rechaza(llamarC(ADMIN, "ver_consola", { id: idRadios }), "failed-precondition", /no es de una consola/);
  let auCon = await rastroCon();
  const cuentaAu = (a) => auCon.filter((x) => x.accion === a).length;
  assert.equal(cuentaAu("CLAVE_CONSOLA_GUARDAR"), 1);
  assert.equal(cuentaAu("CLAVE_CONSOLA_VER"), 2, "cada consulta deja su rastroCon (y solo las que entregaron la clave)");
  assert.equal(cuentaAu("CLAVE_POC_DENEGADA"), 3, "cada intento negado también");
  const filaVer = auCon.find((x) => x.accion === "CLAVE_CONSOLA_VER" && x.actor_uid === BRENDA.uid);
  assert.equal(filaVer.cliente_id, "cli-1");
  assert.equal(filaVer.version, 1);
  assert.match(filaVer.detalle, /^consola CONSOLA IPD · PL-\d{4}$/);
  // El mismo tope por hora que las claves PoC.
  await db.collection("poc_claves_limite").doc(BRENDA.uid).set({ inicio_ms: Date.now(), cuenta: 30 });
  await rechaza(llamarC(BRENDA, "ver_consola", { id: conPed.id }), "resource-exhausted", /tope de 30 consultas/);
  await db.collection("poc_claves_limite").doc(BRENDA.uid).delete();
  ok("consola: la ve quien la pidió, quien las crea, administración y los lectores de la bóveda; con tope y rastro");

  // No coincide → vuelve a quien la creó; la clave nueva es otra versión; verifica Recepción.
  await rechaza(llamarC(MARCOS, "verificar", { id: conPed.id }), "failed-precondition", /no te toca/);
  await vaciarCorreos();
  await llamarC(BRENDA, "devolver", { id: conPed.id, diferencias: { faltan: ["LOGISTICA"], nota: "no entra con esa clave" } });
  q = await correos();
  assert.equal(q.length, 1);
  assert.equal(q[0].to, "admin@empresa.com");
  assert.equal(q[0].cc, null, "quien la devuelve no se copia a sí misma");
  assert.match(q[0].subject, /la consola no coincide$/);
  await llamarC(ADMIN, "procesar", { id: conPed.id, credencial: { usuario: "IPD1", clave: "Nueva2468xyz" } });
  con = await sol(conPed.id);
  assert.equal(con.credencial.version, 2);
  assert.equal(con.historial[con.historial.length - 1].nota, "usuario y clave nuevos, en la bóveda");
  assert.equal((await llamarC(BRENDA, "ver_consola", { id: conPed.id })).clave, "Nueva2468xyz");
  assert.equal((await cabCon.ref.collection("versiones").get()).size, 2, "la clave anterior no se borra");
  await llamarC(BRENDA, "devolver", { id: conPed.id, diferencias: { nota: "sigue sin ver LOGISTICA" } });
  await llamarC(ADMIN, "procesar", { id: conPed.id });
  assert.equal((await sol(conPed.id)).credencial.version, 2, "sin credencial nueva, queda la que había");
  await vaciarCorreos();
  await llamarC(BRENDA, "verificar", { id: conPed.id });
  con = await sol(conPed.id);
  assert.equal(con.estado, "verificada");
  assert.equal(con.abierta, false);
  assert.equal(con.vueltas, 2);
  assert.equal((await correos()).length, 0, "la verificación cierra sin correo");
  assert.equal((await llamarC(BRENDA, "ver_consola", { id: conPed.id })).usuario, "IPD1", "cerrada, quien la pidió la sigue consultando");
  ok("consola: \"no coincide\" vuelve a quien la creó, la clave nueva es otra versión y la cierra Recepción");

  // Con lista: las consolas le llegan a quien las crea, y tienen su propio recordatorio.
  await db.collection("empresa").doc("config").set({ plataforma_responsables: ["Victor@Empresa.com"], plataforma_consolas: ["Taller@Empresa.com"] });
  await vaciarCorreos();
  await rechaza(llamarC(BRENDA, "pedir", { tipo: "consola_cambio", device_ids: ["con-1"] }), "invalid-argument", /qué hay que cambiar/);
  const conCambio = await llamarC(BRENDA, "pedir", { tipo: "consola_cambio", device_ids: ["con-1"], nota: "agregar el grupo ADMIN" });
  q = await correos();
  assert.equal(q[0].to, "taller@empresa.com");
  assert.match(q[0].subject, /cambio en la consola$/);
  await vaciarCorreos();
  const recCon = await correr(new Date(Date.now() + 3 * 86400000));
  assert.equal(recCon.enviados, 2, "dos colas, dos correos");
  q = (await db.collection("mail_queue").get()).docs.map((d) => d.data());
  const deCola = (cola) => q.find((m) => m.meta.cola === cola);
  assert.equal(deCola("consolas").to, "taller@empresa.com");
  assert.match(deCola("consolas").subject, /^Consolas PoC · espera 1 solicitud \(la más vieja, hace 3 días\)$/);
  assert.equal(deCola("plataforma").to, "victor@empresa.com");
  assert.doesNotMatch(deCola("plataforma").bodyContent, new RegExp(conCambio.numero), "la consola no sale en la cola de plataforma");
  // Un cambio no exige credencial; lo procesa quien está en la lista aunque no sea administrador.
  await rechaza(llamarC(VICTOR, "procesar", { id: conCambio.id }), "failed-precondition", /no te toca/);
  await llamarC(SOLANGEL, "procesar", { id: conCambio.id });
  con = await sol(conCambio.id);
  assert.equal(con.estado, "procesada");
  assert.equal(con.credencial, undefined);
  await rechaza(llamarC(BRENDA, "ver_consola", { id: conCambio.id }), "not-found", /todavía no tiene usuario y clave/);
  await llamarC(BRENDA, "verificar", { id: conCambio.id });
  ok("consola: con lista, le llega a quien las crea, con su propio recordatorio; un cambio no exige credencial");

  // Desconectar o reconectar una consola también es de quien las crea, no de
  // plataforma (Alberto, 2026-12-08: "desconectar consola debe venir a mí también").
  await vaciarCorreos();
  await db.collection("poc_devices").doc("d-mix").set(dev(60));
  await rechaza(llamarC(BRENDA, "pedir", { tipo: "desconectar", device_ids: ["d-mix", "con-1"] }), "invalid-argument", /Las consolas se desconectan en su propia solicitud/);
  const conBaja = await llamarC(BRENDA, "pedir", { tipo: "desconectar", device_ids: ["con-1"], nota: "Falta de pago" });
  q = await correos();
  assert.equal(q.length, 1);
  assert.equal(q[0].to, "taller@empresa.com", "a quien crea las consolas, no a quien atiende la plataforma");
  assert.match(q[0].subject, /INSTITUTO PANAMENO DE DEPORTES: desconectar 1 consola$/);
  assert.match(q[0].bodyContent, /Nombre de la consola/);
  assert.doesNotMatch(q[0].bodyContent, />CONSOLA</, 'el "serial" CONSOLA no sale como si fuera un serial');
  await rechaza(llamarC(VICTOR, "procesar", { id: conBaja.id }), "failed-precondition", /no te toca/);
  // En el recordatorio sale en la cola de consolas, no en la de plataforma.
  await vaciarCorreos();
  await correr(new Date(Date.now() + 3 * 86400000));
  q = (await db.collection("mail_queue").get()).docs.map((d) => d.data());
  assert.match(q.find((m) => m.meta.cola === "consolas").bodyContent, new RegExp(conBaja.numero));
  assert.doesNotMatch((q.find((m) => m.meta.cola === "plataforma") || { bodyContent: "" }).bodyContent, new RegExp(conBaja.numero));
  await vaciarCorreos();
  await llamarC(SOLANGEL, "procesar", { id: conBaja.id });
  con = await sol(conBaja.id);
  assert.equal(con.estado, "hecha");
  assert.equal(con.abierta, false);
  assert.equal(con.historial.at(-1).accion, "desconectadas en plataforma");
  q = await correos();
  assert.equal(q[0].to, "recepcion@empresa.com");
  assert.match(q[0].subject, /desconectada en plataforma$/);
  // Reconectarla, y arrepentirse antes de que la atiendan: se cancela sola, y el aviso va a consolas.
  const conRec = await llamarC(BRENDA, "pedir", { tipo: "reconectar", device_ids: ["con-1"] });
  await vaciarCorreos();
  const conOtraVez = await llamarC(BRENDA, "pedir", { tipo: "desconectar", device_ids: ["con-1"], nota: "Falta de pago" });
  assert.equal(conOtraVez.numero, null);
  assert.deepEqual(conOtraVez.canceladas, [conRec.numero]);
  q = await correos();
  assert.equal(q.length, 1);
  assert.equal(q[0].to, "taller@empresa.com");
  assert.match(q[0].subject, /cancelada, ya no hay que hacerla$/);
  // Los radios siguen yendo a plataforma.
  await vaciarCorreos();
  const radBaja = await llamarC(BRENDA, "pedir", { tipo: "desconectar", device_ids: ["d-mix"], nota: "Falta de pago" });
  q = await correos();
  assert.equal(q[0].to, "victor@empresa.com");
  await llamarC(BRENDA, "cancelar", { id: radBaja.id, motivo: "prueba" });
  await db.collection("empresa").doc("config").set({ plataforma_responsables: ["Victor@Empresa.com"] });
  ok("consola: desconectarla o reconectarla le llega a quien crea las consolas, con su recordatorio; no se mezcla con radios");

  // ══ Mejoras del 2026-12-11: el SIM de cada radio y los avisos con detalle ══
  // Una programación de radios que ya traen SIM en la Base PoC: quien prepara
  // los SIM Cards recibe copia del pedido, con la tabla que dice cuál lleva
  // cada radio (antes era un correo aparte).
  await db.collection("usuarios").doc(SOLIS.uid).set({ rol: SOLIS.rol, email: SOLIS.email, nombre: SOLIS.nombre, activo: true });
  await db.collection("empresa").doc("config").set({ plataforma_responsables: ["Victor@Empresa.com"] });
  await db.collection("poc_devices").doc("d-s1").set(dev(71, { radio_name: "WPB18", operador: "TIGO", sim_number: "8950702902419318338", sim_phone: "68203368", notas: "Entregar con clip" }));
  await db.collection("poc_devices").doc("d-s2").set(dev(72, { radio_name: "WPB17", operador: "+MOVIL", sim_number: "8950701000000000072" }));
  await db.collection("poc_devices").doc("d-s3").set(dev(73, { radio_name: "WPB16" }));
  await vaciarCorreos();
  const ps1 = await llamar(BRENDA, "pedir", { tipo: "crear", device_ids: ["d-s1", "d-s2", "d-s3"], nota: "Orden 2026121004" });
  assert.deepEqual(ps1.estado_cambiado, [], "crear IDs no cambia el estado de nadie");
  s = await sol(ps1.id);
  assert.deepEqual(s.equipos.map((e) => [e.serial, e.sim, e.operador, e.telefono, e.notas]), [
    ["24522A0671", "8950702902419318338", "TIGO", "68203368", "Entregar con clip"],
    ["24522A0672", "8950701000000000072", "+MOVIL", "", ""],
    ["24522A0673", "", "", "", ""],
  ], "la foto guarda el SIM, la telefónica, el teléfono y las notas");
  q = await correos();
  assert.equal(q.length, 1);
  assert.equal(q[0].to, "victor@empresa.com");
  assert.equal(q[0].cc, "inventario@empresa.com", "sin nadie configurado, quien tenga el rol de inventario");
  assert.match(q[0].bodyContent, /SIM Cards: la tabla dice cuál lleva cada radio\./);
  assert.match(q[0].bodyContent, /SIM Card<\/th>/);
  assert.match(q[0].bodyContent, /Telefónica<\/th>/);
  for (const dato of [/8950702902419318338/, /TIGO/, /8950701000000000072/, /\+MOVIL/, /WPB18/]) assert.match(q[0].bodyContent, dato);
  ok("crear IDs de radios con SIM: la foto guarda SIM, telefónica y notas, y el aviso va con copia a quien prepara los SIM Cards");

  // Con la lista configurada, a esa persona (y no a todo el rol).
  await llamar(BRENDA, "cancelar", { id: ps1.id });
  await db.collection("empresa").doc("config").set({ plataforma_responsables: ["Victor@Empresa.com"], plataforma_sims: [" Bodega@Empresa.com "] });
  await vaciarCorreos();
  const ps2 = await llamar(BRENDA, "pedir", { tipo: "crear", device_ids: ["d-s1", "d-s2", "d-s3"], nota: "Orden 2026121004" });
  q = await correos();
  assert.equal(q[0].cc, "bodega@empresa.com");
  // Sin SIM en la Base PoC no hay nada que preparar.
  await db.collection("poc_devices").doc("d-s4").set(dev(74));
  await vaciarCorreos();
  const ps3 = await llamar(BRENDA, "pedir", { tipo: "crear", device_ids: ["d-s4"] });
  q = await correos();
  assert.equal(q[0].cc, null);
  assert.doesNotMatch(q[0].bodyContent, /SIM Card<\/th>/);
  await llamar(BRENDA, "cancelar", { id: ps3.id });
  ok("quién prepara los SIM sale de la configuración; sin SIM en la Base PoC no se le escribe");

  // Los avisos de lo procesado, lo devuelto y lo cancelado llevan TODO: la
  // tabla con cada radio, quién la pidió y su nota (es el respaldo de Recepción).
  await vaciarCorreos();
  await llamar(VICTOR, "procesar", { id: ps2.id });
  q = await correos();
  assert.equal(q.length, 1);
  assert.ok(q[0].to, "el aviso de procesada va a Taller");
  for (const dato of [/24522A0671/, /24522A0672/, /24522A0673/, /275971/, /WPB17/, /HYTERA PNC360S-R/, /8950702902419318338/, /TIGO/, /GENERAL PD|GENERAL \(Pan-Deportes\)/,
    /Pidió: Brenda Martinez/, /Nota de quien la pidió<\/div>[\s\S]*?Orden 2026121004/]) {
    assert.match(q[0].bodyContent, dato, `al aviso de "procesada" le falta ${dato}`);
  }
  for (const dato of [/24522A0671/, /275972/, /8950701000000000072/]) assert.match(q[0].text, dato);
  await vaciarCorreos();
  await llamar(MARCOS, "devolver", { id: ps2.id, diferencias: { nota: "WPB17 no entra al grupo" } });
  q = await correos();
  for (const dato of [/24522A0672/, /WPB17/, /Pidió: Brenda Martinez/]) assert.match(q[0].bodyContent, dato, `al aviso de "devuelta" le falta ${dato}`);
  await vaciarCorreos();
  await llamar(BRENDA, "cancelar", { id: ps2.id });
  q = await correos();
  assert.equal(q.length, 1);
  for (const dato of [/24522A0671/, /275973/]) assert.match(q[0].bodyContent, dato, `al aviso de "cancelada" le falta ${dato}`);
  ok("los avisos de procesada, devuelta y cancelada llevan la tabla completa, quién la pidió y su nota");

  // Muchos radios: el correo de respaldo no se corta (antes, 40 filas).
  const muchos = [];
  for (let i = 0; i < 45; i++) {
    const id = `d-m${i}`;
    muchos.push(id);
    await db.collection("poc_devices").doc(id).set(dev(i, { serial: `25219B${String(1000 + i)}`, unit_id: String(280000 + i), radio_name: `HOTEL*${i}` }));
  }
  await vaciarCorreos();
  const psm = await llamar(BRENDA, "pedir", { tipo: "crear", device_ids: muchos });
  q = await correos();
  assert.match(q[0].bodyContent, /25219B1000/);
  assert.match(q[0].bodyContent, /25219B1044/, "el radio 45 también va en el correo");
  assert.doesNotMatch(q[0].bodyContent, /y \d+ más/);
  await llamar(BRENDA, "cancelar", { id: psm.id });
  ok("una solicitud de 45 radios lleva los 45 en el correo");

  // ── Cambios remotos (Brenda, 2026-12-14): los radios están con el cliente ──
  for (const n of [1, 2, 3, 4]) {
    await db.collection("poc_devices").doc(`d-r${n}`).set(dev(n, { serial: `25219C${1000 + n}`, unit_id: String(290000 + n), radio_name: `GANDER*${n}` }));
  }
  // 1) Se dice al pedir: plataforma la deja hecha y el taller nunca entra.
  await vaciarCorreos();
  const rem = await llamar(BRENDA, "pedir", { tipo: "cambio", device_ids: ["d-r1", "d-r2"], nota: "Quitar todos los grupos", remoto: true });
  s = await sol(rem.id);
  assert.equal(s.remoto, true);
  assert.equal(s.estado, "pendiente");
  q = await correos();
  assert.equal(q.length, 1);
  assert.equal(q[0].to, "victor@empresa.com");
  assert.match(q[0].subject, /: cambio remoto en 2 radios$/);
  assert.match(q[0].bodyContent, /Los radios están con el cliente: el cambio es remoto y no pasa por Taller/);
  assert.match(q[0].bodyContent, /Qué hay que cambiar<\/div>[\s\S]*?Quitar todos los grupos/);
  assert.match(q[0].bodyContent, /25219C1001/);
  assert.match(q[0].bodyContent, /Grupos \(2\), los mismos en todos los radios/, "la tabla completa, con los grupos");
  // Otra gestión sobre un radio del remoto pendiente: pasa, con su "Ojo".
  const otraR = await llamar(BRENDA, "pedir", { tipo: "cambio", device_ids: ["d-r2"], nota: "Otra cosa", remoto: true });
  assert.deepEqual(otraR.otras, [rem.numero]);
  await llamar(BRENDA, "cancelar", { id: otraR.id });
  await vaciarCorreos();
  await rechaza(llamar(BRENDA, "remoto", { id: rem.id }), "failed-precondition", /no te toca|ya cambió/);
  await rechaza(llamar(MARCOS, "verificar", { id: rem.id }), "failed-precondition");
  await vaciarCorreos();
  const remHecha = await llamar(VICTOR, "procesar", { id: rem.id, correccion: { nota: "Que apaguen y enciendan" } });
  assert.equal(remHecha.estado, "hecha");
  s = await sol(rem.id);
  assert.equal(s.abierta, false);
  assert.equal(s.procesada.por_uid, "u-victor");
  assert.deepEqual(s.historial.map((h) => h.accion), ["pedida", "cambio hecho en plataforma"]);
  q = await correos();
  assert.equal(q.length, 1, "un solo aviso: a quien la pidió");
  assert.equal(q[0].to, "recepcion@empresa.com");
  assert.equal(q[0].cc, null);
  assert.match(q[0].subject, /: cambio hecho en plataforma$/);
  assert.match(q[0].bodyContent, /no pasa por Taller/);
  assert.match(q[0].bodyContent, /Respuesta de plataforma<\/div>[\s\S]*?Que apaguen y enciendan/);
  for (const quien of [MARCOS, SOLANGEL]) await rechaza(llamar(quien, "verificar", { id: rem.id }), "failed-precondition", /ya está cerrada/);
  ok("un cambio remoto: plataforma lo deja hecho, se le avisa a quien lo pidió y el taller no recibe nada");

  // 2) Se dice después, con la solicitud ya procesada y esperando al taller
  //    (PL-0003 de GANDER y PL-0005 de SITE ONE): queda hecha.
  const tar = await llamar(BRENDA, "pedir", { tipo: "cambio", device_ids: ["d-r3"], nota: "Renombrar el radio y el grupo" });
  await llamar(VICTOR, "procesar", { id: tar.id });
  s = await sol(tar.id);
  assert.equal(s.estado, "procesada");
  assert.ok(!("remoto" in s));
  for (const quien of [MARCOS, SOLANGEL, VENDEDOR]) await rechaza(llamar(quien, "remoto", { id: tar.id }), "failed-precondition", /no te toca/);
  await vaciarCorreos();
  const tarHecha = await llamar(BRENDA, "remoto", { id: tar.id });
  assert.equal(tarHecha.estado, "hecha");
  s = await sol(tar.id);
  assert.equal(s.remoto, true);
  assert.equal(s.abierta, false);
  assert.equal(s.remota.por_uid, "u-brenda");
  assert.equal(s.historial[s.historial.length - 1].accion, "hecha: cambio remoto, sin verificación de Taller");
  q = await correos();
  assert.equal(q.length, 1);
  assert.deepEqual(lista(q[0].to), ["marcos@empresa.com", "taller@empresa.com"]);
  assert.match(q[0].subject, /: cambio remoto, ya no hay que verificarla$/);
  assert.match(q[0].bodyContent, /Brenda Martinez indicó que el radio está con el cliente/);
  assert.match(q[0].bodyContent, /25219C1003/);
  await rechaza(llamar(MARCOS, "verificar", { id: tar.id }), "failed-precondition", /ya está cerrada/);
  await rechaza(llamar(BRENDA, "remoto", { id: tar.id }), "failed-precondition", /ya está cerrada/);
  ok("\"los radios están con el cliente\" sobre una ya procesada: queda hecha y al taller se le avisa que ya no la verifica");

  // 3) Se dice después, antes de que plataforma la atienda: sigue en su
  //    lista, sin correo y sin reiniciar la espera; al procesarla queda hecha.
  const pen = await llamar(BRENDA, "pedir", { tipo: "cambio", device_ids: ["d-r4"], nota: "Agregar el grupo ADMIN" });
  const penAntes = await sol(pen.id);
  await vaciarCorreos();
  const penR = await llamar(ADMIN, "remoto", { id: pen.id });
  assert.equal(penR.estado, "pendiente");
  s = await sol(pen.id);
  assert.equal(s.remoto, true);
  assert.equal(s.abierta, true);
  assert.equal(s.esperando_desde.toMillis(), penAntes.esperando_desde.toMillis(), "sigue esperando a plataforma desde que se pidió");
  assert.equal(s.historial[1].accion, "cambio remoto: los radios están con el cliente");
  assert.equal((await correos()).length, 0, "nadie nuevo tiene que hacer nada");
  assert.equal((await llamar(VICTOR, "procesar", { id: pen.id })).estado, "hecha");
  ok("dicho antes de que plataforma la atienda: sigue pendiente y al procesarla queda hecha");

  // ── Observaciones de Brenda, 2026-12-18 ──
  // 1) Ficha cerrada tras una devolución: se pide la desconexión sin reabrirla.
  const cerradaPoc = dev(61, { serial: "25219D1061", unit_id: "291061", deleted: true, activo: false, sim_number: "",
    cierre: { sim_number: "8950701000000000061", operador: "TIGO" } });
  await db.collection("poc_devices").doc("d-c1").set(cerradaPoc);
  await db.collection("poc_devices").doc("d-c2").set(dev(62, { serial: "25219D1062", unit_id: "291062", deleted: true, activo: false }));
  // Su Unit ID lo heredó un radio vivo (el reemplazo): esa no se puede desconectar.
  await db.collection("poc_devices").doc("d-c2-nuevo").set(dev(63, { serial: "25219D1063", unit_id: "291062" }));
  await vaciarCorreos();
  await rechaza(llamar(BRENDA, "pedir", { tipo: "crear", device_ids: ["d-c1"] }), "invalid-argument", /solo se pide la desconexión/);
  await rechaza(llamar(BRENDA, "pedir", { tipo: "desconectar", device_ids: ["d-c2"] }), "failed-precondition", /291062 .*25219D1063.*sigue activo/);
  const dc = await llamar(BRENDA, "pedir", { tipo: "desconectar", device_ids: ["d-c1"], nota: "Devolución de la orden 2026121001", baja: { motivo: "devolucion", detalle: "orden 2026121001" } });
  assert.ok(dc.numero);
  assert.deepEqual(dc.estado_cambiado, [], "la ficha cerrada no se toca");
  const fc = (await db.collection("poc_devices").doc("d-c1").get()).data();
  assert.equal(fc.deleted, true);
  s = await sol(dc.id);
  assert.equal(s.equipos[0].sim, "8950701000000000061", "con el SIM que tenía al cerrarse");
  q = await correos();
  assert.equal(q.length, 1);
  assert.equal(q[0].to, "victor@empresa.com");
  assert.match(q[0].bodyContent, /25219D1061/);
  assert.match(q[0].bodyContent, /8950701000000000061/);
  ok("de una ficha cerrada se pide la desconexión sin reabrirla, salvo que un radio vivo ya use su Unit ID");

  // 2) La nota con renglones, viñetas y negrita llega así al correo; lo que
  //    responde plataforma va en su propio recuadro.
  for (const n2 of [71, 72, 73]) await db.collection("poc_devices").doc(`d-f${n2}`).set(dev(n2, { serial: `25219E10${n2}`, unit_id: String(292000 + n2) }));
  await vaciarCorreos();
  const nota = "Agregar al grupo **SEGURIDAD**:\n- 25219E1071\n- 25219E1072\n\nDespués, renombrar el 25219E1073.";
  const fm = await llamar(BRENDA, "pedir", { tipo: "cambio", device_ids: ["d-f71", "d-f72"], nota, remoto: true });
  s = await sol(fm.id);
  assert.equal(s.nota, nota, "se guarda con sus renglones");
  q = await correos();
  assert.match(q[0].bodyContent, /Agregar al grupo <b>SEGURIDAD<\/b>:<\/p><ul [^>]*><li [^>]*>25219E1071<\/li><li [^>]*>25219E1072<\/li><\/ul><p [^>]*>Después, renombrar/);
  assert.match(q[0].text, /Qué hay que cambiar:\nAgregar al grupo SEGURIDAD:\n- 25219E1071\n- 25219E1072\n\nDespués/);
  // 3) Otro cambio sobre uno de esos radios, mientras el primero sigue pendiente.
  await vaciarCorreos();
  const fm2 = await llamar(BRENDA, "pedir", { tipo: "cambio", device_ids: ["d-f72", "d-f73"], nota: "Renombrar:\n1. 25219E1072 → GARITA\n2. 25219E1073 → PORTON" });
  assert.deepEqual(fm2.otras, [fm.numero]);
  s = await sol(fm2.id);
  assert.match(s.nota, new RegExp(`\n\nOjo: el radio 25219E1072 también está en ${fm.numero} \\(Cambio remoto en 2 radios\\), sin atender\\.$`));
  q = await correos();
  assert.match(q[0].bodyContent, /<ol [^>]*><li [^>]*>25219E1072 → GARITA<\/li><li [^>]*>25219E1073 → PORTON<\/li><\/ol>/);
  ok("las notas llegan con sus renglones, viñetas, numeración y negrita; otra gestión sobre un radio pendiente pasa y lo dice");

  // 4) La copia de todos los avisos (Zuleika y Solangel).
  await db.collection("empresa").doc("config").set({ plataforma_avisos_copia: ["Zuleika@Empresa.com", "taller@empresa.com"] }, { merge: true });
  await vaciarCorreos();
  await llamar(VICTOR, "procesar", { id: fm.id, correccion: { nota: "Listo.\n- Que apaguen y enciendan." } });
  q = await correos();
  assert.equal(q.length, 1);
  assert.equal(q[0].to, "recepcion@empresa.com");
  assert.deepEqual(lista(q[0].cc), ["taller@empresa.com", "zuleika@empresa.com"], "la respuesta de plataforma va con copia");
  assert.match(q[0].bodyContent, /Qué hay que cambiar<\/div>[\s\S]*Respuesta de plataforma<\/div>[\s\S]*<li [^>]*>Que apaguen y enciendan\.<\/li>/, "lo pedido y lo respondido, cada uno en su recuadro");
  await vaciarCorreos();
  const cp = await llamar(BRENDA, "pedir", { tipo: "crear", device_ids: ["d-f73"] });
  q = await correos();
  assert.equal(q[0].to, "victor@empresa.com");
  assert.deepEqual(lista(q[0].cc), ["taller@empresa.com", "zuleika@empresa.com"], "y lo que se le pide a plataforma también");
  await vaciarCorreos();
  await llamar(BRENDA, "cancelar", { id: cp.id });
  q = await correos();
  assert.deepEqual(lista(q[0].cc), ["taller@empresa.com", "zuleika@empresa.com"]);
  await db.collection("empresa").doc("config").update({ plataforma_avisos_copia: admin.firestore.FieldValue.delete() });
  ok("con plataforma_avisos_copia, lo pedido y lo que responde plataforma llegan con copia");

  // 7) Agregar grupos a una consola que ya existe: le llega a quien crea las
  //    consolas, y al procesarla los grupos entran a la ficha de la consola.
  //    A una consola se le agregan grupos, no IDs.
  await db.collection("poc_devices").doc("con-2").set(dev(80, { serial: "CONSOLA", unit_id: "IPD2", unit_id_num: null, radio_name: "CONSOLA IPD 2",
    grupos: ["GENERAL (Pan-Deportes)", "LOGISTICA"] }));
  await db.collection("empresa").doc("config").set({ plataforma_consolas: ["Taller@Empresa.com"] }, { merge: true });
  await vaciarCorreos();
  await rechaza(llamarC(BRENDA, "pedir", { tipo: "consola_cambio", device_ids: ["con-2"], grupos_agregar: ["logistica"] }), "invalid-argument", /ya tiene esos grupos/);
  await rechaza(llamarC(BRENDA, "pedir", { tipo: "cambio", device_ids: ["d-f71"], nota: "x", grupos_agregar: ["SEGURIDAD"] }), "invalid-argument", /cambio en la consola/);
  const ag = await llamarC(BRENDA, "pedir", { tipo: "consola_cambio", device_ids: ["con-2"], grupos_agregar: ["SEGURIDAD", "seguridad", "LOGISTICA", "HTC"] });
  s = await sol(ag.id);
  assert.deepEqual(s.grupos_agregar, ["SEGURIDAD", "HTC"]);
  assert.deepEqual(s.device_ids, ["con-2"], "la solicitud es de la consola; ningún radio viaja");
  assert.equal(s.agregar, undefined);
  q = await correos();
  assert.equal(q.length, 1);
  assert.equal(q[0].to, "taller@empresa.com", "a quien crea las consolas, no a plataforma");
  assert.match(q[0].subject, /agregar 2 grupos a la consola$/);
  assert.match(q[0].bodyContent, /Grupos que se le agregan a la consola \(2\):<\/b><br>SEGURIDAD, HTC/);
  assert.match(q[0].text, /Grupos que se le agregan a la consola \(2\): SEGURIDAD, HTC/);
  await llamarC(SOLANGEL, "procesar", { id: ag.id });
  assert.deepEqual((await db.collection("poc_devices").doc("con-2").get()).data().grupos, ["GENERAL (Pan-Deportes)", "LOGISTICA", "SEGURIDAD", "HTC"],
    "al procesarla, los grupos quedan en la ficha de la consola");
  // "No coincide" y otra vuelta: no se repiten.
  await llamarC(BRENDA, "devolver", { id: ag.id, diferencias: { nota: "No veo HTC" } });
  await llamarC(SOLANGEL, "procesar", { id: ag.id });
  assert.deepEqual((await db.collection("poc_devices").doc("con-2").get()).data().grupos, ["GENERAL (Pan-Deportes)", "LOGISTICA", "SEGURIDAD", "HTC"]);
  await llamarC(BRENDA, "verificar", { id: ag.id });
  assert.equal((await sol(ag.id)).estado, "verificada");
  ok("a una consola se le agregan grupos: va a quien crea las consolas y, al procesarla, quedan en su ficha de la Base PoC");

  // ── Las reglas ──
  await reglas();
  ok("desde el navegador nadie escribe la colección ni lee la bóveda de consolas; el personal lee las solicitudes; la lista de responsables la cambia solo administración");

  console.log(`\nsolicitudes-plataforma: ${n} bloques en verde`);
  process.exit(0);
})().catch((e) => { console.error("\nFALLÓ:", e); process.exit(1); });

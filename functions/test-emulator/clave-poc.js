// Bóveda de claves PoC: el núcleo de la callable `clavePoc` contra el emulador
// de Firestore (8080):
//   firebase emulators:exec --only firestore --project demo-clave-poc \
//     "node functions/test-emulator/clave-poc.js"
// Vive FUERA de test/ para que `npm test` no lo levante.
//
// Qué protege:
//   · sin la llave maestra (o con una de relleno) la bóveda se niega;
//   · ve administración y la lista de lectores; genera, rota y vuelve atrás
//     solo administración; cada negativa queda en la auditoría;
//   · la clave nunca queda en claro en Firestore, ni en el rastro;
//   · las claves viejas se conservan TODAS y se puede volver a cualquiera
//     (versión nueva con el mismo secreto);
//   · un lector ve la vigente y la inmediata anterior, nada más viejo;
//   · tope de 30 consultas por hora, en la misma transacción que el rastro;
//   · un registro tocado no descifra y no cuenta como consulta;
//   · la ficha que queda tras una fusión o un traslado hereda la clave.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const admin = require("firebase-admin");

process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080";
admin.initializeApp({ projectId: "demo-clave-poc" });
const { ejecutar } = require("../src/callable/clavePoc");
const C = require("../src/domain/clavePoc");
const db = admin.firestore();

const SECRETO = crypto.randomBytes(32).toString("base64");
const ADMIN = { uid: "u-admin", email: "Admin@Empresa.com", rol: "administrador", nombre: "Rosa" };
const LECTOR = { uid: "u-victor", email: "victor@empresa.com", rol: "recepcion", nombre: "Victor" };
const TECNICO = { uid: "u-tec", email: "tec@empresa.com", rol: "tecnico", nombre: "Marcos" };
const AJENO = { uid: "u-otro", email: "otro@empresa.com", rol: "tecnico", nombre: "Otro" };

async function borrarColeccion(ref) {
  for (const d of (await ref.get()).docs) {
    for (const sub of await d.ref.listCollections()) await borrarColeccion(sub);
    await d.ref.delete();
  }
}
async function limpiar() {
  for (const c of ["poc_credenciales", "poc_claves_audit", "poc_claves_limite", "clientes", "empresa", "ordenes_de_servicio", "poc_devices", "solicitudes_plataforma"]) await borrarColeccion(db.collection(c));
}
// El secreto va por `resto` y no con valor por defecto: un `undefined`
// explícito tiene que llegar como undefined (es justo uno de los casos).
const llamar = (actor, accion, datos, ...resto) => ejecutar({ actor, accion, datos, secreto: resto.length ? resto[0] : SECRETO });
const rechaza = async (promesa, codigo, re) => {
  let err = null;
  try { await promesa; } catch (e) { err = e; }
  assert.ok(err, `debía rechazar (${codigo})`);
  assert.equal(err.code, codigo, err.message);
  if (re) assert.match(String(err.message), re);
};
const audit = async (accion) => (await db.collection("poc_claves_audit").where("accion", "==", accion).get()).docs.map((d) => d.data());
// Todo lo que hay guardado en la bóveda y en su rastro, como texto.
async function volcado() {
  const partes = [];
  const recorrer = async (ref) => {
    for (const d of (await ref.get()).docs) {
      partes.push(JSON.stringify(d.data()));
      for (const sub of await d.ref.listCollections()) await recorrer(sub);
    }
  };
  for (const c of ["poc_credenciales", "poc_claves_audit", "poc_claves_limite"]) await recorrer(db.collection(c));
  return partes.join("\n");
}

async function sembrar() {
  await limpiar();
  await db.collection("empresa").doc("config").set({ poc_claves_lectores: ["Victor@empresa.com", "tec@empresa.com"] });
  await db.collection("clientes").doc("cli-nuevo").set({ nombre: "CLIENTE NUEVO", activo: true });
  await db.collection("poc_devices").doc("dev-1").set({ cliente_id: "cli-nuevo", serial: "24A1", deleted: false, activo: true });
  await db.collection("solicitudes_plataforma").doc("pl-1").set({ cliente_id: "cli-nuevo", tipo: "crear", estado: "pendiente", equipos: [{ device_id: "dev-1" }] });
  await db.collection("clientes").doc("cli-a").set({ nombre: "TRANSPORTES DEL ISTMO", activo: true });
  await db.collection("clientes").doc("cli-b").set({ nombre: "NAVIERA PUNTA CHAME", activo: true });
  await db.collection("ordenes_de_servicio").doc("2026120701").set({ cliente_id: "cli-a", cliente: "TRANSPORTES DEL ISTMO" });
  await db.collection("ordenes_de_servicio").doc("2026120702").set({ cliente_id: "cli-b", cliente: "NAVIERA PUNTA CHAME" });
}

let n = 0;
const ok = (m) => { n++; console.log("  PASS", m); };

(async () => {
  await sembrar();

  // ── Sin llave maestra: se niega ──
  const sinLlave = await llamar(ADMIN, "estado", { clienteId: "cli-a" }, "");
  assert.equal(sinLlave.configurada, false);
  assert.equal(sinLlave.existe, false);
  for (const malo of ["", undefined, "MISSING_SECRET", crypto.randomBytes(16).toString("base64")]) {
    await rechaza(llamar(ADMIN, "generar", { clienteId: "cli-a" }, malo), "failed-precondition", /no está configurada/);
    await rechaza(llamar(ADMIN, "ver", { clienteId: "cli-a" }, malo), "failed-precondition", /no está configurada/);
  }
  assert.equal((await db.collection("poc_credenciales").get()).size, 0);
  ok("sin la llave maestra (o con una de relleno) no se genera ni se ve nada");

  // ── Permisos ──
  await rechaza(llamar(AJENO, "estado", { clienteId: "cli-a" }), "permission-denied", /No tienes permiso/);
  await rechaza(llamar(AJENO, "ver", { clienteId: "cli-a" }), "permission-denied");
  await rechaza(llamar({ ...ADMIN, activo: false }, "estado", { clienteId: "cli-a" }), "permission-denied");
  await rechaza(llamar(LECTOR, "generar", { clienteId: "cli-a" }), "permission-denied", /administración/);
  await rechaza(llamar(TECNICO, "rotar", { clienteId: "cli-a", motivo: "porque sí" }), "permission-denied");
  await rechaza(llamar(TECNICO, "revertir", { clienteId: "cli-a", version: 1, motivo: "porque sí" }), "permission-denied");
  await rechaza(llamar({}, "estado", { clienteId: "cli-a" }), "unauthenticated");
  await rechaza(llamar(ADMIN, "borrar", { clienteId: "cli-a" }), "invalid-argument");
  await rechaza(llamar(ADMIN, "estado", { clienteId: "cli/a" }), "invalid-argument");
  const negadas = await audit("CLAVE_POC_DENEGADA");
  assert.equal(negadas.length, 6);
  assert.ok(negadas.every((a) => a.cliente_id === "cli-a" && a.cliente_nombre === "TRANSPORTES DEL ISTMO" && a.actor_uid && a.detalle));
  ok("ve administración y la lista; generar, rotar y volver atrás solo administración; cada negativa queda anotada");

  // ── Generar ──
  await rechaza(llamar(ADMIN, "ver", { clienteId: "cli-a" }), "not-found", /todavía no tiene clave/);
  await rechaza(llamar(ADMIN, "rotar", { clienteId: "cli-a", motivo: "no hay nada que rotar" }), "not-found");
  await rechaza(llamar(ADMIN, "generar", { clienteId: "cli-nope" }), "not-found", /no existe/);
  const g = await llamar(ADMIN, "generar", { clienteId: "cli-a" });
  assert.deepEqual(g, { ok: true, version: 1, origen: "generada", revertida_de: null });
  assert.ok(!("clave" in g), "generar no devuelve la clave: verla es otra consulta, con su rastro");
  await rechaza(llamar(ADMIN, "generar", { clienteId: "cli-a" }), "failed-precondition", /ya tiene clave/);
  const v1 = await llamar(ADMIN, "ver", { clienteId: "cli-a" });
  assert.equal(v1.version, 1);
  assert.equal(v1.vigente, true);
  assert.equal(v1.clave.length, C.LARGO);
  assert.doesNotMatch(v1.clave, /[0O1lI]/);
  assert.equal(v1.consultas_restantes, C.LIMITE_POR_HORA - 1);
  ok("administración genera la primera clave; no se puede generar dos veces");

  // ── Quien atiende la plataforma genera la primera clave de un cliente nuevo ──
  const CFG = db.collection("empresa").doc("config");
  await CFG.set({ plataforma_responsables: ["Victor@empresa.com"] }, { merge: true });
  await rechaza(llamar(TECNICO, "generar", { clienteId: "cli-nuevo" }), "permission-denied", /quien atiende la plataforma/);
  assert.equal((await llamar(TECNICO, "estado", { clienteId: "cli-nuevo" })).puede_generar, false);
  await db.collection("poc_devices").doc("dev-2").set({ cliente_id: "cli-nuevo", serial: "24A2", deleted: false, activo: true });
  const conRadio = await llamar(LECTOR, "estado", { clienteId: "cli-nuevo" });
  assert.deepEqual([conRadio.en_servicio, conRadio.puede_generar], [1, false]);
  await rechaza(llamar(LECTOR, "generar", { clienteId: "cli-nuevo" }), "failed-precondition", /1 radio en servicio/);
  assert.equal((await llamar(ADMIN, "estado", { clienteId: "cli-nuevo" })).puede_generar, true, "administración decide");
  await db.collection("poc_devices").doc("dev-2").delete();
  const nuevo = await llamar(LECTOR, "estado", { clienteId: "cli-nuevo" });
  assert.deepEqual([nuevo.en_servicio, nuevo.puede_generar], [0, true]);
  assert.equal((await llamar(LECTOR, "generar", { clienteId: "cli-nuevo" })).version, 1);
  await rechaza(llamar(LECTOR, "rotar", { clienteId: "cli-nuevo", motivo: "porque sí" }), "permission-denied");
  assert.equal((await audit("CLAVE_POC_GENERAR")).filter((a) => a.actor_uid === "u-victor").length, 1);
  await borrarColeccion(db.collection("poc_claves_limite"));
  ok("quien atiende la plataforma genera la primera clave solo si el cliente no tiene radios en servicio; no la rota");

  // ── Lector: la ve, con su rastro y su orden ──
  const lv = await llamar(LECTOR, "ver", { clienteId: "cli-a", ordenId: "2026120701" });
  assert.equal(lv.clave, v1.clave);
  const ajena = await llamar(TECNICO, "ver", { clienteId: "cli-a", ordenId: "2026120702" });
  assert.equal(ajena.clave, v1.clave);
  const vistas = await audit("CLAVE_POC_VER");
  assert.equal(vistas.length, 3);
  assert.equal(vistas.find((a) => a.actor_uid === "u-victor").orden_id, "2026120701");
  assert.equal(vistas.find((a) => a.actor_uid === "u-victor").actor_email, "victor@empresa.com");
  assert.equal(vistas.find((a) => a.actor_uid === "u-tec").orden_id, null, "una orden de OTRO cliente no se anota");
  assert.equal((await db.collection("poc_claves_limite").doc("u-victor").get()).data().cuenta, 1);
  ok("el lector la ve; queda quién, cuándo, de qué cliente y desde qué orden");

  // ── Rotar: la vieja queda ──
  await rechaza(llamar(ADMIN, "rotar", { clienteId: "cli-a" }), "invalid-argument", /motivo/);
  await rechaza(llamar(ADMIN, "rotar", { clienteId: "cli-a", motivo: " x " }), "invalid-argument", /motivo/);
  const r2 = await llamar(ADMIN, "rotar", { clienteId: "cli-a", motivo: "Un técnico que la conocía ya no trabaja aquí" });
  assert.deepEqual(r2, { ok: true, version: 2, origen: "rotada", revertida_de: null });
  const v2 = await llamar(ADMIN, "ver", { clienteId: "cli-a" });
  assert.equal(v2.version, 2);
  assert.notEqual(v2.clave, v1.clave);
  const anterior = await llamar(LECTOR, "ver", { clienteId: "cli-a", version: 1 });
  assert.equal(anterior.clave, v1.clave);
  assert.equal(anterior.vigente, false);
  assert.equal((await audit("CLAVE_POC_VER_ANTERIOR")).length, 1);
  await llamar(ADMIN, "rotar", { clienteId: "cli-a", motivo: "Segunda rotación de prueba" });
  const v3 = await llamar(ADMIN, "ver", { clienteId: "cli-a" });
  await rechaza(llamar(LECTOR, "ver", { clienteId: "cli-a", version: 1 }), "permission-denied", /solo la ve administración/);
  assert.equal((await llamar(LECTOR, "ver", { clienteId: "cli-a", version: 2 })).clave, v2.clave);
  assert.equal((await llamar(ADMIN, "ver", { clienteId: "cli-a", version: 1 })).clave, v1.clave, "la primera sigue guardada");
  await rechaza(llamar(ADMIN, "ver", { clienteId: "cli-a", version: 9 }), "permission-denied");
  ok("rotar pide motivo y conserva las anteriores; el lector ve la vigente y la inmediata anterior");

  // ── Volver a una clave anterior ──
  await rechaza(llamar(ADMIN, "revertir", { clienteId: "cli-a", version: 1 }), "invalid-argument", /motivo/);
  await rechaza(llamar(ADMIN, "revertir", { clienteId: "cli-a", version: 3, motivo: "esa es la vigente" }), "invalid-argument", /anterior a la vigente/);
  await rechaza(llamar(ADMIN, "revertir", { clienteId: "cli-a", version: 99, motivo: "no existe" }), "invalid-argument");
  await rechaza(llamar(ADMIN, "revertir", { clienteId: "cli-a", version: "uno", motivo: "no es número" }), "invalid-argument");
  const rv = await llamar(ADMIN, "revertir", { clienteId: "cli-a", version: 1, motivo: "El servidor nunca se cambió: seguimos con la primera" });
  assert.deepEqual(rv, { ok: true, version: 4, origen: "revertida", revertida_de: 1 });
  const v4 = await llamar(ADMIN, "ver", { clienteId: "cli-a" });
  assert.equal(v4.version, 4);
  assert.equal(v4.clave, v1.clave);
  const eAdmin = await llamar(ADMIN, "estado", { clienteId: "cli-a" });
  assert.equal(eAdmin.existe, true);
  assert.equal(eAdmin.version, 4);
  assert.deepEqual(eAdmin.versiones.map((v) => v.version), [4, 3, 2, 1]);
  assert.deepEqual(eAdmin.versiones.map((v) => v.origen), ["revertida", "rotada", "rotada", "generada"]);
  assert.equal(eAdmin.versiones[0].revertida_de, 1);
  assert.equal(eAdmin.versiones[0].vigente, true);
  assert.match(eAdmin.versiones[0].motivo, /seguimos con la primera/);
  assert.ok(!JSON.stringify(eAdmin).includes(v1.clave) && !JSON.stringify(eAdmin).includes(v3.clave), "estado no trae claves");
  const eLector = await llamar(LECTOR, "estado", { clienteId: "cli-a" });
  assert.deepEqual(eLector.versiones.map((v) => v.version), [4, 3]);
  assert.deepEqual(eLector.puede, { ver: true, administrar: false });
  assert.equal((await llamar(ADMIN, "ver", { clienteId: "cli-a", version: 3 })).clave, v3.clave, "la que se dejó atrás también queda");
  const cab = (await db.collection("poc_credenciales").doc("cli-a").get()).data();
  assert.equal(cab.version, 4);
  assert.equal(cab.versiones_total, 4);
  assert.equal((await db.collection("poc_credenciales").doc("cli-a").collection("versiones").get()).size, 4);
  assert.equal((await audit("CLAVE_POC_REVERTIR"))[0].detalle, "vuelve a la clave de la versión 1");
  assert.equal((await audit("CLAVE_POC_ROTAR")).length, 2);
  ok("se puede volver a cualquier clave anterior: versión nueva, mismo secreto, con motivo y rastro");

  // ── Nada en claro ──
  const todo = await volcado();
  for (const clave of [v1.clave, v2.clave, v3.clave]) assert.ok(!todo.includes(clave), "una clave quedó en claro en Firestore");
  assert.ok(!todo.includes(SECRETO));
  ok("ni la bóveda ni el rastro guardan una clave en claro");

  // ── Tope por hora ──
  await db.collection("poc_claves_limite").doc("u-tec").set({ inicio_ms: Date.now(), cuenta: C.LIMITE_POR_HORA });
  const antes = (await audit("CLAVE_POC_VER")).length;
  await rechaza(llamar(TECNICO, "ver", { clienteId: "cli-a" }), "resource-exhausted", /tope de 30 consultas/);
  assert.equal((await audit("CLAVE_POC_VER")).length, antes);
  assert.equal((await db.collection("poc_claves_limite").doc("u-tec").get()).data().cuenta, C.LIMITE_POR_HORA);
  assert.ok((await audit("CLAVE_POC_DENEGADA")).some((a) => a.actor_uid === "u-tec" && /tope/.test(a.detalle)));
  await db.collection("poc_claves_limite").doc("u-tec").set({ inicio_ms: Date.now() - C.VENTANA_MS - 1000, cuenta: C.LIMITE_POR_HORA });
  assert.equal((await llamar(TECNICO, "ver", { clienteId: "cli-a" })).clave, v1.clave);
  assert.equal((await db.collection("poc_claves_limite").doc("u-tec").get()).data().cuenta, 1);
  ok("30 consultas por hora por usuario; la negativa no suma y pasada la hora vuelve a entrar");

  // ── Registro tocado ──
  await llamar(ADMIN, "generar", { clienteId: "cli-b" });
  const vb = await llamar(ADMIN, "ver", { clienteId: "cli-b" });
  const refB = db.collection("poc_credenciales").doc("cli-b").collection("versiones").doc("v1");
  const original = (await refB.get()).data();
  const robado = (await db.collection("poc_credenciales").doc("cli-a").collection("versiones").doc("v4").get()).data();
  const cuentaAntes = (await db.collection("poc_claves_limite").doc("u-admin").get()).data().cuenta;
  const vistasAntes = (await audit("CLAVE_POC_VER")).length;
  await refB.update({ clave_cifrada: robado.clave_cifrada, iv: robado.iv, tag: robado.tag });
  await rechaza(llamar(ADMIN, "ver", { clienteId: "cli-b" }), "data-loss", /no se pudo leer/);
  assert.equal((await db.collection("poc_claves_limite").doc("u-admin").get()).data().cuenta, cuentaAntes);
  assert.equal((await audit("CLAVE_POC_VER")).length, vistasAntes);
  await refB.set(original);
  assert.equal((await llamar(ADMIN, "ver", { clienteId: "cli-b" })).clave, vb.clave);
  ok("pegarle a un cliente el registro cifrado de otro no descifra, y no cuenta como consulta");

  // ── Herencia por fusión de duplicados ──
  await db.collection("clientes").doc("cli-canon").set({ nombre: "NAVIERA PUNTA CHAME, S.A.", activo: true });
  await db.collection("clientes").doc("cli-b").update({ deleted: true, merged_into: "cli-canon" });
  await rechaza(llamar(ADMIN, "generar", { clienteId: "cli-b" }), "failed-precondition", /fusionada o trasladada/);
  const eCanon = await llamar(LECTOR, "estado", { clienteId: "cli-canon" });
  assert.equal(eCanon.existe, true);
  assert.equal(eCanon.version, 1);
  assert.equal((await llamar(ADMIN, "ver", { clienteId: "cli-canon" })).clave, vb.clave);
  assert.equal((await db.collection("poc_credenciales").doc("cli-b").get()).data().movida_a, "cli-canon");
  await rechaza(llamar(ADMIN, "ver", { clienteId: "cli-b" }), "not-found");
  assert.equal((await llamar(ADMIN, "estado", { clienteId: "cli-b" })).existe, false);
  const her = await audit("CLAVE_POC_HEREDADA");
  assert.equal(her.length, 1);
  assert.equal(her[0].cliente_id, "cli-canon");
  assert.match(her[0].detalle, /cli-b/);
  await rechaza(llamar(ADMIN, "generar", { clienteId: "cli-canon" }), "failed-precondition", /ya tiene clave/);
  await llamar(ADMIN, "rotar", { clienteId: "cli-canon", motivo: "Rotación después de la fusión" });
  assert.equal((await llamar(ADMIN, "ver", { clienteId: "cli-canon", version: 1 })).clave, vb.clave);
  ok("la ficha que queda tras fusionar duplicados hereda la clave y su historial");

  // ── Herencia por traslado de cuenta; con dos candidatas no se adivina ──
  await db.collection("clientes").doc("cli-nueva").set({ nombre: "ISTMO LOGISTICS", activo: true });
  await db.collection("clientes").doc("cli-a").update({ activo: false, trasladado_a: "cli-nueva" });
  assert.equal((await llamar(ADMIN, "ver", { clienteId: "cli-nueva" })).clave, v1.clave, "generar/ver/estado heredan igual");
  assert.equal((await llamar(ADMIN, "estado", { clienteId: "cli-nueva" })).versiones.length, 4);

  await db.collection("clientes").doc("cli-x").set({ nombre: "X", activo: true });
  await db.collection("clientes").doc("cli-y").set({ nombre: "Y", activo: true });
  await db.collection("clientes").doc("cli-z").set({ nombre: "Z", activo: true });
  await llamar(ADMIN, "generar", { clienteId: "cli-x" });
  await llamar(ADMIN, "generar", { clienteId: "cli-y" });
  await db.collection("clientes").doc("cli-x").update({ deleted: true, merged_into: "cli-z" });
  await db.collection("clientes").doc("cli-y").update({ deleted: true, merged_into: "cli-z" });
  assert.equal((await llamar(ADMIN, "estado", { clienteId: "cli-z" })).existe, false);
  assert.ok(!(await db.collection("poc_credenciales").doc("cli-x").get()).data().movida_a);
  ok("un traslado de cuenta también hereda; con dos fichas viejas con clave no se hereda ninguna");

  const final = await volcado();
  for (const clave of [v1.clave, v2.clave, v3.clave, vb.clave]) assert.ok(!final.includes(clave));

  console.log(`\nclave-poc: ${n} bloques en verde`);
  process.exit(0);
})().catch((e) => { console.error("\nFALLÓ:", e); process.exit(1); });

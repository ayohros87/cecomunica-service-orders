// Solicitudes a plataforma en un día cargado: ¿aguanta, y cuánto trabajo le
// deja a cada quien? Corre el núcleo real de la callable contra el emulador:
//   firebase emulators:exec --only firestore --project demo-plataforma \
//     "node functions/test-emulator/plataforma-dia-pico.js"
// No está en CI: es una medición, no una prueba de regresión (aunque falla si
// algo se rompe o se dispara). Vive fuera de test/ para que `npm test` no lo levante.
//
// De dónde sale el día (producción, 120 días hasta el 2026-12-09):
//   · radios dados de alta por día: mediana 5, p90 24, máximo 48;
//   · pedidos de crear IDs por día: mediana 2, máximo 4; radios por pedido: hasta 46;
//   · bajas por día: mediana 1, máximo 3 (hasta 25 radios);
//   · reemplazos por día: mediana 1, máximo 7; consolas: máximo 2;
//   · todo junto, el peor día habría sido de 9 solicitudes (mediana 3).
// Aquí se simula el DOBLE de ese peor día (19 solicitudes), encima de 300
// solicitudes viejas que el taller nunca verificó, y además el caso límite:
// una sola solicitud de 200 radios con 30 grupos.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const admin = require("firebase-admin");

process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080";
admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT || "demo-plataforma" });
const { ejecutar, pedirDeSistema } = require("../src/callable/solicitudesPlataforma");
const db = admin.firestore();
const SECRETO = crypto.randomBytes(32).toString("base64");

const BRENDA = { uid: "u-brenda", email: "recepcion@empresa.com", rol: "recepcion", nombre: "Brenda" };
const VICTOR = { uid: "u-victor", email: "victor@empresa.com", rol: "recepcion", nombre: "Victor" };
const ALBERTO = { uid: "u-admin", email: "alberto@empresa.com", rol: "administrador", nombre: "Alberto" };
const ZULEIKA = { uid: "u-zul", email: "zuleika@empresa.com", rol: "administrador", nombre: "Zuleika" };
const JEFA = { uid: "u-jefa", email: "taller@empresa.com", rol: "jefe_taller", nombre: "Solangel" };
const TEC1 = { uid: "u-tec1", email: "tec1@empresa.com", rol: "tecnico", nombre: "Técnico 1" };
const TEC2 = { uid: "u-tec2", email: "tec2@empresa.com", rol: "tecnico", nombre: "Técnico 2" };
const GENTE = [BRENDA, VICTOR, ALBERTO, ZULEIKA, JEFA, TEC1, TEC2];

const COLS = ["solicitudes_plataforma", "poc_devices", "clientes", "empresa", "usuarios", "mail_queue", "contadores",
  "poc_consolas_credenciales", "poc_claves_audit", "poc_claves_limite"];

const tiempos = {};      // paso → [ms]
const pasos = {};        // persona → n
async function llamar(actor, accion, datos, etiqueta) {
  const t0 = process.hrtime.bigint();
  const r = await ejecutar({ actor, accion, datos, secreto: SECRETO });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  (tiempos[etiqueta || accion] = tiempos[etiqueta || accion] || []).push(ms);
  pasos[actor.nombre] = (pasos[actor.nombre] || 0) + 1;
  return r;
}
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const GRUPOS = (n) => Array.from({ length: n }, (_, i) => `GRUPO OPERATIVO ${String(i + 1).padStart(2, "0")}`);

let serie = 0;
async function radios(cliente, n, grupos = 22, extra = {}) {
  const ids = [];
  let lote = db.batch();
  for (let i = 0; i < n; i++) {
    serie++;
    const id = `r${serie}`;
    lote.set(db.collection("poc_devices").doc(id), {
      cliente_id: cliente, cliente_nombre: `CLIENTE ${cliente.toUpperCase()}`, serial: `24522A${String(serie).padStart(5, "0")}`,
      unit_id: String(280000 + serie), unit_id_num: 280000 + serie, radio_name: `MOVIL ${serie}`, modelo: "PNC360S-R", modelo_label: "HYTERA PNC360S-R",
      ip: "main.cecomunica.net", gps: true, grupos: GRUPOS(grupos), sim_number: `8950700000${String(serie).padStart(8, "0")}`,
      gestion_id: `GC-${cliente}`, contrato_id: `SERV-${cliente}`, activo: true, deleted: false, ...extra,
    });
    ids.push(id);
    if (ids.length % 400 === 0) { await lote.commit(); lote = db.batch(); }
  }
  await lote.commit();
  return ids;
}
async function consola(cliente) {
  serie++;
  const id = `con${serie}`;
  await db.collection("poc_devices").doc(id).set({ cliente_id: cliente, cliente_nombre: `CLIENTE ${cliente.toUpperCase()}`, serial: "CONSOLA",
    unit_id: `${cliente.toUpperCase()}1`, radio_name: `CONSOLA ${cliente.toUpperCase()}`, ip: "main.cecomunica.net", grupos: GRUPOS(22), activo: true, deleted: false });
  return id;
}

(async () => {
  for (const c of COLS) await db.recursiveDelete(db.collection(c));
  for (const u of GENTE) await db.collection("usuarios").doc(u.uid).set({ rol: u.rol, email: u.email, nombre: u.nombre, activo: true });
  await db.collection("empresa").doc("config").set({ plataforma_responsables: [VICTOR.email], plataforma_consolas: [ALBERTO.email], plataforma_copia: [ZULEIKA.email] });

  // ── Lo acumulado: 300 solicitudes que plataforma procesó y el taller nunca verificó ──
  const VIEJAS = 300;
  {
    let lote = db.batch();
    for (let i = 1; i <= VIEJAS; i++) {
      const eq = Array.from({ length: 6 }, (_, k) => ({ device_id: `v${i}-${k}`, serial: `VIEJO${i}${k}`, unit_id: String(100000 + i * 10 + k), radio_name: `V ${i}-${k}`,
        modelo: "HYTERA PNC360S-R", ip: "main.cecomunica.net", gps: true, grupos: GRUPOS(22), sim: "" }));
      lote.set(db.collection("solicitudes_plataforma").doc(`vieja${i}`), {
        tipo: "crear", numero: `PL-${String(i).padStart(4, "0")}`, estado: "procesada", abierta: true, vueltas: 0, cliente_id: `viejo${i}`, cliente_nombre: `VIEJO ${i}`,
        equipos: eq, n_equipos: eq.length, device_ids: eq.map((e) => e.device_id), seriales_norm: eq.map((e) => e.serial),
        pedida: { por_uid: BRENDA.uid, por_nombre: "Brenda", at: admin.firestore.Timestamp.now() }, historial: [],
        created_at: admin.firestore.Timestamp.now(), esperando_desde: admin.firestore.Timestamp.now(),
      });
      if (i % 100 === 0) { await lote.commit(); lote = db.batch(); }
    }
    await lote.commit();
    await db.collection("contadores").doc("solicitudes_plataforma").set({ ultimo: VIEJAS });
  }

  // ── El día: el doble del peor día real ──
  const CREAR = [48, 46, 24, 12, 6, 5, 3, 1];          // 8 pedidos de crear IDs (145 radios)
  const BAJAS = [25, 8, 3, 2, 1];                      // 5 bajas (39 radios)
  const REEMPLAZOS = 4;                                // 4 radios que salen en un reemplazo
  const sols = { crear: [], bajas: [], reemp: [], consolas: [] };

  // Recepción guarda sus lotes (cada uno pide solo al guardarse).
  for (const [i, n] of CREAR.entries()) {
    const ids = await radios(`crear${i}`, n);
    sols.crear.push(await llamar(BRENDA, "pedir", { tipo: "crear", device_ids: ids }, `pedir crear`));
  }
  for (const [i, n] of BAJAS.entries()) {
    const ids = await radios(`baja${i}`, n);
    sols.bajas.push(await llamar(BRENDA, "pedir", { tipo: "desconectar", device_ids: ids, nota: "Falta de pago" }, "pedir desconectar"));
  }
  for (let i = 0; i < REEMPLAZOS; i++) {
    const ids = await radios(`reemp${i}`, 1);
    const t0 = process.hrtime.bigint();
    const r = await pedirDeSistema({ tipo: "desconectar", device_ids: ids, nota: "Sale en un reemplazo", gestion_id: `GC-reemp${i}`, origen: { tipo: "reemplazo", gestion_id: `GC-reemp${i}`, orden_id: `o${i}` } });
    (tiempos["pedir (el app, reemplazo)"] = tiempos["pedir (el app, reemplazo)"] || []).push(Number(process.hrtime.bigint() - t0) / 1e6);
    sols.reemp.push(r);
  }
  const con1 = await consola("crear0");
  const con2 = await consola("crear1");
  sols.consolas.push(await llamar(BRENDA, "pedir", { tipo: "consola", device_ids: [con1] }, "pedir consola"));
  sols.consolas.push(await llamar(BRENDA, "pedir", { tipo: "consola", device_ids: [con2] }, "pedir consola"));

  // Dos personas de Recepción pidiendo a la vez (el consecutivo es un solo
  // documento): lo normal, de a dos; y el exceso, seis de golpe.
  const pares = [];
  for (let i = 0; i < 3; i++) {
    const a = await radios(`par${i}a`, 3);
    const b = await radios(`par${i}b`, 3);
    const t = Date.now();
    const r = await Promise.all([a, b].map((ids) => ejecutar({ actor: BRENDA, accion: "pedir", datos: { tipo: "crear", device_ids: ids }, secreto: SECRETO })));
    pares.push(Date.now() - t);
    assert.notEqual(r[0].numero, r[1].numero);
  }
  const aLaVez = [];
  for (let i = 0; i < 6; i++) aLaVez.push(await radios(`vez${i}`, 3));
  const t0 = Date.now();
  const juntas = await Promise.all(aLaVez.map((ids) => ejecutar({ actor: BRENDA, accion: "pedir", datos: { tipo: "crear", device_ids: ids }, secreto: SECRETO })));
  const msJuntas = Date.now() - t0;
  assert.equal(new Set(juntas.map((r) => r.numero)).size, 6, "seis pedidos a la vez: seis consecutivos distintos");

  // El caso límite: una solicitud de 200 radios con 30 grupos cada uno.
  const grande = await llamar(BRENDA, "pedir", { tipo: "crear", device_ids: await radios("grande", 200, 30) }, "pedir crear (200 radios)");
  const docGrande = (await db.collection("solicitudes_plataforma").doc(grande.id).get()).data();
  const kbGrande = Math.round(Buffer.byteLength(JSON.stringify(docGrande)) / 1024);

  const pedidasHoy = sols.crear.length + sols.bajas.length + sols.reemp.length + sols.consolas.length;

  // ── Plataforma atiende ──
  for (const s of sols.crear) await llamar(VICTOR, "procesar", { id: s.id }, "procesar");
  for (const s of [...sols.bajas, ...sols.reemp]) await llamar(VICTOR, "procesar", { id: s.id }, "marcar hecha");
  await llamar(VICTOR, "procesar", { id: grande.id }, "procesar (200 radios)");
  for (const [i, s] of sols.consolas.entries()) await llamar(ALBERTO, "procesar", { id: s.id, credencial: { usuario: `CON${i}`, clave: "Clave2468xyz" } }, "procesar consola");

  // ── El taller verifica (uno devuelve) y Recepción verifica sus consolas ──
  await llamar(TEC1, "devolver", { id: sols.crear[0].id, diferencias: { faltan: ["GRUPO OPERATIVO 07"] } }, "no coincide");
  await llamar(VICTOR, "procesar", { id: sols.crear[0].id }, "procesar");
  for (const s of sols.crear) await llamar(TEC1, "verificar", { id: s.id }, "coincide");
  for (const s of sols.consolas) {
    await llamar(BRENDA, "ver_consola", { id: s.id }, "ver clave");
    await llamar(BRENDA, "verificar", { id: s.id }, "coincide");
  }

  // ── Qué leyó cada pedido, antes y ahora ──
  const abiertas = (await db.collection("solicitudes_plataforma").where("abierta", "==", true).get()).size;
  const dePlataforma = (await db.collection("solicitudes_plataforma").where("estado", "in", ["pendiente", "devuelta"]).get()).size;

  // ── Los correos del día, por persona ──
  const mq = (await db.collection("mail_queue").get()).docs.map((d) => d.data()).filter((m) => m.meta && m.meta.source === "solicitudes_plataforma");
  const porPersona = {};
  const nombre = Object.fromEntries(GENTE.map((u) => [u.email, u.nombre]));
  for (const m of mq) for (const e of [...String(m.to || "").split(","), ...String(m.cc || "").split(",")].filter(Boolean)) {
    const k = nombre[e.trim()] || e.trim();
    porPersona[k] = (porPersona[k] || 0) + 1;
  }
  const kbCorreo = Math.max(...mq.map((m) => Buffer.byteLength(m.bodyContent || "")) ) / 1024;

  console.log("\n══ Un día al doble del peor día real ══");
  console.log(`Solicitudes del día: ${pedidasHoy} (${sols.crear.length} crear IDs con ${CREAR.reduce((a, b) => a + b, 0)} radios · ${sols.bajas.length} bajas con ${BAJAS.reduce((a, b) => a + b, 0)} radios · ${sols.reemp.length} por reemplazo · ${sols.consolas.length} consolas)`);
  console.log(`  + 3 pares pedidos a la vez (el par más lento: ${Math.max(...pares)} ms) + 6 pedidas de golpe (${msJuntas} ms las seis, sin choques) + 1 de 200 radios (${kbGrande} KB de documento; el tope de Firestore es 1,024 KB)`);
  console.log(`  encima de ${VIEJAS} solicitudes viejas sin verificar por el taller`);
  console.log("\nTiempo de cada paso en el servidor (emulador local; en producción súmale la red):");
  for (const [k, v] of Object.entries(tiempos)) console.log(`  ${k.padEnd(28)} ${String(v.length).padStart(3)} veces · típico ${pct(v, 0.5).toFixed(0)} ms · peor ${Math.max(...v).toFixed(0)} ms`);
  console.log("\nPasos en el app, por persona (cada paso = abrir la solicitud y confirmar):");
  for (const [k, v] of Object.entries(pasos)) console.log(`  ${k.padEnd(12)} ${v}`);
  console.log("\nCorreos del día, por persona:");
  for (const [k, v] of Object.entries(porPersona).sort((a, b) => b[1] - a[1])) console.log(`  ${k.padEnd(12)} ${v}`);
  console.log(`  (el correo más pesado: ${kbCorreo.toFixed(0)} KB)`);
  console.log(`\nLo que lee cada "pedir" dentro de su transacción: antes, todas las abiertas (${abiertas} al final del día); ahora, solo las que esperan a plataforma (${dePlataforma}).`);

  // Lo que no debe pasar nunca.
  const peor = Math.max(...Object.values(tiempos).flat());
  assert.ok(peor < 5000, `un paso tardó ${peor.toFixed(0)} ms`);
  assert.ok(kbGrande < 900, `la solicitud de 200 radios pesa ${kbGrande} KB`);
  assert.equal(dePlataforma, 12, "al final del día solo esperan a plataforma las doce que se pidieron a la vez");
  console.log("\nplataforma-dia-pico: OK");
  process.exit(0);
})().catch((e) => { console.error("\nFALLÓ:", e); process.exit(1); });

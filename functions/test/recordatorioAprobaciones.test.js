// Recordatorio de lo que espera revisión o aprobación (pagos, compras, caja).
//
// El caso que lo originó: el lote LT-0001 (14 solicitudes urgentes) salió el
// viernes 2026-12-04 a las 6:03 p. m.; el único correo fue el de ese momento y
// el lunes a mediodía seguía sin tocar. Estas pruebas fijan a quién se le
// recuerda, qué y desde cuándo.

const test = require("node:test");
const assert = require("node:assert");
const admin = require("firebase-admin");
if (!admin.apps.length) admin.initializeApp({ projectId: "demo-test" });

const R = require("../src/domain/recordatorioAprobaciones");

const ts = (iso) => ({ toMillis: () => new Date(iso).getTime() });
// Lunes 2026-12-07, 8:00 a. m. de Panamá (13:00 UTC).
const LUNES = new Date("2026-12-07T13:00:00Z");
const BASE = "https://app.example";

const usuarios = {
  alberto: { email: "Alberto@x.com", nombre: "Alberto", rol: "administrador" },
  zuleika: { email: "zuleika@x.com", nombre: "Zuleika", rol: "administrador" },
  cheila: { email: "cheila@x.com", nombre: "Cheila", rol: "contabilidad" },
  victor: { email: "victor@x.com", nombre: "Victor", rol: "gerente" },
  rey: { email: "rey@x.com", nombre: "Reynaldo", rol: "tecnico" },
};
const cfgPagos = { revisor_uid: "zuleika", aprobador_uid: "alberto" };
const cfgCompras = { aprobador_uid: "alberto", aprobador_menor_uid: "zuleika", tope_menor: 500, menor_aprueba_propias: true };

const sp = (n, extra = {}) => ({
  id: `sp${n}`, numero: `SP-${String(n).padStart(4, "0")}`, estado: "revision", beneficiario: `Proveedor ${n}`, concepto: "Internet",
  monto: 100, urgente: false, envio: { at: ts("2026-12-04T23:03:00Z") }, ...extra,
});
const oc = (n, precio, extra = {}) => ({
  id: `oc${n}`, numero: `20261204-0${n}`, estado: "aprobacion", moneda: "USD", proveedor: { nombre: `Prov ${n}` },
  lineas: [{ cantidad: 1, precio }], preparado: { por_uid: "cheila" }, envio: { at: ts("2026-12-04T15:00:00Z") }, ...extra,
});
const gasto = (n, extra = {}) => ({
  id: `g${n}`, numero: `CM-000${n}`, estado: "solicitado", solicitante_uid: "rey", solicitante_nombre: "Reynaldo", aprobador_uid: "victor",
  concepto: "Peaje", monto: 12.5, created_at: ts("2026-12-03T15:00:00Z"), ...extra,
});
const de = (lista, uid) => lista.find((p) => p.uid === uid);

test("R1 · el lote del viernes en la tarde se le recuerda el lunes a quien revisa", () => {
  const out = R.pendientes({ ahora: LUNES, solicitudes: [sp(2), sp(3)], cfgPagos, usuarios });
  assert.equal(out.length, 1);
  assert.equal(out[0].uid, "zuleika");
  assert.equal(out[0].email, "zuleika@x.com");
  assert.equal(out[0].items.length, 2);
  assert.equal(out[0].items[0].grupo, "pagos_revision");
  assert.equal(out[0].items[0].dias, 3, "viernes → lunes son 3 días de calendario");
});

test("R2 · lo que llegó hoy no se recuerda: ya tuvo su correo de hoy", () => {
  // 7:30 a. m. del lunes en Panamá.
  const hoy = sp(9, { envio: { at: ts("2026-12-07T12:30:00Z") } });
  assert.deepEqual(R.pendientes({ ahora: LUNES, solicitudes: [hoy], cfgPagos, usuarios }), []);
});

test("R3 · el día se cuenta en Panamá, no en UTC", () => {
  // Domingo 11:30 p. m. de Panamá = lunes 04:30 UTC: es de AYER.
  const anoche = sp(5, { envio: { at: ts("2026-12-07T04:30:00Z") } });
  const out = R.pendientes({ ahora: LUNES, solicitudes: [anoche], cfgPagos, usuarios });
  assert.equal(out.length, 1);
  assert.equal(out[0].items[0].dias, 1);
  // Lunes 12:30 a. m. de Panamá = lunes 05:30 UTC: es de HOY.
  const madrugada = sp(6, { envio: { at: ts("2026-12-07T05:30:00Z") } });
  assert.deepEqual(R.pendientes({ ahora: LUNES, solicitudes: [madrugada], cfgPagos, usuarios }), []);
});

test("R4 · en aprobación le toca a quien aprueba, contando desde que se revisó", () => {
  const s = sp(7, { estado: "aprobacion", revision: { at: ts("2026-12-06T15:00:00Z") } });
  const out = R.pendientes({ ahora: LUNES, solicitudes: [s], cfgPagos, usuarios });
  assert.equal(out[0].uid, "alberto");
  assert.equal(out[0].email, "alberto@x.com", "el correo sale en minúsculas");
  assert.equal(out[0].items[0].grupo, "pagos_aprobacion");
  assert.equal(out[0].items[0].dias, 1, "desde la revisión (ayer), no desde el envío del viernes");
});

test("R5 · el trabajo de contabilidad no se recuerda (borrador, Vo.Bo., por pagar)", () => {
  const lista = ["borrador", "aprobada", "por_pagar", "pagada", "anulada"].map((estado, i) => sp(20 + i, { estado }));
  assert.deepEqual(R.pendientes({ ahora: LUNES, solicitudes: lista, cfgPagos, usuarios }), []);
});

test("R6 · compras: dentro del tope a la gerente administrativa; si pasa, a quien aprueba todo", () => {
  const out = R.pendientes({ ahora: LUNES, ordenes: [oc(1, 80), oc(2, 4345)], cfgCompras, usuarios });
  assert.equal(de(out, "zuleika").items.length, 1);
  assert.equal(de(out, "zuleika").items[0].numero, "OC 20261204-01");
  assert.equal(de(out, "alberto").items.length, 1);
  assert.equal(de(out, "alberto").items[0].monto, "$4,345.00");
});

test("R7 · compras: la orden aprobada o enviada no se le recuerda a nadie", () => {
  const lista = ["borrador", "aprobada", "enviada", "parcial", "recibida"].map((estado, i) => oc(i + 1, 80, { estado }));
  assert.deepEqual(R.pendientes({ ahora: LUNES, ordenes: lista, cfgCompras, usuarios }), []);
});

test("R8 · caja: al jefe asignado; sin jefe, a administración menos quien lo pidió", () => {
  const out = R.pendientes({ ahora: LUNES, gastos: [gasto(1)], usuarios });
  assert.deepEqual(out.map((p) => p.uid), ["victor"]);
  const sinJefe = R.pendientes({ ahora: LUNES, gastos: [gasto(2, { aprobador_uid: "", solicitante_uid: "zuleika" })], usuarios });
  assert.deepEqual(sinJefe.map((p) => p.uid), ["alberto"], "Zuleika no aprueba lo suyo");
});

test("R9 · a quien está de baja o no tiene correo no se le escribe", () => {
  const us = { ...usuarios, zuleika: { ...usuarios.zuleika, activo: false } };
  assert.deepEqual(R.pendientes({ ahora: LUNES, solicitudes: [sp(2)], cfgPagos, usuarios: us }), []);
  const us2 = { ...usuarios, zuleika: { ...usuarios.zuleika, email: "" } };
  assert.deepEqual(R.pendientes({ ahora: LUNES, solicitudes: [sp(2)], cfgPagos, usuarios: us2 }), []);
  // Jefe de baja: el gasto sube a administración.
  const us3 = { ...usuarios, victor: { ...usuarios.victor, activo: false } };
  assert.deepEqual(R.pendientes({ ahora: LUNES, gastos: [gasto(1)], usuarios: us3 }).map((p) => p.uid).sort(), ["alberto", "zuleika"]);
});

test("R10 · un solo correo por persona, con todo lo suyo y lo urgente primero", () => {
  const solicitudes = [sp(2), sp(3, { urgente: true, monto: 50.5 }), sp(4, { envio: { at: ts("2026-12-01T15:00:00Z") } })];
  const out = R.pendientes({ ahora: LUNES, solicitudes, cfgPagos, ordenes: [oc(1, 80)], cfgCompras, usuarios });
  const z = de(out, "zuleika");
  assert.equal(z.items.length, 4);
  const c = R.correo(z, BASE);
  assert.equal(c.subject, "URGENTE · Recordatorio · te esperan 3 solicitudes de pago por revisar y 1 orden de compra por aprobar (hace 6 días)");
  assert.equal(c.total, 4);
  assert.equal(c.ctaUrl, `${BASE}/pagos/index.html?ver=mias`);
  assert.equal(c.ctaLabel, "Abrir lo que me toca");
  // Urgente primero; después la más vieja.
  const orden = [...c.text.matchAll(/SP-\d{4}/g)].map((m) => m[0]);
  assert.deepEqual(orden, ["SP-0003", "SP-0004", "SP-0002"]);
  assert.match(c.bodyContent, /Total<\/b><\/td><td[^>]*><b>\$250\.50/, "el total de las solicitudes");
  assert.match(c.bodyContent, /compras\/index\.html\?ver=mias/, "con dos módulos, cada sección lleva su enlace");
  assert.match(c.text, /OC 20261204-01 · Prov 1 · \$80\.00 · hace 3 días/);
});

test("R11 · con una sola cosa el asunto va en singular y el botón dice qué hacer", () => {
  const out = R.pendientes({ ahora: LUNES, solicitudes: [sp(5, { envio: { at: ts("2026-12-06T15:00:00Z") } })], cfgPagos, usuarios });
  const c = R.correo(out[0], BASE);
  assert.equal(c.subject, "Recordatorio · te espera 1 solicitud de pago por revisar");
  assert.equal(c.ctaLabel, "Revisar las solicitudes");
  assert.match(c.text, /desde ayer/);
  assert.doesNotMatch(c.bodyContent, /Total<\/b>/, "una sola fila no lleva total");
});

test("R12 · lo que escribe la gente va escapado en el correo", () => {
  const out = R.pendientes({ ahora: LUNES, solicitudes: [sp(2, { beneficiario: "<b>X</b> & Cía" })], cfgPagos, usuarios });
  const c = R.correo(out[0], BASE);
  assert.match(c.bodyContent, /&lt;b&gt;X&lt;\/b&gt; &amp; Cía/);
  assert.doesNotMatch(c.bodyContent, /<b>X<\/b>/);
});

test("R13 · sin fecha de llegada se recuerda igual (no se pierde en silencio)", () => {
  const out = R.pendientes({ ahora: LUNES, solicitudes: [sp(2, { envio: null })], cfgPagos, usuarios });
  assert.equal(out.length, 1);
  assert.equal(out[0].items[0].dias, null);
  assert.doesNotThrow(() => R.correo(out[0], BASE));
});

test("R14 · órdenes en dos monedas no se suman", () => {
  const out = R.pendientes({ ahora: LUNES, ordenes: [oc(1, 900), oc(2, 800, { moneda: "EUR" })], cfgCompras, usuarios });
  const c = R.correo(de(out, "alberto"), BASE);
  assert.doesNotMatch(c.bodyContent, /Total<\/b>/);
  assert.match(c.text, /€800\.00/);
});

// ── Contratos, gestiones y cotizaciones (2026-12-23) ─────────────────────
const conTaller = { ...usuarios, sol: { email: "sol@x.com", nombre: "Sol", rol: "jefe_taller" } };
const contrato = (extra = {}) => ({ id: "c1", contrato_id: "ALQ20261203-01", estado: "pendiente_aprobacion", cliente_nombre: "Cliente Uno", total_mensual: 42.8, fecha_creacion: ts("2026-12-03T15:00:00Z"), ...extra });
const gestion = (extra = {}) => ({ id: "GR20261204-01", tipo: "reemplazo", estado: "pendiente_aprobacion", cliente_nombre: "Cliente Dos", fecha_solicitud: ts("2026-12-04T15:00:00Z"), ...extra });
const cot = (extra = {}) => ({ id: "q1", cotizacion_id: "COT-2026-0001", estado: "borrador", requiere_aprobacion: true, deleted: false, cliente_nombre: "Cliente Tres", total: 6000, fecha_creacion: ts("2026-12-05T15:00:00Z"), ...extra });
const uids = (lista) => lista.map((p) => p.uid).sort();

test("R15 · contratos y gestiones: a administración y gerencia, a nadie más", () => {
  const out = R.pendientes({ ahora: LUNES, contratos: [contrato()], gestiones: [gestion()], usuarios: conTaller });
  assert.deepEqual(uids(out), ["alberto", "victor", "zuleika"]);
  const c = R.correo(de(out, "alberto"), BASE);
  assert.equal(c.subject, "Recordatorio · te esperan 1 contrato por aprobar y 1 gestión por aprobar (hace 4 días)");
  assert.match(c.text, /ALQ20261203-01 · Cliente Uno — Contrato nuevo · \$42\.80\/mes · hace 4 días/);
  assert.match(c.text, /GR20261204-01 · Cliente Dos — Reemplazo · hace 3 días/);
  assert.match(c.text, /clientes\/centro\.html\?aprobaciones=gestiones/);
});

test("R16 · lo eliminado o ya decidido no se recuerda", () => {
  assert.deepEqual(R.pendientes({ ahora: LUNES, usuarios: conTaller,
    contratos: [contrato({ deleted: true }), contrato({ estado: "aprobado" })],
    gestiones: [gestion({ deleted: true }), gestion({ estado: "pendiente_bodega" })],
    cotizaciones: [cot({ deleted: true }), cot({ estado: "enviada" }), cot({ requiere_aprobacion: false })] }), []);
});

test("R17 · cotización comercial a administración; de servicio, a la jefatura de taller", () => {
  assert.deepEqual(uids(R.pendientes({ ahora: LUNES, cotizaciones: [cot()], usuarios: conTaller })), ["alberto", "zuleika"]);
  const servicio = [cot({ origen: "orden" })];
  assert.deepEqual(uids(R.pendientes({ ahora: LUNES, cotizaciones: servicio, usuarios: conTaller })), ["sol"]);
  assert.deepEqual(uids(R.pendientes({ ahora: LUNES, cotizaciones: servicio, usuarios })), ["alberto", "zuleika"], "sin jefatura, sube a administración");
});

test("R18 · lo que volvió a la cola cuenta desde que volvió", () => {
  const vieja = ts("2026-08-01T15:00:00Z"), ayer = ts("2026-12-06T15:00:00Z"), hoy = ts("2026-12-07T12:30:00Z");
  const out = R.pendientes({ ahora: LUNES, usuarios: conTaller,
    contratos: [contrato({ fecha_creacion: vieja, reaprobacion: { at: ayer } })],
    gestiones: [gestion({ fecha_solicitud: vieja, cambio_modelo: { a: { estado: "aceptado", propuesto_at: vieja }, b: { estado: "pendiente", propuesto_at: ayer } } })],
    cotizaciones: [cot({ fecha_creacion: vieja, bloqueada_por_politica: { at: ayer } })] });
  assert.deepEqual(de(out, "alberto").items.map((i) => i.dias), [1, 1, 1]);
  assert.match(de(out, "alberto").items[0].que, /Contrato editado/);
  assert.deepEqual(R.pendientes({ ahora: LUNES, contratos: [contrato({ fecha_creacion: vieja, reaprobacion: { at: hoy } })], usuarios }), [], "volvió hoy: ya tuvo su correo");
});

test("R19 · los nombres de tipo de gestión son los de lib/gestiones", () => {
  assert.deepEqual(R.TIPO_GESTION, require("../src/lib/gestiones").TIPO_LABEL);
});

test("R20 · el cron lee las seis colas y encola un correo por persona", async () => {
  const { db } = require("../src/lib/admin");
  const datos = {
    solicitudes_pago: [], compras: [], caja_menuda: [], contratos: [contrato()], gestiones: [gestion()], cotizaciones: [cot()],
    usuarios: Object.entries(usuarios).map(([id, u]) => ({ id, ...u })),
  };
  const correos = [];
  const consulta = (col, filtros = []) => ({
    where: (c, op, v) => consulta(col, [...filtros, [c, op, v]]),
    get: async () => {
      if (datos[col] instanceof Error) throw datos[col];
      const docs = datos[col].filter((d) => filtros.every(([c, op, v]) => (op === "in" ? v.includes(d[c]) : d[c] === v))).map((d) => ({ id: d.id, data: () => d }));
      return { docs, forEach: (f) => docs.forEach(f) };
    },
    doc: () => ({ get: async () => ({ exists: false }) }),
    add: async (d) => { correos.push(d); },
  });
  const original = db.collection;
  db.collection = (col) => consulta(col);
  try {
    const { correr } = require("../src/triggers/scheduled/recordatorioAprobaciones")._interno;
    assert.deepEqual(await correr(LUNES), { personas: 3, enviados: 3 });
    assert.deepEqual(correos.map((c) => [c.to, c.meta.total]).sort(), [["alberto@x.com", 3], ["victor@x.com", 2], ["zuleika@x.com", 3]]);
    // Una lectura que falla no sale como "nada pendiente": la corrida falla.
    datos.contratos = new Error("sin conexión");
    await assert.rejects(correr(LUNES), /sin conexión/);
    assert.equal(correos.length, 3, "no se encoló nada a medias");
  } finally { db.collection = original; }
});

test("R21 · a quien lo recibe a diario le llega aunque no haya nada, y a nadie más", () => {
  const out = R.pendientes({ ahora: LUNES, cfgPagos, usuarios, diarios: ["alberto"] });
  assert.deepEqual(uids(out), ["alberto"]);
  const c = R.correo(out[0], BASE);
  assert.equal(c.subject, "Recordatorio · no tienes nada por aprobar");
  assert.match(c.bodyContent, /haya o no algo pendiente/);
  assert.equal(c.ctaUrl, `${BASE}/index.html`);
  assert.equal(c.total, 0);
  // De baja, sin configurar o desconocido: no se inventa un destinatario.
  assert.deepEqual(R.pendientes({ ahora: LUNES, usuarios: { alberto: { ...usuarios.alberto, activo: false } }, diarios: ["alberto", undefined, "nadie"] }), []);
});

test("R22 · a quien lo recibe a diario le entra lo de hoy; a los demás no", () => {
  const hoy = gestion({ fecha_solicitud: ts("2026-12-07T12:42:00Z") });
  const out = R.pendientes({ ahora: LUNES, gestiones: [hoy], cfgPagos, usuarios, diarios: ["alberto"] });
  assert.deepEqual(uids(out), ["alberto"]);
  const c = R.correo(out[0], BASE);
  assert.match(c.subject, /te espera 1 gestión por aprobar$/);
  assert.match(c.text, /desde hoy/);
});

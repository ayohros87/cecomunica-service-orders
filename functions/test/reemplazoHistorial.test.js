// El historial de la orden dice QUÉ radio reemplazó al original (2026-12-11,
// petición de Solangel). Lo que protegen estas pruebas:
//
//   H1 — con el radio ya asignado por bodega, la línea nombra al entrante;
//   H2 — dice si ya se entregó y con qué orden;
//   H3 — sin radio asignado dice qué se está esperando;
//   H4 — una solicitud anulada no se lee como reemplazo hecho;
//   H5 — lo que ya sale por `reemplazos_entregados` no se repite;
//   H6 — mientras la gestión se lee (o si no se pudo leer) la línea igual sale;
//   H7 — la página carga el módulo antes de ordenes-render y lo usa.
//
// Corre con `npm test` (node --test). No necesita navegador ni red.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const RAIZ = path.join(__dirname, "..", "..");
const leer = (...p) => fs.readFileSync(path.join(RAIZ, ...p), "utf8");
const RH = require("../../public/js/domain/reemplazoHistorial.js");

const orden = (extra = {}) => ({
  ordenId: "2026120704",
  reemplazos_propuestos: {
    "25512A1955": { gestion_id: "GR20261211-01", serial: "25512A1955", causa: "falla", at: { toMillis: () => 5 }, por_email: "tecnico@example.com" },
  },
  ...extra,
});
const gestion = (extra = {}) => ({
  tipo: "reemplazo", estado: "en_proceso",
  items: [{ serial_saliente: "25512A1955", serial_nuevo: "25220A0499", modelo_nuevo: "PNC-360" }],
  ordenes: { programacion_id: "2026121104" },
  ...extra,
});

test("H1/H2: nombra al radio entrante y dice que falta entregarlo", () => {
  const [l] = RH.lineas(orden(), { "GR20261211-01": gestion() });
  assert.equal(l.label, "25512A1955 reemplazado por 25220A0499 (PNC-360) — por entregar con la orden 2026121104 (GR20261211-01)");
  assert.equal(l.by, "tecnico@example.com");
  assert.equal(l.ts.toMillis(), 5);
});

test("H2: entregado con esta misma orden", () => {
  const [l] = RH.lineas(orden(), { "GR20261211-01": gestion({ estado: "cerrada", ordenes: { programacion_id: "2026120704", en_orden_origen: true } }) });
  assert.match(l.label, /reemplazado por 25220A0499 \(PNC-360\) — entregado con esta orden/);
});

test("H3: sin radio asignado dice qué se espera", () => {
  const sin = (estado) => RH.lineas(orden(), { "GR20261211-01": gestion({ estado, items: [{ serial_saliente: "25512A1955" }], ordenes: {} }) })[0].label;
  assert.match(sin("pendiente_bodega"), /bodega aún no asigna el radio de reemplazo/);
  assert.match(sin("pendiente_cliente"), /espera la aceptación del cliente/);
  assert.match(sin("pendiente_aprobacion"), /espera la aprobación de administración/);
});

test("H3: el daño del cliente se nombra", () => {
  const o = orden();
  o.reemplazos_propuestos["25512A1955"].causa = "dano_cliente";
  assert.match(RH.lineas(o, { "GR20261211-01": gestion() })[0].label, /por daño del cliente/);
});

test("H4: solicitud anulada", () => {
  const [l] = RH.lineas(orden(), { "GR20261211-01": gestion({ estado: "anulada" }) });
  assert.match(l.label, /solicitud anulada: el radio no se reemplazó/);
  assert.doesNotMatch(l.label, /reemplazado por/);
});

test("H5: no repite lo que ya sale como reemplazo entregado", () => {
  const o = orden({ reemplazos_entregados: { "GR20261211-01": { salientes: ["25512A1955"], entrantes: ["25220A0499"] } } });
  assert.deepEqual(RH.lineas(o, {}), []);
  assert.deepEqual(RH.gestionIds(o), []);
});

test("H6: leyendo o sin poder leer la gestión, la propuesta igual sale", () => {
  assert.deepEqual(RH.gestionIds(orden()), ["GR20261211-01"]);
  const [leyendo] = RH.lineas(orden(), {});
  assert.equal(leyendo.pendiente, true);
  assert.equal(leyendo.label, "Reemplazo propuesto para 25512A1955 (GR20261211-01)");
  const [sinLeer] = RH.lineas(orden(), { "GR20261211-01": null });
  assert.equal(sinLeer.pendiente, false);
});

test("H6: formato viejo (reemplazo_propuesto de la orden entera) y orden sin propuestas", () => {
  const o = { ordenId: "1", reemplazo_propuesto: { gestion_id: "GR1", seriales: ["A1", "B2"] } };
  assert.equal(RH.lineas(o, { GR1: { estado: "en_proceso", items: [{ serial_saliente: "A1", serial_nuevo: "Z9" }, { serial_saliente: "B2" }] } }).length, 2);
  assert.deepEqual(RH.lineas({ ordenId: "1" }, {}), []);
});

test("H7: la página lo carga antes de ordenes-render y el historial lo usa", () => {
  const entry = leer("public", "js", "entry", "ordenes-index.js");
  const iD = entry.indexOf("/js/domain/reemplazoHistorial.js");
  const iR = entry.indexOf("/js/pages/ordenes-render.js");
  assert.ok(iD >= 0 && iR > iD);
  const render = leer("public", "js", "pages", "ordenes-render.js");
  assert.match(render, /ReemplazoHistorial\.lineas\(ordenData, _gestionesReemplazo\(ordenData\)\)/);
  assert.match(render, /data-timeline-orden=/);
});

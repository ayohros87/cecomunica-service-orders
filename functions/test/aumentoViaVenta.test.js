// ¿Un aumento puede tomar este radio? Solo si es un radio VENDIDO al mismo
// cliente (SHEBANDOWAN 2026-12-03: factura 11598 primero, anexo después).
// Espejo en public/js/pages/almacen-asignar.js (permitirGestion).
// Corre con `npm test` (node --test), sin red ni credenciales.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const admin = require("firebase-admin");
if (!admin.apps.length) admin.initializeApp({ projectId: "test-aumento-venta" });
const { esVendidoDelCliente } = require("../src/domain/equiposPool");

test("vendido al mismo cliente (por la venta o por la asignación) → sí", () => {
  assert.equal(esVendidoDelCliente({ estado: "vendido", venta: { cliente_id: "c1" } }, "c1"), true);
  assert.equal(esVendidoDelCliente({ estado: "vendido", asignacion: { cliente_id: "c1" } }, "c1"), true);
});

test("vendido a OTRO cliente → no", () => {
  assert.equal(esVendidoDelCliente({ estado: "vendido", venta: { cliente_id: "c2" } }, "c1"), false);
});

test("no vendido (bodega, contrato, taller) → no: ese va por el camino de siempre", () => {
  for (const estado of ["en_bodega", "asignado_contrato", "en_cliente", "en_taller"]) {
    assert.equal(esVendidoDelCliente({ estado, venta: { cliente_id: "c1" } }, "c1"), false, estado);
  }
});

test("datos incompletos → no", () => {
  assert.equal(esVendidoDelCliente(null, "c1"), false);
  assert.equal(esVendidoDelCliente({ estado: "vendido", venta: { cliente_id: "c1" } }, ""), false);
});

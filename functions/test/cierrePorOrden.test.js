// Bodega cierra un reemplazo con la orden por la que el radio ya salió
// (2026-12-14). Casos reales: BALBOA (GR20260917-03, orden 2026091714) y
// EUROLATIN (cuatro gestiones, una sola venta con cuatro radios).
const test = require("node:test");
const assert = require("node:assert");
const { planCierrePorOrden, motivoNoCerrable } = require("../src/lib/cierrePorOrden");

const gBalboa = () => ({
  tipo: "reemplazo", estado: "pendiente_bodega", cliente_id: "CLI1", cliente_nombre: "BALBOA LOGISTICS & AIRPORT SERVICES",
  cierre: { aprobacion: true }, ordenes: {},
  items: [{ serial_saliente: "24O31A0882", modelo: "PNC360S-R", modelo_id: "x7h", saliente_en_casa: true, serial_nuevo: null }],
});
const ordenVenta = (extra = {}) => ({
  tipo_de_servicio: "PROGRAMACIÓN", cliente_id: "CLI1", estado_reparacion: "ENTREGADO AL CLIENTE",
  equipos: [{ numero_de_serie: "24708A1191", modelo: "PNC360S-R", modelo_id: "x7h" }], ...extra,
});

test("Balboa: la venta ya entregada cierra el reemplazo", () => {
  const r = planCierrePorOrden(gBalboa(), "GR20260917-03", ordenVenta(), "2026091714",
    [{ saliente: "24O31A0882", entrante: "24708a1191" }]);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.items[0].serial_nuevo, "24708A1191");
  assert.strictEqual(r.items[0].pool_doc_id_nuevo, "24708A1191");
  assert.strictEqual(r.items[0].saliente_en_casa, true, "conserva el resto del ítem");
  assert.strictEqual(r.entregada, true);
  assert.deepStrictEqual(r.absorbido.pares.map(p => [p.saliente, p.entrante]), [["24O31A0882", "24708A1191"]]);
  assert.strictEqual(r.absorbido.via, "bodega");
});

test("orden todavía en oficina: se cierra igual, la entrega llega después", () => {
  const r = planCierrePorOrden(gBalboa(), "G", ordenVenta({ estado_reparacion: "COMPLETADO (EN OFICINA)" }), "O",
    [{ saliente: "24O31A0882", entrante: "24708A1191" }]);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.entregada, false);
});

test("Eurolatin: una venta de cuatro radios cierra cuatro gestiones, un radio cada una", () => {
  const orden = ordenVenta({ equipos: ["23914A0965", "23914A0992", "23914A0974", "23914A0982"].map(s => ({ numero_de_serie: s, modelo: "PNC360S-R" })) });
  const g1 = { ...gBalboa(), items: [{ serial_saliente: "23418A0383", modelo: "PNC360S-R" }] };
  const r1 = planCierrePorOrden(g1, "GR-01", orden, "2026112006", [{ saliente: "23418A0383", entrante: "23914A0965" }]);
  assert.strictEqual(r1.ok, true);
  // La orden ya le dio el 0965 a GR-01: GR-02 no puede volver a usarlo.
  const conMarca = { ...orden, reemplazos_absorbidos: { "GR-01": r1.absorbido } };
  const g2 = { ...gBalboa(), items: [{ serial_saliente: "24220A2258", modelo: "PNC360S-R" }] };
  const r2 = planCierrePorOrden(g2, "GR-02", conMarca, "2026112006", [{ saliente: "24220A2258", entrante: "23914A0965" }]);
  assert.strictEqual(r2.ok, false);
  assert.match(r2.motivo, /ya cerró otro reemplazo/);
  const r3 = planCierrePorOrden(g2, "GR-02", conMarca, "2026112006", [{ saliente: "24220A2258", entrante: "23914A0992" }]);
  assert.strictEqual(r3.ok, true);
});

test("rechaza lo que no cuadra", () => {
  const par = [{ saliente: "24O31A0882", entrante: "24708A1191" }];
  assert.match(planCierrePorOrden(gBalboa(), "G", ordenVenta({ cliente_id: "OTRO" }), "O", par).motivo, /otro cliente/);
  assert.match(planCierrePorOrden(gBalboa(), "G", ordenVenta({ tipo_de_servicio: "REPARACION" }), "O", par).motivo, /PROGRAMACIÓN/);
  assert.match(planCierrePorOrden(gBalboa(), "G", ordenVenta({ eliminado: true }), "O", par).motivo, /eliminada/);
  assert.match(planCierrePorOrden(gBalboa(), "G", null, "O", par).motivo, /no existe/);
  assert.match(planCierrePorOrden(gBalboa(), "G", ordenVenta({ gestion: { id: "GR-OTRA" } }), "O", par).motivo, /pertenece a la gestión GR-OTRA/);
  assert.match(planCierrePorOrden(gBalboa(), "G", ordenVenta(), "O", [{ saliente: "24O31A0882", entrante: "99999X0001" }]).motivo, /no está en la orden/);
  assert.match(planCierrePorOrden(gBalboa(), "G", ordenVenta(), "O", []).motivo, /Falta decir/);
});

test("solo un reemplazo vivo que espera a bodega", () => {
  assert.strictEqual(motivoNoCerrable(gBalboa()), null);
  assert.strictEqual(motivoNoCerrable({ ...gBalboa(), estado: "en_proceso" }), null);
  assert.match(motivoNoCerrable({ ...gBalboa(), tipo: "demo" }), /Solo un reemplazo/);
  assert.match(motivoNoCerrable({ ...gBalboa(), estado: "cerrada" }), /cerrada/);
  assert.match(motivoNoCerrable({ ...gBalboa(), estado: "pendiente_aprobacion" }), /todavía no está en bodega/);
  assert.match(motivoNoCerrable({ ...gBalboa(), cierre: { asignacion: true } }), /ya asignó/);
  assert.match(motivoNoCerrable({ ...gBalboa(), ordenes: { programacion_id: "X" } }), /ya tiene su orden/);
});

test("otro modelo: el cierre lleva el modelo de la orden y la tarifa queda por decidir", () => {
  const fbAdmin = require("firebase-admin");
  if (!fbAdmin.apps.length) fbAdmin.initializeApp({ projectId: "test-cierre-por-orden" });
  const G = require("../src/lib/gestiones");
  const g = { ...gBalboa(), items: [{ serial_saliente: "20820A0001", modelo: "HYTERA PNC370-R", modelo_id: "m370", modelo_solicitado: "HYTERA PNC370-R", modelo_solicitado_id: "m370" }] };
  const r = planCierrePorOrden(g, "G", ordenVenta(), "O", [{ saliente: "20820A0001", entrante: "24708A1191" }]);
  assert.strictEqual(r.items[0].modelo_id_nuevo, "x7h");
  const { heredadas, pendientes } = G.cambiosModeloYaSalidos({ ...g, items: r.items });
  assert.deepStrictEqual(heredadas, {});
  assert.deepStrictEqual(pendientes.map(c => [c.saliente, c.serial, c.de_id, c.a_id]), [["20820A0001", "24708A1191", "m370", "x7h"]]);
  // Si administración ya aprobó ese modelo al aprobar el reemplazo, no se pregunta otra vez.
  const ya = G.cambiosModeloYaSalidos({ ...g, items: r.items, cambio_modelo_pedido: { "20820A0001": { estado: "aprobado", a: "PNC360S-R", a_id: "x7h", tarifa: "se_mantiene" } } });
  assert.strictEqual(ya.pendientes.length, 0);
  assert.strictEqual(ya.heredadas["24708A1191"].tarifa, "se_mantiene");
  // Mismo modelo: nada que decidir.
  const mismo = planCierrePorOrden(gBalboa(), "G", ordenVenta(), "O", [{ saliente: "24O31A0882", entrante: "24708A1191" }]);
  assert.strictEqual(G.cambiosModeloYaSalidos({ ...gBalboa(), items: mismo.items }).pendientes.length, 0);
});

test("sin cliente_id compara por nombre", () => {
  const g = { ...gBalboa(), cliente_id: null };
  const r = planCierrePorOrden(g, "G", ordenVenta({ cliente_id: null, cliente_nombre: "Balboa Logistics & Airport Services" }), "O",
    [{ saliente: "24O31A0882", entrante: "24708A1191" }]);
  assert.strictEqual(r.ok, true);
});

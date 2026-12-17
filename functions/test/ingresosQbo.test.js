// Lectura de ventas del mes desde QuickBooks (src/lib/ingresosQbo.js): que la
// API se convierta al mismo formato del reporte «Ventas por Cliente Detalle».
// Se verificó contra noviembre 2026 real (275 documentos, mismo importe por
// documento; ver scripts/ingresos-qbo-verificar.js). Sin red ni credenciales.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { normalizar, rangoMes, leerMes } = require("../src/lib/ingresosQbo");

const factura = {
  Id: "900", DocNumber: "001-0000011202", TxnDate: "2026-11-01", TotalAmt: 71.25,
  CustomerRef: { value: "55", name: "CADENA A SUCURSAL" },
  Line: [
    { Id: "1", DetailType: "GroupLineDetail", Description: "Mensualidad - PNC360 // noviembre",
      GroupLineDetail: { GroupItemRef: { value: "7", name: "Mensualidad - PNC360" }, Quantity: 5, Line: [
        { Id: "2", DetailType: "SalesItemLineDetail", Amount: 45, Description: "Alquiler - PNC360", SalesItemLineDetail: { ItemRef: { value: "8", name: "Alquiler - PNC-360" }, Qty: 5, UnitPrice: 9 } },
        { Id: "3", DetailType: "SalesItemLineDetail", Amount: 36.25, Description: "Servicio de Mantenimiento", SalesItemLineDetail: { ItemRef: { value: "9", name: "Servicio de Mantenimiento" }, Qty: 5, UnitPrice: 7.25 } },
      ] } },
    { Id: "4", DetailType: "DiscountLineDetail", Amount: 10, DiscountLineDetail: {} },
    { DetailType: "SubTotalLineDetail", Amount: 71.25 },
  ],
};
const nota = {
  Id: "901", DocNumber: "001-0000001542", TxnDate: "2026-11-20", TotalAmt: 100,
  CustomerRef: { value: "56", name: "CLIENTE B" },
  Line: [{ Id: "1", DetailType: "SalesItemLineDetail", Amount: 100, Description: "Crédito", SalesItemLineDetail: { ItemRef: { value: "10", name: "HP606" } } }],
};
const anulada = { Id: "902", DocNumber: "11400", TxnDate: "2026-11-02", TotalAmt: 0, PrivateNote: "Voided", CustomerRef: { value: "1" },
  Line: [{ Id: "1", DetailType: "SalesItemLineDetail", Amount: 0, SalesItemLineDetail: { ItemRef: { value: "8" } } }] };

const items = new Map([["7", "Mensualidad - PNC360"], ["8", "Hytera:Alquileres:Alquiler - PNC-360"], ["9", "Servicio de Mantenimiento"], ["10", "Hytera:Radios:HP606"]]);
const clientes = new Map([["55", "CADENA A:CADENA A SUCURSAL"], ["56", "ALFA PUERTO, S.A."]]);

test("rango del mes", () => {
  assert.deepEqual(rangoMes("2026-02"), { desde: "2026-02-01", hasta: "2026-02-28" });
  assert.deepEqual(rangoMes("2026-11"), { desde: "2026-11-01", hasta: "2026-11-30" });
  assert.throws(() => rangoMes("2026-13"));
});

test("grupo: encabezado en 0 y sus componentes; descuento negativo; subtotal fuera", () => {
  const ls = normalizar([{ doc: factura, tipo: "Factura" }], items, clientes);
  assert.deepEqual(ls.map((l) => [l.k, l.prod, l.imp]), [
    ["900:1", "Mensualidad - PNC360", 0],
    ["900:1.2", "Hytera:Alquileres:Alquiler - PNC-360", 45],
    ["900:1.3", "Servicio de Mantenimiento", 36.25],
    ["900:4", "", -10],
  ]);
  assert.equal(ls[0].fecha, "01/11/2026");
  assert.equal(ls[0].cli, "CADENA A:CADENA A SUCURSAL");
  assert.equal(ls[0].cant, 5);
});

test("nota de crédito en negativo; documento anulado en QBO no se trae", () => {
  const ls = normalizar([{ doc: nota, tipo: "Nota de crédito" }, { doc: anulada, tipo: "Factura" }], items, clientes);
  assert.equal(ls.length, 1);
  assert.equal(ls[0].imp, -100);
  assert.equal(ls[0].prod, "Hytera:Radios:HP606");
  assert.equal(ls[0].tipo, "Nota de crédito");
});

test("leerMes pagina y filtra por fecha del mes", async () => {
  const consultas = [];
  const query = async (q) => {
    consultas.push(q);
    if (/from Invoice/.test(q)) return { Invoice: /startposition 1 /.test(q) ? [factura] : [] };
    if (/from CreditMemo/.test(q)) return { CreditMemo: [nota] };
    if (/from Item/.test(q)) return { Item: [...items].map(([Id, FullyQualifiedName]) => ({ Id, FullyQualifiedName })) };
    if (/from Customer/.test(q)) return { Customer: [...clientes].map(([Id, FullyQualifiedName]) => ({ Id, FullyQualifiedName })) };
    return {};
  };
  const r = await leerMes("2026-11", query);
  assert.equal(r.facturas, 1);
  assert.equal(r.notas, 1);
  assert.equal(r.lineas.length, 5);
  assert.ok(consultas.some((q) => q.includes("TxnDate >= '2026-11-01' and TxnDate <= '2026-11-30'")));
  // orden del reporte: por cliente
  assert.equal(r.lineas[0].cli, "ALFA PUERTO, S.A.");
});

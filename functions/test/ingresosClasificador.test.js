// Clasificador de ingresos del informe ejecutivo (public/js/domain/ingresosClasificador.js).
//
// Las reglas se validaron renglón por renglón contra noviembre y octubre 2026
// (idéntico al clasificar.py original). Aquí van casos sintéticos, uno por regla,
// para que un cambio no rompa una sin que se note. Sin red ni credenciales.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const IC = require("../../public/js/domain/ingresosClasificador.js");

let n = 0;
const L = (o) => ({ k: String(++n), fecha: "01/11/2026", tipo: "Factura", num: "100", cli: "CLIENTE S.A.", prod: "", desc: "", cant: 1, precio: 0, imp: 0, ...o });
const clasif = (ls, mes = "2026-11") => IC.clasificar(ls, mes).tab;

test("mensualidad del mes → Recurrente", () => {
  const ls = [
    L({ num: "1", prod: "Mensualidad - PNC360", desc: "Mensualidad - PNC360 // Mensualidad mes de noviembre, 2026" }),
    L({ num: "1", prod: "Hytera:Alquileres:Alquiler - PNC-360", desc: "Alquiler - PNC360", imp: 45 }),
    L({ num: "1", prod: "Servicio de Mantenimiento", desc: "Servicio de Mantenimiento", imp: 36.25 }),
  ];
  const t = clasif(ls);
  assert.deepEqual(ls.map((l) => t[l.k]), ["Recurrente", "Recurrente", "Recurrente"]);
});

test("prorrateo, temporal y contrato del mes → Contratos", () => {
  for (const desc of ["Prorrateo por 7 días", "Servicio temporal hasta el 30 de noviembre", "Contrato N°: SERV20261116-01"]) {
    const ls = [L({ num: "2", prod: "Hytera:Alquileres:Alquiler - PNC-360", desc, imp: 10 })];
    assert.equal(clasif(ls)[ls[0].k], "Contratos", desc);
  }
});

test("cita otro mes: gobierno aparte; el día 1 va a revisar", () => {
  const gob = [L({ num: "3", fecha: "15/11/2026", cli: "MINISTERIO DE PRUEBA", prod: "Kenwood:Alquileres:Alquiler - NX-420", desc: "Mensualidad de septiembre 2026", imp: 900 })];
  assert.equal(clasif(gob)[gob[0].k], "Otros Meses Gobierno");
  const priv = [L({ num: "4", fecha: "15/11/2026", prod: "Kenwood:Alquileres:Alquiler - NX-420", desc: "Mensualidad de septiembre 2026", imp: 90 })];
  assert.equal(clasif(priv)[priv[0].k], "Otros Meses");
  const dia1 = [L({ num: "5", fecha: "01/11/2026", prod: "Mensualidad - PNC360", desc: "MENSUALIDAD JULIO 2026" })];
  assert.equal(clasif(dia1)[dia1[0].k], "Por revisar");
});

test("'hasta el <fecha>' no es el período del servicio", () => {
  const ls = [L({ num: "6", fecha: "10/11/2026", prod: "Hytera:Alquileres:Alquiler - PNC-360", desc: "Mensualidad de noviembre, vigente hasta el 15 de enero, 2027", imp: 9 })];
  assert.equal(clasif(ls)[ls[0].k], "Recurrente");
});

test("piezas a Taller; radios y accesorios a Ventas", () => {
  const ls = [
    L({ num: "7", prod: "Hytera:Piezas:5116000091939A", desc: "USB cover", imp: 12.95 }),
    L({ num: "7", prod: "Hytera:Accesorios:BP4008", desc: "Batería", imp: 50 }),
    L({ num: "7", prod: "Hytera:Radios:PNC460 R", desc: "Reemplazo del radio hurtado", imp: 400 }),
  ];
  const t = clasif(ls);
  assert.deepEqual(ls.map((l) => t[l.k]), ["Taller", "Ventas", "Ventas"]);
});

test("PARTES VARIAS: batería, clip, antena y radio descartado a Ventas; lo demás a Taller", () => {
  const ls = [
    L({ num: "8", prod: "PARTES VARIAS", desc: "Entrada de radios // Orden de servicio 2026111109", imp: 0 }),
    L({ num: "8", prod: "PARTES VARIAS", desc: "Cubre polvo", imp: 10 }),
    L({ num: "8", prod: "PARTES VARIAS", desc: "Clip", imp: 25.9 }),
    L({ num: "8", prod: "PARTES VARIAS", desc: "Ring carga", imp: 5 }),
    L({ num: "8", prod: "PARTES VARIAS", desc: "Antena", imp: 25 }),
    L({ num: "8", prod: "PARTES VARIAS", desc: "Radio descartado por humedad en la placa madre", imp: 150 }),
    L({ num: "8", prod: "PARTES VARIAS", desc: "Radio robado serial 24813A0632", imp: 200 }),
  ];
  const t = clasif(ls);
  assert.deepEqual(ls.map((l) => t[l.k]), ["Taller", "Taller", "Ventas", "Taller", "Ventas", "Ventas", "Ventas"]);
});

test("una factura recurrente por cliente: la del día 1 se queda", () => {
  const ls = [
    L({ num: "20", fecha: "05/11/2026", prod: "Hytera:Alquileres:Alquiler - PNC-360", desc: "Alquiler", imp: 9 }),
    L({ num: "21", fecha: "01/11/2026", prod: "Hytera:Alquileres:Alquiler - PNC-360", desc: "Alquiler", imp: 9 }),
  ];
  const t = clasif(ls);
  assert.equal(t[ls[1].k], "Recurrente");
  assert.equal(t[ls[0].k], "Por revisar");
});

test("factura XXX fuera; anulada con su NC se cancelan y no restan", () => {
  const ls = [
    L({ num: "XXX - 10543", prod: "Hytera:Alquileres:Alquiler - PNC-360", imp: 63 }),
    L({ num: "11375", cli: "ENTIDAD PUBLICA X", fecha: "05/11/2026", prod: "Hytera:Alquileres:Alquiler - PNC-360", desc: "Alquiler", imp: 550 }),
    L({ num: "1540", tipo: "Nota de crédito", cli: "ENTIDAD PUBLICA X", fecha: "06/11/2026", prod: "Hytera:Alquileres:Alquiler - PNC-360", desc: "Anula factura 11375", imp: -550 }),
    L({ num: "1542", tipo: "Nota de crédito", cli: "CLIENTE GRANDE", fecha: "20/11/2026", prod: "Hytera:Radios:HP606", desc: "Crédito por entrega de HP606", imp: -24490.95 }),
  ];
  const r = IC.clasificar(ls, "2026-11");
  assert.equal(r.tab[ls[0].k], "Facturas XXX");
  assert.equal(r.tab[ls[1].k], "Facturas anuladas");
  assert.equal(r.anuladas["11375"], "1540");
  const inf = IC.informe(ls, r.tab, { anuladas: r.anuladas });
  assert.equal(inf.ajustes, 24490.95);   // solo la NC que no anula
  assert.deepEqual(inf.ncs.map((o) => o.num), ["1542"]);
});

test("segmento: PNC, MNC, P50 e Inrico son POC; Kenwood y DMR son Sistema", () => {
  const ls = [
    L({ num: "30", prod: "Mensualidad - S100", imp: 0 }),
    L({ num: "30", prod: "Inrico:Alquileres:Alquiler - S100", imp: 20 }),
    L({ num: "30", prod: "Servicio de Mantenimiento", imp: 10 }),
    L({ num: "31", prod: "Mensualidad - NX-420", imp: 0 }),
    L({ num: "31", prod: "Kenwood:Alquileres:Alquiler - NX-420", imp: 30 }),
    L({ num: "31", prod: "Servicio de Frecuencia", imp: 5 }),
    L({ num: "32", prod: "Hytera:Alquileres:Alquiler - PD60X", imp: 40 }),
    L({ num: "33", prod: "Hytera:Alquileres:Alquiler - MNC360", imp: 50 }),
    L({ num: "34", prod: "Otros Servicios:Servicio Consola de Despacho", imp: 7 }),
  ];
  const s = IC.segmentos(ls);
  assert.deepEqual(ls.map((l) => s[l.k]), ["poc", "poc", "poc", "sistema", "sistema", "sistema", "sistema", "poc", "sistema"]);
  // el usuario puede corregir un modelo
  const s2 = IC.segmentos(ls, { PD60X: "poc" });
  assert.equal(s2[ls[6].k], "poc");
});

test("informe: recurrente por segmento + gobierno no facturado; otros = contratos + taller", () => {
  const ls = [
    L({ num: "40", prod: "Hytera:Alquileres:Alquiler - PNC-360", desc: "Alquiler", imp: 100 }),
    L({ num: "41", cli: "OTRO", prod: "Kenwood:Alquileres:Alquiler - NX-420", desc: "Alquiler", imp: 50 }),
    L({ num: "42", cli: "OTRO 2", prod: "Hytera:Alquileres:Alquiler - PNC-360", desc: "Prorrateo", imp: 20 }),
    L({ num: "43", cli: "OTRO 3", prod: "Hytera:Piezas:X", desc: "Pieza", imp: 15 }),
    L({ num: "44", cli: "OTRO 4", prod: "Hytera:Radios:HP786", desc: "Radio", imp: 500 }),
  ];
  const r = IC.clasificar(ls, "2026-11");
  const inf = IC.informe(ls, r.tab, { gob: [{ seg: "poc", monto: 30 }, { seg: "sistema", monto: 5 }], anuladas: r.anuladas });
  assert.equal(inf.poc, 130);
  assert.equal(inf.sistema, 55);
  assert.equal(inf.recurrente, 185);
  assert.equal(inf.otros, 35);
  assert.equal(inf.ventas, 500);
  assert.equal(inf.total_ingresos, 720);
});

test("respaldo Excel: lee el reporte «Ventas por Cliente Detalle»", () => {
  const rows = [
    ["CE COMUNICA"], ["Ventas por Cliente Detalle"], ["noviembre 2026"], [],
    [null, "Fecha de la transacción", "Tipo de transacción", "Número", "Nombre completo del producto/servicio", "Descripción", "Cantidad", "Precio de venta", "Importe", "Saldo", "Cliente nombre completo"],
    ["CLIENTE UNO S.A."],
    [null, "01/11/2026", "Factura", "001-0000011202", "Hytera:Alquileres:Alquiler - PNC-360", "Alquiler - PNC360", 5, 9, 45, 45, "CLIENTE UNO S.A."],
    ["Total para CLIENTE UNO S.A.", null, null, null, null, null, 5, null, 45],
  ];
  const ls = IC.parseExcel(rows);
  assert.equal(ls.length, 1);
  assert.equal(ls[0].num, "001-0000011202");
  assert.equal(ls[0].imp, 45);
  assert.equal(ls[0].cli, "CLIENTE UNO S.A.");
  assert.throws(() => IC.parseExcel([["nada"]]), /encabezado/);
});

// Informe mensual a la junta (public/js/domain/informeMensual.js) y la lectura
// del Financial Report (public/js/domain/kpiImport.js). Cifras sintéticas.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const IM = require("../../public/js/domain/informeMensual.js");
const KpiImport = require("../../public/js/domain/kpiImport.js");

// Mes sintético: recurrente 1000, contratos 100, taller 50, ventas 200,
// ajustes 30 → total 1320. Suscriptores suben 10 por mes con 20 altas y 10 bajas.
function mes(id, i, extra = {}) {
  return {
    id, recurrente: 1000 + i, contratos: 100, taller: 50, otros: 150, ventas: 200, ajustes: 30,
    total_ingresos: 1000 + i + 150 + 200 - 30, act_brutas: 20, bajas: 10, total_subs: 500 + 10 * i,
    churn: 0.5, subs_poc: 300 + 10 * i, subs_trunking: 50, subs_kenwood: 150, ...extra,
  };
}
function serie(desde, n, extra = {}) {
  const docs = [];
  let k = desde;
  for (let i = 0; i < n; i++) { docs.push(mes(k, i, extra[k])); k = IM.sumar(k, 1); }
  return docs;
}

test("compara contra el mes anterior, el mismo mes del año pasado y el acumulado", () => {
  const docs = serie("2025-01", 23);          // ene-2025 .. nov-2026
  const inf = IM.armar(docs, "2026-11");
  const rec = inf.ingresos[0];
  assert.equal(rec.concepto, "Ingreso recurrente");
  assert.equal(rec.a, 1022);
  assert.equal(rec.b, 1021);
  assert.equal(rec.c, 1010);
  // ene..nov 2026 = i 12..22; ene..nov 2025 = i 0..10
  assert.equal(rec.ya, 11 * 1000 + (12 + 22) * 11 / 2);
  assert.equal(rec.yb, 11 * 1000 + (0 + 10) * 11 / 2);
  const bruto = inf.ingresos.find((r) => r.concepto === "Ingreso bruto");
  assert.equal(bruto.a, 1022 + 150 + 200);
  const aj = inf.ingresos.find((r) => r.concepto.startsWith("Ajustes"));
  assert.equal(aj.a, -30);
  assert.equal(aj.sinVar, true);
  const tot = inf.ingresos.at(-1);
  assert.equal(tot.a, bruto.a - 30);
  assert.equal(inf.titulos.rango, "enero–noviembre");
  assert.equal(inf.titulos.corte, "30 de noviembre de 2026");
});

test("suscriptores: inicio, netas, cierre, churn y ARPU", () => {
  const docs = serie("2024-12", 24);          // dic-2024 .. nov-2026
  const inf = IM.armar(docs, "2026-11");
  const fila = (c) => inf.suscriptores.find((r) => r.concepto === c);
  assert.equal(fila("Al inicio del período").a, 500 + 10 * 22);
  assert.equal(fila("Al inicio del período").ya, 500 + 10 * 12);   // dic-2025
  assert.equal(fila("Activaciones netas").ya, 110);
  assert.equal(fila("Al cierre").a, 500 + 10 * 23);
  // churn = bajas ÷ cierre del mes anterior, no el que trae el doc
  assert.ok(Math.abs(fila("Churn").a - 10 / 720 * 100) < 1e-9);
  assert.ok(Math.abs(fila("ARPU recurrente").a - 1023 / 730) < 1e-9);
  // los conteos de la serie cuadran: no hay aviso de control
  assert.deepEqual(inf.control, []);
});

test("avisa cuando inicio + netas no da el cierre registrado", () => {
  const docs = serie("2024-12", 24);
  const docs2 = docs.map((d) => (d.id === "2026-11" ? { ...d, total_subs: d.total_subs + 7 } : d));
  const inf = IM.armar(docs2, "2026-11");
  assert.equal(inf.control.length, 1);
  assert.equal(inf.control[0].anio, 2026);
  assert.equal(inf.control[0].cierre - inf.control[0].calculado, 7);
});

test("acumulado incompleto: no suma meses sueltos", () => {
  const docs = serie("2025-01", 23).filter((d) => d.id !== "2026-03");
  const inf = IM.armar(docs, "2026-11");
  assert.equal(inf.ingresos[0].ya, null);
  assert.notEqual(inf.ingresos[0].yb, null);
});

test("contratos y taller salen del desglose del clasificador si el doc no los trae", () => {
  const docs = serie("2025-11", 13).map((d) => (d.id === "2026-11"
    ? { ...d, contratos: undefined, taller: undefined, ingresos_desglose: { contratos: 70, taller: 80, notas: [] } } : d));
  const inf = IM.armar(docs, "2026-11");
  assert.equal(inf.ingresos[1].a, 70);
  assert.equal(inf.ingresos[2].a, 80);
});

test("los comentarios son solo los de gerencia, tal cual; sin ellos no hay texto", () => {
  const docs = serie("2025-11", 13);
  const sin = IM.armar(docs, "2026-11");
  assert.deepEqual(sin.comentarios, { ingresos: "", recurrente: "", suscriptores: "" });
  docs.at(-1).comentarios = { ingresos: "  Texto de gerencia.  ", suscriptores: "" };
  const con = IM.armar(docs, "2026-11");
  assert.equal(con.comentarios.ingresos, "Texto de gerencia.");
  assert.equal(con.comentarios.suscriptores, "");
  // Notas de crédito: solo las que alguien escribió.
  docs.at(-1).ingresos_desglose = { notas: [{ num: "NC-1", monto: 30, texto: "Nota escrita" }, { num: "NC-2", monto: 5, texto: " " }] };
  assert.deepEqual(IM.armar(docs, "2026-11").notasCredito, [{ num: "NC-1", monto: 30, texto: "Nota escrita" }]);
});

test("suscriptores por línea y gráficas de 13 meses", () => {
  const docs = serie("2025-01", 23);
  const inf = IM.armar(docs, "2026-11");
  assert.deepEqual(inf.lineas.map((l) => l.linea), ["POC", "Trunking", "Kenwood", "Total"]);
  assert.equal(inf.lineas.at(-1).a, 300 + 220 + 50 + 150);
  assert.equal(inf.graf.meses.length, 13);
  assert.equal(inf.graf.meses[0].key, "2025-11");
  assert.ok(inf.graf.churnProm12 > 0);
  // sin líneas archivadas no hay tabla
  const sin = docs.map(({ subs_poc, subs_trunking, subs_kenwood, ...d }) => d);
  assert.equal(IM.armar(sin, "2026-11").lineas, null);
});

test("variación: porcentaje, puntos, absoluta y tono", () => {
  assert.deepEqual(IM.variacion(110, 100), { texto: "+10.0 %", tono: "up" });
  assert.deepEqual(IM.variacion(90, 100, { bueno: -1 }), { texto: "−10.0 %", tono: "up" });
  assert.deepEqual(IM.variacion(1.5, 2, { modo: "pp", bueno: -1 }), { texto: "−0.50 pp", tono: "up" });
  assert.deepEqual(IM.variacion(-5, 3, { modo: "abs" }), { texto: "−8", tono: "down" });
  assert.equal(IM.variacion(5, -3), null);
  assert.equal(IM.variacion(null, 3), null);
  assert.equal(IM.num(-0.001, 2), "0.00");
});

test("Financial Report: lee contratos, mano de obra y suscriptores por línea", () => {
  const meses = ["Jan-26", "Feb-26"];
  const filas = [
    ["Financial Report", ...Array.from({ length: 21 }, (_, i) => `${["Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep"][i % 7]}-${23 + Math.floor(i / 7)}`), ...meses],
    ["Ingresos Recurrente", ...Array(21).fill(null), 1000, 1100],
    ["Prorrateos y contratos nuevos", ...Array(21).fill(null), 100, 0],
    ["Mano de Obra y piezas", ...Array(21).fill(null), 50, 60],
    ["Ingresos por Ventas", ...Array(21).fill(null), 200, 300],
    ["Otros", ...Array(21).fill(null), 150, 60],
    ["Otros - Ajustes", ...Array(21).fill(null), 30, 0],
    ["Total Ingresos", ...Array(21).fill(null), 1320, 1460],
    ["Activaciones Brutas", ...Array(21).fill(null), 20, 10],
    ["Bajas", ...Array(21).fill(null), 10, 5],
    ["Total Suscriptores", ...Array(21).fill(null), 500, 505],
    ["Detalle de Suscriptores"],
    ["Kenwood", ...Array(21).fill(null), 150, 150],
    ["  Suscriptores Corporativos", ...Array(21).fill(null), 100, 100],
    ["Hytera"],
    ["      POC", ...Array(21).fill(null), 200, 205],
    ["      Trunking", ...Array(21).fill(null), 30, 30],
    ["      POC", ...Array(21).fill(null), 100, 100],
    ["      Trunking", ...Array(21).fill(null), 20, 20],
  ];
  const { meses: m, avisos } = KpiImport.parse(filas);
  assert.equal(m["2026-01"].contratos, 100);
  assert.equal(m["2026-01"].taller, 50);
  assert.equal(m["2026-01"].subs_kenwood, 150);
  assert.equal(m["2026-01"].subs_poc, 300);
  assert.equal(m["2026-01"].subs_trunking, 50);
  assert.equal(m["2026-02"].subs_poc, 305);
  assert.deepEqual(avisos, []);
});

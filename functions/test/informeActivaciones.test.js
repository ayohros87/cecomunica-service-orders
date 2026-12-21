// Informe de activaciones del mes (public/js/domain/informeActivaciones.js).
//
// Se validó contra el informe manual de Recepción de noviembre 2026 (activaciones,
// temporales, cancelaciones y mora cuadran; la diferencia en mora son radios que
// no están en la Base PoC). Aquí van casos sintéticos, uno por regla, con nombres
// ficticios. Sin red ni credenciales.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const IA = require("../../public/js/domain/informeActivaciones.js");

// Fecha a mediodía de Panamá.
const D = (s) => new Date(s.includes("T") ? `${s}:00-05:00` : `${s}T12:00:00-05:00`);
const TS = (s) => ({ toDate: () => D(s) });       // como un Timestamp de Firestore
const MES = "2026-11";
const sec = (inf, k) => inf.secciones.find((s) => s.clave === k);
const numeros = (s) => s.filas.map((f) => f.numero);

const contrato = (o) => ({
  id: o.contrato_id, codigo_tipo: o.contrato_id.match(/^[A-Z]+/)[0], accion: "Nuevo", estado: "activo",
  cliente_nombre: "CLIENTE UNO S.A.", equipos: [{ modelo: "HYTERA PNC360S-R", cantidad: 3, precio: 18, modalidad: "alquiler" }],
  total_mensual: 57.78, creado_por_uid: "u1", ...o,
});
const prog = (o) => ({ tipo_de_servicio: "PROGRAMACIÓN", estado_reparacion: "ENTREGADO AL CLIENTE", ...o });

test("cuenta el mes en que quedó listo, no el de entrega ni el de pedido", () => {
  const inf = IA.armar({
    mes: MES,
    contratos: [
      contrato({ contrato_id: "SERV20261109-01", fecha_creacion: TS("2026-11-09") }),
      contrato({ contrato_id: "SERV20261130-01", fecha_creacion: TS("2026-11-30") }),   // listo en diciembre
      contrato({ contrato_id: "SERV20261020-01", fecha_creacion: TS("2026-10-20") }),   // pedido en octubre, listo en noviembre
      contrato({ contrato_id: "SERV20261005-01", fecha_creacion: TS("2026-10-05") }),   // listo en octubre, entregado en noviembre
    ],
    ordenes: {
      o1: prog({ contrato: { contrato_doc_id: "SERV20261109-01" }, fecha_completado: TS("2026-11-11"), fecha_entrega: TS("2026-11-13") }),
      o2: prog({ contrato: { contrato_doc_id: "SERV20261130-01" }, fecha_completado: TS("2026-12-01"), fecha_entrega: TS("2026-12-02") }),
      o3: prog({ contrato: { contrato_doc_id: "SERV20261020-01" }, fecha_completado: TS("2026-11-03"), fecha_entrega: TS("2026-11-04") }),
      o4: prog({ contrato: { contrato_doc_id: "SERV20261005-01" }, fecha_completado: TS("2026-10-30"), fecha_entrega: TS("2026-11-17") }),
    },
    usuarios: { u1: "Vendedor Uno" },
  });
  const s = sec(inf, "activaciones");
  assert.deepEqual(numeros(s).sort(), ["SERV20261020-01", "SERV20261109-01", "SERV20261130-01"]);
  const por = Object.fromEntries(s.filas.map((f) => [f.numero, f]));
  assert.equal(por["SERV20261109-01"].cuenta, true);
  assert.equal(por["SERV20261109-01"].entrega.texto, "Listo 11/11 · entregado 13/11");
  assert.equal(por["SERV20261109-01"].vendedor, "Vendedor Uno");
  assert.equal(por["SERV20261020-01"].cuenta, true);
  assert.match(por["SERV20261020-01"].nota, /Pedido en 2026-10/);
  assert.equal(por["SERV20261130-01"].cuenta, false);
  assert.match(por["SERV20261130-01"].nota, /Suma en 2026-12/);
  assert.equal(s.total, 6);
  assert.equal(s.pendientes, 3);
});

test("listo en oficina cuenta y deja aviso de entrega sin registrar", () => {
  const inf = IA.armar({
    mes: MES,
    contratos: [contrato({ contrato_id: "SERV20261113-01", fecha_creacion: TS("2026-11-13") })],
    ordenes: { o1: prog({ contrato: { contrato_doc_id: "SERV20261113-01" }, estado_reparacion: "COMPLETADO (EN OFICINA)", fecha_completado: TS("2026-11-18") }) },
  });
  const f = sec(inf, "activaciones").filas[0];
  assert.equal(f.cuenta, true);
  assert.equal(f.entrega.estado, "oficina");
  assert.equal(inf.avisos.length, 1);
});

test("sin orden de programación vale la fecha de entrega del contrato; la de una gestión no", () => {
  const inf = IA.armar({
    mes: MES,
    contratos: [
      contrato({ contrato_id: "SERV20261102-01", fecha_creacion: TS("2026-11-02"), fecha_entrega_ultima: TS("2026-11-05") }),
      contrato({ contrato_id: "SERV20261015-01", fecha_creacion: TS("2026-10-15"), fecha_entrega_ultima: TS("2026-11-26"), entrega_gestion_tipo: "reemplazo" }),
    ],
  });
  assert.deepEqual(numeros(sec(inf, "activaciones")), ["SERV20261102-01"]);
});

test("TEMP a temporales, Renovación a renovaciones, REEMP y anulados fuera", () => {
  const o = (id) => ({ [id]: prog({ contrato: { contrato_doc_id: id }, fecha_completado: TS("2026-11-10"), fecha_entrega: TS("2026-11-10") }) });
  const inf = IA.armar({
    mes: MES,
    contratos: [
      contrato({ contrato_id: "TEMP20261110-01", fecha_creacion: TS("2026-11-10") }),
      contrato({ contrato_id: "SERV20261110-02", accion: "Renovación", fecha_creacion: TS("2026-11-10") }),
      contrato({ contrato_id: "REEMP20261110-03", fecha_creacion: TS("2026-11-10") }),
      contrato({ contrato_id: "SERV20261110-04", estado: "anulado", fecha_creacion: TS("2026-11-10") }),
    ],
    ordenes: { ...o("TEMP20261110-01"), ...o("SERV20261110-02"), ...o("REEMP20261110-03"), ...o("SERV20261110-04") },
  });
  assert.deepEqual(numeros(sec(inf, "temporales")), ["TEMP20261110-01"]);
  assert.deepEqual(numeros(sec(inf, "renovaciones")), ["SERV20261110-02"]);
  assert.equal(sec(inf, "activaciones").filas.length, 0);
});

test("las líneas que agrega un aumento al contrato no se cuentan dos veces", () => {
  const inf = IA.armar({
    mes: MES,
    contratos: [contrato({
      contrato_id: "SERV20261116-01", fecha_creacion: TS("2026-11-16"),
      equipos: [{ modelo: "HYTERA PNC360S-R", cantidad: 3, precio: 12, modalidad: "propio" },
        { modelo: "HYTERA PNC360S-R", cantidad: 4, precio: 12, modalidad: "propio", enmienda_id: "GA20261124-01" }],
    })],
    gestiones: [{ id: "GA20261124-01", tipo: "aumento", estado: "en_proceso", cliente_nombre: "CLIENTE UNO S.A.", fecha_solicitud: TS("2026-11-24"),
      aumento: { contrato_id: "SERV20261116-01", lineas: [{ modelo: "HYTERA PNC360S-R", cantidad: 4, precio: 12, modalidad: "propio" }], totales: { total_mensual: 51.36 } } }],
    ordenes: {
      o1: prog({ contrato: { contrato_doc_id: "SERV20261116-01" }, fecha_completado: TS("2026-11-19"), fecha_entrega: TS("2026-11-23") }),
      o2: prog({ contrato: { contrato_doc_id: "SERV20261116-01" }, gestion: { id: "GA20261124-01", tipo: "aumento" }, estado_reparacion: "COMPLETADO (EN OFICINA)", fecha_completado: TS("2026-11-30") }),
    },
  });
  const s = sec(inf, "activaciones");
  assert.equal(s.total, 7);
  const ga = s.filas.find((f) => f.tipo === "aumento");
  assert.equal(ga.numero, "GA20261124-01 · SERV20261116-01");
  assert.equal(ga.entrega.estado, "oficina");
  assert.equal(ga.modalidad, "Propio");
});

test("aumento sin programar queda pendiente; gestión anulada no aparece", () => {
  const inf = IA.armar({
    mes: MES,
    gestiones: [
      { id: "GA20261127-01", tipo: "aumento", estado: "pendiente_firma", fecha_solicitud: TS("2026-11-27"), aumento: { lineas: [{ modelo: "KENWOOD NX3400", cantidad: 10 }] } },
      { id: "GA20261128-01", tipo: "aumento", estado: "anulada", fecha_solicitud: TS("2026-11-28"), aumento: { lineas: [{ modelo: "X", cantidad: 2 }] } },
    ],
  });
  const s = sec(inf, "activaciones");
  assert.deepEqual(numeros(s), ["GA20261127-01"]);
  assert.equal(s.total, 0);
  assert.equal(s.pendientes, 10);
});

test("demos y reemplazos; reemplazo cerrado sin orden ENTREGADO toma la fecha de su orden", () => {
  const inf = IA.armar({
    mes: MES,
    gestiones: [
      { id: "GD20261113-01", tipo: "demo", estado: "en_demo", fecha_solicitud: TS("2026-11-13"),
        demo: { lineas: [{ modelo: "HYTERA PNC360S-R", cantidad: 2 }, { modelo: "HYTERA PNC460-R", cantidad: 1 }], finalidad: "Prueba", fecha_entrega: TS("2026-11-16") } },
      { id: "GR20261119-01", tipo: "reemplazo", estado: "cerrada", causa: "dano_cliente", cobro: { monto: 180 }, fecha_solicitud: TS("2026-11-19"),
        items: [{ modelo: "HYTERA PNC360S-R", serial_saliente: "A1", serial_nuevo: "B1" }],
        cierre: { entrega: true }, ordenes: { programacion_id: "o9", programacion_ids: ["o9"] } },
    ],
    ordenes: { o9: { tipo_de_servicio: "PROGRAMACIÓN", estado_reparacion: "CERRADA", fecha_completado: TS("2026-11-23") } },
  });
  const d = sec(inf, "demos");
  assert.equal(d.total, 3);
  assert.equal(d.filas[0].modelo, "2 PNC360S-R + 1 PNC460-R");
  const r = sec(inf, "reemplazos").filas[0];
  assert.equal(r.cuenta, true);
  assert.equal(r.entrega.texto, "Entregado 23/11");
  assert.match(r.nota, /cobro B\/\. 180\.00/);
});

test("mora: cada radio una vez; la reconexión dentro del mes no cuenta como baja", () => {
  const baja = (eq, cli, dia, motivo = "Falta de pago") => ({ equipo_id: eq, accion: "baja", motivo, origen: "poc-lista", fecha: TS(dia),
    cambios: { antes: { cliente_nombre: cli, modelo_label: "PNC360S-R" } } });
  const rec = (eq, dia) => ({ equipo_id: eq, accion: "reconexion", fecha: TS(dia) });
  const inf = IA.armar({
    mes: MES,
    logs: [
      baja("e1", "CLIENTE A", "2026-11-17"), baja("e2", "CLIENTE A", "2026-11-17"),
      baja("e1", "CLIENTE A", "2026-11-18"), baja("e2", "CLIENTE A", "2026-11-18"),   // repetidas
      rec("e1", "2026-11-18T16:00"), rec("e2", "2026-11-18T16:00"),
      baja("e3", "CLIENTE B", "2026-11-09"), baja("e4", "CLIENTE B", "2026-11-09"), rec("e3", "2026-12-04"),
      baja("e5", "CLIENTE C", "2026-11-10", "Cambio de equipo — falla"),               // no cuenta
      baja("e6", "CLIENTE D", "2026-11-12", "Devolución o cierre del servicio"),
      { equipo_id: "e7", accion: "eliminar", origen: "devolucion", fecha: TS("2026-11-26"), ref: { id: "2026112601" },
        cambios: { antes: { cliente_nombre: "CLIENTE E", modelo_label: "PNC360S" } } },
    ],
  });
  const m = sec(inf, "mora");
  assert.equal(m.total, 2);
  assert.equal(m.siguen, 2);
  assert.equal(m.reconectados, 2);
  assert.equal(m.pendientes, 0);
  const a = m.filas.find((f) => f.cliente === "CLIENTE A");
  assert.equal(a.cant, 2);
  assert.equal(a.cuenta, false);
  assert.equal(a.estado, "Reconectado 18/11");
  assert.equal(a.entrega.texto, "Baja 17/11, 18/11");
  const b = m.filas.find((f) => f.cliente === "CLIENTE B");
  assert.equal(b.siguen, 2);
  assert.equal(b.estado, "Desconectado al cierre · 1 reconectado 04/12");
  const o = sec(inf, "otras_bajas");
  assert.equal(o.total, 1);
  assert.equal(o.filas[0].cliente, "CLIENTE D");
  const dv = sec(inf, "devoluciones");
  assert.equal(dv.total, 1);
  assert.equal(dv.filas[0].numero, "OS 2026112601");
});

test("las fechas se leen en hora de Panamá", () => {
  // 1 de diciembre 02:00 UTC = 30 de noviembre 21:00 en Panamá
  assert.equal(IA.dia(new Date("2026-12-01T02:00:00Z")), "2026-11-30");
  assert.equal(IA.dia({ seconds: Date.parse("2026-11-01T04:59:00Z") / 1000 }), "2026-10-31");
});

test("Excel: encabezado, una fila por renglón y el total por sección", () => {
  const inf = IA.armar({
    mes: MES,
    contratos: [contrato({ contrato_id: "SERV20261109-01", fecha_creacion: TS("2026-11-09"), fecha_entrega_ultima: TS("2026-11-12") })],
  });
  const aoa = IA.aExcel(inf);
  assert.equal(aoa[0][0], "Descripción");
  const fila = aoa.find((r) => r[1] === "SERV20261109-01");
  assert.equal(fila[5], 3);
  const iAct = aoa.findIndex((r) => r[0] === "ACTIVACIONES");
  assert.deepEqual(aoa[iAct + 2].slice(4, 6), ["TOTAL", 3]);
});

test("mora: si se reconecta parte del grupo en el mes, cuentan solo los que siguen", () => {
  const baja = (eq, dia) => ({ equipo_id: eq, accion: "baja", motivo: "Falta de pago", origen: "poc-lista", fecha: TS(dia),
    cambios: { antes: { cliente_nombre: "CLIENTE F", modelo_label: "PNC360S-R" } } });
  const inf = IA.armar({
    mes: MES,
    logs: [baja("f1", "2026-11-05"), baja("f2", "2026-11-05"), baja("f3", "2026-11-05"),
      { equipo_id: "f1", accion: "reconexion", fecha: TS("2026-11-20") }],
  });
  const m = sec(inf, "mora");
  assert.equal(m.total, 2);
  assert.equal(m.reconectados, 1);
  assert.equal(m.filas[0].cant, 2);
  assert.equal(m.filas[0].cuenta, true);
  assert.equal(m.filas[0].estado, "1 de 3 reconectados");
});

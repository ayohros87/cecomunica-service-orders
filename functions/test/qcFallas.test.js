// Control de calidad: FALLA por punto e historial de taller por serial
// (propuesta de Solangel, 2026-12-15).
//
//   F — cada punto del checklist admite OK / Falla / N/A. Denegar y descartar
//       exigen al menos una Falla con su motivo; aprobar con una Falla exige la
//       condición con que sale el radio. El roll-up de orden dice 'falla' si un
//       solo radio falló ese punto (la regla de Firestore cuenta claves, no
//       valores, así que el mínimo sigue cumpliéndose).
//   H — el historial de un serial y la alerta de reingreso: rojo hasta 15
//       días o con la misma falla, amarillo hasta 60, aviso informativo
//       después; no cuenta como reingreso un radio que volvió por una
//       ENTRADA o DEVOLUCIÓN.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const RAIZ = path.join(__dirname, "..", "..");
const leer = (...p) => fs.readFileSync(path.join(RAIZ, ...p), "utf8");

function cargarQc() {
  const noop = () => {};
  const ctx = {
    console, window: {},
    escapeHtml: (v) => String(v ?? ""),
    ROLES: { ADMIN: "administrador", JEFE_TALLER: "jefe_taller" },
    APP: { state: {}, utils: { lucideRefresh: noop } },
    document: { addEventListener: noop, getElementById: () => null },
    firebase: { auth: () => ({ currentUser: null }), firestore: () => ({}) },
  };
  vm.createContext(ctx);
  vm.runInContext(leer("public", "js", "domain", "pendientes.js"), ctx);
  ctx.PendientesDomain = ctx.window.PendientesDomain;
  vm.runInContext(leer("public", "js", "pages", "ordenes-qc.js"), ctx);
  return ctx.window.OrdenesQC;
}
const H = require(path.join(RAIZ, "public", "js", "domain", "historialTaller.js"));
const { buildOrderSearchTokens } = require("../src/lib/searchTokens");

const estado = (over = {}) => ({
  checklist: {}, fallas: {}, resultado: "", nota: "", destino: "", causa: "",
  conCondicion: false, condicion: "", ...over,
});
const todo = (items, v) => Object.fromEntries(items.map((it) => [it.key, v]));

// ── F ──────────────────────────────────────────────────────────────────────
test("F1 · cada punto de los dos checklists tiene su lista de motivos de falla", () => {
  const QC = cargarQc();
  for (const tipo of ["programacion", "reparacion"]) {
    for (const it of QC.QC_CHECKLISTS[tipo]) {
      assert.ok((QC.MOTIVOS_FALLA[it.key] || []).length >= 2, `${tipo}/${it.key} sin motivos`);
      assert.ok(it.corto, `${tipo}/${it.key} sin nombre corto (lo usa la etiqueta de la falla)`);
    }
  }
});

test("F2 · el roll-up dice 'falla' si un solo radio falló el punto", () => {
  const QC = cargarQc();
  const items = QC.QC_CHECKLISTS.programacion;
  const eqs = [{ key: "a" }, { key: "b" }];
  const porEquipo = {
    a: { checklist: { ...todo(items, "ok") } },
    b: { checklist: { ...todo(items, "ok"), gps_ok: "falla" } },
  };
  const roll = QC._rollupChecklist(items, porEquipo, eqs);
  assert.equal(roll.gps_ok, "falla");
  assert.equal(roll.grupos_ok, "ok");
  assert.equal(Object.keys(roll).length, items.length, "la regla cuenta claves: no puede faltar ninguna");
});

test("F3 · denegar o descartar sin ninguna Falla no se puede", () => {
  const QC = cargarQc();
  const items = QC.QC_CHECKLISTS.reparacion;
  assert.match(QC.faltaEquipo(estado({ resultado: "denegado", nota: "revisar" }), items), /Falla/);
  assert.match(QC.faltaEquipo(estado({ resultado: "descartado", destino: "cecomunica", causa: "garantia", nota: "x" }), items), /Falla/);
});

test("F4 · una Falla necesita su motivo, y 'otro' necesita el texto", () => {
  const QC = cargarQc();
  const items = QC.QC_CHECKLISTS.reparacion;
  const base = { resultado: "denegado", checklist: { enciende_opera: "falla" } };
  assert.match(QC.faltaEquipo(estado(base), items), /qué falló/);
  assert.match(QC.faltaEquipo(estado({ ...base, fallas: { enciende_opera: { motivo: "otro" } } }), items), /Escribe/);
  assert.equal(QC.faltaEquipo(estado({ ...base, fallas: { enciende_opera: { motivo: "otro", texto: "chilla" } } }), items), "");
  assert.equal(QC.faltaEquipo(estado({ ...base, fallas: { enciende_opera: { motivo: "no_enciende" } } }), items), "",
    "con la falla y su motivo, la nota ya no es obligatoria");
});

test("F5 · aprobar con una Falla exige escribir la condición con que sale", () => {
  const QC = cargarQc();
  const items = QC.QC_CHECKLISTS.reparacion;
  const st = estado({
    resultado: "aprobado",
    checklist: { ...todo(items, "ok"), componentes_ok: "falla" },
    fallas: { componentes_ok: { motivo: "pieza_segunda" } },
  });
  assert.match(QC.faltaEquipo(st, items), /condición/);
  st.conCondicion = true; st.condicion = "Pantalla de segunda por falta de piezas";
  assert.equal(QC.faltaEquipo(st, items), "");
});

test("F6 · descartar sigue pidiendo destino y causa; un radio propio no vuelve al cliente", () => {
  const QC = cargarQc();
  const items = QC.QC_CHECKLISTS.reparacion;
  const base = { resultado: "descartado", checklist: { enciende_opera: "falla" }, fallas: { enciende_opera: { motivo: "no_enciende" } } };
  assert.match(QC.faltaEquipo(estado(base), items), /dónde/);
  assert.match(QC.faltaEquipo(estado({ ...base, destino: "cecomunica" }), items), /causa/);
  assert.equal(QC.faltaEquipo(estado({ ...base, destino: "cecomunica", causa: "garantia" }), items), "");
  assert.match(QC.faltaEquipo(estado({ ...base, destino: "cliente", causa: "garantia" }), items, { propio: true }), /Cecomunica/);
});

test("F7 · la falla se guarda con su etiqueta armada ('GPS: no fija posición')", () => {
  const QC = cargarQc();
  const items = QC.QC_CHECKLISTS.programacion;
  const st = estado({ checklist: { gps_ok: "falla", limpieza: "ok" }, fallas: { gps_ok: { motivo: "no_fija" } } });
  const fs_ = QC.fallasDeEstado(st, items);
  assert.equal(fs_.length, 1);
  assert.equal(fs_[0].label, "GPS: no fija posición");
  assert.equal(fs_[0].punto, "gps_ok");
  assert.equal(fs_[0].motivo, "no_fija");
});

test("F8 · la SIM card es un punto de los dos checklists: desconectada o sin datos, N/A si no lleva", () => {
  const QC = cargarQc();
  for (const tipo of ["programacion", "reparacion"]) {
    const items = QC.QC_CHECKLISTS[tipo];
    assert.ok(items.some((it) => it.key === "sim_ok"), `${tipo} sin el punto de la SIM`);
    // Sin marcar la SIM no se aprueba; un radio sin SIM la marca N/A.
    const sinSim = { ...todo(items, "ok") };
    delete sinSim.sim_ok;
    assert.match(QC.faltaEquipo(estado({ resultado: "aprobado", checklist: sinSim }), items), /Marca todos/);
    assert.equal(QC.faltaEquipo(estado({ resultado: "aprobado", checklist: { ...sinSim, sim_ok: "na" } }), items), "");
  }
  const items = QC.QC_CHECKLISTS.reparacion;
  assert.deepEqual(Array.from(QC.MOTIVOS_FALLA.sim_ok, (m) => m.key), ["desconectada", "sin_datos"]);
  const etiquetas = ["desconectada", "sin_datos"].map((motivo) =>
    QC.fallasDeEstado(estado({ checklist: { sim_ok: "falla" }, fallas: { sim_ok: { motivo } } }), items)[0].label);
  assert.deepEqual(etiquetas, ["SIM card: desconectada", "SIM card: sin datos"]);
});

// ── H ──────────────────────────────────────────────────────────────────────
const dia = (n) => new Date(Date.UTC(2026, 11, 1) + n * 864e5);
const orden = (id, tipo, creada, entregada, extra = {}) => ({
  id, tipo_de_servicio: tipo, fecha_creacion: dia(creada),
  ...(entregada != null ? { fecha_entrega: dia(entregada) } : {}),
  equipos: [{ numero_de_serie: "26314A1710", observaciones: "sin observaciones" }],
  ...extra,
});
const conFalla = (punto, motivo, label) => ({
  qc: { resultado: "aprobado", por_email: "jefa@x", por_equipo: { a: { serial: "26314A1710", resultado: "aprobado", fallas: [{ punto, motivo, label }] } } },
});

test("H1 · volvió a los 5 días → rojo (reingreso inmediato)", () => {
  const fs_ = H.filas([orden("A", "REPARACIÓN", 0, 3), orden("B", "REPARACIÓN", 8, null)], "26314a1710");
  const r = H.reingreso(fs_, "B");
  assert.equal(r.nivel, "rojo");
  assert.equal(r.tipo, "inmediato");
  assert.equal(r.dias, 5);
  assert.equal(r.previa.id, "A");
});

test("H2 · 15 días → rojo; 16 y 60 → amarillo; 61 → aviso informativo", () => {
  const nivel = (n) => H.reingreso(H.filas([orden("A", "PROGRAMACIÓN", 0, 0), orden("B", "REPARACIÓN", n, null)], "26314A1710"), "B");
  assert.equal(nivel(15).nivel, "rojo");
  assert.equal(nivel(16).nivel, "amarillo");
  assert.equal(nivel(60).nivel, "amarillo");
  const r = nivel(200);
  assert.equal(r.nivel, "info");
  assert.equal(r.tipo, "antecedente");
});

test("H2b · una falla DISTINTA a la anterior no apaga la alerta", () => {
  const fs_ = H.filas([
    orden("A", "REPARACIÓN", 0, 1, conFalla("gps_ok", "no_fija", "GPS: no fija posición")),
    orden("B", "REPARACIÓN", 30, null),
  ], "26314A1710");
  const r = H.reingreso(fs_, "B", [{ punto: "limpieza", motivo: "sucio" }]);
  assert.equal(r.nivel, "amarillo");
  assert.equal(r.repetidas.length, 0);
});

test("H3 · la misma falla que la vez anterior → rojo a cualquier plazo", () => {
  const fs_ = H.filas([
    orden("A", "REPARACIÓN", 0, 1, conFalla("gps_ok", "no_fija", "GPS: no fija posición")),
    orden("B", "REPARACIÓN", 96, null),
  ], "26314A1710");
  assert.equal(H.reingreso(fs_, "B").nivel, "info", "sin falla marcada todavía, a los 95 días es solo un aviso"); 
  const r = H.reingreso(fs_, "B", [{ punto: "gps_ok", motivo: "no_fija" }]);
  assert.equal(r.nivel, "rojo");
  assert.equal(r.tipo, "repetida");
  assert.equal(r.repetidas.length, 1);
});

test("H4 · un radio que volvió por ENTRADA (devolución del alquiler) no es reingreso", () => {
  const fs_ = H.filas([
    orden("A", "PROGRAMACIÓN", 0, 1),
    orden("E", "ENTRADA", 4, null),
    orden("B", "PROGRAMACIÓN", 6, null),
  ], "26314A1710");
  assert.equal(H.reingreso(fs_, "B"), null);
});

test("H5 · una orden que no es de taller (ENTRADA) nunca lleva alerta", () => {
  const fs_ = H.filas([orden("A", "REPARACIÓN", 0, 1), orden("E", "ENTRADA", 3, null)], "26314A1710");
  assert.equal(H.reingreso(fs_, "E"), null);
});

test("H6 · órdenes eliminadas y equipos borrados no cuentan", () => {
  const fs_ = H.filas([
    orden("A", "REPARACIÓN", 0, 1, { eliminado: true }),
    { ...orden("C", "REPARACIÓN", 0, 2), equipos: [{ numero_de_serie: "26314A1710", eliminado: true }] },
    orden("B", "REPARACIÓN", 4, null),
  ], "26314A1710");
  assert.deepEqual(fs_.map((f) => f.id), ["B"]);
  assert.equal(H.reingreso(fs_, "B"), null);
});

test("H7 · una devolución en QC antes de aprobar se lee como 'aprobado en 2.ª rev.' y guarda sus fallas", () => {
  const o = orden("A", "REPARACIÓN", 0, 3, {
    qc: { resultado: "aprobado", por_equipo: { a: { serial: "26314A1710", resultado: "aprobado", fallas: [] } } },
    qc_historial: [
      { resultado: "rechazado", equipos_denegados: ["26314A1710"],
        fallas_equipos: [{ serial: "26314A1710", fallas: [{ punto: "gps_ok", motivo: "no_fija", label: "GPS: no fija posición" }] }] },
      { resultado: "aprobado" },
    ],
  });
  const [f] = H.filas([o], "26314A1710");
  assert.equal(f.qc, "aprobado_2da");
  assert.equal(f.fallas.length, 1);
  assert.equal(f.fallas[0].label, "GPS: no fija posición");
});

test("H8 · el token con que se busca el serial es el mismo que escribe el servidor", () => {
  for (const serial of ["26314A1710", "24O22A0057", "NX-420 1234", "9C15A0809"]) {
    const toks = buildOrderSearchTokens("2026121501", { equipos: [{ numero_de_serie: serial }] });
    assert.ok(toks.includes(H.tokenDe(serial)), `el token de ${serial} no está en searchTokens`);
  }
});

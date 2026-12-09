// domain/anexoSinFirmar — radios cambiados ANTES de la firma del contrato
// (Zuleika, FETRATEDA SERV20261020-01, 27-oct-2026). Corre con `npm test`.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const D = require("../src/domain/anexoSinFirmar");

const base = { contrato_id: "SERV20261020-01", estado: "aprobado", firmado: false };

test("se corrige solo mientras espera la firma y nada se entregó", () => {
  assert.equal(D.puedeCorregirse(base).aplica, true);
  assert.equal(D.puedeCorregirse({ ...base, firmado: true }).aplica, false);
  assert.equal(D.puedeCorregirse({ ...base, estado: "activo" }).aplica, false);
  assert.equal(D.puedeCorregirse({ ...base, estado: "pendiente_aprobacion" }).aplica, false);
  assert.equal(D.puedeCorregirse({ ...base, entrega_confirmada: true }).aplica, false);
  assert.equal(D.puedeCorregirse({ ...base, entrega_sin_firma: { orden_id: "x" } }).aplica, false);
  assert.equal(D.puedeCorregirse({ ...base, deleted: true }).aplica, false);
  assert.equal(D.puedeCorregirse(null).aplica, false);
});

test("si el cliente ya firmó por enlace (falta validar), el Anexo A no se toca", () => {
  assert.equal(D.puedeCorregirse({ ...base, firmado_pendiente_validacion: true }).aplica, false);
  for (const e of ["validacion", "firmado", "aceptado"]) {
    assert.equal(D.puedeCorregirse({ ...base, firma_solicitud_estado: e }).aplica, false, e);
  }
  assert.equal(D.puedeCorregirse({ ...base, firma_solicitud_estado: "pendiente" }).aplica, true);
  assert.equal(D.puedeCorregirse({ ...base, firma_solicitud_estado: "cancelado" }).aplica, true);
});

test("un REEMP o un DEMO no llevan firma: no aplica", () => {
  assert.equal(D.puedeCorregirse({ ...base, contrato_id: "REEMP20261001-01" }).aplica, false);
  assert.equal(D.puedeCorregirse({ ...base, contrato_id: "DEMO20261001-01" }).aplica, false);
});

test("pares del reemplazo: solo el saliente que estaba EN CASA", () => {
  const g = {
    tipo: "reemplazo",
    items: [
      { serial_saliente: "22806A0295", serial_nuevo: "23411A1032", saliente_en_casa: true, contrato_doc_id: "C1", modelo_nuevo: "PNC360S-R", modelo_id_nuevo: "m1" },
      { serial_saliente: "22806A0279", serial_nuevo: "26123A0765", saliente_en_casa: false, contrato_doc_id: "C1" },
      { serial_saliente: "X1", serial_nuevo: "", saliente_en_casa: true, contrato_doc_id: "C1" },
      { serial_saliente: "X2", serial_nuevo: "Y2", saliente_en_casa: true },
    ],
  };
  const me = (it) => ({ modelo_id: it.modelo_id_nuevo || null, modelo: it.modelo_nuevo || "" });
  assert.deepEqual(D.paresDeReemplazo(g, me), [
    { cid: "C1", sale: "22806A0295", entra: "23411A1032", modelo: "PNC360S-R", modelo_id: "m1" },
  ]);
  assert.deepEqual(D.paresDeReemplazo({ ...g, tipo: "demo" }, me), []);
});

test("filas a cambiar: casa por serial normalizado e ignora lo ya aplicado", () => {
  const filas = [{ id: "f1", serial: "22806a0295" }, { id: "f2", serial: "22806A0279" }, { id: "f3", serial: "24220A2233" }];
  const pares = [
    { sale: "22806A0295", entra: "23411A1032", modelo: "PNC360S-R" },
    { sale: "NOESTA", entra: "Z9" },
  ];
  assert.deepEqual(D.filasACambiar(filas, pares),
    [{ filaId: "f1", sale: "22806A0295", entra: "23411A1032", modelo: "PNC360S-R", modelo_id: null }]);
  // Re-entrega del evento: el nuevo ya está en el contrato → nada.
  const yaAplicado = [{ id: "f1", serial: "23411A1032" }, { id: "f2", serial: "22806A0279" }];
  assert.deepEqual(D.filasACambiar(yaAplicado, pares), []);
});

test("el enlace pendiente se retira solo si congeló un radio que salió", () => {
  const s = { estado: "pendiente", documento: { anexo: [{ serial: "22806A0295" }, { serial: "24220A2233" }] } };
  assert.equal(D.enlaceObsoleto(s, ["22806A0295"]), true);
  assert.equal(D.enlaceObsoleto(s, ["99999"]), false);
  assert.equal(D.enlaceObsoleto({ ...s, estado: "validacion" }, ["22806A0295"]), false);
  assert.equal(D.enlaceObsoleto({ estado: "pendiente" }, ["22806A0295"]), false);
  const p = D.patchRetirarEnlace("AHORA", [{ sale: "A", entra: "B" }]);
  assert.equal(p.estado, "cancelado");
  assert.equal(p.cancelado_motivo, "seriales_cambiaron");
  assert.match(p.cancelado_detalle, /A → B/);
});

test("porContrato agrupa", () => {
  const m = D.porContrato([{ cid: "a", sale: 1 }, { cid: "b", sale: 2 }, { cid: "a", sale: 3 }, { sale: 4 }]);
  assert.equal(m.get("a").length, 2);
  assert.equal(m.get("b").length, 1);
  assert.equal(m.size, 2);
});

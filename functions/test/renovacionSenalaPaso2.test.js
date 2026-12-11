// El guardado de una renovación frenado por el paso 2 (seriales) lleva al
// control que falta (2026-12-09, del registro de envíos frenados).
//
// Zuleika le dio 6 veces a "Guardar contrato" con "Faltan N serial(es) por
// decidir" (19 y 20 de octubre) y Andrea 6 veces con "Declara los seriales de
// la cuenta" (25 de noviembre). El aviso ya se ve con el modal abierto
// (3451fbf0); faltaba decir DÓNDE: con muchos radios el que falta está en un
// grupo cerrado o tapado por el buscador, y "confirma que no tiene equipos"
// mandaba a una casilla que solo existe cuando el sistema no le atribuye
// ningún radio al cliente.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { fuenteCentro } = require("./_helpers/centro");

function montar() {
  const dom = { porId: {}, selects: [] };
  const ctx = {
    window: {}, console, JSON, Date, Math, Number, String, Array, Object, Set, Map, RegExp,
    setTimeout, encodeURIComponent, isNaN, parseFloat, parseInt,
    document: { getElementById: (id) => dom.porId[id] || null, querySelector: () => null,
      querySelectorAll: (sel) => (sel === "select[data-wcp]" ? dom.selects : []),
      addEventListener() {}, removeEventListener() {} },
    Toast: { show() {} }, Modal: {},
    ROLES: { ADMIN: "administrador", GERENTE: "gerente", VENDEDOR: "vendedor", RECEPCION: "recepcion", INVENTARIO: "inventario" },
    firebase: { auth: () => ({ currentUser: { uid: "u1", email: "x@c.com" } }) },
  };
  vm.createContext(ctx);
  vm.runInContext(fuenteCentro(), ctx);
  const C = ctx.window.Centro;
  const visto = { falta: [], aplicar: 0 };
  C._faltaCampo = (el) => visto.falta.push(el);
  C._ssAplicar = () => { visto.aplicar++; };
  const buscador = { value: "kenwood" };
  C._ssBarra = () => ({ querySelector: () => buscador });
  return { C, dom, visto, buscador };
}
const select = (valor, grupo) => ({ value: valor, closest: () => (grupo ? { dataset: { ssg: grupo } } : null) });

test("P1 — sin destino: abre el grupo del primero que falta, quita el buscador y lo señala", () => {
  const { C, dom, visto, buscador } = montar();
  const falta = select("", "contratoB");
  dom.selects = [select("continua", "contratoA"), falta, select("", "contratoC")];
  C._ss = { wcp: { term: "kenwood", abiertos: { contratoA: true, contratoB: false, contratoC: false } } };
  assert.equal(C._wcSenalarSinDestino(), falta, "es el PRIMERO sin destino");
  assert.equal(C._ss.wcp.abiertos.contratoB, true, "su grupo queda abierto");
  assert.equal(C._ss.wcp.abiertos.contratoC, false, "los demás no se tocan");
  assert.equal(C._ss.wcp.term, "", "el buscador ya no lo tapa");
  assert.equal(buscador.value, "");
  assert.equal(visto.aplicar, 1, "se repinta lo que se ve");
  assert.deepEqual(visto.falta, [falta], "borde rojo y foco en ese selector");
});

test("P2 — sin destino: si todos tienen destino no hace nada, y sin selector de grupos no revienta", () => {
  const { C, dom, visto } = montar();
  dom.selects = [select("continua", "a"), select("devuelve", "a")];
  C._ss = {};
  assert.equal(C._wcSenalarSinDestino(), null);
  assert.equal(visto.falta.length, 0);
  const solo = select("", null);
  dom.selects = [solo];
  assert.equal(C._wcSenalarSinDestino(), solo, "sin grupos (pocos radios) igual lo señala");
  assert.equal(visto.aplicar, 0);
});

test("P3 — declarar: con la casilla en pantalla la nombra y la señala", () => {
  const { C, dom, visto } = montar();
  const etiqueta = { es: "label" };
  let foco = 0;
  dom.porId.wcSinSeriales = { closest: (s) => (s === "label" ? etiqueta : null), focus() { foco++; } };
  dom.porId.wcSerialNuevo = { es: "input" };
  const msg = C._wcSenalarDeclarar();
  assert.match(msg, /Paso 2/);
  assert.match(msg, /Confirmo que el cliente no tiene equipos con serial que declarar/, "el texto de la casilla, tal cual");
  assert.deepEqual(visto.falta, [etiqueta], "se marca la etiqueta entera, no la casilla de 13 px");
  assert.equal(foco, 1);
});

test("P4 — declarar: sin la casilla (radios que siguen en otro contrato) no la menciona", () => {
  const { C, dom, visto } = montar();
  dom.porId.wcSerialNuevo = { es: "input" };
  const msg = C._wcSenalarDeclarar();
  assert.doesNotMatch(msg, /Confirmo|confirma/, "no manda a buscar una casilla que no está");
  assert.match(msg, /Incluirlo en la renovación/);
  assert.match(msg, /agrega el serial/);
  assert.deepEqual(visto.falta, [dom.porId.wcSerialNuevo]);
});

test("P5 — los dos guardados del paso 2 lo usan", () => {
  const src = fuenteCentro();
  // "Guardar seriales" de un contrato ya aprobado: señala y avisa, como antes.
  assert.equal((src.match(/this\._wcSenalarSinDestino\(\);\s+Toast\.show\(`⚠️ Faltan \$\{conc\.sinDestino\} serial\(es\) por decidir/g) || []).length, 1);
  // El contrato nuevo junta todo lo que falta (2026-12-11, revisionUso.test.js
  // R7): señalar es el `ir` de esa falta, y corre solo si es la primera.
  assert.match(src, /falta\(`⚠️ Faltan \$\{conc\.sinDestino\} serial\(es\) por decidir[^\n]*\n\s+\(\) => this\._wcSenalarSinDestino\(\)\);/);
  assert.match(src, /\} else if \(!plan && !this\._wcPlanState\.sinSeriales\) \{\s+falta\(this\._wcMsgDeclarar\(\), \(\) => this\._wcSenalarDeclarar\(\)\);/);
  assert.doesNotMatch(src, /Toast\.show\('⚠️ Declara los seriales de la cuenta/, "el texto viejo no vuelve");
});

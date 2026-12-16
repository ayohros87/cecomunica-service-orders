// Caja menuda abierta a todo el personal (2026-12-16, Alberto a pedido de
// Zuleika): pide cualquiera y aprueba su jefe. El personal la ve como
// "Solicitar viático o reembolso"; "Caja menuda" queda para gerencia y
// contabilidad.
//
//   P1  Todos los roles que piden tienen el módulo; "vista" no.
//   P2  El nombre cambia según el rol (MODULOS.vista / vistaDe).
//   P3  El rail, las tarjetas del inicio y la página usan ese nombre.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const PUBLIC = path.join(__dirname, "..", "..", "public");
const leer = (...p) => fs.readFileSync(path.join(PUBLIC, ...p), "utf8").replace(/\r\n/g, "\n");

function cargar() {
  const ctx = { console, window: {} };
  ctx.window.window = ctx.window;
  vm.createContext(ctx);
  vm.runInContext(leer("js", "core", "modulos.js"), ctx);
  return ctx.window.MODULOS;
}

const PIDEN = ["administrador", "gerente", "contabilidad", "inventario", "tecnico", "jefe_taller", "recepcion", "vendedor", "tecnico_operativo"];
const GERENCIA = ["administrador", "gerente", "contabilidad"];

test("P1 · todo el personal ve el módulo; solo lectura no", () => {
  const M = cargar();
  for (const rol of PIDEN) assert.ok(M.puedeVer(rol, "caja"), `${rol} debe poder pedir`);
  assert.equal(M.puedeVer("vista", "caja"), false);
});

test("P2 · personal: «Solicitar viático o reembolso»; gerencia: «Caja menuda»", () => {
  const M = cargar();
  for (const rol of PIDEN) {
    const v = M.vistaDe("caja", rol);
    if (GERENCIA.includes(rol)) {
      assert.equal(v.label, "Caja menuda", rol);
      assert.equal(v.subtitulo, "Reembolsos y anticipos", rol);
    } else {
      assert.equal(v.label, "Solicitar viático o reembolso", rol);
      assert.equal(v.titulo, "Viáticos y reembolsos", rol);
    }
    assert.equal(v.href, "/caja/index.html", rol);
  }
  // El catálogo no se toca: vista() devuelve una copia.
  const base = M.CATALOGO.flatMap(g => Array.from(g.items)).find(it => it.id === "caja");
  assert.equal(base.label, "Caja menuda");
  // Un módulo sin nombre para el personal sale igual para todos.
  assert.equal(M.vistaDe("ordenes", "tecnico").label, "Órdenes");
});

test("P3 · rail, inicio y página usan el nombre del rol", () => {
  assert.match(leer("js", "core", "layout.js"), /MODULOS\.vista\(it, rol\)/, "el rail");
  assert.match(leer("index.html"), /MODULOS\.vistaDe\(mod, effectiveRol\)/, "las tarjetas del inicio");
  const pag = leer("js", "pages", "caja-index.js");
  assert.match(pag, /vistaDe\('caja', rol\)/, "la página");
  assert.match(pag, /Mis solicitudes/);
});

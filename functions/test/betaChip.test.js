// Chip "Beta" con vencimiento (js/ui/beta.js, 2026-10-21): se ve hasta el
// último día anunciado (hora de Panamá) y después desaparece solo, sin deploy.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SRC = fs.readFileSync(path.join(__dirname, "..", "..", "public", "js", "ui", "beta.js"), "utf8");
function cargar() { const ctx = { window: {} }; vm.createContext(ctx); vm.runInContext(SRC, ctx); return ctx.window.Beta; }

test("la programación en renovaciones es beta hasta el 20 de noviembre inclusive", () => {
  const B = cargar();
  assert.equal(B.activa("programacion_renovacion", new Date("2026-10-21T12:00:00-05:00")), true);
  assert.equal(B.activa("programacion_renovacion", new Date("2026-11-20T23:00:00-05:00")), true, "el 20 todavía se ve");
  assert.equal(B.activa("programacion_renovacion", new Date("2026-11-21T00:01:00-05:00")), false, "el 21 ya no");
});

test("caja menuda, solicitudes de pago, compras y plataforma PoC salen con el chip hasta el 31 de enero, en la tarjeta y en el título", () => {
  const B = cargar();
  // plataforma_poc: Alberto, 2026-12-08 ("agrega el tab de beta también a plataforma").
  for (const clave of ["caja_menuda", "solicitudes_pago", "compras", "plataforma_poc"]) {
    assert.equal(B.activa(clave, new Date("2026-12-09T12:00:00-05:00")), true);
    assert.equal(B.activa(clave, new Date("2027-01-31T23:00:00-05:00")), true, "el 31 todavía se ve");
    assert.equal(B.activa(clave, new Date("2027-02-01T00:01:00-05:00")), false, "el 1 de febrero ya no");
  }
  // El catálogo liga cada módulo con su clave, y la clave existe.
  const ctx = { window: {}, location: { search: "" } };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "..", "public", "js", "core", "modulos.js"), "utf8"), ctx);
  const items = ctx.window.MODULOS.CATALOGO.flatMap((g) => g.items);
  const conBeta = items.filter((it) => it.beta).map((it) => `${it.id}:${it.beta}`);
  assert.equal(conBeta.join(" "), "plataforma:plataforma_poc caja:caja_menuda pagos:solicitudes_pago compras:compras");
  for (const it of items.filter((x) => x.beta)) assert.ok(B.FUNCIONES[it.beta], `clave sin registrar: ${it.beta}`);
  // Las páginas cargan beta.js síncrono y lo pintan en el título; el home, en la tarjeta.
  const leer = (...p) => fs.readFileSync(path.join(__dirname, "..", "..", "public", ...p), "utf8");
  for (const [pag, clave] of [[["caja", "index.html"], "caja_menuda"], [["caja", "contabilidad.html"], "caja_menuda"], [["pagos", "index.html"], "solicitudes_pago"], [["compras", "index.html"], "compras"], [["POC", "plataforma.html"], "plataforma_poc"]]) {
    const html = leer(...pag);
    assert.match(html, /<script src="\.\.\/js\/ui\/beta\.js/, `${pag.join("/")} no carga beta.js`);
    assert.ok(html.includes(`Beta.chip('${clave}')`), `${pag.join("/")} no pinta el chip en el título`);
  }
  const home = leer("index.html");
  assert.match(home, /<script src="js\/ui\/beta\.js/);
  assert.ok(home.includes("Beta.chip(it.beta)"), "la tarjeta del inicio no pinta el chip");
});

test("el chip dice Beta y explica a quién avisar; una clave desconocida no pinta nada", () => {
  const B = cargar();
  B.FUNCIONES.programacion_renovacion.hasta = "2999-12-31";
  assert.match(B.chip("programacion_renovacion"), />Beta</);
  assert.match(B.chip("programacion_renovacion"), /avísale a Alberto/);
  assert.equal(B.chip("no_existe"), "");
});

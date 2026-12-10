// "Cerrar sesión" de reserva en layout.js (2026-12-10).
//
// El botón del topbar llama a cerrarSesion(). Cada página la definía por su
// cuenta, y 32 de las 65 que pintan el botón no lo hacían (Centro, Almacén,
// Cotizaciones, Pagos, Caja, Facturación…): el clic era un ReferenceError y la
// sesión seguía abierta. Lo destapó la sonda automática de errores el primer
// día completo: error.clientes/centro.js = 5, uno por cada clic en "Cerrar
// sesión" (un vendedor lo pulsó cuatro veces). layout.js trae ahora una de
// reserva; aquí se prueba que funciona, que no pisa la de la página que trae
// la suya, y que toda página con topbar la recibe.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const PUB = path.join(__dirname, "..", "..", "public");
const layout = fs.readFileSync(path.join(PUB, "js", "core", "layout.js"), "utf8");
const bloque = () => {
  const i = layout.indexOf("if (typeof window.cerrarSesion !== 'function')");
  assert.ok(i > 0, "layout.js define la cerrarSesion de reserva");
  return layout.slice(i);
};
const htmls = (d = PUB) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? htmls(path.join(d, e.name)) : (e.name.endsWith(".html") ? [path.join(d, e.name)] : []));

function correr(windowInicial = {}) {
  const salidas = [];
  const window = { location: { href: "/clientes/centro.html" }, ...windowInicial };
  const firebase = { auth: () => ({ signOut: () => { salidas.push("signOut"); return Promise.resolve(); } }) };
  vm.runInNewContext(bloque(), { window, firebase });
  return { window, salidas };
}

test("L1 — sin cerrarSesion en la página, la de reserva cierra la sesión y lleva al login", async () => {
  const { window, salidas } = correr();
  assert.equal(typeof window.cerrarSesion, "function");
  await window.cerrarSesion();
  assert.deepEqual(salidas, ["signOut"]);
  assert.equal(window.location.href, "/login.html", "ruta absoluta: sirve desde cualquier carpeta");
});

test("L2 — la página que ya trae la suya la conserva", () => {
  const propia = () => "la de la página";
  const { window } = correr({ cerrarSesion: propia });
  assert.equal(window.cerrarSesion, propia);
});

test("L3 — el botón del topbar sigue llamando a cerrarSesion()", () => {
  assert.match(layout, /onclick="cerrarSesion\(\)" data-action="logout"/);
});

test("L4 — toda página que pinta el topbar carga layout.js como script clásico, antes de pintarlo", () => {
  const sin = [];
  for (const f of htmls()) {
    const src = fs.readFileSync(f, "utf8");
    const usa = src.search(/Layout\.\w+\(/);
    if (usa < 0) continue;
    const carga = src.search(/<script(?![^>]*type=["']module["'])[^>]*src=["'][^"']*js\/core\/layout\.js/);
    if (carga < 0 || carga > usa) sin.push(path.relative(PUB, f));
  }
  assert.deepEqual(sin, [], "estas páginas se quedarían sin la cerrarSesion de reserva");
});

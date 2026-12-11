// Equipo descartado → correo a quien hace el ajuste (2026-12-11, petición de
// Solangel y Brenda). Lo que protegen estas pruebas:
//
//   A1 — un descarte nuevo avisa, con serial, modelo, cliente, orden y motivo;
//   A2 — firmar otra vez el QC de la MISMA orden no avisa de nuevo;
//   A3 — volver a descartar tras una revocación, o en otra orden, sí avisa;
//   A4 — revocar o borrar no manda correo;
//   A5 — el que se devuelve sin reparar lo dice (no queda en bodega);
//   A6 — el trigger está exportado y los destinatarios se configuran en
//        Admin · Configuración (email_descartes), con bodega de respaldo.
//
// Corre con `npm test` (node --test). No necesita navegador ni red.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { aviso, esDescarteNuevo } = require("../src/domain/descarteAviso");

const RAIZ = path.join(__dirname, "..", "..");
const leer = (...p) => fs.readFileSync(path.join(RAIZ, ...p), "utf8");

const reg = (extra = {}) => ({
  serial: "B36-00302", serial_norm: "B3600302", modelo: "NX-1300", cliente: "SKY CHEFS",
  orden_id: "2026103001", motivo: "Tarjeta quemada", destino: "cecomunica", causa: "garantia",
  por_email: "taller@example.com", revocado: false, ...extra,
});

test("A1: un descarte nuevo avisa con los datos del radio", () => {
  const a = aviso(null, reg(), "B3600302");
  assert.ok(a);
  assert.match(a.asunto, /Equipo descartado — NX-1300 B36-00302 · Orden 2026103001/);
  const f = Object.fromEntries(a.filas);
  assert.equal(f.Serial, "B36-00302");
  assert.equal(f.Cliente, "SKY CHEFS");
  assert.equal(f.Motivo, "Tarjeta quemada");
  assert.equal(f["Dónde queda"], "Se queda en Cecomunica");
  assert.equal(f.Causa, "Falla (garantía)");
  assert.match(a.intro, /ajuste de inventario/);
  assert.equal(a.cta.path, "/inventario/descartados.html");
});

test("A1: el alta manual (sin orden, destino ni causa) también avisa, sin filas vacías", () => {
  const a = aviso(null, { serial: "X123", motivo: "Registro manual" }, "X123");
  assert.ok(a);
  assert.ok(a.filas.every(([, v]) => v));
  assert.ok(!a.filas.some(([k]) => k === "Orden" || k === "Causa"));
  assert.equal(a.asunto, "Equipo descartado — X123");
});

test("A2: reescribir el registro desde la misma orden no avisa de nuevo", () => {
  assert.equal(aviso(reg(), reg({ motivo: "Tarjeta quemada (confirmado)" }), "B3600302"), null);
});

test("A3: tras una revocación, o en otra orden, vuelve a avisar", () => {
  assert.ok(aviso(reg({ revocado: true }), reg(), "B3600302"));
  assert.ok(aviso(reg(), reg({ orden_id: "2026120501" }), "B3600302"));
});

test("A4: revocar o borrar no manda correo", () => {
  assert.equal(aviso(reg(), reg({ revocado: true }), "B3600302"), null);
  assert.equal(aviso(reg(), null, "B3600302"), null);
  assert.equal(esDescarteNuevo(null, null), false);
});

test("A5: el que se devuelve sin reparar lo dice", () => {
  const a = aviso(null, reg({ destino: "cliente", causa: "dano_cliente" }), "B3600302");
  assert.equal(a.sinReparar, true);
  assert.match(a.intro, /sin reparar/);
  assert.equal(Object.fromEntries(a.filas).Causa, "Daño del cliente");
});

test("A6: trigger exportado y destinatarios configurables", () => {
  assert.match(leer("functions", "index.js"), /exports\.onEquipoDescartadoWrite\s*=\s*require\("\.\/src\/triggers\/pool\/onEquipoDescartadoWrite"\)/);
  assert.match(leer("functions", "src", "triggers", "pool", "onEquipoDescartadoWrite.js"), /document: "equipos_descartados\/\{serial\}"/);
  const mr = leer("functions", "src", "lib", "mailRecipients.js");
  assert.match(mr, /configEmailTo\("descartes", ""\)/);
  assert.match(mr, /return bodegaEmailTo\(\);/);
  assert.match(leer("public", "js", "pages", "admin-config.js"), /key: 'email_descartes'/);
  assert.match(leer("public", "js", "services", "empresaService.js"), /email_descartes:\s*\[\]/);
});

// Sondas de uso de Solicitudes a plataforma (2026-12-09, Alberto: "coloca
// sondas para que podamos medir los clics y botones a futuro como hacemos en
// las otras páginas"). Cada clic suma en uso_diario.acciones por
// window.Uso.accion, que DESCARTA en silencio un nombre que no pase su
// expresión: aquí se arma cada nombre posible y se comprueba que pasa, y que
// cada pantalla sigue enganchada.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const PUB = path.join(__dirname, "..", "..", "public");
const lee = (...p) => fs.readFileSync(path.join(PUB, ...p), "utf8");
const P = require("../src/domain/solicitudPlataforma");

// La misma expresión de window.Uso.accion (js/firebase-init.js).
const fuenteUso = lee("js", "firebase-init.js");
const FIN = "/i.test(slug)";
const hasta = fuenteUso.indexOf(FIN);
const desde = hasta < 0 ? -1 : fuenteUso.lastIndexOf("!/", hasta);
const m = desde < 0 ? null : [null, fuenteUso.slice(desde + 2, hasta)];

test("S1 — la expresión de Uso.accion sigue donde esta prueba la busca", () => {
  assert.ok(m, "no se encontró la expresión que valida el nombre en firebase-init.js");
});

test("S2 — todos los nombres posibles de las sondas pasan el filtro del contador", () => {
  const re = new RegExp(m[1], "i");
  assert.ok(re.test("ordenes.entregar") && !re.test("con espacio") && !re.test("x".repeat(61)), `la expresión leída no es la esperada: ${m[1]}`);
  const ORIGENES = ["base", "lote", "bandeja", "orden"];
  const ACCIONES = ["procesar", "verificar", "devolver", "no_procede", "cancelar", "remoto"];
  const TIPOS = Object.keys(P.TIPOS || {}).length ? Object.keys(P.TIPOS) : ["crear", "cambio", "desconectar", "reconectar", "consola", "consola_cambio"];
  const nombres = [];
  for (const o of ORIGENES) {
    nombres.push(`${o}.pedir`, `${o}.pedir-remoto`, `${o}.copiar-tabla`, `${o}.copiar-grupos`, `${o}.programacion`, `${o}.etiquetas`);
    for (const a of ACCIONES) nombres.push(`${o}.${a}`, `${o}.${a}:ok`);
    for (const t of TIPOS) nombres.push(`${o}.pedir-${t}:ok`, `${o}.pedir-${t}:ya`);
  }
  for (const t of ["desconectar", "reconectar", "consola"]) nombres.push(`auto.${t}`, `auto.${t}:no`);
  for (const f of ["mias", "plataforma", "taller", "cerradas"]) nombres.push(`bandeja.filtro.${f}`);
  nombres.push("bandeja.abrir", "bandeja.buscar", "bandeja.desde-correo", "orden.hoja", "lote.sin-pedir", "base.como-funciona",
    "ver-consola", "consola.copiar-usuario", "consola.copiar-clave", "consola.generar", "etiquetas.imprimir");
  for (const n of nombres) assert.ok(re.test(`plataforma.${n}`), `"plataforma.${n}" no pasa el filtro de Uso.accion: se perdería sin avisar`);
});

test("S3 — cada pantalla sigue enganchada a las sondas", () => {
  const ui = lee("js", "ui", "plataforma-ui.js");
  assert.match(ui, /const uso = \(slug\) => \{ try \{ window\.Uso\?\.accion\(`plataforma\.\$\{slug\}`\)/);
  assert.match(ui, /uso\(`\$\{origen\}\.\$\{b\.dataset\.plAccion\}`\)/, "el clic de cada paso");
  assert.match(ui, /if \(r\) uso\(`\$\{origen\}\.\$\{b\.dataset\.plAccion\}:ok`\)/, "y el paso que sí llegó al servidor");
  assert.match(ui, /cablear, iconos, esc, uso \}/, "PlataformaUI.uso se exporta");
  assert.match(lee("js", "pages", "ordenes-plataforma.js"), /origen: 'orden'/, "la hoja de la orden dice que es la orden");
  assert.match(lee("js", "pages", "plataforma-bandeja.js"), /U\(\)\.uso\('bandeja\.desde-correo'\)/);
  assert.match(lee("js", "pages", "nuevo-batch.js"), /PlataformaUI\.pedir\(radios, \{ origen: 'lote' \}\)/);
  assert.match(lee("js", "pages", "poc-baja.js"), /Uso\.accion\(`plataforma\.auto\.\$\{tipo\}`\)/);
  assert.match(lee("js", "pages", "poc-nueva-consola.js"), /Uso\.accion\("plataforma\.auto\.consola"\)/);
});

test("S4 — \"Pedir a plataforma\" se anuncia como nuevo solo mientras dure la beta", () => {
  const src = lee("js", "pages", "poc-plataforma.js");
  assert.match(src, /Beta\?\.activa\('plataforma_poc'\)/, "la marca vence con la beta, sin otro despliegue");
  assert.match(lee("js", "entry", "POC-index.js"), /import '\/js\/ui\/beta\.js'/, "la Base PoC carga beta.js");
  assert.match(lee("css", "plataforma.css"), /\.pl-como \{/);
});

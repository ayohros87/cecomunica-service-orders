// Inicio: una fila de fichas y los conteos en la tarjeta del módulo (2026-12-11).
//
// Uso real del 22-oct al 11-dic (uso_diario, 35 días con datos):
//   - 555 clics en tarjetas de módulo contra 105 en señales (36 de esos 105
//     son la lista del técnico);
//   - recepción: 230 visitas al inicio, 213 clics en un módulo, 3 en una señal;
//   - 13 de las 26 señales sin un solo clic;
//   - la franja del admin medía 243 px en tres pisos (tarjetas, "Seguimiento",
//     "Al día") y tenía tres números que no se mueven: 27, 135 y 1,129.
//
// Lo que se fija aquí:
//   F1  El admin ya no carga las colas de taller y recepción.
//   F2  Los totales de atraso salen del inicio (siguen en su módulo).
//   F3  El técnico y la jefa de taller conservan sus señales.
//   F4  Cada señal de tarjeta tiene una tarjeta visible donde pintarse.
//   F5  Recepción: sus conteos en las tarjetas; arriba solo "por crear".
//   F6  Una sola fila: sin "Seguimiento", sin bloques, sin lista "Al día".
//   F7  Buscador, atajos y conteos de tarjeta dejan rastro en uso_diario.
//
// El comportamiento en pantalla lo revisa tools/emulador-almacen/
// emu-test-home-rol.mjs contra el emulador (no hay DOM en estas pruebas).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const PUBLIC = path.join(__dirname, "..", "..", "public");
const leer = (...p) => fs.readFileSync(path.join(PUBLIC, ...p), "utf8").replace(/\r\n/g, "\n");
const sinComentarios = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

function cargar() {
  const ctx = { console, window: {}, document: { getElementById: () => null }, sessionStorage: {}, localStorage: {} };
  ctx.window.window = ctx.window;
  vm.createContext(ctx);
  vm.runInContext(leer("js", "core", "modulos.js"), ctx);
  ctx.MODULOS = ctx.window.MODULOS;
  vm.runInContext(leer("js", "pages", "home-signals.js"), ctx);
  return { M: ctx.window.MODULOS, H: ctx.window.HomeSignals };
}
const lista = (v) => Array.from(v || []);

test("F1 · el admin ya no carga las colas de taller y recepción", () => {
  const { H } = cargar();
  const admin = lista(H.POR_ROL.administrador);
  for (const id of ["OPC", "EST", "LPC", "REGG"]) {
    assert.ok(!admin.includes(id), `${id} ya no es del administrador`);
  }
  // Lo que sí tocó en siete semanas (y lo que aprueba) se queda.
  for (const id of ["APR", "SAP", "PAG", "CMP", "CAJ", "FAV", "COM", "REGV"]) {
    assert.ok(admin.includes(id), `${id} sigue en el inicio del administrador`);
  }
  // Por asignar y control de calidad bajan a la tarjeta de Órdenes.
  assert.deepEqual(lista(H.EN_TARJETA.administrador), ["S1", "S4Q"]);
});

test("F2 · los totales de atraso salen del inicio y siguen en su módulo", () => {
  const { H } = cargar();
  const inv = lista(H.POR_ROL.inventario);
  assert.ok(!inv.includes("S13") && !inv.includes("S14"), "bodega ya no ve 'por inspeccionar' ni 'por clasificar' aquí");
  assert.deepEqual(inv, ["S15", "ADB", "S9"]);
  // Las dos colas siguen existiendo donde se trabajan.
  const existencias = leer("js", "pages", "almacen-existencias.js");
  assert.match(existencias, /devuelto_revision/);
  assert.match(existencias, /por_clasificar/);
  // Y la regularización de todas las carteras, en el Centro.
  assert.match(leer("js", "pages", "centro-directorio.js"), /regularizacion\.html/);
});

test("F3 · el técnico y la jefa de taller conservan sus señales", () => {
  const { H } = cargar();
  assert.deepEqual(lista(H.POR_ROL.tecnico), ["S5"]);
  assert.deepEqual(lista(H.POR_ROL.tecnico_operativo), ["S5"]);
  assert.deepEqual(lista(H.POR_ROL.jefe_taller), ["S1", "EST", "S4Q", "SAP", "ENT"]);
  assert.equal(H.EN_TARJETA.jefe_taller, undefined, "las de la jefa siguen en la fila");
  // El técnico conserva la tarjeta con su lista abierta: la fila de fichas
  // es para los roles SIN apertura automática.
  assert.match(sinComentarios(leer("js", "pages", "home-signals.js")), /const chips = !AUTO_ABRIR\[rolEfectivo\]/);
});

test("F4 · cada señal de tarjeta tiene una tarjeta visible donde pintarse", () => {
  const { H, M } = cargar();
  const tarjetas = new Set(M.CATALOGO.flatMap((g) => g.items.map((it) => it.id)));
  for (const [rol, ids] of Object.entries(H.EN_TARJETA)) {
    const ve = new Set(M.deRol(rol));
    for (const id of lista(ids)) {
      const sig = H.SIGNALS[id];
      assert.ok(sig, `${id} existe`);
      assert.ok(lista(H.POR_ROL[rol]).includes(id), `${id} está en las señales de ${rol} (si no, nunca se cuenta)`);
      assert.ok(sig.href, `${id} lleva a alguna parte`);
      const mods = Array.isArray(sig.modulo) ? lista(sig.modulo) : [sig.modulo];
      assert.ok(mods.some((m) => ve.has(m) && tarjetas.has(m)),
        `${rol} ve una tarjeta de módulo para ${id} (${mods.join(", ")})`);
    }
  }
});

test("F5 · recepción: sus conteos en las tarjetas; arriba solo 'por crear'", () => {
  const { H } = cargar();
  const recep = lista(H.POR_ROL.recepcion);
  assert.deepEqual(recep.filter((id) => !lista(H.EN_TARJETA.recepcion).includes(id)), ["OPC"],
    "arriba queda solo 'Órdenes por crear'");
  assert.ok(!recep.includes("S1"), "'por asignar' no es de recepción: asigna la jefa de taller");
  // La lista de "por crear" (crear precargada, descartar, reactivar) solo
  // existe en el inicio: desde una tarjeta se navega y no tendría adónde.
  // Por eso ninguna señal con `panel` propio va en EN_TARJETA, y esta se
  // queda en la fila aunque esté en cero (la puerta a los descartes).
  for (const [rol, ids] of Object.entries(H.EN_TARJETA)) {
    for (const id of lista(ids)) {
      assert.notEqual(typeof H.SIGNALS[id].panel, "function", `${id} (${rol}) no tiene una lista que solo viva en el inicio`);
    }
  }
  assert.deepEqual(lista(H.CON_CERO.recepcion), ["OPC"]);
  const src = leer("js", "pages", "home-signals.js");
  const textos = src.split("const TXT_TARJETA = {")[1].split("};")[0];
  for (const ids of Object.values(H.EN_TARJETA)) {
    for (const id of lista(ids)) {
      assert.match(textos, new RegExp(`\\b${id}:`), `${id} tiene su texto de tarjeta`);
    }
  }
  // Solo lo que hay, y sin número viejo cuando no se pudo contar.
  assert.match(src, /n == null \|\| n === 0 \|\| n === '0' \|\| n === '—'/);
  // Singular y plural: "1 lote por cargar", "3 lotes por cargar".
  assert.match(textos, /LPC: \['lote por cargar', 'lotes por cargar'\]/);
});

test("F6 · una sola fila: sin Seguimiento, sin bloques, sin lista 'Al día'", () => {
  const js = sinComentarios(leer("js", "pages", "home-signals.js"));
  const css = leer("css", "ceco-command.css").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const viejo of ["kpis-deuda", "kpis-grupo", "kpis--grupos"]) {
    assert.ok(!js.includes(viejo), `home-signals.js ya no arma .${viejo}`);
    assert.ok(!css.includes(viejo), `el CSS ya no trae .${viejo}`);
  }
  assert.ok(!/SEGUIMIENTO|GRUPOS/.test(js));
  assert.match(js, /signals--chips/);
  assert.match(css, /\.launch__signals\.signals--chips\{display:grid/);
  // Lo que está en cero no se lista; si todo lo está, una frase.
  assert.match(js, /chips \? 'Todo al día' : 'Al día:'/);
  assert.match(css, /\.signals--chips \.kpis-zero__items\{display:none\}/);
  // Solo escritorio: el teléfono ya era una fila de pastillas y esconde la
  // deuda que no es de la persona.
  assert.match(css, /@media \(min-width:641px\)\{\s*\.launch__signals\.signals--chips/);
  assert.match(css, /\.launch__signals \.kpis > \.kpi--deuda,/);
  assert.match(js, /sig\.deuda && !sig\.mia \? ' kpi--deuda' : ''/);
});

test("F7 · buscador, atajos y conteos de tarjeta dejan rastro en uso_diario", () => {
  const inicio = leer("index.html");
  const senales = leer("js", "pages", "home-signals.js");
  const layout = leer("js", "core", "layout.js");
  const SLUG = /^[a-z0-9._:#/-]{1,60}$/i;   // la misma regla de window.Uso.accion

  for (const slug of ["home.buscar:enter", "home.buscar:solo", "home.buscar:modulo"]) {
    assert.ok(inicio.includes(`'${slug}'`), `index.html cuenta ${slug}`);
    assert.match(slug, SLUG);
  }
  assert.match(inicio, /grid\._porAtajo \? `home\.atajo\.\$\{mod\}` : `home\.modulo\.\$\{mod\}`/);
  // El clic en un conteo no suma además como clic en el módulo.
  assert.match(inicio, /if \(ev\.target\.closest\('\[data-pend-go\]'\)\) return;/);
  assert.match(senales, /Uso\.accion\(`home\.tarjeta\.\$\{it\.dataset\.pendGo\}`\)/);
  assert.match(layout, /window\.Uso\?\.accion\('buscador\.ctrl-k'\)/);
  for (const slug of ["home.atajo.ordenes", "home.tarjeta.S4Q", "buscador.ctrl-k"]) assert.match(slug, SLUG);
  // El buscador abre solo SOLO si lo tecleado no es un módulo.
  assert.match(inicio, /setTimeout\(\(\) => abrirBusquedaGlobal\('solo'\), 450\)/);
});

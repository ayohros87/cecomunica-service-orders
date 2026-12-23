// Revisión de uso del 2026-12-11 (uso_diario 2026-09-30 → 12-11: 13,948 vistas,
// 15 usuarios; intentos_fallidos: 58 envíos frenados). Lo que los números
// señalaron y se cambió:
//
//   R1  Las hojas de impresión esperaban un segundo clic en "Imprimir".
//   R2  "Limpiar" de la bandeja dejaba puesto el recorte de un enlace (?orden=).
//   R3  Ningún rol abría la bandeja con su chip: se tocaba en cada visita.
//   R4  Dos botones de la ficha lateral de la orden no hacían nada.
//   R5  Volver del detalle de una cotización era una lista nueva.
//   R6  El reemplazo frenaba un serial a la vez y no tenía "mismo motivo".
//   R7  El contrato frenaba un motivo por clic en "Guardar contrato".
//   R8  La barra del Centro llevaba Demo (5 usos) y no Temporal (15).
//
// Se corre el código real en un vm con un DOM mínimo (sin jsdom).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { fuenteCentro } = require("./_helpers/centro");

const PUBLIC = path.join(__dirname, "..", "..", "public");
const leer = (...p) => fs.readFileSync(path.join(PUBLIC, ...p), "utf8").replace(/\r\n/g, "\n");
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

// ─────────────────────────────── R1 · imprimir al abrir ─────────────────────
function autoImprimir() {
  const ruta = require.resolve("../../public/js/ui/auto-imprimir.js");
  delete require.cache[ruta];            // `hecho` vive en el módulo: uno nuevo por prueba
  return require(ruta);
}
function ventana(search) {
  const oyentes = {};
  const w = {
    location: { search }, impresiones: 0, cierres: 0,
    document: { images: [], fonts: null },
    addEventListener(t, fn) { (oyentes[t] = oyentes[t] || []).push(fn); },
    emitir(t) { (oyentes[t] || []).forEach((fn) => fn({})); },
    print() { w.impresiones++; },
    close() { w.cierres++; },
  };
  return w;
}

test("R1 — con ?imprimir=1 la hoja imprime sola, una sola vez; sin él no hace nada", async () => {
  const A = autoImprimir();
  const sin = ventana("?id=2026111905");
  assert.equal(await A.listo({ window: sin }), false);
  assert.equal(sin.impresiones, 0, "un enlace de correo o la dirección pegada no imprimen");

  const con = ventana("?id=2026111905&imprimir=1");
  assert.equal(await A.listo({ window: con }), true);
  assert.equal(con.impresiones, 1);
  assert.equal(await A.listo({ window: con }), false, "la segunda pintada (piezas de una visita) no vuelve a imprimir");
  assert.equal(con.impresiones, 1);
});

test("R1 — la pestaña se cierra al terminar solo si se pidió y si hubo un diálogo de verdad", async () => {
  const ahora = Date.now;
  try {
    // Orden / nota de entrega: print() bloquea mientras el diálogo está abierto.
    let A = autoImprimir();
    const w = ventana("?imprimir=1");
    w.print = () => { w.impresiones++; const t = ahora() + 5000; Date.now = () => t; };
    await A.listo({ window: w, cerrar: true });
    w.emitir("afterprint");
    await espera(250);
    assert.equal(w.cierres, 1, "se abrió solo para imprimir: se cierra");
    Date.now = ahora;

    // Navegador donde print() vuelve al instante: cerrar mataría la impresión.
    A = autoImprimir();
    const rapido = ventana("?imprimir=1");
    await A.listo({ window: rapido, cerrar: true });
    rapido.emitir("afterprint");
    await espera(250);
    assert.equal(rapido.cierres, 0);

    // Cotización: nunca se cierra (también se usa para mirar).
    A = autoImprimir();
    const cot = ventana("?id=x&imprimir=1");
    cot.print = () => { cot.impresiones++; const t = ahora() + 5000; Date.now = () => t; };
    await A.listo({ window: cot });
    cot.emitir("afterprint");
    await espera(250);
    assert.equal(cot.impresiones, 1);
    assert.equal(cot.cierres, 0);
  } finally { Date.now = ahora; }
});

test("R1 — los botones de imprimir piden ?imprimir=1 y cada hoja avisa cuando terminó de pintar", () => {
  assert.match(leer("js", "pages", "ordenes-events.js"), /imprimir-orden\.html\?id=\$\{ordenId\}&imprimir=1/);
  assert.match(leer("js", "pages", "ordenes-nuevo-batch.js"), /imprimir-orden\.html\?id=\$\{encodeURIComponent\(ordenId\)\}&imprimir=1/, "Guardar e imprimir");
  assert.equal((leer("js", "pages", "ordenes-flujo.js").match(/nota-entrega-intervenciones\.html\?imprimir=1/g) || []).length, 2);
  assert.match(leer("js", "pages", "cotizaciones-index.js"), /imprimir-cotizacion\.html\?id=\$\{encodeURIComponent\(docId\)\}&imprimir=1/);
  assert.match(leer("js", "pages", "cot-detalle.js"), /encodeURIComponent\(cot\._docId\) \+ '&imprimir=1'/);
  assert.match(leer("js", "pages", "cot-editor.js"), /imprimir-cotizacion\.html\?preview=1'/, "la vista previa del editor NO imprime sola");

  assert.match(leer("js", "pages", "imprimir-orden.js"), /if \(consumos !== undefined && window\.AutoImprimir\) AutoImprimir\.listo\(\{ cerrar: true \}\);/,
    "la pintada provisional de una visita no imprime");
  assert.match(leer("ordenes", "nota-entrega-intervenciones.html"), /AutoImprimir\.listo\(\{ cerrar: true \}\)/);
  assert.match(leer("js", "pages", "imprimir-cotizacion.js"), /if \(window\.AutoImprimir\) AutoImprimir\.listo\(\);/, "la cotización no se cierra");
  for (const entry of ["ordenes-imprimir-orden.js", "ordenes-nota-entrega-intervenciones.js", "cotizaciones-imprimir-cotizacion.js"]) {
    assert.match(leer("js", "entry", entry), /import '\/js\/ui\/auto-imprimir\.js';/, entry);
  }
  // La hoja de programación de PoC se abre para LEER (19 aperturas, 0 clics en
  // Imprimir en tres días): esa no cambia.
  assert.doesNotMatch(leer("js", "entry", "POC-imprimir-equipos.js"), /auto-imprimir/);
});

// ───────────────────── R2 / R3 · bandeja de órdenes: Limpiar y filtro recordado ─
function filtroRecordado({ uid = "u1", search = "", guardado = null } = {}) {
  const src = leer("js", "pages", "ordenes-filters.js");
  const ini = src.indexOf("// ── Filtro recordado");
  const fin = src.indexOf("window.limpiarFiltros = function");
  assert.ok(ini > 0 && fin > ini, "el bloque del filtro recordado está antes de limpiarFiltros");
  const almacen = new Map();
  if (guardado) almacen.set(`ordenes:filtro-recordado:v1:${uid}`, JSON.stringify(guardado));
  const opciones = ["", "por_recibir", "por_asignar", "ASIGNADO", "COMPLETADO (EN OFICINA)", "ENTREGADO AL CLIENTE"];
  const sel = { _v: "", get value() { return this._v; }, set value(v) { this._v = opciones.includes(v) ? v : ""; } };
  const els = { filtroEstado: sel, toggleMisOrdenes: { checked: false }, mobileSoloMias: { checked: false } };
  const ctx = {
    APP: { state: { userId: uid } },
    document: { getElementById: (id) => els[id] || null },
    localStorage: { getItem: (k) => (almacen.has(k) ? almacen.get(k) : null), setItem: (k, v) => almacen.set(k, v), removeItem: (k) => almacen.delete(k) },
    location: { search },
    chips: 0,
    JSON, Object,
  };
  ctx.window = ctx;
  ctx.syncEstadoChipsFromSelect = () => { ctx.chips++; };
  vm.createContext(ctx);
  vm.runInContext(src.slice(ini, fin) + "\nthis.olvidarFiltroOrdenes = olvidarFiltroOrdenes;", ctx);
  return { ctx, els, almacen, clave: `ordenes:filtro-recordado:v1:${uid}` };
}

test("R3 — el chip y \"Mías\" que la persona eligió se recuerdan por usuario", () => {
  const m = filtroRecordado();
  m.els.filtroEstado.value = "ASIGNADO";
  m.els.toggleMisOrdenes.checked = true;
  m.ctx.recordarFiltroOrdenes();
  assert.deepEqual(JSON.parse(m.almacen.get(m.clave)), { estado: "ASIGNADO", mias: true });
  // Un estado cerrado es una consulta, no una cola: no se recuerda.
  m.els.filtroEstado.value = "ENTREGADO AL CLIENTE";
  m.ctx.recordarFiltroOrdenes({ cerrado: true });
  assert.equal(JSON.parse(m.almacen.get(m.clave)).estado, "");
  m.ctx.olvidarFiltroOrdenes();
  assert.equal(m.almacen.size, 0, "Limpiar lo olvida");
  // Otro usuario en el mismo navegador (recepción comparte equipo): otra clave.
  const otro = filtroRecordado({ uid: "u2" });
  otro.ctx.recordarFiltroOrdenes();
  assert.ok(otro.almacen.has("ordenes:filtro-recordado:v1:u2"));
});

test("R3 — al abrir sin parámetros se repone; un enlace manda siempre", () => {
  const m = filtroRecordado({ guardado: { estado: "ASIGNADO", mias: true } });
  assert.equal(m.ctx.aplicarFiltroRecordado(), true);
  assert.equal(m.els.filtroEstado.value, "ASIGNADO");
  assert.equal(m.els.toggleMisOrdenes.checked, true);
  assert.equal(m.els.mobileSoloMias.checked, true);
  assert.equal(m.ctx.chips, 1, "los chips se pintan con lo repuesto");

  for (const search of ["?estado=por_recibir", "?ids=a,b", "?orden=2026111905", "?qc=1", "?entrega=x"]) {
    const l = filtroRecordado({ guardado: { estado: "ASIGNADO", mias: true }, search });
    assert.equal(l.ctx.aplicarFiltroRecordado(), false, search);
    assert.equal(l.els.filtroEstado.value, "");
  }
  // El técnico abre con "Mías" puesta; si la quitó, se repone quitada.
  const t = filtroRecordado({ guardado: { estado: "", mias: false } });
  t.els.toggleMisOrdenes.checked = true;
  assert.equal(t.ctx.aplicarFiltroRecordado(), true);
  assert.equal(t.els.toggleMisOrdenes.checked, false);
  // Un estado que ya no existe, o basura en el almacenamiento, no rompe nada.
  const viejo = filtroRecordado({ guardado: { estado: "EN LIMBO", mias: false } });
  assert.equal(viejo.ctx.aplicarFiltroRecordado(), false);
  assert.equal(viejo.els.filtroEstado.value, "");
  const roto = filtroRecordado();
  roto.almacen.set(roto.clave, "{no es json");
  assert.equal(roto.ctx.aplicarFiltroRecordado(), false);
  // Sin sesión todavía (uid nulo) no lee ni escribe.
  const sinUid = filtroRecordado({ uid: null });
  sinUid.ctx.APP.state.userId = null;
  sinUid.ctx.recordarFiltroOrdenes();
  assert.equal(sinUid.almacen.size, 0);
});

test("R2 / R3 — dónde se engancha: chip, Mías, cajón móvil, Limpiar y la carga inicial", () => {
  const f = leer("js", "pages", "ordenes-filters.js");
  assert.match(f, /_pintarChipCerradas\(next\);\s+\/\/[^\n]*\n\s+recordarFiltroOrdenes\(\{ cerrado: Object\.prototype\.hasOwnProperty\.call\(CHIP_CERRADAS, next\) \}\);/);
  const limpiar = f.slice(f.indexOf("window.limpiarFiltros = function"), f.indexOf("// Cambiar el orden NO toca Firestore"));
  assert.match(limpiar, /if \(_idsCorreo\) \{\s+_idsCorreo = null;\s+document\.getElementById\('avisoDeepLinkCorreo'\)\?\.remove\(\);/,
    "Limpiar suelta el recorte del enlace (?orden= al volver de crear una orden)");
  assert.match(limpiar, /getElementById\("filtroQcPendiente"\);\s+if \(filtroQc\) filtroQc\.checked = false;/, "y la cola de QC");
  assert.match(limpiar, /olvidarFiltroOrdenes\(\);/);
  const i = leer("js", "pages", "ordenes-index.js");
  assert.match(i, /_applyURLToFilters\(\);[\s\S]{0,400}aplicarFiltroRecordado\(\);\s+await cargarOrdenesYEquipos\(\);/,
    "antes de la primera carga: la consulta del técnico depende de Mías");
  assert.match(i, /toggleMisOrdenes\.addEventListener\("change", \(\) => \{\s+if \(typeof recordarFiltroOrdenes === 'function'\) recordarFiltroOrdenes\(\);/);
});

// ─────────────────────────── R4 · ficha lateral de la orden ─────────────────
test("R4 — los botones de la ficha llevan los data-* del ítem del menú", () => {
  const src = leer("js", "pages", "ordenes-ficha.js");
  const ini = src.indexOf("const _YA_PUESTOS");
  const fin = src.indexOf("// Los verbos de la fila, aplanados");
  const ctx = { esc: (s) => String(s).replace(/"/g, "&quot;") };
  vm.createContext(ctx);
  vm.runInContext(src.slice(ini, fin) + "\nthis._datosDe = _datosDe;", ctx);
  const item = (attrs) => ({ attributes: Object.entries(attrs).map(([name, value]) => ({ name, value })) });
  assert.equal(ctx._datosDe(item({ class: "overflow-menu-item", "data-action": "ver-cotizacion", "data-cotizacion-id": "abc123", "data-stop-propagation": "true" })),
    ' data-cotizacion-id="abc123"', "Ver cotización");
  assert.equal(ctx._datosDe(item({ "data-action": "clave-poc", "data-orden-id": "2026111905", "data-cliente-id": 'c"1' })),
    ' data-cliente-id="c&quot;1"', "Clave PoC del cliente; el id va escapado");
  assert.equal(ctx._datosDe(item({ "data-action": "imprimir-orden-doc", "data-orden-id": "x" })), "");
  assert.match(src, /data-orden-id="\$\{esc\(ordenId\)\}"\$\{_datosDe\(b\)\} data-stop-propagation="true"/);
  // La clave PoC sigue escondida para quien no la ve (2026-12-22).
  assert.match(src, /b\.classList\.contains\('solo-clave-poc'\) \? ' solo-clave-poc' : ''/);
  // Los dos manejadores que se quedaban sin su dato.
  const ev = leer("js", "pages", "ordenes-events.js");
  assert.match(ev, /const cotId = el\.dataset\.cotizacionId;\s+if \(!cotId\) return;/);
  assert.match(ev, /const clienteId = el\.dataset\.clienteId;\s+if \(!clienteId \|\| !window\.ClavePoc\) return;/);
});

// ─────────────────────────── R5 · lista de cotizaciones ─────────────────────
function vistaCotizaciones({ search = "", referrer = "", navegacion = "navigate", guardado = null } = {}) {
  const src = leer("js", "pages", "cotizaciones-index.js");
  const ini = src.indexOf("// ── Volver a la lista como se dejó");
  const fin = src.indexOf("// ── Fecha helpers");
  assert.ok(ini > 0 && fin > ini);
  const almacen = new Map();
  if (guardado) almacen.set("cotVistaLista", JSON.stringify(guardado));
  const els = { filtroTexto: { value: "" }, filtroDesde: { value: "" }, filtroHasta: { value: "" }, toggleMias: { checked: false } };
  const ctx = {
    document: {
      referrer, scrollingElement: { scrollTop: 0 }, documentElement: { scrollTop: 0 },
      getElementById: (id) => els[id] || null,
      querySelector: (s) => (/data-sort="(id|cliente|fecha|total)"/.test(s) ? {} : null),
    },
    location: { search, origin: "https://app.test" },
    sessionStorage: { getItem: (k) => (almacen.has(k) ? almacen.get(k) : null), setItem: (k, v) => almacen.set(k, v) },
    performance: { getEntriesByType: () => [{ type: navegacion }] },
    CotState: { ESTADO_ORDEN: ["borrador", "enviada", "aprobada", "rechazada", "descartada", "vencida", "convertida"] },
    URL, JSON, Math, String, Number,
  };
  vm.createContext(ctx);
  const api = vm.runInContext(`(function () {
    let filtroEstado = 'todas', soloMias = false, sortKey = 'fecha', sortDir = 'desc', filtroTipo = 'todas';
    const $ = (id) => document.getElementById(id);
    ${src.slice(ini, fin)}
    return { guardarVista, vistaGuardada, aplicarVista,
      poner: (x) => { if (x.estado) filtroEstado = x.estado; if (x.tipo) filtroTipo = x.tipo; if (x.sortKey) sortKey = x.sortKey; if ('mias' in x) soloMias = x.mias; },
      ver: () => ({ filtroEstado, soloMias, sortKey, sortDir }) };
  })()`, ctx);
  return { api, els, almacen, ctx };
}
const VISTA = { texto: "riba smith", estado: "enviada", mias: true, desde: "2026-11-01", hasta: "", sortKey: "cliente", sortDir: "asc", y: 840 };

test("R5 — al salir se guarda la vista entera", () => {
  const m = vistaCotizaciones();
  m.els.filtroTexto.value = "riba smith";
  m.els.filtroDesde.value = "2026-11-01";
  m.api.poner({ estado: "enviada", sortKey: "cliente", mias: true });
  m.ctx.document.scrollingElement.scrollTop = 840.4;
  m.api.guardarVista();
  assert.deepEqual(JSON.parse(m.almacen.get("cotVistaLista")),
    { texto: "riba smith", estado: "enviada", mias: true, desde: "2026-11-01", hasta: "", sortKey: "cliente", sortDir: "desc", y: 840 });
  assert.match(leer("js", "pages", "cotizaciones-index.js"), /window\.addEventListener\('pagehide', guardarVista\);/);
});

test("R5 — se repone al volver de una cotización o con Atrás; llegando de otro lado, no", () => {
  const de = (referrer, extra = {}) => vistaCotizaciones({ guardado: VISTA, referrer, ...extra }).api.vistaGuardada();
  assert.deepEqual(de("https://app.test/cotizaciones/detalle-cotizacion.html?id=abc"), VISTA, "la miga del detalle");
  assert.ok(de("https://app.test/cotizaciones/editar-cotizacion?id=abc"), "sin .html también");
  assert.ok(de("https://app.test/cotizaciones/imprimir-cotizacion.html?id=abc"), "Volver de la hoja");
  assert.ok(de("https://app.test/index.html", { navegacion: "back_forward" }), "Atrás del navegador");
  assert.equal(de("https://app.test/index.html"), null, "del inicio: la lista de siempre");
  assert.equal(de("https://app.test/clientes/centro.html?id=c1"), null);
  assert.equal(de(""), null);
  assert.equal(de("https://otro.sitio/cotizaciones/detalle-cotizacion.html"), null, "otro origen no cuenta");
  assert.equal(de("https://app.test/cotizaciones/detalle-cotizacion.html", { search: "?estado=activas" }), null, "un enlace con parámetros manda");
  assert.equal(vistaCotizaciones({ referrer: "https://app.test/cotizaciones/detalle-cotizacion.html" }).api.vistaGuardada(), null, "sin nada guardado");
});

test("R5 — aplicar: valida cada dato y respeta el \"solo mías\" forzado del vendedor", () => {
  const m = vistaCotizaciones();
  m.api.aplicarVista(VISTA, { miasForzado: false });
  assert.equal(m.els.filtroTexto.value, "riba smith");
  assert.equal(m.els.filtroDesde.value, "2026-11-01");
  assert.equal(m.els.toggleMias.checked, true);
  assert.deepEqual({ ...m.api.ver() }, { filtroEstado: "enviada", soloMias: true, sortKey: "cliente", sortDir: "asc" });

  const v = vistaCotizaciones();
  v.api.poner({ mias: true });
  v.api.aplicarVista({ ...VISTA, mias: false }, { miasForzado: true });
  assert.equal(v.api.ver().soloMias, true, "el vendedor sigue viendo solo las suyas");

  const raro = vistaCotizaciones();
  raro.api.aplicarVista({ texto: "x", estado: "inventado", desde: "ayer", hasta: "<b>", sortKey: 'id"] ,x', sortDir: "arriba", mias: 1 }, { miasForzado: false });
  assert.deepEqual({ ...raro.api.ver() }, { filtroEstado: "todas", soloMias: true, sortKey: "fecha", sortDir: "desc" }, "lo que no es válido se ignora");
  assert.equal(raro.els.filtroDesde.value, "");
  assert.equal(raro.els.filtroHasta.value, "");

  // Un segmento de facturación no existe en Ventas (misma regla que el clic).
  const ventas = vistaCotizaciones();
  ventas.api.poner({ tipo: "ventas" });
  ventas.api.aplicarVista({ ...VISTA, estado: "por_facturar" }, { miasForzado: false });
  assert.equal(ventas.api.ver().filtroEstado, "todas");
});

// ─────────────────────────────── Centro en un vm ────────────────────────────
function centro({ porId = {}, consultas = {} } = {}) {
  const toasts = [];
  const frenos = [];
  const ctx = {
    window: {}, console, JSON, Date, Math, Number, String, Array, Object, Set, Map, RegExp,
    setTimeout, encodeURIComponent, isNaN, parseFloat, parseInt,
    document: {
      getElementById: (id) => (Object.prototype.hasOwnProperty.call(porId, id) ? porId[id] : null),
      querySelector: (s) => (Object.prototype.hasOwnProperty.call(consultas, s) ? consultas[s] : null),
      querySelectorAll: (s) => (Object.prototype.hasOwnProperty.call(consultas, s) ? consultas[s] : []),
      addEventListener() {}, removeEventListener() {},
    },
    Toast: { show(msg, type = "ok") { toasts.push([msg, type]); } }, Modal: {},
    ROLES: { ADMIN: "administrador", GERENTE: "gerente", VENDEDOR: "vendedor", RECEPCION: "recepcion", INVENTARIO: "inventario" },
    firebase: { auth: () => ({ currentUser: { uid: "u1", email: "x@c.com" } }) },
  };
  ctx.window.IntentoEnvio = { frenar(msgs, opts) { frenos.push({ msgs: [...msgs], opts }); } };
  vm.createContext(ctx);
  vm.runInContext(fuenteCentro(), ctx);
  const C = ctx.window.Centro;
  const marcados = [];
  C._faltaCampo = (el, o) => marcados.push([el, !o || o.foco !== false]);
  return { C, ctx, toasts, frenos, marcados, porId, consultas };
}

// ─────────────────────────────── R6 · reemplazo ─────────────────────────────
function reemplazo(filas) {
  // filas: [{ serial, motivo, modelo }] — todas marcadas.
  const consultas = { "input[data-wsel]:checked": filas.map((_, ix) => ({ dataset: { wsel: String(ix) } })) };
  filas.forEach((f, ix) => {
    f.selMot = { value: f.motivo || "", dispatchEvent() { f.cambios = (f.cambios || 0) + 1; } };
    f.selMod = { value: f.modelo || "" };
    consultas[`select[data-wmot="${ix}"]`] = f.selMot;
    consultas[`select[data-wmod="${ix}"]`] = f.selMod;
  });
  const m = centro({ consultas, porId: { wrMotivoComun: { value: "" }, wrMotivoTodos: { hidden: true } } });
  m.C.equipos = filas.map((f) => ({ id: f.serial, serial: f.serial }));
  m.C._wrExtras = [];
  m.C._modeloDeSelect = (sel) => (sel && sel.value ? { id: sel.value, label: sel.value } : null);
  m.ctx.Event = function Event(t) { this.type = t; };
  return m;
}

test("R6 — un envío dice TODOS los seriales sin motivo y los marca; el foco va al primero", async () => {
  const filas = [{ serial: "B1", motivo: "otro", modelo: "m" }, { serial: "B2", modelo: "m" }, { serial: "B3", modelo: "m" }, { serial: "B4", motivo: "otro" }];
  const m = reemplazo(filas);
  await m.C._crearReemplazo();
  assert.equal(m.toasts.length, 2, "un aviso por lo que falta de cada tipo, no uno por serial");
  assert.match(m.toasts[0][0], /^Falta el motivo de 2 seriales \(B2, B3\)/);
  assert.match(m.toasts[0][0], /Mismo motivo para los marcados/, "y dice cómo resolverlo de una vez");
  assert.match(m.toasts[1][0], /^Elige el modelo de reemplazo del serial B4 /);
  assert.deepEqual(m.marcados, [[filas[1].selMot, true], [filas[2].selMot, false], [filas[3].selMod, false]]);
});

test("R6 — con uno solo el aviso es el de siempre; con muchos no llena la pantalla", async () => {
  const uno = reemplazo([{ serial: "B5100042", modelo: "m" }]);
  await uno.C._crearReemplazo();
  assert.deepEqual(uno.toasts.map((t) => t[0]), ['Elige el motivo del serial B5100042 en la lista "— Motivo —" (el detalle escrito no lo reemplaza)']);
  const muchos = reemplazo(Array.from({ length: 9 }, (_, i) => ({ serial: `S${i + 1}`, modelo: "m" })));
  await muchos.C._crearReemplazo();
  assert.match(muchos.toasts[0][0], /^Falta el motivo de 9 seriales \(S1, S2, S3, S4 y 5 más\)/);
  assert.equal(muchos.marcados.length, 9, "los nueve quedan en rojo");
  const nada = reemplazo([]);
  await nada.C._crearReemplazo();
  assert.deepEqual(nada.toasts.map((t) => t[0]), ["Marca al menos un serial"]);
});

test("R6 — \"Mismo motivo para los marcados\" llena los que no lo tienen y no pisa los elegidos", () => {
  const filas = [{ serial: "B1", motivo: "garantia_fabrica" }, { serial: "B2" }, { serial: "B3" }];
  const m = reemplazo(filas);
  m.C._wrMotivoComunVer();
  assert.equal(m.porId.wrMotivoTodos.hidden, false, "con dos o más marcados aparece");
  m.C._wrMotivoATodos();
  assert.deepEqual(filas.map((f) => f.selMot.value), ["garantia_fabrica", "", ""], "sin motivo común elegido no hace nada");
  m.porId.wrMotivoComun.value = "falla_recurrente";
  m.C._wrMotivoATodos();
  assert.deepEqual(filas.map((f) => f.selMot.value), ["garantia_fabrica", "falla_recurrente", "falla_recurrente"]);
  assert.deepEqual(filas.map((f) => f.cambios || 0), [0, 1, 1], "el cambio se avisa: quita el borde rojo de un envío frenado");
  // El radio que se marca después ya trae el motivo común.
  filas.push({ serial: "B4" });
  const nuevo = { value: "" };
  m.consultas['select[data-wmot="3"]'] = nuevo;
  m.C._wizFila(3, true);
  assert.equal(nuevo.value, "falla_recurrente");
  // Con un solo radio marcado el selector no estorba.
  const solo = reemplazo([{ serial: "B1" }]);
  solo.porId.wrMotivoTodos.hidden = false;
  solo.C._wrMotivoComunVer();
  assert.equal(solo.porId.wrMotivoTodos.hidden, true);
});

test("R6 — el wizard trae el selector, y \"Corregir reemplazo\" también dice todo de una vez", () => {
  const src = fuenteCentro();
  assert.match(src, /<div id="wrMotivoTodos" hidden>[\s\S]{0,400}id="wrMotivoComun"[^>]*onchange="Centro\._wrMotivoATodos\(\)"/);
  assert.match(src, /const \{ sinMotivo, sinModelo \} = this\._wrFaltantes\(seleccion\);/);
  assert.match(src, /faltaMot\.push\(\{ serial: g\.items\[i\]\.serial_saliente, el: selMot \}\);/);
  assert.doesNotMatch(src, /Toast\.show\(`Indica el motivo del serial \$\{it\.serial_saliente\}`/, "el freno serial por serial no vuelve");
});

// ─────────────────────────────── R7 · contrato nuevo ────────────────────────
function contrato({ tipo = "SERV", meses = "18", lineas = [{ modelo: "PD406", cantidad: 2, precio: 15 }], sinModalidad = false,
  origenOk = true, aplica = false, conc = null, sinSeriales = false, casilla = false } = {}) {
  const porId = {
    wcRepValidado: { checked: true }, wcTipo: { value: tipo, focus() { porId.wcTipo.foco = true; } }, wcAccion: { value: "Renovación" },
    wcMeses: { value: meses, focus() {} }, wcLegacy: { checked: false }, wcLegacyRef: { value: "", offsetParent: null },
    wcPlanConc: { id: "wcPlanConc" },
  };
  if (casilla) porId.wcSinSeriales = { closest: () => null, focus() {} };
  const m = centro({ porId });
  const C = m.C;
  C._wcGuardando = false;
  C._wcOpts = {};
  C._wcPlanState = { sinSeriales };
  C._lineasModelo = () => lineas;
  C._lineasSinModalidad = () => sinModalidad;
  C._wcCandidatos = () => [];
  C._wcOrigenIds = () => [];
  C._wcConciliar = () => conc || { ok: true, sinDestino: 0, plan: null, sinLinea: [] };
  C._wcEsSinModelo = (u) => !!u.sinModelo;
  m.senalados = [];
  C._wcSenalarSinDestino = () => { m.senalados.push("sinDestino"); };
  C._wcSenalarDeclarar = () => { m.senalados.push("declarar"); return C._wcMsgDeclarar(); };
  C._wcAlCentro = (el) => { m.senalados.push(el && el.id ? `centro:${el.id}` : "centro"); };
  m.ctx.OrigenContrato = { validar: () => (origenOk ? { ok: true } : { ok: false, mensaje: "Escribe la referencia del contrato en papel (número, año…)." }) };
  m.ctx.TransicionPlan = { aplica: () => aplica, validar: () => ({ ok: true }) };
  m.guardo = false;
  m.ctx.ContratosService = { fechaStrLocal() { m.guardo = true; throw new Error("alto: hasta aquí llega la prueba"); } };
  return m;
}
const guardar = async (m) => { try { await m.C._crearContrato(); } catch { /* la prueba corta al empezar a guardar */ } };

test("R7 — el episodio del 19 de octubre: precio, seriales por decidir y cantidades, en UN envío", async () => {
  const plan = { nivel: "serial", unidades: [] };
  const m = contrato({ lineas: [{ modelo: "PD406", cantidad: 2, precio: 0 }], aplica: true,
    conc: { sinDestino: 15, plan, sinLinea: [], faltaModelo: false, desajuste: true, modalidad: null } });
  await guardar(m);
  assert.equal(m.guardo, false);
  assert.equal(m.frenos.length, 1, "una sola lista");
  assert.deepEqual(m.frenos[0].msgs, [
    "Cada línea necesita su precio mensual",
    "⚠️ Faltan 15 serial(es) por decidir — elige el destino de cada uno (paso 2)",
    "⚠️ Alguna línea trae menos unidades que los seriales que continúan más los reemplazos — usa “Cuadrar cantidades”",
  ]);
  assert.equal(m.frenos[0].opts.para, "guardar el contrato");
  assert.deepEqual(m.senalados, [], "la primera (el precio) no tiene a dónde llevar: no se mueve la pantalla a la tercera");
  assert.equal(m.toasts.length, 0, "los avisos van por IntentoEnvio.frenar, no uno por uno");
});

test("R7 — la pantalla va a lo PRIMERO que falta, y solo a eso", async () => {
  // Solo faltan destinos: como antes, lleva al primer serial y lo dice.
  const a = contrato({ aplica: true, conc: { sinDestino: 3, plan: null, sinLinea: [] } });
  await guardar(a);
  assert.deepEqual(a.frenos[0].msgs, ["⚠️ Faltan 3 serial(es) por decidir — elige el destino de cada uno (paso 2; te llevé al primero)"]);
  assert.deepEqual(a.senalados, ["sinDestino"]);

  // Sin tipo: se pide el tipo y no se opina del origen ni de los seriales.
  const b = contrato({ tipo: "", meses: "0", origenOk: false, aplica: true, conc: { sinDestino: 4, plan: null, sinLinea: [] } });
  await guardar(b);
  assert.deepEqual(b.frenos[0].msgs, ["Elige el tipo de contrato", "Indica la duración en meses"]);
  assert.equal(b.porId.wcTipo.foco, true);

  // Sin plan y sin la casilla: el texto dice lo que hay en pantalla y la señala.
  const c = contrato({ aplica: true, casilla: true });
  await guardar(c);
  assert.match(c.frenos[0].msgs[0], /Confirmo que el cliente no tiene equipos con serial que declarar/);
  assert.deepEqual(c.senalados, ["declarar"]);

  // El caso de los 24 envíos (18 de noviembre): un serial sin línea. Ahora el
  // aviso nombra el botón que lo resuelve y la pantalla va a donde está.
  const d = contrato({ aplica: true, conc: { sinDestino: 0, plan: { nivel: "serial", unidades: [] }, sinLinea: [{ serial: "X1" }], faltaModelo: false, desajuste: false } });
  await guardar(d);
  assert.equal(d.frenos[0].msgs.length, 1);
  assert.match(d.frenos[0].msgs[0], /^⚠️ 1 serial\(es\) sin línea en el contrato — usa “\+ Agregar la línea…” en el aviso del paso 2/);
  assert.deepEqual(d.senalados, ["centro:wcPlanConc"]);
  const e = contrato({ aplica: true, conc: { sinDestino: 0, plan: { nivel: "serial", unidades: [] }, sinLinea: [{ serial: "X1", sinModelo: true }], faltaModelo: false, desajuste: false } });
  await guardar(e);
  assert.match(e.frenos[0].msgs[0], /1 serial\(es\) sin modelo — elige qué modelo es cada uno/);
});

test("R7 — sin nada pendiente guarda; y sin el representante validado no llega ni a revisar", async () => {
  const ok = contrato({ aplica: true, sinSeriales: true });
  await guardar(ok);
  assert.equal(ok.frenos.length, 0);
  assert.equal(ok.guardo, true, "pasó todas las comprobaciones y empezó a guardar");

  const rep = contrato({ tipo: "" });
  rep.porId.wcRepValidado.checked = false;
  await guardar(rep);
  assert.equal(rep.frenos.length, 0);
  assert.match(rep.toasts[0][0], /Valida el representante legal/);
});

test("R7 — IntentoEnvio.frenar: la lista entera al aviso fijo y al registro, un solo toast", async () => {
  const nodo = (cls = "") => {
    const n = {
      className: cls, children: [], parentNode: null, style: {}, innerHTML: "", attrs: {},
      classList: { contains: (c) => n.className.split(/\s+/).includes(c) },
      setAttribute(k, v) { n.attrs[k] = v; },
      remove() { const p = n.parentNode; if (p) { p.children.splice(p.children.indexOf(n), 1); n.parentNode = null; } },
      insertBefore(nuevo, ref) { nuevo.parentNode = n; n.children.splice(n.children.indexOf(ref), 0, nuevo); },
      appendChild(h) { h.parentNode = n; n.children.push(h); return h; },
      get previousElementSibling() { const p = n.parentNode; if (!p) return null; const i = p.children.indexOf(n); return i > 0 ? p.children[i - 1] : null; },
      closest(sel) { const c = sel.replace(/^\./, ""); let x = n; while (x) { if (x.classList.contains(c)) return x; x = x.parentNode; } return null; },
      scrollIntoView() {},
    };
    return n;
  };
  const modal = nodo("modal");
  modal.appendChild(nodo("modal-body"));
  const pie = modal.appendChild(nodo("modal-footer"));
  const btn = pie.appendChild(nodo("btn"));
  const escritos = [];
  const toasts = [];
  const ctx = {
    console: { error() {}, warn() {}, log() {} },
    location: { pathname: "/clientes/centro.html" },
    document: { createElement: () => nodo(), querySelectorAll: () => [pie], querySelector: () => null },
    Toast: { show(msg, type = "ok") { toasts.push([msg, type]); } },
    firebase: {
      auth: () => ({ currentUser: { uid: "u1", email: "v@x" } }),
      firestore: Object.assign(() => ({ collection: (c) => ({ add: async (d) => { escritos.push([c, d]); } }) }),
        { FieldValue: { serverTimestamp: () => "TS" } }),
    },
    setTimeout, Promise, Error, String, Array, Object, Set,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(leer("js", "ui", "intento.js"), ctx);
  const I = ctx.IntentoEnvio;
  const INFO = { accion: "crearContrato", etiqueta: "Contrato nuevo", btn, contexto: () => ({ cliente_id: "c1", cliente_nombre: "ACME" }) };
  const seis = ["uno", "dos", "tres", "cuatro", "cinco", "seis"];

  await I.vigilar(INFO, async () => { I.frenar(seis, { para: "guardar el contrato" }); });
  await espera(0);
  assert.deepEqual(toasts, [["Faltan 6 cosas para guardar el contrato: están en la lista de abajo, encima del botón", "warn"]]);
  const aviso = pie.previousElementSibling;
  assert.ok(aviso && aviso.classList.contains("intento-aviso"));
  for (const t of seis) assert.match(aviso.innerHTML, new RegExp(`<li>${t}</li>`), "el aviso fijo trae los seis");
  assert.equal(escritos.length, 1);
  assert.deepEqual([...escritos[0][1].mensajes], seis.slice(0, 5), "el registro guarda hasta cinco (lo que aceptan las reglas)");
  assert.equal(escritos[0][1].resultado, "frenado");

  // Con un solo motivo el toast ES el motivo, como siempre.
  toasts.length = 0;
  await I.vigilar(INFO, async () => { I.frenar(["Cada línea necesita su precio mensual"]); });
  assert.deepEqual(toasts, [["Cada línea necesita su precio mensual", "warn"]]);
  // Fuera de una vigilancia (wizard sin aviso fijo) cae en los toasts de siempre.
  toasts.length = 0;
  I.frenar(["a", "b"]);
  assert.deepEqual(toasts, [["a", "warn"], ["b", "warn"]]);
  // Lo vacío no cuenta, y un envío que termina bien después no arrastra nada.
  toasts.length = 0; escritos.length = 0;
  await I.vigilar(INFO, async () => { I.frenar(["", null]); ctx.Toast.show("Contrato creado", "ok"); });
  assert.equal(escritos.length, 0);
  assert.equal(pie.previousElementSibling && pie.previousElementSibling.classList.contains("intento-aviso"), false);
  // Las reglas siguen aceptando hasta cinco mensajes.
  const rules = fs.readFileSync(path.join(PUBLIC, "..", "firestore.rules"), "utf8");
  assert.match(rules, /request\.resource\.data\.mensajes\.size\(\) <= 5/);
});

// ─────────────────────── R9 · qué se corrige al editar una orden ────────────
test("R9 — al guardar la cabecera se cuenta QUÉ campo cambió, nunca su valor", () => {
  const src = leer("js", "pages", "editar-orden.js");
  const ini = src.indexOf("function camposCambiados(antes, despues) {");
  const fin = src.indexOf("// Guardado (formato único)");
  assert.ok(ini > 0 && fin > ini);
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(src.slice(ini, fin) + "\nthis.camposCambiados = camposCambiados;", ctx);
  const f = (a, d) => [...ctx.camposCambiados(a, d)];
  const base = { tipo_de_servicio: "PROGRAMACIÓN", vendedor_asignado: "v1", tecnico_asignado: "", estado_reparacion: "POR ASIGNAR", observaciones: "GR20261013-02 (reemplazo)",
    contrato: { aplica: true, contrato_doc_id: "c1", contrato_id: "ALQ-1", motivo_no_aplica: null } };
  assert.deepEqual(f(base, { ...base }), ["sin-cambios"]);
  assert.deepEqual(f(base, { ...base, observaciones: " GR20261013-02 (reemplazo) " }), ["sin-cambios"], "los espacios no son un cambio");
  assert.deepEqual(f(base, { ...base, observaciones: "GR20261013-02 (reemplazo): reemplaza al radio X" }), ["observaciones"]);
  assert.deepEqual(f(base, { ...base, tipo_de_servicio: "REPARACIÓN", vendedor_asignado: "v2", contrato: { _borrar: true } }), ["tipo", "vendedor", "contrato"], "el borrado del contrato cuenta");
  assert.deepEqual(f(base, { ...base, contrato: { aplica: false, contrato_doc_id: null, motivo_no_aplica: "Contrato de papel" } }), ["contrato"]);
  const na = { ...base, contrato: { aplica: false, contrato_doc_id: null, motivo_no_aplica: "Contrato de papel" } };
  assert.deepEqual(f(na, { ...na, contrato: { ...na.contrato, motivo_no_aplica: "Contrato de papel ALQ002585" } }), ["contrato-motivo"]);
  assert.deepEqual(f({ ...base, estado_reparacion: undefined }, base), ["sin-cambios"], "sin estado es POR ASIGNAR");
  assert.deepEqual(f(null, base).includes("tipo"), true, "sin datos de antes no revienta");
  for (const c of ["tipo", "vendedor", "tecnico", "estado", "observaciones", "contrato", "contrato-motivo", "sin-cambios"]) {
    assert.match(`ordenes.editar:${c}`, /^[a-z0-9._:#/-]{1,60}$/);
  }
  assert.match(src, /await OrdenesService\.mergeOrder\(ordenId, data\);\s+try \{ camposCambiados\(datosActuales, data\)\.forEach\(c => window\.Uso\?\.accion\(`ordenes\.editar:\$\{c\}`\)\); \}/,
    "después de guardar, y sin poder frenar el guardado");
});

// ─────────────────────── R10 · el QC «devuelve para corregir» ───────────────
test("R10 — en pantalla y en el correo el QC devuelve para corregir; los datos siguen igual", () => {
  const qc = leer("js", "pages", "ordenes-qc.js");
  assert.match(qc, /id="qcRechazarBtn"><i data-lucide="undo-2"><\/i> Devolver para corregir<\/button>/);
  assert.match(qc, /subject: `Orden \$\{ordenId\} devuelta para corregir — control de calidad`/, "el correo al técnico");
  assert.match(qc, /<strong>devolvió para corregir<\/strong> la orden/);
  assert.match(qc, /¿Devolver la orden \$\{ordenId\} para corregir\?/);
  // Nada visible dice «rechaz…»: se quitan comentarios y los nombres internos.
  const visible = qc.split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n")
    .replace(/\/\/[^\n]*/g, "")
    .replace(/MOTIVOS_RECHAZO|qcRechazarBtn|btnRechazar|_notificarRechazo|rechazoPrevio|saveQcRechazado|'rechazado'|qc-orden:rechazo|\[OrdenesQC\] rechazar|correo de rechazo no enviado/g, "");
  assert.doesNotMatch(visible, /rechaz/i);
  const fila = leer("js", "pages", "ordenes-render.js");
  assert.match(fila, /const etiqueta = n \? `Corregir \$\{n\}` : 'Devuelta por QC';/);
  const tabla = leer("ordenes", "progreso-tecnicos.html");
  assert.match(tabla, /<th>Devueltas para corregir<\/th>\s+<th>% devueltas<\/th>/);
  const diario = fs.readFileSync(path.join(PUBLIC, "..", "functions", "src", "triggers", "scheduled", "recordatorioOperativo.js"), "utf8");
  assert.match(diario, /o\.qc\?\.resultado === "rechazado" \? "Devuelta, por revisar de nuevo" : "Sin revisar"/, "el correo diario del taller");
  // Lo guardado no cambia: reglas, métricas e historial siguen leyendo 'rechazado'.
  const svc = leer("js", "services", "ordenesService.js");
  assert.match(svc, /resultado: 'rechazado',/);
  assert.match(svc, /action: 'QC_RECHAZADO',/);
  assert.match(fila, /if \(od\?\.qc\?\.resultado !== 'rechazado'\) return '';/);
});

// ─────────────────────────────── R8 · barra del Centro ──────────────────────
test("R8 — la barra lleva Temporal en el cuarto puesto; Demo sigue en Más acciones", () => {
  const barra = leer("js", "pages", "centro-ficha-bloques.js");
  const verbos = barra.slice(barra.indexOf("const verbos = ["), barra.indexOf("cont.innerHTML = `<span class=\"lbl\">Acciones</span>"));
  const ids = [...verbos.matchAll(/\bid: '([a-z]+)'/g)].map((x) => x[1]);
  assert.deepEqual(ids, ["cotizar", "agregar", "reemplazar", "temporal", "mas"], "el quinto ([cuenta]) lo arma _verboCuenta");
  assert.match(verbos, /id: 'temporal'[^\n]*onclick: 'Centro\.wizContrato\(\{temporal:true\}\)'/, "el mismo wizard que abría el menú");
  const menu = leer("js", "pages", "centro-menu-gestion.js");
  assert.match(menu, /label: 'Demo'[^\n]*onclick: 'Centro\.wizDemo\(\)'/);
  assert.match(menu, /label: 'Contrato temporal'[^\n]*\n\s+onclick: 'Centro\.wizContrato\(\{temporal:true\}\)'/, "y Temporal no se quita del menú");
});

// Sondas automáticas de uso (2026-12-09, auditoría de sondas: Cotizaciones,
// la Base PoC, Almacén, Contratos, Facturación, Pagos, Caja y Compras no
// dejaban rastro de qué se pulsa). js/core/uso-auto.js nombra cada control con
// lo que ya está en el código y firebase-init lo suma en uso_diario.acciones
// como "clic.<pantalla>.<nombre>". Aquí se prueba el nombre que sale de cada
// forma de botón que usa el app, que NUNCA pasa un id de documento, un serial
// o un texto, y que cada pieza sigue enganchada.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const PUB = path.join(__dirname, "..", "..", "public");
const lee = (...p) => fs.readFileSync(path.join(PUB, ...p), "utf8");
const U = require("../../public/js/core/uso-auto.js");

// Un elemento mínimo: lo que nombreDe lee de un nodo del DOM.
const el = (attrs = {}) => ({
  id: attrs.id || "",
  type: attrs.type || "",
  attributes: Object.entries(attrs).map(([name, value]) => ({ name, value: String(value) })),
  getAttribute(n) { return Object.prototype.hasOwnProperty.call(attrs, n) ? String(attrs[n]) : null; },
});

test("A1 — cada forma de botón del app sale con su nombre", () => {
  const casos = [
    // [atributos, nombre esperado, de dónde sale el ejemplo]
    [{ "data-action": "aprobar", class: "btn" }, "aprobar", "cotizaciones-index"],
    [{ "data-act": "paso", "data-id": "kJ8sL2pQ9xYz", "data-paso": "qbo" }, "paso.paso:qbo", "facturacion-bandeja"],
    [{ "data-act": "pop-cancel" }, "pop-cancel", "facturacion-bandeja"],
    [{ id: "btnImprimir", onclick: "PocList.irAImpresion()" }, "PocList.irAImpresion", "POC/index"],
    [{ "data-tab": "en_bodega", onclick: "EquiposPool.setTab('en_bodega')" }, "EquiposPool.setTab:en_bodega", "almacen"],
    [{ "data-tab": "blkResumen", onclick: "Centro.mostrarTab('blkResumen')" }, "Centro.mostrarTab:blkResumen", "centro"],
    [{ onclick: "PocList.filtrarDuplicados('unit_id')" }, "PocList.filtrarDuplicados:unit_id", "POC/index"],
    [{ onclick: "window.print()" }, "window.print", "imprimir-orden"],
    [{ id: "btnNuevaCot", href: "nueva-cotizacion.html" }, "btnNuevaCot", "cotizaciones/index"],
    [{ id: "spFacMas" }, "spFacMas", "pagos"],
    [{ "data-as": "imprimir", title: "Lista por serial" }, "as:imprimir", "almacen-asignar"],
    [{ "data-sp-lote": "limpiar" }, "sp-lote:limpiar", "pagos"],
    [{ "data-sp-config": "" }, "sp-config", "pagos"],
    [{ "data-estado": "pendiente_aprobacion" }, "estado:pendiente_aprobacion", "contratos/index"],
    [{ "data-oc-rec": "3", "data-que": "constancia" }, "oc-rec.que:constancia", "compras"],
    [{ "data-sonda": "cot.enviar", id: "btnX", onclick: "f()" }, "cot.enviar", "nombre puesto a propósito"],
    [{ "data-verbo": "cotizar" }, "cotizar", "barra del Centro"],
  ];
  for (const [attrs, esperado, origen] of casos) assert.equal(U.nombreDe(el(attrs)), esperado, origen);
});

test("A2 — un id de documento, un serial o un número de orden no pasan al nombre", () => {
  const ID = "kJ8sL2pQ9xYzAb3De5Fg"; // forma de un id de Firestore
  assert.equal(U.nombreDe(el({ "data-sp-abrir": ID })), "sp-abrir", "queda el atributo, no el id");
  assert.equal(U.nombreDe(el({ onclick: `event.preventDefault(); Centro.abrir('${ID}')` })), "Centro.abrir");
  assert.equal(U.nombreDe(el({ onclick: `ContratosLista.ver('${ID}')` })), "ContratosLista.ver");
  assert.equal(U.nombreDe(el({ id: `pgS-${ID}` })), "pgS", "del id con sufijo queda el prefijo");
  assert.equal(U.nombreDe(el({ id: "btnGuardarAccesorios_2026111905" })), "btnGuardarAccesorios");
  assert.equal(U.nombreDe(el({ id: ID })), null);
  assert.equal(U.nombreDe(el({ "data-venta": "PL-0001" })), "venta");
  assert.equal(U.nombreDe(el({ "data-ficha": "514TVK1234" })), "ficha");
  assert.equal(U.nombreDe(el({ "data-id": ID, "data-orden-id": "2026111905" })), null, "data-id y data-*-id no nombran nada");
  assert.equal(U.nombreDe(el({ "data-action": "Juan Pérez" })), "action", "un texto no es una acción: queda el atributo");
  assert.equal(U.nombreDe(el({ "data-cliente": "ACME S.A." })), "cliente");
  assert.equal(U.nombreDe(el({ class: "btn btn-primary", title: "Guardar" })), null, "sin nombre en el código no se cuenta");
  // Ningún nombre posible trae algo fuera del alfabeto del contador.
  for (const a of [{ onclick: "x.y('a b')" }, { onclick: "if (ok) Centro.guardar()" }, { "data-sonda": "con espacio" }, { id: "ñandú" }]) {
    const n = U.nombreDe(el(a));
    assert.ok(n === null || /^[A-Za-z0-9._:#/-]{1,60}$/.test(n), `nombre inválido: ${n}`);
  }
  assert.equal(U.nombreDe(el({ onclick: "if (ok) Centro.guardar()" })), "Centro.guardar", "if no es una función");
});

test("A3 — palabra, id estable y buscador", () => {
  assert.ok(U.palabra("imprimir") && U.palabra("en_bodega") && U.palabra("blkDocumentos") && U.palabra("pendiente_aprobacion"));
  assert.ok(!U.palabra("") && !U.palabra("a b") && !U.palabra("abc123") && !U.palabra("AbCdEfGhIjKlMnOpQrSt"));
  assert.ok(U.estable("btnCopiarSeriales") && U.estable("filtroTexto") && U.estable("paso2") && U.estable("btnExportarCsv"));
  assert.ok(!U.estable("x") && !U.estable("orden-2026111905") && !U.estable("kJ8sL2pQ9xYzAb3De5Fg"));
  assert.ok(U.esBuscador(el({ id: "filtroTexto", type: "text" })) && U.esBuscador(el({ id: "q", type: "" })));
  assert.ok(U.esBuscador(el({ id: "x1", type: "search" })) && U.esBuscador(el({ id: "campo", type: "text", placeholder: "Buscar cliente…" })));
  assert.ok(!U.esBuscador(el({ id: "nombre", type: "text" })) && !U.esBuscador(el({ id: "filtroFecha", type: "date" })));
});

test("A4 — clase y partir separan lo que hay en uso_diario.acciones", () => {
  assert.equal(U.clase("clic.cotizaciones/detalle-cotizacion.btnEnviar"), "clic");
  assert.equal(U.clase("error.ordenes/index.permission-denied"), "error");
  assert.equal(U.clase("movil.almacen/index#existencias"), "movil");
  assert.equal(U.clase("hora.09"), "hora");
  for (const s of ["clientes.lista.delta-ok", "clientes.lista.conteo-no-cuadra", "poc.vivas.delta-ok", "poc.cerradas.sin-cache",
    "almacen.pool-completo.tab-todos", "almacen.resumen-vacio.reintento-ok"]) assert.equal(U.clase(s), "salud", s);
  for (const s of ["ordenes.imprimir-orden-doc", "centro.mas", "menu.nueva-cotizacion:off", "home.modulo.poc", "poc.clave", "poc.imprimir-lote",
    "plataforma.bandeja.procesar:ok", "clave-poc.copiar", "no_devueltos.cotizar"]) assert.equal(U.clase(s), "accion", s);
  assert.deepEqual(U.partir("clic.cotizaciones/detalle-cotizacion.PocList.irAImpresion"), { pagina: "cotizaciones/detalle-cotizacion", nombre: "PocList.irAImpresion" });
  assert.deepEqual(U.partir("error.index.js"), { pagina: "index", nombre: "js" });
});

// Un DOM de mentira con lo justo: addEventListener y un despacho a mano.
function domFalso() {
  const oyentes = {};
  return {
    addEventListener(tipo, fn) { (oyentes[tipo] = oyentes[tipo] || []).push(fn); },
    emitir(tipo, ev) { (oyentes[tipo] || []).forEach((fn) => fn(ev)); },
  };
}
const nodo = (attrs, { tag = "button", apagado = false } = {}) => {
  const n = el(attrs);
  n.closest = (sel) => (sel === "[data-sonda-off]" ? (apagado ? {} : null) : n);
  n.matches = (sel) => sel.split(",").some((s) => {
    const m = /^([a-z]+)(?:\[type="([a-z]+)"\])?$/.exec(s.trim());
    return !!m && m[1] === tag && (!m[2] || m[2] === attrs.type);
  });
  return n;
};

test("A5 — instalar cuenta clics, listas, casillas, buscadores y errores, con tope", () => {
  const doc = domFalso();
  const win = domFalso();
  const vistos = [];
  const h = U.instalar({ sumar: (s) => vistos.push(s), pagina: "cotizaciones/index", document: doc, window: win });
  assert.ok(h, "se instaló");

  doc.emitir("click", { target: nodo({ "data-action": "imprimir" }) });
  doc.emitir("click", { target: nodo({ class: "btn" }) });                                   // sin nombre
  doc.emitir("click", { target: nodo({ "data-action": "detalle" }, { apagado: true }) });     // data-sonda-off
  doc.emitir("change", { target: nodo({ id: "selEjecutivo" }, { tag: "select" }) });
  doc.emitir("change", { target: nodo({ id: "chkArchivadas", type: "checkbox" }, { tag: "input" }) });
  doc.emitir("change", { target: nodo({ id: "monto", type: "text" }, { tag: "input" }) });   // un campo cualquiera
  const buscador = nodo({ id: "filtroTexto", type: "text" }, { tag: "input" });
  doc.emitir("input", { target: buscador });
  doc.emitir("input", { target: buscador });                                                 // la segunda tecla no suma
  doc.emitir("input", { target: nodo({ id: "nombreCliente", type: "text" }, { tag: "input" }) });
  assert.deepEqual(vistos, [
    "clic.cotizaciones/index.imprimir",
    "clic.cotizaciones/index.sel:selEjecutivo",
    "clic.cotizaciones/index.chk:chkArchivadas",
    "clic.cotizaciones/index.busca:filtroTexto",
  ]);

  vistos.length = 0;
  win.emitir("error", { filename: "https://app.cecomunica.net/assets/x.js", message: "boom" });
  win.emitir("error", { filename: "chrome-extension://abc/content.js" });                    // de una extensión
  win.emitir("error", { filename: "" });                                                     // recurso o script ajeno
  win.emitir("unhandledrejection", { reason: { code: "permission-denied" } });
  win.emitir("unhandledrejection", { reason: new Error("x") });
  win.emitir("unhandledrejection", { reason: { code: "functions/internal" } });              // ya van 3
  assert.deepEqual(vistos, [
    "error.cotizaciones/index.js",
    "error.cotizaciones/index.permission-denied",
    "error.cotizaciones/index.promesa",
  ]);

  vistos.length = 0;
  for (let i = 0; i < U.TOPE_POR_CARGA + 50; i++) doc.emitir("click", { target: nodo({ "data-action": "imprimir" }) });
  assert.equal(vistos.length, U.TOPE_POR_CARGA - 4, "una carga no pasa del tope aunque el clic se repita");
});

test("A6 — nada de esto puede romper una pantalla", () => {
  const doc = domFalso();
  U.instalar({ sumar: () => { throw new Error("sin red"); }, pagina: "index", document: doc, window: domFalso() });
  assert.doesNotThrow(() => doc.emitir("click", { target: nodo({ "data-action": "x" }) }));
  assert.doesNotThrow(() => doc.emitir("click", { target: null }));
  assert.doesNotThrow(() => doc.emitir("click", { target: { closest() { throw new Error("nodo raro"); } } }));
  assert.equal(U.instalar({ pagina: "index", document: doc }), null, "sin contador no se instala");
  assert.equal(U.nombreDe(null), null);
});

test("A7 — firebase-init lo instala y admin/uso lo separa", () => {
  const init = lee("js", "firebase-init.js");
  assert.match(init, /import "\.\/core\/uso-auto\.js";/, "el módulo viaja en el mismo paquete que firebase-init");
  assert.match(init, /window\.UsoAuto\?\.instalar\(\{ sumar, pagina \}\)/);
  assert.match(init, /if \(pagina !== "login"\)/, "login no cuenta, como las vistas");
  assert.match(init, /acciones: \{ \[nombre\]: inc \},\s+usuarios_acciones: \{ \[u\.uid\]: \{ \[nombre\]: inc \} \},/,
    "misma forma que Uso.accion: las reglas de uso_diario no cambian");
  assert.match(init, /\[`hora\.\$\{hh\}`\]: inc/, "la hora va en la escritura de la vista");
  assert.match(init, /doc\.acciones\[`movil\.\$\{slug\}`\] = inc;/);
  // Las reglas siguen aceptando solo estos campos: nada de lo nuevo abre otro.
  const rules = fs.readFileSync(path.join(PUB, "..", "firestore.rules"), "utf8");
  assert.match(rules, /hasOnly\(\['fecha', 'paginas', 'usuarios',\s+'acciones', 'usuarios_acciones', 'dispositivos', 'origenes'\]\)/);
  const pagina = lee("js", "pages", "admin-uso.js");
  assert.match(pagina, /UsoAuto\.clase\(slug\)/);
  const html = lee("admin", "uso.html");
  for (const id of ["usoAcciones", "usoClics", "selPantallaClics", "usoErrores", "usoMovil", "usoSalud", "usoHoras", "usoHorasVacio"]) {
    assert.ok(html.includes(`id="${id}"`), `admin/uso.html tiene #${id}`);
    assert.ok(pagina.includes(`$('${id}')`), `admin-uso.js usa #${id}`);
  }
  assert.match(fs.readFileSync(path.join(PUB, "..", "tools", "uso", "leer-uso-diario.js"), "utf8"), /require\('\.\.\/\.\.\/public\/js\/core\/uso-auto\.js'\)/);
});

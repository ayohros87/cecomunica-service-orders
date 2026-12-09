// Entrega con la firma del CONTRATO pendiente (2026-11-11).
//
// Pedido de Brenda — SERVICIOS DE INSPECCIÓN Y ASISTENCIA VEHICULAR, 2-nov: el
// cliente llegó a retirar sus radios con el contrato sin firmar y el candado
// de la entrega (2026-09-03, Zuleika) no dejaba abrir la firma digital de
// recibido. Quedó una nota en papel con una firma ilegible.
//
// Ahora recepción puede entregar dejando la firma digital de quien recibe. Eso
// NO firma ni activa el contrato: lo marca (`entrega_sin_firma`), lo deja a la
// vista como "Entregado · firma pendiente" y le manda al vendedor un
// recordatorio DIARIO hasta que el contrato firmado esté en la plataforma. El
// candado del ANEXO de un aumento no se toca.
//
// Las rules se prueban contra el emulador en
// functions/test-emulator/rules-entrega-firma-pendiente.js.
//
// Corre con `npm test` (node --test). Sin navegador ni red.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const RAIZ = path.join(__dirname, "..", "..");
const leer = (...p) => fs.readFileSync(path.join(RAIZ, ...p), "utf8");
const { fuenteCentro } = require("./_helpers/centro");
const back = require("../src/domain/contratoFirma");

function front() {
  const ctx = { window: {}, Date, Math, Number, String };
  vm.createContext(ctx);
  vm.runInContext(leer("public", "js", "domain", "contratoFirma.js"), ctx);
  return ctx.window.ContratoFirma;
}

function montarCentro() {
  const ctx = {
    window: {}, console, JSON, Date, Math, Number, String, Array, Object, Set, Map, RegExp,
    setTimeout, encodeURIComponent, isNaN, parseFloat, parseInt,
    document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
      addEventListener() {}, removeEventListener() {} },
    Toast: { show() {} }, Modal: {},
    ROLES: { ADMIN: "administrador", GERENTE: "gerente", VENDEDOR: "vendedor", RECEPCION: "recepcion", INVENTARIO: "inventario" },
    firebase: { auth: () => ({ currentUser: { uid: "adm", email: "x@c.com" } }) },
  };
  vm.createContext(ctx);
  for (const f of [["core", "formatting.js"], ["domain", "totales.js"], ["domain", "contratoTarifario.js"],
    ["domain", "contratoAnulacion.js"], ["domain", "contratoCierre.js"], ["domain", "contratoEdicion.js"],
    ["domain", "contratoFirma.js"], ["services", "gestionesService.js"]]) {
    vm.runInContext(leer("public", "js", ...f), ctx);
  }
  Object.assign(ctx, { FMT: ctx.window.FMT, ContractTotals: ctx.window.ContractTotals,
    ContratoTarifario: ctx.window.ContratoTarifario, ContratoAnulacion: ctx.window.ContratoAnulacion,
    ContratoCierre: ctx.window.ContratoCierre, ContratoEdicion: ctx.window.ContratoEdicion,
    ContratoFirma: ctx.window.ContratoFirma, GestionesService: ctx.window.GestionesService });
  vm.runInContext(fuenteCentro(), ctx);
  const C = ctx.window.Centro;
  C.rol = "administrador"; C.uid = "adm";
  C.cliente = { id: "cli1", nombre: "SIAV" };
  C.contratos = []; C.equipos = []; C.gestiones = [];
  return C;
}

const ENTREGA = new Date("2026-11-02T15:30:00-05:00");
const MARCA = { orden_id: "2026110207", fecha_entrega: ENTREGA, via: "recepcion", por_email: "recepcion@c.com" };
const SERV = { id: "c1", contrato_id: "SERV20261030-02", codigo_tipo: "SERV", tipo_contrato: "Servicio",
  estado: "aprobado", accion: "Nuevo", seriales_estado: "asignados", fecha_creacion: new Date(),
  equipos: [{ cantidad: 4, precio: 22 }] };
const ENTREGADO = { ...SERV, entrega_confirmada: true, entrega_sin_firma: MARCA };

test("P1 · el estado se DERIVA: se enciende con la marca y se apaga solo al firmarse", () => {
  const F = front();
  for (const es of [F.entregadoSinFirma.bind(F), back.entregadoSinFirma]) {
    assert.equal(es(ENTREGADO), true, "entregado, aprobado y sin firmar");
    assert.equal(es({ ...ENTREGADO, firmado: true }), false, "ya subieron el firmado");
    assert.equal(es({ ...ENTREGADO, estado: "activo", firmado: true }), false, "activo");
    assert.equal(es({ ...ENTREGADO, estado: "anulado" }), false, "anulado: ya no hay nada que firmar");
    assert.equal(es({ ...ENTREGADO, deleted: true }), false, "borrado");
    // Lo entregado ANTES de esta marca es histórico: no se persigue.
    assert.equal(es({ ...SERV, entrega_confirmada: true }), false, "sin marca no cuenta");
    assert.equal(es(SERV), false, "sin entregar");
    // Un reemplazo o un demo no llevan firma: nunca "esperan" una.
    assert.equal(es({ ...ENTREGADO, codigo_tipo: "REEMP" }), false);
    assert.equal(es({ ...ENTREGADO, codigo_tipo: "DEMO" }), false);
    assert.equal(es(null), false);
  }
});

test("P2 · los días son de CALENDARIO en Panamá, iguales en la pantalla y en el correo", () => {
  const F = front();
  for (const dias of [F.diasEntregadoSinFirma.bind(F), back.diasEntregadoSinFirma]) {
    // El cron corre a las 07:15: entregado ayer a las 3:30 pm es "hace 1 día".
    assert.equal(dias(ENTREGADO, new Date("2026-11-03T07:15:00-05:00")), 1);
    assert.equal(dias(ENTREGADO, new Date("2026-11-02T17:00:00-05:00")), 0);
    assert.equal(dias(ENTREGADO, new Date("2026-11-11T07:15:00-05:00")), 9);
    assert.equal(dias({ ...SERV, entrega_sin_firma: {} }, new Date()), null, "sin fecha no inventa");
    // Timestamp de Firestore.
    const ts = { toDate: () => ENTREGA };
    assert.equal(dias({ ...ENTREGADO, entrega_sin_firma: { fecha_entrega: ts } }, new Date("2026-11-04T08:00:00-05:00")), 2);
  }
});

test("P3 · la hoja del candado ofrece la entrega a recepción y al vendedor, y la marca viaja en el write", () => {
  const flujo = leer("public", "js", "pages", "ordenes-flujo.js");
  const i = flujo.indexOf("function abrirModalFirmaPendiente");
  const hoja = flujo.slice(i, flujo.indexOf("function abrirModalContratoMuerto"));
  assert.match(hoja, /puedePendiente \? \[\{ action: 'pendiente', label: 'Entregar con la firma del contrato pendiente' \}\]/);
  // Recepción y el vendedor (2026-12-09, Brenda); la marca dice quién fue.
  assert.match(hoja, /const puedePendiente = esRecepcion \|\| esVendedor;/);
  assert.match(hoja, /contratoSinFirma: \{ \.\.\.marca, via: esVendedor \? 'vendedor' : 'recepcion' \}/);
  // El override de admin ya no pasa sin rastro.
  assert.match(hoja, /contratoSinFirma: \{ \.\.\.marca, via: 'admin' \}/);
  // Un contrato anulado o vencido no entra a esta hoja: no hay nada que firmar.
  assert.ok(hoja.indexOf("abrirModalContratoMuerto(orden, contrato") < hoja.indexOf("'pendiente'"));
  // El write de la entrega lleva la marca con el contrato al que aplica.
  assert.match(flujo, /firestoreData\.entrega_contrato_sin_firma = \{\s*contrato_doc_id: _contratoSinFirma\.contrato_doc_id/);
  // …y por la puerta de recepción la firma de quien recibe es digital.
  assert.match(flujo, /if \(noRecibido && _contratoSinFirma\.via !== 'admin'\)/);
  assert.match(flujo, /_contratoSinFirma\.via !== 'admin'\) \{\s*document\.getElementById\('modalEntrega'\)\?\.querySelector\('\.modal-entrega__alert'\)\?\.classList\.add\('hidden'\)/);
  // La marca no sobrevive al modal (es compartido entre órdenes).
  const cerrar = flujo.slice(flujo.indexOf("window.cerrarModalEntrega"), flujo.indexOf("window.abrirModalRecepcion"));
  assert.match(cerrar, /_contratoSinFirma = null;/);
  assert.match(leer("public", "ordenes", "index.html"), /id="entregaAvisoContratoSinFirma" class="hidden"/);
});

test("P4 · el candado del ANEXO de un aumento no se tocó", () => {
  const flujo = leer("public", "js", "pages", "ordenes-flujo.js");
  const anexo = flujo.slice(flujo.indexOf("function abrirModalFirmaAnexoPendiente"), flujo.indexOf("async function contratoSinFacturaParaEntrega"));
  assert.ok(!/contratoSinFirma|'pendiente'/.test(anexo), "la hoja del anexo no ofrece la excepción");
  const rules = leer("firestore.rules");
  const fn = rules.slice(rules.indexOf("function anexoFirmadoParaEntregar()"), rules.indexOf("function facturaVentaParaEntregar()"));
  assert.ok(!/entrega_contrato_sin_firma/.test(fn), "rules: el anexo sigue exigiendo cierre.firma");
});

test("P5 · rules: recepción o vendedor, solo al ENTREGAR y solo para ESE contrato", () => {
  const rules = leer("firestore.rules");
  const fn = rules.slice(rules.indexOf("function contratoFirmadoParaEntregar()"), rules.indexOf("function anexoFirmadoParaEntregar()"));
  assert.match(fn, /userRole\(\) in \["recepcion", "vendedor"\]/);
  assert.match(fn, /request\.resource\.data\.get\("estado_reparacion", ""\) == "ENTREGADO AL CLIENTE"/);
  assert.match(fn, /request\.resource\.data\.get\("entrega_contrato_sin_firma", \{\}\)\.get\("contrato_doc_id", ""\) == cid/);
  // Va de última: la entrega normal corta antes (presupuesto de 1000 expresiones).
  assert.ok(fn.indexOf('"estado", "") == "activo"') < fn.indexOf("entrega_contrato_sin_firma"));
  // La marca del contrato es del backend.
  const cf = rules.slice(rules.indexOf("function touchesCFOwnedFields()"), rules.indexOf("function touchesCFOwnedFields()") + 3000);
  assert.match(cf, /"entrega_sin_firma"/);
});

test("P6 · la entrega marca el contrato sin firmarlo ni activarlo", () => {
  const src = leer("functions", "src", "triggers", "ordenes", "onOrdenEntregada.js");
  assert.match(src, /!c\.entrega_sin_firma && esperandoFirma\(c\)/, "solo si de verdad espera firma, y una sola vez");
  assert.match(src, /\.\.\.\(marcaSinFirma \? \{ entrega_sin_firma: marcaSinFirma \} : \{\}\)/);
  // Orden dividida: la marca sale con la primera hermana, no con la última.
  const i = src.indexOf("if (pendientes.length) {");
  assert.match(src.slice(i, i + 300), /set\(\{ entrega_sin_firma: marcaSinFirma \}, \{ merge: true \}\)/);
  // Nada de esto firma o activa.
  const bloque = src.slice(src.indexOf("let marcaSinFirma = null;"));
  assert.ok(!/firmado:\s*true|estado:\s*"activo"/.test(bloque), "la entrega no firma ni activa el contrato");
});

test("P7 · firmar después de entregar no abre una segunda alta de facturación", () => {
  const src = leer("functions", "src", "triggers", "contratos", "onApproval.js");
  assert.match(src, /FA0\.avisoId\("contrato_entregado", contratoId\)/);
  assert.match(src, /if \(transitionedToActivo && !yaAvisadoPorEntrega\) \{/);
});

test("P8 · recordatorio DIARIO al vendedor, que se apaga solo", () => {
  const cron = leer("functions", "src", "triggers", "scheduled", "recordatorioOperativo.js");
  const i = cron.indexOf("── L) Entregado con la firma del contrato pendiente");
  assert.ok(i > 0, "la sección L está en el cron");
  const bloque = cron.slice(i);
  assert.match(bloque, /\.where\("estado", "==", "aprobado"\)/);
  assert.match(bloque, /if \(!CF\.entregadoSinFirma\(c\)\) continue;/);
  // Diario: no hay contador ni "último aviso" que lo espacie o que limpiar.
  assert.ok(!/recordatorio_at|\.update\(/.test(bloque), "la sección no escribe contadores");
  // Al vendedor que elaboró el contrato; con respaldo, nunca al vacío.
  assert.match(bloque, /c\.creado_por_uid/);
  assert.match(bloque, /if \(!to\) to = await G\.vendedorEmailDeCliente\(c\.cliente_id\);/);
  // Cliente, número, fecha de entrega y días.
  // Desde 2026-11-18 el asunto tiene dos variantes: el contrato que espera la
  // firma, y el que se formaliza con ORDEN DE COMPRA (gobierno/corporativo).
  assert.match(bloque, /`Contrato sin firmar: equipos entregados \$\{hace \|\| "al cliente"\} — \$\{c\.cliente_nombre \|\| "Cliente"\} \(\$\{legible\}\)`/);
  assert.match(bloque, /`Contrato sin orden de compra: equipos entregados \$\{hace \|\| "al cliente"\} — \$\{c\.cliente_nombre \|\| "Cliente"\} \(\$\{legible\}\)`/);
  assert.match(bloque, /se entregaron\$\{cuando \?/);
  assert.match(bloque, /se detiene solo cuando \$\{conOC \? "la orden de compra" : "el contrato firmado"\} esté en la plataforma/);
  assert.match(bloque, /seccion: "entregado_sin_firma"/);
  // No se pisa con el aviso del anexo: aquel mira gestiones, este contratos.
  const j = cron.slice(cron.indexOf("── J) Aumentos esperando la firma del anexo"), cron.indexOf("── K)"));
  assert.match(j, /collection\("gestiones"\)/);
  assert.ok(!/collection\("gestiones"\)\s*\.where/.test(bloque));
});

test("P9 · queda a la vista: señal del home, archivo y Centro", () => {
  const sen = leer("public", "js", "services", "senalesService.js");
  assert.match(sen, /if \(c\.entrega_confirmada === true && !entregado\) return;/);
  assert.match(leer("public", "js", "pages", "home-signals.js"), /ya entregado, firma pendiente/);
  const lista = leer("public", "js", "pages", "contratos-list.js");
  assert.equal((lista.match(/ContratosLista\.entregaSinFirmaPill\(data\)/g) || []).length, 2, "fila y tarjeta");
  assert.match(leer("public", "js", "entry", "contratos-index.js"), /domain\/contratoFirma\.js/);

  const C = montarCentro();
  assert.equal(C._estadoLabel(ENTREGADO), "Entregado · firma pendiente");
  // Lo entregado antes de la marca sigue leyéndose como histórico.
  assert.equal(C._estadoLabel({ ...SERV, entrega_confirmada: true }), "Aprobado · histórico");
  // Sigue EN TRÁMITE: esa firma sí se espera…
  C.contratos = [{ ...ENTREGADO }];
  assert.equal(C._tramitesContrato().length, 1);
  assert.match(C._entregaTxt(ENTREGADO), /con la firma del contrato pendiente/);
  // …y sale del trámite solo cuando el contrato se firma.
  C.contratos = [{ ...ENTREGADO, firmado: true }];
  assert.equal(C._tramitesContrato().length, 0);
  // El entregado sin marca (histórico) no volvió al trámite (cf515cc).
  C.contratos = [{ ...SERV, entrega_confirmada: true }];
  assert.equal(C._tramitesContrato().length, 0);
});

// ── Entrega TARDÍA con el contrato sin firmar (2026-12-03) ──────────────────
// Brenda, SHEVET AHIM BETHEL (orden 2026091403): el cliente tenía el radio
// desde septiembre con una nota firmada en papel. "Registrar entrega tardía"
// chocaba con el candado de firma y la puerta de recepción abría el modal de
// la entrega de HOY, que pide la firma digital de quien recibe.
function montarTardia({ rol = "recepcion", candado = null } = {}) {
  const llamadas = { sheet: [], registrar: [], subidas: [] };
  const orden = { ordenId: "2026091403", estado_reparacion: "COMPLETADO (EN OFICINA)",
    cliente_nombre: "SHEVET", contrato: { aplica: true, contrato_doc_id: "cT", contrato_id: "TEMP20260909-01" },
    equipos: [{ numero_de_serie: "24708A1190", modelo: "PNC360S-R" }] };
  const ctx = {
    window: {}, console, Date, Number, String, Promise, setTimeout,
    APP: { state: { userRole: rol, orders: [orden] } },
    ROLES: { ADMIN: "administrador", RECEPCION: "recepcion" },
    Toast: { show() {} },
    Modal: { sheet: async (cfg) => { llamadas.sheet.push(cfg); return "cerrar"; }, alert: async () => {} },
    OrdenesService: { getOrder: async () => orden,
      registrarEntregaTardia: async (id, p) => { llamadas.registrar.push({ id, ...p }); return { movidos: [{ serial: "24708A1190" }], omitidos: [] }; } },
    firebase: { storage: () => ({ ref: (p) => ({ put: async (f, m) => { llamadas.subidas.push({ p, m }); }, getDownloadURL: async () => `https://x/${p}` }) }) },
  };
  ctx.window.puedeEntregarOrden = async (o, id, opts) => {
    llamadas.opts = opts;
    if (!candado) return true;
    setTimeout(() => opts.continuar(candado), 0);   // lo que hace la hoja del candado al saltarlo
    return false;
  };
  vm.createContext(ctx);
  vm.runInContext(leer("public", "js", "pages", "ordenes-entrega-tardia.js"), ctx);
  return { ctx, llamadas, orden };
}
const campos = (valores) => ({
  querySelector: (sel) => valores[sel] ?? null,
  querySelectorAll: () => [],
});

test("P10 · entrega tardía: el candado de firma sigue en SU hoja y acepta la nota en papel", async () => {
  const marca = { contratoSinFirma: { contrato_doc_id: "cT", contrato_id: "TEMP20260909-01", via: "recepcion" } };
  const { ctx, llamadas } = montarTardia({ candado: marca });
  await ctx.window.abrirEntregaTardia("2026091403");
  assert.equal(llamadas.opts.tardia, true, "el candado sabe que es una entrega tardía");
  assert.equal(llamadas.sheet.length, 0, "con el candado puesto la hoja no se abre sola");
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(llamadas.sheet.length, 1, "al saltar el candado se abre la hoja de la entrega tardía");
  const hoja = llamadas.sheet[0];
  assert.match(hoja.title, /Registrar entrega tardía · orden 2026091403/);
  assert.match(hoja.html, /Entrega con la firma del contrato pendiente\./);
  assert.match(hoja.html, /TEMP20260909-01/);
  assert.match(hoja.html, /id="etNota"[^>]*accept="image\/\*,application\/pdf"/);

  const nota = { name: "nota firmada.JPG", type: "image/jpeg", size: 400000 };
  const aviso = { textContent: "", style: {} };
  const r = await hoja.onAction("registrar", campos({
    "#etAviso": aviso, "#etFecha": { value: "2026-09-14" }, "#etReceptor": { value: "Sara Levy" },
    "#etNotas": { value: "Nota de entrega firmada en papel el 14 de septiembre" }, "#etNota": { files: [nota] },
  }));
  assert.equal(aviso.textContent, "", "sin avisos");
  assert.equal(llamadas.subidas.length, 1, "la nota sube antes de mover nada");
  assert.match(llamadas.subidas[0].p, /^ordenes_notas_firmadas\/2026091403_nota_\d+\.jpg$/);
  assert.equal(llamadas.registrar.length, 1);
  const p = llamadas.registrar[0];
  assert.equal(p.contratoSinFirma.contrato_doc_id, "cT");
  assert.equal(p.contratoSinFirma.via, "recepcion");
  assert.match(p.notaFirmada.path, /^ordenes_notas_firmadas\//);
  assert.equal(p.fecha.toISOString(), "2026-09-14T17:00:00.000Z", "mediodía de Panamá del día real");
  assert.deepEqual(r.movidos.map((m) => m.serial), ["24708A1190"]);
});

test("P11 · entrega tardía sin candado: igual que siempre, y la nota es opcional", async () => {
  const { ctx, llamadas } = montarTardia();
  await ctx.window.abrirEntregaTardia("2026091403");
  assert.equal(llamadas.sheet.length, 1);
  const hoja = llamadas.sheet[0];
  assert.ok(!/firma del contrato pendiente/.test(hoja.html), "sin candado no hay aviso de firma");
  const aviso = { textContent: "", style: {} };
  await hoja.onAction("registrar", campos({
    "#etAviso": aviso, "#etFecha": { value: "2026-08-01" }, "#etReceptor": { value: "" },
    "#etNotas": { value: "Lo confirmó el vendedor con el cliente" }, "#etNota": { files: [] },
  }));
  assert.equal(llamadas.subidas.length, 0);
  assert.equal(llamadas.registrar[0].contratoSinFirma, null);
  assert.equal(llamadas.registrar[0].notaFirmada, null);
  // Un archivo que Storage rechazaría se frena antes de mover el inventario.
  const hoja2 = llamadas.sheet[0];
  const aviso2 = { textContent: "", style: {} };
  const r = await hoja2.onAction("registrar", campos({
    "#etAviso": aviso2, "#etFecha": { value: "2026-08-01" }, "#etReceptor": { value: "" },
    "#etNotas": { value: "Lo confirmó el vendedor con el cliente" },
    "#etNota": { files: [{ name: "nota.docx", type: "application/msword", size: 1000 }] },
  }));
  assert.equal(r, false);
  assert.match(aviso2.textContent, /imagen o un PDF/);
  assert.equal(llamadas.registrar.length, 1, "no se registró la segunda");
});

test("P12 · los candados de la entrega siguen por donde diga quien los llamó", () => {
  const flujo = leer("public", "js", "pages", "ordenes-flujo.js");
  // El helper: la hoja de quien llama, o el modal de la entrega de hoy.
  assert.match(flujo, /function _seguirEntrega\(orden, opts\) \{\s*return \(opts && typeof opts\.continuar === 'function'\)\s*\? opts\.continuar\s*: \(extra\) => abrirModalEntrega\(orden\.ordenId, extra\);/);
  // Ningún override abre ya el modal de hoy a mano.
  assert.ok(!/setTimeout\(\(\) => abrirModalEntrega\(/.test(flujo), "todos los saltos de candado pasan por seguir()");
  assert.match(flujo, /async function puedeEntregar\(orden, ordenId, opts = \{\}\)/);
  for (const hoja of ["abrirModalFirmaPendiente(orden, sinFirmar, opts)", "abrirModalFirmaAnexoPendiente(orden, anexoSinFirmar, opts)", "abrirModalFacturaPendiente(orden, sinFactura, opts)"]) {
    assert.ok(flujo.includes(hoja), hoja);
  }
  // La hoja de firma le explica a recepción la variante tardía (nota en papel).
  assert.match(flujo, /opts\.tardia \? `[\s\S]{0,200}¿El cliente ya se llevó los radios\?/);
  // El write de la entrega tardía lleva la marca que las rules exigen a recepción.
  const svc = leer("public", "js", "services", "ordenesService.js");
  const i = svc.indexOf("async registrarEntregaTardia(");
  const fn = svc.slice(i, svc.indexOf("return { movidos, omitidos };", i));
  assert.match(fn, /contratoSinFirma\?\.contrato_doc_id \? \{ entrega_contrato_sin_firma: \{\s*contrato_doc_id: contratoSinFirma\.contrato_doc_id/);
  assert.match(fn, /nota_firmada_url: notaFirmada\.url/);
  assert.match(fn, /estado_reparacion: 'ENTREGADO AL CLIENTE'/);
});

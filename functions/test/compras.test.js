// Compras — la orden de compra al proveedor: la lógica pura (domain/compras.js).
//
// Reglas: cuestionario y órdenes de muestra de Zuleika Díaz (gerente
// administrativa), correo del 2026-12-03.
//
//   C1  — El número (fecha + consecutivo) y los totales, con las tres
//         órdenes de muestra (EPCOM, Sepura, Multitek).
//   C2  — Quién prepara: administración y contabilidad, locales e internacionales.
//   C3  — Quién aprueba: cualquier monto el Gerente General; hasta $500 la
//         gerente administrativa (y, mientras no se diga otra cosa, no las suyas).
//   C4  — El recorrido: qué puede hacer cada quien en cada paso.
//   C5  — "Me toca" y en manos de quién está.
//   C6  — El formulario.
//   C7  — El proveedor y lo que hereda la orden.
//   C8  — Lo que llega: recepción parcial, completa y diferencias.
//   C9  — Bodega no ve precios.
//   C10 — El pago: abonos, lo que está en solicitud y el saldo.
//   C11 — La hoja para el proveedor, el informe de diferencias y los correos.
//   C12 — El servidor usa la misma lógica que la pantalla.
//   C13 — La solicitud de pago que nace de una o varias órdenes.
//   C14 — El formulario de Hytera: lo que en Excel salía mal.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const C = require("../src/domain/compras");
const S = require("../src/domain/solicitudesPago");

const cfg = { aprobador_uid: "alb", aprobador_menor_uid: "zul", tope_menor: 500 };
const alberto = { uid: "alb", rol: "administrador" };
const zuleika = { uid: "zul", rol: "administrador" };
const cheila = { uid: "che", rol: "contabilidad" };
const jose = { uid: "jos", rol: "inventario" };
const tecnico = { uid: "mar", rol: "tecnico" };

// Las tres muestras.
const EPCOM = {
  tipo: "internacional", moneda: "USD", proveedor: { nombre: "EL PASO COMMUNICATION SYSTEMS", cuenta: "10403979", atencion: "YULEIDYS TORRES" },
  cotizacion: "102-19121/26", pago: "W/T", precios: "FOB MIAMI", flete: "INCLUDED", parciales: true,
  lineas: [
    { tipo: "equipo", parte: "NX3400K3S", descripcion: "UHF 800/900 MHz, 260 Channels, Digital, 3 Watts", cantidad: 100, precio: 665 },
    { tipo: "pieza", parte: "KNB-57LAM", descripcion: "Li-Ion Battery 2,000 mAh", cantidad: 100, precio: 73.9 },
    { tipo: "pieza", parte: "KSC-251S-K", descripcion: "Fast Charger with AC Adapter", cantidad: 100, precio: 40 },
  ],
  cargos: [{ concepto: "Delivery charges", monto: 39.99 }],
};
const SEPURA = {
  tipo: "internacional", moneda: "EUR", proveedor: { nombre: "Sepura Limited" }, pago: "30 DAY",
  lineas: [{ tipo: "otro", parte: "N/A", descripcion: "Shipment to Panama via DHL", cantidad: 1, precio: 25 }],
};
const MULTITEK = {
  tipo: "local", moneda: "USD", proveedor: { nombre: "MULTITEK INTERNACIONAL, S.A." }, cotizacion: "MPCOTY0681265", itbms_pct: 7,
  lineas: [{ tipo: "otro", parte: "5400103180001", descripcion: "XEROX PAPEL BOND 8 1/2 X 11", cantidad: 15, precio: 4.97 }],
};
const oc = (base, o = {}) => ({ id: "o1", numero: "20261013-01", estado: "borrador", ...C.contenido(base), pagado: 0, pagos: [], recepciones: [],
  preparado: { por_uid: "zul", por_nombre: "Zuleika Diaz", por_email: "zuleika@x.com", at: new Date("2026-10-13T15:00:00Z") }, ...o });

test("C1 — el número y los totales de las muestras", () => {
  assert.equal(C.numero("2026-10-13", 1), "20261013-01");
  assert.equal(C.numero("2026-10-13", 12), "20261013-12");
  assert.equal(C.fechaPanama(Date.UTC(2026, 9, 14, 3, 0)), "2026-10-13", "a las 10 p. m. de Panamá todavía es el 13");

  const e = C.totales(EPCOM);
  assert.deepEqual(e.lineas, [66500, 7390, 4000]);
  assert.equal(e.subtotal, 77890);
  assert.equal(e.cargos, 39.99);
  assert.equal(e.total, 77929.99);
  assert.equal(C.dinero(e.total, "USD"), "$77,929.99");

  assert.equal(C.totales(SEPURA).total, 25);
  assert.equal(C.dinero(25, "EUR"), "€25.00");

  const m = C.totales(MULTITEK);
  assert.equal(m.subtotal, 74.55);
  assert.equal(m.itbms, 5.22);
  assert.equal(m.total, 79.77);

  // Descuento antes del ITBMS; el precio admite 4 decimales.
  const t = C.totales({ lineas: [{ cantidad: 1000, precio: 0.0125 }], descuento: 2.5, cargos: [{ monto: 5 }], itbms_pct: 7 });
  assert.equal(t.subtotal, 12.5);
  assert.equal(t.total, 16.05);
});

test("C2 — quién prepara", () => {
  assert.equal(C.puedePreparar("administrador", "internacional"), true);
  assert.equal(C.puedePreparar("contabilidad", "local"), true);
  assert.equal(C.puedePreparar("contabilidad", "internacional"), true, "contabilidad también prepara internacionales");
  assert.equal(C.puedePreparar("bodega", "local"), false);
  assert.equal(C.puedePreparar("inventario", "local"), false);
});

test("C3 — quién aprueba", () => {
  const grande = oc(EPCOM, { estado: "aprobacion" });
  const chica = oc(MULTITEK, { estado: "aprobacion", preparado: { por_uid: "che" } });
  const propia = oc(SEPURA, { estado: "aprobacion" }); // la preparó Zuleika
  assert.equal(C.puedeAprobar(grande, alberto, cfg), true);
  assert.equal(C.puedeAprobar(grande, zuleika, cfg), false, "pasa del tope");
  assert.equal(C.puedeAprobar(chica, zuleika, cfg), true, "hasta $500 y no la preparó ella");
  assert.equal(C.puedeAprobar(chica, alberto, cfg), true, "el Gerente General aprueba cualquier monto");
  assert.equal(C.puedeAprobar(propia, zuleika, cfg), false, "la suya sube a quien aprueba todo");
  assert.equal(C.puedeAprobar(propia, zuleika, { ...cfg, menor_aprueba_propias: true }), true, "salvo que administración lo permita");
  assert.equal(C.puedeAprobar(chica, cheila, cfg), false);
  // El borde: exactamente el tope sí; un centavo más, no.
  const justo = oc({ ...MULTITEK, itbms_pct: 0, lineas: [{ parte: "X", cantidad: 1, precio: 500 }] }, { estado: "aprobacion", preparado: { por_uid: "che" } });
  const pasada = oc({ ...MULTITEK, itbms_pct: 0, lineas: [{ parte: "X", cantidad: 1, precio: 500.01 }] }, { estado: "aprobacion", preparado: { por_uid: "che" } });
  assert.equal(C.puedeAprobar(justo, zuleika, cfg), true);
  assert.equal(C.puedeAprobar(pasada, zuleika, cfg), false);
  // A quién se le avisa.
  assert.deepEqual(C.quienesAprueban(grande, cfg), ["alb"]);
  assert.deepEqual(C.quienesAprueban(chica, cfg), ["zul"]);
  assert.deepEqual(C.quienesAprueban(propia, cfg), ["alb"]);
  assert.equal(C.configLista({}), false);
  assert.equal(C.configLista(cfg), true);
  assert.equal(C.config({}).tope_menor, 500);
  assert.equal(C.config({}).menor_aprueba_propias, false);
});

test("C4 — el recorrido", () => {
  assert.deepEqual(C.acciones(oc(EPCOM), zuleika, cfg), ["editar", "enviar", "anular"]);
  assert.deepEqual(C.acciones(oc(EPCOM), cheila, cfg), ["editar", "enviar", "anular"], "contabilidad también prepara una internacional");
  assert.deepEqual(C.acciones(oc(MULTITEK), cheila, cfg), ["editar", "enviar", "anular"]);
  assert.deepEqual(C.acciones(oc(EPCOM), jose, cfg), []);
  // En aprobación: solo quien aprueba.
  assert.deepEqual(C.acciones(oc(EPCOM, { estado: "aprobacion" }), alberto, cfg), ["aprobar", "devolver"]);
  assert.deepEqual(C.acciones(oc(EPCOM, { estado: "aprobacion" }), zuleika, cfg), []);
  // Aprobada: se imprime y se marca enviada.
  assert.deepEqual(C.acciones(oc(EPCOM, { estado: "aprobada" }), zuleika, cfg), ["imprimir", "enviada", "anular"]);
  assert.deepEqual(C.acciones(oc(EPCOM, { estado: "aprobada" }), cheila, cfg), ["imprimir", "enviada"]);
  // Con el proveedor: bodega recibe; administración y contabilidad piden el pago.
  assert.deepEqual(C.acciones(oc(EPCOM, { estado: "enviada" }), jose, cfg), ["recibir"]);
  assert.deepEqual(C.acciones(oc(EPCOM, { estado: "enviada" }), cheila, cfg), ["imprimir", "pagar"]);
  assert.deepEqual(C.acciones(oc(EPCOM, { estado: "enviada" }), alberto, cfg), ["imprimir", "recibir", "pagar", "anular"]);
  // Ya llegó algo: no se anula; lo que falta se puede cerrar.
  const parcial = oc(EPCOM, { estado: "parcial" });
  parcial.lineas[0].recibida = 40;
  assert.deepEqual(C.acciones(parcial, alberto, cfg), ["imprimir", "recibir", "pagar", "cerrar"]);
  // Con una solicitud de pago en curso tampoco se anula.
  const conPago = oc(EPCOM, { estado: "enviada", pagos: [{ sp_id: "s1", monto: 1000, estado: "en_solicitud" }] });
  assert.equal(C.acciones(conPago, alberto, cfg).includes("anular"), false);
  // Recibida y pagada: solo imprimir.
  assert.deepEqual(C.acciones(oc(EPCOM, { estado: "recibida", pagado: 77929.99 }), alberto, cfg), ["imprimir"]);
  assert.deepEqual(C.acciones(oc(EPCOM, { estado: "recibida" }), cheila, cfg), ["imprimir", "pagar"]);
  assert.deepEqual(C.acciones(oc(EPCOM, { estado: "anulada" }), alberto, cfg), []);
  assert.deepEqual(C.acciones(oc(EPCOM), tecnico, cfg), []);
});

test("C5 — me toca, y en manos de quién está", () => {
  const nombres = { alb: "Alberto Yohros", zul: "Zuleika Diaz" };
  assert.equal(C.meToca(oc(EPCOM), zuleika, cfg), true, "su borrador");
  assert.equal(C.meToca(oc(EPCOM), alberto, cfg), false);
  assert.equal(C.meToca(oc(EPCOM, { estado: "aprobacion" }), alberto, cfg), true);
  assert.equal(C.meToca(oc(EPCOM, { estado: "aprobacion" }), zuleika, cfg), false);
  assert.equal(C.meToca(oc(EPCOM, { estado: "aprobada" }), zuleika, cfg), true, "le toca mandarla al proveedor");
  assert.equal(C.meToca(oc(EPCOM, { estado: "enviada" }), zuleika, cfg), false);
  assert.equal(C.meToca(oc(EPCOM, { estado: "enviada" }), jose, cfg), false, "lo de bodega no cuenta aquí");
  assert.equal(C.esperaA(oc(EPCOM, { estado: "aprobacion" }), cfg, nombres), "Espera la aprobación de Alberto Yohros");
  assert.equal(C.esperaA(oc(MULTITEK, { estado: "aprobacion", preparado: { por_uid: "che" } }), cfg, nombres), "Espera la aprobación de Zuleika Diaz");
  assert.match(C.esperaA(oc(EPCOM, { devolucion: { por_nombre: "Alberto Yohros", motivo: "x" } }), cfg, nombres), /^Devuelta por Alberto Yohros/);
  assert.equal(C.esperaA(oc(EPCOM, { estado: "enviada", entrega_estimada: "2026-11-02" }), cfg, nombres), "Bodega la espera para el 02/11/2026");
});

test("C6 — el formulario", () => {
  assert.deepEqual(C.validar(EPCOM), []);
  assert.deepEqual(C.validar(MULTITEK), []);
  assert.match(C.validar({ ...EPCOM, proveedor: {} })[0], /Elige el proveedor/);
  assert.match(C.validar({ ...EPCOM, lineas: [] })[0], /al menos un renglón/);
  assert.match(C.validar({ ...EPCOM, lineas: [{ parte: "X", cantidad: 0, precio: 5 }] })[0], /Renglón 1: la cantidad/);
  assert.match(C.validar({ ...EPCOM, lineas: [{ parte: "X", cantidad: 1.5, precio: 5 }] })[0], /número entero/);
  assert.match(C.validar({ ...EPCOM, lineas: [{ parte: "X", cantidad: 2, precio: "" }] })[0], /precio unitario/);
  assert.match(C.validar({ ...EPCOM, lineas: [{ cantidad: 2, precio: 1 }] })[0], /número de parte o la descripción/);
  assert.match(C.validar({ ...EPCOM, cargos: [{ concepto: "", monto: 5 }] })[0], /concepto/);
  assert.match(C.validar({ ...EPCOM, itbms_pct: 40 })[0], /ITBMS/);
  assert.match(C.validar({ ...EPCOM, lineas: [{ parte: "X", cantidad: 1, precio: 0 }], cargos: [] })[0], /mayor que cero/);
  // Lo que se guarda: limpio, con sus totales.
  const g = C.contenido({ ...EPCOM, cotizacion: "  102-19121/26  ", estado: "aprobada", pagado: 999 });
  assert.equal(g.cotizacion, "102-19121/26");
  assert.equal(g.total, 77929.99);
  assert.equal(g.estado, undefined, "el estado no viaja en el contenido");
  assert.equal(g.pagado, undefined);
  assert.equal(g.lineas[0].tipo, "equipo");
});

test("C7 — el proveedor y lo que hereda la orden", () => {
  assert.match(C.validarProveedor({})[0], /nombre/);
  assert.match(C.validarProveedor({ nombre: "EPCOM", tipo: "internacional", moneda: "USD", email: "mal" })[0], /correo/);
  const p = { nombre: "EL PASO COMMUNICATION SYSTEMS", tipo: "internacional", moneda: "USD", cuenta: "10403979", pago: "W/T", precios: "FOB MIAMI",
    flete: "INCLUDED", parciales: true, enviar_a: "AMAD LOGISTICS LLC // MULTITEK INTERNACIONAL\n8274 N.W. 14TH Street" };
  assert.deepEqual(C.validarProveedor(p), []);
  const s = C.semillaDe(p);
  assert.equal(s.pago, "W/T");
  assert.equal(s.proveedor.cuenta, "10403979");
  assert.equal(s.parciales, true);
  assert.match(s.instrucciones, /CONSULAR INVOICE NOT REQUIRED/);
  assert.match(s.enviar_a, /AMAD LOGISTICS/);
  assert.match(C.semillaDe({ nombre: "MULTITEK", tipo: "local", moneda: "USD", itbms_pct: 7 }).instrucciones, /ENCHUFE AMERICANO/);
  assert.equal(C.contenidoProveedor({ nombre: "X", activo: undefined }).activo, true);
});

test("C8 — lo que llega", () => {
  const o = oc(EPCOM, { estado: "enviada" });
  assert.match(C.validarRecepcion(o, { lineas: [{ i: 0, cantidad: 10 }] })[0], /fecha/);
  assert.match(C.validarRecepcion(o, { fecha: "2026-11-02", lineas: [] })[0], /al menos un renglón/);
  assert.match(C.validarRecepcion(o, { fecha: "2026-11-02", lineas: [{ i: 0, cantidad: 101 }] })[0], /más de los 100 que faltaban/);
  assert.match(C.validarRecepcion(o, { fecha: "2026-11-02", lineas: [{ i: 9, cantidad: 1 }] })[0], /no es de esta orden/);
  assert.match(C.validarRecepcion(o, { fecha: "2026-11-02", lineas: [{ i: 0, cantidad: 1 }], diferencias: [{ i: 0, tipo: "danado", detalle: "" }] })[0], /Explica cada diferencia/);
  // Primera: llega una parte.
  const r1 = C.contenidoRecepcion({ fecha: "2026-11-02", factura: "INV-881", lineas: [{ i: 0, cantidad: 60 }, { i: 1, cantidad: 100 }, { i: 2, cantidad: 0 }],
    diferencias: [{ i: 0, tipo: "faltante", cantidad: 40, detalle: "Vienen en el segundo embarque" }] });
  assert.deepEqual(C.validarRecepcion(o, r1), []);
  assert.deepEqual(r1.lineas, [{ i: 0, cantidad: 60 }, { i: 1, cantidad: 100 }], "lo que llegó en cero no se guarda");
  const a = C.aplicarRecepcion(o, r1);
  assert.equal(a.estado, "parcial");
  assert.deepEqual(a.lineas.map((l) => l.recibida), [60, 100, 0]);
  // Segunda: llega el resto.
  const o2 = { ...o, estado: "parcial", lineas: a.lineas };
  const r2 = C.contenidoRecepcion({ fecha: "2026-11-20", lineas: [{ i: 0, cantidad: 40 }, { i: 2, cantidad: 100 }] });
  assert.deepEqual(C.validarRecepcion(o2, r2), []);
  assert.equal(C.aplicarRecepcion(o2, r2).estado, "recibida");
  assert.match(C.validarRecepcion(o2, { fecha: "2026-11-20", lineas: [{ i: 1, cantidad: 1 }] })[0], /más de los 0 que faltaban/);
  // Solo una diferencia (llegó algo que no se pidió) también es una recepción.
  assert.deepEqual(C.validarRecepcion(o, { fecha: "2026-11-02", lineas: [], diferencias: [{ i: "", tipo: "distinto", detalle: "Llegaron 5 antenas que no se pidieron" }] }), []);
});

test("C9 — bodega no ve precios", () => {
  const o = oc(EPCOM, { estado: "enviada", enviada: { at: new Date("2026-10-14T15:00:00Z") }, numero_proveedor: "SO-5521",
    recepciones: [{ numero: "R1", fecha: "2026-11-02", por_nombre: "José Solís", lineas: [{ i: 0, cantidad: 60 }], diferencias: [], adjuntos: [] }] });
  const b = C.paraBodega(o);
  const plano = JSON.stringify(b);
  for (const palabra of ["precio", "total", "subtotal", "cargos", "pagado", "pagos", "665", "77929", "cotizacion"]) {
    assert.equal(plano.includes(palabra), false, `el espejo de bodega no lleva "${palabra}"`);
  }
  assert.equal(b.proveedor, "EL PASO COMMUNICATION SYSTEMS");
  assert.equal(b.numero_proveedor, "SO-5521");
  assert.equal(b.enviada_el, "2026-10-14");
  assert.deepEqual(b.lineas[0], { tipo: "equipo", ref_id: "", parte: "NX3400K3S", descripcion: "UHF 800/900 MHz, 260 Channels, Digital, 3 Watts", cantidad: 100, recibida: 0 });
  assert.equal(b.recepciones[0].numero, "R1");
  // Ni el correo a bodega ni el de "recibida" llevan montos.
  const av = C.aviso("por_recibir", [o], { por: "Zuleika Diaz" });
  assert.equal(JSON.stringify(av).includes("$"), false);
  assert.equal(av.cta.path, "/compras/recibir.html");
  assert.equal(JSON.stringify(C.aviso("recibida", [{ ...o, estado: "parcial" }], { por: "José Solís", recepcion: o.recepciones[0] })).includes("$"), false);
});

test("C10 — el pago: abonos y saldo", () => {
  const o = oc(EPCOM, { estado: "enviada" });
  assert.equal(C.saldoDe(o), 77929.99);
  assert.equal(C.porSolicitarDe(o), 77929.99);
  assert.equal(C.pagoTxt(o), "Por pagar $77,929.99");
  // Un abono en solicitud: todavía no baja el saldo, pero ya no se vuelve a pedir.
  const o1 = { ...o, pagos: [{ sp_id: "s1", sp_numero: "SP-0010", monto: 30000, estado: "en_solicitud" }] };
  assert.equal(C.saldoDe(o1), 77929.99);
  assert.equal(C.enSolicitudDe(o1), 30000);
  assert.equal(C.porSolicitarDe(o1), 47929.99);
  assert.equal(C.pagoTxt(o1), "$30,000.00 en solicitud de pago · saldo $77,929.99");
  // Pagado el abono.
  const o2 = { ...o, pagado: 30000, pagos: [{ sp_id: "s1", monto: 30000, estado: "pagado" }] };
  assert.equal(C.saldoDe(o2), 47929.99);
  assert.equal(C.pagoTxt(o2), "Abonado $30,000.00 · saldo $47,929.99");
  // Pagada del todo: ya no ofrece pagar.
  const o3 = { ...o, estado: "recibida", pagado: 77929.99 };
  assert.equal(C.pagoTxt(o3), "Pagada");
  assert.equal(C.acciones(o3, cheila, cfg).includes("pagar"), false);
  // Todo lo que queda ya está en una solicitud: tampoco.
  const o4 = { ...o, pagos: [{ sp_id: "s1", monto: 77929.99, estado: "en_solicitud" }] };
  assert.equal(C.acciones(o4, cheila, cfg).includes("pagar"), false);
  assert.equal(C.pagoTxt(oc(EPCOM)), "", "un borrador todavía no se paga");
});

test("C11 — la hoja, el informe de diferencias y los correos", () => {
  const o = oc(EPCOM, { estado: "aprobada", aprobacion: { por_uid: "alb", por_nombre: "Alberto Yohros", at: new Date("2026-10-13T20:00:00Z") } });
  const h = C.hoja(o, { hoy: "2026-10-14" });
  assert.equal(h.tipo, "internacional");
  assert.equal(h.numero, "20261013-01");
  assert.equal(h.moneda_papel, "US$");
  assert.equal(h.fecha, "2026-10-13");
  assert.equal(h.borrador, false);
  assert.deepEqual(h.aprobo, { nombre: "Alberto Yohros", fecha: "13/10/2026" });
  assert.equal(h.preparo.nombre, "Zuleika Diaz");
  assert.equal(h.lineas[1].total, 7390);
  assert.equal(h.total, 77929.99);
  assert.equal(h.empresa.nombre, "C COMUNICA, S.A.");
  assert.equal(C.hoja(oc(EPCOM), { hoy: "2026-10-14" }).borrador, true, "sin aprobar sale como borrador");
  assert.equal(C.hoja(oc(SEPURA)).moneda_papel, "EURO");

  const r = { numero: "R1", fecha: "2026-11-02", factura: "INV-881", por_nombre: "José Solís",
    diferencias: [{ i: 0, tipo: "faltante", cantidad: 40, detalle: "Vienen después" }, { i: null, tipo: "distinto", cantidad: 5, detalle: "Antenas que no se pidieron" }] };
  const inf = C.informeDiferencias(o, r);
  assert.equal(inf.proveedor, "EL PASO COMMUNICATION SYSTEMS");
  assert.deepEqual(inf.filas[0], { renglon: 1, parte: "NX3400K3S", descripcion: "UHF 800/900 MHz, 260 Channels, Digital, 3 Watts", pedido: 100, que: "Llegó de menos", cantidad: 40, detalle: "Vienen después" });
  assert.equal(inf.filas[1].renglon, "");
  assert.equal(inf.filas[1].que, "No es lo que se pidió");
  // El mismo informe desde el espejo de bodega (proveedor como texto).
  assert.equal(C.informeDiferencias(C.paraBodega(o), r).proveedor, "EL PASO COMMUNICATION SYSTEMS");

  const av = C.aviso("aprobacion", [o], { por: "Zuleika Diaz" });
  assert.equal(av.asunto, "Por aprobar · OC 20261013-01: EL PASO COMMUNICATION SYSTEMS $77,929.99");
  assert.equal(av.cta.path, "/compras/index.html?o=o1");
  assert.match(C.aviso("aprobada", [o], { por: "Alberto Yohros" }).intro, /Imprímela y mándasela al proveedor/);
  assert.match(C.aviso("devuelta", [o], { por: "Alberto Yohros", motivo: "Pide otra cotización" }).intro, /devolvió la orden de compra: Pide otra cotización/);
  const rec = C.aviso("recibida", [{ ...o, estado: "parcial" }], { por: "José Solís", recepcion: r });
  assert.equal(rec.asunto, "Recibida en parte · 2 diferencias · OC 20261013-01: EL PASO COMMUNICATION SYSTEMS");
  assert.match(rec.intro, /Hay 2 diferencias que reclamarle al proveedor/);
  assert.equal(C.aviso("aprobacion", [], {}), null);
});

test("C12 — el servidor usa la misma lógica que la pantalla", () => {
  const raiz = path.join(__dirname, "..", "..");
  const pantalla = fs.readFileSync(path.join(raiz, "public", "js", "domain", "compras.js"), "utf8");
  const servidor = fs.readFileSync(path.join(raiz, "functions", "src", "domain", "compras.js"), "utf8");
  assert.equal(servidor, pantalla, "functions/src/domain/compras.js tiene que ser copia exacta de public/js/domain/compras.js");
});

test("C13 — la solicitud de pago de una o varias órdenes", () => {
  const apr = { por_nombre: "Alberto Yohros", at: new Date("2026-10-13T20:00:00Z") };
  const a = oc(EPCOM, { id: "a", numero: "20261013-01", estado: "enviada", aprobacion: apr, adjuntos: [{ path: "compras_adjuntos/zul/1-a.pdf", tipo: "application/pdf", nombre: "cotizacion.pdf" }] });
  const b = oc({ ...EPCOM, cargos: [], lineas: [EPCOM.lineas[2]] }, { id: "b", numero: "20261020-01", estado: "recibida", aprobacion: apr, pagado: 1000 });
  // Dos órdenes en dólares: un abono a una y el saldo de la otra.
  const sp = S.desdeCompras([a, b], [{ id: "a", monto: 30000, factura: "INV-881" }, { id: "b", monto: 3000 }], { mediante: "transferencia" });
  assert.equal(sp.beneficiario, "EL PASO COMMUNICATION SYSTEMS");
  assert.equal(sp.monto, 33000);
  assert.equal(sp.mediante, "transferencia");
  assert.equal(sp.concepto, "Compra: OC 20261013-01, OC 20261020-01");
  assert.deepEqual(sp.facturas, [
    { numero: "INV-881", monto: 30000, descripcion: "Orden de compra 20261013-01: abono (total de la orden $77,929.99)" },
    { numero: "", monto: 3000, descripcion: "Orden de compra 20261020-01: saldo (total de la orden $4,000.00)" },
  ]);
  assert.equal(sp.adjuntos.length, 1, "viajan los adjuntos de la orden");
  assert.deepEqual(sp.consta[0], { que: "Orden de compra 20261013-01 aprobada", por: "Alberto Yohros", fecha: "2026-10-13" });
  assert.deepEqual(S.validar(sp), [], "la solicitud que nace de compras pasa la validación de pagos");
  // Pago total de una.
  const total = S.desdeCompras([a], [{ id: "a", monto: 77929.99 }], { mediante: "transferencia" });
  assert.match(total.facturas[0].descripcion, /pago total$/);
  // En euros: el monto en B/. lo escribe quien la pide; las órdenes van en el concepto.
  const s = oc(SEPURA, { id: "s", numero: "20260917-01", estado: "enviada", aprobacion: apr });
  const eur = S.desdeCompras([s], [{ id: "s", monto: 25 }], { mediante: "transferencia", monto: 29.4 });
  assert.equal(eur.monto, 29.4);
  assert.deepEqual(eur.facturas, []);
  assert.equal(eur.concepto, "Compra: OC 20260917-01 €25.00 (pago total)");
  assert.deepEqual(S.validar(eur), []);
  // De dónde viene, para la pantalla de pagos.
  assert.equal(S.origenTxt({ tipo: "compras", numero: "OC 20261013-01" }), "Compras · OC 20261013-01");
  assert.equal(S.origenTxt({ tipo: "caja_gasto", numero: "CM-0007" }), "Caja menuda · CM-0007");
  assert.equal(S.origenTxt(null), "");
  assert.equal(S.MEDIANTE.transferencia, "TRANSFERENCIA");
});

const PROV_HYTERA = {
  nombre: "HYTERA PRUEBA, S.A. DE C.V.", tipo: "internacional", moneda: "USD", formato: "hytera", direccion: "Calle Uno 1\nCiudad", atencion: "Contacto Prueba",
  telefono: "+00 1", pago: "100% in advance", precios: "FOB", banco: "BENEFICIARY: HYTERA PRUEBA\nACCOUNT: 000-PRUEBA", lugar_firma: "Ciudad", comprador: "Comprador Prueba",
  comprador_tel: "000-0000", transporte: "air", observacion: "POC radios must have band 28",
};

test("C14 — el formulario de Hytera", () => {
  // El número, con su prefijo; y si al borrador le cambian el proveedor.
  assert.equal(C.numero("2026-12-23", 2, "hytera"), "AMPACE261223-02");
  assert.equal(C.renumerar("20261223-02", "hytera"), "AMPACE261223-02");
  assert.equal(C.renumerar("AMPACE261223-02", ""), "20261223-02");
  assert.equal(C.renumerar("AMPACE261223-02", "hytera"), "AMPACE261223-02");

  // El total en letras se calcula: no puede quedar el de otra orden.
  for (const [n, t] of [[12330, "TWELVE THOUSAND THREE HUNDRED THIRTY WITH 00/100"], [45381.5, "FORTY-FIVE THOUSAND THREE HUNDRED EIGHTY-ONE WITH 50/100"],
    [1717, "ONE THOUSAND SEVEN HUNDRED SEVENTEEN WITH 00/100"], [0.05, "ZERO WITH 05/100"], [1000019.99, "ONE MILLION NINETEEN WITH 99/100"],
    [110, "ONE HUNDRED TEN WITH 00/100"], [20.1, "TWENTY WITH 10/100"]]) assert.equal(C.enLetras(n), t);

  const base = { ...C.semillaDe(PROV_HYTERA), lineas: [{ parte: "MODELO-1", descripcion: "Radio PoC", cantidad: 30, precio: 411 }] };
  assert.equal(base.instrucciones, "POC radios must have band 28", "la observación, no las instrucciones de las demás de importación");
  assert.deepEqual(C.validar(base), []);
  const h = C.hoja(oc(base, { numero: "AMPACE261223-02", fecha: "2026-12-23" }), { hoy: "2026-12-24" });
  assert.equal(h.formato, "hytera");
  assert.equal(h.total_letras, C.enLetras(h.total));
  assert.equal(h.proveedor.nombre, "HYTERA PRUEBA, S.A. DE C.V.", "la razón social completa");
  assert.equal(h.firmante, "HYTERA PRUEBA, S.A. DE C.V.", "sin firmante propio, firma el proveedor");
  assert.equal(h.fecha_orden, "2026-12-23", "la fecha es la del número");

  // Sin los datos fijos no sale la orden, y dice cuáles faltan.
  assert.match(C.validar({ ...base, banco: "" })[0], /datos bancarios.*Proveedores/);
  assert.match(C.validar({ ...base, transporte: "" })[0], /cómo viaja/);
  assert.match(C.validar({ ...base, precios: "" })[0], /términos/);
  assert.match(C.validar({ ...base, itbms_pct: 7 })[0], /ITBMS/);
  assert.deepEqual(C.faltaEnFormulario({ nombre: "X" }).length, 7);

  // Una forma de pago larga sale entera, no cortada.
  const larga = "30% advance payment with the order, 70% balance payment before boarding, by wire transfer in dollars";
  assert.equal(C.hoja(oc({ ...C.semillaDe({ ...PROV_HYTERA, pago: larga }), lineas: base.lineas })).pago, larga);

  // Bodega no ve el banco; los demás proveedores no cambian.
  assert.equal(/banco|PRUEBA\\n|ACCOUNT/.test(JSON.stringify(C.paraBodega(oc(base)))), false);
  assert.equal(C.hoja(oc(EPCOM)).formato, "");
  assert.equal(C.contenido({ ...EPCOM, formato: "otro" }).formato, "");
  assert.equal(C.contenidoProveedor({ nombre: "X", formato: "hytera", formato_propio: true }).formato_propio, false);
});

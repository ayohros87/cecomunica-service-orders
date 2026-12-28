// Solicitudes de pago — la lógica pura (domain/solicitudesPago.js).
//
// Reglas: cuestionario y muestras de Cheila (contabilidad, 2026-11-26) y lo
// que pidió Alberto el 2026-11-27: revisión (Zuleika) y aprobación (Alberto)
// DENTRO del sistema, Vo.Bo. del director en papel sobre la hoja impresa,
// envío en lote (o una urgente) y un correo a quien le toca.
//
//   S1 — El recorrido: quién puede hacer qué en cada paso.
//   S2 — "Me toca" y en manos de quién está.
//   S3 — Quién revisa y quién aprueba: dos personas distintas; el Vo.Bo.
//        cambia de $5,000 hacia arriba.
//   S4 — El formulario: las facturas tienen que sumar lo que se pide pagar.
//   S5 — El monto en letras, con los tres montos de las muestras.
//   S6 — Lo que nace de caja menuda: el reembolso por ACH y la reposición.
//   S7 — La hoja: lo firmado en el sistema sale sellado; el Vo.Bo., en blanco.
//   S8 — Los correos: uno por envío, con el lote entero; el urgente lo dice.
//   S9 — El servidor usa la misma lógica que la pantalla.
//   S10 — El paquete impreso: media carta, portada del lote, carta completa;
//         la hora y el código de cada firma.
//   S11 — El cuadro para el banco: lo que contabilidad pega en el correo
//         para aprobar las ACH, con el total sumado por el sistema.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const S = require("../src/domain/solicitudesPago");

const cfg = { revisor_uid: "zul", aprobador_uid: "alb" };
const cheila = { uid: "che", rol: "contabilidad" };
const zuleika = { uid: "zul", rol: "administrador" };
const alberto = { uid: "alb", rol: "administrador" };
const tecnico = { uid: "mar", rol: "tecnico" };
const sp = (o = {}) => ({ id: "s1", numero: "SP-0001", estado: "borrador", beneficiario: "ZEGNATEX, S.A.", monto: 3373.16, mediante: "ach",
  concepto: "Alquiler de oficina 5A noviembre", preparado: { por_uid: "che", por_nombre: "Cheila Sánchez", at: new Date("2026-11-19T14:00:00Z") }, ...o });

test("S1 — el recorrido", () => {
  assert.deepEqual(S.acciones(sp(), cheila, cfg), ["editar", "enviar", "anular"]);
  // Enviada: contabilidad ya no la toca; solo quien revisa.
  assert.deepEqual(S.acciones(sp({ estado: "revision" }), cheila, cfg), []);
  assert.deepEqual(S.acciones(sp({ estado: "revision" }), zuleika, cfg), ["revisar", "devolver"]);
  assert.deepEqual(S.acciones(sp({ estado: "revision" }), alberto, cfg), [], "quien aprueba no se salta la revisión");
  // Revisada: solo quien aprueba.
  assert.deepEqual(S.acciones(sp({ estado: "aprobacion" }), alberto, cfg), ["aprobar", "devolver"]);
  assert.deepEqual(S.acciones(sp({ estado: "aprobacion" }), zuleika, cfg), [], "quien revisa no aprueba");
  assert.deepEqual(S.acciones(sp({ estado: "aprobacion" }), cheila, cfg), []);
  // Aprobada: contabilidad imprime y anota el Vo.Bo.; después paga.
  assert.deepEqual(S.acciones(sp({ estado: "aprobada" }), cheila, cfg), ["imprimir", "vobo"]);
  assert.deepEqual(S.acciones(sp({ estado: "por_pagar" }), cheila, cfg), ["imprimir", "pagar"]);
  assert.deepEqual(S.acciones(sp({ estado: "pagada" }), cheila, cfg), ["imprimir"]);
  assert.deepEqual(S.acciones(sp({ estado: "anulada" }), cheila, cfg), []);
  // Información financiera: nadie más.
  for (const estado of Object.keys(S.ESTADOS)) assert.deepEqual(S.acciones(sp({ estado }), tecnico, cfg), [], estado);
  assert.deepEqual(S.acciones(null, cheila, cfg), []);
  assert.deepEqual(S.acciones(sp(), null, cfg), []);
  // Sin configurar nadie puede revisar ni aprobar.
  assert.deepEqual(S.acciones(sp({ estado: "revision" }), zuleika, {}), []);
  assert.ok(S.puedePreparar("contabilidad") && S.puedePreparar("administrador") && !S.puedePreparar("vendedor"));
});

test("S2 — me toca, y en manos de quién está", () => {
  assert.ok(S.meToca(sp(), cheila, cfg));
  assert.ok(S.meToca(sp({ estado: "revision" }), zuleika, cfg));
  assert.ok(!S.meToca(sp({ estado: "revision" }), alberto, cfg));
  assert.ok(!S.meToca(sp({ estado: "revision" }), cheila, cfg));
  assert.ok(S.meToca(sp({ estado: "aprobacion" }), alberto, cfg));
  assert.ok(S.meToca(sp({ estado: "aprobada" }), cheila, cfg) && S.meToca(sp({ estado: "por_pagar" }), cheila, cfg));
  assert.ok(!S.meToca(sp({ estado: "aprobada" }), alberto, cfg), "lo que espera el Vo.Bo. es trabajo de contabilidad");
  assert.ok(S.meToca(sp({ estado: "aprobada", preparado: { por_uid: "alb" } }), alberto, cfg), "…salvo que la haya preparado él");
  // Lo que prepara quien revisa: su borrador le toca; aprobado, lo sigue contabilidad.
  const suya = (estado) => sp({ estado, preparado: { por_uid: "zul" } });
  assert.ok(S.meToca(suya("borrador"), zuleika, cfg));
  for (const estado of ["aprobada", "por_pagar"]) {
    assert.ok(!S.meToca(suya(estado), zuleika, cfg), `${estado}: sale de la lista de quien revisa`);
    assert.ok(S.meToca(suya(estado), cheila, cfg), `${estado}: le toca a contabilidad`);
    assert.ok(S.acciones(suya(estado), zuleika, cfg).length > 1, "si la busca, la puede seguir");
  }
  assert.ok(S.sigueContabilidad(suya("aprobada"), cfg));
  assert.ok(!S.sigueContabilidad(sp(), cfg) && !S.sigueContabilidad(suya("aprobada"), {}) && !S.sigueContabilidad({}, {}));
  assert.ok(!S.meToca(sp({ estado: "pagada" }), cheila, cfg));
  assert.ok(!S.meToca(sp(), tecnico, cfg));
  const nombres = { zul: "Zuleika Diaz", alb: "Alberto Yohros" };
  assert.equal(S.esperaA(sp(), cfg, nombres), "Sin enviar");
  assert.match(S.esperaA(sp({ devolucion: { por_nombre: "Zuleika Diaz", motivo: "x" } }), cfg, nombres), /Devuelta por Zuleika Diaz/);
  assert.equal(S.esperaA(sp({ estado: "revision" }), cfg, nombres), "Espera la revisión de Zuleika Diaz");
  assert.equal(S.esperaA(sp({ estado: "aprobacion" }), cfg, nombres), "Espera la aprobación de Alberto Yohros");
  assert.equal(S.esperaA(sp({ estado: "aprobada" }), cfg, nombres), "Imprimir y llevar al Vo.Bo. de Sr. Joseph Bettsack");
  assert.equal(S.esperaA(sp({ estado: "por_pagar" }), cfg, nombres), "Lista para pagar");
});

test("S3 — quién revisa, quién aprueba y quién pone el Vo.Bo.", () => {
  assert.ok(S.configLista(cfg));
  assert.ok(!S.configLista({}), "sin configurar no se envía nada");
  assert.ok(!S.configLista({ revisor_uid: "zul" }));
  assert.ok(!S.configLista({ revisor_uid: "zul", aprobador_uid: "zul" }), "dos pares de ojos: no puede ser la misma persona");
  assert.equal(S.config({ revisor_uid: "con espacios" }).revisor_uid, null);
  const c = S.config({});
  assert.deepEqual([c.vobo_nombre, c.vobo_mayor_desde, c.vobo_mayor_nombre], ["Sr. Joseph Bettsack", 5000, "Sr. Michael Bettsack"]);
  // "Desde 5,000.00 hacia arriba cambia de firma" (Cheila).
  assert.equal(S.voboDe(sp({ monto: 4999.99 }), {}), "Sr. Joseph Bettsack");
  assert.equal(S.voboDe(sp({ monto: 5000 }), {}), "Sr. Michael Bettsack");
  assert.equal(S.voboDe(sp({ monto: 800 }), { vobo_nombre: "Otro", vobo_mayor_desde: 500, vobo_mayor_nombre: "El de arriba" }), "El de arriba");
  assert.equal(S.numero(7), "SP-0007");
  assert.equal(S.numeroLote(12), "LT-0012");
});

test("S4 — el formulario", () => {
  const base = { beneficiario: "ZEGNATEX, S.A.", monto: "3,373.16", mediante: "ach", concepto: "Alquiler de oficina 5A noviembre", mes: "2026-11",
    facturas: [{ numero: "INV07105", monto: "3373.16", descripcion: "Alquiler noviembre" }], adjuntos: [{ path: "a/b.pdf", tipo: "application/pdf", nombre: "factura.pdf" }] };
  assert.deepEqual(S.validar(base), []);
  assert.match(S.validar({ ...base, beneficiario: "" })[0], /a quién se le paga/);
  assert.match(S.validar({ ...base, monto: "", facturas: [] })[0], /monto/);
  assert.match(S.validar({ ...base, mediante: "efectivo" })[0], /ACH, con cheque o por transferencia/);
  assert.match(S.validar({ ...base, concepto: "x" })[0], /concepto/);
  assert.match(S.validar({ ...base, mes: "2026-13" })[0], /mes/);
  // Las facturas tienen que sumar lo que se pide pagar, al centavo.
  assert.match(S.validar({ ...base, monto: "3373.15" })[0], /Las facturas suman \$3,373\.16 y la solicitud dice \$3,373\.15/);
  assert.match(S.validar({ ...base, facturas: [{ numero: "A", monto: "" }] })[0], /Cada factura lleva su monto/);
  assert.deepEqual(S.validar({ ...base, monto: 85.24, facturas: [{ numero: "1", monto: 39.13 }, { numero: "2", monto: 46.11 }] }), []);
  // Sin detallar facturas también vale (el monto se escribe a mano).
  assert.deepEqual(S.validar({ ...base, facturas: [] }), []);
  assert.match(S.validar({ ...base, facturas: Array.from({ length: 21 }, () => ({ monto: 1 })) })[0], /Máximo 20 facturas/);
  assert.ok(S.validar(null).length >= 4);
  // Lo que se guarda: limpio, sin campos de más.
  const c = S.contenido({ ...base, beneficiario: "  ZEGNATEX,   S.A. ", estado: "pagada", numero: "SP-9999" });
  assert.equal(c.beneficiario, "ZEGNATEX, S.A.");
  assert.equal(c.monto, 3373.16);
  assert.deepEqual(Object.keys(c).sort(), ["adjuntos", "beneficiario", "concepto", "facturas", "mediante", "mes", "monto", "solicitado_por"]);
});

test("S5 — el monto en letras", () => {
  // Los tres de las muestras de Cheila.
  assert.equal(S.enLetras(183.18), "CIENTO OCHENTA Y TRES CON 18/100");
  assert.equal(S.enLetras(3373.16), "TRES MIL TRESCIENTOS SETENTA Y TRES CON 16/100");
  assert.equal(S.enLetras(85.24), "OCHENTA Y CINCO CON 24/100");
  const casos = {
    0.05: "CERO CON 05/100", 1: "UNO CON 00/100", 16.82: "DIECISÉIS CON 82/100", 21: "VEINTIUNO CON 00/100",
    31: "TREINTA Y UNO CON 00/100", 100: "CIEN CON 00/100", 101: "CIENTO UNO CON 00/100", 111: "CIENTO ONCE CON 00/100",
    500: "QUINIENTOS CON 00/100", 1000: "MIL CON 00/100", 1001: "MIL UNO CON 00/100", 1100: "MIL CIEN CON 00/100",
    5200: "CINCO MIL DOSCIENTOS CON 00/100", 21000: "VEINTIÚN MIL CON 00/100", 31021.5: "TREINTA Y UN MIL VEINTIUNO CON 50/100",
    999999.99: "NOVECIENTOS NOVENTA Y NUEVE MIL NOVECIENTOS NOVENTA Y NUEVE CON 99/100",
  };
  for (const [n, letras] of Object.entries(casos)) assert.equal(S.enLetras(Number(n)), letras, n);
  for (const malo of [-1, 1000000, NaN, "abc", null, ""]) assert.equal(S.enLetras(malo), "", String(malo));
  assert.equal(S.fechaLarga("2026-11-18"), "18 de noviembre de 2026");
  assert.equal(S.fechaLarga("18/11/2026"), "");
  assert.equal(S.dinero(3373.16), "$3,373.16");
});

test("S6 — lo que nace de caja menuda", () => {
  // El reembolso de combustible de Víctor (muestra): pasa del tope, va por ACH.
  const g = { numero: "CM-0007", tipo: "reembolso", via: "ach", estado: "aprobado", monto: 85.24, categoria: "Combustible",
    concepto: "56 litros de diésel, la tarjeta no tenía saldo", proveedor: "Petróleos Delta", factura_numero: "100078405", fecha_gasto: "2026-11-12",
    solicitante_nombre: "Victor Mariche", created_at: new Date("2026-11-12T13:35:00Z"), recibos: [{ path: "caja_menuda_recibos/vic/1-a.jpg", tipo: "image/jpeg", nombre: "f.jpg" }],
    aprobacion: { por_nombre: "Alberto Yohros", at: new Date("2026-11-13T15:00:00Z") } };
  const d = S.desdeGasto(g);
  assert.equal(d.beneficiario, "Victor Mariche");
  assert.equal(d.solicitado_por, "Victor Mariche");
  assert.equal(d.monto, 85.24);
  assert.equal(d.mediante, "ach");
  assert.match(d.concepto, /^Reembolso: 56 litros/);
  assert.deepEqual(d.facturas, [{ numero: "100078405", monto: 85.24, descripcion: "56 litros de diésel, la tarjeta no tenía saldo · Petróleos Delta · Combustible · 12/11/2026" }]);
  assert.equal(d.adjuntos.length, 1, "la factura que subió va de respaldo");
  // Lo que ya consta: quién pidió y el visto bueno del jefe (día de Panamá).
  assert.deepEqual(d.consta, [{ que: "Pedido", por: "Victor Mariche", fecha: "2026-11-12" }, { que: "Visto bueno del jefe", por: "Alberto Yohros", fecha: "2026-11-13" }]);
  assert.deepEqual(S.validar(d), [], "lo que arma el servidor pasa su propia validación");

  // La reposición: cheque a nombre de quien custodia, con el proceso completo
  // (Alberto, 2026-11-30): nada la marca para saltarse el Vo.Bo.
  const r = { tipo: "reposicion", numero: "REP-0001", fecha: "2026-11-18", total: 183.18, desde: "CM-0001", hasta: "CM-0024", created_by_nombre: "Cheila Sánchez",
    items: [{ numero: "CM-0001", fecha: "2026-10-22", beneficiario: "Reynaldo Cruz", categoria: "Peaje", concepto: "Panapass", aprobo: "Victor Mariche", monto: 10 }] };
  const dr = S.desdeReposicion(r);
  assert.equal(dr.beneficiario, "Cheila Sánchez");
  assert.equal(dr.mediante, "cheque");
  assert.equal(dr.monto, 183.18);
  assert.equal(dr.concepto, "Reembolso de caja menuda CM-0001 al CM-0024");
  assert.ok(!("sin_vobo" in dr));
  assert.equal(S.voboDe(dr, {}), "Sr. Joseph Bettsack");
  assert.equal(dr.recibos.length, 1);
  assert.equal(dr.recibos[0].aprobo, "Victor Mariche");
  assert.deepEqual(S.validar(dr), []);
});

test("S7 — la hoja", () => {
  const lista = sp({
    estado: "aprobada", urgente: true, facturas: [{ numero: "INV07105", monto: 3373.16, descripcion: "Alquiler noviembre" }],
    envio: { por_nombre: "Cheila Sánchez", at: new Date("2026-11-19T15:00:00Z") },
    revision: { por_nombre: "Zuleika Diaz", at: new Date("2026-11-19T18:00:00Z"), codigo: "FXVKMA" },
    aprobacion: { por_nombre: "Alberto Yohros", at: new Date("2026-11-20T20:14:00Z"), codigo: "AH8RU4" },
    lote: "LT-0001", origen: { tipo: "compras", numero: "OC 0034" }, adjuntos: [{ path: "a" }, { path: "b" }],
  });
  const h = S.hoja(lista, cfg, { hoy: "2026-11-27" });
  assert.equal(h.ref, "SP-0001");
  assert.equal(h.id, "s1", "el id va al QR que abre la solicitud");
  assert.equal(h.lote, "LT-0001");
  assert.equal(h.origen, "Compras · OC 0034");
  assert.equal(h.adjuntos, 2);
  assert.equal(h.fecha, "2026-11-19", "la fecha es la del envío, no la del día en que se imprime");
  assert.equal(h.letras, "TRES MIL TRESCIENTOS SETENTA Y TRES CON 16/100");
  assert.equal(h.mediante, "ACH");
  assert.equal(h.urgente, true);
  assert.deepEqual(h.detalle, [{ factura: "INV07105", monto: 3373.16, descripcion: "Alquiler noviembre" }]);
  // Preparado, revisado y aprobado ya están firmados en el sistema: día, hora
  // de Panamá y el código que dio el servidor (si es de antes del código, sin él).
  // El Vo.Bo. va a mano.
  assert.deepEqual(h.firmas, [
    { rol: "Preparado por", nombre: "Cheila Sánchez", fecha: "19/11/2026", hora: "9:00 a. m.", codigo: "" },
    { rol: "Revisado por", nombre: "Zuleika Diaz", fecha: "19/11/2026", hora: "1:00 p. m.", codigo: "FXV-KMA" },
    { rol: "Aprobado", nombre: "Alberto Yohros", fecha: "20/11/2026", hora: "3:14 p. m.", codigo: "AH8-RU4" },
    { rol: "Vo.Bo.", nombre: "Sr. Joseph Bettsack", fecha: "", hora: "", codigo: "" },
  ]);
  // Lo que ya está en las firmas no se repite abajo.
  assert.deepEqual(h.consta, []);
  // De $5,000 hacia arriba firma el otro director.
  assert.equal(S.hoja({ ...lista, monto: 5200 }, cfg).firmas[3].nombre, "Sr. Michael Bettsack");
  // Sin revisar todavía: la casilla sale con la raya para firmar.
  const cruda = S.hoja(sp(), cfg, { hoy: "2026-11-27" });
  assert.equal(cruda.firmas[1].fecha, "");
  assert.equal(cruda.firmas[2].nombre, "");
  // La de caja: "Solicitado por" quien pidió (con la fecha del pedido), y
  // consta el visto bueno del jefe y quién preparó la solicitud.
  const deCaja = S.hoja(sp({ solicitado_por: "Victor Mariche", consta: [{ que: "Pedido", por: "Victor Mariche", fecha: "2026-11-12" }, { que: "Visto bueno del jefe", por: "Alberto Yohros", fecha: "2026-11-13" }] }), cfg);
  assert.deepEqual(deCaja.firmas[0], { rol: "Solicitado por", nombre: "Victor Mariche", fecha: "12/11/2026", hora: "", codigo: "" });
  assert.deepEqual(deCaja.consta.map((c) => c.que), ["Visto bueno del jefe", "Solicitud preparada"]);
  assert.equal(deCaja.consta[1].hora, "9:00 a. m.");
  // La reposición: las cuatro casillas, como cualquier otra, y sus recibos.
  const rep = S.hoja(sp({ mediante: "cheque", recibos: [{ numero: "CM-0001", monto: 10 }] }), cfg);
  assert.deepEqual(rep.firmas.map((f) => f.rol), ["Preparado por", "Revisado por", "Aprobado", "Vo.Bo."]);
  assert.equal(rep.mediante, "CHEQUE");
  assert.equal(rep.recibos.length, 1);
  // Pagada y reimpresa: dice con qué referencia salió.
  const pagada = S.hoja(sp({ estado: "pagada", pago: { por_nombre: "Cheila Sánchez", metodo: "ach", referencia: "778899", fecha: "2026-11-21", at: new Date("2026-11-21T15:00:00Z") } }), cfg);
  assert.deepEqual(pagada.consta[pagada.consta.length - 1], { que: "Pagada (ACH 778899)", por: "Cheila Sánchez", fecha: "2026-11-21", hora: "", codigo: "" });
});

test("S10 — el paquete impreso: media carta, portada y carta completa", () => {
  // La hora y el código, como salen en el papel.
  assert.equal(S.horaPanama(Date.UTC(2026, 11, 10, 5, 5)), "12:05 a. m.");
  assert.equal(S.horaPanama(Date.UTC(2026, 11, 10, 17, 0)), "12:00 p. m.");
  assert.equal(S.horaPanama(0), "");
  assert.equal(S.codigoTxt("AH8RU4"), "AH8-RU4");
  assert.equal(S.codigoTxt("ah8ru4"), "");
  assert.equal(S.codigoTxt(undefined), "");
  assert.equal(S.CODIGO_LETRAS.length, 32);
  assert.ok(!/[01IO]/.test(S.CODIGO_LETRAS), "sin 0/O ni 1/I, que se confunden en papel");

  const fac = (n) => Array.from({ length: n }, (_, i) => ({ numero: `F${i}`, monto: 1, descripcion: "x" }));
  const h = (o) => S.hoja(sp(o), cfg);
  // Cabe en media carta: sin recibos y hasta 6 renglones (facturas + lo que consta).
  assert.ok(S.cabeEnMedia(h({ facturas: fac(6) })));
  assert.ok(!S.cabeEnMedia(h({ facturas: fac(7) })));
  assert.ok(!S.cabeEnMedia(h({ facturas: fac(5), consta: [{ que: "a", por: "b", fecha: "" }, { que: "c", por: "d", fecha: "" }] })));
  assert.ok(!S.cabeEnMedia(h({ recibos: [{ numero: "CM-0001", monto: 10 }] })), "la reposición, con su lista de recibos, en carta completa");

  // Una sola: sin portada, media hoja.
  const uno = S.paquete([h({ numero: "SP-0001" })]);
  assert.equal(uno.portada, "");
  assert.equal(uno.hojas, 1);
  assert.deepEqual(uno.paginas.map((p) => p.tamano), ["media"]);

  // Un lote de 14 (como LT-0001): portada + 14 mitades = 8 hojas, no 14.
  const lote = Array.from({ length: 14 }, (_, i) => h({ numero: `SP-${String(i + 1).padStart(4, "0")}`, monto: 10 }));
  const p14 = S.paquete(lote);
  assert.equal(p14.portada, "media");
  assert.equal(p14.hojas, 8);
  assert.equal(p14.total, 140);
  assert.deepEqual(p14.paginas[0].piezas.map((x) => x.tipo), ["portada", "solicitud"]);
  assert.equal(p14.paginas[7].piezas.length, 1, "la última mitad queda sola");
  assert.deepEqual(p14.paginas.flatMap((p) => p.piezas).filter((x) => x.h).map((x) => x.n), Array.from({ length: 14 }, (_, i) => i + 1));

  // Las completas van al final, y el orden del paquete es el de la portada.
  const rep = h({ numero: "SP-0002", recibos: [{ numero: "CM-0001", monto: 10 }] });
  const mixto = S.paquete([h({ numero: "SP-0001" }), rep, h({ numero: "SP-0003" })]);
  assert.deepEqual(mixto.orden.map((x) => x.ref), ["SP-0001", "SP-0003", "SP-0002"]);
  assert.deepEqual(mixto.paginas.map((p) => `${p.tamano}:${p.piezas.map((x) => x.tipo === "portada" ? "portada" : x.h.ref).join("+")}`),
    ["media:portada+SP-0001", "media:SP-0003", "completa:SP-0002"]);
  assert.equal(mixto.hojas, 3);
  // 70 recibos no caben en una carta: se cuenta la hoja de más.
  assert.equal(S.paquete([h({ recibos: Array.from({ length: 70 }, () => ({ numero: "CM", monto: 1 })) })]).hojas, 2);

  // Más de 16: la portada sale en carta completa.
  const grande = S.paquete(Array.from({ length: 17 }, (_, i) => h({ numero: `SP-${i}` })));
  assert.equal(grande.portada, "completa");
  assert.deepEqual(grande.paginas[0], { tamano: "completa", piezas: [{ tipo: "portada" }] });
  assert.equal(grande.hojas, 1 + 9);
  assert.deepEqual(S.paquete([]).paginas, []);
});

test("S12 — lo que envía quien revisa va directo a aprobación", () => {
  // Zuleika, 2026-12-14: no se revisa a sí misma.
  assert.equal(S.saltaRevision(zuleika, cfg), true);
  assert.equal(S.saltaRevision(cheila, cfg), false);
  assert.equal(S.saltaRevision(alberto, cfg), false, "quien aprueba sigue pasando por la revisión");
  assert.equal(S.saltaRevision(zuleika, {}), false, "sin configurar, nadie se la salta");
  assert.equal(S.saltaRevision({ rol: "administrador" }, cfg), false);
  const una = S.aviso("aprobacion", [sp()], { por: "Zuleika Diaz", directo: true });
  assert.equal(una.asunto, "Por aprobar · SP-0001: ZEGNATEX, S.A. $3,373.16");
  assert.equal(una.intro, "Zuleika Diaz te envió una solicitud de pago para aprobar. Como la envió quien revisa, ya va revisada.");
  const dos = S.aviso("aprobacion", [sp(), sp({ id: "s2" })], { por: "Zuleika Diaz", directo: true, urgente: true });
  assert.match(dos.intro, /te envió 2 solicitudes de pago para aprobar, con urgencia\. Como las envió quien revisa, ya van revisadas\.$/);
});

test("S8 — los correos", () => {
  const a = sp();
  const b = sp({ id: "s2", numero: "SP-0002", beneficiario: "CABLE & WIRELESS", monto: 420.5, concepto: "Internet noviembre" });
  // El lote llega entero, en un solo correo, con su total.
  const rev = S.aviso("revision", [a, b], { por: "Cheila Sánchez" });
  assert.equal(rev.asunto, "Por revisar · 2 solicitudes de pago ($3,793.66)");
  assert.match(rev.intro, /Cheila Sánchez te envió 2 solicitudes de pago para revisar\./);
  assert.equal(rev.n, 2);
  assert.equal(rev.total, 3793.66);
  assert.deepEqual(rev.filas[1], ["SP-0002", "CABLE & WIRELESS — Internet noviembre", "$420.50"]);
  assert.equal(rev.cta.path, "/pagos/index.html?ver=mias");
  // Una sola, urgente: lo dice el asunto.
  const urg = S.aviso("revision", [a], { por: "Cheila Sánchez", urgente: true });
  assert.equal(urg.asunto, "URGENTE · Por revisar · SP-0001: ZEGNATEX, S.A. $3,373.16");
  assert.match(urg.intro, /con urgencia/);
  // La urgencia acompaña a la solicitud en los pasos siguientes.
  assert.match(S.aviso("aprobacion", [sp({ urgente: true })], { por: "Zuleika Diaz" }).asunto, /^URGENTE · Por aprobar · SP-0001/);
  const apr = S.aviso("aprobacion", [a, b], { por: "Zuleika Diaz" });
  assert.equal(apr.asunto, "Por aprobar · 2 solicitudes de pago ($3,793.66)");
  assert.match(apr.intro, /Zuleika Diaz ya revisó estas 2 solicitudes de pago\. Falta tu aprobación\./);
  // Aprobadas: a contabilidad, para el Vo.Bo.
  assert.match(S.aviso("aprobada", [a, b], { por: "Alberto Yohros" }).intro, /Imprime la hoja y llévala al Vo\.Bo\./);
  // Devuelta: con el motivo.
  const dev = S.aviso("devuelta", [a], { por: "Zuleika Diaz", motivo: "Falta la orden de compra" });
  assert.equal(dev.asunto, "Devuelta · SP-0001: ZEGNATEX, S.A. $3,373.16");
  assert.match(dev.intro, /Zuleika Diaz devolvió la solicitud: Falta la orden de compra/);
  assert.equal(S.aviso("revision", [], {}), null);
  assert.equal(S.aviso("otra", [a], {}), null);
});

test("S9 — el servidor usa la misma lógica que la pantalla", () => {
  const raiz = path.join(__dirname, "..", "..");
  const pantalla = fs.readFileSync(path.join(raiz, "public", "js", "domain", "solicitudesPago.js"), "utf8");
  const servidor = fs.readFileSync(path.join(raiz, "functions", "src", "domain", "solicitudesPago.js"), "utf8");
  assert.equal(servidor, pantalla, "functions/src/domain/solicitudesPago.js tiene que ser copia exacta de public/js/domain/solicitudesPago.js");
});

test("S11 — el cuadro para el banco", () => {
  // Filas como las del 2026-12-10 (SP-0002, SP-0009, SP-0016, SP-0018).
  const blue = sp({ id: "a", numero: "SP-0002", beneficiario: "BLUE POWER ELECTRONICS, S.A.", monto: 82.55, concepto: "COMPRA MATERIALES PARA INSTALACIONES A CLIENTES",
    facturas: [{ numero: "101901", monto: 1 }, { numero: "102528", monto: 1 }, { numero: "103179", monto: 80.55 }] });
  const cw = sp({ id: "b", numero: "SP-0009", beneficiario: "CABLE & WIRELESS PANAMA, S.A.", monto: 1280.18, concepto: "CELULAR CORPORATIVO",
    facturas: [{ numero: "3017002194533", monto: 1280.18 }] });
  const zul = sp({ id: "c", numero: "SP-0016", beneficiario: "ZULEIKA DIAZ", monto: 102.85, concepto: "INSUMOS PARA USO EN LA COCINA",
    facturas: [{ numero: "S/N", monto: 50 }, { numero: "S/N", monto: 52.85 }] });
  const tr = sp({ id: "d", numero: "SP-0018", beneficiario: "C COMUNICA, S.A.", monto: 8000, concepto: "TRANSFERENCIA DE FONDOS A LA CUENTA DE PLANILLA" });
  const cheque = sp({ id: "e", numero: "SP-0005", mediante: "cheque", monto: 5200 });

  // La descripción: el concepto y los números de factura que no estén ya en él (sin los S/N).
  assert.equal(S.descripcionBanco(cw), "CELULAR CORPORATIVO · Factura No. 3017002194533");
  assert.equal(S.descripcionBanco(blue), "COMPRA MATERIALES PARA INSTALACIONES A CLIENTES · Facturas No. 101901, 102528, 103179");
  assert.equal(S.descripcionBanco(zul), "INSUMOS PARA USO EN LA COCINA");
  assert.equal(S.descripcionBanco({ ...cw, concepto: "Factura No. 3017002194533 celular" }), "Factura No. 3017002194533 celular");

  // En el orden de su número; solo las ACH; el total lo suma el sistema (todas las filas).
  const c = S.cuadroBanco([tr, cheque, zul, cw, blue], { hoy: "2026-12-10", por: "Cheila Sánchez" });
  assert.equal(c.de, "Cheila Sánchez");
  assert.equal(c.asunto, "Aprobación ACH del 10 de diciembre de 2026");
  assert.deepEqual(c.filas.map((f) => `${f.n} ${f.numero} ${f.monto}`), ["1 SP-0002 82.55", "2 SP-0009 1280.18", "3 SP-0016 102.85", "4 SP-0018 8000"]);
  assert.equal(c.total, 9465.58);
  assert.deepEqual(c.fuera, [{ numero: "SP-0005", mediante: "CHEQUE" }], "el cheque no entra: se avisa");
  // En texto, con tabuladores (se pega en el correo o en Excel).
  const lineas = c.plano.split("\n");
  assert.equal(lineas[0], "De: Cheila Sánchez");
  assert.equal(lineas[1], "Asunto: Aprobación ACH del 10 de diciembre de 2026");
  assert.equal(lineas[3], "\tProveedor\tMonto\tDescripción");
  assert.equal(lineas[5], "2\tCABLE & WIRELESS PANAMA, S.A.\t1,280.18\tCELULAR CORPORATIVO · Factura No. 3017002194533");
  assert.equal(lineas[lineas.length - 1], "\tTotal a transferir\t9,465.58\t");
  assert.deepEqual(S.cuadroBanco([], {}).filas, []);
});

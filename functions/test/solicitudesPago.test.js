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
  // La reposición de caja menuda va sin Vo.Bo.
  assert.ok(S.llevaVobo(sp()) && !S.llevaVobo(sp({ sin_vobo: true })));
  assert.equal(S.voboDe(sp({ sin_vobo: true }), {}), "");
  assert.equal(S.numero(7), "SP-0007");
  assert.equal(S.numeroLote(12), "LT-0012");
});

test("S4 — el formulario", () => {
  const base = { beneficiario: "ZEGNATEX, S.A.", monto: "3,373.16", mediante: "ach", concepto: "Alquiler de oficina 5A noviembre", mes: "2026-11",
    facturas: [{ numero: "INV07105", monto: "3373.16", descripcion: "Alquiler noviembre" }], adjuntos: [{ path: "a/b.pdf", tipo: "application/pdf", nombre: "factura.pdf" }] };
  assert.deepEqual(S.validar(base), []);
  assert.match(S.validar({ ...base, beneficiario: "" })[0], /a quién se le paga/);
  assert.match(S.validar({ ...base, monto: "", facturas: [] })[0], /monto/);
  assert.match(S.validar({ ...base, mediante: "efectivo" })[0], /ACH o con cheque/);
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
  assert.ok(S.llevaVobo(d));

  // La reposición (muestra): cheque a nombre de quien custodia, sin Vo.Bo.
  const r = { tipo: "reposicion", numero: "REP-0001", fecha: "2026-11-18", total: 183.18, desde: "CM-0001", hasta: "CM-0024", created_by_nombre: "Cheila Sánchez",
    items: [{ numero: "CM-0001", fecha: "2026-10-22", beneficiario: "Reynaldo Cruz", categoria: "Peaje", concepto: "Panapass", aprobo: "Victor Mariche", monto: 10 }] };
  const dr = S.desdeReposicion(r);
  assert.equal(dr.beneficiario, "Cheila Sánchez");
  assert.equal(dr.mediante, "cheque");
  assert.equal(dr.monto, 183.18);
  assert.equal(dr.concepto, "Reembolso de caja menuda CM-0001 al CM-0024");
  assert.equal(dr.sin_vobo, true);
  assert.equal(dr.recibos.length, 1);
  assert.equal(dr.recibos[0].aprobo, "Victor Mariche");
  assert.deepEqual(S.validar(dr), []);
});

test("S7 — la hoja", () => {
  const lista = sp({
    estado: "aprobada", urgente: true, facturas: [{ numero: "INV07105", monto: 3373.16, descripcion: "Alquiler noviembre" }],
    envio: { por_nombre: "Cheila Sánchez", at: new Date("2026-11-19T15:00:00Z") },
    revision: { por_nombre: "Zuleika Diaz", at: new Date("2026-11-19T18:00:00Z") },
    aprobacion: { por_nombre: "Alberto Yohros", at: new Date("2026-11-20T14:00:00Z") },
  });
  const h = S.hoja(lista, cfg, { hoy: "2026-11-27" });
  assert.equal(h.ref, "SP-0001");
  assert.equal(h.fecha, "2026-11-19", "la fecha es la del envío, no la del día en que se imprime");
  assert.equal(h.letras, "TRES MIL TRESCIENTOS SETENTA Y TRES CON 16/100");
  assert.equal(h.mediante, "ACH");
  assert.equal(h.urgente, true);
  assert.deepEqual(h.detalle, [{ factura: "INV07105", monto: 3373.16, descripcion: "Alquiler noviembre" }]);
  // Preparado, revisado y aprobado ya están firmados en el sistema; el Vo.Bo. va a mano.
  assert.deepEqual(h.firmas, [
    { rol: "Preparado por", nombre: "Cheila Sánchez", sello: "En el sistema · 19/11/2026" },
    { rol: "Revisado por", nombre: "Zuleika Diaz", sello: "En el sistema · 19/11/2026" },
    { rol: "Aprobado", nombre: "Alberto Yohros", sello: "En el sistema · 20/11/2026" },
    { rol: "Vo.Bo.", nombre: "Sr. Joseph Bettsack", sello: "" },
  ]);
  assert.deepEqual(h.consta.map((c) => c.que), ["Preparada", "Revisada", "Aprobada"]);
  // De $5,000 hacia arriba firma el otro director.
  assert.equal(S.hoja({ ...lista, monto: 5200 }, cfg).firmas[3].nombre, "Sr. Michael Bettsack");
  // Sin revisar todavía: la casilla sale con la raya para firmar.
  const cruda = S.hoja(sp(), cfg, { hoy: "2026-11-27" });
  assert.equal(cruda.firmas[1].sello, "");
  assert.equal(cruda.firmas[2].nombre, "");
  // La de caja: "Solicitado por" quien pidió, y consta el visto bueno del jefe.
  const deCaja = S.hoja(sp({ solicitado_por: "Victor Mariche", consta: [{ que: "Pedido", por: "Victor Mariche", fecha: "2026-11-12" }, { que: "Visto bueno del jefe", por: "Alberto Yohros", fecha: "2026-11-13" }] }), cfg);
  assert.deepEqual(deCaja.firmas[0], { rol: "Solicitado por", nombre: "Victor Mariche", sello: "En el sistema · 12/11/2026" });
  assert.deepEqual(deCaja.consta.map((c) => c.que), ["Pedido", "Visto bueno del jefe", "Solicitud preparada"]);
  // La reposición: tres casillas, sin Vo.Bo., con sus recibos.
  const rep = S.hoja(sp({ sin_vobo: true, mediante: "cheque", recibos: [{ numero: "CM-0001", monto: 10 }] }), cfg);
  assert.deepEqual(rep.firmas.map((f) => f.rol), ["Preparado por", "Revisado por", "Aprobado"]);
  assert.equal(rep.mediante, "CHEQUE");
  assert.equal(rep.recibos.length, 1);
  // Pagada y reimpresa: dice con qué referencia salió.
  const pagada = S.hoja(sp({ estado: "pagada", pago: { por_nombre: "Cheila Sánchez", metodo: "ach", referencia: "778899", fecha: "2026-11-21", at: new Date("2026-11-21T15:00:00Z") } }), cfg);
  assert.deepEqual(pagada.consta[pagada.consta.length - 1], { que: "Pagada (ACH 778899)", por: "Cheila Sánchez", fecha: "2026-11-21" });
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
  // Aprobadas: a contabilidad, para el Vo.Bo. (o directo a pagar si no lo lleva).
  assert.match(S.aviso("aprobada", [a, b], { por: "Alberto Yohros" }).intro, /Imprime la hoja y llévala al Vo\.Bo\./);
  assert.match(S.aviso("aprobada", [sp({ sin_vobo: true })], { por: "Alberto Yohros" }).intro, /Ya se puede pagar\./);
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

// La copia firmada del cliente: a quién va, qué dice el correo y qué trae el
// PDF (domain/constanciaFirma.js — 2026-11-30). Sin red ni credenciales.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const C = require("../src/domain/constanciaFirma");

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const FIRMADO = new Date("2026-11-30T15:32:00Z"); // 10:32 a. m. en Panamá
const solicitud = (extra = {}) => ({
  estado: "activado", contrato_doc_id: "c1", contrato_id: "ALQ20261130-01",
  cliente_id: "cli1", cliente_nombre: "ACME, S.A.", hash: "a".repeat(64),
  representante: { nombre: "Ana Pérez", cedula: "8-712-1043", doc_tipo: "cedula" },
  declaracion: "Declaro que he leído el contrato ALQ20261130-01 COMPLETO y acepto sus términos.",
  resumen: { tipo_contrato: "Alquiler", duracion: "18 meses", total_mensual: 75, primer_pago: 75, itbms_label: "ITBMS (7%)",
    equipos: [{ modelo: "PNC360S", cantidad: 3, precio: 25 }], cargos: [] },
  documento: { texto_version: "v2-test", inventario_html: "INVENTARIO", vigencia_html: "VIGENCIA", clausulas_html: "<li>CLAUSULAS</li>",
    cliente_rucdv: "155-1-2 DV 9", anexo: [] },
  firma: { nombre: "Ana Pérez", cedula: "8-712-1043", doc_tipo: "cedula", cargo: "Representante Legal",
    email: "ana@acme.com", png: PNG, firmado_at: FIRMADO, acepta: true },
  ...extra,
});

test("destinatarios: quien firmó + el correo de la ficha, sin repetidos", () => {
  const ficha = { representante_email: "legal@acme.com", email: "info@acme.com" };
  assert.deepEqual(C.destinatariosCopia(ficha, { email: "ana@acme.com" }), ["ana@acme.com", "legal@acme.com"]);
  // De la ficha va UNO: el del representante; si no hay, el general.
  assert.deepEqual(C.destinatariosCopia({ email: "info@acme.com" }, {}), ["info@acme.com"]);
  // El mismo correo escrito distinto no se manda dos veces.
  assert.deepEqual(C.destinatariosCopia({ representante_email: "Ana@ACME.com " }, { email: "ana@acme.com" }), ["ana@acme.com"]);
});

test("destinatarios: lo que no es un correo no es un destino", () => {
  assert.deepEqual(C.destinatariosCopia({ email: "cli1@sin.email.cecomunica.com" }, {}), [], "el correo de relleno no cuenta");
  assert.deepEqual(C.destinatariosCopia({ representante_email: "no-es-correo", email: "" }, { email: "tampoco" }), []);
  assert.deepEqual(C.destinatariosCopia(null, null), []);
  assert.deepEqual(C.destinatariosCopia({}, { email: { $ne: 1 } }), [], "la firma viene de una página pública: solo cadenas");
  assert.deepEqual(C.destinatariosCopia({}, { email: `${"x".repeat(120)}@a.com` }), []);
  // Sin correo en la ficha, quien firmó igual recibe la suya.
  assert.deepEqual(C.destinatariosCopia({ email: "x@sin.email.cecomunica.com" }, { email: "apoderado@bufete.com" }), ["apoderado@bufete.com"]);
});

test("la fecha de la firma se dice en hora de Panamá", () => {
  const t = C.fechaPanama(FIRMADO);
  assert.match(t, /30 de noviembre de 2026/);
  assert.match(t, /10:32/);
  assert.match(t, /\(hora de Panamá\)$/);
  // Timestamp de Firestore y sus formas serializadas.
  assert.equal(C.fechaPanama({ toDate: () => FIRMADO }), t);
  assert.equal(C.fechaPanama({ seconds: FIRMADO.getTime() / 1000 }), t);
  assert.equal(C.fechaPanama(null), "");
  // Medianoche UTC todavía es el día anterior en Panamá.
  assert.match(C.fechaPanama(new Date("2026-12-01T02:00:00Z")), /30 de noviembre de 2026/);
});

test("datos de la aceptación: empresa, RUC, quién, con qué documento, cuándo", () => {
  const d = Object.fromEntries(C.datosAceptacion(solicitud()));
  assert.equal(d["Documento"], "Contrato ALQ20261130-01");
  assert.equal(d["Empresa"], "ACME, S.A.");
  assert.equal(d["RUC"], "155-1-2 DV 9");
  assert.equal(d["Firmado por"], "Ana Pérez");
  assert.equal(d["Documento de identidad"], "Cédula 8-712-1043");
  assert.equal(d["Cargo"], "Representante Legal");
  assert.match(d["Fecha y hora"], /30 de noviembre de 2026/);
  assert.equal(d["Correo del firmante"], "ana@acme.com");
  assert.equal(d["Huella de la firma (SHA-256)"], "a".repeat(64));
});

test("datos de la aceptación: el pasaporte se llama pasaporte; lo que falta no se inventa", () => {
  const s = solicitud({ hash: null });
  s.firma = { nombre: "Hans Müller", cedula: "150685537", doc_tipo: "pasaporte", firmado_at: FIRMADO };
  s.documento.cliente_rucdv = "";
  const d = Object.fromEntries(C.datosAceptacion(s, { cliente: { ruc: "8-NT-1", dv: 5 } }));
  assert.equal(d["Documento de identidad"], "Pasaporte 150685537");
  assert.equal(d["RUC"], "8-NT-1 DV 5", "el anexo no congela el RUC: sale de la ficha");
  for (const k of ["Cargo", "Correo del firmante", "Huella de la firma (SHA-256)"]) {
    assert.equal(k in d, false, `sin dato no hay fila "${k}"`);
  }
  assert.equal("RUC" in Object.fromEntries(C.datosAceptacion(s, { cliente: {} })), false);
});

test("correo: con PDF lo anuncia; sin PDF remite al botón — y siempre trae los datos", () => {
  const con = C.correoCopia(solicitud(), { sid: "SID1", appBaseUrl: "https://app.test", conPdf: true });
  assert.equal(con.subject, "Su contrato ALQ20261130-01 firmado — copia y constancia");
  assert.match(con.bodyContent, /Adjunto va su copia en PDF/);
  assert.match(con.bodyContent, /Datos de la aceptación/);
  assert.match(con.bodyContent, /Cédula 8-712-1043/);
  assert.match(con.bodyContent, /155-1-2 DV 9/);
  assert.match(con.bodyContent, /a{16}…/, "en el correo la huella va recortada");
  assert.doesNotMatch(con.bodyContent, /a{17}/);
  assert.equal(con.ctaUrl, "https://app.test/firmar/?s=SID1");
  assert.equal(con.ctaLabel, "Ver mi contrato firmado");

  const sin = C.correoCopia(solicitud(), { sid: "SID1", appBaseUrl: "https://app.test", conPdf: false });
  assert.doesNotMatch(sin.bodyContent, /Adjunto/, "no se promete un adjunto que no va");
  assert.match(sin.bodyContent, /Con el botón puede abrir <b>su copia<\/b>/);
  assert.match(sin.bodyContent, /Datos de la aceptación/);
});

test("correo del anexo: se nombra como anexo y dice qué agrega", () => {
  const s = solicitud({ tipo: "anexo_aumento", gestion_id: "GA1", titulo: "Anexo de aumento GA1 — contrato ALQ1", contrato_id: "ALQ1" });
  const m = C.correoCopia(s, { sid: "S", appBaseUrl: "https://app.test", conPdf: true });
  assert.equal(m.subject, "Su anexo GA1 firmado — copia y constancia");
  assert.match(m.bodyContent, /El anexo GA1 al contrato ALQ1/);
  assert.match(m.bodyContent, /PNC360S/);
  assert.match(m.bodyContent, /Total mensual del anexo/);
  assert.equal(m.ctaLabel, "Ver mi anexo firmado");
  // En el contrato el total no se llama "del anexo".
  assert.doesNotMatch(C.correoCopia(solicitud(), { sid: "S", appBaseUrl: "x", conPdf: true }).bodyContent, /del anexo/);
});

test("lo que escribió el firmante va escapado, en el correo y en el PDF", () => {
  const s = solicitud();
  s.firma.nombre = "<script>alert(1)</script>";
  s.firma.cargo = "\"><img src=x>";
  const correo = C.correoCopia(s, { sid: "S", appBaseUrl: "https://app.test", conPdf: true }).bodyContent;
  const pdf = C.paginaPdfHtml(s, { sid: "S", appBaseUrl: "https://app.test" });
  for (const h of [correo, pdf]) {
    assert.doesNotMatch(h, /<script>alert/);
    assert.doesNotMatch(h, /<img src=x>/);
    assert.match(h, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  }
});

test("PDF: el documento completo y, al final, la constancia con el trazo y la declaración", () => {
  const h = C.paginaPdfHtml(solicitud(), { sid: "SID1", appBaseUrl: "https://app.test", emitido: FIRMADO });
  assert.match(h, /<h1>Contrato ALQ20261130-01<\/h1>/);
  assert.match(h, /1\. Partes/);
  assert.match(h, /<li>CLAUSULAS<\/li>/);
  assert.match(h, /Constancia de firma electrónica/);
  assert.match(h, /Ley 51 de 2008/);
  assert.match(h, /«Declaro que he leído el contrato ALQ20261130-01 COMPLETO/, "la declaración que aceptó, tal cual");
  assert.match(h, new RegExp(`<img class="trazo" src="${PNG.replace(/[+/]/g, "\\$&")}"`));
  assert.match(h, new RegExp(`a{64}`), "en el PDF la huella va entera");
  assert.match(h, /https:\/\/app\.test\/firmar\/\?s=SID1/);
  assert.ok(h.indexOf("CLAUSULAS") < h.indexOf("Constancia de firma electrónica"), "la constancia cierra el documento");
  assert.doesNotMatch(h, /<script/i);
  assert.doesNotMatch(h, /(src|href)="https?:/, "el PDF se pinta sin red: nada externo");
});

test("PDF: un trazo que no es un PNG en base64 no se incrusta", () => {
  for (const malo of ["https://evil.test/x.png", "data:image/svg+xml;base64,PHN2Zz4=", "data:image/png;base64,AAA\" onerror=\"x", "", null]) {
    const s = solicitud();
    s.firma.png = malo;
    const h = C.paginaPdfHtml(s, { sid: "S", appBaseUrl: "https://app.test" });
    assert.doesNotMatch(h, /class="trazo" src=/, `se coló: ${malo}`);
    assert.match(h, /Firma de Ana Pérez/, "la constancia sale igual, sin el trazo");
  }
});

test("nombre del archivo: dice qué es y no trae caracteres raros", () => {
  assert.equal(C.nombreArchivo(solicitud()), "Contrato ALQ20261130-01 - firmado.pdf");
  assert.equal(C.nombreArchivo(solicitud({ tipo: "anexo_aumento", gestion_id: "GA20261130-01", contrato_id: "ALQ/1" })),
    "Anexo GA20261130-01 al contrato ALQ1 - firmado.pdf");
  assert.match(C.nombreArchivo({}), /\.pdf$/);
});

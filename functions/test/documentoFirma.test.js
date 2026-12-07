// El documento que el cliente firma se arma en UN solo módulo (2026-11-30).
//
// Existe DUPLICADO a propósito (sin build step compartido):
//   · public/js/domain/documentoFirma.js      (/firmar/: lo que el cliente lee)
//   · functions/src/domain/documentoFirma.js  (el PDF de su copia)
// y lo mismo docIdentidad.js, del que depende. Si se separan, el cliente
// recibe por correo un PDF que no dice lo que leyó y firmó en pantalla.
//
// Corre con `npm test` (node --test). Sin red ni credenciales.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const backend = require("../src/domain/documentoFirma");
const DocIdentidad = require("../src/domain/docIdentidad");

const raiz = path.join(__dirname, "..", "..");
const front = (f) => path.join(raiz, "public", "js", "domain", f);
const back = (f) => path.join(__dirname, "..", "src", "domain", f);
const leer = (...p) => fs.readFileSync(path.join(raiz, ...p), "utf8");

// De "(function () {" hacia abajo, sin importar los finales de línea.
const cuerpo = (ruta) => {
  const s = fs.readFileSync(ruta, "utf8").replace(/\r\n/g, "\n");
  return s.slice(s.search(/^\(function \(\) \{$/m));
};

function cargarFrontend() {
  const sandbox = { window: {}, console };
  vm.createContext(sandbox);
  for (const f of ["docIdentidad.js", "contratoV2Texto.js", "documentoFirma.js"]) {
    vm.runInContext(fs.readFileSync(front(f), "utf8"), sandbox, { filename: f });
  }
  return sandbox.window;
}

const TEXTO = { texto_version: "v2-test", inventario_html: "INVENTARIO", vigencia_html: "VIGENCIA", clausulas_html: "<li>CLAUSULAS</li>" };
const contrato = (extra = {}) => ({
  contrato_id: "ALQ20261130-01", cliente_nombre: "ACME <S.A.>",
  representante: { nombre: "Ana Pérez", cedula: "X123456", doc_tipo: "pasaporte" },
  resumen: { tipo_contrato: "Alquiler", duracion: "18 meses", total_mensual: 75, primer_pago: 75, itbms_label: "ITBMS (7%)",
    equipos: [{ modelo: "PNC360S", cantidad: 3, precio: 25 }], cargos: [] },
  documento: { ...TEXTO, cliente_rucdv: "1-2-3 DV 4", anexo: [{ serial: "S1", modelo: "PNC360S", propiedad: "C COMUNICA", tarifa_mensual: 25 }] },
  ...extra,
});
const anexo = (extra = {}) => ({
  tipo: "anexo_aumento", gestion_id: "GA20261130-01", contrato_id: "ALQ1", cliente_nombre: "ACME",
  titulo: "Anexo de aumento GA20261130-01 — contrato ALQ1",
  resumen: { total_mensual: 50, itbms_label: "ITBMS EXENTO", equipos: [{ modelo: "TK-3000", cantidad: 2, precio: 25 }], cargos: [] },
  documento: { texto_version: "v2-test", intro_html: "INTRO", marco_html: "MARCO", clausulas_html: "<li>CLAUSULAS</li>" },
  ...extra,
});

test("los espejos de functions son IDÉNTICOS a los del frontend", () => {
  for (const f of ["documentoFirma.js", "docIdentidad.js"]) {
    assert.equal(cuerpo(back(f)), cuerpo(front(f)),
      `functions/src/domain/${f} se separó de public/js/domain/${f}: copia el cuerpo de uno al otro`);
  }
});

test("frontend y backend arman el mismo documento", () => {
  const w = cargarFrontend();
  for (const s of [contrato(), anexo(), anexo({ es_ajuste: true, ajustes_precio: [{ modelo: "M", cantidad: 1, precio_anterior: 10, precio_nuevo: 8 }] })]) {
    assert.equal(
      w.DocumentoFirma.copiaHtml(s, { texto: null, docIdentidad: w.DocIdentidad }),
      backend.copiaHtml(s, { docIdentidad: DocIdentidad }));
  }
});

test("el contrato sale completo: partes, tabla, Anexo A, vigencia y cláusulas", () => {
  const h = backend.cuerpoHtml(contrato(), { docIdentidad: DocIdentidad });
  assert.match(h, /1\. Partes/);
  assert.match(h, /ACME &lt;S\.A\.&gt;/, "el nombre del cliente va escapado");
  assert.match(h, /pasaporte X123456/, "el documento del representante se nombra como se declaró");
  assert.match(h, /RUC 1-2-3 DV 4/);
  assert.match(h, /Alquiler PNC360S/);
  assert.match(h, /INVENTARIO/);
  assert.match(h, /<td class="mono">S1<\/td>/);
  assert.match(h, /VIGENCIA/);
  assert.match(h, /<li>CLAUSULAS<\/li>/);
  assert.match(h, /versión v2-test/);
});

test("la copia del anexo lleva la tabla que su texto cita; la del contrato no la repite", () => {
  const a = backend.copiaHtml(anexo());
  assert.match(a, /<th>Detalle<\/th>/, "el anexo dice 'la tabla de arriba': la copia la tiene que traer");
  assert.match(a, /TK-3000/);
  assert.match(a, /Mensual: \$50\.00/);
  assert.ok(a.indexOf("TK-3000") < a.indexOf("INTRO"), "la tabla va ANTES del texto que la cita");
  const c = contrato();
  assert.equal(backend.copiaHtml(c, { docIdentidad: DocIdentidad }), backend.cuerpoHtml(c, { docIdentidad: DocIdentidad }));
});

test("texto congelado: el PDF solo se arma si la solicitud lo trae TODO", () => {
  assert.equal(backend.tieneTextoCongelado(contrato()), true);
  assert.equal(backend.tieneTextoCongelado(anexo()), true);
  // El ajuste de tarifa no usa intro_html (su introducción es fija).
  assert.equal(backend.tieneTextoCongelado(anexo({ es_ajuste: true, documento: { texto_version: "v", marco_html: "M", clausulas_html: "C" } })), true);
  for (const falta of ["texto_version", "inventario_html", "vigencia_html", "clausulas_html"]) {
    const c = contrato();
    delete c.documento[falta];
    assert.equal(backend.tieneTextoCongelado(c), false, `sin ${falta} no hay PDF`);
  }
  const a = anexo();
  delete a.documento.intro_html;
  assert.equal(backend.tieneTextoCongelado(a), false);
  assert.equal(backend.tieneTextoCongelado({ contrato_id: "X" }), false, "un enlace viejo sin snapshot");
  assert.equal(backend.tieneTextoCongelado(null), false);
});

test("sin texto congelado y sin respaldo, el servidor NO inventa cláusulas", () => {
  const h = backend.cuerpoHtml({ contrato_id: "X", resumen: {} }, { docIdentidad: DocIdentidad });
  assert.doesNotMatch(h, /SERVICIO\./, "en functions no existe ContratoV2Texto: no hay texto de respaldo");
  // En la página sí: los enlaces viejos se leen con el texto desplegado.
  const w = cargarFrontend();
  assert.match(w.DocumentoFirma.cuerpoHtml({ contrato_id: "X", resumen: {} }), /5\. SERVICIO\./);
});

test("título: el anexo trae el suyo; el contrato dice si es renovación", () => {
  assert.equal(backend.titulo(anexo()), "Anexo de aumento GA20261130-01 — contrato ALQ1");
  assert.equal(backend.titulo(contrato()), "Contrato ALQ20261130-01");
  const r = contrato();
  r.documento.titulo = "CONTRATO DE SERVICIO — RENOVACIÓN";
  assert.equal(backend.titulo(r), "Contrato de renovación ALQ20261130-01");
});

test("/firmar/ arma el documento con el módulo compartido y pide el correo del firmante", () => {
  const html = leer("public", "firmar", "index.html");
  assert.match(html, /DocumentoFirma\.cuerpoHtml\(s\)/, "la página volvió a armar el documento por su cuenta");
  assert.match(html, /DocumentoFirma\.copiaHtml\(s\)/);
  assert.doesNotMatch(html, /ContratoV2Texto\.clausulasHtml/, "quedó un armado paralelo del texto legal en la página");
  assert.match(leer("public", "js", "entry", "firmar-index.js"), /documentoFirma\.js/);
  assert.match(html, /id="fCorreo"/);
  assert.match(html, /\{ email: correo\.slice\(0, 120\) \}/, "el correo del firmante no viaja con la firma");
});

// 2026-12-07, primera firma real con la copia en PDF: la declaración salió
// «…en nombre de C COMUNICA, S.A..». La declaración queda congelada en la
// solicitud y se imprime en la constancia: se arregla donde se redacta.
test("la declaración que acepta el firmante no termina en '..' si el cliente es 'X, S.A.'", () => {
  const sinPunto = ".replace(/\\.\\s*$/, '')}.`";
  const centro = leer("public", "js", "pages", "centro-firma.js");
  assert.equal(centro.split("en nombre de ${").length - 1, 3, "cambió cuántas declaraciones redacta el Centro: revisa esta prueba");
  assert.equal(centro.split(sinPunto).length - 1, 3, "una declaración del Centro pega el punto final a un nombre que ya lo trae");
  const pagina = leer("public", "firmar", "index.html");
  assert.equal(pagina.split("en nombre de ${").length - 1, 1);
  assert.equal(pagina.split(sinPunto).length - 1, 1, "la declaración de respaldo de /firmar/ pega el punto final a un nombre que ya lo trae");
  assert.equal("C COMUNICA, S.A.".replace(/\.\s*$/, "") + ".", "C COMUNICA, S.A.");
  assert.equal("ACME".replace(/\.\s*$/, "") + ".", "ACME.");
});

test("anexo: un cliente cuyo nombre termina en punto no deja '..' en el documento", () => {
  assert.match(backend.cuerpoHtml(anexo({ cliente_nombre: "ACME, S.A." })), /<b>ACME, S\.A\.<\/b> INTRO/);
  assert.match(backend.cuerpoHtml(anexo({ cliente_nombre: "ACME" })), /<b>ACME<\/b>\. INTRO/);
});

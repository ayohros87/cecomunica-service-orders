// La copia firmada que recibe el cliente (2026-11-30) — lógica PURA.
//
// De dónde sale: Alberto se registró como proveedor en Unilink y al aceptar sus
// términos le llegó un correo con (1) el PDF adjunto, (2) los datos de la
// aceptación en el cuerpo —empresa, RUC, quién aceptó, su correo— y (3)
// dirigido a quien aceptó. Nuestra copia era un correo con un botón: el
// documento vivía solo en nuestro servidor, el correo no decía quién firmó
// más allá del nombre, y salía al correo de la ficha aunque firmara otro.
//
// Aquí se arma todo lo que NO toca red ni base de datos:
//   · a quién va la copia            (destinatariosCopia)
//   · los datos de la aceptación     (datosAceptacion → correo y PDF)
//   · el correo                      (correoCopia)
//   · el HTML del PDF                (paginaPdfHtml)
// El documento en sí lo arma domain/documentoFirma.js, el MISMO módulo de la
// página /firmar/: el PDF dice lo que el cliente leyó en pantalla.
//
// Lo usa lib/copiaFirmada.js (disparado por triggers/firmas/onFirmaCopiaCliente).
"use strict";

const DocumentoFirma = require("./documentoFirma");
const DocIdentidad = require("./docIdentidad");

const esc = DocumentoFirma.esc;

const RE_CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Los clientes sin correo se guardan con uno de relleno: ese no es un destino.
const DOMINIO_RELLENO = "@sin.email.cecomunica.com";
// El trazo lo escribe el firmante desde una página pública: solo se incrusta
// si es de verdad un PNG en base64 (misma regla que la ventana de validar).
const RE_PNG = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;

function correoValido(v) {
  if (typeof v !== "string") return "";
  const e = v.trim().toLowerCase();
  if (!e || e.length > 120 || !RE_CORREO.test(e) || e.endsWith(DOMINIO_RELLENO)) return "";
  return e;
}

// A quién va la copia: a quien FIRMÓ (si dejó su correo en /firmar/) y al
// correo de la ficha (el del representante; si no hay, el general) — la misma
// regla de la ficha que ya había. Sin repetidos. Vacío = nadie a quien mandarla.
function destinatariosCopia(cliente, firma) {
  const c = cliente || {};
  const deLaFicha = [c.representante_email, c.email].map(correoValido).find(Boolean) || "";
  return [...new Set([correoValido(firma && firma.email), deLaFicha].filter(Boolean))];
}

function aDate(v) {
  if (!v) return null;
  if (typeof v.toDate === "function") return v.toDate();
  if (v instanceof Date) return v;
  if (typeof v === "number") return new Date(v);
  if (typeof v.seconds === "number") return new Date(v.seconds * 1000);
  if (typeof v._seconds === "number") return new Date(v._seconds * 1000);
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : new Date(t);
}

// La hora que vale es la de Panamá, no la del servidor (UTC).
function fechaPanama(v) {
  const d = aDate(v);
  if (!d) return "";
  const txt = new Intl.DateTimeFormat("es-PA", {
    timeZone: "America/Panama", day: "numeric", month: "long", year: "numeric",
    hour: "numeric", minute: "2-digit", hour12: true,
  }).format(d);
  return `${txt} (hora de Panamá)`;
}

const mayuscula = (t) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : t);

// El RUC del cliente como quedó en el documento; el anexo no lo congela, así
// que ahí se toma de la ficha.
function rucDe(s, cliente) {
  const congelado = String((s && s.documento && s.documento.cliente_rucdv) || "").trim();
  if (congelado) return congelado;
  const c = cliente || {};
  const ruc = String(c.ruc || "").trim();
  if (!ruc) return "";
  const dv = String(c.dv == null ? "" : c.dv).trim();
  return dv ? `${ruc} DV ${dv}` : ruc;
}

// Los datos de la aceptación, en el orden en que se leen. Pares [rótulo, valor]
// en texto plano (quien los pinta, los escapa). Solo entran los que existen.
// `verificacionUrl`: la verificación pública del CONTRATO (el código que su
// cláusula 18 llama "el código impreso al pie"; la estampa onContratoActivado).
function datosAceptacion(s, { cliente, hash, verificacionUrl } = {}) {
  const f = (s && s.firma) || {};
  const ruc = rucDe(s, cliente);
  const huella = String(hash || (s && s.hash) || "");
  const correo = correoValido(f.email);
  return [
    ["Documento", DocumentoFirma.titulo(s)],
    ["Empresa", (s && s.cliente_nombre) || ""],
    ["RUC", ruc],
    ["Firmado por", f.nombre || ""],
    ["Documento de identidad", f.cedula ? mayuscula(DocIdentidad.frase(f.cedula, f.doc_tipo)) : ""],
    ["Cargo", f.cargo || ""],
    ["Fecha y hora", fechaPanama(f.firmado_at)],
    ["Correo del firmante", correo],
    ["Huella de la firma (SHA-256)", huella],
    ["Verificación del contrato", /^https:\/\//.test(String(verificacionUrl || "")) ? String(verificacionUrl) : ""],
  ].filter(([, v]) => v);
}

function tabla(headers, rows) {
  const th = headers.map((h) => `<th style="text-align:left;padding:6px 8px;border-bottom:2px solid #e5e7eb;">${esc(h)}</th>`).join("");
  const trs = rows.map((cols) =>
    `<tr>${cols.map((c) => `<td style="padding:6px 8px;border-bottom:1px solid #eee;">${c}</td>`).join("")}</tr>`).join("");
  return `<table role="presentation" width="100%" style="border-collapse:collapse;font:14px Arial,sans-serif;margin:8px 0 4px;">
    <thead><tr>${th}</tr></thead><tbody>${trs}</tbody></table>`;
}

// Qué contiene lo firmado, desde el snapshot de la solicitud (2026-09-02: "en
// todos los emails se vea claro de qué se trata"). Lo usan también los correos
// internos de onFirmaContrato.
function resumenAnexoHtml(s) {
  const r = (s && s.resumen) || {};
  let html = "";
  const filas = [
    ...(r.equipos || []).map((l) => [String(Number(l.cantidad || 0)),
      esc(l.modelo || "—") + (l.modalidad === "propio" ? " — equipo del cliente" : ""),
      `$${Number(l.precio || 0).toFixed(2)}/mes`]),
    ...(r.cargos || []).map((c) => [String(Number(c.cantidad || 1)),
      esc(c.concepto || "—") + ((c.seriales || []).length ? ` — <code>${c.seriales.map(esc).join(", ")}</code>` : ""),
      `$${Number(c.monto || 0).toFixed(2)}${c.recurrente ? "/mes" : ""}`]),
  ];
  if (filas.length) html += tabla(["Cant.", "Detalle", "Monto"], filas);
  if (((s && s.ajustes_precio) || []).length) {
    html += tabla(["Tarifa renegociada", "Antes", "Ahora"], s.ajustes_precio.map((x) => [
      esc(x.modelo || "—"),
      `$${Number(x.precio_anterior || 0).toFixed(2)}`,
      `<b>$${Number(x.precio_nuevo || 0).toFixed(2)}</b>`]));
  }
  if (r.total_mensual != null) {
    html += `<p style="margin:8px 0 0;font:14px Arial,sans-serif;">Total mensual${DocumentoFirma.esAnexo(s) ? " del anexo" : ""}: <b>$${Number(r.total_mensual || 0).toFixed(2)}</b></p>`;
  }
  return html;
}

// La huella completa son 64 caracteres: en el correo va el principio (el PDF
// la trae entera).
function bloqueAceptacionHtml(s, opts) {
  const filas = datosAceptacion(s, opts).map(([k, v]) => {
    const corta = /^Huella/.test(k) && v.length > 16;
    return `<tr><td style="padding:6px 8px;border-bottom:1px solid #eee;color:#5a6b7b;white-space:nowrap;vertical-align:top;">${esc(k)}</td>
      <td style="padding:6px 8px;border-bottom:1px solid #eee;"><b>${corta ? `${esc(v.slice(0, 16))}…` : esc(v)}</b></td></tr>`;
  }).join("");
  return `<p style="margin:14px 0 4px;font:700 14px Arial,sans-serif;color:#0B2A47;">Datos de la aceptación</p>
    <table role="presentation" width="100%" style="border-collapse:collapse;font:14px Arial,sans-serif;margin:0 0 12px;">${filas}</table>`;
}

function nombreArchivo(s) {
  const base = DocumentoFirma.esAnexo(s)
    ? `Anexo ${s.gestion_id || ""} al contrato ${s.contrato_id || ""}`
    : `Contrato ${(s && s.contrato_id) || ""}`;
  const limpio = base.replace(/[^A-Za-z0-9 ._-]/g, "").replace(/\s+/g, " ").trim() || "Documento";
  return `${limpio} - firmado.pdf`;
}

// El correo de la copia. `conPdf`: el PDF va adjunto (si no se pudo generar,
// el correo sale igual con el enlace — nunca se queda el cliente sin su copia).
function correoCopia(s, { sid, appBaseUrl, conPdf, cliente, hash } = {}) {
  const esAnexo = DocumentoFirma.esAnexo(s);
  const f = (s && s.firma) || {};
  const etiqueta = esAnexo
    ? `anexo ${s.gestion_id || ""} al contrato ${s.contrato_id || ""}`
    : `contrato ${(s && s.contrato_id) || ""}`;
  const queEs = esAnexo ? "anexo" : "contrato";
  return {
    subject: `Su ${queEs} ${esAnexo ? (s.gestion_id || "") : ((s && s.contrato_id) || "")} firmado — copia y constancia`,
    preheader: conPdf ? "Adjunto va el documento firmado en PDF" : "Su copia del documento firmado",
    bodyContent: `<h2 style="margin:0 0 12px;font:700 22px Arial,sans-serif;color:#0B2A47;">Gracias — su firma quedó registrada</h2>
       <p style="margin:0 0 12px;font:14px/1.5 Arial,sans-serif;">
         El ${esc(etiqueta)} con <b>C COMUNICA, S.A.</b> fue firmado por
         <b>${esc(f.nombre || "—")}</b>. ${conPdf
    ? `<b>Adjunto va su copia en PDF</b>: el documento completo tal como lo firmó, con la
         constancia de la firma. Con el botón puede abrir esa misma copia en línea.`
    : `Con el botón puede abrir <b>su copia</b>: el documento completo tal como lo firmó,
         con la constancia de la firma.`}
         Le recomendamos conservar este correo.</p>
       ${bloqueAceptacionHtml(s, { cliente, hash })}
       ${resumenAnexoHtml(s)}`,
    ctaUrl: `${appBaseUrl}/firmar/?s=${sid}`,
    ctaLabel: esAnexo ? "Ver mi anexo firmado" : "Ver mi contrato firmado",
  };
}

// El PDF: el documento que se firmó + la constancia de la firma al final.
// HTML autocontenido — Chromium lo pinta sin red y sin JavaScript (lib/htmlPdf).
function paginaPdfHtml(s, { sid, appBaseUrl, cliente, hash, emitido, verificacionUrl } = {}) {
  const f = (s && s.firma) || {};
  const png = RE_PNG.test(String(f.png || "")) ? f.png : "";
  const datos = datosAceptacion(s, { cliente, hash, verificacionUrl })
    .map(([k, v]) => `<tr><td class="k">${esc(k)}</td><td class="${/^(Huella|Verificación)/.test(k) ? "v mono" : "v"}">${esc(v)}</td></tr>`).join("");
  const titulo = DocumentoFirma.titulo(s);
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><title>${esc(titulo)} — firmado</title>
<style>
  * { box-sizing: border-box; }
  body { font: 10.5pt/1.5 Arial, Helvetica, sans-serif; color: #1c2733; margin: 0; }
  .cab { border-bottom: 2.5px solid #0B2A47; padding-bottom: 8px; margin-bottom: 14px; }
  .cab .emp { font-size: 14pt; font-weight: 700; color: #0B2A47; }
  .cab .sub { font-size: 8.5pt; color: #5a6b7b; }
  h1 { font-size: 13pt; color: #0B2A47; margin: 0 0 2px; }
  .lema { font-size: 9pt; color: #5a6b7b; margin: 0 0 12px; }
  h3 { font-size: 10.5pt; color: #0B2A47; margin: 12px 0 4px; break-after: avoid; }
  p, li { margin: 0 0 6px; }
  table { width: 100%; border-collapse: collapse; font-size: 9.5pt; margin: 6px 0; }
  th { text-align: left; font-size: 8pt; text-transform: uppercase; letter-spacing: .04em; color: #5a6b7b; padding: 5px 6px; border-bottom: 1.5px solid #d6dee6; }
  td { padding: 5px 6px; border-bottom: 1px solid #e8edf2; vertical-align: top; }
  tr { break-inside: avoid; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .tot { display: flex; justify-content: space-between; padding: 3px 6px; }
  .tot + p { margin-top: 10px; }
  .mono { font-family: "Courier New", Courier, monospace; font-size: 9pt; }
  ol.clausulas { padding-left: 0; list-style: none; margin: 0; }
  ul.sub { padding-left: 18px; margin: 4px 0 0; }
  .constancia { break-inside: avoid; border: 1.5px solid #0B2A47; border-radius: 6px; padding: 12px 14px; margin-top: 18px; }
  .constancia h2 { font-size: 11.5pt; color: #0B2A47; margin: 0 0 6px; }
  .constancia .trazo { max-height: 90px; max-width: 280px; display: block; margin: 8px 0 2px; }
  .constancia .linea { border-top: 1px solid #1c2733; width: 280px; font-size: 8.5pt; color: #5a6b7b; padding-top: 2px; margin-bottom: 8px; }
  .constancia td.k { width: 34%; color: #5a6b7b; }
  .constancia td.v { font-weight: 700; word-break: break-all; }
  .decl { font-style: italic; }
  .pie { font-size: 8.5pt; color: #5a6b7b; margin-top: 10px; }
</style></head>
<body>
  <div class="cab">
    <div class="emp">C COMUNICA, S.A.</div>
    <div class="sub">RUC 32977-27-249966 DV 39 · Panamá · ventas@cecomunica.com · +507 279-5570</div>
  </div>
  <h1>${esc(titulo)}</h1>
  <p class="lema">${esc((s && s.cliente_nombre) || "")} — copia del cliente del documento firmado electrónicamente.</p>
  <div class="docv2">${DocumentoFirma.copiaHtml(s, { docIdentidad: DocIdentidad })}</div>
  <div class="constancia">
    <h2>Constancia de firma electrónica</h2>
    <p>Este documento fue leído y aceptado en la página de firma de C COMUNICA, S.A. La firma, el
      nombre, el documento de identidad, la fecha y el dispositivo de quien firmó quedaron registrados
      como constancia de aceptación (firma electrónica, Ley 51 de 2008).</p>
    ${s && s.declaracion ? `<p class="decl">«${esc(s.declaracion)}»</p>` : ""}
    ${png ? `<img class="trazo" src="${png}" alt="Firma">` : ""}
    <div class="linea">Firma de ${esc(f.nombre || "—")}</div>
    <table>${datos}</table>
    <p class="pie">Copia emitida el ${esc(fechaPanama(emitido || new Date()))}.${sid && appBaseUrl
    ? ` La misma copia se puede consultar en ${esc(`${appBaseUrl}/firmar/?s=${sid}`)}` : ""}</p>
  </div>
</body></html>`;
}

module.exports = {
  correoValido, destinatariosCopia, fechaPanama, rucDe, datosAceptacion,
  resumenAnexoHtml, bloqueAceptacionHtml, nombreArchivo, correoCopia, paginaPdfHtml,
};

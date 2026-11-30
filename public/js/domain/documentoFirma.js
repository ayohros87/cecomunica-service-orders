// @ts-nocheck
// El documento que el cliente firma en /firmar/ — armado en UN solo lugar.
//
// El problema (2026-11-30, Alberto, viendo cómo Unilink manda los términos y
// condiciones por correo): la copia del cliente era solo un enlace a nuestro
// servidor. Para adjuntarle el PDF hay que armar el MISMO documento en una
// Cloud Function, y si la página y el PDF lo arman cada uno por su lado, tarde
// o temprano el cliente recibe un PDF que no dice lo que leyó en pantalla.
//
// Por eso el armado vive aquí, lógica PURA (entra la solicitud de firma, sale
// HTML), y lo usan los dos:
//   · public/firmar/index.html                       (lo que el cliente lee y firma)
//   · functions/src/triggers/firmas/onFirmaCopiaCliente.js  (el PDF de su copia)
//
// ESPEJO en functions/src/domain/documentoFirma.js: desde la línea que abre la
// función hacia abajo los dos archivos son IDÉNTICOS (las Functions no pueden
// requerir nada de public/). functions/test/documentoFirma.test.js falla si se
// separan.
//
// De dónde sale el texto: de la COPIA CONGELADA en la solicitud
// (`documento.clausulas_html`, etc. — centro-firma.js la estampa al generar el
// enlace). `deps.texto` (ContratoV2Texto) es solo el respaldo de los enlaces
// anteriores al congelado, y solo la página lo tiene: el PDF nunca se arma con
// un texto que no sea el que quedó congelado (ver tieneTextoCongelado).
(function () {
  "use strict";

  const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const plata = (n) => `$${Number(n || 0).toFixed(2)}`;

  function resolver(deps) {
    const g = typeof window !== "undefined" ? window : {};
    return {
      texto: (deps && deps.texto) || g.ContratoV2Texto || null,
      docIdentidad: (deps && deps.docIdentidad) || g.DocIdentidad || null,
    };
  }

  const esAnexo = (s) => !!s && s.tipo === "anexo_aumento";

  // El título bajo el que se firma: el anexo trae el suyo; el contrato dice si
  // es una renovación (lo decide el título congelado del documento).
  function titulo(s) {
    if (!s) return "";
    if (s.titulo) return String(s.titulo);
    const renov = /RENOVACI[OÓ]N/.test((s.documento && s.documento.titulo) || "");
    return `${renov ? "Contrato de renovación" : "Contrato"} ${s.contrato_id || ""}`.trim();
  }

  // ¿La solicitud trae TODO el texto legal congelado? Sin eso el documento solo
  // se puede completar con el texto que esté desplegado hoy — sirve para leer
  // en pantalla un enlace viejo, no para emitir una copia en PDF.
  function tieneTextoCongelado(s) {
    const d = (s && s.documento) || {};
    if (!d.texto_version || !d.clausulas_html) return false;
    if (esAnexo(s)) return !!d.marco_html && (s.es_ajuste === true || !!d.intro_html);
    return !!d.inventario_html && !!d.vigencia_html;
  }

  // La tabla de lo que se contrata (líneas + cargos) con sus totales: el
  // resumen que encabeza la página de firma. El texto del anexo remite a ella
  // ("las líneas de la tabla de arriba"), así que la copia del anexo la lleva.
  function resumenHtml(s) {
    const r = (s && s.resumen) || {};
    const filas = [
      ...(r.equipos || []).map((l) =>
        `<tr><td>${esc(l.modelo)}${l.modalidad === "propio" ? ' <span style="color:#8a99a8;font-size:11px;">equipo del cliente</span>' : ""}</td><td class="num">${Number(l.cantidad || 0)}</td><td class="num">${plata(l.precio)}</td></tr>`),
      ...(r.cargos || []).map((x) =>
        `<tr><td>${esc(x.concepto)} <span style="color:#8a99a8;font-size:11px;">${x.recurrente ? "mensual" : "único"}</span>${(x.seriales || []).length ? `<div style="color:#8a99a8;font-size:11px;">Equipos: ${x.seriales.map((n) => esc(n)).join(", ")}</div>` : ""}</td><td class="num">${Number(x.cantidad || 1)}</td><td class="num">${plata(x.monto)}</td></tr>`),
    ].join("");
    const tabla = `<thead><tr><th>Detalle</th><th class="num">Cant.</th><th class="num">Precio</th></tr></thead><tbody>${filas}</tbody>`;
    const totales = `<div class="tot"><span>${esc(r.itbms_label || "")}</span><b>Mensual: ${plata(r.total_mensual)}</b></div>`
      + (r.primer_pago && r.primer_pago !== r.total_mensual
        ? `<div class="tot"><span></span><span>Primer pago: <b>${plata(r.primer_pago)}</b></span></div>` : "");
    return { tabla, totales };
  }

  // Anexo (aumento / regularización / ajuste de tarifa): no repite el contrato,
  // muestra lo suyo y remite al marco.
  function anexoHtml(s, T) {
    const d = s.documento || {};
    const regu = s.es_regularizacion === true;
    const ajuste = s.es_ajuste === true;
    // De quién es cada radio (2026-09-09): el cliente firma que estos equipos
    // están en su poder — tiene que ver cuáles son suyos y cuáles de alquiler.
    const serialesRegu = (s.regulariza_seriales || []).map((u) =>
      `<tr><td class="mono">${esc(u.serial)}</td><td>${esc(u.modelo)}</td>
           <td>${u.modalidad === "propio" ? "Del cliente" : u.modalidad === "alquiler" ? "Alquiler" : "—"}</td></tr>`).join("");
    const intro = ajuste
      ? `Incorpora al contrato marco los <b>cargos y servicios</b> de la tabla de arriba, con las
             tarifas indicadas; cuando un cargo lista equipos, aplica a <b>esos seriales</b>. No hay
             equipos nuevos ni entrega pendiente — el ajuste rige desde su aceptación
             (cláusula 9 — tarifas aceptadas mediante anexo firmado).`
      : d.intro_html || (T ? T.anexoIntro(regu) : "");
    const marco = d.marco_html || (T ? T.anexoMarco : "");
    const claus = d.clausulas_html || (T ? T.clausulasHtml : "");
    return `
          <p>${s.contrato_papel ? "Adenda" : "Anexo"} de ${ajuste ? "ajuste de tarifa" : regu ? "regularización" : "aumento"} al contrato <b>${esc(s.contrato_id || "—")}</b>${s.contrato_papel ? " (contrato marco suscrito en documento físico, que ambas partes reconocen como vigente)" : ""} entre
            <b>C COMUNICA, S.A.</b> y <b>${esc(s.cliente_nombre || "EL CLIENTE")}</b>${/\.\s*$/.test(s.cliente_nombre || "") ? "" : "."} ${intro}</p>
          ${regu && serialesRegu ? `<table><thead><tr><th>Serial</th><th>Modelo</th><th>Propiedad</th></tr></thead><tbody>${serialesRegu}</tbody></table>` : ""}
          ${ajuste && (s.ajustes_precio || []).length ? `
            <h3>Tarifas renegociadas</h3>
            <table><thead><tr><th>Línea</th><th class="num">Cant.</th><th class="num">Precio anterior</th><th class="num">Precio nuevo</th></tr></thead><tbody>
            ${s.ajustes_precio.map((x) => `<tr><td>${esc(x.modelo)}</td><td class="num">${Number(x.cantidad || 0)}</td>
              <td class="num">${plata(x.precio_anterior)}</td><td class="num"><b>${plata(x.precio_nuevo)}</b></td></tr>`).join("")}
            </tbody></table>` : ""}
          <p>${marco}</p>
          ${claus ? `<h3>Condiciones generales del contrato marco (cláusulas 5–18, para su referencia)</h3>
            <ol class="clausulas">${claus}</ol>` : ""}
          ${d.texto_version ? `<p style="color:#8a99a8; font-size:11.5px;">Texto del anexo: versión ${esc(d.texto_version)} — congelado en esta solicitud de firma.</p>` : ""}`;
  }

  // Contrato completo: secciones 1-4 con los datos del enlace + cláusulas 5-18.
  function contratoHtml(s, T, D) {
    const r = s.resumen || {};
    const d = s.documento || {};
    const rep = s.representante || {};
    const durNum = (String(r.duracion || "").match(/\d+/) || [])[0];
    const durUni = /d[ií]a/i.test(String(r.duracion || "")) ? "días" : "meses";
    const durHtml = `<b>${durNum ? `${durNum} ${durUni}` : esc(r.duracion || "____ meses")}</b>`;
    const filas = [
      ...(r.equipos || []).map((l) =>
        `<tr><td>${Number(l.cantidad || 0)}</td><td>${l.modalidad === "propio" ? `Servicio ${esc(l.modelo)} — equipo del cliente` : `Alquiler ${esc(l.modelo)}`}</td><td class="num">${plata(l.precio)}</td></tr>`),
      ...(r.cargos || []).map((x) =>
        `<tr><td>${Number(x.cantidad || 1)}</td><td>${esc(x.concepto)} <span style="color:#8a99a8;font-size:11px;">${x.recurrente ? "mensual" : "único"}</span></td><td class="num">${plata(x.monto)}</td></tr>`),
    ].join("");
    const anexo = Array.isArray(d.anexo) ? d.anexo : [];
    const conTarifa = anexo.some((u) => u.tarifa_mensual != null);
    const tablaAnexo = anexo.length
      ? `<table><thead><tr><th>#</th><th>Serial</th><th>Modelo</th>${conTarifa ? '<th class="num">Tarifa/mes</th>' : ""}<th>Propiedad</th></tr></thead><tbody>
          ${anexo.map((u, i) => `<tr><td>${i + 1}</td><td class="mono">${esc(u.serial)}</td><td>${esc(u.modelo)}</td>${conTarifa ? `<td class="num">${u.tarifa_mensual != null ? plata(u.tarifa_mensual) : "—"}</td>` : ""}<td>${esc(u.propiedad)}</td></tr>`).join("")}
          </tbody></table>`
      : "";
    return `
        ${d.titulo ? `<h3 style="text-align:center;">${esc(d.titulo)}</h3>` : ""}
        <h3>1. Partes</h3>
        <p><b>C COMUNICA, S.A.</b> (RUC 32977-27-249966 DV 39), en adelante <b>LA EMPRESA</b>, y
          <b>${esc(s.cliente_nombre || "EL CLIENTE")}</b>${d.cliente_rucdv ? ` (RUC ${esc(d.cliente_rucdv)})` : ""},
          representada por <b>${esc(rep.nombre || "____________")}</b>${rep.cedula
            ? `, ${esc(D ? D.frase(rep.cedula, rep.doc_tipo) : "cédula " + rep.cedula)}` : ""},
          en adelante <b>EL CLIENTE</b>, convienen el presente contrato de servicio de comunicación
          conforme a las secciones y cláusulas siguientes, que se citan por su número.</p>
        <h3>2. Equipos y servicio contratado</h3>
        <table><thead><tr><th>Cant.</th><th>Concepto</th><th class="num">Precio</th></tr></thead><tbody>${filas}</tbody></table>
        <p>Total mensual: <b>${plata(r.total_mensual)}</b>${r.itbms_label ? ` (${esc(r.itbms_label)})` : ""}${r.primer_pago && r.primer_pago !== r.total_mensual ? ` · Primer pago: <b>${plata(r.primer_pago)}</b>` : ""}</p>
        ${d.observaciones ? `<p style="color:#5a6b7b;">${esc(d.observaciones)}</p>` : ""}
        <h3>3. Inventario — Anexo A</h3>
        <p>${d.inventario_html || (T ? T.inventarioHtml : "")}</p>
        ${tablaAnexo}
        <h3>4. Vigencia, renovación y anexos</h3>
        <p>${d.vigencia_html || (T ? T.vigenciaHtml(durHtml) : "")}</p>
        <h3>Condiciones generales (cláusulas 5–18)</h3>
        <ol class="clausulas">${d.clausulas_html || (T ? T.clausulasHtml : "")}</ol>
        ${d.texto_version ? `<p style="color:#8a99a8; font-size:11.5px;">Texto del contrato: versión ${esc(d.texto_version)} — congelado en esta solicitud de firma.</p>` : ""}`;
  }

  // El cuerpo del documento (lo que va dentro de `.docv2`).
  function cuerpoHtml(s, deps) {
    if (!s) return "";
    const { texto, docIdentidad } = resolver(deps);
    return esAnexo(s) ? anexoHtml(s, texto) : contratoHtml(s, texto, docIdentidad);
  }

  // La COPIA que se le entrega al cliente: el anexo con su tabla (el texto la
  // cita y sin ella la copia no dice qué se agregó); el contrato ya la trae en
  // su sección 2.
  function copiaHtml(s, deps) {
    if (!s) return "";
    if (!esAnexo(s)) return cuerpoHtml(s, deps);
    const r = resumenHtml(s);
    return `<table>${r.tabla}</table>${r.totales}${cuerpoHtml(s, deps)}`;
  }

  const API = { esc, esAnexo, titulo, tieneTextoCongelado, resumenHtml, cuerpoHtml, copiaHtml };

  if (typeof window !== "undefined") window.DocumentoFirma = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})();

// HTML → PDF con Chromium, para documentos que arma el servidor (2026-11-30:
// la copia firmada del cliente).
//
// El HTML que entra es NUESTRO, pero lleva pedazos escritos por otros (el
// texto congelado de la solicitud, el trazo que dibujó el firmante): se pinta
// SIN JavaScript y SIN red — nada de lo que venga adentro puede ejecutar código
// ni pedirle una URL a Chromium desde nuestra red. Solo pasan los `data:`
// (el trazo de la firma).
//
// Chromium se carga al llamar, no al cargar el módulo: pesa, y la mayoría de
// las invocaciones del trigger que lo usa no llegan a necesitarlo.
"use strict";

const PIE = `<div style="width:100%;font:7.5pt Arial,sans-serif;color:#8a99a8;padding:0 16mm;display:flex;justify-content:space-between;">
  <span>__ROTULO__</span><span>Página <span class="pageNumber"></span> de <span class="totalPages"></span></span></div>`;

const escTexto = (v) => String(v == null ? "" : v).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));

async function htmlAPdf(html, { rotulo = "" } = {}) {
  const puppeteer = require("puppeteer-core");
  // CHROMIUM_LOCAL: para probarlo fuera de Cloud Functions (el binario de
  // @sparticuz/chromium es de Linux) apuntando a un Chrome/Edge instalado.
  const local = process.env.CHROMIUM_LOCAL;
  let opciones;
  if (local) {
    opciones = { executablePath: local, headless: true };
  } else {
    const chromium = require("@sparticuz/chromium");
    opciones = {
      args: chromium.args,
      defaultViewport: chromium.defaultViewport,
      executablePath: await chromium.executablePath(),
      headless: chromium.headless,
    };
  }
  const browser = await puppeteer.launch(opciones);
  try {
    const page = await browser.newPage();
    await page.setJavaScriptEnabled(false);
    await page.setRequestInterception(true);
    page.on("request", (req) => {
      if (req.url().startsWith("data:")) req.continue().catch(() => {});
      else req.abort().catch(() => {});
    });
    await page.setContent(html, { waitUntil: "load", timeout: 45000 });
    const pdf = await page.pdf({
      format: "letter",
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: "<span></span>",
      footerTemplate: PIE.replace("__ROTULO__", escTexto(rotulo)),
      margin: { top: "16mm", bottom: "18mm", left: "16mm", right: "16mm" },
      timeout: 45000,
    });
    return Buffer.from(pdf);
  } finally {
    // Cierra Chromium aunque falle setContent/pdf (mismo criterio que
    // sendContractPdf: una instancia caliente con procesos vivos termina en OOM).
    await browser.close();
  }
}

module.exports = { htmlAPdf };

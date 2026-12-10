// @ts-nocheck
// La SOLICITUD DE PAGO en papel.
//
// El formato que contabilidad usa hoy (muestras de Cheila, 2026-11-26):
// "Páguese a la orden de · La suma de (en letras) · En concepto de ·
// Mediante" y abajo las casillas de firma. Lo que ya se firmó en el sistema
// (preparado, revisado, aprobado) sale con nombre, fecha, HORA y el CÓDIGO
// que dio el servidor al firmar; el Vo.Bo. del director queda en blanco para
// la firma a mano (Alberto, 2026-11-27 y 2026-12-10).
//
// Rediseño del 2026-12-10 (Alberto: cada solicitud se engrapa con su factura
// y sustento; sí sirve una portada del lote; la impresora es a color pero no
// se quiere gastar color):
//   · MEDIA CARTA, dos por hoja carta, con la línea de corte. Lo que no cabe
//     (la reposición con sus recibos, más de 6 renglones) sale en carta
//     completa al final. La regla está en SolicitudesPago.paquete().
//   · Portada del lote con la lista, quién da el Vo.Bo. y el total, para que
//     contabilidad controle qué salió y qué volvió firmado.
//   · Solo negro puro (#000): sin grises ni fondos, que en muchas impresoras
//     de color se hacen con tinta de color.
//   · QR que abre la solicitud en el sistema (solo administración y
//     contabilidad entran), para comparar nombres, horas, códigos y monto.
//
//   SolicitudHoja.html(hojas, { por, qr, base })   el documento completo
//   SolicitudHoja.abrir(hojas, { por })            lo abre en una pestaña para imprimir
//
// `hojas` = arreglo de lo que devuelve SolicitudesPago.hoja().
window.SolicitudHoja = (() => {
  const C = () => window.SolicitudesPago;
  const esc = (s) => FMT.esc(s);
  const monto = (n) => (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const dmy = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(iso || '') ? iso.split('-').reverse().join('/') : '');
  const enlace = (base, id) => `${base}/pagos/index.html?s=${encodeURIComponent(id)}`;

  // Firmado en el sistema: recuadro punteado con hora y código. Si todavía
  // no (no debería imprimirse así, pero por si acaso), la raya para firmar.
  function firma(f) {
    if (!f.fecha) return `<div class="s s-mano"><span>${esc(f.rol)}</span><b>${esc(f.nombre) || '&nbsp;'}</b><div class="ln"></div></div>`;
    return `<div class="s"><span>${esc(f.rol)}</span><b>${esc(f.nombre)}</b>${esc([f.fecha, f.hora].filter(Boolean).join(' '))}${f.codigo ? `<i>Código ${esc(f.codigo)}</i>` : ''}</div>`;
  }

  function solicitud(d, { n, de, impreso, qr, base }) {
    const vobo = d.firmas[d.firmas.length - 1];
    const meta = [
      `Mediante <b>${esc(d.mediante)}</b>`,
      d.origen ? esc(d.origen) : '',
      `${d.adjuntos} adjunto${d.adjuntos === 1 ? '' : 's'} en el sistema`,
    ].filter(Boolean).join('<br>');
    const detalle = d.detalle.length ? `
      <table><thead><tr><th>Factura</th><th>Descripción</th><th class="r">Monto</th></tr></thead><tbody>
        ${d.detalle.map(x => `<tr><td>${esc(x.factura) || '—'}</td><td>${esc(x.descripcion)}</td><td class="r">${monto(x.monto)}</td></tr>`).join('')}
      </tbody></table>` : '';
    const consta = d.consta.filter(a => a.por).map(a =>
      `<li><b>${esc(a.que)}</b> — ${esc(a.por)}${a.fecha ? `, ${esc(dmy(a.fecha) || a.fecha)}` : ''}${a.hora ? ` ${esc(a.hora)}` : ''}${a.codigo ? ` · código ${esc(a.codigo)}` : ''}</li>`).join('');
    const recibos = d.recibos.length ? `
      <h3>Recibos de esta reposición (${d.recibos.length})</h3>
      <table><thead><tr><th>Comp.</th><th>Fecha</th><th>Beneficiario</th><th>Categoría</th><th>Descripción</th><th>Aprobó</th><th class="r">Monto</th></tr></thead><tbody>
        ${d.recibos.map(r => `<tr><td class="nw">${esc(r.numero)}</td><td class="nw">${esc(dmy(r.fecha))}</td><td>${esc(r.beneficiario)}</td><td>${esc(r.categoria)}</td><td>${esc(r.concepto)}</td><td>${esc(r.aprobo) || '—'}</td><td class="r">${monto(r.monto)}</td></tr>`).join('')}
        <tr class="tot"><td colspan="6">Total</td><td class="r">${monto(d.monto)}</td></tr>
      </tbody></table>` : '';
    // "Urgente" no se imprime: apura a quien revisa y aprueba (correo y
    // lista), no al director que da el Vo.Bo.
    return `<section class="sp">
      <div class="cab">
        <div><div class="emp">C COMUNICA, S.A.</div><div class="tit">SOLICITUD DE PAGO</div></div>
        <div class="ref"><b>${esc(d.ref)}</b>${esc([C().fechaLarga(d.fecha), d.lote ? `Lote ${d.lote}` : ''].filter(Boolean).join(' · '))}</div>
      </div>
      <div class="pay">
        <div><span class="l">Páguese a la orden de</span><span class="ben">${esc(String(d.beneficiario || '').toUpperCase())}</span></div>
        <div><span class="l">La suma de</span><span class="amt">B/. ${monto(d.monto)}</span></div>
      </div>
      <div class="let">${esc(d.letras)}</div>
      <div class="con"><div><span class="l">En concepto de</span><p>${esc(d.concepto)}</p></div><div class="meta">${meta}</div></div>
      ${detalle}
      ${consta ? `<ul class="consta">${consta}</ul>` : ''}
      ${recibos}
      <div class="fir">
        ${qr ? `<img class="qr" src="${qr}" alt="">` : ''}
        ${d.firmas.slice(0, -1).map(firma).join('')}
        <div class="v"><span>Vo.Bo.</span> <b>${esc(vobo.nombre)}</b><div class="ln"></div><div class="ft"><span>Firma</span><span>Fecha ___/___/______</span></div></div>
      </div>
      <div class="pie">
        <span>Verificar: ${qr ? 'escanea el código o ' : ''}busca ${esc(d.ref)} en ${esc(base.replace(/^https?:\/\//, ''))}/pagos</span>
        <span>Impreso ${esc(impreso)}${de > 1 ? ` · ${n} de ${de}` : ''}</span>
      </div>
    </section>`;
  }

  function portada(p, { impreso }) {
    const lotes = [...new Set(p.orden.map(d => d.lote).filter(Boolean))];
    return `<section class="sp port">
      <div class="cab">
        <div><div class="emp">C COMUNICA, S.A.</div><div class="tit">${lotes.length === 1 ? `LOTE ${esc(lotes[0])}` : 'SOLICITUDES DE PAGO'} · PARA VO.BO.</div></div>
        <div class="ref"><b>B/. ${monto(p.total)}</b>${p.orden.length} solicitudes · impreso ${esc(impreso)}</div>
      </div>
      <table><thead><tr><th></th><th>Solicitud</th>${lotes.length > 1 ? '<th>Lote</th>' : ''}<th>Beneficiario</th><th>Mediante</th><th>Vo.Bo.</th><th class="r">Monto</th><th class="ck">Firmada</th></tr></thead><tbody>
        ${p.orden.map((d, i) => `<tr><td>${i + 1}</td><td class="nw">${esc(d.ref)}</td>${lotes.length > 1 ? `<td class="nw">${esc(d.lote)}</td>` : ''}<td>${esc(d.beneficiario)}</td><td>${esc(d.mediante)}</td><td class="nw">${esc(d.firmas[d.firmas.length - 1].nombre.replace(/^Sr\.\s*/, ''))}</td><td class="r">${monto(d.monto)}</td><td class="ck">☐</td></tr>`).join('')}
        <tr class="tot"><td></td><td colspan="${lotes.length > 1 ? 5 : 4}">Total</td><td class="r">${monto(p.total)}</td><td></td></tr>
      </tbody></table>
      <div class="ent">
        <div>Entregado al director por ______________________________ Fecha ___/___/______</div>
        <div>Devuelto a contabilidad ______________________________ Fecha ___/___/______</div>
      </div>
    </section>`;
  }

  function html(hojas, { por = '', qr = {}, base = location.origin } = {}) {
    const p = C().paquete(hojas);
    const impreso = `${dmy(FMT.hoyISOPanama())} ${C().horaPanama(Date.now())}${por ? ` · ${por}` : ''}`;
    const de = p.orden.length;
    const pieza = (x) => (x.tipo === 'portada' ? portada(p, { impreso }) : solicitud(x.h, { n: x.n, de, impreso, qr: qr[x.h.id] || '', base }));
    const titulo = de === 1 ? `Solicitud de pago ${p.orden[0].ref}` : `${de} solicitudes de pago`;
    const cuantas = `${de === 1 ? '1 solicitud' : `${de} solicitudes`} en ${p.hojas === 1 ? '1 hoja' : `${p.hojas} hojas`}`;
    return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">
      <title>${esc(titulo)}</title>
      <style>
        @page { size: letter; margin: 7mm; }
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { background: #d9d9d9; font: 9pt/1.3 Arial, Helvetica, sans-serif; color: #000; }
        .toolbar { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: center; justify-content: space-between; max-width: 216mm; margin: 0 auto; padding: 12px 4px 0; font: 13px/1.4 'Segoe UI', Arial, sans-serif; }
        .toolbar small { display: block; color: #333; }
        .toolbar button { font: 600 14px 'Segoe UI', Arial, sans-serif; border: 0; border-radius: 8px; cursor: pointer; padding: 9px 18px; background: #000; color: #fff; }
        .pag { background: #fff; width: 216mm; margin: 10px auto 18px; padding: 7mm; box-shadow: 0 2px 10px rgba(0,0,0,.25); }
        .pag.media { height: 279mm; display: grid; grid-template-rows: 1fr 1fr; }
        .pag.completa { min-height: 279mm; display: flex; }
        .sp { position: relative; padding: 4mm 4mm 3mm; display: flex; flex-direction: column; overflow: hidden; }
        .pag.completa .sp { flex: 1; overflow: visible; }
        .pag.media .sp + .sp { border-top: 1px dashed #000; }
        .pag.media .sp + .sp::before { content: '✂'; position: absolute; top: .4mm; left: 1mm; font-size: 8pt; line-height: 1; }
        .cab { display: flex; justify-content: space-between; align-items: flex-end; gap: 4mm; border-bottom: 1.5pt solid #000; padding-bottom: 1.5mm; }
        .emp { font-size: 7.5pt; font-weight: 700; letter-spacing: .05em; }
        .tit { font-size: 13pt; font-weight: 700; letter-spacing: .03em; }
        .ref { text-align: right; font-size: 8pt; }
        .ref b { display: block; font-size: 13.5pt; }
        .pay { display: grid; grid-template-columns: 1fr auto; border: 1pt solid #000; margin-top: 2.5mm; }
        .pay > div { padding: 1.2mm 2.5mm; }
        .pay > div + div { border-left: 1pt solid #000; text-align: right; }
        .l { display: block; font-size: 7pt; }
        .ben { font-size: 11pt; font-weight: 700; }
        .amt { font-size: 16pt; font-weight: 700; white-space: nowrap; }
        .let { font-size: 8pt; padding: 1mm 2.5mm; border: 1pt solid #000; border-top: 0; }
        .con { display: grid; grid-template-columns: 1fr auto; gap: 4mm; margin-top: 2mm; }
        .con p { font-weight: 700; overflow-wrap: anywhere; }
        .meta { text-align: right; font-size: 8pt; white-space: nowrap; }
        table { width: 100%; border-collapse: collapse; font-size: 8pt; margin-top: 1.5mm; }
        th { text-align: left; font-size: 7pt; border-bottom: .75pt solid #000; padding: .5mm 1mm; }
        td { padding: .4mm 1mm; border-bottom: .25pt solid #000; vertical-align: top; }
        tr { break-inside: avoid; }
        .r { text-align: right; white-space: nowrap; }
        .nw { white-space: nowrap; }
        .tot td { font-weight: 700; border-top: .75pt solid #000; border-bottom: 0; }
        h3 { font-size: 8pt; margin-top: 3mm; }
        .consta { list-style: none; font-size: 7.5pt; margin-top: 1.5mm; }
        .fir { display: grid; grid-template-columns: auto 1fr 1fr 1fr 1.45fr; gap: 2mm; margin-top: auto; padding-top: 2mm; align-items: end; break-inside: avoid; }
        .fir:not(:has(.qr)) { grid-template-columns: 1fr 1fr 1fr 1.45fr; }
        .qr { width: 15mm; height: 15mm; display: block; image-rendering: pixelated; }
        .s { border: .75pt dashed #000; padding: 1mm 1.5mm; font-size: 7.5pt; line-height: 1.25; }
        .s span { display: block; }
        .s b { display: block; font-size: 8.5pt; }
        .s i { display: block; font-style: normal; font-family: Consolas, 'Courier New', monospace; }
        .s-mano { border-style: solid; }
        .s-mano .ln { height: 7mm; }
        .v { border: 1.75pt solid #000; padding: 1mm 2mm; font-size: 7.5pt; }
        .v b { font-size: 9pt; }
        .v .ln { height: 11mm; border-bottom: .75pt solid #000; }
        .v .ft { display: flex; justify-content: space-between; margin-top: .5mm; }
        .pie { display: flex; justify-content: space-between; gap: 3mm; font-size: 6.5pt; margin-top: 1.5mm; }
        .ck { text-align: center; width: 13mm; }
        .ent { margin-top: auto; display: grid; gap: 4mm; font-size: 8pt; padding-top: 4mm; }
        @media print {
          body { background: none; } .toolbar { display: none; }
          .pag { width: auto; margin: 0; padding: 0; box-shadow: none; break-after: page; }
          .pag:last-child { break-after: auto; }
          .pag.media { height: 264mm; }
          .pag.completa { min-height: 264mm; }
        }
      </style></head>
      <body>
        <div class="toolbar">
          <div><b>${esc(cuantas)}</b>${p.paginas.some(x => x.tamano === 'media' && x.piezas.length > 1) ? ' · córtalas por la línea ✂' : ''}
            <small>En la ventana de imprimir, en Color escoge <b>Blanco y negro</b> (Chrome lo recuerda).</small></div>
          <button onclick="window.print()">Imprimir</button>
        </div>
        ${p.paginas.map(pg => `<div class="pag ${pg.tamano}">${pg.piezas.map(pieza).join('')}</div>`).join('')}
      </body></html>`;
  }

  // La librería del QR se pide solo al imprimir (la misma de los contratos).
  let cargaQR = null;
  function libQR() {
    if (window.QRCode) return Promise.resolve(window.QRCode);
    if (!cargaQR) {
      cargaQR = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = 'https://cdn.jsdelivr.net/npm/qrcode@1.5.1/build/qrcode.min.js';
        s.onload = () => (window.QRCode ? resolve(window.QRCode) : reject(new Error('sin QRCode')));
        s.onerror = () => { cargaQR = null; reject(new Error('No se pudo cargar el QR')); };
        document.head.appendChild(s);
      });
    }
    return cargaQR;
  }
  // { [id]: dataURL }. Si la librería no llega a tiempo, la hoja sale sin QR
  // (dice igual dónde buscarla).
  async function qrsDe(hojas, base) {
    const out = {};
    try {
      const Q = await Promise.race([libQR(), new Promise((_, rej) => setTimeout(() => rej(new Error('tarde')), 4000))]);
      for (const d of hojas) {
        if (d && d.id) out[d.id] = await Q.toDataURL(enlace(base, d.id), { margin: 0, width: 180, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } });
      }
    } catch (e) {
      console.warn('[SolicitudHoja] sin QR:', e.message);
    }
    return out;
  }

  // La pestaña se abre YA (en el clic, para que el navegador no la bloquee) y
  // se llena cuando están los QR.
  function abrir(hojas, opts = {}) {
    const w = window.open('', '_blank');
    if (!w) { Toast.show('El navegador bloqueó la pestaña — permite ventanas emergentes.', 'bad'); return false; }
    const base = location.origin;
    qrsDe(hojas || [], base).then((qr) => {
      w.document.write(html(hojas, { ...opts, qr, base }));
      w.document.close();
    });
    return true;
  }

  return { html, abrir };
})();

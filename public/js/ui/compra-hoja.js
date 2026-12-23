// @ts-nocheck
// Los papeles de una compra.
//
//   CompraHoja.abrir(hoja, { por })
//       La ORDEN DE COMPRA para el proveedor. Dos formatos, como las que
//       administración arma hoy en Excel (muestras de Zuleika, 2026-12-03):
//       la internacional en inglés ("ORDEN DE COMPRA INTERNACIONAL": ordered
//       from / ordered by / invoice to / ship to, payment, currency, prices,
//       freight, special instructions) y la local en español, con ITBMS.
//       Lo aprobado en el sistema sale sellado con nombre y fecha, y queda la
//       raya por si el proveedor la quiere firmada a mano. Sin aprobar sale
//       cruzada como BORRADOR.
//       `hoja` = lo que devuelve Compras.hoja(). Con formato "hytera" sale el
//       formulario de Hytera (ui/compra-hoja-hytera.js).
//
//   CompraHoja.abrirRecepcion(espejo, recepcion|null, { por })
//       SIN PRECIOS (lo imprime bodega). Con `recepcion` null es la hoja para
//       contar lo que llegó (pedido, ya recibido y la casilla en blanco); con
//       una recepción es su constancia, para firmar y pasar a contabilidad.
//
//   CompraHoja.abrirDiferencias(informe, { por })
//       Lo que no cuadró en una recepción, para reclamarle al proveedor.
//       `informe` = Compras.informeDiferencias().
window.CompraHoja = (() => {
  const esc = (s) => FMT.esc(s);
  const n2 = (n) => (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  // El precio unitario puede traer hasta 4 decimales (piezas de centavos).
  const n4 = (n) => (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  const dmy = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(iso || '') ? iso.split('-').reverse().join('/') : '');
  const lineas = (t) => esc(t || '').replace(/\n/g, '<br>');

  const TXT = {
    internacional: {
      lang: 'en', titulo: 'ORDEN DE COMPRA INTERNACIONAL', sub: 'INTERNATIONAL PURCHASE ORDER',
      numero: 'P.O. NUMBER', fecha: 'DATE', de: 'ORDERED FROM', por: 'ORDERED BY', facturar: 'INVOICE TO', enviar: 'SHIP TO',
      atencion: 'ATTN', cuenta: 'ACCOUNT', tel: 'PHONE', pago: 'PAYMENT', moneda: 'CURRENCY', precios: 'PRICES', flete: 'FREIGHT',
      parciales: 'PARTIAL SHIPMENTS', si: 'ALLOWED', no: 'NOT ALLOWED', cotizacion: 'QUOTATION', suNumero: 'YOUR REFERENCE',
      entrega: 'REQUESTED DELIVERY', item: 'ITEM', parte: 'PART NUMBER', desc: 'DESCRIPTION', cant: 'QTY', precio: 'UNIT PRICE', total: 'TOTAL',
      subtotal: 'SUBTOTAL', descuento: 'DISCOUNT', itbms: 'TAX', granTotal: 'TOTAL', instrucciones: 'SPECIAL INSTRUCTIONS',
      preparo: 'Requested by', aprobo: 'Approved by', sello: 'Approved in the system', selloPrep: 'Prepared in the system',
      firma: 'Signature', borrador: 'DRAFT · NOT APPROVED', pie: 'Purchase order', impreso: 'Printed',
    },
    local: {
      lang: 'es', titulo: 'ORDEN DE COMPRA', sub: '',
      numero: 'N.º DE ORDEN', fecha: 'FECHA', de: 'PROVEEDOR', por: 'SOLICITA', facturar: 'FACTURAR A', enviar: 'ENTREGAR EN',
      atencion: 'ATENCIÓN', cuenta: 'CUENTA', tel: 'TEL.', pago: 'FORMA DE PAGO', moneda: 'MONEDA', precios: 'PRECIOS', flete: 'FLETE',
      parciales: 'ENTREGAS PARCIALES', si: 'SE ACEPTAN', no: 'NO SE ACEPTAN', cotizacion: 'COTIZACIÓN', suNumero: 'SU REFERENCIA',
      entrega: 'ENTREGA SOLICITADA', item: 'ÍTEM', parte: 'CÓDIGO', desc: 'DESCRIPCIÓN', cant: 'CANT.', precio: 'PRECIO UNIT.', total: 'TOTAL',
      subtotal: 'SUBTOTAL', descuento: 'DESCUENTO', itbms: 'ITBMS', granTotal: 'TOTAL', instrucciones: 'INSTRUCCIONES',
      preparo: 'Preparado por', aprobo: 'Aprobado por', sello: 'Aprobado en el sistema', selloPrep: 'Preparado en el sistema',
      firma: 'Firma', borrador: 'BORRADOR · SIN APROBAR', pie: 'Orden de compra', impreso: 'Impreso el',
    },
  };

  const CSS = `
    * { box-sizing: border-box; margin: 0; }
    body { background: #e8e6e0; font: 12.5px/1.45 'Segoe UI', Arial, sans-serif; color: #1c1c1c; }
    .toolbar { display: flex; gap: 12px; align-items: center; justify-content: flex-end; max-width: 820px; margin: 0 auto; padding: 12px 16px 0; font-size: 13px; color: #444; }
    .toolbar button { font: 600 13.5px 'Segoe UI', Arial, sans-serif; border: 0; border-radius: 8px; cursor: pointer; padding: 9px 16px; background: #0B2A47; color: #fff; }
    .hoja { position: relative; background: #fff; max-width: 820px; margin: 12px auto 28px; padding: 38px 44px; box-shadow: 0 8px 30px rgba(20,20,30,.18); overflow: hidden; }
    .agua { position: absolute; top: 42%; left: 0; right: 0; text-align: center; font: 700 54px Arial, sans-serif; letter-spacing: .08em; color: rgba(185, 28, 28, .13); transform: rotate(-24deg); pointer-events: none; }
    .cab { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; border-bottom: 2px solid #1c1c1c; padding-bottom: 10px; }
    .emp { font-size: 15px; font-weight: 700; letter-spacing: .04em; }
    .emp-d { font-size: 10.5px; color: #444; line-height: 1.35; }
    h1 { font-size: 18px; letter-spacing: .05em; margin-top: 6px; }
    h1 small { display: block; font-size: 10.5px; font-weight: 400; letter-spacing: .08em; color: #555; }
    .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .ref { text-align: right; white-space: nowrap; font-size: 11px; color: #444; }
    .ref b { display: block; font: 700 17px Consolas, monospace; color: #1c1c1c; }
    .partes { display: grid; grid-template-columns: 1fr 1fr; gap: 12px 22px; margin-top: 14px; }
    .parte h3 { font-size: 9.5px; letter-spacing: .08em; color: #555; border-bottom: 1px solid #1c1c1c; padding-bottom: 2px; margin-bottom: 4px; }
    .parte b { display: block; }
    .cond { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px 18px; margin-top: 14px; padding: 8px 10px; background: #f3f3f0; }
    .cond div span { display: block; font-size: 9.5px; letter-spacing: .07em; color: #555; }
    .cond div b { font-size: 12.5px; }
    table { width: 100%; border-collapse: collapse; margin-top: 14px; }
    th { font-size: 9.5px; letter-spacing: .07em; color: #444; text-align: left; padding: 5px 7px; border-bottom: 1.5px solid #1c1c1c; border-top: 1.5px solid #1c1c1c; }
    td { padding: 5px 7px; border-bottom: 1px solid #ddd; vertical-align: top; }
    td.mono { font-family: Consolas, monospace; white-space: nowrap; }
    .c { text-align: center; }
    .tot { display: flex; justify-content: flex-end; margin-top: 6px; }
    .tot table { width: auto; min-width: 280px; margin: 0; }
    .tot td { border: 0; padding: 3px 7px; }
    .tot tr.g td { border-top: 1.5px solid #1c1c1c; font-weight: 700; font-size: 14px; padding-top: 6px; }
    .inst { margin-top: 16px; font-size: 10.5px; line-height: 1.45; }
    .inst h3, .sec { font-size: 9.5px; letter-spacing: .08em; color: #555; margin-bottom: 3px; }
    .firmas { display: grid; grid-template-columns: 1fr 1fr; gap: 28px; margin-top: 26px; }
    .firmas.n3 { grid-template-columns: repeat(3, 1fr); }
    .f-rol { font-size: 11px; color: #444; }
    .f-nom { font-size: 12.5px; font-weight: 600; min-height: 18px; }
    .f-sello { display: inline-block; margin-top: 3px; padding: 2px 8px; border: 1.5px solid #166534; border-radius: 5px; color: #166534; font-size: 10px; }
    .f-linea { border-bottom: 1px solid #1c1c1c; height: 42px; }
    .f-pie { font-size: 10px; color: #444; margin-top: 2px; }
    .pie { margin-top: 22px; padding-top: 7px; border-top: 1px solid #ddd; font-size: 10px; color: #555; display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
    .datos { display: grid; grid-template-columns: repeat(2, 1fr); gap: 4px 22px; margin-top: 12px; }
    .datos div span { font-size: 10.5px; color: #555; margin-right: 6px; }
    .caja { display: inline-block; min-width: 54px; height: 20px; border: 1px solid #1c1c1c; }
    .nota { margin-top: 12px; padding: 8px 10px; background: #f3f3f0; font-size: 11.5px; }
    @media print {
      body { background: #fff; } .toolbar { display: none; }
      .hoja { box-shadow: none; margin: 0; max-width: none; padding: 8mm 6mm; }
      .cond, .nota { background: none; border: 1px solid #bbb; }
      tr, .firmas, .inst, .tot { break-inside: avoid; }
      .f-sello, .agua { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }`;

  const doc = (titulo, cuerpo, lang = 'es') => `<!DOCTYPE html><html lang="${lang}"><head><meta charset="utf-8">
    <title>${esc(titulo)}</title><style>${CSS}</style></head>
    <body><div class="toolbar"><button onclick="window.print()">🖨 Imprimir</button></div>${cuerpo}</body></html>`;

  // ── La orden para el proveedor ──────────────────────────────────────────
  function html(d, { por = '' } = {}) {
    if (d.formato === 'hytera') return CompraHojaHytera.html(d);
    const t = TXT[d.tipo] || TXT.internacional;
    const p = d.proveedor || {};
    const e = d.empresa || {};
    const empresa = `<b>${esc(e.nombre || '')}</b>${(e.direccion || []).map(esc).join('<br>')}`;
    const cond = [
      [t.pago, d.pago], [t.moneda, d.moneda_papel], [t.precios, d.precios], [t.flete, d.flete],
      [t.parciales, d.tipo === 'internacional' || d.parciales ? (d.parciales ? t.si : t.no) : ''],
      [t.cotizacion, d.cotizacion], [t.suNumero, d.numero_proveedor], [t.entrega, dmy(d.entrega_estimada)],
    ].filter(([, v]) => v);
    const sim = d.moneda === 'EUR' ? '€' : '$';
    const firma = (rol, f, sello) => `<div>
        <div class="f-rol">${esc(rol)}:</div>
        <div class="f-nom">${esc(f.nombre) || '&nbsp;'}</div>
        ${f.fecha ? `<div class="f-sello">✓ ${esc(sello)} · ${esc(f.fecha)}</div>` : ''}
        <div class="f-linea"></div><div class="f-pie">${esc(t.firma)}</div>
      </div>`;
    const cuerpo = `<section class="hoja">
      ${d.borrador ? `<div class="agua">${esc(t.borrador)}</div>` : ''}
      <div class="cab">
        <div><div class="emp">${esc(e.nombre || '')}</div>
          <div class="emp-d">${(e.direccion || []).map(esc).join(' · ')}${e.telefono ? ` · ${esc(e.telefono)}` : ''}</div>
          <h1>${esc(t.titulo)}${t.sub ? `<small>${esc(t.sub)}</small>` : ''}</h1></div>
        <div class="ref">${esc(t.numero)}<b>${esc(d.numero)}</b>${esc(t.fecha)}: ${esc(dmy(d.fecha))}</div>
      </div>
      <div class="partes">
        <div class="parte"><h3>${esc(t.de)}</h3><b>${esc(p.nombre || '')}</b>${lineas(p.direccion)}
          ${p.atencion ? `<br>${esc(t.atencion)}: ${esc(p.atencion)}` : ''}${p.email ? `<br>${esc(p.email)}` : ''}${p.telefono ? `<br>${esc(t.tel)}: ${esc(p.telefono)}` : ''}
          ${p.cuenta ? `<br>${esc(t.cuenta)}: <b style="display:inline">${esc(p.cuenta)}</b>` : ''}</div>
        <div class="parte"><h3>${esc(t.por)}</h3>${empresa}${e.telefono ? `<br>${esc(t.tel)}: ${esc(e.telefono)}` : ''}
          ${d.solicita.nombre ? `<br>${esc(d.solicita.nombre)}${d.solicita.email ? ` · ${esc(d.solicita.email)}` : ''}` : ''}</div>
        <div class="parte"><h3>${esc(t.facturar)}</h3>${empresa}</div>
        <div class="parte"><h3>${esc(t.enviar)}</h3>${d.enviar_a ? lineas(d.enviar_a) : empresa}</div>
      </div>
      ${cond.length ? `<div class="cond">${cond.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>` : ''}
      <table><thead><tr><th class="c">${esc(t.item)}</th><th>${esc(t.parte)}</th><th>${esc(t.desc)}</th><th class="num">${esc(t.cant)}</th><th class="num">${esc(t.precio)}</th><th class="num">${esc(t.total)}</th></tr></thead><tbody>
        ${d.lineas.map(l => `<tr><td class="c">${l.n}</td><td class="mono">${esc(l.parte)}</td><td>${esc(l.descripcion)}</td><td class="num">${esc(l.cantidad)}</td><td class="num">${n4(l.precio)}</td><td class="num">${n2(l.total)}</td></tr>`).join('')}
      </tbody></table>
      <div class="tot"><table>
        <tr><td>${esc(t.subtotal)}</td><td class="num">${sim}${n2(d.subtotal)}</td></tr>
        ${d.descuento ? `<tr><td>${esc(t.descuento)}</td><td class="num">−${sim}${n2(d.descuento)}</td></tr>` : ''}
        ${d.cargos.map(c => `<tr><td>${esc(String(c.concepto).toUpperCase())}</td><td class="num">${sim}${n2(c.monto)}</td></tr>`).join('')}
        ${d.itbms_pct ? `<tr><td>${esc(t.itbms)} ${esc(d.itbms_pct)}%</td><td class="num">${sim}${n2(d.itbms)}</td></tr>` : ''}
        <tr class="g"><td>${esc(t.granTotal)} ${esc(d.moneda_papel)}</td><td class="num">${sim}${n2(d.total)}</td></tr>
      </table></div>
      ${d.instrucciones ? `<div class="inst"><h3>${esc(t.instrucciones)}</h3>${lineas(d.instrucciones)}</div>` : ''}
      <div class="firmas">${firma(t.preparo, d.preparo, t.selloPrep)}${firma(t.aprobo, d.aprobo, t.sello)}</div>
      <div class="pie"><span>${esc(t.pie)} ${esc(d.numero)}</span><span>${esc(t.impreso)} ${esc(dmy(FMT.hoyISOPanama()))}${por && t.lang === 'es' ? ` por ${esc(por)}` : ''}</span></div>
    </section>`;
    return doc(`${t.pie} ${d.numero}`, cuerpo, t.lang);
  }

  // ── Recepción (sin precios) ─────────────────────────────────────────────
  function htmlRecepcion(o, r, { por = '' } = {}) {
    const C = window.Compras;
    const cant = new Map(((r && r.lineas) || []).map(x => [x.i, x.cantidad]));
    const filas = (o.lineas || []).map((l, i) => {
      const ya = Number(l.recibida) || 0;
      // En la constancia, "antes" es lo recibido sin contar esta recepción.
      const esta = cant.get(i) || 0;
      return `<tr><td class="c">${i + 1}</td><td class="mono">${esc(l.parte)}</td><td>${esc(l.descripcion)}</td>
        <td class="num">${esc(l.cantidad)}</td>
        ${r ? `<td class="num"><b>${esta || '—'}</b></td><td class="num">${Math.max(0, (Number(l.cantidad) || 0) - ya)}</td>`
          : `<td class="num">${ya || '—'}</td><td class="num">${Math.max(0, (Number(l.cantidad) || 0) - ya)}</td><td class="c"><span class="caja"></span></td>`}</tr>`;
    }).join('');
    const dif = r && (r.diferencias || []).length ? `<table><thead><tr><th>Renglón</th><th>Qué pasó</th><th class="num">Cant.</th><th>Detalle</th></tr></thead><tbody>
      ${r.diferencias.map(x => `<tr><td>${x.i != null ? x.i + 1 : '—'}</td><td>${esc(C.DIFERENCIAS[x.tipo] || x.tipo)}</td><td class="num">${x.cantidad || ''}</td><td>${esc(x.detalle)}</td></tr>`).join('')}</tbody></table>` : '';
    const cuerpo = `<section class="hoja">
      <div class="cab">
        <div><div class="emp">C COMUNICA, S.A.</div><h1>${r ? 'CONSTANCIA DE RECEPCIÓN' : 'HOJA DE CONTEO'}<small>ORDEN DE COMPRA · SIN PRECIOS</small></h1></div>
        <div class="ref">ORDEN<b>${esc(o.numero || '')}</b>${r ? `RECEPCIÓN ${esc(r.numero || '')}` : ''}</div>
      </div>
      <div class="datos">
        <div><span>Proveedor</span><b>${esc(o.proveedor || '')}</b></div>
        <div><span>N.º del proveedor</span><b>${esc(o.numero_proveedor || '—')}</b></div>
        <div><span>${r ? 'Llegó el' : 'Fecha del conteo'}</span><b>${r ? esc(dmy(r.fecha)) : '____ / ____ / ________'}</b></div>
        <div><span>Factura del proveedor</span><b>${r ? esc(r.factura || '—') : '____________________'}</b></div>
      </div>
      <table><thead><tr><th class="c">ÍTEM</th><th>CÓDIGO</th><th>DESCRIPCIÓN</th><th class="num">PEDIDO</th>
        ${r ? '<th class="num">LLEGÓ</th><th class="num">FALTA</th>' : '<th class="num">YA RECIBIDO</th><th class="num">FALTA</th><th class="c">LLEGÓ HOY</th>'}</tr></thead><tbody>${filas}</tbody></table>
      ${dif ? `<p class="sec" style="margin-top:16px;">DIFERENCIAS</p>${dif}` : ''}
      ${r && r.nota ? `<div class="nota"><b>Nota:</b> ${esc(r.nota)}</div>` : ''}
      ${r ? '' : '<div class="nota">Cuenta contra la factura del proveedor. Si algo llegó de menos, de más, dañado o no es lo que se pidió, anótalo al registrar la recepción en el sistema.</div>'}
      <div class="firmas">
        <div><div class="f-rol">Recibido y contado por (bodega):</div><div class="f-nom">${esc((r && r.por_nombre) || '') || '&nbsp;'}</div><div class="f-linea"></div><div class="f-pie">Firma y fecha</div></div>
        <div><div class="f-rol">Verificado por (administración):</div><div class="f-nom">&nbsp;</div><div class="f-linea"></div><div class="f-pie">Firma y fecha</div></div>
      </div>
      <div class="pie"><span>Orden de compra ${esc(o.numero || '')}${r ? ` · recepción ${esc(r.numero || '')}` : ''}</span><span>Impreso el ${esc(dmy(FMT.hoyISOPanama()))}${por ? ` por ${esc(por)}` : ''}</span></div>
    </section>`;
    return doc(`${r ? 'Recepción' : 'Conteo'} ${o.numero || ''}`, cuerpo);
  }

  // ── Informe de diferencias ──────────────────────────────────────────────
  function htmlDiferencias(d, { por = '' } = {}) {
    const cuerpo = `<section class="hoja">
      <div class="cab">
        <div><div class="emp">C COMUNICA, S.A.</div><h1>INFORME DE DIFERENCIAS<small>RECEPCIÓN DE MERCANCÍA</small></h1></div>
        <div class="ref">ORDEN<b>${esc(d.numero)}</b>RECEPCIÓN ${esc(d.recepcion)}</div>
      </div>
      <div class="datos">
        <div><span>Proveedor</span><b>${esc(d.proveedor)}</b></div>
        <div><span>N.º del proveedor</span><b>${esc(d.numero_proveedor || '—')}</b></div>
        <div><span>Llegó el</span><b>${esc(dmy(d.fecha))}</b></div>
        <div><span>Factura del proveedor</span><b>${esc(d.factura || '—')}</b></div>
      </div>
      <table><thead><tr><th class="c">ÍTEM</th><th>CÓDIGO</th><th>DESCRIPCIÓN</th><th class="num">PEDIDO</th><th>QUÉ PASÓ</th><th class="num">CANT.</th><th>DETALLE</th></tr></thead><tbody>
        ${d.filas.map(f => `<tr><td class="c">${esc(f.renglon) || '—'}</td><td class="mono">${esc(f.parte)}</td><td>${esc(f.descripcion)}</td><td class="num">${esc(f.pedido)}</td><td>${esc(f.que)}</td><td class="num">${esc(f.cantidad)}</td><td>${esc(f.detalle)}</td></tr>`).join('')}
      </tbody></table>
      ${d.nota ? `<div class="nota"><b>Nota de bodega:</b> ${esc(d.nota)}</div>` : ''}
      <div class="firmas">
        <div><div class="f-rol">Contado por (bodega):</div><div class="f-nom">${esc(d.recibio) || '&nbsp;'}</div><div class="f-linea"></div><div class="f-pie">Firma y fecha</div></div>
        <div><div class="f-rol">Verificado por (administración):</div><div class="f-nom">&nbsp;</div><div class="f-linea"></div><div class="f-pie">Firma y fecha</div></div>
      </div>
      <div class="pie"><span>Informe de diferencias · orden ${esc(d.numero)} · recepción ${esc(d.recepcion)}</span><span>Impreso el ${esc(dmy(FMT.hoyISOPanama()))}${por ? ` por ${esc(por)}` : ''}</span></div>
    </section>`;
    return doc(`Diferencias ${d.numero} ${d.recepcion}`, cuerpo);
  }

  function _abrir(contenido) {
    const w = window.open('', '_blank');
    if (!w) { Toast.show('El navegador bloqueó la pestaña — permite ventanas emergentes.', 'bad'); return false; }
    w.document.write(contenido);
    w.document.close();
    return true;
  }

  return {
    html, htmlRecepcion, htmlDiferencias,
    abrir: (hoja, opts) => _abrir(html(hoja, opts)),
    abrirRecepcion: (espejo, recepcion, opts) => _abrir(htmlRecepcion(espejo, recepcion, opts)),
    abrirDiferencias: (informe, opts) => _abrir(htmlDiferencias(informe, opts)),
  };
})();

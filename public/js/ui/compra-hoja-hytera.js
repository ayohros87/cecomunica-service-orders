// @ts-nocheck
// El formulario de Hytera ("PURCHASE ORDER", con su logo) lleno por el sistema.
//
//   CompraHojaHytera.html(hoja)   `hoja` = Compras.hoja() con formato "hytera"
//
// Hytera no acepta otro papel, así que copia el suyo renglón por renglón,
// también sus rótulos ("CONTRACT" donde va el contacto). Todo sale de la orden:
// el número de cada ítem, los importes, el total y el total en letras. Los
// datos del proveedor y del banco vienen del maestro. El nombre del archivo al
// guardarlo en PDF es el número de la orden.
window.CompraHojaHytera = (() => {
  const esc = (s) => FMT.esc(s);
  const n2 = (n) => (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const n4 = (n) => (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  // Su formulario va con el mes primero: 12/23/2026.
  const mdy = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? `${m[2]}/${m[3]}/${m[1]}` : ''; };
  const lineas = (t) => esc(t || '').replace(/\n/g, '<br>');
  const LOGO = 'data:image/jpeg;base64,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';

  const CSS = `
    @page { size: letter; margin: 8mm 10mm; }
    * { box-sizing: border-box; margin: 0; }
    body { background: gainsboro; font: 11.5px/1.25 'Times New Roman', Times, serif; color: black; }
    .toolbar { display: flex; justify-content: flex-end; max-width: 800px; margin: 0 auto; padding: 12px 0 0; }
    .toolbar button { font: 600 14px Arial, sans-serif; border: 0; border-radius: 8px; cursor: pointer; padding: 9px 16px; background: black; color: white; }
    .hoja { position: relative; background: white; max-width: 800px; margin: 12px auto 28px; padding: 30px 26px; overflow: hidden; }
    .agua { position: absolute; top: 40%; left: 0; right: 0; text-align: center; font: 700 52px Arial, sans-serif; letter-spacing: .08em; color: red; opacity: .14; transform: rotate(-24deg); pointer-events: none; }
    .emp { font: 700 15px Arial, sans-serif; }
    .tit { display: flex; justify-content: space-between; align-items: center; margin: 2px 0 6px; }
    h1 { font-size: 23px; letter-spacing: .02em; }
    .tit img { width: 108px; }
    .partes { display: grid; grid-template-columns: 1fr 1.35fr; gap: 0 14px; }
    .f { display: grid; grid-template-columns: 82px 1fr; gap: 6px; align-items: start; }
    .der .f { grid-template-columns: 130px 1fr; }
    .f > b { font-size: 12px; white-space: nowrap; padding: 1px 0; }
    .f > span { border-bottom: 1px solid darkgray; padding: 1px 0; min-height: 17px; }
    .mon { text-align: right; font-weight: 700; font-size: 13px; margin: 4px 40px 6px 0; }
    table.it { width: 100%; border-collapse: collapse; }
    .it th, .it td { border: 1.3px solid black; padding: 2.5px 5px; }
    .it th { font-size: 12.5px; }
    .it .c { text-align: center; }
    .it .n { text-align: right; white-space: nowrap; }
    .it td.n:last-child { font-weight: 700; }
    .it tr { break-inside: avoid; }
    .bajo { display: grid; grid-template-columns: 1fr 230px; gap: 20px; margin-top: 8px; }
    .rem { font-size: 13px; }
    .tot div { display: grid; grid-template-columns: 1fr 100px; gap: 8px; font-weight: 700; font-size: 12.5px; }
    .tot span + span { border-bottom: 1px solid darkgray; text-align: right; min-height: 18px; }
    .say { font-size: 13.5px; font-weight: 700; margin: 7px 0; }
    .cond { display: grid; grid-template-columns: 150px 1fr; gap: 3px 10px; align-items: baseline; }
    .cond > b { font-size: 12.5px; }
    .caja { display: inline-block; width: 12px; height: 12px; border: 1px solid black; line-height: 11px; text-align: center; font: 700 11px/11px Arial, sans-serif; vertical-align: -1px; margin: 0 3px 0 10px; }
    .firmas { display: grid; grid-template-columns: 1fr 1.3fr; gap: 60px; margin-top: 10px; font-weight: 700; break-inside: avoid; }
    .firmas .raya { height: 44px; border-bottom: 1.3px solid black; }
    .firmas div { text-align: center; }
    .firmas .quien { min-height: 34px; }
    .nota { margin-top: 8px; font-size: 9px; font-weight: 700; break-inside: avoid; }
    .nota b { font-size: 12.5px; display: block; }
    @media print { body { background: white; } .toolbar { display: none; } .hoja { margin: 0; padding: 0; max-width: none; } }`;

  const f = (k, v, fuerte) => `<div class="f"><b>${k}</b><span>${fuerte ? `<b>${v}</b>` : v}</span></div>`;
  const caja = (on) => `<span class="caja">${on ? '✓' : ''}</span>`;

  function html(d) {
    const p = d.proveedor || {};
    const e = d.empresa || {};
    const dir = (e.direccion || []).join(', ');
    // "Enviar a": el primer renglón es el nombre; lo demás, la dirección.
    const [aQuien, ...aDonde] = String(d.enviar_a || '').split('\n');
    // Su formulario tiene una casilla "Freight"; los demás cargos salen con su nombre.
    const esFlete = (c) => /flete|freight|env[ií]o|shipping/i.test(c.concepto);
    const flete = d.cargos.filter(esFlete).reduce((a, c) => a + Math.round(c.monto * 100), 0) / 100;
    const tot = (k, v) => `<div><span>${k}</span><span>${v}</span></div>`;
    const moneda = d.moneda === 'EUR' ? 'EUR' : 'U.S.';
    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(d.numero)}</title><style>${CSS}</style></head>
    <body><div class="toolbar"><button onclick="window.print()">Imprimir</button></div><section class="hoja">
      ${d.borrador ? '<div class="agua">DRAFT · NOT APPROVED</div>' : ''}
      <div class="emp">${esc(e.nombre || '')}</div>
      <div class="tit"><h1>PURCHASE ORDER</h1><img src="${LOGO}" alt="Hytera"></div>
      <div class="partes">
        <div>${f('FROM :', esc(e.nombre || ''))}${f('ADDRESS :', esc(dir))}${f('CONTACT :', esc(d.comprador))}${f('TEL/FAX :', esc(d.comprador_tel))}
          ${f('TO :', esc(p.nombre || ''))}${f('ADDRESS :', lineas(p.direccion))}${f('CONTACT :', esc(p.atencion || ''))}${f('TEL/FAX :', esc(p.telefono || ''))}</div>
        <div class="der">${f('SHIP TO :', esc(aQuien || e.nombre || ''))}${f('ADDRESS :', aQuien ? lineas(aDonde.join('\n')) : esc(dir))}${f('CONTRACT :', esc(d.comprador))}${f('TEL/FAX :', esc(d.comprador_tel))}
          ${f('ORDER NO. :', esc(d.numero), true)}${f('ORDER DATE :', esc(mdy(d.fecha_orden)), true)}${f('PLACE OF SIGNING :', esc(d.lugar_firma))}</div>
      </div>
      <div class="mon">Currency : ${esc(d.moneda)}</div>
      <table class="it"><thead><tr><th>ITEM NO.</th><th>MODEL NO.</th><th>DESCRIPTION</th><th>QTY</th><th>UNIT PRICE</th><th>AMOUNT</th></tr></thead><tbody>
        ${d.lineas.map(l => `<tr><td class="c">${l.n}</td><td class="c">${esc(l.parte)}</td><td>${esc(l.descripcion)}</td><td class="c">${esc(l.cantidad)}</td><td class="n">${n4(l.precio)}</td><td class="n">${n2(l.total)}</td></tr>`).join('')}
      </tbody></table>
      <div class="bajo">
        <div class="rem"><b>Remark:</b><br>${lineas(d.instrucciones)}</div>
        <div class="tot">${tot('Value:', n2(d.subtotal))}${tot('Freight:', flete ? n2(flete) : '')}
          ${d.cargos.filter(c => !esFlete(c)).map(c => tot(`${esc(c.concepto)}:`, n2(c.monto))).join('')}
          ${tot('Discount:', d.descuento ? n2(d.descuento) : '')}${tot('TOTAL:', n2(d.total))}</div>
      </div>
      <p class="say">TOTAL AMOUNT SAY ${moneda} ${esc(d.total_letras)}</p>
      <div class="cond">
        <b>Terms of payment :</b><span>${esc(d.pago)}</span>
        <b>Bank Information :</b><span>${lineas(d.banco)}</span>
        <b>Estimated delivery date :</b><span>Hytera will inform the exact delivery date within 5 days before delivery.</span>
        <b>Terms of trade :</b><span>${esc(d.precios)}</span>
        <b>Forwarder :</b><span>${caja(false)}Non-appointed / ${caja(!!d.agente_carga)}Appointed forwarder : ${esc(d.agente_carga)}</span>
        <b>Transportation :</b><span>By ${caja(d.transporte === 'air')}Air / ${caja(d.transporte === 'sea')}Sea / ${caja(d.transporte === 'express')}Express</span>
        <b>Notes :</b><b>1. This order should be filled accurately and is valid only with both parties' signatures.<br>2. The purchase order with both signatures can't be changed.</b>
      </div>
      <div class="firmas">
        <div><div class="quien">FOR AND ON BEHALF OF THE BUYER'S COMPANY</div><div class="raya"></div>AUTHORIZED SIGNATURE(S)</div>
        <div><div class="quien">FOR AND ON BEHALF OF<br>${esc(d.firmante)}</div><div class="raya"></div>AUTHORIZED SIGNATURE(S)</div>
      </div>
      <div class="nota"><b>NOTE :</b>BUYER SHALL NOT SUPPLY, RENT, LEND, MARKET OR DISTRIBUTE ANY PRODUCTS OR SPARE PARTS UNDER THIS PO TO TERRORISTS, INCLUDING, BUT NOT LIMITED TO, INDIVIDUALS, ENTITIES, MILITANT GROUPS OR ANY OTHER ORGANIZATIONS ASSOCIATED WITH TERRORISM.<br>
        PLEASE READ THE GENERAL TERMS AND CONDITIONS OF THE PURCHASE ORDER ON THE BACK CAREFULLY.<br>
        ONCE YOU SIGN THE PURCHASE ORDER, YOU ARE DEEMED TO ACCEPT AND AGREE TO BE LEGALLY BOUND BY AND COMPLY WITH ITS TERMS.</div>
    </section></body></html>`;
  }

  return { html };
})();

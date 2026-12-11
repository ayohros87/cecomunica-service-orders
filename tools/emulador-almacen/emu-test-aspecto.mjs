// Aspecto unificado (2026-12-11): lo que cambió de comportamiento, con el app
// real en el emulador.
//   A · con el rail desplegado el topbar no repite Buscar / Menú principal /
//       Cerrar sesión (con el rail contraído sí, porque ahí son iconos sin
//       rótulo) y los <a class="btn"> no salen subrayados;
//   B · en móvil esos tres siguen en el topbar y el cajón trae Cerrar sesión;
//   C · Cotizaciones: una "Nueva cotización" (en el topbar), chips de estado en
//       una línea, y "Avanzado" que guarda fechas y eliminadas y las cuenta;
//   D · recepción no ve "Nueva cotización" (regla que ya existía);
//   E · Almacén · Hoy pinta sin esperar a "por cuadrar" y llega al mismo total;
//   F · Órdenes no desborda de lado; Base PoC sin botones rojos por fila.
// Necesita el emulador sembrado y `npm run build`:
//   node tools/emulador-almacen/emu-test-aspecto.mjs
import { abrir, USUARIOS } from './emu-lib.mjs';
const espera = (ms) => new Promise(r => setTimeout(r, ms));
let fallos = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FALLA ') + m); if (!c) fallos++; };
const visibles = (page, sel) => page.evaluate((s) => [...document.querySelectorAll(s)]
  .filter(e => e.offsetParent !== null).map(e => e.textContent.replace(/\s+/g, ' ').trim()), sel);

// ── A · escritorio ──────────────────────────────────────────────────────
{
  const s = await abrir({ email: USUARIOS.admin, viewport: { width: 1366, height: 768 }, carpeta: 'aspecto' });
  try {
    for (const url of ['/ordenes/index.html', '/POC/index.html', '/clientes/centro.html', '/almacen/index.html', '/ordenes/nueva-orden.html']) {
      await s.ir(url, { esperar: 1500 });
      const top = await visibles(s.page, '.topbar-actions > *');
      const dup = top.filter(t => /^(Buscar|Menú principal|Cerrar sesión)/.test(t));
      ok(dup.length === 0, `A ${url}: el topbar no repite el rail` + (dup.length ? ' — ' + dup.join(', ') : ''));
      const r = await s.page.evaluate(() => {
        const salir = document.querySelector('.rail__salir');
        const sub = [...document.querySelectorAll('a.btn')].filter(a => a.offsetParent !== null)
          .filter(a => getComputedStyle(a).textDecorationLine.includes('underline') || /rgb\(0, 0, 238\)|rgb\(85, 26, 139\)/.test(getComputedStyle(a).color));
        const de = document.documentElement;
        return { salir: !!(salir && salir.offsetParent !== null), sub: sub.map(a => a.textContent.trim().slice(0, 20)), desb: de.scrollWidth - de.clientWidth };
      });
      ok(r.salir, `A ${url}: "Cerrar sesión" está en el rail`);
      ok(r.sub.length === 0, `A ${url}: ningún <a class="btn"> con pinta de enlace` + (r.sub.length ? ' — ' + r.sub.join(', ') : ''));
      ok(r.desb <= 2, `A ${url}: sin barra horizontal (${r.desb} px)`);
    }
    ok(s.errores.length === 0, 'A sin errores ' + s.errores.slice(0, 2).join(' | '));
    // Con el rail contraído (iconos sin rótulo) los tres vuelven al topbar.
    await s.page.evaluateOnNewDocument(() => { try { localStorage.setItem('cc_rail_mini', '1'); } catch { /* sin storage */ } });
    await s.ir('/clientes/centro.html', { esperar: 1500 });
    const mini = (await visibles(s.page, '.topbar-actions > *')).filter(t => /^(Buscar|Menú principal|Cerrar sesión)/.test(t));
    ok(mini.length === 3, `A rail contraído: Buscar, Menú principal y Cerrar sesión siguen en el topbar (${mini.length} de 3)`);
  } finally { await s.cerrar(); }
}

// ── B · móvil ───────────────────────────────────────────────────────────
{
  const s = await abrir({ email: USUARIOS.admin, viewport: { width: 390, height: 800, isMobile: true, hasTouch: true }, carpeta: 'aspecto' });
  try {
    await s.ir('/cotizaciones/index.html', { esperar: 1500 });
    const n = await s.page.evaluate(() => [...document.querySelectorAll('.topbar-actions .topbar-dup')].filter(e => e.offsetParent !== null).length);
    ok(n === 3, `B móvil: Buscar, Menú principal y Cerrar sesión siguen en el topbar (${n} de 3)`);
    await s.page.evaluate(() => document.querySelector('#ccRailToggle, #ccRailFab')?.click());
    await espera(400);
    const cajon = await s.page.evaluate(() => {
      const r = document.getElementById('ccRail'); const b = document.querySelector('.rail__salir');
      return { abierto: !!r && r.classList.contains('is-open'), salir: !!b && b.getBoundingClientRect().width > 0 };
    });
    ok(cajon.abierto && cajon.salir, 'B móvil: el cajón abre y trae "Cerrar sesión"');
    await s.captura('movil-cotizaciones');
  } finally { await s.cerrar(); }
}

// ── C · Cotizaciones ────────────────────────────────────────────────────
// A 1680: los chips van en una línea desde 1561 px. En portátil la columna de
// acciones (hasta siete iconos) no deja sitio y el tercer chip baja, como antes.
{
  const s = await abrir({ email: USUARIOS.admin, viewport: { width: 1680, height: 900 }, carpeta: 'aspecto' });
  try {
    await s.ir('/cotizaciones/index.html', { esperar: 2000 });
    const c = await s.page.evaluate(() => {
      const nuevas = [...document.querySelectorAll('a,button')].filter(e => e.offsetParent !== null && /Nueva cotización/.test(e.textContent));
      const filas = [...document.querySelectorAll('#tablaCotizaciones tr[data-id]')];
      const alto = filas.map(f => Math.round(f.getBoundingClientRect().height));
      const apilados = filas.filter(f => { const ch = [...f.querySelectorAll('.cc-cell-estado .chip-estado')]; return ch.length > 1 && new Set(ch.map(x => Math.round(x.getBoundingClientRect().top))).size > 1; }).length;
      const p = document.getElementById('filtrosAvanzados');
      return { nuevas: nuevas.length, enTopbar: !!document.querySelector('.topbar-actions #btnNuevaCot'), h1: document.querySelectorAll('h1').length,
        filas: filas.length, altoMax: Math.max(...alto), altoMed: [...alto].sort((a, b) => a - b)[alto.length >> 1], apilados, panelOculto: p.hidden, fechaVisible: document.getElementById('filtroDesde').offsetParent !== null,
        stats: ['statTotal', 'statPendientes', 'statMontoAprobado', 'statTasa'].map(id => document.getElementById(id).textContent.trim()) };
    });
    ok(c.nuevas === 1 && c.enTopbar, `C una sola "Nueva cotización", en el topbar (${c.nuevas})`);
    ok(c.h1 === 1, `C un solo título en la página (${c.h1} h1)`);
    ok(c.filas > 5 && c.apilados === 0, `C chips de estado en una línea (${c.apilados} filas apiladas de ${c.filas})`);
    // La más alta depende de un nombre de cliente largo, no de los chips.
    ok(c.altoMed <= 66, `C filas bajas (mediana ${c.altoMed} px, la más alta ${c.altoMax}; antes 112 con tres chips)`);
    ok(c.stats.every(t => t && t !== '—'), 'C la tira conserva los cuatro números: ' + c.stats.join(' · '));
    ok(c.panelOculto && !c.fechaVisible, 'C fechas y "eliminadas" arrancan plegadas');
    const antes = c.filas;
    await s.clic('#btnAvanzado');
    const abierto = await s.page.evaluate(() => ({ v: document.getElementById('filtroDesde').offsetParent !== null, a: document.getElementById('btnAvanzado').getAttribute('aria-expanded') }));
    ok(abierto.v && abierto.a === 'true', 'C "Avanzado" despliega las fechas');
    await s.page.evaluate(() => { const i = document.getElementById('filtroDesde'); i.value = '2026-11-13'; i.dispatchEvent(new Event('change', { bubbles: true })); });
    await espera(500);
    const con = await s.page.evaluate(() => ({ n: document.getElementById('avanzadoN').textContent, oculto: document.getElementById('avanzadoN').hidden, filas: document.querySelectorAll('#tablaCotizaciones tr[data-id]').length }));
    ok(con.n === '1' && !con.oculto, `C el botón cuenta el filtro puesto (${con.n})`);
    ok(con.filas > 0 && con.filas < antes, `C la fecha sí recorta la lista (${antes} → ${con.filas})`);
    await s.clic('#btnAvanzado');
    const plegado = await s.page.evaluate(() => ({ oculto: document.getElementById('filtrosAvanzados').hidden, n: document.getElementById('avanzadoN').textContent }));
    ok(plegado.oculto && plegado.n === '1', 'C plegado, el botón sigue avisando que hay un filtro');
    await s.captura('cotizaciones-avanzado');
    ok(s.errores.length === 0, 'C sin errores ' + s.errores.slice(0, 2).join(' | '));
  } finally { await s.cerrar(); }
}

// ── D · recepción no crea cotizaciones ──────────────────────────────────
{
  const s = await abrir({ email: USUARIOS.recepcion, viewport: { width: 1366, height: 768 }, carpeta: 'aspecto' });
  try {
    await s.ir('/cotizaciones/index.html', { esperar: 2000 });
    const v = await s.page.evaluate(() => { const b = document.getElementById('btnNuevaCot'); return !!b && b.offsetParent !== null; });
    ok(!v, 'D recepción no ve "Nueva cotización"');
  } finally { await s.cerrar(); }
}

// ── E · Almacén · Hoy ───────────────────────────────────────────────────
{
  const s = await abrir({ email: USUARIOS.inventario, viewport: { width: 1366, height: 768 }, carpeta: 'aspecto' });
  try {
    await s.page.goto('http://127.0.0.1:5000/almacen/index.html', { waitUntil: 'domcontentloaded' });
    const t0 = Date.now(); let tPinta = null, tFin = null, vioAviso = false;
    for (let i = 0; i < 80 && tFin === null; i++) {
      const r = await s.page.evaluate(() => { const l = document.getElementById('loader'); const g = document.getElementById('hoyGrupos');
        return { spin: l ? getComputedStyle(l).display !== 'none' : false, txt: g ? g.innerText.length : 0, pend: !!document.querySelector('[data-cuadrar-pend]') }; }).catch(() => null);
      if (r) {
        if (r.pend) vioAviso = true;
        if (tPinta === null && r.txt > 200 && !r.spin) tPinta = Date.now() - t0;
        if (tPinta !== null && !r.pend) tFin = Date.now() - t0;
      }
      await espera(150);
    }
    ok(tPinta !== null && tPinta < 3500, `E la bandeja se pinta en ${tPinta} ms (antes esperaba ~5,700 con el spinner)`);
    ok(vioAviso, 'E mientras tanto avisa "Buscando radios por cuadrar…"');
    ok(tFin !== null, `E "por cuadrar" termina y el aviso se va (${tFin} ms)`);
    await espera(600);
    const fin = await s.page.evaluate(() => ({ grupos: document.querySelectorAll('#hoyGrupos .bj-grupo, #hoyGrupos section').length, cuadrar: /Por cuadrar/.test(document.getElementById('hoyGrupos').innerText),
      spin: getComputedStyle(document.getElementById('loader')).display !== 'none', falla: document.getElementById('avisoFallidas')?.offsetParent !== null }));
    ok(!fin.spin && !fin.falla, 'E sin spinner colgado ni aviso de lectura fallida');
    console.log(`       (grupos: ${fin.grupos}; "Por cuadrar" ${fin.cuadrar ? 'con filas' : 'sin filas en estos datos'})`);
    ok(s.errores.filter(e => !/401|Unauthenticated/.test(e)).length === 0, 'E sin errores ' + s.errores.slice(0, 2).join(' | '));
  } finally { await s.cerrar(); }
}

// ── F · Órdenes y Base PoC ──────────────────────────────────────────────
{
  const s = await abrir({ email: USUARIOS.recepcion, viewport: { width: 1280, height: 768 }, carpeta: 'aspecto' });
  try {
    await s.ir('/ordenes/index.html', { esperar: 2000 });
    const o = await s.page.evaluate(() => { const de = document.documentElement; const t = document.querySelector('#ordersTable, .orders-table');
      const fuera = [...document.querySelectorAll('.acciones-wrap')].filter(w => w.getBoundingClientRect().right > t.getBoundingClientRect().right + 1).length;
      return { desb: de.scrollWidth - de.clientWidth, fuera, filas: document.querySelectorAll('tr[data-orden-row]').length }; });
    ok(o.filas > 5 && o.desb <= 2 && o.fuera === 0, `F Órdenes a 1280: sin barra horizontal (${o.desb} px) y ninguna acción fuera de la tabla (${o.fuera})`);
    await s.ir('/POC/index.html', { esperar: 2000 });
    const p = await s.page.evaluate(() => { const hs = [...document.querySelectorAll('#devicesTable tr')].map(r => Math.round(r.getBoundingClientRect().height)).filter(Boolean).sort((a, b) => a - b);
      return { rojos: document.querySelectorAll('#devicesTable .btn-danger').length, cerrar: document.querySelectorAll('#devicesTable .btn-fila-peligro').length, mediana: hs[hs.length >> 1], filas: hs.length }; });
    ok(p.rojos === 0 && p.cerrar > 0, `F Base PoC: ningún botón rojo por fila (${p.rojos}); "Cerrar ficha" sigue en las ${p.cerrar} filas`);
    ok(p.mediana <= 100, `F Base PoC: fila mediana de ${p.mediana} px (antes 120 a este ancho)`);
    ok(s.errores.length === 0, 'F sin errores ' + s.errores.slice(0, 2).join(' | '));
  } finally { await s.cerrar(); }
}

console.log(fallos ? `\n${fallos} FALLO(S)` : '\nTODO OK');
process.exit(fallos ? 1 : 0);

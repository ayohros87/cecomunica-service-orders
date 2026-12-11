// Home por rol (2026-10-09) contra el emulador: el inicio del vendedor es el
// Centro (redirección + rail), el técnico ve su lista de órdenes abierta
// sola. Desde 2026-12-11 los demás ven UNA fila de fichas con lo que no está
// en cero (el admin, sin las colas del taller) y recepción ve sus conteos en
// la tarjeta de cada módulo. Abre, lee, hace un clic y pulsa un atajo.
//   node emu-test-home-rol.mjs
import { abrir, USUARIOS } from './emu-lib.mjs';

let fallos = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FALLA ') + m); if (!c) fallos++; };

// ═══ A · Vendedor: inicio = Centro ═══
{
  const s = await abrir({ email: USUARIOS.vendedor, viewport: 'escritorio', carpeta: 'home-rol' });
  await s.ir('/index.html', { esperar: 1500 });
  const llego = await s.page.waitForFunction(() => location.pathname.includes('/clientes/centro'), { timeout: 15000 }).then(() => true).catch(() => false);
  ok(llego, `el vendedor que entra al home aterriza en el Centro (${await s.page.evaluate(() => location.pathname)})`);
  await s.quieto(1500, 15000);
  const rail = await s.page.evaluate(() => ({
    inicio: document.querySelector('#ccRail a[title="Inicio"]')?.getAttribute('href'),
    inicioActivo: document.querySelector('#ccRail a[title="Inicio"]')?.classList.contains('is-active'),
    centroLink: !!document.querySelector('#ccRail a[title="Centro de gestión"]'),
    tiles: [...document.querySelectorAll('#cgSenales .cg-senal .lbl')].map(e => e.textContent.trim()),
    cotiz: document.querySelector('#cgSenales a.cg-senal[href*="cotizaciones"]')?.textContent.replace(/\s+/g, ' ').trim() || '',
  }));
  console.log('\n── vendedor · Centro como inicio', JSON.stringify(rail));
  ok(rail.inicio === '/clientes/centro.html', `"Inicio" del rail apunta al Centro (${rail.inicio})`);
  ok(rail.inicioActivo, '"Inicio" sale activo estando en el Centro');
  ok(!rail.centroLink, 'no hay entrada duplicada "Centro de gestión" en el rail');
  ok(rail.tiles.includes('Mis cotizaciones'), `tile "Mis cotizaciones" en las señales del Centro (${rail.tiles.join(' · ')})`);
  await s.page.waitForFunction(() => !/…/.test(document.querySelector('#cgSenales a.cg-senal[href*="cotizaciones"]')?.textContent || '…'), { timeout: 15000 }).catch(() => {});
  const cotiz = await s.page.evaluate(() => document.querySelector('#cgSenales a.cg-senal[href*="cotizaciones"] .v')?.textContent.trim());
  ok(/^\d+$/.test(cotiz || ''), `el conteo de cotizaciones llegó (${cotiz})`);
  await s.captura('vendedor-centro-inicio');
  ok(s.errores.length === 0, `sin errores ${s.errores.length ? JSON.stringify(s.errores).slice(0, 200) : ''}`);
  await s.cerrar();
}

// ═══ B · Técnico: su lista abierta sola ═══
{
  const s = await abrir({ email: USUARIOS.tecnico, viewport: 'escritorio', carpeta: 'home-rol' });
  await s.ir('/index.html', { esperar: 2000 });
  const hayPanel = await s.page.waitForSelector('[data-signal-panel="S5"] .bj-row, [data-signal-panel="S5"] .bj-lista-vacia', { timeout: 20000 }).then(() => true).catch(() => false);
  const r = await s.page.evaluate(() => ({
    tiles: document.querySelectorAll('#signalsRow .kpi').length,
    abierto: document.querySelector('#signalsRow [data-signal="S5"]')?.getAttribute('aria-expanded'),
    titulo: document.querySelector('[data-signal-panel="S5"] .bj-panel-h')?.textContent.replace(/\s+/g, ' ').trim() || '',
    filas: document.querySelectorAll('[data-signal-panel="S5"] .bj-row').length,
    ctas: [...document.querySelectorAll('[data-signal-panel="S5"] .bj-row a.bj-cta')].map(a => a.getAttribute('href')).slice(0, 3),
  }));
  console.log('\n── técnico · inicio', JSON.stringify(r));
  ok(hayPanel && r.abierto === 'true', 'la señal "Mis órdenes asignadas" se abre sola como lista');
  ok(/Mis órdenes asignadas/.test(r.titulo), `panel con su título (${r.titulo})`);
  ok(r.filas === 0 || r.ctas.every(h => /\?ficha=/.test(h)), `cada fila abre la ficha de la orden (${r.ctas.join(' · ') || 'sin filas'})`);
  await s.captura('tecnico-inicio');
  ok(s.errores.length === 0, `sin errores ${s.errores.length ? JSON.stringify(s.errores).slice(0, 200) : ''}`);
  await s.cerrar();
}

// Trampa de uso: lo que la página manda a Uso.accion queda en sessionStorage
// (sobrevive a la navegación) para poder leerlo en la página siguiente.
const trampaUso = (page) => page.evaluate(() => {
  sessionStorage.setItem('__uso', '[]');
  const o = window.Uso.accion.bind(window.Uso);
  window.Uso.accion = (slug) => {
    const a = JSON.parse(sessionStorage.getItem('__uso') || '[]'); a.push(slug);
    sessionStorage.setItem('__uso', JSON.stringify(a));
    return o(slug);
  };
});
const usoVisto = (page) => page.evaluate(() => JSON.parse(sessionStorage.getItem('__uso') || '[]'));
const contado = (page) => page.waitForFunction(() => !document.querySelector('#signalsRow .kpi.is-loading'), { timeout: 20000 }).catch(() => {});
const leerInicio = (page) => page.evaluate(() => {
  const m = document.getElementById('signalsRow');
  return {
    chips: m.classList.contains('signals--chips'),
    alto: Math.round(m.getBoundingClientRect().height),
    fila: [...m.querySelectorAll('.kpis > .kpi')].map(k => `${k.dataset.signal}=${k.querySelector('.kpi__val').textContent.trim()}`),
    cerosALaVista: [...m.querySelectorAll('.kpis-zero__items .kpi')].filter(k => k.offsetParent !== null).length,
    viejas: m.querySelectorAll('.kpis-grupo, .kpis-deuda').length,
    frase: m.querySelector('.kpis-zero:not([hidden]) .kpis-zero__label')?.textContent || '',
    tarjetas: Object.fromEntries([...document.querySelectorAll('#gridModulos .mcard--pend')].map(c => [c.dataset.mod, [...c.querySelectorAll('[data-pend-go]')].map(i => `${i.dataset.pendGo}=${i.innerText.replace(/\s+/g, ' ').trim()}`)])),
    subtituloTapado: [...document.querySelectorAll('#gridModulos .mcard--pend .mcard__s')].every(x => x.offsetParent === null),
    buscador: Math.round(document.getElementById('buscador').getBoundingClientRect().top),
    path: location.pathname,
  };
});

// ═══ C · Administrador: una fila de fichas, colas del taller en la tarjeta ═══
{
  const s = await abrir({ email: USUARIOS.admin, viewport: 'escritorio', carpeta: 'home-rol' });
  await s.ir('/index.html', { esperar: 2500 });
  await contado(s.page); await s.quieto(1200, 15000);
  const r = await leerInicio(s.page);
  console.log('\n── admin · inicio', JSON.stringify(r));
  ok(r.chips && r.viejas === 0, 'fila de fichas: sin bloques con rótulo ni franja "Seguimiento"');
  ok(r.fila.every(x => !/=0$/.test(x)) && r.cerosALaVista === 0, `en la fila solo lo que no está en cero (${r.fila.join(' · ') || 'nada'})`);
  ok(r.fila.length > 0 || /Todo al día/.test(r.frase), `con todo en cero queda la frase (${r.frase || 'hay fichas'})`);
  ok(!r.fila.some(x => /^(OPC|EST|LPC|REGG|S1|S4Q)=/.test(x)), 'las colas de taller y recepción ya no están en la fila del admin');
  ok(r.alto <= 80, `la fila mide ${r.alto} px (antes 243)`);
  ok(Object.keys(r.tarjetas).every(m => m === 'ordenes') && r.subtituloTapado, `por asignar y QC van en la tarjeta de Órdenes (${JSON.stringify(r.tarjetas)})`);
  await s.captura('admin-inicio');
  ok(s.errores.length === 0, `sin errores ${s.errores.length ? JSON.stringify(s.errores).slice(0, 200) : ''}`);
  // "Ver como vendedor" se queda en el home
  await s.ir('/index.html?as=vendedor', { esperar: 2000 });
  const quedo = await s.page.evaluate(() => location.pathname);
  ok(/index\.html|^\/$/.test(quedo), `"Ver como vendedor" no redirige (${quedo})`);
  await s.cerrar();
}

// ═══ D · Recepción: arriba solo "por crear"; el resto, en la tarjeta de su módulo ═══
{
  const s = await abrir({ email: USUARIOS.recepcion, viewport: 'escritorio', carpeta: 'home-rol' });
  await s.ir('/index.html', { esperar: 2500 });
  await contado(s.page); await s.quieto(1200, 15000);
  const r = await leerInicio(s.page);
  console.log('\n── recepción · inicio', JSON.stringify(r));
  ok(r.fila.length === 1 && /^OPC=/.test(r.fila[0]) && /index|^\/$/.test(r.path), `recepción: arriba solo "Órdenes por crear" (${r.fila.join(' · ')}), se queda en el home`);
  // Su lista solo existe aquí: la ficha la abre en el sitio.
  await s.page.click('#signalsRow [data-signal="OPC"]');
  const panelOpc = await s.page.waitForFunction(() => (document.querySelector('[data-signal-panel="OPC"]')?.innerText || '').trim().length > 0, { timeout: 20000 }).then(() => true).catch(() => false);
  ok(panelOpc, 'la ficha "Órdenes por crear" abre su lista aquí mismo');
  await s.captura('recepcion-por-crear');
  await s.page.click('#signalsRow [data-signal="OPC"]');
  const conteos = Object.values(r.tarjetas).flat();
  ok(conteos.every(x => !/=0 /.test(x)) && !conteos.some(x => /^S1=/.test(x)), `en las tarjetas solo lo que hay, sin "por asignar" (${JSON.stringify(r.tarjetas)})`);
  await s.captura('recepcion-inicio');
  if (!conteos.length) console.log('  (el dataset no trae pendientes de recepción: no se prueba el clic)');
  else {
    const id = conteos[0].split('=')[0];
    await trampaUso(s.page);
    const href = await s.page.evaluate((i) => window.HomeSignals.SIGNALS[i].href, id);
    await Promise.all([s.page.waitForNavigation({ timeout: 15000 }).catch(() => {}), s.page.click(`[data-pend-go="${id}"]`)]);
    const llego = await s.page.evaluate(() => location.pathname + location.search);
    const uso = await usoVisto(s.page);
    ok(llego.split('?')[0].replace(/^\//, '') === href.split('?')[0], `el conteo ${id} lleva a su módulo (${llego}; destino ${href})`);
    ok(uso.includes(`home.tarjeta.${id}`) && !uso.some(x => x.startsWith('home.modulo.')), `cuenta home.tarjeta.${id} y no además home.modulo (${uso.join(', ')})`);
  }
  ok(s.errores.length === 0, `sin errores ${s.errores.length ? JSON.stringify(s.errores).slice(0, 200) : ''}`);
  await s.cerrar();
}

// ═══ E · Jefa de taller: sus señales, en fichas que abren su lista ═══
{
  const s = await abrir({ email: USUARIOS.jefe_taller, viewport: 'escritorio', carpeta: 'home-rol' });
  await s.ir('/index.html', { esperar: 2500 });
  await contado(s.page); await s.quieto(1200, 15000);
  const r = await leerInicio(s.page);
  console.log('\n── jefa de taller · inicio', JSON.stringify(r));
  ok(r.chips && Object.keys(r.tarjetas).length === 0, 'sus señales siguen arriba, en fichas');
  ok(r.fila.every(x => /^(S1|EST|S4Q|SAP|ENT)=/.test(x)), `son las cinco de siempre (${r.fila.join(' · ')})`);
  const abre = await s.page.evaluate(() => document.querySelector('#signalsRow .kpis > .kpi--abre')?.dataset.signal || null);
  if (abre) {
    await s.page.click(`#signalsRow [data-signal="${abre}"]`);
    const panel = await s.page.waitForSelector(`[data-signal-panel="${abre}"] .bj-row, [data-signal-panel="${abre}"] .bj-lista-vacia`, { timeout: 20000 }).then(() => true).catch(() => false);
    const p = await s.page.evaluate((id) => ({ exp: document.querySelector(`[data-signal="${id}"]`).getAttribute('aria-expanded'), filas: document.querySelectorAll(`[data-signal-panel="${id}"] .bj-row`).length,
      debajo: document.querySelector('.bj-panel').getBoundingClientRect().top >= document.querySelector('#signalsRow .kpis').getBoundingClientRect().bottom,
      ancho: Math.round(document.querySelector('.bj-panel').getBoundingClientRect().width), fila: Math.round(document.getElementById('signalsRow').getBoundingClientRect().width) }), abre);
    ok(panel && p.exp === 'true' && p.debajo, `la ficha ${abre} abre su lista debajo (${p.filas} filas)`);
    ok(p.ancho > p.fila * 0.9, `el panel ocupa el ancho completo (${p.ancho} de ${p.fila})`);
    await s.captura('jefe-taller-ficha-abierta');
  }
  // Atajo de teclado: llega a Órdenes y se cuenta aparte del clic.
  await s.page.evaluate(() => document.activeElement?.blur());
  await trampaUso(s.page);
  await Promise.all([s.page.waitForNavigation({ timeout: 15000 }).catch(() => {}), s.page.keyboard.press('o')]);
  const uso = await usoVisto(s.page);
  ok(/ordenes/.test(await s.page.evaluate(() => location.pathname)) && uso.includes('home.atajo.ordenes') && !uso.includes('home.modulo.ordenes'), `la tecla O cuenta home.atajo.ordenes (${uso.join(', ')})`);
  ok(s.errores.length === 0, `sin errores ${s.errores.length ? JSON.stringify(s.errores).slice(0, 200) : ''}`);
  await s.cerrar();
}

console.log(fallos ? `\n${fallos} FALLA(S)` : '\nTODO OK');
process.exit(fallos ? 1 : 0);

// Base PoC: todo el botonerío se cuenta y los botones de fila no se pierden
// (2026-12-11). Comprueba, con recepción y en la página real del build:
//   A · ningún control a la vista se queda sin nombre de sonda — barra, menús
//       "Más", "Duplicados" y "Contratos recientes", filtros, encabezado, fila,
//       pie, editor de SIM y cajón de edición;
//   B · los clics nuevos llegan a uso_diario con su nombre, y ningún nombre
//       trae el de un grupo del cliente;
//   C · la columna de acciones queda dentro del marco a 1920 y a 1366, también
//       con la tabla corrida de lado, y con fondo propio;
//   D · cambiar el campo con texto escrito vuelve a buscar, y la búsqueda
//       vacía y el campo elegido quedan contados;
//   E · sin selección los botones que la exigen se ven apagados, y pulsarlos
//       así queda contado;
//   F · "Mostrar todo" ya no pone un "Restaurar" en fichas vivas.
// Corre contra el emulador sembrado, con `npm run build` hecho (no está en CI):
//   node tools/emulador-almacen/emu-test-poc-sondas.mjs
import { createRequire } from 'node:module';
import { abrir, USUARIOS, FS_HOST } from './emu-lib.mjs';
const require = createRequire(new URL('../../functions/', import.meta.url));
process.env.FIRESTORE_EMULATOR_HOST = FS_HOST;
const admin = require('firebase-admin');
admin.initializeApp({ projectId: 'cecomunica-service-orders' });
const db = admin.firestore();

const HOY = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Panama' });
const fallos = [];
const ok = (c, msg) => { console.log((c ? 'OK     ' : 'FALLA  ') + msg); if (!c) fallos.push(msg); };
const espera = (ms) => new Promise(r => setTimeout(r, ms));
const RUIDO = /favicon|aggregates|identitytoolkit|PRODUCCIÓN|ERR_|Failed to load resource|dialog nativo/;

await db.collection('uso_diario').doc(HOY).delete();

// Controles a la vista sin nombre de sonda. Un <select> o una casilla se
// nombran por su id (evento change); lo demás, por lo que UsoAuto.nombreDe
// saque del control o de su contenedor pulsable.
const sinSonda = (page, raiz = 'body') => page.evaluate((raiz) => {
  const U = window.UsoAuto;
  const vis = (e) => e.offsetParent !== null || getComputedStyle(e).position === 'fixed';
  const base = document.querySelector(raiz);
  if (!base) return ['(no está ' + raiz + ')'];
  const out = [];
  for (const e of base.querySelectorAll('button, a[href], [onclick], [role="button"], select, input[type="checkbox"], input[type="radio"]')) {
    if (!vis(e) || e.closest('#ccRail, .search-palette, [data-sonda-off]')) continue;
    let n;
    if (e.tagName === 'SELECT') n = U.deId(e.id) || e.getAttribute('data-sonda');
    else if (e.tagName === 'INPUT') {
      const c = e.closest(U.SELECTOR);
      n = U.deId(e.id) || (c ? U.nombreDe(c) : null);
    } else { const c = e.closest(U.SELECTOR); n = c ? U.nombreDe(c) : null; }
    if (!n) out.push(e.tagName.toLowerCase() + ' «' + (e.getAttribute('title') || e.getAttribute('aria-label') || e.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40) + '»');
  }
  return [...new Set(out)];
}, raiz);

let hayChips = false;
const acciones = async () => ((await db.collection('uso_diario').doc(HOY).get()).data() || {}).acciones || {};

const s = await abrir({ email: USUARIOS.recepcion, viewport: { width: 1920, height: 950 }, carpeta: 'poc-sondas' });
const p = s.page;
try {
  await s.ir('/POC/index.html', { esperar: 1800 });
  const nFilas = () => p.evaluate(() => document.querySelectorAll('#devicesTable tr[data-id]').length);
  ok(await nFilas() === 50, `página inicial: ${await nFilas()} filas`);

  // ── A · nada a la vista sin sonda
  let faltan = await sinSonda(p);
  ok(faltan.length === 0, `A página: controles sin sonda → ${faltan.length ? faltan.join(' · ') : 'ninguno'}`);
  for (const [btn, nombre] of [['#pocMasBtn', 'menú Más'], ['#pocMasFiltrosBtn', 'menú Más filtros'], ['#pocContratosBtn', 'menú Contratos recientes']]) {
    await p.click(btn); await s.quieto(900, 8000);
    faltan = await sinSonda(p, '.poc-sticky-controls, .ds-card');
    const faltanCard = await sinSonda(p, '.ds-card');
    ok(faltan.length === 0 && faltanCard.length === 0, `A ${nombre}: sin sonda → ${[...faltan, ...faltanCard].join(' · ') || 'ninguno'}`);
    await p.click(btn); await espera(200);
  }

  // ── C · la columna de acciones, dentro del marco
  const medir = () => p.evaluate(() => {
    const w = document.querySelector('.app-table-wrap').getBoundingClientRect();
    const celdas = [...document.querySelectorAll('#devicesTable td.poc-acciones')];
    const fuera = celdas.filter(c => { const r = c.getBoundingClientRect(); return r.right > w.right + 1 || r.left < w.left; }).length;
    const botonesFuera = [...document.querySelectorAll('#devicesTable td.poc-acciones button')].filter(b => b.getBoundingClientRect().right > w.right + 1).length;
    const fondos = [...new Set(celdas.slice(0, 6).map(c => getComputedStyle(c).backgroundColor))];
    const wrap = document.querySelector('.app-table-wrap');
    return { celdas: celdas.length, fuera, botonesFuera, fondos, corre: wrap.scrollWidth - wrap.clientWidth, th: getComputedStyle(document.querySelector('table[aria-label="Base PoC"] thead th:last-child')).position };
  });
  let m = await medir();
  ok(m.celdas === 50 && m.fuera === 0 && m.botonesFuera === 0, `C 1920: ${m.celdas} celdas de acciones, ${m.fuera} fuera del marco, ${m.botonesFuera} botones cortados (la tabla corre ${m.corre} px)`);
  ok(m.fondos.every(f => f !== 'rgba(0, 0, 0, 0)'), `C la celda pegada tiene fondo propio (${m.fondos.join(' / ')})`);
  ok(m.th === 'sticky', 'C el encabezado "Acciones" también queda pegado');
  await s.captura('01-1920');
  await p.setViewport({ width: 1366, height: 768 }); await espera(400);
  m = await medir();
  ok(m.fuera === 0 && m.botonesFuera === 0 && m.corre > 0, `C 1366: la tabla corre ${m.corre} px y los botones de fila siguen a la vista (${m.botonesFuera} cortados)`);
  await p.evaluate(() => { document.querySelector('.app-table-wrap').scrollLeft = 150; }); await espera(200);
  m = await medir();
  ok(m.fuera === 0 && m.botonesFuera === 0, `C 1366 corrida 150 px: acciones a la vista (${m.botonesFuera} cortados)`);
  await s.captura('02-1366-corrida');
  await p.evaluate(() => { document.querySelector('.app-table-wrap').scrollLeft = 0; });
  await p.setViewport({ width: 1920, height: 950 }); await espera(300);

  // ── E · apagados sin selección; pulsar así queda contado
  const apagada = () => p.evaluate(() => ({
    cls: document.querySelector('.poc-sticky-controls').classList.contains('sin-seleccion'),
    op: getComputedStyle(document.getElementById('btnCopiarSeriales')).opacity,
    n: document.querySelectorAll('.poc-sticky-controls .necesita-sel').length,
  }));
  let a = await apagada();
  ok(a.cls && Number(a.op) < 1 && a.n === 9, `E sin selección: barra apagada (opacidad ${a.op}, ${a.n} botones la exigen)`);
  await p.click('#btnCopiarSeriales'); await espera(400);
  ok((await s.toasts()).some(t => /Selecciona al menos un equipo/.test(JSON.stringify(t))), 'E pulsarlo sin selección sigue dando el aviso');

  // ── B · clics de fila
  await p.click('#devicesTable tr[data-id] .seleccion-sim'); await espera(300);
  a = await apagada();
  ok(!a.cls && Number(a.op) === 1, `E con un radio marcado la barra se enciende (opacidad ${a.op})`);
  await p.click('#encabezadoTabla .check-activos'); await espera(300);
  await p.click('#encabezadoTabla .check-all'); await espera(200);
  await p.click('#encabezadoTabla .check-all'); await espera(300);
  await p.evaluate(() => PocList.seleccionarTodo(false)); await espera(200);
  a = await apagada();
  ok(a.cls, 'E al desmarcar todo la barra vuelve a apagarse');
  await p.click('#pocEstadoActivos'); await s.quieto(1200, 10000);
  await p.click('#pocEstadoTodos'); await s.quieto(1200, 10000);

  // Editor de SIM en la fila y cajón de edición: abiertos, tampoco hay control sin nombre.
  await p.click('#devicesTable tr[data-id] [data-sim-editar]'); await espera(500);
  faltan = await sinSonda(p, '#devicesTable');
  ok(faltan.length === 0, `A editor de SIM en la fila: sin sonda → ${faltan.join(' · ') || 'ninguno'}`);
  // El editor ensancha la fila: sus botones no pueden quedar debajo de la
  // columna de acciones pegada (un clic en Cancelar caería en "Cerrar ficha").
  const tapa = await p.evaluate(() => {
    const b = document.querySelector('#devicesTable [data-sim="cancelar"]').getBoundingClientRect();
    const arriba = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    return { quien: arriba ? (arriba.closest('button') || arriba).getAttribute('data-sim') || (arriba.closest('button') || arriba).getAttribute('data-sonda') || arriba.tagName : null,
      pos: getComputedStyle(document.querySelector('#devicesTable tr:has(.sim-inline) td.poc-acciones')).position };
  });
  ok(tapa.quien === 'cancelar' && tapa.pos === 'static', `C con el editor de SIM abierto, "Cancelar" queda encima (${tapa.quien}) y la celda de esa fila no se pega (${tapa.pos})`);
  await p.click('#devicesTable [data-sim="cancelar"]'); await espera(300);
  await p.click('#devicesTable tr[data-id] [data-sonda="fila-editar"]'); await s.quieto(900, 8000);
  const cajon = await p.evaluate(() => (document.querySelector('tr.row-editing') && document.querySelector('.drawer-actions')) ? '#' + (document.querySelector('.drawer-actions').closest('[id]') || {}).id : null);
  ok(!!cajon, `el lápiz abre el cajón de edición (${cajon})`);
  if (cajon) {
    faltan = await sinSonda(p, cajon);
    ok(faltan.length === 0, `A cajón de edición: sin sonda → ${faltan.join(' · ') || 'ninguno'}`);
    // Los chips se repintan con cada clic: se buscan de nuevo cada vez.
    hayChips = !!(await p.$(`${cajon} .grupo-chip`));
    if (hayChips) { await p.click(`${cajon} .grupo-chip`); await espera(300); await p.click(`${cajon} .grupo-chip`); await espera(300); }
    console.log('       chips de grupo en el cajón:', hayChips ? 'sí' : 'no hay (cliente sin catálogo)');
    await p.evaluate(() => PocEdit.cerrar()); await espera(400);
  }

  // ── D · cambiar el campo con texto escrito vuelve a buscar
  // El buscador arranca en "Todo" (2026-12-21) y ahí un serial sí aparece.
  const serial = await p.evaluate(() => document.querySelector('#devicesTable tr[data-id]').cells[4].textContent.trim());
  ok(await p.$eval('#filtroCampo', e => e.value) === 'todo', 'D el buscador arranca en "Todo"');
  await p.type('#filtroValor', serial, { delay: 15 }); await s.quieto(1500, 12000); await espera(900);
  ok(await nFilas() >= 1, `D con "Todo" el serial aparece sin tocar el selector (${await nFilas()})`);
  await p.select('#filtroCampo', 'cliente'); await s.quieto(1500, 12000); await espera(900);
  const conCliente = await nFilas();
  await p.select('#filtroCampo', 'serial'); await s.quieto(1500, 12000);
  const conSerial = await nFilas();
  ok(conCliente === 0 && conSerial >= 1, `D un serial con "Cliente": ${conCliente} filas; al pasar a "Serial" sin tocar el texto: ${conSerial}`);
  a = await apagada();
  ok(a.cls, 'E tras repintar la lista la barra queda apagada');
  await p.click('.filter-search button'); await s.quieto(1500, 12000);
  ok(await nFilas() === 50, `"Limpiar filtro" devuelve la página inicial (${await nFilas()})`);

  // ── F · "Mostrar todo" sin "Restaurar" en fichas vivas
  await p.evaluate(() => PocList.mostrarTodo()); await s.quieto(2500, 40000);
  const f = await p.evaluate(() => ({ filas: document.querySelectorAll('#devicesTable tr[data-id]').length, rest: document.querySelectorAll('#devicesTable button[title="Restaurar"]').length,
    botones: Math.max(...[...document.querySelectorAll('#devicesTable td.poc-acciones')].slice(0, 80).map(c => c.querySelectorAll('button').length)) }));
  ok(f.filas > 50 && f.rest === 0 && f.botones <= 3, `F "Mostrar todo": ${f.filas} filas, ${f.rest} botones "Restaurar", hasta ${f.botones} botones por fila`);

  await espera(1800);
  const errs = s.errores.filter(e => !RUIDO.test(e));
  ok(errs.length === 0, 'sin errores de consola ' + errs.slice(0, 3).join(' | '));
} finally { await s.cerrar(); }

// ── B · lo que quedó contado
const acc = await acciones();
const de = (n) => acc[n] || 0;
const C = 'clic.POC/index.';
for (const [n, min] of [[C + 'fila-marcar', 1], [C + 'check-activos', 1], [C + 'PocList.toggleSeleccionMasiva', 2], [C + 'chk:pocEstadoActivos', 1], [C + 'chk:pocEstadoTodos', 1],
  [C + 'fila-editar', 1], [C + 'sim-editar', 1], [C + 'sim:cancelar', 1], [C + 'PocList.copiarSerialesSeleccionados', 1], [C + 'pocMasBtn', 1], [C + 'pocMasFiltrosBtn', 1], [C + 'pocContratosBtn', 1],
  ['poc.sin-seleccion.btnCopiarSeriales', 1], ['poc.buscar-por.serial', 1], ['poc.busca-cero.cliente', 1]]) {
  ok(de(n) >= min, `B contado ${n} = ${de(n)}`);
}
ok(de('poc.busca-cero.cliente') === 1, `B la búsqueda vacía cuenta una vez por intento, no por tecla (${de('poc.busca-cero.cliente')})`);
if (hayChips) ok(de(C + 'grupo-chip') >= 2, `B los chips de grupo del cajón se cuentan con un solo nombre (grupo-chip = ${de(C + 'grupo-chip')})`);
const conGrupo = Object.keys(acc).filter(k => /grupo:/.test(k));
ok(conGrupo.length === 0, `B ningún contador lleva el nombre de un grupo (${conGrupo.join(', ') || 'ninguno'})`);
console.log('       contadores de la corrida:', Object.keys(acc).filter(k => /POC\/index|^poc\./.test(k)).sort().map(k => `${k.replace(C, '')}=${acc[k]}`).join('  '));

console.log(fallos.length ? `\n${fallos.length} FALLA(S):\n - ${fallos.join('\n - ')}` : '\nTODO OK');
process.exit(fallos.length ? 1 : 0);

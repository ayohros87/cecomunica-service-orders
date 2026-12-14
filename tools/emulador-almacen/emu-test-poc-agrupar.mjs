// Base PoC agrupada por cliente/contrato (2026-12-14, js/pages/poc-agrupar.js):
// una cabecera por tramo en vez de repetir el cliente en cada fila, la tabla
// cabe en su marco a 1440 y nada de lo que cuenta o selecciona filas ve las
// cabeceras. Corre contra el emulador sembrado con `npm run build` hecho:
//   node tools/emulador-almacen/emu-test-poc-agrupar.mjs
import { abrir, USUARIOS } from './emu-lib.mjs';

const fallos = [];
const ok = (cond, msg) => { console.log((cond ? 'OK     ' : 'FALLA  ') + msg); if (!cond) fallos.push(msg); };
const s = await abrir({ email: USUARIOS.recepcion, viewport: { width: 1440, height: 900 }, carpeta: 'poc-agrupar' });
const p = s.page;
await s.ir('/POC/index.html', { esperar: 1500 });

const estado = () => p.evaluate(() => {
  const t = document.querySelector('table.app-table[aria-label="Base PoC"]');
  const tb = document.getElementById('devicesTable');
  const filas = [...tb.querySelectorAll('tr[data-id]')];
  const cabs = [...tb.querySelectorAll('tr.poc-grp')];
  const clave = (r) => (r.cells[1].querySelector('strong')?.textContent || '').trim() + '|' + (r.cells[1].querySelector('a.eq-link')?.textContent || '').trim();
  let tramos = 0, previa = null;
  filas.forEach(r => { const k = clave(r); if (k !== previa) { tramos++; previa = k; } });
  return {
    agrupada: t.classList.contains('poc-agrupada'), editando: t.classList.contains('poc-editando'),
    filas: filas.length, cabs: cabs.length, tramos,
    cabsEnSitio: cabs.every(c => c.nextElementSibling?.dataset.id && (c.querySelector('.poc-grp__nombre').textContent.trim() === ((c.nextElementSibling.cells[1].querySelector('strong')?.textContent || '').trim() || 'Sin cliente'))),
    sumaCabs: cabs.reduce((a, c) => a + parseInt(c.querySelector('.poc-grp__n').textContent, 10), 0),
    clienteVisible: filas[0] ? getComputedStyle(filas[0].cells[1]).display !== 'none' : null,
    thClienteVisible: getComputedStyle(t.querySelector('thead th:nth-child(2)')).display !== 'none',
    anchoTabla: t.scrollWidth, anchoMarco: t.parentElement.clientWidth,
    altos: [...new Set(filas.map(r => Math.round(r.getBoundingClientRect().height)))].sort((a, b) => a - b),
    resumen: (document.getElementById('resumenEquiposTop')?.innerText || '').replace(/\s+/g, ' ').trim(),
    marcadas: filas.filter(r => r.querySelector('.seleccion-sim')?.checked).length,
    casillas: tb.querySelectorAll('.seleccion-sim').length,
  };
});

// 1. Lista inicial: agrupada, una cabecera por tramo, tabla dentro del marco.
let e = await estado();
ok(e.filas === 50, `lista inicial: ${e.filas} radios`);
ok(e.agrupada && e.cabs === e.tramos && e.cabs > 0, `agrupada con una cabecera por tramo (${e.cabs} cabeceras, ${e.tramos} tramos)`);
ok(e.cabsEnSitio, 'cada cabecera va justo antes de su primer radio y lleva su cliente');
ok(e.sumaCabs === e.filas, `los «N radios» de las cabeceras suman las filas (${e.sumaCabs})`);
ok(e.clienteVisible === false && !e.thClienteVisible, 'la columna Cliente está oculta (celda y encabezado)');
ok(e.anchoTabla <= e.anchoMarco + 1, `la tabla cabe en su marco a 1440 (${e.anchoTabla} ≤ ${e.anchoMarco})`);
ok(e.altos[0] <= 46 && e.altos[e.altos.length - 1] <= 80, `filas de una línea: altos ${e.altos.join(', ')} px`);
ok(/^50 radios/.test(e.resumen), `el conteo no cuenta cabeceras: "${e.resumen.slice(0, 40)}"`);
ok(e.casillas === e.filas, `una casilla por radio, ninguna en las cabeceras (${e.casillas})`);
await s.captura('01-agrupada');

// 2. «Seleccionar todos» marca los radios y solo los radios.
await p.click('thead .check-all'); await s.quieto(400);
e = await estado();
ok(e.marcadas === e.filas, `seleccionar todos marca ${e.marcadas}/${e.filas}`);
await p.click('thead .check-all'); await s.quieto(300);

// 3. Ordenar por Unit ID: casi cada radio sería su propio tramo → sin agrupar
//    y con la columna Cliente de vuelta.
await p.evaluate(() => PocList.ordenarPor('unit_id')); await s.quieto(1200);
e = await estado();
if (e.tramos * 1.5 > e.filas) {
  ok(!e.agrupada && e.cabs === 0 && e.clienteVisible === true && e.thClienteVisible, `por Unit ID (${e.tramos} tramos en ${e.filas} filas): sin cabeceras y con columna Cliente`);
} else {
  ok(e.agrupada && e.cabs === e.tramos, `por Unit ID los tramos siguen largos (${e.tramos}): sigue agrupada`);
}
// 4. De vuelta por cliente: agrupa otra vez.
await p.evaluate(() => PocList.ordenarPor('cliente')); await s.quieto(1200);
e = await estado();
ok(e.agrupada && e.cabs === e.tramos && e.cabsEnSitio, `por cliente vuelve a agrupar (${e.cabs} cabeceras)`);

// 5. «Cargar más» añade radios y el conteo sigue siendo de radios.
if (await p.$('#btnCargarMas')) {
  const antes = e.filas;
  await p.evaluate(() => document.getElementById('btnCargarMas').click()); await s.quieto(2000);
  e = await estado();
  ok(e.filas > antes, `cargar más: ${antes} → ${e.filas} radios`);
  ok(new RegExp('^' + e.filas + ' radios').test(e.resumen), `conteo tras cargar más: "${e.resumen.slice(0, 40)}"`);
  ok(!e.agrupada || (e.cabs === e.tramos && e.cabsEnSitio && e.sumaCabs === e.filas), 'las cabeceras se rehacen completas tras cargar más');
}

// 6. Edición en masa: la tabla suelta el ancho fijo mientras hay campos abiertos.
await p.evaluate(() => { [...document.querySelectorAll('#devicesTable tr[data-id]')].slice(0, 2).forEach(r => r.querySelector('.seleccion-sim').click()); });
await s.quieto(300);
await p.evaluate(() => PocBulk.activar()); await s.quieto(600);
e = await estado();
const campos = await p.evaluate(() => document.querySelectorAll('#devicesTable td .table-input').length);
ok(campos > 0 && e.editando, `edición en masa: ${campos} campos abiertos y tabla en ancho libre`);
await p.evaluate(() => PocBulk.cancelar?.()); await s.quieto(600);
e = await estado();
const quedan = await p.evaluate(() => document.querySelectorAll('#devicesTable td .table-input').length);
ok(quedan === 0 ? !e.editando : true, `al cancelar la edición vuelve el ancho fijo (campos abiertos: ${quedan})`);

// 7. Duplicados: esa vista trae sus propias cabeceras; no se agrupa encima.
await p.evaluate(() => PocList.filtrarDuplicados('serial')); await s.quieto(2500);
const dup = await p.evaluate(() => ({ propias: document.querySelectorAll('#devicesTable tr.poc-dup-head').length, grp: document.querySelectorAll('#devicesTable tr.poc-grp').length, agrupada: document.querySelector('table.app-table[aria-label="Base PoC"]').classList.contains('poc-agrupada') }));
ok(dup.propias === 0 || (dup.grp === 0 && !dup.agrupada), `vista de duplicados (${dup.propias} cabeceras propias): sin cabeceras de cliente encima`);

const errores = s.errores.filter(x => !/favicon|rebotó a login|status of 400/.test(x));
ok(!errores.length, 'sin errores de consola ' + JSON.stringify(errores.slice(0, 5)));
await s.browser.close();
console.log(fallos.length ? `\n${fallos.length} FALLO(S)` : '\nTODO OK');
process.exit(fallos.length ? 1 : 0);

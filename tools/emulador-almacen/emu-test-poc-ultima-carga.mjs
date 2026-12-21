// Base PoC (2026-12-15 y 2026-12-21): casilla por grupo, "Contratos recientes"
// abre la ÚLTIMA CARGA del contrato (no todo lo que acumula), Nombre ceñido /
// Grupos con el ancho libre, la barra de filtros en una fila con el menú «Más
// filtros», el buscador que mira todos los campos ("Todo"), las fichas
// cerradas que salen solas cuando no hay equipos vivos, Mayús + clic para un
// tramo y los contadores de todo eso (incluido el ancho de pantalla).
//   node tools/emulador-almacen/emu-test-poc-ultima-carga.mjs
// Escribe SOLO en el emulador (FIRESTORE_EMULATOR_HOST): tres fichas viejas
// en el contrato más reciente, que borra al terminar. Con `npm run build` hecho.
import { createRequire } from 'node:module';
import { abrir, USUARIOS, FS_HOST } from './emu-lib.mjs';
const require = createRequire(new URL('../../functions/', import.meta.url));
process.env.FIRESTORE_EMULATOR_HOST = FS_HOST;
const admin = require('firebase-admin');
admin.initializeApp({ projectId: 'cecomunica-service-orders' });
const db = admin.firestore();
const espera = (ms) => new Promise(r => setTimeout(r, ms));

const fallos = [];
const ok = (c, m) => { console.log((c ? 'OK     ' : 'FALLA  ') + m); if (!c) fallos.push(m); };
const HOY = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Panama' });
const acciones = async () => ((await db.collection('uso_diario').doc(HOY).get()).data() || {}).acciones || {};

// ── Preparación: el contrato más reciente recibe tres fichas de hace 90 días
const nuevas = await db.collection('poc_devices').orderBy('created_at', 'desc').limit(80).get();
const base = nuevas.docs.map(d => ({ id: d.id, ...d.data() })).find(d => d.deleted !== true && (d.contrato_doc_id || d.contrato_id));
const IDS = ['zz-ultima-carga-1', 'zz-ultima-carga-2', 'zz-ultima-carga-3'];
const viejo = admin.firestore.Timestamp.fromMillis(Date.now() - 90 * 86400000);
await Promise.all(IDS.map((id, i) => db.collection('poc_devices').doc(id).set({
  ...Object.fromEntries(Object.entries(base).filter(([k]) => !['id', 'gestion_id', 'gestion_tipo', 'sim_number', 'sim_phone'].includes(k))),
  serial: `ZZVIEJO000${i}`, unit_id: String(990001 + i), unit_id_num: 990001 + i, radio_name: `VIEJO*${i + 1}`,
  grupos: ['G1-AVANZADA', 'G2-PRIVADO', 'G3-OPERACIONES', 'G4-SUPERVISORES'], created_at: viejo, updated_at: viejo, deleted: false, activo: true,
})));
const delContrato = (await db.collection('poc_devices').where(base.contrato_doc_id ? 'contrato_doc_id' : 'contrato_id', '==', base.contrato_doc_id || base.contrato_id).get())
  .docs.map(d => d.data()).filter(d => d.deleted !== true);
const TOTAL = delContrato.length, TANDA = TOTAL - 3;
// Una ficha cerrada cuyo serial no esté en ninguna viva (para D2).
const cerradasSnap = await db.collection('poc_devices').where('deleted', '==', true).limit(60).get();
let CERRADA = null;
for (const d of cerradasSnap.docs) {
  const ser = String(d.data().serial || d.data().cierre?.serial || '');
  if (ser.length < 6) continue;
  const vivas = (await db.collection('poc_devices').where('serial', '==', ser).get()).docs.filter(x => x.data().deleted !== true);
  if (!vivas.length) { CERRADA = { serial: ser }; break; }
}
console.log(`       contrato de prueba: ${TOTAL} fichas, ${TANDA} de la última carga`);

const s = await abrir({ email: USUARIOS.recepcion, viewport: { width: 1366, height: 768 }, carpeta: 'poc-ultima-carga' });
const p = s.page;
try {
  await s.ir('/POC/index.html', { esperar: 1800 });
  const filas = () => p.evaluate(() => document.querySelectorAll('#devicesTable tr[data-id]').length);
  const marcadas = () => p.evaluate(() => document.querySelectorAll('#devicesTable .seleccion-sim:checked').length);

  // ── A · casilla por grupo
  const g = await p.evaluate(() => {
    const cabs = [...document.querySelectorAll('#devicesTable tr.poc-grp')];
    return { cabs: cabs.length, conCasilla: cabs.filter(c => c.querySelector('.poc-grp__chk')).length, n: parseInt(cabs[0]?.querySelector('.poc-grp__n')?.textContent, 10) };
  });
  ok(g.cabs >= 2 && g.conCasilla === g.cabs, `A cada cabecera de grupo trae su casilla (${g.conCasilla} de ${g.cabs})`);
  await p.click('#devicesTable tr.poc-grp .poc-grp__chk'); await espera(300);
  ok(await marcadas() === g.n, `A la casilla del primer grupo marca sus ${g.n} radios (marcados: ${await marcadas()})`);
  ok(/de 50 seleccionados/.test(await p.$eval('#resumenSeleccionados', e => e.textContent)), 'A el resumen de arriba recuenta la selección');
  await p.click('#devicesTable tr[data-id] .seleccion-sim'); await espera(200);
  let est = await p.$eval('#devicesTable tr.poc-grp .poc-grp__chk', c => ({ c: c.checked, i: c.indeterminate }));
  ok(!est.c && est.i, 'A al desmarcar un radio la casilla del grupo queda a medias');
  await p.click('#encabezadoTabla .check-all'); await espera(200);
  est = await p.evaluate(() => [...document.querySelectorAll('#devicesTable .poc-grp__chk')].every(c => c.checked && !c.indeterminate));
  ok(est, 'A "seleccionar todos" del encabezado marca todas las casillas de grupo');
  await p.click('#devicesTable tr.poc-grp .poc-grp__chk'); await espera(200);
  ok(await marcadas() === 50 - g.n, `A desmarcar el grupo quita solo los suyos (quedan ${await marcadas()})`);
  await p.evaluate(() => PocList.seleccionarTodo(false)); await espera(200);

  // ── B · anchos: el Nombre no se queda con lo que sobra
  const anchos = async () => p.evaluate(() => {
    const th = (i) => Math.round(document.querySelector(`table[aria-label="Base PoC"] thead th:nth-child(${i})`).getBoundingClientRect().width);
    const w = document.querySelector('.app-table-wrap');
    return { nombre: th(8), grupos: th(10), corre: w.scrollWidth - w.clientWidth };
  });
  let a = await anchos();
  ok(a.nombre <= 100 && a.grupos >= 120, `B 1366: Nombre ${a.nombre} px, Grupos ${a.grupos} px`);
  await p.setViewport({ width: 1920, height: 950 }); await espera(400);
  a = await anchos();
  ok(a.nombre <= 160 && a.grupos >= 400 && a.corre <= 0, `B 1920: Nombre ${a.nombre} px, Grupos ${a.grupos} px, sin scroll de lado (${a.corre})`);

  // ── C · filtros: una fila en toda pantalla; «Baja reciente» siempre a la
  //        vista y el resto en el menú «Más filtros» (2026-12-21)
  const visibles = () => p.evaluate(() => Object.fromEntries(['soloRecientes', 'incluirCerradas', 'soloIncompletos', 'soloSinContrato', 'pocMasFiltrosBtn', 'pocContratosBtn', 'filtroValor']
    .map(id => [id, !!document.getElementById(id).getClientRects().length])));
  const barra = () => p.evaluate(() => ({ alto: Math.round(document.getElementById('pocFiltros').getBoundingClientRect().height), buscador: Math.round(document.getElementById('filtroValor').getBoundingClientRect().width) }));
  let v = await visibles(), b = await barra();
  ok(v.soloRecientes && v.pocContratosBtn && v.pocMasFiltrosBtn && !v.incluirCerradas && !v.soloIncompletos && !v.soloSinContrato, 'C 1920: Baja reciente, Contratos recientes y «Más filtros» a la vista; las otras tres, en el menú');
  ok(b.alto < 70, `C 1920: una fila (${b.alto} px)`);
  await p.setViewport({ width: 1366, height: 768 }); await espera(400);
  v = await visibles(); b = await barra();
  ok(v.soloRecientes && v.pocContratosBtn && v.pocMasFiltrosBtn && b.alto < 70 && b.buscador >= 140, `C 1366: lo mismo, en una fila (${b.alto} px) y quedan ${b.buscador} px para escribir`);
  ok(!(await p.$('#pocDupBtn')), 'C el botón «Duplicados» ya no está en la barra');
  await p.click('#pocMasFiltrosBtn'); await espera(300);
  const menu = await p.evaluate(() => [...document.querySelectorAll('#pocMasFiltrosDrop .overflow-menu-item')].filter(e => e.getClientRects().length).map(e => e.textContent.trim()));
  ok(menu.length === 7 && menu[0] === 'Incluir cerradas' && menu.includes('Seriales duplicados') && menu.includes('Grupos inválidos'), `C el menú trae los tres filtros y las cuatro herramientas (${menu.length})`);
  await p.click('#pocMasFiltrosDrop [data-filtro="soloSinContrato"]'); await s.quieto(1500, 12000);
  v = await visibles();
  ok(v.soloSinContrato && await p.$eval('#soloSinContrato', e => e.checked), 'C elegir «Sin contrato» lo prende y sale como píldora en la barra');
  await p.click('#pocMasFiltrosBtn'); await espera(300);
  ok(await p.$eval('#pocMasFiltrosDrop [data-filtro="soloSinContrato"]', e => e.getAttribute('aria-checked')) === 'true', 'C el menú lo marca como prendido');
  await p.click('#pocMasFiltrosBtn'); await espera(200);
  await p.click('#soloSinContrato'); await s.quieto(1500, 12000);
  ok(!(await visibles()).soloSinContrato && await filas() === 50, 'C apagarlo desde la píldora la quita y vuelve la lista');
  await p.click('#soloRecientes'); await s.quieto(1500, 12000);
  ok(await p.$eval('#soloRecientes', e => e.checked), 'C «Baja reciente» se prende de un clic, sin abrir nada');
  await p.click('#soloRecientes'); await s.quieto(1500, 12000);

  // ── D · el buscador mira todos los campos a la vez
  ok(await p.$eval('#filtroCampo', e => e.value) === 'todo', 'D el campo arranca en "Todo"');
  const muestra = await p.evaluate(() => { const r = document.querySelector('#devicesTable tr[data-id]'); const d = PocList._docsPorId.get(r.dataset.id); return { serial: d.serial, unit: String(d.unit_id), cliente: (PocState.nombreClienteDe(d) || '').slice(0, 8).toLowerCase() }; });
  const buscar = async (txt) => { await p.click('.filter-search button'); await s.quieto(1200, 12000); await p.type('#filtroValor', txt, { delay: 15 }); await s.quieto(1500, 12000); await espera(900); return filas(); };
  ok(await buscar(muestra.serial) >= 1, 'D "Todo" encuentra por serial');
  ok(await buscar(muestra.unit) >= 1, 'D "Todo" encuentra por Unit ID');
  ok(await buscar(muestra.cliente) >= 1, 'D "Todo" encuentra por cliente');
  ok(await buscar('VIEJO*2') === 1, 'D "Todo" encuentra por nombre del radio');
  await p.select('#filtroCampo', 'serial'); await s.quieto(1500, 12000); await espera(900);
  ok(await filas() === 0, 'D acotado a "Serial", el nombre del radio ya no aparece');
  await p.click('.filter-search button'); await s.quieto(1500, 12000);
  ok(await p.$eval('#filtroCampo', e => e.value) === 'todo' && await filas() === 50, 'D "Limpiar" vacía el texto y vuelve a "Todo"');

  // ── D2 · sin equipos vivos, las fichas cerradas salen solas
  ok(await buscar(CERRADA.serial) >= 1, `D2 un serial que solo está en una ficha cerrada aparece sin pulsar nada (${await filas()})`);
  const hist = await p.evaluate(() => ({ aviso: document.getElementById('pocAvisoContrato').textContent.replace(/\s+/g, ' ').trim(), visto: !document.getElementById('pocAvisoContrato').hidden, cerradas: document.querySelectorAll('#devicesTable tr[data-cerrada]').length, chk: document.getElementById('incluirCerradas').checked }));
  ok(hist.visto && /Sin equipos activos/.test(hist.aviso) && hist.cerradas >= 1, `D2 el aviso dice que son fichas cerradas («${hist.aviso.slice(0, 60)}…»)`);
  ok(!hist.chk, 'D2 «Incluir cerradas» no queda prendido');
  ok(await buscar(muestra.serial) >= 1 && await p.$eval('#pocAvisoContrato', e => e.hidden), 'D2 la búsqueda siguiente vuelve a equipos vivos y quita el aviso');
  await p.click('.filter-search button'); await s.quieto(1500, 12000);

  // ── D3 · Mayús + clic marca un tramo
  await p.evaluate(() => PocList.seleccionarTodo(false)); await espera(200);
  const cbs = await p.$$('#devicesTable .seleccion-sim');
  await cbs[1].click(); await espera(150);
  await p.keyboard.down('Shift'); await cbs[6].click(); await p.keyboard.up('Shift'); await espera(300);
  ok(await marcadas() === 6, `D3 marcar la 2.ª y, con Mayús, la 7.ª deja seis marcadas (${await marcadas()})`);
  await p.keyboard.down('Shift'); await cbs[3].click(); await p.keyboard.up('Shift'); await espera(300);
  ok(await marcadas() === 2, `D3 con Mayús sobre una marcada, desmarca el tramo (${await marcadas()})`);
  await p.click('#btnCopiarSeriales'); await espera(500);
  await p.evaluate(() => PocList.seleccionarTodo(false)); await espera(200);

  // ── E · Contratos recientes abre la última carga
  await p.click('#pocContratosBtn'); await s.quieto(1500, 12000);
  const item = await p.evaluate(() => { const b = document.querySelector('#pocContratosDrop [data-sonda="contrato-reciente"]'); return b ? { n: b.querySelector('.badge').textContent.trim(), title: b.title } : null; });
  ok(item && Number(item.n) === TANDA && /última carga/.test(item.title), `E el primer contrato del menú ofrece ${item?.n} radios (última carga), no los ${TOTAL}`);
  await p.click('#pocContratosDrop [data-sonda="contrato-reciente"]'); await s.quieto(1800, 15000);
  ok(await filas() === TANDA && await marcadas() === TANDA, `E se ven y quedan marcados los ${TANDA} de la última carga (filas ${await filas()}, marcados ${await marcadas()})`);
  let aviso = await p.evaluate(() => { const e = document.getElementById('pocAvisoContrato'); return { visto: !e.hidden && !!e.getClientRects().length, txt: e.textContent.replace(/\s+/g, ' ').trim() }; });
  ok(aviso.visto && aviso.txt.includes(`El contrato tiene ${TOTAL}`) && aviso.txt.includes(`Ver los ${TOTAL} del contrato`), `E aviso sobre la tabla: «${aviso.txt.replace(/[A-Z]{3,}[0-9-]+/g, 'REF').slice(0, 110)}»`);
  ok(!(await p.evaluate(() => [...document.querySelectorAll('#devicesTable tr[data-id]')].some(r => /VIEJO/.test(r.textContent)))), 'E las fichas de hace 90 días no salen');
  await s.captura('01-ultima-carga');
  await p.click('#pocAvisoContrato button'); await s.quieto(1800, 15000);
  ok(await filas() === TOTAL && await marcadas() === TOTAL, `E "Ver los ${TOTAL} del contrato" trae el contrato entero, marcado (${await filas()})`);
  aviso = await p.evaluate(() => document.getElementById('pocAvisoContrato').textContent.replace(/\s+/g, ' ').trim());
  ok(aviso.includes('completo') && aviso.includes(`Solo la última carga (${TANDA})`), 'E el aviso ofrece volver a la última carga');
  const corte = await p.evaluate(() => { const t = [...document.querySelectorAll('#devicesTable .tc-txt')].find(e => e.textContent.includes('G4-SUPERVISORES')); return t ? { entero: t.textContent, lupa: !!t.parentElement.querySelector('.expand-btn') } : null; });
  ok(corte && corte.entero === 'G1-AVANZADA, G2-PRIVADO, G3-OPERACIONES, G4-SUPERVISORES' && corte.lupa, 'B la celda de Grupos lleva la lista entera (la corta el ancho) y conserva la lupa');
  await s.captura('02-contrato-entero');
  await p.click('#pocAvisoContrato button'); await s.quieto(1800, 15000);
  ok(await filas() === TANDA, `E "Solo la última carga" vuelve a ${TANDA}`);
  await p.click('.filter-search button'); await s.quieto(1800, 15000);
  ok(await filas() === 50 && await p.$eval('#pocAvisoContrato', e => e.hidden), 'E "Limpiar" vuelve a la lista y quita el aviso');

  // ── F · edición en masa sigue leyendo los grupos enteros
  await p.type('#filtroValor', 'ZZVIEJO0000', { delay: 15 }); await s.quieto(1500, 12000);
  await espera(1200);   // la búsqueda es en memoria y con espera: que termine de repintar antes de marcar
  await p.click('#devicesTable tr[data-id] .seleccion-sim'); await espera(200);
  await p.click('#btnEditarMasivo'); await espera(700);
  const enMasa = await p.evaluate(() => document.querySelector('#devicesTable tr[data-id]').cells[9].querySelector('input')?.value || null);
  ok(enMasa === 'G1-AVANZADA, G2-PRIVADO, G3-OPERACIONES, G4-SUPERVISORES', `F la edición en masa abre los grupos completos (${enMasa})`);

  await espera(1500);
  const errs = s.errores.filter(e => !/favicon|ERR_|net::|401|Unauthenticated/.test(e));
  ok(errs.length === 0, 'sin errores de consola ' + errs.slice(0, 3).join(' | '));
} finally {
  await s.cerrar();
  await Promise.all(IDS.map(id => db.collection('poc_devices').doc(id).delete()));
}

const acc = await acciones();
const C = 'clic.POC/index.';
const pant = Object.keys(acc).filter(k => /^pantalla\.(1366|1920)\.z\d+$/.test(k));
ok(pant.length >= 1, `H la vista deja contado el ancho y la escala (${pant.join(', ') || 'nada'})`);
for (const n of [C + 'grupo-marcar', C + 'pocMasFiltrosBtn', C + 'filtro-menu-sin-contrato', C + 'contrato-reciente', C + 'contrato-ver-todo', C + 'contrato-solo-ultima', C + 'chk:soloSinContrato', C + 'chk:soloRecientes',
  'poc.contrato.ultima-carga', 'poc.contrato.todo', 'poc.historico-auto', 'poc.seleccion-rango', 'poc.sel.rango-fila.2-5', 'poc.buscar-por.serial']) {
  ok((acc[n] || 0) >= 1, `G contado ${n} = ${acc[n] || 0}`);
}
console.log(fallos.length ? `\n${fallos.length} FALLA(S):\n - ${fallos.join('\n - ')}` : '\nTODO OK');
process.exit(fallos.length ? 1 : 0);

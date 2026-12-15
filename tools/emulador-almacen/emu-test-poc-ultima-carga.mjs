// Base PoC (2026-12-15): casilla por grupo, "Contratos recientes" abre la
// ÚLTIMA CARGA del contrato (no todo lo que acumula), Nombre ceñido / Grupos
// con el ancho libre, y la barra de filtros en una fila con «Más filtros».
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

  // ── C · filtros: a 1920 todos a la vista; a 1366 plegados tras «Más filtros»
  const visibles = () => p.evaluate(() => Object.fromEntries(['soloRecientes', 'incluirCerradas', 'soloIncompletos', 'soloSinContrato', 'pocDupBtn', 'pocMasFiltrosBtn', 'pocContratosBtn', 'filtroValor']
    .map(id => [id, !!document.getElementById(id).getClientRects().length])));
  let v = await visibles();
  ok(v.soloRecientes && v.incluirCerradas && v.soloIncompletos && v.soloSinContrato && v.pocDupBtn && !v.pocMasFiltrosBtn, 'C 1920: los cuatro filtros y Duplicados a la vista, sin «Más filtros»');
  await p.setViewport({ width: 1366, height: 768 }); await espera(400);
  v = await visibles();
  ok(!v.soloRecientes && !v.incluirCerradas && !v.soloIncompletos && !v.soloSinContrato && !v.pocDupBtn && v.pocMasFiltrosBtn && v.pocContratosBtn, 'C 1366: plegados; quedan buscador, estado, Contratos recientes y «Más filtros»');
  const barra = await p.evaluate(() => ({ alto: Math.round(document.getElementById('pocFiltros').getBoundingClientRect().height), buscador: Math.round(document.querySelector('#pocFiltros .filter-search').getBoundingClientRect().width) }));
  ok(barra.alto < 70 && barra.buscador >= 380, `C 1366: la barra cabe en una fila (${barra.alto} px) y el buscador mide ${barra.buscador} px`);
  await p.click('#pocMasFiltrosBtn'); await espera(300);
  v = await visibles();
  ok(v.soloRecientes && v.incluirCerradas && v.soloIncompletos && v.soloSinContrato && v.pocDupBtn, 'C «Más filtros» los abre');
  await p.click('#soloSinContrato'); await s.quieto(1500, 12000);
  await p.click('#pocMasFiltrosBtn'); await espera(300);
  v = await visibles();
  ok(v.soloSinContrato && !v.soloRecientes && !v.pocDupBtn, 'C plegada, el filtro PRENDIDO sigue a la vista');
  await p.click('#soloSinContrato'); await s.quieto(1500, 12000);
  await p.click('#pocMasFiltrosBtn'); await espera(200);
  await p.reload({ waitUntil: 'domcontentloaded' }); await s.quieto(2500, 15000);
  ok((await visibles()).soloRecientes, 'C el estado abierto se recuerda al recargar');
  await p.click('#pocMasFiltrosBtn'); await espera(200);

  // ── D · el campo de búsqueda se queda al limpiar y al recargar
  await p.select('#filtroCampo', 'serial'); await espera(200);
  await p.type('#filtroValor', 'ZZVIEJO', { delay: 15 }); await s.quieto(1500, 12000);
  ok(await filas() === 3, `D por serial encuentra las tres fichas viejas (${await filas()})`);
  await p.click('.filter-search button'); await s.quieto(1500, 12000);
  ok(await p.$eval('#filtroCampo', e => e.value) === 'serial' && await filas() === 50, 'D "Limpiar" vacía el texto y deja el campo en Serial');
  await p.reload({ waitUntil: 'domcontentloaded' }); await s.quieto(2500, 15000);
  ok(await p.$eval('#filtroCampo', e => e.value) === 'serial', 'D el campo se recuerda al recargar');
  await p.select('#filtroCampo', 'cliente'); await espera(200);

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
  await p.select('#filtroCampo', 'serial'); await p.type('#filtroValor', 'ZZVIEJO0000', { delay: 15 }); await s.quieto(1500, 12000);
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
for (const n of [C + 'grupo-marcar', C + 'pocMasFiltrosBtn', C + 'contrato-reciente', C + 'contrato-ver-todo', C + 'contrato-solo-ultima', C + 'chk:soloSinContrato', 'poc.contrato.ultima-carga', 'poc.contrato.todo']) {
  ok((acc[n] || 0) >= 1, `G contado ${n} = ${acc[n] || 0}`);
}
console.log(fallos.length ? `\n${fallos.length} FALLA(S):\n - ${fallos.join('\n - ')}` : '\nTODO OK');
process.exit(fallos.length ? 1 : 0);

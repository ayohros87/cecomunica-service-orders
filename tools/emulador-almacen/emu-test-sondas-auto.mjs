// Sondas automáticas de uso (2026-12-09, js/core/uso-auto.js): recorre páginas
// REALES del build con cuatro sesiones (vendedora, recepción, inventario y un
// técnico en teléfono), pulsa controles de Cotizaciones, Contratos, el Centro,
// la Base PoC, Órdenes, Facturación y Almacén, provoca dos errores, y comprueba
// en uso_diario que cada clic quedó contado con su nombre, que ningún nombre
// trae un id de documento y que admin/uso.html separa las seis clases.
// Corre contra el emulador sembrado, con `npm run build` hecho (no está en CI):
//   node tools/emulador-almacen/emu-test-sondas-auto.mjs
// Con los puertos de otra sesión ocupados: BASE=… EMU_FS=… EMU_AUTH=… (emu-lib).
import { createRequire } from 'node:module';
import { abrir, USUARIOS, FS_HOST } from './emu-lib.mjs';
const require = createRequire(new URL('../../functions/', import.meta.url));
process.env.FIRESTORE_EMULATOR_HOST = FS_HOST;
const admin = require('firebase-admin');
admin.initializeApp({ projectId: 'cecomunica-service-orders' });
const db = admin.firestore();
const U = require('../public/js/core/uso-auto.js');

const HOY = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Panama' });
const fallas = [];
const ok = (c, msg) => { console.log(`${c ? '  ok ' : '  FALLA '} ${msg}`); if (!c) fallas.push(msg); };
const espera = (ms) => new Promise(r => setTimeout(r, ms));
const RUIDO = /favicon|aggregates|identitytoolkit|PRODUCCIÓN|ERR_|Failed to load resource|dialog nativo/;

await db.collection('uso_diario').doc(HOY).delete();

async function sesion(rol, viewport, pasos) {
  const s = await abrir({ email: USUARIOS[rol], viewport, carpeta: 'sondas' });
  const pulsar = async (sel) => {
    const r = await s.page.evaluate((q) => { const e = document.querySelector(q); if (!e) return null; e.click(); return (window.UsoAuto && UsoAuto.nombreDe(e.closest(UsoAuto.SELECTOR) || e)) || '(sin nombre)'; }, sel);
    await espera(350);
    console.log(`     clic ${sel} → ${r === null ? 'NO ESTÁ' : r}`);
    return r;
  };
  const teclear = async (sel, txt) => {
    const hay = await s.page.$(sel);
    if (!hay) { console.log(`     teclear ${sel} → NO ESTÁ`); return false; }
    await s.page.type(sel, txt, { delay: 30 }); await espera(400); return true;
  };
  const errs = [];
  const ir = async (url) => { const i = await s.ir(url); errs.push(...s.errores.filter(e => !RUIDO.test(e)).map(e => `${url}: ${e}`)); console.log(`   → ${url} (${i.msTotal} ms${i.emu ? '' : ', SIN EMULADOR'})`); return i; };
  try { await pasos({ s, pulsar, teclear, ir }); await espera(1500); errs.push(...s.errores.filter(e => !RUIDO.test(e))); }
  finally { await s.cerrar(); }
  return [...new Set(errs)];
}

console.log('\n== vendedora · escritorio');
const e1 = await sesion('vendedor', 'escritorio', async ({ s, pulsar, teclear, ir }) => {
  await ir('/cotizaciones/index.html');
  await pulsar('[data-estado]:not(.active)');
  await teclear('#filtroTexto', 'ra');
  await pulsar('#btnCargarMas');
  await pulsar('[data-action="detalle"]');
  await espera(1500); await s.quieto(800, 8000);
  console.log('     ahora en', await s.page.evaluate(() => location.pathname));
  await ir('/contratos/index.html');
  await pulsar('[data-estado="activo"]');
  await teclear('#filtroCliente', 'a');
  await ir('/clientes/centro.html');
  await pulsar('[onclick*="Centro.setFiltro"]');
  await pulsar('[onclick*="Centro.cargarLista"]');
});

console.log('\n== recepción · escritorio');
const e2 = await sesion('recepcion', 'escritorio', async ({ s, pulsar, teclear, ir }) => {
  await ir('/POC/index.html');
  await pulsar('#pocMasBtn');
  await pulsar('#btnCopiarSeriales');
  await teclear('#filtroValor', 'x');
  await ir('/ordenes/index.html');
  await pulsar('[data-action="filtrar-mias"]');
  await pulsar('[data-action="set-view-table"]');
  await teclear('#filtroRapido', 'a');
  // errores sin atrapar: uno de JS y una promesa rechazada con código
  // (desde page.evaluate el navegador no da archivo de origen y la sonda lo
  // descarta, con razón: se provoca con un onclick roto y un <script> real)
  await s.page.evaluate(() => { const b = document.createElement('button'); b.setAttribute('onclick', 'noExiste.metodo()'); document.body.appendChild(b); b.click(); b.remove(); });
  await s.page.addScriptTag({ content: 'Promise.reject({ code: "permission-denied", message: "prueba" });' });
  await espera(600);
  await ir('/facturacion/bandeja.html');
  await pulsar('[data-f="arranca"]');
});

console.log('\n== inventario · escritorio');
const e3 = await sesion('inventario', 'escritorio', async ({ pulsar, ir }) => {
  await ir('/almacen/index.html?tab=existencias');
  await pulsar('[onclick="AlmacenExistencias.copiarReporte()"]');
  await ir('/almacen/index.html?tab=serial');
  await pulsar('[onclick="EquiposPool.setTab(\'en_taller\')"]');
});

console.log('\n== técnico · teléfono');
const e4 = await sesion('tecnico', 'telefono', async ({ pulsar, ir }) => {
  await ir('/ordenes/index.html');
  await pulsar('[data-action="filtrar-mias"]');
});

await espera(1500);
const doc = (await db.collection('uso_diario').doc(HOY).get()).data() || {};
const acc = doc.acciones || {};
const por = (c) => Object.entries(acc).filter(([k]) => U.clase(k) === c).sort();
console.log('\n== uso_diario/' + HOY);
for (const c of ['clic', 'error', 'movil', 'hora', 'accion', 'salud']) { console.log(` ${c}:`); por(c).forEach(([k, n]) => console.log(`    ${String(n).padStart(3)}  ${k}`)); }
console.log(' campos del documento:', Object.keys(doc).sort().join(', '));
console.log(' dispositivos:', JSON.stringify(doc.dispositivos), ' páginas:', Object.keys(doc.paginas || {}).length);

const tiene = (k) => acc[k] > 0;
const alguno = (re) => Object.keys(acc).some(k => re.test(k));
ok(alguno(/^clic\.cotizaciones\/index\.estado:/), 'Cotizaciones: el filtro de estado quedó contado');
ok(tiene('clic.cotizaciones/index.busca:filtroTexto'), 'Cotizaciones: el buscador quedó contado');
ok(acc['clic.cotizaciones/index.busca:filtroTexto'] === 1, '…una sola vez aunque se tecleen dos letras');
ok(tiene('clic.cotizaciones/index.detalle') || !alguno(/detalle/), 'Cotizaciones: "Ver" de la fila (si había filas)');
ok(alguno(/^clic\.contratos\/index\.estado:activo$/), 'Contratos: el filtro "activo"');
ok(tiene('clic.contratos/index.busca:filtroCliente'), 'Contratos: el buscador');
ok(alguno(/^clic\.clientes\/centro\.Centro\./), 'Centro: un control del directorio (onclick → Centro.<método>)');
ok(tiene('clic.POC/index.pocMasBtn'), 'Base PoC: el botón "Más"');
ok(alguno(/^clic\.POC\/index\.PocList\.copiarSerialesSeleccionados$/), 'Base PoC: "Copiar seriales" por su onclick');
ok(tiene('clic.ordenes/index.filtrar-mias'), 'Órdenes: data-action (y la sonda a mano sigue sumando)');
ok(tiene('ordenes.filtrar-mias'), 'Órdenes: la sonda puesta a mano no se perdió');
ok(tiene('error.ordenes/index.js') && tiene('error.ordenes/index.permission-denied'), 'Errores: uno de JS y una promesa con su código');
ok(alguno(/^clic\.facturacion\/bandeja\.f:arranca$/), 'Facturación: el filtro de la bandeja');
ok(alguno(/^clic\.almacen\/index\.AlmacenExistencias\.copiarReporte$/), 'Almacén: "Copiar reporte"');
ok(alguno(/^clic\.almacen\/index\.EquiposPool\.setTab:en_taller$/), 'Almacén: la pestaña "en taller"');
ok(tiene('movil.ordenes/index'), 'Teléfono: la pantalla abierta desde el teléfono');
ok(Object.keys(doc.usuarios_acciones || {}).some(uid => doc.usuarios_acciones[uid]['movil.ordenes/index'] > 0), '…y quién fue');
ok(por('hora').length >= 1 && por('hora').every(([k]) => /^hora\.[0-2][0-9]$/.test(k)), 'Hora del día: ' + por('hora').map(([k, n]) => `${k}=${n}`).join(' '));
const vistas = Object.values(doc.paginas || {}).reduce((a, b) => a + b, 0);
ok(por('hora').reduce((a, [, n]) => a + n, 0) === vistas, `la suma de horas (${por('hora').reduce((a, [, n]) => a + n, 0)}) es la de vistas (${vistas})`);
ok(Object.keys(doc).every(k => ['fecha', 'paginas', 'usuarios', 'acciones', 'usuarios_acciones', 'dispositivos', 'origenes'].includes(k)), 'el documento no tiene campos nuevos (reglas intactas)');
ok(Object.keys(acc).every(k => /^[A-Za-z0-9._:#/-]{1,100}$/.test(k)), 'todos los nombres caben en el alfabeto del contador');
ok(!Object.keys(acc).some(k => /[A-Za-z0-9]{18,}/.test(k.split('.').pop()) && /[0-9]/.test(k.split('.').pop())), 'ningún nombre trae un id de documento');
const todos = [...e1, ...e2, ...e3, ...e4].filter(e => !/noExiste|permission-denied prueba|Uncaught \(in promise\)/.test(e));
ok(todos.length === 0, `sin errores de consola nuevos${todos.length ? ': ' + todos.slice(0, 6).join(' | ') : ''}`);

console.log('\n== administrador · admin/uso.html');
const s = await abrir({ email: USUARIOS.admin, viewport: 'escritorio', carpeta: 'sondas' });
await s.ir('/admin/uso.html'); await espera(1500);
const pant = await s.page.evaluate(() => ({
  clics: document.querySelectorAll('#usoClics tbody tr').length,
  opciones: document.querySelectorAll('#selPantallaClics option').length,
  errores: document.querySelector('#usoErrores')?.innerText.replace(/\s+/g, ' ').slice(0, 160),
  movil: document.querySelector('#usoMovil')?.innerText.replace(/\s+/g, ' ').slice(0, 120),
  horas: document.querySelectorAll('#usoHoras div').length,
  acciones: [...document.querySelectorAll('#usoAcciones tbody tr td:first-child')].map(td => td.textContent),
  salud: document.querySelector('#usoSalud')?.innerText.replace(/\s+/g, ' ').slice(0, 120),
}));
console.log(JSON.stringify(pant, null, 1));
ok(pant.clics > 5 && pant.opciones > 3, `admin/uso: ${pant.clics} controles en la tabla de clics, ${pant.opciones - 1} pantallas en el filtro`);
ok(/ordenes\/index/.test(pant.errores) && /permission-denied/.test(pant.errores), 'admin/uso: los errores por pantalla');
ok(/ordenes\/index/.test(pant.movil), 'admin/uso: la pantalla del teléfono');
ok(pant.horas === 24, 'admin/uso: 24 barras de hora');
ok(pant.acciones.length > 0 && !pant.acciones.some(a => /^(clic|error|movil|hora)\./.test(a) || /delta-ok/.test(a)), 'admin/uso: "Acciones" solo trae las puestas a mano');
await s.page.select('#selPantallaClics', 'ordenes/index'); await espera(300);
const filtrado = await s.page.evaluate(() => [...document.querySelectorAll('#usoClics tbody tr td:first-child')].map(td => td.textContent));
ok(filtrado.length > 0 && filtrado.includes('filtrar-mias'), `admin/uso: el filtro por pantalla (${filtrado.join(', ')})`);
const p = await s.captura('admin-uso', { full: true });
const eAdmin = s.errores.filter(e => !RUIDO.test(e));
ok(eAdmin.length === 0, `admin/uso sin errores de consola${eAdmin.length ? ': ' + eAdmin.join(' | ') : ''}`);
await s.cerrar();
console.log('captura:', p);
console.log(fallas.length ? `\n${fallas.length} FALLA(S)` : '\nTODO OK');
process.exit(fallas.length ? 1 : 0);

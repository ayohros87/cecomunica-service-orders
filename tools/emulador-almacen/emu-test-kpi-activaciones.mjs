// Informe de activaciones del mes (admin/kpi-activaciones.html) en el app real
// contra el emulador (2026-12-17). Datos sembrados con nombres ficticios.
//
//   A · el mes abre con los totales del dominio, renglones que no suman en gris,
//       avisos de «listo en oficina» y la mora con su reconexión;
//   B · Excel: una hoja con encabezado, renglones y totales por sección;
//   C · cambiar de mes vuelve a leer;
//   D · sin barra horizontal en teléfono; contabilidad no entra.
//
// Uso: emulador con auth,firestore,hosting (dist/ compilado):
//   firebase emulators:exec --only auth,firestore,hosting --project cecomunica-service-orders \
//     "node tools/emulador-almacen/emu-test-kpi-activaciones.mjs"
import { createRequire } from 'node:module';
import { abrir, USUARIOS, FS_HOST, AUTH_HOST, PASS } from './emu-lib.mjs';

const require = createRequire('C:/Projects/cecomunica-service-orders/functions/');
process.env.FIRESTORE_EMULATOR_HOST = FS_HOST;
process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
const admin = require('firebase-admin');
admin.initializeApp({ projectId: 'cecomunica-service-orders' });
const db = admin.firestore();
const IA = createRequire(import.meta.url)('../../public/js/domain/informeActivaciones.js');

let fallos = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FALLA ') + m); if (!c) fallos++; };
const espera = (ms) => new Promise(r => setTimeout(r, ms));
const MES = '2026-11';
const T = (s) => admin.firestore.Timestamp.fromDate(new Date(s.includes('T') ? `${s}:00-05:00` : `${s}T12:00:00-05:00`));

// ── Siembra ────────────────────────────────────────────────────────────────
const GENTE = {
  admin1: { email: USUARIOS.admin, rol: 'administrador', nombre: 'Admin Prueba' },
  conta1: { email: USUARIOS.contabilidad, rol: 'contabilidad', nombre: 'Contabilidad Prueba' },
  vend1: { email: 'vendedor.prueba@example.com', rol: 'vendedor', nombre: 'Vendedor Prueba' },
};
for (const [uid, u] of Object.entries(GENTE)) {
  await admin.auth().deleteUser(uid).catch(() => {});
  await admin.auth().getUserByEmail(u.email).then(x => admin.auth().deleteUser(x.uid)).catch(() => {});
  await admin.auth().createUser({ uid, email: u.email, password: PASS, displayName: u.nombre });
  await db.doc(`usuarios/${uid}`).set({ ...u, activo: true });
}
for (const col of ['contratos', 'gestiones', 'ordenes_de_servicio', 'poc_logs']) {
  const snap = await db.collection(col).get();
  await Promise.all(snap.docs.map(d => d.ref.delete()));
}
const C = (id, o) => db.doc(`contratos/${id}`).set({ contrato_id: id, codigo_tipo: id.match(/^[A-Z]+/)[0], accion: 'Nuevo', estado: 'activo',
  cliente_nombre: 'CLIENTE ALFA S.A.', equipos: [{ modelo: 'HYTERA PNC360S-R', cantidad: 3, precio: 18, modalidad: 'alquiler' }],
  total_mensual: 57.78, creado_por_uid: 'vend1', ...o });
const OS = (id, o) => db.doc(`ordenes_de_servicio/${id}`).set({ tipo_de_servicio: 'PROGRAMACIÓN', estado_reparacion: 'ENTREGADO AL CLIENTE', ...o });
await Promise.all([
  C('SERV20261109-01', { fecha_creacion: T('2026-11-09') }),
  C('SERV20261113-01', { fecha_creacion: T('2026-11-13'), cliente_nombre: 'CLIENTE BETA', equipos: [{ modelo: 'HYTERA PNC360S-R', cantidad: 6, precio: 15, modalidad: 'propio' }] }),
  C('SERV20261130-01', { fecha_creacion: T('2026-11-30'), cliente_nombre: 'CLIENTE GAMMA' }),
  C('TEMP20261116-01', { fecha_creacion: T('2026-11-16'), cliente_nombre: 'CLIENTE DELTA', equipos: [{ modelo: 'HYTERA PNC360S-R', cantidad: 4, precio: 35, modalidad: 'alquiler' }] }),
  C('SERV20261118-02', { fecha_creacion: T('2026-11-18'), accion: 'Renovación', cliente_nombre: 'CLIENTE ÉPSILON' }),
  C('SERV20261203-01', { fecha_creacion: T('2026-12-03'), cliente_nombre: 'CLIENTE DICIEMBRE' }),
  OS('2026110901', { contrato: { contrato_doc_id: 'SERV20261109-01' }, fecha_completado: T('2026-11-11'), fecha_entrega: T('2026-11-13') }),
  OS('2026111301', { contrato: { contrato_doc_id: 'SERV20261113-01' }, estado_reparacion: 'COMPLETADO (EN OFICINA)', fecha_completado: T('2026-11-18') }),
  OS('2026120101', { contrato: { contrato_doc_id: 'SERV20261130-01' }, fecha_completado: T('2026-12-01'), fecha_entrega: T('2026-12-02') }),
  OS('2026111601', { contrato: { contrato_doc_id: 'TEMP20261116-01' }, fecha_completado: T('2026-11-18'), fecha_entrega: T('2026-11-19') }),
  OS('2026111801', { contrato: { contrato_doc_id: 'SERV20261118-02' }, fecha_completado: T('2026-11-18'), fecha_entrega: T('2026-11-18') }),
  OS('2026120301', { contrato: { contrato_doc_id: 'SERV20261203-01' }, fecha_completado: T('2026-12-04'), fecha_entrega: T('2026-12-05') }),
  db.doc('gestiones/GA20261123-01').set({ tipo: 'aumento', estado: 'pendiente_firma', cliente_nombre: 'CLIENTE ALFA S.A.', fecha_solicitud: T('2026-11-23'), responsable_uid: 'vend1',
    aumento: { contrato_id: 'SERV20261109-01', lineas: [{ modelo: 'HYTERA MNC360-R', cantidad: 1, precio: 19.7, modalidad: 'alquiler' }], totales: { total_mensual: 21.08 } } }),
  OS('2026112401', { gestion: { id: 'GA20261123-01', tipo: 'aumento' }, estado_reparacion: 'COMPLETADO (EN OFICINA)', fecha_completado: T('2026-11-27') }),
  db.doc('gestiones/GD20261113-01').set({ tipo: 'demo', estado: 'en_demo', cliente_nombre: 'CLIENTE ZETA', fecha_solicitud: T('2026-11-13'), responsable_uid: 'vend1',
    demo: { lineas: [{ modelo: 'HYTERA PNC360S-R', cantidad: 2 }], finalidad: 'Prueba en sitio', fecha_entrega: T('2026-11-16') } }),
  db.doc('gestiones/GR20261120-01').set({ tipo: 'reemplazo', estado: 'cerrada', causa: 'dano_cliente', cobro: { monto: 100 }, cliente_nombre: 'CLIENTE ETA',
    fecha_solicitud: T('2026-11-20'), items: [{ modelo: 'HYTERA PNC360S-R', serial_saliente: 'X1', serial_nuevo: 'Y1' }], cierre: { entrega: true },
    ordenes: { programacion_id: '2026112001', programacion_ids: ['2026112001'] } }),
  OS('2026112001', { estado_reparacion: 'CERRADA', fecha_completado: T('2026-11-23') }),
]);
const LOG = (o) => db.collection('poc_logs').add({ origen: 'poc-lista', usuario: 'admin1', ...o });
const baja = (eq, cli, f, motivo = 'Falta de pago') => LOG({ equipo_id: eq, accion: 'baja', motivo, fecha: T(f), cambios: { antes: { cliente_nombre: cli, modelo_label: 'PNC360S-R' } } });
await Promise.all([
  baja('e1', 'CLIENTE MORA UNO', '2026-11-17'), baja('e2', 'CLIENTE MORA UNO', '2026-11-17'),
  baja('e1', 'CLIENTE MORA UNO', '2026-11-18'),
  LOG({ equipo_id: 'e1', accion: 'reconexion', fecha: T('2026-11-18T16:00') }), LOG({ equipo_id: 'e2', accion: 'reconexion', fecha: T('2026-11-18T16:00') }),
  baja('e3', 'CLIENTE MORA DOS', '2026-11-09'), baja('e4', 'CLIENTE MORA DOS', '2026-11-09'), baja('e5', 'CLIENTE MORA DOS', '2026-11-09'),
  baja('e6', 'CLIENTE CIERRE', '2026-11-12', 'Devolución o cierre del servicio'),
  baja('e7', 'CLIENTE CAMBIO', '2026-11-12', 'Cambio de equipo — falla'),
  LOG({ equipo_id: 'e8', accion: 'eliminar', origen: 'devolucion', fecha: T('2026-11-26'), ref: { id: '2026112601' },
    cambios: { antes: { cliente_nombre: 'CLIENTE DEVOLUCIÓN', modelo_label: 'PNC360S' } } }),
]);

// Lo que debe salir: el dominio sobre lo mismo que se sembró.
async function esperado(mes) {
  const todo = async (c) => (await db.collection(c).get()).docs.map(d => ({ id: d.id, ...d.data() }));
  const ordenes = Object.fromEntries((await todo('ordenes_de_servicio')).map(({ id, ...o }) => [id, o]));
  const usuarios = Object.fromEntries((await todo('usuarios')).map(u => [u.id, u.nombre]));
  return IA.armar({ mes, contratos: await todo('contratos'), gestiones: await todo('gestiones'), ordenes, logs: await todo('poc_logs'), usuarios });
}
const esp = await esperado(MES);
const tot = Object.fromEntries(esp.secciones.map(s => [s.clave, s.total]));
console.log('Esperado:', JSON.stringify(tot));

// ── A · el mes ─────────────────────────────────────────────────────────────
const s = await abrir({ email: GENTE.admin1.email, carpeta: 'kpi-activaciones', viewport: { width: 1440, height: 900 } });
try {
  await s.ir(`/admin/kpi-activaciones.html?mes=${MES}`, { esperar: 2500 });
  await s.page.waitForFunction(() => !document.getElementById('contenido').hidden, { timeout: 15000 });
  const a = await s.page.evaluate(() => ({
    tiles: [...document.querySelectorAll('.ka-tile')].map(t => [t.getAttribute('href').slice(5), Number(t.querySelector('.n').textContent)]),
    fuera: [...document.querySelectorAll('tr.fuera td:first-child')].map(td => td.textContent.trim()),
    avisos: [...document.querySelectorAll('#avisosLista li')].map(li => li.textContent),
    mora: [...document.querySelectorAll('#sec-mora tbody tr')].map(tr => tr.textContent),
    vendedor: document.querySelector('#sec-activaciones tbody').textContent.includes('Vendedor Prueba'),
    excel: !document.getElementById('btnExcel').disabled,
  }));
  ok(JSON.stringify(Object.fromEntries(a.tiles)) === JSON.stringify(tot), `A totales por sección = dominio (${JSON.stringify(Object.fromEntries(a.tiles))})`);
  ok(tot.activaciones === 10 && tot.temporales === 4 && tot.mora === 3 && tot.otras_bajas === 1 && tot.demos === 2 && tot.reemplazos === 1 && tot.renovaciones === 3 && tot.devoluciones === 1,
    'A las reglas: listo en el mes suma, cambio de equipo no, cada radio una vez, mora reconectada en el mes no suma');
  ok(a.fuera.length === 2 && a.fuera[0] === 'SERV20261130-01', `A en gris: el pedido de fin de mes listo en diciembre y la mora reconectada en el mes (${a.fuera})`);
  ok(a.avisos.length === 2 && a.avisos.some(x => x.includes('SERV20261113-01')) && a.avisos.some(x => x.includes('GA20261123-01')), `A avisos de listo en oficina (${a.avisos.length})`);
  ok(a.mora.some(t => t.includes('CLIENTE MORA UNO') && t.includes('Reconectado 18/11')) && a.mora.some(t => t.includes('CLIENTE MORA DOS') && t.includes('Desconectado al cierre')),
    'A mora con reconexión y desconectados al cierre');
  ok(a.vendedor && a.excel, 'A vendedor por nombre y Excel habilitado');
  await s.captura('01-noviembre', { full: true });

  // ── B · Excel ────────────────────────────────────────────────────────────
  await s.page.evaluate(async () => {
    await cargarXLSX();
    window.XLSX.writeFile = (wb, nombre) => { window.__excel = { nombre, hoja: wb.SheetNames[0], filas: XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1 }) }; };
  });
  await s.page.click('#btnExcel'); await espera(800);
  const x = await s.page.evaluate(() => window.__excel);
  ok(x && x.nombre === `Activaciones ${'2026-11'}.xlsx` && x.hoja === 'NOVIEMBRE 2026', `B archivo y hoja (${x?.nombre}, ${x?.hoja})`);
  const iAct = x.filas.findIndex(r => r[0] === 'ACTIVACIONES');
  const totAct = x.filas.slice(iAct).find(r => r[4] === 'TOTAL');
  ok(x.filas[0][0] === 'Descripción' && totAct && totAct[5] === tot.activaciones, `B encabezado y total de activaciones en el Excel (${totAct?.[5]})`);
  ok(x.filas.some(r => r[1] === 'SERV20261130-01' && String(r[11]).startsWith('No suma')), 'B el renglón que no suma dice «No suma»');

  // ── C · otro mes ─────────────────────────────────────────────────────────
  await s.page.evaluate(() => { const m = document.getElementById('mes'); m.value = '2026-12'; m.dispatchEvent(new Event('change')); });
  await s.page.waitForFunction(() => !document.getElementById('contenido').hidden && location.search.includes('2026-12'), { timeout: 15000 });
  await espera(500);
  const dic = await s.page.evaluate(() => document.getElementById('sec-activaciones').textContent);
  const espDic = await esperado('2026-12');
  ok(dic.includes('SERV20261203-01') && dic.includes('SERV20261130-01') && !dic.includes('SERV20261109-01'),
    `C diciembre: lo listo en diciembre, sin lo de noviembre (total ${espDic.secciones[0].total})`);
  ok(s.errores.filter(e => !/favicon|DevTools/.test(e)).length === 0, 'A–C sin errores de consola: ' + s.errores.slice(0, 3).join(' | '));
} finally { await s.cerrar(); }

// ── D · teléfono y permisos ────────────────────────────────────────────────
{
  const t = await abrir({ email: GENTE.admin1.email, viewport: 'telefono', carpeta: 'kpi-activaciones' });
  try {
    await t.ir(`/admin/kpi-activaciones.html?mes=${MES}`, { esperar: 2500 });
    await t.page.waitForFunction(() => !document.getElementById('contenido').hidden, { timeout: 15000 });
    const desb = await t.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    ok(desb <= 2, `D teléfono: sin barra horizontal (${desb} px)`);
    await t.captura('02-telefono', { full: true });
  } finally { await t.cerrar(); }
  const c = await abrir({ email: GENTE.conta1.email, carpeta: 'kpi-activaciones' });
  try {
    await c.ir(`/admin/kpi-activaciones.html?mes=${MES}`, { esperar: 2500 });
    await espera(1500);
    const url = await c.page.evaluate(() => location.pathname);
    ok(!url.includes('kpi-activaciones'), `D contabilidad no entra (terminó en ${url})`);
  } finally { await c.cerrar(); }
}

console.log(fallos ? `\n${fallos} FALLAS` : '\nTodo bien');
process.exit(fallos ? 1 : 0);

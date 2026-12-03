// Bodega asigna en un AUMENTO un radio que el cliente YA COMPRÓ (SHEBANDOWAN
// 2026-12-03: factura 11598 primero, anexo GA20261202-01 después). Antes la
// pantalla lo trancaba ("está vendido"); ahora lo acepta si es del mismo
// cliente, y sigue trancando el vendido a OTRO cliente.
//   node emu-test-aumento-vendido.mjs   (emuladores auth+firestore+hosting arriba, dist/ compilado)
import { createRequire } from 'node:module';
import { abrir, USUARIOS, FS_HOST } from './emu-lib.mjs';

process.env.FIRESTORE_EMULATOR_HOST = FS_HOST;
const require = createRequire('C:/Projects/cecomunica-service-orders/functions/package.json');
const admin = require('firebase-admin');
admin.initializeApp({ projectId: 'cecomunica-service-orders' });
const db = admin.firestore();

let fallos = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FALLA ') + m); if (!c) fallos++; };
const espera = (ms) => new Promise(r => setTimeout(r, ms));
const T = Date.now().toString(36).toUpperCase().slice(-5);
const CLI = 'cli-test-aumv', OTRO = 'cli-test-otro';
const MOD = { id: 'QiNjZ51R6sgsTxTES2cP', label: 'HYT-P50' };
const S_MIO = `26399A${T}1`.slice(0, 11), S_AJENO = `26399B${T}2`.slice(0, 11);

const vendido = (serial, cliente) => db.collection('equipos_pool').doc(serial).set({
  serial, serial_norm: serial, modelo_id: MOD.id, modelo_label: MOD.label, estado: 'vendido',
  propiedad: 'cliente', verificado: true,
  asignacion: { cliente_id: cliente, cliente_nombre: 'X' },
  venta: { factura: '11598', cliente_id: cliente, cliente_nombre: 'X', orden_programacion_id: null },
});
await vendido(S_MIO, CLI);
await vendido(S_AJENO, OTRO);
const gestion = (gid) => db.collection('gestiones').doc(gid).set({
  tipo: 'aumento', estado: 'pendiente_bodega', cliente_id: CLI, cliente_nombre: 'CLIENTE PRUEBA AUMENTO VENDIDO',
  fecha_solicitud: admin.firestore.Timestamp.now(), deleted: false, items: [], ordenes: {},
  cierre: { aprobacion: true, firma: true },
  aumento: { contrato_doc_id: 'c-test', contrato_id: 'PROP-TEST', duracion_meses: 18,
    lineas: [{ modelo: 'HYTERA HYT-P50', modelo_id: MOD.id, cantidad: 1, precio: 10, modalidad: 'propio' }],
    seriales_asignados: [] },
});
const GID1 = `GATEST${T}-1`, GID2 = `GATEST${T}-2`;
await gestion(GID1); await gestion(GID2);

const bod = await abrir({ email: USUARIOS.inventario, carpeta: 'aumento-vendido' });

async function asignar(gid, serial, captura) {
  await bod.ir(`/almacen/index.html?tab=asignar&g=${gid}`, { esperar: 4000 });
  await bod.page.waitForSelector('.serial-input', { timeout: 20000 });
  await bod.page.click('.serial-input');
  await bod.page.type('.serial-input', serial);
  await espera(800);
  await bod.page.evaluate(() => document.querySelector('[data-as="guardar-gestion"]')?.click());
  await espera(3500);
  await bod.captura(captura);
  return (await db.collection('gestiones').doc(gid).get()).data().aumento.seriales_asignados.map(s => s.serial);
}

const a1 = await asignar(GID1, S_MIO, '01-vendido-mismo-cliente');
ok(a1.includes(S_MIO), `radio vendido al MISMO cliente → se asigna (${JSON.stringify(a1)})`);

const a2 = await asignar(GID2, S_AJENO, '02-vendido-otro-cliente');
const panel = await bod.page.evaluate(() => document.body.innerText || '');
ok(!a2.includes(S_AJENO), 'radio vendido a OTRO cliente → sigue trancado');
ok(/Vendido con/.test(panel), 'y el panel dice por qué (está vendido a otro)');

const errs = (bod.errores || []).filter(e => /pageerror|asignar|permission/i.test(e));
ok(!errs.length, `sin errores de consola${errs.length ? ': ' + JSON.stringify(errs).slice(0, 400) : ''}`);
await bod.cerrar();
console.log(fallos ? `\n${fallos} FALLA(S)` : '\nTODO OK');
process.exit(fallos ? 1 : 0);

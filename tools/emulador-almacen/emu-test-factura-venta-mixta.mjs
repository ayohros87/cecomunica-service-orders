// Factura de venta en un contrato con radios de facturas distintas
// (SHEBANDOWAN 2026-12-03): el orden no es fijo. A veces el radio se vende
// primero ("Venta facturada", trae su factura) y luego entra al contrato, y a
// veces el contrato va primero y la factura llega después. "Registrar factura
// de venta" del contrato solo debe estampar los radios SIN factura (o con la
// que el contrato tenía antes, si es una corrección). Los que ya traen otra
// factura se quedan con la suya.
//   node emu-test-factura-venta-mixta.mjs   (emuladores auth+firestore+hosting arriba)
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
const T = Date.now().toString(36).toUpperCase();
const CID = `test-fvm-${T}`;
const S = { viejo: `FVMOLD${T}`, nuevo1: `FVMNEW1${T}`, nuevo2: `FVMNEW2${T}` };

// Contrato PROP activo sin factura: 1 radio vendido antes (factura 10043) y
// 2 radios del anexo, asignados por el contrato, sin factura.
await db.collection('contratos').doc(CID).set({
  contrato_id: `PROP-TEST-${T}`, tipo_contrato: 'Propio', codigo_tipo: 'PROP', estado: 'activo',
  cliente_id: 'cli-test-fvm', cliente_nombre: 'CLIENTE PRUEBA FACTURA MIXTA',
  equipos: [{ modelo: 'HYT-P50', cantidad: 3, precio: 10 }], seriales_estado: 'asignados',
});
const unidad = (serial, venta) => db.collection('equipos_pool').doc(serial).set({
  serial, serial_norm: serial, modelo_label: 'HYT-P50', estado: 'en_cliente', propiedad: 'cliente',
  asignacion: { contrato_doc_id: CID, contrato_id: `PROP-TEST-${T}`, cliente_id: 'cli-test-fvm' },
  ...(venta ? { venta } : {}),
});
await unidad(S.viejo, { factura: '10043', cliente_id: 'cli-test-fvm' });
await unidad(S.nuevo1, null);
await unidad(S.nuevo2, null);
const facturas = async () => Object.fromEntries(await Promise.all(Object.entries(S).map(async ([k, s]) =>
  [k, (await db.collection('equipos_pool').doc(s).get()).data().venta?.factura || ''])));

const rec = await abrir({ email: USUARIOS.recepcion, carpeta: 'factura-venta-mixta' });
await rec.ir('/contratos/index.html', { esperar: 3000 });

async function registrar(numero, captura) {
  await rec.page.evaluate((id, n) => {
    window.Modal.prompt = async () => n;           // el número se escribe "a mano"
    window.ContratosEquipos.registrarFactura(id);
  }, CID, numero);
  await rec.page.waitForSelector('.overlay [data-action="confirm"]', { timeout: 15000 });
  await espera(600);
  const msg = await rec.page.evaluate(() => document.querySelector('.overlay')?.innerText || '');
  await rec.captura(captura);
  await rec.page.evaluate(() => document.querySelector('.overlay [data-action="confirm"]').click());
  await espera(3500);
  return msg;
}

// 1) Contrato primero, factura después: solo los 2 del anexo reciben la 11598.
const m1 = await registrar('11598', '01-confirmacion-registrar');
ok(m1.includes('2') && m1.includes(S.nuevo1) && m1.includes(S.nuevo2), 'el aviso lista los 2 radios sin factura');
ok(m1.includes('10043') && m1.includes(S.viejo), 'el aviso dice que el vendido antes se queda con la 10043');
let f = await facturas();
ok(f.nuevo1 === '11598' && f.nuevo2 === '11598', 'los 2 del anexo quedan con la 11598');
ok(f.viejo === '10043', 'el radio vendido antes conserva la 10043');
const c1 = (await db.collection('contratos').doc(CID).get()).data();
ok(c1.factura_venta?.numero === '11598', 'el contrato queda con la 11598 (suelta el candado de entrega)');

// 2) Corrección de un número mal escrito: cambia en los que la heredaron, no en el otro.
const m2 = await registrar('11599', '02-confirmacion-corregir');
ok(m2.includes(S.nuevo1) && m2.includes('10043'), 'la corrección lista los 2 y avisa del vendido antes');
f = await facturas();
ok(f.nuevo1 === '11599' && f.nuevo2 === '11599', 'la corrección llega a los 2 del anexo');
ok(f.viejo === '10043', 'la corrección no toca la 10043');

const errs = (rec.errores || []).filter(e => /pageerror|factura|contratos|permission/i.test(e));
ok(!errs.length, `sin errores de consola${errs.length ? ': ' + JSON.stringify(errs).slice(0, 400) : ''}`);
await rec.cerrar();
console.log(fallos ? `\n${fallos} FALLA(S)` : '\nTODO OK');
process.exit(fallos ? 1 : 0);

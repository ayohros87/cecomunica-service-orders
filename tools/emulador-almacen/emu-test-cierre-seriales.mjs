// Cierre de la asignación de seriales (Solangel, 2026-12-14): bodega asignaba
// todo con "Guardar avance" y nunca pulsaba "Listo para programar"; el contrato
// seguía pendiente en Almacén y recepción creaba la orden igual.
//   node emu-test-cierre-seriales.mjs   (EMU_FS / EMU_AUTH / BASE para puertos propios)
// Cubre: leyenda del cierre, ofrecimiento de "Listo" al guardar con todo lleno,
// fila de Hoy que dice qué falta, y el bloqueo de la PROGRAMACIÓN en nueva orden.
// Los triggers no corren aquí: seriales_count se estampa a mano.
import { abrir, USUARIOS } from './emu-lib.mjs';
import { createRequire } from 'node:module';

let fallos = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FALLA ') + m); if (!c) fallos++; };
const espera = (ms) => new Promise(r => setTimeout(r, ms));
const CID = `TEST-CIERRE-${Date.now()}`;

// 0) Siembra con el SDK de admin (las reglas no dejan crear contratos desde el
// navegador): un contrato aprobado de 1 radio con una unidad libre en bodega.
process.env.FIRESTORE_EMULATOR_HOST = process.env.EMU_FS || '127.0.0.1:8080';
const requireF = createRequire('C:/Projects/cecomunica-service-orders/functions/package.json');
const admin = requireF('firebase-admin');
admin.initializeApp({ projectId: 'cecomunica-service-orders' });
const db = admin.firestore();
const base = await (async () => {
  const s = await db.collection('equipos_pool').where('estado', '==', 'en_bodega').limit(300).get();
  const u = s.docs.map(d => ({ id: d.id, ...d.data() }))
    .find(x => x.modelo_id && x.serial && !x.propietario?.cliente_id && !x.asignacion?.cliente_id && !/__/.test(x.id));
  const m = await db.collection('inventario_modelos').doc(u.modelo_id).get();
  const modelo = (m.exists && (m.data().nombre || m.data().modelo)) || u.modelo_label || u.modelo || '';
  const c = await db.collection('clientes').limit(20).get();
  const cli = c.docs.map(d => ({ id: d.id, ...d.data() })).find(x => x.nombre && !x.deleted);
  await db.collection('contratos').doc(CID).set({
    contrato_id: CID, cliente_id: cli.id, cliente_nombre: cli.nombre, estado: 'aprobado', seriales_estado: 'pendiente',
    accion: 'Nuevo', tipo_contrato: 'Alquiler', codigo_tipo: 'ALQ', deleted: false, total_equipos: 1,
    equipos: [{ modelo, modelo_id: u.modelo_id, cantidad: 1, precio: 0 }],
    fecha_creacion: admin.firestore.FieldValue.serverTimestamp(),
    fecha_aprobacion: admin.firestore.FieldValue.serverTimestamp(),
  });
  return { serial: u.serial, modelo, modeloId: u.modelo_id, cli: { id: cli.id, nombre: cli.nombre } };
})();
console.log('   ', JSON.stringify(base));

// 1) Bodega abre el contrato: la leyenda explica qué hace cada botón.
const bod = await abrir({ email: USUARIOS.inventario, carpeta: 'cierre-seriales' });
await bod.ir('/almacen/index.html', { esperar: 2500 });
await bod.page.evaluate((id) => AlmacenPage.abrirAsignar({ contrato: id }), CID);
await bod.page.waitForSelector('[data-as="listo"]', { timeout: 20000 });
await espera(1500);
const v1 = await bod.page.evaluate(() => ({
  banner: document.getElementById('asBanner')?.innerText || '',
  pie: document.getElementById('asFootBtns')?.innerText || '',
  tGuardar: document.querySelector('[data-as="guardar"]')?.title || '',
}));
ok(/Cómo se termina/.test(v1.banner) && /Guardar avance/.test(v1.banner), `leyenda del cierre visible: "${v1.banner.replace(/\s+/g, ' ').slice(0, 120)}…"`);
ok(/¿Terminaste\?/.test(v1.pie), 'el pie recuerda usar Listo para programar');
ok(/sigue pendiente/.test(v1.tGuardar), 'Guardar avance explica en su tooltip que deja el contrato pendiente');
await bod.captura('01-leyenda');

// 2) Llena el serial y pulsa "Guardar avance": ofrece cerrar con Listo.
await bod.page.evaluate((serial) => {
  const inp = document.querySelector('#asBody .serial-input');
  inp.value = serial; inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true }));
}, base.serial);
await espera(1500);
await bod.page.click('[data-as="guardar"]');
await bod.page.waitForFunction(() => [...document.querySelectorAll('.overlay .sheet-title')].some(t => /falta cerrar/.test(t.textContent)), { timeout: 15000 }).catch(() => {});
const modal = await bod.page.evaluate(() => {
  const o = [...document.querySelectorAll('.overlay')].find(x => /falta cerrar/.test(x.innerText));
  return o ? o.innerText : '';
});
ok(/Listo para programar/.test(modal) && /sigue pendiente/.test(modal), `al guardar con todo lleno ofrece cerrar: "${modal.replace(/\s+/g, ' ').slice(0, 140)}"`);
await bod.captura('02-ofrece-listo');
await bod.page.evaluate(() => [...document.querySelectorAll('.overlay')].find(x => /falta cerrar/.test(x.innerText))?.querySelector('[data-action="cancel"]')?.click());
await espera(1500);
const toasts = await bod.toasts();
ok(toasts.some(t => /sigue pendiente/.test(t.msg) && t.type === 'warn'), 'al posponer, el aviso dice que el contrato sigue pendiente');
const d2 = await bod.page.evaluate(async (CID) => {
  const r = firebase.firestore().collection('contratos').doc(CID);
  const [c, s, sig] = await Promise.all([r.get(), r.collection('seriales').get(), r.collection('seriales_estado').doc('current').get()]);
  return { estado: c.data().seriales_estado, seriales: s.size, senal: sig.exists ? sig.data().estado : null };
}, CID);
ok(d2.estado === 'pendiente' && d2.seriales === 1 && d2.senal === 'pendiente', `guardado sin cerrar: ${JSON.stringify(d2)}`);

// 3) Con los seriales guardados (lo que estampa onSerialWrite): Hoy y el banner dicen qué falta.
await db.collection('contratos').doc(CID).update({ seriales_count: 1 });
await bod.ir('/almacen/index.html', { esperar: 3500 });
const fila = await bod.page.evaluate((CID) => [...document.querySelectorAll('*')].filter(e => e.children.length < 8 && e.innerText?.includes(CID) && /\d+\/\d+/.test(e.innerText)).map(e => e.innerText).sort((a, b) => a.length - b.length)[0] || '', CID);
ok(/falta pulsar Listo para programar/.test(fila), `fila de Hoy: "${fila.replace(/\s+/g, ' ').slice(0, 140)}"`);
await bod.captura('03-hoy');
await bod.page.evaluate((id) => AlmacenPage.abrirAsignar({ contrato: id }), CID);
await bod.page.waitForSelector('[data-as="listo"]', { timeout: 20000 });
await espera(1500);
const b3 = await bod.page.evaluate(() => document.getElementById('asBanner')?.innerText || '');
ok(/ya están guardados, pero el contrato sigue pendiente/.test(b3), 'al volver, el banner avisa que falta cerrar');
await bod.captura('04-banner-falta-cerrar');
ok(!bod.errores.filter(e => !/favicon|ERR_|net::/.test(e)).length, 'bodega sin errores de página: ' + bod.errores.join(' | '));

// 4) Recepción: la PROGRAMACIÓN sobre ese contrato se bloquea.
const rec = await abrir({ email: USUARIOS.recepcion, carpeta: 'cierre-seriales' });
const qs = new URLSearchParams({ cliente_id: base.cli.id, contrato_doc_id: CID, tipo: 'PROGRAMACION' }).toString();
await rec.ir(`/ordenes/nueva-orden.html?${qs}`, { esperar: 4000 });
const r4 = await rec.page.evaluate((CID) => {
  const sel = document.getElementById('contratoSelect');
  const opt = [...sel.options].find(o => o.value === CID);
  return { elegido: sel.value, texto: opt?.textContent || '', campo: sel.closest('.form-field')?.innerText || '' };
}, CID);
ok(/seriales sin cerrar en bodega/.test(r4.texto), `la opción del contrato lo marca: "${r4.texto}"`);
await rec.page.evaluate(() => document.getElementById('contratoSelect').dispatchEvent(new Event('change')));
await espera(800);
const aviso = await rec.page.evaluate(() => document.getElementById('contratoSelect').closest('.form-field')?.innerText || '');
ok(/Listo para programar/.test(aviso), 'al elegirlo explica que falta el cierre de bodega');
const antes = await rec.page.evaluate(async (CID) => (await firebase.firestore().collection('ordenes_de_servicio').where('contrato.contrato_doc_id', '==', CID).get()).size, CID);
await rec.page.evaluate(() => document.querySelector('form button[type="submit"]')?.click());
await espera(2500);
const despues = await rec.page.evaluate(async (CID) => (await firebase.firestore().collection('ordenes_de_servicio').where('contrato.contrato_doc_id', '==', CID).get()).size, CID);
ok(antes === 0 && despues === 0, `no se crea la orden (${antes} → ${despues})`);
await rec.captura('05-nueva-orden-bloqueada');

// 5) Ya cerrado (asignados): la opción sale limpia y no se bloquea.
await db.collection('contratos').doc(CID).update({ seriales_estado: 'asignados' });
await rec.ir(`/ordenes/nueva-orden.html?${qs}`, { esperar: 4000 });
const r5 = await rec.page.evaluate((CID) => {
  const sel = document.getElementById('contratoSelect'); sel.dispatchEvent(new Event('change'));
  return { texto: [...sel.options].find(o => o.value === CID)?.textContent || '', error: sel.closest('.form-field')?.classList.contains('has-error') };
}, CID);
ok(!/sin cerrar/.test(r5.texto) && !r5.error, `contrato cerrado: sin marca ni bloqueo ("${r5.texto}")`);

// Limpieza.
await db.recursiveDelete(db.collection('contratos').doc(CID)).catch(e => console.warn('limpieza:', e.message));
await Promise.all([bod.cerrar(), rec.cerrar()]);
console.log(fallos ? `\n${fallos} FALLA(S)` : '\nTodo ok');
process.exit(fallos ? 1 : 0);

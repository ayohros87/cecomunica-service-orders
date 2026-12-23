// El formulario de Hytera, de punta a punta en el app real contra el emulador
// (2026-12-23): el proveedor con sus datos fijos, la orden, lo que sale
// impreso y que el servidor no acepte otro banco. Datos ficticios.
//
// Uso: `npm run build` y luego
//   firebase emulators:exec --only auth,firestore,hosting --project cecomunica-service-orders \
//     "node tools/emulador-almacen/emu-test-compras-hytera.mjs"
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { abrir, USUARIOS, FS_HOST, AUTH_HOST, PASS } from './emu-lib.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SALIDA = process.env.SALIDA || '';
const require = createRequire(path.join(RAIZ, 'functions', 'index.js'));
process.env.FIRESTORE_EMULATOR_HOST = FS_HOST;
process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
const admin = require('firebase-admin');
admin.initializeApp({ projectId: 'cecomunica-service-orders' });
const db = admin.firestore();
const compras = require('./src/callable/compras');
const C = require('./src/domain/compras');

let fallos = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FALLA ') + m); if (!c) fallos++; };
const llamar = (uid, data) => compras.run({ data, auth: { uid, token: {} } });

const GENTE = { alberto: [USUARIOS.admin, 'Aprobador Prueba'], zuleika: [USUARIOS.gerencia, 'Preparador Prueba'] };
for (const [uid, [email, nombre]] of Object.entries(GENTE)) {
  await admin.auth().getUserByEmail(email).then(x => admin.auth().deleteUser(x.uid)).catch(() => {});
  await admin.auth().createUser({ uid, email, password: PASS });
  await db.doc(`usuarios/${uid}`).set({ email, nombre, rol: 'administrador', activo: true });
}
for (const col of ['compras', 'proveedores', 'mail_queue', 'contadores']) for (const d of (await db.collection(col).get()).docs) await d.ref.delete();
await db.doc('empresa/compras').set({ aprobador_uid: 'alberto', aprobador_menor_uid: 'zuleika', tope_menor: 500 });

const s = await abrir({ email: USUARIOS.gerencia, carpeta: 'compras' });
await s.page.exposeFunction('__callable', async (data) => { try { return { ok: await llamar('zuleika', data) }; } catch (e) { return { error: e.message }; } });
await s.page.evaluateOnNewDocument(() => {
  const fns = () => ({ httpsCallable: () => async (data) => { const r = await window.__callable(data); if (r.error) throw new Error(r.error); return { data: r.ok }; } });
  let fb;
  Object.defineProperty(window, 'firebase', { configurable: true, get: () => fb, set: (v) => { fb = v; try { Object.defineProperty(v, 'functions', { configurable: true, writable: true, value: fns }); } catch { v.functions = fns; } } });
  window.__hojas = [];
  window.open = () => ({ document: { write: (h) => window.__hojas.push(h), close() {} } });
});
const hoja = '.modal-backdrop.open';
const poner = (sel, v) => s.page.$eval(`${hoja} ${sel}`, (e, x) => { e.value = x; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, String(v));
const accion = async (a) => { await s.page.click(`${hoja} [data-sheet-action="${a}"]`); await s.quieto(1200, 15000); };
const toast = async () => { const t = await s.toasts(); return t.length ? t[t.length - 1].msg : ''; };
const visible = (sel) => s.page.$eval(`${hoja} ${sel}`, e => e.offsetParent !== null);
const foto = async (n, html) => {
  if (!SALIDA) return;
  if (!html) { await s.page.screenshot({ path: path.join(SALIDA, `${n}.png`) }); return; }
  const v = await s.page.browser().newPage();
  await v.setContent(html, { waitUntil: 'load' });
  await v.pdf({ path: path.join(SALIDA, `${n}.pdf`), preferCSSPageSize: true, printBackground: true });
  await v.close();
};

console.log('\n1) El proveedor');
await s.ir('/compras/index.html', { esperar: 1800 });
await s.page.click('#ocNueva');
await s.page.waitForSelector('.overlay [data-action="confirm"]'); await s.page.click('.overlay [data-action="confirm"]');
await s.page.waitForSelector(`${hoja} #pvNombre`);
ok(!(await visible('#pvBanco')), 'los datos del formulario de Hytera no salen con los demás proveedores');
await poner('#pvNombre', 'HYTERA PRUEBA, S.A. DE C.V.');
await poner('#pvFormato', 'hytera');
ok(await visible('#pvBanco'), 'y aparecen al elegir ese formulario');
await poner('#pvPago', '100% in advance'); await poner('#pvPrecios', 'FOB');
await poner('#pvLugar', 'Ciudad de Prueba'); await poner('#pvComprador', 'Comprador Prueba'); await poner('#pvCompradorTel', '000-0000');
await poner('#pvObservacion', 'POC radios must have band 28');
await foto('1-proveedor');
await accion('ok');
let prov = (await db.collection('proveedores').get()).docs[0];
ok(prov?.data().formato === 'hytera' && prov.data().formato_propio === false, `las reglas dejan guardar el proveedor (${await toast()})`);

console.log('\n2) La orden');
await s.page.waitForSelector(`${hoja} #ocProv`);
await poner('#ocProv', prov.id);
ok(/Falta para llenar.*dirección.*datos bancarios/.test(await s.texto('#ocProvNota')), `avisa lo que falta: ${await s.texto('#ocProvNota')}`);
await poner('#ocLineas [data-lin="parte"]', 'MODELO-1'); await poner('#ocLineas [data-lin="descripcion"]', 'Radio PoC 4GB+64GB');
await poner('#ocLineas [data-lin="cantidad"]', 30); await poner('#ocLineas [data-lin="precio"]', 411);
await accion('ok');
ok(/le falta.*datos bancarios/.test(await toast()) && (await db.collection('compras').get()).empty, 'incompleto no se guarda');
await prov.ref.update({ direccion: 'Calle Uno 1, Piso 10\nCiudad de Prueba', atencion: 'Contacto Prueba', telefono: '+00 1', banco: 'BENEFICIARY: HYTERA PRUEBA\nACCOUNT: 000-PRUEBA' });
await s.ir('/compras/index.html', { esperar: 1500 });
await s.page.click('#ocNueva');
await s.page.waitForSelector(`${hoja} #ocProv`);
await poner('#ocProv', prov.id);
ok(await visible('#ocTransporte') && !(await visible('#ocFlete')), 'pide cómo viaja, y no lo que ese formulario no lleva');
ok(await s.page.$eval('#ocInst', e => e.value) === 'POC radios must have band 28', 'nace con su observación');
await poner('#ocLineas [data-lin="parte"]', 'MODELO-1'); await poner('#ocLineas [data-lin="descripcion"]', 'Radio PoC 4GB+64GB');
await poner('#ocLineas [data-lin="cantidad"]', 30); await poner('#ocLineas [data-lin="precio"]', 411);
await accion('ok');
ok(/cómo viaja/.test(await toast()), `sin transporte tampoco: "${await toast()}"`);
await poner('#ocTransporte', 'express');
await foto('2-orden');
await accion('enviar');
let oc = (await db.collection('compras').get()).docs[0];
const NUM = C.numero(C.fechaPanama(Date.now()), 1, 'hytera');
ok(oc?.data().numero === NUM && oc.data().estado === 'aprobacion' && oc.data().total === 12330, `${oc?.data().numero} va a aprobación`);

console.log('\n3) Lo que sale impreso');
const imprimir = async () => { await s.ir(`/compras/index.html?o=${oc.id}`, { esperar: 1800 }); await s.page.evaluate(() => { window.__hojas = []; document.querySelector('[data-oc-accion="previa"],[data-oc-accion="imprimir"]').click(); }); await s.quieto(400); return (await s.page.evaluate(() => window.__hojas))[0] || ''; };
const plano = (h) => h.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
let h = await imprimir();
ok(/DRAFT/.test(plano(h)), 'sin aprobar sale cruzada como borrador');
await llamar('alberto', { accion: 'aprobar', ids: [oc.id] });
h = await imprimir();
const t = plano(h);
ok(!/DRAFT/.test(t) && h.includes(`<title>${NUM}</title>`), 'aprobada sale limpia, y el PDF se llama como la orden');
ok(/TOTAL AMOUNT SAY U\.S\. TWELVE THOUSAND THREE HUNDRED THIRTY WITH 00\/100/.test(t) && /TOTAL: 12,330\.00/.test(t), 'el total en letras es el de la orden');
ok(/TO : HYTERA PRUEBA, S\.A\. DE C\.V\./.test(t) && /ACCOUNT: 000-PRUEBA/.test(t) && /✓ ?Express/.test(t) && !/✓ ?Air/.test(t), 'razón social, banco y transporte');
await foto('3-impresa', h);
await foto('4-detalle');

console.log('\n4) El servidor manda');
const datos = { ...C.semillaDe((await prov.ref.get()).data()), proveedor_id: prov.id, transporte: 'air', lineas: [{ parte: 'A', cantidad: 1, precio: 1 }], banco: 'ACCOUNT: OTRA CUENTA', formato: '' };
const r = await llamar('zuleika', { accion: 'guardar', datos });
const g = (await db.doc(`compras/${r.id}`).get()).data();
ok(g.formato === 'hytera' && /000-PRUEBA/.test(g.banco) && !/OTRA/.test(g.banco), 'el banco sale del maestro aunque la pantalla mande otro');
const otro = await db.collection('proveedores').add({ nombre: 'OTRO', tipo: 'local', moneda: 'USD', activo: true });
await llamar('zuleika', { accion: 'guardar', id: r.id, datos: { tipo: 'local', moneda: 'USD', proveedor_id: otro.id, proveedor: { nombre: 'OTRO' }, lineas: datos.lineas } });
const k = (await db.doc(`compras/${r.id}`).get()).data();
ok(/^20\d{6}-02$/.test(k.numero) && k.formato === '' && k.banco === '', `cambiar el proveedor cambia el papel y el número: ${k.numero}`);
const errores = s.errores.filter(e => !/favicon|400/.test(String(e)));
ok(!errores.length, `sin errores en consola ${errores.slice(0, 3).join(' | ')}`);
await s.cerrar();
console.log(fallos ? `\n${fallos} FALLAS` : '\nTodo bien');
process.exit(fallos ? 1 : 0);

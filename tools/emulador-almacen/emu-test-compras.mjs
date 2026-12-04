// Compras (órdenes de compra a proveedores) de punta a punta en el app real
// contra el emulador (2026-12-04). Las reglas son las de Zuleika (correo del
// 2026-12-03); la orden grande es su muestra de EPCOM.
//
//   1) Sin decir quién aprueba no se envía nada; lo fija administración.
//   2) Zuleika registra el proveedor y prepara la orden: nace con las
//      condiciones del proveedor, suma sola y se va a aprobación.
//   3) Quién aprueba: la grande, Alberto; la local chica que preparó
//      contabilidad, Zuleika; la chica que preparó Zuleika sube a Alberto.
//      Contabilidad no prepara una de fuera.
//   4) Alberto aprueba desde el teléfono. Zuleika la imprime (en inglés, con
//      lo aprobado sellado) y anota "Enviada al proveedor".
//   5) Bodega la ve SIN precios, imprime la hoja para contar, anota una
//      recepción parcial con una diferencia y después el resto.
//   6) Contabilidad pide el pago: un abono, y después el saldo. La solicitud
//      nace en Solicitudes de pago; al pagarse baja el saldo de la orden.
//   7) Lo que te toca: el contador del menú y la tarjeta del inicio.
//
// Uso: `npm run build` y luego
//   firebase emulators:exec --only auth,firestore,hosting --project cecomunica-service-orders \
//     "node tools/emulador-almacen/emu-test-compras.mjs"
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { abrir as abrirSesion, USUARIOS, FS_HOST, AUTH_HOST, PASS } from './emu-lib.mjs';

async function abrir(opts) {
  const s = await abrirSesion(opts);
  const uid = Object.keys(GENTE).find(k => GENTE[k].email === opts.email);
  await s.page.exposeFunction('__callable', async (nombre, data) => {
    if (!CALLABLES[nombre]) throw new Error(`callable sin simular: ${nombre}`);
    try { return { ok: await CALLABLES[nombre].run({ data, auth: { uid, token: {} } }) }; }
    catch (e) { return { error: e.message || String(e) }; }
  });
  await s.page.evaluateOnNewDocument(() => {
    const fake = () => ({ ref: (p) => ({
      put: async () => ({}),
      getDownloadURL: async () => 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7#' + encodeURIComponent(p),
    }) });
    const fns = () => ({ httpsCallable: (nombre) => async (data) => {
      const r = await window.__callable(nombre, data);
      if (r.error) throw new Error(r.error);
      return { data: r.ok };
    } });
    let fb;
    Object.defineProperty(window, 'firebase', { configurable: true, get: () => fb, set: (v) => {
      fb = v;
      try { Object.defineProperty(v, 'storage', { configurable: true, writable: true, value: fake }); } catch (e) { v.storage = fake; }
      try { Object.defineProperty(v, 'functions', { configurable: true, writable: true, value: fns }); } catch (e) { v.functions = fns; }
    } });
    window.XLSX = {
      utils: {
        aoa_to_sheet: (filas) => ({ filas }),
        json_to_sheet: (objs) => ({ filas: objs }),
        book_new: () => ({ hojas: [] }),
        book_append_sheet: (wb, ws, nombre) => wb.hojas.push({ nombre, ws }),
      },
      writeFile: (wb, archivo) => { window.__excel = { archivo, hojas: wb.hojas.map(h => ({ nombre: h.nombre, filas: h.ws.filas })) }; },
    };
    // Las hojas impresas se guardan todas (una recepción puede abrir dos).
    window.__hojas = [];
    const abrirDeVerdad = window.open.bind(window);
    window.open = (url, ...resto) => (url ? abrirDeVerdad(url, ...resto)
      : { document: { write: (h) => { window.__hojas.push(h); }, close: () => {} } });
  });
  return s;
}

const require = createRequire('C:/Projects/cecomunica-service-orders/functions/');
process.env.FIRESTORE_EMULATOR_HOST = FS_HOST;
process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
const admin = require('firebase-admin');
admin.initializeApp({ projectId: 'cecomunica-service-orders' });
const db = admin.firestore();
const CALLABLES = { compras: require('./src/callable/compras'), solicitudesPago: require('./src/callable/solicitudesPago') };
const C = require('./src/domain/compras');

let fallos = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FALLA ') + m); if (!c) fallos++; };

// ── Siembra ────────────────────────────────────────────────────────────────
const GENTE = {
  alberto: { email: USUARIOS.admin, rol: 'administrador', nombre: 'Alberto Yohros' },
  zuleika: { email: USUARIOS.gerencia, rol: 'administrador', nombre: 'Zuleika Diaz' },
  cheila: { email: USUARIOS.contabilidad, rol: 'contabilidad', nombre: 'Cheila Sánchez' },
  jose: { email: USUARIOS.inventario, rol: 'inventario', nombre: 'José Solís' },
  marcos: { email: USUARIOS.tecnico, rol: 'tecnico', nombre: 'Marcos Perez' },
};
for (const [uid, u] of Object.entries(GENTE)) {
  await admin.auth().deleteUser(uid).catch(() => {});
  await admin.auth().getUserByEmail(u.email).then(x => admin.auth().deleteUser(x.uid)).catch(() => {});
  await admin.auth().createUser({ uid, email: u.email, password: PASS, displayName: u.nombre });
  await db.doc(`usuarios/${uid}`).set({ ...u, activo: true });
}
// Otros usuarios de bodega que traiga la siembra no deben recibir el correo.
for (const d of (await db.collection('usuarios').where('rol', '==', 'inventario').get()).docs) if (d.id !== 'jose') await d.ref.delete();
for (const col of ['compras', 'compras_recepcion', 'proveedores', 'solicitudes_pago', 'mail_queue']) {
  const s = await db.collection(col).get();
  await Promise.all(s.docs.map(d => d.ref.delete()));
}
for (const d of (await db.collection('contadores').get()).docs) if (/^compras_|^solicitudes_pago/.test(d.id)) await d.ref.delete();
await db.doc('empresa/compras').delete().catch(() => {});
await db.doc('empresa/config').set({ email_bodega: '' }, { merge: true });
await db.doc('empresa/solicitudes_pago').set({ revisor_uid: 'zuleika', aprobador_uid: 'alberto' });

const FOTO = path.join(os.tmpdir(), 'compras-cotizacion-prueba.png');
fs.writeFileSync(FOTO, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFElEQVR4nGP8z4AdMOEQHyESDAwAWFABDxmZsDIAAAAASUVORK5CYII=', 'base64'));

const HOY = C.fechaPanama(Date.now());
const N = (k) => C.numero(HOY, k);
const correos = async () => (await db.collection('mail_queue').get()).docs.map(d => d.data())
  .sort((a, b) => (a.meta?.created_at?.toMillis?.() || 0) - (b.meta?.created_at?.toMillis?.() || 0));
const ultimoCorreo = async () => { const m = await correos(); return m[m.length - 1] || {}; };
const ocs = async () => (await db.collection('compras').get()).docs.map(d => ({ id: d.id, ...d.data() }));
const oc = async (numero) => (await ocs()).find(o => o.numero === numero);
const espejo = async (id) => (await db.doc(`compras_recepcion/${id}`).get()).data();
const sps = async () => (await db.collection('solicitudes_pago').get()).docs.map(d => ({ id: d.id, ...d.data() }))
  .sort((a, b) => String(a.numero).localeCompare(String(b.numero)));
const llamar = (uid, fn, data) => CALLABLES[fn].run({ data, auth: { uid, token: {} } }).then(r => r, e => `ERR ${e.code || ''} ${e.message}`);
// La cadena completa de una solicitud de pago, hasta pagarla.
async function pagarSP(id, referencia) {
  for (const [uid, data] of [['cheila', { accion: 'enviar', ids: [id] }], ['zuleika', { accion: 'revisar', ids: [id] }], ['alberto', { accion: 'aprobar', ids: [id] }],
    ['cheila', { accion: 'vobo', ids: [id] }], ['cheila', { accion: 'pagar', id, fecha: HOY, referencia }]]) {
    const r = await llamar(uid, 'solicitudesPago', data);
    if (typeof r === 'string') return r;
  }
  return 'ok';
}

// ── Ayudas de pantalla ────────────────────────────────────────────────────
const hoja = '.modal-backdrop.open';
const escribir = async (s, sel, txt) => { await s.page.click(sel, { clickCount: 3 }); await s.page.keyboard.type(String(txt)); };
const poner = (s, sel, v) => s.page.$eval(sel, (e, x) => { e.value = x; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, String(v));
const accion = async (s, a) => { await s.page.click(`${hoja} [data-sheet-action="${a}"]`); await s.quieto(1100, 15000); };
const ultimoToast = async (s) => { const t = await s.toasts(); return t.length ? t[t.length - 1].msg : ''; };
const confirmar = async (s) => { await s.page.waitForSelector('.overlay [data-action="confirm"]', { timeout: 5000 }); await s.page.click('.overlay [data-action="confirm"]'); await s.quieto(1300, 15000); };
const panel = '#ocDetalle';
const abrirPanel = async (s, id) => {
  await s.page.$eval(`[data-oc-abrir="${id}"]`, b => b.click());
  await s.page.waitForFunction((k) => document.querySelector('#ocDetalle [data-oc-det]')?.dataset.ocDet === k, { timeout: 5000 }, id);
  await s.quieto(300);
};
const botonesPanel = (s) => s.page.$$eval('#ocDetalle [data-oc-accion]', bs => bs.map(b => b.dataset.ocAccion));
const enPanel = async (s, a) => { await s.page.$eval(`#ocDetalle [data-oc-accion="${a}"]`, b => b.click()); await s.quieto(500); };
const botones = (s) => s.page.$$eval(`${hoja} [data-sheet-action]`, bs => bs.map(b => b.dataset.sheetAction).filter(a => a !== '__cerrar'));
const filtrar = async (s, f) => { await s.page.click(`#ocFiltros [data-f="${f}"]`); await s.quieto(400); };
const insignia = (s, m) => s.page.$$eval(`[data-rail-badge="${m}"]`, els => els.map(e => (e.style.display === 'none' ? '' : e.textContent))[0] || '');
const tarjetaInicio = async (s, id) => {
  await s.page.waitForFunction((k) => { const t = document.querySelector(`[data-signal="${k}"]`); return t && !t.classList.contains('is-loading'); }, { timeout: 12000 }, id).catch(() => {});
  return s.page.$eval(`[data-signal-val="${id}"]`, e => e.textContent.trim()).catch(() => 'no está');
};
const hojas = (s) => s.page.evaluate(() => { const h = window.__hojas || []; window.__hojas = []; return h; });
const plano = (h) => String(h || '').replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
const capturaHoja = async (s, html, nombre) => {
  const v = await s.page.browser().newPage();
  await v.setViewport({ width: 900, height: 1150 });
  await v.setContent(html, { waitUntil: 'load' });
  await v.screenshot({ path: `C:/Projects/cecomunica-service-orders/docs/auditoria-modulos/capturas/compras/${nombre}.png`, fullPage: true });
  await v.close();
};

// ═══ 1) Quién aprueba ══════════════════════════════════════════════════════
console.log('\n1) Sin decir quién aprueba no se envía nada');
const zul = await abrir({ email: GENTE.zuleika.email, carpeta: 'compras' });
let i = await zul.ir('/compras/index.html', { esperar: 1800 });
ok(i.url.startsWith('/compras/index.html'), `administración entra a Compras (${i.url})`);
ok((await zul.page.$$eval('.topbar-title .beta-chip', cs => cs.map(c => c.textContent).join('|'))) === 'Beta', 'el título lleva el chip Beta');
ok(/Falta decir quién aprueba/.test(await zul.texto('#ocAviso')), 'la pantalla avisa que falta decir quién aprueba');
ok(/Nada espera por ti/.test(await zul.texto('#ocLista')), 'lista vacía');
ok(new Set(await zul.page.$$eval('#ocFiltros > *', els => els.map(e => e.offsetTop))).size === 1, 'los filtros caben en una fila');

const alb = await abrir({ email: GENTE.alberto.email, carpeta: 'compras' });
await alb.ir('/compras/index.html', { esperar: 1800 });
await alb.page.click('#ocAviso [data-oc-config]');
await alb.page.waitForSelector(`${hoja} #cfMayor`, { timeout: 5000 });
await accion(alb, 'ok');
ok(/quién aprueba cualquier monto/.test(await ultimoToast(alb)), `sin elegir no guarda: "${await ultimoToast(alb)}"`);
await alb.page.select('#cfMayor', 'alberto');
await alb.page.select('#cfMenor', 'zuleika');
await alb.captura('00-quien-aprueba');
await accion(alb, 'ok');
const cfgDoc = (await db.doc('empresa/compras').get()).data() || {};
ok(cfgDoc.aprobador_uid === 'alberto' && cfgDoc.aprobador_menor_uid === 'zuleika' && cfgDoc.tope_menor === 500 && cfgDoc.menor_aprueba_propias === false,
  `queda: cualquier monto Alberto; hasta $500 Zuleika; las suyas no: ${JSON.stringify(cfgDoc.aprobador_uid + '/' + cfgDoc.aprobador_menor_uid + '/' + cfgDoc.tope_menor)}`);
ok(await alb.page.$eval('#ocAviso', e => e.hidden), 'y el aviso desaparece');

// ═══ 2) El proveedor y la orden ════════════════════════════════════════════
console.log('\n2) Zuleika registra el proveedor y prepara la orden de EPCOM');
await zul.ir('/compras/index.html', { esperar: 1500 });
await zul.page.click('#ocNueva');
await confirmar(zul); // "Primero, el proveedor"
await zul.page.waitForSelector(`${hoja} #pvNombre`, { timeout: 5000 });
await accion(zul, 'ok');
ok(/nombre del proveedor/.test(await ultimoToast(zul)), `el proveedor vacío no se guarda: "${await ultimoToast(zul)}"`);
await escribir(zul, '#pvNombre', 'EL PASO COMMUNICATION SYSTEMS');
await poner(zul, '#pvDireccion', '8301 NW 27TH ST #1\nMIAMI (DORAL), FL 33122 USA');
await escribir(zul, '#pvAtencion', 'YULEIDYS TORRES');
await escribir(zul, '#pvCuenta', '10403979');
await escribir(zul, '#pvPago', 'W/T');
await escribir(zul, '#pvPrecios', 'FOB MIAMI');
await escribir(zul, '#pvFlete', 'INCLUDED');
await poner(zul, '#pvEnviarA', 'AMAD LOGISTICS LLC // MULTITEK INTERNACIONAL\n8274 N.W. 14TH Street\nDoral, FL 33126');
await zul.page.click(`${hoja} #pvParciales`);
await zul.captura('01-proveedor');
await accion(zul, 'ok');
const provs = (await db.collection('proveedores').get()).docs.map(d => ({ id: d.id, ...d.data() }));
ok(provs.length === 1 && provs[0].nombre === 'EL PASO COMMUNICATION SYSTEMS' && provs[0].tipo === 'internacional' && provs[0].pago === 'W/T' && provs[0].parciales === true
  && provs[0].activo === true && provs[0].updated_by === 'zuleika', `el proveedor queda en el maestro con sus condiciones: ${JSON.stringify(provs[0] && { p: provs[0].pago, c: provs[0].cuenta })}`);

await zul.page.waitForSelector(`${hoja} #ocProv`, { timeout: 5000 });
await accion(zul, 'ok');
ok(/Elige el proveedor/.test(await ultimoToast(zul)), `la orden vacía no se guarda: "${await ultimoToast(zul)}"`);
await zul.page.select('#ocProv', provs[0].id);
await zul.quieto(300);
ok(await zul.page.$eval('#ocPago', e => e.value) === 'W/T' && await zul.page.$eval('#ocPrecios', e => e.value) === 'FOB MIAMI' && await zul.page.$eval('#ocParciales', e => e.checked)
  && /AMAD LOGISTICS/.test(await zul.page.$eval('#ocEnviarA', e => e.value)) && /CONSULAR INVOICE NOT REQUIRED/.test(await zul.page.$eval('#ocInst', e => e.value)),
  'al elegir el proveedor la orden nace con su pago, sus precios, a dónde se envía y las instrucciones de importación');
await escribir(zul, '#ocCot', '102-19121/26');
const LINEAS = [['equipo', 'NX3400K3S', 'UHF 800/900 MHz, 260 Channels, Digital, 3 Watts', 100, '665'],
  ['pieza', 'KNB-57LAM', 'Li-Ion Battery 2,000 mAh', 100, '73.90'], ['pieza', 'KSC-251S-K', 'Fast Charger with AC Adapter', 100, '40']];
for (let k = 0; k < LINEAS.length; k++) {
  if (k) await zul.page.click('#ocLinMas');
  const fila = (await zul.page.$$(`${hoja} #ocLineas .oc-lin`)).pop();
  const [tipo, parte, desc, cant, precio] = LINEAS[k];
  await (await fila.$('[data-lin="tipo"]')).select(tipo);
  await (await fila.$('[data-lin="parte"]')).type(parte);
  await (await fila.$('[data-lin="descripcion"]')).type(desc);
  await (await fila.$('[data-lin="cantidad"]')).type(String(cant));
  await (await fila.$('[data-lin="precio"]')).type(precio);
}
await zul.page.click('#ocCargoMas');
await (await zul.page.$(`${hoja} .oc-cargo [data-cargo="concepto"]`)).type('Delivery charges');
await (await zul.page.$(`${hoja} .oc-cargo [data-cargo="monto"]`)).type('39.99');
await (await zul.page.$(`${hoja} #ocAdjFile`)).uploadFile(FOTO);
await zul.page.waitForFunction(() => document.querySelectorAll('#ocAdj .cm-foto-chip:not(.is-subiendo)').length >= 1, { timeout: 8000 });
const tot = (await zul.texto('#ocTotales')).replace(/\s+/g, ' ');
ok(/Subtotal \$77,890\.00/.test(tot) && /Cargos \$39\.99/.test(tot) && /Total US\$ \$77,929\.99/.test(tot), `suma sola, como la orden de muestra: ${tot}`);
ok((await zul.page.$$eval('#ocLineas [data-lin-total]', es => es.map(e => e.textContent).join('|'))) === '$66,500.00|$7,390.00|$4,000.00', 'cada renglón con su total');
await zul.captura('02-orden-formulario');
await accion(zul, 'enviar');
let epcom = await oc(N(1));
ok(!!epcom && epcom.estado === 'aprobacion' && epcom.total === 77929.99 && epcom.lineas.length === 3 && epcom.lineas[0].tipo === 'equipo' && epcom.proveedor.cuenta === '10403979'
  && epcom.pago === 'W/T' && epcom.adjuntos.length === 1 && epcom.adjuntos[0].path.startsWith('compras_adjuntos/zuleika/') && epcom.preparado.por_uid === 'zuleika' && epcom.saldada === false,
  `la orden ${N(1)} (fecha y consecutivo del día) queda en aprobación con todo: ${JSON.stringify(epcom && { e: epcom.estado, t: epcom.total, l: epcom.lineas.length })}`);
ok(new RegExp(`Orden ${N(1)} enviada a aprobación`).test(await ultimoToast(zul)), `"${await ultimoToast(zul)}"`);
let mq = await ultimoCorreo();
ok((await correos()).length === 1 && mq.to === GENTE.alberto.email && mq.subject === `Por aprobar · OC ${N(1)}: EL PASO COMMUNICATION SYSTEMS $77,929.99` && mq.ctaUrl.endsWith(`/compras/index.html?o=${epcom.id}`),
  `pasa de $500: el correo le llega a quien aprueba cualquier monto: ${mq.to} · ${mq.subject}`);
await zul.quieto(600);
ok(/Espera la aprobación de Alberto Yohros/.test(await zul.texto('#ocLista')) && (await botonesPanel(zul)).join() === 'previa,adjuntar', `ya enviada, Zuleika solo la puede ver o adjuntarle algo: ${await botonesPanel(zul)}`);
ok(typeof (await llamar('zuleika', 'compras', { accion: 'aprobar', ids: [epcom.id] })) === 'string', 'y el servidor no la deja aprobarla (pasa de su tope)');

// ═══ 3) Quién aprueba qué ══════════════════════════════════════════════════
console.log('\n3) La local chica de contabilidad va a Zuleika; la chica de Zuleika sube a Alberto');
const r0 = await llamar('cheila', 'compras', { accion: 'guardar', datos: { tipo: 'internacional', moneda: 'USD', proveedor: { nombre: 'EL PASO COMMUNICATION SYSTEMS' }, lineas: [{ parte: 'X', cantidad: 1, precio: 10 }] } });
ok(typeof r0 === 'string' && /administración/.test(r0), `contabilidad no prepara una orden a un proveedor de fuera: ${r0}`);
const che = await abrir({ email: GENTE.cheila.email, carpeta: 'compras' });
await che.ir('/compras/index.html', { esperar: 1800 });
ok(await che.page.$eval('#ocConfig', e => e.hidden), 'contabilidad no ve "Quién aprueba"');
await che.page.click('#ocNueva');
await che.page.waitForSelector(`${hoja} #ocProv`, { timeout: 5000 });
ok(await che.page.$eval(`${hoja} [data-oc-tipo="internacional"]`, b => b.disabled) && (await che.page.$$eval('#ocProv option', os => os.map(o => o.textContent).join('|'))) === 'Elige…|＋ Nuevo proveedor…',
  'en su formulario "Internacional" está apagado y no le salen los proveedores de fuera');
await che.page.select('#ocProv', '__nuevo');
await che.page.waitForSelector(`${hoja} #pvNombre`, { timeout: 5000 });
await escribir(che, '#pvNombre', 'MULTITEK INTERNACIONAL, S.A.');
await che.page.click(`${hoja} [data-pv-tipo="local"]`);
ok(await che.page.$eval('#pvItbms', e => e.value) === '7', 'un proveedor local nace con ITBMS 7%');
// Hay dos hojas abiertas (la orden y, encima, el proveedor): Guardar es el de la de arriba.
await che.page.evaluate(() => [...document.querySelectorAll('.modal-backdrop.open')].pop().querySelector('[data-sheet-action="ok"]').click());
await che.page.waitForFunction(() => document.querySelector('#ocProv')?.selectedOptions[0]?.textContent === 'MULTITEK INTERNACIONAL, S.A.', { timeout: 8000 });
await che.quieto(500);
ok(await che.page.$eval('#ocItbms', e => e.value) === '7' && await che.page.$eval(`${hoja} [data-oc-tipo="local"]`, b => b.classList.contains('is-on')) && /ENCHUFE AMERICANO/.test(await che.page.$eval('#ocInst', e => e.value)),
  'el proveedor recién creado queda elegido: compra local, ITBMS 7% e instrucciones en español');
await escribir(che, '#ocCot', 'MPCOTY0681265');
{
  const fila = (await che.page.$$(`${hoja} #ocLineas .oc-lin`)).pop();
  await (await fila.$('[data-lin="tipo"]')).select('otro');
  await (await fila.$('[data-lin="parte"]')).type('5400103180001');
  await (await fila.$('[data-lin="descripcion"]')).type('XEROX PAPEL BOND 8 1/2 X 11');
  await (await fila.$('[data-lin="cantidad"]')).type('15');
  await (await fila.$('[data-lin="precio"]')).type('4.97');
}
ok(/ITBMS \$5\.22/.test((await che.texto('#ocTotales')).replace(/\s+/g, ' ')) && /Total US\$ \$79\.77/.test((await che.texto('#ocTotales')).replace(/\s+/g, ' ')), 'la local suma con su ITBMS: $74.55 + $5.22 = $79.77');
await accion(che, 'enviar');
let multitek = await oc(N(2));
mq = await ultimoCorreo();
ok(!!multitek && multitek.estado === 'aprobacion' && multitek.tipo === 'local' && multitek.total === 79.77 && mq.to === GENTE.zuleika.email && /^Por aprobar · OC /.test(mq.subject),
  `la local de $79.77 que preparó contabilidad le llega a Zuleika (hasta $500): ${mq.to}`);

const sepura = await llamar('zuleika', 'compras', { accion: 'guardar', datos: { tipo: 'internacional', moneda: 'EUR', proveedor: { nombre: 'Sepura Limited' }, pago: '30 DAY',
  lineas: [{ tipo: 'otro', parte: 'N/A', descripcion: 'Shipment to Panama via DHL', cantidad: 1, precio: 25 }] } });
await llamar('zuleika', 'compras', { accion: 'enviar', ids: [sepura.id] });
mq = await ultimoCorreo();
ok(sepura.numero === N(3) && mq.to === GENTE.alberto.email && mq.subject === `Por aprobar · OC ${N(3)}: Sepura Limited €25.00`,
  `la de €25 que preparó Zuleika no la aprueba ella misma: sube a Alberto (${mq.to} · ${mq.subject})`);

await zul.ir('/compras/index.html', { esperar: 1800 });
ok(await insignia(zul, 'compras') === '1', `a Zuleika le toca una (la de contabilidad): contador del menú "${await insignia(zul, 'compras')}"`);
ok((await zul.page.$$('#ocLista .sp-card')).length === 1 && /MULTITEK/.test(await zul.texto('#ocLista')), '"Me tocan" le muestra esa y no las que esperan a Alberto');
await abrirPanel(zul, multitek.id);
ok((await botonesPanel(zul)).join() === 'devolver,previa,adjuntar,aprobar', `la puede aprobar o devolver: ${await botonesPanel(zul)}`);
await zul.captura('03-por-aprobar-escritorio');
await enPanel(zul, 'aprobar');
await confirmar(zul);
multitek = await oc(N(2));
mq = await ultimoCorreo();
ok(multitek.estado === 'aprobada' && multitek.aprobacion.por_uid === 'zuleika' && mq.to === GENTE.cheila.email && /^Aprobada · OC /.test(mq.subject), `Zuleika la aprueba y le avisa a quien la preparó: ${mq.to} · ${mq.subject}`);

// ═══ 4) Alberto aprueba; se imprime y se envía ═════════════════════════════
console.log('\n4) Alberto aprueba desde el teléfono; Zuleika imprime y la manda');
const albT = await abrir({ email: GENTE.alberto.email, viewport: 'telefono', carpeta: 'compras' });
await albT.ir('/index.html', { esperar: 2500 });
ok(await tarjetaInicio(albT, 'CMP') === '2', `el inicio le dice a Alberto que le tocan 2 compras: "${await tarjetaInicio(albT, 'CMP')}"`);
await albT.ir(`/compras/index.html?o=${epcom.id}`, { esperar: 2200 });
await albT.page.waitForSelector(`${hoja} [data-oc-det]`, { timeout: 6000 });
ok(/\$77,929\.99/.test(await albT.texto(hoja)) && /NX3400K3S/.test(await albT.texto(hoja)) && (await botones(albT)).join() === 'devolver,previa,adjuntar,aprobar',
  `el enlace del correo abre la orden con sus renglones y sus botones: ${await botones(albT)}`);
ok((await albT.geometria()).scrollHorizontal === false, 'en el teléfono no hay que deslizar de lado');
await albT.captura('04-telefono-aprobar');
await albT.page.click(`${hoja} [data-sheet-action="previa"]`); await albT.quieto(300);
let h = (await hojas(albT))[0];
ok(/DRAFT · NOT APPROVED/.test(plano(h)) && /ORDEN DE COMPRA INTERNACIONAL/.test(plano(h)), 'la vista previa sale cruzada como borrador sin aprobar');
await accion(albT, 'aprobar');
await confirmar(albT);
epcom = await oc(N(1));
mq = await ultimoCorreo();
ok(epcom.estado === 'aprobada' && epcom.aprobacion.por_uid === 'alberto' && mq.to === GENTE.zuleika.email && mq.subject === `Aprobada · OC ${N(1)}: EL PASO COMMUNICATION SYSTEMS $77,929.99`,
  `aprobada; el correo le avisa a Zuleika que ya la puede mandar: ${mq.subject}`);
const dev = await llamar('alberto', 'compras', { accion: 'devolver', ids: [sepura.id], motivo: 'Súmala a la próxima orden de Sepura' });
const sepuraDoc = await oc(N(3));
mq = await ultimoCorreo();
ok(typeof dev !== 'string' && sepuraDoc.estado === 'borrador' && sepuraDoc.devolucion.motivo === 'Súmala a la próxima orden de Sepura' && /^Devuelta · OC /.test(mq.subject) && mq.to === GENTE.zuleika.email,
  'una devuelta vuelve a borrador con su motivo, y le llega a quien la preparó');

await zul.ir('/compras/index.html', { esperar: 1800 });
ok(/Devuelta por Alberto Yohros/.test(await zul.texto('#ocLista')), 'Zuleika ve la devuelta, con quién la devolvió');
await filtrar(zul, 'aprobada');
await abrirPanel(zul, epcom.id);
ok((await botonesPanel(zul)).join() === 'imprimir,anular,adjuntar,enviada' && /Imprímela/.test(await zul.texto(panel)), `aprobada: imprimir, adjuntar y "Enviada al proveedor": ${await botonesPanel(zul)}`);
await enPanel(zul, 'imprimir');
h = (await hojas(zul))[0];
const hp = plano(h);
ok(/ORDEN DE COMPRA INTERNACIONAL/.test(hp) && new RegExp(`P\\.O\\. NUMBER ${N(1)}`).test(hp) && /ORDERED FROM EL PASO COMMUNICATION SYSTEMS/.test(hp) && /ACCOUNT: 10403979/.test(hp)
  && /SHIP TO AMAD LOGISTICS/.test(hp) && /PAYMENT W\/T/.test(hp) && /PRICES FOB MIAMI/.test(hp) && /PARTIAL SHIPMENTS ALLOWED/.test(hp) && /QUOTATION 102-19121\/26/.test(hp),
  'la orden impresa va en inglés con el formato de hoy: ordered from, ship to, payment, prices, partial shipments, quotation');
ok(/NX3400K3S/.test(hp) && /66,500\.00/.test(hp) && /DELIVERY CHARGES \$39\.99/.test(hp) && /TOTAL US\$ \$77,929\.99/.test(hp) && /CONSULAR INVOICE NOT REQUIRED/.test(hp), 'con sus renglones, el cargo de envío, el total y las instrucciones');
ok(/Approved by: Alberto Yohros ✓ Approved in the system/.test(hp) && /Requested by: Zuleika Diaz/.test(hp) && !/DRAFT/.test(hp), 'lo aprobado sale sellado con nombre y fecha, y ya no dice borrador');
await capturaHoja(zul, h, '05-orden-impresa-internacional');
await enPanel(zul, 'enviada');
await zul.page.waitForSelector(`${hoja} #ocEnvNum`, { timeout: 5000 });
await escribir(zul, '#ocEnvNum', 'SO-5521');
await poner(zul, '#ocEnvFecha', '2026-12-28');
await accion(zul, 'ok');
epcom = await oc(N(1));
let esp = await espejo(epcom.id);
mq = await ultimoCorreo();
ok(epcom.estado === 'enviada' && epcom.numero_proveedor === 'SO-5521' && epcom.entrega_estimada === '2026-12-28' && epcom.enviada.por_uid === 'zuleika', 'queda "enviada", con el número del proveedor y la fecha en que se espera');
ok(!!esp && esp.estado === 'enviada' && esp.lineas.length === 3 && esp.lineas[0].cantidad === 100 && !/precio|total|665|77929/.test(JSON.stringify(esp)), 'nace el espejo de bodega: renglones y cantidades, sin un solo precio');
ok(mq.to === GENTE.jose.email && mq.subject === `Viene mercancía · OC ${N(1)}: EL PASO COMMUNICATION SYSTEMS` && !/\$/.test(mq.text) && mq.ctaUrl.endsWith('/compras/recibir.html'),
  `a bodega le llega el aviso, sin montos: ${mq.to} · ${mq.subject}`);

// La local: sale en español.
await che.ir('/compras/index.html', { esperar: 1800 });
await filtrar(che, 'aprobada');
await abrirPanel(che, multitek.id);
await enPanel(che, 'imprimir');
h = (await hojas(che))[0];
ok(/ORDEN DE COMPRA/.test(plano(h)) && !/INTERNACIONAL S\.A\. ORDEN DE COMPRA INTERNACIONAL/.test(plano(h)) && /PROVEEDOR MULTITEK INTERNACIONAL, S\.A\./.test(plano(h)) && /ITBMS 7% \$5\.22/.test(plano(h))
  && /TOTAL US\$ \$79\.77/.test(plano(h)) && /Aprobado por: Zuleika Diaz ✓ Aprobado en el sistema/.test(plano(h)), 'la orden local sale en español, con su ITBMS y quién la aprobó');
await capturaHoja(che, h, '06-orden-impresa-local');

// ═══ 5) Bodega recibe, sin precios ═════════════════════════════════════════
console.log('\n5) Bodega la ve sin precios y anota lo que llega');
const jos = await abrir({ email: GENTE.jose.email, carpeta: 'compras' });
i = await jos.ir('/compras/index.html', { esperar: 2200 });
ok(!i.url.startsWith('/compras/index.html'), `bodega no entra a la pantalla con precios (${i.url})`);
i = await jos.ir('/compras/recibir.html', { esperar: 2000 });
const txtBodega = await jos.texto('body');
ok(i.url.startsWith('/compras/recibir.html') && /EL PASO COMMUNICATION SYSTEMS/.test(txtBodega) && /NX3400K3S/.test(txtBodega) && /SO-5521/.test(txtBodega) && /se espera el 28\/12\/2026/.test(txtBodega),
  'en Almacén · Compras ve lo que viene: proveedor, renglones, su número y cuándo se espera');
ok(!/\$|665|77,929|73\.9/.test(txtBodega), 'sin un solo precio en la pantalla');
ok((await jos.page.$$eval('#wsTabs-mount a, #wsTabs-mount button', ts => ts.map(t => t.textContent.trim()).join('|'))).includes('Compras'), 'la pestaña Compras está en el espacio Almacén');
await jos.captura('07-bodega-por-recibir');
await jos.page.click('[data-ocb-accion="conteo"]'); await jos.quieto(300);
h = (await hojas(jos))[0];
ok(/HOJA DE CONTEO/.test(plano(h)) && /LLEGÓ HOY/.test(plano(h)) && /Recibido y contado por \(bodega\)/.test(plano(h)) && !/\$|665/.test(plano(h)), 'imprime la hoja para contar: pedido, ya recibido y la casilla en blanco, sin precios');
await capturaHoja(jos, h, '08-hoja-de-conteo');

await jos.page.click('[data-ocb-accion="recibir"]');
await jos.page.waitForSelector(`${hoja} #ocRecFecha`, { timeout: 5000 });
await accion(jos, 'ok');
ok(/al menos un renglón/.test(await ultimoToast(jos)), `sin anotar nada no registra: "${await ultimoToast(jos)}"`);
const cant = (k) => `${hoja} .oc-rec-f[data-rec="${k}"] [data-rec-cant]`;
await escribir(jos, cant(0), '160');
await accion(jos, 'ok');
ok(/llegaron más de los 100 que faltaban/.test(await ultimoToast(jos)), `no deja anotar más de lo que faltaba: "${await ultimoToast(jos)}"`);
await escribir(jos, cant(0), '60');
await escribir(jos, cant(1), '100');
await escribir(jos, '#ocRecFactura', 'INV-881');
await jos.page.click('#ocDifMas');
await jos.page.select(`${hoja} .oc-dif [data-dif="i"]`, '0');
await jos.page.select(`${hoja} .oc-dif [data-dif="tipo"]`, 'faltante');
await (await jos.page.$(`${hoja} .oc-dif [data-dif="cantidad"]`)).type('40');
await (await jos.page.$(`${hoja} .oc-dif [data-dif="detalle"]`)).type('La factura dice 100 y en las cajas vienen 60');
await (await jos.page.$(`${hoja} #ocRecFile`)).uploadFile(FOTO);
await jos.page.waitForFunction(() => document.querySelectorAll('#ocRecAdj .cm-foto-chip:not(.is-subiendo)').length >= 1, { timeout: 8000 });
await jos.captura('09-bodega-anotar');
await jos.page.click(`${hoja} [data-sheet-action="ok"]`);
await jos.page.waitForSelector('.overlay [data-action="confirm"]', { timeout: 15000 });
epcom = await oc(N(1));
esp = await espejo(epcom.id);
const r1 = epcom.recepciones[0];
ok(epcom.estado === 'parcial' && epcom.lineas.map(l => l.recibida || 0).join() === '60,100,0' && r1.numero === 'R1' && r1.factura === 'INV-881' && r1.por_uid === 'jose'
  && r1.diferencias.length === 1 && r1.diferencias[0].tipo === 'faltante' && r1.adjuntos[0].path.startsWith('compras_adjuntos/jose/'),
  `R1 anotada: 60 y 100, queda "recibida en parte" con su diferencia y su foto: ${epcom.lineas.map(l => l.recibida || 0)}`);
ok(esp.estado === 'parcial' && esp.lineas[0].recibida === 60 && esp.recepciones.length === 1 && !/precio|665/.test(JSON.stringify(esp)), 'el espejo de bodega se actualiza, todavía sin precios');
mq = await ultimoCorreo();
ok(mq.to === GENTE.zuleika.email && mq.cc === GENTE.cheila.email && mq.subject === `Recibida en parte · 1 diferencia · OC ${N(1)}: EL PASO COMMUNICATION SYSTEMS` && !/\$/.test(mq.text),
  `le avisa a quien la pidió y a contabilidad, con la diferencia: ${mq.subject}`);
await confirmar(jos); // imprimir la constancia (y el informe de diferencias)
const dos = await hojas(jos);
ok(dos.length === 2 && /CONSTANCIA DE RECEPCIÓN/.test(plano(dos[0])) && /RECEPCIÓN R1/.test(plano(dos[0])) && /INV-881/.test(plano(dos[0])) && /José Solís/.test(plano(dos[0])) && !/\$/.test(plano(dos[0])),
  'sale la constancia para firmar: lo que llegó, la factura y quién contó, sin precios');
ok(/INFORME DE DIFERENCIAS/.test(plano(dos[1])) && /Llegó de menos/.test(plano(dos[1])) && /La factura dice 100 y en las cajas vienen 60/.test(plano(dos[1])) && !/\$/.test(plano(dos[1])),
  'y el informe de diferencias para reclamarle al proveedor');
await capturaHoja(jos, dos[0], '10-constancia-recepcion');
await capturaHoja(jos, dos[1], '11-informe-diferencias');
ok(/Faltan 140/.test(await jos.texto('#ocbLista')), `la tarjeta dice cuánto falta: ${(await jos.texto('#ocbLista')).match(/Faltan \d+/)?.[0]}`);

await jos.page.click('[data-ocb-accion="recibir"]');
await jos.page.waitForSelector(`${hoja} #ocRecFecha`, { timeout: 5000 });
ok(await jos.page.$eval(cant(1), e => e.disabled), 'el renglón que ya llegó completo queda apagado');
await jos.page.click('#ocRecTodo');
ok(await jos.page.$eval(cant(0), e => e.value) === '40' && await jos.page.$eval(cant(2), e => e.value) === '100', '"Llegó todo lo que faltaba" llena lo pendiente');
await jos.page.click(`${hoja} [data-sheet-action="ok"]`);
await jos.page.waitForSelector('.overlay [data-action="confirm"]', { timeout: 15000 });
await jos.page.click('.overlay [data-action="cancel"]'); await jos.quieto(800);
epcom = await oc(N(1));
ok(epcom.estado === 'recibida' && epcom.recepciones.length === 2 && epcom.lineas.every(l => l.recibida === l.cantidad), 'con la segunda recepción queda recibida completa');
ok(/No hay compras en camino/.test(await jos.texto('#ocbLista')) && /Completa/.test(await jos.texto('#ocbHechas')), 'sale de "en camino" y pasa a lo último que llegó completo');
ok(typeof (await llamar('jose', 'compras', { accion: 'aprobar', ids: [multitek.id] })) === 'string' && typeof (await llamar('marcos', 'compras', { accion: 'recibir', id: epcom.id, recepcion: {} })) === 'string',
  'bodega no aprueba órdenes, y un técnico no recibe mercancía');

// ═══ 6) El pago: abono y saldo ═════════════════════════════════════════════
console.log('\n6) Contabilidad pide el pago: un abono y después el saldo');
await che.ir('/compras/index.html', { esperar: 1800 });
await filtrar(che, 'pagar');
ok((await che.page.$$('#ocLista .sp-card')).length === 1 && /Por pagar \$77,929\.99/.test(await che.texto('#ocLista')), '"Por pagar" muestra la orden con su saldo');
await abrirPanel(che, epcom.id);
ok(/Lo que ha llegado/i.test(await che.texto(panel)) && /R1/.test(await che.texto(panel)) && /1 diferencia/.test(await che.texto(panel)) && (await botonesPanel(che)).join() === 'imprimir,adjuntar,pagar',
  `la orden muestra lo recibido con su diferencia, y ofrece pedir el pago: ${await botonesPanel(che)}`);
await che.captura('12-orden-recibida-detalle');
await enPanel(che, 'pagar');
await che.page.waitForSelector(`${hoja} .oc-pago-f`, { timeout: 5000 });
ok(await che.page.$eval(`${hoja} [data-pago-monto]`, e => e.value) === '77929.99' && await che.page.$eval(`${hoja} [data-pago-med="transferencia"]`, b => b.classList.contains('is-on')),
  'propone el saldo completo, por transferencia (es un proveedor de fuera)');
await escribir(che, `${hoja} [data-pago-monto]`, '90000');
await accion(che, 'ok');
ok(/solo le quedan \$77,929\.99 por solicitar/.test(await ultimoToast(che)), `no deja pedir más que el saldo: "${await ultimoToast(che)}"`);
await escribir(che, `${hoja} [data-pago-monto]`, '30000');
await escribir(che, `${hoja} [data-pago-fac]`, 'INV-881');
await che.captura('13-solicitar-pago');
await accion(che, 'ok');
let sp1 = (await sps())[0];
epcom = await oc(N(1));
ok(!!sp1 && sp1.numero === 'SP-0001' && sp1.estado === 'borrador' && sp1.beneficiario === 'EL PASO COMMUNICATION SYSTEMS' && sp1.monto === 30000 && sp1.mediante === 'transferencia'
  && sp1.origen.tipo === 'compras' && sp1.origen.aplicacion[0].id === epcom.id && sp1.facturas[0].numero === 'INV-881' && /abono \(total de la orden \$77,929\.99\)/.test(sp1.facturas[0].descripcion)
  && sp1.adjuntos.length === 1 && sp1.consta.some(c => /Orden de compra .* aprobada/.test(c.que) && c.por === 'Alberto Yohros'),
  `nace SP-0001 en Solicitudes de pago: el abono de $30,000, la orden como factura, su cotización adjunta y quién aprobó la compra: ${JSON.stringify(sp1 && { m: sp1.monto, f: sp1.facturas[0]?.descripcion })}`);
ok(epcom.pagos.length === 1 && epcom.pagos[0].sp_numero === 'SP-0001' && epcom.pagos[0].estado === 'en_solicitud' && epcom.pagado === 0, 'la orden anota que $30,000 ya están en una solicitud');
await che.quieto(600);
ok(/\$30,000\.00 en solicitud de pago · saldo \$77,929\.99/.test(await che.texto('#ocLista')), 'y lo dice en la tarjeta');
const demas = await llamar('cheila', 'solicitudesPago', { accion: 'guardar', origen: { tipo: 'compras', aplicacion: [{ id: epcom.id, monto: 50000 }], mediante: 'transferencia' } });
ok(typeof demas === 'string' && /solo le quedan \$47,929\.99 por solicitar/.test(demas), `el servidor tampoco deja pedir dos veces lo mismo: ${demas}`);
const sinEnviar = await llamar('cheila', 'solicitudesPago', { accion: 'guardar', origen: { tipo: 'compras', aplicacion: [{ id: multitek.id, monto: 79.77 }], mediante: 'ach' } });
ok(typeof sinEnviar === 'string' && /todavía no se le ha enviado al proveedor/.test(sinEnviar), 'ni pedir el pago de una orden que todavía no se le mandó al proveedor');

// La solicitud en su pantalla.
await che.ir(`/pagos/index.html?s=${sp1.id}`, { esperar: 2200 });
ok(/Compras · OC /.test(await che.texto('#spDetalle')) && /abono \(total de la orden/.test(await che.texto('#spDetalle')) && /TRANSFERENCIA/.test(await che.texto('#spDetalle')),
  'en Solicitudes de pago se ve que viene de Compras, con la orden y el abono');
await che.captura('14-solicitud-de-pago-de-compras');
await che.page.$eval('#spDetalle [data-sp-accion="editar"]', b => b.click());
await che.page.waitForSelector(`${hoja} #spBenef`, { timeout: 5000 });
ok((await che.page.$$eval(`${hoja} [data-sp-med]`, bs => bs.map(b => b.textContent.trim()).join('|'))) === 'ACH|Cheque|Transferencia' && await che.page.$eval('#spMonto', e => e.disabled)
  && /Viene de Compras/.test(await che.texto(hoja)), 'al corregirla, el monto y el proveedor son los de la orden; y ya hay tres formas de pago');
ok(new Set(await che.page.$$eval(`${hoja} [data-sp-med]`, bs => bs.map(b => b.offsetTop))).size === 1, 'los tres botones caben en una fila');
await accion(che, 'cancelar');

ok(await pagarSP(sp1.id, 'TRF-000881') === 'ok', 'la solicitud recorre su cadena: revisión, aprobación, Vo.Bo. y pago');
epcom = await oc(N(1));
ok(epcom.pagado === 30000 && epcom.saldada === false && epcom.pagos[0].estado === 'pagado' && epcom.pagos[0].referencia === 'TRF-000881' && C.saldoDe(epcom) === 47929.99,
  `al pagarse, la orden baja su saldo a $47,929.99: pagado ${epcom.pagado}`);

// El saldo, y otra que se anula.
const anulable = await llamar('cheila', 'solicitudesPago', { accion: 'guardar', origen: { tipo: 'compras', aplicacion: [{ id: epcom.id, monto: 1000 }], mediante: 'transferencia' } });
await llamar('cheila', 'solicitudesPago', { accion: 'anular', id: anulable.id });
epcom = await oc(N(1));
ok(epcom.pagos.length === 1 && C.porSolicitarDe(epcom) === 47929.99, 'una solicitud anulada le devuelve ese monto a la orden');
await che.ir('/compras/index.html', { esperar: 1800 });
await filtrar(che, 'pagar');
ok(/Abonado \$30,000\.00 · saldo \$47,929\.99/.test(await che.texto('#ocLista')), 'la tarjeta: abonado $30,000, saldo $47,929.99');
await abrirPanel(che, epcom.id);
ok(/SP-0001/.test(await che.texto(panel)) && /Pagado/.test(await che.texto(panel)) && /TRF-000881/.test(await che.texto(panel)) && /Saldo\s+\$47,929\.99/.test(await che.texto(panel)), 'y en la orden, el pago con su referencia y el saldo');
await che.captura('15-orden-con-abono');
await enPanel(che, 'pagar');
await che.page.waitForSelector(`${hoja} .oc-pago-f`, { timeout: 5000 });
ok(await che.page.$eval(`${hoja} [data-pago-monto]`, e => e.value) === '47929.99', 'ahora propone el saldo');
await accion(che, 'ok');
const sp3 = (await sps()).find(s => s.estado === 'borrador' && s.origen?.tipo === 'compras');
ok(!!sp3 && sp3.monto === 47929.99 && /saldo \(total de la orden/.test(sp3.facturas[0].descripcion), `la segunda solicitud es por el saldo: ${sp3?.numero} ${sp3?.monto}`);
ok(await pagarSP(sp3.id, 'TRF-000920') === 'ok', 'se paga');
epcom = await oc(N(1));
ok(epcom.pagado === 77929.99 && epcom.saldada === true && C.saldoDe(epcom) === 0 && !C.acciones(epcom, { uid: 'cheila', rol: 'contabilidad' }, cfgDoc).includes('pagar'), 'la orden queda saldada y ya no ofrece pagar');
await che.ir('/compras/index.html', { esperar: 1800 });
await filtrar(che, 'hechas');
ok(/EL PASO COMMUNICATION SYSTEMS/.test(await che.texto('#ocLista')) && /Pagada/.test(await che.texto('#ocLista')), 'y pasa a Terminadas: recibida y pagada');

// Excel.
await che.page.$eval('#ocExcel', b => b.click()); await che.quieto(1500, 15000);
const xl = await che.page.evaluate(() => window.__excel);
const filaE = xl?.hojas?.[0]?.filas?.find(f => f.Proveedor === 'EL PASO COMMUNICATION SYSTEMS');
ok(!!xl && xl.hojas.map(x => x.nombre).join('|') === 'Órdenes de compra|Renglones' && filaE?.Total === 77929.99 && filaE?.Pagado === 77929.99 && filaE?.Saldo === 0
  && xl.hojas[1].filas.some(f => f['N.º de parte'] === 'NX3400K3S' && f.Pedido === 100 && f.Recibido === 100 && f['Precio unitario'] === 665),
  `el Excel trae las órdenes con lo pagado y el saldo, y los renglones con lo pedido, lo recibido y el precio: ${xl?.hojas?.map(x => `${x.nombre} (${x.filas.length})`).join(', ')}`);

// ═══ 7) Lo demás ═══════════════════════════════════════════════════════════
console.log('\n7) Nadie más entra');
const mar = await abrir({ email: GENTE.marcos.email, carpeta: 'compras' });
i = await mar.ir('/compras/index.html', { esperar: 2200 });
ok(!i.url.startsWith('/compras/index.html'), `un técnico no entra a Compras (${i.url})`);
await zul.ir('/index.html', { esperar: 2500 });
const chips = await zul.page.$$eval('#gridModulos .mcard', cs => cs.filter(c => c.querySelector('.beta-chip')).map(c => c.dataset.mod).join('|'));
ok(chips === 'caja|pagos|compras', `en el inicio Compras sale como módulo nuevo, con su chip Beta (${chips})`);
await zul.captura('16-inicio');

const errs = [zul, alb, albT, che, jos, mar].flatMap(s => s.errores).filter(e => !/favicon/.test(e));
ok(errs.length === 0, `sin errores de consola${errs.length ? ': ' + errs.slice(0, 6).join(' ‖ ') : ''}`);

for (const s of [zul, alb, albT, che, jos, mar]) await s.cerrar();
console.log(fallos ? `\n${fallos} FALLAS` : '\nCOMPRAS: recorrido completo OK');
process.exit(fallos ? 1 : 0);

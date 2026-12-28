// Solicitudes de pago de punta a punta en el app real contra el emulador
// (2026-11-27). Lo que pidió Alberto: la revisión de Zuleika y su aprobación
// son pasos DENTRO del sistema, contabilidad envía EN LOTE (o una urgente), a
// quien le toca le llega UN correo, y el Vo.Bo. del director va en papel sobre
// la hoja que imprime el sistema con lo ya firmado.
//
//   1) Sin decir quién revisa y quién aprueba no se envía nada; lo fija
//      administración (dos personas distintas).
//   2) Cheila (contabilidad, escritorio) prepara tres solicitudes: con
//      facturas que tienen que sumar, por cheque de más de $5,000, y con
//      respaldo adjunto.
//   3) Las marca y envía EL LOTE: un solo correo a quien revisa.
//   4) Zuleika (teléfono) devuelve una con motivo y da por revisadas las otras
//      dos juntas: un correo a quien aprueba.
//   5) Alberto (teléfono) aprueba las dos juntas: un correo a contabilidad.
//   6) Cheila imprime las dos hojas (lo firmado sale sellado; el Vo.Bo. en
//      blanco, y cambia de director desde $5,000), anota el Vo.Bo. y paga.
//   7) La devuelta se corrige y se envía sola, URGENTE.
//   8) Nadie más entra, ni se salta un paso.
//
// Uso: `npm run build` y luego
//   firebase emulators:exec --only auth,firestore,hosting --project cecomunica-service-orders \
//     "node tools/emulador-almacen/emu-test-solicitudes-pago.mjs"
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { abrir as abrirSesion, USUARIOS, FS_HOST, AUTH_HOST, PASS } from './emu-lib.mjs';

// Lo mismo que en el recorrido de caja: Storage de mentira, las callables
// corren con el código REAL de la function contra el Firestore del emulador,
// el Excel y la pestaña de impresión se guardan para revisarlos.
async function abrir(opts) {
  const s = await abrirSesion(opts);
  const uid = Object.keys(GENTE).find(k => GENTE[k].email === opts.email);
  let enVuelo = 0, llamadas = 0;
  await s.page.exposeFunction('__callable', async (nombre, data) => {
    if (!CALLABLES[nombre]) throw new Error(`callable sin simular: ${nombre}`);
    enVuelo++; llamadas++;
    try { return { ok: await CALLABLES[nombre].run({ data, auth: { uid, token: {} } }) }; }
    catch (e) { return { error: e.message || String(e) }; }
    finally { enVuelo--; }
  });
  // `quieto` mira el DOM y las consultas, no las callables: con una en camino
  // la página parece quieta y la lista todavía no se ha vuelto a cargar.
  const quieto = s.quieto;
  let vistas = 0;
  s.quieto = async (ms, max = 20000) => {
    const fin = Date.now() + max;
    await new Promise(r => setTimeout(r, 100));
    while (enVuelo && Date.now() < fin) await new Promise(r => setTimeout(r, 50));
    if (llamadas !== vistas) { vistas = llamadas; await new Promise(r => setTimeout(r, 700)); }
    return quieto(ms, max);
  };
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
      writeFile: (wb, archivo) => { window.__excel = { archivo, hoja: wb.hojas[0].nombre, filas: wb.hojas[0].ws.filas }; },
    };
    const abrirDeVerdad = window.open.bind(window);
    window.open = (url, ...resto) => (url ? abrirDeVerdad(url, ...resto)
      : { document: { write: (h) => { window.__hoja = h; }, close: () => {} } });
  });
  return s;
}

const require = createRequire(new URL('../../functions/index.js', import.meta.url));
process.env.FIRESTORE_EMULATOR_HOST = FS_HOST;
process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
const admin = require('firebase-admin');
admin.initializeApp({ projectId: 'cecomunica-service-orders' });
const db = admin.firestore();
const CALLABLES = { solicitudesPago: require('./src/callable/solicitudesPago') };

let fallos = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FALLA ') + m); if (!c) fallos++; };

// ── Siembra ────────────────────────────────────────────────────────────────
const GENTE = {
  alberto: { email: USUARIOS.admin, rol: 'administrador', nombre: 'Alberto Yohros' },
  zuleika: { email: USUARIOS.gerencia, rol: 'administrador', nombre: 'Zuleika Diaz' },
  cheila: { email: USUARIOS.contabilidad, rol: 'contabilidad', nombre: 'Cheila Sánchez' },
  marcos: { email: USUARIOS.tecnico, rol: 'tecnico', nombre: 'Marcos Perez' },
};
for (const [uid, u] of Object.entries(GENTE)) {
  await admin.auth().deleteUser(uid).catch(() => {});
  await admin.auth().getUserByEmail(u.email).then(x => admin.auth().deleteUser(x.uid)).catch(() => {});
  await admin.auth().createUser({ uid, email: u.email, password: PASS, displayName: u.nombre });
  await db.doc(`usuarios/${uid}`).set({ ...u, activo: true });
}
for (const col of ['solicitudes_pago', 'mail_queue']) {
  const s = await db.collection(col).get();
  await Promise.all(s.docs.map(d => d.ref.delete()));
}
await db.doc('contadores/solicitudes_pago').delete().catch(() => {});
await db.doc('empresa/solicitudes_pago').delete().catch(() => {});

const FOTO = path.join(os.tmpdir(), 'pagos-factura-prueba.png');
fs.writeFileSync(FOTO, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFElEQVR4nGP8z4AdMOEQHyESDAwAWFABDxmZsDIAAAAASUVORK5CYII=', 'base64'));

const correos = async () => (await db.collection('mail_queue').get()).docs.map(d => d.data())
  .sort((a, b) => (a.meta?.created_at?.toMillis?.() || 0) - (b.meta?.created_at?.toMillis?.() || 0));
const sps = async () => (await db.collection('solicitudes_pago').get()).docs.map(d => ({ id: d.id, ...d.data() }))
  .sort((a, b) => String(a.numero).localeCompare(String(b.numero)));
const sp = async (numero) => (await sps()).find(s => s.numero === numero);
const llamar = (uid, data) => CALLABLES.solicitudesPago.run({ data, auth: { uid, token: {} } }).then(r => r, e => e.code || e.message);

// ── Ayudas de pantalla ────────────────────────────────────────────────────
const hoja = '.modal-backdrop.open';
const escribir = async (s, sel, txt) => { await s.page.click(sel, { clickCount: 3 }); await s.page.keyboard.type(String(txt)); };
const accion = async (s, a) => { await s.page.click(`${hoja} [data-sheet-action="${a}"]`); await s.quieto(1100, 15000); };
const ultimoToast = async (s) => { const t = await s.toasts(); return t.length ? t[t.length - 1].msg : ''; };
const confirmar = async (s) => { await s.page.waitForSelector('.overlay [data-action="confirm"]', { timeout: 5000 }); await s.page.click('.overlay [data-action="confirm"]'); await s.quieto(1300, 15000); };
const marcar = async (s, id) => { await s.page.$eval(`[data-sp-sel="${id}"]`, c => c.click()); await s.quieto(250); };
const lote = async (s, a) => { await s.page.$eval(`#spBarra [data-sp-lote="${a}"]`, b => b.click()); await s.quieto(500); };
const botonesBarra = (s) => s.page.$$eval('#spBarra [data-sp-lote]', bs => bs.map(b => b.dataset.spLote).filter(a => a !== 'limpiar'));
const abrirTarjeta = async (s, id) => { await s.page.$eval(`[data-sp-abrir="${id}"]`, b => b.click()); await s.page.waitForSelector(`${hoja} [data-sp-det]`, { timeout: 5000 }); await s.quieto(400); };
const botones = (s) => s.page.$$eval(`${hoja} [data-sheet-action]`, bs => bs.map(b => b.dataset.sheetAction).filter(a => a !== '__cerrar'));
// Escritorio (2026-12-03): la solicitud abre a la derecha de la lista, no en una hoja.
const panel = '#spDetalle';
const abiertaEnPanel = (s) => s.page.$eval('.sp-card.is-sel', c => c.dataset.spId).catch(() => null);
const abrirPanel = async (s, id) => {
  await s.page.$eval(`[data-sp-abrir="${id}"]`, b => b.click());
  await s.page.waitForFunction((k) => document.querySelector('.sp-card.is-sel')?.dataset.spId === k && document.querySelector('#spDetalle [data-sp-det]')?.dataset.spDet === k, { timeout: 5000 }, id);
  await s.quieto(300);
};
const botonesPanel = (s) => s.page.$$eval('#spDetalle [data-sp-accion]', bs => bs.map(b => b.dataset.spAccion));
const enPanel = async (s, a) => { await s.page.$eval(`#spDetalle [data-sp-accion="${a}"]`, b => b.click()); };
const insignia = (s, m) => s.page.$$eval(`[data-rail-badge="${m}"]`, els => els.map(e => (e.style.display === 'none' ? '' : e.textContent))[0] || '');
const tarjetaInicio = async (s, id) => {
  await s.page.waitForFunction((k) => { const t = document.querySelector(`[data-signal="${k}"]`); return t && !t.classList.contains('is-loading'); }, { timeout: 12000 }, id).catch(() => {});
  return s.page.$eval(`[data-signal-val="${id}"]`, e => e.textContent.trim()).catch(() => 'no está');
};
const filtrar = async (s, f) => { await s.page.click(`#spFiltros [data-f="${f}"]`); await s.quieto(400); };
// La pestaña se llena cuando están los QR (o a los 4 s sin ellos).
const hojaImpresa = async (s) => {
  await s.page.waitForFunction(() => !!window.__hoja, { timeout: 10000 }).catch(() => {});
  return s.page.evaluate(() => { const h = window.__hoja || ''; window.__hoja = ''; return h; });
};
const plano = (h) => h.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');

async function nueva(s, datos) { await s.page.click('#spNueva'); await llenarSP(s, datos); }
async function llenarSP(s, { benef, cheque = false, concepto, facturas = [], monto = null, mes = '', adjunto = false }) {
  await s.page.waitForSelector(`${hoja} #spBenef`, { timeout: 5000 });
  await escribir(s, '#spBenef', benef);
  if (cheque) await s.page.click(`${hoja} [data-sp-med="cheque"]`);
  await escribir(s, '#spConcepto', concepto);
  for (const f of facturas) {
    await s.page.click('#spFacMas');
    const fila = (await s.page.$$(`${hoja} .sp-fac`)).pop();
    await (await fila.$('[data-fac="numero"]')).type(f.numero);
    await (await fila.$('[data-fac="descripcion"]')).type(f.desc);
    await (await fila.$('[data-fac="monto"]')).type(String(f.monto));
  }
  if (monto != null) await escribir(s, '#spMonto', monto);
  if (mes) await s.page.$eval('#spMes', (e, v) => { e.value = v; }, mes);
  if (adjunto) {
    await (await s.page.$(`${hoja} #spAdjFile`)).uploadFile(FOTO);
    await s.page.waitForFunction(() => document.querySelectorAll('#spAdj .cm-foto-chip:not(.is-subiendo)').length >= 1, { timeout: 8000 });
  }
}

// ═══ 1) Quién revisa y quién aprueba ═══════════════════════════════════════
console.log('\n1) Sin decir quién revisa y quién aprueba no se envía nada');
const che = await abrir({ email: GENTE.cheila.email, carpeta: 'solicitudes-pago' });
let i = await che.ir('/pagos/index.html', { esperar: 1800 });
ok(i.url.startsWith('/pagos/index.html'), `contabilidad entra a Solicitudes de pago (${i.url})`);
ok((await che.page.$$eval('.topbar-title .beta-chip', cs => cs.map(c => c.textContent).join('|'))) === 'Beta', 'el título lleva el chip Beta');
await che.captura('00-titulo-beta');
ok(/Falta decir quién revisa y quién aprueba/.test(await che.texto('#spAviso')) && /Lo fija administración/.test(await che.texto('#spAviso')), 'la pantalla avisa que falta configurarlo, y que lo fija administración');
ok(await che.page.$eval('#spConfig', e => e.hidden), 'contabilidad no ve el botón de "Quién aprueba"');
ok(new Set(await che.page.$$eval('#spFiltros > *', els => els.map(e => e.offsetTop))).size === 1 && await che.page.$eval('#spMesGrupo', e => e.hidden),
  `los filtros caben en una fila; el mes y el Excel solo salen con las terminadas (${await che.page.$$eval('#spFiltros > *', els => els.map(e => `${e.textContent.trim()}@${e.offsetTop}`).join(' '))})`);
ok(/Aquí sale la solicitud con su factura/.test(await che.texto(panel)), 'escritorio: a la derecha queda el sitio de la solicitud');
ok(/Nada espera por ti/.test(await che.texto('#spLista')), 'lista vacía');

const albE = await abrir({ email: GENTE.alberto.email, carpeta: 'solicitudes-pago' });
await albE.ir('/pagos/index.html', { esperar: 1800 });
await albE.page.click('#spAviso [data-sp-config]');
await albE.page.waitForSelector(`${hoja} #cfRevisor`, { timeout: 5000 });
ok((await albE.page.$$eval('#cfRevisor option', os => os.map(o => o.textContent)).then(x => x.join('|'))) === 'Elige…|Alberto Yohros|Zuleika Diaz', 'se elige entre la gente de administración');
await albE.page.select('#cfRevisor', 'zuleika');
await albE.page.select('#cfAprobador', 'zuleika');
await accion(albE, 'ok');
ok(/dos personas distintas/.test(await ultimoToast(albE)), `quien revisa no puede ser quien aprueba: "${await ultimoToast(albE)}"`);
await albE.page.select('#cfAprobador', 'alberto');
await accion(albE, 'ok');
const cfgDoc = (await db.doc('empresa/solicitudes_pago').get()).data() || {};
ok(cfgDoc.revisor_uid === 'zuleika' && cfgDoc.aprobador_uid === 'alberto' && cfgDoc.vobo_nombre === 'Sr. Joseph Bettsack' && cfgDoc.vobo_mayor_desde === 5000 && cfgDoc.vobo_mayor_nombre === 'Sr. Michael Bettsack',
  `queda guardado: revisa Zuleika, aprueba Alberto, Vo.Bo. Joseph (Michael desde $5,000): ${JSON.stringify(cfgDoc.revisor_uid + '/' + cfgDoc.aprobador_uid)}`);
ok(await albE.page.$eval('#spAviso', e => e.hidden), 'y el aviso desaparece');

// ═══ 2) Cheila prepara ═════════════════════════════════════════════════════
console.log('\n2) Contabilidad prepara tres solicitudes');
await che.ir('/pagos/index.html', { esperar: 1500 });
await che.page.click('#spNueva');
await che.page.waitForSelector(`${hoja} #spBenef`);
await accion(che, 'ok');
ok(/a quién se le paga/.test(await ultimoToast(che)), `vacía no se guarda: "${await ultimoToast(che)}"`);
await accion(che, 'cancelar');

await nueva(che, { benef: 'ZEGNATEX, S.A.', concepto: 'Alquiler de oficina 5A noviembre', facturas: [{ numero: 'INV07105', desc: 'Alquiler mensual', monto: '3373.16' }], mes: '2026-11', adjunto: true });
ok(await che.page.$eval('#spMonto', e => e.value) === '3373.16', 'con la factura detallada, el monto se llena solo');
await che.captura('01-escritorio-formulario');
await accion(che, 'ok');
let s1 = await sp('SP-0001');
ok(!!s1 && s1.estado === 'borrador' && s1.beneficiario === 'ZEGNATEX, S.A.' && s1.monto === 3373.16 && s1.mediante === 'ach' && s1.mes === '2026-11'
  && s1.facturas.length === 1 && s1.facturas[0].numero === 'INV07105' && s1.adjuntos.length === 1 && s1.adjuntos[0].path.startsWith('solicitudes_pago_adjuntos/cheila/')
  && s1.preparado.por_uid === 'cheila' && s1.urgente === false,
  `SP-0001 nace como borrador, con su factura y su respaldo: ${JSON.stringify(s1 && { e: s1.estado, m: s1.monto, f: s1.facturas.length, a: s1.adjuntos.length })}`);
ok(/SP-0001 guardada como borrador/.test(await ultimoToast(che)), `y lo dice: "${await ultimoToast(che)}"`);

await nueva(che, { benef: 'CABLE & WIRELESS PANAMA', cheque: true, concepto: 'Enlace de datos anual', monto: '5200' });
await accion(che, 'ok');
let s2 = await sp('SP-0002');
ok(!!s2 && s2.mediante === 'cheque' && s2.monto === 5200 && s2.facturas.length === 0, 'SP-0002: por cheque, $5,200, sin detallar facturas');

await nueva(che, { benef: 'PETROLEOS DELTA', concepto: 'Combustible camioneta A58601', facturas: [{ numero: '100078405', desc: 'Diésel 26 L', monto: '39.13' }, { numero: '100078431', desc: 'Diésel 30 L', monto: '46.11' }] });
ok(await che.page.$eval('#spMonto', e => e.value) === '85.24', 'dos facturas: el monto es su suma ($85.24)');
await escribir(che, '#spMonto', '80');
await accion(che, 'ok');
ok(/Las facturas suman \$85\.24 y la solicitud dice \$80\.00/.test(await ultimoToast(che)), `si no cuadra con las facturas no se guarda: "${await ultimoToast(che)}"`);
await escribir(che, '#spMonto', '85.24');
await accion(che, 'ok');
let s3 = await sp('SP-0003');
ok(!!s3 && s3.monto === 85.24 && s3.facturas.length === 2, 'SP-0003 guardada con sus dos facturas');
ok((await correos()).length === 0, 'preparar no le manda correo a nadie');
ok((await che.page.$$('#spLista .sp-sin-adj')).length === 2 && (await che.page.$$('#spLista .sp-clip')).length === 1, 'la lista marca las dos que van sin factura adjunta, y con un clip la que sí la lleva');
const primera = await che.page.$eval('#spLista .sp-card', c => c.dataset.spId);
ok(await abiertaEnPanel(che) === primera && !!(await che.page.$(`${panel} [data-sp-det="${primera}"]`)), 'escritorio: la primera de la lista ya está abierta a la derecha');
await che.page.focus(`[data-sp-abrir="${primera}"]`); await che.page.keyboard.press('ArrowDown'); await che.quieto(300);
const segunda = await che.page.$$eval('#spLista .sp-card', cs => cs[1].dataset.spId);
ok(await abiertaEnPanel(che) === segunda && !!(await che.page.$(`${panel} [data-sp-det="${segunda}"]`)), 'con la flecha hacia abajo se pasa a la siguiente');
await abrirPanel(che, s1.id);
ok(/INV07105/.test(await che.texto(panel)) && (await che.page.$$(`${panel} [data-sp-adjuntos] .cm-recibo`)).length === 1 && (await botonesPanel(che)).join() === 'editar,anular,enviar',
  `la solicitud abre al lado con su factura, su respaldo y sus botones: ${await botonesPanel(che)}`);
ok(!(await che.page.$(hoja)), 'sin abrir ninguna ventana');

// ═══ 3) El lote ════════════════════════════════════════════════════════════
console.log('\n3) Envía el lote');
ok(/3 solicitudes · \$8,658\.40/.test(await che.texto('#spLista')), 'los tres borradores con su total');
await che.page.click('#spLista [data-sp-todas]'); await che.quieto(300);
ok(/3 marcadas · \$8,658\.40/.test((await che.texto('#spBarra')).replace(/\s+/g, ' ')) && (await botonesBarra(che)).join() === 'enviar', `la barra dice cuántas y cuánto, y ofrece enviar: ${await botonesBarra(che)}`);
await che.captura('02-escritorio-lote-marcado');
await lote(che, 'enviar');
await che.page.waitForSelector(`${hoja} #spUrgente`, { timeout: 5000 });
ok(/un solo lote/.test(await che.texto(hoja)) && /A Zuleika Diaz le llega un correo/.test((await che.texto(hoja)).replace(/\s+/g, ' ')), 'antes de enviar dice a quién le llega y que va en un solo correo');
await accion(che, 'ok');
ok(/Lote LT-0001 enviado: 3 solicitudes a revisión/.test(await ultimoToast(che)), `"${await ultimoToast(che)}"`);
let todas = await sps();
ok(todas.every(s => s.estado === 'revision' && s.lote === 'LT-0001' && s.envio.por_uid === 'cheila' && s.urgente === false), 'las tres pasan a revisión con el mismo lote');
let mq = await correos();
ok(mq.length === 1 && mq[0].to === GENTE.zuleika.email && mq[0].subject === 'Por revisar · 3 solicitudes de pago ($8,658.40)',
  `UN correo a quien revisa, con el lote entero: ${mq[0]?.to} · ${mq[0]?.subject}`);
ok(/SP-0001/.test(mq[0].text) && /SP-0002/.test(mq[0].text) && /SP-0003/.test(mq[0].text) && /Total: \$8,658\.40/.test(mq[0].text) && mq[0].ctaUrl.endsWith('/pagos/index.html?ver=mias'),
  'el correo lista las tres, el total y lleva el enlace directo');
await filtrar(che, 'revision');
ok(!(await che.page.$('#spLista [data-sp-sel]')) && /Espera la revisión de Zuleika Diaz/.test(await che.texto('#spLista')), 'enviadas, contabilidad ya no las puede marcar: dicen a quién esperan');
await abrirPanel(che, s1.id);
ok((await botonesPanel(che)).length === 0, 'ni corregirlas ni anularlas mientras están en revisión');

// ═══ 4) Zuleika revisa desde el teléfono ═══════════════════════════════════
console.log('\n4) Quien revisa: devuelve una y pasa dos juntas');
const zul = await abrir({ email: GENTE.zuleika.email, viewport: 'telefono', carpeta: 'solicitudes-pago' });
await zul.ir('/pagos/index.html?ver=mias', { esperar: 1800 });
ok((await zul.page.$$('#spLista [data-sp-sel]')).length === 3, 'el enlace del correo abre "Me tocan" con las tres, cada una con su casilla');
const geo = await zul.geometria();
ok(!geo.scrollHorizontal, 'teléfono: sin scroll horizontal');
await zul.captura('03-telefono-por-revisar');
await abrirTarjeta(zul, s3.id);
ok(/100078405/.test(await zul.texto(hoja)) && /100078431/.test(await zul.texto(hoja)) && (await botones(zul)).join() === 'devolver,revisar', `abre la solicitud con sus facturas y sus dos botones: ${await botones(zul)}`);
await zul.captura('04-telefono-detalle');
await zul.page.click(`${hoja} [data-sheet-action="devolver"]`);
await zul.page.waitForSelector('.overlay [data-role="prompt-input"]', { timeout: 5000 });
await zul.page.type('.overlay [data-role="prompt-input"]', 'Falta la orden de compra');
await confirmar(zul);
s3 = await sp('SP-0003');
ok(s3.estado === 'borrador' && s3.devolucion.motivo === 'Falta la orden de compra' && s3.devolucion.por_uid === 'zuleika' && s3.devolucion.paso === 'revision', 'devuelta: vuelve a borrador con el motivo');
mq = await correos();
ok(mq.length === 2 && mq[1].to === GENTE.cheila.email && /^Devuelta · SP-0003: PETROLEOS DELTA \$85\.24/.test(mq[1].subject) && /Falta la orden de compra/.test(mq[1].text), `a quien la preparó le llega el motivo: ${mq[1]?.subject}`);

await zul.page.click('#spLista [data-sp-todas]'); await zul.quieto(300);
ok(/2 marcadas · \$8,573\.16/.test((await zul.texto('#spBarra')).replace(/\s+/g, ' ')) && (await botonesBarra(zul)).join() === 'devolver,revisar', `marca las dos que quedan: ${await botonesBarra(zul)}`);
await zul.captura('05-telefono-lote-marcado');
await lote(zul, 'revisar');
await confirmar(zul);
todas = await sps();
ok(todas.filter(s => s.estado === 'aprobacion' && s.revision?.por_uid === 'zuleika').map(s => s.numero).join() === 'SP-0001,SP-0002', 'las dos pasan a aprobación, firmadas por quien revisó');
mq = await correos();
ok(mq.length === 3 && mq[2].to === GENTE.alberto.email && mq[2].subject === 'Por aprobar · 2 solicitudes de pago ($8,573.16)', `UN correo a quien aprueba, con las dos: ${mq[2]?.to} · ${mq[2]?.subject}`);
ok(/Nada espera por ti/.test(await zul.texto('#spLista')), 'a quien revisa ya no le queda nada');
await filtrar(zul, 'aprobacion');
ok(!(await zul.page.$('#spLista [data-sp-sel]')) && /Espera la aprobación de Alberto Yohros/.test(await zul.texto('#spLista')), 'quien revisa no puede aprobar: las ve, sin casilla');
ok(await llamar('zuleika', { accion: 'aprobar', ids: [s1.id] }) === 'failed-precondition', 'y el servidor tampoco la deja');

// Lo que le toca a quien aprueba, a la vista desde el inicio y el menú.
await albE.ir('/index.html', { esperar: 3000 });
ok(await tarjetaInicio(albE, 'PAG') === '2', `el inicio de quien aprueba dice que le tocan 2 pagos: ${await tarjetaInicio(albE, 'PAG')}`);
ok(await insignia(albE, 'pagos') === '2', `y el menú lateral lleva el contador: ${await insignia(albE, 'pagos')}`);
await albE.captura('05b-escritorio-inicio-te-toca');
await albE.ir(`/pagos/index.html?s=${s2.id}`, { esperar: 1800 });
ok(await abiertaEnPanel(albE) === s2.id && /CABLE & WIRELESS/.test(await albE.texto(panel)) && (await botonesPanel(albE)).join() === 'devolver,aprobar' && !(await albE.page.$(hoja)),
  `el enlace a una solicitud la deja abierta a la derecha, con Devolver y Aprobar: ${await botonesPanel(albE)}`);
await albE.captura('05c-escritorio-aprobar-al-lado');

// ═══ 5) Alberto aprueba desde el teléfono ══════════════════════════════════
console.log('\n5) Quien aprueba: las dos juntas');
const alb = await abrir({ email: GENTE.alberto.email, viewport: 'telefono', carpeta: 'solicitudes-pago' });
await alb.ir('/pagos/index.html?ver=mias', { esperar: 1800 });
ok((await alb.page.$$('#spLista [data-sp-sel]')).length === 2, '"Me tocan" trae las dos revisadas');
await abrirTarjeta(alb, s1.id);
ok(/Revisó/.test(await alb.texto(hoja)) && /Zuleika Diaz/.test(await alb.texto(hoja)) && (await alb.page.$$(`${hoja} [data-sp-adjuntos] .cm-recibo`)).length === 1 && (await botones(alb)).join() === 'devolver,aprobar',
  `al abrirla ve quién la revisó y el respaldo adjunto: ${await botones(alb)}`);
await alb.page.click(`${hoja} [data-sheet-action="__cerrar"]`); await alb.quieto(400);
await alb.page.click('#spLista [data-sp-todas]'); await alb.quieto(300);
await lote(alb, 'aprobar');
await alb.page.waitForSelector('.overlay [data-action="confirm"]', { timeout: 5000 });
ok(/2 solicitudes \(\$8,573\.16\)/.test(await alb.texto('.overlay')), 'la confirmación repite cuántas y cuánto');
await alb.captura('06-telefono-aprobar');
await confirmar(alb);
todas = await sps();
ok(todas.filter(s => s.estado === 'aprobada' && s.aprobacion?.por_uid === 'alberto').map(s => s.numero).join() === 'SP-0001,SP-0002', 'las dos quedan aprobadas, por el Vo.Bo.');
mq = await correos();
ok(mq.length === 4 && mq[3].to === GENTE.cheila.email && mq[3].subject === 'Aprobadas · 2 solicitudes de pago ($8,573.16)' && /Imprime la hoja y llévala al Vo\.Bo\./.test(mq[3].text),
  `UN correo a contabilidad para que imprima: ${mq[3]?.subject}`);

// ═══ 6) Imprimir, Vo.Bo. y pago ════════════════════════════════════════════
console.log('\n6) Contabilidad imprime para el Vo.Bo., lo anota y paga');
await che.ir('/pagos/index.html', { esperar: 1800 });
ok((await che.page.$$('#spLista [data-sp-id]')).length === 3 && /Devuelta por Zuleika Diaz/.test(await che.texto('#spLista')) && /llevar al Vo\.Bo\. de Sr\. Joseph Bettsack/.test(await che.texto('#spLista'))
  && /llevar al Vo\.Bo\. de Sr\. Michael Bettsack/.test(await che.texto('#spLista')),
  '"Me tocan" de contabilidad: la devuelta y las dos por Vo.Bo., cada una con su director');
await marcar(che, s1.id); await marcar(che, s2.id); await marcar(che, s3.id);
ok((await botonesBarra(che)).length === 0 && /pasos distintos/.test(await che.texto('#spBarra')), 'mezclar pasos distintos no ofrece nada: lo dice');
await marcar(che, s3.id);
ok((await botonesBarra(che)).join() === 'imprimir,vobo', `con las dos aprobadas: ${await botonesBarra(che)}`);
await lote(che, 'imprimir');
const htmlLote = await hojaImpresa(che);
const tl = plano(htmlLote);
if (process.env.EMU_HOJA_OUT) fs.writeFileSync(process.env.EMU_HOJA_OUT, htmlLote);
// Rediseño 2026-12-10: media carta (dos por hoja, se cortan y cada una se
// engrapa con su factura), portada del lote, solo negro, y en cada firma la
// hora y el código que dio el servidor.
ok((htmlLote.match(/<section class="sp">/g) || []).length === 2 && (htmlLote.match(/<section class="sp port">/g) || []).length === 1
  && (htmlLote.match(/<div class="pag media">/g) || []).length === 2 && /2 solicitudes en 2 hojas/.test(tl) && /córtalas por la línea/.test(tl),
  'las dos de una vez, en media carta con su portada: 2 hojas');
ok(/LOTE LT-0001 · PARA VO\.BO\./.test(tl) && /B\/\. 8,573\.16 2 solicitudes/.test(tl) && /1 SP-0001 ZEGNATEX, S\.A\. ACH Joseph Bettsack 3,373\.16 ☐/.test(tl)
  && /2 SP-0002 CABLE &amp; WIRELESS PANAMA CHEQUE Michael Bettsack 5,200\.00 ☐/.test(tl) && /Entregado al director por/.test(tl),
  'la portada lista el lote con quién da el Vo.Bo., el total y la casilla para marcar las que vuelven firmadas');
ok(/Páguese a la orden de ZEGNATEX, S\.A\. La suma de B\/\. 3,373\.16 TRES MIL TRESCIENTOS SETENTA Y TRES CON 16\/100/.test(tl) && /Mediante ACH/.test(tl)
  && /INV07105 Alquiler mensual 3,373\.16/.test(tl) && /SP-0001 \d+ de diciembre de 2026 · Lote LT-0001/.test(tl), 'en el formato de contabilidad, con la suma en letras, la factura y el lote');
ok(/B\/\. 5,200\.00 CINCO MIL DOSCIENTOS CON 00\/100/.test(tl) && /Mediante CHEQUE/.test(tl), 'la del cheque también');
{
  const imp = await sps();
  const codigos = imp.filter(x => x.estado === 'aprobada').flatMap(x => [x.preparado, x.revision, x.aprobacion]).map(f => f?.codigo || '');
  ok(codigos.length === 6 && codigos.every(c => /^[A-HJ-NP-Z2-9]{6}$/.test(c)) && new Set(codigos).size === 6,
    `el servidor le dio a cada firma su código, distinto aunque se aprobaran juntas: ${codigos.join(' ')}`);
  const hhmm = '\\d{2}/\\d{2}/\\d{4} \\d{1,2}:\\d{2} [ap]\\. m\\.';
  const [a, b] = imp.filter(x => x.estado === 'aprobada');
  const fmt = (c) => `${c.slice(0, 3)}-${c.slice(3)}`;
  ok(new RegExp(`Preparado por Cheila Sánchez ${hhmm} Código ${fmt(a.preparado.codigo)}`).test(tl)
    && new RegExp(`Revisado por Zuleika Diaz ${hhmm} Código ${fmt(a.revision.codigo)}`).test(tl)
    && new RegExp(`Aprobado Alberto Yohros ${hhmm} Código ${fmt(a.aprobacion.codigo)}`).test(tl)
    && tl.includes(`Código ${fmt(b.aprobacion.codigo)}`),
    'lo firmado en el sistema sale con nombre, fecha, hora y el mismo código que guardó el servidor');
}
ok(!/Ya consta en el sistema|✓ Firmado/.test(tl), 'sin el bloque repetido de lo que ya está en las firmas');
ok(/Vo\.Bo\. Sr\. Joseph Bettsack Firma Fecha/.test(tl) && /Vo\.Bo\. Sr\. Michael Bettsack Firma Fecha/.test(tl),
  'y el Vo.Bo. queda en blanco para firmar a mano: Joseph la de $3,373 y Michael la de $5,200');
{
  const css = (htmlLote.match(/<style>([\s\S]*?)<\/style>/) || [])[1] || '';
  const impresion = css.replace(/\.toolbar[^}]*}/g, '').replace(/box-shadow:[^;]*;/g, '').replace(/background: #d9d9d9;/, '');
  const colores = [...new Set(impresion.match(/#[0-9a-fA-F]{3,6}\b|rgba?\([^)]*\)/g) || [])];
  ok(colores.every(c => /^#(000|000000|fff|ffffff)$/i.test(c)) && !/print-color-adjust/.test(css), `solo negro (y el blanco del papel): ${colores.join(' ')}`);
  ok(/Blanco y negro/.test(tl), 'la barra recuerda escoger Blanco y negro al imprimir');
}
ok((htmlLote.match(/<img class="qr" src="data:image\/png;base64,/g) || []).length === 2 && /escanea el código o busca SP-0001 en 127\.0\.0\.1:\d+\/pagos/.test(tl),
  'cada solicitud lleva su QR a la solicitud en el sistema');
{
  // La hoja de verdad, en Chrome y en carta: nada se sale de su media carta.
  const visor = await che.page.browser().newPage();
  await visor.setViewport({ width: 900, height: 1100 });
  await visor.setContent(htmlLote, { waitUntil: 'load' });
  await visor.emulateMediaType('print');
  const desb = await visor.$$eval('.pag.media .sp', ss => ss.filter(x => x.scrollHeight > x.clientHeight + 1).length);
  const pdf = await visor.pdf({ format: 'Letter', printBackground: true, preferCSSPageSize: true });
  const paginas = (Buffer.from(pdf).toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
  ok(desb === 0 && paginas === 2, `en carta salen 2 páginas y nada se sale de su mitad (${paginas} páginas, ${desb} desbordadas)`);
  await visor.close();
}
await lote(che, 'vobo');
await confirmar(che);
todas = await sps();
ok(todas.filter(s => s.estado === 'por_pagar').map(s => `${s.numero}:${s.vobo.firmante}`).join(' | ') === 'SP-0001:Sr. Joseph Bettsack | SP-0002:Sr. Michael Bettsack', 'anotado el Vo.Bo. de las dos: quedan por pagar');
ok((await correos()).length === 4, 'anotar el Vo.Bo. no manda correos');

await filtrar(che, 'por_pagar');
// El cuadro para el banco (2026-12-10): lo que Cheila pegaba desde Excel como
// imagen en el correo a Finanzas. Sale de las marcadas, solo las ACH.
await marcar(che, s1.id); await marcar(che, s2.id);
ok((await botonesBarra(che)).join() === 'imprimir,cuadro,pagar', `por pagar, la barra ofrece el cuadro para el banco: ${await botonesBarra(che)}`);
await lote(che, 'cuadro');
await che.page.waitForSelector(`${hoja} [data-sp-cuadro]`, { timeout: 5000 });
{
  const t = (await che.texto(hoja)).replace(/\s+/g, ' ');
  ok(/De: Cheila Sánchez/.test(t) && /Asunto: Aprobación ACH del \d+ de diciembre de 2026/.test(t)
    && /1 ZEGNATEX, S\.A\. 3,373\.16 Alquiler de oficina 5A noviembre · Factura No\. INV07105/.test(t) && /Total a transferir 3,373\.16/.test(t),
    `el cuadro: de quién, asunto con la fecha, la fila con su factura y el total: ${t.slice(0, 160)}`);
  ok(/No entran en el cuadro \(no van por ACH\): SP-0002 \(CHEQUE\)/.test(t) && /1 transacción por \$3,373\.16/.test(t), 'el cheque no entra, y lo dice');
  const origen = new URL(che.page.url()).origin;
  await che.page.browser().defaultBrowserContext().overridePermissions(origen, ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']);
  await che.page.click(`${hoja} [data-sheet-action="copiar"]`); await che.quieto(600);
  const pegado = await che.page.evaluate(async () => {
    try { const it = (await navigator.clipboard.read())[0]; return await (await it.getType('text/html')).text(); } catch (e) { return 'sin leer: ' + e.message; }
  });
  ok(/Cuadro copiado/.test(await ultimoToast(che)) && /<table style="border-collapse:collapse/.test(pegado) && /3,373\.16/.test(pegado),
    `"Copiar para el correo" deja una tabla de verdad en el portapapeles: ${pegado.slice(0, 80)}`);
}
await lote(che, 'limpiar');
await abrirPanel(che, s1.id);
// El panel muestra el mismo código, para comparar el papel con el sistema.
{
  const a = await sp('SP-0001');
  const c = `${a.aprobacion.codigo.slice(0, 3)}-${a.aprobacion.codigo.slice(3)}`;
  ok(new RegExp(`Aprobó\\s*Alberto Yohros, .* · código ${c}`).test(await che.texto(panel)), `el panel dice el código de la aprobación: ${c}`);
}
ok((await botonesPanel(che)).join() === 'imprimir,pagar', `lista para pagar: ${await botonesPanel(che)}`);
await enPanel(che, 'pagar');
await che.page.waitForSelector(`${hoja} #spPagoRef`, { timeout: 5000 });
ok(/Número de transacción del banco/.test(await che.texto(hoja)), 'por ACH pide el número de transacción del banco');
await accion(che, 'ok');
ok(/número de transacción/.test(await ultimoToast(che)), `sin referencia no se registra: "${await ultimoToast(che)}"`);
await escribir(che, '#spPagoRef', 'ACH-20261127-01');
await che.captura('07-escritorio-pagar');
await accion(che, 'ok');
s1 = await sp('SP-0001');
ok(s1.estado === 'pagada' && s1.pago.referencia === 'ACH-20261127-01' && s1.pago.metodo === 'ach' && /^\d{4}-\d{2}-\d{2}$/.test(s1.pago.fecha) && s1.pago.por_uid === 'cheila',
  `pagada, con fecha, método y referencia: ${JSON.stringify(s1.pago && { f: s1.pago.fecha, r: s1.pago.referencia })}`);
ok(s1.historial.map(h => h.accion).join(' > ') === 'preparada > enviada a revisión > revisada > aprobada > Vo.Bo. recibido > pagada', `el historial cuenta todo el camino: ${s1.historial.map(h => h.accion).join(' > ')}`);
await filtrar(che, 'hechas');
ok(/ZEGNATEX/.test(await che.texto('#spLista')) && /Pagada/.test(await che.texto('#spLista')), '"Terminadas" la lista');
ok(!(await che.page.$eval('#spMesGrupo', e => e.hidden)) && /ACH-20261127-01/.test(await che.texto(panel)), 'ahí sí sale el mes con su Excel, y la pagada abre al lado con su referencia');

// ═══ 7) La devuelta, corregida y urgente ═══════════════════════════════════
console.log('\n7) La devuelta se corrige y sale sola, urgente');
await filtrar(che, 'borrador');
await abrirPanel(che, s3.id);
ok(/Devuelta por Zuleika Diaz/.test(await che.texto(panel)) && /Falta la orden de compra/.test(await che.texto(panel)) && (await botonesPanel(che)).join() === 'editar,anular,enviar', `el borrador muestra por qué volvió: ${await botonesPanel(che)}`);
await enPanel(che, 'editar');
await che.page.waitForSelector(`${hoja} #spAdjFile`, { timeout: 5000 });
await (await che.page.$(`${hoja} #spAdjFile`)).uploadFile(FOTO);
await che.page.waitForFunction(() => document.querySelectorAll('#spAdj .cm-foto-chip:not(.is-subiendo)').length >= 1, { timeout: 8000 });
await accion(che, 'ok');
s3 = await sp('SP-0003');
ok(s3.adjuntos.length === 1 && s3.estado === 'borrador' && /SP-0003 corregida/.test(await ultimoToast(che)), 'corregida: ahora lleva la orden de compra');
await abrirPanel(che, s3.id);
await enPanel(che, 'enviar');
await che.page.waitForSelector(`${hoja} #spUrgente`, { timeout: 5000 });
await che.page.click(`${hoja} #spUrgente`);
await accion(che, 'ok');
s3 = await sp('SP-0003');
ok(s3.estado === 'revision' && s3.urgente === true && s3.lote === 'LT-0002' && !s3.devolucion, 'sale sola, marcada urgente, en su propio lote y ya sin la marca de devuelta');
mq = await correos();
ok(mq.length === 5 && mq[4].to === GENTE.zuleika.email && mq[4].subject === 'URGENTE · Por revisar · SP-0003: PETROLEOS DELTA $85.24' && /con urgencia/.test(mq[4].text), `el correo lo dice en el asunto: ${mq[4]?.subject}`);
await zul.ir('/pagos/index.html?ver=mias', { esperar: 1800 });
ok(/Urgente/.test(await zul.texto('#spLista')) && (await zul.page.$$('#spLista [data-sp-id]')).length === 1, 'a quien revisa le sale arriba, con su etiqueta de urgente');
await zul.captura('08-telefono-urgente');

// ═══ 8) Nadie más entra, ni se salta un paso ═══════════════════════════════
console.log('\n8) Permisos');
ok(await llamar('marcos', { accion: 'guardar', datos: { beneficiario: 'Yo mismo', monto: 100, mediante: 'ach', concepto: 'Un pago' } }) === 'permission-denied', 'un técnico no prepara solicitudes');
ok(await llamar('cheila', { accion: 'revisar', ids: [s3.id] }) === 'failed-precondition', 'contabilidad no revisa lo que ella misma envió');
ok(await llamar('alberto', { accion: 'aprobar', ids: [s3.id] }) === 'failed-precondition', 'quien aprueba no se salta la revisión');
ok(await llamar('cheila', { accion: 'pagar', id: s2.id, fecha: '2099-01-01', referencia: '000445' }) === 'invalid-argument', 'la fecha de pago no puede ser futura');
ok(await llamar('cheila', { accion: 'anular', id: s1.id }) === 'failed-precondition', 'una pagada no se anula');
ok(await llamar('cheila', { accion: 'guardar', id: s2.id, datos: { beneficiario: 'OTRO', monto: 1, mediante: 'ach', concepto: 'Cambiada' } }) === 'failed-precondition', 'una ya aprobada no se cambia');
ok(await llamar('cheila', { accion: 'devolver', ids: [s3.id], motivo: 'porque sí' }) === 'failed-precondition', 'devolver es de quien revisa o aprueba');
ok((await sp('SP-0002')).beneficiario === 'CABLE & WIRELESS PANAMA' && (await sps()).length === 3, 'y ninguno de esos intentos cambió nada');
const mar = await abrir({ email: GENTE.marcos.email, viewport: 'telefono', carpeta: 'solicitudes-pago' });
await mar.ir('/pagos/index.html', { esperar: 2500 });
ok(!(await mar.page.evaluate(() => location.pathname)).startsWith('/pagos/'), 'un técnico no entra a la pantalla (vuelve al inicio)');
await mar.ir('/index.html', { esperar: 1500 });
ok(!/Solicitudes de pago/.test(await mar.texto('body')), 'ni ve la tarjeta en su inicio');
await che.ir('/index.html', { esperar: 1500 });
ok(/Solicitudes de pago/.test(await che.texto('body')), 'contabilidad sí la ve en su inicio');

// El Excel del mes, con las columnas para QuickBooks.
await che.ir('/pagos/index.html', { esperar: 1500 });
await che.page.$eval('#spExcel', b => b.click()); await che.quieto(500); // vive en el menu Mas
const xl = await che.page.evaluate(() => window.__excel);
const f1 = xl?.filas.find(f => f['N.º'] === 'SP-0001') || {};
ok(/^solicitudes-de-pago-\d{4}-\d{2}\.xlsx$/.test(xl?.archivo || '') && xl.filas.length === 3 && f1['Monto'] === 3373.16 && f1['N.º de factura'] === 'INV07105' && f1['Mes pagado'] === '2026-11'
  && f1['Referencia del banco'] === 'ACH-20261127-01' && f1['Revisó'] === 'Zuleika Diaz' && f1['Aprobó'] === 'Alberto Yohros' && f1['Vo.Bo.'] === 'Sr. Joseph Bettsack',
  `el Excel del mes trae fecha, monto, factura, mes pagado, referencia y quién firmó: ${xl?.archivo}`);

// ═══ 9) Varias de corrido y varios pagos de una vez ════════════════════════
console.log('\n9) "Guardar y hacer otra" y registrar varios pagos juntos');
await nueva(che, { benef: 'ENSA', cheque: true, concepto: 'Luz de la oficina noviembre', monto: '410.55', mes: '2026-11' });
ok((await botones(che)).join() === 'cancelar,otra,ok', `una nueva ofrece "Guardar y hacer otra": ${await botones(che)}`);
await che.page.click(`${hoja} [data-sheet-action="otra"]`);
await che.page.waitForFunction(() => { const b = document.querySelector('.modal-backdrop.open #spBenef'); return !!b && b.value === ''; }, { timeout: 10000 });
await che.quieto(400);
ok(/SP-0004 guardada como borrador\.$/.test(await ultimoToast(che)), `guarda y vuelve a abrir el formulario en blanco: "${await ultimoToast(che)}"`);
ok(await che.page.$eval(`${hoja} #spMes`, e => e.value) === '2026-11' && await che.page.$eval(`${hoja} [data-sp-med="cheque"]`, b => b.classList.contains('is-on')),
  'la siguiente hereda el mes y el "mediante" de la anterior');
await che.captura('11-escritorio-hacer-otra');
await llenarSP(che, { benef: 'IDAAN', concepto: 'Agua de la oficina noviembre', monto: '38.20' });
await accion(che, 'ok');
const s4 = await sp('SP-0004'), s5 = await sp('SP-0005');
ok(!!s4 && !!s5 && s4.beneficiario === 'ENSA' && s4.monto === 410.55 && s5.beneficiario === 'IDAAN' && s5.mediante === 'cheque' && s5.mes === '2026-11' && s4.estado === 'borrador' && s5.estado === 'borrador',
  `quedan las dos como borrador: ${s4?.numero} ${s4?.beneficiario} · ${s5?.numero} ${s5?.beneficiario}`);
ok((await che.page.$$('#spLista [data-sp-id]')).length === 2 && /2 solicitudes · \$448\.75/.test(await che.texto('#spLista')), 'y la lista queda en los borradores, con las dos');
// El resto del camino, por el servidor (ya lo recorrió la pantalla arriba).
await llamar('cheila', { accion: 'enviar', ids: [s4.id, s5.id] });
await llamar('zuleika', { accion: 'revisar', ids: [s4.id, s5.id] });
await llamar('alberto', { accion: 'aprobar', ids: [s4.id, s5.id] });
await llamar('cheila', { accion: 'vobo', ids: [s4.id, s5.id] });
await che.ir('/pagos/index.html', { esperar: 1800 });
await filtrar(che, 'por_pagar');
ok((await che.page.$$('#spLista [data-sp-id]')).length === 3, 'tres por pagar: la del cheque de antes y las dos nuevas');
await che.page.click('#spLista [data-sp-todas]'); await che.quieto(300);
ok((await botonesBarra(che)).join() === 'imprimir,cuadro,pagar', `marcadas las tres, la barra ofrece el cuadro y registrar el pago: ${await botonesBarra(che)}`);
await lote(che, 'pagar');
await che.page.waitForSelector(`${hoja} .sp-pago`, { timeout: 5000 });
ok((await che.page.$$(`${hoja} .sp-pago`)).length === 3 && /Registrar 3 pagos/.test(await che.texto(hoja)) && /3 solicitudes \(\$5,648\.75\)/.test(await che.texto(hoja)),
  'una sola ventana con las tres: una fecha y la referencia de cada una');
await accion(che, 'ok');
ok(/Falta la referencia/.test(await ultimoToast(che)), `sin las referencias no registra nada: "${await ultimoToast(che)}"`);
ok((await sps()).filter(x => x.estado === 'pagada').length === 1, 'y nada cambió');
await che.page.type(`${hoja} [data-pago="${s2.id}"] [data-pago-ref]`, '000446');
await che.page.click(`${hoja} #spPagoCopiar`);
ok((await che.page.$$eval(`${hoja} [data-pago-ref]`, is => is.map(x => x.value).join())) === '000446,000446,000446', '"Usar la primera referencia en todas" la copia (un solo lote del banco)');
await escribir(che, `${hoja} [data-pago="${s4.id}"] [data-pago-ref]`, '000447');
await escribir(che, `${hoja} [data-pago="${s5.id}"] [data-pago-ref]`, '000448');
await che.captura('12-escritorio-pagar-varias');
await che.page.click(`${hoja} [data-sheet-action="ok"]`); await che.quieto(2500, 20000);
const pagadas = (await sps()).filter(x => [s2.id, s4.id, s5.id].includes(x.id));
ok(pagadas.every(x => x.estado === 'pagada' && x.pago.metodo === 'cheque' && x.pago.por_uid === 'cheila') && pagadas.map(x => x.pago.referencia).join() === '000446,000447,000448'
  && new Set(pagadas.map(x => x.pago.fecha)).size === 1,
  `las tres quedan pagadas, cada una con su referencia y la misma fecha: ${pagadas.map(x => `${x.numero}:${x.estado}:${x.pago?.referencia}`).join(' | ')}`);
ok(/3 pagos registrados/.test(await ultimoToast(che)) && !(await che.page.$(hoja)), `y lo dice: "${await ultimoToast(che)}"`);
ok(await insignia(che, 'pagos') === '', `sin nada pendiente, el contador del menú se apaga: "${await insignia(che, 'pagos')}"`);

// ═══ 10) La que prepara quien revisa va directo a aprobación ═══════════════
// Zuleika, 2026-12-14: "al ser yo quien genera la solicitud, esta debería
// enviarse directamente a tu persona para aprobación".
console.log('\n10) Zuleika prepara y envía: no se revisa a sí misma');
const z1 = await llamar('zuleika', { accion: 'guardar', datos: { beneficiario: 'DHL EXPRESS', monto: 182.4, mediante: 'ach', concepto: 'Gastos de aduana awb 2745618455', mes: '2026-12' } });
await zul.ir('/pagos/index.html', { esperar: 1800 });
await filtrar(zul, 'borrador');
await abrirTarjeta(zul, z1.id);
ok(/Enviar a aprobación/.test(await zul.texto(hoja)) && !/Enviar a revisión/.test(await zul.texto(hoja)), 'a quien revisa, el botón le dice "Enviar a aprobación"');
await accion(zul, 'enviar');
ok(/ya revisadas/.test((await zul.texto(hoja)).replace(/\s+/g, ' ')) && /a Alberto Yohros le llega un correo/.test((await zul.texto(hoja)).replace(/\s+/g, ' ')), 'antes de enviar explica que van ya revisadas y a quién le llega');
const antesZ = (await correos()).length;
await accion(zul, 'ok');
ok(/a aprobación\.$/.test(await ultimoToast(zul)), `y lo confirma: "${await ultimoToast(zul)}"`);
const z1d = await sp(z1.numero);
ok(z1d.estado === 'aprobacion' && z1d.envio?.por_uid === 'zuleika' && z1d.revision?.por_uid === 'zuleika' && z1d.revision?.al_enviar === true
  && z1d.revision.codigo !== z1d.envio.codigo && z1d.historial.some(h => h.accion === 'enviada a aprobación') && z1d.historial.some(h => h.accion === 'revisada'),
  `queda esperando a Alberto, revisada con la firma de Zuleika (su propio código): ${z1d.estado}`);
const nuevosZ = (await correos()).slice(antesZ);
ok(nuevosZ.length === 1 && nuevosZ[0].to === GENTE.alberto.email && !nuevosZ[0].cc && /^Por aprobar · SP-\d+: DHL EXPRESS/.test(nuevosZ[0].subject) && /ya va revisada/.test(nuevosZ[0].preheader),
  `un solo correo, a Alberto y no a Zuleika: ${nuevosZ.map(c => `${c.to} «${c.subject}»`).join(' | ')}`);
const antesAp = (await correos()).length;
await llamar('alberto', { accion: 'aprobar', ids: [z1.id] });
const nuevosAp = (await correos()).slice(antesAp);
ok(nuevosAp.length === 1 && nuevosAp[0].to === GENTE.cheila.email && !nuevosAp[0].cc && /^Aprobada · SP-\d+: DHL EXPRESS/.test(nuevosAp[0].subject),
  `aprobada, el correo va a contabilidad y no a quien revisa: ${nuevosAp.map(c => `${c.to} «${c.subject}»`).join(' | ')}`);
{
  await zul.ir('/pagos/index.html?ver=mias', { esperar: 1500 });
  const lista = () => zul.page.$$eval('#spLista [data-sp-id]', els => els.map(e => e.dataset.spId));
  await zul.page.evaluate(() => document.querySelector('#spFiltros [data-f="mias"]').click());
  await zul.quieto(400);
  ok(await zul.page.$eval('#spFiltros [data-f="mias"]', b => b.classList.contains('active')) && !(await lista()).includes(z1.id), 'aprobada, sale de "Me tocan" de quien revisa');
  await zul.page.evaluate(() => document.querySelector('#spFiltros [data-f="aprobada"]').click());
  await zul.quieto(400);
  ok((await lista()).includes(z1.id), 'y la encuentra en "Por Vo.Bo."');
}
ok((await sp(z1.numero)).estado === 'aprobada', 'y Alberto la aprueba como cualquier otra');
// Lo de contabilidad sigue igual: pasa por la revisión de Zuleika.
const c1 = await llamar('cheila', { accion: 'guardar', datos: { beneficiario: 'ENSA', monto: 120.5, mediante: 'ach', concepto: 'Luz de diciembre', mes: '2026-12' } });
await llamar('cheila', { accion: 'enviar', ids: [c1.id] });
ok((await sp(c1.numero)).estado === 'revision', 'la que envía contabilidad sigue yendo a revisión');

// Las hojas, a la vista (para revisar cómo quedan impresas).
const visor = await che.page.browser().newPage();
await visor.setViewport({ width: 900, height: 1100 });
await visor.setContent(htmlLote, { waitUntil: 'load' });
await visor.screenshot({ path: 'C:/Projects/cecomunica-service-orders/docs/auditoria-modulos/capturas/solicitudes-pago/09-hojas-del-lote.png', fullPage: true });
await visor.close();

// El inicio: las dos tarjetas en prueba llevan el chip, y ninguna otra.
await che.ir('/index.html', { esperar: 2500 });
const chips = await che.page.$$eval('#gridModulos .mcard', cs => cs.filter(c => c.querySelector('.beta-chip')).map(c => c.dataset.mod).join('|'));
// Plataforma también lo lleva desde el 2026-12-08 (f6541320, lo pidió Alberto).
ok(chips === 'plataforma|caja|pagos|compras', `en el inicio el chip Beta sale en Plataforma, Caja menuda, Solicitudes de pago y Compras (${chips})`);
await che.captura('10-inicio-beta');

const errs = [che, albE, zul, alb, mar].flatMap(s => s.errores).filter(e => !/favicon/.test(e));
ok(errs.length === 0, `sin errores de consola${errs.length ? ': ' + errs.slice(0, 6).join(' ‖ ') : ''}`);

for (const s of [che, albE, zul, alb, mar]) await s.cerrar();
console.log(fallos ? `\n${fallos} FALLAS` : '\nSOLICITUDES DE PAGO: recorrido completo OK');
process.exit(fallos ? 1 : 0);

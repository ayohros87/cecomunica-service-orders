// Bóveda de claves PoC en el navegador (2026-12-07):
//   1. administración, Base PoC: la llave de la fila abre el cajón; con la
//      función sin desplegar dice "todavía no está activada"; generar, copiar
//      (la clave va al portapapeles sin pasar por el HTML), ver/ocultar, rotar
//      con motivo, copiar una versión vieja y volver a ella;
//   2. el navegador no lee la bóveda ni siquiera como administración;
//   3. un técnico operativo fuera de la lista no ve la llave; dentro de la
//      lista la abre desde el ⋯ de SU orden, copia, y no puede rotar ni volver
//      atrás; el rastro dice quién y desde qué orden;
//   4. Auditoría muestra las consultas y los cambios, nunca una clave.
//
// La callable `clavePoc` no corre en el emulador de functions (levantarlo
// dispara todos los triggers del proyecto): este script sirve el protocolo de
// las callables con el núcleo REAL (`ejecutar`) contra el Firestore del
// emulador y una llave maestra de un solo uso, en memoria.
//
// Corre contra el emulador sembrado (auth, firestore, hosting) con
// `npm run build` hecho:
//   node tools/emulador-almacen/emu-test-clave-poc.mjs
import http from 'node:http';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { abrir, USUARIOS, FS_HOST, BASE } from './emu-lib.mjs';

const PROYECTO = 'cecomunica-service-orders';
const PUERTO = Number(process.env.PUERTO_CALLABLE || 5055);
process.env.FIRESTORE_EMULATOR_HOST = FS_HOST;
process.env.GCLOUD_PROJECT = PROYECTO;
const require = createRequire(new URL('../../functions/index.js', import.meta.url));
const admin = require('firebase-admin');
admin.initializeApp({ projectId: PROYECTO });
const db = admin.firestore();
const { ejecutar } = require('./src/callable/clavePoc.js');
const SECRETO = crypto.randomBytes(32).toString('base64');

const fallos = [];
const ok = (cond, msg) => { console.log((cond ? 'OK     ' : 'FALLA  ') + msg); if (!cond) fallos.push(msg); };
const CLIENTE = process.env.CLIENTE || 'unidad mo';
const ALFABETO = /^[A-HJ-NP-Za-km-z2-9]{16}$/;

// ── La callable, servida a mano ───────────────────────────────────────────
let sinDesplegar = false;
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const srv = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); res.end(); return; }
  let cuerpo = ''; for await (const c of req) cuerpo += c;
  if (sinDesplegar) { res.writeHead(404, { ...CORS, 'Content-Type': 'text/html' }); res.end('<h1>Not Found</h1>'); return; }
  try {
    const token = String(req.headers.authorization || '').replace(/^Bearer /, '');
    const t = JSON.parse(Buffer.from(token.split('.')[1] || '', 'base64url').toString() || '{}');
    const uid = t.user_id || t.sub;
    if (!uid) throw Object.assign(new Error('Inicia sesión.'), { httpErrorCode: { status: 401 }, toJSON: () => ({ status: 'UNAUTHENTICATED', message: 'Inicia sesión.' }) });
    const u = (await db.collection('usuarios').doc(uid).get()).data() || {};
    const { accion, ...datos } = JSON.parse(cuerpo || '{}').data || {};
    const result = await ejecutar({
      actor: { uid, email: t.email || '', rol: u.rol || '', nombre: u.nombre || '', activo: u.activo },
      accion, datos, secreto: SECRETO,
    });
    res.writeHead(200, { ...CORS, 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ result }));
  } catch (e) {
    const j = typeof e.toJSON === 'function' ? e.toJSON() : { status: 'INTERNAL', message: 'INTERNAL' };
    if (!e.toJSON) console.error('       callable:', e);
    res.writeHead(e.httpErrorCode?.status || 500, { ...CORS, 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: j }));
  }
});
await new Promise(r => srv.listen(PUERTO, '127.0.0.1', r));

const rastro = async (clienteId) => (await db.collection('poc_claves_audit').where('cliente_id', '==', clienteId).get()).docs.map(d => d.data());
const limpiar = async (clienteId) => {
  await db.recursiveDelete(db.collection('poc_credenciales').doc(clienteId));
  const q = await db.collection('poc_claves_audit').where('cliente_id', '==', clienteId).get();
  await Promise.all(q.docs.map(d => d.ref.delete()));
};
const lectores = (lista) => db.collection('empresa').doc('config').set({ poc_claves_lectores: lista }, { merge: true });

// Cada página: la callable apunta a este script y se anota lo que de verdad
// llegó al portapapeles (solo si el navegador aceptó la escritura).
// `window.__fallaCopia = n` hace fallar las próximas n escrituras, como cuando
// el navegador no deja copiar fuera del toque.
const preparar = async (s) => {
  await s.browser.defaultBrowserContext().overridePermissions(BASE, ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']);
  await s.page.evaluateOnNewDocument(() => {
    window.__copiado = []; window.__fallaCopia = 0;
    const o = navigator.clipboard && navigator.clipboard.writeText.bind(navigator.clipboard);
    if (o) navigator.clipboard.writeText = (t) => {
      if (window.__fallaCopia > 0) { window.__fallaCopia -= 1; return Promise.reject(new DOMException('negado', 'NotAllowedError')); }
      return o(t).then(() => { window.__copiado.push(String(t)); });
    };
  });
};
const apuntar = (s) => s.page.evaluate((puerto) => { firebase.functions().useEmulator('127.0.0.1', puerto); }, PUERTO);
const cajon = (p) => p.evaluate(() => document.querySelector('[data-clave-cuerpo]')?.innerText || '');
const enmascarada = (p) => p.evaluate(() => document.querySelector('[data-clave-texto]')?.textContent || '');
const copiado = (p) => p.evaluate(() => window.__copiado[window.__copiado.length - 1] || '');
const esperarCajon = (p, re, timeout = 15000) => p.waitForFunction((src) => new RegExp(src).test(document.querySelector('[data-clave-cuerpo]')?.innerText || ''), { timeout }, re.source);
const accion = async (s, nombre, sel = '') => { await s.page.click(`[data-clave-cuerpo] [data-clave-accion="${nombre}"]${sel}`); await s.quieto(700, 15000); };
const motivo = async (s, texto) => {
  await s.page.waitForSelector('[data-role="prompt-input"]', { timeout: 5000 });
  await s.page.type('[data-role="prompt-input"]', texto);
  await s.page.evaluate(() => { const i = document.querySelector('[data-role="prompt-input"]'); i.closest('.overlay, .modal-backdrop, .modal').querySelector('[data-action="confirm"]').click(); });
  await s.quieto(900, 15000);
};

await lectores([]);

// ── 1. Administración, Base PoC ───────────────────────────────────────────
let s = await abrir({ email: USUARIOS.admin, carpeta: 'clave-poc' });
let p = s.page;
await preparar(s);
await s.ir('/POC/index.html', { esperar: 1500 });
await apuntar(s);
ok(await p.evaluate(() => document.documentElement.classList.contains('puede-clave-poc')), 'administración: la página destapa las llaves');

await p.type('#filtroValor', CLIENTE);
await p.waitForFunction(() => /en la búsqueda/.test(document.getElementById('resumenEquiposTop')?.textContent || ''), { timeout: 90000 });
await s.quieto(800);
const fila = await p.evaluate(() => {
  const r = [...document.querySelectorAll('#devicesTable tr[data-id]')].find(x => x.querySelector('.solo-clave-poc'));
  if (!r) return null;
  const d = PocList._docsPorId.get(r.dataset.id) || {};
  const b = r.querySelector('.solo-clave-poc');
  return { id: r.dataset.id, clienteId: d.cliente_id, cliente: d.cliente, visible: getComputedStyle(b).display !== 'none', filas: document.querySelectorAll('#devicesTable tr[data-id]').length, llaves: document.querySelectorAll('#devicesTable .solo-clave-poc').length };
});
ok(fila && fila.clienteId && fila.visible, `cada fila con cliente trae su llave (${fila?.llaves} de ${fila?.filas} filas) y se ve`);
if (!fila) { console.error('sin fila con llave; no se puede seguir'); await s.cerrar(); srv.close(); process.exit(1); }
const CLI = fila.clienteId;
await limpiar(CLI);
await db.collection('poc_claves_limite').doc((await admin.auth().getUserByEmail(USUARIOS.admin)).uid).delete();

const abrirLlave = async () => {
  await p.evaluate((id) => { [...document.querySelectorAll('#devicesTable tr[data-id]')].find(r => r.dataset.id === id).querySelector('.solo-clave-poc').click(); }, fila.id);
  await p.waitForSelector('[data-clave-cuerpo]', { timeout: 5000 });
  await s.quieto(700, 15000);
};

sinDesplegar = true;
await abrirLlave();
ok(/todavía no está activada/.test(await cajon(p)), 'con la función sin desplegar el cajón lo dice en claro y ofrece reintentar');
ok(await p.evaluate(() => document.querySelector('.modal-backdrop.is-drawer') != null), 'se abre como cajón lateral, con la lista detrás');
sinDesplegar = false;
await accion(s, 'reintentar');
await esperarCajon(p, /todavía no tiene clave propia/);
ok(await p.$('[data-clave-accion="generar"]') != null, 'cliente sin clave: lo dice y administración puede generarla');
await s.captura('01-sin-clave');

await accion(s, 'generar');
// Este cliente ya tiene radios: una sola clave por cliente, así que avisa antes (2026-12-22).
const confirmar = await p.evaluate(() => { const b = [...document.querySelectorAll('[data-action="confirm"]')].pop(); const m = b?.closest('.modal'); const t = m?.innerText || ''; b?.click(); return t; });
ok(/en servicio con la clave de siempre/.test(confirmar) && /reprogramar todos sus radios/.test(confirmar), 'cliente con radios: antes de generar avisa que hay que cambiarlos todos');
await esperarCajon(p, /Versión\s+1/);
ok(/^•+$/.test(await enmascarada(p)), 'recién generada la clave NO se muestra: sigue enmascarada');
ok((await copiado(p)) === '', 'generar no copia ni devuelve la clave');

await accion(s, 'copiar');
await esperarCajon(p, /Copiar de nuevo/);
const v1 = await copiado(p);
ok(ALFABETO.test(v1), 'Copiar clave: 16 caracteres sin 0 O 1 l I en el portapapeles');
ok(/^•+$/.test(await enmascarada(p)) && !(await p.evaluate((k) => document.documentElement.innerHTML.includes(k), v1)), 'copiar no la pone en pantalla ni en el HTML');
ok((await p.evaluate(() => navigator.clipboard.readText())) === v1, 'el portapapeles del sistema tiene esa misma clave');
await accion(s, 'copiar');
ok((await rastro(CLI)).filter(r => r.accion === 'CLAVE_POC_VER').length === 1, 'volver a copiarla dentro de los 5 minutos no gasta otra consulta');
await s.captura('02-copiada');

await accion(s, 'ver');
ok((await enmascarada(p)) === v1 && /Se oculta sola en \d+ s/.test(await cajon(p)), 'Ver la muestra con cuenta regresiva');
await s.captura('03-a-la-vista');
await accion(s, 'ocultar');
ok(/^•+$/.test(await enmascarada(p)) && !(await p.evaluate((k) => document.documentElement.innerHTML.includes(k), v1)), 'Ocultar la saca de la pantalla y del HTML');

// El navegador no deja copiar sola: la clave se muestra y el segundo toque copia.
await p.evaluate(() => { window.__fallaCopia = 1; window.__copiado.length = 0; });
await accion(s, 'copiar');
ok((await copiado(p)) === '' && (await enmascarada(p)) === v1 && /no dejó copiarla sola/.test(await cajon(p)),
  'si el navegador niega el portapapeles, la clave queda a la vista y pide volver a tocar');
await accion(s, 'copiar');
ok((await copiado(p)) === v1 && /Clave copiada/.test(await cajon(p)) && !/no dejó copiarla/.test(await cajon(p)), 'el segundo toque sí copia y el cajón lo confirma');
await accion(s, 'ocultar');

await p.click('[data-clave-cuerpo] [data-clave-accion="rotar"]');
await motivo(s, 'Prueba: salió un técnico que la conocía');
await esperarCajon(p, /Versión\s+2\s/);
ok(/Clave rotada/.test(await cajon(p)) && /Versión 1/.test(await cajon(p)), 'rotar pide motivo, deja la versión 2 vigente y la 1 en el historial');
await accion(s, 'copiar');
const v2 = await copiado(p);
ok(ALFABETO.test(v2) && v2 !== v1, 'la clave rotada es otra');

await accion(s, 'copiar-version', '[data-version="1"]');
ok((await copiado(p)) === v1 && /versión 1, no la vigente/.test(await cajon(p)), 'la clave vieja sigue guardada: se copia y el cajón avisa que no es la vigente');
await s.captura('04-historial');

await p.click('[data-clave-cuerpo] [data-clave-accion="revertir"][data-version="1"]');
await motivo(s, 'Prueba: el servidor nunca se cambió');
await esperarCajon(p, /Versión\s+3\s/);
await accion(s, 'copiar');
ok((await copiado(p)) === v1, 'volver a la versión 1 crea la versión 3 con la misma clave');
const hist = await p.evaluate(() => [...document.querySelectorAll('[data-clave-cuerpo] li strong')].map(x => x.textContent.trim()));
ok(['Versión 3', 'Versión 2', 'Versión 1'].every(v => hist.includes(v)), `el historial conserva todo (${hist.join(', ')})`);
await s.captura('05-revertida');

const directo = await p.evaluate(async (id) => {
  const db = firebase.firestore(); const r = {};
  for (const [k, ref] of [['bóveda', db.collection('poc_credenciales').doc(id)], ['versión', db.collection('poc_credenciales').doc(id).collection('versiones').doc('v1')]]) {
    try { await ref.get(); r[k] = 'LEYÓ'; } catch (e) { r[k] = e.code; }
  }
  return r;
}, CLI);
ok(directo['bóveda'] === 'permission-denied' && directo['versión'] === 'permission-denied', 'ni administración lee la bóveda directo desde el navegador');

// "Copiada" se dice dentro del cajón: un aviso flotante taparía la X y el
// nombre del cliente (salen arriba a la derecha).
const xLibre = await p.evaluate(() => { const b = document.querySelector('.modal-backdrop.is-drawer .modal-close'); const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); });
ok(xLibre && !(await s.toasts()).length, 'copiar no lanza avisos flotantes: la X y el nombre del cliente quedan libres');
await p.click('.modal-backdrop.is-drawer .modal-close');
await s.quieto(500);
ok(await p.$('[data-clave-cuerpo]') == null, 'el cajón cierra');
// Base PoC trae modales fijos (cerrados) en la página: al cerrar el cajón el
// scroll quedaba bloqueado (Alberto, 2026-12-07).
ok(await p.evaluate(() => document.body.style.overflow === ''), 'al cerrar, la lista vuelve a tener scroll');
const erroresAdmin = s.errores.filter(e => !/404|Failed to load resource/.test(e));
ok(erroresAdmin.length === 0, `sin errores de consola en Base PoC${erroresAdmin.length ? ': ' + erroresAdmin.join(' | ') : ''}`);

// ── 2. Auditoría ──────────────────────────────────────────────────────────
await s.ir('/admin/auditoria.html?tipo=clave_poc', { esperar: 2500 });
const audit = await s.texto('#timeline');
ok(/Generar clave PoC/.test(audit) && /Rotar clave PoC/.test(audit) && /Volver a una clave PoC anterior/.test(audit) && /Consultar clave PoC/.test(audit) && /Consultar una clave PoC anterior/.test(audit),
  'Auditoría lista generar, consultar, consultar anterior, rotar y volver atrás');
ok(/motivo: Prueba: salió un técnico/.test(audit), 'con el motivo escrito');
ok(![v1, v2].some(k => audit.includes(k)) && !(await p.evaluate((ks) => ks.some(k => document.documentElement.innerHTML.includes(k)), [v1, v2])), 'y sin ninguna clave');
await s.captura('06-auditoria');
await s.ir('/admin/config.html', { esperar: 2000 });
ok(/Ver claves PoC/.test(await s.texto()), 'Configuración trae la lista "Ver claves PoC"');
await s.cerrar();

// ── 3. El técnico, desde su orden ─────────────────────────────────────────
const TEC = process.env.TECNICO || USUARIOS.tecnico_operativo;
const tecUid = (await admin.auth().getUserByEmail(TEC)).uid;
await db.collection('poc_claves_limite').doc(tecUid).delete();
s = await abrir({ email: TEC, carpeta: 'clave-poc' }); p = s.page;
await preparar(s);
await s.ir('/ordenes/index.html', { esperar: 2500 });
const itemTec = () => p.evaluate(() => {
  const it = [...document.querySelectorAll('.overflow-menu-item[data-action="clave-poc"]')];
  return { hay: it.length, ordenId: it[0]?.dataset.ordenId || null, clienteId: it[0]?.dataset.clienteId || null, clase: document.documentElement.classList.contains('puede-clave-poc') };
});
let it = await itemTec();
const ordenes = await p.evaluate(() => (window.APP?.state?.orders || []).length);
console.log(`       ${TEC}: ${ordenes} órdenes en la bandeja, ${it.hay} con el ítem pintado`);
const visibles = await p.evaluate(() => [...document.querySelectorAll('.solo-clave-poc')].filter(e => getComputedStyle(e).display !== 'none').length);
ok(!it.clase && visibles === 0, 'técnico fuera de la lista: ninguna llave a la vista');
if (it.ordenId) {
  // La ficha lateral rehace los botones del ⋯: perdía la marca que la esconde (2026-12-22).
  await s.ir(`/ordenes/index.html?ficha=${it.ordenId}`, { esperar: 2500 });
  const enFicha = await p.evaluate(() => { const b = document.querySelector('.of-drawer [data-action="clave-poc"]'); return { ficha: !!document.querySelector('.of-drawer'), hay: !!b, ve: !!b && getComputedStyle(b).display !== 'none' }; });
  ok(enFicha.ficha && enFicha.hay && !enFicha.ve, 'ni en la ficha lateral de la orden');
}

await lectores([TEC.toUpperCase()]);          // la lista se compara en minúsculas
// La configuración va con memo de sesión (30 min, se refresca en segundo
// plano): el cambio de la lista entra a la SEGUNDA carga de la página.
await s.ir('/ordenes/index.html', { esperar: 2500 });
await s.ir('/ordenes/index.html', { esperar: 2500 });
await apuntar(s);
it = await itemTec();
ok(it.clase, 'técnico en la lista: la página destapa la llave');
if (!it.hay) {
  ok(false, `la bandeja de ${TEC} no tiene órdenes con cliente en el emulador; correr con TECNICO=<correo>`);
} else {
  const CLI2 = it.clienteId;
  if (CLI2 !== CLI) await limpiar(CLI2);
  await p.click(`.overflow-menu-btn[data-orden-id="${it.ordenId}"]`);
  await s.quieto(400);
  const visible = await p.evaluate((id) => { const e = document.querySelector(`#overflow-menu-${CSS.escape(id)} [data-action="clave-poc"]`); return !!e && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().height > 0; }, it.ordenId);
  ok(visible, `el ⋯ de la orden ${it.ordenId} trae "Clave PoC del cliente"`);
  await s.captura('07-menu-orden');
  await p.evaluate((id) => document.querySelector(`#overflow-menu-${CSS.escape(id)} [data-action="clave-poc"]`).click(), it.ordenId);
  await p.waitForSelector('[data-clave-cuerpo]', { timeout: 5000 });
  await s.quieto(700, 15000);
  if (CLI2 !== CLI) {
    ok(/todavía no tiene clave propia/.test(await cajon(p)) && await p.$('[data-clave-accion="generar"]') == null,
      'cliente sin clave: el técnico lo ve y NO puede generarla');
    const adminUid = (await admin.auth().getUserByEmail(USUARIOS.admin)).uid;
    await ejecutar({ actor: { uid: adminUid, email: USUARIOS.admin, rol: 'administrador', nombre: 'Prueba', activo: true }, accion: 'generar', datos: { clienteId: CLI2 }, secreto: SECRETO });
    await p.keyboard.press('Escape');
    await s.quieto(400);
    await p.click(`.overflow-menu-btn[data-orden-id="${it.ordenId}"]`);
    await p.evaluate((id) => document.querySelector(`#overflow-menu-${CSS.escape(id)} [data-action="clave-poc"]`).click(), it.ordenId);
    await p.waitForSelector('[data-clave-cuerpo]', { timeout: 5000 });
  }
  await esperarCajon(p, /Copiar clave/);
  ok(await p.$('[data-clave-accion="rotar"]') == null && await p.$('[data-clave-accion="revertir"]') == null, 'el técnico no ve Rotar ni "Volver a esta clave"');
  ok(/con tu nombre y esta orden/.test(await cajon(p)), 'el cajón avisa que la consulta queda con su nombre y la orden');
  await accion(s, 'copiar');
  await esperarCajon(p, /Copiar de nuevo/);
  const kTec = await copiado(p);
  ok(ALFABETO.test(kTec), 'el técnico copia la clave desde la orden');
  const filaR = (await rastro(CLI2)).find(r => r.accion === 'CLAVE_POC_VER' && r.actor_uid === tecUid);
  ok(filaR && filaR.orden_id === it.ordenId && filaR.actor_email === TEC.toLowerCase(), `el rastro dice quién y desde qué orden (${filaR?.orden_id})`);
  ok(!JSON.stringify(await rastro(CLI2)).includes(kTec), 'el rastro no trae la clave');
  await s.captura('08-tecnico-cajon');
  const negado = await p.evaluate(async (id) => { try { await firebase.functions().httpsCallable('clavePoc')({ accion: 'rotar', clienteId: id, motivo: 'intento' }); return 'PASÓ'; } catch (e) { return e.code; } }, CLI2);
  ok(negado === 'functions/permission-denied', 'aunque llame la función a mano, rotar se le niega');
  ok((await rastro(CLI2)).some(r => r.accion === 'CLAVE_POC_DENEGADA' && r.actor_uid === tecUid), 'y la negativa queda en el rastro');
  if (CLI2 !== CLI) await limpiar(CLI2);
}
const erroresTec = s.errores.filter(e => !/403|Failed to load resource/.test(e));
ok(erroresTec.length === 0, `sin errores de consola en Órdenes${erroresTec.length ? ': ' + erroresTec.join(' | ') : ''}`);
await s.cerrar();

// ── Dejar el emulador como estaba ─────────────────────────────────────────
await limpiar(CLI);
await lectores([]);
srv.close();
console.log(fallos.length ? `\n${fallos.length} FALLA(S):\n  - ${fallos.join('\n  - ')}` : '\nTODO OK');
process.exit(fallos.length ? 1 : 0);

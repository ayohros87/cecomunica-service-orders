// Solicitudes a plataforma en el navegador (2026-12-07): el recorrido que
// antes iba por correo, con los tres que intervienen.
//   1. Recepción, Base PoC: marca dos radios → "Pedir a plataforma" → la
//      solicitud nace con la tabla y el aviso va a quien atiende la plataforma;
//      pedir lo mismo otra vez se rechaza.
//   2. Plataforma (Victor), Plataforma PoC desde el enlace del correo: la ve en
//      "Me tocan", copia la tabla y la marca procesada corrigiendo el nombre
//      de un grupo (cambia la Base PoC); el aviso va a Taller y a quien pidió.
//   3. Técnico, su orden de PROGRAMACIÓN: la hoja de programación con Unit ID,
//      nombre y grupos; "No coincide" va directo a plataforma (copia a quien
//      pidió). Plataforma corrige; el técnico marca "Coincide" y se cierra.
//   4. Recepción la ve cerrada con su historial; un vendedor no entra.
//
// La callable no corre en el emulador de functions (levantarlo dispara todos
// los triggers): este script sirve el protocolo con el núcleo REAL
// (`ejecutar`) contra el Firestore del emulador.
//
// Corre contra el emulador sembrado (auth, firestore, hosting) con
// `npm run build` hecho:
//   node tools/emulador-almacen/emu-test-plataforma.mjs
import http from 'node:http';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { abrir, USUARIOS, FS_HOST } from './emu-lib.mjs';

const PROYECTO = 'cecomunica-service-orders';
const PUERTO = Number(process.env.PUERTO_CALLABLE || 5056);
process.env.FIRESTORE_EMULATOR_HOST = FS_HOST;
process.env.GCLOUD_PROJECT = PROYECTO;
const require = createRequire(new URL('../../functions/index.js', import.meta.url));
const admin = require('firebase-admin');
admin.initializeApp({ projectId: PROYECTO });
const db = admin.firestore();
const { ejecutar } = require('./src/callable/solicitudesPlataforma.js');

const fallos = [];
const ok = (cond, msg) => { console.log((cond ? 'OK     ' : 'FALLA  ') + msg); if (!cond) fallos.push(msg); };
const CLIENTE = process.env.CLIENTE || 'unidad mo';
const VICTOR = 'victor.mariche@cecomunica.com';
const CAPTURAS = process.env.CAPTURAS || '';
const ORDEN = '2099120701';
const GRUPO_MAL = 'ZZ-EMU (mal escrito)';
const GRUPO_BIEN = 'ZZ-EMU BIEN';

// ── La callable, servida a mano ───────────────────────────────────────────
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const srv = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); res.end(); return; }
  let cuerpo = ''; for await (const c of req) cuerpo += c;
  try {
    const token = String(req.headers.authorization || '').replace(/^Bearer /, '');
    const t = JSON.parse(Buffer.from(token.split('.')[1] || '', 'base64url').toString() || '{}');
    const uid = t.user_id || t.sub;
    const u = uid ? ((await db.collection('usuarios').doc(uid).get()).data() || {}) : {};
    const { accion, ...datos } = JSON.parse(cuerpo || '{}').data || {};
    const result = await ejecutar({ actor: { uid, email: t.email || '', rol: u.rol || '', nombre: u.nombre || '' }, accion, datos });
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

const apuntar = (s) => s.page.evaluate((puerto) => { firebase.functions().useEmulator('127.0.0.1', puerto); }, PUERTO);
const foto = async (s, nombre) => { if (CAPTURAS) { fs.mkdirSync(CAPTURAS, { recursive: true }); await s.page.screenshot({ path: `${CAPTURAS}/${nombre}.png` }); } };
const esperarToast = async (p, fuente) => {
  try { await p.waitForFunction((f) => (window.__toasts || []).some(t => new RegExp(f).test(t.msg)), { timeout: 20000 }, fuente); return true; } catch (_) { return false; }
};
const sinErrores = (s, donde) => {
  // El rechazo esperado (pedir dos veces) deja su 409 y su mensaje en la consola.
  const e = s.errores.filter(x => !/favicon|ERR_BLOCKED|net::ERR_FAILED.*fonts|preload|status of 409|already-exists/i.test(x));
  ok(!e.length, `${donde}: sin errores de consola${e.length ? ' → ' + e.slice(0, 3).join(' | ') : ''}`);
};
const hoja = (p) => p.evaluate(() => document.querySelector('.modal-backdrop.open .modal')?.innerText || '');
const pulsar = (p, accion) => p.evaluate((a) => { const m = [...document.querySelectorAll('.modal-backdrop.open')].pop(); m.querySelector(`[data-sheet-action="${a}"]`).click(); }, accion);
const sol = async (id) => (await db.collection('solicitudes_plataforma').doc(id).get()).data();
const correos = async (id) => (await db.collection('mail_queue').where('meta.id', '==', id).get()).docs.map(d => d.data());

// ── Limpieza de corridas anteriores ───────────────────────────────────────
for (const c of ['solicitudes_plataforma']) for (const d of (await db.collection(c).get()).docs) await d.ref.delete();
for (const d of (await db.collection('mail_queue').where('meta.source', '==', 'solicitudes_plataforma').get()).docs) await d.ref.delete();
await db.collection('contadores').doc('solicitudes_plataforma').delete();
await db.collection('ordenes_de_servicio').doc(ORDEN).delete();
await db.collection('empresa').doc('config').set({ plataforma_responsables: [VICTOR.toUpperCase()] }, { merge: true });

// ── 1. Recepción, Base PoC ────────────────────────────────────────────────
let s = await abrir({ email: USUARIOS.recepcion, carpeta: 'plataforma' });
let p = s.page;
p.on('response', r => { if (r.status() >= 400 && !/favicon/.test(r.url())) console.log('       HTTP', r.status(), r.url().slice(0, 140)); });
await s.ir('/POC/index.html', { esperar: 1500 });
await apuntar(s);
ok(await p.evaluate(() => !!document.getElementById('btnPedirPlataforma')), 'Recepción: la Base PoC trae el botón "Pedir a plataforma"');

await p.click('#btnPedirPlataforma');
ok(await esperarToast(p, 'Marca los radios'), 'sin radios marcados avisa qué falta');

await p.type('#filtroValor', CLIENTE);
await p.waitForFunction(() => /en la búsqueda/.test(document.getElementById('resumenEquiposTop')?.textContent || ''), { timeout: 90000 });
await s.quieto(800);
const elegidos = await p.evaluate(() => [...document.querySelectorAll('#devicesTable tr[data-id]')]
  .map(r => ({ id: r.dataset.id, d: PocList._docsPorId.get(r.dataset.id) || {} }))
  .filter(x => x.d.deleted !== true && x.d.cliente_id && String(x.d.unit_id || '').trim() && x.d.serial)
  .slice(0, 2).map(x => ({ id: x.id, serial: x.d.serial, unit_id: String(x.d.unit_id), cliente_id: x.d.cliente_id, grupos: x.d.grupos || [] })));
if (elegidos.length < 2) { console.error('no hay dos radios con Unit ID para', CLIENTE); await s.cerrar(); srv.close(); process.exit(1); }
const antes = Object.fromEntries(await Promise.all(elegidos.map(async e => [e.id, (await db.collection('poc_devices').doc(e.id).get()).data().grupos || []])));
// Un grupo "mal escrito" en los dos, para que plataforma lo corrija.
for (const e of elegidos) await db.collection('poc_devices').doc(e.id).update({ grupos: [...antes[e.id].filter(g => !/^ZZ-EMU/.test(g)), GRUPO_MAL] });
const restaurar = async () => { for (const e of elegidos) await db.collection('poc_devices').doc(e.id).update({ grupos: antes[e.id] }); };

await p.evaluate((ids) => {
  document.querySelectorAll('#devicesTable tr[data-id]').forEach(r => { const cb = r.querySelector('.seleccion-sim'); if (cb) cb.checked = ids.includes(r.dataset.id); });
  PocList.actualizarSeleccion();
}, elegidos.map(e => e.id));
await p.click('#btnPedirPlataforma');
await p.waitForSelector('.modal-backdrop.open #plPedNota', { timeout: 10000 });
let txt = await hoja(p);
ok(/Pedir a plataforma/.test(txt) && /Crear los 2 IDs/.test(txt), 'el diálogo ofrece crear los 2 IDs o pedir un cambio');
ok(elegidos.every(e => txt.includes(e.serial) && txt.includes(e.unit_id)) && txt.includes(GRUPO_MAL), 'y enseña la tabla tal como está en la Base PoC (serial, Unit ID, grupos)');
await foto(s, '01-pedir');
// Un cambio sin decir qué: no deja.
await p.evaluate(() => { document.querySelector('input[name="plTipo"][value="cambio"]').click(); });
await pulsar(p, 'ok');
ok(await esperarToast(p, 'qué hay que cambiar'), 'un cambio sin decir qué hay que cambiar no se envía');
await p.evaluate(() => { document.querySelector('input[name="plTipo"][value="crear"]').click(); });
await p.type('#plPedNota', 'Se entrega el miércoles');
await pulsar(p, 'ok');
ok(await esperarToast(p, 'Pedido a plataforma: PL-0001'), 'se pide y avisa el número: PL-0001');
const q1 = await db.collection('solicitudes_plataforma').get();
const ID = q1.docs[0]?.id;
let d = q1.docs[0]?.data() || {};
ok(q1.size === 1 && d.estado === 'pendiente' && d.n_equipos === 2 && d.nota === 'Se entrega el miércoles' && /Brenda/.test(d.pedida?.por_nombre || ''),
  'la solicitud queda pendiente, con sus 2 radios, la nota y quién la pidió');
let m = await correos(ID);
ok(m.length === 1 && m[0].to === VICTOR && /PL-0001 · .*: crear 2 IDs/.test(m[0].subject) && elegidos.every(e => m[0].bodyContent.includes(e.unit_id)),
  `el aviso va a quien atiende la plataforma, con la tabla (${m[0]?.subject})`);

await p.click('#btnPedirPlataforma');
await p.waitForSelector('.modal-backdrop.open #plPedNota', { timeout: 10000 });
await pulsar(p, 'ok');
ok(await esperarToast(p, 'ya está pedido en PL-0001'), 'pedir los mismos radios otra vez se rechaza con el número de la que ya existe');
await pulsar(p, 'no');
sinErrores(s, 'Base PoC');
await s.cerrar();

// ── 2. Plataforma: desde el enlace del correo ─────────────────────────────
s = await abrir({ email: VICTOR, carpeta: 'plataforma' }); p = s.page;
await s.ir(`/POC/plataforma.html?s=${ID}`, { esperar: 1500 });
await apuntar(s);
txt = await s.texto('.pl-wrap');
ok(/Me tocan\s*1/.test(txt.replace(/\n/g, ' ')), 'plataforma: la solicitud está en "Me tocan" (1)');
ok(await p.evaluate(() => !!document.querySelector('.pl-card.is-open .pl-det')), 'el enlace del correo la deja abierta');
ok(/Se entrega el miércoles/.test(txt) && elegidos.every(e => txt.includes(e.serial) && txt.includes(e.unit_id)) && txt.includes(GRUPO_MAL),
  'con la nota, la tabla de radios y los grupos');
const botones = await p.evaluate(() => [...document.querySelectorAll('.pl-card.is-open [data-pl-accion]')].map(b => b.dataset.plAccion));
ok(botones.join() === 'procesar,no_procede,cancelar', `sus acciones: ${botones.join(', ')}`);
await foto(s, '02-bandeja-plataforma');

await p.click('.pl-card.is-open [data-pl-accion="procesar"]');
await p.waitForSelector('.modal-backdrop.open .pl-corr', { timeout: 10000 });
await p.evaluate(() => { document.querySelector('.modal-backdrop.open .pl-corr').open = true; });
await p.select('.modal-backdrop.open [data-pl-ren-de]', GRUPO_MAL);
await p.type('.modal-backdrop.open [data-pl-ren-a]', GRUPO_BIEN);
await foto(s, '03-procesar');
await pulsar(p, 'ok');
ok(await esperarToast(p, 'PL-0001 procesada'), 'marcarla procesada avisa que Taller ya fue avisado');
await s.quieto(1000, 15000);
d = await sol(ID);
ok(d.estado === 'procesada' && d.abierta === true && d.equipos.every(e => e.grupos.includes(GRUPO_BIEN) && !e.grupos.includes(GRUPO_MAL)),
  'queda procesada y la foto lleva el nombre correcto del grupo');
const enBase = await Promise.all(elegidos.map(async e => (await db.collection('poc_devices').doc(e.id).get()).data().grupos));
ok(enBase.every(g => g.includes(GRUPO_BIEN) && !g.includes(GRUPO_MAL)), 'y la Base PoC también: el grupo quedó con el nombre correcto');
m = (await correos(ID)).filter(x => x.meta.aviso === 'procesada');
ok(m.length === 1 && /marcos\.perez/.test(m[0].to) && /solangel\.hosang/.test(m[0].to) && /cecrecep/.test(m[0].to) && !m[0].to.includes(VICTOR),
  `el aviso de "procesada" va al taller y a quien pidió, no a quien la procesó (${m[0]?.to})`);
txt = await s.texto('.pl-wrap');
ok(/En Taller\s*1/.test(txt.replace(/\n/g, ' ')) && /Me tocan\s*0/.test(txt.replace(/\n/g, ' ')), 'en la bandeja pasa a "En Taller" y sale de "Me tocan"');
sinErrores(s, 'Plataforma PoC (plataforma)');
await s.cerrar();

// ── 3. El técnico, en su orden de PROGRAMACIÓN ────────────────────────────
const cli = (await db.collection('clientes').doc(elegidos[0].cliente_id).get()).data() || {};
const tec = await admin.auth().getUserByEmail(USUARIOS.tecnico);
await db.collection('ordenes_de_servicio').doc(ORDEN).set({
  cliente: cli.nombre || 'CLIENTE EMU', cliente_id: elegidos[0].cliente_id, tipo_de_servicio: 'PROGRAMACIÓN',
  estado_reparacion: 'ASIGNADO', tecnico_asignado: 'Marcos Perez', tecnico_uid: tec.uid, eliminado: false,   // el técnico solo ve SUS órdenes
  fecha_creacion: admin.firestore.Timestamp.now(), observaciones: 'Prueba emulador: solicitudes a plataforma',
  equipos: elegidos.map((e, i) => ({ id: `emu-pl-${i}`, numero_de_serie: e.serial, serial: e.serial, modelo: 'PNC360', bateria: true })),
});
s = await abrir({ email: USUARIOS.tecnico, carpeta: 'plataforma' }); p = s.page;
await s.ir(`/ordenes/index.html?ficha=${ORDEN}`, { esperar: 2500 });
await apuntar(s);
await p.waitForSelector('.of-drawer [data-pl-hoja]:not([hidden])', { timeout: 20000 }).catch(() => {});
txt = await p.evaluate(() => document.querySelector('.of-drawer [data-pl-hoja]')?.innerText || '');
ok(/Hoja de programación/.test(txt), 'técnico: la ficha de la orden trae la hoja de programación');
ok(elegidos.every(e => txt.includes(e.serial) && txt.includes(e.unit_id)) && txt.includes(GRUPO_BIEN), 'con el Unit ID de cada radio y los grupos ya corregidos');
ok(/ya procesó la solicitud PL-0001/.test(txt) && /Corrección de plataforma/.test(txt), 'dice en qué va la solicitud y la corrección de plataforma');
let acc = await p.evaluate(() => [...document.querySelectorAll('.of-drawer [data-pl-accion]')].map(b => b.dataset.plAccion));
ok(acc.join() === 'verificar,devolver', `sus acciones con el radio en mano: ${acc.join(', ')}`);
await foto(s, '04-hoja-en-la-orden');

await p.click('.of-drawer [data-pl-accion="devolver"]');
await p.waitForSelector('.modal-backdrop.open #plDevNota', { timeout: 10000 });
await pulsar(p, 'ok');
ok(await esperarToast(p, 'qué no coincide'), '"No coincide" sin decir qué no se envía');
await p.evaluate((g) => { [...document.querySelectorAll('.modal-backdrop.open [data-pl-falta]')].find(i => i.value === g).click(); }, GRUPO_BIEN);
await p.type('.modal-backdrop.open #plDevSobran', 'PRUEBA 1');
await foto(s, '05-no-coincide');
await pulsar(p, 'ok');
ok(await esperarToast(p, 'PL-0001 devuelta a plataforma'), '"No coincide" la devuelve a plataforma');
await s.quieto(1200, 15000);
d = await sol(ID);
ok(d.estado === 'devuelta' && d.vueltas === 1 && d.diferencias.faltan.join() === GRUPO_BIEN && d.diferencias.sobran.join() === 'PRUEBA 1' && /Marcos/.test(d.devuelta?.por_nombre || ''),
  'queda devuelta, con lo que falta, lo que sobra y quién lo dijo');
m = (await correos(ID)).filter(x => x.meta.aviso === 'devuelta');
ok(m.length === 1 && m[0].to === VICTOR && /cecrecep/.test(m[0].cc || ''), 'el aviso va directo a plataforma, con copia a quien la pidió');
txt = await p.evaluate(() => document.querySelector('.of-drawer [data-pl-hoja]')?.innerText || '');
ok(/Devuelta a plataforma/.test(txt) && /No coincidió/.test(txt) && !(await p.evaluate(() => document.querySelectorAll('.of-drawer [data-pl-accion]').length)),
  'la hoja de la orden lo dice y ya no ofrece verificar');

// Plataforma corrige (por el servidor, como Victor) y el técnico verifica en la fila desplegada.
const vic = await admin.auth().getUserByEmail(VICTOR);
await ejecutar({ actor: { uid: vic.uid, email: VICTOR, rol: 'recepcion', nombre: 'Victor Mariche' }, accion: 'procesar', datos: { id: ID, correccion: { nota: 'Ya quedó el grupo en los dos' } } });
await s.ir('/ordenes/index.html', { esperar: 2500 });
await apuntar(s);
const fila = await p.evaluate((id) => {
  const r = document.querySelector(`#ordersTable tr[data-orden-id="${id}"]:not(.filaDetalle)`);
  if (!r) return false;
  r.click();
  return true;
}, ORDEN);
if (!fila) {
  ok(false, `la orden ${ORDEN} no salió en la bandeja del técnico: no se pudo probar la fila desplegada`);
} else {
  await p.waitForSelector(`tr.filaDetalle[data-orden-id="${ORDEN}"] [data-pl-hoja]:not([hidden])`, { timeout: 20000 }).catch(() => {});
  txt = await p.evaluate((id) => document.querySelector(`tr.filaDetalle[data-orden-id="${id}"] [data-pl-hoja]`)?.innerText || '', ORDEN);
  ok(/Hoja de programación/.test(txt) && elegidos.every(e => txt.includes(e.unit_id)), 'la fila desplegada de la orden trae la misma hoja');
  await foto(s, '06-hoja-en-la-fila');
  await p.click(`tr.filaDetalle[data-orden-id="${ORDEN}"] [data-pl-accion="verificar"]`);
  await p.waitForSelector('.overlay [data-action="confirm"]', { timeout: 10000 });
  await p.click('.overlay [data-action="confirm"]');
  ok(await esperarToast(p, 'PL-0001 verificada'), '"Coincide" la deja verificada');
  await s.quieto(1200, 15000);
  d = await sol(ID);
  ok(d.estado === 'verificada' && d.abierta === false && /Marcos/.test(d.verificada?.por_nombre || ''), 'verificada y cerrada, con quién la verificó');
  ok(!(await correos(ID)).some(x => x.meta.aviso === 'verificada'), 'la verificación cierra sin correo');
  txt = await p.evaluate((id) => document.querySelector(`tr.filaDetalle[data-orden-id="${id}"] [data-pl-hoja]`)?.innerText || '', ORDEN);
  ok(/Verificada por Marcos/.test(txt), 'la hoja de la orden queda en "Verificada por…"');
}
sinErrores(s, 'Órdenes (técnico)');
await s.ir('/POC/plataforma.html', { esperar: 1500 });
ok(/Plataforma PoC/.test(await s.texto('body')) && !/login/.test(p.url()), 'el técnico entra a Plataforma PoC');
sinErrores(s, 'Plataforma PoC (técnico)');
await s.cerrar();

// ── 4. Recepción le da seguimiento; un vendedor no entra ──────────────────
s = await abrir({ email: USUARIOS.recepcion, carpeta: 'plataforma' }); p = s.page;
await s.ir(`/POC/plataforma.html?s=${ID}`, { esperar: 1500 });
txt = await s.texto('.pl-wrap');
ok(/Verificada/.test(txt) && await p.evaluate(() => !!document.querySelector('.pl-card.is-open')), 'Recepción: la ve cerrada (Verificada), abierta desde el enlace');
await p.evaluate(() => { document.querySelector('.pl-card.is-open .pl-hist').open = true; });
const hist = await p.evaluate(() => [...document.querySelectorAll('.pl-card.is-open .pl-historial li')].map(li => li.innerText.replace(/\s+/g, ' ')));
ok(hist.length === 5 && /pedida/.test(hist[0]) && /procesada/.test(hist[1]) && /no coincide/.test(hist[2]) && /procesada/.test(hist[3]) && /verificada/.test(hist[4]),
  `el historial cuenta toda la vuelta (${hist.length} pasos)`);
ok(!(await p.evaluate(() => document.querySelectorAll('.pl-card.is-open [data-pl-accion]').length)), 'cerrada: sin acciones');
await foto(s, '07-cerrada-con-historial');
sinErrores(s, 'Plataforma PoC (Recepción)');
await s.cerrar();

s = await abrir({ email: USUARIOS.vendedor, carpeta: 'plataforma' }); p = s.page;
await s.ir('/POC/plataforma.html', { esperar: 2500 });
ok(!/POC\/plataforma/.test(p.url()) || /no es de tu rol/.test((await s.toasts()).map(t => t.msg).join(' ')), 'un vendedor no entra a Plataforma PoC');
await s.cerrar();

// Configuración trae la lista de quién atiende la plataforma.
s = await abrir({ email: USUARIOS.admin, carpeta: 'plataforma' }); p = s.page;
await s.ir('/admin/config.html', { esperar: 2000 });
ok(/Atiende la plataforma PoC/.test(await s.texto()), 'Configuración trae la lista "Atiende la plataforma PoC"');
await s.ir('/POC/nuevo-batch.html', { esperar: 2000 });
ok(await p.evaluate(() => !!(window.PlataformaUI && window.PlataformaService && window.SolicitudPlataforma)), 'el alta de lotes carga lo necesario para "Pedir a plataforma" al guardar');
sinErrores(s, 'Alta de lotes');
await s.cerrar();

await restaurar();
await db.collection('ordenes_de_servicio').doc(ORDEN).delete();
srv.close();
console.log(fallos.length ? `\n${fallos.length} FALLA(S):\n - ${fallos.join('\n - ')}` : '\nplataforma: todo en verde');
process.exit(fallos.length ? 1 : 0);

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
//   5. Fase 2: "Dar de baja" pide la desconexión (ya no un correo); si se
//      reconecta antes de que plataforma la atienda, se cancela sola; una
//      baja que plataforma sí atiende queda "hecha" sin pasar por el taller,
//      y el menú lateral cuenta lo que le toca.
//   6. Fase 3: la consola. Recepción la da de alta y queda pedida a quien
//      crea las consolas; él la marca procesada dejando el usuario y la clave
//      (a la bóveda, cifrados: ni en la solicitud ni en el correo); Recepción
//      los ve desde la solicitud, con su rastro, y la verifica.
//
// La callable no corre en el emulador de functions (levantarlo dispara todos
// los triggers): este script sirve el protocolo con el núcleo REAL
// (`ejecutar`) contra el Firestore del emulador.
//
// Corre contra el emulador sembrado (auth, firestore, hosting) con
// `npm run build` hecho:
//   node tools/emulador-almacen/emu-test-plataforma.mjs
import http from 'node:http';
import crypto from 'node:crypto';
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
// La llave maestra de la bóveda, solo para esta corrida (en producción: POC_CLAVES_KEY).
const SECRETO = crypto.randomBytes(32).toString('base64');
const UNIT_CONSOLA = 'ZZEMU1';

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
    const result = await ejecutar({ actor: { uid, email: t.email || '', rol: u.rol || '', nombre: u.nombre || '' }, accion, datos, secreto: SECRETO });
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
// Las sondas de uso de hoy empiezan en cero (se comprueban al final).
const HOY = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Panama' });
await db.collection('uso_diario').doc(HOY).delete();
await db.collection('ordenes_de_servicio').doc(ORDEN).delete();
await db.collection('empresa').doc('config').set({ plataforma_responsables: [VICTOR.toUpperCase()] }, { merge: true });

// ── 1. Recepción, Base PoC ────────────────────────────────────────────────
let s = await abrir({ email: USUARIOS.recepcion, carpeta: 'plataforma' });
let p = s.page;
p.on('response', r => { if (r.status() >= 400 && !/favicon/.test(r.url())) console.log('       HTTP', r.status(), r.url().slice(0, 140)); });
await s.ir('/POC/index.html', { esperar: 1500 });
await apuntar(s);
ok(await p.evaluate(() => !!document.getElementById('btnPedirPlataforma')), 'Recepción: la Base PoC trae el botón "Pedir a plataforma"');
// El botón se anuncia como nuevo, y al pasar el cursor explica cómo funciona (Alberto, 2026-12-09).
ok(await p.evaluate(() => /nuevo/i.test(document.querySelector('#btnPedirPlataforma .pl-nuevo')?.textContent || '') && !document.getElementById('btnPedirPlataforma').title),
  'el botón lleva la marca "Nuevo"');
await p.hover('#btnPedirPlataforma');
const como = await p.evaluate(() => {
  const t = document.getElementById('plComoFunciona');
  if (!t) return null;
  const r = t.getBoundingClientRect(), b = document.getElementById('btnPedirPlataforma').getBoundingClientRect();
  return { txt: t.innerText, dentro: r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, debajo: r.top >= b.bottom };
});
ok(!!como && /CREAR IDS/.test(como.txt) && /Marca/.test(como.txt) && /Taller/.test(como.txt) && /Plataforma PoC/.test(como.txt), 'al pasar el cursor, una tarjeta explica cómo funciona, paso a paso');
ok(!!como && como.dentro && como.debajo, 'la tarjeta sale debajo del botón y cabe en la pantalla');
await foto(s, '00-boton-nuevo');
await p.mouse.move(5, 5);
ok(!(await p.$('#plComoFunciona')), 'y se quita al sacar el cursor');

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
ok(/Pedir a plataforma/.test(txt) && /Crear los 2 IDs/.test(txt) && /Desconectar los 2 radios/.test(txt) && /Reconectar los 2 radios/.test(txt), 'el diálogo ofrece crear los 2 IDs, pedir un cambio, desconectar o reconectar');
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
ok(/Por verificar\s*1/.test(txt.replace(/\n/g, ' ')) && /Me tocan\s*0/.test(txt.replace(/\n/g, ' ')), 'en la bandeja pasa a "Por verificar" y sale de "Me tocan"');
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

// ── 5. Fase 2: dar de baja pide la desconexión; reconectar; plataforma la marca hecha ──
// (antes, "Dar de baja" y "Reconectar" abrían un correo prearmado)
const FV = admin.firestore.FieldValue;
const SELLO = { inactivo_desde: FV.delete(), inactivo_por: FV.delete(), inactivo_motivo: FV.delete(), inactivo_detalle: FV.delete() };
const activoAntes = Object.fromEntries(await Promise.all(elegidos.map(async e => [e.id, (await db.collection('poc_devices').doc(e.id).get()).data().activo])));
for (const e of elegidos) await db.collection('poc_devices').doc(e.id).update({ activo: true, ...SELLO });
const marcar = () => p.evaluate((ids) => {
  document.querySelectorAll('#devicesTable tr[data-id]').forEach(r => { const cb = r.querySelector('.seleccion-sim'); if (cb) cb.checked = ids.includes(r.dataset.id); });
  PocList.actualizarSeleccion();
  return [...document.querySelectorAll('#devicesTable tr[data-id]')].filter(r => ids.includes(r.dataset.id)).length;
}, elegidos.map(e => e.id));
// Clic por el DOM: el aviso de la acción anterior puede quedar encima del menú.
const menuMas = async (sel) => { await p.evaluate((x) => { document.querySelector(x).click(); }, sel); };
const darDeBaja = async () => {
  ok((await marcar()) === 2, 'los dos radios están en la lista para darlos de baja');
  await menuMas('#btnDarDeBaja');
  await p.waitForSelector('#pocBajaMotivo', { timeout: 8000 });
  const t = await hoja(p);
  await p.select('#pocBajaMotivo', 'falta_pago');
  await p.type('#pocBajaDetalle', 'prueba emulador');
  await p.evaluate(() => { document.getElementById('pocBajaCopiar').checked = false; });
  await pulsar(p, 'confirmar');
  // SIM de los radios: "Conservar en el equipo" si aparece la pregunta.
  try { await p.waitForSelector('.overlay [data-action="cancel"]', { timeout: 6000 }); await p.click('.overlay [data-action="cancel"]'); } catch (_) { /* sin pregunta de SIM */ }
  return t;
};
const todas = async () => (await db.collection('solicitudes_plataforma').get()).docs.map(x => ({ id: x.id, ...x.data() })).sort((a, b) => a.numero.localeCompare(b.numero));

s = await abrir({ email: USUARIOS.recepcion, carpeta: 'plataforma' }); p = s.page;
await s.ir('/POC/index.html', { esperar: 1500 });
await apuntar(s);
await p.type('#filtroValor', CLIENTE);
await p.waitForFunction(() => /en la búsqueda/.test(document.getElementById('resumenEquiposTop')?.textContent || ''), { timeout: 90000 });
await s.quieto(800);
txt = await darDeBaja();
ok(/Pedirle la desconexión a plataforma/.test(txt) && !/correo/i.test(txt) && await p.evaluate(() => !document.getElementById('pocBajaCorreo')),
  'la hoja de la baja ofrece pedirle la desconexión a plataforma (ya no un correo)');
ok(await esperarToast(p, 'Desconexión pedida a plataforma \\(PL-0002\\)'), 'dar de baja pide la desconexión y avisa el número: PL-0002');
let lista2 = await todas();
const BAJA = lista2.find(x => x.numero === 'PL-0002') || {};
ok(lista2.length === 2 && BAJA.tipo === 'desconectar' && BAJA.estado === 'pendiente' && BAJA.n_equipos === 2 && BAJA.nota === 'Falta de pago — prueba emulador',
  `la solicitud de desconexión queda pendiente con los 2 radios y el motivo (${BAJA.nota})`);
m = await correos(BAJA.id);
ok(m.length === 1 && m[0].to === VICTOR && /PL-0002 · .*: desconectar 2 radios/.test(m[0].subject) && elegidos.every(e => m[0].bodyContent.includes(e.unit_id)) && !/Grupos/.test(m[0].bodyContent),
  `el aviso va a quien atiende la plataforma, con el Unit ID de cada radio (${m[0]?.subject})`);
await foto(s, '08-baja-pide-desconexion');

// El cliente pagó antes de que plataforma los desconectara: reconectar cancela la baja.
await s.quieto(1200);
ok((await marcar()) === 2, 'los dos radios dados de baja siguen en la lista (chip "Baja reciente")');
await menuMas('#btnReconectar');
await p.waitForSelector('#pocReconCopiar', { timeout: 8000 });
ok(/Pedirle la reconexión a plataforma/.test(await hoja(p)), 'la hoja de reconectar ofrece pedirle la reconexión a plataforma');
await p.evaluate(() => { document.getElementById('pocReconCopiar').checked = false; });
await pulsar(p, 'confirmar');
ok(await esperarToast(p, 'todavía no había atendido la desconexión \\(PL-0002\\): se canceló'), 'reconectar antes de que plataforma atienda cancela la desconexión, y lo dice');
lista2 = await todas();
ok(lista2.length === 2 && lista2[1].estado === 'cancelada' && /Se reconectaron en la Base PoC/.test(lista2[1].cancelada_motivo || ''), 'no nace otra solicitud: la baja queda cancelada con su motivo');
ok((await correos(BAJA.id)).some(x => x.meta.aviso === 'cancelada' && x.to === VICTOR && /vuelve a conectarlos/.test(x.bodyContent)), 'plataforma recibe el aviso de que ya no hay que hacerla (y qué hacer si ya la había hecho)');

// Otra baja, que plataforma sí atiende.
await s.quieto(1500);
await darDeBaja();
ok(await esperarToast(p, 'Desconexión pedida a plataforma \\(PL-0003\\)'), 'una baja nueva pide su desconexión: PL-0003');
const BAJA2 = (await todas()).find(x => x.numero === 'PL-0003') || {};
sinErrores(s, 'Base PoC (baja y reconexión)');
await s.cerrar();

s = await abrir({ email: VICTOR, carpeta: 'plataforma' }); p = s.page;
await s.ir('/POC/plataforma.html', { esperar: 1500 });
await apuntar(s);
txt = (await s.texto('.pl-wrap')).replace(/\n/g, ' ');
ok(/Me tocan\s*1/.test(txt) && /Desconectar 2 radios/.test(txt), 'plataforma: la desconexión está en "Me tocan" (1)');
try { await p.waitForFunction(() => { const b = document.querySelector('[data-rail-badge="plataforma"]'); return b && b.style.display !== 'none' && b.textContent.trim() === '1'; }, { timeout: 15000 }); ok(true, 'el menú lateral marca 1 en Plataforma PoC'); }
catch (_) { ok(false, 'el menú lateral marca 1 en Plataforma PoC'); }
await p.click(`[data-pl-abrir="${BAJA2.id}"]`);
await p.waitForSelector('.pl-card.is-open .pl-det', { timeout: 8000 });
txt = await s.texto('.pl-card.is-open');
ok(/Motivo:\s*Falta de pago — prueba emulador/.test(txt) && elegidos.every(e => txt.includes(e.unit_id)) && !/Grupos \(/.test(txt), 'la tarjeta trae el motivo y el Unit ID de cada radio, sin grupos');
const etiquetas = await p.evaluate(() => [...document.querySelectorAll('.pl-card.is-open [data-pl-accion]')].map(b => b.textContent.trim()));
ok(etiquetas[0] === 'Marcar hecha', `su acción es "Marcar hecha" (${etiquetas.join(', ')})`);
await foto(s, '09-desconexion-en-la-bandeja');
await p.click('.pl-card.is-open [data-pl-accion="procesar"]');
await p.waitForSelector('.modal-backdrop.open #plHechaNota', { timeout: 8000 });
ok(/ya desconectaste en plataforma los 2 radios/.test((await hoja(p)).replace(/\s+/g, ' ')), 'el diálogo pide confirmar que ya los desconectó');
await p.type('#plHechaNota', 'Listo');
await pulsar(p, 'ok');
ok(await esperarToast(p, 'PL-0003 hecha'), 'marcarla hecha avisa que se le avisó a quien la pidió');
await s.quieto(1500);
d = await sol(BAJA2.id);
ok(d.estado === 'hecha' && d.abierta === false && /Victor/.test(d.procesada?.por_nombre || '') && d.correccion?.nota === 'Listo', `queda hecha y cerrada, sin pasar por el taller (${d.estado} · ${d.procesada?.por_nombre} · nota "${d.correccion?.nota ?? ''}")`);
m = (await correos(BAJA2.id)).filter(x => x.meta.aviso === 'hecha');
ok(m.length === 1 && /cecrecep/.test(m[0].to) && !/marcos|solangel/.test(m[0].to) && /desconectados en plataforma/.test(m[0].subject), `el aviso le llega a quien la pidió, no al taller (${m[0]?.subject})`);
txt = (await s.texto('.pl-wrap')).replace(/\n/g, ' ');
ok(/Me tocan\s*0/.test(txt), 'sale de "Me tocan"');
try { await p.waitForFunction(() => { const b = document.querySelector('[data-rail-badge="plataforma"]'); return b && b.style.display === 'none'; }, { timeout: 15000 }); ok(true, 'y el contador del menú se apaga'); }
catch (_) { ok(false, 'y el contador del menú se apaga'); }
await p.evaluate(() => { document.querySelector('[data-f="cerradas"]').click(); });
await s.quieto(500);
ok(/Hecha en plataforma/.test(await s.texto('.pl-wrap')), 'en "Cerradas" figura como "Hecha en plataforma"');
sinErrores(s, 'Plataforma PoC (desconexión)');
await s.cerrar();
for (const e of elegidos) await db.collection('poc_devices').doc(e.id).update({ activo: activoAntes[e.id] !== false, ...SELLO });

s = await abrir({ email: USUARIOS.vendedor, carpeta: 'plataforma' }); p = s.page;
await s.ir('/POC/plataforma.html', { esperar: 2500 });
ok(!/POC\/plataforma/.test(p.url()) || /no es de tu rol/.test((await s.toasts()).map(t => t.msg).join(' ')), 'un vendedor no entra a Plataforma PoC');
await s.cerrar();

// Configuración trae la lista de quién atiende la plataforma.
s = await abrir({ email: USUARIOS.admin, carpeta: 'plataforma' }); p = s.page;
await s.ir('/admin/config.html', { esperar: 2000 });
txt = await s.texto();
ok(/Atiende la plataforma PoC/.test(txt) && /Recordatorio diario de plataforma PoC/.test(txt) && /Crea las consolas de despacho PoC/.test(txt), 'Configuración trae quién atiende la plataforma, quién crea las consolas y quién recibe copia del recordatorio');
await s.ir('/POC/nuevo-batch.html', { esperar: 2000 });
ok(await p.evaluate(() => !!(window.PlataformaUI && window.PlataformaService && window.SolicitudPlataforma)), 'el alta de lotes carga lo necesario para "Pedir a plataforma" al guardar');
sinErrores(s, 'Alta de lotes');
await s.cerrar();

// ── 6. Fase 3: la consola de despacho ─────────────────────────────────────
// (antes: "CLIENTE // CREAR CONSOLA" por correo, y de vuelta "consola creada. Contraseña: …")
const limpiarConsola = async () => {
  for (const x of (await db.collection('poc_devices').where('unit_id', '==', UNIT_CONSOLA).get()).docs) {
    await db.recursiveDelete(db.collection('poc_consolas_credenciales').doc(x.id));
    await x.ref.delete();
  }
  for (const x of (await db.collection('poc_claves_audit').where('accion', 'in', ['CLAVE_CONSOLA_GUARDAR', 'CLAVE_CONSOLA_VER']).get()).docs) await x.ref.delete();
};
await limpiarConsola();
const CID = (await db.collection('poc_devices').doc(elegidos[0].id).get()).data().cliente_id;
const cfgAntes = (await db.collection('empresa').doc('config').get()).data() || {};
for (const e of [USUARIOS.admin, USUARIOS.recepcion]) await db.collection('poc_claves_limite').doc((await admin.auth().getUserByEmail(e)).uid).delete();
// Las consolas las crea Alberto (no quien atiende la plataforma); nadie más lee la bóveda.
await db.collection('empresa').doc('config').set({ plataforma_consolas: [USUARIOS.admin], poc_claves_lectores: [] }, { merge: true });

s = await abrir({ email: USUARIOS.recepcion, carpeta: 'plataforma' }); p = s.page;
await s.ir(`/POC/nueva-consola.html?cliente_id=${encodeURIComponent(CID)}`, { esperar: 3000 });
await apuntar(s);
await p.waitForFunction(() => document.getElementById('cliente').value && document.getElementById('cargando').hidden, { timeout: 20000 }).catch(() => {});
ok(await p.evaluate(() => document.getElementById('consolaPedir')?.checked === true), 'el alta de consolas trae marcado "Pedirle a plataforma que la cree"');
ok(/No escribas aquí el usuario ni la clave/.test(await s.texto()), 'y avisa que el usuario y la clave no van en las notas');
await p.type('#unit_id', UNIT_CONSOLA);
await p.evaluate(() => { document.getElementById('nombre').value = 'CONSOLA ZZ-EMU'; });
await p.type('#grupoNuevo', 'ZZ-EMU G1');
await p.click('#btnAgregarGrupo');
await foto(s, 'f3-01-alta-consola');
await p.evaluate(() => { document.getElementById('btnGuardar').click(); });
ok(await esperarToast(p, 'creada y pedida a plataforma \\(PL-\\d+\\)'), 'al crearla queda pedida a plataforma, sin correo que armar');
await s.quieto(2500);
const cdev = (await db.collection('poc_devices').where('unit_id', '==', UNIT_CONSOLA).get()).docs[0];
const qc = await db.collection('solicitudes_plataforma').where('tipo', '==', 'consola').get();
const CON = qc.docs[0]?.id;
d = qc.docs[0]?.data() || {};
const NUMC = d.numero || '';
ok(!!cdev && qc.size === 1 && d.device_ids?.[0] === cdev.id && d.estado === 'pendiente' && d.equipos?.[0]?.radio_name === 'CONSOLA ZZ-EMU',
  `nace la solicitud de la consola, con su foto (${NUMC})`);
m = (await correos(CON)).filter(x => x.meta.aviso === 'pedida');
ok(m.length === 1 && m[0].to === USUARIOS.admin && /crear consola$/.test(m[0].subject) && /no viajan por correo/.test(m[0].bodyContent),
  `el aviso le llega a quien crea las consolas, no a quien atiende la plataforma (${m[0]?.to})`);

// Desde la Base PoC, una consola se pide como consola (no como "crear IDs"), y no dos veces.
await s.ir(`/POC/plataforma.html?s=${CON}`, { esperar: 2500 });
await apuntar(s);
txt = (await s.texto('.pl-wrap')).replace(/\n/g, ' ');
ok(/Espera a quien crea las consolas/.test(txt) && !/Ver usuario y clave/.test(txt), 'Recepción la sigue en Plataforma PoC: espera a quien crea las consolas');
await p.evaluate((dv) => { PlataformaUI.pedir([dv]); }, { id: cdev.id, ...JSON.parse(JSON.stringify(cdev.data())) });
await p.waitForSelector('.modal-backdrop.open input[name="plTipo"][value="consola"]', { timeout: 8000 });
txt = (await hoja(p)).replace(/\s+/g, ' ');
ok(/Crear la consola/.test(txt) && /Cambiar algo en una consola que ya existe/.test(txt) && !/Crear el ID/.test(txt), '"Pedir a plataforma" sobre una consola ofrece crearla o cambiarla, no crear IDs');
await pulsar(p, 'ok');
ok(await esperarToast(p, 'ya está pedida en PL-'), 'pedir la misma consola otra vez se rechaza');
await pulsar(p, 'no');
sinErrores(s, 'Consola (alta y pedido)');
await s.cerrar();

// Quien crea las consolas: la procesa dejando el usuario y la clave.
s = await abrir({ email: USUARIOS.admin, carpeta: 'plataforma' }); p = s.page;
await s.ir(`/POC/plataforma.html?s=${CON}`, { esperar: 2500 });
await apuntar(s);
txt = (await s.texto('.pl-wrap')).replace(/\n/g, ' ');
ok(/Me tocan\s*1/.test(txt) && /Crear consola/.test(txt) && /Grupos que debe ver la consola \(1\)/i.test(txt), 'a quien crea las consolas le sale en "Me tocan", con los grupos que debe ver');
await p.click(`[data-pl-accion="procesar"][data-pl-id="${CON}"]`);
await p.waitForSelector('.modal-backdrop.open #plConClave', { timeout: 8000 });
ok((await p.evaluate(() => document.getElementById('plConUsuario').value)) === UNIT_CONSOLA, 'el diálogo propone como usuario el Unit ID de la consola');
await pulsar(p, 'ok');
ok(await esperarToast(p, 'Falta la clave de la consola'), 'sin la clave no se puede marcar procesada');
await p.evaluate(() => { document.querySelector('.modal-backdrop.open [data-pl-con-generar]').click(); });
const CLAVE = await p.evaluate(() => document.getElementById('plConClave').value);
ok(/^[A-HJ-NP-Za-km-z2-9]{12}$/.test(CLAVE), '"Generar" propone una clave de 12, sin caracteres que se confundan');
await foto(s, 'f3-02-procesar-consola');
await pulsar(p, 'ok');
ok(await esperarToast(p, `${NUMC} procesada`), 'marcarla procesada le avisa a quien la pidió');
await s.quieto(1500);
d = await sol(CON);
ok(d.estado === 'procesada' && d.credencial?.version === 1 && !JSON.stringify(d).includes(CLAVE), 'queda procesada; la solicitud solo dice que la credencial existe');
m = (await correos(CON)).filter(x => x.meta.aviso === 'procesada');
ok(m.length === 1 && /cecrecep/.test(m[0].to) && !JSON.stringify(m[0]).includes(CLAVE) && /no van en este correo/.test(m[0].bodyContent), 'el aviso a Recepción no lleva el usuario ni la clave');
const cifrado = (await db.collection('poc_consolas_credenciales').doc(cdev.id).collection('versiones').get()).docs.map(x => x.data());
ok(cifrado.length === 1 && !!cifrado[0].clave_cifrada && !JSON.stringify(cifrado).includes(CLAVE), 'en la bóveda queda cifrada');
sinErrores(s, 'Consola (quien la crea)');
await s.cerrar();

// Recepción: ve el usuario y la clave desde la solicitud, y la verifica.
s = await abrir({ email: USUARIOS.recepcion, carpeta: 'plataforma' }); p = s.page;
await s.ir(`/POC/plataforma.html?s=${CON}`, { esperar: 2500 });
await apuntar(s);
txt = (await s.texto('.pl-wrap')).replace(/\n/g, ' ');
ok(/Me tocan\s*1/.test(txt) && /Espera a Recepción: entrar a la consola y verificar/.test(txt), 'a Recepción le toca: entrar a la consola y verificar');
await p.click(`[data-pl-cred-ver][data-pl-id="${CON}"]`);
try { await p.waitForFunction((c) => document.querySelector('[data-pl-cred-v="c"]')?.textContent === c, { timeout: 12000 }, CLAVE); ok(true, '"Ver usuario y clave" muestra la clave que dejó quien la creó'); }
catch (_) { ok(false, '"Ver usuario y clave" muestra la clave que dejó quien la creó'); }
ok((await p.evaluate(() => document.querySelector('[data-pl-cred-v="u"]')?.textContent)) === UNIT_CONSOLA, 'y el usuario');
await foto(s, 'f3-03-ver-credencial');
const au = (await db.collection('poc_claves_audit').where('accion', '==', 'CLAVE_CONSOLA_VER').get()).docs.map(x => x.data());
ok(au.length === 1 && au[0].actor_email === USUARIOS.recepcion && /CONSOLA ZZ-EMU/.test(au[0].detalle) && !JSON.stringify(au).includes(CLAVE), 'la consulta deja su rastro con su nombre, sin la clave');
await p.evaluate(() => { document.querySelector('[data-pl-cred-ocultar]').click(); });
ok(await p.evaluate(() => !document.querySelector('[data-pl-cred-v]') && !!document.querySelector('[data-pl-cred-ver]')), '"Ocultar ya" la quita de la pantalla');
await p.click(`[data-pl-accion="verificar"][data-pl-id="${CON}"]`);
await p.waitForSelector('.overlay [data-action="confirm"]', { timeout: 10000 });
ok(/entraste a la consola/.test(await p.evaluate(() => document.querySelector('.overlay')?.innerText || '')), 'la verificación pregunta si entró a la consola y ve los grupos');
await p.click('.overlay [data-action="confirm"]');
ok(await esperarToast(p, `${NUMC} verificada`), 'Recepción la verifica');
await s.quieto(1500);
d = await sol(CON);
ok(d.estado === 'verificada' && d.abierta === false, 'queda verificada y cerrada, sin pasar por el taller');
sinErrores(s, 'Consola (Recepción)');
await s.cerrar();

// Otro de Recepción que no la pidió (Victor, que atiende la plataforma): no ve la clave.
s = await abrir({ email: VICTOR, carpeta: 'plataforma' }); p = s.page;
await s.ir(`/POC/plataforma.html?s=${CON}`, { esperar: 2500 });
txt = (await s.texto('.pl-wrap')).replace(/\n/g, ' ');
ok(/Los ve quien pidió la consola, quien la creó y administración/.test(txt) && !(await p.$('[data-pl-cred-ver]')), 'quien no la pidió no tiene el botón de ver la clave');
await s.cerrar();

// ── 7. Desconectar una consola: a quien crea las consolas, no a plataforma ──
// (Alberto, 2026-12-08: "desconectar consola debe venir a mí también".) Y el chip Beta.
s = await abrir({ email: USUARIOS.recepcion, carpeta: 'plataforma' }); p = s.page;
await s.ir('/POC/plataforma.html', { esperar: 2500 });
await apuntar(s);
ok(await p.evaluate(() => /beta/i.test(document.querySelector('.app-topbar-title .beta-chip')?.textContent || '')), 'Plataforma PoC lleva el chip "Beta" en el título');
await p.evaluate((dv) => { PlataformaUI.pedir([dv], { tipo: 'desconectar' }); }, { id: cdev.id, ...JSON.parse(JSON.stringify(cdev.data())) });
await p.waitForSelector('.modal-backdrop.open input[name="plTipo"][value="desconectar"]', { timeout: 8000 });
txt = (await hoja(p)).replace(/\s+/g, ' ');
ok(await p.evaluate(() => document.querySelector('.modal-backdrop.open input[name="plTipo"]:checked')?.value === 'desconectar')
  && /Quien crea las consolas recibe el aviso \(no plataforma\)/.test(txt), 'al pedir desconectar una consola, el diálogo dice que le llega a quien crea las consolas');
await p.type('#plPedNota', 'prueba emulador');
await pulsar(p, 'ok');
ok(await esperarToast(p, 'Pedido a plataforma: PL-'), 'Recepción pide desconectar la consola');
await s.quieto(1200);
const qd = await db.collection('solicitudes_plataforma').where('tipo', '==', 'desconectar').where('device_ids', 'array-contains', cdev.id).get();
const DES = qd.docs[0]?.id;
d = qd.docs[0]?.data() || {};
m = (await correos(DES)).filter(x => x.meta.aviso === 'pedida');
ok(qd.size === 1 && m.length === 1 && m[0].to === USUARIOS.admin && /desconectar 1 consola$/.test(m[0].subject) && /Nombre de la consola/.test(m[0].bodyContent),
  `el aviso de la desconexión le llega a quien crea las consolas, no a quien atiende la plataforma (${m[0]?.to} · ${m[0]?.subject})`);
sinErrores(s, 'Consola (pedir desconexión)');
await s.cerrar();

s = await abrir({ email: VICTOR, carpeta: 'plataforma' }); p = s.page;
await s.ir(`/POC/plataforma.html?s=${DES}`, { esperar: 2500 });
txt = (await s.texto('.pl-wrap')).replace(/\n/g, ' ');
ok(/Desconectar 1 consola/i.test(txt) && /Espera a quien crea las consolas/.test(txt) && !(await p.$(`[data-pl-accion="procesar"][data-pl-id="${DES}"]`)),
  'quien atiende la plataforma la ve, pero no le toca ni la puede marcar');
await s.cerrar();

s = await abrir({ email: USUARIOS.admin, carpeta: 'plataforma' }); p = s.page;
await s.ir(`/POC/plataforma.html?s=${DES}`, { esperar: 2500 });
await apuntar(s);
txt = (await s.texto('.pl-wrap')).replace(/\n/g, ' ');
ok(/Me tocan\s*1/.test(txt) && /Consolas \(1\)/i.test(txt), 'a quien crea las consolas le sale en "Me tocan"');
await p.click(`[data-pl-accion="procesar"][data-pl-id="${DES}"]`);
await p.waitForSelector('.modal-backdrop.open #plHechaNota', { timeout: 8000 });
ok(/desconectaste en plataforma la consola/.test((await hoja(p)).replace(/\s+/g, ' ')), 'el diálogo de "hecha" habla de la consola, no de un radio');
await pulsar(p, 'ok');
ok(await esperarToast(p, `${d.numero} hecha`), 'quien crea las consolas la marca hecha');
await s.quieto(1200);
d = await sol(DES);
m = (await correos(DES)).filter(x => x.meta.aviso === 'hecha');
ok(d.estado === 'hecha' && d.abierta === false && m.length === 1 && m[0].to === USUARIOS.recepcion && /desconectada en plataforma$/.test(m[0].subject),
  'queda hecha y quien la pidió recibe el aviso');
sinErrores(s, 'Consola (desconexión)');
await foto(s, '14-consola-desconectada');
await s.ir('/index.html', { esperar: 2500 });
ok(await p.evaluate(() => [...document.querySelectorAll('.beta-chip')].some(c => /Plataforma PoC/i.test(c.closest('a, .home-card, li, div')?.textContent || ''))), 'la tarjeta de Plataforma PoC en el inicio lleva el chip "Beta"');
await s.cerrar();
await db.collection('solicitudes_plataforma').doc(DES).delete();

await limpiarConsola();
for (const x of (await db.collection('solicitudes_plataforma').where('tipo', '==', 'consola').get()).docs) await x.ref.delete();
await db.collection('empresa').doc('config').set({
  plataforma_consolas: cfgAntes.plataforma_consolas === undefined ? FV.delete() : cfgAntes.plataforma_consolas,
  poc_claves_lectores: cfgAntes.poc_claves_lectores === undefined ? FV.delete() : cfgAntes.poc_claves_lectores,
}, { merge: true });

// ── 8. Las sondas de uso: lo recorrido quedó contado en uso_diario ────────
// (PlataformaUI.uso → window.Uso.accion; se leen en admin/uso.html). Solo se
// exige que existan: una sonda puede perderse si la página se cierra en el acto.
const acciones = ((await db.collection('uso_diario').doc(HOY).get()).data() || {}).acciones || {};
const SONDAS = ['base.como-funciona', 'base.pedir', 'base.pedir-crear:ok', 'bandeja.desde-correo', 'bandeja.procesar', 'bandeja.procesar:ok',
  'orden.hoja', 'orden.devolver:ok', 'orden.verificar:ok', 'auto.desconectar', 'auto.consola', 'bandeja.abrir', 'bandeja.filtro.cerradas',
  'consola.generar', 'ver-consola', 'bandeja.verificar:ok'];
const sinSonda = SONDAS.filter(k => !(acciones[`plataforma.${k}`] > 0));
ok(!sinSonda.length, `las sondas de uso contaron el recorrido (${SONDAS.length - sinSonda.length} de ${SONDAS.length}${sinSonda.length ? '; faltan: ' + sinSonda.join(', ') : ''})`);
ok(Object.keys(acciones).filter(k => k.startsWith('plataforma.')).every(k => /^[a-z0-9._:#/-]{1,60}$/i.test(k)), 'y todas con un nombre que el contador acepta');

await restaurar();
await db.collection('ordenes_de_servicio').doc(ORDEN).delete();
srv.close();
console.log(fallos.length ? `\n${fallos.length} FALLA(S):\n - ${fallos.join('\n - ')}` : '\nplataforma: todo en verde');
process.exit(fallos.length ? 1 : 0);

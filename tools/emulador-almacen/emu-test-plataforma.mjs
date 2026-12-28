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
//   7. Mejoras del 2026-12-11 (Brenda): cada tipo con su color en la lista;
//      "Pedir a plataforma → Desconectar" deja los radios inactivos; la orden
//      trae un renglón con «Programación» y el detalle se abre aparte, con
//      el SIM y la telefónica; las etiquetas de entrega salen llenas; los
//      avisos llevan la tabla; quien prepara los SIM recibe copia y entra a
//      Plataforma PoC.
//   8. Cambios remotos (Brenda, 2026-12-14): al pedir un cambio se dice si
//      los radios están en bodega o taller, o con el cliente; el remoto lo
//      deja hecho plataforma, sin taller. Y un cambio ya procesado que
//      esperaba al taller se cierra con "Los radios están con el cliente".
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
const claveNucleo = require('./src/callable/clavePoc.js').ejecutar;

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
    const result = await (/\/clavePoc$/.test(req.url) ? claveNucleo : ejecutar)({ actor: { uid, email: t.email || '', rol: u.rol || '', nombre: u.nombre || '' }, accion, datos, secreto: SECRETO });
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
const hoja = (p) => p.evaluate(() => [...document.querySelectorAll('.modal-backdrop.open .modal')].pop()?.innerText || '');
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
await db.collection('empresa').doc('config').set({ plataforma_responsables: [VICTOR.toUpperCase()], poc_claves_lectores: [VICTOR, USUARIOS.tecnico] }, { merge: true });

// ── 1. Recepción, Base PoC ────────────────────────────────────────────────
let s = await abrir({ email: USUARIOS.recepcion, carpeta: 'plataforma' });
let p = s.page;
p.on('response', async r => {
  if (r.status() < 400 || /favicon/.test(r.url())) return;
  console.log('       HTTP', r.status(), r.url().slice(0, 140));
  // Un 400 de Firestore: qué escritura fue y por qué (para no adivinar).
  if (r.status() === 400) { try { console.log('         ←', decodeURIComponent(r.request().postData() || '').slice(0, 700), '→', (await r.text()).slice(0, 300)); } catch (_) { /* sin cuerpo */ } }
});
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
// Un radio con SIM, telefónica, teléfono y notas: lo que lleva la etiqueta
// de entrega y lo que consulta quien prepara los SIM Cards.
const SIM_EMU = '8950799000000000991';
const FVD = admin.firestore.FieldValue;
const CAMPOS_SIM = ['operador', 'sim_number', 'sim_phone', 'notas'];
const simAntes = (await db.collection('poc_devices').doc(elegidos[0].id).get()).data();
await db.collection('poc_devices').doc(elegidos[0].id).update({ operador: 'TIGO', sim_number: SIM_EMU, sim_phone: '60000991', notas: 'Entregar con clip (emulador)' });
const restaurar = async () => {
  for (const e of elegidos) await db.collection('poc_devices').doc(e.id).update({ grupos: antes[e.id] });
  await db.collection('poc_devices').doc(elegidos[0].id).update(Object.fromEntries(CAMPOS_SIM.map(k => [k, simAntes[k] === undefined ? FVD.delete() : simAntes[k]])));
};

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
ok(/jose\.solis/.test(m[0]?.cc || '') && m[0].bodyContent.includes(SIM_EMU) && /TIGO/.test(m[0].bodyContent) && /SIM Card<\/th>/.test(m[0].bodyContent),
  `quien prepara los SIM Cards recibe copia, y la tabla dice qué SIM lleva cada radio (cc: ${m[0]?.cc})`);
ok(d.equipos?.[0]?.sim === SIM_EMU && d.equipos[0].operador === 'TIGO' && d.equipos[0].telefono === '60000991' && /clip/.test(d.equipos[0].notas || ''),
  'la foto guarda el SIM, la telefónica, el teléfono y las notas del radio');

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
const colorTipo = (sel) => p.evaluate((x) => { const t = document.querySelector(x); return t ? { cls: t.className, txt: t.textContent.trim(), bg: getComputedStyle(t).backgroundColor, fg: getComputedStyle(t).color } : null; }, sel);
let tt = await colorTipo('.pl-card.is-open .pl-tt');
ok(!!tt && /pl-tt--crear/.test(tt.cls) && tt.txt === 'Crear 2 IDs' && tt.bg === 'rgb(228, 246, 238)', `"Crear 2 IDs" sale en verde en la lista (${tt?.txt} · ${tt?.bg})`);
ok(new RegExp('SIM Card', 'i').test(txt) && txt.includes(SIM_EMU) && /TIGO/.test(txt), 'la tabla de la solicitud trae el SIM Card y la telefónica de cada radio');
ok(await p.evaluate(() => !!document.querySelector('.pl-card.is-open [data-pl-etiquetas]')), 'y el botón "Etiquetas"');
await foto(s, '02-bandeja-plataforma');
// La clave PoC, desde la solicitud (2026-12-22). Este cliente ya tiene radios
// en servicio: quien atiende la plataforma lo lee y no puede generarla.
const CLI_CLAVE = elegidos[0].cliente_id;
await db.recursiveDelete(db.collection('poc_credenciales').doc(CLI_CLAVE));
const cajonClave = () => p.evaluate(() => document.querySelector('[data-clave-cuerpo]')?.innerText || '');
const verBoton = (raiz) => p.evaluate((r) => { const b = document.querySelector(`${r} [data-pl-clave]`); return !!b && getComputedStyle(b).display !== 'none'; }, raiz);
ok(await verBoton('.pl-card.is-open'), 'la solicitud trae el botón "Clave PoC" para quien está en la lista');
await p.click('.pl-card.is-open [data-pl-clave]');
await p.waitForFunction(() => /clave propia/.test(document.querySelector('[data-clave-cuerpo]')?.innerText || ''), { timeout: 15000 });
ok(/en servicio: todos, también los nuevos, usan la clave de siempre/.test(await cajonClave()) && await p.$('[data-clave-accion="generar"]') == null,
  'cliente con radios en servicio: dice que use la clave de siempre y no deja generar otra');
await foto(s, '02b-clave-en-servicio');
await p.click('.modal-backdrop.is-drawer .modal-close');
await s.quieto(500);
// El mismo cliente como si fuera nuevo: sin más radios que los de la solicitud.
const otras = (await db.collection('poc_devices').where('cliente_id', '==', CLI_CLAVE).get()).docs.filter(x => !elegidos.some(e => e.id === x.id) && x.data().deleted !== true);
for (const x of otras) await x.ref.update({ deleted: true });
await p.click('.pl-card.is-open [data-pl-clave]');
await p.waitForSelector('[data-clave-accion="generar"]', { timeout: 15000 });
ok(/cliente nuevo/.test(await cajonClave()), 'cliente nuevo: quien atiende la plataforma puede generar la primera');
await p.click('[data-clave-accion="generar"]');
await p.waitForFunction(() => /Copiar clave/.test(document.querySelector('[data-clave-cuerpo]')?.innerText || ''), { timeout: 15000 });
ok(await p.$('[data-clave-accion="rotar"]') == null, 'la genera, y rotarla no se le ofrece');
await foto(s, '02c-clave-generada');
await p.click('.modal-backdrop.is-drawer .modal-close');
await s.quieto(500);
for (const x of otras) await x.ref.update({ deleted: x.data().deleted ?? false });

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
// Como una solicitud anterior al 2026-12-11: su foto no traía la telefónica,
// el teléfono ni las notas. "Programación" y las etiquetas los traen de la Base PoC.
d = await sol(ID);
await db.collection('solicitudes_plataforma').doc(ID).update({ equipos: d.equipos.map(({ operador, telefono, notas, ...resto }) => resto) });
s = await abrir({ email: USUARIOS.tecnico, carpeta: 'plataforma' }); p = s.page;
await s.ir(`/ordenes/index.html?ficha=${ORDEN}`, { esperar: 2500 });
await apuntar(s);
await p.waitForSelector('.of-drawer [data-pl-hoja]:not([hidden])', { timeout: 20000 }).catch(() => {});
txt = await p.evaluate(() => document.querySelector('.of-drawer [data-pl-hoja]')?.innerText || '');
ok(/Programación/.test(txt) && await p.evaluate(() => !!document.querySelector('.of-drawer [data-pl-hoja] [data-pl-programacion]')), 'técnico: la ficha de la orden trae el botón «Programación»');
ok(!elegidos.some(e => txt.includes(e.unit_id)) && !/Unit ID/i.test(txt) && /2 radios/.test(txt), 'en la orden queda un renglón: los datos de programación ya no van mezclados con los del taller');
ok(/ya procesó la solicitud PL-0001/.test(txt) && /Corrección de plataforma/.test(txt), 'dice en qué va la solicitud y la corrección de plataforma');
const altoHoja = await p.evaluate(() => document.querySelector('.of-drawer [data-pl-hoja]').getBoundingClientRect().height);
ok(altoHoja > 0 && altoHoja < 170, `y ocupa un renglón, no media orden (${Math.round(altoHoja)} px)`);
let acc = await p.evaluate(() => [...document.querySelectorAll('.of-drawer [data-pl-accion]')].map(b => b.dataset.plAccion));
ok(acc.join() === 'verificar,devolver', `sus acciones con el radio en mano: ${acc.join(', ')}`);
await foto(s, '04-hoja-en-la-orden');

// «Programación»: la hoja completa, como la tabla que antes iba por correo.
await p.click('.of-drawer [data-pl-programacion]');
await p.waitForSelector('.modal-backdrop.open .pl-prog', { timeout: 15000 });
await s.quieto(400);
txt = await hoja(p);
ok(/Programación/.test(txt) && txt.includes(d.cliente_nombre) && /PL-0001/.test(txt), `«Programación» abre la hoja con el nombre del cliente (${d.cliente_nombre})`);
ok(elegidos.every(e => txt.includes(e.serial) && txt.includes(e.unit_id)) && txt.includes(GRUPO_BIEN), 'con el serial y el Unit ID de cada radio y los grupos ya corregidos');
ok(/SIM Card/i.test(txt) && txt.includes(SIM_EMU) && /Telef[oó]nica/i.test(txt) && /TIGO/.test(txt) && txt.includes('60000991') && /Entregar con clip/.test(txt),
  'el SIM Card, la telefónica, el teléfono y las notas (en una solicitud anterior al cambio salen de la Base PoC)');
ok(/Se entrega el miércoles/.test(txt) && /Corrección de plataforma/.test(txt), 'la nota de quien la pidió y la corrección de plataforma');
const medidas = await p.evaluate(() => {
  const m = document.querySelector('.modal-backdrop.open .pl-prog').closest('.modal'), w = m.querySelector('.pl-tabla-wrap');
  const r = m.getBoundingClientRect();
  return { ancho: r.width, dentro: r.left >= 0 && r.right <= innerWidth, desborda: w.scrollWidth - w.clientWidth };
});
ok(medidas.ancho >= 1000 && medidas.dentro && medidas.desborda <= 1, `la hoja es ancha y la tabla cabe sin recortarse (${Math.round(medidas.ancho)} px, sobran ${medidas.desborda})`);
await foto(s, '04b-programacion');
ok(await verBoton('.modal-backdrop.open .pl-prog'), 'y el botón "Clave PoC" para el técnico de la lista');
await p.click('.modal-backdrop.open .pl-prog [data-pl-clave]');
await p.waitForSelector('[data-clave-accion="copiar"]:not([disabled])', { timeout: 15000 });
await p.click('[data-clave-accion="copiar"]');
await p.waitForFunction(() => /Copiar de nuevo/.test(document.querySelector('[data-clave-cuerpo]')?.innerText || ''), { timeout: 15000 });
await foto(s, '04c-clave-tecnico');
const rastroClave = (await db.collection('poc_claves_audit').where('cliente_id', '==', CLI_CLAVE).get()).docs.map(x => x.data()).filter(x => x.accion === 'CLAVE_POC_VER' && x.actor_uid === tec.uid);
ok(rastroClave.length >= 1 && rastroClave.every(x => x.orden_id === ORDEN), 'la copia desde «Programación» y el rastro dice desde qué orden');
await p.click('.modal-backdrop.is-drawer .modal-close');
await s.quieto(500);
ok(await p.$('.modal-backdrop.open .pl-prog') != null, 'al cerrar la clave, «Programación» sigue abierta');
// "Etiquetas" abre las de ESTA orden en otra pestaña (aquí se atrapa la dirección).
await p.evaluate(() => { window.__abierto = []; window.open = (u) => { window.__abierto.push(String(u)); return null; }; });
await pulsar(p, 'etiquetas');
const URL_ETIQUETAS = await p.evaluate(() => window.__abierto[0] || '');
ok(URL_ETIQUETAS.startsWith(`/POC/etiquetas.html?s=${ID}&seriales=`) && elegidos.every(e => decodeURIComponent(URL_ETIQUETAS).includes(e.serial)),
  `"Etiquetas" abre las etiquetas de los radios de esta orden (${URL_ETIQUETAS.slice(0, 60)}…)`);
ok(await p.evaluate(() => !!document.querySelector('.modal-backdrop.open .pl-prog')), 'y la hoja sigue abierta');
await pulsar(p, 'cerrar');
await p.click('.of-drawer [data-pl-etiquetas]');
ok((await p.evaluate(() => window.__abierto.length)) === 2, 'el renglón de la orden también trae "Etiquetas"');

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
  ok(/Programación/.test(txt) && /ya procesó la solicitud PL-0001/.test(txt), 'la fila desplegada de la orden trae el mismo renglón');
  await foto(s, '06-hoja-en-la-fila');
  await p.click(`tr.filaDetalle[data-orden-id="${ORDEN}"] [data-pl-programacion]`);
  await p.waitForSelector('.modal-backdrop.open .pl-prog', { timeout: 15000 });
  txt = await hoja(p);
  ok(elegidos.every(e => txt.includes(e.unit_id)) && txt.includes(SIM_EMU) && /Ya quedó el grupo en los dos/.test(txt), 'y «Programación» abre desde ahí la misma hoja, sin plegar la fila');
  await pulsar(p, 'cerrar');
  ok(await p.evaluate((id) => !!document.querySelector(`tr.filaDetalle[data-orden-id="${id}"] [data-pl-hoja]`), ORDEN), 'la fila sigue desplegada');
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

// ── 3b. Las etiquetas de entrega, con la plantilla del taller ─────────────
const PX_MM = 96 / 25.4;
const leerEtiquetas = () => p.evaluate(() => [...document.querySelectorAll('.et')].map(x => {
  const r = x.getBoundingClientRect();
  return { serial: x.dataset.etSerial, txt: x.innerText.replace(/\s+/g, ' '), w: r.width, h: r.height,
    campos: [...x.querySelectorAll('dt')].map(t => t.textContent).join(),
    valores: [...x.querySelectorAll('dd')].map(t => t.textContent.trim()),
    desborda: [...x.querySelectorAll('.et-f:not(.et-f--2) dd')].some(dd => dd.scrollWidth > dd.clientWidth + 1) || x.scrollHeight > x.clientHeight + 1,
    logo: !!x.querySelector('.et-cab img')?.naturalWidth };
}));
const paginasPdf = async () => { const b = Buffer.from(await p.pdf({ preferCSSPageSize: true, printBackground: true })); return { n: (b.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length, b }; };
await s.ir(URL_ETIQUETAS, { esperar: 2000 });
await p.waitForSelector('.et', { timeout: 20000 }).catch(() => {});
await s.quieto(600);
let ets = await leerEtiquetas();
ok(ets.length === 2 && ets.every(e => e.campos === 'Empresa,Serial,Nombre,Telefónica,SIM Card') && ets.every(e => /QC:/.test(e.txt) && /Fecha:/.test(e.txt) && /CECOMUNICA/.test(e.txt)),
  `una etiqueta por radio, con los campos de la plantilla (${ets.length}: ${ets[0]?.campos})`);
const et0 = ets.find(e => e.serial === elegidos[0].serial) || { valores: [] };
ok(et0.valores[0] === d.cliente_nombre && et0.valores[1] === elegidos[0].serial && et0.valores[3] === 'TIGO' && et0.valores[4] === SIM_EMU && !!et0.valores[2],
  `ya llena: ${et0.valores.join(' | ')}`);
ok(ets.every(e => Math.abs(e.w - 80.8 * PX_MM) < 1.5 && Math.abs(e.h - 58.3 * PX_MM) < 1.5), `del tamaño de la plantilla, 80,8 × 58,3 mm (${(ets[0]?.w / PX_MM).toFixed(1)} × ${(ets[0]?.h / PX_MM).toFixed(1)} mm)`);
ok(ets.every(e => !e.desborda && e.logo), 'nada se sale de su casilla y el logo carga');
const [ya, ym, yd] = HOY.split('-');
const hoyEt = `${+yd} ${['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'][+ym - 1]} ${ya}`;
ok(ets.every(e => e.txt.includes(hoyEt)), `con la fecha de hoy (${hoyEt}), que se puede cambiar`);
ok(await p.evaluate(() => [...document.querySelectorAll('.et-fecha')].every(x => x.scrollWidth <= x.clientWidth + 1)), 'y la fecha cabe en su casilla');
await p.evaluate(() => { const i = document.getElementById('etFecha'); i.value = ''; i.dispatchEvent(new Event('change')); });
ok(await p.evaluate(() => [...document.querySelectorAll('.et-fecha')].every(x => /^[_ \/]+$/.test(x.textContent))), 'sin fecha queda la raya para escribirla a mano');
await p.evaluate((h) => { const i = document.getElementById('etFecha'); i.value = h; i.dispatchEvent(new Event('change')); }, HOY);
let pdf = await paginasPdf();
ok(pdf.n === 1, `al imprimir, las 2 caben en una hoja carta (${pdf.n} página)`);
if (CAPTURAS) { fs.writeFileSync(`${CAPTURAS}/10-etiquetas.pdf`, pdf.b); }
await foto(s, '10-etiquetas');
sinErrores(s, 'Etiquetas');

// Muchos radios (Brenda: "¿cómo se vería con muchos?"): 12 radios, como un hotel.
const MUCHOS = 'emu-muchos-radios';
await db.collection('solicitudes_plataforma').doc(MUCHOS).set({
  ...d, numero: 'PL-9999', estado: 'procesada', abierta: true, cliente_nombre: 'EUROLATIN HOTELS PANAMA, S.A. - THE WESTIN PLAYA BONITA', n_equipos: 12,
  nota: 'Orden 2026121004', correccion: null,
  equipos: Array.from({ length: 12 }, (_, i) => ({ device_id: `emu-m${i}`, serial: `25219A09${String(40 + i)}`, unit_id: String(279100 + i), radio_name: `WPB${i + 1}`,
    modelo: 'HYTERA PNC460', ip: 'main.cecomunica.net', gps: i % 2 === 0, grupos: ['WESTIN GENERAL', 'SEGURIDAD', 'AMA DE LLAVES'], sim: `89507029024193183${String(40 + i)}`,
    operador: i % 3 ? 'TIGO' : '+MOVIL', telefono: `682033${String(40 + i)}`, notas: i === 3 ? 'Con audífono' : '' })),
  device_ids: Array.from({ length: 12 }, (_, i) => `emu-m${i}`), seriales_norm: Array.from({ length: 12 }, (_, i) => `25219A09${String(40 + i)}`),
});
await s.ir(`/POC/etiquetas.html?s=${MUCHOS}`, { esperar: 2000 });
await p.waitForSelector('.et', { timeout: 20000 }).catch(() => {});
await s.quieto(600);
ets = await leerEtiquetas();
pdf = await paginasPdf();
ok(ets.length === 12 && (await p.evaluate(() => document.querySelectorAll('.et-hoja').length)) === 2 && pdf.n === 2, `12 radios: 12 etiquetas en 2 hojas carta, 8 por hoja (${ets.length} etiquetas, ${pdf.n} páginas)`);
ok(ets.every(e => !e.desborda) && /WESTIN PLAYA BONITA/.test(ets[0]?.valores[0] || ''), 'un nombre de empresa largo cabe en sus dos renglones');
if (CAPTURAS) { fs.writeFileSync(`${CAPTURAS}/11-etiquetas-12.pdf`, pdf.b); }
await foto(s, '11-etiquetas-12');
await s.ir(`/POC/plataforma.html?s=${MUCHOS}`, { esperar: 1500 });
await p.evaluate(async (id) => { PlataformaUI.programacion(await PlataformaService.get(id), { origen: 'bandeja' }); }, MUCHOS);
await p.waitForSelector('.modal-backdrop.open .pl-prog [data-pl-filtro]', { timeout: 15000 }).catch(() => {});
await s.quieto(400);
const filas = () => p.evaluate(() => [...document.querySelectorAll('.modal-backdrop.open [data-pl-fila]')].filter(f => !f.hidden).length);
const alto = await p.evaluate(() => { const m = document.querySelector('.modal-backdrop.open .pl-prog').closest('.modal').getBoundingClientRect(); return m.bottom <= innerHeight + 1 && m.top >= -1; });
ok((await filas()) === 12 && alto, 'con 12 radios «Programación» los lista todos y la hoja cabe en la pantalla (la tabla tiene su propio scroll)');
await foto(s, '12-programacion-12');
await p.type('.modal-backdrop.open [data-pl-filtro]', 'wpb12');
ok((await filas()) === 1 && /1 de 12 radios/.test(await hoja(p)), 'y el filtro deja solo el radio que se busca');
await pulsar(p, 'cerrar');
await db.collection('solicitudes_plataforma').doc(MUCHOS).delete();
sinErrores(s, 'Programación con muchos radios');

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
ok(/Motivo de la desconexión\s*Falta de pago — prueba emulador/.test(txt) && elegidos.every(e => txt.includes(e.unit_id)) && !/Grupos \(/.test(txt), 'la tarjeta trae el motivo y el Unit ID de cada radio, sin grupos');
const etiquetas = await p.evaluate(() => [...document.querySelectorAll('.pl-card.is-open [data-pl-accion]')].map(b => b.textContent.trim()));
ok(etiquetas[0] === 'Marcar hecha', `su acción es "Marcar hecha" (${etiquetas.join(', ')})`);
tt = await p.evaluate(() => { const t = document.querySelector('.pl-card.is-open .pl-tt'); return t ? { cls: t.className, txt: t.textContent.trim(), bg: getComputedStyle(t).backgroundColor } : null; });
ok(!!tt && /pl-tt--desconectar/.test(tt.cls) && tt.txt === 'Desconectar 2 radios' && tt.bg === 'rgb(250, 234, 234)', `"Desconectar 2 radios" sale en rojo (${tt?.txt} · ${tt?.bg})`);
ok(!(await p.evaluate(() => document.querySelector('.pl-card.is-open [data-pl-etiquetas]'))), 'una desconexión no ofrece etiquetas');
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
// Brenda, 2026-12-11: "ya desconectó el radio de SEPROSA" no decía cuál.
ok(m.length === 1 && elegidos.every(e => m[0].bodyContent.includes(e.serial) && m[0].bodyContent.includes(e.unit_id)) && m[0].bodyContent.includes(SIM_EMU)
  && /Pidió: /.test(m[0].bodyContent) && /Motivo de la desconexión<\/div>[\s\S]*?Falta de pago — prueba emulador/.test(m[0].bodyContent) && elegidos.every(e => m[0].text.includes(e.serial)),
  'y lleva el detalle como respaldo: cada serial, su Unit ID y su SIM, quién la pidió y el motivo');
txt = (await s.texto('.pl-wrap')).replace(/\n/g, ' ');
ok(/Me tocan\s*0/.test(txt), 'sale de "Me tocan"');
try { await p.waitForFunction(() => { const b = document.querySelector('[data-rail-badge="plataforma"]'); return b && b.style.display === 'none'; }, { timeout: 15000 }); ok(true, 'y el contador del menú se apaga'); }
catch (_) { ok(false, 'y el contador del menú se apaga'); }
await p.evaluate(() => { document.querySelector('[data-f="cerradas"]').click(); });
await s.quieto(500);
ok(/Hecha en plataforma/.test(await s.texto('.pl-wrap')), 'en "Cerradas" figura como "Hecha en plataforma"');
sinErrores(s, 'Plataforma PoC (desconexión)');
await s.cerrar();
// ── 5b. "Pedir a plataforma → Desconectar" deja los radios inactivos ──────
// (Brenda, 2026-12-11: pidió la desconexión de dos radios y siguieron en verde)
for (const e of elegidos) await db.collection('poc_devices').doc(e.id).update({ activo: true, ...SELLO });
const fichas = () => Promise.all(elegidos.map(async e => (await db.collection('poc_devices').doc(e.id).get()).data()));
const enPantalla = () => p.evaluate((ids) => ids.map(id => PocList._docsPorId.get(id)?.activo), elegidos.map(e => e.id));
s = await abrir({ email: USUARIOS.recepcion, carpeta: 'plataforma' }); p = s.page;
await s.ir('/POC/index.html', { esperar: 1500 });
await apuntar(s);
await p.type('#filtroValor', CLIENTE);
await p.waitForFunction(() => /en la búsqueda/.test(document.getElementById('resumenEquiposTop')?.textContent || ''), { timeout: 90000 });
await s.quieto(800);
ok((await marcar()) === 2, 'los dos radios, activos, están en la lista');
await p.click('#btnPedirPlataforma');
await p.waitForSelector('.modal-backdrop.open #plPedNota', { timeout: 10000 });
ok(await p.evaluate(() => document.querySelector('.modal-backdrop.open [data-pl-baja]').hidden), 'al pedir crear IDs no se pregunta el motivo de la baja');
await p.evaluate(() => { document.querySelector('input[name="plTipo"][value="desconectar"]').click(); });
txt = await hoja(p);
ok(await p.evaluate(() => !document.querySelector('.modal-backdrop.open [data-pl-baja]').hidden) && /Motivo de la baja/.test(txt) && /Los 2 pasan a inactivo en la Base PoC/.test(txt.replace(/\s+/g, ' ')),
  'al elegir "Desconectar" pide el motivo de la baja y avisa que los 2 pasan a inactivo');
await foto(s, '13-pedir-desconectar');
await p.select('.modal-backdrop.open #plPedMotivo', 'falta_pago');
await p.type('.modal-backdrop.open #plPedNota', 'prueba pedir');
await pulsar(p, 'ok');
ok(await esperarToast(p, 'Pedido a plataforma: PL-0004\\. 2 radios pasaron a inactivo en la Base PoC'), 'se pide (PL-0004) y avisa que los 2 radios pasaron a inactivo');
// SIM del radio que quedó inactivo: la misma pregunta de "Dar de baja" (aquí, conservarlo).
let preguntoSim = false;
try { await p.waitForSelector('.overlay [data-action="cancel"]', { timeout: 8000 }); preguntoSim = /SIM/.test(await p.evaluate(() => document.querySelector('.overlay')?.innerText || '')); await p.click('.overlay [data-action="cancel"]'); } catch (_) { /* sin pregunta */ }
ok(preguntoSim, 'y pregunta qué hacer con el SIM del radio, como "Dar de baja"');
await s.quieto(1200);
let fx = await fichas();
ok(fx.every(x => x.activo === false && x.inactivo_motivo === 'falta_pago' && x.inactivo_detalle === 'prueba pedir' && /cecrecep/.test(x.inactivo_por || '') && !!x.inactivo_desde),
  `en la Base PoC quedan inactivos, con el motivo, la fecha y quién (${fx.map(x => x.activo + '/' + x.inactivo_motivo).join(', ')})`);
ok((await enPantalla()).every(a => a === false) && await p.evaluate(() => document.getElementById('soloRecientes').checked) && (await marcar()) === 2,
  'la lista los muestra inactivos, en "Baja reciente", sin recargar la página');
const PED = (await todas()).find(x => x.numero === 'PL-0004') || {};
ok(PED.tipo === 'desconectar' && PED.estado === 'pendiente' && PED.nota === 'Falta de pago — prueba pedir', `la solicitud lleva el motivo (${PED.nota})`);
const logs = (await db.collection('poc_logs').where('origen', '==', 'plataforma').get()).docs.map(x => x.data()).filter(l => elegidos.some(e => e.id === l.equipo_id));
ok(logs.length === 2 && logs.every(l => l.accion === 'baja' && l.motivo === 'Falta de pago — prueba pedir' && l.cambios?.despues?.activo === false), 'y cada ficha guarda el rastro de la baja');
await foto(s, '14-inactivos-tras-pedir');

// El camino de vuelta: pedir la reconexión los devuelve a activo.
await p.click('#btnPedirPlataforma');
await p.waitForSelector('.modal-backdrop.open #plPedNota', { timeout: 10000 });
await p.evaluate(() => { document.querySelector('input[name="plTipo"][value="reconectar"]').click(); });
ok(/Los 2 vuelven a activo en la Base PoC/.test((await hoja(p)).replace(/\s+/g, ' ')), 'al elegir "Reconectar" avisa que los 2 vuelven a activo');
await pulsar(p, 'ok');
ok(await esperarToast(p, 'PL-0004\\): se canceló.*2 radios volvieron a activo en la Base PoC'), 'reconectar antes de que plataforma atienda cancela la desconexión y los devuelve a activo');
await s.quieto(1200);
fx = await fichas();
ok(fx.every(x => x.activo === true && !('inactivo_motivo' in x) && !('inactivo_desde' in x)), 'en la Base PoC vuelven a activo, sin el sello de la baja');
ok((await enPantalla()).every(a => a === true), 'y la lista los muestra activos');
for (const x of (await db.collection('poc_logs').where('origen', '==', 'plataforma').get()).docs) await x.ref.delete();
sinErrores(s, 'Base PoC (pedir desconectar / reconectar)');
await s.cerrar();
for (const e of elegidos) await db.collection('poc_devices').doc(e.id).update({ activo: activoAntes[e.id] !== false, ...SELLO });

// ── 5c. Quien prepara los SIM Cards consulta en Plataforma PoC ────────────
s = await abrir({ email: USUARIOS.inventario, carpeta: 'plataforma' }); p = s.page;
await s.ir(`/POC/plataforma.html?s=${ID}`, { esperar: 2000 });
txt = await s.texto('body');
ok(/POC\/plataforma/.test(p.url()) && /Plataforma PoC/.test(txt) && txt.includes(SIM_EMU), 'inventario (quien prepara los SIM) entra a Plataforma PoC y ve qué SIM lleva cada radio');
ok(!(await p.evaluate(() => document.querySelectorAll('.pl-card.is-open [data-pl-accion]').length)), 'solo consulta: sin acciones');
ok(await p.evaluate(() => !!document.querySelector('[data-rail-id="plataforma"], a[href*="POC/plataforma.html"]')), 'y lo tiene en su menú');
await foto(s, '15-inventario-consulta-sim');
sinErrores(s, 'Plataforma PoC (inventario)');
await s.cerrar();

s = await abrir({ email: USUARIOS.vendedor, carpeta: 'plataforma' }); p = s.page;
await s.ir('/POC/plataforma.html', { esperar: 2500 });
ok(!/POC\/plataforma/.test(p.url()) || /no es de tu rol/.test((await s.toasts()).map(t => t.msg).join(' ')), 'un vendedor no entra a Plataforma PoC');
await s.cerrar();

// Configuración trae la lista de quién atiende la plataforma.
s = await abrir({ email: USUARIOS.admin, carpeta: 'plataforma' }); p = s.page;
await s.ir('/admin/config.html', { esperar: 2000 });
txt = await s.texto();
ok(/Atiende la plataforma PoC/.test(txt) && /Recordatorio diario de plataforma PoC/.test(txt) && /Crea las consolas de despacho PoC/.test(txt), 'Configuración trae quién atiende la plataforma, quién crea las consolas y quién recibe copia del recordatorio');
ok(/Prepara los SIM Cards de una programación/.test(txt), 'y quién prepara los SIM Cards de una programación');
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
ok(/Crear la consola/.test(txt) && /Agregarle grupos o cambiar algo en la consola/.test(txt) && !/Crear el ID/.test(txt), '"Pedir a plataforma" sobre una consola ofrece crearla o agregarle grupos, no crear IDs');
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

// ── 7b. Cambios remotos: los radios están con el cliente ──────────────────
// (Brenda, 2026-12-14: GANDER y SITE ONE tenían cambios ya hechos por
// plataforma que seguían "pendientes de verificar" en el taller)
s = await abrir({ email: USUARIOS.recepcion, carpeta: 'plataforma' }); p = s.page;
await s.ir('/POC/index.html', { esperar: 1500 });
await apuntar(s);
await p.type('#filtroValor', CLIENTE);
await p.waitForFunction(() => /en la búsqueda/.test(document.getElementById('resumenEquiposTop')?.textContent || ''), { timeout: 90000 });
await s.quieto(800);
ok((await marcar()) === 2, 'los dos radios están en la lista para pedir un cambio');
await p.click('#btnPedirPlataforma');
await p.waitForSelector('.modal-backdrop.open #plPedNota', { timeout: 10000 });
const dondeOculto = () => p.evaluate(() => document.querySelector('.modal-backdrop.open [data-pl-donde]').hidden);
ok(await dondeOculto(), 'al pedir crear IDs no se pregunta dónde están los radios');
await p.evaluate(() => { document.querySelector('input[name="plTipo"][value="cambio"]').click(); });
txt = (await hoja(p)).replace(/\s+/g, ' ');
ok(!(await dondeOculto()) && /¿Dónde están los radios\?/.test(txt) && /En bodega o taller/.test(txt) && /Con el cliente \(cambio remoto\)/.test(txt),
  'al elegir "Cambiar algo en radios que ya existen" pregunta dónde están: en bodega o taller, o con el cliente');
ok(await p.evaluate(() => !document.querySelector('.modal-backdrop.open input[name="plDonde"]:checked')), 'sin ninguna marcada de entrada: hay que decirlo');
await s.quieto(300);
await p.click('.modal-backdrop.open #plPedNota');
await p.type('.modal-backdrop.open #plPedNota', 'Quitar el grupo ZZ-EMU');
await pulsar(p, 'ok');
ok(await esperarToast(p, 'Di dónde están los radios'), 'sin decir dónde están no se envía');
await p.evaluate(() => { document.querySelector('.modal-backdrop.open input[name="plDonde"][value="cliente"]').click(); });
ok(/Como el cambio es remoto, no pasa por Taller/.test((await hoja(p)).replace(/\s+/g, ' ')), 'al marcar "Con el cliente" explica que no pasa por Taller');
await foto(s, '16-pedir-cambio-remoto');
await pulsar(p, 'ok');
ok(await esperarToast(p, 'Pedido a plataforma: PL-\\d+'), 'se pide el cambio remoto');
await s.quieto(800);
const REM = (await todas()).filter(x => x.tipo === 'cambio').pop() || {};
ok(REM.remoto === true && REM.estado === 'pendiente' && REM.n_equipos === 2 && REM.nota === 'Quitar el grupo ZZ-EMU', `la solicitud ${REM.numero} queda marcada como remota`);
m = await correos(REM.id);
ok(m.length === 1 && m[0].to === VICTOR && /: cambio remoto en 2 radios$/.test(m[0].subject) && /no pasa por Taller/.test(m[0].bodyContent) && elegidos.every(e => m[0].bodyContent.includes(e.serial)),
  `el aviso a plataforma dice que es remoto y trae la tabla (${m[0]?.subject})`);
sinErrores(s, 'Base PoC (pedir cambio remoto)');
await s.cerrar();

s = await abrir({ email: VICTOR, carpeta: 'plataforma' }); p = s.page;
await s.ir(`/POC/plataforma.html?s=${REM.id}`, { esperar: 2500 });
await apuntar(s);
await p.waitForSelector('.pl-card.is-open .pl-det', { timeout: 8000 });
txt = (await s.texto('.pl-card.is-open')).replace(/\s+/g, ' ');
tt = await p.evaluate(() => { const x = document.querySelector('.pl-card.is-open .pl-tt'); return x ? { cls: x.className, txt: x.textContent.trim() } : null; });
ok(!!tt && /pl-tt--cambio/.test(tt.cls) && tt.txt === 'Cambio remoto en 2 radios', `en la lista sale como "Cambio remoto en 2 radios" (${tt?.txt})`);
ok(/Cambio remoto: los radios están con el cliente\. No pasa por Taller/.test(txt) && /grupos \(\d+\)/i.test(txt) && elegidos.every(e => txt.includes(e.serial)),
  'la tarjeta avisa que es remoto y trae la tabla completa, con los grupos');
let btsR = await p.evaluate(() => [...document.querySelectorAll('.pl-card.is-open [data-pl-accion]')].map(b => b.textContent.trim()));
ok(btsR[0] === 'Marcar hecha' && !btsR.some(b => /procesada|con el cliente/.test(b)) && !(await p.$('.pl-card.is-open [data-pl-etiquetas]')),
  `su acción es "Marcar hecha", sin etiquetas (${btsR.join(', ')})`);
await foto(s, '17-cambio-remoto-en-la-bandeja');
await p.click('.pl-card.is-open [data-pl-accion="procesar"]');
await p.waitForSelector('.modal-backdrop.open #plHechaNota', { timeout: 8000 });
ok(/ya hiciste el cambio en plataforma en los 2 radios\. Están con el cliente: no pasa por Taller/.test((await hoja(p)).replace(/\s+/g, ' ')), 'el diálogo pide confirmar que ya hizo el cambio, y recuerda que no pasa por Taller');
// El diálogo le da el foco a su botón principal en el siguiente cuadro: se
// espera a que pase, o un espacio de la nota pulsaría "Marcar hecha".
await s.quieto(400);
await p.click('#plHechaNota');
await p.type('#plHechaNota', 'Que apaguen y enciendan');
await pulsar(p, 'ok');
ok(await esperarToast(p, `${REM.numero} hecha`), 'plataforma la marca hecha');
await s.quieto(1500);
d = await sol(REM.id);
ok(d.estado === 'hecha' && d.abierta === false && d.correccion?.nota === 'Que apaguen y enciendan', `queda hecha y cerrada, sin pasar por el taller (${d.estado})`);
m = (await correos(REM.id)).filter(x => x.meta.aviso !== 'pedida');
ok(m.length === 1 && m[0].meta.aviso === 'hecha' && /cecrecep/.test(m[0].to) && !/marcos|solangel|ovidio/.test(`${m[0].to},${m[0].cc || ''}`) && /: cambio hecho en plataforma$/.test(m[0].subject),
  `el único aviso es para quien la pidió; al taller no le llega nada (${m[0]?.subject})`);
sinErrores(s, 'Plataforma PoC (cambio remoto)');
await s.cerrar();

// Un cambio pedido "en taller" que plataforma ya procesó, y resulta que los
// radios estaban con el cliente: Recepción lo dice y deja de esperar al taller.
const actorDe = async (email) => {
  const u = (await db.collection('usuarios').where('email', '==', email).limit(1).get()).docs[0];
  return { uid: u.id, email, rol: u.data().rol, nombre: u.data().nombre };
};
const TAR = await ejecutar({ actor: await actorDe(USUARIOS.recepcion), accion: 'pedir', datos: { tipo: 'cambio', device_ids: elegidos.map(e => e.id), nota: 'Renombrar los radios' } });
await ejecutar({ actor: await actorDe(VICTOR), accion: 'procesar', datos: { id: TAR.id } });
d = await sol(TAR.id);
ok(d.estado === 'procesada' && !d.remoto, `${TAR.numero}: un cambio "en taller", procesado, espera la verificación del taller`);

s = await abrir({ email: USUARIOS.tecnico, carpeta: 'plataforma' }); p = s.page;
await s.ir(`/POC/plataforma.html?s=${TAR.id}`, { esperar: 2500 });
await p.waitForSelector('.pl-card.is-open .pl-det', { timeout: 8000 });
btsR = await p.evaluate(() => [...document.querySelectorAll('.pl-card.is-open [data-pl-accion]')].map(b => b.dataset.plAccion));
txt = (await s.texto('.pl-wrap')).replace(/\n/g, ' ');
ok(/Me tocan\s*[1-9]/.test(txt) && btsR.includes('verificar') && !btsR.includes('remoto'), `al técnico le toca verificarla, y él no puede decir que es remota (${btsR.join(', ')})`);
await s.cerrar();

s = await abrir({ email: USUARIOS.recepcion, carpeta: 'plataforma' }); p = s.page;
await s.ir(`/POC/plataforma.html?s=${TAR.id}`, { esperar: 2500 });
await apuntar(s);
await p.waitForSelector('.pl-card.is-open .pl-det', { timeout: 8000 });
ok((await p.evaluate(() => document.querySelector('.pl-card.is-open [data-pl-accion="remoto"]')?.textContent.trim())) === 'Los radios están con el cliente',
  'Recepción tiene el botón "Los radios están con el cliente"');
await foto(s, '18-boton-con-el-cliente');
await p.click('.pl-card.is-open [data-pl-accion="remoto"]');
await p.waitForSelector('.overlay [data-action="confirm"]', { timeout: 8000 });
txt = await p.evaluate(() => [...document.querySelectorAll('.overlay')].pop()?.innerText || '');
ok(/Los radios están con el cliente/.test(txt) && /queda hecha/.test(txt) && /sale de la lista de Taller/.test(txt), 'pide confirmar y dice que queda hecha y sale de la lista de Taller');
await foto(s, '19-confirmar-con-el-cliente');
await p.evaluate(() => { [...document.querySelectorAll('.overlay [data-action="confirm"]')].pop().click(); });
ok(await esperarToast(p, `${TAR.numero} hecha: cambio remoto`), 'avisa que quedó hecha');
await s.quieto(1500);
d = await sol(TAR.id);
ok(d.estado === 'hecha' && d.abierta === false && d.remoto === true && /Brenda/.test(d.remota?.por_nombre || '') && /cambio remoto/.test(d.historial[d.historial.length - 1].accion),
  `queda hecha y cerrada, con quién lo indicó (${d.estado} · ${d.remota?.por_nombre})`);
m = (await correos(TAR.id)).filter(x => x.meta.aviso === 'remota');
ok(m.length === 1 && /marcos\.perez/.test(m[0].to) && /solangel\.hosang/.test(m[0].to) && /: cambio remoto, ya no hay que verificarla$/.test(m[0].subject) && elegidos.every(e => m[0].bodyContent.includes(e.serial)),
  `al taller se le avisa que ya no tiene que verificarla (${m[0]?.subject})`);
// Al cerrarse sale de las listas de pendientes: está en "Cerradas".
await p.evaluate(() => { document.querySelector('[data-f="cerradas"]').click(); });
await s.quieto(600);
await p.click(`[data-pl-abrir="${TAR.id}"]`);
await p.waitForSelector('.pl-card.is-open .pl-det', { timeout: 8000 });
txt = (await s.texto('.pl-card.is-open')).replace(/\s+/g, ' ');
ok(/Hecha en plataforma/.test(txt) && /Cambio remoto en 2 radios/.test(txt) && /lo indicó Brenda/.test(txt) && !(await p.$('.pl-card.is-open [data-pl-accion]'))
  && /Brenda Martinez/.test(await p.evaluate(() => document.querySelector('.pl-card.is-open .pl-card-espera')?.textContent || '')),
  'queda en "Cerradas" como "Hecha en plataforma", con quién indicó que era remota y sin acciones');
await foto(s, '20-hecha-por-remoto');
sinErrores(s, 'Plataforma PoC (los radios están con el cliente)');
await s.cerrar();

s = await abrir({ email: USUARIOS.tecnico, carpeta: 'plataforma' }); p = s.page;
await s.ir(`/POC/plataforma.html?s=${TAR.id}`, { esperar: 2500 });
await p.waitForSelector('.pl-card.is-open .pl-det', { timeout: 8000 });
txt = (await s.texto('.pl-wrap')).replace(/\n/g, ' ');
ok(/Me tocan\s*0/.test(txt) && !(await p.$('.pl-card.is-open [data-pl-accion]')), 'al técnico ya no le toca: "Me tocan" en 0 y sin nada que marcar');
sinErrores(s, 'Plataforma PoC (técnico, tras el cambio remoto)');
await s.cerrar();

// ── 9. Observaciones de Brenda, 2026-12-18 ───────────────────────────────
// Notas con formato; otra gestión sobre un radio pendiente; desconectar una
// ficha cerrada sin reabrirla; agregar radios a una consola que ya existe;
// el SIM que llega después; la orden con dos solicitudes; copia de avisos.
const ZUL = 'zuleika.diaz@cecomunica.com', SOL = 'solangel.hosang@cecomunica.com';
const cfgAntes9 = (await db.collection('empresa').doc('config').get()).data() || {};
await db.collection('empresa').doc('config').set({ plataforma_avisos_copia: [ZUL, SOL] }, { merge: true });
const CERRADA = 'emu-pl-cerrada', CONSOLA2 = 'emu-pl-consola2';
const base1 = (await db.collection('poc_devices').doc(elegidos[1].id).get()).data();
await db.collection('poc_devices').doc(CERRADA).set({ ...base1, serial: 'ZZEMUCERR01', unit_id: '9999901', unit_id_num: 9999901, radio_name: 'ZZ CERRADA',
  deleted: true, activo: false, sim_number: '', cierre: { sim_number: '8950799000000000777', operador: 'TIGO' } });
await db.collection('poc_devices').doc(CONSOLA2).set({ ...base1, serial: 'CONSOLA', unit_id: 'ZZEMU9', unit_id_num: null, radio_name: 'CONSOLA ZZ EMU',
  grupos: [GRUPO_BIEN], deleted: false, activo: true, sim_number: '' });
const deFicha = (id) => p.evaluate(async (x) => { const g = await firebase.firestore().collection('poc_devices').doc(x).get(); return { id: g.id, ...g.data() }; }, id);
const pedirEn = (ids) => p.evaluate(async (xs) => {
  const ds = await Promise.all(xs.map(async (x) => { const g = await firebase.firestore().collection('poc_devices').doc(x).get(); return { id: g.id, ...g.data() }; }));
  window.__pedido = PlataformaUI.pedir(ds); return true;
}, ids);

s = await abrir({ email: USUARIOS.recepcion, carpeta: 'plataforma' }); p = s.page;
await s.ir('/POC/index.html', { esperar: 1500 });
await apuntar(s);
// (a) Las notas con formato, y la copia a Zuleika y Solangel.
await pedirEn(elegidos.map(e => e.id));
await p.waitForSelector('.modal-backdrop.open #plPedNota', { timeout: 10000 });
txt = await hoja(p);
ok(/Agregar grupos a una consola/.test(txt) && /Meter un radio en un grupo es "Cambiar algo"/.test(txt), 'el diálogo ofrece una quinta opción: agregar grupos a una consola (y dice que meter un radio en un grupo es un cambio)');
const barra = await p.evaluate(() => [...document.querySelectorAll('.modal-backdrop.open .pl-fmt-btn')].map(b => b.textContent.trim()));
ok(barra.join('|') === 'N|• Viñetas|1. Numeración', `la nota trae negrita, viñetas y numeración (${barra.join(' · ')})`);
await p.evaluate(() => { document.querySelector('input[name="plTipo"][value="cambio"]').click(); document.querySelector('input[name="plDonde"][value="taller"]').click(); });
await s.quieto(300);
await p.click('#plPedNota');
await p.type('#plPedNota', 'Agregar al grupo ');
await p.keyboard.down('Control'); await p.keyboard.press('KeyB'); await p.keyboard.up('Control');
await p.type('#plPedNota', 'ZZ-EMU NUEVO');
await p.evaluate(() => { const t = document.getElementById('plPedNota'); t.selectionStart = t.selectionEnd = t.value.length; });
await p.keyboard.press('ArrowRight'); await p.keyboard.press('ArrowRight');
await p.keyboard.press('Enter');
await p.click('.modal-backdrop.open [data-pl-fmt="ul"]');
await p.type('#plPedNota', 'el primero');
await p.keyboard.press('Enter');
await p.type('#plPedNota', '- el segundo');
const escrito9 = await p.evaluate(() => document.getElementById('plPedNota').value);
ok(/^Agregar al grupo \*\*ZZ-EMU NUEVO\*\*\n- el primero\n- el segundo$/.test(escrito9), `Ctrl+B y "• Viñetas" escriben la marca en la nota (${JSON.stringify(escrito9)})`);
await foto(s, '21-nota-con-formato');
await pulsar(p, 'ok');
ok(await esperarToast(p, 'Pedido a plataforma: PL-\\d+'), 'se pide el cambio con la nota con formato');
await s.quieto(800);
const F1 = (await todas()).filter(x => x.tipo === 'cambio' && x.abierta).pop() || {};
m = await correos(F1.id);
ok(F1.nota === escrito9 && m.length === 1 && /<b>ZZ-EMU NUEVO<\/b>/.test(m[0].bodyContent) && /<ul [^>]*><li [^>]*>el primero<\/li><li [^>]*>el segundo<\/li><\/ul>/.test(m[0].bodyContent),
  'el correo a plataforma lleva la negrita y las viñetas');
ok(m.length === 1 && m[0].to === VICTOR && [ZUL, SOL].every(x => (m[0].cc || '').includes(x)), `con copia a Zuleika y Solangel (cc: ${m[0]?.cc})`);
// (b) Otra gestión sobre esos radios, mientras la primera sigue pendiente.
await pedirEn([elegidos[1].id]);
await p.waitForSelector('.modal-backdrop.open #plPedNota', { timeout: 10000 });
await p.evaluate(() => { document.querySelector('input[name="plTipo"][value="cambio"]').click(); document.querySelector('input[name="plDonde"][value="taller"]').click(); });
await p.type('#plPedNota', 'Renombrar a ZZ GARITA');
await pulsar(p, 'ok');
ok(await esperarToast(p, `También sigue pendiente ${F1.numero}`), `otra gestión sobre un radio con ${F1.numero} pendiente pasa, y avisa que aquella sigue`);
await s.quieto(800);
const F2 = (await todas()).filter(x => x.tipo === 'cambio' && x.abierta).pop() || {};
ok(F2.id !== F1.id && new RegExp(`Ojo: el radio ${elegidos[1].serial} también está en ${F1.numero}`).test(F2.nota || ''), `y su nota se lo dice a plataforma (${F2.numero})`);
// (c) Desconectar una ficha cerrada, sin reabrirla.
await pedirEn([CERRADA]);
await p.waitForSelector('.modal-backdrop.open #plPedNota', { timeout: 10000 });
txt = await hoja(p);
const tipos9 = await p.evaluate(() => Object.fromEntries([...document.querySelectorAll('input[name="plTipo"]')].map(i => [i.value, { c: i.checked, d: i.disabled }])));
ok(tipos9.desconectar.c && !tipos9.desconectar.d && tipos9.crear.d && tipos9.cambio.d && tipos9.reconectar.d && tipos9.consola_grupos.d && /ficha está cerrada/.test(txt) && /no hace falta reabrirla/.test(txt),
  'con una ficha cerrada el diálogo solo deja pedir la desconexión, y lo explica');
ok(await p.evaluate(() => document.getElementById('plPedMotivo').value) === 'devolucion', 'el motivo propuesto es "devolución"');
await foto(s, '22-desconectar-ficha-cerrada');
await pulsar(p, 'ok');
ok(await esperarToast(p, 'Pedido a plataforma: PL-\\d+'), 'se pide la desconexión de la ficha cerrada');
await s.quieto(800);
const DC = (await todas()).filter(x => x.tipo === 'desconectar' && x.device_ids?.includes(CERRADA)).pop() || {};
const fichaC = (await db.collection('poc_devices').doc(CERRADA).get()).data();
ok(DC.estado === 'pendiente' && fichaC.deleted === true && DC.equipos?.[0]?.sim === '8950799000000000777', `${DC.numero}: la ficha sigue cerrada y la solicitud lleva el SIM que tenía al cerrarse`);
// (d) Agregar grupos a una consola que ya existe (a una consola se le
//     agregan grupos, no IDs). Marcada junto a los radios: vienen marcados
//     los grupos de esos radios que la consola no tiene.
await pedirEn([CONSOLA2, ...elegidos.map(e => e.id)]);
await p.waitForSelector('.modal-backdrop.open #plPedConsola', { timeout: 10000 });
await p.waitForFunction(() => document.querySelector('[data-pl-grupos-lista] input[name="plGrupoAg"]'), { timeout: 15000 }).catch(() => {});
const c9 = await p.evaluate(() => ({ marcado: document.querySelector('input[name="plTipo"]:checked')?.value, sel: document.getElementById('plPedConsola').value,
  visible: !document.querySelector('[data-pl-consola]').hidden, ops: [...document.querySelectorAll('#plPedConsola option')].map(o => o.textContent),
  rotulo: document.querySelector('[data-pl-nota-label]').textContent, tablaOculta: [...document.querySelectorAll('[data-pl-solo-radios]')].every(x => x.hidden),
  casillas: [...document.querySelectorAll('input[name="plGrupoAg"]')].map(i => ({ g: i.value, m: i.checked })) }));
const deRadios9 = [...new Set(elegidos.flatMap(e => e.grupos || []))];
const marcados9 = c9.casillas.filter(x => x.m).map(x => x.g);
ok(c9.marcado === 'consola_grupos' && c9.sel === CONSOLA2 && c9.visible && c9.ops.some(o => /CONSOLA ZZ EMU/.test(o)) && /quien crea las consolas/.test(c9.rotulo) && c9.tablaOculta,
  `con la consola marcada junto a los radios, el diálogo ya trae "Agregar grupos a una consola" con la consola elegida, sin la tabla de radios (${c9.ops.join(' / ')})`);
ok(marcados9.length > 0 && !c9.casillas.some(x => x.g === GRUPO_BIEN) && marcados9.every(g => !/ZZ-EMU BIEN/.test(g)),
  `ofrece los grupos del cliente que la consola no tiene, con los de los radios ya marcados (${marcados9.join(', ')} de ${c9.casillas.length})`);
await foto(s, '23-agregar-grupos-a-consola');
await pulsar(p, 'ok');
ok(await esperarToast(p, 'Pedido a quien crea las consolas: PL-\\d+'), 'se pide a quien crea las consolas');
await s.quieto(800);
const AG = (await todas()).filter(x => x.tipo === 'consola_cambio' && (x.grupos_agregar || []).length).pop() || {};
m = await correos(AG.id);
ok(AG.device_ids?.join() === CONSOLA2 && AG.grupos_agregar.join() === marcados9.join() && AG.agregar === undefined, `${AG.numero}: la consola y los grupos marcados, sin radios (${AG.grupos_agregar?.join(', ')})`);
ok(m.length === 1 && m[0].to !== VICTOR && /agregar \d+ grupos? a la consola$/.test(m[0].subject) && /Grupos que se le agregan a la consola/.test(m[0].bodyContent),
  `el aviso va a quien crea las consolas, no a plataforma (${m[0]?.to} · ${m[0]?.subject})`);
// La consola sola: "Agregarle grupos o cambiar algo" trae las mismas casillas.
await pedirEn([CONSOLA2]);
await p.waitForSelector('.modal-backdrop.open input[name="plTipo"][value="consola_cambio"]', { timeout: 10000 });
await p.evaluate(() => { document.querySelector('input[name="plTipo"][value="consola_cambio"]').click(); });
await p.waitForFunction(() => document.querySelector('[data-pl-grupos-ag]:not([hidden]) [data-pl-grupos-lista] input, [data-pl-grupos-ag]:not([hidden]) [data-pl-grupos-lista] p:not(:first-child)'), { timeout: 15000 }).catch(() => {});
const sola9 = await p.evaluate(() => ({ visible: !document.querySelector('[data-pl-grupos-ag]').hidden, n: document.querySelectorAll('[data-pl-grupos-ag] input[name="plGrupoAg"]').length,
  txt: document.querySelector('.modal-backdrop.open .modal').innerText }));
ok(sola9.visible && sola9.n > 0 && /Agregarle grupos o cambiar algo en la consola/.test(sola9.txt) && /no IDs/.test(sola9.txt), `con la consola sola también se marcan los grupos (${sola9.n} por agregar)`);
await foto(s, '23b-consola-sola-grupos');
await pulsar(p, 'no');
sinErrores(s, 'Base PoC (observaciones del 2026-12-18)');
await s.cerrar();

// Plataforma ve la nota con su formato.
s = await abrir({ email: VICTOR, carpeta: 'plataforma' }); p = s.page;
await s.ir(`/POC/plataforma.html?s=${F1.id}`, { esperar: 2500 });
await p.waitForSelector('.pl-card.is-open .pl-det', { timeout: 8000 });
const fmt = await p.evaluate(() => { const n = document.querySelector('.pl-card.is-open .pl-nota.pl-fmt'); return n ? { b: n.querySelector('b:not(.pl-nota-t)')?.textContent, li: [...n.querySelectorAll('li')].map(l => l.textContent) } : null; });
ok(!!fmt && fmt.b === 'ZZ-EMU NUEVO' && fmt.li.join() === 'el primero,el segundo', 'en la bandeja la nota se ve con su negrita y sus viñetas');
await foto(s, '24-nota-en-la-bandeja');
await s.cerrar();

// Al procesarla, los grupos quedan en la ficha de la consola.
{
  const cfgC = (await db.collection('empresa').doc('config').get()).data() || {};
  const quien = (cfgC.plataforma_consolas || [])[0] || USUARIOS.admin;
  await ejecutar({ actor: await actorDe(quien), accion: 'procesar', datos: { id: AG.id }, secreto: SECRETO });
  const g9 = (await db.collection('poc_devices').doc(CONSOLA2).get()).data().grupos || [];
  ok(g9.includes(GRUPO_BIEN) && marcados9.every(x => g9.includes(x)), `al procesarla, los grupos quedan en la ficha de la consola (${g9.join(', ')})`);
  // Sin usuario ni clave guardados: ni el correo ni la solicitud mandan a un botón que no está.
  const c9m = (await correos(AG.id)).pop() || {};
  ok(/no se guardaron usuario ni clave/.test(c9m.bodyContent || '') && !/Ver usuario y clave/.test(c9m.bodyContent || ''), `el correo no promete el botón (${c9m.subject})`);
  s = await abrir({ email: USUARIOS.admin, carpeta: 'plataforma' }); p = s.page;
  await s.ir(`/POC/plataforma.html?s=${AG.id}`, { esperar: 2500 });
  await p.waitForSelector('.pl-card.is-open .pl-det', { timeout: 8000 });
  const d9 = await p.evaluate(() => ({ t: document.querySelector('.pl-card.is-open .pl-det').innerText, b: !!document.querySelector('.pl-card.is-open [data-pl-cred-ver]') }));
  ok(!d9.b && /no se guardaron usuario ni clave/.test(d9.t), 'y la solicitud lo dice donde iría el botón');
  await foto(s, '24b-consola-sin-credencial');
  await s.cerrar();
}

// (e) El SIM que llega después: la hoja y las etiquetas lo traen al día.
const SIM_NUEVO = '8950799000000000992';
await db.collection('poc_devices').doc(elegidos[0].id).update({ sim_number: SIM_NUEVO });
s = await abrir({ email: USUARIOS.tecnico, carpeta: 'plataforma' }); p = s.page;
await s.ir(URL_ETIQUETAS, { esperar: 2000 });
await p.waitForSelector('.et', { timeout: 20000 }).catch(() => {});
await s.quieto(600);
ets = await leerEtiquetas();
ok((ets.find(e => e.serial === elegidos[0].serial) || { valores: [] }).valores[4] === SIM_NUEVO, 'las etiquetas traen el SIM asignado después de pedir');
// (f) La orden enseña las dos solicitudes abiertas de sus radios.
await s.ir(`/ordenes/index.html?ficha=${ORDEN}`, { esperar: 2500 });
await p.waitForSelector('.of-drawer [data-pl-hoja]:not([hidden])', { timeout: 20000 }).catch(() => {});
await s.quieto(800);
txt = await p.evaluate(() => document.querySelector('.of-drawer [data-pl-hoja]')?.innerText || '');
ok(txt.includes(F1.numero) && txt.includes(F2.numero), `la orden enseña las dos solicitudes abiertas de sus radios (${F1.numero} y ${F2.numero})`);
await foto(s, '25-orden-con-dos-solicitudes');
await p.evaluate((n) => { const b = [...document.querySelectorAll('.of-drawer [data-pl-programacion]')].find(x => x.closest('[data-pl-sol]')?.innerText.includes(n)) || document.querySelector('.of-drawer [data-pl-programacion]'); b.click(); }, F1.numero);
await p.waitForSelector('.modal-backdrop.open .pl-prog', { timeout: 15000 }).catch(() => {});
await s.quieto(400);
txt = await hoja(p);
ok(txt.includes(SIM_NUEVO) && /al día/.test(txt), 'la hoja de programación trae el SIM nuevo, marcado "al día"');
await foto(s, '26-programacion-sim-al-dia');
await s.cerrar();

for (const x of [F1, F2, DC, AG]) if (x.id) await db.collection('solicitudes_plataforma').doc(x.id).delete();
for (const x of [CERRADA, CONSOLA2]) await db.collection('poc_devices').doc(x).delete();
await db.collection('empresa').doc('config').set({ plataforma_avisos_copia: cfgAntes9.plataforma_avisos_copia ?? FVD.delete() }, { merge: true });

// ── 8. Las sondas de uso: lo recorrido quedó contado en uso_diario ────────
// (PlataformaUI.uso → window.Uso.accion; se leen en admin/uso.html). Solo se
// exige que existan: una sonda puede perderse si la página se cierra en el acto.
const acciones = ((await db.collection('uso_diario').doc(HOY).get()).data() || {}).acciones || {};
const SONDAS = ['base.como-funciona', 'base.pedir', 'base.pedir-crear:ok', 'bandeja.desde-correo', 'bandeja.procesar', 'bandeja.procesar:ok',
  'orden.hoja', 'orden.devolver:ok', 'orden.verificar:ok', 'auto.desconectar', 'auto.consola', 'bandeja.abrir', 'bandeja.filtro.cerradas',
  'consola.generar', 'ver-consola', 'bandeja.verificar:ok', 'orden.programacion', 'orden.etiquetas', 'base.pedir-desconectar:ok', 'base.pedir-reconectar:ya',
  'base.pedir-cambio:ok', 'base.pedir-remoto', 'bandeja.remoto', 'bandeja.remoto:ok'];
const sinSonda = SONDAS.filter(k => !(acciones[`plataforma.${k}`] > 0));
ok(!sinSonda.length, `las sondas de uso contaron el recorrido (${SONDAS.length - sinSonda.length} de ${SONDAS.length}${sinSonda.length ? '; faltan: ' + sinSonda.join(', ') : ''})`);
ok(Object.keys(acciones).filter(k => k.startsWith('plataforma.')).every(k => /^[a-z0-9._:#/-]{1,60}$/i.test(k)), 'y todas con un nombre que el contador acepta');

await restaurar();
await db.collection('ordenes_de_servicio').doc(ORDEN).delete();
srv.close();
console.log(fallos.length ? `\n${fallos.length} FALLA(S):\n - ${fallos.join('\n - ')}` : '\nplataforma: todo en verde');
process.exit(fallos.length ? 1 : 0);

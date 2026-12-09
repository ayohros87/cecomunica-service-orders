// Solicitudes a plataforma: ¿cuántos clics y cuánta espera le cuesta a cada
// quien un día cargado? (2026-12-09, Alberto: "mide los clicks").
//
// `functions/test-emulator/plataforma-dia-pico.js` mide el SERVIDOR. Esto mide
// la PANTALLA, en un navegador de verdad y con clics de verdad (se cuentan los
// del ratón y las teclas, no los que hace el script por el DOM):
//   · el día: el doble del peor día real de 120 días (8 pedidos de crear IDs
//     con 145 radios, 5 bajas, 4 radios que salen en un reemplazo, 2 consolas)
//     encima de 300 solicitudes viejas que el taller nunca verificó;
//   · quien atiende la plataforma las despacha todas desde su bandeja;
//   · quien crea las consolas, las dos suyas;
//   · el técnico verifica desde sus órdenes de PROGRAMACIÓN (y devuelve una);
//   · Recepción ve la clave de una consola y la verifica, y pide desde la Base PoC.
// Al final lee uso_diario: las sondas de uso (PlataformaUI.uso) tienen que
// haber contado lo mismo que se pulsó.
//
// No es una prueba de regresión (esa es emu-test-plataforma.mjs): es una
// medición. Corre contra el emulador sembrado (auth, firestore, hosting) con
// `npm run build` hecho:
//   node tools/emulador-almacen/emu-medir-plataforma.mjs
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { abrir, USUARIOS, FS_HOST, BASE } from './emu-lib.mjs';

const PROYECTO = 'cecomunica-service-orders';
const PUERTO = Number(process.env.PUERTO_CALLABLE || 5057);
process.env.FIRESTORE_EMULATOR_HOST = FS_HOST;
process.env.GCLOUD_PROJECT = PROYECTO;
const require = createRequire(new URL('../../functions/index.js', import.meta.url));
const admin = require('firebase-admin');
admin.initializeApp({ projectId: PROYECTO });
const db = admin.firestore();
const { ejecutar, pedirDeSistema } = require('./src/callable/solicitudesPlataforma.js');
const TS = admin.firestore.Timestamp;

const VICTOR = 'victor.mariche@cecomunica.com';
const CAPTURAS = process.env.CAPTURAS || '';
const VIEJAS = Number(process.env.VIEJAS || 300);
const SECRETO = crypto.randomBytes(32).toString('base64');
const HOY = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Panama' });
const GRUPOS = (n) => Array.from({ length: n }, (_, i) => `GRUPO OPERATIVO ${String(i + 1).padStart(2, '0')}`);
const fallos = [];
const ok = (cond, msg) => { console.log((cond ? 'OK     ' : 'FALLA  ') + msg); if (!cond) fallos.push(msg); };

// ── La callable, servida a mano (como en emu-test-plataforma) ─────────────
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

// ── Sesión que cuenta lo que pulsa una persona ────────────────────────────
// mousedown, no click: marcar una casilla por su etiqueta dispara dos "click".
async function sesion(email) {
  const s = await abrir({ email, carpeta: 'plataforma-medicion' });
  s.cont = { clics: 0, teclas: 0 };
  await s.page.exposeFunction('__evento', (t) => { s.cont[t] += 1; });
  await s.page.evaluateOnNewDocument(() => {
    document.addEventListener('mousedown', (e) => { if (e.isTrusted) window.__evento('clics'); }, true);
    document.addEventListener('keydown', (e) => { if (e.isTrusted) window.__evento('teclas'); }, true);
  });
  await s.browser.defaultBrowserContext().overridePermissions(BASE, ['clipboard-read', 'clipboard-write']);
  s.entrar = async (url, listo) => {
    await s.page.goto(BASE + url, { waitUntil: 'domcontentloaded' });
    await s.page.waitForFunction(listo, { timeout: 60000 });
    const ms = Math.round(await s.page.evaluate(() => performance.now()));
    await s.page.evaluate((puerto) => { firebase.functions().useEmulator('127.0.0.1', puerto); }, PUERTO);
    return ms;
  };
  // Clic de ratón de verdad, cerca del borde izquierdo: un aviso (toast) puede tapar el centro.
  s.tapados = 0;
  s.pulsar = async (sel, { x = 0 } = {}) => {
    await s.page.waitForSelector(sel, { visible: true, timeout: 20000 });
    const libre = () => s.page.evaluate((q, dx) => {
      const el = document.querySelector(q);
      if (!el) return false;
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      const en = document.elementFromPoint(dx ? r.left + dx : r.left + r.width / 2, dx ? r.top + 14 : r.top + r.height / 2);
      return !!en && (en === el || el.contains(en));
    }, sel, x);
    if (!(await libre())) {
      s.tapados += 1;
      const fin = Date.now() + 15000;
      while (Date.now() < fin && !(await libre())) await new Promise(r => setTimeout(r, 100));
    }
    await s.page.click(sel, x ? { offset: { x, y: 14 } } : undefined);
  };
  // Las sondas son escrituras sin espera: antes de irse de la página hay que dejarlas salir.
  s.salir = async () => { await new Promise(r => setTimeout(r, 1200)); };
  s.toast = async (fuente, desde = 0) => {
    await s.page.waitForFunction((f, d) => (window.__toasts || []).slice(d).some(t => new RegExp(f).test(t.msg)), { timeout: 30000 }, fuente, desde);
  };
  s.nToasts = () => s.page.evaluate(() => (window.__toasts || []).length);
  s.sinHoja = () => s.page.waitForFunction(() => !document.querySelector('.modal-backdrop.open') && !document.querySelector('.overlay[style*="flex"]'), { timeout: 20000 });
  s.gasto = () => { const g = { ...s.cont }; s.cont.clics = 0; s.cont.teclas = 0; return g; };
  return s;
}
const foto = async (s, nombre) => { if (CAPTURAS) { fs.mkdirSync(CAPTURAS, { recursive: true }); await s.page.screenshot({ path: `${CAPTURAS}/${nombre}.png` }); } };

const cron = {};
const anota = (k, ms) => { (cron[k] = cron[k] || []).push(ms); };
const medir = async (k, fn) => { const t = Date.now(); const r = await fn(); anota(k, Date.now() - t); return r; };
const tip = (a) => { const o = [...a].sort((x, y) => x - y); return o[Math.floor(o.length / 2)]; };
const resumen = (k) => (cron[k] ? `${String(cron[k].length).padStart(2)} veces · típico ${tip(cron[k])} ms · peor ${Math.max(...cron[k])} ms` : '—');
const gente = {};   // persona → { pasos, clics, teclas }
const suma = (quien, pasos, g) => { const x = gente[quien] = gente[quien] || { pasos: 0, clics: 0, teclas: 0 }; x.pasos += pasos; x.clics += g.clics; x.teclas += g.teclas; };

// ── Limpieza y siembra ────────────────────────────────────────────────────
console.log('Sembrando el día…');
for (const d of (await db.collection('solicitudes_plataforma').get()).docs) await d.ref.delete();
for (const d of (await db.collection('mail_queue').where('meta.source', '==', 'solicitudes_plataforma').get()).docs) await d.ref.delete();
for (const d of (await db.collection('poc_devices').where('zz_medicion', '==', true).get()).docs) await d.ref.delete();
for (const d of (await db.collection('ordenes_de_servicio').where('zz_medicion', '==', true).get()).docs) await d.ref.delete();
await db.collection('contadores').doc('solicitudes_plataforma').delete();
await db.collection('uso_diario').doc(HOY).delete();
const cfgAntes = (await db.collection('empresa').doc('config').get()).data() || {};
await db.collection('empresa').doc('config').set({ plataforma_responsables: [VICTOR], plataforma_consolas: [USUARIOS.admin], poc_claves_lectores: [] }, { merge: true });

const actor = async (email, nombre) => {
  const u = await admin.auth().getUserByEmail(email);
  const d = (await db.collection('usuarios').doc(u.uid).get()).data() || {};
  return { uid: u.uid, email, rol: d.rol || '', nombre: d.nombre || nombre };
};
const BRENDA = await actor(USUARIOS.recepcion, 'Brenda');
const VIC = await actor(VICTOR, 'Victor Mariche');
const TEC = await actor(USUARIOS.tecnico, 'Marcos Perez');
for (const a of [BRENDA, await actor(USUARIOS.admin, 'Alberto')]) await db.collection('poc_claves_limite').doc(a.uid).delete();

// Lo acumulado: procesadas que el taller nunca verificó, repartidas en 120 días.
{
  let lote = db.batch();
  for (let i = 1; i <= VIEJAS; i++) {
    const cuando = TS.fromMillis(Date.now() - (1 + (i % 120)) * 86400000);
    const eq = Array.from({ length: 6 }, (_, k) => ({ device_id: `zzv${i}-${k}`, serial: `ZZV${i}${k}`, unit_id: String(100000 + i * 10 + k), radio_name: `V ${i}-${k}`,
      modelo: 'HYTERA PNC360S-R', ip: 'main.cecomunica.net', gps: true, grupos: GRUPOS(22), sim: '' }));
    lote.set(db.collection('solicitudes_plataforma').doc(`zzvieja${i}`), {
      tipo: 'crear', numero: `PL-${String(i).padStart(4, '0')}`, estado: 'procesada', abierta: true, vueltas: 0, cliente_id: `zzviejo${i}`, cliente_nombre: `CLIENTE VIEJO ${i}`,
      equipos: eq, n_equipos: eq.length, device_ids: eq.map(e => e.device_id), seriales_norm: eq.map(e => e.serial), gestion_id: `GA-V${i}`,
      pedida: { por_uid: BRENDA.uid, por_nombre: BRENDA.nombre, at: cuando }, procesada: { por_uid: VIC.uid, por_nombre: VIC.nombre, at: cuando },
      historial: [{ at: cuando, por_nombre: BRENDA.nombre, accion: 'pedida' }, { at: cuando, por_nombre: VIC.nombre, accion: 'procesada' }],
      created_at: cuando, updated_at: cuando, esperando_desde: cuando,
    });
    if (i % 100 === 0) { await lote.commit(); lote = db.batch(); }
  }
  await lote.commit();
  await db.collection('contadores').doc('solicitudes_plataforma').set({ ultimo: VIEJAS });
}

let serie = 0;
async function radios(cliente, n, extra = {}) {
  const ids = [];
  let lote = db.batch();
  for (let i = 0; i < n; i++) {
    serie += 1;
    const id = `zzmed-r${serie}`;
    lote.set(db.collection('poc_devices').doc(id), {
      zz_medicion: true, cliente_id: `zzmed-${cliente}`, cliente_nombre: `CLIENTE ${cliente.toUpperCase()}`, serial: `ZZM22A${String(serie).padStart(5, '0')}`,
      unit_id: String(280000 + serie), unit_id_num: 280000 + serie, radio_name: `MOVIL ${serie}`, modelo: 'PNC360S-R', modelo_label: 'HYTERA PNC360S-R',
      ip: 'main.cecomunica.net', gps: true, grupos: GRUPOS(22), sim_number: `8950700000${String(serie).padStart(8, '0')}`,
      gestion_id: `GC-${cliente}`, contrato_id: `SERV-${cliente}`, activo: true, deleted: false, ...extra,
    });
    ids.push(id);
  }
  await lote.commit();
  return ids;
}
const pedir = (datos) => ejecutar({ actor: BRENDA, accion: 'pedir', datos, secreto: SECRETO });
const CREAR = [48, 46, 24, 12, 6, 5, 3, 1];
const BAJAS = [25, 8, 3, 2, 1];
const dia = { crear: [], bajas: [], reemp: [], consolas: [] };
for (const [i, n] of CREAR.entries()) dia.crear.push(await pedir({ tipo: 'crear', device_ids: await radios(`crear${i}`, n) }));
for (const [i, n] of BAJAS.entries()) dia.bajas.push(await pedir({ tipo: 'desconectar', device_ids: await radios(`baja${i}`, n), nota: 'Falta de pago' }));
for (let i = 0; i < 4; i++) {
  dia.reemp.push(await pedirDeSistema({ tipo: 'desconectar', device_ids: await radios(`reemp${i}`, 1), nota: 'Sale en un reemplazo', gestion_id: `GC-reemp${i}`,
    origen: { tipo: 'reemplazo', gestion_id: `GC-reemp${i}`, orden_id: `o${i}` } }));
}
for (let i = 0; i < 2; i++) {
  const id = `zzmed-con${i}`;
  await db.collection('poc_devices').doc(id).set({ zz_medicion: true, cliente_id: `zzmed-crear${i}`, cliente_nombre: `CLIENTE CREAR${i}`, serial: 'CONSOLA',
    unit_id: `ZZMED${i}`, radio_name: `CONSOLA ZZMED ${i}`, ip: 'main.cecomunica.net', grupos: GRUPOS(22), activo: true, deleted: false });
  dia.consolas.push(await pedir({ tipo: 'consola', device_ids: [id] }));
}
const deVictor = [...dia.crear, ...dia.bajas, ...dia.reemp];
const nDia = deVictor.length + dia.consolas.length;
const abiertas = (await db.collection('solicitudes_plataforma').where('abierta', '==', true).get()).docs.map(d => d.data());
const kbAbiertas = Math.round(Buffer.byteLength(JSON.stringify(abiertas)) / 1024);
console.log(`Día sembrado: ${nDia} solicitudes de hoy sobre ${VIEJAS} viejas sin verificar · ${abiertas.length} abiertas (${kbAbiertas} KB en documentos)\n`);
const numDe = async (id) => (await db.collection('solicitudes_plataforma').doc(id).get()).data().numero;
const estadoDe = async (id) => (await db.collection('solicitudes_plataforma').doc(id).get()).data().estado;

// ── 1. Quien atiende la plataforma despacha el día desde su bandeja ───────
let s = await sesion(VICTOR);
let p = s.page;
anota('bandeja: abrir (plataforma)', await s.entrar('/POC/plataforma.html', () => document.querySelectorAll('.pl-card').length > 0));
await s.quieto(800);
let txt = (await s.texto('.pl-wrap')).replace(/\n/g, ' ');
ok(new RegExp(`Me tocan\\s*${deVictor.length}\\b`).test(txt), `plataforma: "Me tocan" trae sus ${deVictor.length} del día, no las ${VIEJAS} viejas`);
ok(new RegExp(`Por verificar\\s*${VIEJAS}\\b`).test(txt), `"Por verificar" carga las ${VIEJAS} que el taller no ha confirmado`);
await foto(s, 'm1-bandeja-plataforma');
s.gasto();
for (const sol of deVictor) {
  const num = await numDe(sol.id);
  const t0 = Date.now();
  await s.pulsar(`[data-pl-abrir="${sol.id}"]`, { x: 60 });                                   // 1 · abre la solicitud
  await p.waitForSelector(`[data-pl-det="${sol.id}"]`, { timeout: 15000 });
  await s.pulsar(`[data-pl-det="${sol.id}"] [data-pl-copiar="tabla"]`);                       // 2 · copia la tabla (para pegarla en la plataforma)
  await s.pulsar(`[data-pl-det="${sol.id}"] [data-pl-accion="procesar"]`);                    // 3 · "Marcar procesada / hecha"
  const antes = await s.nToasts();
  await s.pulsar('.modal-backdrop.open [data-sheet-action="ok"]');                            // 4 · confirma
  const t1 = Date.now();
  await s.toast(`${num} (procesada|hecha)`, antes);
  anota('plataforma: confirmar → aviso en pantalla', Date.now() - t1);
  await p.waitForFunction((id) => !document.querySelector(`[data-pl-card="${id}"]`), { timeout: 30000 }, sol.id);
  anota('plataforma: confirmar → bandeja al día', Date.now() - t1);
  anota('plataforma: una solicitud completa (sin el trabajo en la plataforma)', Date.now() - t0);
  await s.sinHoja();
}
suma('Plataforma (Víctor)', deVictor.length, s.gasto());
const tapadosVictor = s.tapados;
txt = (await s.texto('.pl-wrap')).replace(/\n/g, ' ');
ok(/Me tocan\s*0/.test(txt), 'plataforma termina con "Me tocan" en 0');
ok((await Promise.all(dia.crear.map(x => estadoDe(x.id)))).every(e => e === 'procesada') && (await Promise.all([...dia.bajas, ...dia.reemp].map(x => estadoDe(x.id)))).every(e => e === 'hecha'),
  'las de crear IDs quedan procesadas; las bajas y las de reemplazo, hechas');
await s.salir();
await s.cerrar();

// ── 2. Quien crea las consolas ────────────────────────────────────────────
s = await sesion(USUARIOS.admin); p = s.page;
anota('bandeja: abrir (quien crea las consolas)', await s.entrar('/POC/plataforma.html', () => document.querySelectorAll('.pl-card').length > 0));
await s.quieto(800);
s.gasto();
for (const sol of dia.consolas) {
  const num = await numDe(sol.id);
  await s.pulsar(`[data-pl-abrir="${sol.id}"]`, { x: 60 });                                   // 1 · abre
  await s.pulsar(`[data-pl-det="${sol.id}"] [data-pl-accion="procesar"]`);                    // 2 · "Marcar procesada"
  await s.pulsar('.modal-backdrop.open [data-pl-con-generar]');                               // 3 · genera la clave (el usuario viene propuesto)
  await s.pulsar('.modal-backdrop.open [data-pl-con-copiar]');                                // 4 · la copia para pegarla en la plataforma
  const antes = await s.nToasts();
  await s.pulsar('.modal-backdrop.open [data-sheet-action="ok"]');                            // 5 · confirma
  const t1 = Date.now();
  await s.toast(`${num} procesada`, antes);
  anota('consola: confirmar → aviso en pantalla', Date.now() - t1);
  await p.waitForFunction((id) => !document.querySelector(`[data-pl-card="${id}"]`), { timeout: 30000 }, sol.id);
  await s.sinHoja();
}
suma('Consolas (Alberto)', dia.consolas.length, s.gasto());
await s.salir();
await s.cerrar();

// ── 3. El técnico, desde sus órdenes de PROGRAMACIÓN ──────────────────────
const ordenes = [];
for (const [i, sol] of dia.crear.entries()) {
  const d = (await db.collection('solicitudes_plataforma').doc(sol.id).get()).data();
  const id = `20991209${String(i + 1).padStart(2, '0')}`;
  await db.collection('ordenes_de_servicio').doc(id).set({
    zz_medicion: true, cliente: d.cliente_nombre, cliente_id: d.cliente_id, tipo_de_servicio: 'PROGRAMACIÓN', estado_reparacion: 'ASIGNADO',
    tecnico_asignado: TEC.nombre, tecnico_uid: TEC.uid, eliminado: false, fecha_creacion: TS.fromMillis(Date.now() - i * 1000), observaciones: 'Medición: solicitudes a plataforma',
    equipos: d.equipos.map((e, k) => ({ id: `zzmed-${i}-${k}`, numero_de_serie: e.serial, serial: e.serial, modelo: 'PNC360S-R', bateria: true })),
  });
  ordenes.push({ id, sol: sol.id, n: d.equipos.length, num: d.numero });
}
s = await sesion(USUARIOS.tecnico); p = s.page;
const tOrdenes = await s.entrar('/ordenes/index.html', () => document.querySelectorAll('#ordersTable tr[data-orden-id]').length > 0);
anota('órdenes: abrir la bandeja (técnico)', tOrdenes);
try {
  await p.waitForFunction(() => { const b = document.querySelector('[data-rail-badge="plataforma"]'); return b && b.style.display !== 'none' && Number(b.textContent.trim()) > 0; }, { timeout: 30000 });
  anota('técnico: el contador del menú aparece', Math.round(await p.evaluate(() => performance.now())));
} catch (_) { /* se informa abajo */ }
const insignia = await p.evaluate(() => document.querySelector('[data-rail-badge="plataforma"]')?.textContent.trim() || '');
ok(Number(insignia) === VIEJAS + dia.crear.length, `técnico: el contador del menú marca ${insignia} (las ${VIEJAS} viejas + las ${dia.crear.length} de hoy)`);
await s.quieto(800);
s.gasto();
const filaDe = (id) => `#ordersTable tr[data-orden-id="${id}"]:not(.filaDetalle)`;
const det = (id) => `tr.filaDetalle[data-orden-id="${id}"]`;
let devueltas = 0;
for (const [i, o] of ordenes.entries()) {
  const t0 = Date.now();
  await s.pulsar(filaDe(o.id), { x: 120 });                                                    // 1 · despliega la orden
  await p.waitForSelector(`${det(o.id)} [data-pl-hoja]:not([hidden])`, { timeout: 30000 });
  anota('técnico: desplegar la orden → hoja de programación', Date.now() - t0);
  if (i === 1) {
    // Una no coincide: falta un grupo. Va directo a plataforma, que la corrige.
    await foto(s, 'm3-hoja-en-la-orden');
    await s.pulsar(`${det(o.id)} [data-pl-accion="devolver"]`);                                // + "No coincide"
    await s.pulsar('.modal-backdrop.open [data-pl-falta]');                                   // + marca el grupo que falta
    const a0 = await s.nToasts();
    await s.pulsar('.modal-backdrop.open [data-sheet-action="ok"]');                          // + "Devolver a plataforma"
    await s.toast(`${o.num} devuelta`, a0);
    await s.sinHoja();
    devueltas += 1;
    await s.salir();
    await ejecutar({ actor: VIC, accion: 'procesar', datos: { id: o.sol, correccion: { nota: 'Ya quedó el grupo' } }, secreto: SECRETO });
    await s.entrar('/ordenes/index.html', () => document.querySelectorAll('#ordersTable tr[data-orden-id]').length > 0);
    await s.quieto(800);
    await s.pulsar(filaDe(o.id), { x: 120 });
    await p.waitForSelector(`${det(o.id)} [data-pl-accion="verificar"]`, { timeout: 30000 });
  }
  await s.pulsar(`${det(o.id)} [data-pl-accion="verificar"]`);                                 // 2 · "Coincide"
  const antes = await s.nToasts();
  await s.pulsar('.overlay [data-action="confirm"]');                                          // 3 · confirma
  const t1 = Date.now();
  await s.toast(`${o.num} verificada`, antes);
  anota('técnico: confirmar "Coincide" → aviso en pantalla', Date.now() - t1);
  await s.sinHoja();
  await s.pulsar(filaDe(o.id), { x: 120 });                                                    // (cierra la fila para seguir con la otra)
  await s.quieto(300, 5000);
}
const gTec = s.gasto();
suma('Taller (un técnico)', ordenes.length + devueltas, gTec);
ok((await Promise.all(dia.crear.map(x => estadoDe(x.id)))).every(e => e === 'verificada'), `el técnico deja verificadas las ${dia.crear.length} de crear IDs`);
await s.salir();
// Su bandeja de Plataforma PoC, con todo lo viejo encima.
anota('bandeja: abrir (técnico, con las viejas)', await s.entrar('/POC/plataforma.html', () => document.querySelectorAll('.pl-card').length > 0));
await s.quieto(800);
const bandejaTec = await p.evaluate(() => {
  const t0 = performance.now();
  document.querySelector('[data-f="taller"]').click();
  const repinta = Math.round(performance.now() - t0);
  return { tarjetas: document.querySelectorAll('.pl-card').length, nodos: document.querySelectorAll('#plLista *').length, repinta, alto: document.documentElement.scrollHeight };
});
await foto(s, 'm3-bandeja-tecnico-viejas');
await s.salir();
await s.cerrar();

// ── 4. Recepción: la consola (ver la clave, verificar) y un pedido a mano ──
// Las consolas se procesaron con la clave generada en el navegador de quien las crea.
s = await sesion(USUARIOS.recepcion); p = s.page;
anota('bandeja: abrir (Recepción)', await s.entrar('/POC/plataforma.html', () => document.querySelectorAll('.pl-card').length > 0));
await s.quieto(800);
txt = (await s.texto('.pl-wrap')).replace(/\n/g, ' ');
ok(/Me tocan\s*2\b/.test(txt), 'Recepción: le tocan sus 2 consolas por verificar');
s.gasto();
for (const sol of dia.consolas) {
  const num = await numDe(sol.id);
  await s.pulsar(`[data-pl-abrir="${sol.id}"]`, { x: 60 });                                   // 1 · abre
  await s.pulsar(`[data-pl-cred-ver][data-pl-id="${sol.id}"]`);                               // 2 · "Ver usuario y clave"
  await s.pulsar('[data-pl-cred-copiar="u"]');                                                // 3 · copia el usuario
  await s.pulsar('[data-pl-cred-copiar="c"]');                                                // 4 · copia la clave
  await s.pulsar(`[data-pl-det="${sol.id}"] [data-pl-accion="verificar"]`);                   // 5 · "Coincide"
  const antes = await s.nToasts();
  await s.pulsar('.overlay [data-action="confirm"]');                                         // 6 · confirma
  await s.toast(`${num} verificada`, antes);
  await p.waitForFunction((id) => !document.querySelector(`[data-pl-card="${id}"]`), { timeout: 30000 }, sol.id);
  await s.sinHoja();
}
suma('Recepción · consolas', dia.consolas.length, s.gasto());
await s.salir();

// Pedir a mano desde la Base PoC (lo que antes era copiar la tabla a un correo).
const CLIENTE = process.env.CLIENTE || 'unidad mo';
await s.entrar('/POC/index.html', () => !!document.getElementById('btnPedirPlataforma'));
await s.quieto(1200);
s.gasto();
await s.pulsar('#btnPedirPlataforma');   // sin radios marcados: solo para ver la tarjeta "cómo funciona" al pasar el cursor
const tarjeta = await p.evaluate(() => document.getElementById('plComoFunciona')?.innerText || '');
const marca = await p.evaluate(() => document.querySelector('#btnPedirPlataforma .pl-nuevo')?.textContent || '');
await p.mouse.move(5, 5);
s.gasto();
await s.pulsar('#filtroValor');
await p.type('#filtroValor', CLIENTE);
await p.waitForFunction(() => /en la búsqueda/.test(document.getElementById('resumenEquiposTop')?.textContent || ''), { timeout: 90000 });
await s.quieto(800);
const gBuscar = s.gasto();
const elegidos = await p.evaluate(() => [...document.querySelectorAll('#devicesTable tr[data-id]')]
  .map(r => ({ id: r.dataset.id, d: PocList._docsPorId.get(r.dataset.id) || {} }))
  .filter(x => x.d.deleted !== true && x.d.cliente_id && String(x.d.unit_id || '').trim() && x.d.serial && x.d.serial !== 'CONSOLA')
  .slice(0, 2).map(x => x.id));
let gPedir = { clics: 0, teclas: 0 };
if (elegidos.length === 2) {
  for (const id of elegidos) await s.pulsar(`#devicesTable tr[data-id="${id}"] .seleccion-sim`);   // marca cada radio
  await s.pulsar('#btnPedirPlataforma');                                                         // "Pedir a plataforma"
  const antes = await s.nToasts();
  await s.pulsar('.modal-backdrop.open [data-sheet-action="ok"]');                               // confirma
  const t1 = Date.now();
  await s.toast('Pedido a plataforma: PL-', antes);
  anota('Recepción: pedir → aviso en pantalla', Date.now() - t1);
  await s.salir();
  gPedir = s.gasto();
  await foto(s, 'm4-base-poc-pedido');
} else ok(false, `no hay dos radios con Unit ID para ${CLIENTE}: no se midió el pedido a mano`);
await s.cerrar();

// ── Las sondas de uso: lo que quedó en uso_diario ─────────────────────────
await new Promise(r => setTimeout(r, 1500));
const uso = ((await db.collection('uso_diario').doc(HOY).get()).data() || {}).acciones || {};
const sonda = (k) => uso[`plataforma.${k}`] || 0;
const nV = deVictor.length, nC = dia.consolas.length, nT = dia.crear.length;
ok(sonda('bandeja.procesar') === nV + nC && sonda('bandeja.procesar:ok') === nV + nC, `sonda: ${nV + nC} "marcar procesada/hecha" pulsadas y ${sonda('bandeja.procesar:ok')} confirmadas`);
ok(sonda('bandeja.abrir') === nV + nC + nC, `sonda: ${sonda('bandeja.abrir')} solicitudes abiertas en la bandeja`);
ok(sonda('bandeja.copiar-tabla') === nV, `sonda: ${sonda('bandeja.copiar-tabla')} tablas copiadas`);
ok(sonda('orden.verificar:ok') === nT && sonda('orden.devolver:ok') === devueltas, `sonda: ${sonda('orden.verificar:ok')} "coincide" y ${sonda('orden.devolver:ok')} "no coincide" desde la orden`);
ok(sonda('orden.hoja') >= nT, `sonda: la hoja de programación se vio en ${sonda('orden.hoja')} órdenes`);
ok(sonda('consola.generar') === nC && sonda('ver-consola') === nC && sonda('consola.copiar-clave') === nC && sonda('bandeja.verificar:ok') === nC,
  `sonda: ${sonda('consola.generar')} claves generadas, ${sonda('ver-consola')} consultadas, ${sonda('consola.copiar-clave')} copiadas, ${sonda('bandeja.verificar:ok')} consolas verificadas`);
ok(elegidos.length !== 2 || (sonda('base.pedir') === 1 && sonda('base.pedir-crear:ok') === 1), 'sonda: el pedido a mano desde la Base PoC (abrió el diálogo y lo pidió)');
ok(sonda('bandeja.filtro.taller') === 1, 'sonda: el cambio de filtro a "Por verificar"');
ok(/nuevo/i.test(marca) && sonda('base.como-funciona') === 1, `Base PoC: el botón lleva la marca "${marca}" y la sonda cuenta quién vio cómo funciona`);
console.log(`       (la tarjeta se quita al pulsar; al pasar el cursor decía: ${tarjeta.replace(/\s+/g, ' ').slice(0, 90) || 'ya no estaba al leerla'}…)`);

// ── Informe ───────────────────────────────────────────────────────────────
console.log('\n══ Un día al doble del peor día real, en pantalla ══');
console.log(`${nDia} solicitudes de hoy (${dia.crear.length} crear IDs con ${CREAR.reduce((a, b) => a + b, 0)} radios · ${dia.bajas.length} bajas · ${dia.reemp.length} por reemplazo · ${nC} consolas) sobre ${VIEJAS} viejas sin verificar`);
console.log(`Cada vez que alguien abre la bandeja o el menú cuenta, baja las ${abiertas.length} abiertas: ${kbAbiertas} KB.`);
console.log('\nClics y teclas, por persona (ratón y teclado de verdad):');
for (const [k, v] of Object.entries(gente)) console.log(`  ${k.padEnd(24)} ${String(v.pasos).padStart(2)} solicitudes · ${String(v.clics).padStart(3)} clics (${(v.clics / v.pasos).toFixed(1)} por solicitud) · ${v.teclas} teclas`);
console.log(`  ${'Recepción · pedir a mano'.padEnd(24)}  1 solicitud  · ${String(gPedir.clics).padStart(3)} clics (2 de marcar los radios) · ${gPedir.teclas} teclas; antes, buscar el cliente: ${gBuscar.clics} clic y ${gBuscar.teclas} teclas`);
console.log(`  (a quien atiende la plataforma, el aviso de la solicitud anterior le tapó el botón siguiente ${tapadosVictor} de ${deVictor.length * 4} veces: el script esperó a que se quitara)`);
console.log('\nEsperas (emulador local: en producción súmale la red):');
for (const k of Object.keys(cron)) console.log(`  ${k.padEnd(70)} ${resumen(k)}`);
console.log(`\nLa bandeja del técnico con todo lo viejo: ${bandejaTec.tarjetas} tarjetas en "Por verificar", ${bandejaTec.nodos} nodos, ${bandejaTec.repinta} ms en repintarse, ${Math.round(bandejaTec.alto / 800)} pantallas de alto.`);
console.log('\nSondas de uso de hoy (uso_diario.acciones):');
for (const [k, v] of Object.entries(uso).filter(([k]) => k.startsWith('plataforma.')).sort()) console.log(`  ${String(v).padStart(3)}  ${k}`);

// ── Dejar el emulador como estaba ─────────────────────────────────────────
const FV = admin.firestore.FieldValue;
for (const d of (await db.collection('solicitudes_plataforma').get()).docs) await d.ref.delete();
for (const d of (await db.collection('mail_queue').where('meta.source', '==', 'solicitudes_plataforma').get()).docs) await d.ref.delete();
for (const d of (await db.collection('poc_devices').where('zz_medicion', '==', true).get()).docs) { await db.recursiveDelete(db.collection('poc_consolas_credenciales').doc(d.id)); await d.ref.delete(); }
for (const d of (await db.collection('ordenes_de_servicio').where('zz_medicion', '==', true).get()).docs) await d.ref.delete();
await db.collection('contadores').doc('solicitudes_plataforma').delete();
await db.collection('empresa').doc('config').set(Object.fromEntries(['plataforma_responsables', 'plataforma_consolas', 'poc_claves_lectores']
  .map(k => [k, cfgAntes[k] === undefined ? FV.delete() : cfgAntes[k]])), { merge: true });
srv.close();
console.log(fallos.length ? `\n${fallos.length} FALLA(S):\n - ${fallos.join('\n - ')}` : '\nmedición de plataforma: completa');
process.exit(fallos.length ? 1 : 0);

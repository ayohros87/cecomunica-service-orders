// Bodega cierra un reemplazo con la orden por la que el radio ya salió
// (2026-12-14, Solangel: 9 pendientes en Asignar que José "ya gestionó").
// Necesita los TRIGGERS: correr con --only auth,firestore,hosting,functions.
//   node emu-test-cierre-por-orden.mjs   (EMU_FS / EMU_AUTH / BASE para puertos propios)
// Cubre: 1) orden ya entregada → la gestión cierra sola, sin otra orden;
// 2) orden en oficina → queda amarrada y cierra al entregarse; 3) un radio que
// no está en la orden → rechazo con motivo; 4) reglas: el técnico no puede.
//
// Límite del emulador (firebase-tools 14.4 + firebase-admin 13): dentro del
// runtime emulado `admin.firestore.FieldValue` llega undefined. El código que lo
// usa (sección D "cerrada", la bitácora, el linaje) falla AQUÍ y no en
// producción. Por eso se mide hasta las 4 condiciones de cierre en true — de
// ahí a 'cerrada' es la sección D de siempre. Con
// NODE_OPTIONS="--require <ruta>/emu-shim-fieldvalue.cjs" al arrancar los
// emuladores ese límite desaparece y se ven también los correos y el cierre. Correr con --import de una
// siembra hecha SIN functions: la siembra completa deja cientos de triggers
// de clientes en cola delante de los de la gestión.
import { abrir, USUARIOS } from './emu-lib.mjs';
import { createRequire } from 'node:module';

let fallos = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FALLA ') + m); if (!c) fallos++; };
const espera = (ms) => new Promise(r => setTimeout(r, ms));
process.env.FIRESTORE_EMULATOR_HOST = process.env.EMU_FS || '127.0.0.1:8080';
const requireF = createRequire('C:/Projects/cecomunica-service-orders/functions/package.json');
const admin = requireF('firebase-admin');
admin.initializeApp({ projectId: 'cecomunica-service-orders' });
const db = admin.firestore();
const TS = Date.now().toString().slice(-7);

async function hasta(fn, ms = 30000, paso = 1000) {
  const fin = Date.now() + ms;
  let v;
  while (Date.now() < fin) { v = await fn(); if (v) return v; await espera(paso); }
  return v;
}

// ── Siembra: cliente, modelo y, por escenario, gestión + orden de venta ──
// Siembra propia y mínima: la siembra completa dispara cientos de triggers de
// clientes y los de la gestión quedan en cola detrás.
const cli = { id: `CLI-CPO-${TS}`, nombre: `CLIENTE PRUEBA CIERRE ${TS}` };
await db.collection('clientes').doc(cli.id).set({ nombre: cli.nombre, activo: true });
const mod = { modelo_id: `MOD-CPO-${TS}` };
const MODELO = 'PNC360S-R';
async function sembrar(n, estadoOrden) {
  const gid = `GR-TEST-${TS}-${n}`, oid = `9${TS}${n}`;
  const sal = `TSAL${TS}${n}`, ent = `TENT${TS}${n}`;
  await db.collection('equipos_pool').doc(sal).set({ serial: sal, estado: 'baja', modelo_id: mod.modelo_id, modelo_label: MODELO });
  await db.collection('equipos_pool').doc(ent).set({ serial: ent, estado: 'en_cliente', modelo_id: mod.modelo_id, modelo_label: MODELO,
    asignacion: { cliente_id: cli.id, cliente_nombre: cli.nombre } });
  await db.collection('ordenes_de_servicio').doc(oid).set({
    orden_id: oid, tipo_de_servicio: 'PROGRAMACIÓN', cliente_id: cli.id, cliente_nombre: cli.nombre,
    estado_reparacion: estadoOrden, fecha_creacion: admin.firestore.Timestamp.now(),
    contrato: { aplica: false, motivo_no_aplica: `Venta directa — factura QBO T${n}` },
    equipos: [{ numero_de_serie: ent, modelo: MODELO, modelo_id: mod.modelo_id }],
  });
  await db.collection('gestiones').doc(gid).set({
    tipo: 'reemplazo', estado: 'pendiente_bodega', cliente_id: cli.id, cliente_nombre: cli.nombre,
    cierre: { aprobacion: true }, ordenes: {}, creado_at: admin.firestore.Timestamp.fromMillis(Date.now() - 3600000),
    origen: { tipo: 'taller', ref_id: 'X', orden_id: null },
    items: [{ serial_saliente: sal, pool_doc_id_saliente: sal, modelo: MODELO, modelo_id: mod.modelo_id, modelo_solicitado: MODELO,
      modelo_solicitado_id: mod.modelo_id, saliente_en_casa: true, serial_nuevo: null, pool_doc_id_nuevo: null }],
  });
  return { gid, oid, sal, ent };
}
const e1 = await sembrar(1, 'ENTREGADO AL CLIENTE');
const e2 = await sembrar(2, 'COMPLETADO (EN OFICINA)');
const e3 = await sembrar(3, 'ENTREGADO AL CLIENTE');
await espera(4000);   // que los triggers de creación (correo a bodega) terminen
console.log('   ', JSON.stringify({ cliente: cli.nombre, modelo: MODELO, e1, e2 }));

// ── 1) Bodega ve la orden y cierra con ella ──────────────────────────────
const bod = await abrir({ email: USUARIOS.inventario, carpeta: 'cierre-por-orden' });
await bod.ir('/almacen/index.html', { esperar: 3000 });
await bod.page.evaluate((g) => AlmacenPage.abrirAsignar({ g }), e1.gid);
await bod.page.waitForSelector('[data-as="cerrar-por-orden"]', { timeout: 20000 }).catch(() => {});
const panel = await bod.page.evaluate(() => document.getElementById('asCierreOrden')?.innerText || '');
ok(/ya salió por otra orden/.test(panel) && panel.includes(e1.oid), `el panel ofrece la orden de la venta: "${panel.replace(/\s+/g, ' ').slice(0, 160)}"`);
ok(panel.includes(e1.ent), 'propone el radio de esa orden como el que sustituye');
await bod.captura('01-panel');
await bod.page.evaluate((o) => document.querySelector(`[data-as="cerrar-por-orden"][data-orden="${o}"]`).click(), e1.oid);
await bod.page.waitForFunction(() => [...document.querySelectorAll('.overlay')].some(o => /con la orden/i.test(o.innerText)), { timeout: 10000 });
await bod.captura('02-confirmar');
await bod.page.evaluate(() => [...document.querySelectorAll('.overlay')].find(o => /con la orden/i.test(o.innerText)).querySelector('[data-action="confirm"]').click());
const CUATRO = ['asignacion', 'programacion', 'entrega', 'entrada'];
const completo = (d) => d && CUATRO.every(k => d.cierre?.[k] === true);
// El primer caso paga el arranque en frío de todos los triggers: límite amplio.
const t1 = Date.now();
const g1 = await hasta(async () => { const d = (await db.collection('gestiones').doc(e1.gid).get()).data(); return completo(d) ? d : null; }, 120000);
console.log(`  nota  caso 1 completo en ${Math.round((Date.now() - t1) / 1000)} s`);
const g1f = g1 || (await db.collection('gestiones').doc(e1.gid).get()).data();
ok(g1f.items?.[0]?.serial_nuevo === e1.ent, `serial nuevo amarrado: ${g1f.items?.[0]?.serial_nuevo}`);
ok(g1f.ordenes?.programacion_id === e1.oid, `la orden de la venta es su orden: ${g1f.ordenes?.programacion_id}`);
ok(completo(g1f), `orden ya entregada → las 4 condiciones de cierre en el acto: ${JSON.stringify(g1f.cierre)}`);
ok(g1f.ordenes?.cerrada_por_orden?.orden_id === e1.oid, 'queda dicho que bodega la cerró con esa orden');
const otras = (await db.collection('ordenes_de_servicio').where('gestion.id', '==', e1.gid).get()).size;
ok(otras === 0, `no se creó otra orden de programación (${otras})`);
const o1 = (await db.collection('ordenes_de_servicio').doc(e1.oid).get()).data();
ok(o1.reemplazos_absorbidos?.[e1.gid]?.entrante === e1.ent, 'la orden queda marcada con el reemplazo que absorbió');
const p1 = (await db.collection('equipos_pool').doc(e1.ent).get()).data();
ok(p1.estado === 'en_cliente', `el radio que entró no se mueve del cliente: ${p1.estado}`);
await espera(1500);
const cola = await bod.page.evaluate((g) => [...document.querySelectorAll('#asCola *')].some(e => e.children.length === 0 && e.textContent.includes(g)), e1.gid);
ok(!cola, 'sale de la lista de Asignar');

// ── 2) Orden en oficina: amarrada ya, cierra al entregarse ───────────────
await bod.page.evaluate((g) => AlmacenPage.abrirAsignar({ g }), e2.gid);
await bod.page.waitForSelector(`[data-as="cerrar-por-orden"][data-orden="${e2.oid}"]`, { timeout: 20000 });
await bod.page.evaluate((o) => document.querySelector(`[data-as="cerrar-por-orden"][data-orden="${o}"]`).click(), e2.oid);
await bod.page.waitForFunction(() => [...document.querySelectorAll('.overlay')].some(o => /con la orden/i.test(o.innerText)), { timeout: 10000 });
await bod.page.evaluate(() => [...document.querySelectorAll('.overlay')].find(o => /con la orden/i.test(o.innerText)).querySelector('[data-action="confirm"]').click());
const g2 = await hasta(async () => { const d = (await db.collection('gestiones').doc(e2.gid).get()).data(); return d.cierre?.asignacion ? d : null; }, 30000);
ok(g2 && g2.estado === 'en_proceso' && g2.ordenes?.programacion_id === e2.oid && !g2.cierre?.entrega,
  `orden en oficina → amarrada, sin entrega todavía: ${g2?.estado} ${JSON.stringify(g2?.cierre)}`);
await db.collection('ordenes_de_servicio').doc(e2.oid).update({ estado_reparacion: 'ENTREGADO AL CLIENTE' });
const g2b = await hasta(async () => { const d = (await db.collection('gestiones').doc(e2.gid).get()).data(); return completo(d) ? d : null; }, 45000);
ok(!!g2b, 'al entregarse la orden, las 4 condiciones de cierre quedan en true');

// ── 5) Otro modelo: se ofrece por el serial que nombra la orden ──────────
// La venta llevó OTRO modelo y la orden nombra al que se sustituye; y otra
// orden de otro modelo que no lo nombra (no se ofrece). Se siembra
// aquí y no al inicio: sus triggers harían cola delante de los del caso 1.
const e5 = await sembrar(5, 'COMPLETADO (EN OFICINA)');
const e6 = await sembrar(6, 'COMPLETADO (EN OFICINA)');
const otroMod = { modelo_id: `MOD-CPO2-${TS}`, modelo_label: 'HYTERA PNC370-R' };
for (const e of [e5, e6]) {
  const g = (await db.collection('gestiones').doc(e.gid).get()).data();
  await db.collection('gestiones').doc(e.gid).update({ items: [{ ...g.items[0], modelo: otroMod.modelo_label, modelo_id: otroMod.modelo_id, modelo_solicitado: otroMod.modelo_label, modelo_solicitado_id: otroMod.modelo_id }] });
}
{
  const o = (await db.collection('ordenes_de_servicio').doc(e5.oid).get()).data();
  await db.collection('ordenes_de_servicio').doc(e5.oid).update({ equipos: [{ ...o.equipos[0], observaciones: `SE REEMPLAZA LA RADIO ${e5.sal} PNC370 POR LA RADIO PNC360` }] });
}
await espera(4000);
await bod.page.evaluate((g) => AlmacenPage.abrirAsignar({ g }), e5.gid);
await bod.page.waitForSelector(`[data-as="cerrar-por-orden"][data-orden="${e5.oid}"]`, { timeout: 20000 }).catch(() => {});
const ofrece = await bod.page.evaluate(() => [...document.querySelectorAll('[data-cpo-orden]')].map(x => x.getAttribute('data-cpo-orden')));
ok(ofrece.length === 1 && ofrece[0] === e5.oid, `solo la orden que nombra al saliente: ${ofrece.join(',') || 'ninguna'}`);
await bod.captura('05-otro-modelo');
await bod.page.evaluate((o) => document.querySelector(`[data-as="cerrar-por-orden"][data-orden="${o}"]`).click(), e5.oid);
await bod.page.waitForFunction(() => [...document.querySelectorAll('.overlay')].some(o => /con la orden/i.test(o.innerText)), { timeout: 10000 });
const aviso = await bod.page.evaluate(() => [...document.querySelectorAll('.overlay')].find(o => /con la orden/i.test(o.innerText)).innerText);
ok(/otro modelo/.test(aviso), 'la confirmación avisa que es de otro modelo');
await bod.page.evaluate(() => [...document.querySelectorAll('.overlay')].find(o => /con la orden/i.test(o.innerText)).querySelector('[data-action="confirm"]').click());
const g5 = await hasta(async () => { const d = (await db.collection('gestiones').doc(e5.gid).get()).data(); return d.cierre?.asignacion ? d : null; }, 30000);
const cm = Object.values(g5?.cambio_modelo || {})[0];
ok(g5?.estado === 'en_proceso' && g5.ordenes?.programacion_id === e5.oid && g5.items[0].modelo_id_nuevo === mod.modelo_id,
  `amarrada a la orden, con el modelo real: ${g5?.estado} ${g5?.items?.[0]?.modelo_nuevo}`);
ok(cm?.estado === 'pendiente' && cm.serial === e5.ent && cm.saliente === e5.sal, `la tarifa queda por decidir: ${JSON.stringify(cm?.estado)}`);
await db.collection('ordenes_de_servicio').doc(e5.oid).update({ estado_reparacion: 'ENTREGADO AL CLIENTE' });
const g5b = await hasta(async () => { const d = (await db.collection('gestiones').doc(e5.gid).get()).data(); return completo(d) ? d : null; }, 45000);
ok(!!g5b, 'al entregarse, cierra aunque la tarifa siga por decidir');
// Solo con FieldValue disponible en el runtime (ver el límite de arriba).
const correos = (await db.collection('mail_queue').get()).docs.map(d => d.data()).filter(m => JSON.stringify(m).includes(e5.gid));
console.log('  nota  correos de la gestión:', correos.map(m => m.message?.subject || m.subject).join(' | ') || 'ninguno', '· estado', (await db.collection('gestiones').doc(e5.gid).get()).data().estado);

// ── 3) Un radio que no está en la orden → rechazo con motivo ─────────────
await bod.page.evaluate(async (e) => GestionesService.pedirCierrePorOrden(e.gid, e.oid, [{ saliente: e.sal, entrante: 'NOEXISTE123' }]), e3);
const g3 = await hasta(async () => { const d = (await db.collection('gestiones').doc(e3.gid).get()).data(); return d.cierre_por_orden_rechazo ? d : null; }, 30000);
ok(g3 && /no está en la orden/.test(g3.cierre_por_orden_rechazo.motivo) && g3.estado === 'pendiente_bodega' && !g3.items[0].serial_nuevo,
  `rechazado sin tocar nada: ${g3?.cierre_por_orden_rechazo?.motivo}`);
await bod.page.evaluate((g) => AlmacenPage.abrirAsignar({ g }), e3.gid);
await bod.page.waitForSelector('#asCierreOrden', { timeout: 20000 });
await espera(2000);
const p3 = await bod.page.evaluate(() => document.getElementById('asCierreOrden')?.innerText || '');
ok(/no pasó|No se pudo cerrar/.test(p3), 'bodega ve por qué no pasó el intento anterior');
await bod.captura('03-rechazo');
ok(!bod.errores.filter(e => !/favicon|net::|ERR_/.test(e)).length, 'bodega sin errores de página: ' + bod.errores.join(' | '));

// ── 4) Reglas: un técnico no puede pedir el cierre ───────────────────────
const tec = await abrir({ email: USUARIOS.tecnico, carpeta: 'cierre-por-orden' });
await tec.ir('/index.html', { esperar: 2500 });
const r4 = await tec.page.evaluate(async (e) => {
  try { await firebase.firestore().collection('gestiones').doc(e.gid).update({ cierre_por_orden_pendiente: { orden_id: e.oid, pares: [] } }); return 'pasó'; }
  catch (err) { return err.code || String(err); }
}, e3);
ok(r4 === 'permission-denied', `el técnico no puede: ${r4}`);

// Limpieza.
for (const e of [e1, e2, e3, e5, e6]) {
  await db.recursiveDelete(db.collection('gestiones').doc(e.gid)).catch(() => {});
  await db.collection('ordenes_de_servicio').doc(e.oid).delete().catch(() => {});
  for (const s of [e.sal, e.ent]) await db.recursiveDelete(db.collection('equipos_pool').doc(s)).catch(() => {});
}
await db.collection('clientes').doc(cli.id).delete().catch(() => {});
await Promise.all([bod.cerrar(), tec.cerrar()]);
console.log(fallos ? `\n${fallos} FALLA(S)` : '\nTodo ok');
process.exit(fallos ? 1 : 0);

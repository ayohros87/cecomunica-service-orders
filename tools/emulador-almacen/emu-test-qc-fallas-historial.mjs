// Propuesta de control de calidad (Solangel, 2026-12-15) en el app real contra
// el emulador:
//   1) Un radio que salió hace 5 días y volvió: su tarjeta en el QC trae la
//      franja roja "Reingreso inmediato" con lo que QC anotó la vez anterior.
//      Al marcar la MISMA falla pasa a "Falla repetida".
//   2) Falla por punto: denegar sin Falla no resuelve la tarjeta; con Falla y
//      motivo sí. Aprobar con una Falla pide (y precarga) la condición.
//   3) Datos técnicos opcionales y autoverificado: Solangel firma una orden a
//      su nombre → qc.autoverificado; las fallas quedan en por_equipo y en
//      qc_historial.fallas_equipos.
//   4) La Ficha del equipo trae "Paso por taller" con las dos órdenes.
// Uso (emulador propio):
//   npm run build && firebase emulators:exec --config <firebase con otros puertos> --only auth,firestore,hosting \
//     "node tools/emulador-almacen/emu-test-qc-fallas-historial.mjs"   (con EMU_FS / EMU_AUTH / BASE)
import { createRequire } from 'node:module';
import { abrir, USUARIOS, FS_HOST, AUTH_HOST, PASS } from './emu-lib.mjs';

const require = createRequire('C:/Projects/cecomunica-service-orders/functions/');
process.env.FIRESTORE_EMULATOR_HOST = FS_HOST;
process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
const admin = require('firebase-admin');
admin.initializeApp({ projectId: 'cecomunica-service-orders' });
const db = admin.firestore();

let fallos = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FALLA ') + m); if (!c) fallos++; };
const espera = (ms) => new Promise(r => setTimeout(r, ms));
const TS = (d) => admin.firestore.Timestamp.fromDate(d);
const haceDias = (n) => new Date(Date.now() - n * 864e5);

// ── Gente ──────────────────────────────────────────────────────────────────
const GENTE = {
  solangel: { email: USUARIOS.jefe_taller, rol: 'jefe_taller', nombre: 'Solangel Ho Sang' },
  marcos: { email: USUARIOS.tecnico, rol: 'tecnico', nombre: 'Marcos Perez' },
};
for (const [uid, u] of Object.entries(GENTE)) {
  await admin.auth().deleteUser(uid).catch(() => {});
  await admin.auth().getUserByEmail(u.email).then(x => admin.auth().deleteUser(x.uid)).catch(() => {});
  await admin.auth().createUser({ uid, email: u.email, password: PASS, displayName: u.nombre });
  await db.doc(`usuarios/${uid}`).set({ ...u, activo: true });
}

// ── Siembra ────────────────────────────────────────────────────────────────
// Los searchTokens los escribe un trigger que aquí no corre: se ponen a mano
// con la misma función del servidor.
const { buildOrderSearchTokens } = require('./src/lib/searchTokens');
const S = { r: 'QCHIST0001', b: 'QCHIST0002' };
const PREV = '2026120190', ACT = '2026121590', ACT2 = '2026121591';
const eq = (id, serial, extra = {}) => ({ id, numero_de_serie: serial, modelo: 'HYTERA HYT-P50', ...extra });
const sembrar = async (id, data) => db.doc(`ordenes_de_servicio/${id}`).set({ ...data, searchTokens: buildOrderSearchTokens(id, data) });

await sembrar(PREV, {
  numero_orden: PREV, tipo_de_servicio: 'REPARACIÓN', estado_reparacion: 'ENTREGADO AL CLIENTE',
  cliente_nombre: 'CLIENTE PRUEBA QC', tecnico_asignado: 'Marcos Perez', tecnico_uid: 'marcos',
  fecha_creacion: TS(haceDias(9)), fecha_entrega: TS(haceDias(5)),
  equipos: [eq('p1', S.r, { observaciones: 'No marca posición en el mapa', trabajo_tecnico: 'Reinicio de GPS y firmware' })],
  qc: { resultado: 'aprobado', tipo: 'reparacion', por_email: USUARIOS.jefe_taller,
    por_equipo: { p1: { serial: S.r, resultado: 'aprobado', fallas: [] } } },
  qc_historial: [
    { resultado: 'rechazado', equipos_denegados: [S.r], fecha_iso: haceDias(6).toISOString(),
      fallas_equipos: [{ serial: S.r, fallas: [{ punto: 'enciende_opera', motivo: 'no_transmite', label: 'Operación: no transmite' }] }] },
    { resultado: 'aprobado', fecha_iso: haceDias(5).toISOString() },
  ],
});
// La orden actual: dos radios, a nombre de Solangel (autoverificado).
await sembrar(ACT, {
  numero_orden: ACT, tipo_de_servicio: 'REPARACIÓN', estado_reparacion: 'COMPLETADO (EN OFICINA)',
  cliente_nombre: 'CLIENTE PRUEBA QC', tecnico_asignado: 'Solangel Ho Sang', tecnico_uid: 'solangel',
  completado_por_uid: 'solangel', qc_requerido: true,
  fecha_creacion: TS(haceDias(0)), fecha_completado: TS(new Date()),
  equipos: [eq('a', S.r, { trabajo_tecnico: 'Revisado otra vez' }), eq('b', S.b, { trabajo_tecnico: 'Cambio de antena' })],
});
// Otra orden, de Marcos, para probar "denegar exige Falla" sin firmarla.
await sembrar(ACT2, {
  numero_orden: ACT2, tipo_de_servicio: 'REPARACIÓN', estado_reparacion: 'COMPLETADO (EN OFICINA)',
  cliente_nombre: 'CLIENTE PRUEBA QC', tecnico_asignado: 'Marcos Perez', tecnico_uid: 'marcos', completado_por_uid: 'marcos',
  qc_requerido: true, fecha_creacion: TS(new Date()), equipos: [eq('z', 'QCHIST0003', { trabajo_tecnico: 'x' })],
});

const sol = await abrir({ email: USUARIOS.jefe_taller, carpeta: 'qc-fallas-historial' });
sol.page.on('response', r => { if (r.status() === 400) console.log('  [400]', r.request().method(), r.url().slice(0, 140)); });
await sol.ir(`/ordenes/index.html?ids=${ACT}`, { esperar: 3000 });
const card = (k) => `.qc-equipo-card[data-eq="${k}"]`;

// ── 2a) denegar sin Falla no resuelve (orden de Marcos) ────────────────────
await sol.page.evaluate((id) => window.OrdenesQC.abrir(id), ACT2);
await sol.page.waitForSelector('.qc-equipo-card', { timeout: 15000 });
await espera(600);
const sinAuto = await sol.page.evaluate(() => !document.querySelector('.qc-aviso[data-tono="info"], .qc-aviso[data-tono="aviso"]:not(#qcReingresosResumen)'));
ok(sinAuto, 'orden de otro técnico: sin aviso de autoverificado');
await sol.page.click(`${card('z')} .qc-eq-resultado[data-resultado="denegado"]`);
await espera(200);
const falta = await sol.page.evaluate((c) => document.querySelector(`${c} .qc-eq-falta`).textContent, card('z'));
ok(/Falla/.test(falta), `denegar sin Falla pide marcarla: "${falta}"`);
await sol.page.click(`${card('z')} .qc-item-row[data-key="enciende_opera"] .qc-chip[data-valor="falla"]`);
await espera(200);
const pideMotivo = await sol.page.evaluate((c) => document.querySelector(`${c} .qc-eq-falta`).textContent, card('z'));
ok(/qué falló/.test(pideMotivo), `con Falla sin motivo, pide el motivo: "${pideMotivo}"`);
await sol.page.select(`${card('z')} .qc-item-row[data-key="enciende_opera"] .qc-falla-motivo`, 'no_enciende');
await espera(200);
const resuelta = await sol.page.evaluate((c) => document.querySelector(`${c} .qc-eq-falta`).hidden, card('z'));
ok(resuelta, 'con la falla y su motivo, la tarjeta queda resuelta (nota opcional)');
// SIM card (jefatura de taller, 2026-12-22): un punto más, con sus dos motivos.
await sol.page.click(`${card('z')} .qc-item-row[data-key="sim_ok"] .qc-chip[data-valor="falla"]`);
await espera(200);
const sim = await sol.page.evaluate((c) => {
  const row = document.querySelector(`${c} .qc-item-row[data-key="sim_ok"]`);
  return row ? { txt: row.textContent.replace(/\s+/g, ' ').trim(), ops: [...row.querySelectorAll('.qc-falla-motivo option')].map(o => o.textContent.trim()) } : null;
}, card('z'));
ok(sim && /SIM card funciona correctamente/.test(sim.txt) && sim.ops.includes('Desconectada') && sim.ops.includes('Sin datos'),
  `la SIM card es un punto del checklist con sus motivos: ${JSON.stringify(sim && sim.ops)}`);
await sol.page.select(`${card('z')} .qc-item-row[data-key="sim_ok"] .qc-falla-motivo`, 'sin_datos');
await espera(200);
const resuelta2 = await sol.page.evaluate((c) => document.querySelector(`${c} .qc-eq-falta`).hidden, card('z'));
ok(resuelta2, 'con la SIM sin datos marcada, la tarjeta sigue resuelta');
await sol.captura('01-denegar-con-falla');
await sol.page.evaluate(() => document.querySelector('[data-close]').click());
await espera(500);

// ── 1) reingreso + 3) firma ────────────────────────────────────────────────
await sol.page.evaluate((id) => window.OrdenesQC.abrir(id), ACT);
await sol.page.waitForSelector('.qc-equipo-card', { timeout: 15000 });
await sol.page.waitForSelector(`${card('a')} .qc-reingreso`, { timeout: 15000 }).catch(() => {});
const banner = await sol.page.evaluate((c) => {
  const b = document.querySelector(`${c} .qc-reingreso`);
  return b ? { nivel: b.dataset.nivel, txt: b.textContent.replace(/\s+/g, ' ').trim() } : null;
}, card('a'));
ok(banner && banner.nivel === 'rojo' && /Reingreso inmediato/.test(banner.txt) && /2026120190/.test(banner.txt) && /5 días/.test(banner.txt),
  `franja roja de reingreso: ${JSON.stringify(banner)}`);
ok(banner && /Operación: no transmite/.test(banner.txt), 'la franja dice lo que QC anotó la vez anterior');
const sinBannerB = await sol.page.evaluate((c) => !document.querySelector(`${c} .qc-reingreso`), card('b'));
ok(sinBannerB, 'el radio sin historial no lleva franja');
const resumen = await sol.page.evaluate(() => { const e = document.getElementById('qcReingresosResumen'); return e && !e.hidden ? e.textContent : ''; });
ok(/1 radio\(s\)/.test(resumen), `aviso arriba del modal: "${resumen}"`);
const autoAviso = await sol.page.evaluate(() => document.querySelector('.qc-aviso[data-tono="info"]')?.textContent || '');
ok(/autoverificada/.test(autoAviso), 'orden a su nombre: avisa que la firma queda autoverificada');
await sol.captura('02-reingreso-inmediato');

// Misma falla que la vez anterior → "Falla repetida".
await sol.page.click(`${card('a')} .qc-eq-todo-ok`);
await sol.page.click(`${card('a')} .qc-item-row[data-key="enciende_opera"] .qc-chip[data-valor="falla"]`);
await sol.page.select(`${card('a')} .qc-item-row[data-key="enciende_opera"] .qc-falla-motivo`, 'no_transmite');
await espera(300);
const rep = await sol.page.evaluate((c) => document.querySelector(`${c} .qc-reingreso`)?.textContent.replace(/\s+/g, ' ') || '', card('a'));
ok(/Falla repetida/.test(rep) && /misma falla/.test(rep), `marcar la misma falla la vuelve "Falla repetida": ${rep.slice(0, 120)}`);
// Aprobado con falla → condición precargada.
const cond = await sol.page.evaluate((c) => ({
  chk: document.querySelector(`${c} .qc-eq-cond-chk`).checked,
  txt: document.querySelector(`${c} .qc-eq-cond-txt`).value,
}), card('a'));
ok(cond.chk && /Operación: no transmite/.test(cond.txt), `aprobado con falla precarga la condición: ${JSON.stringify(cond)}`);
await sol.captura('03-falla-repetida');

// b: denegado no — se aprueba con datos técnicos.
await sol.page.click(`${card('b')} .qc-eq-todo-ok`);
await sol.page.evaluate((c) => { document.querySelector(`${c} .qc-eq-datos`).open = true; }, card('b'));
await sol.page.type(`${card('b')} .qc-dato[data-campo="firmware"]`, 'V5.6.15');
await sol.page.select(`${card('b')} .qc-dato[data-campo="bateria"]`, 'Regular');
await espera(200);
const habil = await sol.page.evaluate(() => !document.getElementById('qcAprobarBtn').disabled);
ok(habil, '"Aprobar QC" habilitado');
await sol.captura('04-listo-para-firmar', { full: true });
await sol.page.click('#qcAprobarBtn');
await espera(3000);

const o = (await db.doc(`ordenes_de_servicio/${ACT}`).get()).data();
const pa = o.qc?.por_equipo?.a, pb = o.qc?.por_equipo?.b;
ok(o.qc?.resultado === 'aprobado', 'QC aprobado');
ok(o.qc?.checklist?.sim_ok === 'ok' && Object.keys(o.qc?.checklist || {}).length === 5,
  `el checklist firmado trae la SIM (5 puntos en reparación): ${JSON.stringify(o.qc?.checklist)}`);
ok(o.qc?.autoverificado === true && o.qc?.autoverificado_por === 'tecnico', `qc.autoverificado: ${o.qc?.autoverificado}/${o.qc?.autoverificado_por}`);
ok(pa?.checklist?.enciende_opera === 'falla' && pa?.fallas?.[0]?.label === 'Operación: no transmite' && pa?.condicion,
  `por_equipo.a guarda la falla y la condición: ${JSON.stringify({ c: pa?.checklist?.enciende_opera, f: pa?.fallas, cond: pa?.condicion })}`);
ok(o.qc?.checklist?.enciende_opera === 'falla', 'el resumen de la orden dice falla en ese punto');
ok(pb?.datos_tecnicos?.firmware === 'V5.6.15' && pb?.datos_tecnicos?.bateria === 'Regular' && !pb?.datos_tecnicos?.sim,
  `datos técnicos solo los llenados: ${JSON.stringify(pb?.datos_tecnicos)}`);
const h = (o.qc_historial || [])[0] || {};
ok(h.autoverificado === true && (h.fallas_equipos || []).length === 1 && h.fallas_equipos[0].serial === S.r,
  `qc_historial lleva autoverificado y fallas_equipos: ${JSON.stringify(h.fallas_equipos)}`);
const condReg = (await db.doc(`equipos_condiciones/${S.r}`).get()).data();
ok(!!condReg && /no transmite/.test(condReg.condicion || ''), 'la condición quedó registrada por serial');
ok(!sol.errores.filter(e => !/favicon|DevTools/.test(e)).length, 'QC sin errores: ' + sol.errores.join(' | '));

// ── 4) Ficha del equipo: Paso por taller ───────────────────────────────────
await sol.page.evaluate((s) => window.EquipoFicha.abrir(s), S.r);
await sol.page.waitForSelector('.ht-fila', { timeout: 15000 }).catch(() => {});
await espera(500);
const ficha = await sol.page.evaluate(() => ({
  filas: Array.from(document.querySelectorAll('.ht-fila')).map(f => f.textContent.replace(/\s+/g, ' ').trim()),
  resumen: document.querySelector('.ht-resumen')?.textContent.replace(/\s+/g, ' ').trim(),
}));
ok(ficha.filas.length === 2 && ficha.filas[0].includes(ACT) && ficha.filas[1].includes(PREV), `dos órdenes, la más reciente primero: ${ficha.filas.map(f => f.slice(0, 40)).join(' | ')}`);
ok(/Aprobado en 2\.ª rev\./.test(ficha.filas[1]) && /No marca posición/.test(ficha.filas[1]) && /Reinicio de GPS/.test(ficha.filas[1]),
  'la orden anterior: aprobada en 2.ª revisión, con lo reportado y lo que hizo el técnico');
ok(/autoverificado/.test(ficha.filas[0]) && /Operación: no transmite/.test(ficha.filas[0]), 'la actual: autoverificada y con su falla');
ok(/1 con devolución en QC/.test(ficha.resumen || ''), `resumen: ${ficha.resumen}`);
await sol.captura('05-ficha-paso-por-taller');

// Menú Más → Historial de equipo.
await sol.page.evaluate(() => document.querySelector('[data-close]')?.click());
await sol.page.evaluate(() => document.querySelectorAll('.modal-overlay, [id$="Overlay"]').forEach(() => {}));
const enMenu = await sol.page.evaluate(() => !!document.querySelector('[data-action="historial-equipo"]'));
ok(enMenu, 'el menú Más de Órdenes trae "Historial de equipo"');
ok(!sol.errores.filter(e => !/favicon|DevTools/.test(e)).length, 'ficha sin errores: ' + sol.errores.join(' | '));

await sol.cerrar();
console.log(fallos ? `\n${fallos} FALLA(S)` : '\nTodo bien');
process.exit(fallos ? 1 : 0);

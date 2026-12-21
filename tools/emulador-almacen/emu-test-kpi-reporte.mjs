// Informe mensual a la junta (admin/kpi-reporte-print.html) en el app real
// contra el emulador (2026-12-17). Cifras y nombres sintéticos.
//
//   A · la tabla de ingresos va primero y cuadra con el dominio; borrador con
//       marca de agua; sin comentarios de gerencia no sale ningún recuadro;
//   B · «Operación del mes» se calcula con los datos de la app;
//   C · el comentario de gerencia sale tal cual y el interruptor lo oculta;
//   D · cabe en el ancho de la hoja carta; el editor del archivo trae los
//       campos nuevos; contabilidad no entra.
//
// Uso: emulador con auth,firestore,hosting (dist/ compilado):
//   firebase emulators:exec --only auth,firestore,hosting --project cecomunica-service-orders \
//     "node tools/emulador-almacen/emu-test-kpi-reporte.mjs"
import { createRequire } from 'node:module';
import { abrir, USUARIOS, FS_HOST, AUTH_HOST, PASS } from './emu-lib.mjs';

const require = createRequire('C:/Projects/cecomunica-service-orders/functions/');
process.env.FIRESTORE_EMULATOR_HOST = FS_HOST;
process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
const admin = require('firebase-admin');
admin.initializeApp({ projectId: 'cecomunica-service-orders' });
const db = admin.firestore();
const IM = createRequire(import.meta.url)('../../public/js/domain/informeMensual.js');

let fallos = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FALLA ') + m); if (!c) fallos++; };
const espera = (ms) => new Promise(r => setTimeout(r, ms));
const MES = '2026-11';
const T = (s) => admin.firestore.Timestamp.fromDate(new Date(`${s}T12:00:00-05:00`));

// ── Siembra ────────────────────────────────────────────────────────────────
const GENTE = {
  admin1: { email: USUARIOS.admin, rol: 'administrador', nombre: 'Admin Prueba' },
  conta1: { email: USUARIOS.contabilidad, rol: 'contabilidad', nombre: 'Contabilidad Prueba' },
};
for (const [uid, u] of Object.entries(GENTE)) {
  await admin.auth().deleteUser(uid).catch(() => {});
  await admin.auth().getUserByEmail(u.email).then(x => admin.auth().deleteUser(x.uid)).catch(() => {});
  await admin.auth().createUser({ uid, email: u.email, password: PASS, displayName: u.nombre });
  await db.doc(`usuarios/${uid}`).set({ ...u, activo: true });
}
for (const col of ['kpi_reports', 'kpi_ingresos', 'contratos', 'gestiones', 'ordenes_de_servicio', 'poc_logs']) {
  const snap = await db.collection(col).get();
  await Promise.all(snap.docs.map(d => d.ref.delete()));
}
// dic-2024 .. nov-2026: recurrente 1000+i, suscriptores +10 por mes.
const docs = [];
for (let i = 0, k = '2024-12'; i < 24; i++, k = IM.sumar(k, 1)) {
  docs.push({ id: k, recurrente: 1000 + i, contratos: 100, taller: 50, otros: 150, ventas: 200 + 10 * i, ajustes: 30,
    total_ingresos: 1000 + i + 150 + 200 + 10 * i - 30, act_brutas: 20, bajas: 10, total_subs: 500 + 10 * i, churn: 0.02,
    subs_poc: 300 + 10 * i, subs_trunking: 50, subs_kenwood: 150, concilia: true, estado: 'publicado', comentarios: {} });
}
docs.at(-1).estado = 'borrador';
docs.at(-1).poc = 800; docs.at(-1).sistema = 223;
await Promise.all(docs.map(({ id, ...d }) => db.doc(`kpi_reports/${id}`).set(d)));
await db.doc(`kpi_ingresos/${MES}`).set({ gob: [{ cliente: 'ENTIDAD PRUEBA UNO', seg: 'poc', monto: 120.5 }, { cliente: 'ENTIDAD PRUEBA DOS', seg: 'sistema', monto: 79.5 }] });
// Operación: un pedido listo, otro que no quedó listo, uno listo en oficina y dos radios cortados por mora.
const C = (id, o) => db.doc(`contratos/${id}`).set({ contrato_id: id, codigo_tipo: 'SERV', accion: 'Nuevo', estado: 'activo',
  cliente_nombre: 'CLIENTE PRUEBA', equipos: [{ modelo: 'HYTERA PNC360S-R', cantidad: 2, precio: 18, modalidad: 'alquiler' }], ...o });
const OS = (id, o) => db.doc(`ordenes_de_servicio/${id}`).set({ tipo_de_servicio: 'PROGRAMACIÓN', ...o });
await Promise.all([
  C('SERV20261105-01', { fecha_creacion: T('2026-11-05') }),
  C('SERV20261120-01', { fecha_creacion: T('2026-11-20'), equipos: [{ modelo: 'HYTERA PNC360S-R', cantidad: 3, precio: 18, modalidad: 'alquiler' }] }),
  C('SERV20261110-01', { fecha_creacion: T('2026-11-10') }),
  OS('2026110501', { contrato: { contrato_doc_id: 'SERV20261105-01' }, estado_reparacion: 'ENTREGADO AL CLIENTE', fecha_completado: T('2026-11-07'), fecha_entrega: T('2026-11-08') }),
  OS('2026121001', { contrato: { contrato_doc_id: 'SERV20261120-01' }, estado_reparacion: 'ENTREGADO AL CLIENTE', fecha_completado: T('2026-12-02'), fecha_entrega: T('2026-12-03') }),
  OS('2026111001', { contrato: { contrato_doc_id: 'SERV20261110-01' }, estado_reparacion: 'COMPLETADO (EN OFICINA)', fecha_completado: T('2026-11-12') }),
  ...['m1', 'm2'].map((eq) => db.collection('poc_logs').add({ origen: 'poc-lista', usuario: 'admin1', equipo_id: eq, accion: 'baja', motivo: 'Falta de pago',
    fecha: T('2026-11-15'), cambios: { antes: { cliente_nombre: 'CLIENTE MORA PRUEBA', modelo_label: 'PNC360S-R' } } })),
]);
const inf = IM.armar(docs, MES);

// ── A · la hoja ────────────────────────────────────────────────────────────
const s = await abrir({ email: GENTE.admin1.email, carpeta: 'kpi-reporte', viewport: { width: 1280, height: 900 } });
try {
  await s.ir(`/admin/kpi-reporte-print.html?mes=${MES}`, { esperar: 2500 });
  await s.page.waitForFunction(() => document.querySelector('#reporte table'), { timeout: 15000 });
  const a = await s.page.evaluate(() => ({
    h1: document.querySelector('#reporte h1').textContent,
    h2: [...document.querySelectorAll('#reporte h2')].map(h => h.textContent),
    ingresos: [...document.querySelectorAll('#reporte table.r')[0].querySelectorAll('tbody tr')].map(tr => [...tr.cells].map(td => td.textContent.trim())),
    comentarios: document.querySelectorAll('.comment-box').length,
    marca: !document.getElementById('watermark').hidden,
    texto: document.getElementById('reporte').innerText,
  }));
  ok(a.h1 === 'Informe mensual · noviembre 2026', `A título (${a.h1})`);
  ok(a.h2[0] === 'Ingresos' && a.h2[1] === 'Suscriptores', `A ingresos va primero (${a.h2.join(' · ')})`);
  ok(a.ingresos.length === 7 && a.ingresos[0][0] === 'Ingreso recurrente' && a.ingresos.at(-1)[0] === 'Total ingresos', 'A siete filas de ingresos');
  ok(a.ingresos[0][1] === IM.num(inf.ingresos[0].a) && a.ingresos.at(-1)[6] === IM.num(inf.ingresos.at(-1).ya), `A cifras = dominio (${a.ingresos[0][1]}, ${a.ingresos.at(-1)[6]})`);
  ok(a.ingresos[0][3] === IM.variacion(inf.ingresos[0].a, inf.ingresos[0].b).texto, `A variación contra el mes anterior (${a.ingresos[0][3]})`);
  ok(a.marca && a.comentarios === 0, 'A borrador con marca de agua y sin recuadro de comentarios');
  ok(/POC B\/\. 800 \(78 %\), Sistema y otros B\/\. 223 \(22 %\)/.test(a.texto), 'A el recurrente partido en POC y Sistema y otros');
  ok(a.texto.includes('Suscriptores por línea') && a.texto.includes('Ingresos · 13 meses') && a.texto.includes('Churn · 13 meses'), 'A líneas y gráficas');

  // ── B · operación ────────────────────────────────────────────────────────
  await s.page.waitForFunction(() => document.querySelector('#ops .ops'), { timeout: 15000 });
  const ops = await s.page.$$eval('#ops .ops div', (d) => d.map((x) => x.textContent.replace(/\s+/g, ' ').trim()));
  ok(ops.some((t) => t.startsWith('3 radios') && t.includes('no quedaron listos')), `B pedidos sin listo (${ops[0]})`);
  ok(ops.some((t) => /^2 radios\s*cortados por mora sin reconexión/.test(t)), `B mora (${ops[1]})`);
  ok(ops.some((t) => t.startsWith('B/. 200.00') && t.includes('2 entidades')), `B gobierno sin facturar (${ops[2]})`);
  ok(ops.some((t) => /^1 equipo\s*listo en oficina/.test(t)), `B listo en oficina (${ops[3]})`);
  await s.captura('01-informe', { full: true });

  // ── C · comentarios de gerencia ──────────────────────────────────────────
  await db.doc(`kpi_reports/${MES}`).set({ comentarios: { ingresos: 'Texto escrito por gerencia.', recurrente: '', suscriptores: '' } }, { merge: true });
  await s.ir(`/admin/kpi-reporte-print.html?mes=${MES}`, { esperar: 2500 });
  await s.page.waitForFunction(() => document.querySelector('#reporte table'), { timeout: 15000 });
  const c = await s.page.evaluate(() => [...document.querySelectorAll('.comment-box')].map((b) => b.innerText.replace(/\s+/g, ' ').trim()));
  ok(c.length === 1 && c[0] === 'Comentarios de gerencia Ingresos. Texto escrito por gerencia.', `C solo el comentario escrito (${c.join(' | ')})`);
  await s.page.click('#chkComentarios');
  const oculto = await s.page.$eval('.comment-box', (b) => getComputedStyle(b).display === 'none');
  ok(oculto, 'C el interruptor oculta los comentarios');
  await s.page.click('#chkComentarios');

  // ── D · ancho de la hoja carta (8.5 in a 96 dpi) ──────────────────────────
  await s.page.setViewport({ width: 900, height: 1000 });
  await espera(300);
  const desb = await s.page.evaluate(() => [...document.querySelectorAll('#reporte table.r, #reporte .dos')]
    .map((t) => t.scrollWidth - t.parentElement.clientWidth).filter((x) => x > 1));
  ok(desb.length === 0, `D las tablas caben en la hoja (${desb.join(', ') || 'sin desborde'})`);
  await s.captura('02-hoja-carta', { full: true });

  // Otro mes desde el selector.
  await s.page.select('#selMes', '2026-06');
  await espera(800);
  const jun = await s.page.$eval('#reporte h1', (h) => h.textContent);
  ok(jun === 'Informe mensual · junio 2026' && !(await s.page.$eval('#watermark', (w) => !w.hidden)), `D cambiar de mes; junio publicado sin marca (${jun})`);
  ok(s.errores.filter(e => !/favicon|DevTools/.test(e)).length === 0, 'A–D sin errores de consola: ' + s.errores.slice(0, 3).join(' | '));

  // Acceso directo en el inicio, solo para administración.
  await s.ir('/index.html', { esperar: 2500 });
  await s.page.waitForSelector('.mcard[data-mod="kpi"][data-visible="true"]', { timeout: 15000 }).catch(() => {});
  const tarjeta = await s.page.$eval('.mcard[data-mod="kpi"]', (a) => ({ visible: a.dataset.visible, href: a.getAttribute('href'), t: a.querySelector('.mcard__t').textContent }));
  ok(tarjeta.visible === 'true' && tarjeta.href === 'admin/kpi-reportes.html' && tarjeta.t === 'Informe a la junta', `D el inicio tiene el acceso al informe para admin (${JSON.stringify(tarjeta)})`);

  // Editor del archivo: campos nuevos.
  await s.ir('/admin/kpi-reportes.html', { esperar: 2500 });
  await s.page.waitForSelector('[data-act="edit"]', { timeout: 15000 });
  await s.page.click('[data-act="edit"]'); await espera(600);
  const f = await s.page.evaluate(() => ['f_contratos', 'f_taller', 'f_subs_poc', 'f_subs_trunking', 'f_subs_kenwood'].map((id) => document.getElementById(id)?.value));
  ok(f.join(',') === '100,50,530,50,150', `D el editor trae contratos, taller y suscriptores por línea (${f})`);
} finally { await s.cerrar(); }

{
  const c = await abrir({ email: GENTE.conta1.email, carpeta: 'kpi-reporte' });
  try {
    await c.ir('/index.html', { esperar: 2500 });
    await espera(1500);
    const vis = await c.page.$eval('.mcard[data-mod="kpi"]', (a) => a.dataset.visible).catch(() => 'sin tarjeta');
    ok(vis === 'false', `D contabilidad no ve el acceso al informe en el inicio (${vis})`);
    await c.ir(`/admin/kpi-reporte-print.html?mes=${MES}`, { esperar: 2500 });
    await espera(1500);
    const url = await c.page.evaluate(() => location.pathname);
    ok(!url.includes('kpi-reporte'), `D contabilidad no entra (terminó en ${url})`);
  } finally { await c.cerrar(); }
}

console.log(fallos ? `\n${fallos} FALLAS` : '\nTodo bien');
process.exit(fallos ? 1 : 0);

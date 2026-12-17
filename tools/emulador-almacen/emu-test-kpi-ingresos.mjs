// Clasificador de ingresos del mes (admin/kpi-ingresos.html) de punta a punta
// en el app real contra el emulador (2026-12-17).
//
//   A · abre en Clasificar con la foto del mes; lo "por revisar" se resuelve
//       cambiando la factura completa; la bitácora guarda y Deshacer revierte;
//   B · Ajustes: gobierno no facturado por segmento, nota de la NC grande y
//       segmento de un modelo (config para todos los meses, y de vuelta);
//   C · Informe: el total es el del dominio con los cambios; cuadre con
//       contabilidad; cerrar escribe kpi_reports/{mes} sin tocar suscriptores;
//       cerrado bloquea; reabrir;
//   D · el PDF de la junta muestra POC vs Sistema y otros y la nota;
//   E · sin barra horizontal en teléfono; contabilidad no entra.
//
// La lectura de QBO (callable ingresosQbo) no corre aquí: se siembra la foto
// del mes como la dejaría el callable. Con LINEAS=<json> usa esos renglones
// (p. ej. noviembre real leído con functions/scripts/ingresos-qbo-verificar.js
// y GUARDAR=…); sin él, un mes sintético.
//
// Uso: emulador con auth,firestore,hosting (dist/ compilado):
//   firebase emulators:exec --only auth,firestore,hosting --project cecomunica-service-orders \
//     "node tools/emulador-almacen/emu-test-kpi-ingresos.mjs"
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { abrir, USUARIOS, FS_HOST, AUTH_HOST, PASS } from './emu-lib.mjs';

const require = createRequire('C:/Projects/cecomunica-service-orders/functions/');
process.env.FIRESTORE_EMULATOR_HOST = FS_HOST;
process.env.FIREBASE_AUTH_EMULATOR_HOST = AUTH_HOST;
const admin = require('firebase-admin');
admin.initializeApp({ projectId: 'cecomunica-service-orders' });
const db = admin.firestore();
const IC = createRequire(import.meta.url)('../../public/js/domain/ingresosClasificador.js');

let fallos = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FALLA ') + m); if (!c) fallos++; };
const espera = (ms) => new Promise(r => setTimeout(r, ms));
const r2 = (x) => Math.round(x * 100) / 100;
const MES = '2026-11';

// ── Siembra ────────────────────────────────────────────────────────────────
const GENTE = {
  alberto: { email: USUARIOS.admin, rol: 'administrador', nombre: 'Admin Prueba' },
  cheila: { email: USUARIOS.contabilidad, rol: 'contabilidad', nombre: 'Contabilidad Prueba' },
};
for (const [uid, u] of Object.entries(GENTE)) {
  await admin.auth().deleteUser(uid).catch(() => {});
  await admin.auth().getUserByEmail(u.email).then(x => admin.auth().deleteUser(x.uid)).catch(() => {});
  await admin.auth().createUser({ uid, email: u.email, password: PASS, displayName: u.nombre });
  await db.doc(`usuarios/${uid}`).set({ ...u, activo: true });
}
for (const id of ['2026-10', MES, 'config']) {
  const ref = db.doc(`kpi_ingresos/${id}`);
  const ls = await ref.collection('lineas').get();
  await Promise.all(ls.docs.map(d => d.ref.delete()));
  await ref.delete().catch(() => {});
}
await db.doc('kpi_reports/2026-10').set({ recurrente: 50000, kenwood: 10000, hytera: 40000, ventas: 20000, otros: 5000,
  ajustes: 100, total_ingresos: 75100, act_brutas: 30, bajas: 20, total_subs: 1000, concilia: true, estado: 'publicado' });
await db.doc(`kpi_reports/${MES}`).set({ act_brutas: 25, bajas: 15, total_subs: 1010, estado: 'borrador',
  comentarios: { suscriptores: 'Comentario que no se debe perder' } });

function sinteticas() {
  let n = 0;
  const L = (o) => ({ k: `s:${++n}`, fecha: '01/11/2026', tipo: 'Factura', cant: 1, precio: 0, ...o });
  return [
    L({ num: '11202', cli: 'CLIENTE UNO S.A.', prod: 'Mensualidad - PNC360', desc: 'Mensualidad - PNC360', imp: 0 }),
    L({ num: '11202', cli: 'CLIENTE UNO S.A.', prod: 'Hytera:Alquileres:Alquiler - PNC-360', desc: 'Alquiler - PNC360', imp: 45 }),
    L({ num: '11202', cli: 'CLIENTE UNO S.A.', prod: 'Servicio de Mantenimiento', desc: 'Servicio de Mantenimiento', imp: 36.25 }),
    L({ num: '11190', cli: 'CLIENTE DOS S.A.', prod: 'Mensualidad - PNC360', desc: 'MENSUALIDAD JULIO 2026', imp: 0 }),
    L({ num: '11190', cli: 'CLIENTE DOS S.A.', prod: 'Hytera:Alquileres:Alquiler - PNC-360', desc: 'Alquiler - PNC360', imp: 360 }),
    L({ num: '11190', cli: 'CLIENTE DOS S.A.', prod: 'Servicio de Mantenimiento', desc: 'Servicio de Mantenimiento', imp: 160 }),
    L({ num: '11300', cli: 'CLIENTE TRES', prod: 'Kenwood:Alquileres:Alquiler - NX-420', desc: 'Alquiler NX-420', imp: 300 }),
    L({ num: '11301', cli: 'CLIENTE CUATRO', fecha: '12/11/2026', prod: 'Hytera:Piezas:X1', desc: 'Front cover', imp: 55 }),
    L({ num: '11301', cli: 'CLIENTE CUATRO', fecha: '12/11/2026', prod: 'PARTES VARIAS', desc: 'Clip', imp: 25.9 }),
    L({ num: '11302', cli: 'CLIENTE CINCO', fecha: '05/11/2026', prod: 'Hytera:Radios:HP786', desc: 'HP786', imp: 30000 }),
    L({ num: '1542', tipo: 'Nota de crédito', cli: 'CLIENTE CINCO', fecha: '20/11/2026', prod: 'Hytera:Radios:HP606', desc: 'Crédito por HP606', imp: -20000 }),
    L({ num: '11303', cli: 'CLIENTE SEIS', fecha: '07/11/2026', prod: 'Hytera:Alquileres:Alquiler - PNC-360', desc: 'Prorrateo por 10 días', imp: 30 }),
  ];
}
const lineas = process.env.LINEAS ? JSON.parse(fs.readFileSync(process.env.LINEAS, 'utf8')) : sinteticas();
const refMes = db.doc(`kpi_ingresos/${MES}`);
for (let i = 0; i * 300 < lineas.length; i++) {
  await refMes.collection('lineas').doc(String(i).padStart(3, '0')).set({ i, lineas: lineas.slice(i * 300, (i + 1) * 300) });
}
const totalQbo = r2(lineas.reduce((a, l) => a + l.imp, 0));
await refMes.set({ mes: MES, fuente: 'qbo', leido_at: admin.firestore.FieldValue.serverTimestamp(), leido_por: 'alberto',
  lectura: { renglones: lineas.length, facturas: new Set(lineas.map(l => l.num)).size, notas: 1, total: totalQbo, trozos: Math.ceil(lineas.length / 300) } });
const reglas = IC.clasificar(lineas, MES);
const porRevisar = lineas.filter(l => reglas.tab[l.k] === 'Por revisar');
console.log(`Sembrado: ${lineas.length} renglones, ${porRevisar.length} por revisar, total B/. ${totalQbo}`);

// ── A · clasificar y revisar ───────────────────────────────────────────────
const s = await abrir({ email: GENTE.alberto.email, carpeta: 'kpi-ingresos', viewport: { width: 1440, height: 900 } });
try {
  await s.ir(`/admin/kpi-ingresos.html?mes=${MES}`, { esperar: 2000 });
  const a = await s.page.evaluate(() => ({ visible: [...document.querySelectorAll('section[id^="p-"]')].filter(x => !x.hidden).map(x => x.id),
    titulo: document.getElementById('clasTitulo').textContent, barras: document.querySelectorAll('.ki-bar').length }));
  ok(a.visible.length === 1 && a.visible[0] === 'p-clasificar', `A abre en Clasificar (${a.visible})`);
  ok(porRevisar.length ? a.titulo.startsWith(`${porRevisar.length} renglones`) : a.titulo === 'Todo clasificado', `A título: ${a.titulo}`);
  ok(a.barras > 3, `A barras por pestaña (${a.barras})`);
  await s.captura('01-clasificar');

  await s.page.click('#btnARevisar'); await s.quieto(600);
  let vueltas = 0;
  while (vueltas++ < 20) {
    const sel = await s.page.$('#tbodyLineas select');
    if (!sel) break;
    await s.page.evaluate(() => { document.getElementById('motivo').value = 'Plantilla vieja: es mensualidad del mes'; });
    await s.page.select('#tbodyLineas select', 'Recurrente');
    await s.quieto(700);
  }
  await espera(800);
  let d = (await refMes.get()).data();
  const facPend = new Set(porRevisar.map(l => l.num));
  ok(Object.keys(d.overrides || {}).length === porRevisar.length, `A se cambiaron las ${porRevisar.length} líneas por revisar (${Object.keys(d.overrides || {}).length})`);
  ok((d.bitacora || []).length === facPend.size && d.bitacora.every(e => e.motivo.startsWith('Plantilla vieja') && e.por === GENTE.alberto.email),
    `A bitácora: una entrada por factura, con motivo y autor (${(d.bitacora || []).length})`);
  const vacio = await s.page.evaluate(() => document.getElementById('tbodyLineas').textContent.includes('No queda nada por revisar'));
  ok(vacio, 'A la vista "Por revisar" queda vacía');

  // Deshacer: un renglón de Ventas a Taller, solo ese renglón, y de vuelta.
  await s.page.click('#porFactura');
  await s.page.click('[data-filtro="Ventas"]'); await s.quieto(500);
  const kV = await s.page.$eval('#tbodyLineas select', (x) => x.dataset.k);
  await s.page.select('#tbodyLineas select', 'Taller'); await s.quieto(600); await espera(500);
  d = (await refMes.get()).data();
  ok(d.overrides[kV] === 'Taller', 'A cambio de un solo renglón guardado');
  await s.page.click('#btnDeshacer'); await s.quieto(600); await espera(500);
  d = (await refMes.get()).data();
  ok(!(kV in d.overrides) && d.bitacora.length === facPend.size, 'A Deshacer revierte el renglón y la bitácora');
  await s.page.click('#porFactura');
  await s.page.click('[data-filtro="Editados"]'); await s.quieto(500);
  await s.captura('02-revisar');

  // ── B · ajustes ─────────────────────────────────────────────────────────
  await s.page.click('#btnAAjustes'); await s.quieto(600);
  const GOB = [['Ministerio de Prueba', 'sistema', '900'], ['Entidad Pública A', 'poc', '1680'], ['Entidad Pública B', 'poc', '362.50'], ['Entidad Pública C', 'poc', '620']];
  for (const [i, [c, seg, m]] of GOB.entries()) {
    await s.page.click('#btnAgregarGob'); await s.quieto(300);
    await s.page.type(`#gc${i}`, c);
    await s.page.select(`#gs${i}`, seg); await s.quieto(200);
    await s.page.click(`#gm${i}`, { clickCount: 3 }); await s.page.type(`#gm${i}`, m);
  }
  const ncGrande = IC.informe(lineas, reglas.tab, { anuladas: reglas.anuladas }).ncs.find(o => o.monto >= 5000);
  if (ncGrande) await s.page.type(`[data-nota="${ncGrande.num}"]`, 'Crédito por la entrega de radios viejos como parte de pago.');
  await espera(1200);
  d = (await refMes.get()).data();
  ok(d.gob?.length === 4 && r2(d.gob.reduce((a2, g) => a2 + g.monto, 0)) === 3562.5 && d.gob[0].seg === 'sistema', `B gobierno no facturado guardado (${JSON.stringify(d.gob?.map(g => g.monto))})`);
  ok(!ncGrande || (d.notas || {})[ncGrande.num]?.startsWith('Crédito'), 'B nota de la NC grande guardada');

  const modelo = await s.page.$eval('#tbodyModelos select', (x) => ({ m: x.dataset.modelo, v: x.value }));
  const otro = modelo.v === 'poc' ? 'sistema' : 'poc';
  await s.page.select(`[data-modelo="${modelo.m}"]`, otro); await s.quieto(600); await espera(400);
  let cfg = (await db.doc('kpi_ingresos/config').get()).data();
  ok(cfg?.segmentos?.[modelo.m] === otro, `B segmento de ${modelo.m} cambiado en config`);
  await s.page.select(`[data-modelo="${modelo.m}"]`, modelo.v); await s.quieto(600); await espera(400);
  cfg = (await db.doc('kpi_ingresos/config').get()).data();
  ok(!(modelo.m in (cfg?.segmentos || {})), `B de vuelta a la regla: ${modelo.m} sale de config`);
  await s.captura('03-ajustes', { full: true });

  // ── C · informe y cierre ────────────────────────────────────────────────
  d = (await refMes.get()).data();
  const tabs = { ...reglas.tab, ...d.overrides };
  const esperado = IC.informe(lineas, tabs, { gob: d.gob, anuladas: reglas.anuladas });
  await s.page.click('#btnAInforme'); await s.quieto(800);
  const titulo = await s.page.$eval('#infTitulo', (x) => x.textContent);
  const fmt = (n) => n.toLocaleString('es-PA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  ok(titulo.includes(fmt(esperado.total_ingresos)), `C total del informe ${fmt(esperado.total_ingresos)} (${titulo})`);
  const puente = await s.page.$$eval('#tbodyPuente tr', (tr) => tr.map((x) => x.textContent.trim()));
  ok(puente[puente.length - 1].includes(fmt(esperado.total_ingresos)), 'C el puente desde QuickBooks llega al total');
  const sinXxx = r2(esperado.total_qbo - (esperado.porTab['Facturas XXX'] || 0));
  await s.page.type('#contab', String(sinXxx)); await s.quieto(500);
  const checks = await s.page.$$eval('#checksInforme li', (li) => li.map((x) => x.textContent.trim()));
  ok(checks.some((t) => t.includes('Cuadra con contabilidad')), `C cuadre con contabilidad (${checks.join(' | ')})`);
  await s.captura('04-informe', { full: true });

  await s.page.click('#btnCerrar'); await espera(400);
  await s.page.click('[data-action="confirm"]'); await espera(2500); await s.quieto(800);
  const kr = (await db.doc(`kpi_reports/${MES}`).get()).data();
  ok(kr.total_ingresos === esperado.total_ingresos && kr.poc === esperado.poc && kr.sistema === esperado.sistema && kr.otros === esperado.otros,
    `C kpi_reports: total ${kr.total_ingresos}, POC ${kr.poc}, Sistema ${kr.sistema}, otros ${kr.otros}`);
  ok(kr.ingresos_fuente === 'clasificador' && kr.ingresos_desglose?.contratos === esperado.contratos, 'C desglose y fuente del clasificador');
  ok(kr.total_subs === 1010 && kr.comentarios?.suscriptores === 'Comentario que no se debe perder' && kr.estado === 'borrador',
    'C suscriptores, comentarios y estado se conservan');
  ok(!ncGrande || kr.ingresos_desglose.notas?.[0]?.num === ncGrande.num, 'C la nota de la NC viaja al reporte');
  d = (await refMes.get()).data();
  ok(d.cerrado === true && d.resultado?.total_ingresos === esperado.total_ingresos && d.contab === sinXxx, `C el mes queda cerrado con su resultado y el cuadre (${d.cerrado}, ${d.resultado?.total_ingresos}, ${d.contab} vs ${sinXxx})`);
  const bloqueo = await s.page.evaluate(() => ({ cerrar: document.getElementById('btnCerrar').hidden, reabrir: !document.getElementById('btnReabrir').hidden,
    banner: !document.getElementById('bannerCerrado').hidden, contab: document.getElementById('contab').disabled }));
  ok(bloqueo.cerrar && bloqueo.reabrir && bloqueo.banner && bloqueo.contab, 'C cerrado: sin Cerrar, con Reabrir, aviso y campos bloqueados');
  await s.page.click('[data-paso="revisar"]'); await s.quieto(500);
  await s.page.click('[data-filtro="Todos"]'); await s.quieto(500);
  ok(await s.page.$eval('#tbodyLineas select', (x) => x.disabled), 'C cerrado: no se puede reclasificar');
  await s.page.click('[data-paso="informe"]'); await s.quieto(500);
  await s.captura('05-cerrado');

  // ── D · PDF de la junta ─────────────────────────────────────────────────
  await s.ir(`/admin/kpi-reporte-print.html?mes=${MES}`, { esperar: 2500 });
  const pdf = await s.page.evaluate(() => document.body.innerText);
  ok(/POC B\/\. [\d,]+ \(\d+ %\), Sistema y otros/.test(pdf), 'D el informe a la junta parte el recurrente en POC y Sistema y otros');
  ok(!ncGrande || pdf.includes('Crédito por la entrega de radios viejos'), 'D la nota escrita para la NC sale en el informe');
  ok(/Contratos y prorrateos/.test(pdf) && /Mano de obra y piezas/.test(pdf), 'D el desglose de otros ingresos sale en el informe');
  ok(pdf.includes('Comentario que no se debe perder'), 'D el comentario de gerencia sale tal cual');
  await s.captura('06-reporte', { full: true });
  ok(s.errores.filter(e => !/favicon|DevTools/.test(e)).length === 0, 'D sin errores: ' + s.errores.slice(0, 3).join(' | '));

  // Reabrir
  await s.ir(`/admin/kpi-ingresos.html?mes=${MES}#informe`, { esperar: 2000 });
  await s.page.click('#btnReabrir'); await espera(400);
  await s.page.click('[data-action="confirm"]'); await espera(2000); await s.quieto(600);
  d = (await refMes.get()).data();
  ok(d.cerrado === false && d.bitacora[d.bitacora.length - 1].a === 'reabierto', 'C reabrir deja el mes editable y lo anota en la bitácora');
  ok(s.errores.filter(e => !/favicon|DevTools/.test(e)).length === 0, 'A–C sin errores de consola: ' + s.errores.slice(0, 3).join(' | '));
} finally { await s.cerrar(); }

// ── E · teléfono y permisos ────────────────────────────────────────────────
{
  const t = await abrir({ email: GENTE.alberto.email, viewport: 'telefono', carpeta: 'kpi-ingresos' });
  try {
    for (const p of ['clasificar', 'revisar', 'ajustes', 'informe']) {
      await t.ir(`/admin/kpi-ingresos.html?mes=${MES}#${p}`, { esperar: 1500 });
      const desb = await t.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      ok(desb <= 2, `E teléfono ${p}: sin barra horizontal (${desb} px)`);
    }
    await t.captura('07-telefono-informe', { full: true });
  } finally { await t.cerrar(); }
  const c = await abrir({ email: GENTE.cheila.email, carpeta: 'kpi-ingresos' });
  try {
    await c.ir(`/admin/kpi-ingresos.html?mes=${MES}`, { esperar: 2500 });
    await espera(1500);
    const url = await c.page.evaluate(() => location.pathname);
    ok(!url.includes('kpi-ingresos'), `E contabilidad no entra (terminó en ${url})`);
  } finally { await c.cerrar(); }
}

console.log(fallos ? `\n${fallos} FALLAS` : '\nTodo bien');
process.exit(fallos ? 1 : 0);

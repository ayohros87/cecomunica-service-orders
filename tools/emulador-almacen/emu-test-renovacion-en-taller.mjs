// Los radios EN TALLER de un contrato entran al paso de seriales de la
// renovación, en "Continúa" (2026-12-09, decisión de Alberto; caso del
// 2026-11-25: una cuenta con sus 21 radios en taller se renovó "sin equipos").
// Con el wizard real de PANDEPORTES (8 radios en 2 contratos):
//   1. tres radios pasan a en_taller → salen en la lista con "· en taller",
//      en Continúa, sin "El cliente no lo tiene" y sin contar como pendientes;
//   2. "Ninguno lo tiene" no los toca; el plan que se guardaría los lleva
//      como 'continua' del contrato de origen;
//   3. la cuenta ENTERA en taller ya no sale vacía ni ofrece la casilla
//      "Confirmo que el cliente no tiene equipos";
//   4. agregarlos a mano dice "ya está en la lista" — y ahora es verdad.
// Lo que hace el servidor con ese plan: functions/test-emulator/renovacion-en-taller.js.
// Necesita el emulador sembrado con producción y `npm run build`:
//   node tools/emulador-almacen/emu-test-renovacion-en-taller.mjs
import { createRequire } from 'node:module';
import { abrir, USUARIOS, FS_HOST } from './emu-lib.mjs';
const require = createRequire(new URL('../../functions/', import.meta.url));
process.env.FIRESTORE_EMULATOR_HOST = FS_HOST;
const admin = require('firebase-admin');
admin.initializeApp({ projectId: 'cecomunica-service-orders' });
const db = admin.firestore();
const espera = (ms) => new Promise(r => setTimeout(r, ms));
const ID = '47bDLhpcjKQVd4oK8KKI';
let fallos = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FALLA ') + m); if (!c) fallos++; };

// Las fichas del cliente, como están; al final vuelven a su estado.
const fichas = (await db.collection('equipos_pool').where('asignacion.cliente_id', '==', ID).get()).docs
  .map(d => ({ id: d.id, estado: d.data().estado, contrato: d.data().asignacion?.contrato_doc_id || null }))
  .filter(f => ['en_cliente', 'asignado_contrato'].includes(f.estado) && f.contrato);
const poner = (ids, estado) => Promise.all(ids.map(id => db.doc(`equipos_pool/${id}`).update({ estado })));
const restaurar = () => Promise.all(fichas.map(f => db.doc(`equipos_pool/${f.id}`).update({ estado: f.estado })));
const TALLER = fichas.slice(0, 3).map(f => f.id);
console.log(`cuenta con ${fichas.length} radios en contrato; a taller: ${TALLER.join(', ')}`);
ok(fichas.length >= 4, 'la cuenta de prueba tiene radios suficientes');

const s = await abrir({ email: USUARIOS.gerencia, carpeta: 'renovacion-en-taller' });
try {
  // ── 1. Tres radios en taller ────────────────────────────────────────────
  await poner(TALLER, 'en_taller');
  await s.ir(`/clientes/centro.html?id=${ID}`, { esperar: 4000 });
  await espera(2000);
  await s.page.evaluate(() => Centro.wizContrato({ renovarCuenta: true }));
  await espera(3000);
  const r1 = await s.page.evaluate((taller) => {
    const filas = taller.map(id => {
      const sel = document.querySelector(`select[data-wcp="${id}"]`);
      const tr = sel?.closest('tr');
      return { id, hay: !!sel, valor: sel?.value, opciones: sel ? [...sel.options].map(o => o.value) : [],
        marca: !!tr?.querySelector('[data-wcp-taller]'), borde: sel?.style.borderColor || '' };
    });
    const otros = [...document.querySelectorAll('select[data-wcp]')].filter(x => !taller.includes(x.dataset.wcp));
    return { filas, total: document.querySelectorAll('select[data-wcp]').length, otrosVacios: otros.filter(x => !x.value).length,
      otrosConNoTiene: otros.every(x => [...x.options].some(o => o.value === 'no_tiene')),
      sinDestino: Centro._wcConciliar().sinDestino, casilla: !!document.getElementById('wcSinSeriales') };
  }, TALLER);
  console.log(JSON.stringify(r1));
  ok(r1.filas.every(f => f.hay && f.marca), 'los tres radios en taller salen en la lista y dicen "· en taller"');
  ok(r1.filas.every(f => f.valor === 'continua' && !f.borde), 'vienen en "Continúa", sin el borde de pendiente');
  ok(r1.filas.every(f => !f.opciones.includes('no_tiene') && !f.opciones.includes('') && f.opciones.includes('reemplaza') && f.opciones.includes('devuelve')),
    'sus opciones: Continúa, Se reemplaza, Se devuelve (sin "El cliente no lo tiene")');
  ok(r1.sinDestino === r1.otrosVacios && r1.otrosConNoTiene, `los demás siguen pidiendo destino (${r1.sinDestino} pendientes) con sus cuatro opciones`);
  await s.page.evaluate((id) => { Centro._ss.wcp.abiertos[document.querySelector(`select[data-wcp="${id}"]`).closest('tr').dataset.ssg] = true; Centro._ssAplicar('wcp');
    document.querySelector(`select[data-wcp="${id}"]`).scrollIntoView({ block: 'center' }); }, TALLER[0]);
  await espera(400);
  await s.captura('01-tres-en-taller');

  // ── 2. "Ninguno lo tiene" y el plan ─────────────────────────────────────
  const r2 = await s.page.evaluate((taller) => {
    Centro._wcMarcarTodos('no_tiene');
    const trasNinguno = taller.map(id => document.querySelector(`select[data-wcp="${id}"]`).value);
    Centro._wcMarcarTodos('continua');
    const plan = Centro._wcLeerPlan(Centro._wcOrigenIds());
    const us = (plan?.unidades || []).filter(u => taller.includes(u.pool_id));
    return { trasNinguno, enPlan: us.map(u => `${u.destino}/${u.fuente}`), total: (plan?.unidades || []).length, sinDestino: Centro._wcConciliar().sinDestino };
  }, TALLER);
  console.log(JSON.stringify(r2));
  ok(r2.trasNinguno.every(v => v === 'continua'), '"Ninguno lo tiene" no toca a los que están en taller');
  ok(r2.enPlan.length === 3 && r2.enPlan.every(x => x === 'continua/origen') && r2.sinDestino === 0, `el plan los lleva como continúa del contrato de origen (${r2.total} unidades en total)`);

  // ── 3. La cuenta entera en taller ───────────────────────────────────────
  await poner(fichas.map(f => f.id), 'en_taller');
  await s.ir(`/clientes/centro.html?id=${ID}`, { esperar: 4000 });
  await espera(2000);
  await s.page.evaluate(() => Centro.wizContrato({ renovarCuenta: true }));
  await espera(3000);
  const r3 = await s.page.evaluate(() => ({
    filas: document.querySelectorAll('select[data-wcp]').length,
    marcas: document.querySelectorAll('[data-wcp-taller]').length,
    casilla: !!document.getElementById('wcSinSeriales'),
    vacio: /no le atribuye ningún serial/.test(document.getElementById('wcPlan')?.innerText || ''),
    sinDestino: Centro._wcConciliar().sinDestino,
    plan: (Centro._wcLeerPlan(Centro._wcOrigenIds())?.unidades || []).length,
  }));
  console.log(JSON.stringify(r3));
  ok(r3.marcas === fichas.length && !r3.vacio && !r3.casilla, `con los ${fichas.length} en taller la lista NO sale vacía ni ofrece "Confirmo que el cliente no tiene equipos"`);
  ok(r3.filas > 0 && r3.sinDestino === 0 && r3.plan === r3.filas, `los ${r3.filas} que entran en la renovación ya van en el plan, sin nada pendiente`);
  await s.captura('02-cuenta-entera-en-taller');

  // ── 4. Agregarlo a mano ─────────────────────────────────────────────────
  const r4 = await s.page.evaluate(async (id) => {
    window.__toasts.length = 0;
    document.getElementById('wcSerialNuevo').value = id;
    await Centro._wcAgregarSerial();
    return { toasts: window.__toasts.map(t => t.msg), agregados: Centro._wcPlanState.agregados.length, enLista: !!document.querySelector(`select[data-wcp="${id}"]`) || [...document.querySelectorAll('[data-wcp-taller]')].length > 0 };
  }, TALLER[0]);
  ok(r4.toasts.some(t => /ya está en la lista/.test(t)) && r4.agregados === 0 && r4.enLista, 'agregar a mano uno en taller: "ya está en la lista", y sí está');

  const errs = s.errores.filter(e => !/favicon|Uso|uso_diario|aggregates|identitytoolkit|PRODUCCIÓN|Failed to load resource/.test(e));
  ok(errs.length === 0, 'sin errores de consola' + (errs.length ? ': ' + errs.slice(0, 4).join(' | ') : ''));
} finally {
  await restaurar();
  await s.cerrar();
}
console.log(fallos ? `${fallos} FALLAS` : 'TODO OK');
process.exit(fallos ? 1 : 0);

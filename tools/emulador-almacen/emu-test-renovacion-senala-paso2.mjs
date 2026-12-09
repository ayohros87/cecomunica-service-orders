// El guardado de una renovación frenado por el paso 2 lleva al control que
// falta (2026-12-09, del registro de envíos frenados: Zuleika 6 veces "Faltan
// N serial(es) por decidir", Andrea 6 veces "Declara los seriales de la
// cuenta"). Con el wizard real de PANDEPORTES:
//   1. un serial sin destino dentro de un grupo CERRADO y con el buscador
//      puesto → "Guardar contrato" abre su grupo, limpia el buscador, lo deja
//      a la vista con el borde rojo y el foco;
//   2. cuenta sin radios → el aviso nombra la casilla y la señala;
//   3. radios que siguen en otro contrato (no hay casilla) → el aviso manda a
//      "Incluirlo en la renovación" o a agregar el serial.
// Necesita el emulador sembrado con producción y `npm run build`:
//   node tools/emulador-almacen/emu-test-renovacion-senala-paso2.mjs
import { abrir, USUARIOS } from './emu-lib.mjs';
const espera = (ms) => new Promise(r => setTimeout(r, ms));
const ID = '47bDLhpcjKQVd4oK8KKI';
let fallos = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FALLA ') + m); if (!c) fallos++; };
const s = await abrir({ email: USUARIOS.gerencia, carpeta: 'renovacion-paso2' });
await s.ir(`/clientes/centro.html?id=${ID}`, { esperar: 4000 });
await espera(2000);
await s.page.evaluate(() => Centro.wizContrato({ renovarCuenta: true }));
await espera(3000);

// ── 1. Un serial sin destino, escondido ───────────────────────────────────
const prep = await s.page.evaluate(() => {
  Centro._wcMarcarTodos('continua');
  const sels = [...document.querySelectorAll('select[data-wcp]')];
  const victima = sels[sels.length - 1];
  victima.value = ''; Centro._wcDestinoChange(victima);
  const st = Centro._ss.wcp;
  Object.keys(st.abiertos).forEach(k => { st.abiertos[k] = false; });
  Centro._ssFiltrar('wcp', 'zzzz-nada');
  const tr = victima.closest('tr');
  return { total: sels.length, serial: tr.querySelector('td')?.textContent.trim(), oculto: tr.hidden, grupo: tr.dataset.ssg,
    sinDestino: Centro._wcConciliar().sinDestino };
});
console.log(JSON.stringify(prep));
ok(prep.total > 1 && prep.sinDestino === 1 && prep.oculto, `${prep.total} radios; el ${prep.serial} queda sin destino y NO se ve (grupo cerrado + buscador)`);
// "Guardar contrato" sale gris hasta validar al representante: se marca.
// Y lo que el guardado revisa ANTES del paso 2 (precio por línea) se llena.
await s.page.evaluate(() => {
  const c = document.getElementById('wcRepValidado'); if (c && !c.checked) c.click();
  document.querySelectorAll('input[data-wcm-precio]').forEach(i => { if (!(Number(i.value) > 0)) { i.value = '30'; i.dispatchEvent(new Event('input', { bubbles: true })); } });
  document.querySelectorAll('select[data-wcm-modalidad]:not([disabled])').forEach(m => { if (!m.value) { m.value = 'alquiler'; m.dispatchEvent(new Event('change', { bubbles: true })); } });
});
await s.page.evaluate(() => { window.__toasts.length = 0; document.getElementById('wcGuardar').click(); });
await espera(1200);
const r1 = await s.page.evaluate(() => {
  const sel = [...document.querySelectorAll('select[data-wcp]')].find(x => !x.value);
  const tr = sel.closest('tr');
  const rc = sel.getBoundingClientRect();
  // A la vista DE VERDAD: lo que hay en el centro y en las dos puntas del
  // selector es el selector (no el aviso fijo ni el pie del modal encima).
  const enPunto = (y) => { const e = document.elementFromPoint(rc.left + rc.width / 2, y); return !!e && (e === sel || sel.contains(e)); };
  const aviso = document.querySelector('.intento-aviso');
  return { oculto: tr.hidden, invalido: sel.getAttribute('aria-invalid'), foco: document.activeElement === sel,
    borde: sel.style.borderColor, alto: Math.round(rc.height), dentro: enPunto(rc.top + 3) && enPunto(rc.top + rc.height / 2) && enPunto(rc.bottom - 3),
    avisoFijo: !!aviso,
    buscador: document.querySelector('[data-ss="wcp"] [data-ssq]')?.value, abierto: Centro._ss.wcp.abiertos[tr.dataset.ssg],
    toasts: (window.__toasts || []).map(t => t.msg) };
});
console.log(JSON.stringify(r1));
ok(r1.toasts.some(t => /Faltan 1 serial\(es\) por decidir/.test(t) && /te llevé al primero/.test(t)), 'el aviso dice que falta 1 y que te llevó a él: ' + (r1.toasts[0] || '(otro aviso frenó antes)'));
ok(!r1.oculto && r1.abierto === true && r1.buscador === '', 'su grupo quedó abierto y el buscador limpio');
ok(r1.alto > 0 && r1.dentro && r1.avisoFijo, 'el selector está a la vista entero, con el aviso fijo ya puesto encima de los botones');
ok(r1.invalido === 'true' && r1.foco && /bad|210|D24545/i.test(r1.borde), `borde rojo y foco en él (${r1.borde})`);
await s.captura('01-sin-destino-senalado');
const r1b = await s.page.evaluate(() => {
  const sel = [...document.querySelectorAll('select[data-wcp]')].find(x => !x.value);
  sel.value = 'continua'; sel.dispatchEvent(new Event('change', { bubbles: true }));
  return { invalido: sel.getAttribute('aria-invalid'), borde: sel.style.borderColor, sinDestino: Centro._wcConciliar().sinDestino };
});
ok(r1b.invalido === null && !r1b.borde && r1b.sinDestino === 0, 'al elegir el destino se quita la marca');

// ── 2. Cuenta sin radios: la casilla ──────────────────────────────────────
const equipos = await s.page.evaluate(() => { const e = Centro.equipos; window.__eq = e; Centro.equipos = []; Centro._wcPlanState.agregados = []; Centro._wcSyncPlan(); return e.length; });
await espera(400);
const r2 = await s.page.evaluate(() => {
  const msg = Centro._wcSenalarDeclarar();
  const chk = document.getElementById('wcSinSeriales');
  const lab = chk?.closest('label');
  return { msg, hayCasilla: !!chk, marcada: lab?.getAttribute('aria-invalid'), foco: document.activeElement === chk, sombra: lab?.style.boxShadow };
});
console.log(JSON.stringify(r2));
ok(r2.hayCasilla && /marca “Confirmo que el cliente no tiene equipos con serial que declarar”/.test(r2.msg), 'sin radios: el aviso nombra la casilla con su texto');
ok(r2.marcada === 'true' && r2.foco && !!r2.sombra, 'la casilla queda señalada y con el foco');
await s.captura('02-casilla-senalada');
const r2b = await s.page.evaluate(() => { const chk = document.getElementById('wcSinSeriales'); chk.click(); return chk.closest('label').getAttribute('aria-invalid'); });
ok(r2b === null, 'al marcarla se quita la señal');

// ── 3. Radios que siguen en otro contrato: no hay casilla ─────────────────
const r3 = await s.page.evaluate(() => {
  Centro.equipos = window.__eq;
  document.querySelectorAll('input[data-wco]').forEach(c => { if (c.checked) { c.checked = false; c.dispatchEvent(new Event('change', { bubbles: true })); } });
  Centro._wcPlanState.sinSeriales = false;
  Centro._wcSyncPlan();
  const conDestino = document.querySelectorAll('select[data-wcp]').length;
  const fuera = [...document.querySelectorAll('#wcPlan td')].filter(td => /no entra en esta renovación/.test(td.textContent)).length;
  const msg = Centro._wcSenalarDeclarar();
  const inp = document.getElementById('wcSerialNuevo');
  return { conDestino, fuera, hayCasilla: !!document.getElementById('wcSinSeriales'), msg, marcado: inp?.getAttribute('aria-invalid'), foco: document.activeElement === inp };
});
console.log(JSON.stringify(r3));
if (r3.fuera > 0 && !r3.hayCasilla) {
  ok(!/Confirmo|confirma/.test(r3.msg) && /Incluirlo en la renovación/.test(r3.msg), `${r3.fuera} radios fuera de la renovación y sin casilla: el aviso manda a incluirlos o agregar el serial`);
  ok(r3.marcado === 'true' && r3.foco, 'señala el campo "Serial que el cliente tiene y no aparece"');
} else {
  console.log('  (esta cuenta no deja el caso 3 montado: ' + JSON.stringify({ fuera: r3.fuera, casilla: r3.hayCasilla, conDestino: r3.conDestino }) + ')');
}
await s.captura('03-fuera-de-la-renovacion');
const errs = s.errores.filter(e => !/favicon|Uso|uso_diario|aggregates|identitytoolkit|PRODUCCIÓN|Failed to load resource/.test(e));
ok(errs.length === 0, 'sin errores de consola' + (errs.length ? ': ' + errs.slice(0, 4).join(' | ') : ''));
console.log(`(la cuenta tenía ${equipos} radios)`);
console.log(fallos ? `${fallos} FALLAS` : 'TODO OK');
await s.cerrar();
process.exit(fallos ? 1 : 0);

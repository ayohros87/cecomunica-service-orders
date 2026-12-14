// Design system (2026-12-14): lo que la hoja base promete, medido en el app
// real del emulador.
//   A · los tokens que usan las plantillas JS existen en las dos hojas base
//       (`--border` no existía: 46 bordes no se dibujaban) y un borde con
//       `var(--border)` se pinta;
//   B · el texto secundario pasa 4.5:1: encabezados de tabla (--fg-3 sobre
//       --surface-sunken) y el azul usado como texto (--accent-text);
//   C · un tono de estado se pinta igual en todas las familias de chips y
//       en la .insignia nueva, con texto ≥ 4.5:1;
//   D · la página de referencia /sistema.html carga y todo su texto pasa.
// Necesita el emulador sembrado y `npm run build`:
//   node tools/emulador-almacen/emu-test-sistema.mjs
import { abrir, USUARIOS } from './emu-lib.mjs';
let fallos = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FALLA ') + m); if (!c) fallos++; };

// Corre dentro de la página: contraste WCAG entre el color de un elemento y
// el primer fondo opaco que tenga detrás.
const medirEnPagina = () => {
  const rgb = (s) => { const m = /rgba?\(([^)]+)\)/.exec(s); if (!m) return null; const p = m[1].split(/[,\s/]+/).map(Number); return { r: p[0], g: p[1], b: p[2], a: p[3] === undefined ? 1 : p[3] }; };
  const lum = ({ r, g, b }) => { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const fondo = (el) => { for (let e = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c && c.a > 0.95) return c; } return { r: 255, g: 255, b: 255 }; };
  window.__contraste = (el) => { const a = lum(rgb(getComputedStyle(el).color)), b = lum(fondo(el)); return Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100; };
  const raiz = getComputedStyle(document.documentElement);
  const tok = (n) => raiz.getPropertyValue(n).trim();
  const sonda = document.createElement('div');
  sonda.style.cssText = 'border:1px solid var(--border)';
  document.body.appendChild(sonda);
  const cs = getComputedStyle(sonda);
  const borde = cs.borderTopStyle + ' ' + cs.borderTopWidth;
  sonda.remove();
  const enlace = document.createElement('span');
  enlace.style.cssText = 'color:var(--accent-text);background:#fff';
  document.body.appendChild(enlace);
  const cEnlace = window.__contraste(enlace);
  enlace.remove();
  const ths = [...document.querySelectorAll('table thead th')].filter(th => th.offsetParent && th.textContent.trim());
  const cTh = ths.map(window.__contraste);
  return { border: tok('--border'), accentText: tok('--accent-text'), fg3: tok('--fg-3'), okDeep: tok('--ok-deep'), escala: ['--fs-micro', '--fs-caption', '--fs-dense', '--fs-body-s', '--fs-lead', '--fs-title', '--fs-page', '--radius-sm', '--radius-md', '--radius-lg', '--radius-pill', '--tono-aviso-bg'].filter(n => !tok(n)), borde, cEnlace, ths: ths.length, thMin: cTh.length ? Math.min(...cTh) : null };
};

const s = await abrir({ email: USUARIOS.admin, viewport: { width: 1440, height: 900 }, carpeta: 'sistema' });
try {
  for (const url of ['/index.html', '/ordenes/index.html', '/POC/index.html', '/cotizaciones/index.html', '/contratos/index.html', '/almacen/index.html']) {
    await s.ir(url, { esperar: 2000 });
    const r = await s.page.evaluate(medirEnPagina);
    ok(r.border && r.accentText && r.fg3 && r.okDeep, `A ${url}: --border, --accent-text, --fg-3 y --ok-deep definidos`);
    ok(r.escala.length === 0, `A ${url}: escala de letra, radios y tonos definidos` + (r.escala.length ? ' — faltan ' + r.escala.join(', ') : ''));
    ok(r.borde === 'solid 1px', `A ${url}: un borde con var(--border) se dibuja (${r.borde})`);
    ok(r.cEnlace >= 4.5, `B ${url}: azul de texto ${r.cEnlace}:1 sobre blanco`);
    if (r.ths) ok(r.thMin >= 4.5, `B ${url}: encabezados de tabla ≥ 4.5:1 (el peor de ${r.ths}: ${r.thMin})`);
  }
  // ── C · una sola paleta de estado ─────────────────────────────────────
  // Las familias viejas y la nueva .insignia pintan el mismo tono con los
  // mismos colores, y el texto pasa 4.5:1 sobre su fondo.
  const FAMILIAS = {
    aviso:  ['insignia|aviso', 'badge pendiente', 'badge warn', 'estado-pendiente', 'bj-chip bj-chip--aviso', 'cg-chip cg-chip--warn', 'chip-estado chip-cotizada', 'chip-prioridad media'],
    listo:  ['insignia|listo', 'badge completo', 'estado-activo', 'bj-chip bj-chip--listo', 'cg-chip cg-chip--ok', 'chip-estado chip-lista', 'chip-estado chip-aprobada', 'equipo-status-badge equipo-status-badge--ok'],
    alerta: ['insignia|alerta', 'badge danger', 'estado-anulado', 'bj-chip bj-chip--alerta', 'cg-chip cg-chip--bad', 'chip-estado chip-cancelada', 'chip-prioridad alta', 'equipo-status-badge equipo-status-badge--warn'],
    info:   ['insignia|info', 'badge info', 'badge recibido', 'bj-chip bj-chip--info', 'cg-chip cg-chip--info'],
  };
  for (const url of ['/ordenes/index.html', '/almacen/index.html', '/clientes/ficha.html', '/index.html']) {
    await s.ir(url, { esperar: 1500 });
    await s.page.evaluate(medirEnPagina); // deja window.__contraste en esta página
    const r = await s.page.evaluate((FAMILIAS) => {
      const out = {};
      for (const [tono, clases] of Object.entries(FAMILIAS)) {
        const vistos = [];
        for (const c of clases) {
          const [cls, t] = c.split('|');
          const el = document.createElement('span');
          el.className = cls; if (t) el.dataset.tono = t; el.textContent = 'Muestra';
          document.body.appendChild(el);
          const cs = getComputedStyle(el);
          // Sin fondo propio = la hoja de esa familia no carga en esta página.
          if (cs.backgroundColor !== 'rgba(0, 0, 0, 0)') vistos.push({ c, bg: cs.backgroundColor, fg: cs.color, k: window.__contraste(el) });
          el.remove();
        }
        out[tono] = vistos;
      }
      return out;
    }, FAMILIAS);
    for (const [tono, vistos] of Object.entries(r)) {
      if (vistos.length < 2) continue;
      const pares = new Set(vistos.map(v => v.bg + ' / ' + v.fg));
      const peor = Math.min(...vistos.map(v => v.k));
      ok(pares.size === 1, `C ${url}: «${tono}» se pinta igual en las ${vistos.length} familias cargadas` + (pares.size > 1 ? ' — ' + vistos.map(v => v.c + ' ' + v.bg + '/' + v.fg).join(' · ') : ''));
      ok(peor >= 4.5, `C ${url}: «${tono}» ≥ 4.5:1 (el peor: ${peor})`);
    }
  }
  // ── D · la página de referencia ───────────────────────────────────────
  await s.ir('/sistema.html', { esperar: 1200 });
  await s.page.evaluate(medirEnPagina);
  const d = await s.page.evaluate(() => {
    const de = document.documentElement;
    const sel = '.insignia, .badge, .chip-estado, .btn, th, td, .u-nota, .u-micro, .u-sec, .form-label, h1, h2, p, code, li';
    const malos = [...document.querySelectorAll(sel)].filter(el => el.offsetParent && el.textContent.trim() && !el.disabled)
      .map(el => ({ t: (el.className || el.tagName) + ' «' + el.textContent.trim().slice(0, 18) + '»', k: window.__contraste(el) })).filter(x => x.k < 4.5);
    return { desb: de.scrollWidth - de.clientWidth, insignias: document.querySelectorAll('.insignia').length, malos: malos.map(x => x.t + ' ' + x.k) };
  });
  ok(d.insignias >= 8 && d.desb <= 2, `D /sistema.html carga (${d.insignias} insignias) sin barra horizontal (${d.desb} px)`);
  ok(d.malos.length === 0, 'D /sistema.html: todo el texto ≥ 4.5:1' + (d.malos.length ? ' — ' + d.malos.slice(0, 6).join(' · ') : ''));
  // /sistema.html no lleva JS: el aviso de emu-lib de que ahí no corrió el
  // parche del emulador es lo esperado.
  const errores = s.errores.filter(e => !/sistema\.html/.test(e));
  ok(errores.length === 0, 'sin errores de consola ' + errores.slice(0, 2).join(' | '));
} finally { await s.cerrar(); }

console.log(fallos ? `\n${fallos} FALLO(S)` : '\nTODO OK');
process.exit(fallos ? 1 : 0);

// Design system (2026-12-14): lo que la hoja base promete, medido en el app
// real del emulador.
//   A · los tokens que usan las plantillas JS existen en las dos hojas base
//       (`--border` no existía: 46 bordes no se dibujaban) y un borde con
//       `var(--border)` se pinta;
//   B · el texto secundario pasa 4.5:1: encabezados de tabla (--fg-3 sobre
//       --surface-sunken) y el azul usado como texto (--accent-text).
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
  return { border: tok('--border'), accentText: tok('--accent-text'), fg3: tok('--fg-3'), okDeep: tok('--ok-deep'), borde, cEnlace, ths: ths.length, thMin: cTh.length ? Math.min(...cTh) : null };
};

const s = await abrir({ email: USUARIOS.admin, viewport: { width: 1440, height: 900 }, carpeta: 'sistema' });
try {
  for (const url of ['/index.html', '/ordenes/index.html', '/POC/index.html', '/cotizaciones/index.html', '/contratos/index.html', '/almacen/index.html']) {
    await s.ir(url, { esperar: 2000 });
    const r = await s.page.evaluate(medirEnPagina);
    ok(r.border && r.accentText && r.fg3 && r.okDeep, `A ${url}: --border, --accent-text, --fg-3 y --ok-deep definidos`);
    ok(r.borde === 'solid 1px', `A ${url}: un borde con var(--border) se dibuja (${r.borde})`);
    ok(r.cEnlace >= 4.5, `B ${url}: azul de texto ${r.cEnlace}:1 sobre blanco`);
    if (r.ths) ok(r.thMin >= 4.5, `B ${url}: encabezados de tabla ≥ 4.5:1 (el peor de ${r.ths}: ${r.thMin})`);
  }
  ok(s.errores.length === 0, 'sin errores de consola ' + s.errores.slice(0, 2).join(' | '));
} finally { await s.cerrar(); }

console.log(fallos ? `\n${fallos} FALLO(S)` : '\nTODO OK');
process.exit(fallos ? 1 : 0);

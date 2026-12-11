// "Cerrar sesión" funciona en las páginas que no definían cerrarSesion()
// (2026-12-10). La sonda error.clientes/centro.js destapó que en 32 páginas el
// botón del topbar era un ReferenceError: no cerraba nada. layout.js trae
// ahora una de reserva. Aquí, con el app real y un clic de verdad:
//   · en cuatro de las que estaban rotas → sin error y manda a login.html;
//   · en una que trae la suya (Órdenes) → sigue funcionando igual.
// Necesita el emulador sembrado y `npm run build`:
//   node tools/emulador-almacen/emu-test-cerrar-sesion.mjs
import { abrir, USUARIOS } from './emu-lib.mjs';
const espera = (ms) => new Promise(r => setTimeout(r, ms));
let fallos = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FALLA ') + m); if (!c) fallos++; };

const CASOS = [
  ['/clientes/centro.html', 'vendedor', 'Centro (estaba roto)'],
  ['/cotizaciones/index.html', 'vendedor', 'Cotizaciones (estaba roto)'],
  ['/almacen/index.html', 'inventario', 'Almacén (estaba roto)'],
  ['/pagos/index.html', 'gerencia', 'Pagos (estaba roto)'],
  ['/ordenes/index.html', 'recepcion', 'Órdenes (trae la suya)'],
];

for (const [url, rol, nombre] of CASOS) {
  const s = await abrir({ email: USUARIOS[rol], carpeta: 'cerrar-sesion' });
  try {
    await s.ir(url, { esperar: 3500 });
    // El parche de sesión del emulador vuelve a entrar solo si ve "sin usuario":
    // se marca como ya hecho para que el cierre sea de verdad.
    const antes = await s.page.evaluate(() => { window.__login = 1; window.__salio = 0;
      const a = firebase.auth(); const o = a.signOut.bind(a); a.signOut = () => { window.__salio++; return o(); };
      // Desde 2026-12-11 "Cerrar sesión" está en el pie del rail; el del topbar
      // solo se ve en móvil (.topbar-dup).
      const b = document.querySelector('.rail__salir');
      return { boton: !!b, fn: typeof window.cerrarSesion, uid: !!a.currentUser }; });
    ok(antes.boton && antes.uid, `${nombre}: hay sesión y botón "Cerrar sesión"`);
    const nErr = s.errores.length;
    // En el emulador, login.html vuelve a entrar sola (el parche de sesión) y
    // rebota al inicio del rol: se anota por dónde pasó, no dónde quedó.
    const paso = [];
    const ruta = (u) => new URL(u).pathname;
    const pasoPorLogin = () => paso.some(u => u.endsWith('/login.html'));
    s.page.on('framenavigated', fr => { if (fr === s.page.mainFrame()) paso.push(ruta(fr.url())); });
    await s.page.click('.rail__salir');
    for (let i = 0; i < 40 && !pasoPorLogin(); i++) await espera(200);
    await espera(300);
    const nuevos = s.errores.slice(nErr).filter(e => /cerrarSesion|ReferenceError|pageerror/.test(e));
    ok(nuevos.length === 0, `${nombre}: el clic no lanza error` + (nuevos.length ? ' — ' + nuevos[0] : ''));
    ok(pasoPorLogin(), `${nombre}: cierra la sesión y manda a login.html (${paso[0] || 'no navegó'})`);
  } finally { await s.cerrar(); }
}
console.log(fallos ? `${fallos} FALLAS` : 'TODO OK');
process.exit(fallos ? 1 : 0);

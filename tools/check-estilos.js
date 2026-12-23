#!/usr/bin/env node
/**
 * check-estilos.js — freno a los estilos escritos a mano.
 *
 * El look de la app sale de los tokens y clases de public/css/ (ceco-ui.css y
 * compañía). Lo que se escribe en línea —un `style="…"` dentro de una plantilla
 * JS, un color `#92400e` a mano— no hereda nada de eso: cuando la hoja base
 * mejora (contraste, tonos de estado, tamaños), esos sitios se quedan atrás.
 *
 * Este guard NO obliga a migrar nada. Solo impide empeorar: cuenta, en todo
 * public/, dos cosas
 *
 *   estilos  atributos style="…" (HTML y plantillas JS) y `.style.cssText`
 *   hex      colores hexadecimales escritos a mano (fuera de la definición de
 *            un token `--x: #…` y fuera del respaldo de un `var(--x, #…)`)
 *
 * y los compara con la base guardada en tools/estilos-base.json.
 *
 * Uso:
 *   node tools/check-estilos.js               sale 1 si el TOTAL de estilos o
 *                                             de hex supera la base
 *   node tools/check-estilos.js --informe     solo informa (siempre sale 0)
 *   node tools/check-estilos.js --actualizar  reescribe la base con lo actual
 *   node tools/check-estilos.js --raiz <dir>  mide otra copia del repo
 *
 * Sale 1 desde el 2026-12-23 sin pedirlo (antes hacía falta --estricto, que
 * se sigue aceptando): corrido a secas decía «OK» con el total arriba y el CI
 * pasó una semana en rojo. Si falla: usa una clase (utilidades `.t-nota`, `.fila`, `.estado`…
 * en ceco-ui.css) o un token (`var(--fg-3)`, `var(--warn-deep)`) en vez del
 * estilo en línea. Si de verdad hace falta (plantilla de correo, documento
 * para imprimir), corre --actualizar y sube la base en el mismo commit.
 * Cuando el total BAJA, corre --actualizar para que la base baje con él.
 */

'use strict';

const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const estricto = !args.includes('--informe');   // --estricto se acepta y sobra
const actualizar = args.includes('--actualizar');
const RAIZ = args.includes('--raiz')
  ? path.resolve(args[args.indexOf('--raiz') + 1])
  : path.resolve(__dirname, '..');
const PUBLIC = path.join(RAIZ, 'public');
const BASE = path.join(__dirname, 'estilos-base.json');

function caminar(dir, acc = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === 'node_modules' || ent.name === 'vendor') continue;
      caminar(p, acc);
    } else if (/\.(js|html|css)$/.test(ent.name)) {
      acc.push(p);
    }
  }
  return acc;
}

const RE_ESTILO = /\bstyle\s*=\s*\\?["'`]|\.style\.cssText\b/g;
// 6 u 8 dígitos: siempre es un color. 3 dígitos: solo si viene tras `:` o un
// espacio dentro de una declaración (evita contar selectores como '#add').
const RE_HEX_LARGO = /(?<![&\w])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6})\b/g;
const RE_HEX_CORTO = /[:\s,(]#[0-9a-fA-F]{3}(?=[;\s"'`),!}])/g;

function medir(archivo) {
  let s = fs.readFileSync(archivo, 'utf8');
  const estilos = /\.css$/.test(archivo) ? 0 : (s.match(RE_ESTILO) || []).length;
  // Fuera del conteo de hex: comentarios CSS, definiciones de token y respaldos.
  if (/\.css$/.test(archivo)) s = s.replace(/\/\*[\s\S]*?\*\//g, '');
  s = s.replace(/--[\w-]+\s*:\s*[^;}{]+/g, '').replace(/var\([^()]*\)/g, '');
  const hex = (s.match(RE_HEX_LARGO) || []).length + (s.match(RE_HEX_CORTO) || []).length;
  return { estilos, hex };
}

const actual = { total: { estilos: 0, hex: 0 }, archivos: {} };
for (const f of caminar(PUBLIC).sort()) {
  const m = medir(f);
  if (!m.estilos && !m.hex) continue;
  const rel = path.relative(RAIZ, f).replace(/\\/g, '/');
  actual.archivos[rel] = m;
  actual.total.estilos += m.estilos;
  actual.total.hex += m.hex;
}

if (actualizar) {
  fs.writeFileSync(BASE, JSON.stringify(actual, null, 1) + '\n');
  console.log(`Base actualizada: ${actual.total.estilos} estilos en línea, ${actual.total.hex} hex a mano.`);
  process.exit(0);
}

if (!fs.existsSync(BASE)) {
  console.log(`Sin base (${path.relative(RAIZ, BASE)}). Total actual: ${actual.total.estilos} estilos, ${actual.total.hex} hex. Corre --actualizar.`);
  process.exit(estricto ? 1 : 0);
}

const base = JSON.parse(fs.readFileSync(BASE, 'utf8'));
const subieron = [];
for (const [rel, m] of Object.entries(actual.archivos)) {
  const b = base.archivos[rel] || { estilos: 0, hex: 0 };
  const dE = m.estilos - b.estilos;
  const dH = m.hex - b.hex;
  if (dE > 0 || dH > 0) subieron.push({ rel, dE, dH });
}
subieron.sort((a, b) => (b.dE + b.dH) - (a.dE + a.dH));

const dTotE = actual.total.estilos - base.total.estilos;
const dTotH = actual.total.hex - base.total.hex;
const signo = (n) => (n > 0 ? `+${n}` : String(n));

console.log(`Estilos en línea: ${actual.total.estilos} (base ${base.total.estilos}, ${signo(dTotE)})`);
console.log(`Hex a mano:       ${actual.total.hex} (base ${base.total.hex}, ${signo(dTotH)})`);
if (subieron.length) {
  console.log('\nArchivos que subieron respecto a la base:');
  for (const x of subieron.slice(0, 25)) {
    console.log(`  ${x.rel}  estilos ${signo(x.dE)}  hex ${signo(x.dH)}`);
  }
  if (subieron.length > 25) console.log(`  … y ${subieron.length - 25} más`);
}

if (dTotE > 0 || dTotH > 0) {
  console.log('\nEl total subió. Usa una clase o un token en vez del estilo en línea');
  console.log('(ver la cabecera de este archivo), o corre --actualizar si está justificado.');
  if (estricto) process.exit(1);
} else if (dTotE < 0 || dTotH < 0) {
  console.log('\nEl total bajó: corre `node tools/check-estilos.js --actualizar` para bajar la base.');
}

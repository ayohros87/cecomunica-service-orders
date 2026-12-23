#!/usr/bin/env node
/**
 * check-tokens.js — las dos hojas base dicen lo mismo.
 *
 * La app tiene dos hojas base que nunca cargan juntas: ceco-ui.css (casi todas
 * las páginas) y ceco-command.css (la portada). Hojas como bandeja.css o
 * ceco-rail.css cargan con cualquiera de las dos, así que los tokens que usan
 * tienen que existir, con el mismo valor, en ambas.
 *
 * Un @import de un tokens.css común NO sirve aquí: el build versiona con ?v=
 * las hojas que enlaza el HTML, no las importadas, y con la caché de una hora
 * un usuario recibiría la hoja nueva con los tokens viejos.
 *
 * Qué comprueba (resolviendo las cadenas de var()):
 *   1. Los tokens COMPARTIDOS existen en las dos hojas y valen lo mismo.
 *   2. Las hojas que también carga la portada (bandeja, ceco-rail,
 *      search-palette) no usan, sin respaldo, tokens que ceco-command.css no
 *      define.
 *   3. Ningún token de respaldo `var(--x)` sin valor por defecto, usado en
 *      public/, queda sin definir en alguna hoja (así desaparecieron 46
 *      bordes con `var(--border)`). Solo avisa; no falla.
 *
 * Uso:  node tools/check-tokens.js              sale 1 si las hojas no coinciden
 *       node tools/check-tokens.js --informe    solo informa (siempre sale 0)
 * (--estricto se sigue aceptando; es lo que hace sin pedirlo.)
 */

'use strict';

const fs = require('fs');
const path = require('path');

const RAIZ = path.resolve(__dirname, '..');
const CSS = path.join(RAIZ, 'public', 'css');
const estricto = !process.argv.includes('--informe');

const COMPARTIDOS = [
  /^--tono-/, /^--(ok|warn|bad)(-deep|-solid|-solid-hover)?$/, /^--accent(-hover|-press|-text)?$/,
  /^--fg-[1-4]$/, /^--border$/,
  /^--fs-(micro|caption|dense|body-s|lead|title|page)$/, /^--radius-(xs|sm|md|lg|xl|pill)$/,
];

// Hojas que cargan con cualquiera de las dos bases (la portada solo trae
// ceco-command.css): todo var(--x) sin respaldo que usen debe existir allí.
const HOJAS_PORTADA = ['bandeja.css', 'ceco-rail.css', 'search-palette.css'];

function tokens(archivo) {
  const s = fs.readFileSync(path.join(CSS, archivo), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const mapa = {};
  // Solo los bloques :root (los tokens locales de un componente no cuentan).
  for (const b of s.matchAll(/:root\s*\{([^{}]*)\}/g)) {
    for (const m of b[1].matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g)) mapa[m[1]] = m[2].trim();
  }
  return mapa;
}

function resolver(mapa, nombre, pila = []) {
  let v = mapa[nombre];
  if (v === undefined) return undefined;
  if (pila.includes(nombre)) return v;
  return v.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]+))?\)/g, (todo, n, respaldo) => {
    const r = resolver(mapa, n, [...pila, nombre]);
    return r !== undefined ? r : (respaldo !== undefined ? respaldo.trim() : todo);
  }).replace(/\s+/g, '').toLowerCase();
}

const ui = tokens('ceco-ui.css');
const cmd = tokens('ceco-command.css');
const nombres = [...new Set([...Object.keys(ui), ...Object.keys(cmd)])]
  .filter((n) => COMPARTIDOS.some((re) => re.test(n))).sort();

const fallos = [];
for (const n of nombres) {
  const a = resolver(ui, n);
  const b = resolver(cmd, n);
  if (a === undefined) fallos.push(`${n}: falta en ceco-ui.css (ceco-command.css: ${b})`);
  else if (b === undefined) fallos.push(`${n}: falta en ceco-command.css (ceco-ui.css: ${a})`);
  else if (a !== b) fallos.push(`${n}: ceco-ui.css ${a} ≠ ceco-command.css ${b}`);
}

// 2 · hojas de la portada: var(--x) sin respaldo que ceco-command.css no define.
for (const hoja of HOJAS_PORTADA) {
  const s = fs.readFileSync(path.join(CSS, hoja), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const propios = new Set([...s.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
  const faltan = new Set();
  for (const m of s.matchAll(/var\(\s*(--[\w-]+)\s*\)/g)) {
    if (cmd[m[1]] === undefined && !propios.has(m[1])) faltan.add(m[1]);
  }
  if (faltan.size) fallos.push(`${hoja} usa sin respaldo tokens que ceco-command.css no define: ${[...faltan].sort().join(', ')}`);
}

// 3 · var(--x) sin respaldo, en JS, que ceco-ui.css no define.
const usados = new Set();
(function caminar(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) { if (ent.name !== 'vendor' && ent.name !== 'node_modules') caminar(p); continue; }
    if (!/\.js$/.test(ent.name)) continue;
    for (const m of fs.readFileSync(p, 'utf8').matchAll(/var\(\s*(--[\w-]+)\s*\)/g)) usados.add(m[1]);
  }
})(path.join(RAIZ, 'public', 'js'));
const sinDefinir = [...usados].filter((n) => ui[n] === undefined).sort();

console.log(`Tokens compartidos comprobados: ${nombres.length}`);
if (fallos.length) {
  console.log('\nNo coinciden entre las dos hojas base:');
  for (const f of fallos) console.log('  ' + f);
}
if (sinDefinir.length) {
  console.log('\nAviso · usados en JS sin respaldo y sin definir en ceco-ui.css:');
  console.log('  ' + sinDefinir.join(', '));
}
if (!fallos.length) console.log('Las dos hojas base coinciden.');
process.exit(estricto && fallos.length ? 1 : 0);

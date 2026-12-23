#!/usr/bin/env node
/**
 * verificar.js — lo que corre el CI, en un solo comando, antes de empujar.
 *
 *   npm run verificar            todo
 *   npm run verificar -- --rapido   sin el build ni las pruebas unitarias
 *
 * Corre TODOS los pasos aunque uno falle, y al final dice cuáles fallaron y
 * sale 1. Son los pasos de .github/workflows/ci.yml que se pueden correr sin
 * emulador; si se agrega un paso allá, se agrega aquí. Lo que NO cubre: la
 * comprobación de lucide en defer y las pruebas de reglas con el emulador de
 * Firestore (esas solo corren en el CI: míralo después de empujar con
 * `gh run list --branch main --limit 1`).
 *
 * Nació el 2026-12-23: los guardas se corrían a mano, sin su bandera o con la
 * salida tirada, y `main` pasó una semana en rojo sin que nadie lo viera.
 */

'use strict';

const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const RAIZ = path.resolve(__dirname, '..');
const FUNCIONES = path.join(RAIZ, 'functions');
const rapido = process.argv.includes('--rapido');
const NODE = process.execPath;

function archivosJs(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === 'node_modules') continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) archivosJs(p, acc);
    else if (ent.name.endsWith('.js')) acc.push(p);
  }
  return acc;
}

// node --check por archivo, como el CI, pero de a ocho a la vez.
// Ojo: con Node 20, `node --check` deja pasar un error de sintaxis en un
// archivo que usa `import` (lo toma por módulo y no lo revisa). Esos los
// atrapa la radiografía modular, que parsea todo public/js con acorn.
function sintaxis() {
  const dirs = ['public/js', 'functions/src', 'functions/test', 'functions/test-emulator'].map(d => path.join(RAIZ, d));
  const archivos = dirs.flatMap(d => archivosJs(d)).concat(path.join(FUNCIONES, 'index.js'));
  const rotos = [];
  let i = 0;
  const uno = () => new Promise((listo) => {
    const f = archivos[i++];
    if (!f) return listo();
    let err = '';
    const h = spawn(NODE, ['--check', f]);
    h.stderr.on('data', d => { err += d; });
    h.on('close', (codigo) => {
      if (codigo !== 0) rotos.push(`${path.relative(RAIZ, f)}\n${err.split('\n').slice(0, 4).join('\n')}`);
      uno().then(listo);
    });
  });
  return Promise.all(Array.from({ length: 8 }, uno))
    .then(() => ({ ok: !rotos.length, salida: rotos.join('\n') || `${archivos.length} archivos` }));
}

function correr(cmd, args, cwd = RAIZ) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', shell: cmd === 'npm', maxBuffer: 64 * 1024 * 1024 });
  return { ok: r.status === 0, salida: `${r.stdout || ''}${r.stderr || ''}` };
}

const pasos = [
  !rapido && ['Build del frontend (Vite)', () => correr('npm', ['run', 'build'])],
  ['Sintaxis de public/js y functions', sintaxis],
  ['@import al inicio de cada CSS', () => correr(NODE, ['tools/check-css-import-first.js', 'public'])],
  ['Estilos en línea y hex a mano no suben', () => correr(NODE, ['tools/check-estilos.js'])],
  ['Tokens iguales en las dos hojas base', () => correr(NODE, ['tools/check-tokens.js'])],
  ['Radiografía modular', () => correr(NODE, ['tools/check-modular.js'])],
  ['functions/index.js carga', () => correr(NODE, ['-e', "require('./functions/index.js')"])],
  ['Lint de functions', () => correr('npm', ['run', 'lint'], FUNCIONES)],
  !rapido && ['Pruebas unitarias', () => correr('npm', ['test'], FUNCIONES)],
].filter(Boolean);

(async () => {
  const fallaron = [];
  for (const [nombre, fn] of pasos) {
    const t0 = Date.now();
    const r = await fn();
    console.log(`${r.ok ? 'OK    ' : 'FALLA '} ${nombre}  (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
    if (!r.ok) {
      fallaron.push(nombre);
      // Lo último de la salida: ahí está el motivo.
      const cola = r.salida.trim().split(/\r?\n/).slice(-30).join('\n');
      console.log(cola.split('\n').map(l => '        ' + l).join('\n'));
    }
  }

  if (fallaron.length) {
    console.log(`\n${fallaron.length} paso(s) en rojo: ${fallaron.join(' · ')}`);
    console.log('No empujes a main así. Si el rojo ya venía de main y no es tuyo, dilo en el informe; no lo dejes pasar callado.');
    process.exit(1);
  }
  console.log(`\nTodo en verde${rapido ? ' (modo rápido: faltan el build y las pruebas unitarias)' : ''}.`);
})();

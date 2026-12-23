# cecomunica-service-orders

App interna (órdenes de servicio, contratos, Base PoC, almacén, cotizaciones).
JavaScript sin framework + Firebase. La interfaz está en español.

- `public/` es el código fuente del frontend. `npm run build` (Vite, multipágina)
  lo empaqueta en `dist/`, que es lo que sirve Hosting.
- `functions/` son las Cloud Functions, con sus pruebas (`functions/test`).
- `tools/` son los guardas, el sellado de versiones y las suites del emulador
  (`tools/emulador-almacen/emu-test-*.mjs`).

## Antes de empujar a `main`

```
npm run verificar
```

Corre lo mismo que el CI (`.github/workflows/ci.yml`): build, sintaxis, los
cuatro guardas, la carga de `functions/index.js`, lint y pruebas unitarias.
Corre todos los pasos aunque uno falle y sale 1 si alguno quedó en rojo.

Reglas:

1. **No se empuja con `npm run verificar` en rojo.** Tampoco se corre cada guarda
   suelto con la salida tirada a `/dev/null`: se lee lo que dice.
2. **«Ya estaba en rojo» no es permiso.** Si un paso falla en `origin/main` por
   archivos que no son tuyos, se arregla si es poco o se dice en el informe, con
   el archivo y el commit que lo subió. No se empuja encima callado.
3. **Después de empujar, se mira el CI:** `gh run list --branch main --limit 1`.
   Un push con el CI en rojo no está terminado.
4. **El deploy va después del push**, y solo si `origin/main` quedó en el commit
   que se va a desplegar. Otras sesiones empujan a `main` a la vez.

### El hook `pre-push`

En este clon hay un hook (`.git/hooks/pre-push`, copia de
`tools/git-hooks/pre-push`) que corre `npm run verificar` cada vez que un push
mueve `main` y lo rechaza si algo queda en rojo. Tarda unos 40 segundos. Los
pushes a otras ramas no se revisan.

- Revisa los archivos de la carpeta, no el commit. Por eso exige que la carpeta
  esté en el commit que se empuja, sin cambios sin commit en archivos con
  seguimiento y con sus dependencias instaladas. Cuando no puede verificar,
  rechaza el push y dice qué falta.
- Si rechaza el push, se arregla lo que falló y se vuelve a empujar. **No se
  salta con `--no-verify`**, salvo que lo pida de forma expresa la persona para
  la que trabajas.
- No cubre el deploy: `firebase deploy` no pasa por el hook. Vale la regla 4.
- Los hooks no viajan con el repo. En un clon nuevo, o si cambia el archivo:
  `cp tools/git-hooks/pre-push "$(git rev-parse --git-common-dir)/hooks/pre-push"`

## Los guardas

| Guarda | Qué impide |
|---|---|
| `tools/check-estilos.js` | que suban los `style="…"` en línea y los colores hex escritos a mano |
| `tools/check-tokens.js` | que las dos hojas base (`ceco-ui.css`, `ceco-command.css`) digan cosas distintas |
| `tools/check-modular.js` | código que rompería al pasar a módulos ES |
| `tools/check-css-import-first.js` | un `@import` que no esté al inicio de su CSS |

Los cuatro salen 1 cuando fallan, sin pedirlo. `--informe` es el modo que solo
informa.

Cuando `check-estilos` falla:

- Usa un token de `public/css/ceco-ui.css` (`var(--ok)`, `var(--warn-deep)`,
  `var(--tono-aviso-bg)`…) o una clase utilitaria, en vez del hex o del
  `style="…"`. Casi todos los colores que se escriben a mano ya existen como
  token con el mismo valor.
- Un color que la hoja base no tiene se define UNA vez como token de la
  pantalla (`--ki-taller: #7A5AF8;` al inicio de su CSS) y se usa con `var()`.
- `--actualizar` reescribe la base. Se usa cuando el total BAJA (para que la
  base baje con él) o cuando de verdad no hay alternativa (plantilla de correo,
  documento para imprimir), y se dice en el commit. No es la salida para que
  el guarda deje de quejarse.

## Varias sesiones a la vez

La carpeta `C:\Projects\cecomunica-service-orders` la comparten varias sesiones
y puede estar en la rama de otra. Para un cambio propio: `git worktree add
<carpeta> origin/main`, trabajar y publicar desde ahí, y quitar la copia al
terminar. No se hace commit de archivos sin seguimiento que no sean tuyos.

## Mensajes de commit y CHANGELOG

Sin cifras reales de la empresa ni nombres de clientes o de personas. Cada
cambio que se publica lleva su entrada al inicio de `CHANGELOG.md`.

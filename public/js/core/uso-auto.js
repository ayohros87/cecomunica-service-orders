// Expone: window.UsoAuto
// Depende de: nada. Lo instala firebase-init con su contador de uso_diario.
//
// Sondas automáticas de uso (2026-12-09, auditoría de sondas). Hasta hoy una
// pantalla solo contaba clics si alguien le ponía `Uso.accion(...)` a mano:
// Órdenes, la barra y el menú del Centro, el inicio y Plataforma PoC. El resto
// (Cotizaciones con el 20% de las vistas, la Base PoC, Almacén, Contratos,
// Facturación, Pagos, Caja, Compras) no dejaba rastro de qué se pulsa.
//
// Esto cuenta, en TODA pantalla y sin tocarla, cada clic sobre un control que
// se pueda nombrar con algo que ya está en el código:
//   clic.<pantalla>.<nombre>
// El nombre sale, en este orden, de:
//   1. data-sonda="..."            (nombre puesto a propósito; gana siempre)
//   2. data-action | data-act | data-accion | data-verbo | data-uso
//      (+ un calificador: data-paso="qbo" → "paso.paso:qbo")
//   3. onclick="Obj.metodo('x')"   → "Obj.metodo:x"
//   4. id estable                  → "btnImprimir"
//   5. otros data-*                → "as:imprimir", "sp-abrir", "estado:activo"
// Un control sin nada de eso no se cuenta. data-sonda-off en un contenedor
// apaga el conteo de lo que tiene adentro.
//
// NUNCA se guarda texto de pantalla ni valores escritos. De un atributo solo
// pasa el valor si es una palabra de código (letras, guion, guion bajo): un id
// de documento, un serial, un número de orden o un nombre de cliente no pasan,
// se queda solo el nombre del atributo. Eso también evita que el documento del
// día crezca con un nombre distinto por cada fila.
//
// Además de los clics:
//   clic.<pantalla>.sel:<id>    cambió un <select>      (no el valor)
//   clic.<pantalla>.chk:<id>    marcó una casilla o radio con id estable
//   clic.<pantalla>.busca:<id>  escribió en un buscador (una vez por carga)
//   error.<pantalla>.<tipo>:<archivo>:<línea>:<columna>
//                               error de JavaScript sin atrapar (js) o promesa
//                               rechazada (su `code`, o "promesa"); 3 por carga.
//                               El lugar es el del archivo servido (en
//                               producción, el paquete con hash y su columna:
//                               con `vite build --sourcemap` del mismo commit
//                               se llega a la línea del fuente). Sin mensaje.
//
// Las sondas puestas a mano siguen valiendo y son las que dicen el RESULTADO
// (":ok", ":off", "auto."): esto solo dice que se pulsó.
(function () {
  const PRIORIDAD = ['action', 'act', 'accion', 'verbo', 'uso'];
  const SIN_NOMBRE = new Set(['sonda', 'sonda-off', 'lucide', 'stop-propagation', 'prevent-default', 'backdrop', 'id']);
  const RESERVADAS = new Set(['if', 'for', 'while', 'return', 'void', 'typeof', 'function', 'new', 'switch', 'catch']);
  const SELECTOR = '[data-sonda],button,summary,a,[role="button"],[role="tab"],[role="menuitem"],[data-action],[data-act],[onclick]';
  const TOPE_POR_CARGA = 300;
  const TOPE_ERRORES = 3;
  const NOMBRE_OK = /^[A-Za-z0-9._:#/-]{1,100}$/;
  // Botones de los diálogos compartidos (Modal.confirm, Modal.sheet): su
  // nombre es el mismo en toda pantalla y solo no dice QUÉ se confirmó. En los
  // primeros tres días fueron 1 de cada 5 clics contados. Se les antepone el
  // último control con nombre propio que se pulsó — casi siempre el que abrió
  // el diálogo — con "#": "eliminar-orden#confirm", "entregar-orden#sheet-action:ok".
  const GENERICO = /^(confirm|cancel|action|sheet-action)(?:[.:]|$)/;
  const ABRIDOR_VALE_MS = 10 * 60 * 1000;

  // Una palabra de código: "imprimir", "en_bodega", "blkResumen". Un id de
  // Firestore (20 caracteres con mayúsculas y dígitos) no lo es.
  function palabra(v) {
    const s = String(v == null ? '' : v);
    // Minúsculas con guiones, aunque sea largo: "confirmar-asignacion-tecnico"
    // (28) no pasaba el tope de 24 y el botón salía como "action" a secas. Un
    // id de documento nunca es solo minúsculas y guiones.
    if (/^[a-z][a-z-]{0,39}$/.test(s)) return true;
    if (!/^[A-Za-z][A-Za-z_-]{0,23}$/.test(s)) return false;
    return s.length < 16 || s === s.toLowerCase();
  }

  // ¿Parece generado (id de documento) y no escrito por una persona?
  function alAzar(s) {
    return /[A-Za-z0-9]{12,}/.test(s) && /[A-Z]{2}|[A-Z][0-9]|[0-9][A-Za-z]/.test(s);
  }

  // Un id que nombra al control y no a la fila: "btnImprimir", "spFacMas".
  function estable(id) {
    const s = String(id || '');
    if (!/^[A-Za-z][A-Za-z0-9_-]{1,39}$/.test(s)) return false;
    if ((s.match(/[0-9]/g) || []).length > 2) return false;
    return !alAzar(s);
  }

  // "pgS-<id del documento>" → "pgS": el prefijo dice qué control es.
  function deId(id) {
    const s = String(id || '');
    if (estable(s)) return s;
    const corte = s.search(/[-_]/);
    if (corte < 2) return null;
    const prefijo = s.slice(0, corte);
    return estable(prefijo) ? prefijo : null;
  }

  // onclick="event.preventDefault(); Centro.abrir('abc')" → "Centro.abrir"
  // onclick="EquiposPool.setTab('en_bodega')"             → "EquiposPool.setTab:en_bodega"
  function deOnclick(src) {
    const s = String(src || '');
    if (!s) return null;
    const re = /([A-Za-z_][\w]*(?:\.[A-Za-z_][\w]*){0,3})\s*\(\s*(?:'([^']*)'|"([^"]*)")?/g;
    let m;
    while ((m = re.exec(s))) {
      const nombre = m[1];
      const raiz = nombre.split('.')[0];
      if (raiz === 'event' || raiz === 'e' || RESERVADAS.has(nombre)) continue;
      if (nombre.length > 48) continue;
      const arg = m[2] != null ? m[2] : m[3];
      return palabra(arg) ? `${nombre}:${arg}` : nombre;
    }
    return null;
  }

  function datosDe(el) {
    const out = [];
    const attrs = el.attributes || [];
    for (let i = 0; i < attrs.length; i++) {
      const a = attrs[i];
      if (!a || !a.name || a.name.indexOf('data-') !== 0) continue;
      const n = a.name.slice(5);
      if (!n || SIN_NOMBRE.has(n) || /-id$/.test(n) || !/^[a-z][a-z0-9-]{0,23}$/.test(n)) continue;
      out.push([n, a.value]);
    }
    return out;
  }

  function nombreDe(el) {
    if (!el || typeof el.getAttribute !== 'function') return null;
    const puesta = el.getAttribute('data-sonda');
    if (puesta) return NOMBRE_OK.test(puesta) && puesta.length <= 48 ? puesta : null;
    const datos = datosDe(el);
    const pri = datos.find(([n, v]) => PRIORIDAD.includes(n) && palabra(v));
    if (pri) {
      const extra = datos.find(([n, v]) => !PRIORIDAD.includes(n) && palabra(v));
      return extra ? `${pri[1]}.${extra[0]}:${extra[1]}` : pri[1];
    }
    const oc = deOnclick(el.getAttribute('onclick'));
    if (oc) return oc;
    const id = deId(el.id || el.getAttribute('id'));
    if (id) return id;
    if (datos.length) return datos.slice(0, 2).map(([n, v]) => (palabra(v) ? `${n}:${v}` : n)).join('.');
    return null;
  }

  // "https://app/assets/clientes-centro-B1x.js?v=2" → "clientes-centro-B1x.js".
  // Solo el nombre del archivo: ni host, ni ruta, ni parámetros.
  function archivoDe(url) {
    const s = String(url || '').split(/[?#]/)[0];
    const base = s.slice(s.lastIndexOf('/') + 1).replace(/[^A-Za-z0-9._-]/g, '');
    return /\.m?js$/.test(base) ? base.slice(-48) : '';
  }

  // ":<archivo>:<línea>:<columna>" o "" si no hay archivo. Es código, no datos:
  // el mensaje del error (que puede traer un nombre o un serial) no se guarda.
  function lugar(archivo, linea, col) {
    const a = archivoDe(archivo);
    if (!a) return '';
    const n = (x) => { const v = Math.floor(Number(x)); return v > 0 && v < 1e7 ? v : 0; };
    return n(linea) ? `:${a}:${n(linea)}:${n(col)}` : `:${a}`;
  }

  // El primer renglón de una pila que apunte a un .js: "at f (https://…/x.js:10:5)".
  function lugarDePila(pila) {
    const m = /((?:https?|file):\/\/[^\s)]+?\.m?js)(?:\?[^\s):]*)?:(\d+):(\d+)/.exec(String(pila || ''));
    return m ? lugar(m[1], m[2], m[3]) : '';
  }

  function esBuscador(el) {
    const tipo = String(el.type || '').toLowerCase();
    if (tipo === 'search') return true;
    if (tipo && tipo !== 'text') return false;
    return /busc|search|filtro|^q$/i.test(el.id || '') || /^\s*(busc|filtr)/i.test(el.getAttribute('placeholder') || '');
  }

  // A qué grupo pertenece un nombre de uso_diario.acciones (admin/uso.html y
  // tools/uso/leer-uso-diario.js los separan con esto):
  //   clic    sonda automática            error   error de JavaScript
  //   movil   vista desde el teléfono     hora    vistas por hora del día
  //   pantalla  ancho útil y escala con que se abrió una pantalla (2026-12-21)
  //   salud   cómo se cargaron los datos (delta, caché, pool completo): no es
  //           algo que alguien pulsó, y sumado con los clics los tapaba
  //   accion  sonda puesta a mano
  function clase(slug) {
    const s = String(slug || '');
    if (s.indexOf('clic.') === 0) return 'clic';
    if (s.indexOf('error.') === 0) return 'error';
    if (s.indexOf('movil.') === 0) return 'movil';
    if (s.indexOf('hora.') === 0) return 'hora';
    if (s.indexOf('pantalla.') === 0) return 'pantalla';
    if (/^clientes\.lista\.|^poc\.(vivas|cerradas)\.|^almacen\.(pool-completo|resumen-vacio)\./.test(s)) return 'salud';
    return 'accion';
  }

  // "clic.cotizaciones/detalle-cotizacion.btnEnviar" → { pagina, nombre }.
  // La pantalla no lleva puntos (es una ruta); el nombre sí puede.
  function partir(slug) {
    const s = String(slug || '');
    const i = s.indexOf('.');
    const j = s.indexOf('.', i + 1);
    if (i < 0 || j < 0) return { pagina: s.slice(i + 1), nombre: '' };
    return { pagina: s.slice(i + 1, j), nombre: s.slice(j + 1) };
  }

  function instalar(opts) {
    const sumar = opts && opts.sumar;
    const pagina = String((opts && opts.pagina) || '');
    const doc = (opts && opts.document) || (typeof document !== 'undefined' ? document : null);
    const win = (opts && opts.window) || (typeof window !== 'undefined' ? window : null);
    if (typeof sumar !== 'function' || !pagina || !doc) return null;

    let cuenta = 0;
    let errores = 0;
    let abridor = '';      // último clic con nombre propio (ver GENERICO)
    let abridorT = 0;
    const tecleados = new Set();
    const anotar = (prefijo, nombre) => {
      if (!nombre || cuenta >= TOPE_POR_CARGA) return;
      const slug = `${prefijo}.${pagina}.${nombre}`.slice(0, 100);
      if (!NOMBRE_OK.test(slug)) return;
      cuenta++;
      sumar(slug);
    };
    const apagado = (el) => typeof el.closest === 'function' && !!el.closest('[data-sonda-off]');

    doc.addEventListener('click', (e) => {
      try {
        const t = e.target;
        if (!t || typeof t.closest !== 'function') return;
        const el = t.closest(SELECTOR);
        if (!el || apagado(el)) return;
        let nombre = nombreDe(el);
        if (nombre && GENERICO.test(nombre)) {
          if (abridor && Date.now() - abridorT < ABRIDOR_VALE_MS) nombre = `${abridor}#${nombre}`;
        } else if (nombre) {
          abridor = nombre.slice(0, 44);
          abridorT = Date.now();
        }
        anotar('clic', nombre);
      } catch (_) { /* telemetría: nunca estorba */ }
    }, true);

    doc.addEventListener('change', (e) => {
      try {
        const el = e.target;
        if (!el || typeof el.matches !== 'function' || apagado(el)) return;
        const esSelect = el.matches('select');
        if (!esSelect && !el.matches('input[type="checkbox"],input[type="radio"]')) return;
        const nombre = deId(el.id);
        if (nombre) anotar('clic', `${esSelect ? 'sel' : 'chk'}:${nombre}`);
      } catch (_) { /* telemetría */ }
    }, true);

    doc.addEventListener('input', (e) => {
      try {
        const el = e.target;
        if (!el || typeof el.matches !== 'function' || !el.matches('input') || apagado(el) || !esBuscador(el)) return;
        const nombre = deId(el.id);
        if (!nombre || tecleados.has(nombre)) return;
        tecleados.add(nombre);
        anotar('clic', `busca:${nombre}`);
      } catch (_) { /* telemetría */ }
    }, true);

    if (win && typeof win.addEventListener === 'function') {
      const error = (tipo, donde) => {
        if (errores >= TOPE_ERRORES) return;
        errores++;
        const corto = `error.${pagina}.${tipo}`;
        const slug = `${corto}${donde || ''}`;
        // Si el lugar no cabe o trae algo raro, queda el conteo de siempre.
        if (slug.length <= 100 && NOMBRE_OK.test(slug)) sumar(slug);
        else if (NOMBRE_OK.test(corto)) sumar(corto);
      };
      win.addEventListener('error', (e) => {
        try {
          // Solo errores de script del app: los de una extensión del navegador
          // o de un recurso (imagen que no carga) no dicen nada de la pantalla.
          const archivo = String((e && e.filename) || '');
          if (!archivo || /^(chrome|moz|safari)-extension:/.test(archivo)) return;
          error('js', lugar(archivo, e.lineno, e.colno));
        } catch (_) { /* telemetría */ }
      });
      win.addEventListener('unhandledrejection', (e) => {
        try {
          const r = e && e.reason;
          const code = r && typeof r.code === 'string' ? r.code.toLowerCase().replace(/[^a-z0-9/-]/g, '-').slice(0, 32) : '';
          error(code || 'promesa', lugarDePila(r && r.stack));
        } catch (_) { /* telemetría */ }
      });
    }
    return { contados: () => cuenta };
  }

  const API = { nombreDe, deOnclick, deId, palabra, estable, esBuscador, clase, partir, instalar, archivoDe, lugar, lugarDePila, GENERICO, SELECTOR, TOPE_POR_CARGA };
  if (typeof window !== 'undefined') window.UsoAuto = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})();

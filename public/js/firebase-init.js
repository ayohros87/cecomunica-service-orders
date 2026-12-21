// firebase-init.js — init del SDK (npm: compat + modular) + caché de sesión (rol/nombre/config)
//
// F3 (docs/plans/PLAN_MIGRACION_MODULAR.md): el SDK ya no viene de gstatic por
// <script>; lo empaqueta Vite desde `firebase` (package.json). Se cargan las
// DOS caras del mismo SDK, que comparten app, auth y Firestore:
//   · compat → window.firebase, para los 134 archivos que usan firebase.*
//   · modular → exports de este módulo y window.CecoFirebase, para código
//     nuevo (política §8 del plan: archivo nuevo nace modular).
import firebase from "firebase/compat/app";
import "firebase/compat/auth";
import "firebase/compat/firestore";
import "firebase/compat/functions";
import "firebase/compat/storage";
import { getApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import { getFirestore, persistentLocalCache, persistentMultipleTabManager, getCountFromServer } from "firebase/firestore";
import { getFunctions } from "firebase/functions";
import { getStorage } from "firebase/storage";
import "./core/uso-auto.js"; // window.UsoAuto: sondas automáticas de uso (se instalan abajo)

// Puente: el namespace compat como global, igual que lo dejaba el <script> de gstatic.
window.firebase = firebase;

if (!firebase.apps.length) {
  const firebaseConfig = {
        apiKey: "AIzaSyDN1ErV5svRGPtx5tCi_FU_Vei6Dl-J_ng",
        authDomain: "cecomunica-service-orders.firebaseapp.com",
        projectId: "cecomunica-service-orders",
        messagingSenderId: "615730883223",
        appId: "1:615730883223:web:8cf1941241657bd08ad7d2",
        storageBucket: "cecomunica-service-orders.firebasestorage.app"
      };

  firebase.initializeApp(firebaseConfig);

  // Caché persistente multi-pestaña, con la API modular pero aplicada a la
  // instancia de compat (settings() antes del primer uso). Reemplaza al
  // enablePersistence({synchronizeTabs:true}) deprecado: con
  // persistentMultipleTabManager todas las pestañas comparten la caché y
  // cualquiera puede hablar con el servidor (antes solo la "primaria", y una
  // pestaña secundaria abierta por deep-link servía datos viejos).
  // OJO: getFirestore(app) modular devuelve OTRA instancia (identificador
  // distinto) sin esta caché — por eso el handle modular de abajo es el
  // delegado de compat, no getFirestore(). Probado 2026-09-25 con Chrome:
  // IndexedDB firestore/[DEFAULT]/… creado, dos pestañas sin advertencias.
  try {
    firebase.firestore().settings({
      merge: true, // sin esto compat avisa "overriding the original host"
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
      // Sin la autodetección de long polling: el SDK hacía una prueba de red
      // extra al abrir el canal en cada página. Medido 2026-09-29 desde la
      // oficina: primer viaje 493 → 384 ms. La app corre en redes directas
      // (oficina, celular); un proxy que rompa streaming se notaría como
      // "cargando" eterno y entonces se vuelve a activar.
      //
      // Excepción (2026-12-10): las páginas públicas de /verify/ la llevan
      // ENCENDIDA. Ahí entra el cliente desde la red de SU empresa (proxies,
      // firewalls de terminales y bancos), que no controlamos; si su proxy
      // rompe el streaming, la cotización se quedaría en "Cargando…" sin error.
      // Para un cliente, 100 ms más valen la pena. Origen: Yarisa Vanegas
      // (CCT), COT-2026-0306, "ventana en blanco que permanece cargando".
      experimentalAutoDetectLongPolling: location.pathname.startsWith("/verify/"),
    });
  } catch (err) {
    console.warn("[firebase-init] caché persistente no disponible:", err?.code || err);
  }

  firebase.auth().setPersistence(firebase.auth.Auth.Persistence.LOCAL);
}
const db = firebase.firestore();

// Query.count() de vuelta en la API compat (2026-09-29). Firebase 12 (npm) NO
// trae count() en compat: desde la migración del 2026-09-25 los cinco
// servicios que contaban con `.count().get()` (gestiones, clientes, señales,
// cancelaciones, cola de inventario) caían a sus guardas y BAJABAN los
// documentos enteros para contar, y Avanzado reventaba con "count is not a
// function". Se restaura sobre el prototipo compat con getCountFromServer
// sobre el delegado modular (_delegate), con la misma forma de respuesta
// (`snap.data().count`). Si algún día el SDK lo trae de fábrica, no se toca.
try {
  const Q = firebase.firestore.Query; // CollectionReference hereda de aquí
  if (Q && typeof Q.prototype.count !== "function") {
    Q.prototype.count = function count() {
      const q = this._delegate || this;
      return {
        get: async () => {
          const s = await getCountFromServer(q);
          return { data: () => ({ count: s.data().count }) };
        },
      };
    };
  }
} catch (e) {
  console.warn("[firebase-init] no se pudo restaurar Query.count():", e?.code || e);
}

// Vigía de la caché local. El día que cambia la versión del SDK, IndexedDB
// tiene que migrar de esquema, y esa migración queda BLOQUEADA mientras otra
// pestaña del app (con la versión anterior) tenga la base abierta: Firestore
// encola todo y la página se queda "cargando" sin decir nada (reproducido
// 2026-09-28 con SDK 10 → 12). Una lectura solo-caché no cuesta red ni rules;
// si no responde en 4 s, se avisa qué hacer; cuando responde, se quita.
(function vigiaCacheLocal() {
  let aviso = null;
  let listo = false;
  const mostrar = () => {
    if (listo || aviso) return;
    aviso = document.createElement("div");
    aviso.id = "ccAvisoCacheLocal";
    aviso.setAttribute("role", "alert");
    aviso.style.cssText = "position:fixed;top:0;left:0;right:0;z-index:99999;background:#b45309;color:#fff;padding:10px 16px;font:14px/1.4 system-ui,sans-serif;text-align:center;box-shadow:0 2px 8px rgba(0,0,0,.25)";
    aviso.textContent = "Hay otra pestaña de la app abierta con una versión anterior. Ciérrala (o cierra el navegador y vuelve a entrar) para continuar.";
    (document.body || document.documentElement).appendChild(aviso);
  };
  const quitar = () => { listo = true; if (aviso) { aviso.remove(); aviso = null; } };
  const t = setTimeout(mostrar, 4000);
  db.collection("__vigia").doc("cache").get({ source: "cache" })
    .then(quitar, quitar)
    .finally(() => clearTimeout(t));
})();

// Uso del app (2026-09-30): una página vista por carga, con sesión, se suma a
// uso_diario/{fecha de Panamá} — total por página y por usuario — con
// increment en set merge (una escritura, no bloquea nada: sin await). Lo lee
// admin/uso.html. Slug = ruta sin ".html"; Almacén suma la pestaña (?tab=).
//
// 2026-10-09, tras la primera lectura de 8 días: la vista suma además
// - dispositivos.{movil|escritorio}: quién entra desde el teléfono;
// - origenes.{desde>hasta}: de qué pantalla propia se llegó (referrer), para
//   distinguir el rebote inicio↔Centro de un uso real del inicio;
// - y NO cuenta login: esa página registraba la vista aunque ya hubiera sesión
//   y fuera a redirigir, así que inflaba el conteo sin decir nada.
// Y window.Uso.accion(slug) suma acciones.{slug} y usuarios_acciones.{uid}.{slug}
// para los verbos de adentro de una pantalla (barra del Centro, menú de
// acciones, fila de la bandeja de órdenes): el contador de páginas no los ve.
const slugDePagina = (pathname) => {
  let slug = String(pathname || "").replace(/^\/+/, "").replace(/\.html$/, "") || "index";
  if (slug.endsWith("/")) slug += "index";
  return slug;
};
const diaPanama = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Panama" });
window.Uso = {
  accion(slug) {
    try {
      const u = firebase.auth().currentUser;
      if (!u || !slug || !/^[a-z0-9._:#/-]{1,60}$/i.test(slug)) return;
      const inc = firebase.firestore.FieldValue.increment(1);
      db.collection("uso_diario").doc(diaPanama()).set({
        fecha: diaPanama(),
        acciones: { [slug]: inc },
        usuarios_acciones: { [u.uid]: { [slug]: inc } },
      }, { merge: true }).catch(() => { /* telemetría: nunca estorba */ });
    } catch { /* sin datos de uso esta vez */ }
  },
};
(function registrarPaginaVista() {
  let hecho = false;
  firebase.auth().onAuthStateChanged((u) => {
    if (!u || hecho) return;
    hecho = true;
    try {
      let slug = slugDePagina(location.pathname);
      if (slug === "login") return;
      const tab = new URLSearchParams(location.search).get("tab");
      if (tab && /^[a-z-]{1,20}$/.test(tab)) slug += "#" + tab;
      const dia = diaPanama();
      const inc = firebase.firestore.FieldValue.increment(1);
      const movil = window.innerWidth <= 768;
      const doc = {
        fecha: dia,
        paginas: { [slug]: inc },
        usuarios: { [u.uid]: { [slug]: inc } },
        dispositivos: { [movil ? "movil" : "escritorio"]: inc },
      };
      // 2026-12-09 (auditoría de sondas), en la MISMA escritura de la vista:
      // - acciones["hora.HH"]: a qué hora de Panamá se usa el app (total del
      //   día, sin usuario: es para saber las horas pico, no para marcar
      //   entrada y salida de nadie);
      // - acciones["movil.<pantalla>"] (+ por usuario): `dispositivos` decía
      //   cuánto se entra desde el teléfono, pero no quién ni a qué pantalla.
      const hh = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Panama", hour: "2-digit", hourCycle: "h23" }).format(new Date());
      doc.acciones = /^[0-9]{2}$/.test(hh) ? { [`hora.${hh}`]: inc } : {};
      const mias = {};
      if (movil) {
        doc.acciones[`movil.${slug}`] = inc;
        mias[`movil.${slug}`] = inc;
      }
      // 2026-12-21 — acciones["pantalla.<ancho>.z<escala>"] (+ por usuario):
      // con qué ancho útil y a qué escala se ve el app. Tres decisiones de
      // diseño se tomaron a ciegas por no saberlo (subir la letra, plegar los
      // filtros de la Base PoC bajo 1700 px, el ancho de las tablas). <ancho>
      // es el tramo de window.innerWidth (px CSS) desde el que cuenta; z es
      // devicePixelRatio ×100: la escala de Windows por el zoom del navegador.
      // Ni el modelo del equipo ni la resolución exacta.
      const tramo = [1920, 1700, 1600, 1440, 1366, 1280, 1025, 769].find((t) => window.innerWidth >= t) || 0;
      const dpr = Number(window.devicePixelRatio) || 1;
      const escala = [50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300]
        .reduce((a, b) => (Math.abs(b - dpr * 100) < Math.abs(a - dpr * 100) ? b : a));
      doc.acciones[`pantalla.${tramo}.z${escala}`] = inc;
      mias[`pantalla.${tramo}.z${escala}`] = inc;
      doc.usuarios_acciones = { [u.uid]: mias };
      // Origen: solo pantallas propias (mismo origin) y distintas de la actual.
      // document.referrer no se altera dentro del app (referrer-policy por defecto).
      let ref = null;
      try { ref = document.referrer ? new URL(document.referrer) : null; } catch { ref = null; }
      if (ref && ref.origin === location.origin) {
        const desde = slugDePagina(ref.pathname);
        if (desde !== slug && desde !== "login") doc.origenes = { [`${desde}>${slug}`]: inc };
      }
      db.collection("uso_diario").doc(dia).set(doc, { merge: true }).catch(() => { /* telemetría: nunca estorba */ });
    } catch { /* sin datos de uso esta vez */ }
  });
})();

// Sondas automáticas (2026-12-09, js/core/uso-auto.js): en toda pantalla, cada
// clic sobre un control con nombre suma acciones["clic.<pantalla>.<nombre>"],
// y cada error de JavaScript sin atrapar, acciones["error.<pantalla>.<tipo>"].
// Van al mismo documento y con la misma forma que Uso.accion (las reglas de
// uso_diario no cambian); admin/uso.html los separa por el prefijo. Sin sesión
// no cuenta nada: las páginas públicas (firma, verificación) quedan fuera.
(function instalarSondasAutomaticas() {
  try {
    const sumar = (nombre) => {
      try {
        const u = firebase.auth().currentUser;
        if (!u || !nombre) return;
        const inc = firebase.firestore.FieldValue.increment(1);
        db.collection("uso_diario").doc(diaPanama()).set({
          fecha: diaPanama(),
          acciones: { [nombre]: inc },
          usuarios_acciones: { [u.uid]: { [nombre]: inc } },
        }, { merge: true }).catch(() => { /* telemetría: nunca estorba */ });
      } catch { /* sin datos de uso esta vez */ }
    };
    const pagina = slugDePagina(location.pathname);
    if (pagina !== "login") window.UsoAuto?.instalar({ sumar, pagina });
  } catch { /* sin sondas automáticas esta vez */ }
})();

// Handles modulares (misma app, misma sesión, misma caché que compat).
// db._delegate ES la instancia modular (Firestore) que envuelve compat: sirve
// para collection()/getDoc()/getCountFromServer() y comparte caché y conexión.
export const app = getApp();
export const auth = getAuth(app);
export const dbModular = db._delegate || getFirestore(app);
export const fns = getFunctions(app);
export const storage = getStorage(app);
window.CecoFirebase = { app, auth, db: dbModular, fns, storage };

/* =============================================================
   Sesion — caché de sesión del perfil (rol + nombre) por uid.

   Problema que resuelve: cada página releía usuarios/{uid} de
   Firestore (2-4 veces por carga, entre firebase-init, initRail y
   el guard de cada página) ANTES de pintar nada. Con esto:
   - single-flight: UNA lectura de usuarios/{uid} por carga de
     página, compartida entre todos los consumidores;
   - sessionStorage (TTL 30 min): en navegaciones siguientes el rol
     se entrega SIN red y la página pinta de inmediato;
   - revalidación en background: si el rol real difiere del
     cacheado, la página se recarga UNA vez (guard anti-loop).

   El rol cacheado es solo UI: firestore.rules sigue siendo el piso
   real de autorización (ver js/core/modulos.js). "Ver como" (?as=)
   no pasa por aquí — se cachea siempre el rol REAL y MODULOS.
   rolEfectivo() se aplica aguas abajo en cada página.
   ============================================================= */
window.Sesion = (() => {
  const KEY = (uid) => "ccSesion:v1:" + uid;
  const TTL_MS = 30 * 60 * 1000; // pasado esto se vuelve al camino frío (red)
  let _perfilPromise = null;     // single-flight por carga de página

  // Lectura sync del caché; null si no hay, está corrupto o expiró.
  function cache(uid) {
    try {
      const raw = sessionStorage.getItem(KEY(uid));
      if (!raw) return null;
      const d = JSON.parse(raw);
      return (Date.now() - (d.t || 0) > TTL_MS) ? null : d;
    } catch { return null; }
  }

  // Única lectura Firestore de usuarios/{uid} por carga, compartida.
  function perfil(uid) {
    if (!_perfilPromise) {
      _perfilPromise = db.collection("usuarios").doc(uid).get()
        .then((doc) => {
          const d = doc.exists ? doc.data() : {};
          const p = { uid, rol: d.rol || null, nombre: d.nombre || d.name || "" };
          try {
            sessionStorage.setItem(KEY(uid), JSON.stringify({ ...p, t: Date.now() }));
            // Compat: el nombre también se publica en la clave histórica que
            // leen el home inline y páginas aún no migradas a Sesion.
            if (p.nombre) sessionStorage.setItem("ccUserName:" + uid, p.nombre);
          } catch { /* storage lleno/bloqueado: se sigue sin caché */ }
          return p;
        });
      // Un fallo (offline) no debe envenenar la single-flight: permitir reintento.
      _perfilPromise.catch(() => { _perfilPromise = null; });
    }
    return _perfilPromise;
  }

  // Rol con caché: entrega inmediata si hay caché (y revalida en background);
  // red solo en el camino frío.
  async function rol(uid) {
    const c = cache(uid);
    if (c && c.rol) { _revalidar(uid, c.rol); return c.rol; }
    return (await perfil(uid)).rol;
  }

  // Perfil PROPIO con la forma que devolvía UsuariosService.getUsuario(uid)
  // ({ id, rol, nombre }) pero desde la caché de sesión: sin red en
  // navegaciones tibias y, en frío, compartiendo la única lectura con el
  // rail. Para páginas que solo gatean por rol (arranque rápido 2026-09-29):
  // antes cada una pagaba un viaje al servidor en serie ANTES de pedir sus
  // datos. Si el doc no existe llega { rol: null }, que los gates tratan
  // igual que el null de antes. Quien necesite más campos (activo, email…)
  // sigue con UsuariosService.getUsuario.
  async function miPerfil(user) {
    const uid = typeof user === "string" ? user : (user && user.uid);
    if (!uid) return null;
    const c = cache(uid);
    if (c && c.rol) {
      _revalidar(uid, c.rol);
      return { id: uid, rol: c.rol, nombre: c.nombre || "" };
    }
    const p = await perfil(uid);
    return { id: uid, rol: p.rol, nombre: p.nombre || "" };
  }

  // Nombre para saludo/rail. Nunca lanza.
  async function nombre(user) {
    const c = cache(user.uid);
    if (c && c.nombre) return c.nombre;
    try {
      const p = await perfil(user.uid);
      if (p.nombre) return p.nombre;
    } catch { /* offline: cae al fallback */ }
    return user.displayName || (user.email || "").split("@")[0];
  }

  // Si el rol real difiere del entregado, recarga UNA vez por sesión para
  // que la página re-arranque con el rol nuevo. Nunca re-invoca callbacks.
  async function _revalidar(uid, rolEntregado) {
    try {
      const p = await perfil(uid);
      const k = "ccSesionReload:" + uid;
      if (p.rol !== rolEntregado) {
        if (!sessionStorage.getItem(k)) {
          sessionStorage.setItem(k, "1");
          location.reload();
        }
      } else {
        sessionStorage.removeItem(k);
      }
    } catch { /* red intermitente: manda el rol cacheado; rules es el piso */ }
  }

  // Sesión cacheada de ESTA pestaña sin conocer el uid todavía (Auth aún no
  // restauró desde IndexedDB). Para el pintado optimista del rail: escanea
  // las claves ccSesion:v1:* — tras limpiar() en logout solo puede haber una
  // válida. Devuelve {uid, rol, nombre} o null (TTL vencido incluido).
  function cacheAnonima() {
    try {
      for (let i = 0; i < sessionStorage.length; i++) {
        const k = sessionStorage.key(i);
        if (k && k.startsWith("ccSesion:v1:")) {
          const c = cache(k.slice("ccSesion:v1:".length));
          if (c && c.rol) return c;
        }
      }
    } catch { /* sin storage */ }
    return null;
  }

  // Logout / sesión expirada: no heredar rol ni nombre al siguiente usuario.
  function limpiar() {
    try {
      Object.keys(sessionStorage)
        .filter((k) => k.startsWith("ccSesion") || k.startsWith("ccUserName:"))
        .forEach((k) => sessionStorage.removeItem(k));
    } catch { /* sin storage: nada que limpiar */ }
  }

  /* Memo de sesión para datos de ARRANQUE que casi no cambian (config de
     empresa, tipos de servicio, plantilla de técnicos, el doc del usuario).
     Cada página los releía del servidor en serie antes de pintar: 4 viajes de
     130-220 ms cada uno (medido 2026-09-29) antes del primer dato. Ahora el
     primer viaje de la sesión paga y las páginas siguientes lo toman de
     sessionStorage; se revalida en segundo plano UNA vez por carga de página
     y, si cambió, la siguiente página ya lo ve. Las claves empiezan por
     "ccSesion" para que limpiar() (logout) también las borre.
     Solo valores serializables: los Timestamp se guardan como ISO. */
  const _memoEnVuelo = new Map();
  const _memoRevalidado = new Set();
  const _memoKey = (clave) => "ccSesion:memo:v1:" + clave;
  const _serializar = (v) => JSON.stringify(v, (k, x) => (x && typeof x.toDate === "function") ? x.toDate().toISOString() : x);
  async function memo(clave, ttlMs, cargar, { revalidar = true } = {}) {
    const k = _memoKey(clave);
    let hit = null;
    try {
      const raw = sessionStorage.getItem(k);
      if (raw) { const d = JSON.parse(raw); if (Date.now() - (d.t || 0) <= ttlMs) hit = d; }
    } catch { /* sin storage o corrupto: camino frío */ }
    const traer = () => {
      if (!_memoEnVuelo.has(k)) {
        _memoEnVuelo.set(k, Promise.resolve().then(cargar).then((v) => {
          try { sessionStorage.setItem(k, _serializar({ t: Date.now(), v })); } catch { /* lleno/bloqueado */ }
          return v;
        }).finally(() => _memoEnVuelo.delete(k)));
      }
      return _memoEnVuelo.get(k);
    };
    if (hit) {
      if (revalidar && !_memoRevalidado.has(k)) { _memoRevalidado.add(k); traer().catch(() => {}); }
      return hit.v;
    }
    return traer();
  }
  function olvidar(clave) { try { sessionStorage.removeItem(_memoKey(clave)); } catch { /* sin storage */ } }
  // Borra todos los memos cuya clave empieza por el prefijo (p. ej. "usuarios:"
  // cuando admin edita un usuario: hay una clave por combinación de roles).
  function olvidarPrefijo(prefijo) {
    try {
      const p = _memoKey(prefijo);
      Object.keys(sessionStorage).filter((k) => k.startsWith(p)).forEach((k) => sessionStorage.removeItem(k));
    } catch { /* sin storage */ }
  }

  return { cache, cacheAnonima, perfil, miPerfil, rol, nombre, limpiar, memo, olvidar, olvidarPrefijo };
})();

  // Apply admin-tunable config from empresa/config to runtime globals.
  // Feature-detected: pages that don't load EmpresaService just skip this.
  // Consumers MUST keep their literal default — this is an override layer,
  // not a hard dependency (see PLAN_ADMIN_PANEL.md §12.1).
  // Cacheada en sessionStorage (TTL 30 min): el camino caliente la aplica
  // sync y revalida en background, igual que el rol.
  const _CFG_KEY = "ccSesionCfg:v1";
  const _CFG_TTL_MS = 30 * 60 * 1000;

  function _aplicarCfg(cfg) {
    window.EMPRESA_CONFIG = cfg;
    if (window.FMT && typeof cfg.itbms_rate === "number") {
      window.FMT.ITBMS_RATE = cfg.itbms_rate;
    }
  }

  async function _leerYCachearCfg() {
    const cfg = await window.EmpresaService.getConfig();
    try { sessionStorage.setItem(_CFG_KEY, JSON.stringify({ d: cfg, t: Date.now() })); } catch { /* sin storage */ }
    _aplicarCfg(cfg);
  }

  async function _applyEmpresaConfig() {
    if (typeof window.EmpresaService === "undefined") return;
    try {
      const raw = sessionStorage.getItem(_CFG_KEY);
      if (raw) {
        const c = JSON.parse(raw);
        if (c && c.d && Date.now() - (c.t || 0) <= _CFG_TTL_MS) {
          _aplicarCfg(c.d);                       // aplicada sync desde caché
          _leerYCachearCfg().catch(() => {});     // refresco en background
          return;
        }
      }
    } catch { /* caché corrupto: sigue al camino frío */ }
    try {
      await _leerYCachearCfg();
    } catch (err) {
      // Defaults already returned by getConfig on error; just log.
      console.warn("[firebase-init] empresa/config not applied:", err?.code || err);
    }
  }

  /* CONTRATO: el callback se invoca EXACTAMENTE UNA VEZ por carga de página
     (los callbacks de las páginas NO son idempotentes). Camino caliente: rol
     desde sessionStorage → pinta ya; la revalidación corre en background y si
     el rol cambió RECARGA la página una vez (nunca re-invoca el callback). */
  window.verificarAccesoYAplicarVisibilidad = async function (callback) {
  firebase.auth().onAuthStateChanged(async (user) => {
    if (!user) {
      Sesion.limpiar();
      // Preserva el destino (deep-link) para volver tras el login. Ruta
      // absoluta porque esta función la usan páginas en subcarpetas
      // (/contratos/…, /admin/…), donde "login.html" relativo no resuelve.
      const onLogin = /\/login\.html$/.test(window.location.pathname);
      if (onLogin) {
        window.location.href = "/login.html";
      } else {
        const next = window.location.pathname + window.location.search;
        window.location.href = "/login.html?next=" + encodeURIComponent(next);
      }
      return;
    }

    let entregado = false;
    const entregar = (rol) => {
      if (entregado) return;
      entregado = true;
      window.userRole = rol;
      if (typeof callback === "function") {
        callback(rol); // Aplica lógica personalizada en cada página
      }
    };

    // Camino caliente: rol cacheado → la página pinta sin esperar Firestore.
    const c = Sesion.cache(user.uid);
    if (c && c.rol) {
      entregar(c.rol);
      Sesion.rol(user.uid);      // dispara la revalidación en background
      _applyEmpresaConfig();     // best-effort (sync desde caché si existe)
      return;
    }

    // Camino frío (primer arranque de la sesión): comportamiento original —
    // rol y config de empresa en paralelo, un solo round-trip a Firestore.
    try {
      const [p] = await Promise.all([
        Sesion.perfil(user.uid),
        _applyEmpresaConfig(),
      ]);
      entregar(p.rol);
    } catch (error) {
      console.error("❌ Error obteniendo rol:", error);
      firebase.auth().signOut();
      // Ruta absoluta (desde /contratos/ o /admin/ el relativo daba 404) y
      // motivo visible en el login en vez de cerrar la sesión en silencio.
      window.location.href = "/login.html?motivo=perfil";
    }
  });
};

// --- Puente window (F1, docs/plans/PLAN_MIGRACION_MODULAR.md) ---
// Estos nombres los usan otros archivos o el HTML (onclick / inline). Hoy son
// globales porque el archivo es un <script> clásico; al empaquetarse como
// módulo ES dejarían de serlo. El puente los publica de forma explícita.
Object.assign(window, {
  db
});

// @ts-nocheck
/* global window */
// Solicitudes a plataforma — la lógica, sin Firestore ni pantalla.
//
// Qué resuelve (Alberto, 2026-12-07): lo que Recepción le pedía por correo a
// quien administra la plataforma PoC ("CLIENTE // CREAR IDS // gestión", con
// la tabla copiada de la Base PoC), la respuesta "PROCESADO", el reenvío de
// la programación al taller y el "no coincide" del técnico, que volvía por
// tres buzones. Ahora es UNA solicitud con estado:
//
//   pendiente ──procesar──▶ procesada ──verificar──▶ verificada
//       ▲                       │
//       └──────devuelta ◀──devolver (Taller, radio en mano: "no coincide")
//   pendiente | devuelta ──no_procede──▶ no_procede
//   pendiente | devuelta ──cancelar────▶ cancelada   (quien la pidió)
//
// Fase 2 (2026-12-07): DESCONECTAR y RECONECTAR radios también son solicitudes
// (antes, un correo prearmado desde "Dar de baja" y "Reconectar" de la Base
// PoC). No pasan por el taller: no hay radio que programar, así que
//   pendiente ──procesar──▶ hecha        (y se le avisa a quien la pidió)
// Una desconexión también la pide el app solo, al entregarse un reemplazo
// (el radio que sale): lib/plataformaAuto.js.
//
// Fase 3 (2026-12-07): las CONSOLAS de despacho ("CLIENTE // CREAR CONSOLA",
// que Recepción le pedía por correo a quien las crea, y cuya respuesta traía
// el usuario y la contraseña). Una consola por solicitud; el mismo circuito
// que crear IDs, con dos diferencias:
//   · la atiende quien crea las consolas (empresa/config.plataforma_consolas;
//     vacío = administración), no quien atiende la plataforma;
//   · no pasa por el taller: la verifica RECEPCIÓN entrando a la consola
//     (¿ve los grupos?), y es Recepción quien la devuelve si no coincide.
// Al procesarla se dejan el usuario y la clave: el servidor los guarda
// cifrados en la bóveda (lib/consolaCredencial.js) y NO van al correo, a la
// solicitud ni al historial. Aquí solo se valida su forma.
//
// Quién hace qué:
//   · pide          Recepción y administración (desde la Base PoC)
//   · procesa       quien atiende la plataforma: los correos de
//                   empresa/config.plataforma_responsables, y administración
//   · verifica      el taller (técnicos y jefe de taller), con el radio en mano
//   · devuelve      el taller o Recepción, diciendo qué no coincide
//
// Los equipos se guardan como FOTO de la Base PoC al pedir (serial, Unit ID,
// nombre, modelo, servidor, GPS, grupos): es la hoja de programación que el
// técnico ve en su orden. Si plataforma corrige el nombre de un grupo, la
// corrección cambia la foto y la Base PoC a la vez.
//
// Mejoras tras la primera semana de uso (Brenda, 2026-12-11):
//   · cada tipo tiene su color en la lista (TIPOS[..].tono): crear verde,
//     cambio violeta, desconectar rojo, reconectar azul;
//   · pedir una desconexión deja inactivos en la Base PoC los radios que
//     seguían activos (y reconectar, activos los inactivos): `cambianDeEstado`.
//     Antes había que darlos de baja a mano primero, o quedaban en verde;
//   · la foto guarda también la telefónica, el teléfono del SIM y las notas:
//     es lo que lleva la etiqueta de entrega (`etiquetas`) y lo que consulta
//     quien prepara los SIM Cards (papel "sims" en los avisos);
//   · todos los avisos llevan la tabla y lo que se pidió: el correo vuelve a
//     servir de respaldo, como el de antes.
//
// Cambios remotos (Brenda, 2026-12-14): un CAMBIO puede ser de radios que ya
// están con el cliente; se hace desde plataforma y el taller no tiene radio
// que comparar. Esas solicitudes llevan `remoto: true` y siguen el circuito
// corto:
//   pendiente ──procesar──▶ hecha        (y se le avisa a quien la pidió)
// Se dice al pedir, o después con la acción "remoto" (quien pide): si ya
// estaba procesada y esperando al taller, queda hecha en ese momento.
//
// Más observaciones (Brenda, 2026-12-18):
//   · de una ficha CERRADA (el radio volvió en una devolución) se puede pedir
//     la desconexión: antes había que reabrirla o mandar el correo. Solo la
//     desconexión, y nunca si otra ficha viva ya usa ese Unit ID (`reusaElId`);
//   · las notas guardan los renglones y admiten **negrita**, viñetas ("- ")
//     y numeración ("1. "): `textoLargo` al guardar, `notaHtml` al mostrar.
//     Antes `texto` lo juntaba todo en un párrafo y así le llegaba a
//     plataforma. Los avisos separan lo que se pidió de lo que respondió
//     plataforma (`aviso(..).notas`);
//   · un radio con una solicitud pendiente admite OTRA distinta (renombrarlo
//     y además meterlo en un grupo): solo se frena lo repetido —crear el
//     mismo ID dos veces, o la misma consola—, y la nueva lleva dicho en su
//     nota qué otra sigue sin atender (`pendientes`). La orden muestra todas
//     las que siguen abiertas (`hojaDeOrden`);
//   · el SIM que se asigna DESPUÉS de pedir sale en las etiquetas y en
//     "Programación": se toma de la Base PoC al abrirlas (`alDia`);
//   · los avisos van con copia a quien siga las gestiones
//     (empresa/config.plataforma_avisos_copia, `copiasAvisos`);
//   · AGREGAR GRUPOS A UNA CONSOLA que ya existe: un "cambio en consola" que
//     lleva los grupos en `grupos_agregar`. A una consola se le agregan
//     GRUPOS, no IDs: los IDs van en los grupos, y meter un ID en un grupo es
//     un cambio de radio que atiende plataforma (Alberto, 2026-12-21). Lo
//     atiende quien crea las consolas; al marcarla procesada, los grupos
//     entran a la ficha de la consola en la Base PoC (`gruposConsolaTras`).
//     Antes no había opción a la vista y se pedía por correo, o llegaba a
//     plataforma como "cambio en un radio".
//
// El navegador no escribe solicitudes_plataforma: cada paso entra por la
// callable solicitudesPlataforma, que usa ESTAS funciones (copia idéntica en
// functions/src/domain/; un test exige que no diverjan).
(function () {
  "use strict";

  const ESTADOS = {
    pendiente:  { label: "Pendiente de plataforma",     tono: "aviso" },
    devuelta:   { label: "Devuelta: no coincide",       tono: "alerta" },
    procesada:  { label: "Procesada · falta verificar", tono: "info" },
    verificada: { label: "Verificada",                  tono: "listo" },
    hecha:      { label: "Hecha en plataforma",         tono: "listo" },
    no_procede: { label: "No procede",                  tono: "neutro" },
    cancelada:  { label: "Cancelada",                   tono: "neutro" },
  };
  const ABIERTAS = ["pendiente", "devuelta", "procesada"];
  const DE_PLATAFORMA = ["pendiente", "devuelta"];

  // taller:false → no hay nada que programar ni verificar con el radio en
  // mano: al procesarla queda hecha.
  // tono: el color con que la lista distingue el trabajo de un vistazo.
  const TIPOS = {
    crear:       { label: "Crear IDs", taller: true, tono: "crear" },
    cambio:      { label: "Cambio en plataforma", taller: true, tono: "cambio" },
    desconectar: { label: "Desconectar", taller: false, tono: "desconectar" },
    reconectar:  { label: "Reconectar", taller: false, tono: "reconectar" },
    // consola:true → la atiende quien crea las consolas y la verifica Recepción.
    consola:        { label: "Crear consola", taller: false, consola: true, tono: "crear" },
    consola_cambio: { label: "Cambio en consola", taller: false, consola: true, tono: "cambio" },
  };
  const tonoTipo = (s) => (s && TIPOS[s.tipo] && TIPOS[s.tipo].tono) || "crear";
  const OPUESTO = { desconectar: "reconectar", reconectar: "desconectar" };
  // ¿Es de las que llevan hoja de programación (radio, grupos, SIM)? Por tipo:
  // decide cómo se muestra la tabla, no quién la verifica.
  const deProgramacion = (s) => !s || !TIPOS[s.tipo] || TIPOS[s.tipo].taller !== false;
  // Un cambio en radios que están con el cliente: se hace remoto.
  const esRemoto = (s) => !!s && s.tipo === "cambio" && s.remoto === true;
  // ¿La verifica el taller con el radio en mano?
  const vaATaller = (s) => deProgramacion(s) && !esRemoto(s);
  const esDeConsola = (s) => !!s && !!TIPOS[s.tipo] && TIPOS[s.tipo].consola === true;
  // ¿Alguien confirma después que quedó bien? (El taller, o Recepción en las consolas.)
  const seVerifica = (s) => vaATaller(s) || esDeConsola(s);

  // Una consola en la Base PoC: no tiene serial, se guarda con este texto
  // (la misma regla que js/domain/consolasContrato.js).
  const SERIAL_CONSOLA = "CONSOLA";
  const esConsola = (d) => String((d && d.serial) == null ? "" : d.serial).trim().toUpperCase() === SERIAL_CONSOLA;
  // ¿De quién es esta solicitud: de quien crea las consolas, o de plataforma?
  // Crear o cambiar una consola, y también desconectarla o reconectarla: todo
  // lo que es SOLO de consolas va a la misma persona (Alberto, 2026-12-08:
  // "desconectar consola debe venir a mí también"). Sale de la foto de los
  // equipos, no de un campo guardado: vale para las que ya existían.
  const paraConsolas = (s) => {
    if (esDeConsola(s)) return true;
    const eq = (s && Array.isArray(s.equipos)) ? s.equipos : [];
    return eq.length > 0 && eq.every(esConsola);
  };

  const ROLES_PIDE = ["administrador", "recepcion"];
  const ROLES_TALLER = ["tecnico", "tecnico_operativo", "jefe_taller"];

  const MAX_EQUIPOS = 200;
  const MAX_GRUPOS = 80;
  const MAX_RENOMBRES = 20;
  const CLAVE_MIN = 6;
  const CLAVE_MAX = 64;
  // Un cambio en la consola no obliga a guardar usuario y clave: sin ellos no
  // hay botón "Ver usuario y clave", y el correo no puede mandar a buscarlo.
  const SIN_CREDENCIAL = "Con este cambio no se guardaron usuario ni clave: se entra con los de siempre. Si no los tienes, pídeselos a quien hizo el cambio.";
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  // ── texto ───────────────────────────────────────────────────────────────
  const texto = (s, max) => String(s == null ? "" : s).trim().replace(/\s+/g, " ").slice(0, max || 500);
  const correo = (s) => String(s == null ? "" : s).trim().toLowerCase();
  // La misma regla que js/core/serial.js (Serial.norm).
  const serialNorm = (s) => String(s == null ? "" : s).trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
  // Para comparar nombres de grupo: sin mayúsculas, sin acentos, sin espacios dobles.
  const clave = (s) => texto(s, 120).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

  // ── notas con renglones ─────────────────────────────────────────────────
  // Una nota guarda sus renglones (Brenda, 2026-12-18: escribía por párrafos
  // y a plataforma le llegaba un solo bloque). Dentro de cada renglón, los
  // espacios de más se juntan; más de una línea en blanco seguida queda en una.
  const MAX_NOTA = 1500;
  function textoLargo(s, max) {
    return String(s == null ? "" : s).replace(/\r\n?/g, "\n")
      .split("\n").map((l) => l.replace(/[^\S\n]+/g, " ").trim()).join("\n")
      .replace(/\n{3,}/g, "\n\n").trim().slice(0, max || MAX_NOTA).trim();
  }
  // La nota como HTML: párrafos (línea en blanco), saltos de renglón,
  // **negrita**, viñetas ("- ", "• ", "* ") y numeración ("1. ", "2) ").
  // Escapa todo lo demás. `email`: con estilos en línea (el correo no lee CSS).
  const escHtml = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const VINETA = /^[-•*]\s+/;
  const NUMERO = /^(\d{1,3})[.)]\s+/;
  function notaHtml(t, { email = false } = {}) {
    const s = textoLargo(t, 5000);
    if (!s) return "";
    const st = email
      ? { p: ' style="margin:0 0 6px;"', l: ' style="margin:0 0 6px;padding-left:22px;"', li: ' style="margin:0 0 2px;"' }
      : { p: "", l: "", li: "" };
    const linea = (x) => escHtml(x).replace(/\*\*(?=\S)(.+?)\*\*/g, "<b>$1</b>");
    const out = [];
    for (const parrafo of s.split(/\n{2,}/)) {
      let grupo = null;
      const cerrar = () => {
        if (!grupo) return;
        if (grupo.k === "p") out.push(`<p${st.p}>${grupo.items.map(linea).join("<br>")}</p>`);
        else {
          const tag = grupo.k === "ol" ? "ol" : "ul";
          const ini = grupo.k === "ol" && grupo.desde !== 1 ? ` start="${grupo.desde}"` : "";
          out.push(`<${tag}${ini}${st.l}>${grupo.items.map((x) => `<li${st.li}>${linea(x)}</li>`).join("")}</${tag}>`);
        }
        grupo = null;
      };
      for (const l of parrafo.split("\n")) {
        const n = NUMERO.exec(l);
        const k = VINETA.test(l) ? "ul" : n ? "ol" : "p";
        if (!grupo || grupo.k !== k) { cerrar(); grupo = { k, items: [], desde: n ? Number(n[1]) : 1 }; }
        grupo.items.push(k === "ul" ? l.replace(VINETA, "") : k === "ol" ? l.replace(NUMERO, "") : l);
      }
      cerrar();
    }
    return out.join("");
  }
  // La misma nota para la versión de texto del correo: sin los asteriscos.
  const notaPlano = (t) => textoLargo(t, 5000).replace(/\*\*(?=\S)(.+?)\*\*/g, "$1");

  function lista(v, max, largo) {
    const arr = Array.isArray(v) ? v : (typeof v === "string" ? v.split(/[,;\n]/) : []);
    const vistos = new Set();
    const out = [];
    for (const x of arr) {
      const t = texto(x, largo || 60);
      const k = clave(t);
      if (!t || vistos.has(k)) continue;
      vistos.add(k);
      out.push(t);
      if (out.length >= (max || MAX_GRUPOS)) break;
    }
    return out;
  }
  const grupos = (v) => lista(v, MAX_GRUPOS, 60);

  // ── pedir cambia el estado en la Base PoC ───────────────────────────────
  // Desconectar deja el radio inactivo; reconectar, activo. Los motivos son
  // los de "Dar de baja" (js/pages/poc-baja.js; un test exige que coincidan).
  const MOTIVOS_BAJA = [
    { v: "falta_pago", t: "Falta de pago" },
    { v: "devolucion", t: "Devolución o cierre del servicio" },
    { v: "cambio_equipo", t: "Cambio de equipo" },
    { v: "otro", t: "Otro" },
  ];
  const motivoBaja = (v) => (MOTIVOS_BAJA.find((m) => m.v === v) || {}).t || "";
  // El sello de la baja, limpio: { motivo, detalle }.
  function baja(b) {
    const x = b || {};
    return { motivo: MOTIVOS_BAJA.some((m) => m.v === x.motivo) ? x.motivo : "otro", detalle: texto(x.detalle, 120) };
  }
  const ACTIVO_AL_PEDIR = { desconectar: false, reconectar: true };
  // Los radios (o consolas) que cambian de estado al pedirse: los de ficha
  // abierta que todavía no están como van a quedar.
  function cambianDeEstado(tipo, devices) {
    const va = ACTIVO_AL_PEDIR[tipo];
    if (va === undefined) return [];
    return (Array.isArray(devices) ? devices : []).filter((d) => d && d.deleted !== true && (d.activo !== false) !== va);
  }

  // ── quién ───────────────────────────────────────────────────────────────
  // Los correos que atienden la plataforma. Una lista mal guardada (un texto
  // en vez de un arreglo) no habilita a nadie.
  function responsables(config) {
    const l = config && Array.isArray(config.plataforma_responsables) ? config.plataforma_responsables : [];
    return [...new Set(l.map(correo).filter((e) => EMAIL_RE.test(e)))];
  }
  const esResponsable = (yo, config) => !!yo && !!correo(yo.email) && responsables(config).includes(correo(yo.email));
  const esPlataforma = (yo, config) => !!yo && (yo.rol === "administrador" || esResponsable(yo, config));
  const esTaller = (yo) => !!yo && ROLES_TALLER.includes(yo.rol);
  const puedePedir = (yo) => !!yo && ROLES_PIDE.includes(yo.rol);

  // Quién crea las consolas (empresa/config.plataforma_consolas). Vacío =
  // administración. Misma defensa: una lista mal guardada no habilita a nadie.
  function responsablesConsolas(config) {
    const l = config && Array.isArray(config.plataforma_consolas) ? config.plataforma_consolas : [];
    return [...new Set(l.map(correo).filter((e) => EMAIL_RE.test(e)))];
  }
  const esDeConsolas = (yo, config) => !!yo && !!correo(yo.email) && responsablesConsolas(config).includes(correo(yo.email));
  // Quién prepara los SIM Cards de una programación
  // (empresa/config.plataforma_sims). Vacío = quien tenga el rol de inventario.
  function responsablesSims(config) {
    const l = config && Array.isArray(config.plataforma_sims) ? config.plataforma_sims : [];
    return [...new Set(l.map(correo).filter((e) => EMAIL_RE.test(e)))];
  }
  // Quién recibe copia de TODOS los avisos de las solicitudes (lo pedido y lo
  // que responde plataforma), para seguir las gestiones sin que nadie se los
  // reenvíe (Brenda, 2026-12-18). empresa/config.plataforma_avisos_copia;
  // vacío = nadie.
  function copiasAvisos(config) {
    const l = config && Array.isArray(config.plataforma_avisos_copia) ? config.plataforma_avisos_copia : [];
    return [...new Set(l.map(correo).filter((e) => EMAIL_RE.test(e)))];
  }
  // ¿Puede esta persona atender (procesar, responder "no procede") ESTA solicitud?
  const atiende = (s, yo, config) => (paraConsolas(s)
    ? !!yo && (yo.rol === "administrador" || esDeConsolas(yo, config))
    : esPlataforma(yo, config));

  // Quién ve el usuario y la clave de una consola: administración, quien crea
  // las consolas, los lectores de la bóveda (poc_claves_lectores) y QUIEN LA
  // PIDIÓ. No un rol entero: quien la pidió es quien entra a verificarla.
  function puedeVerCredencial(s, yo, config) {
    if (!s || !yo || !esDeConsola(s) || !s.credencial) return false;
    if (yo.rol === "administrador" || esDeConsolas(yo, config)) return true;
    const lectores = config && Array.isArray(config.poc_claves_lectores) ? config.poc_claves_lectores.map(correo) : [];
    if (correo(yo.email) && lectores.includes(correo(yo.email))) return true;
    return !!yo.uid && !!s.pedida && s.pedida.por_uid === yo.uid;
  }

  // El usuario y la clave que deja quien crea la consola. Solo la forma: el
  // servidor los cifra. → { errores, credencial: { usuario, clave } | null }
  // (null = no escribió ninguno de los dos).
  function credencial(c) {
    const x = c || {};
    const usuario = String(x.usuario == null ? "" : x.usuario).trim();
    const clave0 = String(x.clave == null ? "" : x.clave);
    const clave = clave0.trim();
    if (!usuario && !clave) return { errores: [], credencial: null };
    const errores = [];
    if (!usuario) errores.push("Falta el usuario de la consola.");
    else if (usuario.length > 60 || /\s/.test(usuario)) errores.push("El usuario de la consola va sin espacios y con 60 caracteres como máximo.");
    if (!clave) errores.push("Falta la clave de la consola.");
    else if (clave.length < CLAVE_MIN || clave.length > CLAVE_MAX) errores.push(`La clave de la consola lleva entre ${CLAVE_MIN} y ${CLAVE_MAX} caracteres.`);
    else if (/\s/.test(clave)) errores.push("La clave de la consola va sin espacios.");
    return { errores, credencial: errores.length ? null : { usuario, clave } };
  }

  // ── la foto del equipo ──────────────────────────────────────────────────
  const gpsDe = (v) => v === true || /^(s[ií]|true|1|activo)$/i.test(String(v == null ? "" : v).trim());

  function equipo(d) {
    d = d || {};
    return {
      device_id: texto(d.device_id || d.id, 64),
      serial: texto(d.serial, 40),
      unit_id: texto(d.unit_id, 24),
      radio_name: texto(d.radio_name, 60),
      modelo: texto(d.modelo_label || d.modelo, 60),
      ip: texto(d.ip, 80),
      gps: gpsDe(d.gps),
      grupos: grupos(d.grupos),
      // Una ficha cerrada ya soltó el SIM: queda el que tenía al cerrarse.
      sim: texto(d.sim_number || (d.cierre && d.cierre.sim_number), 30),
      // La telefónica y el teléfono del SIM (la etiqueta de entrega, y quien
      // prepara los SIM Cards), y las notas de la ficha.
      operador: texto(d.operador || (d.cierre && d.cierre.operador), 30),
      telefono: texto(d.sim_phone || (d.cierre && d.cierre.sim_phone), 20),
      notas: texto(d.notas, 300),
    };
  }

  // La foto, al día con la ficha de la Base PoC: el SIM, la telefónica y el
  // teléfono que se asignaron DESPUÉS de pedir (Brenda, 2026-12-18: se pide
  // la programación antes de tener el SIM para no frenar al taller, y la
  // etiqueta salía sin él). Manda la ficha viva; de una cerrada solo se toma
  // lo que a la foto le falte. No cambia la solicitud: es para mostrar.
  //   → la foto, con `sim_al_dia: true` si el SIM salió de la ficha.
  function alDia(e, ficha) {
    if (!e || !ficha) return e;
    const f = equipo(ficha);
    const viva = ficha.deleted !== true;
    const toma = (k) => (viva && f[k] ? f[k] : (e[k] || f[k] || ""));
    const r = { ...e, sim: toma("sim"), operador: toma("operador"), telefono: toma("telefono"), notas: e.notas || f.notas || "" };
    if (r.sim && r.sim !== (e.sim || "")) r.sim_al_dia = true;
    return r;
  }

  // ¿Otra ficha VIVA usa el Unit ID de esta ficha cerrada, en el mismo
  // servidor? (El técnico le puso al radio nuevo el ID del que volvió.)
  // Desconectarlo dejaría a ese radio sin servicio. → esa ficha, o null.
  function reusaElId(cerrada, fichas) {
    const u = texto(cerrada && cerrada.unit_id, 24);
    if (!u) return null;
    const ip = texto(cerrada.ip, 80).toLowerCase();
    return (fichas || []).find((f) => f && f.id !== cerrada.id && f.deleted !== true && texto(f.unit_id, 24) === u
      && (!ip || !texto(f.ip, 80) || texto(f.ip, 80).toLowerCase() === ip)) || null;
  }

  // Arma la solicitud a partir de los registros de la Base PoC.
  //   datos    { tipo, nota }   (+ sistema, gestion_id, origen: solo el servidor)
  //   devices  [{ id, cliente_id, cliente_nombre, serial, unit_id, … }]
  // Devuelve { errores: [..], doc } — doc solo sirve si no hay errores.
  // Los grupos pedidos para una consola que todavía no tiene: sin vacíos ni
  // repetidos (sin importar mayúsculas ni tildes), hasta MAX_GRUPOS_AGREGAR.
  const MAX_GRUPOS_AGREGAR = 60;
  function gruposPorAgregar(pedidos, consola) {
    const tiene = new Set(((consola && consola.grupos) || []).map(clave));
    const vistos = new Set();
    return (Array.isArray(pedidos) ? pedidos : []).map((g) => texto(g, 80)).filter((g) => {
      const k = clave(g);
      if (!g || tiene.has(k) || vistos.has(k)) return false;
      vistos.add(k);
      return true;
    }).slice(0, MAX_GRUPOS_AGREGAR);
  }

  function armar(datos, devices) {
    const d = datos || {};
    const errores = [];
    const tipo = TIPOS[d.tipo] ? d.tipo : "";
    if (!tipo) errores.push("Di qué se le pide a plataforma.");
    const vivos = (Array.isArray(devices) ? devices : []).filter(Boolean);
    if (!vivos.length) errores.push("Marca al menos un radio de la Base PoC.");
    if (vivos.length > MAX_EQUIPOS) errores.push(`Una solicitud lleva hasta ${MAX_EQUIPOS} radios: divídela en dos.`);
    // De una ficha cerrada (el radio volvió) solo se pide la desconexión: el
    // app solo, al entregarse un reemplazo, y Recepción después de una
    // devolución (Brenda, 2026-12-18). Crear, cambiar o reconectar, no.
    if (!d.sistema && tipo !== "desconectar" && vivos.some((x) => x.deleted === true)) {
      errores.push("Uno de los radios marcados tiene la ficha cerrada en la Base PoC: de una ficha cerrada solo se pide la desconexión.");
    }

    const cid = (x) => texto(x.cliente_id, 64) || `nombre:${clave(x.cliente_nombre || x.cliente)}`;
    const clientes = new Set(vivos.map(cid));
    if (clientes.size > 1) errores.push("Una solicitud es de un solo cliente: marca radios del mismo cliente.");

    const equipos = vivos.slice(0, MAX_EQUIPOS).map(equipo);
    const ids = new Set(equipos.map((e) => e.device_id));
    if (ids.size !== equipos.length) errores.push("Hay un radio repetido en la selección.");
    if (tipo === "crear") {
      const sinId = equipos.filter((e) => !e.unit_id);
      if (sinId.length) errores.push(`${plural(sinId.length, "radio no tiene", "radios no tienen")} Unit ID en la Base PoC (${sinId.slice(0, 3).map((e) => e.serial || "sin serial").join(", ")}${sinId.length > 3 ? "…" : ""}): ponlo antes de pedir.`);
    }
    const nota = textoLargo(d.nota);
    if (tipo === "cambio" && !nota) errores.push("Escribe qué hay que cambiar en plataforma.");
    // Las consolas no son radios: van aparte, una por solicitud, a quien las crea.
    const consolas = vivos.filter(esConsola).length;
    // Grupos que se le agregan a una consola que ya existe: solo los que
    // todavía no tiene. A una consola se le agregan grupos, no IDs.
    const pideGrupos = Array.isArray(d.grupos_agregar) && d.grupos_agregar.some((g) => texto(g, 80));
    const gruposAgregar = pideGrupos ? gruposPorAgregar(d.grupos_agregar, vivos[0]) : [];
    if (pideGrupos) {
      if (tipo !== "consola_cambio") errores.push("Agregarle grupos a una consola es un cambio en la consola.");
      else if (!gruposAgregar.length) errores.push("La consola ya tiene esos grupos en la Base PoC.");
    }
    if (TIPOS[tipo] && TIPOS[tipo].consola) {
      if (consolas !== vivos.length) errores.push("Eso no es una consola: los radios se piden con \"Crear IDs\".");
      else if (vivos.length > 1) errores.push("Cada consola va en su propia solicitud.");
      if (tipo === "consola_cambio" && !nota && !pideGrupos) errores.push("Marca los grupos que se le agregan a la consola, o escribe qué hay que cambiar.");
    } else if ((tipo === "crear" || tipo === "cambio") && consolas) {
      errores.push("Las consolas se piden aparte: márcalas solas y elige \"Crear consola\".");
    } else if (OPUESTO[tipo] && consolas && consolas !== vivos.length) {
      // Las atienden personas distintas: los radios, plataforma; las consolas, quien las crea.
      errores.push(`Las consolas se ${tipo === "reconectar" ? "reconectan" : "desconectan"} en su propia solicitud: pide los radios por un lado y las consolas por otro.`);
    }

    const p = vivos[0] || {};
    const unico = (campo) => {
      const s = new Set(vivos.map((x) => texto(x[campo], 80)).filter(Boolean));
      return s.size === 1 ? [...s][0] : "";
    };
    const o = d.sistema && d.origen ? d.origen : null;
    const doc = {
      tipo,
      // Solo los cambios: los radios están con el cliente, no pasa por el taller.
      ...(tipo === "cambio" && d.remoto === true ? { remoto: true } : {}),
      cliente_id: texto(p.cliente_id, 64),
      cliente_nombre: texto(p.cliente_nombre || p.cliente, 160),
      gestion_id: (d.sistema && texto(d.gestion_id, 64)) || unico("gestion_id"),
      contrato_id: unico("contrato_id"),
      contrato_doc_id: unico("contrato_doc_id"),
      nota,
      equipos,
      n_equipos: equipos.length,
      device_ids: equipos.map((e) => e.device_id),
      // "CONSOLA" no es un serial: no sirve para encontrar la solicitud desde una orden.
      seriales_norm: [...new Set(equipos.map((e) => serialNorm(e.serial)).filter((n) => n && n !== SERIAL_CONSOLA))],
    };
    if (gruposAgregar.length && tipo === "consola_cambio") doc.grupos_agregar = gruposAgregar;
    // De dónde salió, cuando la pidió el app (la entrega de un reemplazo).
    if (o) doc.origen = { tipo: texto(o.tipo, 30), gestion_id: texto(o.gestion_id, 64), orden_id: texto(o.orden_id, 64) };
    return { errores, doc };
  }

  // ── lectura de una solicitud ────────────────────────────────────────────
  const numero = (n) => `PL-${String(Math.max(0, Number(n) || 0)).padStart(4, "0")}`;
  const nEquipos = (s) => (s && Array.isArray(s.equipos) ? s.equipos.length : 0);
  // Grupos que se le agregan a la consola (solo "cambio en consola").
  const gruposAgregarDe = (s) => (s && Array.isArray(s.grupos_agregar) ? s.grupos_agregar : []);
  const nAgregar = (s) => gruposAgregarDe(s).length;
  // Los grupos de la consola después de agregarle los pedidos, o null si ya
  // los tenía todos (no hay nada que escribir en su ficha).
  function gruposConsolaTras(consola, s) {
    const actuales = ((consola && consola.grupos) || []).filter((g) => texto(g, 80));
    const tiene = new Set(actuales.map(clave));
    const nuevos = gruposAgregarDe(s).filter((g) => texto(g, 80) && !tiene.has(clave(g)));
    if (!nuevos.length) return null;
    return [...actuales, ...nuevos];
  }
  // Los grupos del cliente que se le pueden agregar a la consola: los del
  // catálogo y los que usan sus radios vivos, menos los que ya tiene.
  function gruposParaConsola(consola, devices, catalogo) {
    const tiene = new Set(((consola && consola.grupos) || []).map(clave));
    const vistos = new Map();
    const sumar = (g) => { const t = texto(g, 80); if (t && !tiene.has(clave(t)) && !vistos.has(clave(t))) vistos.set(clave(t), t); };
    (catalogo || []).forEach(sumar);
    (devices || []).forEach((x) => { if (x && x.deleted !== true && !esConsola(x)) (x.grupos || []).forEach(sumar); });
    return [...vistos.values()].sort((a, b) => a.localeCompare(b, "es"));
  }

  // "Crear 9 IDs" · "Cambio en 3 radios" · "Desconectar 16 radios"
  function titulo(s) {
    const n = nEquipos(s);
    if (s && s.tipo === "cambio") return `Cambio${esRemoto(s) ? " remoto" : ""} en ${plural(n, "radio", "radios")}`;
    const cosa = paraConsolas(s) ? plural(n, "consola", "consolas") : plural(n, "radio", "radios");
    if (s && s.tipo === "desconectar") return `Desconectar ${cosa}`;
    if (s && s.tipo === "reconectar") return `Reconectar ${cosa}`;
    if (s && s.tipo === "consola") return "Crear consola";
    if (s && s.tipo === "consola_cambio") return nAgregar(s) ? `Agregar ${plural(nAgregar(s), "grupo", "grupos")} a la consola` : "Cambio en consola";
    return `Crear ${plural(n, "ID", "IDs")}`;
  }

  // Todos los grupos que aparecen en la solicitud, sin repetir, en orden.
  function gruposDe(s) {
    const todos = [];
    for (const e of (s && s.equipos) || []) for (const g of e.grupos || []) todos.push(g);
    return lista(todos, 500, 60);
  }

  // ¿Todos los radios llevan los mismos grupos? (Es lo normal en un lote.)
  function gruposIguales(s) {
    const eq = (s && s.equipos) || [];
    if (eq.length < 2) return true;
    const firma = (e) => (e.grupos || []).map(clave).sort().join("|");
    const f0 = firma(eq[0]);
    return eq.every((e) => firma(e) === f0);
  }

  const servidores = (s) => [...new Set(((s && s.equipos) || []).map((e) => e.ip).filter(Boolean))];
  const modelos = (s) => [...new Set(((s && s.equipos) || []).map((e) => e.modelo).filter(Boolean))];

  // "9 radios · HYT-P50 · 22 grupos · main.cecomunica.net"
  function resumen(s) {
    const n = nEquipos(s);
    const g = gruposDe(s).length;
    const m = modelos(s);
    const modelo = m.length === 1 ? m[0] : (m.length ? plural(m.length, "modelo", "modelos") : "");
    // Una consola: su nombre, cuántos grupos ve y en qué servidor.
    if (esDeConsola(s)) {
      const c = ((s && s.equipos) || [])[0] || {};
      return [c.radio_name || c.unit_id, g ? plural(g, "grupo", "grupos") : "sin grupos", servidores(s).join(" y "),
        nAgregar(s) ? `${plural(nAgregar(s), "grupo", "grupos")} por agregar` : ""].filter(Boolean).join(" · ");
    }
    // Desconectar o reconectar consolas: cuáles son.
    if (paraConsolas(s)) {
      const nombres = ((s && s.equipos) || []).map((c) => c.radio_name || c.unit_id).filter(Boolean);
      return [nombres.slice(0, 3).join(", ") + (nombres.length > 3 ? ` y ${nombres.length - 3} más` : ""), servidores(s).join(" y ")].filter(Boolean).join(" · ");
    }
    // Desconectar o reconectar: el título ya dice cuántos, y los grupos no cuentan.
    if (!deProgramacion(s)) return [modelo, servidores(s).join(" y ")].filter(Boolean).join(" · ");
    return [plural(n, "radio", "radios"), m.length === 1 ? m[0] : (m.length ? plural(m.length, "modelo", "modelos") : ""),
      g ? plural(g, "grupo", "grupos") : "sin grupos", servidores(s).join(" y ")].filter(Boolean).join(" · ");
  }

  // A quién espera.
  function esperaA(s) {
    if (!s) return "";
    if (esDeConsola(s)) {
      if (s.estado === "pendiente") return "Espera a quien crea las consolas";
      if (s.estado === "devuelta") return "Espera a quien crea las consolas: Recepción dice que no coincide";
      if (s.estado === "procesada") return "Espera a Recepción: entrar a la consola y verificar";
      return "";
    }
    if (paraConsolas(s) && s.estado === "pendiente") return "Espera a quien crea las consolas";
    if (s.estado === "pendiente") return "Espera a plataforma";
    if (s.estado === "devuelta") return "Espera a plataforma: Taller dice que no coincide";
    if (s.estado === "procesada") return "Espera a Taller: programar y verificar";
    return "";
  }

  // Qué le dice la hoja de programación al técnico, según el estado.
  function paraTaller(s) {
    if (!s) return { tono: "neutro", texto: "" };
    const n = s.numero || "";
    if (s.estado === "pendiente") return { tono: "aviso", texto: `Plataforma todavía no ha procesado la solicitud ${n}. Puedes programar, pero el radio no va a entrar hasta que la procese.` };
    if (s.estado === "devuelta") return { tono: "alerta", texto: `Devuelta a plataforma (${n}): se espera la corrección.` };
    if (s.estado === "procesada") return { tono: "info", texto: `Plataforma ya procesó la solicitud ${n}. Programa y confirma, con el radio en mano, que coincide.` };
    if (s.estado === "verificada") return { tono: "listo", texto: `Verificada${s.verificada && s.verificada.por_nombre ? ` por ${s.verificada.por_nombre}` : ""} (${n}).` };
    if (s.estado === "no_procede") return { tono: "neutro", texto: `Plataforma respondió que no procede (${n})${s.no_procede_motivo ? `: ${s.no_procede_motivo}` : "."}` };
    return { tono: "neutro", texto: `Solicitud ${n} cancelada.` };
  }

  // ── qué puede hacer cada quien ──────────────────────────────────────────
  function acciones(s, yo, config) {
    const out = [];
    if (!s || !yo || !ESTADOS[s.estado]) return out;
    const admin = yo.rol === "administrador";
    if (DE_PLATAFORMA.includes(s.estado)) {
      if (atiende(s, yo, config)) out.push("procesar", "no_procede");
      if (puedePedir(yo)) out.push("cancelar");
    } else if (s.estado === "procesada" && esDeConsola(s)) {
      // La consola la verifica (o la devuelve) Recepción, entrando a ella.
      if (puedePedir(yo)) out.push("verificar", "devolver");
    } else if (s.estado === "procesada") {
      if (esTaller(yo) || admin) out.push("verificar");
      if (esTaller(yo) || puedePedir(yo)) out.push("devolver");
    }
    // Un cambio que resultó ser de radios que están con el cliente: quien
    // pide lo dice, y deja de esperar al taller.
    if (s.tipo === "cambio" && !esRemoto(s) && ABIERTAS.includes(s.estado) && puedePedir(yo)) out.push("remoto");
    return out;
  }

  // ¿Le toca a esta persona? (Administración puede procesar, pero solo "le
  // toca" cuando nadie atiende la plataforma: si no, su lista sería la de otro.)
  function meToca(s, yo, config) {
    if (!s || !yo) return false;
    if (paraConsolas(s)) {
      if (DE_PLATAFORMA.includes(s.estado)) {
        return esDeConsolas(yo, config) || (yo.rol === "administrador" && !responsablesConsolas(config).length);
      }
      if (s.estado === "procesada" && !esDeConsola(s)) return false;
      if (s.estado === "procesada") return yo.rol === "recepcion" || (!!yo.uid && !!s.pedida && s.pedida.por_uid === yo.uid);
      return false;
    }
    if (DE_PLATAFORMA.includes(s.estado)) {
      if (esResponsable(yo, config)) return true;
      return yo.rol === "administrador" && !responsables(config).length;
    }
    if (s.estado === "procesada") return esTaller(yo);
    return false;
  }

  // ── lo que escribe quien responde ───────────────────────────────────────
  // Corrección de plataforma al procesar: "el grupo se llama GENERAL PD".
  //   { nota, renombres: [{ de, a }] }  →  limpio, o null si viene vacío.
  function correccion(c) {
    const x = c || {};
    const nota = textoLargo(x.nota);
    const vistos = new Set();
    const renombres = [];
    for (const r of Array.isArray(x.renombres) ? x.renombres : []) {
      const de = texto(r && r.de, 60);
      const a = texto(r && r.a, 60);
      if (!de || !a || de === a || vistos.has(clave(de))) continue;
      vistos.add(clave(de));
      renombres.push({ de, a });
      if (renombres.length >= MAX_RENOMBRES) break;
    }
    return nota || renombres.length ? { nota, renombres } : null;
  }

  // Aplica los renombres a una lista de grupos (si ya tenía el nombre nuevo,
  // no lo duplica). Devuelve { grupos, cambio }.
  function renombrar(lista0, renombres) {
    const mapa = new Map((renombres || []).map((r) => [clave(r.de), r.a]));
    let cambio = false;
    const nuevos = (Array.isArray(lista0) ? lista0 : []).map((g) => {
      const a = mapa.get(clave(g));
      if (a === undefined || a === g) return g;
      cambio = true;
      return a;
    });
    return { grupos: grupos(nuevos), cambio };
  }

  // Lo que el taller encontró distinto, con el radio en mano.
  //   { seriales: [] (vacío = todos), faltan: [], sobran: [], nota }
  // Devuelve { errores, dif }.
  function diferencias(d, s) {
    const x = d || {};
    const deLaSol = new Map(((s && s.equipos) || []).map((e) => [serialNorm(e.serial), e.serial]));
    const seriales = [...new Set((Array.isArray(x.seriales) ? x.seriales : []).map(serialNorm).filter((n) => deLaSol.has(n)))]
      .map((n) => deLaSol.get(n));
    const dif = {
      seriales: seriales.length === deLaSol.size ? [] : seriales,
      faltan: grupos(x.faltan),
      sobran: grupos(x.sobran),
      nota: textoLargo(x.nota),
    };
    const errores = [];
    if (!dif.faltan.length && !dif.sobran.length && !dif.nota) errores.push("Di qué no coincide: los grupos que faltan, los que sobran, o escríbelo.");
    return { errores, dif };
  }

  // "Faltan 14: A, B… · Sobran 2: X, Y · En: 2 radios · nota"
  function textoDiferencias(dif) {
    if (!dif) return "";
    const partes = [];
    if ((dif.faltan || []).length) partes.push(`${dif.faltan.length === 1 ? "Falta" : `Faltan ${dif.faltan.length}`}: ${dif.faltan.join(", ")}`);
    if ((dif.sobran || []).length) partes.push(`${dif.sobran.length === 1 ? "Sobra" : `Sobran ${dif.sobran.length}`}: ${dif.sobran.join(", ")}`);
    if ((dif.seriales || []).length) partes.push(`En ${plural(dif.seriales.length, "radio", "radios")}: ${dif.seriales.join(", ")}`);
    if (dif.nota) partes.push(dif.nota);
    return partes.join(" · ");
  }

  function textoCorreccion(c) {
    if (!c) return "";
    const partes = (c.renombres || []).map((r) => `El grupo "${r.de}" se llama "${r.a}"`);
    if (c.nota) partes.push(c.nota);
    return partes.join(" · ");
  }

  // ── el paso ─────────────────────────────────────────────────────────────
  // Decide el cambio, sin fechas ni base de datos. Lanza Error (con el texto
  // para la persona) si no se puede.
  //   → { estado, historial: { accion, nota }, equipos?, campos }
  // `campos`: lo demás que cambia en el documento (el servidor le pone la
  // firma y la hora a los que valen `true` en `firmar`).
  function mover(s, accion, datos, yo, config) {
    if (!s) throw new Error("Esa solicitud ya no existe.");
    if (!acciones(s, yo, config).includes(accion)) {
      throw new Error(ABIERTAS.includes(s.estado)
        ? "Ese paso no te toca a ti, o la solicitud ya cambió. Recarga la lista."
        : "Esa solicitud ya está cerrada.");
    }
    const d = datos || {};
    if (accion === "procesar" && esDeConsola(s)) {
      // Crear la consola exige dejar el usuario y la clave la primera vez;
      // después (un cambio, o tras un "no coincide") solo si cambiaron.
      const { errores, credencial: cred } = credencial(d.credencial);
      if (errores.length) throw new Error(errores[0]);
      if (!cred && s.tipo === "consola" && !s.credencial) {
        throw new Error("Deja el usuario y la clave de la consola: quedan en la bóveda y quien la pidió los ve desde la solicitud.");
      }
      const nota = textoLargo(d.correccion && d.correccion.nota);
      // El historial dice QUE se guardaron, nunca cuáles son.
      const dicho = [cred ? (s.credencial ? "usuario y clave nuevos, en la bóveda" : "usuario y clave en la bóveda") : "", nota].filter(Boolean).join(" · ");
      return { estado: "procesada", firmar: "procesada", historial: { accion: "procesada", nota: dicho },
        campos: { correccion: nota ? { nota, renombres: [] } : null }, credencial: cred };
    }
    if (accion === "remoto") {
      // Los radios están con el cliente. Si plataforma ya la había procesado,
      // no queda nada por hacer: hecha. Si no, sigue esperando a plataforma y
      // al procesarla quedará hecha.
      const nota = textoLargo(d.nota);
      const ya = s.estado === "procesada";
      return { estado: ya ? "hecha" : s.estado, firmar: "remota",
        historial: { accion: ya ? "hecha: cambio remoto, sin verificación de Taller" : "cambio remoto: los radios están con el cliente", nota },
        campos: { remoto: true } };
    }
    if (accion === "procesar" && esRemoto(s)) {
      // Un cambio remoto: no hay taller que verifique. Queda hecho.
      const nota = textoLargo(d.correccion && d.correccion.nota);
      return { estado: "hecha", firmar: "procesada", historial: { accion: "cambio hecho en plataforma", nota },
        campos: { correccion: nota ? { nota, renombres: [] } : null } };
    }
    if (accion === "procesar" && !vaATaller(s)) {
      // Desconectar o reconectar: no hay taller que verifique. Queda hecha.
      const nota = textoLargo(d.correccion && d.correccion.nota);
      return { estado: "hecha", firmar: "procesada",
        historial: { accion: `${s.tipo === "reconectar" ? "reconectad" : "desconectad"}${paraConsolas(s) ? "a" : "o"}s en plataforma`, nota },
        campos: { correccion: nota ? { nota, renombres: [] } : null } };
    }
    if (accion === "procesar") {
      const c = correccion(d.correccion);
      const r = { estado: "procesada", firmar: "procesada", historial: { accion: "procesada", nota: textoCorreccion(c) }, campos: { correccion: c } };
      if (c && c.renombres.length) {
        r.equipos = (s.equipos || []).map((e) => ({ ...e, grupos: renombrar(e.grupos, c.renombres).grupos }));
      }
      return r;
    }
    if (accion === "no_procede") {
      const motivo = textoLargo(d.motivo);
      if (!motivo) throw new Error("Escribe por qué no procede: es lo que lee quien la pidió.");
      return { estado: "no_procede", firmar: "cerrada", historial: { accion: "no procede", nota: motivo }, campos: { no_procede_motivo: motivo } };
    }
    if (accion === "verificar") {
      const nota = textoLargo(d.nota);
      return { estado: "verificada", firmar: "verificada", historial: { accion: "verificada", nota }, campos: {} };
    }
    if (accion === "devolver") {
      const { errores, dif } = diferencias(d.diferencias, s);
      if (errores.length) throw new Error(errores[0]);
      return { estado: "devuelta", firmar: "devuelta", historial: { accion: "devuelta: no coincide", nota: textoDiferencias(dif) },
        campos: { diferencias: dif, vueltas: (Number(s.vueltas) || 0) + 1 } };
    }
    if (accion === "cancelar") {
      const motivo = textoLargo(d.motivo);
      return { estado: "cancelada", firmar: "cerrada", historial: { accion: "cancelada", nota: motivo }, campos: { cancelada_motivo: motivo } };
    }
    throw new Error("Acción desconocida.");
  }

  // ── desconectar y reconectar: lo que ya estaba pedido ───────────────────
  // Frente a un pedido nuevo de desconectar o reconectar, qué hacer con lo
  // que plataforma todavía no ha atendido de esos mismos radios:
  //   · ya pedido igual        → esos radios no se piden otra vez (`saltar`)
  //   · pedido lo CONTRARIO y este pedido lo cubre entero → aquella solicitud
  //     se cancela y esos radios tampoco se piden: quedan como estaban
  //     (se dio de baja por falta de pago y el cliente pagó antes de que
  //     plataforma los desconectara)
  //   · lo contrario, a medias → se pide igual y se deja dicho (`parciales`)
  //   → { saltar: [device_id], cancelar: [sol], ya: [numero], parciales: [{ numero, n }] }
  function cruzar(tipo, deviceIds, abiertas) {
    const ids = new Set(deviceIds || []);
    const saltar = new Set();
    const cancelar = [];
    const ya = [];
    const parciales = [];
    for (const s of abiertas || []) {
      if (!s || s.estado !== "pendiente" || vaATaller(s)) continue;
      const suyos = (s.equipos || []).map((e) => e.device_id);
      const comunes = suyos.filter((id) => ids.has(id));
      if (!comunes.length) continue;
      if (s.tipo === tipo) {
        comunes.forEach((id) => saltar.add(id));
        ya.push(s.numero || "");
      } else if (s.tipo === OPUESTO[tipo]) {
        if (comunes.length === suyos.length) {
          cancelar.push(s);
          comunes.forEach((id) => saltar.add(id));
        } else {
          parciales.push({ numero: s.numero || "", n: comunes.length });
        }
      }
    }
    return { saltar: [...saltar], cancelar, ya, parciales };
  }

  // Por qué se cancela sola una solicitud al pedirse lo contrario.
  function motivoCruce(tipoNuevo) {
    return tipoNuevo === "reconectar"
      ? "Se reconectaron en la Base PoC antes de que se atendiera esta desconexión. Si ya los habías desconectado en plataforma, vuelve a conectarlos."
      : "Se dieron de baja en la Base PoC antes de que se atendiera esta reconexión. Si ya los habías reconectado en plataforma, desconéctalos.";
  }

  // ── crear, cambiar: lo que ya estaba pedido ─────────────────────────────
  // Un radio con una solicitud que plataforma no ha atendido admite OTRA
  // distinta (Brenda, 2026-12-18: pidió renombrar un radio y después no pudo
  // meterlo en un grupo con los demás; tuvo que sacarlo y decirlo en la
  // nota). Solo se frena lo repetido: crear el mismo ID dos veces, o pedir
  // la misma consola. Lo demás pasa, y la nueva dice en su nota qué otra
  // sigue sin atender, para que plataforma las haga en orden.
  // (Desconectar y reconectar se cruzan aparte: `cruzar`.)
  //   → { choca: { sol, equipo } | null, otras: [{ numero, titulo, n, serial }] }
  function pendientes(tipo, deviceIds, abiertas) {
    const ids = new Set(deviceIds || []);
    const deConsola = esDeConsola({ tipo });
    let choca = null;
    const otras = [];
    for (const s of abiertas || []) {
      if (!s || !DE_PLATAFORMA.includes(s.estado)) continue;
      // Cada familia contra la suya: una consola pendiente no frena un radio.
      if (deConsola ? !esDeConsola(s) : !deProgramacion(s)) continue;
      const comunes = (s.equipos || []).filter((e) => ids.has(e.device_id));
      if (!comunes.length) continue;
      if (deConsola || (tipo === "crear" && s.tipo === "crear")) {
        if (!choca) choca = { sol: s, equipo: comunes[0] };
        continue;
      }
      otras.push({ numero: s.numero || "", titulo: titulo(s), n: comunes.length, serial: comunes[0].serial || comunes[0].unit_id || "" });
    }
    return { choca, otras };
  }
  // "Ojo: el radio 24522A0601 también está en PL-0021 (Cambio en 1 radio), sin atender."
  const textoPendientes = (otras) => (otras || []).map((o) => `Ojo: ${o.n === 1 ? `el radio ${o.serial} también está` : `${o.n} de estos radios también están`} en ${o.numero} (${o.titulo}), sin atender.`);

  // ── la hoja de programación de una orden ────────────────────────────────
  const msDe = (t) => (t && typeof t.toMillis === "function" ? t.toMillis() : (t instanceof Date ? t.getTime() : Number(t) || 0));
  // De varias solicitudes, la que manda para cada serial: la más reciente que
  // no esté cancelada. Devuelve Map(serial_norm → { sol, equipo }).
  function hojaPorSerial(sols) {
    const orden = [...(sols || [])].filter((s) => s && s.estado !== "cancelada" && vaATaller(s))
      .sort((a, b) => msDe(b.created_at) - msDe(a.created_at));
    const mapa = new Map();
    for (const s of orden) {
      for (const e of s.equipos || []) {
        const n = serialNorm(e.serial);
        if (n && !mapa.has(n)) mapa.set(n, { sol: s, equipo: e });
      }
    }
    return mapa;
  }

  // Lo que la orden enseña de sus seriales: TODAS las solicitudes que siguen
  // abiertas (un radio puede tener dos: el nombre y un grupo) y, para el
  // serial que no tiene ninguna abierta, la última que se le hizo. De la más
  // vieja a la más nueva. → [{ sol, seriales: [serial como en la foto], norms: Set }]
  function hojaDeOrden(sols, seriales) {
    const de = new Set((seriales || []).map(serialNorm).filter(Boolean));
    const porSol = new Map();
    const poner = (s, e) => {
      const n = serialNorm(e.serial);
      if (!porSol.has(s.id)) porSol.set(s.id, { sol: s, seriales: [], norms: new Set() });
      const g = porSol.get(s.id);
      if (!g.norms.has(n)) { g.norms.add(n); g.seriales.push(e.serial); }
    };
    const conAbierta = new Set();
    for (const s of (sols || []).filter((x) => x && vaATaller(x) && ABIERTAS.includes(x.estado))) {
      for (const e of s.equipos || []) {
        const n = serialNorm(e.serial);
        if (n && de.has(n)) { poner(s, e); conAbierta.add(n); }
      }
    }
    const ultima = hojaPorSerial(sols);
    for (const n of de) {
      if (conAbierta.has(n)) continue;
      const h = ultima.get(n);
      if (h) poner(h.sol, h.equipo);
    }
    return [...porSol.values()].sort((a, b) => msDe(a.sol.created_at) - msDe(b.sol.created_at));
  }

  // ── las etiquetas de entrega ────────────────────────────────────────────
  // Una por radio, con los campos de la plantilla del taller (Empresa, Serial,
  // Nombre, Telefónica, SIM Card). `solo`: los seriales de una orden.
  function etiquetas(s, solo) {
    const set = Array.isArray(solo) && solo.length ? new Set(solo.map(serialNorm)) : null;
    return ((s && s.equipos) || [])
      .filter((e) => !esConsola(e) && (!set || set.has(serialNorm(e.serial))))
      .map((e) => ({
        empresa: texto(s.cliente_nombre, 160), serial: e.serial || "", nombre: e.radio_name || "",
        telefonica: e.operador || "", sim: e.sim || "", unit_id: e.unit_id || "",
      }));
  }

  // ── el correo ───────────────────────────────────────────────────────────
  // Un aviso con el enlace: el trabajo se hace en el app, pero el correo
  // queda de respaldo. Por eso TODOS llevan la tabla de equipos, quién la
  // pidió y qué dijo (Brenda, 2026-12-11: "Víctor ya desconectó el radio de
  // SEPROSA" no decía cuál).
  //   paso: "pedida" | "procesada" | "hecha" | "devuelta" | "no_procede" | "cancelada"
  //         | "remota" (un cambio que esperaba al taller y resultó ser remoto)
  //   → { para: [..], cc: [..], asunto, intro, lineas: [..], tabla, cta } | null
  // `para`/`cc` son papeles ("plataforma", "consolas", "taller", "pidio",
  // "sims"): el servidor los convierte en correos. El usuario y la clave de
  // una consola NUNCA entran aquí.
  function aviso(paso, s, quien) {
    if (!s) return null;
    const cliente = s.cliente_nombre || "cliente sin nombre";
    const base = `${s.numero || ""} · ${cliente}`;
    const ref = [s.gestion_id ? `gestión ${s.gestion_id}` : "", s.contrato_id ? `contrato ${s.contrato_id}` : ""].filter(Boolean).join(" · ");
    const por = texto(quien, 80) || "Alguien";
    const cta = { label: "Abrir la solicitud", path: `/POC/plataforma.html?s=${encodeURIComponent(s.id || "")}` };
    const lineas = [resumen(s)];
    if (ref) lineas.push(ref);
    // Después del primer aviso: quién la pidió, para que cada correo se lea solo.
    if (paso !== "pedida" && s.pedida && s.pedida.por_nombre) lineas.push(`Pidió: ${s.pedida.por_nombre}`);
    // Las notas van aparte de las líneas, cada una en su recuadro y con sus
    // renglones (Brenda, 2026-12-18): lo que se pidió por un lado y lo que
    // respondió plataforma por otro.   { de: "pidio" | "plataforma", rotulo, texto }
    const notas = [];
    if (s.nota) {
      notas.push({ de: "pidio", texto: s.nota, rotulo: s.tipo === "desconectar" ? "Motivo de la desconexión"
        : s.tipo === "cambio" ? "Qué hay que cambiar" : s.tipo === "consola_cambio" ? "Qué cambiar en la consola" : "Nota de quien la pidió" });
    }
    const responde = (rotulo, t) => { if (t) notas.push({ de: "plataforma", rotulo, texto: t }); };
    // A quién le toca atenderla.
    const A = paraConsolas(s) ? "consolas" : "plataforma";

    if (esDeConsola(s) && (paso === "pedida" || paso === "procesada" || paso === "devuelta")) {
      const cambio = s.tipo === "consola_cambio";
      if (paso === "pedida") {
        const na = nAgregar(s);
        if (na) lineas.push(`Grupos que se le agregan a la consola: ${gruposAgregarDe(s).join(", ")}`);
        return { para: [A], cc: [], asunto: `${base}: ${na ? `agregar ${plural(na, "grupo", "grupos")} a la consola` : cambio ? "cambio en la consola" : "crear consola"}`,
          intro: na
            ? `${por} pide agregar ${plural(na, "grupo", "grupos")} a la consola ${((s.equipos || [])[0] || {}).radio_name || ""} de ${cliente}. Cuando esté, márcala como procesada en el app: los grupos quedan en la ficha de la consola en la Base PoC y le llega el aviso a quien la pidió, que entra a la consola y lo confirma.`
            : cambio
            ? `${por} pide un cambio en la consola de ${cliente}. Cuando esté, márcala como procesada en el app: eso le avisa a quien la pidió, que entra a la consola y lo confirma.`
            : `${por} pide crear una consola para ${cliente}. Cuando esté, márcala como procesada en el app y deja ahí el usuario y la clave: quedan guardados en la bóveda y no viajan por correo.`,
          lineas, notas, tabla: true, cta };
      }
      if (paso === "procesada") {
        if (nAgregar(s)) lineas.push(`Grupos que se le agregaron a la consola: ${gruposAgregarDe(s).join(", ")}`);
        responde("Nota de quien creó la consola", s.correccion && s.correccion.nota);
        return { para: ["pidio"], cc: [], asunto: `${base}: ${cambio ? "cambio hecho en la consola" : "consola creada"}, falta verificar`,
          intro: `${por} ya ${cambio ? "hizo el cambio en la consola" : "creó la consola"} en plataforma. ${s.credencial
            ? 'El usuario y la clave no van en este correo: están en la solicitud, botón "Ver usuario y clave".'
            : SIN_CREDENCIAL} Entra a la consola y confirma en el app que ve los grupos.`,
          lineas, notas, tabla: true, cta };
      }
      lineas.push(textoDiferencias(s.diferencias));
      return { para: [A], cc: ["pidio"], asunto: `${base}: la consola no coincide`,
        intro: `${por} entró a la consola y no coincide con lo pedido. Corrige en plataforma y vuelve a marcarla como procesada.`,
        lineas, notas, tabla: true, cta };
    }

    if (esRemoto(s) && (paso === "pedida" || paso === "hecha" || paso === "remota")) {
      const n = nEquipos(s);
      const cuales = n === 1 ? "el radio" : `los ${n} radios`;
      const donde = n === 1 ? "El radio está con el cliente" : "Los radios están con el cliente";
      if (paso === "pedida") {
        return { para: ["plataforma"], cc: [], asunto: `${base}: cambio remoto en ${plural(n, "radio", "radios")}`,
          intro: `${por} pide un cambio en plataforma para ${cliente}. ${donde}: el cambio es remoto y no pasa por Taller. Cuando esté, márcala como hecha en el app: eso le avisa a quien la pidió.`,
          lineas, notas, tabla: true, cta };
      }
      if (paso === "remota") {
        // Ya estaba procesada y el taller tenía el aviso de verificarla.
        return { para: ["taller"], cc: [], asunto: `${base}: cambio remoto, ya no hay que verificarla`,
          intro: `${por} indicó que ${n === 1 ? "el radio está" : "los radios están"} con el cliente: el cambio se hizo remoto y Taller no tiene nada que verificar. La solicitud queda hecha.`,
          lineas, notas, tabla: true, cta };
      }
      responde("Respuesta de plataforma", s.correccion && s.correccion.nota);
      return { para: ["pidio"], cc: [], asunto: `${base}: cambio hecho en plataforma`,
        intro: `${por} ya hizo en plataforma el cambio en ${cuales} de ${cliente}. ${donde}: no pasa por Taller.`,
        lineas, notas, tabla: true, cta };
    }
    if (!vaATaller(s) && (paso === "pedida" || paso === "hecha")) {
      const n = nEquipos(s);
      const re = s.tipo === "reconectar";
      const con = paraConsolas(s);
      const cuantos = con ? (n === 1 ? "una consola" : `${n} consolas`) : (n === 1 ? "un radio" : `${n} radios`);
      if (paso === "pedida") {
        return { para: [A], cc: [], asunto: `${base}: ${re ? "reconectar" : "desconectar"} ${con ? plural(n, "consola", "consolas") : plural(n, "radio", "radios")}`,
          intro: `${por} pide ${re ? "reconectar" : "desconectar"} ${cuantos} de ${cliente} en plataforma. Cuando esté, márcala como hecha en el app: eso le avisa a quien la pidió.`,
          lineas, notas, tabla: true, cta };
      }
      responde("Respuesta de plataforma", s.correccion && s.correccion.nota);
      const hecho = `${re ? "reconectad" : "desconectad"}${con ? "a" : "o"}${n === 1 ? "" : "s"}`;
      const cuales = con ? (n === 1 ? "la consola" : `las ${n} consolas`) : (n === 1 ? "el radio" : `los ${n} radios`);
      return { para: ["pidio"], cc: [], asunto: `${base}: ${hecho} en plataforma`,
        intro: `${por} ya ${re ? "reconectó" : "desconectó"} en plataforma ${cuales} de ${cliente}.`,
        lineas, notas, tabla: true, cta };
    }
    if (paso === "pedida") {
      const t = titulo(s);
      // Radios nuevos que ya traen SIM: quien prepara los SIM Cards recibe
      // copia, con la tabla que dice cuál va en cada radio.
      const conSim = s.tipo === "crear" && (s.equipos || []).some((e) => e.sim);
      if (conSim) lineas.push("SIM Cards: la tabla dice cuál lleva cada radio.");
      return { para: ["plataforma"], cc: conSim ? ["sims"] : [], asunto: `${base}: ${t.charAt(0).toLowerCase()}${t.slice(1)}`,
        intro: `${por} pide ${s.tipo === "cambio" ? "un cambio en plataforma" : `crear ${plural(nEquipos(s), "ID", "IDs")}`} para ${cliente}. Cuando esté, márcala como procesada en el app: eso le avisa a Taller y a Recepción.`,
        lineas, notas, tabla: true, cta };
    }
    if (paso === "procesada") {
      responde("Corrección de plataforma", textoCorreccion(s.correccion));
      return { para: ["taller", "pidio"], cc: [], asunto: `${base}: procesada, ya se puede programar`,
        intro: `${por} ya procesó la solicitud en plataforma. Taller: la hoja de programación está en la orden; con el radio en mano, confirma que coincide.`,
        lineas, notas, tabla: true, cta };
    }
    if (paso === "devuelta") {
      lineas.push(textoDiferencias(s.diferencias));
      return { para: ["plataforma"], cc: ["pidio"], asunto: `${base}: no coincide con el radio`,
        intro: `${por} revisó con el radio en mano y no coincide con lo pedido. Corrige en plataforma y vuelve a marcarla como procesada.`,
        lineas, notas, tabla: true, cta };
    }
    if (paso === "no_procede") {
      responde("Por qué no procede", s.no_procede_motivo);
      return { para: ["pidio"], cc: [], asunto: `${base}: ${esDeConsola(s) ? "la consola no procede" : "plataforma dice que no procede"}`,
        intro: `${por} respondió que la solicitud no procede.`, lineas, notas, tabla: true, cta };
    }
    if (paso === "cancelada") {
      if (s.cancelada_motivo) notas.push({ de: "pidio", rotulo: "Por qué se canceló", texto: s.cancelada_motivo });
      return { para: [A], cc: [], asunto: `${base}: cancelada, ya no hay que hacerla`,
        intro: `${por} canceló la solicitud. No hay que hacer nada en plataforma.`, lineas, notas, tabla: true, cta };
    }
    return null;
  }

  const API = {
    ESTADOS, ABIERTAS, DE_PLATAFORMA, TIPOS, OPUESTO, ROLES_PIDE, ROLES_TALLER, MAX_EQUIPOS,
    vaATaller, deProgramacion, esRemoto, cruzar, motivoCruce, tonoTipo,
    MOTIVOS_BAJA, motivoBaja, baja, ACTIVO_AL_PEDIR, cambianDeEstado, responsablesSims, etiquetas,
    SERIAL_CONSOLA, CLAVE_MIN, CLAVE_MAX, SIN_CREDENCIAL, esConsola, esDeConsola, paraConsolas, seVerifica,
    responsablesConsolas, esDeConsolas, atiende, puedeVerCredencial, credencial,
    texto, correo, serialNorm, clave, plural, grupos,
    responsables, esResponsable, esPlataforma, esTaller, puedePedir,
    equipo, armar, numero, titulo, resumen, gruposDe, gruposIguales, servidores, modelos, esperaA, paraTaller,
    acciones, meToca, correccion, renombrar, diferencias, textoDiferencias, textoCorreccion, mover,
    hojaPorSerial, aviso,
    // Brenda, 2026-12-18
    MAX_NOTA, textoLargo, notaHtml, notaPlano, copiasAvisos, alDia, reusaElId, pendientes, textoPendientes, hojaDeOrden,
    nAgregar, gruposAgregarDe, gruposPorAgregar, gruposConsolaTras, gruposParaConsola,
  };
  if (typeof window !== "undefined") window.SolicitudPlataforma = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})();

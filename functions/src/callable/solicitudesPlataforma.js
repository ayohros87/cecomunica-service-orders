// solicitudesPlataforma — todo lo que le pasa a una solicitud a plataforma
// (2026-12-07).
//
// Lo que Recepción le pedía por correo a quien administra la plataforma PoC
// ("CLIENTE // CREAR IDS // gestión"), su "PROCESADO", el reenvío al taller y
// el "no coincide" del técnico son ahora UNA solicitud con estado. El
// navegador no escribe en solicitudes_plataforma (firestore.rules): cada paso
// entra por aquí, que además manda UN aviso corto a quien le toca.
//
//   { accion: "pedir",      tipo, device_ids, nota? }      → { id, numero, canceladas, ya }
//       Recepción o administración. Los equipos se leen de poc_devices AQUÍ
//       (no se confía en lo que mande el navegador) y quedan como foto.
//       tipo "desconectar" | "reconectar" (fase 2): lo que la Base PoC pedía
//       con un correo prearmado. No pasan por el taller: al procesarlas quedan
//       hechas. Si lo contrario seguía sin atender, aquella se cancela sola y
//       no se pide nada (id: null) — ver P.cruzar.
//       Pedir una desconexión deja INACTIVOS en la Base PoC los radios que
//       seguían activos, con su sello de baja (baja?: { motivo, detalle });
//       pedir una reconexión los vuelve a activo. Va en la misma transacción
//       y la respuesta trae `estado_cambiado`: los device_ids que cambiaron
//       (Brenda, 2026-12-11: pidió PL-0012 y los radios seguían en verde).
//   { accion: "procesar",   id, correccion? }   plataforma: ya está hecho
//       correccion = { nota, renombres: [{ de, a }] }: el nombre correcto de
//       un grupo cambia la foto, los radios en la Base PoC y el catálogo.
//   { accion: "no_procede", id, motivo }        plataforma
//   { accion: "verificar",  id, nota? }         taller, con el radio en mano
//   { accion: "devolver",   id, diferencias }   taller o Recepción: no coincide
//   { accion: "cancelar",   id, motivo? }       quien pide, antes de procesada
//
// Cambios remotos (Brenda, 2026-12-14): un cambio en radios que están con el
// cliente no pasa por el taller.
//   { accion: "pedir", tipo: "cambio", remoto: true, … }   al procesarla queda hecha
//   { accion: "remoto", id }                    quien pide, en un cambio abierto:
//       si ya estaba procesada queda hecha (y se le avisa al taller que ya no
//       tiene que verificarla); si no, sigue esperando a plataforma.
//
// Fase 3 — consolas de despacho (tipo "consola" | "consola_cambio", una por
// solicitud). Las atiende quien crea las consolas
// (empresa/config.plataforma_consolas; vacío = administración) y las verifica
// Recepción entrando a la consola, no el taller.
//   { accion: "procesar", id, credencial?: { usuario, clave }, correccion?: { nota } }
//       El usuario y la clave se guardan CIFRADOS en la bóveda
//       (lib/consolaCredencial.js), en la misma transacción que el paso. No
//       van al correo, a la solicitud ni al log. Obligatorios la primera vez
//       que se procesa una consola nueva.
//   { accion: "ver_consola", id }                → { usuario, clave, version }
//       Administración, quien crea las consolas, los lectores de la bóveda y
//       quien pidió la consola. Con tope por hora y rastro en poc_claves_audit.
//
// Quién atiende la plataforma: los correos de
// empresa/config.plataforma_responsables (y administración). Qué puede hacer
// cada quien lo decide domain/solicitudPlataforma.js: la misma función que
// usa la pantalla.
"use strict";

const { onCall, HttpsError } = require("firebase-functions/v2/https");
const logger = require("firebase-functions/logger");
const { FieldValue, Timestamp } = require("firebase-admin/firestore");
const { db } = require("../lib/admin");
const { escapeHtml } = require("../domain/emailRenderer");
const { APP_BASE_URL } = require("../lib/inventario");
const P = require("../domain/solicitudPlataforma");
const C = require("../domain/clavePoc");
const CC = require("../lib/consolaCredencial");

const COL = "solicitudes_plataforma";
const col = () => db.collection(COL);
const idOk = (x) => typeof x === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(x);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// El correo es también el respaldo de lo que se pidió: lleva todos los
// equipos de la solicitud (hasta el tope de una solicitud).
const MAX_FILAS_CORREO = P.MAX_EQUIPOS;

// ── a quién se le avisa ────────────────────────────────────────────────────
async function correosDeRol(roles) {
  const out = [];
  try {
    const snap = await db.collection("usuarios").where("rol", "in", roles).get();
    snap.forEach((d) => {
      const u = d.data() || {};
      const e = P.correo(u.email);
      if (u.activo !== false && EMAIL_RE.test(e)) out.push(e);
    });
  } catch (e) {
    logger.warn("[solicitudesPlataforma] usuarios por rol no leídos", { roles, message: e.message });
  }
  return out;
}

async function correosDe(papel, s, cfg) {
  if (papel === "plataforma") {
    const r = P.responsables(cfg);
    // Sin nadie configurado no se pierde el aviso: va a administración.
    return r.length ? r : correosDeRol(["administrador"]);
  }
  if (papel === "consolas") {
    const r = P.responsablesConsolas(cfg);
    return r.length ? r : correosDeRol(["administrador"]);
  }
  if (papel === "taller") {
    const { tallerEmailTo } = require("../lib/mailRecipients");
    const jefe = String((await tallerEmailTo()) || "").split(",").map(P.correo).filter((e) => EMAIL_RE.test(e));
    return [...jefe, ...(await correosDeRol(["tecnico"]))];
  }
  if (papel === "sims") {
    // Quien prepara los SIM Cards de una programación. Sin nadie configurado,
    // quien tenga el rol de inventario.
    const r = P.responsablesSims(cfg);
    return r.length ? r : correosDeRol(["inventario"]);
  }
  if (papel === "pidio") {
    const uid = s.pedida && s.pedida.por_uid;
    if (uid) {
      const u = await db.collection("usuarios").doc(String(uid)).get();
      const e = u.exists && u.data().activo !== false ? P.correo(u.data().email) : "";
      if (EMAIL_RE.test(e)) return [e];
    }
    const { recepcionEmails } = require("../lib/mailRecipients");
    return recepcionEmails();
  }
  return [];
}

function tablaEquipos(s) {
  const td = "padding:4px 10px 4px 0;vertical-align:top;border-bottom:1px solid #e5e7eb;";
  const th = `${td}color:#6b7280;font-weight:normal;text-align:left;white-space:nowrap;`;
  const eq = (s.equipos || []).slice(0, MAX_FILAS_CORREO);
  const resto = (s.equipos || []).length - eq.length;
  // Una consola: cómo se llama, en qué servidor y qué grupos debe ver.
  if (P.esDeConsola(s)) {
    const grupos = P.gruposDe(s);
    return `
    <table role="presentation" style="border-collapse:collapse;font:13px Arial,sans-serif;margin:8px 0 4px;">
      <tr><th style="${th}">Unit ID</th><th style="${th}">Nombre de la consola</th><th style="${th}">Servidor</th></tr>
      ${eq.map((e) => `<tr>
      <td style="${td}white-space:nowrap;"><b>${escapeHtml(e.unit_id) || "—"}</b></td>
      <td style="${td}">${escapeHtml(e.radio_name)}</td>
      <td style="${td}">${escapeHtml(e.ip)}</td>
    </tr>`).join("")}
    </table>
    <p style="margin:8px 0;font:13px/1.5 Arial,sans-serif;"><b>${grupos.length ? `Grupos que debe ver (${grupos.length}):` : "Sin grupos en la Base PoC."}</b>${grupos.length ? `<br>${escapeHtml(grupos.join(", "))}` : ""}</p>${tablaAgregar(s, td, th)}`;
  }
  // Desconectar o reconectar consolas: Unit ID, nombre y servidor.
  if (P.paraConsolas(s)) {
    return `
    <table role="presentation" style="border-collapse:collapse;font:13px Arial,sans-serif;margin:8px 0 4px;">
      <tr><th style="${th}">Unit ID</th><th style="${th}">Nombre de la consola</th><th style="${th}">Servidor</th></tr>
      ${eq.map((e) => `<tr>
      <td style="${td}white-space:nowrap;"><b>${escapeHtml(e.unit_id) || "—"}</b></td>
      <td style="${td}">${escapeHtml(e.radio_name)}</td>
      <td style="${td}">${escapeHtml(e.ip)}</td>
    </tr>`).join("")}
    </table>
    ${resto > 0 ? `<p style="margin:4px 0 8px;font:13px Arial,sans-serif;color:#6b7280;">… y ${resto} más: la lista completa está en el app.</p>` : ""}`;
  }
  // Desconectar o reconectar: lo que plataforma necesita es el Unit ID y el
  // nombre; el SIM va de referencia. Los grupos no cuentan. (Un cambio remoto
  // sí lleva la tabla completa: es lo que plataforma tiene que dejar igual.)
  if (!P.deProgramacion(s)) {
    const conSim = eq.some((e) => e.sim);
    return `
    <table role="presentation" style="border-collapse:collapse;font:13px Arial,sans-serif;margin:8px 0 4px;">
      <tr><th style="${th}">Unit ID</th><th style="${th}">Nombre</th><th style="${th}">Serial</th><th style="${th}">Modelo</th>${conSim ? `<th style="${th}">SIM</th>` : ""}</tr>
      ${eq.map((e) => `<tr>
      <td style="${td}white-space:nowrap;"><b>${escapeHtml(e.unit_id) || "—"}</b></td>
      <td style="${td}">${escapeHtml(e.radio_name)}</td>
      <td style="${td}white-space:nowrap;">${escapeHtml(e.serial)}</td>
      <td style="${td}">${escapeHtml(e.modelo)}</td>
      ${conSim ? `<td style="${td}white-space:nowrap;">${escapeHtml(e.sim || "")}</td>` : ""}
    </tr>`).join("")}
    </table>
    ${resto > 0 ? `<p style="margin:4px 0 8px;font:13px Arial,sans-serif;color:#6b7280;">… y ${resto} más: la lista completa está en el app.</p>` : ""}`;
  }
  const mismos = P.gruposIguales(s);
  // El SIM Card y la telefónica de cada radio: lo que consulta quien prepara
  // los SIM y lo que va en la etiqueta de entrega.
  const conSim = eq.some((e) => e.sim);
  const conTel = eq.some((e) => e.operador);
  const filas = eq.map((e) => `<tr>
      <td style="${td}white-space:nowrap;">${escapeHtml(e.serial)}</td>
      <td style="${td}white-space:nowrap;"><b>${escapeHtml(e.unit_id)}</b></td>
      <td style="${td}">${escapeHtml(e.radio_name)}</td>
      <td style="${td}">${escapeHtml(e.modelo)}</td>
      <td style="${td}">${e.gps ? "Sí" : "No"}</td>
      ${conSim ? `<td style="${td}white-space:nowrap;">${escapeHtml(e.sim || "")}</td>` : ""}
      ${conTel ? `<td style="${td}">${escapeHtml(e.operador || "")}</td>` : ""}
      ${mismos ? "" : `<td style="${td}">${escapeHtml((e.grupos || []).join(", "))}</td>`}
    </tr>`).join("");
  const grupos = P.gruposDe(s);
  return `
    <table role="presentation" style="border-collapse:collapse;font:13px Arial,sans-serif;margin:8px 0 4px;">
      <tr><th style="${th}">Serial</th><th style="${th}">Unit ID</th><th style="${th}">Nombre</th><th style="${th}">Modelo</th><th style="${th}">GPS</th>${conSim ? `<th style="${th}">SIM Card</th>` : ""}${conTel ? `<th style="${th}">Telefónica</th>` : ""}${mismos ? "" : `<th style="${th}">Grupos</th>`}</tr>
      ${filas}
    </table>
    ${resto > 0 ? `<p style="margin:4px 0 8px;font:13px Arial,sans-serif;color:#6b7280;">… y ${resto} más: la lista completa está en el app.</p>` : ""}
    ${mismos && grupos.length ? `<p style="margin:8px 0;font:13px/1.5 Arial,sans-serif;"><b>Grupos (${grupos.length}), los mismos en todos los radios:</b><br>${escapeHtml(grupos.join(", "))}</p>` : ""}`;
}

// Los radios que se le agregan a una consola: su Unit ID, nombre y grupos, y
// los grupos que la consola todavía no tiene.
function tablaAgregar(s, td, th) {
  const ag = (s.agregar || []).slice(0, MAX_FILAS_CORREO);
  if (!ag.length) return "";
  const nuevos = P.gruposNuevosConsola(s);
  return `
    <p style="margin:12px 0 4px;font:bold 13px Arial,sans-serif;">Radios que se le agregan (${ag.length})</p>
    <table role="presentation" style="border-collapse:collapse;font:13px Arial,sans-serif;margin:0 0 4px;">
      <tr><th style="${th}">Unit ID</th><th style="${th}">Nombre</th><th style="${th}">Serial</th><th style="${th}">Grupos</th></tr>
      ${ag.map((e) => `<tr>
      <td style="${td}white-space:nowrap;"><b>${escapeHtml(e.unit_id) || "—"}</b></td>
      <td style="${td}">${escapeHtml(e.radio_name)}</td>
      <td style="${td}white-space:nowrap;">${escapeHtml(e.serial)}</td>
      <td style="${td}">${escapeHtml((e.grupos || []).join(", "))}</td>
    </tr>`).join("")}
    </table>
    ${nuevos.length ? `<p style="margin:8px 0;font:13px/1.5 Arial,sans-serif;"><b>Grupos que la consola todavía no tiene (${nuevos.length}):</b><br>${escapeHtml(nuevos.join(", "))}</p>` : ""}`;
}

// La misma tabla para la versión de texto del correo (una línea por equipo).
function tablaTexto(s) {
  const eq = (s.equipos || []).slice(0, MAX_FILAS_CORREO);
  if (!eq.length) return [];
  const consolas = P.paraConsolas(s);
  const taller = P.deProgramacion(s);
  const filas = eq.map((e) => (consolas
    ? [e.unit_id || "—", e.radio_name, e.ip]
    : taller
      ? [e.serial, e.unit_id, e.radio_name, e.modelo, e.gps ? "GPS sí" : "GPS no", e.sim ? `SIM ${e.sim}` : "", e.operador || ""]
      : [e.unit_id || "—", e.radio_name, e.serial, e.modelo, e.sim ? `SIM ${e.sim}` : ""]
  ).filter(Boolean).join(" · "));
  const grupos = taller || P.esDeConsola(s) ? P.gruposDe(s) : [];
  const ag = (s.agregar || []).slice(0, MAX_FILAS_CORREO);
  const nuevos = ag.length ? P.gruposNuevosConsola(s) : [];
  const agregar = ag.length ? ["", `Radios que se le agregan (${ag.length}): Unit ID · Nombre · Serial · Grupos`,
    ...ag.map((e) => [e.unit_id || "—", e.radio_name, e.serial, (e.grupos || []).join(", ")].join(" · ")),
    ...(nuevos.length ? [`Grupos que la consola todavía no tiene: ${nuevos.join(", ")}`] : [])] : [];
  return [
    consolas ? "Unit ID · Nombre de la consola · Servidor" : taller ? "Serial · Unit ID · Nombre · Modelo · GPS · SIM Card · Telefónica" : "Unit ID · Nombre · Serial · Modelo · SIM",
    ...filas,
    ...(grupos.length ? ["", `Grupos (${grupos.length}): ${grupos.join(", ")}`] : []),
    ...agregar,
  ];
}

// Las notas del aviso, cada una en su recuadro y con sus renglones, viñetas y
// negritas: lo que se pidió en gris, lo que respondió plataforma en azul
// (Brenda, 2026-12-18: llegaba todo en un párrafo y no se distinguía).
function notasHtml(notas) {
  return (notas || []).filter((n) => n && n.texto).map((n) => {
    const pl = n.de === "plataforma";
    return `<div style="margin:10px 0;padding:8px 12px;border-left:3px solid ${pl ? "#2563eb" : "#9ca3af"};background:${pl ? "#eff6ff" : "#f9fafb"};">
      <div style="margin:0 0 4px;font:bold 12px Arial,sans-serif;color:${pl ? "#1e3a8a" : "#4b5563"};">${escapeHtml(n.rotulo)}</div>
      <div style="font:14px/1.5 Arial,sans-serif;color:#111827;">${P.notaHtml(n.texto, { email: true })}</div>
    </div>`;
  }).join("");
}
const notasTexto = (notas) => (notas || []).filter((n) => n && n.texto).flatMap((n) => ["", `${n.rotulo}:`, P.notaPlano(n.texto)]);

// UN correo por paso, con la tabla de lo pedido. Que falle no deshace el paso.
async function avisar(paso, s, actor, cfg) {
  try {
    const av = P.aviso(paso, s, actor.nombre);
    if (!av) return;
    const yo = P.correo(actor.email);
    const junta = async (papeles) => {
      const todos = [];
      for (const p of papeles) todos.push(...(await correosDe(p, s, cfg)));
      return [...new Set(todos)].filter((e) => e && e !== yo);
    };
    const to = await junta(av.para);
    // Más la copia de todos los avisos a quien siga las gestiones (empresa/config.plataforma_avisos_copia).
    const cc = [...new Set([...(await junta(av.cc)), ...P.copiasAvisos(cfg).filter((e) => e !== yo)])].filter((e) => !to.includes(e));
    if (!to.length && cc.length) to.push(...cc.splice(0));
    if (!to.length) {
      logger.warn("[solicitudesPlataforma] aviso sin destinatarios", { paso, id: s.id });
      return;
    }
    const url = `${APP_BASE_URL}${av.cta.path}`;
    const lineas = av.lineas.filter(Boolean);
    const bodyContent = `
      <p style="margin:0 0 12px;font:14px/1.5 Arial,sans-serif;">${escapeHtml(av.intro)}</p>
      ${lineas.map((l) => `<p style="margin:0 0 6px;font:14px/1.5 Arial,sans-serif;">${escapeHtml(l)}</p>`).join("")}
      ${notasHtml(av.notas)}
      ${av.tabla ? tablaEquipos(s) : ""}`;
    await db.collection("mail_queue").add({
      to: to.join(","),
      cc: cc.length ? cc.join(",") : null,
      subject: av.asunto,
      preheader: av.intro,
      bodyContent,
      ctaUrl: url,
      ctaLabel: av.cta.label,
      text: [av.intro, "", ...lineas, ...notasTexto(av.notas), ...(av.tabla ? ["", ...tablaTexto(s)] : []), "", `${av.cta.label}: ${url}`].join("\n"),
      meta: { created_at: FieldValue.serverTimestamp(), source: "solicitudes_plataforma", aviso: paso, id: s.id },
      status: "queued",
    });
  } catch (e) {
    logger.error("[solicitudesPlataforma] no se pudo avisar", { paso, id: s && s.id, message: e.message });
  }
}

// ── pedir ──────────────────────────────────────────────────────────────────
// `sistema`: la pide el app (lib/plataformaAuto.js), no una persona: no se
// exige rol, admite fichas cerradas y trae su gestión y su origen.
// → { nueva: solicitud | null, canceladas: [solicitud], ya: [numero] }
async function pedir(actor, d, { sistema = false } = {}) {
  if (!sistema && !P.puedePedir(actor)) throw new HttpsError("permission-denied", "Las solicitudes a plataforma las pide Recepción.");
  const ids = Array.isArray(d.device_ids) ? [...new Set(d.device_ids.filter(idOk))] : [];
  if (!ids.length) throw new HttpsError("invalid-argument", "Marca al menos un radio de la Base PoC.");
  if (ids.length > P.MAX_EQUIPOS) throw new HttpsError("invalid-argument", `Una solicitud lleva hasta ${P.MAX_EQUIPOS} radios: divídela en dos.`);
  const tipo = String(d.tipo || "");
  // Desconectar / reconectar se cruzan con lo contrario; lo demás no se pide dos veces.
  const deCruce = !!P.OPUESTO[tipo];
  const deConsola = P.esDeConsola({ tipo });

  return db.runTransaction(async (tx) => {
    const snaps = await tx.getAll(...ids.map((id) => db.collection("poc_devices").doc(id)));
    if (snaps.some((s) => !s.exists)) throw new HttpsError("not-found", "Uno de los radios ya no está en la Base PoC. Recarga la lista.");
    let devices = snaps.map((s) => ({ id: s.id, ...s.data() }));
    // Radios que se le agregan a una consola que ya existe (Brenda, 2026-12-18):
    // también se leen aquí, no se confía en lo que mande el navegador.
    const agrIds = tipo === "consola_cambio" && Array.isArray(d.agregar_ids) ? [...new Set(d.agregar_ids.filter(idOk))] : [];
    if (agrIds.length > P.MAX_EQUIPOS) throw new HttpsError("invalid-argument", `Se agregan hasta ${P.MAX_EQUIPOS} radios por solicitud.`);
    const agrSnaps = agrIds.length ? await tx.getAll(...agrIds.map((id) => db.collection("poc_devices").doc(id))) : [];
    if (agrSnaps.some((x) => !x.exists)) throw new HttpsError("not-found", "Uno de los radios ya no está en la Base PoC. Recarga la lista.");
    const agregar = agrSnaps.map((x) => ({ id: x.id, ...x.data() }));
    // Pedir una desconexión (o una reconexión) cambia también el estado en la
    // Base PoC: cuentan TODOS los radios marcados, también los que ya
    // estaban pedidos. Lo que pide el app solo (fichas ya cerradas) no.
    const cambian = sistema ? [] : P.cambianDeEstado(tipo, devices);

    // Lo que plataforma todavía no ha atendido no se pide dos veces. Se leen
    // solo las que esperan a plataforma: las "procesadas" que el taller no ha
    // verificado no chocan con nada y son las que se acumulan con los meses
    // (leerlas todas dentro de la transacción hacía cada pedido más lento y
    // lo hacía reintentar cada vez que alguien verificaba otra).
    const abSnap = await tx.get(col().where("estado", "in", P.DE_PLATAFORMA));
    const abiertas = abSnap.docs.map((a) => ({ id: a.id, ...a.data() }));
    let cruce = { saltar: [], cancelar: [], ya: [], parciales: [] };
    let otras = [];
    if (deCruce) {
      // Desconectar / reconectar: lo ya pedido se salta; lo contrario, si
      // este pedido lo cubre entero, se cancela (los radios quedan como
      // estaban y plataforma no hace nada).
      cruce = P.cruzar(tipo, ids, abiertas);
      const fuera = new Set(cruce.saltar);
      devices = devices.filter((x) => !fuera.has(x.id));
    } else {
      // Crear el mismo ID dos veces, o la misma consola, no. Otra gestión
      // sobre un radio que ya tiene una pendiente sí (Brenda, 2026-12-18): la
      // nota de la nueva dice cuál sigue sin atender.
      const pend = P.pendientes(tipo, ids, abiertas);
      if (pend.choca) {
        const { sol: s, equipo: choca } = pend.choca;
        throw new HttpsError("already-exists", deConsola
          ? `La consola ${choca.radio_name || choca.unit_id} ya está pedida en ${s.numero}, que todavía no se ha atendido. Si cambió algo, cancela esa y vuelve a pedir.`
          : `El radio ${choca.serial || choca.unit_id} ya está pedido en ${s.numero}, que plataforma todavía no ha procesado. Si cambió algo, cancela esa y vuelve a pedir.`);
      }
      otras = pend.otras;
    }

    // De una ficha cerrada se pide la desconexión (Brenda, 2026-12-18), salvo
    // que otra ficha viva ya use su Unit ID: el radio nuevo heredó el ID y
    // desconectarlo lo dejaría sin servicio. (Lo que pide el app ya lo mira
    // lib/plataformaAuto.js.)
    if (tipo === "desconectar" && !sistema) {
      for (const x of devices.filter((v) => v.deleted === true && P.texto(v.unit_id, 24))) {
        const mismos = await tx.get(db.collection("poc_devices").where("unit_id", "==", String(x.unit_id)));
        const otra = P.reusaElId(x, mismos.docs.map((m) => ({ id: m.id, ...m.data() })));
        if (otra) {
          throw new HttpsError("failed-precondition",
            `El Unit ID ${x.unit_id} de la ficha cerrada ${x.serial || ""} ahora lo usa el radio ${otra.serial || otra.id}, que sigue activo: desconectarlo lo dejaría sin servicio. Quítalo de la selección.`);
        }
      }
    }

    const ahora = Timestamp.now();
    const firma = { por_uid: actor.uid || null, por_nombre: actor.nombre, at: ahora };
    const motivoCruce = P.motivoCruce(tipo);
    const canceladas = cruce.cancelar.map((s) => ({
      ...s, estado: "cancelada", abierta: false, cerrada: firma, cancelada_motivo: motivoCruce, esperando_desde: ahora,
    }));
    const cancelar = () => {
      for (const c of canceladas) {
        tx.update(col().doc(c.id), {
          estado: "cancelada", abierta: false, cerrada: firma, cancelada_motivo: motivoCruce, esperando_desde: ahora,
          updated_at: FieldValue.serverTimestamp(),
          historial: FieldValue.arrayUnion({ ...firma, accion: "cancelada", nota: motivoCruce }),
        });
      }
    };
    const sello = P.baja(d.baja && typeof d.baja === "object" ? d.baja : { detalle: d.nota });
    const cambiarEstado = () => {
      const quien = { updated_at: FieldValue.serverTimestamp(), updated_by: actor.uid || null, updated_by_email: actor.email || null };
      const baja = tipo === "desconectar";
      const motivo = baja
        ? [P.motivoBaja(sello.motivo), sello.detalle].filter(Boolean).join(" — ")
        : "Reconexión pedida a plataforma";
      for (const x of cambian) {
        tx.update(db.collection("poc_devices").doc(x.id), baja
          ? { activo: false, inactivo_desde: ahora, inactivo_por: actor.email || null, inactivo_motivo: sello.motivo, inactivo_detalle: sello.detalle, ...quien }
          : { activo: true, inactivo_desde: FieldValue.delete(), inactivo_por: FieldValue.delete(), inactivo_motivo: FieldValue.delete(), inactivo_detalle: FieldValue.delete(), ...quien });
        tx.set(db.collection("poc_logs").doc(), {
          equipo_id: x.id,
          fecha: FieldValue.serverTimestamp(),
          usuario: actor.email || null,
          accion: baja ? "baja" : "reconexion",
          origen: "plataforma",
          motivo,
          cambios: { antes: { activo: x.activo !== false }, despues: { activo: !baja } },
        });
      }
    };
    const estado = cambian.map((x) => x.id);
    if (deCruce && !devices.length) {
      cancelar();
      cambiarEstado();
      return { nueva: null, canceladas, ya: cruce.ya, estado, otras: [] };
    }

    const cosas = devices.length && devices.every(P.esConsola) ? ["una consola sigue", "consolas siguen"] : ["un radio sigue", "radios siguen"];
    const ojo = [...cruce.parciales.map((p) => `Ojo: ${p.n === 1 ? cosas[0] : `${p.n} ${cosas[1]}`} en ${p.numero}, sin atender.`),
      ...P.textoPendientes(otras)];
    // El "Ojo" va en su propio renglón, debajo de lo que escribió quien pide.
    const escrita = P.textoLargo(d.nota, P.MAX_NOTA - 300);
    const { errores, doc } = P.armar({
      tipo, nota: [escrita, ...ojo].filter(Boolean).join(escrita ? "\n\n" : "\n"),
      // Un cambio en radios que están con el cliente: no pasa por el taller.
      remoto: d.remoto === true,
      ...(agregar.length ? { agregar } : {}),
      ...(sistema ? { sistema: true, gestion_id: d.gestion_id, origen: d.origen } : {}),
    }, devices);
    if (errores.length) throw new HttpsError("invalid-argument", errores[0]);
    // Las fichas viejas traen solo el id del cliente: el nombre sale de su ficha.
    if (!doc.cliente_nombre && idOk(doc.cliente_id)) {
      const cl = await tx.get(db.collection("clientes").doc(doc.cliente_id));
      if (cl.exists) doc.cliente_nombre = P.texto(cl.data().nombre, 160);
    }

    const cRef = db.collection("contadores").doc(COL);
    const c = await tx.get(cRef);
    const n = (c.exists ? Number(c.data().ultimo) || 0 : 0) + 1;
    const numero = P.numero(n);
    const ref = col().doc();
    const nuevo = {
      ...doc,
      numero,
      estado: "pendiente",
      abierta: true,
      vueltas: 0,
      pedida: firma,
      esperando_desde: ahora,
      historial: [{ ...firma, accion: "pedida", ...(doc.nota ? { nota: doc.nota } : {}) }],
      created_at: FieldValue.serverTimestamp(),
      updated_at: FieldValue.serverTimestamp(),
    };
    cancelar();
    cambiarEstado();
    tx.set(cRef, { ultimo: n, updated_at: FieldValue.serverTimestamp() }, { merge: true });
    tx.set(ref, nuevo);
    return { nueva: { ...nuevo, id: ref.id }, canceladas, ya: cruce.ya, estado, otras: otras.map((o) => o.numero) };
  });
}

// Lo que pide el app solo (la entrega de un reemplazo): lib/plataformaAuto.js.
//   { tipo, device_ids, nota, gestion_id, origen: { tipo, gestion_id, orden_id } }
async function pedirDeSistema(d) {
  const cSnap = await db.collection("empresa").doc("config").get();
  const cfg = cSnap.exists ? cSnap.data() : {};
  const actor = { uid: null, email: "", rol: "", nombre: "El app" };
  const r = await pedir(actor, d || {}, { sistema: true });
  if (r.nueva) await avisar("pedida", r.nueva, actor, cfg);
  for (const c of r.canceladas) await avisar("cancelada", c, actor, cfg);
  logger.info("[solicitudesPlataforma] pedida por el app", { tipo: d && d.tipo, id: r.nueva && r.nueva.id, numero: r.nueva && r.nueva.numero, origen: d && d.origen });
  return { id: r.nueva ? r.nueva.id : null, numero: r.nueva ? r.nueva.numero : null, canceladas: r.canceladas.map((c) => c.numero), ya: r.ya };
}

// ── los demás pasos ────────────────────────────────────────────────────────
// `llave`: la llave maestra de la bóveda (solo hace falta si el paso trae la
// credencial de una consola).
async function mover(actor, accion, d, cfg, llave) {
  if (!idOk(d.id)) throw new HttpsError("invalid-argument", "Solicitud inválida.");
  const ref = col().doc(d.id);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError("not-found", "Esa solicitud ya no existe.");
    const s = { id: snap.id, ...snap.data() };
    let m;
    try {
      m = P.mover(s, accion, d, actor, cfg);
    } catch (e) {
      throw new HttpsError("failed-precondition", e.message);
    }
    const ahora = Timestamp.now();
    const firma = { por_uid: actor.uid, por_nombre: actor.nombre, at: ahora };
    const cambio = {
      ...m.campos,
      estado: m.estado,
      abierta: P.ABIERTAS.includes(m.estado),
      [m.firmar]: firma,
      // El reloj de "espera desde" solo se reinicia si cambió a quién espera.
      ...(m.estado !== s.estado ? { esperando_desde: ahora } : {}),
      updated_at: FieldValue.serverTimestamp(),
    };

    // El nombre correcto de un grupo: la foto, los radios de la solicitud en
    // la Base PoC y el catálogo del cliente. (Todas las lecturas van antes de
    // la primera escritura.)
    const escrituras = [];
    const renombres = m.campos.correccion && m.campos.correccion.renombres;
    if (m.equipos && renombres && renombres.length) {
      cambio.equipos = m.equipos;
      const devIds = (s.equipos || []).map((e) => e.device_id).filter(idOk);
      const devs = devIds.length ? await tx.getAll(...devIds.map((id) => db.collection("poc_devices").doc(id))) : [];
      for (const dv of devs) {
        if (!dv.exists || dv.data().deleted === true) continue;
        const r = P.renombrar(dv.data().grupos, renombres);
        if (r.cambio) escrituras.push([dv.ref, { grupos: r.grupos, updated_at: FieldValue.serverTimestamp(), updated_by: actor.uid }]);
      }
      if (idOk(s.cliente_id)) {
        const cl = await tx.get(db.collection("clientes").doc(s.cliente_id));
        if (cl.exists && Array.isArray(cl.data().poc_grupos)) {
          const r = P.renombrar(cl.data().poc_grupos, renombres);
          if (r.cambio) {
            const orden = [...r.grupos].sort((a, b) => a.localeCompare(b, "es", { sensitivity: "base" }));
            escrituras.push([cl.ref, { poc_grupos: orden, updated_at: FieldValue.serverTimestamp(), updated_by: actor.uid }]);
          }
        }
      }
    }

    // El usuario y la clave de la consola: cifrados, a la bóveda. En la
    // solicitud solo queda que existen (versión, quién, cuándo).
    if (m.credencial) {
      if (!llave) {
        logger.error("[solicitudesPlataforma] POC_CLAVES_KEY falta o no mide 32 bytes: no se guarda la credencial");
        throw new HttpsError("failed-precondition", "La bóveda de claves PoC todavía no está configurada. Avísale a administración.");
      }
      const deviceId = ((s.equipos || [])[0] || {}).device_id;
      if (!idOk(deviceId)) throw new HttpsError("failed-precondition", "Esa solicitud no tiene consola.");
      const cabecera = await CC.leerCabecera(tx, deviceId);
      cambio.credencial = CC.guardar(tx, { llave, cabecera, deviceId, s, cred: m.credencial, actor, ahora });
    }

    const paso = { ...firma, accion: m.historial.accion, ...(m.historial.nota ? { nota: m.historial.nota } : {}) };
    tx.update(ref, { ...cambio, historial: FieldValue.arrayUnion(paso) });
    for (const [r, datos] of escrituras) tx.update(r, datos);
    return { ...s, ...cambio };
  });
}

const PASO_AVISO = { procesar: "procesada", no_procede: "no_procede", devolver: "devuelta", cancelar: "cancelada" };

// Ver el usuario y la clave de una consola (la de la solicitud `id`).
async function verConsola(actor, d, cfg, llave) {
  if (!idOk(d.id)) throw new HttpsError("invalid-argument", "Solicitud inválida.");
  const snap = await col().doc(d.id).get();
  if (!snap.exists) throw new HttpsError("not-found", "Esa solicitud ya no existe.");
  const s = { id: snap.id, ...snap.data() };
  if (!P.esDeConsola(s)) throw new HttpsError("failed-precondition", "Esa solicitud no es de una consola.");
  if (!s.credencial) throw new HttpsError("not-found", "Esta consola todavía no tiene usuario y clave guardados.");
  if (!P.puedeVerCredencial(s, actor, cfg)) {
    await CC.denegar(actor, s, "ver: sin permiso", "permission-denied",
      "El usuario y la clave de una consola los ve quien la pidió, quien la creó y administración.");
  }
  if (!llave) {
    logger.error("[solicitudesPlataforma] POC_CLAVES_KEY falta o no mide 32 bytes: la bóveda se niega");
    throw new HttpsError("failed-precondition", "La bóveda de claves PoC todavía no está configurada. Avísale a administración.");
  }
  return CC.ver({ actor, s, llave });
}

// El núcleo, sin onCall: lo prueba functions/test-emulator/solicitudes-plataforma.js.
//   actor = { uid, email, rol, nombre }
//   secreto: POC_CLAVES_KEY (solo lo usan las consolas)
async function ejecutar({ actor, accion, datos, secreto }) {
  const d = datos || {};
  if (!actor || !actor.uid) throw new HttpsError("unauthenticated", "Inicia sesión.");
  const cSnap = await db.collection("empresa").doc("config").get();
  const cfg = cSnap.exists ? cSnap.data() : {};
  const yo = { uid: actor.uid, email: P.correo(actor.email), rol: actor.rol || "", nombre: actor.nombre || actor.email || "" };

  if (accion === "pedir") {
    const r = await pedir(yo, d);
    const s = r.nueva;
    if (s) await avisar("pedida", s, yo, cfg);
    for (const c of r.canceladas) await avisar("cancelada", c, yo, cfg);
    logger.info("[solicitudesPlataforma]", { accion, tipo: d.tipo, id: s && s.id, numero: s && s.numero, n: s && s.n_equipos, canceladas: r.canceladas.length, estado_cambiado: r.estado.length, por: yo.uid });
    return { id: s ? s.id : null, numero: s ? s.numero : null, canceladas: r.canceladas.map((c) => c.numero), ya: r.ya, estado_cambiado: r.estado, otras: r.otras };
  }
  if (accion === "ver_consola") {
    const r = await verConsola(yo, d, cfg, C.llaveDesde(secreto));
    logger.info("[solicitudesPlataforma]", { accion, id: d.id, version: r.version, por: yo.uid });
    return r;
  }
  if (["procesar", "no_procede", "verificar", "devolver", "cancelar", "remoto"].includes(accion)) {
    const s = await mover(yo, accion, d, cfg, C.llaveDesde(secreto));
    // Desconectar, reconectar o un cambio remoto no pasan por el taller: quedan hechas.
    // "remoto" solo avisa si la solicitud ya esperaba al taller (y por eso se cerró).
    const paso = accion === "remoto" ? (s.estado === "hecha" ? "remota" : "")
      : accion === "procesar" && s.estado === "hecha" ? "hecha" : PASO_AVISO[accion];
    if (paso) await avisar(paso, s, yo, cfg);
    logger.info("[solicitudesPlataforma]", { accion, id: s.id, numero: s.numero, estado: s.estado, por: yo.uid });
    return { id: s.id, numero: s.numero, estado: s.estado };
  }
  throw new HttpsError("invalid-argument", "Acción desconocida.");
}

module.exports = onCall(
  // POC_CLAVES_KEY: la llave maestra de la bóveda (la misma de clavePoc), para
  // cifrar el usuario y la clave de una consola.
  { region: "us-central1", memory: "256MiB", timeoutSeconds: 60, secrets: ["POC_CLAVES_KEY"] },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "Inicia sesión.");
    const uSnap = await db.collection("usuarios").doc(uid).get();
    const u = uSnap.exists ? uSnap.data() : null;
    if (!u || u.activo === false) throw new HttpsError("permission-denied", "Tu usuario no está activo.");
    const { accion, ...datos } = request.data || {};
    return ejecutar({
      // El correo sale del token (lo firma Firebase Auth), no del documento.
      actor: { uid, email: request.auth.token?.email || "", rol: u.rol || "", nombre: u.nombre || u.email || "" },
      accion: String(accion || ""),
      datos,
      secreto: process.env.POC_CLAVES_KEY,
    });
  },
);
module.exports.ejecutar = ejecutar;
module.exports.pedirDeSistema = pedirDeSistema;

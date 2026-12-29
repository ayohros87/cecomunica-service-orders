// Recordatorio de lo que espera una DECISIÓN: solicitudes de pago (revisar,
// aprobar), órdenes de compra, caja menuda y, desde 2026-12-23, contratos,
// gestiones y cotizaciones fuera de política (aprobar). Lo pidió Alberto el 2026-12-07 ("agrega recordatorios si
// algo se queda esperando"): el primer lote real de solicitudes de pago salió
// un viernes a las 6 p. m., el único correo fue el de ese momento y el lunes a
// mediodía seguía sin tocar.
//
// Aquí vive la decisión (pura, sin Firestore): a quién se le recuerda qué.
// El cron (triggers/scheduled/recordatorioAprobaciones.js) solo lee y encola.
//
// Las reglas:
//   · Se le recuerda a quien tiene que DECIDIR, que es donde la cadena se
//     tranca para los demás. El trabajo propio de contabilidad (llevar al
//     Vo.Bo., pagar, mandar la orden al proveedor) no entra: lo tiene en su
//     bandeja y en el contador del menú.
//   · Solo lo que le llegó AYER O ANTES (día de Panamá). Lo que llegó hoy ya
//     tiene su correo de hoy.
//   · UN correo por persona con todo lo suyo, no uno por documento.
//   · Sin tope de días ni escalamiento: sale cada día hábil hasta que decida.
//   · Excepción, `diarios` (Alberto, 2026-12-29): a esas personas les llega
//     SIEMPRE, con lo de hoy incluido, y si no hay nada lo dice. Sin eso, que no
//     llegue el correo no distingue «nada pendiente» de «se dañó».
const S = require("./solicitudesPago");
const C = require("./compras");
const CM = require("./cajaMenuda");
const { escapeHtml } = require("./emailRenderer");

const DIA_MS = 86400000;
const PANAMA_MS = -5 * 3600 * 1000; // UTC-5 todo el año
const MAX_FILAS = 30;

function aMs(t) {
  if (t == null || t === "") return null;
  if (typeof t.toMillis === "function") return t.toMillis();
  if (typeof t.toDate === "function") return t.toDate().getTime();
  if (typeof t._seconds === "number") return t._seconds * 1000;
  if (typeof t.seconds === "number") return t.seconds * 1000;
  const n = new Date(t).getTime();
  return Number.isFinite(n) ? n : null;
}

// Medianoche de Panamá del día de `ms`, en ms UTC.
const inicioDelDia = (ms) => Math.floor((ms + PANAMA_MS) / DIA_MS) * DIA_MS - PANAMA_MS;
// Días de calendario (Panamá) entre que llegó y hoy: 1 = ayer.
const diasDesde = (desdeMs, ahoraMs) => Math.round((inicioDelDia(ahoraMs) - inicioDelDia(desdeMs)) / DIA_MS);

const util = (u) => !!u && u.activo !== false && !!String(u.email || "").trim();

// A quién le toca aprobar un gasto de caja: su jefe; sin jefe (o con el jefe
// de baja), administración menos quien lo pidió. Igual que onCajaMenudaWrite.
function apruebanCaja(g, usuarios) {
  if (g.aprobador_uid && util(usuarios[g.aprobador_uid])) return [g.aprobador_uid];
  return Object.keys(usuarios).filter((uid) => usuarios[uid].rol === "administrador" && util(usuarios[uid]) && uid !== g.solicitante_uid);
}

// Contratos y gestiones los aprueba administración o gerencia (firestore.rules);
// una cotización comercial, administración; una de servicio, la jefatura de
// taller, y administración solo si no hay jefatura a quien escribirle (el
// mismo reparto que el correo de solicitud, cotizaciones/onPolitica.js).
const conRol = (usuarios, roles) => Object.keys(usuarios).filter((uid) => roles.includes(usuarios[uid].rol) && util(usuarios[uid]));
function apruebanCotizacion(c, usuarios) {
  const taller = c.origen === "orden" ? conRol(usuarios, ["jefe_taller"]) : [];
  return taller.length ? taller : conRol(usuarios, ["administrador"]);
}

// Desde cuándo espera ESTA aprobación. Lo que ya se aprobó y volvió a la cola
// (contrato editado, gestión con cambio de modelo, cotización devuelta por
// política) cuenta desde que volvió, no desde que se creó.
const desdeContrato = (c) => aMs(c.reaprobacion && c.reaprobacion.at) ?? aMs(c.fecha_creacion) ?? aMs(c.created_at);
function desdeGestion(g) {
  const cambios = Object.values(g.cambio_modelo || {}).filter((x) => x && x.estado === "pendiente").map((x) => aMs(x.propuesto_at)).filter((ms) => ms != null);
  return cambios.length ? Math.min(...cambios) : aMs(g.fecha_solicitud) ?? aMs(g.created_at);
}
const desdeCotizacion = (c) => aMs(c.bloqueada_por_politica && c.bloqueada_por_politica.at) ?? aMs(c.fecha_creacion) ?? aMs(c.created_at);

// Igual que TIPO_LABEL de lib/gestiones.js (aquí no se carga: usa Firestore).
const TIPO_GESTION = { reemplazo: "Reemplazo", demo: "Demo", baja: "Baja de equipos", aumento: "Aumento de equipos", cambio_serial: "Cambio de serial" };
const claseContrato = (c) => (c.reaprobacion ? "Contrato editado" : c.accion === "Renovación" ? "Renovación" : "Contrato nuevo");

const GRUPOS = {
  pagos_revision: { orden: 1, uno: "solicitud de pago por revisar", varios: "solicitudes de pago por revisar", titulo: "Solicitudes de pago por revisar", path: "/pagos/index.html?ver=mias", label: "Revisar las solicitudes" },
  pagos_aprobacion: { orden: 2, uno: "solicitud de pago por aprobar", varios: "solicitudes de pago por aprobar", titulo: "Solicitudes de pago por aprobar", path: "/pagos/index.html?ver=mias", label: "Aprobar las solicitudes" },
  compras: { orden: 3, uno: "orden de compra por aprobar", varios: "órdenes de compra por aprobar", titulo: "Órdenes de compra por aprobar", path: "/compras/index.html?ver=mias", label: "Aprobar las órdenes" },
  caja: { orden: 4, uno: "gasto de caja menuda por aprobar", varios: "gastos de caja menuda por aprobar", titulo: "Caja menuda por aprobar", path: "/caja/index.html", label: "Aprobar los gastos" },
  contratos: { orden: 5, uno: "contrato por aprobar", varios: "contratos por aprobar", titulo: "Contratos por aprobar", path: "/clientes/centro.html?aprobaciones=contratos", label: "Aprobar los contratos" },
  gestiones: { orden: 6, uno: "gestión por aprobar", varios: "gestiones por aprobar", titulo: "Gestiones por aprobar", path: "/clientes/centro.html?aprobaciones=gestiones", label: "Aprobar las gestiones" },
  cotizaciones: { orden: 7, uno: "cotización por aprobar", varios: "cotizaciones por aprobar", titulo: "Cotizaciones por aprobar", path: "/cotizaciones/index.html?estado=borrador&aprobar=1", label: "Aprobar las cotizaciones" },
};

/**
 * Lo que espera a cada persona.
 * @param {object} e
 * @param {Date}   e.ahora
 * @param {Array}  e.solicitudes  solicitudes_pago ({id, ...})
 * @param {object} e.cfgPagos     empresa/solicitudes_pago
 * @param {Array}  e.ordenes      compras ({id, ...})
 * @param {object} e.cfgCompras   empresa/compras
 * @param {Array}  e.gastos       caja_menuda ({id, ...})
 * @param {Array}  e.contratos    contratos ({id, ...})
 * @param {Array}  e.gestiones    gestiones ({id, ...})
 * @param {Array}  e.cotizaciones cotizaciones ({id, ...})
 * @param {object} e.usuarios     { [uid]: { email, nombre, rol, activo } }
 * @param {Array}  e.diarios      uids que reciben el correo todos los días hábiles
 * @returns {Array<{uid, email, nombre, items: Array, diario?: true}>} quien tiene algo, y los diarios
 */
function pendientes({ ahora, solicitudes = [], cfgPagos = {}, ordenes = [], cfgCompras = {}, gastos = [], contratos = [], gestiones = [], cotizaciones = [], usuarios = {}, diarios = [] }) {
  const ahoraMs = ahora.getTime();
  const hoy = inicioDelDia(ahoraMs);
  const porUid = new Map();
  const esDiario = new Set(diarios.filter((uid) => uid && util(usuarios[uid])));
  for (const uid of esDiario) porUid.set(uid, []);
  const poner = (uid, item) => {
    if (!uid || !util(usuarios[uid])) return;
    // Lo de hoy ya tuvo su correo de hoy. Sin fecha no se sabe: se recuerda.
    if (!esDiario.has(uid) && item.desdeMs != null && item.desdeMs >= hoy) return;
    item.dias = item.desdeMs == null ? null : diasDesde(item.desdeMs, ahoraMs);
    if (!porUid.has(uid)) porUid.set(uid, []);
    porUid.get(uid).push(item);
  };

  const cp = S.config(cfgPagos);
  for (const s of solicitudes) {
    if (!s) continue;
    const base = { id: s.id, numero: s.numero || "", que: `${s.beneficiario || ""} — ${s.concepto || ""}`, monto: S.dinero(s.monto), valor: Number(s.monto) || 0, urgente: s.urgente === true };
    if (s.estado === "revision") poner(cp.revisor_uid, { ...base, grupo: "pagos_revision", desdeMs: aMs(s.envio && s.envio.at) ?? aMs(s.updated_at) });
    else if (s.estado === "aprobacion") poner(cp.aprobador_uid, { ...base, grupo: "pagos_aprobacion", desdeMs: aMs(s.revision && s.revision.at) ?? aMs(s.updated_at) });
  }

  for (const o of ordenes) {
    if (!o || o.estado !== "aprobacion") continue;
    const item = { id: o.id, numero: `OC ${o.numero || ""}`.trim(), que: (o.proveedor && o.proveedor.nombre) || "", monto: C.dinero(C.totalDe(o), o.moneda), valor: null, urgente: false, grupo: "compras", desdeMs: aMs(o.envio && o.envio.at) ?? aMs(o.updated_at) };
    for (const uid of C.quienesAprueban(o, cfgCompras)) poner(uid, { ...item });
  }

  for (const g of gastos) {
    if (!g || g.estado !== "solicitado") continue;
    const item = { id: g.id, numero: g.numero || "", que: `${g.solicitante_nombre || ""} — ${g.concepto || ""}`, monto: S.dinero(g.monto), valor: Number(g.monto) || 0, urgente: false, grupo: "caja", desdeMs: aMs(g.created_at) };
    for (const uid of apruebanCaja(g, usuarios)) {
      if (CM.esAprobador(g, { uid, rol: usuarios[uid].rol })) poner(uid, { ...item });
    }
  }

  // Los eliminados conservan su estado: no son cola de nadie.
  const cliente = (x) => x.cliente_nombre || "Cliente sin nombre";
  const aprobadores = conRol(usuarios, ["administrador", "gerente"]);
  for (const c of contratos) {
    if (!c || c.deleted === true || c.estado !== "pendiente_aprobacion") continue;
    const mes = Number(c.total_mensual) || 0;
    const item = { id: c.id, numero: c.contrato_id || c.id, que: `${cliente(c)} — ${claseContrato(c)}`, monto: mes ? `${S.dinero(mes)}/mes` : "", valor: null, urgente: false, grupo: "contratos", desdeMs: desdeContrato(c) };
    for (const uid of aprobadores) poner(uid, { ...item });
  }
  for (const g of gestiones) {
    if (!g || g.deleted === true || g.estado !== "pendiente_aprobacion") continue;
    const item = { id: g.id, numero: g.id, que: `${cliente(g)} — ${TIPO_GESTION[g.tipo] || g.tipo || "Gestión"}`, monto: "", valor: null, urgente: false, grupo: "gestiones", desdeMs: desdeGestion(g) };
    for (const uid of aprobadores) poner(uid, { ...item });
  }
  for (const c of cotizaciones) {
    if (!c || c.deleted === true || c.estado !== "borrador" || c.requiere_aprobacion !== true) continue;
    const item = { id: c.id, numero: c.cotizacion_id || c.id, que: cliente(c), monto: S.dinero(c.total), valor: null, urgente: false, grupo: "cotizaciones", desdeMs: desdeCotizacion(c) };
    for (const uid of apruebanCotizacion(c, usuarios)) poner(uid, { ...item });
  }

  return [...porUid.entries()].map(([uid, items]) => ({
    uid, email: String(usuarios[uid].email).trim().toLowerCase(), nombre: usuarios[uid].nombre || "", items,
    ...(esDiario.has(uid) ? { diario: true } : {}),
  }));
}

const espera = (dias) => (dias == null ? "" : dias <= 0 ? "desde hoy" : dias === 1 ? "desde ayer" : `hace ${dias} días`);

/**
 * El correo de una persona: { subject, preheader, bodyContent, ctaUrl,
 * ctaLabel, text, total, urgente, grupos }.
 */
function correo(persona, baseUrl) {
  if (!persona.items.length) {
    const nada = "No tienes nada por aprobar.";
    const pie = "Este correo te llega de lunes a viernes a las 8:00 a. m., haya o no algo pendiente.";
    return {
      subject: "Recordatorio · no tienes nada por aprobar", preheader: nada,
      bodyContent: `
      <p style="margin:0 0 4px;font:14px/1.5 Arial,sans-serif;">${nada}</p>
      <p style="margin:14px 0 0;font:12px/1.5 Arial,sans-serif;color:#6b7280;">${pie}</p>`,
      text: `${nada}\n\n${pie}`,
      ctaUrl: `${baseUrl}/index.html`, ctaLabel: "Abrir el sistema",
      total: 0, urgente: false, grupos: [],
    };
  }
  const grupos = Object.keys(GRUPOS)
    .map((k) => ({ k, ...GRUPOS[k], items: persona.items.filter((i) => i.grupo === k) }))
    .filter((g) => g.items.length)
    .sort((a, b) => a.orden - b.orden);
  // Primero lo urgente; después lo que más lleva.
  for (const g of grupos) g.items.sort((a, b) => (Number(b.urgente) - Number(a.urgente)) || ((b.dias ?? 9999) - (a.dias ?? 9999)) || String(a.numero).localeCompare(String(b.numero)));

  const total = persona.items.length;
  const urgente = persona.items.some((i) => i.urgente);
  const masViejo = Math.max(0, ...persona.items.map((i) => i.dias || 0));
  const partes = grupos.map((g) => `${g.items.length} ${g.items.length === 1 ? g.uno : g.varios}`);
  const lista = partes.length > 1 ? `${partes.slice(0, -1).join(", ")} y ${partes[partes.length - 1]}` : partes[0];
  const subject = `${urgente ? "URGENTE · " : ""}Recordatorio · ${total === 1 ? "te espera" : "te esperan"} ${lista}${masViejo >= 2 ? ` (hace ${masViejo} días)` : ""}`;
  const intro = `Esto ${persona.diario ? "espera" : "sigue esperando"} tu decisión${masViejo >= 2 ? `; lo más viejo lleva ${masViejo} días` : ""}. Mientras no lo pases, no avanza al siguiente paso.`;

  const td = "padding:5px 12px 5px 0;vertical-align:top;";
  const tag = '<b style="color:#b91c1c;">URGENTE</b> · ';
  const html = grupos.map((g) => {
    const visibles = g.items.slice(0, MAX_FILAS);
    const suma = g.items.every((i) => i.valor != null) && g.items.length > 1 ? g.items.reduce((n, i) => n + Math.round(i.valor * 100), 0) / 100 : null;
    return `
      <h3 style="margin:16px 0 6px;font:700 15px Arial,sans-serif;color:#111827;">${escapeHtml(g.titulo)} · ${g.items.length}</h3>
      <table role="presentation" style="border-collapse:collapse;font:14px Arial,sans-serif;margin:0 0 4px;">
        ${visibles.map((i) => `<tr><td style="${td}color:#6b7280;white-space:nowrap;">${escapeHtml(i.numero)}</td><td style="${td}">${i.urgente ? tag : ""}${escapeHtml(i.que)}</td><td style="${td}text-align:right;white-space:nowrap;"><b>${escapeHtml(i.monto)}</b></td><td style="${td}color:#6b7280;white-space:nowrap;">${escapeHtml(espera(i.dias))}</td></tr>`).join("")}
        ${suma != null ? `<tr><td style="${td}"></td><td style="${td}border-top:1px solid #d1d5db;"><b>Total</b></td><td style="${td}border-top:1px solid #d1d5db;text-align:right;white-space:nowrap;"><b>${escapeHtml(S.dinero(suma))}</b></td><td></td></tr>` : ""}
      </table>
      ${g.items.length > MAX_FILAS ? `<p style="margin:0 0 4px;font:13px Arial,sans-serif;color:#6b7280;">…y ${g.items.length - MAX_FILAS} más.</p>` : ""}
      ${grupos.length > 1 ? `<p style="margin:0 0 4px;font:13px Arial,sans-serif;"><a href="${escapeHtml(baseUrl + g.path)}">${escapeHtml(g.label)}</a></p>` : ""}`;
  }).join("");

  const bodyContent = `
      <p style="margin:0 0 4px;font:14px/1.5 Arial,sans-serif;">${escapeHtml(intro)}</p>
      ${html}
      <p style="margin:14px 0 0;font:12px/1.5 Arial,sans-serif;color:#6b7280;">${persona.diario ? "Este correo te llega de lunes a viernes a las 8:00 a. m., haya o no algo pendiente." : "Este recordatorio sale de lunes a viernes a las 8:00 a. m. mientras tengas algo esperando desde el día anterior."}</p>`;

  const text = [intro, "",
    ...grupos.flatMap((g) => [`${g.titulo} · ${g.items.length}`,
      ...g.items.slice(0, MAX_FILAS).map((i) => [i.urgente ? "URGENTE" : "", i.numero, i.que, i.monto, espera(i.dias)].filter(Boolean).join(" · ")),
      `${g.label}: ${baseUrl}${g.path}`, ""]),
  ].join("\n");

  return {
    subject, preheader: intro, bodyContent, text,
    ctaUrl: `${baseUrl}${grupos[0].path}`,
    ctaLabel: grupos.length > 1 ? "Abrir lo que me toca" : grupos[0].label,
    total, urgente, grupos: grupos.map((g) => ({ grupo: g.k, n: g.items.length })),
  };
}

module.exports = { pendientes, correo, inicioDelDia, diasDesde, apruebanCaja, GRUPOS, TIPO_GESTION, MAX_FILAS };

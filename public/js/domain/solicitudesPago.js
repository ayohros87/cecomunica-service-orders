// @ts-nocheck
/* global window */
// Solicitudes de pago — estados, quién puede hacer qué, validación, la hoja
// para imprimir y los correos. Lógica PURA (sin Firestore). La comparten la
// pantalla (pagos/index.html), la bandeja de caja menuda, el servidor
// (callable solicitudesPago) y las pruebas
// (functions/test/solicitudesPago.test.js).
//
// OJO: functions/src/domain/solicitudesPago.js es COPIA EXACTA de este
// archivo. Si cambias uno, copia el otro: la prueba S9 falla si se separan.
//
// De dónde salen las reglas:
//  · Cheila (contabilidad), cuestionario y muestras del 2026-11-26: se paga
//    por ACH o cheque; la solicitud lleva factura y respaldo; firman
//    preparado/solicitado, revisado (Zuleika Díaz), aprobado (Alberto Yohros)
//    y Vo.Bo. (Sr. José/Joseph Bettsack; de $5,000 hacia arriba, el Sr.
//    Michael). Al pagar se anota fecha, método, referencia del banco y mes.
//    Lo que más tiempo le quita: buscar las firmas una por una.
//  · Alberto, 2026-11-27: la revisión de Zuleika y su aprobación son pasos
//    DENTRO del sistema; el Vo.Bo. del director sigue en papel, sobre una
//    hoja que imprime el sistema con lo ya aprobado. Contabilidad manda las
//    solicitudes EN LOTE, no una a una (salvo una urgente), y a quien le toca
//    aprobar le llega un correo para que no se estanque.
//
// Recorrido (campo `estado`):
//   borrador → revision → aprobacion → aprobada → por_pagar → pagada
//   · borrador:   contabilidad la prepara (y aquí vuelve si la devuelven)
//   · revision:   espera a quien revisa
//   · aprobacion: espera a quien aprueba
//   · aprobada:   se imprime y se lleva al Vo.Bo. del director (papel)
//   · por_pagar:  ya tiene el Vo.Bo. (o no lo lleva): contabilidad paga
//   salida: anulada (solo un borrador)
//
// Todo cambio de estado pasa por el servidor: el navegador no escribe en
// solicitudes_pago (firestore.rules).
(function () {
  const CONFIG_DEFECTO = {
    revisor_uid: null,
    aprobador_uid: null,
    // Quién pone el Vo.Bo. en papel, según el monto.
    vobo_nombre: "Sr. Joseph Bettsack",
    vobo_mayor_desde: 5000,
    vobo_mayor_nombre: "Sr. Michael Bettsack",
  };

  // Información financiera: solo administración y contabilidad.
  const ROLES = ["administrador", "contabilidad"];
  // "transferencia" (2026-12-04): el pago a un proveedor de fuera (las órdenes
  // de compra internacionales dicen "PAYMENT: W/T").
  const MEDIANTE = { ach: "ACH", cheque: "CHEQUE", transferencia: "TRANSFERENCIA" };
  const ESTADOS = {
    borrador: { label: "Borrador", tono: "neutro" },
    revision: { label: "Por revisar", tono: "aviso" },
    aprobacion: { label: "Por aprobar", tono: "aviso" },
    aprobada: { label: "Por Vo.Bo.", tono: "info" },
    por_pagar: { label: "Por pagar", tono: "info" },
    pagada: { label: "Pagada", tono: "listo" },
    anulada: { label: "Anulada", tono: "neutro" },
  };
  const ABIERTAS = ["borrador", "revision", "aprobacion", "aprobada", "por_pagar"];
  const MAX_FACTURAS = 20;
  const MAX_ADJUNTOS = 8;
  const MAX_LOTE = 50;
  const MONTO_MAXIMO = 999999.99;

  const num = (v) => {
    const n = typeof v === "number" ? v : parseFloat(String(v == null ? "" : v).replace(/,/g, ""));
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
  };
  const centavos = (v) => Math.round((Number(v) || 0) * 100);
  const texto = (s, max) => String(s == null ? "" : s).trim().replace(/\s+/g, " ").slice(0, max);
  const dinero = (n) => `$${(Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const msDe = (t) => (t && typeof t.toMillis === "function" ? t.toMillis() : (t instanceof Date ? t.getTime() : Number(t) || 0));
  // Panamá es UTC−5 todo el año.
  const fechaPanama = (ms) => (ms ? new Date(ms - 5 * 3600000).toISOString().slice(0, 10) : "");
  const dmy = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(iso || "") ? iso.split("-").reverse().join("/") : "");
  const numero = (n) => `SP-${String(n).padStart(4, "0")}`;
  const numeroLote = (n) => `LT-${String(n).padStart(4, "0")}`;

  function config(doc) {
    const d = doc || {};
    const uid = (v) => (typeof v === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(v) ? v : null);
    const nombre = (v, def) => (typeof v === "string" ? v.trim().slice(0, 80) : def);
    const desde = Number(d.vobo_mayor_desde);
    return {
      revisor_uid: uid(d.revisor_uid),
      aprobador_uid: uid(d.aprobador_uid),
      vobo_nombre: nombre(d.vobo_nombre, CONFIG_DEFECTO.vobo_nombre),
      vobo_mayor_desde: Number.isFinite(desde) && desde > 0 ? desde : CONFIG_DEFECTO.vobo_mayor_desde,
      vobo_mayor_nombre: nombre(d.vobo_mayor_nombre, CONFIG_DEFECTO.vobo_mayor_nombre),
    };
  }

  // Sin quién revise y quién apruebe no se puede enviar nada. Y no puede ser
  // la misma persona: son dos pares de ojos.
  function configLista(cfg) {
    const c = config(cfg);
    return !!c.revisor_uid && !!c.aprobador_uid && c.revisor_uid !== c.aprobador_uid;
  }

  // Quien revisa también prepara (Zuleika, 2026-12-14: "al ser yo quien genera
  // la solicitud, esta debería enviarse directamente a tu persona para
  // aprobación"). Su envío ya es su revisión: el lote pasa directo a quien
  // aprueba y no le llega a ella un correo para revisar lo que acaba de mandar.
  function saltaRevision(yo, cfg) {
    return !!(yo && yo.uid) && yo.uid === config(cfg).revisor_uid;
  }

  const puedePreparar = (rol) => ROLES.includes(rol);
  // Quién firma el Vo.Bo.: cambia de $5,000 hacia arriba. TODA solicitud lo
  // lleva, también la que repone la caja menuda (Alberto, 2026-11-30: "esa
  // solicitud sí lleva todo el proceso").
  function voboDe(sp, cfg) {
    if (!sp) return "";
    const c = config(cfg);
    return (num(sp.monto) || 0) >= c.vobo_mayor_desde ? c.vobo_mayor_nombre : c.vobo_nombre;
  }

  // Qué puede hacer `yo` ({uid, rol}) con la solicitud. El servidor decide con
  // esta misma función.
  function acciones(sp, yo, cfg) {
    const out = [];
    if (!sp || !yo || !yo.uid || !ROLES.includes(yo.rol)) return out;
    const c = config(cfg);
    switch (sp.estado) {
      case "borrador": out.push("editar", "enviar", "anular"); break;
      case "revision": if (yo.uid === c.revisor_uid) out.push("revisar", "devolver"); break;
      case "aprobacion": if (yo.uid === c.aprobador_uid) out.push("aprobar", "devolver"); break;
      case "aprobada": out.push("imprimir", "vobo"); break;
      case "por_pagar": out.push("imprimir", "pagar"); break;
      case "pagada": out.push("imprimir"); break;
      default: break;
    }
    return out;
  }

  // La solicitud está esperando a `yo`.
  function meToca(sp, yo, cfg) {
    if (!sp || !yo || !ROLES.includes(yo.rol)) return false;
    const c = config(cfg);
    if (sp.estado === "revision") return yo.uid === c.revisor_uid;
    if (sp.estado === "aprobacion") return yo.uid === c.aprobador_uid;
    // Lo demás es trabajo de contabilidad (y de quien la preparó).
    const suya = !!sp.preparado && sp.preparado.por_uid === yo.uid;
    if (sp.estado === "borrador") return yo.rol === "contabilidad" || suya;
    if (["aprobada", "por_pagar"].includes(sp.estado)) {
      return yo.rol === "contabilidad" || (suya && !sigueContabilidad(sp, c));
    }
    return false;
  }

  // Lo que prepara quien revisa, una vez aprobado lo sigue contabilidad: el
  // Vo.Bo. y el pago no se quedan en la lista de quien revisa (2026-12-17). Lo
  // encuentra igual en los filtros "Por Vo.Bo." y "Por pagar".
  function sigueContabilidad(sp, cfg) {
    const uid = sp && sp.preparado && sp.preparado.por_uid;
    return !!uid && uid === config(cfg).revisor_uid;
  }

  // Una frase: en manos de quién está. `nombres` = { [uid]: nombre }.
  function esperaA(sp, cfg, nombres = {}) {
    const c = config(cfg);
    switch (sp && sp.estado) {
      case "borrador": return sp.devolucion ? `Devuelta por ${sp.devolucion.por_nombre || "quien revisa"}: corrígela y reenvíala` : "Sin enviar";
      case "revision": return `Espera la revisión de ${nombres[c.revisor_uid] || "quien revisa"}`;
      case "aprobacion": return `Espera la aprobación de ${nombres[c.aprobador_uid] || "quien aprueba"}`;
      case "aprobada": return `Imprimir y llevar al Vo.Bo. de ${voboDe(sp, c) || "dirección"}`;
      case "por_pagar": return "Lista para pagar";
      default: return "";
    }
  }

  // Valida lo que escribió contabilidad. Lista de problemas en sus palabras;
  // vacía = se puede guardar.
  function validar(f) {
    const e = [];
    const d = f || {};
    const monto = num(d.monto);
    if (texto(d.beneficiario, 120).length < 3) e.push("Escribe a quién se le paga.");
    if (!(monto > 0)) e.push("Escribe el monto.");
    else if (monto > MONTO_MAXIMO) e.push("El monto es demasiado grande.");
    if (!MEDIANTE[d.mediante]) e.push("Elige si se paga por ACH, con cheque o por transferencia.");
    if (texto(d.concepto, 300).length < 3) e.push("Escribe el concepto del pago.");
    if (d.mes && !/^\d{4}-(0[1-9]|1[0-2])$/.test(String(d.mes))) e.push("El mes que se paga no es válido.");
    const facturas = Array.isArray(d.facturas) ? d.facturas : [];
    if (facturas.length > MAX_FACTURAS) e.push(`Máximo ${MAX_FACTURAS} facturas por solicitud.`);
    let suma = 0;
    for (const x of facturas) {
      const m = num(x && x.monto);
      if (!(m > 0)) { e.push("Cada factura lleva su monto."); break; }
      suma += centavos(m);
    }
    // Si se detallan facturas, tienen que sumar lo que se pide pagar.
    if (facturas.length && monto > 0 && !e.length && suma !== centavos(monto)) {
      e.push(`Las facturas suman ${dinero(suma / 100)} y la solicitud dice ${dinero(monto)}.`);
    }
    if ((Array.isArray(d.adjuntos) ? d.adjuntos : []).length > MAX_ADJUNTOS) e.push(`Máximo ${MAX_ADJUNTOS} adjuntos.`);
    return e;
  }

  // Lo que se guarda de un formulario ya validado (sin estado ni firmas).
  function contenido(f) {
    const d = f || {};
    return {
      beneficiario: texto(d.beneficiario, 120),
      monto: num(d.monto),
      mediante: d.mediante,
      concepto: texto(d.concepto, 300),
      mes: /^\d{4}-(0[1-9]|1[0-2])$/.test(String(d.mes || "")) ? String(d.mes) : "",
      solicitado_por: texto(d.solicitado_por, 80),
      facturas: (Array.isArray(d.facturas) ? d.facturas : []).slice(0, MAX_FACTURAS).map((x) => ({
        numero: texto(x.numero, 40), monto: num(x.monto), descripcion: texto(x.descripcion, 200),
      })),
      adjuntos: (Array.isArray(d.adjuntos) ? d.adjuntos : []).slice(0, MAX_ADJUNTOS)
        .filter((a) => a && typeof a.path === "string" && a.path)
        .map((a) => ({ path: String(a.path).slice(0, 300), tipo: texto(a.tipo, 60), nombre: texto(a.nombre, 80) })),
    };
  }

  // ── Lo que nace de caja menuda ─────────────────────────────────────────
  // Un reembolso que pasa del tope no sale del fondo: se paga por ACH con
  // solicitud de pago. Ya trae el visto bueno del jefe.
  function desdeGasto(g) {
    const dia = (t) => fechaPanama(msDe(t));
    const consta = [{ que: "Pedido", por: g.solicitante_nombre || "", fecha: dia(g.created_at) }];
    if (g.aprobacion) consta.push({ que: "Visto bueno del jefe", por: g.aprobacion.por_nombre || "", fecha: dia(g.aprobacion.at) });
    return {
      beneficiario: texto(g.solicitante_nombre, 120),
      monto: num(g.monto),
      mediante: "ach",
      concepto: texto(`Reembolso: ${g.concepto || ""}`, 300),
      mes: "",
      solicitado_por: texto(g.solicitante_nombre, 80),
      facturas: [{ numero: texto(g.factura_numero, 40), monto: num(g.monto),
        descripcion: texto([g.concepto, g.proveedor, g.categoria, dmy(g.fecha_gasto)].filter(Boolean).join(" · "), 200) }],
      adjuntos: (Array.isArray(g.recibos) ? g.recibos : []).slice(0, MAX_ADJUNTOS)
        .map((a) => ({ path: String(a.path || "").slice(0, 300), tipo: texto(a.tipo, 60), nombre: texto(a.nombre, 80) })),
      consta,
    };
  }

  // El cheque que repone el fondo, a nombre de quien lo custodia, con la
  // lista de los recibos que se pagaron del fondo. Lleva el proceso completo
  // (revisión, aprobación y Vo.Bo.): es ahí donde el director ve los recibos
  // de hasta el tope, que no llevan Vo.Bo. uno por uno.
  function desdeReposicion(r) {
    const items = Array.isArray(r.items) ? r.items : [];
    return {
      beneficiario: texto(r.created_by_nombre, 120),
      monto: num(r.total),
      mediante: "cheque",
      concepto: texto(`Reembolso de caja menuda ${r.desde || ""} al ${r.hasta || ""}`, 300),
      mes: "",
      solicitado_por: "",
      facturas: [],
      adjuntos: [],
      recibos: items.slice(0, 200).map((it) => ({ numero: it.numero || "", fecha: it.fecha || "", beneficiario: it.beneficiario || "",
        categoria: it.categoria || "", concepto: it.concepto || "", aprobo: it.aprobo || "", monto: num(it.monto) || 0 })),
      consta: [{ que: `Reposición ${r.numero || ""} preparada`, por: r.created_by_nombre || "", fecha: r.fecha || "" }],
    };
  }

  // ── Lo que nace de Compras ─────────────────────────────────────────────
  // Zuleika, 2026-12-03: "que Contabilidad seleccione una o varias órdenes
  // de compra para gestionar una sola solicitud de pago, así como registrar
  // abonos parciales o pagos totales". `ocs` = las órdenes (con id);
  // `aplicacion` = [{ id, monto, factura }], cuánto se le paga a cada una, en
  // la moneda de la orden. Si la orden no es en dólares, `monto` es lo que
  // sale del banco en B/. y las órdenes van en el concepto.
  function desdeCompras(ocs, aplicacion, { mediante = "", monto = null, concepto = "" } = {}) {
    const porId = new Map((ocs || []).map((o) => [o.id, o]));
    const dia = (t) => fechaPanama(msDe(t));
    const filas = (aplicacion || []).map((a) => ({ oc: porId.get(a.id) || {}, monto: num(a.monto) || 0, factura: texto(a.factura, 40) }));
    const primera = (filas[0] && filas[0].oc) || {};
    const enDolares = (primera.moneda || "USD") === "USD";
    const simbolo = enDolares ? "$" : (primera.moneda === "EUR" ? "€" : `${primera.moneda} `);
    const plata = (n) => `${simbolo}${(Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const queEs = (f) => {
      const total = Number(f.oc.total) || 0;
      const antes = Number(f.oc.pagado) || 0;
      if (centavos(f.monto) >= centavos(total)) return "pago total";
      return centavos(antes + f.monto) >= centavos(total) ? `saldo (total de la orden ${plata(total)})` : `abono (total de la orden ${plata(total)})`;
    };
    const suma = filas.reduce((n, f) => n + centavos(f.monto), 0) / 100;
    const numeros = filas.map((f) => `OC ${f.oc.numero || ""}`).join(", ");
    const proveedor = (primera.proveedor && primera.proveedor.nombre) || "";
    const adjuntos = [];
    for (const f of filas) {
      for (const a of (Array.isArray(f.oc.adjuntos) ? f.oc.adjuntos : [])) {
        if (adjuntos.length < MAX_ADJUNTOS && a && a.path && !adjuntos.some((x) => x.path === a.path)) {
          adjuntos.push({ path: String(a.path).slice(0, 300), tipo: texto(a.tipo, 60), nombre: texto(a.nombre, 80) });
        }
      }
    }
    return {
      beneficiario: texto(proveedor, 120),
      monto: enDolares ? suma : num(monto),
      mediante,
      concepto: texto(concepto, 300) || texto(enDolares
        ? `Compra: ${numeros}`
        : `Compra: ${filas.map((f) => `OC ${f.oc.numero || ""} ${plata(f.monto)} (${queEs(f)})`).join(", ")}`, 300),
      mes: "",
      solicitado_por: "",
      facturas: enDolares ? filas.map((f) => ({ numero: f.factura, monto: f.monto,
        descripcion: texto(`Orden de compra ${f.oc.numero || ""}: ${queEs(f)}`, 200) })) : [],
      adjuntos,
      consta: filas.filter((f) => f.oc.aprobacion).map((f) => ({ que: `Orden de compra ${f.oc.numero || ""} aprobada`,
        por: f.oc.aprobacion.por_nombre || "", fecha: dia(f.oc.aprobacion.at) })),
    };
  }

  // De dónde viene la solicitud, en palabras.
  function origenTxt(origen) {
    if (!origen) return "";
    if (origen.tipo === "compras") return `Compras · ${origen.numero || ""}`;
    return `Caja menuda · ${origen.numero || ""}`;
  }

  // ── El monto en letras ─────────────────────────────────────────────────
  const UNI = ["", "UN", "DOS", "TRES", "CUATRO", "CINCO", "SEIS", "SIETE", "OCHO", "NUEVE", "DIEZ", "ONCE", "DOCE",
    "TRECE", "CATORCE", "QUINCE", "DIECISÉIS", "DIECISIETE", "DIECIOCHO", "DIECINUEVE", "VEINTE", "VEINTIÚN",
    "VEINTIDÓS", "VEINTITRÉS", "VEINTICUATRO", "VEINTICINCO", "VEINTISÉIS", "VEINTISIETE", "VEINTIOCHO", "VEINTINUEVE"];
  const DEC = ["", "", "", "TREINTA", "CUARENTA", "CINCUENTA", "SESENTA", "SETENTA", "OCHENTA", "NOVENTA"];
  const CEN = ["", "CIENTO", "DOSCIENTOS", "TRESCIENTOS", "CUATROCIENTOS", "QUINIENTOS", "SEISCIENTOS", "SETECIENTOS",
    "OCHOCIENTOS", "NOVECIENTOS"];
  function hasta999(n) {
    if (n === 100) return "CIEN";
    const r = n % 100;
    const dec = r < 30 ? UNI[r] : DEC[Math.floor(r / 10)] + (r % 10 ? ` Y ${UNI[r % 10]}` : "");
    return [CEN[Math.floor(n / 100)], dec].filter(Boolean).join(" ");
  }
  // 183.18 → "CIENTO OCHENTA Y TRES CON 18/100". Hasta 999,999.99.
  function enLetras(monto) {
    const c = centavos(monto);
    if (monto === "" || monto == null || !Number.isFinite(Number(monto)) || c < 0 || c >= 100000000) return "";
    const entero = Math.floor(c / 100);
    const miles = Math.floor(entero / 1000), resto = entero % 1000;
    const partes = [];
    if (miles) partes.push(miles === 1 ? "MIL" : `${hasta999(miles)} MIL`);
    // "UN" solo va delante de MIL: al final es UNO (VEINTIUNO, TREINTA Y UNO).
    if (resto) partes.push(hasta999(resto).replace(/VEINTIÚN$/, "VEINTIUNO").replace(/(^| )UN$/, "$1UNO"));
    return `${partes.join(" ") || "CERO"} CON ${String(c % 100).padStart(2, "0")}/100`;
  }

  const MESES_LARGOS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre",
    "octubre", "noviembre", "diciembre"];
  // "2026-11-18" → "18 de noviembre de 2026"
  function fechaLarga(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
    return m ? `${Number(m[3])} de ${MESES_LARGOS[Number(m[2]) - 1]} de ${m[1]}` : "";
  }

  // 1796918452093 → "11:00 a. m." (hora de Panamá, UTC−5).
  function horaPanama(ms) {
    if (!ms) return "";
    const d = new Date(ms - 5 * 3600000);
    const h = d.getUTCHours();
    return `${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, "0")} ${h < 12 ? "a. m." : "p. m."}`;
  }
  // El código que el servidor le da a cada firma ("AH8RU4" → "AH8-RU4").
  // Solo lo genera la callable, al azar, en el momento de firmar: el papel
  // se compara con el sistema (Alberto, 2026-12-10: "algo que identifique
  // que realmente fue aprobada por la persona").
  const CODIGO_LETRAS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const codigoTxt = (c) => (typeof c === "string" && /^[A-Z0-9]{6}$/.test(c) ? `${c.slice(0, 3)}-${c.slice(3)}` : "");

  // ── La hoja para imprimir ──────────────────────────────────────────────
  // El formato de contabilidad: "Páguese a la orden de · La suma de (en
  // letras) · En concepto de · Mediante" y las casillas de firma. Lo que ya
  // se firmó en el sistema sale con nombre, fecha, hora y código; el Vo.Bo.
  // queda en blanco para la firma a mano. `hoy` es YYYY-MM-DD.
  function hoja(sp, cfg, { hoy = "" } = {}) {
    const s = sp || {};
    const dia = (t) => fechaPanama(msDe(t));
    const vacia = (rol, nombre) => ({ rol, nombre: nombre || "", fecha: "", hora: "", codigo: "" });
    const firmado = (rol, f) => (f && f.at
      ? { rol, nombre: f.por_nombre || "", fecha: dmy(dia(f.at)), hora: horaPanama(msDe(f.at)), codigo: codigoTxt(f.codigo) }
      : vacia(rol, f && f.por_nombre));
    // El pedido de quien solicita (caja menuda) ya va en su casilla.
    const pedido = s.solicitado_por ? (Array.isArray(s.consta) ? s.consta : []).find((c) => c && c.que === "Pedido") : null;
    const firmas = [
      s.solicitado_por
        ? { ...vacia("Solicitado por", s.solicitado_por), fecha: pedido ? dmy(pedido.fecha) : "" }
        : firmado("Preparado por", s.preparado),
      firmado("Revisado por", s.revision),
      firmado("Aprobado", s.aprobacion),
      vacia("Vo.Bo.", voboDe(s, cfg)),
    ];
    // Lo que consta y NO está ya en las casillas de firma (no se repite).
    const consta = (Array.isArray(s.consta) ? s.consta : []).filter((c) => c && c !== pedido)
      .map((c) => ({ que: c.que, por: c.por, fecha: c.fecha, hora: "", codigo: "" }));
    const paso = (que, f) => {
      if (f && f.at) consta.push({ que, por: f.por_nombre || "", fecha: dia(f.at), hora: horaPanama(msDe(f.at)), codigo: codigoTxt(f.codigo) });
    };
    if (s.solicitado_por) paso("Solicitud preparada", s.preparado);
    if (s.pago && s.pago.at) {
      consta.push({ que: `Pagada (${MEDIANTE[s.pago.metodo] || ""} ${s.pago.referencia || ""})`.replace(/\s+\)/, ")"),
        por: s.pago.por_nombre || "", fecha: s.pago.fecha || dia(s.pago.at), hora: "", codigo: "" });
    }
    return {
      id: s.id || "",
      ref: s.numero || "",
      fecha: dia(s.envio && s.envio.at) || dia(s.created_at) || hoy,
      lote: s.lote || "",
      origen: origenTxt(s.origen),
      adjuntos: Array.isArray(s.adjuntos) ? s.adjuntos.length : 0,
      beneficiario: s.beneficiario || "",
      monto: num(s.monto) || 0,
      letras: enLetras(s.monto),
      mediante: MEDIANTE[s.mediante] || "",
      concepto: s.concepto || "",
      urgente: s.urgente === true,
      detalle: (Array.isArray(s.facturas) ? s.facturas : []).map((x) => ({ factura: x.numero || "", monto: num(x.monto) || 0, descripcion: x.descripcion || "" })),
      recibos: Array.isArray(s.recibos) ? s.recibos : [],
      consta,
      firmas,
    };
  }

  // ── El paquete impreso ─────────────────────────────────────────────────
  // Media carta, dos por hoja carta (Alberto, 2026-12-10: cada solicitud se
  // engrapa con su factura, así que se cortan por la línea). Cabe en media
  // carta sin recibos y con hasta 6 renglones entre facturas y lo que consta
  // (medido en Chrome con beneficiario de 120 letras y concepto de 300). Lo
  // que no cabe sale en carta completa, al final, para no dejar mitades en
  // blanco. Con más de una solicitud va primero la portada del lote: en
  // media carta hasta PORTADA_MEDIA renglones.
  const PORTADA_MEDIA = 16;
  const cabeEnMedia = (h) => !!h && !(h.recibos || []).length && (h.detalle || []).length + (h.consta || []).length <= 6;

  // `hojas` = lo que devuelve hoja(), en el orden en que se quieren.
  //   → { orden, total, portada: "" | "media" | "completa", paginas, hojas }
  //   orden:   las solicitudes en el orden del paquete (como en la portada)
  //   paginas: [{ tamano: "media" | "completa", piezas: [{ tipo: "portada" } | { tipo: "solicitud", h, n }] }]
  //   hojas:   cuántas hojas carta salen (la de muchos recibos puede ocupar más de una)
  function paquete(hojas) {
    const lista = (Array.isArray(hojas) ? hojas : []).filter(Boolean);
    const medias = lista.filter(cabeEnMedia);
    const completas = lista.filter((h) => !cabeEnMedia(h));
    const orden = [...medias, ...completas];
    const n = new Map(orden.map((h, i) => [h, i + 1]));
    const portada = orden.length > 1 ? (orden.length <= PORTADA_MEDIA ? "media" : "completa") : "";
    const pieza = (h) => ({ tipo: "solicitud", h, n: n.get(h) });
    const enMedia = [...(portada === "media" ? [{ tipo: "portada" }] : []), ...medias.map(pieza)];
    const paginas = [];
    if (portada === "completa") paginas.push({ tamano: "completa", piezas: [{ tipo: "portada" }] });
    for (let i = 0; i < enMedia.length; i += 2) paginas.push({ tamano: "media", piezas: enMedia.slice(i, i + 2) });
    completas.forEach((h) => paginas.push({ tamano: "completa", piezas: [pieza(h)] }));
    // Unos 35 renglones caben en la carta completa; los demás pasan a otra.
    const extra = completas.reduce((t, h) => t + Math.ceil(Math.max(0, (h.recibos || []).length + (h.detalle || []).length - 35) / 50), 0);
    return {
      orden,
      total: orden.reduce((t, h) => t + centavos(h.monto), 0) / 100,
      portada,
      paginas,
      hojas: paginas.length + extra + (portada === "completa" && orden.length > 45 ? 1 : 0),
    };
  }

  // ── El cuadro para el banco ────────────────────────────────────────────
  // Lo que contabilidad pega en el correo a Finanzas para que se aprueben
  // las ACH en el banco ("Transacciones ACH Banistmo C Comunica <fecha>").
  // Hasta 2026-12 lo armaba en Excel y lo pegaba como imagen; el del
  // 2026-12-10 decía un total B/. 82.55 menor que la suma de sus filas
  // (faltaba la primera). Aquí sale de las solicitudes marcadas, con el
  // total sumado por el sistema (Alberto, 2026-12-10: "procede").
  const montoTxt = (n) => (Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  // El concepto, y los números de factura que no estén ya escritos en él.
  function descripcionBanco(s) {
    const concepto = texto(s && s.concepto, 300);
    const nums = (Array.isArray(s && s.facturas) ? s.facturas : []).map((f) => texto(f && f.numero, 40))
      .filter((n) => n && !/^s\/?n$/i.test(n));
    const faltan = [...new Set(nums.filter((n) => !concepto.includes(n)))];
    if (!faltan.length) return concepto;
    return `${concepto}${concepto ? " · " : ""}${faltan.length === 1 ? "Factura No." : "Facturas No."} ${faltan.join(", ")}`;
  }
  // `sps` = las solicitudes marcadas. Solo van las que se pagan por ACH; las
  // demás (cheque, transferencia) se devuelven en `fuera` para avisarlo.
  //   → { de, asunto, filas: [{ n, numero, proveedor, monto, descripcion }], total, fuera, plano }
  function cuadroBanco(sps, { hoy = "", por = "" } = {}) {
    const lista = (Array.isArray(sps) ? sps : []).filter(Boolean)
      .sort((a, b) => String(a.numero || "").localeCompare(String(b.numero || "")));
    const van = lista.filter((s) => s.mediante === "ach");
    const filas = van.map((s, i) => ({ n: i + 1, numero: s.numero || "", proveedor: s.beneficiario || "", monto: num(s.monto) || 0, descripcion: descripcionBanco(s) }));
    const total = filas.reduce((t, f) => t + centavos(f.monto), 0) / 100;
    const asunto = `Aprobación ACH del ${fechaLarga(hoy)}`;
    // En texto, separado por tabuladores: se pega igual en un correo o en Excel.
    const plano = [`De: ${por}`, `Asunto: ${asunto}`, "", ["", "Proveedor", "Monto", "Descripción"].join("\t"),
      ...filas.map((f) => [f.n, f.proveedor, montoTxt(f.monto), f.descripcion].join("\t")),
      ["", "Total a transferir", montoTxt(total), ""].join("\t")].join("\n");
    return {
      de: por,
      asunto,
      filas,
      total,
      fuera: lista.filter((s) => s.mediante !== "ach").map((s) => ({ numero: s.numero || "", mediante: MEDIANTE[s.mediante] || "" })),
      plano,
    };
  }

  // ── Los correos ────────────────────────────────────────────────────────
  // UN correo por envío, con todas las solicitudes que se movieron juntas:
  // el lote llega entero a quien le toca, no un correo por solicitud.
  //   paso: "revision"   → a quien revisa (contabilidad envió el lote)
  //         "aprobacion" → a quien aprueba (ya están revisadas)
  //         "aprobada"   → a quien las preparó (imprimir / pagar); las que
  //                        preparó quien revisa, a contabilidad
  //         "devuelta"   → a quien las preparó (corregir y reenviar)
  function aviso(paso, lista, { por = "", motivo = "", urgente = false, directo = false } = {}) {
    const sps = (lista || []).filter(Boolean);
    if (!sps.length) return null;
    const total = sps.reduce((n, s) => n + centavos(s.monto), 0) / 100;
    const n = sps.length;
    const una = n === 1 ? sps[0] : null;
    const cuantas = una ? `${una.numero || "Solicitud de pago"}: ${una.beneficiario} ${dinero(una.monto)}` : `${n} solicitudes de pago (${dinero(total)})`;
    const urg = urgente || sps.some((s) => s.urgente === true);
    const pre = urg ? "URGENTE · " : "";
    const filas = sps.map((s) => [s.numero || "", `${s.beneficiario || ""} — ${s.concepto || ""}`, dinero(s.monto)]);
    const base = { n, total, urgente: urg, filas };
    if (paso === "revision") {
      return { ...base, asunto: `${pre}Por revisar · ${cuantas}`,
        intro: `${por || "Contabilidad"} te envió ${una ? "una solicitud de pago" : `${n} solicitudes de pago`} para revisar${urg ? ", con urgencia" : ""}.`,
        cta: { label: una ? "Revisar la solicitud" : "Revisar el lote", path: "/pagos/index.html?ver=mias" } };
    }
    if (paso === "aprobacion") {
      return { ...base, asunto: `${pre}Por aprobar · ${cuantas}`,
        intro: directo
          ? `${por || "Quien revisa"} te envió ${una ? "una solicitud de pago" : `${n} solicitudes de pago`} para aprobar${urg ? ", con urgencia" : ""}. Como la${una ? "" : "s"} envió quien revisa, ya va${una ? "" : "n"} revisada${una ? "" : "s"}.`
          : `${por || "Quien revisa"} ya revisó ${una ? "esta solicitud de pago" : `estas ${n} solicitudes de pago`}. Falta tu aprobación.`,
        cta: { label: una ? "Aprobar la solicitud" : "Aprobar el lote", path: "/pagos/index.html?ver=mias" } };
    }
    if (paso === "aprobada") {
      return { ...base, asunto: `${pre}Aprobada${una ? "" : "s"} · ${cuantas}`,
        intro: `${por || "Quien aprueba"} aprobó ${una ? "la solicitud" : `${n} solicitudes`}. Imprime la hoja y llévala al Vo.Bo.`,
        cta: { label: "Imprimir para el Vo.Bo.", path: "/pagos/index.html?ver=mias" } };
    }
    if (paso === "devuelta") {
      return { ...base, motivo, asunto: `${pre}Devuelta${una ? "" : "s"} · ${cuantas}`,
        intro: `${por || "Quien revisa"} devolvió ${una ? "la solicitud" : `${n} solicitudes`}: ${motivo}`,
        cta: { label: "Corregir y reenviar", path: "/pagos/index.html?ver=mias" } };
    }
    return null;
  }

  const API = {
    CONFIG_DEFECTO, ROLES, MEDIANTE, ESTADOS, ABIERTAS, MAX_FACTURAS, MAX_ADJUNTOS, MAX_LOTE, MONTO_MAXIMO,
    num, dinero, fechaPanama, numero, numeroLote, config, configLista, saltaRevision, puedePreparar, voboDe,
    acciones, meToca, sigueContabilidad, esperaA, validar, contenido, desdeGasto, desdeReposicion, desdeCompras, origenTxt,
    enLetras, fechaLarga, horaPanama, CODIGO_LETRAS, codigoTxt, hoja, PORTADA_MEDIA, cabeEnMedia, paquete, descripcionBanco, cuadroBanco, aviso,
  };

  if (typeof window !== "undefined") window.SolicitudesPago = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})();

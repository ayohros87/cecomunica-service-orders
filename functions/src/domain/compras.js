// @ts-nocheck
/* global window */
// Compras — la orden de compra al proveedor: estados, quién puede hacer qué,
// totales, validación, lo que ve bodega, la hoja para el proveedor y los
// correos. Lógica PURA (sin Firestore). La comparten la pantalla
// (compras/index.html), la recepción de bodega (compras/recibir.html), el
// servidor (callable compras) y las pruebas (functions/test/compras.test.js).
//
// OJO: functions/src/domain/compras.js es COPIA EXACTA de este archivo. Si
// cambias uno, copia el otro: la prueba C12 falla si se separan.
//
// No confundir con la "orden de compra" del CLIENTE (la que formaliza un
// contrato o una venta): esta es la que C Comunica le manda a SU proveedor.
//
// De dónde salen las reglas — Zuleika Díaz (gerente administrativa),
// cuestionario y cuatro órdenes de muestra, correo del 2026-12-03:
//  · Se compra con orden: equipos, piezas y accesorios. No pasan de 10 al mes.
//  · La prepara la gerente administrativa; las locales, también contabilidad.
//  · "Solo el Gerente General puede aprobar cualquier monto de las compras.
//    La gerente administrativa solo aprueba compras hasta el monto de 500."
//  · Bodega NO ve costos: recibe contra cantidades y firma lo que contó.
//  · Cada proveedor tiene su formato. Las de importación van en inglés
//    ("ORDEN DE COMPRA INTERNACIONAL": ordered from / ordered by / invoice to
//    / ship to, payment, currency, prices FOB, special instructions); las
//    locales en español, con ITBMS.
//  · Hytera exige SU formulario ("PURCHASE ORDER" con su logo). Lo llena el
//    sistema (FORMATOS.hytera, 2026-12-23): los datos fijos (razón social,
//    banco, lugar de firma…) salen del maestro de proveedores y el total en
//    letras se calcula. A mano en Excel salían mezclados los de una orden con
//    los de otra.
//  · El número es la fecha y un consecutivo del día: 20261013-01. En el
//    formulario de Hytera lleva su prefijo: AMPACE261013-01.
//  · El pago hoy va aparte; lo que pidió: una solicitud de pago para una o
//    varias órdenes, con abonos y el saldo de cada orden a la vista.
//
// Recorrido (campo `estado`):
//   borrador → aprobacion → aprobada → enviada → parcial → recibida
//   · borrador:   se prepara (y aquí vuelve si la devuelven)
//   · aprobacion: espera a quien aprueba
//   · aprobada:   se imprime y se le manda al proveedor
//   · enviada:    el proveedor ya la tiene; bodega espera la mercancía
//   · parcial:    llegó una parte
//   · recibida:   llegó todo (o se cerró con lo que llegó)
//   salida: anulada
// El pago corre aparte (`pagado` contra `total`): hay proveedores que cobran
// antes de embarcar y otros a 30 días.
//
// Todo cambio pasa por el servidor: el navegador no escribe en compras ni en
// compras_recepcion (firestore.rules).
(function () {
  const CONFIG_DEFECTO = {
    // Aprueba cualquier monto (Gerente General).
    aprobador_uid: null,
    // Aprueba hasta el tope (gerente administrativa).
    aprobador_menor_uid: null,
    tope_menor: 500,
    // ¿Quien aprueba hasta el tope puede aprobar la que preparó ella misma?
    // Nadie lo ha dicho: mientras tanto NO (dos pares de ojos); la suya sube
    // a quien aprueba cualquier monto.
    menor_aprueba_propias: false,
  };

  // Los precios: solo administración y contabilidad.
  const ROLES = ["administrador", "contabilidad"];
  // Quién anota lo que llegó (sin ver precios).
  const ROLES_RECIBEN = ["administrador", "inventario"];
  const TIPOS = { internacional: "Internacional", local: "Local" };
  const MONEDAS = {
    USD: { simbolo: "$", papel: "US$" },
    EUR: { simbolo: "€", papel: "EURO" },
  };
  // El papel con que sale la orden. "" = el de C Comunica (inglés o español
  // según el tipo). Es un dato del proveedor; la orden lo copia.
  const FORMATOS = {
    "": { label: "El de C Comunica" },
    hytera: { label: "Formulario de Hytera", prefijo: "AMPACE" },
  };
  const formatoDe = (f) => (typeof f === "string" && f && Object.prototype.hasOwnProperty.call(FORMATOS, f) ? f : "");
  // Como lo marca el formulario de Hytera ("By Air / Sea / Express").
  const TRANSPORTES = { air: "Aéreo", sea: "Marítimo", express: "Courier" };
  const LINEA_TIPOS = { equipo: "Equipo", pieza: "Pieza o accesorio", otro: "Otro" };
  const ESTADOS = {
    borrador: { label: "Borrador", tono: "neutro" },
    aprobacion: { label: "Por aprobar", tono: "aviso" },
    aprobada: { label: "Por enviar", tono: "info" },
    enviada: { label: "Por recibir", tono: "info" },
    parcial: { label: "Recibida en parte", tono: "aviso" },
    recibida: { label: "Recibida", tono: "listo" },
    anulada: { label: "Anulada", tono: "neutro" },
  };
  const ABIERTAS = ["borrador", "aprobacion", "aprobada", "enviada", "parcial"];
  // Con el proveedor: ya se puede recibir y pagar.
  const EN_CAMINO = ["enviada", "parcial"];
  const DIFERENCIAS = {
    faltante: "Llegó de menos",
    danado: "Llegó dañado",
    distinto: "No es lo que se pidió",
    sobrante: "Llegó de más",
  };
  const MAX_LINEAS = 60;
  const MAX_CARGOS = 6;
  const MAX_ADJUNTOS = 10;
  const MAX_LOTE = 30;
  const MONTO_MAXIMO = 9999999.99;
  const CANTIDAD_MAXIMA = 100000;

  // Quién compra: va en "Ordered by" / "Invoice to" de la orden.
  const EMPRESA = {
    nombre: "C COMUNICA, S.A.",
    direccion: ["CENTRO COMERCIAL BAL HARBOUR", "GALERIAS, MEZANINE, OFICINA 5A", "VIA ITALIA, PUNTA PAITILLA",
      "P.O. Box 0831-00055", "PANAMA, PANAMA"],
    telefono: "+507 279-5570",
  };
  // Lo que traen impreso las órdenes de hoy.
  const INSTRUCCIONES = {
    internacional: [
      "CONSULAR INVOICE NOT REQUIRED. NO INSURANCE.",
      "INCLUDE 4 ORIGINAL OF INVOICE AND PACKING LIST.",
      "IMPORTANT: EACH INVOICE SHALL HAVE THE AFFIDAVIT AS PRINTED BELOW AND SIGNED BY YOU.",
      "Under penalty of perjury, signed at the bottom of this statement, all data expressed in this invoice are true and accurate and that the total amount declared, is the same in that they have sold the goods.",
      "ALL ELECTRICAL INSTRUMENTS SHOULD HAVE THE FOLLOWING SPECIFICATION UNLESS OTHERWISE SPECIFIED: 110V / 60 HZ, AMERICAN PLUG.",
    ].join("\n"),
    local: "TODOS LOS INSTRUMENTOS ELÉCTRICOS DEBEN TENER LAS SIGUIENTES ESPECIFICACIONES A MENOS QUE SE INDIQUE LO CONTRARIO: 110 V, 60 Hz, ENCHUFE AMERICANO.",
  };

  const num = (v) => {
    const n = typeof v === "number" ? v : parseFloat(String(v == null ? "" : v).replace(/,/g, ""));
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
  };
  // El precio unitario admite hasta 4 decimales (piezas de centavos).
  const precio4 = (v) => {
    const n = typeof v === "number" ? v : parseFloat(String(v == null ? "" : v).replace(/,/g, ""));
    return Number.isFinite(n) ? Math.round(n * 10000) / 10000 : NaN;
  };
  const entero = (v) => {
    const n = typeof v === "number" ? v : parseFloat(String(v == null ? "" : v).replace(/,/g, ""));
    return Number.isFinite(n) && Math.floor(n) === n ? n : NaN;
  };
  const centavos = (v) => Math.round((Number(v) || 0) * 100);
  const texto = (s, max) => String(s == null ? "" : s).trim().replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").slice(0, max);
  const linea1 = (s, max) => texto(s, max).replace(/\n/g, " ");
  const moneda = (m) => (MONEDAS[m] ? m : "USD");
  const dinero = (n, m) => `${MONEDAS[moneda(m)].simbolo}${(Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const msDe = (t) => (t && typeof t.toMillis === "function" ? t.toMillis() : (t instanceof Date ? t.getTime() : Number(t) || 0));
  // Panamá es UTC−5 todo el año.
  const fechaPanama = (ms) => (ms ? new Date(ms - 5 * 3600000).toISOString().slice(0, 10) : "");
  const dmy = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(iso || "") ? iso.split("-").reverse().join("/") : "");
  const esFecha = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));
  // 2026-10-13 y el primero del día → "20261013-01", como las de hoy.
  // Con el formulario de Hytera: "AMPACE261013-01" (el mismo consecutivo).
  const numero = (fechaISO, n, formato = "") => renumerar(`${String(fechaISO || "").replace(/-/g, "")}-${String(n).padStart(2, "0")}`, formato);
  // El mismo número con el prefijo que toca, si a un borrador le cambian el
  // proveedor por uno de otro formato.
  function renumerar(num, formato = "") {
    const m = /^(?:20|[A-Z]+)(\d{6}-\d{2,})$/.exec(String(num || ""));
    if (!m) return String(num || "");
    return `${(FORMATOS[formatoDe(formato)] || {}).prefijo || "20"}${m[1]}`;
  }

  // 45381.5 → "FORTY-FIVE THOUSAND THREE HUNDRED EIGHTY-ONE WITH 50/100"
  function enLetras(monto) {
    const U = ["", "ONE", "TWO", "THREE", "FOUR", "FIVE", "SIX", "SEVEN", "EIGHT", "NINE", "TEN", "ELEVEN", "TWELVE", "THIRTEEN",
      "FOURTEEN", "FIFTEEN", "SIXTEEN", "SEVENTEEN", "EIGHTEEN", "NINETEEN"];
    const D = ["", "", "TWENTY", "THIRTY", "FORTY", "FIFTY", "SIXTY", "SEVENTY", "EIGHTY", "NINETY"];
    const cent = Math.max(0, centavos(monto));
    const dos = (n) => (n < 20 ? U[n] : `${D[Math.floor(n / 10)]}${n % 10 ? `-${U[n % 10]}` : ""}`);
    const tres = (n) => [n >= 100 ? `${U[Math.floor(n / 100)]} HUNDRED` : "", dos(n % 100)].filter(Boolean).join(" ");
    const e = Math.floor(cent / 100);
    const partes = [[Math.floor(e / 1000000), " MILLION"], [Math.floor(e / 1000) % 1000, " THOUSAND"], [e % 1000, ""]]
      .filter(([n]) => n > 0).map(([n, s]) => `${tres(n)}${s}`);
    return `${partes.join(" ") || "ZERO"} WITH ${String(cent % 100).padStart(2, "0")}/100`;
  }

  function config(doc) {
    const d = doc || {};
    const uid = (v) => (typeof v === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(v) ? v : null);
    const tope = Number(d.tope_menor);
    return {
      aprobador_uid: uid(d.aprobador_uid),
      aprobador_menor_uid: uid(d.aprobador_menor_uid),
      tope_menor: Number.isFinite(tope) && tope >= 0 ? Math.round(tope * 100) / 100 : CONFIG_DEFECTO.tope_menor,
      menor_aprueba_propias: d.menor_aprueba_propias === true,
    };
  }
  // Sin quién apruebe no se puede enviar nada a aprobación.
  const configLista = (cfg) => !!config(cfg).aprobador_uid;

  // ── Totales ────────────────────────────────────────────────────────────
  // Renglones − descuento + cargos (flete, comisión del banco…) + ITBMS. El
  // ITBMS se calcula sobre todo lo anterior (las locales; las de importación
  // van en 0).
  function totales(oc) {
    const o = oc || {};
    const lineas = (Array.isArray(o.lineas) ? o.lineas : []).map((l) => {
      const c = Number(l && l.cantidad) || 0;
      const p = Number(l && l.precio) || 0;
      return Math.round(c * p * 100);
    });
    const subtotal = lineas.reduce((a, b) => a + b, 0);
    const descuento = Math.max(0, centavos(o.descuento));
    const cargos = (Array.isArray(o.cargos) ? o.cargos : []).reduce((a, c) => a + centavos(c && c.monto), 0);
    const base = subtotal - descuento + cargos;
    const pct = Number(o.itbms_pct) || 0;
    const itbms = Math.round(base * pct / 100);
    return {
      lineas: lineas.map((c) => c / 100),
      subtotal: subtotal / 100,
      descuento: descuento / 100,
      cargos: cargos / 100,
      itbms: itbms / 100,
      total: (base + itbms) / 100,
    };
  }
  const totalDe = (oc) => (oc && Number.isFinite(Number(oc.total)) && oc.total !== "" && oc.total != null ? Number(oc.total) : totales(oc).total);
  const pagadoDe = (oc) => Math.round((Number(oc && oc.pagado) || 0) * 100) / 100;
  const saldoDe = (oc) => Math.max(0, Math.round((totalDe(oc) - pagadoDe(oc)) * 100) / 100);
  // Lo que ya está en una solicitud de pago que todavía no se paga.
  const enSolicitudDe = (oc) => (Array.isArray(oc && oc.pagos) ? oc.pagos : [])
    .filter((p) => p && p.estado === "en_solicitud").reduce((a, p) => a + centavos(p.monto), 0) / 100;
  const porSolicitarDe = (oc) => Math.max(0, Math.round((saldoDe(oc) - enSolicitudDe(oc)) * 100) / 100);

  // ── Quién ──────────────────────────────────────────────────────────────
  // Administración y contabilidad preparan locales e internacionales
  // (Alberto, 2026-12-16: "Cheila también hace internacionales"; antes
  // las internacionales eran solo de administración).
  function puedePreparar(rol, tipo) {
    return rol === "administrador" || rol === "contabilidad";
  }

  // "Solo el Gerente General puede aprobar cualquier monto… la gerente
  // administrativa solo aprueba compras hasta el monto de 500."
  // El tope se compara con el total de la orden tal cual, en su moneda.
  function puedeAprobar(oc, yo, cfg) {
    if (!oc || !yo || !yo.uid) return false;
    const c = config(cfg);
    if (yo.uid === c.aprobador_uid) return true;
    if (yo.uid === c.aprobador_menor_uid && centavos(totalDe(oc)) <= centavos(c.tope_menor)) {
      return c.menor_aprueba_propias || !(oc.preparado && oc.preparado.por_uid === yo.uid);
    }
    return false;
  }
  // A quiénes se les avisa que hay una orden por aprobar. Si la puede aprobar
  // quien tiene el tope, le toca a ella; si no, a quien aprueba todo.
  function quienesAprueban(oc, cfg) {
    const c = config(cfg);
    const menor = c.aprobador_menor_uid && puedeAprobar(oc, { uid: c.aprobador_menor_uid }, c) && c.aprobador_menor_uid !== c.aprobador_uid;
    return [menor ? c.aprobador_menor_uid : c.aprobador_uid].filter(Boolean);
  }

  const recibidoDe = (l) => Math.max(0, Number(l && l.recibida) || 0);
  const pendienteDe = (l) => Math.max(0, (Number(l && l.cantidad) || 0) - recibidoDe(l));
  const hayRecibido = (oc) => (Array.isArray(oc && oc.lineas) ? oc.lineas : []).some((l) => recibidoDe(l) > 0);
  const hayPagos = (oc) => (Array.isArray(oc && oc.pagos) ? oc.pagos : []).length > 0;

  // Qué puede hacer `yo` ({uid, rol}) con la orden. El servidor decide con
  // esta misma función.
  function acciones(oc, yo, cfg) {
    const out = [];
    if (!oc || !yo || !yo.uid) return out;
    const ve = ROLES.includes(yo.rol);
    const recibe = ROLES_RECIBEN.includes(yo.rol);
    const admin = yo.rol === "administrador";
    switch (oc.estado) {
      case "borrador":
        if (puedePreparar(yo.rol, oc.tipo)) out.push("editar", "enviar", "anular");
        break;
      case "aprobacion":
        if (ve && puedeAprobar(oc, yo, cfg)) out.push("aprobar", "devolver");
        break;
      case "aprobada":
        if (ve) out.push("imprimir");
        if (puedePreparar(yo.rol, oc.tipo)) out.push("enviada");
        if (admin) out.push("anular");
        break;
      case "enviada":
      case "parcial":
        if (ve) out.push("imprimir");
        if (recibe) out.push("recibir");
        if (ve && porSolicitarDe(oc) > 0) out.push("pagar");
        // Lo que falta ya no va a llegar: se cierra con lo recibido.
        if (admin && oc.estado === "parcial") out.push("cerrar");
        // Solo si no ha llegado nada ni se ha pagado nada.
        if (admin && oc.estado === "enviada" && !hayRecibido(oc) && !hayPagos(oc)) out.push("anular");
        break;
      case "recibida":
        if (ve) out.push("imprimir");
        if (ve && porSolicitarDe(oc) > 0) out.push("pagar");
        break;
      default: break;
    }
    return out;
  }

  // La orden está esperando a `yo` (pantalla de compras: no cuenta lo de bodega).
  function meToca(oc, yo, cfg) {
    if (!oc || !yo || !ROLES.includes(yo.rol)) return false;
    if (oc.estado === "aprobacion") return puedeAprobar(oc, yo, cfg);
    if (oc.estado === "borrador" || oc.estado === "aprobada") return !!(oc.preparado && oc.preparado.por_uid === yo.uid);
    return false;
  }

  // Una frase: en manos de quién está. `nombres` = { [uid]: nombre }.
  function esperaA(oc, cfg, nombres = {}) {
    switch (oc && oc.estado) {
      case "borrador": return oc.devolucion ? `Devuelta por ${oc.devolucion.por_nombre || "quien aprueba"}: corrígela y reenvíala` : "Sin enviar a aprobación";
      case "aprobacion": return `Espera la aprobación de ${quienesAprueban(oc, cfg).map((u) => nombres[u]).filter(Boolean).join(" o ") || "quien aprueba"}`;
      case "aprobada": return "Aprobada: imprímela y mándasela al proveedor";
      case "enviada": return oc.entrega_estimada ? `Bodega la espera para el ${dmy(oc.entrega_estimada)}` : "Bodega espera la mercancía";
      case "parcial": return "Falta mercancía por llegar";
      default: return "";
    }
  }

  // Cómo va el pago, en una frase corta (para la tarjeta).
  function pagoTxt(oc) {
    if (!oc || ["borrador", "aprobacion", "anulada"].includes(oc.estado)) return "";
    const pagado = pagadoDe(oc);
    const saldo = saldoDe(oc);
    const enSol = enSolicitudDe(oc);
    if (saldo <= 0) return "Pagada";
    const partes = [];
    if (pagado > 0) partes.push(`Abonado ${dinero(pagado, oc.moneda)}`);
    if (enSol > 0) partes.push(`${dinero(enSol, oc.moneda)} en solicitud de pago`);
    partes.push(`${pagado > 0 || enSol > 0 ? "saldo" : "Por pagar"} ${dinero(saldo, oc.moneda)}`);
    return partes.join(" · ");
  }

  // ── El formulario ──────────────────────────────────────────────────────
  // Lista de problemas en palabras de quien la prepara; vacía = se puede guardar.
  function validar(f) {
    const e = [];
    const d = f || {};
    const p = d.proveedor || {};
    if (linea1(p.nombre, 120).length < 2) e.push("Elige el proveedor.");
    if (!TIPOS[d.tipo]) e.push("Di si la compra es local o internacional.");
    if (!MONEDAS[d.moneda]) e.push("Elige la moneda.");
    const lineas = Array.isArray(d.lineas) ? d.lineas : [];
    if (!lineas.length) e.push("Agrega al menos un renglón.");
    if (lineas.length > MAX_LINEAS) e.push(`Máximo ${MAX_LINEAS} renglones por orden.`);
    for (let i = 0; i < lineas.length && e.length < 4; i++) {
      const l = lineas[i] || {};
      const n = i + 1;
      if (!linea1(l.parte, 60) && !linea1(l.descripcion, 300)) { e.push(`Renglón ${n}: escribe el número de parte o la descripción.`); continue; }
      const c = entero(l.cantidad);
      if (!(c > 0)) e.push(`Renglón ${n}: la cantidad tiene que ser un número entero mayor que cero.`);
      else if (c > CANTIDAD_MAXIMA) e.push(`Renglón ${n}: la cantidad es demasiado grande.`);
      const pr = precio4(l.precio);
      if (!(pr >= 0)) e.push(`Renglón ${n}: escribe el precio unitario.`);
      if (l.tipo && !LINEA_TIPOS[l.tipo]) e.push(`Renglón ${n}: tipo de renglón desconocido.`);
    }
    const cargos = Array.isArray(d.cargos) ? d.cargos : [];
    if (cargos.length > MAX_CARGOS) e.push(`Máximo ${MAX_CARGOS} cargos adicionales.`);
    for (const c of cargos) {
      if (!linea1(c && c.concepto, 60)) { e.push("Cada cargo adicional lleva su concepto (flete, comisión del banco…)."); break; }
      if (!(num(c && c.monto) > 0)) { e.push("Cada cargo adicional lleva su monto."); break; }
    }
    const desc = d.descuento === "" || d.descuento == null ? 0 : num(d.descuento);
    if (!(desc >= 0)) e.push("El descuento no es válido.");
    const pct = d.itbms_pct === "" || d.itbms_pct == null ? 0 : Number(d.itbms_pct);
    if (!(pct >= 0 && pct <= 15)) e.push("El ITBMS no es válido.");
    if (d.entrega_estimada && !esFecha(d.entrega_estimada)) e.push("La fecha estimada de entrega no es válida.");
    if ((Array.isArray(d.adjuntos) ? d.adjuntos : []).length > MAX_ADJUNTOS) e.push(`Máximo ${MAX_ADJUNTOS} adjuntos.`);
    // El formulario de Hytera solo vale lleno: nada de esto puede faltar.
    if (formatoDe(d.formato) === "hytera") {
      const falta = faltaEnFormulario({ ...d, ...p });
      if (falta.length) e.push(`Al proveedor le falta para llenar su formulario: ${falta.join(", ")}. Complétalo en Más · Proveedores.`);
      if (!linea1(d.pago, 160)) e.push("Escribe la forma de pago.");
      if (!linea1(d.precios, 60)) e.push("Escribe los términos (FOB Shenzhen…) en Precios.");
      if (!TRANSPORTES[d.transporte]) e.push("Di cómo viaja la mercancía: aéreo, marítimo o courier.");
      if (pct > 0) e.push("El formulario de Hytera no lleva ITBMS.");
    }
    if (!e.length) {
      const t = totales(contenido(d));
      if (!(t.total > 0)) e.push("El total de la orden tiene que ser mayor que cero.");
      else if (t.total > MONTO_MAXIMO) e.push("El total es demasiado grande.");
    }
    return e;
  }

  // Los datos fijos del formulario de Hytera que no están en el proveedor.
  // No impiden guardar el proveedor: impiden sacar una orden incompleta.
  function faltaEnFormulario(prov) {
    const p = prov || {};
    return [["direccion", "dirección"], ["atencion", "atención a"], ["telefono", "teléfono"], ["banco", "datos bancarios"],
      ["lugar_firma", "lugar de firma"], ["comprador", "nuestro contacto"], ["comprador_tel", "teléfono de nuestro contacto"]]
      .filter(([k]) => !texto(p[k], 600)).map(([, v]) => v);
  }
  // Lo que en ese formulario sale SIEMPRE del maestro, no de la orden: el
  // servidor lo vuelve a poner al guardar, así nadie lo escribe por orden.
  function fijosDe(prov) {
    const p = contenidoProveedor(prov || {});
    if (p.formato !== "hytera") return { formato: "", banco: "", lugar_firma: "", firmante: "", comprador: "", comprador_tel: "" };
    return {
      formato: p.formato, banco: p.banco, lugar_firma: p.lugar_firma, firmante: p.firmante, comprador: p.comprador, comprador_tel: p.comprador_tel,
      proveedor: { nombre: p.nombre, direccion: p.direccion, atencion: p.atencion, email: p.email, telefono: p.telefono, cuenta: p.cuenta },
    };
  }

  // Lo que se guarda de un formulario ya validado (sin estado ni firmas).
  function contenido(f) {
    const d = f || {};
    const p = d.proveedor || {};
    const tipo = TIPOS[d.tipo] ? d.tipo : "internacional";
    const lineas = (Array.isArray(d.lineas) ? d.lineas : []).slice(0, MAX_LINEAS).map((l) => ({
      tipo: LINEA_TIPOS[l && l.tipo] ? l.tipo : "otro",
      // De dónde salió el renglón (modelo o pieza del catálogo), para que la
      // recepción lo amarre al inventario.
      ref_id: linea1(l && l.ref_id, 80),
      parte: linea1(l && l.parte, 60),
      descripcion: linea1(l && l.descripcion, 300),
      cantidad: entero(l && l.cantidad) || 0,
      precio: precio4(l && l.precio) || 0,
    }));
    const out = {
      tipo,
      formato: formatoDe(d.formato),
      moneda: moneda(d.moneda),
      proveedor_id: linea1(d.proveedor_id, 80),
      proveedor: {
        nombre: linea1(p.nombre, 120),
        direccion: texto(p.direccion, 400),
        atencion: linea1(p.atencion, 80),
        email: linea1(p.email, 120),
        telefono: linea1(p.telefono, 80),
        cuenta: linea1(p.cuenta, 40),
      },
      cotizacion: linea1(d.cotizacion, 60),
      numero_proveedor: linea1(d.numero_proveedor, 40),
      pago: linea1(d.pago, 160),
      precios: linea1(d.precios, 60),
      flete: linea1(d.flete, 60),
      parciales: d.parciales === true,
      enviar_a: texto(d.enviar_a, 500),
      entrega_estimada: esFecha(d.entrega_estimada) ? String(d.entrega_estimada) : "",
      instrucciones: texto(d.instrucciones, 1500),
      notas: texto(d.notas, 500),
      // Solo los usa el formulario de Hytera.
      transporte: TRANSPORTES[d.transporte] ? d.transporte : "",
      agente_carga: linea1(d.agente_carga, 80),
      banco: texto(d.banco, 600),
      lugar_firma: linea1(d.lugar_firma, 60),
      firmante: linea1(d.firmante, 120),
      comprador: linea1(d.comprador, 80),
      comprador_tel: linea1(d.comprador_tel, 40),
      lineas,
      cargos: (Array.isArray(d.cargos) ? d.cargos : []).slice(0, MAX_CARGOS)
        .map((c) => ({ concepto: linea1(c && c.concepto, 60), monto: num(c && c.monto) || 0 })),
      descuento: Math.max(0, num(d.descuento) || 0),
      itbms_pct: Math.max(0, Math.min(15, Number(d.itbms_pct) || 0)),
      adjuntos: (Array.isArray(d.adjuntos) ? d.adjuntos : []).slice(0, MAX_ADJUNTOS)
        .filter((a) => a && typeof a.path === "string" && a.path)
        .map((a) => ({ path: String(a.path).slice(0, 300), tipo: linea1(a.tipo, 60), nombre: linea1(a.nombre, 80) })),
    };
    const t = totales(out);
    return { ...out, subtotal: t.subtotal, itbms: t.itbms, total: t.total };
  }

  // Lo que se guarda de un proveedor.
  function validarProveedor(p) {
    const e = [];
    const d = p || {};
    if (linea1(d.nombre, 120).length < 2) e.push("Escribe el nombre del proveedor.");
    if (!TIPOS[d.tipo]) e.push("Di si es un proveedor local o internacional.");
    if (!MONEDAS[d.moneda]) e.push("Elige en qué moneda cobra.");
    if (d.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(d.email).trim())) e.push("El correo del proveedor no es válido.");
    return e;
  }
  function contenidoProveedor(p) {
    const d = p || {};
    return {
      nombre: linea1(d.nombre, 120),
      tipo: TIPOS[d.tipo] ? d.tipo : "internacional",
      moneda: moneda(d.moneda),
      direccion: texto(d.direccion, 400),
      atencion: linea1(d.atencion, 80),
      email: linea1(d.email, 120).toLowerCase(),
      telefono: linea1(d.telefono, 80),
      cuenta: linea1(d.cuenta, 40),
      pago: linea1(d.pago, 160),
      precios: linea1(d.precios, 60),
      flete: linea1(d.flete, 60),
      parciales: d.parciales === true,
      enviar_a: texto(d.enviar_a, 500),
      itbms_pct: Math.max(0, Math.min(15, Number(d.itbms_pct) || 0)),
      // Su papel: el sistema lo llena (formato) o se adjunta lleno (formato_propio).
      formato: formatoDe(d.formato),
      formato_propio: d.formato_propio === true && !formatoDe(d.formato),
      banco: texto(d.banco, 600),
      lugar_firma: linea1(d.lugar_firma, 60),
      firmante: linea1(d.firmante, 120),
      comprador: linea1(d.comprador, 80),
      comprador_tel: linea1(d.comprador_tel, 40),
      transporte: TRANSPORTES[d.transporte] ? d.transporte : "",
      observacion: texto(d.observacion, 500),
      notas: texto(d.notas, 500),
      activo: d.activo !== false,
    };
  }
  // Una orden nueva nace con lo del proveedor ya puesto.
  function semillaDe(prov) {
    const p = contenidoProveedor(prov || {});
    return {
      tipo: p.tipo, moneda: p.moneda,
      proveedor: { nombre: p.nombre, direccion: p.direccion, atencion: p.atencion, email: p.email, telefono: p.telefono, cuenta: p.cuenta },
      pago: p.pago, precios: p.precios, flete: p.flete, parciales: p.parciales, enviar_a: p.enviar_a,
      itbms_pct: p.itbms_pct,
      // En el formulario de Hytera ese espacio es "Remark".
      instrucciones: p.formato ? p.observacion : (INSTRUCCIONES[p.tipo] || ""),
      transporte: p.formato ? p.transporte : "",
      ...fijosDe(p),
    };
  }

  // ── Lo que llega ───────────────────────────────────────────────────────
  // `r` = { fecha, factura, nota, lineas: [{ i, cantidad }], diferencias:
  // [{ i, tipo, cantidad, detalle }] }. `i` es la posición del renglón.
  function validarRecepcion(oc, r) {
    const e = [];
    const d = r || {};
    const lineas = Array.isArray(oc && oc.lineas) ? oc.lineas : [];
    if (!esFecha(d.fecha)) e.push("Pon la fecha en que llegó.");
    const rl = Array.isArray(d.lineas) ? d.lineas : [];
    const dif = Array.isArray(d.diferencias) ? d.diferencias : [];
    let algo = false;
    const vistos = new Set();
    for (const x of rl) {
      const i = entero(x && x.i);
      const c = entero(x && x.cantidad);
      if (!(i >= 0 && i < lineas.length) || vistos.has(i)) { e.push("Uno de los renglones no es de esta orden."); break; }
      vistos.add(i);
      if (!(c >= 0)) { e.push(`Renglón ${i + 1}: la cantidad recibida no es válida.`); break; }
      if (c > pendienteDe(lineas[i])) { e.push(`Renglón ${i + 1}: llegaron más de los ${pendienteDe(lineas[i])} que faltaban. Anota lo pedido y pon el resto como "Llegó de más".`); break; }
      if (c > 0) algo = true;
    }
    for (const x of dif) {
      if (!DIFERENCIAS[x && x.tipo]) { e.push("Di qué pasó con lo que no cuadra."); break; }
      const i = x.i === "" || x.i == null ? null : entero(x.i);
      if (i != null && !(i >= 0 && i < lineas.length)) { e.push("Una diferencia apunta a un renglón que no es de esta orden."); break; }
      if (linea1(x.detalle, 300).length < 3) { e.push("Explica cada diferencia: qué llegó y qué se esperaba."); break; }
      algo = true;
    }
    if (dif.length > 20) e.push("Máximo 20 diferencias por recepción.");
    if (!e.length && !algo) e.push("Anota cuánto llegó de al menos un renglón.");
    return e;
  }
  function contenidoRecepcion(r) {
    const d = r || {};
    return {
      fecha: esFecha(d.fecha) ? String(d.fecha) : "",
      factura: linea1(d.factura, 40),
      nota: texto(d.nota, 500),
      lineas: (Array.isArray(d.lineas) ? d.lineas : []).map((x) => ({ i: entero(x && x.i), cantidad: entero(x && x.cantidad) || 0 }))
        .filter((x) => x.i >= 0 && x.cantidad > 0),
      diferencias: (Array.isArray(d.diferencias) ? d.diferencias : []).slice(0, 20).map((x) => ({
        i: x.i === "" || x.i == null ? null : entero(x.i),
        tipo: x.tipo,
        cantidad: Math.max(0, entero(x.cantidad) || 0),
        detalle: linea1(x.detalle, 300),
      })),
      adjuntos: (Array.isArray(d.adjuntos) ? d.adjuntos : []).slice(0, 6)
        .filter((a) => a && typeof a.path === "string" && a.path)
        .map((a) => ({ path: String(a.path).slice(0, 300), tipo: linea1(a.tipo, 60), nombre: linea1(a.nombre, 80) })),
    };
  }
  // Los renglones con lo recibido sumado, y el estado en que queda la orden.
  function aplicarRecepcion(oc, r) {
    const suma = new Map((r.lineas || []).map((x) => [x.i, x.cantidad]));
    const lineas = (oc.lineas || []).map((l, i) => ({ ...l, recibida: recibidoDe(l) + (suma.get(i) || 0) }));
    const completa = lineas.every((l) => pendienteDe(l) === 0);
    return { lineas, estado: completa ? "recibida" : "parcial" };
  }

  // Lo que ve bodega: la orden SIN precios ni totales (compras_recepcion/{id}).
  function paraBodega(oc) {
    const o = oc || {};
    return {
      numero: o.numero || "",
      estado: o.estado || "",
      tipo: o.tipo || "",
      proveedor: (o.proveedor && o.proveedor.nombre) || "",
      numero_proveedor: o.numero_proveedor || "",
      entrega_estimada: o.entrega_estimada || "",
      enviada_el: fechaPanama(msDe(o.enviada && o.enviada.at)),
      lineas: (Array.isArray(o.lineas) ? o.lineas : []).map((l) => ({
        tipo: l.tipo || "otro", ref_id: l.ref_id || "", parte: l.parte || "", descripcion: l.descripcion || "",
        cantidad: Number(l.cantidad) || 0, recibida: recibidoDe(l),
      })),
      recepciones: (Array.isArray(o.recepciones) ? o.recepciones : []).map((r) => ({
        numero: r.numero || "", fecha: r.fecha || "", factura: r.factura || "", nota: r.nota || "",
        por_nombre: r.por_nombre || "", por_uid: r.por_uid || "",
        lineas: (r.lineas || []).map((x) => ({ i: x.i, cantidad: x.cantidad })),
        diferencias: (r.diferencias || []).map((x) => ({ i: x.i == null ? null : x.i, tipo: x.tipo, cantidad: x.cantidad || 0, detalle: x.detalle || "" })),
        adjuntos: (r.adjuntos || []).map((a) => ({ path: a.path, tipo: a.tipo || "", nombre: a.nombre || "" })),
      })),
    };
  }

  // ── La orden para el proveedor ─────────────────────────────────────────
  // Los datos de la hoja; el formato (inglés la internacional, español la
  // local) lo pone ui/compra-hoja.js. Lo aprobado en el sistema sale sellado
  // con nombre y fecha. `hoy` es YYYY-MM-DD.
  function hoja(oc, { hoy = "" } = {}) {
    const o = oc || {};
    const t = totales(o);
    const dia = (x) => fechaPanama(msDe(x));
    const sello = (f) => (f && f.at ? dmy(dia(f.at)) : "");
    return {
      tipo: TIPOS[o.tipo] ? o.tipo : "internacional",
      numero: o.numero || "",
      fecha: dia(o.aprobacion && o.aprobacion.at) || dia(o.created_at) || hoy,
      moneda: moneda(o.moneda),
      moneda_papel: MONEDAS[moneda(o.moneda)].papel,
      empresa: EMPRESA,
      proveedor: { nombre: "", direccion: "", atencion: "", email: "", telefono: "", cuenta: "", ...(o.proveedor || {}) },
      solicita: { nombre: (o.preparado && o.preparado.por_nombre) || "", email: (o.preparado && o.preparado.por_email) || "" },
      enviar_a: o.enviar_a || "",
      cotizacion: o.cotizacion || "",
      numero_proveedor: o.numero_proveedor || "",
      pago: o.pago || "",
      precios: o.precios || "",
      flete: o.flete || "",
      parciales: o.parciales === true,
      entrega_estimada: o.entrega_estimada || "",
      lineas: (Array.isArray(o.lineas) ? o.lineas : []).map((l, i) => ({
        n: i + 1, parte: l.parte || "", descripcion: l.descripcion || "", cantidad: Number(l.cantidad) || 0,
        precio: Number(l.precio) || 0, total: t.lineas[i] || 0,
      })),
      subtotal: t.subtotal,
      descuento: t.descuento,
      cargos: (Array.isArray(o.cargos) ? o.cargos : []).map((c) => ({ concepto: c.concepto || "", monto: num(c.monto) || 0 })),
      itbms_pct: Number(o.itbms_pct) || 0,
      itbms: t.itbms,
      total: t.total,
      total_letras: enLetras(t.total),
      formato: formatoDe(o.formato),
      fecha_orden: o.fecha || dia(o.created_at) || hoy,
      transporte: o.transporte || "",
      agente_carga: o.agente_carga || "",
      banco: o.banco || "",
      lugar_firma: o.lugar_firma || "",
      firmante: o.firmante || (o.proveedor && o.proveedor.nombre) || "",
      comprador: o.comprador || "",
      comprador_tel: o.comprador_tel || "",
      instrucciones: o.instrucciones || "",
      borrador: !(o.aprobacion && o.aprobacion.at),
      preparo: { nombre: (o.preparado && o.preparado.por_nombre) || "", fecha: sello(o.preparado) },
      aprobo: { nombre: (o.aprobacion && o.aprobacion.por_nombre) || "", fecha: sello(o.aprobacion) },
    };
  }

  // El informe de lo que no cuadró en una recepción (lo que hoy se le
  // escribe al proveedor por correo). Sin precios: lo puede sacar bodega.
  function informeDiferencias(oc, recepcion) {
    const o = oc || {};
    const r = recepcion || {};
    const lineas = Array.isArray(o.lineas) ? o.lineas : [];
    return {
      numero: o.numero || "",
      proveedor: typeof o.proveedor === "string" ? o.proveedor : ((o.proveedor && o.proveedor.nombre) || ""),
      numero_proveedor: o.numero_proveedor || "",
      recepcion: r.numero || "",
      fecha: r.fecha || "",
      factura: r.factura || "",
      recibio: r.por_nombre || "",
      nota: r.nota || "",
      filas: (r.diferencias || []).map((x) => {
        const l = x.i != null ? lineas[x.i] : null;
        return {
          renglon: x.i != null ? x.i + 1 : "",
          parte: l ? l.parte || "" : "",
          descripcion: l ? l.descripcion || "" : "",
          pedido: l ? Number(l.cantidad) || 0 : "",
          que: DIFERENCIAS[x.tipo] || x.tipo || "",
          cantidad: x.cantidad || "",
          detalle: x.detalle || "",
        };
      }),
    };
  }

  // ── Los correos ────────────────────────────────────────────────────────
  //   paso: "aprobacion"  → a quien aprueba            (con montos)
  //         "aprobada"    → a quien la preparó          (con montos)
  //         "devuelta"    → a quien la preparó          (con montos)
  //         "por_recibir" → a bodega                    (SIN montos)
  //         "recibida"    → a quien la preparó y contabilidad (sin montos)
  function aviso(paso, lista, { por = "", motivo = "", recepcion = null } = {}) {
    const ocs = (lista || []).filter(Boolean);
    if (!ocs.length) return null;
    const n = ocs.length;
    const una = n === 1 ? ocs[0] : null;
    const prov = (o) => (o.proveedor && o.proveedor.nombre) || "";
    const conMonto = ["aprobacion", "aprobada", "devuelta"].includes(paso);
    const etiqueta = (o) => `OC ${o.numero || ""}`.trim();
    const cuantas = una
      ? `${etiqueta(una)}: ${prov(una)}${conMonto ? ` ${dinero(totalDe(una), una.moneda)}` : ""}`
      : `${n} órdenes de compra`;
    const renglones = (o) => { const k = (o.lineas || []).length; return `${k} ${k === 1 ? "renglón" : "renglones"}`; };
    const filas = ocs.map((o) => [etiqueta(o), prov(o), conMonto ? dinero(totalDe(o), o.moneda) : renglones(o)]);
    const base = { n, filas };
    if (paso === "aprobacion") {
      return { ...base, asunto: `Por aprobar · ${cuantas}`,
        intro: `${por || "Administración"} preparó ${una ? "una orden de compra" : `${n} órdenes de compra`} y falta tu aprobación para mandarla${una ? "" : "s"} al proveedor.`,
        cta: { label: una ? "Ver y aprobar la orden" : "Ver y aprobar", path: una ? `/compras/index.html?o=${una.id || ""}` : "/compras/index.html?ver=mias" } };
    }
    if (paso === "aprobada") {
      return { ...base, asunto: `Aprobada${una ? "" : "s"} · ${cuantas}`,
        intro: `${por || "Quien aprueba"} aprobó ${una ? "la orden de compra" : `${n} órdenes de compra`}. Imprímela${una ? "" : "s"} y mándasela${una ? "" : "s"} al proveedor; después anota "Enviada al proveedor" para que bodega la${una ? "" : "s"} espere.`,
        cta: { label: "Imprimir la orden", path: una ? `/compras/index.html?o=${una.id || ""}` : "/compras/index.html?ver=mias" } };
    }
    if (paso === "devuelta") {
      return { ...base, motivo, asunto: `Devuelta${una ? "" : "s"} · ${cuantas}`,
        intro: `${por || "Quien aprueba"} devolvió ${una ? "la orden de compra" : `${n} órdenes de compra`}: ${motivo}`,
        cta: { label: "Corregir y reenviar", path: una ? `/compras/index.html?o=${una.id || ""}` : "/compras/index.html?ver=mias" } };
    }
    if (paso === "por_recibir") {
      return { ...base, asunto: `Viene mercancía · ${cuantas}`,
        intro: `Ya se le pidió al proveedor ${una ? `la orden ${etiqueta(una)} (${prov(una)}, ${renglones(una)})` : `${n} órdenes`}. Cuando llegue, cuéntala y anótala en Almacén · Compras por recibir.`,
        cta: { label: "Ver lo que viene", path: "/compras/recibir.html" } };
    }
    if (paso === "recibida" && una) {
      const r = recepcion || {};
      const completa = una.estado === "recibida";
      const dif = (r.diferencias || []).length;
      return { ...base, diferencias: dif,
        asunto: `${completa ? "Recibida" : "Recibida en parte"}${dif ? ` · ${dif} ${dif === 1 ? "diferencia" : "diferencias"}` : ""} · ${cuantas}`,
        intro: `${por || "Bodega"} anotó la recepción ${r.numero || ""} de la orden ${etiqueta(una)} (${prov(una)})${r.factura ? `, factura ${r.factura}` : ""}. ${completa ? "Llegó todo lo pedido." : "Todavía falta mercancía por llegar."}${dif ? ` Hay ${dif} ${dif === 1 ? "diferencia" : "diferencias"} que reclamarle al proveedor.` : ""}`,
        cta: { label: "Ver la orden", path: `/compras/index.html?o=${una.id || ""}` } };
    }
    return null;
  }

  const API = {
    FORMATOS, TRANSPORTES, renumerar, enLetras, faltaEnFormulario, fijosDe,
    CONFIG_DEFECTO, ROLES, ROLES_RECIBEN, TIPOS, MONEDAS, LINEA_TIPOS, ESTADOS, ABIERTAS, EN_CAMINO, DIFERENCIAS,
    MAX_LINEAS, MAX_CARGOS, MAX_ADJUNTOS, MAX_LOTE, MONTO_MAXIMO, EMPRESA, INSTRUCCIONES,
    num, precio4, entero, dinero, fechaPanama, dmy, numero, config, configLista,
    totales, totalDe, pagadoDe, saldoDe, enSolicitudDe, porSolicitarDe,
    puedePreparar, puedeAprobar, quienesAprueban, pendienteDe, recibidoDe,
    acciones, meToca, esperaA, pagoTxt,
    validar, contenido, validarProveedor, contenidoProveedor, semillaDe,
    validarRecepcion, contenidoRecepcion, aplicarRecepcion, paraBodega,
    hoja, informeDiferencias, aviso,
  };

  if (typeof window !== "undefined") window.Compras = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})();

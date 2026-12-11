/**
 * cruza-censo-quickbooks.js — SOLO LECTURA. Lo que se FACTURA cada mes en
 * QuickBooks contra lo que la base sabe de cada cliente.
 *
 * POR QUÉ EXISTE
 *   La mensualidad se emite a mano en QuickBooks y la base no la guarda. Pero
 *   la factura es la mejor prueba de que un radio está afuera: nadie paga
 *   meses por un equipo que devolvió. Este cruce contesta lo que el censo solo
 *   no puede:
 *     · contrato VENCIDO SIN RENOVAR — ¿se sigue cobrando? (radio vivo, papel
 *       muerto)
 *     · se factura y la base NO tiene contrato vivo — radios afuera sin papel
 *     · se factura MÁS de lo que declaran los contratos — unidades que nunca
 *       entraron al sistema
 *     · contrato vivo que NO se factura — o no se cobra, o el contrato está
 *       muerto y nadie lo cerró
 *
 * CÓMO CUENTA "UNIDADES FACTURADAS"
 *   Suma la cantidad de los renglones de grupo "Mensualidad - <modelo>" de las
 *   facturas del mes (así factura contabilidad el alquiler: un grupo por
 *   modelo, cantidad = radios). Si el cliente tiene facturas RECURRENTES ese
 *   mes, cuenta solo esas: las sueltas son prorrateos de radios que entraron a
 *   mitad de mes y duplicarían. La misma factura repetida en el mes (dos meses
 *   de servicio emitidos seguidos, o la factura y su prorrateo) cuenta UNA
 *   vez. Es una cuenta de UNIDADES, sin montos.
 *
 * CÓMO CASA CLIENTE ↔ CUENTA DE QUICKBOOKS
 *   1) `clientes.qbo_customer_id`  2) nombre igual  3) nombre parecido, solo si
 *   hay un único candidato. Una sub-cuenta sin pareja hereda la de su cuenta
 *   madre. Lo que no casa sale aparte: NO se adivina.
 *
 * CONEXIÓN: la de la app (tokens en `integraciones/quickbooks`). Refresca el
 * access token por la misma puerta que las Cloud Functions
 * (commitRefreshedTokens, compare-and-swap) — es lo ÚNICO que escribe. Contra
 * QuickBooks solo hace GET. Necesita QBO_CLIENT_ID / QBO_CLIENT_SECRET en el
 * entorno o en `<repo>/qbo-secrets.local.json` (gitignored).
 *
 * USAGE (desde functions/):
 *   node scripts/cruza-censo-quickbooks.js                  # mes pasado
 *   node scripts/cruza-censo-quickbooks.js --mes 2026-11
 *   node scripts/cruza-censo-quickbooks.js --todos          # listas completas
 *   node scripts/cruza-censo-quickbooks.js --excel <ruta>
 *   node scripts/cruza-censo-quickbooks.js --por-vendedor <carpeta>
 *       # un Excel por vendedor con SOLO sus cuentas pendientes de contrato
 */
const path = require("path");
const fs = require("fs");

if (!process.env.QBO_CLIENT_ID || !process.env.QBO_CLIENT_SECRET) {
  const local = path.join(__dirname, "..", "..", "qbo-secrets.local.json");
  if (fs.existsSync(local)) {
    const s = JSON.parse(fs.readFileSync(local, "utf8").replace(/^\uFEFF/, ""));   // PowerShell lo guarda con BOM
    process.env.QBO_CLIENT_ID = s.QBO_CLIENT_ID;
    process.env.QBO_CLIENT_SECRET = s.QBO_CLIENT_SECRET;
  } else {
    console.error("Faltan QBO_CLIENT_ID / QBO_CLIENT_SECRET (entorno o qbo-secrets.local.json en la raíz del repo).");
    process.exit(1);
  }
}

const admin = require("firebase-admin");
admin.initializeApp({ projectId: "cecomunica-service-orders" });
const db = admin.firestore();
const { qboQuery } = require("../src/lib/quickbooks/client");
const { censar } = require("./_censo-radios");

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? (args[i + 1] || true) : null; };
const TODOS = args.includes("--todos");
const EXCEL = flag("--excel");
const POR_VENDEDOR = flag("--por-vendedor");
const AHORA = new Date();
const mesDe = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
const sumaMes = (m, k) => { const [y, mm] = m.split("-").map(Number); return mesDe(new Date(y, mm - 1 + k, 1)); };
// Por defecto el último mes COMPLETO: el mes en curso todavía se está facturando.
const MES = typeof flag("--mes") === "string" ? flag("--mes") : sumaMes(mesDe(AHORA), -1);
const MES_ACTUAL = mesDe(AHORA);
const DESDE = `${sumaMes(MES, -2)}-01`;

const RE_CONTRATO = /\b(?:ALQ|PROP|SERV|REEMP|TEMP|DEMO)\d{8}-\d{2}\b/g;
const esMensualidad = (nombre) => /^mensualidad/i.test(String(nombre || "").trim());

// ── Nombres: comparación tolerante ──
const RUIDO = new Set(["S", "A", "SA", "INC", "CORP", "CORPORATION", "LTD", "LTDA", "CIA", "DE", "DEL", "LA", "EL", "LOS", "LAS", "Y", "THE", "PH"]);
// Palabras del nombre: sin tildes ni puntuación, sin las de relleno ni las
// letras sueltas ("R. SMITH", "S.E.P"), y cortadas a 6 letras para que
// "INTEGRADOS" case con "INTEGRALES" y "ISTMENA" con "ISTMEÑA".
const fichas = (s) => String(s || "").toUpperCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
  .replace(/&/g, " Y ").replace(/[^A-Z0-9 ]+/g, " ").split(/\s+/)
  .filter((t) => t.length > 1 && !RUIDO.has(t)).map((t) => t.slice(0, 6));
const clave = (s) => fichas(s).join(" ");
function parecido(a, b) {
  const A = new Set(a), B = new Set(b);
  if (!A.size || !B.size) return 0;
  let comun = 0; for (const t of A) if (B.has(t)) comun++;
  const menor = Math.min(A.size, B.size);
  // Un nombre contenido entero en el otro (≥2 palabras) casi siempre es la
  // misma razón social con o sin el nombre comercial.
  if (comun === menor && menor >= 2) return 0.9;
  return comun / (A.size + B.size - comun);
}

async function todoQbo(entidad, where) {
  const out = [];
  for (let pos = 1; ; pos += 1000) {
    const r = await qboQuery(`select * from ${entidad} ${where || ""} startposition ${pos} maxresults 1000`);
    const filas = r[entidad] || [];
    out.push(...filas);
    if (filas.length < 1000) break;
  }
  return out;
}

(async () => {
  const [cSnap, pSnap, sSnap, kSnap] = await Promise.all([
    db.collection("contratos").get(),
    db.collection("equipos_pool").get(),
    db.collectionGroup("seriales").get(),
    db.collection("clientes").get(),
  ]);
  const C = censar({ contratos: cSnap, pool: pSnap, seriales: sSnap, clientes: kSnap }, AHORA);

  const facturas = await todoQbo("Invoice", `where TxnDate >= '${DESDE}'`);
  const cuentas = await todoQbo("Customer", "where Active in (true, false)");
  const cuenta = new Map(cuentas.map((c) => [String(c.Id), c]));

  // ── Unidades de mensualidad por cuenta y mes ──
  const porCuenta = new Map();
  for (const f of facturas) {
    const porModelo = new Map();
    const citados = new Set();
    const leer = (t) => { for (const m of String(t || "").toUpperCase().match(RE_CONTRATO) || []) citados.add(m); };
    const cuenta1 = (nombre, q) => { if (esMensualidad(nombre)) porModelo.set(nombre, (porModelo.get(nombre) || 0) + Number(q || 0)); };
    for (const l of f.Line || []) {
      leer(l.Description);
      if (l.DetailType === "GroupLineDetail") {
        const g = l.GroupLineDetail || {};
        cuenta1((g.GroupItemRef || {}).name, g.Quantity);
        for (const il of g.Line || []) leer(il.Description);
      } else if (l.DetailType === "SalesItemLineDetail") {
        const d = l.SalesItemLineDetail || {};
        cuenta1((d.ItemRef || {}).name, d.Qty);
      }
    }
    leer(f.PrivateNote); leer((f.CustomerMemo || {}).value);
    const u = [...porModelo.values()].reduce((a, b) => a + b, 0);
    if (!u) continue;
    const id = String((f.CustomerRef || {}).value || "");
    if (!porCuenta.has(id)) porCuenta.set(id, { meses: new Map(), citados: new Set(), ultima: "" });
    const pc = porCuenta.get(id);
    const m = f.TxnDate.slice(0, 7);
    if (!pc.meses.has(m)) pc.meses.set(m, { rec: new Map(), suelta: new Map(), n: 0 });
    const pm = pc.meses.get(m);
    // La MISMA factura repetida en el mes cuenta una vez. A las cuentas de
    // gobierno se les emite noviembre el 24 y diciembre el 25 con la misma
    // plantilla; a otras, varias mensualidades atrasadas el mismo día, o la
    // primera factura y su prorrateo. Son los mismos radios, no el doble.
    // "La misma" = misma plantilla recurrente, o suelta con los mismos modelos
    // y cantidades. Dos plantillas distintas (dos sucursales) sí suman.
    const firma = [...porModelo].sort().map(([k, v]) => `${k}x${v}`).join("|");
    const rec = f.RecurDataRef ? String(f.RecurDataRef.value || "rec") : "";
    const donde = rec ? pm.rec : pm.suelta;
    const llave = rec ? `${rec}#${firma}` : firma;
    donde.set(llave, Math.max(donde.get(llave) || 0, u));
    pm.n++;
    for (const x of citados) pc.citados.add(x);
    if (f.TxnDate > pc.ultima) pc.ultima = f.TxnDate;
  }
  const unidadesMes = (pc, m) => {
    const pm = pc.meses.get(m);
    if (!pm) return 0;
    const total = (mapa) => [...mapa.values()].reduce((a, b) => a + b, 0);
    return Math.round(pm.rec.size ? total(pm.rec) : total(pm.suelta));
  };

  // ── Casar cuentas de QuickBooks con clientes de la app ──
  const clientesApp = [];
  C.clientes.forEach((k, id) => { if (!k.deleted) clientesApp.push({ id, nombre: k.nombre || k.razon_social || "", qbo: k.qbo_customer_id ? String(k.qbo_customer_id) : "", t: fichas(k.nombre || k.razon_social) }); });
  const porQboId = new Map(clientesApp.filter((k) => k.qbo).map((k) => [k.qbo, k]));
  const porClave = new Map();
  for (const k of clientesApp) { const c = k.t.join(" "); if (c) { if (!porClave.has(c)) porClave.set(c, []); porClave.get(c).push(k); } }
  const casada = new Map();   // qbo id → { cli, como }
  // La app tiene clientes duplicados (HOTEL GAMBOA… sin nada y TROPICAL
  // RESORTS INC - HOTEL GAMBOA… con el contrato). Entre candidatos igual de
  // buenos gana el único que tiene contrato o radios; si hay dos, no se adivina.
  const censoDe = new Map(C.filas.map((f) => [f.cliente_id, f]));
  const tieneAlgo = (k) => { const f = censoDe.get(k.id); return !!f && (f.declaradas > 0 || f.campo_al_dia + f.campo_vencido + f.campo_sin_contrato > 0); };
  const desempatar = (cands) => {
    if (cands.length === 1) return cands[0];
    const vivos = cands.filter(tieneAlgo);
    return vivos.length === 1 ? vivos[0] : null;
  };
  const nombresDe = (q) => [...new Set([q.DisplayName, q.CompanyName, q.FullyQualifiedName && q.FullyQualifiedName.split(":").pop()].filter(Boolean))];
  const mejores = (q, minimo, universo) => {
    let top = 0, cands = [];
    for (const n of nombresDe(q)) {
      const t = fichas(n);
      for (const k of universo) {
        const s = parecido(t, k.t);
        if (s < minimo || s < top) continue;
        if (s > top) { top = s; cands = [k]; } else if (!cands.includes(k)) cands.push(k);
      }
    }
    return cands;
  };
  const casar = (q) => {
    const id = String(q.Id);
    if (porQboId.has(id)) return { cli: porQboId.get(id), como: "vínculo guardado" };
    for (const n of nombresDe(q)) { const m = porClave.get(clave(n)); const k = m && desempatar(m); if (k) return { cli: k, como: "nombre igual" }; }
    const k = desempatar(mejores(q, 0.8, clientesApp));
    return k ? { cli: k, como: "nombre parecido" } : null;
  };
  for (const q of cuentas) { const m = casar(q); if (m) casada.set(String(q.Id), m); }
  for (const q of cuentas) {   // la sub-cuenta sin pareja hereda la de su madre
    const id = String(q.Id);
    const madre = q.ParentRef && String(q.ParentRef.value);
    if (!casada.has(id) && madre && casada.has(madre)) casada.set(id, { cli: casada.get(madre).cli, como: "cuenta madre" });
  }

  // Segunda vuelta, más floja y por eso ACOTADA: una cuenta facturada que
  // quedó sin pareja (o casada con un cliente que no tiene ni contrato ni
  // radios) se prueba SOLO contra los clientes con contrato vivo que nadie
  // está cobrando. Las dos listas son las dos mitades del mismo descuadre
  // ("FALCON SERVICIOS INTEGRADOS" factura 17; "FALCON SERVICIOS INTEGRALES"
  // declara 17 y no factura). Sale marcada "(revisar)".
  const cobrado = new Map();
  for (const [id, pc] of porCuenta) {
    const m = casada.get(id);
    if (m) cobrado.set(m.cli.id, (cobrado.get(m.cli.id) || 0) + unidadesMes(pc, MES) + unidadesMes(pc, MES_ACTUAL));
  }
  const sinCobro = clientesApp.filter((k) => { const f = censoDe.get(k.id); return f && f.declaradas > 0 && !cobrado.get(k.id); });
  for (const id of porCuenta.keys()) {
    const m = casada.get(id);
    // Ni el vínculo guardado se salva si apunta a un cliente vacío: es el
    // duplicado (HOTEL GAMBOA… guarda el vínculo; el contrato de 74 radios
    // está en TROPICAL RESORTS INC - HOTEL GAMBOA…).
    if (m && tieneAlgo(m.cli)) continue;
    const q = cuenta.get(id);
    if (!q) continue;
    const cands = mejores(q, 0.5, sinCobro);
    if (cands.length === 1) casada.set(id, { cli: cands[0], como: "nombre aproximado (revisar)" });
  }

  // ── Una fila por cliente de la app ──
  const filas = new Map(C.filas.map((f) => [f.cliente_id, {
    ...f, fact_mes: 0, fact_actual: 0, ultima: "", cuentas: [], como: new Set(), citados: new Set(), facturas_mes: 0,
  }]));
  const fila = (cli) => {
    if (!filas.has(cli.id)) {
      const k = C.clientes.get(cli.id) || {};
      filas.set(cli.id, {
        cliente_id: cli.id, cliente: cli.nombre, activo: k.activo !== false,
        c_al_dia: 0, c_vencidos: 0, c_renovados: 0, c_reemplazos: 0, declaradas: 0, con_serial: 0, falta: 0,
        campo_al_dia: 0, campo_vencido: 0, campo_cerrado: 0, campo_sin_contrato: 0, campo_del_cliente: 0, en_casa: 0, por_clasificar: 0,
        fact_mes: 0, fact_actual: 0, ultima: "", cuentas: [], como: new Set(), citados: new Set(), facturas_mes: 0,
      });
    }
    return filas.get(cli.id);
  };
  const sueltas = [];   // cuentas facturadas que no casaron con ningún cliente
  for (const [id, pc] of porCuenta) {
    const q = cuenta.get(id) || { DisplayName: `(cuenta ${id})` };
    const um = unidadesMes(pc, MES), ua = unidadesMes(pc, MES_ACTUAL);
    const m = casada.get(id);
    if (!m) {
      sueltas.push({ cuenta: q.FullyQualifiedName || q.DisplayName, fact_mes: um, fact_actual: ua, ultima: pc.ultima, citados: [...pc.citados].join(", ") });
      continue;
    }
    const f = fila(m.cli);
    f.fact_mes += um; f.fact_actual += ua;
    f.facturas_mes += (pc.meses.get(MES) || { n: 0 }).n;
    if (pc.ultima > f.ultima) f.ultima = pc.ultima;
    f.cuentas.push(q.FullyQualifiedName || q.DisplayName); f.como.add(m.como);
    for (const x of pc.citados) f.citados.add(x);
  }

  const L = [...filas.values()].map((f) => ({
    ...f,
    en_campo_nuestros: f.campo_al_dia + f.campo_vencido + f.campo_cerrado + f.campo_sin_contrato,
    dif: f.fact_mes - f.declaradas,
    cuentas_txt: f.cuentas.join(" | "), como_txt: [...f.como].join(", "), citados_txt: [...f.citados].sort().join(", "),
  }));
  const pad = (n, w = 5) => String(n).padStart(w);
  const suma = (a, k) => a.reduce((s, x) => s + (x[k] || 0), 0);
  const top = (a, n = 20) => (TODOS ? a : a.slice(0, n));
  const mas = (a, n = 20) => { if (!TODOS && a.length > n) console.log(`  … y ${a.length - n} más (--todos)`); };

  const conContrato = L.filter((f) => f.declaradas > 0);
  const factConContrato = L.filter((f) => f.fact_mes > 0 && f.declaradas > 0);
  const factSinContrato = L.filter((f) => f.fact_mes > 0 && f.declaradas === 0).sort((a, b) => b.fact_mes - a.fact_mes);
  const sueltasMes = sueltas.filter((s) => s.fact_mes > 0).sort((a, b) => b.fact_mes - a.fact_mes);
  const totalFact = suma(L, "fact_mes") + suma(sueltas, "fact_mes");
  const flota = suma(L, "declaradas");

  console.log(`\n=== QUICKBOOKS vs LA BASE · mensualidades de ${MES} ===\n`);
  console.log(`Unidades de mensualidad facturadas en ${MES}         : ${totalFact}   (${porCuenta.size} cuentas con mensualidad desde ${DESDE})`);
  console.log(`  · a clientes CON contrato vivo en la base         : ${suma(factConContrato, "fact_mes")}   (${factConContrato.length} clientes; sus contratos declaran ${suma(factConContrato, "declaradas")})`);
  console.log(`  · a clientes SIN contrato vivo en la base         : ${suma(factSinContrato, "fact_mes")}   (${factSinContrato.length} clientes)`);
  console.log(`  · a cuentas que no casan con ningún cliente       : ${suma(sueltasMes, "fact_mes")}   (${sueltasMes.length} cuentas)`);
  console.log(`Flota que declaran los contratos vivos               : ${flota}`);
  console.log(`Radios nuestros que la base ubica en campo           : ${suma(L, "en_campo_nuestros")}`);

  const venc = L.filter((f) => f.c_vencidos > 0).sort((a, b) => b.fact_mes - a.fact_mes);
  const vencContratos = [...C.contratos.values()].filter((k) => k.situacion === "vencido_sin_renovar");
  console.log(`\n── Clientes con contrato VENCIDO SIN RENOVAR: ${venc.length} · ¿se siguen cobrando? ──`);
  console.log(`     fact ${MES}  fact ${MES_ACTUAL}  declaradas  en campo  cliente · contratos vencidos (★ = citado en una factura)`);
  venc.forEach((f) => {
    const ks = vencContratos.filter((k) => k.cliente_id === f.cliente_id)
      .map((k) => `${k.contrato}${f.citados.has(k.contrato) ? "★" : ""} (${k.dias_vencido} d)`).join(", ");
    console.log(`  ${pad(f.fact_mes, 11)} ${pad(f.fact_actual, 12)} ${pad(f.declaradas, 11)} ${pad(f.en_campo_nuestros, 9)}  ${f.cliente} · ${ks}`);
  });

  console.log(`\n── Se FACTURA y la base no tiene contrato vivo: ${factSinContrato.length} clientes · ${suma(factSinContrato, "fact_mes")} unidades ──`);
  console.log("     facturadas  en campo (base)  por clasificar  cliente");
  top(factSinContrato).forEach((f) => console.log(`  ${pad(f.fact_mes, 12)} ${pad(f.en_campo_nuestros, 16)} ${pad(f.por_clasificar, 15)}  ${f.cliente}`));
  mas(factSinContrato);

  console.log(`\n── Se FACTURA en una cuenta que no casa con ningún cliente de la app: ${sueltasMes.length} cuentas · ${suma(sueltasMes, "fact_mes")} unidades ──`);
  top(sueltasMes).forEach((s) => console.log(`  ${pad(s.fact_mes, 12)}  ${s.cuenta}`));
  mas(sueltasMes);

  const deMas = factConContrato.filter((f) => f.dif > 0).sort((a, b) => b.dif - a.dif);
  console.log(`\n── Se factura MÁS de lo que declaran sus contratos: ${deMas.length} clientes · ${suma(deMas, "dif")} unidades de más ──`);
  console.log("     facturadas  declaradas  de más  en campo (base)  cliente");
  top(deMas).forEach((f) => console.log(`  ${pad(f.fact_mes, 12)} ${pad(f.declaradas, 11)} ${pad(f.dif, 7)} ${pad(f.en_campo_nuestros, 16)}  ${f.cliente}`));
  mas(deMas);

  const deMenos = factConContrato.filter((f) => f.dif < 0).sort((a, b) => a.dif - b.dif);
  console.log(`\n── Se factura MENOS de lo que declaran sus contratos: ${deMenos.length} clientes · ${-suma(deMenos, "dif")} unidades de menos ──`);
  console.log("     facturadas  declaradas  de menos  cliente");
  top(deMenos).forEach((f) => console.log(`  ${pad(f.fact_mes, 12)} ${pad(f.declaradas, 11)} ${pad(-f.dif, 9)}  ${f.cliente}`));
  mas(deMenos);

  const sinFact = conContrato.filter((f) => f.fact_mes === 0 && f.fact_actual === 0).sort((a, b) => b.declaradas - a.declaradas);
  console.log(`\n── Contrato vivo y NINGUNA mensualidad en ${MES} ni ${MES_ACTUAL}: ${sinFact.length} clientes · ${suma(sinFact, "declaradas")} unidades declaradas ──`);
  console.log("   (o no se cobra, o se cobra con otro concepto, o la cuenta no casó, o el contrato está muerto)");
  console.log("     declaradas  en campo (base)  última mensualidad  cliente");
  top(sinFact).forEach((f) => console.log(`  ${pad(f.declaradas, 12)} ${pad(f.en_campo_nuestros, 16)}  ${(f.ultima || "ninguna desde " + DESDE).padEnd(18)}  ${f.cliente}`));
  mas(sinFact);
  console.log();

  const hojaEn = (wb, titulo, columnas, datos) => {
    const ws = wb.addWorksheet(titulo);
    ws.columns = columnas;
    ws.getRow(1).font = { bold: true };
    ws.getRow(1).alignment = { wrapText: true, vertical: "top" };
    ws.views = [{ state: "frozen", ySplit: 1 }];
    datos.forEach((d) => ws.addRow(d));
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columnas.length } };
    return ws;
  };

  if (EXCEL) {
    const ExcelJS = require("exceljs");
    const wb = new ExcelJS.Workbook();
    const hoja = (titulo, columnas, datos) => hojaEn(wb, titulo, columnas, datos);
    const caso = (f) => (f.fact_mes > 0 && f.declaradas === 0 ? "Se factura sin contrato vivo"
      : f.fact_mes === 0 && f.fact_actual === 0 && f.declaradas > 0 ? "Contrato vivo sin mensualidad"
        : f.dif > 0 ? "Se factura más de lo declarado"
          : f.dif < 0 && f.fact_mes > 0 ? "Se factura menos de lo declarado"
            : f.fact_mes > 0 ? "Cuadra" : "");
    hoja("Cliente vs QuickBooks", [
      { header: "Cliente", key: "cliente", width: 46 },
      { header: "Caso", key: "caso", width: 32 },
      { header: `Unidades facturadas ${MES}`, key: "fact_mes", width: 14 },
      { header: `Unidades facturadas ${MES_ACTUAL} (en curso)`, key: "fact_actual", width: 14 },
      { header: "Unidades que declaran sus contratos vivos", key: "declaradas", width: 14 },
      { header: "Facturadas menos declaradas", key: "dif", width: 13 },
      { header: "Contratos al día", key: "c_al_dia", width: 11 },
      { header: "Contratos vencidos sin renovar", key: "c_vencidos", width: 13 },
      { header: "Con serial", key: "con_serial", width: 10 },
      { header: "Sin serial", key: "falta", width: 10 },
      { header: "Radios nuestros en campo (base)", key: "en_campo_nuestros", width: 13 },
      { header: "de ellos sin contrato", key: "campo_sin_contrato", width: 12 },
      { header: "Por clasificar", key: "por_clasificar", width: 11 },
      { header: "Última factura con mensualidad", key: "ultima", width: 14 },
      { header: `Facturas con mensualidad en ${MES}`, key: "facturas_mes", width: 12 },
      { header: "Contratos citados en las facturas", key: "citados_txt", width: 40 },
      { header: "Cuenta(s) en QuickBooks", key: "cuentas_txt", width: 46 },
      { header: "Cómo se casó la cuenta", key: "como_txt", width: 18 },
    ], L.filter((f) => f.fact_mes || f.fact_actual || f.declaradas || f.en_campo_nuestros)
      .map((f) => ({ ...f, caso: caso(f) }))
      .sort((a, b) => String(a.cliente).localeCompare(String(b.cliente), "es")));

    hoja("Vencidos sin renovar", [
      { header: "Cliente", key: "cliente", width: 46 },
      { header: "Contrato", key: "contrato", width: 20 },
      { header: "Venció", key: "vence", width: 12 },
      { header: "Días vencido", key: "dias_vencido", width: 11 },
      { header: "Unidades declaradas", key: "declaradas", width: 12 },
      { header: "Sin serial", key: "sin_serial", width: 10 },
      { header: "Radios en campo (base)", key: "en_campo", width: 12 },
      { header: "Citado en una factura reciente", key: "citado", width: 14 },
      { header: `Unidades facturadas al cliente en ${MES}`, key: "fact_mes", width: 15 },
      { header: `Unidades facturadas al cliente en ${MES_ACTUAL}`, key: "fact_actual", width: 15 },
      { header: "Unidades que declaran TODOS sus contratos vivos", key: "decl_cliente", width: 16 },
    ], vencContratos.map((k) => {
      const f = filas.get(k.cliente_id) || {};
      return { ...k, citado: f.citados && f.citados.has(k.contrato) ? "sí" : "", fact_mes: f.fact_mes || 0, fact_actual: f.fact_actual || 0, decl_cliente: f.declaradas || 0 };
    }).sort((a, b) => (b.dias_vencido || 0) - (a.dias_vencido || 0)));

    hoja("QuickBooks sin cliente", [
      { header: "Cuenta en QuickBooks", key: "cuenta", width: 56 },
      { header: `Unidades facturadas ${MES}`, key: "fact_mes", width: 14 },
      { header: `Unidades facturadas ${MES_ACTUAL} (en curso)`, key: "fact_actual", width: 14 },
      { header: "Última factura con mensualidad", key: "ultima", width: 14 },
      { header: "Contratos citados en las facturas", key: "citados", width: 40 },
    ], sueltas.sort((a, b) => b.fact_mes - a.fact_mes));

    await wb.xlsx.writeFile(String(EXCEL));
    console.log(`Excel escrito: ${EXCEL}\n`);
  }

  // ── Un Excel por vendedor: SOLO sus cuentas y SOLO lo que le toca mover ──
  // El cruce completo es de administración y contabilidad. Al vendedor le va
  // el papel de su cartera: contrato vencido, radios facturados sin contrato,
  // contrato que declara menos de lo que se factura, contrato cerrado con
  // radios afuera. Lo que se factura de MENOS o no se factura no sale aquí:
  // eso lo resuelve administración. Unidades y fechas, sin montos.
  if (POR_VENDEDOR) {
    const ExcelJS = require("exceljs");
    const carpeta = String(POR_VENDEDOR);
    fs.mkdirSync(carpeta, { recursive: true });
    const uSnap = await db.collection("usuarios").get();
    const usuario = new Map();
    uSnap.forEach((d) => usuario.set(d.id, d.data()));

    const pendiente = (f) => {
      const que = [];
      let orden = 9;
      const pon = (n, t) => { que.push(t); orden = Math.min(orden, n); };
      if (f.c_vencidos > 0) pon(1, "Renovar o cerrar el contrato vencido");
      if (f.fact_mes > 0 && f.declaradas === 0) pon(2, "Hacer el contrato: se le facturan radios y no tiene contrato vigente en el sistema");
      else if (f.fact_mes > 0 && f.dif > 0) pon(3, "Actualizar el contrato: se le facturan más radios de los que declara");
      if (f.campo_cerrado > 0) pon(4, "Contrato cerrado con radios todavía en el cliente: recoger o contratar");
      if (!que.length && f.declaradas === 0 && !f.fact_mes && !f.fact_actual && f.campo_sin_contrato > 0) {
        pon(5, "Confirmar: el sistema ubica radios nuestros con el cliente, sin contrato ni mensualidad");
      }
      return que.length ? { que: que.join(" · "), orden } : null;
    };
    const contratosDe = new Map();
    for (const k of C.contratos.values()) {
      if (!contratosDe.has(k.cliente_id)) contratosDe.set(k.cliente_id, []);
      contratosDe.get(k.cliente_id).push(k);
    }
    const SIT = { al_dia: "Al día", vencido_sin_renovar: "VENCIDO SIN RENOVAR", reemplazo: "Reemplazo (no suma radios)", renovado: "Renovado (lo releva otro contrato)", cerrado: "Cerrado", anulado: "Anulado" };

    const porVendedor = new Map();   // uid | "" → filas
    for (const f of L) {
      const p = pendiente(f);
      if (!p) continue;
      const k = C.clientes.get(f.cliente_id) || {};
      const uid = k.vendedor_asignado && usuario.has(k.vendedor_asignado) ? k.vendedor_asignado : "";
      const venc = (contratosDe.get(f.cliente_id) || []).filter((c) => c.grupo === "vencido_sin_renovar")
        .map((c) => `${c.contrato} (venció ${c.vence})`).join(", ");
      const porNombre = /parecido|aproximado/.test(f.como_txt);
      if (!porVendedor.has(uid)) porVendedor.set(uid, []);
      porVendedor.get(uid).push({
        ...f, ...p, vencidos_txt: venc, sin_papel: Math.max(0, f.dif),
        ojo: porNombre ? `La cuenta de QuickBooks se casó por nombre (${f.cuentas_txt}): confirmar que es este cliente` : "",
      });
    }

    const slug = (s) => String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    console.log(`── Un Excel por vendedor (${MES}) → ${carpeta} ──`);
    console.log("   cuentas  vencido  sin contrato  declara menos  cerrado c/radios  confirmar  vendedor");
    const orden = [...porVendedor.entries()].sort((a, b) => b[1].length - a[1].length);
    for (const [uid, pend] of orden) {
      const u = usuario.get(uid);
      const nombre = u ? String(u.nombre || u.email || uid).replace(/\s+/g, " ").trim() : "Sin vendedor asignado";
      pend.sort((a, b) => a.orden - b.orden || Math.max(b.fact_mes, b.declaradas, b.en_campo_nuestros) - Math.max(a.fact_mes, a.declaradas, a.en_campo_nuestros));
      const wb = new ExcelJS.Workbook();
      const ws = hojaEn(wb, "Pendientes", [
        { header: "Cliente", key: "cliente", width: 46 },
        { header: "Qué hay que hacer", key: "que", width: 62 },
        { header: `Radios que se le facturan al mes (${MES})`, key: "fact_mes", width: 14 },
        { header: "Radios que declaran sus contratos vigentes", key: "declaradas", width: 14 },
        { header: "Radios facturados sin contrato que los respalde", key: "sin_papel", width: 15 },
        { header: "Contratos vencidos sin renovar", key: "vencidos_txt", width: 44 },
        { header: "Radios nuestros que el sistema ubica con el cliente", key: "en_campo_nuestros", width: 15 },
        { header: "Radios del contrato sin serial registrado", key: "falta", width: 14 },
        { header: "Ojo", key: "ojo", width: 60 },
      ], pend);
      ws.getColumn("que").alignment = { wrapText: true, vertical: "top" };
      ws.getColumn("ojo").alignment = { wrapText: true, vertical: "top" };

      const ids = new Set(pend.map((f) => f.cliente_id));
      const ks = [...C.contratos.values()].filter((k) => ids.has(k.cliente_id))
        .map((k) => ({ ...k, situacion_txt: SIT[k.grupo] || k.grupo }))
        .sort((a, b) => String(a.cliente).localeCompare(String(b.cliente), "es") || String(a.vence).localeCompare(String(b.vence)));
      hojaEn(wb, "Contratos", [
        { header: "Cliente", key: "cliente", width: 46 },
        { header: "Contrato", key: "contrato", width: 20 },
        { header: "Situación", key: "situacion_txt", width: 30 },
        { header: "Vence / venció", key: "vence", width: 13 },
        { header: "Días vencido", key: "dias_vencido", width: 10 },
        { header: "Radios que declara", key: "declaradas", width: 11 },
        { header: "Sin serial registrado", key: "sin_serial", width: 11 },
        { header: "Radios del contrato que el sistema ubica en el cliente", key: "en_campo", width: 16 },
      ], ks);

      const lee = wb.addWorksheet("Léeme");
      lee.getColumn(1).width = 120;
      lee.getColumn(1).alignment = { wrapText: true, vertical: "top" };
      [
        u ? `Cuentas de la cartera de ${nombre} con el contrato pendiente · corte del ${AHORA.toISOString().slice(0, 10)}`
          : `Cuentas SIN vendedor asignado con el contrato pendiente · corte del ${AHORA.toISOString().slice(0, 10)}`,
        "",
        "Qué es: las cuentas donde lo que se le factura al cliente cada mes no cuadra con sus contratos en el sistema, o donde el contrato venció y nadie lo renovó.",
        `Radios que se le facturan al mes: los que salen en las facturas de mensualidad de ${MES}.`,
        "Radios que declaran sus contratos vigentes: la suma de sus contratos vivos en el sistema, estén al día o vencidos sin renovar.",
        "La columna \"Qué hay que hacer\" dice el paso de cada cuenta. La hoja Contratos trae los contratos de esas cuentas con su fecha de vencimiento.",
        "Si un dato no cuadra con lo que sabes del cliente (ya devolvió radios, renovó en papel, la cuenta de QuickBooks no es de este cliente), avisa a administración para corregirlo en el sistema.",
      ].forEach((t, i) => { lee.addRow([t]); if (i === 0) lee.getRow(1).font = { bold: true }; });

      const ruta = path.join(carpeta, `contratos-pendientes-${u ? slug(nombre) : "sin-vendedor"}-${MES}.xlsx`);
      await wb.xlsx.writeFile(ruta);
      const n = (o) => pad(pend.filter((f) => f.orden === o).length, 8);
      console.log(`  ${pad(pend.length, 7)} ${n(1)} ${pad(pend.filter((f) => f.orden === 2).length, 13)} ${pad(pend.filter((f) => f.orden === 3).length, 14)} ${pad(pend.filter((f) => f.orden === 4).length, 17)} ${pad(pend.filter((f) => f.orden === 5).length, 10)}  ${nombre}${u && u.activo === false ? " (usuario desactivado)" : ""} → ${path.basename(ruta)}`);
    }
    console.log();
  }
  process.exit(0);
})().catch((e) => { console.error("FALLÓ:", e.message || e); process.exit(1); });

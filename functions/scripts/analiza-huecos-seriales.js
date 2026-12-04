/**
 * analiza-huecos-seriales.js — SOLO LECTURA. Qué radios hay en la calle y con
 * qué respaldo: el censo por serial de lo que la base ubica con un cliente, y
 * los equipos que los contratos declaran pero nadie ha identificado.
 *
 * LAS DOS PREGUNTAS QUE CONTESTA
 *   1. "¿Qué radios existen afuera?" — cada ficha que el inventario ubica con
 *      un cliente, clasificada por el papel que la respalda: contrato al día,
 *      contrato VENCIDO SIN RENOVAR (sigue operando: el radio sigue con el
 *      cliente y se sigue cobrando), contrato cerrado o anulado (debió
 *      volver), o ningún contrato.
 *   2. "¿A qué clientes hay que ir a levantar seriales?" — los huecos: unidad
 *      declarada en un contrato vivo sin serial conocido. La respuesta útil es
 *      la lista PARTIDA EN DOS:
 *        · pareable  — el radio YA está en el pool, con el cliente correcto,
 *          pero sin contrato (herencia de las migraciones POC y de órdenes).
 *          Conciliación de escritorio.
 *        · ir a campo — no hay candidato en el sistema.
 *
 * QUÉ CUENTA COMO "CON SERIAL" (criterio en _pareo-huecos.js, compartido con
 * parea-huerfanas-contrato.js): la ficha amarrada al contrato en cualquier
 * estado que no sea bodega/baja/vendido, o la fila en `contratos/{id}/seriales`
 * que el pool no contradiga. Hasta el 2026-12-03 solo contaba la ficha
 * en_cliente, botaba los contratos vencidos y duplicaba los renovados.
 *
 * LO QUE ESTE SCRIPT NO SABE: qué se está facturando. La mensualidad se emite
 * a mano en QuickBooks y la base no la guarda (`facturacion_estado` está vacío
 * en todos los contratos). La hoja "Contratos" del Excel es la lista para
 * cruzar contra QuickBooks.
 *
 * TRAMPA MEDIDA (2026-08-27): parear por TEXTO de modelo da CERO. El contrato
 * dice "PNC360S" y el pool "HYTERA PNC360S". Hay que parear por `modelo_id`
 * primero y caer a comparación tolerante (contención), como hace el resto del
 * sistema.
 *
 * USAGE (desde functions/):
 *   node scripts/analiza-huecos-seriales.js                 # resumen + top
 *   node scripts/analiza-huecos-seriales.js --todos         # todos los clientes
 *   node scripts/analiza-huecos-seriales.js --cliente <id>  # detalle de uno
 *   node scripts/analiza-huecos-seriales.js --excel <ruta>  # exporta el censo
 */
const admin = require("firebase-admin");
admin.initializeApp({ projectId: "cecomunica-service-orders" });
const db = admin.firestore();
const { SITUACION, UBICACION, EN_CAMPO, censar } = require("./_censo-radios");

const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? (args[i + 1] || true) : null; };
const TODOS = args.includes("--todos");
const CLIENTE = flag("--cliente");
const EXCEL = flag("--excel");
const AHORA = new Date();

(async () => {
  const [cSnap, pSnap, sSnap, kSnap] = await Promise.all([
    db.collection("contratos").get(),
    db.collection("equipos_pool").get(),
    db.collectionGroup("seriales").get(),
    db.collection("clientes").get(),
  ]);

  const { filas, contratos, detalle, radios, avisos, censo, tot, vendidos, huerfanas } = censar(
    { contratos: cSnap, pool: pSnap, seriales: sSnap, clientes: kSnap }, AHORA);

  const totF = filas.reduce((s, f) => s + f.falta, 0);
  const totP = filas.reduce((s, f) => s + f.pare, 0);
  const pct = (n, d) => (d ? Math.round((n / d) * 100) : 0);
  const pad = (n, w = 5) => String(n).padStart(w);
  const enCampo = EN_CAMPO.reduce((s, u) => s + censo[u], 0);
  const contradichas = avisos.filter((a) => a.tipo === "contradicha");

  if (CLIENTE) {
    const f = filas.find((x) => x.cliente_id === CLIENTE || x.cliente === CLIENTE);
    const cli = f ? f.cliente_id : CLIENTE;
    console.log(`\n=== ${f ? f.cliente : CLIENTE} ===\n`);
    console.log("Contratos vivos:");
    [...contratos.values()].filter((k) => k.cliente_id === cli).forEach((k) => console.log(
      `  ${k.contrato.padEnd(18)} ${(SITUACION[k.situacion] || k.situacion).padEnd(36)} vence ${k.vence || "—"}  declaradas ${pad(k.declaradas, 3)}  con serial ${pad(k.con_serial, 3)}  por reemplazo ${pad(k.por_reemplazo, 3)}  sin serial ${pad(k.sin_serial, 3)}  en campo ${pad(k.en_campo, 3)}  en casa ${pad(k.en_casa, 3)}${k.grupo === "reemplazo" ? "  (sustituye, no suma)" : ""}`));
    if (f) {
      console.log("\nDónde ubica la base sus radios:");
      Object.keys(UBICACION).forEach((u) => { if (f[u]) console.log(`  ${pad(f[u], 4)}  ${UBICACION[u]}`); });
    }
    const mios = detalle.filter((d) => d.cliente_id === cli);
    console.log(`\n${mios.length} equipo(s) declarado(s) sin serial:`);
    mios.forEach((d) => console.log(
      `  ${d.accion === "parear (escritorio)" ? "PAREAR " : "CAMPO  "} ${d.contrato.padEnd(18)} ${d.modelo.padEnd(22)} ${d.candidato ? `→ ${d.candidato} (${d.candidato_modelo})` : ""}`));
    const sob = (huerfanas.get(cli) || []).filter((x) => !x.usada);
    if (sob.length) {
      console.log(`\n  Huérfanas sin reclamar (${sob.length}) — radios con el cliente que ningún contrato vivo declara:`);
      sob.slice(0, 40).forEach((h) => console.log(`    ${String(h.serial).padEnd(16)} ${h.modelo}${h.propiedad === "cliente" ? "  (del cliente)" : ""}`));
    }
    const av = avisos.filter((a) => a.cliente_id === cli && a.tipo !== "ficha_sin_fila");
    if (av.length) {
      console.log(`\n  Seriales del contrato que no cuadran con el inventario (${av.length}):`);
      av.slice(0, 40).forEach((a) => console.log(`    ${String(a.serial).padEnd(16)} ${a.contrato.padEnd(18)} ${a.detalle}`));
    }
    console.log();
  } else {
    console.log("\n=== RADIOS EN CLIENTES · censo por serial y huecos de contrato ===\n");
    // "Sin serial" de un reemplazo es un hueco de la flota del contrato que
    // sustituye: por eso sus declaradas no suman y sus huecos sí.
    const flota = tot.al_dia.decl + tot.vencido_sin_renovar.decl;
    console.log("CONTRATOS VIVOS (activo / aprobado)          contratos  declaradas  sin serial");
    const lin = (et, t, suma) => console.log(
      `  ${et.padEnd(42)} ${pad(t.n, 8)} ${pad(suma ? t.decl : `(${t.decl})`, 11)} ${pad(t.sin, 11)}`);
    lin("al día", tot.al_dia, true);
    lin("vencidos sin renovar (siguen operando)", tot.vencido_sin_renovar, true);
    lin("reemplazos (sustituyen, no suman flota)", tot.reemplazo, false);
    lin("renovados (los cuenta el contrato nuevo)", tot.renovado, false);
    console.log(`  ${"FLOTA DECLARADA".padEnd(42)} ${pad("", 8)} ${pad(flota, 11)} ${pad(totF, 11)}   → con serial ${flota - totF} (${pct(flota - totF, flota)}%)`);

    console.log(`\nUNIDADES DECLARADAS SIN SERIAL                  : ${totF}`);
    console.log(`  · con candidato ya en el pool del cliente     : ${totP} (${pct(totP, totF)}%)  → pareo de escritorio`);
    console.log(`  · sin candidato en el sistema                 : ${totF - totP} (${pct(totF - totP, totF)}%)  → levantamiento en campo`);

    console.log(`\nDÓNDE UBICA LA BASE A CADA RADIO (por serial)`);
    Object.keys(UBICACION).forEach((u) => {
      if (u === "en_casa") console.log(`  ${pad(enCampo)}  = TOTAL EN CAMPO\n  aparte:`);
      console.log(`  ${pad(censo[u])}  ${UBICACION[u]}`);
    });
    console.log(`  ${pad(vendidos)}  Vendidos (ya no son nuestros; fuera del censo)`);
    console.log(`\nSeriales que el contrato lista y el inventario ubica en otro lado: ${contradichas.length}`);

    const venc = [...contratos.values()].filter((k) => k.situacion === "vencido_sin_renovar")
      .sort((a, b) => (b.dias_vencido || 0) - (a.dias_vencido || 0));
    console.log(`\n── Contratos VENCIDOS SIN RENOVAR: ${venc.length} · ${venc.reduce((s, k) => s + (k.grupo === "reemplazo" ? 0 : k.declaradas), 0)} unidades declaradas ──`);
    console.log("   (siguen activos: revisar contra QuickBooks si se siguen cobrando)");
    venc.forEach((k) => console.log(
      `  ${k.contrato.padEnd(18)} venció ${k.vence} (${pad(k.dias_vencido, 3)} d)  declaradas ${pad(k.declaradas, 3)}  sin serial ${pad(k.sin_serial, 3)}  en campo ${pad(k.en_campo, 3)}  ${k.cliente}${k.grupo === "reemplazo" ? "  (reemplazo)" : ""}`));

    const cerr = [...contratos.values()].filter((k) => !["al_dia", "vencido_sin_renovar", "renovado"].includes(k.situacion));
    if (cerr.length) {
      console.log(`\n── Contratos CERRADOS o ANULADOS con radios todavía en campo: ${cerr.length} · ${censo.campo_cerrado} radios ──`);
      cerr.sort((a, b) => b.en_campo - a.en_campo).forEach((k) => console.log(
        `  ${k.contrato.padEnd(18)} ${(SITUACION[k.situacion] || k.situacion).padEnd(8)} en campo ${pad(k.en_campo, 3)}  ${k.cliente}`));
    }

    const sinPapel = filas.filter((f) => f.campo_sin_contrato > 0 && f.c_al_dia + f.c_vencidos + f.c_renovados + f.c_reemplazos === 0)
      .sort((a, b) => b.campo_sin_contrato - a.campo_sin_contrato);
    console.log(`\n── Clientes con radios NUESTROS en campo y NINGÚN contrato vivo: ${sinPapel.length} · ${sinPapel.reduce((s, f) => s + f.campo_sin_contrato, 0)} radios ──`);
    (TODOS ? sinPapel : sinPapel.slice(0, 15)).forEach((f) => console.log(
      `  ${pad(f.campo_sin_contrato, 4)} · ${f.cliente}${f.activo === false ? "  (cliente inactivo)" : ""}`));
    if (!TODOS && sinPapel.length > 15) console.log(`  … y ${sinPapel.length - 15} clientes más (--todos)`);

    const auto = filas.filter((f) => f.falta > 0 && f.ir === 0).sort((a, b) => b.pare - a.pare);
    console.log(`\n── Huecos que se cierran SIN salir de la oficina: ${auto.length} clientes · ${auto.reduce((s, f) => s + f.pare, 0)} equipos ──`);
    auto.forEach((f) => console.log(`  ${pad(f.pare, 4)} · ${f.cliente}${f.sobran ? `  (sobran ${f.sobran})` : ""}`));

    const campo = filas.filter((f) => f.ir > 0).sort((a, b) => b.ir - a.ir);
    const muestra = TODOS ? campo : campo.slice(0, 20);
    console.log(`\n── Levantamiento en campo, por volumen (${campo.length} clientes${TODOS ? "" : `, top ${muestra.length}`}) ──`);
    muestra.forEach((f) => console.log(`  ir:${pad(f.ir, 4)}  pareable:${pad(f.pare, 4)}  ${f.cliente}${f.c_vencidos ? `  (${f.c_vencidos} contrato(s) vencido(s))` : ""}`));
    if (!TODOS && campo.length > muestra.length) console.log(`  … y ${campo.length - muestra.length} clientes más (--todos)`);
    console.log("\nDetalle por cliente: --cliente <cliente_id> · Exportar: --excel <ruta.xlsx>\n");
  }

  if (EXCEL) {
    const ExcelJS = require("exceljs");
    const wb = new ExcelJS.Workbook();
    const hoja = (titulo, columnas, datos) => {
      const ws = wb.addWorksheet(titulo);
      ws.columns = columnas;
      ws.getRow(1).font = { bold: true };
      ws.views = [{ state: "frozen", ySplit: 1 }];
      datos.forEach((d) => ws.addRow(d));
      ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columnas.length } };
      return ws;
    };
    const es = (a, b) => String(a).localeCompare(String(b), "es");

    hoja("Por cliente", [
      { header: "Cliente", key: "cliente", width: 46 },
      { header: "Cliente activo", key: "activo_txt", width: 14 },
      { header: "Contratos al día", key: "c_al_dia", width: 12 },
      { header: "Contratos vencidos sin renovar", key: "c_vencidos", width: 16 },
      { header: "Contratos de reemplazo (no suman flota)", key: "c_reemplazos", width: 16 },
      { header: "Unidades declaradas", key: "declaradas", width: 12 },
      { header: "Con serial", key: "con_serial", width: 11 },
      { header: "Sin serial", key: "falta", width: 11 },
      { header: "Sin serial: pareables de escritorio", key: "pare", width: 16 },
      { header: "Sin serial: levantar en campo", key: "ir", width: 16 },
      ...Object.keys(UBICACION).map((u) => ({ header: UBICACION[u], key: u, width: 18 })),
      { header: "Radios con el cliente que ningún contrato declara", key: "sobran", width: 20 },
    ], filas.map((f) => ({ ...f, activo_txt: f.activo === null ? "no existe" : f.activo ? "sí" : "no" }))
      .sort((a, b) => es(a.cliente, b.cliente))).getRow(1).alignment = { wrapText: true, vertical: "top" };

    hoja("Contratos", [
      { header: "Cliente", key: "cliente", width: 46 },
      { header: "Contrato", key: "contrato", width: 20 },
      { header: "Tipo", key: "tipo", width: 8 },
      { header: "Situación", key: "situacion_txt", width: 32 },
      { header: "Vence", key: "vence", width: 12 },
      { header: "Días vencido", key: "dias_vencido", width: 12 },
      { header: "Unidades declaradas", key: "declaradas", width: 12 },
      { header: "Con serial", key: "con_serial", width: 11 },
      { header: "Cubiertas por un reemplazo", key: "por_reemplazo", width: 14 },
      { header: "Sin serial", key: "sin_serial", width: 11 },
      { header: "Radios en campo", key: "en_campo", width: 12 },
      { header: "Radios en casa", key: "en_casa", width: 12 },
      { header: "Nota", key: "nota", width: 60 },
    ], [...contratos.values()].map((k) => ({ ...k, situacion_txt: SITUACION[k.situacion] || k.situacion }))
      .sort((a, b) => es(a.cliente, b.cliente) || es(a.contrato, b.contrato)));

    hoja("Sin serial", [
      { header: "Cliente", key: "cliente", width: 46 },
      { header: "Contrato", key: "contrato", width: 20 },
      { header: "Situación del contrato", key: "situacion", width: 24 },
      { header: "Estado seriales", key: "seriales_estado", width: 16 },
      { header: "Modelo declarado", key: "modelo", width: 26 },
      { header: "Acción", key: "accion", width: 20 },
      { header: "Serial candidato", key: "candidato", width: 18 },
      { header: "Modelo del candidato", key: "candidato_modelo", width: 26 },
      { header: "Propiedad del candidato", key: "candidato_propiedad", width: 16 },
    ], detalle.sort((a, b) => es(a.cliente, b.cliente) || es(a.contrato, b.contrato)));

    hoja("Radios por serial", [
      { header: "Serial", key: "serial", width: 20 },
      { header: "Modelo", key: "modelo", width: 26 },
      { header: "Cliente", key: "cliente", width: 46 },
      { header: "Dónde lo ubica la base", key: "ubicacion", width: 46 },
      { header: "Contrato", key: "contrato", width: 20 },
      { header: "Situación del contrato", key: "situacion", width: 24 },
      { header: "Vence", key: "vence", width: 12 },
      { header: "Estado de la ficha", key: "estado", width: 18 },
      { header: "Propiedad", key: "propiedad", width: 12 },
      { header: "Origen de la ficha", key: "origen", width: 22 },
      { header: "Verificado", key: "verificado", width: 10 },
    ], radios.sort((a, b) => es(a.cliente, b.cliente) || es(a.ubicacion, b.ubicacion) || es(a.serial, b.serial)));

    hoja("No cuadran", [
      { header: "Cliente", key: "cliente", width: 46 },
      { header: "Contrato", key: "contrato", width: 20 },
      { header: "Serial", key: "serial", width: 20 },
      { header: "Modelo", key: "modelo", width: 26 },
      { header: "Qué pasa", key: "detalle", width: 70 },
    ], avisos.sort((a, b) => es(a.tipo, b.tipo) || es(a.cliente, b.cliente) || es(a.contrato, b.contrato)));

    await wb.xlsx.writeFile(String(EXCEL));
    console.log(`Excel escrito: ${EXCEL}  (${filas.length} clientes · ${contratos.size} contratos · ${radios.length} radios · ${detalle.length} sin serial · ${avisos.length} que no cuadran)\n`);
  }
  process.exit(0);
})().catch((e) => { console.error("FALLÓ:", e); process.exit(1); });

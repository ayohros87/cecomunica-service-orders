/**
 * _censo-radios.js — el censo de radios en clientes, calculado UNA vez.
 *
 * Lo usan analiza-huecos-seriales.js (que lo imprime y lo exporta) y
 * cruza-censo-quickbooks.js (que lo compara contra lo que se factura). Vive
 * aparte para que los dos reportes hablen de los mismos números: el criterio
 * de qué es un hueco y qué respalda a un contrato está en _pareo-huecos.js.
 *
 * Función pura sobre snapshots: no lee ni escribe nada por su cuenta.
 */
"use strict";

const P = require("./_pareo-huecos");
const { codigoTipo } = require("../src/lib/vigencia");

const SITUACION = {
  al_dia: "Al día",
  vencido_sin_renovar: "Vencido sin renovar",
  renovado: "Renovado (lo releva otro contrato)",
  cerrado: "Cerrado",
  anulado: "Anulado",
  borrado: "Borrado",
  inexistente: "No existe",
};
// Dónde ubica la base a cada radio. El orden es el del reporte.
const UBICACION = {
  campo_al_dia: "En campo · contrato al día",
  campo_vencido: "En campo · contrato vencido sin renovar",
  campo_cerrado: "En campo · contrato cerrado o anulado",
  campo_sin_contrato: "En campo · sin contrato (radio nuestro)",
  campo_del_cliente: "En campo · sin contrato (radio del cliente)",
  campo_sin_cliente: "En campo · sin cliente ni contrato",
  en_casa: "Amarrado a contrato · en casa (taller o por entregar)",
  por_clasificar: "Por clasificar · paradero sin confirmar",
};
const EN_CAMPO = ["campo_al_dia", "campo_vencido", "campo_cerrado", "campo_sin_contrato", "campo_del_cliente", "campo_sin_cliente"];
const VIVAS = ["al_dia", "vencido_sin_renovar", "renovado"];

const aDate = (v) => (v && typeof v.toDate === "function" ? v.toDate() : (v ? new Date(v) : null));
const ymd = (d) => (d && !isNaN(d) ? d.toISOString().slice(0, 10) : "");
const unidades = (c) => (c.equipos || []).reduce((s, e) => s + Math.max(0, Number(e.cantidad || 0)), 0);

/**
 * @param {Object} snaps  { contratos, pool, seriales (collectionGroup), clientes }
 * @param {Date} [ahora]
 * @returns {{
 *   filas: Array,            una por cliente: contratos, huecos y censo
 *   contratos: Map,          doc id → fila (vivos + cerrados con radios afuera)
 *   detalle: Array,          una por unidad declarada sin serial
 *   radios: Array,           una por ficha ubicada con un cliente
 *   avisos: Array,           seriales donde contrato e inventario no cuadran
 *   censo: Object,           total por ubicación
 *   tot: Object,             totales por situación de contrato
 *   vendidos: number,
 *   huerfanas: Map,          cliente → fichas sin contrato (con `usada`)
 * }}
 */
function censar(snaps, ahora) {
  const AHORA = ahora || new Date();
  const todos = P.todosLosContratos(snaps.contratos);
  const vigentes = P.contratosVigentes(snaps.contratos, AHORA);
  const pool = P.leerPool(snaps.pool);
  const { huerfanas, nombre } = pool;
  const { cupo, avisos } = P.cubrir(vigentes, pool, snaps.seriales);
  const reparto = P.repartirReemplazos(vigentes, cupo);
  const huecos = P.huecosPorCliente(vigentes, cupo, nombre, reparto);

  const clientes = new Map();
  snaps.clientes.forEach((d) => clientes.set(d.id, d.data()));
  const nombreDe = (cli) => (clientes.get(cli) && (clientes.get(cli).nombre || clientes.get(cli).razon_social))
    || nombre.get(cli) || cli;

  // ── Una fila por cliente ──
  const porCliente = new Map();
  const fila = (cli) => {
    if (!porCliente.has(cli)) {
      const k = clientes.get(cli);
      porCliente.set(cli, {
        cliente_id: cli, cliente: nombreDe(cli), activo: k ? k.activo !== false : null,
        qbo_customer_id: k && k.qbo_customer_id ? String(k.qbo_customer_id) : "",
        c_al_dia: 0, c_vencidos: 0, c_renovados: 0, c_reemplazos: 0,
        declaradas: 0, con_serial: 0, falta: 0, pare: 0, ir: 0, sobran: 0,
        ...Object.fromEntries(Object.keys(UBICACION).map((u) => [u, 0])),
      });
    }
    return porCliente.get(cli);
  };

  // ── Contratos vivos ──
  const contratos = new Map();
  // Cuatro grupos, y solo los dos primeros suman a la flota declarada:
  //   al_dia / vencido_sin_renovar — contratos que responden por sus radios
  //   reemplazo — REEMP que sustituye unidades de otro contrato del cliente
  //   renovado  — lo releva otro contrato
  const tot = Object.fromEntries([...VIVAS, "reemplazo"].map((s) => [s, { n: 0, decl: 0, sin: 0 }]));
  for (const c of vigentes) {
    const decl = unidades(c);
    const ser = Math.min(cupo.get(c.id) || 0, decl);
    const sustituye = reparto.huecosReemp.has(c.id);
    const porReemp = Math.min(reparto.cubiertas.get(c.id) || 0, decl - ser);
    const sin = c.situacion === "renovado" ? 0
      : sustituye ? reparto.huecosReemp.get(c.id) : decl - ser - porReemp;
    const grupo = c.situacion === "renovado" ? "renovado" : sustituye ? "reemplazo" : c.situacion;
    const fv = aDate(c.fecha_vencimiento);
    contratos.set(c.id, {
      cliente: nombreDe(c.cliente_id), cliente_id: c.cliente_id || "",
      contrato: c.contrato_id || c.id, tipo: codigoTipo(c) || "",
      situacion: c.situacion, grupo, vence: ymd(fv),
      dias_vencido: c.situacion === "vencido_sin_renovar" && fv ? Math.floor((AHORA - fv) / 86400000) : "",
      declaradas: decl, con_serial: ser, por_reemplazo: porReemp, sin_serial: sin,
      nota: sustituye ? "Reemplazo: sustituye unidades de otro contrato del cliente, no suma a la flota" : "",
      en_campo: 0, en_casa: 0,
    });
    const t = tot[grupo]; t.n++; t.decl += decl; t.sin += sin;
    if (!c.cliente_id) continue;
    const f = fila(c.cliente_id);
    if (grupo === "al_dia") f.c_al_dia++;
    else if (grupo === "vencido_sin_renovar") f.c_vencidos++;
    else if (grupo === "reemplazo") f.c_reemplazos++;
    else f.c_renovados++;
    if (grupo === "al_dia" || grupo === "vencido_sin_renovar") f.declaradas += decl;
  }

  // ── Pareo por cliente. Cada huérfana se usa una sola vez. ──
  const detalle = [];
  for (const [cli, items] of huecos) {
    const disp = huerfanas.get(cli) || [];
    const pare = P.parear(items, disp);
    for (const it of items) {
      detalle.push({
        cliente: nombreDe(cli), cliente_id: cli,
        contrato: it.contrato, situacion: SITUACION[it.situacion] || it.situacion,
        seriales_estado: it.seriales_estado, modelo: it.modelo,
        candidato: it.candidato ? it.candidato.serial : "",
        candidato_modelo: it.candidato ? it.candidato.modelo : "",
        candidato_propiedad: it.candidato ? (it.candidato.propiedad || "") : "",
        accion: it.candidato ? "parear (escritorio)" : "levantar en campo",
      });
    }
    const f = fila(cli);
    f.falta = items.length; f.pare = pare; f.ir = items.length - pare;
  }
  for (const [cli, disp] of huerfanas) {
    const n = disp.filter((x) => !x.usada).length;
    if (n) fila(cli).sobran = n;
  }
  // Con serial = flota declarada menos lo que falta. Incluye lo que entró por
  // un reemplazo, que es un radio identificado aunque esté en otro contrato.
  for (const f of porCliente.values()) f.con_serial = Math.max(0, f.declaradas - f.falta);

  // ── Censo: dónde ubica la base a cada radio ──
  const censo = Object.fromEntries(Object.keys(UBICACION).map((u) => [u, 0]));
  const radios = [];
  let vendidos = 0;
  snaps.pool.forEach((d) => {
    const u = d.data();
    if (u.estado === "vendido") { vendidos++; return; }
    const a = u.asignacion || {};
    const cdoc = a.contrato_doc_id ? todos.get(a.contrato_doc_id) : null;
    const sit = a.contrato_doc_id ? P.situacionContrato(cdoc, todos, AHORA) : null;
    const cli = a.cliente_id || (cdoc && cdoc.cliente_id) || null;
    let ubic = null;
    if (u.estado === "en_cliente") {
      if (sit) ubic = (sit === "al_dia" || sit === "renovado") ? "campo_al_dia" : sit === "vencido_sin_renovar" ? "campo_vencido" : "campo_cerrado";
      else if (!cli) ubic = "campo_sin_cliente";
      else ubic = u.propiedad === "cliente" ? "campo_del_cliente" : "campo_sin_contrato";
    } else if (u.estado === "por_clasificar") {
      if (cli) ubic = "por_clasificar";
    } else if (sit && !P.ESTADOS_FUERA_DEL_CONTRATO.includes(u.estado)) {
      ubic = "en_casa";
    }
    if (!ubic) return;
    censo[ubic]++;
    if (cli) fila(cli)[ubic]++;
    const kc = a.contrato_doc_id ? contratos.get(a.contrato_doc_id) : null;
    if (kc) { if (u.estado === "en_cliente") kc.en_campo++; else if (ubic === "en_casa") kc.en_casa++; }
    // Contrato cerrado/anulado con radios todavía afuera: entra a la lista de
    // contratos aunque no esté vivo — es justo el que hay que mirar.
    if (ubic === "campo_cerrado" && cdoc && !kc) {
      contratos.set(a.contrato_doc_id, {
        cliente: nombreDe(cli), cliente_id: cli || "", contrato: cdoc.contrato_id || a.contrato_doc_id,
        tipo: codigoTipo(cdoc) || "", situacion: sit, vence: ymd(aDate(cdoc.fecha_vencimiento)), dias_vencido: "",
        grupo: sit, declaradas: unidades(cdoc), con_serial: "", por_reemplazo: "", sin_serial: "", nota: "",
        en_campo: 1, en_casa: 0,
      });
    }
    radios.push({
      serial: u.serial || u.serial_norm || d.id, modelo: u.modelo_label || u.modelo || "",
      cliente: cli ? nombreDe(cli) : "", cliente_id: cli || "",
      ubicacion: UBICACION[ubic],
      contrato: a.contrato_id || (cdoc && cdoc.contrato_id) || "",
      situacion: sit ? (SITUACION[sit] || sit) : "",
      vence: cdoc ? ymd(aDate(cdoc.fecha_vencimiento)) : "",
      estado: u.estado || "", propiedad: u.propiedad || "", origen: u.origen || "",
      verificado: u.verificado ? "sí" : "",
    });
  });

  return { filas: [...porCliente.values()], contratos, detalle, radios, avisos, censo, tot, vendidos, huerfanas, clientes };
}

module.exports = { SITUACION, UBICACION, EN_CAMPO, VIVAS, censar };

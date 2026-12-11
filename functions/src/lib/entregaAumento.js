// Lo que la ENTREGA de un aumento le hace al contrato y a facturación: el
// tramo corre desde la entrega, la vigencia se estampa en las líneas de la
// enmienda y sale el aviso de facturación. Salió de onOrdenWriteGestion
// (2026-12-03) porque ahora lo comparten dos caminos:
//   · la OS de programación del aumento se entrega (el de siempre), y
//   · el aumento cuyos radios ya se VENDIERON y entregaron con su propia OS
//     de venta (SHEBANDOWAN, factura 11598): no hay OS del aumento que
//     entregar, la entrega es la de la venta (cerrarAumentoViaVenta).
// `ordenId` es la orden (o las órdenes, separadas por coma) con que salieron
// los radios; solo se usa para los textos y el aviso.
const logger = require("firebase-functions/logger");
const { admin, db } = require("./admin");
const pool = require("../domain/equiposPool");
const G = require("./gestiones");
const AP = require("./adendaPapel");

const ENTREGADO = "ENTREGADO AL CLIENTE";
const norm = (s) => String(s || "").trim().toUpperCase();

async function efectosEntregaAumento(gid, g, ordenId) {
  // El tramo corre DESDE LA ENTREGA (decisión §8.2): aquí se estampan
  // fecha de inicio y vencimiento en las líneas del contrato que llevan
  // esta enmienda. El vencimiento del contrato-nivel (tramo original)
  // no se toca: cada tramo vence por su lado (decisión §8.3).
  const a = g.aumento || {};
  const meses = Number(a.duracion_meses || 0);
  // Entregado con la firma del anexo PENDIENTE (2026-12-11): las líneas todavía
  // no están en el contrato (B3 de onGestionWrite las aplica al firmarse), así
  // que aquí no hay nada que estampar — B3 les pone el tramo contado desde ESTA
  // entrega cuando llegue la firma. Facturación se entera igual, con la nota.
  const sinFirma = g.cierre?.firma !== true;
  if (a.contrato_doc_id && meses > 0) {
    try {
      const cRef = db.collection("contratos").doc(a.contrato_doc_id);
      await db.runTransaction(async (tx) => {
        const cSnap = await tx.get(cRef);
        if (!cSnap.exists) return;
        const equipos = Array.isArray(cSnap.data().equipos) ? [...cSnap.data().equipos] : [];
        const inicio = new Date();
        const fv = new Date(inicio.getTime());
        fv.setMonth(fv.getMonth() + meses);
        let tocadas = 0;
        for (const l of equipos) {
          if (l.enmienda_id !== gid) continue;
          l.vigencia = {
            fecha_inicio: admin.firestore.Timestamp.fromDate(inicio),
            duracion_meses: meses,
            fecha_vencimiento: admin.firestore.Timestamp.fromDate(fv),
            estado: "vigente",
            enmienda_id: gid,
          };
          tocadas++;
        }
        if (tocadas) tx.set(cRef, { equipos }, { merge: true });
      });
      await G.registrarEvento(gid, "entrega",
        `Entrega registrada desde la OS ${ordenId}. El tramo del aumento arranca hoy: ${meses} meses de vigencia propia en el contrato ${a.contrato_id || a.contrato_doc_id}.${sinFirma ? " El anexo aún no está firmado: las líneas entran al contrato cuando se firme, con el tramo contado desde esta entrega." : ""}`);
      // Aviso de facturación (2026-09-02): el aumento se factura desde
      // la ENTREGA — este es el momento efectivo, no la firma.
      await G.avisoFacturacion({
        subject: `FACTURACIÓN: tramo de aumento ENTREGADO — ${g.cliente_nombre || "Cliente"} (${a.contrato_id || ""})`,
        titulo: "Aumento entregado — el tramo se factura desde hoy",
        cuerpo: `<p style="margin:0 0 12px;font:14px/1.5 Arial,sans-serif;">
            La OS <b>${G.escapeHtml(ordenId)}</b> entregó los equipos del anexo
            <b>${G.escapeHtml(gid)}</b> al contrato <b>${G.escapeHtml(a.contrato_id || "")}</b> de
            <b>${G.escapeHtml(g.cliente_nombre || "—")}</b>. El tramo (${meses} meses) arrancó hoy.</p>
          ${sinFirma ? `<p style="margin:0 0 12px;font:14px/1.5 Arial,sans-serif;color:#92400e;">
            <b>Anexo sin firmar:</b> los equipos se entregaron con la firma del anexo pendiente. Las líneas
            entran al contrato cuando el cliente firme; el tramo corre desde esta entrega.</p>` : ""}
          ${G.detalleAumentoHtml(a)}
          ${(a.seriales_asignados || []).length ? `<p style="margin:8px 0 0;font:14px Arial,sans-serif;">Seriales entregados:
            ${a.seriales_asignados.map(s => `<code>${G.escapeHtml(s.serial || "")}</code>`).join(", ")}</p>` : ""}`,
        cliente_id: g.cliente_id, cliente_nombre: g.cliente_nombre || "",
        responsable_uid: g.responsable_uid || null, responsable_email: g.responsable_email || null,
        ctaUrl: G.urlGestion(g, gid), ctaLabel: "Ver el expediente",
        meta: { gestion_id: gid, paso: "facturacion_aumento_entrega", orden: ordenId, ...(sinFirma ? { anexo_sin_firma: true } : {}) },
        aviso: {
          tipo: "aumento_entregado", origen_col: "gestiones", origen_id: gid, gestion_id: gid, orden_id: ordenId,
          contrato_id: a.contrato_id || null, contrato_doc_id: a.contrato_doc_id || null,
          fecha_efectiva: new Date(),
          contexto: { duracion_meses: meses, orden: ordenId, origen_texto: `Aumento entregado con la OS ${ordenId}` },
          resumen: { equipos: require("./facturacionAvisos").equiposTexto(a.lineas),
            equipos_n: (a.lineas || []).reduce((s, l) => s + Number(l.cantidad || 0), 0),
            mensual: a.totales?.total_mensual ?? null, delta_mensual: a.totales?.total_mensual ?? null,
            unico: a.totales?.cargos_uni ?? null,
            seriales: (a.seriales_asignados || []).map(s => s.serial).filter(Boolean) },
          detalle: { lineas: a.lineas || [], cargos: a.cargos || [], ajustes_precio: a.ajustes_precio || [] },
        },
      });
    } catch (e) {
      logger.warn("[onOrdenWriteGestion] vigencia del tramo no estampada", { gid, error: e.message });
    }
  } else if (AP.esAdendaPapel(a) && meses > 0) {
    // ADENDA A CONTRATO EN PAPEL (2026-09-07, caso Falcon Servicios):
    // no hay contrato interno donde estampar el tramo — se estampa EN
    // CADA UNIDAD entregada (pool.vigencia{}, el mismo campo que dejó
    // asigna-custodia-por-ordenes) para que el semáforo por equipo
    // corra. Las unidades quedan en custodia y la cuenta sigue
    // pendiente de regularizar: eso lo pide el Centro solo.
    const inicio = new Date();
    const vig = AP.vigenciaAdenda({ inicio, meses, gid, contratoRef: a.contrato_id || "", ordenId });
    let estampadas = 0;
    for (const s of (a.seriales_asignados || [])) {
      const serial = String(s.serial || "").trim();
      if (!serial) continue;
      try {
        const r = await pool.resolver(serial, s.modelo_id || null, s.modelo || "");
        if (!r?.ref || !r.data) {
          logger.warn("[onOrdenWriteGestion] adenda papel: serial sin ficha en el pool", { gid, serial });
          continue;
        }
        await r.ref.update({
          fecha_entrega: inicio.toISOString(),
          vigencia: {
            ...vig,
            fecha_inicio: admin.firestore.Timestamp.fromDate(vig.fecha_inicio),
            fecha_vencimiento: admin.firestore.Timestamp.fromDate(vig.fecha_vencimiento),
          },
          updated_at: admin.firestore.FieldValue.serverTimestamp(),
        });
        estampadas++;
      } catch (e) {
        logger.warn("[onOrdenWriteGestion] adenda papel: vigencia no estampada en la unidad", { gid, serial, message: e.message });
      }
    }
    await G.registrarEvento(gid, "entrega",
      `Entrega registrada desde la OS ${ordenId}. Adenda al contrato EN PAPEL ${a.contrato_id || "—"}: el tramo de ${meses} meses arranca hoy y quedó estampado en ${estampadas} equipo(s) del pool. Los equipos quedan en custodia sin contrato interno — la cuenta sigue pendiente de regularizar.`);
    logger.info("[onOrdenWriteGestion] adenda papel entregada", { gid, ordenId, estampadas, contrato_papel: a.contrato_id || "" });
    // Aviso de facturación: igual que el aumento normal (se factura
    // desde la entrega), dejando claro que el contrato es de papel.
    try {
      await G.avisoFacturacion({
        subject: `FACTURACIÓN: adenda a contrato en papel ENTREGADA — ${g.cliente_nombre || "Cliente"} (${a.contrato_id || ""})`,
        titulo: "Adenda entregada — el tramo se factura desde hoy",
        cuerpo: `<p style="margin:0 0 12px;font:14px/1.5 Arial,sans-serif;">
            La OS <b>${G.escapeHtml(ordenId)}</b> entregó los equipos de la adenda
            <b>${G.escapeHtml(gid)}</b> al contrato <b>${G.escapeHtml(a.contrato_id || "")}</b> de
            <b>${G.escapeHtml(g.cliente_nombre || "—")}</b>. El tramo (${meses} meses) arrancó hoy.</p>
          <p style="margin:0 0 12px;font:14px/1.5 Arial,sans-serif;color:#92400e;">
            <b>Contrato en papel:</b> el contrato marco no está en el sistema — los equipos quedan en
            custodia con su vigencia propia y la cuenta sigue <b>pendiente de regularizar</b>.</p>
          ${G.detalleAumentoHtml(a)}
          ${(a.seriales_asignados || []).length ? `<p style="margin:8px 0 0;font:14px Arial,sans-serif;">Seriales entregados:
            ${a.seriales_asignados.map(s => `<code>${G.escapeHtml(s.serial || "")}</code>`).join(", ")}</p>` : ""}`,
        cliente_id: g.cliente_id, cliente_nombre: g.cliente_nombre || "",
        responsable_uid: g.responsable_uid || null, responsable_email: g.responsable_email || null,
        ctaUrl: G.urlGestion(g, gid), ctaLabel: "Ver el expediente",
        meta: { gestion_id: gid, paso: "facturacion_aumento_entrega", orden: ordenId, contrato_papel: true },
        aviso: {
          tipo: "aumento_entregado", origen_col: "gestiones", origen_id: gid, gestion_id: gid, orden_id: ordenId,
          contrato_id: a.contrato_id || null, contrato_doc_id: null,
          fecha_efectiva: inicio,
          contexto: { duracion_meses: meses, orden: ordenId, contrato_papel: true,
            origen_texto: `Adenda a contrato en papel ${a.contrato_id || ""} entregada con la OS ${ordenId} — cuenta pendiente de regularizar` },
          resumen: { equipos: require("./facturacionAvisos").equiposTexto(a.lineas),
            equipos_n: (a.lineas || []).reduce((s, l) => s + Number(l.cantidad || 0), 0),
            mensual: a.totales?.total_mensual ?? null, delta_mensual: a.totales?.total_mensual ?? null,
            unico: a.totales?.cargos_uni ?? null,
            seriales: (a.seriales_asignados || []).map(s => s.serial).filter(Boolean) },
          detalle: { lineas: a.lineas || [], cargos: a.cargos || [], ajustes_precio: a.ajustes_precio || [] },
        },
      });
    } catch (e) {
      logger.warn("[onOrdenWriteGestion] adenda papel: aviso de facturación falló", { gid, message: e.message });
    }
  } else {
    await G.registrarEvento(gid, "entrega", `Entrega registrada desde la OS ${ordenId}.`);
  }
  await asentarVendidos(gid, g);
}

// Los radios del aumento que se VENDIERON aparte siguen `vendido` mientras
// viajan con su orden de venta (la venta es un hecho de propiedad, no de
// ubicación). Con la entrega del aumento ya están con el cliente y son parte
// de su contrato: pasan a en_cliente, igual que los radios de un PROP. La
// factura de la venta (venta.*) no se toca. Solo los que no están en una
// orden viva (orden_actual_id) — esos los mueve su orden.
async function asentarVendidos(gid, g) {
  for (const s of (g.aumento?.seriales_asignados || [])) {
    const serial = String(s.serial || "").trim();
    if (!serial) continue;
    try {
      await pool.transicionar(serial, s.modelo_id || null, s.modelo || "", {
        aEstado: pool.ESTADOS.EN_CLIENTE,
        soloDesde: [pool.ESTADOS.VENDIDO],
        condicion: (d) => d.asignacion?.gestion_doc_id === gid && !d.orden_actual_id,
        tipo: "entrega_aumento",
        refMov: { tipo: "gestion", id: gid, label: gid },
        notas: `Radio vendido aparte, entregado como parte del aumento ${gid}: queda con el cliente en su contrato (la factura de la venta no cambia)`,
      });
    } catch (e) {
      logger.warn("[entregaAumento] radio vendido no asentado", { gid, serial, error: e.message });
    }
  }
}

// ── Aumento cuyos radios ya se vendieron ──────────────────────────────────
// Cuando TODOS los seriales del aumento son radios vendidos al mismo cliente,
// el aumento no crea OS propia: los radios se programan y entregan con su(s)
// orden(es) de venta (aumento.via_venta.ordenes). La entrega del aumento —el
// tramo y el aviso de facturación— se registra cuando se cumplen las DOS
// cosas que exige siempre: el anexo firmado (cierre.firma) y los radios
// entregados (todas las órdenes de venta ENTREGADO AL CLIENTE). Lo llaman
// onGestionWrite (llega la firma) y onOrdenWriteGestion (se entrega la venta),
// en el orden que pase. Idempotente: la entrega se RECLAMA en transacción
// antes del efecto (ver "eco de triggers").
async function cerrarAumentoViaVenta(gid) {
  const gRef = db.collection("gestiones").doc(gid);
  const g0 = (await gRef.get()).data();
  const vv = g0?.aumento?.via_venta;
  if (!g0 || g0.tipo !== "aumento" || !vv || g0.cierre?.entrega === true
      || ["anulada", "cerrada"].includes(g0.estado) || g0.cierre?.firma !== true) return false;
  const ids = (vv.ordenes || []).filter(Boolean);
  const snaps = await Promise.all(ids.map(id => db.collection("ordenes_de_servicio").doc(id).get()));
  const pendientes = snaps.filter(o => !o.exists || o.data().eliminado
    || norm(o.data().estado_reparacion) !== ENTREGADO).map(o => o.id);
  if (pendientes.length) return false;
  const g = await db.runTransaction(async (tx) => {
    const s = await tx.get(gRef);
    const d = s.exists ? s.data() : null;
    if (!d || d.cierre?.entrega === true || d.ordenes?.entrega_reclamada_por) return null;
    tx.set(gRef, { ordenes: { entrega_reclamada_por: "via_venta" } }, { merge: true });
    return d;
  });
  if (!g) return false;
  const etiqueta = ids.length ? ids.join(", ") : "la venta";
  await efectosEntregaAumento(gid, g, etiqueta);
  await gRef.set({
    estado: "en_proceso",
    cierre: { ...(g.cierre || {}), asignacion: true, programacion: true, entrega: true },
  }, { merge: true });
  await G.registrarEvento(gid, "entrega", ids.length
    ? `Los radios del aumento ya eran del cliente (vendidos aparte) y salieron con la orden de venta ${etiqueta}, ya entregada. Con el anexo firmado, la entrega del aumento queda registrada sin OS propia.`
    : "Los radios del aumento ya eran del cliente (vendidos aparte, sin orden de programación en el sistema). Con el anexo firmado, la entrega del aumento queda registrada sin OS propia.");
  logger.info("[entregaAumento] aumento cerrado por la venta", { gid, ordenes: ids });
  return true;
}

module.exports = { efectosEntregaAumento, asentarVendidos, cerrarAumentoViaVenta };

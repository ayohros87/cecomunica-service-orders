/**
 * Elimina (borrado lógico) la orden de programación 2026122201 y anula el
 * pedido de venta que la creó. Uso único, 2026-12-23.
 *
 * Qué pasó: la factura 11655 (reposición de un radio perdido) tuvo dos
 * pedidos de venta. Al primero bodega le asignó el serial 22610A4044 y se
 * generó la orden 2026122201; ese radio tenía cubrepolvos dañados, así que
 * bodega corrigió la venta (el radio volvió a en_bodega) y asignó 25512A1702
 * desde el otro pedido, que generó la orden 2026122204. La 2026122201 quedó
 * viva con el serial que ya no se vende.
 *
 * Qué hace:
 *   - Orden 2026122201: eliminado=true con motivo y os_logs ELIMINAR, igual
 *     que OrdenesService.deleteOrder. El trigger del pool no mueve nada: la
 *     ficha 22610A4044 está en_bodega y no apunta a esta orden.
 *   - Pedido M7cClftisKZbJqx8Jt8l: estado=anulada con motivo, igual que
 *     PedidosVentaService.anular (desde 'asignada', que la app no permite).
 *
 * Guardas: la orden sigue POR ASIGNAR, sin eliminar y solo con 22610A4044;
 * la ficha de ese serial está en_bodega sin orden; la orden buena 2026122204
 * existe, viva, con 25512A1702.
 *
 *   node scripts/elimina-orden-duplicada-venta-2026122201.js          (prueba)
 *   node scripts/elimina-orden-duplicada-venta-2026122201.js --write
 */
const admin = require("firebase-admin");
admin.initializeApp({ projectId: "cecomunica-service-orders" });
const db = admin.firestore();
const WRITE = process.argv.includes("--write");

const ORDEN_MALA = "2026122201";
const ORDEN_BUENA = "2026122204";
const PEDIDO_MALO = "M7cClftisKZbJqx8Jt8l";
const SERIAL_MALO = "22610A4044";
const SERIAL_BUENO = "25512A1702";
const MOTIVO = `Duplicada: la venta de la factura 11655 se corrigió y el radio ${SERIAL_MALO} ` +
  `(cubrepolvos dañados) se sustituyó por ${SERIAL_BUENO}, que va en la orden ${ORDEN_BUENA}. ` +
  "Pedido de Brenda (correo del 2026-12-22).";
const POR = "alberto.yohros@cecomunica.com";

function falla(msg) { console.error("ALTO:", msg); process.exit(1); }

(async () => {
  const refMala = db.collection("ordenes_de_servicio").doc(ORDEN_MALA);
  const refBuena = db.collection("ordenes_de_servicio").doc(ORDEN_BUENA);
  const refPedido = db.collection("pedidos_venta").doc(PEDIDO_MALO);
  const refFicha = db.collection("equipos_pool").doc(SERIAL_MALO);
  const [mala, buena, pedido, ficha] = await Promise.all([refMala.get(), refBuena.get(), refPedido.get(), refFicha.get()]);

  if (!mala.exists) falla(`no existe la orden ${ORDEN_MALA}`);
  const om = mala.data();
  if (om.eliminado === true) falla(`la orden ${ORDEN_MALA} ya está eliminada`);
  if (om.estado_reparacion !== "POR ASIGNAR") falla(`la orden ${ORDEN_MALA} está en ${om.estado_reparacion}`);
  const seriales = (om.equipos || []).filter(e => e && !e.eliminado).map(e => e.numero_de_serie || e.serial);
  if (seriales.length !== 1 || seriales[0] !== SERIAL_MALO) falla(`la orden ${ORDEN_MALA} trae ${seriales.join(", ")}`);

  if (!buena.exists) falla(`no existe la orden ${ORDEN_BUENA}`);
  const ob = buena.data();
  const sb = (ob.equipos || []).filter(e => e && !e.eliminado).map(e => e.numero_de_serie || e.serial);
  if (ob.eliminado === true || !sb.includes(SERIAL_BUENO)) falla(`la orden ${ORDEN_BUENA} no está viva con ${SERIAL_BUENO}`);

  if (!ficha.exists) falla(`no existe la ficha ${SERIAL_MALO}`);
  const f = ficha.data();
  if (f.estado !== "en_bodega" || f.orden_actual_id) falla(`la ficha ${SERIAL_MALO} está ${f.estado}, orden ${f.orden_actual_id}`);

  if (!pedido.exists) falla(`no existe el pedido ${PEDIDO_MALO}`);
  const p = pedido.data();
  if (p.orden_programacion_id !== ORDEN_MALA) falla(`el pedido apunta a ${p.orden_programacion_id}`);
  if (p.estado === "anulada") falla("el pedido ya está anulado");

  console.log(`Orden ${ORDEN_MALA}: ${om.cliente_nombre}, ${om.estado_reparacion}, serial ${SERIAL_MALO} → se elimina`);
  console.log(`Pedido ${PEDIDO_MALO}: factura ${p.factura}, ${p.estado} → anulada`);
  console.log(`Ficha ${SERIAL_MALO}: ${f.estado}, sin orden (no se toca)`);
  console.log(`Orden ${ORDEN_BUENA}: viva con ${SERIAL_BUENO} (no se toca)`);
  console.log("Motivo:", MOTIVO);
  if (!WRITE) { console.log("\nPrueba: no se escribió nada. Repetir con --write."); process.exit(0); }

  const now = admin.firestore.Timestamp.now();
  await refMala.update({
    eliminado: true,
    fecha_eliminacion: admin.firestore.FieldValue.serverTimestamp(),
    eliminado_motivo: MOTIVO,
    eliminado_por_uid: "",
    eliminado_por_email: POR,
    os_logs: admin.firestore.FieldValue.arrayUnion({ action: "ELIMINAR", by: `script:${POR}`, motivo: MOTIVO, at: now }),
  });
  await refPedido.update({
    estado: "anulada",
    anulado_motivo: MOTIVO,
    anulado_por_uid: null,
    anulado_por_email: POR,
    anulado_at: admin.firestore.FieldValue.serverTimestamp(),
  });
  console.log("\nEscrito.");

  await new Promise(r => setTimeout(r, 8000));
  const [m2, p2, f2] = await Promise.all([refMala.get(), refPedido.get(), refFicha.get()]);
  console.log(`Verificación: orden eliminado=${m2.data().eliminado}; pedido ${p2.data().estado}; ficha ${f2.data().estado}, orden ${f2.data().orden_actual_id}`);
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });

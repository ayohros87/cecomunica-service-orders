/**
 * shevet-temp-a-serv-2026-12-03.js — SHEVET AHIM BETHEL: el temporal que pasa
 * a contrato fijo quedó con OTRO radio.
 *
 * QUÉ PASÓ
 *   09-sep  TEMP20260909-01 (1 PNC360S-R, 30 días). El cliente se lleva el
 *           radio 24708A1190 el 14-sep con la orden 2026091403 y una nota
 *           firmada en papel; el contrato nunca se firmó y se durmió.
 *   01-dic  El cliente se queda con ese radio: Elvia crea SERV20261201-01.
 *           Un contrato dormido no contaba como "vivo", así que el asistente
 *           no preguntó si el nuevo sustituía al temporal (arreglado en
 *           f3dd03c9) y bodega le asignó otro serial, 22N22A0229.
 *   03-dic  Sale el enlace de firma del SERV con el Anexo A nombrando
 *           22N22A0229 — un radio que el cliente no tiene.
 *
 * QUÉ HACE (pedido por Alberto, 2026-12-03, SOLO con la entrega ya registrada)
 *   1. Retira el enlace de firma abierto del SERV (lo mismo que "Retirar el
 *      enlace" del Centro: solicitud → cancelado).
 *   2. Reabre los seriales del SERV y le quita 22N22A0229. onSerialWrite lo
 *      devuelve a bodega (nunca salió).
 *   3. Anula el TEMP por SUSTITUCIÓN hacia el SERV, con el mismo payload que
 *      ContratoAnulacion.buildUpdate. onContratoAnuladoNotify traspasa
 *      24708A1190 al SERV con la entrega heredada, reapunta la PoC y avisa.
 *   4. Verifica el resultado.
 *
 * Candados: no corre si la orden 2026091403 no está ENTREGADA, si el SERV ya
 * se firmó (o su solicitud dejó de estar pendiente), ni si algo no está como
 * se diagnosticó. Cada paso se salta solo si ya está hecho (re-ejecutable).
 *
 * USAGE (desde functions/):
 *   node scripts/shevet-temp-a-serv-2026-12-03.js           # dry-run
 *   node scripts/shevet-temp-a-serv-2026-12-03.js --apply
 */
const admin = require("firebase-admin");
admin.initializeApp({ projectId: "cecomunica-service-orders" });
const db = admin.firestore();
const APPLY = process.argv.includes("--apply");
const POR = "script:shevet-temp-a-serv-2026-12-03";
const FV = admin.firestore.FieldValue;

const CLIENTE = "zT8uSSg66ruSt2IfOUUt";
const TEMP_DOC = "X5kTzEPI09DHW27O5N9q", TEMP_ID = "TEMP20260909-01";
const SERV_DOC = "XLNEtknlmoeenkll8ybs", SERV_ID = "SERV20261201-01";
const ORDEN = "2026091403";
const SERIAL_CLIENTE = "24708A1190";   // el que tiene el cliente (queda en el SERV)
const SERIAL_BODEGA = "22N22A0229";    // el que se asignó por error (vuelve a bodega)
const SOLICITUD = "YZJcD6TXl4kpJoTwbMOt";
const ADMIN_UID = "aYV7NGmUHBY3lJv3uaBZD1LqFGs2"; // quien aprobó el SERV y pidió la corrección
const MOTIVO = `Temporal que pasa a contrato fijo: lo sustituye ${SERV_ID} (el cliente conserva el radio ${SERIAL_CLIENTE})`;

const key = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const temp = db.collection("contratos").doc(TEMP_DOC);
const serv = db.collection("contratos").doc(SERV_DOC);
const sol = db.collection("firma_solicitudes").doc(SOLICITUD);
const ficha = (s) => db.collection("equipos_pool").doc(key(s));

async function leer() {
  const [t, s, o, f, pc, pb, st, ss, oserv, ubod, poc] = await Promise.all([
    temp.get(), serv.get(), db.collection("ordenes_de_servicio").doc(ORDEN).get(), sol.get(),
    ficha(SERIAL_CLIENTE).get(), ficha(SERIAL_BODEGA).get(),
    temp.collection("seriales").get(), serv.collection("seriales").get(),
    db.collection("ordenes_de_servicio").where("contrato.contrato_doc_id", "==", SERV_DOC).get(),
    db.collection("usuarios").doc(ADMIN_UID).get(),
    db.collection("poc_devices").where("serial", "in", [SERIAL_CLIENTE, SERIAL_BODEGA]).get(),
  ]);
  return {
    t: t.data() || {}, s: s.data() || {}, o: o.data() || {}, f: f.exists ? f.data() : null,
    pc: pc.exists ? pc.data() : null, pb: pb.exists ? pb.data() : null,
    st: st.docs.map((d) => ({ id: d.id, ...d.data() })), ss: ss.docs.map((d) => ({ id: d.id, ...d.data() })),
    oserv: oserv.docs.map((d) => ({ id: d.id, ...d.data() })),
    admin: ubod.exists ? ubod.data() : null,
    poc: poc.docs.map((d) => ({ id: d.id, ...d.data() })),
  };
}

function pintar(x) {
  const sers = (l) => l.map((r) => r.serial).join(", ") || "(ninguno)";
  console.log(`  orden ${ORDEN}: ${x.o.estado_reparacion} · contrato ${x.o.contrato?.contrato_id || "-"}`);
  console.log(`  ${TEMP_ID}: ${x.t.estado} · firmado=${x.t.firmado === true} · entrega_confirmada=${x.t.entrega_confirmada === true}`
    + ` · entrega_sin_firma=${x.t.entrega_sin_firma ? "sí" : "no"} · seriales: ${sers(x.st)}`);
  console.log(`  ${SERV_ID}: ${x.s.estado} · firmado=${x.s.firmado === true} · seriales_estado=${x.s.seriales_estado || "-"}`
    + ` · entrega_confirmada=${x.s.entrega_confirmada === true} · entrega_sin_firma=${x.s.entrega_sin_firma ? "sí" : "no"}`
    + ` · firma_solicitud=${x.s.firma_solicitud_estado || "-"} · seriales: ${sers(x.ss)}`);
  console.log(`  solicitud de firma: ${x.f ? x.f.estado : "(no existe)"}`);
  const p = (n, d) => console.log(`  pool ${n}: ${d ? `${d.estado} · ${d.asignacion?.contrato_id || "(sin contrato)"} · orden ${d.orden_actual_id || "-"}` : "(sin ficha)"}`);
  p(SERIAL_CLIENTE, x.pc); p(SERIAL_BODEGA, x.pb);
  x.poc.filter((d) => [key(SERIAL_CLIENTE), key(SERIAL_BODEGA)].includes(key(d.serial)))
    .forEach((d) => console.log(`  PoC ${d.serial}: contrato ${d.contrato_id || "-"} · activo=${d.activo !== false} · deleted=${d.deleted === true}`));
  console.log(`  órdenes del ${SERV_ID}: ${x.oserv.map((o) => `${o.id} (${o.estado_reparacion})`).join(", ") || "ninguna"}`);
}

(async () => {
  console.log(`Modo: ${APPLY ? "APPLY" : "dry-run"}\n\nANTES`);
  let x = await leer();
  pintar(x);

  const yaAnulado = x.t.estado === "anulado" && x.t.sustituido_por_id === SERV_DOC;
  const servSers = x.ss.map((r) => key(r.serial));
  const servConErroneo = servSers.includes(key(SERIAL_BODEGA));
  const servConBueno = servSers.includes(key(SERIAL_CLIENTE));

  // ── Premisas ────────────────────────────────────────────────────────────
  const chequeos = [
    [x.o.estado_reparacion === "ENTREGADO AL CLIENTE", `la orden ${ORDEN} está ENTREGADA (condición de Alberto)`],
    [x.o.contrato?.contrato_doc_id === TEMP_DOC || yaAnulado, `la orden ${ORDEN} cuelga del ${TEMP_ID}`],
    [x.t.cliente_id === CLIENTE && x.s.cliente_id === CLIENTE, "los dos contratos son de SHEVET"],
    [yaAnulado || x.t.estado === "aprobado", `${TEMP_ID} sigue aprobado (o ya quedó sustituido por este script)`],
    [yaAnulado || x.t.entrega_confirmada === true, `${TEMP_ID} ya recibió la entrega (entrega_confirmada)`],
    [yaAnulado || (x.st.length === 1 && key(x.st[0].serial) === key(SERIAL_CLIENTE)), `${TEMP_ID} tiene solo ${SERIAL_CLIENTE}`],
    [x.s.estado === "aprobado" && x.s.deleted !== true, `${SERV_ID} está aprobado`],
    [x.s.firmado !== true && !x.s.firmado_url && x.s.firmado_pendiente_validacion !== true, `${SERV_ID} NO está firmado`],
    [!x.f || ["pendiente", "cancelado"].includes(x.f.estado), "la solicitud de firma está pendiente o ya retirada (nadie firmó)"],
    [!x.s.firma_solicitud_id || x.s.firma_solicitud_id === SOLICITUD, `el ${SERV_ID} no tiene OTRA solicitud de firma`],
    [x.ss.length <= 1 && x.ss.every((r) => [key(SERIAL_BODEGA), key(SERIAL_CLIENTE)].includes(key(r.serial))),
      `${SERV_ID} no tiene seriales ajenos a este caso`],
    [!!x.pc && (yaAnulado ? true : (x.pc.estado === "en_cliente" && x.pc.asignacion?.contrato_doc_id === TEMP_DOC)),
      `${SERIAL_CLIENTE} está en_cliente bajo el ${TEMP_ID}`],
    [!!x.pb && (!servConErroneo || (x.pb.estado === "asignado_contrato" && x.pb.asignacion?.contrato_doc_id === SERV_DOC && !x.pb.orden_actual_id)),
      `${SERIAL_BODEGA} está apartado en bodega para el ${SERV_ID}, sin orden`],
    [x.oserv.length === 0, `el ${SERV_ID} no tiene órdenes de servicio`],
    [!x.poc.some((d) => key(d.serial) === key(SERIAL_BODEGA) && d.deleted !== true && d.activo !== false),
      `${SERIAL_BODEGA} no está activo en la Base PoC`],
    [!!x.admin && ["administrador", "admin"].includes(String(x.admin.rol || "").toLowerCase()), "quien firma la anulación es administrador"],
  ];
  console.log("\nPREMISAS");
  let ok = true;
  for (const [pasa, desc] of chequeos) { console.log(`  ${pasa ? "✓" : "✗"} ${desc}`); if (!pasa) ok = false; }
  if (!ok) { console.error("\nPremisas rotas. Nada escrito."); process.exit(2); }

  const pasos = [];
  if (x.f && x.f.estado === "pendiente") pasos.push("1. retirar el enlace de firma del SERV (solicitud → cancelado)");
  if (servConErroneo) pasos.push(`2. reabrir los seriales del SERV y quitar ${SERIAL_BODEGA} (vuelve a bodega)`);
  if (!yaAnulado) pasos.push(`3. anular ${TEMP_ID} por sustitución → ${SERV_ID} (el trigger traspasa ${SERIAL_CLIENTE})`);
  console.log("\nSE HARÍA");
  pasos.forEach((p) => console.log("  " + p));
  if (!pasos.length) console.log("  nada: ya está corregido");
  if (!APPLY) { console.log("\ndry-run: nada escrito."); process.exit(0); }

  // ── 1. Enlace de firma ──────────────────────────────────────────────────
  if (x.f && x.f.estado === "pendiente") {
    await sol.update({ estado: "cancelado", cancelado_por: POR, cancelado_at: FV.serverTimestamp(),
      cancelado_motivo: `El Anexo A nombraba ${SERIAL_BODEGA}; el radio del cliente es ${SERIAL_CLIENTE}` });
    await serv.update({ firma_solicitud_estado: "cancelado" });
    console.log("\n1. enlace de firma retirado");
  }

  // ── 2. Quitar el serial equivocado del SERV ─────────────────────────────
  if (servConErroneo) {
    // Reabrir: sin esto traspasarASustituto se niega ("seriales confirmados").
    // Y sin `seriales_pdf_enviado_at` el correo a activaciones vuelve a salir
    // al completarse, ahora con el serial correcto.
    await serv.collection("seriales_estado").doc("current").set(
      { estado: "pendiente", omisiones: [], por: POR, at: FV.serverTimestamp() }, { merge: true });
    await serv.set({
      seriales_estado: "pendiente",
      seriales_pdf_enviado_at: FV.delete(),
      seriales_reabierto_at: FV.serverTimestamp(), seriales_reabierto_por: POR,
      seriales_reabierto_motivo: `Se asignó ${SERIAL_BODEGA}; el radio del cliente es ${SERIAL_CLIENTE} (viene del ${TEMP_ID})`,
    }, { merge: true });
    for (const r of x.ss.filter((r) => key(r.serial) === key(SERIAL_BODEGA))) await serv.collection("seriales").doc(r.id).delete();
    process.stdout.write(`2. ${SERIAL_BODEGA} quitado del SERV; esperando a que vuelva a bodega`);
    let libre = false;
    for (let i = 0; i < 40 && !libre; i++) {
      await dormir(3000); process.stdout.write(".");
      const d = (await ficha(SERIAL_BODEGA).get()).data() || {};
      libre = d.estado === "en_bodega" && !d.asignacion?.contrato_doc_id;
    }
    console.log(libre ? " ok" : " NO VOLVIÓ");
    if (!libre) { console.error("El pool no soltó el serial. Me detengo antes de anular: revisar onSerialWrite."); process.exit(3); }
  }

  // ── 3. Anular el temporal por sustitución ───────────────────────────────
  if (!yaAnulado) {
    const quedan = (await serv.collection("seriales").get()).size;
    const sAhora = (await serv.get()).data() || {};
    if (quedan !== 0 || sAhora.seriales_estado === "asignados") {
      console.error(`El SERV no quedó listo para recibir (seriales=${quedan}, estado=${sAhora.seriales_estado}). Me detengo.`);
      process.exit(3);
    }
    await temp.update({
      estado: "anulado", anulado: true, anulado_motivo: MOTIVO,
      anulado_fecha: admin.firestore.Timestamp.now(), anulado_por_uid: ADMIN_UID,
      anulado_ref: TEMP_ID, anulacion_tipo: "sustitucion", fecha_modificacion: new Date(),
      sustituido_por_id: SERV_DOC, sustituido_por_contrato_id: SERV_ID,
      anulado_via: POR,
    });
    process.stdout.write(`3. ${TEMP_ID} anulado por sustitución; esperando el traspaso`);
    let listo = false;
    for (let i = 0; i < 60 && !listo; i++) {
      await dormir(3000); process.stdout.write(".");
      const t = (await temp.get()).data() || {};
      listo = typeof t.sustitucion_traspasados === "number" || t.sustitucion_vinculo_pendiente === true;
    }
    console.log(listo ? " ok" : " SIN RESPUESTA del trigger");
    await dormir(8000); // onSerialWrite + la señal de seriales terminan después del traspaso
  }

  // ── 4. Verificación ─────────────────────────────────────────────────────
  x = await leer();
  console.log("\nDESPUÉS");
  pintar(x);
  const pocOk = x.poc.filter((d) => key(d.serial) === key(SERIAL_CLIENTE) && d.deleted !== true)
    .every((d) => d.contrato_doc_id === SERV_DOC);
  const fin = [
    [x.t.estado === "anulado" && x.t.sustituido_por_id === SERV_DOC, `${TEMP_ID} anulado, sustituido por ${SERV_ID}`],
    [x.t.sustitucion_vinculo_pendiente !== true, "el traspaso no dejó nada pendiente"],
    [x.ss.length === 1 && key(x.ss[0].serial) === key(SERIAL_CLIENTE), `${SERV_ID} tiene solo ${SERIAL_CLIENTE}`],
    [x.s.seriales_estado === "asignados", `${SERV_ID} con seriales confirmados`],
    [x.s.entrega_confirmada === true, `${SERV_ID} heredó la entrega`],
    [!!x.s.entrega_sin_firma, `${SERV_ID} quedó marcado "entregado con la firma pendiente"`],
    [x.pc?.estado === "en_cliente" && x.pc?.asignacion?.contrato_doc_id === SERV_DOC, `${SERIAL_CLIENTE} en_cliente bajo el ${SERV_ID}`],
    [x.pb?.estado === "en_bodega" && !x.pb?.asignacion?.contrato_doc_id, `${SERIAL_BODEGA} en bodega, libre`],
    [pocOk, `la Base PoC apunta ${SERIAL_CLIENTE} al ${SERV_ID}`],
    [x.s.firma_solicitud_estado === "cancelado", "el enlace viejo quedó retirado (falta enviar el nuevo)"],
  ];
  console.log("\nRESULTADO");
  let bien = true;
  for (const [pasa, desc] of fin) { console.log(`  ${pasa ? "✓" : "✗"} ${desc}`); if (!pasa) bien = false; }
  if (x.t.sustitucion_vinculo_pendiente === true) console.log(`  motivo del pendiente: ${x.t.sustitucion_vinculo_motivo}`);
  process.exit(bien ? 0 : 4);
})().catch((e) => { console.error(e); process.exit(1); });

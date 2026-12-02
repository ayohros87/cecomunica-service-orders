// Descartes que no llegaron a bodega (Solangel 2026-11-26, orden 2026111105).
// El código quedó arreglado en eb30bc8f; esto regulariza los cuatro radios que
// se colaron antes del arreglo:
//
//   · B6711370  (MAS VIDA, ENTRADA 2026091102)       liberado sin saber del descarte
//   · 26814A0951 (Medicina Legal, orden 2026100606)  liberado sin saber del descarte
//   · 25220A0507 (SEGURIDAD PERMANENTE, 2026101509)  el cierre de la ENTRADA 2026102306 lo aterrizó
//       → los tres: en_bodega → devuelto_revision (cuarentena, para su baja),
//         solo si siguen en bodega sin asignar.
//   · 24220A2188 (PANDEPORTES, orden 2026111105): el QC lo marcó "se devuelve
//     sin reparar" pero el radio es de Cecomunica → destino 'cecomunica' en la
//     orden y en el registro de descartados, y en_taller → devuelto_revision.
//
//   cd functions
//   NODE_PATH=./node_modules node ../scripts/fix-descartes-solangel-2026-12-02.js            (solo mira)
//   NODE_PATH=./node_modules node ../scripts/fix-descartes-solangel-2026-12-02.js --aplicar  (escribe)
const admin = require("firebase-admin");
admin.initializeApp({ projectId: "cecomunica-service-orders" });
const pool = require("../functions/src/domain/equiposPool");
const { db } = require("../functions/src/lib/admin");

const APLICAR = process.argv.includes("--aplicar");
const NOTA = "regularizado 2026-12-02: el descarte no había llegado a bodega (correo de Solangel, orden 2026111105)";

const LIBERADOS = [
  { serial: "B6711370", orden: "2026091102" },
  { serial: "26814A0951", orden: "2026100606" },
  { serial: "25220A0507", orden: "2026101509" },
];
const PANDEPORTES = { serial: "24220A2188", orden: "2026111105" };

(async () => {
  for (const { serial, orden } of LIBERADOS) {
    const ficha = (await db.doc(`equipos_pool/${serial}`).get()).data();
    const reg = (await db.doc(`equipos_descartados/${serial}`).get()).data();
    const ok = ficha && ficha.estado === pool.ESTADOS.EN_BODEGA && !ficha.asignacion && reg && reg.revocado !== true;
    console.log(`${serial}: ${ficha?.estado} asignación=${ficha?.asignacion?.contrato_id || "-"} descarte=${reg ? (reg.revocado ? "revocado" : reg.motivo) : "NO"} → ${ok ? "a cuarentena" : "NO SE TOCA"}`);
    if (!ok || !APLICAR) continue;
    const r = await pool.transicionarPorId(serial, {
      aEstado: pool.ESTADOS.DEVUELTO,
      soloDesde: [pool.ESTADOS.EN_BODEGA],
      tipo: "descarte_revision",
      refMov: { tipo: "orden", id: orden, label: orden },
      notas: `Descartado por el taller en la orden ${orden}${reg.motivo ? ` (${reg.motivo})` : ""}: vuelve a cuarentena para su baja — ${NOTA}`.slice(0, 300),
      extra: { orden_actual_id: null },
    });
    console.log(`  → ${r}`);
  }

  // PANDEPORTES
  const { serial, orden } = PANDEPORTES;
  const oRef = db.doc(`ordenes_de_servicio/${orden}`);
  const o = (await oRef.get()).data();
  const ficha = (await db.doc(`equipos_pool/${serial}`).get()).data();
  const clave = Object.keys(o.qc?.por_equipo || {}).find((k) => pool.normSerial(o.qc.por_equipo[k].serial) === serial);
  const pe = clave ? o.qc.por_equipo[clave] : null;
  console.log(`${serial}: orden ${o.estado_reparacion}, QC destino=${pe?.destino}, pool=${ficha?.estado} propiedad=${ficha?.propiedad}`);
  if (!pe || pe.resultado !== "descartado" || ficha?.propiedad !== "cecomunica" || pe.destino === "cecomunica") {
    console.log("  NO SE TOCA"); process.exit(0);
  }
  if (!APLICAR) { console.log("  → destino 'cecomunica' y a cuarentena (falta --aplicar)"); process.exit(0); }

  if (ficha.estado === pool.ESTADOS.EN_TALLER) {
    const r = await pool.transicionarPorId(serial, {
      aEstado: pool.ESTADOS.DEVUELTO,
      soloDesde: [pool.ESTADOS.EN_TALLER],
      tipo: "descarte_qc",
      refMov: { tipo: "orden", id: orden, label: orden },
      notas: `Descartado en control de calidad — se queda en Cecomunica (garantía): ${pe.nota || ""} — ${NOTA}; el QC lo tenía como "se devuelve sin reparar" y el radio es de Cecomunica`.slice(0, 300),
      extra: { orden_actual_id: null },
    });
    console.log(`  pool → ${r}`);
  }
  await oRef.update({ [`qc.por_equipo.${clave}.destino`]: "cecomunica" });
  await db.doc(`equipos_descartados/${serial}`).update({
    destino: "cecomunica",
    historial: admin.firestore.FieldValue.arrayUnion({
      tipo: "correccion_destino", fecha_iso: new Date().toISOString(), orden_id: orden,
      destino: "cecomunica", motivo: NOTA, por_email: "script:fix-descartes-solangel-2026-12-02",
    }),
  });
  console.log("  orden y registro → destino 'cecomunica'");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

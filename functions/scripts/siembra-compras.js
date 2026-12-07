/**
 * siembra-compras.js — Deja Compras listo para usar el primer día:
 *
 *   1) empresa/compras: quién aprueba. La regla es de Zuleika (correo del
 *      2026-12-03): "Solo el Gerente General puede aprobar cualquier monto de
 *      las compras. la gerente administrativa solo aprueba compras hasta el
 *      monto de 500". Las que prepara la propia gerente administrativa las
 *      aprueba ella si están en su tope (menor_aprueba_propias: true;
 *      Alberto, 2026-12-07: "si esta en su tope ella misma la puede enviar").
 *      Se cambia en Compras → Más → Quién aprueba.
 *   2) proveedores: los cinco que nombró, con las condiciones que traen sus
 *      órdenes de muestra (EPCOM, Sepura, Multitek, Hytera). De United Radio
 *      solo se sabe el nombre.
 *
 * No pisa nada: si empresa/compras ya tiene aprobador o el proveedor ya
 * existe (mismo nombre), lo deja como está.
 *
 * USAGE (desde functions/):
 *   node scripts/siembra-compras.js            # muestra lo que haría
 *   node scripts/siembra-compras.js --write    # lo escribe
 */
const admin = require("firebase-admin");
admin.initializeApp({ projectId: "cecomunica-service-orders" });
const db = admin.firestore();
const C = require("../src/domain/compras");

const WRITE = process.argv.includes("--write");
const TS = admin.firestore.FieldValue.serverTimestamp;

const PROVEEDORES = [
  {
    nombre: "EL PASO COMMUNICATION SYSTEMS", tipo: "internacional", moneda: "USD",
    direccion: "8301 NW 27TH ST #1\nMIAMI (DORAL), FL 33122 USA", atencion: "YULEIDYS TORRES", telefono: "(305) 889-1127",
    cuenta: "10403979", pago: "W/T", precios: "FOB MIAMI", flete: "INCLUDED", parciales: true,
    enviar_a: "AMAD LOGISTICS LLC // MULTITEK INTERNACIONAL\n8274 N.W. 14TH Street\nDoral, FL 33126\nContact: Karla Majano\nTEL 305-888-0344 ext 301",
    notas: "EPCOM.",
  },
  {
    nombre: "Sepura Limited", tipo: "internacional", moneda: "EUR",
    direccion: "9000 Cambridge Research Park\nBeach Dr, Waterbeach\nCambridge, Cambridgeshire CB25 9TL\nUnited Kingdom",
    cuenta: "PLC-CU002256", pago: "30 DAY",
  },
  {
    nombre: "MULTITEK INTERNACIONAL, S.A.", tipo: "local", moneda: "USD", itbms_pct: 7,
    direccion: "Calle 50 y Vía Brasil, Edificio Lumimax, Piso No.2\nApartado 0831-00333\nPANAMA",
    atencion: "AZRIEL MARTINEZ", email: "azriel.martinez@multimax.net", telefono: "+507 279-5550 ext. 4403 // +507 279-5555",
    cuenta: "CMIGR001259", notas: "Multimax.",
  },
  {
    nombre: "HYTERA", tipo: "internacional", moneda: "USD", pago: "100% before boarding", precios: "FOB Shenzhen",
    formato_propio: true, notas: "Usa su propio formulario de orden (PO de Hytera): se adjunta a la orden.",
  },
  { nombre: "UNITED RADIO", tipo: "internacional", moneda: "USD" },
];

(async () => {
  // ── 1) Quién aprueba ────────────────────────────────────────────────────
  const admins = (await db.collection("usuarios").where("rol", "==", "administrador").get()).docs
    .map((d) => ({ uid: d.id, ...d.data() })).filter((u) => u.activo !== false);
  const buscar = (re) => admins.filter((u) => re.test(String(u.nombre || "")));
  const gg = buscar(/alberto\s+yohros/i);
  const ga = buscar(/zuleika/i);
  if (gg.length !== 1 || ga.length !== 1) {
    console.error("No pude identificar sin duda a los dos aprobadores:", admins.map((u) => `${u.uid} ${u.nombre}`));
    process.exit(1);
  }
  const ref = db.doc("empresa/compras");
  const actual = (await ref.get()).data() || {};
  const cfg = C.config({ aprobador_uid: gg[0].uid, aprobador_menor_uid: ga[0].uid, tope_menor: 500, menor_aprueba_propias: true });
  if (actual.aprobador_uid) {
    console.log("empresa/compras ya tiene aprobador; no se toca:", JSON.stringify(C.config(actual)));
  } else {
    console.log(`empresa/compras ← cualquier monto: ${gg[0].nombre}; hasta $${cfg.tope_menor}: ${ga[0].nombre}, también las que ella prepara`);
    if (WRITE) await ref.set({ ...cfg, updated_at: TS(), updated_by: "siembra-compras" }, { merge: true });
  }

  // ── 2) Proveedores ──────────────────────────────────────────────────────
  const hay = new Set((await db.collection("proveedores").get()).docs.map((d) => String(d.data().nombre || "").trim().toLowerCase()));
  for (const crudo of PROVEEDORES) {
    const p = C.contenidoProveedor({ activo: true, ...crudo });
    const errores = C.validarProveedor(p);
    if (errores.length) { console.error(`  ${crudo.nombre}: ${errores[0]}`); process.exitCode = 1; continue; }
    if (hay.has(p.nombre.trim().toLowerCase())) { console.log(`  ya existe: ${p.nombre}`); continue; }
    console.log(`  proveedor ← ${p.nombre} (${p.tipo}, ${p.moneda}${p.pago ? ", " + p.pago : ""})`);
    // Los mismos campos que escribe la pantalla (las reglas no admiten otros
    // cuando después alguien lo edite): created_by/updated_by de quien lleva
    // el maestro.
    if (WRITE) await db.collection("proveedores").add({ ...p, created_at: TS(), created_by: ga[0].uid, updated_at: TS(), updated_by: ga[0].uid });
  }
  console.log(WRITE ? "\nEscrito." : "\nDRY-RUN: nada escrito. Pasa --write para escribir.");
})().then(() => process.exit(process.exitCode || 0)).catch((e) => { console.error(e); process.exit(1); });

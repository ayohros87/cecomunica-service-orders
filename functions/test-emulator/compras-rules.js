// Reglas de Compras (2026-12-04): órdenes de compra a proveedores.
//
// Lo que protegen (Zuleika, 2026-12-03): los precios de compra los ven solo
// administración y contabilidad; bodega cuenta lo que llega SIN ver costos
// (lee el espejo compras_recepcion); y nadie mueve una orden desde el
// navegador: cada paso entra por la callable.
//
// Corre con:
//   firebase emulators:exec --only firestore --project demo-compras \
//     "node functions/test-emulator/compras-rules.js"
const fs = require("fs");
const path = require("path");
const { initializeTestEnvironment, assertSucceeds, assertFails } = require("@firebase/rules-unit-testing");
const { doc, setDoc, getDoc, getDocs, updateDoc, deleteDoc, collection, addDoc, query, where, serverTimestamp } = require("firebase/firestore");

const USUARIOS = {
  admin: { rol: "administrador", nombre: "Zuleika" },
  admin2: { rol: "administrador", nombre: "Alberto" },
  conta: { rol: "contabilidad", nombre: "Cheila" },
  bodega: { rol: "inventario", nombre: "José" },
  gerente: { rol: "gerente", nombre: "Gerencia" },
  tecnico: { rol: "tecnico", nombre: "Marcos" },
  recepcion: { rol: "recepcion", nombre: "Brenda" },
  vendedor: { rol: "vendedor", nombre: "Karla" },
};

const orden = {
  numero: "20261013-01", estado: "enviada", tipo: "internacional", moneda: "USD", proveedor: { nombre: "EPCOM" },
  lineas: [{ tipo: "equipo", parte: "NX3400K3S", descripcion: "Radio", cantidad: 100, precio: 665, recibida: 0 }],
  total: 66500, pagado: 0, saldada: false, pagos: [], recepciones: [],
};
const espejo = { numero: "20261013-01", estado: "enviada", proveedor: "EPCOM", lineas: [{ parte: "NX3400K3S", descripcion: "Radio", cantidad: 100, recibida: 0 }], recepciones: [] };
const proveedor = (uid, extra = {}) => ({ nombre: "EL PASO COMMUNICATION SYSTEMS", tipo: "internacional", moneda: "USD", direccion: "", atencion: "", email: "",
  telefono: "", cuenta: "10403979", pago: "W/T", precios: "FOB MIAMI", flete: "INCLUDED", parciales: true, enviar_a: "", itbms_pct: 0, formato_propio: false,
  notas: "", activo: true, updated_at: serverTimestamp(), updated_by: uid, ...extra });

async function main() {
  const testEnv = await initializeTestEnvironment({
    projectId: process.env.GCLOUD_PROJECT || "demo-compras",
    firestore: { rules: fs.readFileSync(path.join(__dirname, "../../firestore.rules"), "utf8"), host: "127.0.0.1", port: Number(process.env.EMU_FS_PORT) || 8080 },
  });
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const [uid, u] of Object.entries(USUARIOS)) await setDoc(doc(db, `usuarios/${uid}`), { ...u, email: `${uid}@test` });
    await setDoc(doc(db, "compras/o1"), { ...orden, created_at: new Date() });
    await setDoc(doc(db, "compras_recepcion/o1"), { ...espejo, updated_at: new Date() });
    await setDoc(doc(db, "proveedores/p1"), { ...proveedor("admin"), updated_at: new Date(), created_at: new Date(), created_by: "admin" });
  });
  const as = (u) => testEnv.authenticatedContext(u).firestore();
  let n = 0; const ok = (m) => { n++; console.log("  PASS", m); };

  // ── compras: con precios ─────────────────────────────────────────────
  for (const uid of ["admin", "admin2", "conta"]) {
    await assertSucceeds(getDoc(doc(as(uid), "compras/o1")));
    await assertSucceeds(getDocs(query(collection(as(uid), "compras"), where("estado", "in", ["borrador", "enviada"]))));
    await assertSucceeds(getDocs(query(collection(as(uid), "compras"), where("estado", "==", "recibida"), where("saldada", "==", false))));
  }
  for (const uid of ["bodega", "gerente", "tecnico", "recepcion", "vendedor"]) {
    await assertFails(getDoc(doc(as(uid), "compras/o1")));
    await assertFails(getDocs(collection(as(uid), "compras")));
  }
  await assertFails(getDoc(doc(testEnv.unauthenticatedContext().firestore(), "compras/o1")));
  ok("la orden con sus precios la ven solo administración y contabilidad; bodega no");

  for (const uid of ["admin", "admin2", "conta", "bodega"]) {
    await assertFails(addDoc(collection(as(uid), "compras"), { ...orden, estado: "borrador" }));
    await assertFails(updateDoc(doc(as(uid), "compras/o1"), { estado: "aprobada" }));
    await assertFails(updateDoc(doc(as(uid), "compras/o1"), { pagado: 66500, saldada: true }));
    await assertFails(deleteDoc(doc(as(uid), "compras/o1")));
  }
  ok("nadie crea, aprueba, marca pagada ni borra una orden desde el navegador");

  // ── compras_recepcion: el espejo sin precios ─────────────────────────
  for (const uid of ["bodega", "admin", "conta", "gerente"]) {
    await assertSucceeds(getDoc(doc(as(uid), "compras_recepcion/o1")));
    await assertSucceeds(getDocs(query(collection(as(uid), "compras_recepcion"), where("estado", "in", ["enviada", "parcial"]))));
  }
  for (const uid of ["tecnico", "recepcion", "vendedor"]) {
    await assertFails(getDoc(doc(as(uid), "compras_recepcion/o1")));
  }
  ok("lo que viene en camino (sin precios) lo ven bodega, gerencia, administración y contabilidad");

  for (const uid of ["bodega", "admin", "conta"]) {
    await assertFails(updateDoc(doc(as(uid), "compras_recepcion/o1"), { estado: "recibida" }));
    await assertFails(setDoc(doc(as(uid), "compras_recepcion/o2"), espejo));
    await assertFails(deleteDoc(doc(as(uid), "compras_recepcion/o1")));
  }
  ok("la recepción no se anota escribiendo el espejo: entra por el servidor");

  // ── proveedores ──────────────────────────────────────────────────────
  for (const uid of ["admin", "conta"]) {
    await assertSucceeds(getDocs(collection(as(uid), "proveedores")));
    await assertSucceeds(addDoc(collection(as(uid), "proveedores"), { ...proveedor(uid, { nombre: `Proveedor de ${uid}` }), created_at: serverTimestamp(), created_by: uid }));
    await assertSucceeds(updateDoc(doc(as(uid), "proveedores/p1"), { pago: "30 DAY", updated_at: serverTimestamp(), updated_by: uid }));
  }
  ok("el maestro de proveedores lo llevan administración y contabilidad");

  for (const uid of ["bodega", "gerente", "tecnico", "recepcion", "vendedor"]) {
    await assertFails(getDoc(doc(as(uid), "proveedores/p1")));
    await assertFails(addDoc(collection(as(uid), "proveedores"), { ...proveedor(uid), created_at: serverTimestamp(), created_by: uid }));
  }
  ok("los demás ni ven ni tocan los proveedores (traen las condiciones de pago)");

  await assertFails(addDoc(collection(as("admin"), "proveedores"), { ...proveedor("admin", { nombre: "X" }) }));
  await assertFails(addDoc(collection(as("admin"), "proveedores"), { ...proveedor("admin", { tipo: "otro" }) }));
  await assertFails(addDoc(collection(as("admin"), "proveedores"), { ...proveedor("admin", { moneda: "GBP" }) }));
  await assertFails(addDoc(collection(as("admin"), "proveedores"), { ...proveedor("admin", { saldo: 100 }) }));
  await assertFails(addDoc(collection(as("admin"), "proveedores"), { ...proveedor("conta") }));
  await assertFails(updateDoc(doc(as("admin"), "proveedores/p1"), { activo: "no", updated_by: "admin" }));
  await assertFails(deleteDoc(doc(as("admin"), "proveedores/p1")));
  await assertSucceeds(updateDoc(doc(as("admin"), "proveedores/p1"), { activo: false, updated_at: serverTimestamp(), updated_by: "admin" }));
  ok("el proveedor lleva nombre, tipo y moneda válidos, firma de quien lo cambió, y no se borra: se desactiva");

  // ── quién aprueba ────────────────────────────────────────────────────
  // El proveedor con el formulario de Hytera y sus datos fijos (2026-12-23).
  const hytera = { formato: "hytera", banco: "ACCOUNT: PRUEBA", lugar_firma: "X", firmante: "", comprador: "X", comprador_tel: "0", transporte: "air", observacion: "" };
  await assertSucceeds(addDoc(collection(as("admin"), "proveedores"), proveedor("admin", hytera)));
  await assertFails(addDoc(collection(as("admin"), "proveedores"), proveedor("admin", { ...hytera, formato: "otro" })));
  await assertFails(addDoc(collection(as("bodega"), "proveedores"), proveedor("bodega", hytera)));
  ok("el proveedor admite el formulario de Hytera, y ningún otro formato");

  await assertFails(setDoc(doc(as("conta"), "empresa/compras"), { aprobador_uid: "conta" }));
  await assertFails(setDoc(doc(as("bodega"), "empresa/compras"), { aprobador_uid: "bodega" }));
  await assertSucceeds(setDoc(doc(as("admin2"), "empresa/compras"), { aprobador_uid: "admin2", aprobador_menor_uid: "admin", tope_menor: 500, menor_aprueba_propias: false }));
  await assertSucceeds(getDoc(doc(as("conta"), "empresa/compras")));
  ok("quién aprueba y hasta qué monto lo fija solo administración");

  await testEnv.cleanup();
  console.log(`\nCOMPRAS: ${n} grupos de reglas OK`);
}
main().catch((e) => { console.error("FALLO:", e.message || e); process.exit(1); });

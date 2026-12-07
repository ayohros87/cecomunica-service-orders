// Reglas de la bóveda de claves PoC (2026-12-07).
//
// Lo que protegen: la clave cifrada, su historial y el contador de consultas
// no se leen ni se escriben desde el navegador, ni siquiera por
// administración; el rastro lo lee solo administración y no lo escribe nadie;
// y la lista de quién puede ver la cambia solo administración.
//
// Corre con:
//   firebase emulators:exec --only firestore --project demo-clave-poc-rules \
//     "node functions/test-emulator/clave-poc-rules.js"
const fs = require("fs");
const path = require("path");
const { initializeTestEnvironment, assertSucceeds, assertFails } = require("@firebase/rules-unit-testing");
const { doc, setDoc, getDoc, getDocs, updateDoc, deleteDoc, collection, collectionGroup, addDoc } = require("firebase/firestore");

const ROLES = ["administrador", "gerente", "vendedor", "recepcion", "tecnico", "tecnico_operativo", "jefe_taller", "inventario", "contabilidad", "vista"];

async function main() {
  const testEnv = await initializeTestEnvironment({
    projectId: process.env.GCLOUD_PROJECT || "demo-clave-poc-rules",
    firestore: { rules: fs.readFileSync(path.join(__dirname, "../../firestore.rules"), "utf8"), host: "127.0.0.1", port: Number(process.env.EMU_FS_PORT) || 8080 },
  });
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const rol of ROLES) await setDoc(doc(db, `usuarios/${rol}`), { rol, email: `${rol}@test`, nombre: rol });
    await setDoc(doc(db, "empresa/config"), { poc_claves_lectores: ["tecnico@test", "recepcion@test"] });
    await setDoc(doc(db, "poc_credenciales/cli-a"), { cliente_id: "cli-a", aad_id: "cli-a", version: 1, versiones_total: 1 });
    await setDoc(doc(db, "poc_credenciales/cli-a/versiones/v1"), { version: 1, clave_cifrada: "AAAA", iv: "AAAA", tag: "AAAA", clave_id: "k1" });
    await setDoc(doc(db, "poc_claves_audit/a1"), { accion: "CLAVE_POC_VER", cliente_id: "cli-a", actor_uid: "tecnico", ts: new Date() });
    for (const rol of ROLES) await setDoc(doc(db, `poc_claves_limite/${rol}`), { inicio_ms: Date.now(), cuenta: 30 });
  });
  // El correo va en el token: la lista de lectores NO abre nada en las reglas.
  const as = (rol) => testEnv.authenticatedContext(rol, { email: `${rol}@test` }).firestore();
  const anon = testEnv.unauthenticatedContext().firestore();
  let n = 0; const ok = (m) => { n++; console.log("  PASS", m); };

  for (const db of [...ROLES.map(as), anon]) {
    await assertFails(getDoc(doc(db, "poc_credenciales/cli-a")));
    await assertFails(getDocs(collection(db, "poc_credenciales")));
    await assertFails(getDoc(doc(db, "poc_credenciales/cli-a/versiones/v1")));
    await assertFails(getDocs(collection(db, "poc_credenciales/cli-a/versiones")));
    await assertFails(getDocs(collectionGroup(db, "versiones")));
  }
  ok("nadie lee la bóveda ni su historial desde el navegador: ni administración, ni los lectores de la lista");

  for (const rol of ROLES) {
    const db = as(rol);
    await assertFails(setDoc(doc(db, "poc_credenciales/cli-nuevo"), { cliente_id: "cli-nuevo", version: 1 }));
    await assertFails(updateDoc(doc(db, "poc_credenciales/cli-a"), { version: 2 }));
    await assertFails(deleteDoc(doc(db, "poc_credenciales/cli-a")));
    await assertFails(setDoc(doc(db, "poc_credenciales/cli-a/versiones/v2"), { version: 2, clave_cifrada: "BBBB" }));
    await assertFails(updateDoc(doc(db, "poc_credenciales/cli-a/versiones/v1"), { clave_cifrada: "BBBB" }));
    await assertFails(deleteDoc(doc(db, "poc_credenciales/cli-a/versiones/v1")));
  }
  ok("nadie escribe, pisa ni borra una clave o una versión vieja desde el navegador");

  for (const rol of ROLES) {
    const db = as(rol);
    await assertFails(getDoc(doc(db, `poc_claves_limite/${rol}`)));
    await assertFails(setDoc(doc(db, `poc_claves_limite/${rol}`), { inicio_ms: 0, cuenta: 0 }));
    await assertFails(updateDoc(doc(db, `poc_claves_limite/${rol}`), { cuenta: 0 }));
    await assertFails(deleteDoc(doc(db, `poc_claves_limite/${rol}`)));
  }
  ok("nadie se reinicia su propio contador de consultas");

  await assertSucceeds(getDoc(doc(as("administrador"), "poc_claves_audit/a1")));
  await assertSucceeds(getDocs(collection(as("administrador"), "poc_claves_audit")));
  for (const rol of ROLES.filter((r) => r !== "administrador")) {
    await assertFails(getDoc(doc(as(rol), "poc_claves_audit/a1")));
    await assertFails(getDocs(collection(as(rol), "poc_claves_audit")));
  }
  await assertFails(getDoc(doc(anon, "poc_claves_audit/a1")));
  for (const rol of ROLES) {
    const db = as(rol);
    await assertFails(addDoc(collection(db, "poc_claves_audit"), { accion: "CLAVE_POC_VER", cliente_id: "cli-a", actor_uid: "otro" }));
    await assertFails(updateDoc(doc(db, "poc_claves_audit/a1"), { actor_uid: "otro" }));
    await assertFails(deleteDoc(doc(db, "poc_claves_audit/a1")));
  }
  ok("el rastro lo lee solo administración; nadie lo escribe, lo corrige ni lo borra");

  for (const rol of ROLES.filter((r) => r !== "administrador")) {
    await assertFails(updateDoc(doc(as(rol), "empresa/config"), { poc_claves_lectores: [`${rol}@test`] }));
  }
  await assertSucceeds(updateDoc(doc(as("administrador"), "empresa/config"), { poc_claves_lectores: ["tecnico@test"] }));
  ok("la lista de quién puede ver las claves la cambia solo administración");

  await testEnv.cleanup();
  console.log(`\nclave-poc-rules: ${n} bloques en verde`);
}

main().then(() => process.exit(0)).catch((e) => { console.error("\nFALLÓ:", e); process.exit(1); });

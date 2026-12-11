// Entrega con la firma del ANEXO pendiente — prueba aislada del candado.
//
// Corre con:
//   firebase emulators:exec --only firestore "node functions/test-emulator/rules-entrega-anexo-firma-pendiente.js"
//
// Pedido de Brenda (2026-12-11, SHEBANDOWAN — orden 2026120304, aumento
// GA20261202-01): la puerta "entregar con la firma pendiente" solo cubría el
// contrato. Ahora recepción y el vendedor entregan los radios de un AUMENTO con
// el anexo sin firmar, dejando la firma digital de quien recibe, si el MISMO
// write declara la excepción (`entrega_anexo_sin_firma.gestion_id`).
//
// Aislada igual que rules-entrega-firma-pendiente.js: se evalúa el MISMO texto
// de `anexoFirmadoParaEntregar()` con un `allow update` recortado a esa
// función, así que cada assertFails solo puede deberse a ella. Que la entrega
// legítima termina de evaluarse con el ruleset completo lo prueba rules.js.
const fs = require("fs");
const path = require("path");
const { initializeTestEnvironment, assertSucceeds, assertFails } = require("@firebase/rules-unit-testing");

const RULES = fs.readFileSync(path.join(__dirname, "../../firestore.rules"), "utf8");
const RULES_AISLADAS = RULES.replace(
  /allow update: if isSignedIn\(\)\s*\n\s*&& userRole\(\) in \["administrador","vendedor","recepcion","tecnico","tecnico_operativo","jefe_taller"\]\s*\n\s*&& \(isAdmin\(\) \|\| \(ordenTransicionLegal\(\)[\s\S]*?&& entregaTandasOk\(\) && eliminadoOk\(\)\)\);/,
  "allow update: if isSignedIn() && (isAdmin() || anexoFirmadoParaEntregar());"
);
if (RULES_AISLADAS === RULES) {
  console.error("FALLO: no se pudo recortar el allow update de ordenes_de_servicio (¿cambió el formato?).");
  process.exit(1);
}

async function main() {
  const testEnv = await initializeTestEnvironment({
    projectId: "demo-entrega-anexo-firma-pendiente",
    firestore: { rules: RULES_AISLADAS, host: "127.0.0.1", port: 8080 },
  });
  await testEnv.clearFirestore();

  const N = 14;
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const r of ["recepcion", "vendedor", "tecnico", "jefe_taller", "administrador"]) {
      await db.doc(`usuarios/${r}`).set({ rol: r });
    }
    await db.doc("contratos/marco").set({ estado: "activo", firmado: true, codigo_tipo: "PROP", contrato_id: "PROP-1" });
    await db.doc("gestiones/gSinFirma").set({ tipo: "aumento", estado: "pendiente_firma", cierre: { aprobacion: true, asignacion: true } });
    await db.doc("gestiones/gOtraSinFirma").set({ tipo: "aumento", estado: "pendiente_firma", cierre: { aprobacion: true } });
    await db.doc("gestiones/gFirmada").set({ tipo: "aumento", estado: "en_proceso", cierre: { aprobacion: true, firma: true } });
    const base = { estado_reparacion: "COMPLETADO (EN OFICINA)", tipo_de_servicio: "PROGRAMACIÓN",
      contrato: { aplica: true, contrato_doc_id: "marco" }, gestion: { id: "gSinFirma", tipo: "aumento" } };
    for (let i = 0; i < N; i++) await db.doc(`ordenes_de_servicio/o${i}`).set(base);
    await db.doc("ordenes_de_servicio/oFirmada").set({ ...base, gestion: { id: "gFirmada", tipo: "aumento" } });
  });

  const as = (rol) => testEnv.authenticatedContext(rol).firestore();
  const o = (rol, id) => as(rol).doc("ordenes_de_servicio/" + id);
  const ENTREGADO = { estado_reparacion: "ENTREGADO AL CLIENTE" };
  const marca = (gid) => ({ entrega_anexo_sin_firma: { gestion_id: gid, via: "recepcion" } });
  let n = 0;
  const ok = (m) => { n++; console.log("  PASS", m); };

  // ── El candado sigue donde estaba ──────────────────────────────────────
  await assertFails(o("recepcion", "o0").set(ENTREGADO, { merge: true }));
  ok("sin declarar la excepción, el aumento con el anexo sin firmar NO se entrega (candado de siempre)");
  await assertSucceeds(o("recepcion", "oFirmada").set(ENTREGADO, { merge: true }));
  ok("con el anexo firmado se entrega sin marca alguna");

  // ── La excepción ───────────────────────────────────────────────────────
  await assertSucceeds(o("recepcion", "o1").set({ ...ENTREGADO, ...marca("gSinFirma") }, { merge: true }));
  ok("recepción entrega declarando la excepción para ESA gestión");

  await assertFails(o("recepcion", "o2").set({ ...ENTREGADO, ...marca("gOtraSinFirma") }, { merge: true }));
  await assertFails(o("recepcion", "o3").set({ ...ENTREGADO, ...marca("") }, { merge: true }));
  await assertFails(o("recepcion", "o4").set({ ...ENTREGADO, entrega_anexo_sin_firma: true }, { merge: true }));
  ok("la marca tiene que nombrar la gestión de la orden: ni otra, ni vacía, ni un booleano");

  // La marca del CONTRATO no abre el candado del anexo (son dos puertas).
  await assertFails(o("recepcion", "o12").set({ ...ENTREGADO, entrega_contrato_sin_firma: { contrato_doc_id: "marco", via: "recepcion" } }, { merge: true }));
  await assertFails(o("recepcion", "o13").set({ ...ENTREGADO, entrega_contrato_sin_firma: { contrato_doc_id: "gSinFirma" } }, { merge: true }));
  ok("la marca del contrato no sirve para el anexo");

  await assertSucceeds(o("vendedor", "o9").set({ ...ENTREGADO, ...marca("gSinFirma") }, { merge: true }));
  await assertFails(o("vendedor", "o10").set({ ...ENTREGADO, ...marca("gOtraSinFirma") }, { merge: true }));
  await assertFails(o("vendedor", "o11").set(ENTREGADO, { merge: true }));
  ok("el vendedor entrega declarando la excepción para ESA gestión (y sin marca, no)");

  for (const rol of ["tecnico", "jefe_taller"]) {
    await assertFails(o(rol, "o5").set({ ...ENTREGADO, ...marca("gSinFirma") }, { merge: true }));
  }
  ok("solo recepción y vendedor: técnico y jefa de taller no usan la excepción");

  // La marca sola no es una entrega: tiene que ir en el write que ENTREGA
  // (una tanda de entrega parcial deja la orden en COMPLETADO y no la alcanza).
  await assertFails(o("recepcion", "o6").set(marca("gSinFirma"), { merge: true }));
  await assertFails(o("recepcion", "o7").set({ ...marca("gSinFirma"), entrega: { tandas: [{ n: 1 }] } }, { merge: true }));
  ok("la marca sin la transición a ENTREGADO no abre nada (ni una entrega parcial)");

  await assertSucceeds(o("administrador", "o8").set(ENTREGADO, { merge: true }));
  ok("admin sigue exento (override de siempre)");

  await testEnv.cleanup();
  console.log(`\nENTREGA CON FIRMA DEL ANEXO PENDIENTE: TODAS LAS REGLAS PASARON (${n} grupos)`);
}

main().catch((e) => { console.error("FALLO:", e.message || e); process.exit(1); });

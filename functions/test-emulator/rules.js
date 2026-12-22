// Tests de las reglas de Firestore contra el emulador (rules-unit-testing).
// Corre con: firebase emulators:exec --only firestore "node functions/test-emulator/rules.js"
// Valida el scoping por rol (ordenes_de_servicio, inventario_*, tecnico_stats,
// delete de poc_devices) y que los flujos dejados abiertos NO se rompan.
const fs = require("fs");
const path = require("path");
const {
  initializeTestEnvironment, assertSucceeds, assertFails,
} = require("@firebase/rules-unit-testing");

const ROLES = ["administrador", "gerente", "vendedor", "recepcion", "tecnico",
  "tecnico_operativo", "jefe_taller", "inventario", "contabilidad", "vista"];

async function main() {
  const testEnv = await initializeTestEnvironment({
    projectId: "demo-rules-test",
    firestore: {
      // RULES_FILE permite correr la MISMA suite contra otra versión del
      // archivo (p. ej. `git show HEAD:firestore.rules`) para saber si un fallo
      // es nuevo o venía de antes.
      rules: fs.readFileSync(process.env.RULES_FILE || path.join(__dirname, "../../firestore.rules"), "utf8"),
      host: "127.0.0.1", port: 8080,
    },
  });

  // Desde cero: contra un emulador que ya estaba corriendo, los docs de la
  // corrida anterior convierten los create en update y la suite falla por eso.
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const r of ROLES) await db.doc(`usuarios/${r}`).set({ rol: r });
    await db.doc("ordenes_de_servicio/o1").set({ x: 0 });
    await db.doc("ordenes_de_servicio/oDel").set({ x: 0 });
    await db.doc("inventario_actual/m1").set({ cantidad: 0 });
    await db.doc("tecnico_stats/t1").set({ total: 0 });
    await db.doc("poc_devices/pDel").set({ x: 0 });
  });

  const as = (rol) => testEnv.authenticatedContext(rol).firestore();
  let n = 0; const ok = (m) => { n++; console.log("  PASS", m); };

  const ordenRoles = ["administrador","vendedor","recepcion","tecnico","tecnico_operativo","jefe_taller"];
  const noOrden    = ["gerente","inventario","contabilidad","vista"];

  // ── usuarios: cada quien mantiene SOLO los datos de su firma de correo ───
  // (Alberto 2026-09-28). El rol y lo demás siguen siendo del callable.
  await assertSucceeds(as("tecnico").doc("usuarios/tecnico")
    .set({ cargo: "Técnico de taller", telefono: "260-0000", celular: "6000-0000" }, { merge: true }));
  await assertFails(as("tecnico").doc("usuarios/tecnico").set({ rol: "administrador" }, { merge: true }));
  await assertFails(as("tecnico").doc("usuarios/tecnico").set({ cargo: "x", activo: false }, { merge: true }));
  await assertFails(as("tecnico").doc("usuarios/vendedor").set({ cargo: "x" }, { merge: true }));
  await assertFails(as("tecnico").doc("usuarios/nuevo_tecnico").set({ cargo: "x" }));
  await assertFails(as("administrador").doc("usuarios/tecnico").delete());
  ok("usuarios: el dueño edita solo cargo/teléfono/celular; ni rol, ni ajenos, ni crear, ni borrar");

  // ── ordenes_de_servicio ───────────────────────────────────────────────────
  for (const r of ordenRoles) await assertSucceeds(as(r).doc("ordenes_de_servicio/n_"+r).set({ x: 1 }));
  for (const r of ordenRoles) await assertSucceeds(as(r).doc("ordenes_de_servicio/o1").set({ x: 2 }, { merge: true }));
  ok("ordenes: los 6 roles de órdenes pueden create/update");
  for (const r of noOrden) await assertFails(as(r).doc("ordenes_de_servicio/bad_"+r).set({ x: 1 }));
  ok("ordenes: gerente/inventario/contabilidad/vista NO pueden create/update");
  await assertSucceeds(as("vista").doc("ordenes_de_servicio/o1").get());
  ok("ordenes: read sigue abierto (vista puede leer)");
  await assertFails(as("tecnico").doc("ordenes_de_servicio/oDel").delete());
  await assertFails(as("vista").doc("ordenes_de_servicio/oDel").delete());
  await assertSucceeds(as("administrador").doc("ordenes_de_servicio/oDel").delete());
  ok("ordenes: delete solo admin/gerente (técnico/vista no) — ahora efectivo");
  // Subcolecciones: siguen escribibles por el flujo (NO se rompieron).
  await assertSucceeds(as("tecnico").doc("ordenes_de_servicio/o1/consumos/c1").set({ x: 1 }));
  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/o1/equipos_meta/e1").set({ x: 1 }));
  await assertSucceeds(as("tecnico").doc("ordenes_de_servicio/o1/borradores_cotizacion/b1").set({ x: 1 }));
  ok("ordenes: subcolecciones (consumos/equipos_meta/borradores) siguen escribibles");

  // ── inventario_actual / ultimo_inventario: solo admin/inventario ──────────
  for (const r of ["administrador","inventario"]) {
    await assertSucceeds(as(r).doc("inventario_actual/m1").set({ cantidad: 5 }, { merge: true }));
    await assertSucceeds(as(r).doc("ultimo_inventario/h_"+r).set({ cantidad: 5 }));
  }
  ok("inventario_actual/ultimo_inventario: admin/inventario pueden escribir");
  for (const r of ["tecnico","vendedor","gerente","vista","contabilidad"]) {
    await assertFails(as(r).doc("inventario_actual/m1").set({ cantidad: 9 }, { merge: true }));
  }
  ok("inventario_actual: otros roles NO pueden escribir");
  await assertSucceeds(as("vista").doc("inventario_actual/m1").get());
  ok("inventario_actual: read sigue abierto");

  // ── tecnico_stats: write cerrado para todos (solo CF) ─────────────────────
  await assertFails(as("administrador").doc("tecnico_stats/t1").set({ total: 99 }, { merge: true }));
  await assertFails(as("tecnico").doc("tecnico_stats/t2").set({ total: 1 }));
  await assertFails(as("administrador").doc("tecnico_stats/t1/mensual/2026-07").set({ count: 1 }));
  ok("tecnico_stats: write denegado para todos (incl. admin); solo CF");
  await assertSucceeds(as("tecnico").doc("tecnico_stats/t1").get());
  ok("tecnico_stats: read sigue abierto");

  // ── poc_devices: delete solo admin (ahora efectivo tras quitar sub=** write) ─
  await assertFails(as("recepcion").doc("poc_devices/pDel").delete());
  await assertSucceeds(as("administrador").doc("poc_devices/pDel").delete());
  ok("poc_devices: delete solo admin (recepción no) — ahora efectivo");

  // ── poc_devices: unit_id SIEMPRE string + espejo unit_id_num int|null ──────
  // (el import de Excel escribía numbers y Firestore ordena por tipo — la
  // lista quedaba partida en dos bloques; saneado por backfill 2026-07-21)
  await assertFails(as("recepcion").doc("poc_devices/pTipo1").set({ unit_id: 1234 }));
  await assertFails(as("recepcion").doc("poc_devices/pTipo2").set({ unit_id: "1234", unit_id_num: "1234" }));
  await assertSucceeds(as("recepcion").doc("poc_devices/pTipo3").set({ unit_id: "1234", unit_id_num: 1234 }));
  await assertSucceeds(as("recepcion").doc("poc_devices/pTipo4").set({ unit_id: "CONSOLA_DSI", unit_id_num: null }));
  ok("poc_devices: unit_id numérico rechazado; string + espejo int|null pasa");

  // ── poc_lotes_preparados: traspaso vendedor → recepción dentro del app ────
  // (auditoría UX 2026-09-28, 4.7 #9). El vendedor crea y lee los suyos;
  // recepción/admin leen todos y resuelven una sola vez; gerente lee; nadie borra.
  {
    // Mismo SDK compat que usa rules-unit-testing (as(r).doc(...)).
    const fbCompat = require("firebase/compat/app");
    require("firebase/compat/firestore");
    const serverTimestamp = () => (fbCompat.default || fbCompat).firestore.FieldValue.serverTimestamp();
    const fila = { cliente_id: "CLI1", cliente_nombre: "CLIENTE UNO", radio_name: "Radio 1", gps: false,
      modelo_id: "m1", modelo_label: "HYTERA PNC370", grupos: ["Ventas"] };
    const lote = (uid, extra = {}) => ({
      codigo: "ABC123", envio_id: "e1", cliente_id: "CLI1", cliente_nombre: "CLIENTE UNO",
      filas: [fila], total: 1, modelo: "", grupos: ["Ventas"], gps: 0, notas: "", estado: "pendiente",
      parte: 1, partes: 1, creado_por_uid: uid, creado_por_email: uid + "@x.com", creado_por_nombre: uid,
      creado_at: serverTimestamp(), ...extra,
    });
    const L = "poc_lotes_preparados/";

    await assertSucceeds(as("vendedor").doc(L + "lv1").set(lote("vendedor")));
    await assertSucceeds(as("administrador").doc(L + "la1").set(lote("administrador")));
    await assertSucceeds(as("recepcion").doc(L + "lr1").set(lote("recepcion")));
    ok("poc_lotes_preparados: vendedor, admin y recepción crean lotes a su nombre");

    await assertFails(as("vendedor").doc(L + "lvX1").set(lote("otro_vendedor")));
    await assertFails(as("vendedor").doc(L + "lvX2").set(lote("vendedor", { estado: "cargado" })));
    await assertFails(as("vendedor").doc(L + "lvX3").set(lote("vendedor", { batch_ref: ["d1"] })));
    await assertFails(as("vendedor").doc(L + "lvX4").set(lote("vendedor", { filas: [] })));
    await assertFails(as("vendedor").doc(L + "lvX5").set(lote("vendedor", { creado_at: new Date(2020, 0, 1) })));
    for (const r of ["gerente", "tecnico", "inventario", "contabilidad", "vista"]) {
      await assertFails(as(r).doc(L + "lbad_" + r).set(lote(r)));
    }
    ok("poc_lotes_preparados: ni a nombre ajeno, ni ya resuelto, ni vacío, ni roles fuera de ventas/recepción");

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().doc(L + "lAjeno").set({ ...lote("otro_vendedor"), creado_at: new Date() });
    });
    await assertSucceeds(as("vendedor").doc(L + "lv1").get());
    await assertSucceeds(as("vendedor").collection("poc_lotes_preparados").where("creado_por_uid", "==", "vendedor").get());
    await assertFails(as("vendedor").doc(L + "lAjeno").get());
    await assertFails(as("vendedor").collection("poc_lotes_preparados").where("estado", "==", "pendiente").get());
    ok("poc_lotes_preparados: el vendedor lee los suyos (doc y query), no los ajenos ni la cola");

    for (const r of ["administrador", "recepcion", "gerente"]) {
      await assertSucceeds(as(r).doc(L + "lAjeno").get());
      await assertSucceeds(as(r).collection("poc_lotes_preparados").where("estado", "==", "pendiente").get());
    }
    for (const r of ["tecnico", "inventario", "vista"]) await assertFails(as(r).doc(L + "lAjeno").get());
    ok("poc_lotes_preparados: recepción, admin y gerente leen la cola; técnico/inventario/vista no");

    const cargar = (uid) => ({ estado: "cargado", cargado_por: { uid, email: uid + "@x.com", nombre: uid },
      cargado_at: serverTimestamp(), batch_ref: ["d1", "d2"] });
    await assertFails(as("vendedor").doc(L + "lv1").update(cargar("vendedor")));
    await assertFails(as("gerente").doc(L + "lv1").update(cargar("gerente")));
    await assertFails(as("recepcion").doc(L + "lv1").update(cargar("administrador")));
    await assertFails(as("recepcion").doc(L + "lv1").update({ ...cargar("recepcion"), filas: [] }));
    await assertSucceeds(as("recepcion").doc(L + "lv1").update(cargar("recepcion")));
    await assertFails(as("administrador").doc(L + "lv1").update(cargar("administrador")));
    ok("poc_lotes_preparados: solo recepción/admin cargan, a su nombre, sin tocar las filas, y una sola vez");

    const descartar = (uid, motivo) => ({ estado: "descartado", motivo_descarte: motivo,
      descartado_por: { uid, email: uid + "@x.com", nombre: uid }, descartado_at: serverTimestamp() });
    await assertFails(as("recepcion").doc(L + "la1").update(descartar("recepcion", "")));
    await assertFails(as("vendedor").doc(L + "la1").update(descartar("vendedor", "duplicado")));
    await assertSucceeds(as("administrador").doc(L + "la1").update(descartar("administrador", "duplicado del #ABC999")));
    await assertFails(as("recepcion").doc(L + "la1").update(cargar("recepcion")));
    ok("poc_lotes_preparados: descartar exige motivo y lo hace recepción/admin; un descartado no se carga");

    for (const r of ["administrador", "recepcion", "vendedor"]) await assertFails(as(r).doc(L + "lr1").delete());
    ok("poc_lotes_preparados: nadie borra (ni admin)");
  }

  // ── ordenes: máquina de estados (transiciones ilegales bloqueadas) ────────
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.doc("ordenes_de_servicio/oFlow").set({ estado_reparacion: "POR ASIGNAR" });
    await db.doc("ordenes_de_servicio/oTerm").set({ estado_reparacion: "ENTREGADO AL CLIENTE" });
    await db.doc("ordenes_de_servicio/oLegacy").set({ estado_reparacion: "EN TALLER (LEGACY)" });
    await db.doc("ordenes_de_servicio/oVisita").set({ estado_reparacion: "ASIGNADO" });
  });
  await assertFails(as("tecnico").doc("ordenes_de_servicio/oFlow").set({ estado_reparacion: "ENTREGADO AL CLIENTE" }, { merge: true }));
  ok("ordenes: POR ASIGNAR → ENTREGADO directo bloqueado (no-admin)");
  await assertSucceeds(as("tecnico").doc("ordenes_de_servicio/oFlow").set({ estado_reparacion: "RECIBIDO EN MOSTRADOR" }, { merge: true }));
  await assertSucceeds(as("tecnico").doc("ordenes_de_servicio/oFlow").set({ estado_reparacion: "ASIGNADO" }, { merge: true }));
  // Completar estampa qc_requerido:true — es lo que hace completeOrder, y las
  // reglas ahora lo exigen (si no, se podía completar apagando el control).
  await assertSucceeds(as("tecnico").doc("ordenes_de_servicio/oFlow").set({ estado_reparacion: "COMPLETADO (EN OFICINA)", qc_requerido: true }, { merge: true }));
  // …y con la marca puesta, la entrega pasa por el QC del jefe de taller.
  await assertFails(as("tecnico").doc("ordenes_de_servicio/oFlow").set({ estado_reparacion: "ENTREGADO AL CLIENTE" }, { merge: true }));
  await assertSucceeds(as("jefe_taller").doc("ordenes_de_servicio/oFlow").set({
    qc: { resultado: "aprobado", tipo: "reparacion", checklist: { a: "ok", b: "ok", c: "ok", d: "ok", e: "ok" } },
  }, { merge: true }));
  await assertSucceeds(as("tecnico").doc("ordenes_de_servicio/oFlow").set({ estado_reparacion: "ENTREGADO AL CLIENTE" }, { merge: true }));
  ok("ordenes: cadena recibir→asignar→completar→QC→entregar pasa");
  await assertFails(as("recepcion").doc("ordenes_de_servicio/oTerm").set({ estado_reparacion: "ASIGNADO" }, { merge: true }));
  ok("ordenes: reabrir ENTREGADO bloqueado para no-admin");
  await assertSucceeds(as("administrador").doc("ordenes_de_servicio/oTerm").set({ estado_reparacion: "ASIGNADO" }, { merge: true }));
  ok("ordenes: admin puede revertir (corrección manual)");
  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/oLegacy").set({ estado_reparacion: "ASIGNADO" }, { merge: true }));
  ok("ordenes: estado legacy fuera del enum puede regularizarse");
  await assertSucceeds(as("tecnico").doc("ordenes_de_servicio/oVisita").set({ estado_reparacion: "CERRADA (VISITA)" }, { merge: true }));
  ok("ordenes: ASIGNADO → CERRADA (VISITA) pasa");
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await ctx.firestore().doc("ordenes_de_servicio/oDev").set({ estado_reparacion: "POR ASIGNAR", tipo_de_servicio: "DEVOLUCION" });
  });
  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/oDev").set({ estado_reparacion: "CERRADA (DEVOLUCION)" }, { merge: true }));
  ok("ordenes: POR ASIGNAR → CERRADA (DEVOLUCION) pasa (check-in cerrado)");
  await assertFails(as("recepcion").doc("ordenes_de_servicio/oDev").set({ estado_reparacion: "ASIGNADO" }, { merge: true }));
  ok("ordenes: CERRADA (DEVOLUCION) es terminal para no-admin");

  // ── DEVOLUCIÓN: el acuse firmado no se puede borrar para volver a editar ──
  // Recepción corrige accesorios de una unidad recibida MIENTRAS no haya
  // firma (candado por unidad en la UI). Lo que las reglas cierran es el
  // atajo: recortar acuses[] o esperados[] para desbloquearla.
  const devBase = {
    estado_reparacion: "POR ASIGNAR", tipo_de_servicio: "DEVOLUCION",
    devolucion: {
      modo: "recuperacion",
      esperados: [
        { id: "e1", serial: "AAA111", resolucion: "recibido", acuse_id: "a1",
          accesorios: { bateria: true, cargador: true } },
        { id: "e2", serial: "BBB222", resolucion: "recibido",
          accesorios: { bateria: true } },
      ],
      acuses: [{ id: "a1", seriales: ["AAA111"], firma_url: "x" }],
    },
  };
  const resetDev = async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().doc("ordenes_de_servicio/oAcuse")
        .set(JSON.parse(JSON.stringify(devBase)));
    });
  };
  const clon = (dev) => JSON.parse(JSON.stringify(dev));

  await resetDev();
  // Corrección legítima: misma cantidad de unidades y de acuses, cambia solo
  // el checklist de la unidad SIN firmar.
  {
    const dev = clon(devBase.devolucion);
    dev.esperados[1].accesorios = { bateria: true, cargador: false };
    dev.esperados[1].corregido_at = new Date();
    await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/oAcuse")
      .set({ devolucion: dev }, { merge: true }));
  }
  ok("devolucion: recepcion corrige accesorios de una unidad sin firmar");

  await resetDev();
  // Borrar el acuse firmado para "desbloquear" la unidad: prohibido.
  {
    const dev = clon(devBase.devolucion);
    dev.acuses = [];
    await assertFails(as("recepcion").doc("ordenes_de_servicio/oAcuse")
      .set({ devolucion: dev }, { merge: true }));
  }
  ok("devolucion: NO se puede borrar el acuse firmado (acuses[] no se recorta)");

  await resetDev();
  // Borrar la unidad recibida para volver a registrarla: prohibido.
  {
    const dev = clon(devBase.devolucion);
    dev.esperados = [dev.esperados[1]];
    await assertFails(as("recepcion").doc("ordenes_de_servicio/oAcuse")
      .set({ devolucion: dev }, { merge: true }));
  }
  ok("devolucion: NO se puede borrar una unidad de esperados[]");

  await resetDev();
  // Agregar unidades y acuses (check-in por tanda) sigue pasando.
  {
    const dev = clon(devBase.devolucion);
    dev.esperados.push({ id: "e3", serial: "CCC333", resolucion: "recibido", accesorios: {} });
    dev.acuses.push({ id: "a2", seriales: ["BBB222", "CCC333"], firma_url: "y" });
    await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/oAcuse")
      .set({ devolucion: dev }, { merge: true }));
  }
  ok("devolucion: agregar unidades y acuses (tanda nueva) sigue pasando");

  await resetDev();
  // Admin sí puede recortar: correcciones manuales de datos.
  {
    const dev = clon(devBase.devolucion);
    dev.acuses = [];
    await assertSucceeds(as("administrador").doc("ordenes_de_servicio/oAcuse")
      .set({ devolucion: dev }, { merge: true }));
  }
  ok("devolucion: admin queda exento (corrección manual)");

  // Una orden que no es devolución no se ve afectada por el candado.
  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/o1")
    .set({ observaciones: "sin devolucion" }, { merge: true }));
  ok("devolucion: el candado no estorba a las órdenes sin devolucion");
  // ENTRADA (inspección de devueltos): terminal propio sin entrega ni QC —
  // COMPLETADO → CERRADA (ENTRADA) pasa aunque haya qc_requerido, pero
  // COMPLETADO → ENTREGADO sigue exigiendo el QC aprobado.
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await ctx.firestore().doc("ordenes_de_servicio/oEnt").set({ estado_reparacion: "COMPLETADO (EN OFICINA)", tipo_de_servicio: "ENTRADA", qc_requerido: true });
  });
  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/oEnt").set({ estado_reparacion: "CERRADA (ENTRADA)" }, { merge: true }));
  ok("ordenes: COMPLETADO → CERRADA (ENTRADA) pasa (cierre de inspección)");
  await assertFails(as("recepcion").doc("ordenes_de_servicio/oEnt").set({ estado_reparacion: "ASIGNADO" }, { merge: true }));
  ok("ordenes: CERRADA (ENTRADA) es terminal para no-admin");

  // Una ENTRADA no se entrega al cliente: el equipo vuelve, no sale. Ni con el
  // QC aprobado. Las 191 ENTRADAs mal cerradas como ENTREGADO AL CLIENTE (todas
  // anteriores a que existiera CERRADA (ENTRADA)) empujaron sus unidades a
  // en_cliente vía onOrdenWritePool; esta regla cierra esa puerta.
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.doc("ordenes_de_servicio/oEntQc").set({
      estado_reparacion: "COMPLETADO (EN OFICINA)", tipo_de_servicio: "ENTRADA",
      qc_requerido: true, qc: { resultado: "aprobado" } });
    await db.doc("ordenes_de_servicio/oRepQc").set({
      estado_reparacion: "COMPLETADO (EN OFICINA)", tipo_de_servicio: "REPARACIÓN",
      qc_requerido: true, qc: { resultado: "aprobado" } });
  });
  await assertFails(as("recepcion").doc("ordenes_de_servicio/oEntQc").set({ estado_reparacion: "ENTREGADO AL CLIENTE" }, { merge: true }));
  ok("ordenes: ENTRADA NO puede entregarse al cliente ni con QC aprobado");
  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/oRepQc").set({ estado_reparacion: "ENTREGADO AL CLIENTE" }, { merge: true }));
  ok("ordenes: REPARACIÓN con QC aprobado sí se entrega (no se rompió el flujo)");

  // ── Candado de firma del contrato en la ENTREGA (2026-09-03, Zuleika) ──────
  // Una orden amarrada a un contrato (PROGRAMACIÓN con contrato.aplica) no pasa
  // a ENTREGADO si el contrato no está firmado (firmado=true o estado 'activo').
  // Fail-open con vínculo roto o sin contrato; admin exento.
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.doc("contratos/cSinFirma").set({ estado: "aprobado", contrato_id: "ALQ-1" });
    await db.doc("contratos/cFirmado").set({ estado: "aprobado", firmado: true, contrato_id: "ALQ-2" });
    await db.doc("contratos/cActivo").set({ estado: "activo", contrato_id: "ALQ-3" });
    const base = { estado_reparacion: "COMPLETADO (EN OFICINA)", tipo_de_servicio: "PROGRAMACIÓN",
      qc_requerido: true, qc: { resultado: "aprobado" } };
    await db.doc("ordenes_de_servicio/oProgSinFirma").set({ ...base, contrato: { aplica: true, contrato_doc_id: "cSinFirma" } });
    await db.doc("ordenes_de_servicio/oProgSinFirmaAdm").set({ ...base, contrato: { aplica: true, contrato_doc_id: "cSinFirma" } });
    await db.doc("ordenes_de_servicio/oProgFirmado").set({ ...base, contrato: { aplica: true, contrato_doc_id: "cFirmado" } });
    await db.doc("ordenes_de_servicio/oProgActivo").set({ ...base, contrato: { aplica: true, contrato_doc_id: "cActivo" } });
    await db.doc("ordenes_de_servicio/oProgNoAplica").set({ ...base, contrato: { aplica: false, contrato_doc_id: null, motivo_no_aplica: "venta directa" } });
    await db.doc("ordenes_de_servicio/oProgRoto").set({ ...base, contrato: { aplica: true, contrato_doc_id: "no-existe" } });
    // Un REEMPLAZO no lleva firma (2026-09-15, caso MACELLO / OS 2026090310):
    // sustituye una unidad bajo el contrato que el cliente ya firmo. El tipo se
    // mira en el doc del contrato — por eso los dos campos, y por eso el numero
    // del segundo empieza por ALQ (REEMP20251024 se numero ALQ20251024-01).
    await db.doc("contratos/cReempCodigo").set({ estado: "aprobado", codigo_tipo: "REEMP", contrato_id: "REEMP-1" });
    await db.doc("contratos/cReempNombre").set({ estado: "aprobado", tipo_contrato: "Reemplazo", contrato_id: "ALQ20251024-01" });
    await db.doc("ordenes_de_servicio/oProgReempCodigo").set({ ...base, contrato: { aplica: true, contrato_doc_id: "cReempCodigo" } });
    await db.doc("ordenes_de_servicio/oProgReempNombre").set({ ...base, contrato: { aplica: true, contrato_doc_id: "cReempNombre" } });
    // El DEMO tampoco la lleva (segunda vuelta del mismo repaso): es un
    // prestamo de evaluacion y 14 de 14 demos entregados nunca se firmaron.
    // El TEMP SI: es un alquiler de evento con precio, y va aqui como control
    // negativo para que la exencion no se derrame al resto de los tipos.
    await db.doc("contratos/cDemo").set({ estado: "aprobado", codigo_tipo: "DEMO", contrato_id: "DEMO-1" });
    await db.doc("contratos/cTemp").set({ estado: "aprobado", codigo_tipo: "TEMP", contrato_id: "TEMP-1" });
    await db.doc("ordenes_de_servicio/oProgDemo").set({ ...base, contrato: { aplica: true, contrato_doc_id: "cDemo" } });
    await db.doc("ordenes_de_servicio/oProgTemp").set({ ...base, contrato: { aplica: true, contrato_doc_id: "cTemp" } });
  });
  const ENTREGADO = { estado_reparacion: "ENTREGADO AL CLIENTE" };
  await assertFails(as("recepcion").doc("ordenes_de_servicio/oProgSinFirma").set(ENTREGADO, { merge: true }));
  ok("firma: PROGRAMACIÓN con contrato SIN firmar NO se entrega");
  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/oProgFirmado").set(ENTREGADO, { merge: true }));
  ok("firma: contrato firmado=true (aprobado) sí se entrega");
  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/oProgActivo").set(ENTREGADO, { merge: true }));
  ok("firma: contrato activo sí se entrega");
  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/oProgNoAplica").set(ENTREGADO, { merge: true }));
  ok("firma: 'no aplica contrato' no se bloquea");
  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/oProgRoto").set(ENTREGADO, { merge: true }));
  ok("firma: vínculo roto (contrato inexistente) no bloquea — fail-open");
  await assertSucceeds(as("administrador").doc("ordenes_de_servicio/oProgSinFirmaAdm").set(ENTREGADO, { merge: true }));
  ok("firma: admin exento (override de casos excepcionales)");
  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/oProgReempCodigo").set(ENTREGADO, { merge: true }));
  ok("firma: REEMPLAZO sin firmar (codigo_tipo) SI se entrega — no lleva firma");
  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/oProgReempNombre").set(ENTREGADO, { merge: true }));
  ok("firma: REEMPLAZO sin firmar (tipo_contrato) SI se entrega — no lleva firma");
  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/oProgDemo").set(ENTREGADO, { merge: true }));
  ok("firma: DEMO sin firmar SI se entrega — prestamo de evaluacion, no lleva firma");
  await assertFails(as("recepcion").doc("ordenes_de_servicio/oProgTemp").set(ENTREGADO, { merge: true }));
  ok("firma: TEMPORAL sin firmar NO se entrega — la exencion no se derrama");

  // Entrega con la firma del contrato PENDIENTE (2026-11-11, pedido de
  // Brenda): recepcion entrega declarando la excepcion en el MISMO write, con
  // el contrato al que aplica. Aqui se prueba contra el ruleset COMPLETO que
  // la escritura legitima termina de evaluarse (presupuesto de 1000
  // expresiones) con una orden de tamano real; las denegaciones se prueban
  // aisladas en rules-entrega-firma-pendiente.js.
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const equipos = Array.from({ length: 30 }, (_, i) => ({ id: "e" + i, numero_de_serie: "S" + i, modelo: "PNC360S" }));
    await db.doc("ordenes_de_servicio/oProgPendiente").set({
      estado_reparacion: "COMPLETADO (EN OFICINA)", tipo_de_servicio: "PROGRAMACIÓN",
      qc_requerido: true, qc: { resultado: "aprobado", equipos_n: 30 }, equipos,
      contrato: { aplica: true, contrato_doc_id: "cSinFirma" } });
  });
  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/oProgPendiente").set({
    estado_reparacion: "ENTREGADO AL CLIENTE", receptor_nombre: "Ana Perez", firma_url: "https://x/f.png",
    entrega_contrato_sin_firma: { contrato_doc_id: "cSinFirma", contrato_id: "ALQ-1", via: "recepcion", por_uid: "recepcion" },
  }, { merge: true }));
  ok("firma pendiente: recepcion entrega (30 equipos) declarando la excepcion para ESE contrato");

  // El VENDEDOR tambien (2026-12-09, Brenda): entrega en el cliente con la
  // firma digital de quien recibe. Mismo tamano real de orden.
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const equipos = Array.from({ length: 30 }, (_, i) => ({ id: "e" + i, numero_de_serie: "V" + i, modelo: "PNC360S" }));
    await db.doc("ordenes_de_servicio/oProgPendienteVend").set({
      estado_reparacion: "COMPLETADO (EN OFICINA)", tipo_de_servicio: "PROGRAMACIÓN",
      qc_requerido: true, qc: { resultado: "aprobado", equipos_n: 30 }, equipos,
      contrato: { aplica: true, contrato_doc_id: "cSinFirma" } });
  });
  await assertSucceeds(as("vendedor").doc("ordenes_de_servicio/oProgPendienteVend").set({
    estado_reparacion: "ENTREGADO AL CLIENTE", receptor_nombre: "Ana Perez", firma_url: "https://x/f.png",
    receptor_cedula: "8-123-456",
    entrega_contrato_sin_firma: { contrato_doc_id: "cSinFirma", contrato_id: "ALQ-1", via: "vendedor", por_uid: "vendedor" },
  }, { merge: true }));
  ok("firma pendiente: el vendedor entrega (30 equipos) declarando la excepcion para ESE contrato");

  // Entrega TARDIA con el contrato sin firmar (2026-12-03, Brenda / SHEVET
  // 2026091403): el mismo write de OrdenesService.registrarEntregaTardia —
  // fecha real, sin firma digital, nota en papel — con la marca. Importa que
  // PASE: el pool ya se movio antes de este write.
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const base = { estado_reparacion: "COMPLETADO (EN OFICINA)", tipo_de_servicio: "PROGRAMACIÓN",
      qc_requerido: true, qc: { resultado: "aprobado", equipos_n: 1 },
      equipos: [{ id: "e0", numero_de_serie: "24708A1190", modelo: "PNC360S-R" }],
      contrato: { aplica: true, contrato_doc_id: "cTemp" } };
    await db.doc("ordenes_de_servicio/oTardiaTemp").set(base);
    await db.doc("ordenes_de_servicio/oTardiaTempSinMarca").set(base);
  });
  const TARDIA = {
    estado_reparacion: "ENTREGADO AL CLIENTE", fecha_entrega: new Date("2026-09-14T17:00:00Z"),
    no_recibido: true, receptor_nombre: "Sara Levy", notas_entrega: "Nota firmada en papel el 14 de septiembre",
    entrega_por_uid: "recepcion", entrega_por_email: "recepcion@c.com",
    correccion_terminal: true, correccion_terminal_at: new Date(), correccion_terminal_de: "COMPLETADO (EN OFICINA)",
    nota_firmada_url: "https://x/nota.jpg", nota_firmada_path: "ordenes_notas_firmadas/oTardiaTemp_nota_1.jpg", nota_firmada_at: new Date(),
    entrega_tardia: { registrada_at: new Date(), fecha_real: new Date("2026-09-14T17:00:00Z"), receptor: "Sara Levy",
      por_uid: "recepcion", por_email: "recepcion@c.com", movidos: ["24708A1190"], omitidos: [] },
  };
  await assertFails(as("recepcion").doc("ordenes_de_servicio/oTardiaTempSinMarca").set(TARDIA, { merge: true }));
  ok("entrega tardia: contrato TEMP sin firmar y SIN la marca NO pasa");
  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/oTardiaTemp").set({
    ...TARDIA,
    entrega_contrato_sin_firma: { contrato_doc_id: "cTemp", contrato_id: "TEMP-1", via: "recepcion",
      por_uid: "recepcion", por_email: "recepcion@c.com", at: new Date() },
  }, { merge: true }));
  ok("entrega tardia: recepcion la registra con la nota en papel declarando la firma pendiente");

  // ── Anular la ORDEN cuando su contrato se anulo (2026-09-15) ────────────
  // La salida que faltaba: sin ella una orden con el contrato anulado no se
  // podia entregar (el candado deniega), ni editar (solo POR ASIGNAR), ni
  // cerrar sin mentir. Terminal ANULADA con MOTIVO escrito, el mismo liston
  // del cierre sin retirar. La otra puerta —repuntar el contrato— no toca el
  // estado, asi que pasa por `de == a` y no necesita transicion propia.
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const base = { tipo_de_servicio: "PROGRAMACIÓN", contrato: { aplica: true, contrato_doc_id: "cSinFirma" } };
    await db.doc("ordenes_de_servicio/oAnulCompletada").set({ ...base, estado_reparacion: "COMPLETADO (EN OFICINA)" });
    await db.doc("ordenes_de_servicio/oAnulSinMotivo").set({ ...base, estado_reparacion: "COMPLETADO (EN OFICINA)" });
    await db.doc("ordenes_de_servicio/oAnulPorAsignar").set({ ...base, estado_reparacion: "POR ASIGNAR" });
    await db.doc("ordenes_de_servicio/oAnulEntregada").set({ ...base, estado_reparacion: "ENTREGADO AL CLIENTE" });
    await db.doc("ordenes_de_servicio/oRepunte").set({ ...base, estado_reparacion: "COMPLETADO (EN OFICINA)" });
  });
  const MOTIVO = "el cliente desistio y no se firmo contrato nuevo";
  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/oAnulCompletada")
    .set({ estado_reparacion: "ANULADA", anulada_motivo: MOTIVO }, { merge: true }));
  ok("anular orden: COMPLETADA con motivo SI se anula");
  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/oAnulPorAsignar")
    .set({ estado_reparacion: "ANULADA", anulada_motivo: MOTIVO }, { merge: true }));
  ok("anular orden: POR ASIGNAR tambien (la anulacion no pregunta en que punto va)");
  await assertFails(as("recepcion").doc("ordenes_de_servicio/oAnulSinMotivo")
    .set({ estado_reparacion: "ANULADA", anulada_motivo: "porque si" }, { merge: true }));
  ok("anular orden: sin motivo de verdad (<10) NO pasa");
  await assertFails(as("recepcion").doc("ordenes_de_servicio/oAnulEntregada")
    .set({ estado_reparacion: "ANULADA", anulada_motivo: MOTIVO }, { merge: true }));
  ok("anular orden: una YA ENTREGADA no se anula — eso es historial del cliente");
  // Puerta 1: repuntar el contrato deja el estado intacto.
  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/oRepunte")
    .set({ contrato: { aplica: true, contrato_doc_id: "cActivo", contrato_id: "ALQ-3" } }, { merge: true }));
  ok("repuntar: pasar la orden a otro contrato no necesita cambiar de estado");

  // ── Candado de factura de la venta en la ENTREGA (2026-09-03, Zuleika) ────
  // Un contrato "Propio" VENDE los radios: sin contratos.factura_venta.numero
  // la orden no pasa a ENTREGADO. Solo tipo Propio/PROP — que el alquiler pasa
  // sin factura ya lo prueban oProgActivo/oProgFirmado arriba (entregaron y
  // sus contratos no tienen factura). Admin exento; fail-open con vínculo
  // roto (mismo camino que la firma, probado en oProgRoto).
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const base = { estado_reparacion: "COMPLETADO (EN OFICINA)", tipo_de_servicio: "PROGRAMACIÓN",
      qc_requerido: true, qc: { resultado: "aprobado" } };
    await db.doc("contratos/cPropSinFact").set({ estado: "activo", tipo_contrato: "Propio", contrato_id: "PROP-1" });
    await db.doc("contratos/cPropConFact").set({ estado: "activo", codigo_tipo: "PROP", contrato_id: "PROP-2",
      factura_venta: { numero: "001-0000010274" } });
    await db.doc("ordenes_de_servicio/oPropSinFact").set({ ...base, contrato: { aplica: true, contrato_doc_id: "cPropSinFact" } });
    await db.doc("ordenes_de_servicio/oPropSinFactAdm").set({ ...base, contrato: { aplica: true, contrato_doc_id: "cPropSinFact" } });
    await db.doc("ordenes_de_servicio/oPropConFact").set({ ...base, contrato: { aplica: true, contrato_doc_id: "cPropConFact" } });
  });
  await assertFails(as("recepcion").doc("ordenes_de_servicio/oPropSinFact").set(ENTREGADO, { merge: true }));
  ok("factura: venta Propio SIN factura registrada NO se entrega");
  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/oPropConFact").set(ENTREGADO, { merge: true }));
  ok("factura: con la factura registrada (codigo_tipo PROP) la entrega sale");
  await assertSucceeds(as("administrador").doc("ordenes_de_servicio/oPropSinFactAdm").set(ENTREGADO, { merge: true }));
  ok("factura: admin exento (override de casos excepcionales)");

  // SERV (2026-10-07): el candado lo enciende onSerialWrite con
  // factura_venta_requerida (venta desde bodega en línea propio). Un SERV sin
  // la marca —los anteriores al candado, o una línea propio con radios que el
  // cliente ya tenía— entrega sin factura.
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const base = { estado_reparacion: "COMPLETADO (EN OFICINA)", tipo_de_servicio: "PROGRAMACIÓN",
      qc_requerido: true, qc: { resultado: "aprobado" } };
    await db.doc("contratos/cServVenta").set({ estado: "activo", tipo_contrato: "Servicio", codigo_tipo: "SERV", contrato_id: "SERV-1",
      factura_venta_requerida: true, factura_venta_seriales: ["A1"] });
    await db.doc("contratos/cServVentaFact").set({ estado: "activo", codigo_tipo: "SERV", contrato_id: "SERV-2",
      factura_venta_requerida: true, factura_venta: { numero: "11100" } });
    await db.doc("contratos/cServViejo").set({ estado: "activo", codigo_tipo: "SERV", contrato_id: "SERV-3",
      equipos: [{ modelo: "X", cantidad: 1, modalidad: "propio" }] });
    await db.doc("ordenes_de_servicio/oServVenta").set({ ...base, contrato: { aplica: true, contrato_doc_id: "cServVenta" } });
    await db.doc("ordenes_de_servicio/oServVentaFact").set({ ...base, contrato: { aplica: true, contrato_doc_id: "cServVentaFact" } });
    await db.doc("ordenes_de_servicio/oServViejo").set({ ...base, contrato: { aplica: true, contrato_doc_id: "cServViejo" } });
  });
  await assertFails(as("recepcion").doc("ordenes_de_servicio/oServVenta").set(ENTREGADO, { merge: true }));
  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/oServVentaFact").set(ENTREGADO, { merge: true }));
  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/oServViejo").set(ENTREGADO, { merge: true }));
  ok("factura SERV: venta desde bodega sin factura NO se entrega; con factura sí; SERV sin la marca (anterior) sí");
  await assertFails(as("administrador").doc("contratos/cServVenta").set({ factura_venta_requerida: false }, { merge: true }));
  await assertFails(as("recepcion").doc("contratos/cServVenta").set({ factura_venta_seriales: [] }, { merge: true }));
  ok("factura SERV: la marca es del servidor — ni admin la quita desde la UI");

  // ── Candado de firma del ANEXO en la ENTREGA (2026-09-03, segunda vuelta) ──
  // La OS de un aumento sale con el anexo todavía en firma (preparación en
  // paralelo); el contrato marco ya está activo, así que el candado lee la
  // gestión: sin cierre.firma no hay ENTREGADO. Reemplazo/demo pasan de largo;
  // fail-open con gestión inexistente; admin exento.
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const base = { estado_reparacion: "COMPLETADO (EN OFICINA)", tipo_de_servicio: "PROGRAMACIÓN",
      qc_requerido: true, qc: { resultado: "aprobado" } };
    await db.doc("contratos/cMarcoActivo").set({ estado: "activo", contrato_id: "ALQ-9" });
    await db.doc("gestiones/gAumSinFirma").set({ tipo: "aumento", estado: "pendiente_firma",
      cliente_id: "x", deleted: false, cierre: { aprobacion: true, asignacion: true } });
    await db.doc("gestiones/gAumFirmado").set({ tipo: "aumento", estado: "en_proceso",
      cliente_id: "x", deleted: false, cierre: { aprobacion: true, firma: true, derivacion: true, asignacion: true } });
    await db.doc("gestiones/gReemp").set({ tipo: "reemplazo", estado: "en_proceso",
      cliente_id: "x", deleted: false, cierre: { asignacion: true } });
    const conMarco = { aplica: true, contrato_doc_id: "cMarcoActivo" };
    await db.doc("ordenes_de_servicio/oAumSinFirma").set({ ...base, contrato: conMarco, gestion: { id: "gAumSinFirma", tipo: "aumento" } });
    await db.doc("ordenes_de_servicio/oAumSinFirmaAdm").set({ ...base, contrato: conMarco, gestion: { id: "gAumSinFirma", tipo: "aumento" } });
    await db.doc("ordenes_de_servicio/oAumFirmado").set({ ...base, contrato: conMarco, gestion: { id: "gAumFirmado", tipo: "aumento" } });
    await db.doc("ordenes_de_servicio/oAumRoto").set({ ...base, contrato: conMarco, gestion: { id: "no-existe", tipo: "aumento" } });
    await db.doc("ordenes_de_servicio/oGesReemp").set({ ...base, contrato: conMarco, gestion: { id: "gReemp", tipo: "reemplazo" } });
  });
  await assertFails(as("recepcion").doc("ordenes_de_servicio/oAumSinFirma").set(ENTREGADO, { merge: true }));
  ok("anexo: aumento con el anexo SIN firmar NO se entrega (aunque el marco esté activo)");
  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/oAumFirmado").set(ENTREGADO, { merge: true }));
  ok("anexo: con cierre.firma la entrega sale");
  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/oGesReemp").set(ENTREGADO, { merge: true }));
  ok("anexo: gestión de reemplazo (sin anexo) pasa de largo");
  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/oAumRoto").set(ENTREGADO, { merge: true }));
  ok("anexo: vínculo roto (gestión inexistente) no bloquea — fail-open");
  await assertSucceeds(as("administrador").doc("ordenes_de_servicio/oAumSinFirmaAdm").set(ENTREGADO, { merge: true }));
  ok("anexo: admin exento (override de casos excepcionales)");

  // Entrega con la firma del ANEXO pendiente (2026-12-11, Brenda, SHEBANDOWAN
  // GA20261202-01): la misma puerta del contrato, para el aumento. Aqui se
  // prueba contra el ruleset COMPLETO que la escritura legitima termina de
  // evaluarse con una orden de tamano real; las denegaciones van aisladas en
  // rules-entrega-anexo-firma-pendiente.js.
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const equipos = Array.from({ length: 30 }, (_, i) => ({ id: "e" + i, numero_de_serie: "A" + i, modelo: "PNC360S-R" }));
    const base = { estado_reparacion: "COMPLETADO (EN OFICINA)", tipo_de_servicio: "PROGRAMACIÓN",
      qc_requerido: true, qc: { resultado: "aprobado", equipos_n: 30 }, equipos,
      contrato: { aplica: true, contrato_doc_id: "cMarcoActivo" }, gestion: { id: "gAumSinFirma", tipo: "aumento" } };
    await db.doc("ordenes_de_servicio/oAumPendRecep").set(base);
    await db.doc("ordenes_de_servicio/oAumPendVend").set(base);
    await db.doc("ordenes_de_servicio/oAumPendTardia").set(base);
  });
  const marcaAnexo = (via) => ({ gestion_id: "gAumSinFirma", contrato_id: "ALQ-9", via, por_uid: via, por_email: via + "@c.com", at: new Date() });
  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/oAumPendRecep").set({
    estado_reparacion: "ENTREGADO AL CLIENTE", receptor_nombre: "Ana Perez", firma_url: "https://x/f.png",
    entrega_anexo_sin_firma: marcaAnexo("recepcion"),
  }, { merge: true }));
  ok("anexo pendiente: recepcion entrega (30 equipos) declarando la excepcion para ESA gestion");
  await assertSucceeds(as("vendedor").doc("ordenes_de_servicio/oAumPendVend").set({
    estado_reparacion: "ENTREGADO AL CLIENTE", receptor_nombre: "Ana Perez", firma_url: "https://x/f.png",
    receptor_cedula: "8-123-456",
    entrega_anexo_sin_firma: marcaAnexo("vendedor"),
  }, { merge: true }));
  ok("anexo pendiente: el vendedor entrega (30 equipos) declarando la excepcion para ESA gestion");
  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/oAumPendTardia").set({
    estado_reparacion: "ENTREGADO AL CLIENTE", fecha_entrega: new Date("2026-12-05T17:00:00Z"),
    no_recibido: true, receptor_nombre: "Hotel", notas_entrega: "El vendedor los dejo en el hotel el 5 de diciembre",
    entrega_por_uid: "recepcion", entrega_por_email: "recepcion@c.com",
    correccion_terminal: true, correccion_terminal_at: new Date(), correccion_terminal_de: "COMPLETADO (EN OFICINA)",
    entrega_tardia: { registrada_at: new Date(), fecha_real: new Date("2026-12-05T17:00:00Z"), receptor: "Hotel",
      por_uid: "recepcion", por_email: "recepcion@c.com", movidos: [], omitidos: [] },
    entrega_anexo_sin_firma: marcaAnexo("recepcion"),
  }, { merge: true }));
  ok("anexo pendiente: la entrega tardia de recepcion tambien pasa con la marca");

  // ── Cerrar la REGULARIZACIÓN sin firma del cliente (2026-09-09) ───────────
  // Radios que el cliente tiene desde hace años: el anexo solo pone al día el
  // sistema. Mismo destino que la firma, pero solo para regularizaciones, solo
  // esos tres campos y con el uid de quien lo cierra.
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const base = { tipo: "aumento", estado: "pendiente_firma", cliente_id: "x", deleted: false,
      cierre: { aprobacion: true } };
    for (const id of ["gRegA", "gRegB", "gRegC", "gRegD"]) {
      await db.doc(`gestiones/${id}`).set({ ...base, aumento: { es_regularizacion: true, contrato_doc_id: "c1" } });
    }
    await db.doc("gestiones/gAumNormal").set({ ...base, aumento: { contrato_doc_id: "c1" } });
  });
  const cerrarSinFirma = (uid) => ({ estado: "pendiente_bodega", "cierre.firma": true,
    sin_firma: { motivo: "equipos en campo desde 2021", por_uid: uid, por_email: uid + "@c.com" } });
  await assertSucceeds(as("vendedor").doc("gestiones/gRegA").update(cerrarSinFirma("vendedor")));
  ok("sin firma: el vendedor cierra la regularización (pendiente_firma → pendiente_bodega)");
  await assertFails(as("vendedor").doc("gestiones/gAumNormal").update(cerrarSinFirma("vendedor")));
  ok("sin firma: un aumento NORMAL sigue necesitando la firma del cliente");
  await assertFails(as("vendedor").doc("gestiones/gRegB").update(cerrarSinFirma("otro")));
  ok("sin firma: no se puede firmar el cierre a nombre de otro");
  await assertFails(as("inventario").doc("gestiones/gRegC").update(cerrarSinFirma("inventario")));
  ok("sin firma: bodega no cierra regularizaciones");
  await assertFails(as("vendedor").doc("gestiones/gRegD").update({
    ...cerrarSinFirma("vendedor"), "aumento.lineas": [{ modelo: "X", cantidad: 99, precio: 1 }] }));
  ok("sin firma: no se cuelan cambios a las líneas en la misma escritura");

  // ── Aprobar la ACTUALIZACIÓN DE SERIALES = aplicarla (2026-09-09) ────────
  // Salta 'pendiente_firma': pendiente_aprobacion → pendiente_bodega directo.
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const base = { tipo: "aumento", estado: "pendiente_aprobacion", cliente_id: "x", deleted: false, cierre: {} };
    for (const id of ["gApA", "gApB", "gApC"]) {
      await db.doc(`gestiones/${id}`).set({ ...base, aumento: { es_regularizacion: true, contrato_doc_id: "c1" } });
    }
    await db.doc("gestiones/gApNormal").set({ ...base, aumento: { contrato_doc_id: "c1" } });
  });
  const aprobarYAplicar = (uid) => ({ estado: "pendiente_bodega",
    "cierre.aprobacion": true, "cierre.firma": true,
    aprobacion: { requiere: true, aprobado_por_uid: uid, aprobado_por_email: uid + "@c.com" },
    sin_firma: { motivo: "sin firma por política", por_uid: uid, por_email: uid + "@c.com" } });
  await assertSucceeds(as("gerente").doc("gestiones/gApA").update(aprobarYAplicar("gerente")));
  ok("actualizar seriales: gerencia aprueba y aplica de una vez (sin pasar por firma)");
  await assertFails(as("vendedor").doc("gestiones/gApB").update(aprobarYAplicar("vendedor")));
  ok("actualizar seriales: el vendedor NO se auto-aprueba");
  await assertFails(as("administrador").doc("gestiones/gApNormal").update(aprobarYAplicar("administrador")));
  ok("actualizar seriales: un aumento normal no salta la firma por esta puerta");

  // ── TODO reemplazo nace esperando la decisión de administración ─────────
  // El candado vivía solo en el wizard, y el wizard solo frenaba la excepción
  // (equipo propio sin garantía): un reemplazo de alquiler —la mayoría— nacía
  // en 'pendiente_bodega' y el correo salía derecho al estante. Sacar un radio
  // del inventario y mandar a buscar otro se aprueba, no se avisa.
  const solicitud = (estado) => ({ tipo: "reemplazo", estado, cliente_id: "cli1", deleted: false,
    responsable_uid: "vendedor", items: [{ serial_saliente: "8J4K02245", elegibilidad: "alquiler" }] });
  await assertSucceeds(as("vendedor").doc("gestiones/gRe1").set(solicitud("pendiente_aprobacion")));
  ok("reemplazo: el vendedor abre la solicitud y queda esperando a administración");
  await assertFails(as("vendedor").doc("gestiones/gRe2").set(solicitud("pendiente_bodega")));
  ok("reemplazo: nadie lo manda derecho a bodega saltándose la aprobación");
  await assertFails(as("administrador").doc("gestiones/gRe3").set(solicitud("en_proceso")));
  ok("reemplazo: ni siquiera un administrador lo crea ya empezado");
  // Un demo sí puede nacer en bodega: no saca nada del contrato del cliente.
  await assertSucceeds(as("vendedor").doc("gestiones/gDemo1").set({ tipo: "demo",
    estado: "pendiente_bodega", cliente_id: "cli1", deleted: false, demo: { lineas: [] } }));
  ok("reemplazo: el candado es del reemplazo — el demo sigue entrando por bodega");
  // Y la aprobación estampa el paso dado, sin arrastrar la firma con ella.
  await assertSucceeds(as("gerente").doc("gestiones/gRe1").update({ estado: "pendiente_bodega",
    "cierre.aprobacion": true,
    aprobacion: { requiere: true, motivo: "reemplazo", aprobado_por_uid: "gerente" } }));
  ok("reemplazo: gerencia aprueba y ahí sí pasa a bodega");

  // ── Reemplazo por DAÑO del cliente (2026-09-25) ──────────────────────────
  // La propuesta trae la prueba (fotos) o no nace; aprobar CON cargo la deja
  // esperando al cliente, y ese estado es solo de esta causa.
  const propDano = (fotos) => ({ tipo: "reemplazo", estado: "pendiente_aprobacion", cliente_id: "cli1", deleted: false,
    responsable_uid: "tecnico", causa: "dano_cliente",
    origen: { tipo: "taller", orden_id: "o1", tecnico_uid: "tecnico" },
    dano: { tipo: "liquido", fotos }, cobro: { requiere: true, estado: "por_aprobar" },
    items: [{ serial_saliente: "B6810431", elegibilidad: "alquiler" }] });
  await assertFails(as("tecnico").doc("gestiones/gDano0").set(propDano([])));
  ok("daño: sin fotos del daño la propuesta no nace");
  await assertSucceeds(as("tecnico").doc("gestiones/gDano1").set(propDano(["gestiones_anexos/gDano1/dano-1.jpg"])));
  ok("daño: con fotos el técnico la propone");
  await assertFails(as("vendedor").doc("gestiones/gDano1").update({ estado: "pendiente_cliente",
    "cierre.aprobacion": true, cobro: { requiere: true, monto: 250 } }));
  ok("daño: un vendedor no aprueba el cobro");
  await assertSucceeds(as("administrador").doc("gestiones/gDano1").update({ estado: "pendiente_cliente",
    "cierre.aprobacion": true, aprobacion: { requiere: true, decision: "con_cargo" },
    cobro: { requiere: true, monto: 250, estado: "por_cotizar" } }));
  ok("daño: administración aprueba CON cargo → espera al cliente");
  await assertSucceeds(as("administrador").doc("gestiones/gDano1").update({ estado: "anulada",
    anulada_motivo: "prueba", anulada_por_uid: "administrador" }));
  ok("daño: mientras espera al cliente se puede anular");
  await assertSucceeds(as("vendedor").doc("gestiones/gRe4").set(solicitud("pendiente_aprobacion")));
  await assertFails(as("administrador").doc("gestiones/gRe4").update({ estado: "pendiente_cliente",
    "cierre.aprobacion": true, cobro: { requiere: true, monto: 10 } }));
  ok("daño: 'esperando al cliente' no existe para un reemplazo que no es por daño");

  // ── Editar / anular una gestión que todavía no surtió efecto (2026-09-09) ─
  // Se corrige en el sitio mientras nadie actuó: sin derivación, sin
  // asignación y sin OS. Y quien la creó puede anular LA SUYA en esa misma
  // ventana; después, solo administración o gerencia.
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const base = { tipo: "aumento", estado: "pendiente_aprobacion", cliente_id: "x", deleted: false,
      responsable_uid: "vendedor", cierre: {}, aumento: { contrato_doc_id: "c1", lineas: [] } };
    await db.doc("gestiones/gEd1").set(base);
    await db.doc("gestiones/gEd2").set(base);
    await db.doc("gestiones/gEd3").set({ ...base, responsable_uid: "otro" });
    await db.doc("gestiones/gEd4").set(base);
    await db.doc("gestiones/gEdAsig").set({ ...base, estado: "pendiente_bodega",
      cierre: { asignacion: true }, ordenes: { programacion_id: "OS-1" } });
    await db.doc("gestiones/gEdDeriv").set({ ...base, estado: "en_proceso", cierre: { derivacion: true } });
    await db.doc("gestiones/gEdDeriv2").set({ ...base, estado: "en_proceso", cierre: { derivacion: true } });
    await db.doc("gestiones/gEdSer").set({ ...base, estado: "pendiente_bodega",
      aumento: { contrato_doc_id: "c1", seriales_asignados: [{ serial: "A1" }] } });
    await db.doc("gestiones/gEdEntreg").set({ ...base, estado: "pendiente_bodega", cierre: { entrega: true } });
  });
  const corregir = { "aumento.lineas": [{ modelo: "NX-410", cantidad: 2, precio: 25 }], notas: "corregido",
    editada: { por_uid: "vendedor", por_email: "v@c.com" } };
  await assertSucceeds(as("vendedor").doc("gestiones/gEd1").update(corregir));
  ok("editar: el vendedor corrige una gestión que todavía no surtió efecto");
  await assertFails(as("vendedor").doc("gestiones/gEdDeriv").update(corregir));
  ok("editar: con las líneas ya aplicadas al contrato, no se edita");
  await assertFails(as("vendedor").doc("gestiones/gEdAsig").update(corregir));
  ok("editar: con la OS de programación afuera, no se edita");
  await assertFails(as("vendedor").doc("gestiones/gEdSer").update(corregir));
  ok("editar: con seriales ya asignados por bodega, no se edita");
  await assertFails(as("vendedor").doc("gestiones/gEd4").update({ ...corregir, estado: "pendiente_bodega" }));
  ok("editar: no se cuela un cambio de estado en la corrección");
  await assertFails(as("contabilidad").doc("gestiones/gEd4").update(corregir));
  ok("editar: contabilidad no toca gestiones");
  const anular = (uid) => ({ estado: "anulada", anulada_motivo: "me equivoqué",
    anulada_por_uid: uid, anulada_at: new Date() });
  await assertSucceeds(as("vendedor").doc("gestiones/gEd2").update(anular("vendedor")));
  ok("anular: quien la creó anula la suya mientras siga blanda");
  await assertFails(as("vendedor").doc("gestiones/gEd3").update(anular("vendedor")));
  ok("anular: el vendedor NO anula la gestión de otro");
  await assertFails(as("vendedor").doc("gestiones/gEdDeriv2").update(anular("vendedor")));
  ok("anular: ya en proceso, el vendedor no la anula (queda para admin/gerencia)");
  await assertSucceeds(as("gerente").doc("gestiones/gEdDeriv2").update(anular("gerente")));
  ok("anular: gerencia sí anula una gestión en proceso");
  await assertFails(as("gerente").doc("gestiones/gEdEntreg").update(anular("gerente")));
  ok("anular: con los equipos ya entregados, nadie la anula");

  // ── Retirar un enlace de firma que el cliente no ha firmado (2026-09-09) ──
  // Vale igual para el contrato y para el anexo de aumento: pendiente →
  // cancelado, solo ese campo, y nunca sobre uno ya firmado.
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const base = { estado: "pendiente", contrato_doc_id: "c1", cliente_id: "x" };
    for (const id of ["fsA", "fsB", "fsC", "fsD", "fsE"]) await db.doc(`firma_solicitudes/${id}`).set(base);
    await db.doc("firma_solicitudes/fsFirmado").set({ ...base, estado: "firmado" });
    await db.doc("firma_solicitudes/fsAnexo").set({ ...base, tipo: "anexo_aumento", gestion_id: "gX" });
  });
  const cancelar = { estado: "cancelado" };
  await assertSucceeds(as("vendedor").doc("firma_solicitudes/fsA").update(cancelar));
  ok("firma: el vendedor retira un enlace pendiente");
  await assertSucceeds(as("recepcion").doc("firma_solicitudes/fsB").update(cancelar));
  ok("firma: recepción también lo retira (el botón vive donde ella trabaja)");
  await assertSucceeds(as("administrador").doc("firma_solicitudes/fsAnexo").update(cancelar));
  ok("firma: el enlace del ANEXO se retira igual que el del contrato");
  await assertFails(as("tecnico").doc("firma_solicitudes/fsC").update(cancelar));
  ok("firma: el taller no retira enlaces de firma");
  await assertFails(as("vendedor").doc("firma_solicitudes/fsFirmado").update(cancelar));
  ok("firma: un enlace YA FIRMADO no se retira");
  await assertFails(as("vendedor").doc("firma_solicitudes/fsD").update({ ...cancelar, resumen: { total_mensual: 1 } }));
  ok("firma: al retirar no se cuela ningún otro campo");

  // ── Firmante distinto al representante (2026-09-24) ──
  // El documento que lo autoriza solo apunta a SU carpeta, y sin él la
  // aceptación exige motivo escrito.
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const base = { estado: "pendiente", contrato_doc_id: "c1", cliente_id: "x" };
    for (const id of ["fsAut1", "fsAut2"]) await db.doc(`firma_solicitudes/${id}`).set(base);
    const firma = { nombre: "Otra Persona", cedula: "8-1-1", png: "data:image/png;base64,AA==", acepta: true };
    for (const id of ["fsVal1", "fsVal2", "fsVal3"]) {
      await db.doc(`firma_solicitudes/${id}`).set({ ...base, estado: "validacion", firma });
    }
    await db.doc("firma_solicitudes/fsValAut").set({ ...base, estado: "validacion",
      firma: { ...firma, autorizacion_path: "firmas_identidad/fsValAut/autorizacion-1.pdf" } });
  });
  const anon = testEnv.unauthenticatedContext().firestore();
  const firmaCon = (path) => ({ estado: "firmado", firma: { nombre: "Otra Persona", cedula: "8-1-1",
    png: "data:image/png;base64,AA==", acepta: true, autorizacion_path: path, autorizacion_tipo: "poder" } });
  await assertSucceeds(anon.doc("firma_solicitudes/fsAut1").update(firmaCon("firmas_identidad/fsAut1/autorizacion-1727200000000.pdf")));
  ok("firma: el firmante adjunta su autorización en la carpeta de SU solicitud");
  await assertFails(anon.doc("firma_solicitudes/fsAut2").update(firmaCon("firmas_identidad/OTRA/autorizacion-1.pdf")));
  ok("firma: la autorización no puede apuntar a la carpeta de otra solicitud");
  const aceptar = { estado: "aceptado", validado_por_uid: "gerente", validado_at: new Date(), actualizar_ficha: false };
  await assertFails(as("gerente").doc("firma_solicitudes/fsVal1").update(aceptar));
  ok("firma: sin autorización, aceptar SIN motivo se rechaza");
  await assertFails(as("gerente").doc("firma_solicitudes/fsVal2").update({ ...aceptar, validacion_motivo: "ok" }));
  ok("firma: sin autorización, un motivo de trámite (<10) no basta");
  await assertSucceeds(as("gerente").doc("firma_solicitudes/fsVal3").update({ ...aceptar, validacion_motivo: "Consta como presidente en el registro público" }));
  ok("firma: sin autorización, con motivo escrito sí se acepta");
  await assertSucceeds(as("administrador").doc("firma_solicitudes/fsValAut").update(aceptar));
  ok("firma: con autorización adjunta, el motivo es opcional");

  // ── QC: los cuatro huecos de la auditoría del 2026-08-04 ──────────────────
  const COMPLETADO = "COMPLETADO (EN OFICINA)";
  const seedOrden = (id, data) => testEnv.withSecurityRulesDisabled(async (ctx) => {
    await ctx.firestore().doc("ordenes_de_servicio/" + id).set({
      estado_reparacion: COMPLETADO, tipo_de_servicio: "REPARACIÓN", qc_requerido: true, ...data });
  });

  // A1 — el candado se apagaba en DOS escrituras: primero qc_requerido:false
  // con el estado intacto, después la entrega (la regla lee resource.data, ya
  // sin la marca). Ahora la marca solo puede encenderse.
  await seedOrden("qcA1", {});
  await assertFails(as("tecnico").doc("ordenes_de_servicio/qcA1").set({ qc_requerido: false }, { merge: true }));
  ok("qc: qc_requerido NO se puede apagar (cierra el bypass de dos escrituras)");
  await assertSucceeds(as("tecnico").doc("ordenes_de_servicio/qcA1").set({ observaciones: "x" }, { merge: true }));
  ok("qc: el guard no estorba a los demás campos de la orden");
  // La excepción legítima: una ENTRADA completa con qcRequerido:false.
  await seedOrden("qcA1Ent", { tipo_de_servicio: "ENTRADA" });
  await assertSucceeds(as("tecnico").doc("ordenes_de_servicio/qcA1Ent").set({ qc_requerido: false }, { merge: true }));
  ok("qc: ENTRADA sí puede completar con qc_requerido:false (cierra sin entrega)");

  // A1bis — el mismo bypass en UN write: completar desactivando el control.
  // qcRequeridoNoSeApaga mira el doc PREVIO (que aún no traía la marca), así
  // que hacía falta exigirla en la propia transición a COMPLETADO.
  await seedOrden("qcA1uno", { estado_reparacion: "ASIGNADO", qc_requerido: false });
  await assertFails(as("tecnico").doc("ordenes_de_servicio/qcA1uno")
    .set({ estado_reparacion: COMPLETADO, qc_requerido: false }, { merge: true }));
  ok("qc: no se puede completar desactivando el control en el mismo write");
  await assertSucceeds(as("tecnico").doc("ordenes_de_servicio/qcA1uno")
    .set({ estado_reparacion: COMPLETADO, qc_requerido: true }, { merge: true }));
  ok("qc: completar con la marca encendida (completeOrder) pasa");
  await seedOrden("qcA1unoEnt", { estado_reparacion: "ASIGNADO", tipo_de_servicio: "ENTRADA", qc_requerido: false });
  await assertSucceeds(as("tecnico").doc("ordenes_de_servicio/qcA1unoEnt")
    .set({ estado_reparacion: COMPLETADO, qc_requerido: false }, { merge: true }));
  ok("qc: una ENTRADA sí completa sin marca (cierra sin entrega)");
  // Las completadas ANTES del corte no tienen la marca y se siguen editando.
  await seedOrden("qcA1legacy", { qc_requerido: false });
  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/qcA1legacy")
    .set({ observaciones: "edición sobre legacy" }, { merge: true }));
  ok("qc: las completadas legacy (sin marca) se siguen editando");

  // A2 — "aprobado" con checklist vacío: la exigencia vivía solo en el botón.
  await seedOrden("qcA2", {});
  await assertFails(as("jefe_taller").doc("ordenes_de_servicio/qcA2")
    .set({ qc: { resultado: "aprobado", tipo: "reparacion", checklist: {} } }, { merge: true }));
  ok("qc: aprobar con checklist vacío se rechaza");
  await assertFails(as("jefe_taller").doc("ordenes_de_servicio/qcA2")
    .set({ qc: { resultado: "aprobado", tipo: "programacion",
      checklist: { a: "ok", b: "ok", c: "ok", d: "ok", e: "ok" } } }, { merge: true }));
  ok("qc: programación exige sus 6 ítems (5 no alcanzan: falta la SIM)");
  await assertFails(as("jefe_taller").doc("ordenes_de_servicio/qcA2")
    .set({ qc: { resultado: "aprobado", tipo: "reparacion",
      checklist: { a: "ok", b: "ok", c: "na", d: "ok" } } }, { merge: true }));
  ok("qc: reparación con los 4 ítems de antes ya no alcanza (falta la SIM)");
  await assertSucceeds(as("jefe_taller").doc("ordenes_de_servicio/qcA2")
    .set({ qc: { resultado: "aprobado", tipo: "reparacion",
      checklist: { a: "ok", b: "ok", c: "na", d: "ok", e: "na" } } }, { merge: true }));
  ok("qc: reparación con sus 5 ítems se aprueba");

  // A3 — la reversa exigía qc.resultado='rechazado' en request.resource, pero
  // un `merge` arrastra el rechazo VIEJO: cualquier rol devolvía la orden al
  // técnico sin nueva pasada. Ahora el write tiene que TOCAR qc.
  await seedOrden("qcA3", { qc: { resultado: "rechazado" } });
  await assertFails(as("recepcion").doc("ordenes_de_servicio/qcA3")
    .set({ observaciones: "y", estado_reparacion: "ASIGNADO" }, { merge: true }));
  ok("qc: un rechazo viejo ya no permite devolver la orden a ASIGNADO");
  await assertSucceeds(as("jefe_taller").doc("ordenes_de_servicio/qcA3")
    .set({ estado_reparacion: "ASIGNADO",
      qc: { resultado: "rechazado", tipo: "reparacion", motivos: ["gps"] } }, { merge: true }));
  ok("qc: el jefe de taller sí rechaza y devuelve la orden en el mismo write");

  // A4 — el QC aprobado cubre los equipos que había al firmar: agregar un
  // batch después lo caduca. equipos_n ausente = firmado antes del cambio.
  await seedOrden("qcA4", { equipos: [{ s: 1 }, { s: 2 }],
    qc: { resultado: "aprobado", equipos_n: 2 } });
  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/qcA4")
    .set({ estado_reparacion: "ENTREGADO AL CLIENTE" }, { merge: true }));
  ok("qc: con el conteo de equipos intacto la entrega pasa");
  await seedOrden("qcA4b", { equipos: [{ s: 1 }, { s: 2 }, { s: 3 }],
    qc: { resultado: "aprobado", equipos_n: 2 } });
  await assertFails(as("recepcion").doc("ordenes_de_servicio/qcA4b")
    .set({ estado_reparacion: "ENTREGADO AL CLIENTE" }, { merge: true }));
  ok("qc: agregar equipos después de aprobar CADUCA el QC y bloquea la entrega");
  await seedOrden("qcA4c", { equipos: [{ s: 1 }], qc: { resultado: "aprobado" } });
  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/qcA4c")
    .set({ estado_reparacion: "ENTREGADO AL CLIENTE" }, { merge: true }));
  ok("qc: las aprobadas sin equipos_n (corte legacy) siguen entregándose");

  // ── equipos_descartados: registro de radios que el QC declaró inservibles ─
  // Escribe quien firma QC (jefe_taller/admin), NO puedeGestionarSeriales():
  // jefe_taller no está en esa lista y es precisamente quien descarta. Lee
  // cualquier autenticado porque la alerta al teclear un serial tiene que salir
  // en todos los puntos de captura — el primero, bodega.
  await assertSucceeds(as("jefe_taller").doc("equipos_descartados/ABC123")
    .set({ serial_norm: "ABC123", motivo: "placa quemada", revocado: false }));
  ok("descartados: jefe_taller registra un descarte");
  await assertSucceeds(as("administrador").doc("equipos_descartados/ABC124").set({ serial_norm: "ABC124" }));
  ok("descartados: admin también");
  // Cierre de ENTRADA (2026-09-03): recepción/técnicos registran los descartes
  // marcados en la revisión — pero SOLO escrituras que dejan el descarte
  // vigente (revocado:false explícito). Revocar sigue siendo jefe_taller/admin.
  for (const r of ["tecnico", "tecnico_operativo", "recepcion"]) {
    await assertSucceeds(as(r).doc("equipos_descartados/ent_" + r)
      .set({ serial_norm: "ENT1", motivo: "no enciende", revocado: false }));
    await assertFails(as(r).doc("equipos_descartados/bad_" + r).set({ serial_norm: "X" }));
    await assertFails(as(r).doc("equipos_descartados/ent_" + r)
      .set({ revocado: true, revocado_motivo: "sí servía" }, { merge: true }));
  }
  ok("descartados: recepción/técnicos registran (cierre de ENTRADA) pero NO revocan ni omiten revocado");
  // Bodega (inventario) registra descartes desde Almacén · Descartados
  // (auditoría UX 2026-09-28: antes se le mandaba a una página sin alta),
  // con la misma condición que recepción/técnicos: nunca revoca.
  await assertSucceeds(as("inventario").doc("equipos_descartados/ent_inventario")
    .set({ serial_norm: "INV1", revocado: false }));
  await assertFails(as("inventario").doc("equipos_descartados/bad_inventario").set({ serial_norm: "X" }));
  await assertFails(as("inventario").doc("equipos_descartados/ent_inventario")
    .set({ serial_norm: "INV1", revocado: true }, { merge: true }));
  ok("descartados: inventario registra (Almacén · Descartados) pero NO revoca");
  for (const r of ["vendedor", "vista"]) {
    await assertFails(as(r).doc("equipos_descartados/bad_" + r).set({ serial_norm: "X", revocado: false }));
  }
  ok("descartados: vendedor/vista siguen sin poder descartar");
  // Bodega (rol inventario) es la que MÁS necesita leerlo antes de recibir.
  for (const r of ["inventario", "tecnico", "recepcion", "vista"]) {
    await assertSucceeds(as(r).doc("equipos_descartados/ABC123").get());
  }
  ok("descartados: lectura abierta a todo autenticado (la alerta es para bodega y taller)");
  await assertSucceeds(as("jefe_taller").doc("equipos_descartados/ABC123")
    .set({ revocado: true, revocado_motivo: "sí servía" }, { merge: true }));
  ok("descartados: revocar es un update, no un borrado (la traza se conserva)");
  await assertFails(as("jefe_taller").doc("equipos_descartados/ABC124").delete());
  await assertFails(as("inventario").doc("equipos_descartados/ABC124").delete());
  await assertSucceeds(as("administrador").doc("equipos_descartados/ABC124").delete());
  ok("descartados: delete solo admin — desde la UI se revoca, nunca se borra");

  // ── pendiente_snooze: posponer desde la bandeja del home ──────────────────
  // El posponer escribe EN el documento fuente (orden o unidad del pool) SIN
  // regla nueva: viaja por los caminos de update existentes. Estos casos
  // congelan ese supuesto — si un refactor de reglas lo rompe, la bandeja
  // falla en producción sin que ningún test unitario lo vea.
  const SNZ = { pendiente_snooze: { hasta: "2027-01-01T00:00:00.000Z", motivo: "cliente recibe el lunes", por_email: "x@y.com" } };
  await seedOrden("snzEnt", {});   // COMPLETADO — la cola "listas para entregar" (recepción)
  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/snzEnt").set(SNZ, { merge: true }));
  ok("snooze: recepción pospone una orden COMPLETADA (cola de entrega)");
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await ctx.firestore().doc("ordenes_de_servicio/snzEst").set({ estado_reparacion: "ASIGNADO" });
  });
  await assertSucceeds(as("jefe_taller").doc("ordenes_de_servicio/snzEst").set(SNZ, { merge: true }));
  ok("snooze: jefe_taller pospone una orden ASIGNADA (sin movimiento)");
  await assertFails(as("inventario").doc("ordenes_de_servicio/snzEst").set(SNZ, { merge: true }));
  ok("snooze: inventario NO puede posponer órdenes (no es rol de órdenes)");
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await ctx.firestore().doc("equipos_pool/snzU1").set({ estado: "devuelto_revision", serial_norm: "SNZ111" });
  });
  await assertSucceeds(as("recepcion").doc("equipos_pool/snzU1").set(SNZ, { merge: true }));
  ok("snooze: recepción pospone una unidad del pool (puedeGestionarSeriales)");
  await assertFails(as("jefe_taller").doc("equipos_pool/snzU1").set(SNZ, { merge: true }));
  ok("snooze: jefe_taller NO escribe el pool — por eso la cuarentena no ofrece posponer");
  // "En curso" (dueño del pendiente = EL ROL, decisión 2026-08-21): mismo
  // camino de update que el snooze, campo pendiente_curso. Inventario es la
  // audiencia de la cuarentena y puede marcar/soltar unidades del pool.
  const CUR = { pendiente_curso: { por_email: "jose.solis@cecomunica.com", at: "2026-08-21T12:00:00.000Z" } };
  await assertSucceeds(as("inventario").doc("equipos_pool/snzU1").set(CUR, { merge: true }));
  ok("curso: inventario marca 'en curso' una unidad de cuarentena (dueño = rol)");

  // ── cotizaciones: umbral de envío ENFORCED (antes solo-UI) ────────────────
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.doc("empresa/config").set({ cotizacion_descuento_max_pct: 15, cotizacion_total_max: 5000 });
    await db.doc("cotizaciones/cDentro").set({ estado: "borrador", creado_por_uid: "vendedor", total: 1200, descuentoPct: 10 });
    await db.doc("cotizaciones/cFuera").set({ estado: "borrador", creado_por_uid: "vendedor", total: 9000, descuentoPct: 0 });
    await db.doc("cotizaciones/cAprobada").set({ estado: "aprobada", creado_por_uid: "vendedor", total: 9000, descuentoPct: 0, fecha_aprobacion: new Date() });
    // Flag estampado por la app (auditoría A10): totales DENTRO de umbral pero
    // con descuento por línea fuera — rules no puede recorrer renglones, así
    // que manda requiere_aprobacion.
    await db.doc("cotizaciones/cLinea").set({ estado: "borrador", creado_por_uid: "vendedor", total: 4900, descuentoPct: 0, requiere_aprobacion: true });
    await db.doc("cotizaciones/cFlagOk").set({ estado: "borrador", creado_por_uid: "vendedor", total: 1200, descuentoPct: 10, requiere_aprobacion: false });
  });
  await assertSucceeds(as("vendedor").doc("cotizaciones/cDentro").set({ estado: "enviada" }, { merge: true }));
  ok("cotizaciones: vendedor envía la suya dentro de política");
  await assertFails(as("vendedor").doc("cotizaciones/cFuera").set({ estado: "enviada" }, { merge: true }));
  ok("cotizaciones: envío fuera de política bloqueado para vendedor");
  await assertSucceeds(as("vendedor").doc("cotizaciones/cAprobada").set({ estado: "enviada" }, { merge: true }));
  ok("cotizaciones: con aprobación previa el dueño sí puede marcar enviada");
  await assertFails(as("gerente").doc("cotizaciones/cFuera").set({ estado: "enviada" }, { merge: true }));
  ok("cotizaciones: gerente ya NO aprueba comerciales (D11, 2026-10-01): no envía fuera de política");
  await assertFails(as("vendedor").doc("cotizaciones/cLinea").set({ estado: "enviada" }, { merge: true }));
  ok("cotizaciones: requiere_aprobacion=true bloquea el envío directo (descuento por línea)");
  await assertSucceeds(as("vendedor").doc("cotizaciones/cFlagOk").set({ estado: "enviada" }, { merge: true }));
  ok("cotizaciones: flag en false no estorba el envío dentro de política");
  await assertFails(as("gerente").doc("cotizaciones/cLinea").set({ estado: "enviada" }, { merge: true }));
  ok("cotizaciones: gerente tampoco envía con el flag de aprobación (D11)");

  // ── Respuesta del cliente desde el enlace público (2026-09-28) ────────────
  // La escribe solo responderCotizacionPublica (admin SDK). El espejo se lee
  // por id sin sesión, pero no se lista: guarda el código del enlace.
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.doc("cotizaciones/cResp").set({ estado: "enviada", creado_por_uid: "vendedor", total: 100, descuentoPct: 0 });
    await db.doc("cotizacion_verificaciones/cResp").set({ code: "abc123def456", estado: "enviada" });
  });
  await assertFails(as("vendedor").doc("cotizaciones/cResp").set({ respuesta_cliente: { respuesta: "aceptada", nombre: "X" } }, { merge: true }));
  await assertFails(as("administrador").doc("cotizaciones/cResp").set({ respuesta_cliente: { respuesta: "aceptada", nombre: "X" } }, { merge: true }));
  await assertSucceeds(as("vendedor").doc("cotizaciones/cResp").set({ intro: "hola" }, { merge: true }));
  ok("cotizaciones: respuesta_cliente no la escribe el navegador (ni admin); el resto del doc sí");
  const anonCot = testEnv.unauthenticatedContext().firestore();
  await assertSucceeds(anonCot.doc("cotizacion_verificaciones/cResp").get());
  await assertFails(anonCot.collection("cotizacion_verificaciones").get());
  await assertFails(anonCot.doc("cotizacion_verificaciones/cResp").set({ estado: "convertida" }, { merge: true }));
  ok("cotizacion_verificaciones: get anónimo sí; list y escritura anónimos no");

  // ── contadores: correlativos de cotizaciones y contratos ──────────────────
  // El número de contrato se RESERVA en contadores/contratos_{TIPO}_{YYYYMMDD}
  // (contratosService.reservarSufijo). Si las reglas bloquearan a quien crea
  // contratos, guardar reventaría con permission-denied.
  for (const r of ["administrador","vendedor","recepcion","gerente","jefe_taller"]) {
    await assertSucceeds(as(r).doc(`contadores/contratos_ALQ_2026072${ROLES.indexOf(r)}`).set({ seq: 1 }));
  }
  ok("contadores: los roles que crean contratos pueden reservar el sufijo");
  await assertSucceeds(as("administrador").doc("contadores/contratos_ALQ_20260728").set({ seq: 2 }, { merge: true }));
  ok("contadores: el incremento (update) pasa");
  for (const r of ["inventario","contabilidad","vista"]) {
    await assertFails(as(r).doc(`contadores/contratos_ALQ_bad_${r}`).set({ seq: 1 }));
  }
  ok("contadores: inventario/contabilidad/vista NO escriben correlativos");
  await assertFails(as("administrador").doc("contadores/contratos_ALQ_20260728").delete());
  ok("contadores: nadie borra un contador (borrarlo recicla números)");

  // ── Regresión: flujos que DEBEN seguir abiertos ───────────────────────────
  await assertSucceeds(as("tecnico").doc("inventario_piezas/p1").set({ cantidad: 3 }));
  await assertSucceeds(as("tecnico").doc("analytics_piezas_modelo/a1").set({ usos: 1 }));
  await assertSucceeds(as("recepcion").doc("poc_devices/d1").set({ x: 1 }));
  await assertSucceeds(as("vendedor").doc("clientes/cli1").set({ nombre: "X" }));
  ok("REGRESIÓN: inventario_piezas/analytics/poc_devices/clientes siguen abiertos");

  // ── uso_diario: contadores de páginas vistas (2026-09-30) ─────────────────
  await assertSucceeds(as("tecnico").doc("uso_diario/2026-09-30")
    .set({ fecha: "2026-09-30", paginas: { "ordenes/index": 1 }, usuarios: { tecnico: { "ordenes/index": 1 } } }, { merge: true }));
  await assertSucceeds(as("vendedor").doc("uso_diario/2026-09-30")
    .set({ paginas: { "clientes/centro": 1 } }, { merge: true }));
  ok("uso_diario: cualquier usuario con sesión suma su página vista");
  await assertFails(as("tecnico").doc("uso_diario/2026-09-30").get());
  await assertSucceeds(as("administrador").doc("uso_diario/2026-09-30").get());
  ok("uso_diario: solo admin lo lee");
  await assertFails(as("tecnico").doc("uso_diario/2026-09-30").set({ otra: 1 }, { merge: true }));
  await assertFails(as("tecnico").doc("uso_diario/no-es-fecha").set({ paginas: {} }));
  await assertFails(as("administrador").doc("uso_diario/2026-09-30").delete());
  ok("uso_diario: sin campos ajenos, id = fecha, nadie borra");

  // ── inventario_piezas/{id}/kardex: cada ajuste ±N con motivo (P2 Almacén,
  // auditoría UX 2026-09-28). Lo escribe quien ajusta; nunca se edita ni borra.
  await assertSucceeds(as("inventario").doc("inventario_piezas/p1/kardex/k1")
    .set({ delta: 5, antes: 3, despues: 8, motivo: "compra", por: "inventario" }));
  await assertSucceeds(as("tecnico").doc("inventario_piezas/p1/kardex/k1").get());
  await assertFails(as("inventario").doc("inventario_piezas/p1/kardex/k1").set({ delta: 6 }, { merge: true }));
  await assertFails(as("administrador").doc("inventario_piezas/p1/kardex/k1").delete());
  ok("kardex de piezas: se registra y se lee; no se edita ni se borra");
  // Alta de PoC solo admin/recepción (auditoría UX 2026-09-28, T4); el update sigue abierto.
  for (const r of ["vendedor", "tecnico", "gerente", "vista"]) {
    await assertFails(as(r).doc(`poc_devices/nuevo_${r}`).set({ x: 1 }));
  }
  await assertSucceeds(as("administrador").doc("poc_devices/nuevo_admin").set({ x: 1 }));
  await assertSucceeds(as("tecnico").doc("poc_devices/d1").set({ x: 2 }, { merge: true }));
  ok("poc_devices: create solo admin/recepción; update abierto");

  // ── H8 (propuesta Almacén/Finanzas 2026-08): candados de facturación ──────
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.doc("contratos/cFact").set({ estado: "activo", facturacion_estado: "pendiente", notas: "" });
    await db.doc("empresa/facturacion_config").set({ auto_activar: false });
    await db.doc("empresa/estado_de_reparacion").set({ x: 1 });
    await db.doc("clientes/cliQbo").set({ nombre: "Y" });
    await db.doc("inventario_piezas/pPrecio").set({ cantidad: 1, precio_venta: 10 });
    await db.doc("inventario_piezas/pDel").set({ cantidad: 0 });
  });

  // contratos: los campos de facturación son del callable/las CF, no del cliente.
  for (const r of ["vendedor", "recepcion", "administrador"]) {
    await assertFails(as(r).doc("contratos/cFact").set({ facturacion_estado: "activa" }, { merge: true }));
    await assertFails(as(r).doc("contratos/cFact").set({ entrega_confirmada: true }, { merge: true }));
    await assertFails(as(r).doc("contratos/cFact").set({ facturable: false }, { merge: true }));
  }
  ok("contratos: facturacion_estado/entrega_confirmada/facturable bloqueados al cliente");
  await assertSucceeds(as("vendedor").doc("contratos/cFact").set({ notas: "edición normal" }, { merge: true }));
  ok("contratos: la edición normal (sin campos CF) sigue pasando");

  // empresa/facturacion_config: toggles de auto-activación/alertas por rol.
  await assertFails(as("tecnico").doc("empresa/facturacion_config").set({ auto_activar: true }, { merge: true }));
  await assertFails(as("vendedor").doc("empresa/facturacion_config").set({ alertas_off: true }, { merge: true }));
  await assertSucceeds(as("contabilidad").doc("empresa/facturacion_config").set({ auto_activar: true }, { merge: true }));
  await assertSucceeds(as("administrador").doc("empresa/facturacion_config").set({ alertas_off: true }, { merge: true }));
  ok("empresa: facturacion_config solo admin/contabilidad");
  // Auditoría UX 2026-09-28 (T4): el resto de empresa/* pasó a solo admin,
  // salvo IPs (recepción/ventas amplían la lista al crear clientes y lotes).
  await assertFails(as("recepcion").doc("empresa/estado_de_reparacion").set({ x: 2 }, { merge: true }));
  await assertFails(as("vendedor").doc("empresa/config").set({ itbms_rate: 0 }, { merge: true }));
  await assertFails(as("contabilidad").doc("empresa/backfills_estado").set({ x: 1 }, { merge: true }));
  await assertSucceeds(as("administrador").doc("empresa/estado_de_reparacion").set({ x: 3 }, { merge: true }));
  ok("empresa: el resto de docs solo lo escribe admin");
  await assertSucceeds(as("recepcion").doc("empresa/IPs").set({ list: ["a.cecomunica.net"] }, { merge: true }));
  await assertSucceeds(as("vendedor").doc("empresa/IPs").set({ list: ["b.cecomunica.net"] }, { merge: true }));
  ok("empresa: IPs sigue abierto al staff (alta de clientes y lotes)");

  // clientes: el vínculo QBO decide a quién se factura.
  await assertFails(as("vendedor").doc("clientes/cliQbo").set({ qbo_customer_id: "99" }, { merge: true }));
  await assertSucceeds(as("contabilidad").doc("clientes/cliQbo").set({ qbo_customer_id: "99", qbo_customer_name: "Q" }, { merge: true }));
  ok("clientes: qbo_customer_* solo admin/contabilidad");

  // clientes: candado de IDENTIDAD (F3 kit de formularios, 2026-09-03) — los
  // campos que definen quién es el cliente y cómo se factura, solo
  // admin/recepción/gerente. El CONTACTO sigue abierto: upsertContacto y el
  // acuse de devolución escriben teléfono/email/email_acuses desde otros roles.
  await assertFails(as("vendedor").doc("clientes/cliQbo").set({ nombre: "Z" }, { merge: true }));
  await assertFails(as("tecnico").doc("clientes/cliQbo").set({ representante: "Rep Nuevo" }, { merge: true }));
  await assertFails(as("vendedor").doc("clientes/cliQbo").set({ vendedor_asignado: "yo" }, { merge: true }));
  await assertFails(as("jefe_taller").doc("clientes/cliQbo").set({ itbms_exento: true }, { merge: true }));
  // Qué documento presenta el representante (cédula o pasaporte) define a quién
  // se le atribuye el contrato: es identidad, no contacto (2026-09-18).
  await assertFails(as("tecnico").doc("clientes/cliQbo").set({ representante_doc_tipo: "pasaporte" }, { merge: true }));
  await assertSucceeds(as("recepcion").doc("clientes/cliQbo").set({ representante: "Rep Nuevo", representante_cedula: "8-1-1", representante_doc_tipo: "cedula" }, { merge: true }));
  await assertSucceeds(as("gerente").doc("clientes/cliQbo").set({ activo: false }, { merge: true }));
  await assertSucceeds(as("administrador").doc("clientes/cliQbo").set({ nombre: "Z2", nombre_norm: "z2" }, { merge: true }));
  await assertSucceeds(as("tecnico").doc("clientes/cliQbo").set({ email_acuses: "a@b.com" }, { merge: true }));
  await assertSucceeds(as("vendedor").doc("clientes/cliQbo").set({ telefono: "6000-0000", direccion: "PTY" }, { merge: true }));
  ok("clientes: identidad solo admin/recepción/gerente; contacto sigue abierto");

  // clientes/historial: lo escribe SOLO el trigger (Admin SDK) — inmutable
  // desde el cliente; documentos (subcolección hermana) sigue abierta.
  await assertFails(as("administrador").doc("clientes/cliQbo/historial/h1").set({ tipo: "edicion" }));
  await assertSucceeds(as("vendedor").doc("clientes/cliQbo/historial/h1").get());
  await assertSucceeds(as("recepcion").doc("clientes/cliQbo/documentos/d1").set({ tipo: "otro" }));
  ok("clientes: historial solo-lectura desde el cliente; documentos abierto");

  // clientes: delete FÍSICO solo admin (la UI soft-borra con deleted:true).
  await assertSucceeds(as("vendedor").doc("clientes/cliDel").set({ nombre: "temporal" }));
  await assertFails(as("recepcion").doc("clientes/cliDel").delete());
  await assertFails(as("vendedor").doc("clientes/cliDel").delete());
  await assertSucceeds(as("administrador").doc("clientes/cliDel").delete());
  ok("clientes: delete físico solo admin; el alta sigue abierta a todo el staff");

  // inventario_piezas: stock abierto (flujo de órdenes), precio/QBO por rol.
  await assertFails(as("tecnico").doc("inventario_piezas/pPrecio").set({ precio_venta: 99 }, { merge: true }));
  await assertSucceeds(as("tecnico").doc("inventario_piezas/pPrecio").set({ cantidad: 2 }, { merge: true }));
  await assertSucceeds(as("contabilidad").doc("inventario_piezas/pPrecio").set({ precio_venta: 99 }, { merge: true }));
  await assertSucceeds(as("inventario").doc("inventario_piezas/pPrecio").set({ costo_unitario: 5 }, { merge: true }));
  await assertFails(as("tecnico").doc("inventario_piezas/pDel").delete());
  await assertSucceeds(as("administrador").doc("inventario_piezas/pDel").delete());
  ok("inventario_piezas: precio/costo/QBO gated; stock sigue abierto; delete solo admin");

  // facturacion_avisos (bandeja "Facturación pendiente", 2026-09-04): lo crea
  // solo el servidor; recepción/admin/gerente/contabilidad marcan pasos,
  // descartan o piden reenvío sobre campos acotados; el historial solo crece.
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await ctx.firestore().doc("facturacion_avisos/av1").set({
      tipo: "renovacion_activa", estado: "pendiente", cliente_nombre: "X",
      pasos: { qbo: { aplica: true, hecho: false }, poc: { aplica: true, hecho: false } },
      historial: [{ accion: "creado" }], correo: { mail_queue_id: "m1", status: "sent" },
    });
  });
  // Need-to-know (Alberto 2026-09-04): gerente tampoco lee información de facturación.
  for (const r of ["vendedor", "tecnico", "inventario", "vista", "jefe_taller", "gerente"]) {
    await assertFails(as(r).doc("facturacion_avisos/av1").get());
    await assertFails(as(r).doc("facturacion_avisos/av1").set({ estado: "hecho" }, { merge: true }));
  }
  ok("facturacion_avisos: vendedor/técnico/inventario/vista/jefe_taller/gerente no leen ni escriben");
  for (const r of ["recepcion", "administrador", "contabilidad"]) {
    await assertSucceeds(as(r).doc("facturacion_avisos/av1").get());
  }
  await assertSucceeds(as("recepcion").doc("facturacion_avisos/av1").set({
    pasos: { qbo: { aplica: true, hecho: true, por_email: "b@x" }, poc: { aplica: true, hecho: false } },
    historial: [{ accion: "creado" }, { accion: "qbo_hecho" }],
    updated_at: 1,
  }, { merge: true }));
  ok("facturacion_avisos: recepción marca un paso (campos acotados + historial crece)");
  await assertSucceeds(as("contabilidad").doc("facturacion_avisos/av1").set({ reenvio_solicitado: { por_email: "c@x" } }, { merge: true }));
  ok("facturacion_avisos: contabilidad puede pedir reenvío del correo");
  await assertFails(as("recepcion").doc("facturacion_avisos/av1").set({ cliente_nombre: "otro" }, { merge: true }));
  await assertFails(as("recepcion").doc("facturacion_avisos/av1").set({ correo: { mail_queue_id: "hack" } }, { merge: true }));
  await assertFails(as("recepcion").doc("facturacion_avisos/av1").set({ resumen: { mensual: 1 } }, { merge: true }));
  ok("facturacion_avisos: el navegador NO toca cliente/correo/resumen (solo el servidor)");
  await assertFails(as("recepcion").doc("facturacion_avisos/av1").set({ historial: [] }, { merge: true }));
  await assertFails(as("administrador").doc("facturacion_avisos/av1").set({ estado: "inventado" }, { merge: true }));
  ok("facturacion_avisos: historial no se recorta; estado fuera del catálogo rebota");
  await assertFails(as("administrador").doc("facturacion_avisos/nuevo").set({ tipo: "x", estado: "pendiente" }));
  await assertFails(as("administrador").doc("facturacion_avisos/av1").delete());
  ok("facturacion_avisos: ni admin crea ni borra desde el navegador");

  // ── Bloque `comision` (PLAN_COMISIONES.md F2) ─────────────────────────────
  // Liberar una comisión es otra decisión (y otra plata) que marcar un paso de
  // facturación: es de administración y contabilidad, no de recepción. Y lo
  // que los triggers derivan —firma, entrega, base, vendedor— no se edita a
  // mano: si se pudiera, "listo para pago" volvería a ser un palomeo.
  const FIRMA = { aplica: true, hecho: true, motivo: null };
  const ENTREGA = { aplica: false, hecho: false, motivo: "renovación: los equipos ya están en el cliente" };
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await ctx.firestore().doc("facturacion_avisos/avc").set({
      tipo: "renovacion_activa", estado: "pendiente", cliente_nombre: "X",
      pasos: { qbo: { aplica: true, hecho: true }, poc: { aplica: true, hecho: true } },
      historial: [{ accion: "creado" }],
      comision: {
        aplica: true, estado: "esperando", vendedor_email: "karla@x", base: 75, base_de: "mensual",
        porcentaje: null, monto: null, regla_id: null,
        requisitos: { firma: FIRMA, entrega: ENTREGA, pago: { aplica: true, hecho: false, factura: null } },
        periodo: null, liberada_por: null, liberada_at: null, nota: null,
      },
    });
  });
  const pagoHecho = { aplica: true, hecho: true, factura: "1234" };
  for (const r of ["administrador", "contabilidad"]) {
    await assertSucceeds(as(r).doc("facturacion_avisos/avc").set({
      comision: { requisitos: { firma: FIRMA, entrega: ENTREGA, pago: pagoHecho }, estado: "listo" },
      historial: [{ accion: "creado" }, { accion: "pago_" + r }],
    }, { merge: true }));
  }
  ok("comision: administración y contabilidad marcan el pago y la dejan 'listo'");
  // Con un valor DISTINTO: un write idéntico no aparece en affectedKeys()
  // (diff() compara valores), así que repetir lo mismo no probaría nada.
  await assertFails(as("recepcion").doc("facturacion_avisos/avc").set({
    comision: {
      requisitos: { firma: FIRMA, entrega: ENTREGA, pago: { aplica: true, hecho: true, factura: "9999" } },
      estado: "listo",
    },
  }, { merge: true }));
  ok("comision: recepción NO la toca (marca facturación, no libera comisiones)");
  await assertSucceeds(as("administrador").doc("facturacion_avisos/avc").set({
    comision: {
      requisitos: { firma: FIRMA, entrega: ENTREGA, pago: pagoHecho },
      estado: "pagada", periodo: "2026-09", liberada_por: "zuleika@x", liberada_at: 1,
    },
  }, { merge: true }));
  ok("comision: cerrar el período deja quién y cuándo");
  // Lo derivado, intocable.
  await assertFails(as("administrador").doc("facturacion_avisos/avc").set({
    comision: { base: 9999 },
  }, { merge: true }));
  await assertFails(as("administrador").doc("facturacion_avisos/avc").set({
    comision: { vendedor_email: "yo@x" },
  }, { merge: true }));
  await assertFails(as("administrador").doc("facturacion_avisos/avc").set({
    comision: { requisitos: { firma: { aplica: true, hecho: true, motivo: null }, entrega: { aplica: true, hecho: true, motivo: null }, pago: pagoHecho } },
  }, { merge: true }));
  await assertFails(as("contabilidad").doc("facturacion_avisos/avc").set({
    comision: { aplica: false },
  }, { merge: true }));
  ok("comision: base, vendedor, aplica y los requisitos derivados NO se editan a mano");
  await assertFails(as("administrador").doc("facturacion_avisos/avc").set({
    comision: { estado: "inventado" },
  }, { merge: true }));
  ok("comision: un estado fuera del catálogo rebota");

  // La forma EXACTA que manda facturacionAvisosService: update() con rutas
  // punteadas, no set()+merge. affectedKeys() devuelve la clave de primer
  // nivel ('comision'), así que la allowlist y el guard aplican igual — pero
  // eso hay que verificarlo, no suponerlo.
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await ctx.firestore().doc("facturacion_avisos/avd").set({
      tipo: "contrato_activo", estado: "hecho", cliente_nombre: "Y",
      pasos: { qbo: { aplica: true, hecho: true }, poc: { aplica: true, hecho: true } },
      historial: [{ accion: "creado" }],
      comision: {
        aplica: true, estado: "esperando", vendedor_email: "elvia@x", base: 162, base_de: "mensual",
        porcentaje: null, monto: null, regla_id: null,
        requisitos: { firma: FIRMA, entrega: ENTREGA, pago: { aplica: true, hecho: false, factura: null } },
        periodo: null, liberada_por: null, liberada_at: null, nota: null,
      },
    });
  });
  await assertSucceeds(as("contabilidad").doc("facturacion_avisos/avd").update({
    "comision.requisitos.pago": { aplica: true, hecho: true, factura: "1189", monto: 162, saldo: 0, fuente: "manual" },
    "comision.estado": "listo",
    historial: [{ accion: "creado" }, { accion: "comision_pago" }],
    updated_at: 1, por_uid: "u1", por_email: "c@x",
  }));
  await assertSucceeds(as("administrador").doc("facturacion_avisos/avd").update({
    "comision.estado": "pagada", "comision.periodo": "2026-09",
    "comision.liberada_por": "zuleika@x", "comision.liberada_at": 2,
    historial: [{ accion: "creado" }, { accion: "comision_pago" }, { accion: "comision_liberada" }],
    updated_at: 2,
  }));
  ok("comision: update() con rutas punteadas (la forma real del servicio) pasa");
  await assertFails(as("administrador").doc("facturacion_avisos/avd").update({ "comision.base": 1 }));
  await assertFails(as("administrador").doc("facturacion_avisos/avd").update({
    "comision.requisitos.entrega": { aplica: true, hecho: true, motivo: null },
  }));
  ok("comision: por rutas punteadas TAMPOCO se cuela la base ni un requisito derivado");

  // Pagos de clientes (2026-11-26, Andrea/Cobros): quien está en
  // empresa/config.comisiones_pagos_extra registra el PRIMER PAGO — y nada más.
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.doc("empresa/config").set({ comisiones_pagos_extra: ["cobros@x.com"] }, { merge: true });
    await db.doc("usuarios/cobros").set({ rol: "recepcion" });
    await db.doc("facturacion_avisos/ave").set({
      tipo: "contrato_activo", estado: "hecho", cliente_nombre: "Z",
      pasos: { qbo: { aplica: true, hecho: true }, poc: { aplica: true, hecho: true } },
      historial: [{ accion: "creado" }],
      comision: {
        aplica: true, estado: "esperando", vendedor_email: "elvia@x", base: 90, base_de: "mensual",
        requisitos: { firma: FIRMA, entrega: ENTREGA, pago: { aplica: true, hecho: false, factura: null } },
        periodo: null, liberada_por: null, liberada_at: null, nota: null,
      },
    });
  });
  const cobros = testEnv.authenticatedContext("cobros", { email: "Cobros@x.com" }).firestore();
  await assertSucceeds(cobros.doc("facturacion_avisos/ave").get());
  await assertSucceeds(cobros.doc("facturacion_avisos/ave").update({
    "comision.requisitos.pago": { aplica: true, hecho: true, factura: "2001", monto: 90, saldo: 0, fuente: "manual" },
    "comision.estado": "listo",
    historial: [{ accion: "creado" }, { accion: "comision_pago" }],
    updated_at: 1, por_uid: "cobros", por_email: "cobros@x.com",
  }));
  ok("comision: Cobros (lista de pagos) confirma el primer pago");
  await assertFails(cobros.doc("facturacion_avisos/ave").update({
    "comision.estado": "pagada", "comision.periodo": "2026-11",
    "comision.liberada_por": "cobros@x.com", "comision.liberada_at": 3,
    historial: [{ accion: "creado" }, { accion: "comision_pago" }, { accion: "comision_liberada" }],
  }));
  await assertFails(cobros.doc("facturacion_avisos/ave").update({ "comision.nota": "x" }));
  await assertFails(cobros.doc("facturacion_avisos/ave").update({ "comision.base": 1 }));
  await assertFails(cobros.doc("facturacion_avisos/ave").update({
    "comision.requisitos.firma": { aplica: true, hecho: false, motivo: "x" },
  }));
  ok("comision: Cobros NO cierra el período, ni anota, ni toca lo derivado");
  await assertSucceeds(cobros.doc("facturacion_avisos/ave").update({
    "comision.requisitos.pago": { aplica: true, hecho: false, factura: null, motivo: "falta confirmar" },
    "comision.estado": "esperando",
    historial: [{ accion: "creado" }, { accion: "comision_pago" }, { accion: "comision_pago_deshecho" }],
  }));
  ok("comision: Cobros deshace su pago");
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await ctx.firestore().doc("facturacion_avisos/ave").update({ "comision.estado": "pagada", "comision.periodo": "2026-11" });
  });
  await assertFails(cobros.doc("facturacion_avisos/ave").update({
    "comision.requisitos.pago": { aplica: true, hecho: false, factura: null },
    "comision.estado": "esperando",
  }));
  ok("comision: una comisión ya cerrada, Cobros no la mueve");
  // Un vendedor en la lista lee y registra pagos, pero no marca pasos de facturación.
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await ctx.firestore().doc("empresa/config").set({ comisiones_pagos_extra: ["cobros@x.com", "ven@x.com"] }, { merge: true });
  });
  const venExtra = testEnv.authenticatedContext("vendedor", { email: "ven@x.com" }).firestore();
  await assertSucceeds(venExtra.doc("facturacion_avisos/avc").get());
  await assertFails(venExtra.doc("facturacion_avisos/avd").update({
    "pasos.qbo": { aplica: true, hecho: false }, historial: [{ accion: "creado" }, { accion: "comision_pago" }, { accion: "comision_liberada" }, { accion: "x" }],
  }));
  ok("comision: quien entra solo por la lista no marca pasos de facturación");
  await assertFails(as("recepcion").doc("facturacion_avisos/ave").update({ "comision.nota": "x" }));
  ok("comision: recepción fuera de la lista sigue sin tocar la comisión");

  // contratos: descarte de la orden de programación ("no se va a crear"). Lo
  // escribe quien ve la bandeja del home — recepción/admin. Es el campo que
  // apaga el CTA "Crear orden" de la lista de contratos, así que no puede
  // ponerlo cualquier autenticado.
  for (const r of ["vendedor", "tecnico", "inventario", "gerente"]) {
    await assertFails(as(r).doc("contratos/cFact")
      .set({ orden_prog_descartada: { motivo: "no_aplica" } }, { merge: true }));
  }
  await assertSucceeds(as("recepcion").doc("contratos/cFact")
    .set({ orden_prog_descartada: { motivo: "entregado", equipos_activos: 2 } }, { merge: true }));
  await assertSucceeds(as("administrador").doc("contratos/cFact")
    .set({ orden_prog_descartada: { motivo: "otro", nota: "x" } }, { merge: true }));
  ok("contratos: orden_prog_descartada solo recepción/admin");

  // contratos: factura QBO de la venta con contrato "Propio" (Zuleika
  // 2026-09-03). Dato contable — piso de rol espejo de 'registrar-factura-venta'
  // (roles.js): admin/recepción/gerente. El historial de correcciones solo
  // crece (mismo criterio que firmado_historial); admin exento.
  for (const r of ["vendedor", "tecnico", "inventario", "contabilidad", "vista"]) {
    await assertFails(as(r).doc("contratos/cFact")
      .set({ factura_venta: { numero: "001-0000010274" } }, { merge: true }));
  }
  await assertSucceeds(as("recepcion").doc("contratos/cFact").set({
    factura_venta: { numero: "001-0000010274" },
    factura_venta_historial: [{ numero: "001-0000010274" }],
  }, { merge: true }));
  ok("contratos: factura_venta solo admin/recepción/gerente (recepción registra)");
  await assertSucceeds(as("gerente").doc("contratos/cFact").set({
    factura_venta: { numero: "001-0000010275" },
    factura_venta_historial: [{ numero: "001-0000010274" }, { numero: "001-0000010275" }],
  }, { merge: true }));
  ok("contratos: corrección (sobrescribe y apila historial) pasa para gerente");
  await assertFails(as("recepcion").doc("contratos/cFact")
    .set({ factura_venta_historial: [] }, { merge: true }));
  await assertSucceeds(as("administrador").doc("contratos/cFact")
    .set({ factura_venta_historial: [] }, { merge: true }));
  ok("contratos: factura_venta_historial solo crece (admin exento)");

  // ── contratos: activación por firmado + reemplazo del PDF ────────────────
  // Subir el firmado de un contrato APROBADO lo activa (esActivacionPorFirmado);
  // corregir el archivo de uno YA ACTIVO (se subió el contrato sin firmar) es un
  // write activo→activo que solo repunta firmado_*. La UI lo bloqueaba y las
  // reglas no: este caso fija que el backend siga permitiendo la corrección y que
  // el salto a 'activo' siga cerrado para quien no tiene el firmado.
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.doc("contratos/cApro").set({ estado: "aprobado", contrato_id: "TEMP20260817-01" });
    await db.doc("contratos/cFirmado").set({
      estado: "activo", contrato_id: "TEMP20260817-02",
      firmado: true, firmado_url: "https://x/viejo.pdf", firmado_nombre: "viejo.pdf",
    });
  });
  // Sin firmado_url, el vendedor NO puede activar un aprobado.
  await assertFails(as("vendedor").doc("contratos/cApro").set({ estado: "activo" }, { merge: true }));
  await assertSucceeds(as("vendedor").doc("contratos/cApro")
    .set({ estado: "activo", firmado: true, firmado_url: "https://x/f.pdf" }, { merge: true }));
  ok("contratos: activación por firmado permitida al vendedor; sin firmado_url, no");
  // Reemplazo sobre contrato vivo: repuntar el archivo sin tocar estado.
  await assertSucceeds(as("vendedor").doc("contratos/cFirmado").set({
    firmado_url: "https://x/nuevo.pdf", firmado_nombre: "nuevo.pdf",
    firmado_historial: [{ firmado_url: "https://x/viejo.pdf", firmado_nombre: "viejo.pdf" }],
  }, { merge: true }));
  ok("contratos: reemplazo del PDF firmado en contrato activo (corrección del archivo)");
  // Borrar el rastro del reemplazo (dejar el historial más corto) no pasa.
  await assertFails(as("vendedor").doc("contratos/cFirmado")
    .set({ firmado_historial: [] }, { merge: true }));
  await assertSucceeds(as("administrador").doc("contratos/cFirmado")
    .set({ firmado_historial: [] }, { merge: true }));
  ok("contratos: firmado_historial solo crece (admin exento para correcciones)");

  // ── ordenes: `eliminado` (borrado lógico) — auditoría órdenes P2 ──────────
  // Solo recepción lo enciende (admin queda exento por isAdmin()), con motivo
  // ≥10 chars, nunca sobre una orden terminal y nunca en reversa true→false.
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await db.doc("ordenes_de_servicio/eDel1").set({ estado_reparacion: "POR ASIGNAR" });
    await db.doc("ordenes_de_servicio/eDel2").set({ estado_reparacion: "POR ASIGNAR" });
    await db.doc("ordenes_de_servicio/eDelTerm").set({ estado_reparacion: "ENTREGADO AL CLIENTE" });
    await db.doc("ordenes_de_servicio/eDelRev").set({ estado_reparacion: "POR ASIGNAR", eliminado: true, eliminado_motivo: "duplicada por error" });
  });
  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/eDel1")
    .set({ eliminado: true, eliminado_motivo: "duplicada — se creó dos veces" }, { merge: true }));
  ok("eliminado: recepción borra (lógico) una POR ASIGNAR con motivo");
  await assertFails(as("recepcion").doc("ordenes_de_servicio/eDel2")
    .set({ eliminado: true, eliminado_motivo: "corta" }, { merge: true }));
  ok("eliminado: sin motivo suficiente (≥10 chars) NO pasa");
  await assertFails(as("tecnico").doc("ordenes_de_servicio/eDel2")
    .set({ eliminado: true, eliminado_motivo: "duplicada por error" }, { merge: true }));
  ok("eliminado: técnico NO puede marcar eliminado");
  await assertFails(as("recepcion").doc("ordenes_de_servicio/eDelTerm")
    .set({ eliminado: true, eliminado_motivo: "duplicada por error" }, { merge: true }));
  ok("eliminado: una orden ENTREGADA no se borra (historial del cliente)");
  await assertFails(as("recepcion").doc("ordenes_de_servicio/eDelRev")
    .set({ eliminado: false }, { merge: true }));
  ok("eliminado: la reversa true→false NO pasa para roles no-admin");
  await assertSucceeds(as("administrador").doc("ordenes_de_servicio/eDelRev")
    .set({ eliminado: false }, { merge: true }));
  ok("eliminado: admin sí revierte (corrección manual)");

  // ── firmas_tablet: firma del acuse en la tablet del mostrador ─────────────
  // Personal autenticado crea (roles de órdenes) y la tablet transiciona
  // pendiente→firmada SOLO con estado+firma; recepción cancela; nada más.
  const solTablet = {
    tipo: "acuse_devolucion", estado: "pendiente", orden_id: "2026090112",
    cliente_nombre: "X", numero: "2026090112-A1", unidades: [],
  };
  await assertSucceeds(as("recepcion").doc("firmas_tablet/ft1").set(solTablet));
  await assertSucceeds(as("recepcion").doc("firmas_tablet/ft2").set(solTablet));
  await assertSucceeds(as("recepcion").doc("firmas_tablet/ft3").set(solTablet));
  await assertFails(as("vista").doc("firmas_tablet/ftNo").set(solTablet));
  await assertFails(as("recepcion").doc("firmas_tablet/ftNo")
    .set({ ...solTablet, estado: "firmada" }));   // no nace firmada
  // Los tres flujos de mostrador crean; un tipo desconocido no.
  await assertSucceeds(as("recepcion").doc("firmas_tablet/ftRec").set({ ...solTablet, tipo: "recepcion" }));
  await assertSucceeds(as("recepcion").doc("firmas_tablet/ftEnt").set({ ...solTablet, tipo: "entrega" }));
  await assertFails(as("recepcion").doc("firmas_tablet/ftNo").set({ ...solTablet, tipo: "visita" }));
  ok("firmas_tablet: crean los roles de órdenes, siempre en pendiente y con tipo conocido");
  // La tablet (cualquier sesión) lista las pendientes — es su modo de operar.
  await assertSucceeds(as("vista").collection("firmas_tablet")
    .where("estado", "==", "pendiente").get());
  ok("firmas_tablet: la sesión de la tablet puede escuchar las pendientes");
  // pendiente → firmada: solo estado+firma (nombre real y url).
  await assertSucceeds(as("gerente").doc("firmas_tablet/ft1").update({
    estado: "firmada",
    firma: { nombre: "Luis Camarena", url: "https://x/f.png", por_uid: "u1" },
  }));
  await assertFails(as("recepcion").doc("firmas_tablet/ft2").update({
    estado: "firmada",
    firma: { nombre: "LC", url: "https://x/f.png" }, // nombre muy corto
  }));
  await assertFails(as("recepcion").doc("firmas_tablet/ft2").update({
    estado: "firmada", orden_id: "OTRA",             // toca campos ajenos
    firma: { nombre: "Luis Camarena", url: "https://x/f.png" },
  }));
  ok("firmas_tablet: firmada exige nombre+url y no toca otros campos");
  // Corrección del correo de la copia: solo copia_a, solo en pendiente.
  await assertSucceeds(as("recepcion").doc("firmas_tablet/ft2")
    .update({ copia_a: "corregido@cliente.com" }));
  await assertFails(as("recepcion").doc("firmas_tablet/ft2")
    .update({ copia_a: "x@y.com", orden_id: "OTRA" }));   // no arrastra otros campos
  await assertFails(as("recepcion").doc("firmas_tablet/ft1")
    .update({ copia_a: "x@y.com" }));                     // ft1 ya está firmada
  ok("firmas_tablet: copia_a se corrige en pendiente y solo copia_a");
  // pendiente → cancelada: solo el estado; una firmada ya no se cancela.
  await assertSucceeds(as("recepcion").doc("firmas_tablet/ft2").update({ estado: "cancelada" }));
  await assertFails(as("recepcion").doc("firmas_tablet/ft1").update({ estado: "cancelada" }));
  await assertFails(as("recepcion").doc("firmas_tablet/ft3").delete());
  await assertSucceeds(as("administrador").doc("firmas_tablet/ft3").delete());
  ok("firmas_tablet: cancelar solo pendientes; delete solo admin");

  // ── ordenes: el envío del acuse (envio en acuses[]) no rompe append-only ──
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await ctx.firestore().doc("ordenes_de_servicio/oAcuse").set({
      estado_reparacion: "ASIGNADO", tipo_de_servicio: "DEVOLUCION",
      devolucion: { esperados: [{ id: "e1", resolucion: "recibido", acuse_id: "a1" }],
        acuses: [{ id: "a1", numero: "X-A1", envio: { status: "sin_enviar" } }] },
    });
  });
  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/oAcuse").set({
    devolucion: { esperados: [{ id: "e1", resolucion: "recibido", acuse_id: "a1" }],
      acuses: [{ id: "a1", numero: "X-A1", envio: { status: "solicitado", to: "x@y.com" } }] },
  }, { merge: true }));
  ok("ordenes: marcar envio 'solicitado' en un acuse existente pasa (append-only intacto)");

  // ── gestiones: el TALLER propone un reemplazo (2026-09-09) ──────────────
  // El técnico abre la solicitud desde su orden, pero solo puede PROPONER:
  // nace en pendiente_aprobacion, de tipo reemplazo y con origen taller.
  // Aprobarla —darle curso a bodega— sigue siendo de administración/gerencia.
  const propuesta = (uid, extra = {}) => ({
    tipo: "reemplazo", estado: "pendiente_aprobacion",
    cliente_id: "cli1", cliente_nombre: "GAMBOA", deleted: false,
    origen: { tipo: "taller", orden_id: "2026090901" },
    responsable_uid: uid, items: [{ serial_saliente: "B3400055" }],
    ...extra,
  });
  for (const r of ["tecnico", "tecnico_operativo", "jefe_taller"]) {
    await assertSucceeds(as(r).doc(`gestiones/gT_${r}`).set(propuesta(r)));
  }
  ok("gestiones: el taller PROPONE un reemplazo desde su orden");

  // Lo que el taller NO puede: saltarse la aprobación, cambiar de tipo,
  // disfrazar el origen o abrirla a nombre de otro.
  await assertFails(as("tecnico").doc("gestiones/gT_x1")
    .set(propuesta("tecnico", { estado: "pendiente_bodega" })));
  await assertFails(as("tecnico").doc("gestiones/gT_x2")
    .set(propuesta("tecnico", { tipo: "baja" })));
  await assertFails(as("tecnico").doc("gestiones/gT_x3")
    .set(propuesta("tecnico", { origen: { tipo: "vendedor" } })));
  await assertFails(as("tecnico").doc("gestiones/gT_x4").set(propuesta("otro-uid")));
  // UN SERIAL POR PROPUESTA: un expediente con dos radios obligaría a ventas
  // a decidir en bloque, que es justo lo que se quería evitar.
  await assertFails(as("tecnico").doc("gestiones/gT_x5").set(propuesta("tecnico", {
    items: [{ serial_saliente: "B3400055" }, { serial_saliente: "B3400099" }],
  })));
  await assertFails(as("tecnico").doc("gestiones/gT_x6").set(propuesta("tecnico", { items: [] })));
  ok("gestiones: el taller no se salta la aprobación, ni cambia el tipo, el origen, el dueño o el radio único");

  // Y no puede aprobar la suya (ni ninguna): eso es de admin/gerencia.
  await assertFails(as("tecnico").doc("gestiones/gT_tecnico")
    .update({ estado: "pendiente_bodega", aprobacion: { requiere: true, por: "tecnico" }, cierre: {} }));
  await assertSucceeds(as("administrador").doc("gestiones/gT_tecnico")
    .update({ estado: "pendiente_bodega", aprobacion: { requiere: true, por: "admin" }, cierre: {} }));
  ok("gestiones: aprobar la propuesta del taller sigue siendo de administración");

  // Roles sin nada que hacer aquí siguen fuera.
  for (const r of ["inventario", "contabilidad", "vista"]) {
    await assertFails(as(r).doc(`gestiones/gT_no_${r}`).set(propuesta(r)));
  }
  ok("gestiones: inventario, contabilidad y vista no crean gestiones");

  // La bitácora del expediente acepta al taller (registrarEvento corre al crear).
  await assertSucceeds(as("tecnico").doc("gestiones/gT_tecnico").collection("eventos").add({
    accion: "crear", detalle: "Gestión creada (Reemplazo)", por_uid: "tecnico",
  }));
  ok("gestiones/eventos: el taller deja su traza en la bitácora");

  // ── Entrega parcial por tandas (entrega.tandas[]) ─────────────────────────
  // Lo que se protege: cada tanda lleva la firma del cliente y el pool ya
  // mandó esas unidades a en_cliente. Es un hecho consumado — la lista solo
  // crece, y sumarle una exige los mismos candados que entregar del todo.
  //
  // Los assertFails de aquí abajo SÍ prueban el candado. El "maximum of 1000
  // expressions" que acompaña a cada denegación es la pasada de diagnóstico
  // del emulador, no la causa del rechazo: quitando el candado la escritura
  // pasa (comprobado 2026-11-12, ver test-emulator/sonda-presupuesto-rules.js).
  // test-emulator/rules-entrega-parcial.js repite estos casos con el allow
  // recortado a la función.
  const EQUIPOS3 = [{ id: "e1", serial: "S1" }, { id: "e2", serial: "S2" }, { id: "e3", serial: "S3" }];
  const T1 = { n: 1, numero: "oT-E1", receptor_nombre: "Ana", equipos: [{ id: "e1", serial: "S1" }] };
  const T2 = { n: 2, numero: "oT-E2", receptor_nombre: "Ana", equipos: [{ id: "e2", serial: "S2" }] };
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const base = { tipo_de_servicio: "REPARACIÓN", equipos: EQUIPOS3, qc_requerido: false };
    await db.doc("ordenes_de_servicio/oTanda").set({ ...base, estado_reparacion: "COMPLETADO (EN OFICINA)" });
    await db.doc("ordenes_de_servicio/oTandaBorrar").set({
      ...base, estado_reparacion: "COMPLETADO (EN OFICINA)", entrega: { tandas: [T1, T2] },
    });
    await db.doc("ordenes_de_servicio/oTandaAsignado").set({ ...base, estado_reparacion: "ASIGNADO" });
    await db.doc("ordenes_de_servicio/oTandaQc").set({
      ...base, estado_reparacion: "COMPLETADO (EN OFICINA)", qc_requerido: true,
    });
    await db.doc("ordenes_de_servicio/oTandaQcOk").set({
      ...base, estado_reparacion: "COMPLETADO (EN OFICINA)", qc_requerido: true,
      qc: { resultado: "aprobado", equipos_n: 3 },
    });
  });

  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/oTanda").update({ "entrega.tandas": [T1] }));
  await assertSucceeds(as("vendedor").doc("ordenes_de_servicio/oTanda").update({ "entrega.tandas": [T1, T2] }));
  ok("tandas: recepción y vendedor registran entregas parciales sobre una orden COMPLETADA");

  // El atajo que cierra: borrar una tanda "des-entrega" radios que el cliente
  // ya tiene en la mano y que el pool ya sacó del taller.
  await assertFails(as("recepcion").doc("ordenes_de_servicio/oTandaBorrar").update({ "entrega.tandas": [T1] }));
  await assertFails(as("tecnico").doc("ordenes_de_servicio/oTandaBorrar").update({ "entrega.tandas": [] }));
  ok("tandas: la lista solo CRECE — no se puede borrar una entrega firmada");

  // Una orden que todavía está en el banco del técnico no entrega nada.
  await assertFails(as("recepcion").doc("ordenes_de_servicio/oTandaAsignado").update({ "entrega.tandas": [T1] }));
  ok("tandas: solo desde COMPLETADO (EN OFICINA)");

  // El candado de QC vale igual para la parcial: si no, la entrega parcial
  // sería el hueco por donde salen radios sin control de calidad.
  await assertFails(as("recepcion").doc("ordenes_de_servicio/oTandaQc").update({ "entrega.tandas": [T1] }));
  await assertSucceeds(as("recepcion").doc("ordenes_de_servicio/oTandaQcOk").update({ "entrega.tandas": [T1] }));
  ok("tandas: con QC pendiente no se entrega ni una parte; con QC aprobado sí");

  // Admin queda exento (correcciones manuales), como en el resto del bloque.
  await assertSucceeds(as("administrador").doc("ordenes_de_servicio/oTandaBorrar").update({ "entrega.tandas": [] }));
  ok("tandas: admin puede corregir a mano");

  // ── pedidos_venta: recepción pide, bodega asigna, el servidor avisa ───────
  // (Brenda, 2026-10-07).
  const pedido = (uid, extra = {}) => ({
    cliente_id: "c1", cliente_nombre: "CLIENTE", factura: "11044",
    lineas: [{ modelo: "HYTERA HP786", cantidad: 2 }], requiere_programacion: true,
    estado: "pendiente_bodega", creado_por_uid: uid, ...extra,
  });
  await assertSucceeds(as("recepcion").doc("pedidos_venta/pv1").set(pedido("recepcion")));
  await assertSucceeds(as("administrador").doc("pedidos_venta/pv2").set(pedido("administrador")));
  for (const r of ["inventario", "vendedor", "tecnico", "contabilidad", "vista"]) {
    await assertFails(as(r).doc("pedidos_venta/bad_" + r).set(pedido(r)));
  }
  await assertFails(as("recepcion").doc("pedidos_venta/bad_otro").set(pedido("administrador")));
  await assertFails(as("recepcion").doc("pedidos_venta/bad_fac").set(pedido("recepcion", { factura: "" })));
  await assertFails(as("recepcion").doc("pedidos_venta/bad_lin").set(pedido("recepcion", { lineas: [] })));
  await assertFails(as("recepcion").doc("pedidos_venta/bad_est").set(pedido("recepcion", { estado: "asignada" })));
  await assertFails(as("recepcion").doc("pedidos_venta/bad_os").set(pedido("recepcion", { orden_programacion_id: "x" })));
  ok("pedidos_venta: solo recepción/admin crean, a su nombre, con factura y líneas, en pendiente_bodega");

  const asignar = { estado: "asignada", seriales: [{ serial: "A1" }], asignado_por_uid: "inventario" };
  await assertFails(as("recepcion").doc("pedidos_venta/pv1").update(asignar));
  await assertFails(as("inventario").doc("pedidos_venta/pv1").update({ ...asignar, seriales: [] }));
  await assertFails(as("inventario").doc("pedidos_venta/pv1").update({ ...asignar, factura: "999" }));
  await assertFails(as("inventario").doc("pedidos_venta/pv1").update({ estado: "anulada" }));
  await assertSucceeds(as("inventario").doc("pedidos_venta/pv1").update(asignar));
  await assertFails(as("inventario").doc("pedidos_venta/pv1").update({ ...asignar, seriales: [{ serial: "B2" }] }));
  await assertFails(as("recepcion").doc("pedidos_venta/pv1").update({ estado: "anulada" }));
  ok("pedidos_venta: bodega asigna una sola vez, sin tocar factura ni anular; ya asignado nadie lo mueve");

  await assertFails(as("inventario").doc("pedidos_venta/pv2").update({ estado: "anulada", anulado_motivo: "x" }));
  await assertFails(as("recepcion").doc("pedidos_venta/pv2").update({ estado: "anulada", factura: "1" }));
  await assertSucceeds(as("recepcion").doc("pedidos_venta/pv2").update({ estado: "anulada", anulado_motivo: "x" }));
  await assertFails(as("administrador").doc("pedidos_venta/pv2").delete());
  await assertSucceeds(as("vista").doc("pedidos_venta/pv2").get());
  ok("pedidos_venta: recepción/admin anulan mientras está pendiente; nadie borra; todos leen");

  await testEnv.cleanup();
  console.log(`\nTODOS LOS TESTS DE REGLAS PASARON (${n} grupos)`);
}

main().then(() => process.exit(0)).catch((e) => { console.error("FALLO:", e && e.message ? e.message : e); process.exit(1); });

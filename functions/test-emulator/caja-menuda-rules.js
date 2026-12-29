// Reglas de caja_menuda (2026-11-26). Lo que protegen, en palabras de Cheila
// (contabilidad): pide cualquier colaborador, aprueba SU jefe, paga quien
// custodia el fondo, y nadie aprueba lo suyo.
//
// Corre con:
//   firebase emulators:exec --only firestore --project demo-caja \
//     "node functions/test-emulator/caja-menuda-rules.js"
const fs = require("fs");
const path = require("path");
const { initializeTestEnvironment, assertSucceeds, assertFails } = require("@firebase/rules-unit-testing");
const { doc, setDoc, getDoc, getDocs, updateDoc, deleteDoc, collection, addDoc, query, where, serverTimestamp } = require("firebase/firestore");

// Usuarios: el técnico reporta a la jefa de taller; el vendedor no tiene jefe
// asignado (aprueba administración); la contadora reporta a un admin.
const USUARIOS = {
  tecnico: { rol: "tecnico", nombre: "Marcos", jefe_uid: "jefa" },
  otroTecnico: { rol: "tecnico", nombre: "Jesús", jefe_uid: "jefa" },
  jefa: { rol: "jefe_taller", nombre: "Solangel", jefe_uid: "admin" },
  vendedor: { rol: "vendedor", nombre: "Karla" },
  conta: { rol: "contabilidad", nombre: "Cheila", jefe_uid: "admin" },
  admin: { rol: "administrador", nombre: "Zuleika" },
  admin2: { rol: "administrador", nombre: "Alberto" },
  recepcion: { rol: "recepcion", nombre: "Brenda", jefe_uid: "admin" },
  // La cabeza de la cadena: un administrador que es su propio jefe (aprueba
  // lo suyo). Y un dato torcido: alguien que NO es administrador con lo mismo.
  cabeza: { rol: "administrador", nombre: "Alberto Y.", jefe_uid: "cabeza" },
  torcido: { rol: "tecnico", nombre: "Torcido", jefe_uid: "torcido" },
  // Suplentes de la caja: el vigente, el que ya venció, el que no empieza y
  // el vigente con la cuenta apagada. Ninguno cambia de rol.
  suplente: { rol: "vendedor", nombre: "Suplente", caja_suplente: { desde: new Date(Date.now() - 86400000), hasta: new Date(Date.now() + 86400000) } },
  vencido: { rol: "vendedor", nombre: "Vencido", caja_suplente: { desde: new Date(Date.now() - 2 * 86400000), hasta: new Date(Date.now() - 60000) } },
  futuro: { rol: "vendedor", nombre: "Futuro", caja_suplente: { desde: new Date(Date.now() + 86400000), hasta: new Date(Date.now() + 2 * 86400000) } },
  apagado: { rol: "vendedor", nombre: "Apagado", activo: false, caja_suplente: { desde: new Date(Date.now() - 86400000), hasta: new Date(Date.now() + 86400000) } },
};

const paso = (uid, accion, extra = {}) => ({ at: new Date(), por_uid: uid, por_nombre: USUARIOS[uid].nombre, accion, ...extra });

const gasto = (uid, extra = {}) => ({
  solicitante_uid: uid, solicitante_nombre: USUARIOS[uid].nombre, solicitante_email: `${uid}@test`,
  aprobador_uid: USUARIOS[uid].jefe_uid || null, aprobador_nombre: USUARIOS[uid].jefe_uid ? USUARIOS[USUARIOS[uid].jefe_uid].nombre : null,
  tipo: "reembolso", via: "efectivo", estado: "solicitado", monto: 12.5, concepto: "Peaje corredor sur",
  categoria: "Peaje", proveedor: "ENA", fecha_gasto: "2026-11-25", factura_numero: "",
  recibos: [{ path: `caja_menuda_recibos/${uid}/1-a.jpg`, tipo: "image/jpeg" }],
  historial: [paso(uid, "solicitado")], created_at: serverTimestamp(), updated_at: serverTimestamp(),
  ...extra,
});

async function main() {
  const testEnv = await initializeTestEnvironment({
    projectId: process.env.GCLOUD_PROJECT || "demo-caja",
    firestore: { rules: fs.readFileSync(path.join(__dirname, "../../firestore.rules"), "utf8"), host: "127.0.0.1", port: Number(process.env.EMU_FS_PORT) || 8080 },
  });
  await testEnv.clearFirestore();
  const sembrar = async (id, data) => testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), `caja_menuda/${id}`), { ...data, created_at: new Date(), updated_at: new Date() });
  });
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const [uid, u] of Object.entries(USUARIOS)) await setDoc(doc(db, `usuarios/${uid}`), { ...u, email: `${uid}@test` });
  });
  const as = (u) => testEnv.authenticatedContext(u).firestore();
  const g = (u, id) => doc(as(u), `caja_menuda/${id}`);
  const hist = async (id) => {
    let h = [];
    await testEnv.withSecurityRulesDisabled(async (ctx) => { h = (await getDoc(doc(ctx.firestore(), `caja_menuda/${id}`))).data().historial; });
    return h;
  };
  // Escritura como la hace el servicio: campos + una entrada más de historial.
  const mover = async (u, id, campos, accion) => updateDoc(g(u, id), { ...campos, historial: [...await hist(id), paso(u, accion)], updated_at: serverTimestamp() });
  let n = 0; const ok = (m) => { n++; console.log("  PASS", m); };

  // ── Crear ────────────────────────────────────────────────────────────
  await assertSucceeds(addDoc(collection(as("tecnico"), "caja_menuda"), gasto("tecnico")));
  await assertSucceeds(addDoc(collection(as("vendedor"), "caja_menuda"), gasto("vendedor")));
  await assertSucceeds(addDoc(collection(as("tecnico"), "caja_menuda"), gasto("tecnico", { tipo: "anticipo", recibos: [], monto: 15 })));
  ok("cualquier colaborador pide: con jefe asignado, sin jefe, y un anticipo sin factura");

  await assertFails(addDoc(collection(as("tecnico"), "caja_menuda"), gasto("otroTecnico")));
  ok("nadie pide a nombre de otro");
  await assertFails(addDoc(collection(as("tecnico"), "caja_menuda"), gasto("tecnico", { aprobador_uid: "otroTecnico" })));
  await assertFails(addDoc(collection(as("tecnico"), "caja_menuda"), gasto("tecnico", { aprobador_uid: null })));
  await assertFails(addDoc(collection(as("vendedor"), "caja_menuda"), gasto("vendedor", { aprobador_uid: "vendedor" })));
  ok("el aprobador no se elige: es el jefe asignado (o nadie, y aprueba administración)");
  await assertFails(addDoc(collection(as("tecnico"), "caja_menuda"), gasto("tecnico", { estado: "aprobado" })));
  await assertFails(addDoc(collection(as("tecnico"), "caja_menuda"), gasto("tecnico", { numero: "CM-0001" })));
  await assertFails(addDoc(collection(as("tecnico"), "caja_menuda"), gasto("tecnico", { aprobacion: { por_uid: "jefa" } })));
  ok("nace solicitado, sin número y sin aprobación puesta");
  await assertFails(addDoc(collection(as("tecnico"), "caja_menuda"), gasto("tecnico", { monto: 0 })));
  await assertFails(addDoc(collection(as("tecnico"), "caja_menuda"), gasto("tecnico", { monto: "12" })));
  await assertFails(addDoc(collection(as("tecnico"), "caja_menuda"), gasto("tecnico", { monto: 5001 })));
  await assertFails(addDoc(collection(as("tecnico"), "caja_menuda"), gasto("tecnico", { concepto: "x" })));
  await assertFails(addDoc(collection(as("tecnico"), "caja_menuda"), gasto("tecnico", { tipo: "anticipo", via: "ach", recibos: [] })));
  await assertFails(addDoc(collection(as("tecnico"), "caja_menuda"), gasto("tecnico", { created_at: new Date(0) })));
  ok("monto numérico y positivo, concepto escrito, un anticipo nunca va por ACH, la hora la pone el servidor");
  await assertFails(addDoc(collection(testEnv.unauthenticatedContext().firestore(), "caja_menuda"), gasto("tecnico")));
  ok("sin sesión no se pide");

  // ── Leer ─────────────────────────────────────────────────────────────
  await sembrar("r1", gasto("tecnico"));
  await sembrar("v1", gasto("vendedor"));
  await assertSucceeds(getDoc(g("tecnico", "r1")));
  await assertSucceeds(getDoc(g("jefa", "r1")));
  await assertSucceeds(getDoc(g("conta", "r1")));
  await assertSucceeds(getDoc(g("admin", "r1")));
  await assertFails(getDoc(g("otroTecnico", "r1")));
  await assertFails(getDoc(g("recepcion", "r1")));
  await assertFails(getDoc(g("jefa", "v1")));
  ok("lo ve quien lo pidió, su jefe y el custodio; un compañero no, ni un jefe ajeno");
  await assertSucceeds(getDocs(query(collection(as("tecnico"), "caja_menuda"), where("solicitante_uid", "==", "tecnico"))));
  await assertSucceeds(getDocs(query(collection(as("jefa"), "caja_menuda"), where("aprobador_uid", "==", "jefa"), where("estado", "==", "solicitado"))));
  await assertSucceeds(getDocs(query(collection(as("conta"), "caja_menuda"), where("estado", "in", ["aprobado", "rendido"]))));
  await assertFails(getDocs(collection(as("tecnico"), "caja_menuda")));
  await assertFails(getDocs(query(collection(as("tecnico"), "caja_menuda"), where("solicitante_uid", "==", "otroTecnico"))));
  ok("las listas: lo mío, lo que apruebo y todo para el custodio; nadie más lista la colección");

  // ── Quien pidió corrige o anula mientras siga solicitado ─────────────
  await assertSucceeds(mover("tecnico", "r1", { monto: 14, concepto: "Peaje ida y vuelta" }, "editado"));
  await assertFails(mover("tecnico", "r1", { aprobador_uid: "admin" }, "editado"));
  await assertFails(mover("tecnico", "r1", { tipo: "anticipo" }, "editado"));
  await assertFails(mover("tecnico", "r1", { estado: "aprobado", aprobacion: { por_uid: "tecnico" } }, "aprobado"));
  await assertFails(mover("otroTecnico", "r1", { monto: 1 }, "editado"));
  ok("quien pidió corrige el monto; no cambia de jefe, ni de tipo, ni se aprueba solo");
  await assertFails(updateDoc(g("tecnico", "r1"), { monto: 15 }));
  await assertFails(updateDoc(g("tecnico", "r1"), { monto: 15, historial: [paso("tecnico", "borrón")] }));
  await assertFails(updateDoc(g("tecnico", "r1"), { monto: 15, historial: [...await hist("r1"), paso("jefa", "editado")] }));
  ok("el historial crece de a una entrada, firmada por quien escribe, sin tocar lo anterior");
  await sembrar("r2", gasto("tecnico"));
  await assertSucceeds(mover("tecnico", "r2", { estado: "anulado" }, "anulado"));
  await assertFails(mover("tecnico", "r2", { estado: "solicitado" }, "reabierto"));
  ok("quien pidió anula; lo anulado no revive");

  // ── Aprobar ──────────────────────────────────────────────────────────
  const aprob = (u) => ({ estado: "aprobado", aprobacion: { por_uid: u, por_nombre: USUARIOS[u].nombre, at: new Date() } });
  const rech = (u, motivo = "No corresponde a la empresa") => ({ estado: "rechazado", rechazo: { por_uid: u, por_nombre: USUARIOS[u].nombre, at: new Date(), motivo } });
  await assertFails(mover("conta", "r1", aprob("conta"), "aprobado"));
  await assertFails(mover("otroTecnico", "r1", aprob("otroTecnico"), "aprobado"));
  await assertFails(mover("jefa", "r1", { ...aprob("jefa"), monto: 99 }, "aprobado"));
  await assertFails(mover("jefa", "r1", aprob("admin"), "aprobado"));
  ok("no aprueba contabilidad ni un compañero; el jefe no cambia el monto ni firma por otro");
  await assertSucceeds(mover("jefa", "r1", aprob("jefa"), "aprobado"));
  ok("el jefe asignado aprueba");
  await assertFails(mover("tecnico", "r1", { monto: 50 }, "editado"));
  await assertFails(mover("tecnico", "r1", { estado: "anulado" }, "anulado"));
  ok("aprobado ya no se edita ni se anula");

  await assertFails(mover("jefa", "v1", aprob("jefa"), "aprobado"));
  await assertSucceeds(mover("admin", "v1", aprob("admin"), "aprobado"));
  ok("sin jefe asignado aprueba administración (y un jefe ajeno no)");

  await sembrar("r3", gasto("tecnico"));
  await assertFails(mover("jefa", "r3", rech("jefa", ""), "rechazado"));
  await assertSucceeds(mover("jefa", "r3", rech("jefa"), "rechazado"));
  await assertFails(mover("jefa", "r3", aprob("jefa"), "aprobado"));
  ok("el rechazo lleva motivo y es final");

  await sembrar("r4", gasto("tecnico"));
  await assertSucceeds(mover("admin2", "r4", aprob("admin2"), "aprobado"));
  ok("administración suple al jefe");
  await sembrar("a1", gasto("admin"));
  await assertFails(mover("admin", "a1", aprob("admin"), "aprobado"));
  await assertSucceeds(mover("admin2", "a1", aprob("admin2"), "aprobado"));
  ok("nadie aprueba lo suyo, ni administración: lo aprueba el otro administrador");

  // La excepción (Alberto, 2026-11-30): el administrador que es su propio
  // jefe aprueba lo suyo. Solo él, solo lo suyo y solo siendo administrador.
  await assertSucceeds(addDoc(collection(as("cabeza"), "caja_menuda"), gasto("cabeza")));
  await sembrar("c1", gasto("cabeza"));
  await assertFails(mover("cabeza", "c1", aprob("admin"), "aprobado"));
  await assertSucceeds(mover("cabeza", "c1", aprob("cabeza"), "aprobado"));
  await sembrar("c2", gasto("cabeza"));
  await assertSucceeds(mover("cabeza", "c2", rech("cabeza"), "rechazado"));
  await sembrar("c3", gasto("cabeza"));
  await assertSucceeds(mover("admin", "c3", aprob("admin"), "aprobado"));
  ok("el administrador que es su propio jefe aprueba lo suyo (y otro administrador lo puede suplir)");
  await sembrar("t1", gasto("torcido"));
  await assertFails(mover("torcido", "t1", aprob("torcido"), "aprobado"));
  await assertSucceeds(mover("admin", "t1", aprob("admin"), "aprobado"));
  ok("ser su propio jefe sin ser administrador no deja aprobar lo suyo");

  // ── Pagar el reembolso ───────────────────────────────────────────────
  const entrega = (u, monto = 14, extra = {}) => ({ entrega: { por_uid: u, por_nombre: USUARIOS[u].nombre, at: new Date(), monto, metodo: "efectivo", ...extra } });
  await sembrar("s1", gasto("tecnico"));
  await assertFails(mover("conta", "s1", { estado: "pagado", ...entrega("conta") }, "pagado"));
  ok("contabilidad no paga lo que el jefe no ha aprobado");
  await assertFails(mover("jefa", "r1", { estado: "pagado", ...entrega("jefa") }, "pagado"));
  await assertFails(mover("tecnico", "r1", { estado: "pagado", ...entrega("tecnico") }, "pagado"));
  await assertFails(mover("conta", "r1", { estado: "entregado", ...entrega("conta") }, "entregado"));
  await assertFails(mover("conta", "r1", { estado: "pagado", ...entrega("conta", 0) }, "pagado"));
  await assertFails(mover("conta", "r1", { estado: "pagado", ...entrega("conta"), monto: 1 }, "pagado"));
  ok("paga solo el custodio, con monto, sin tocar lo pedido; un reembolso no queda 'por rendir'");
  await assertSucceeds(mover("conta", "r1", { estado: "pagado", ...entrega("conta") }, "pagado"));
  await assertFails(mover("conta", "r1", { estado: "aprobado" }, "reabierto"));
  ok("contabilidad paga el reembolso aprobado; pagado es final");
  await assertSucceeds(mover("conta", "r1", { categoria: "Combustible" }, "reclasificado"));
  await assertFails(mover("conta", "r1", { categoria: "Combustible", monto: 1 }, "reclasificado"));
  await assertFails(mover("jefa", "r1", { categoria: "Varios" }, "reclasificado"));
  ok("el custodio reclasifica la categoría de lo cerrado; nada más, y nadie más");
  await assertSucceeds(mover("conta", "r4", rech("conta", "La factura no es fiscal"), "rechazado"));
  ok("el custodio devuelve un aprobado si la factura no sirve");

  // ── Anticipo: entregar, rendir, cerrar ───────────────────────────────
  await sembrar("n1", gasto("tecnico", { tipo: "anticipo", recibos: [], monto: 20, estado: "aprobado" }));
  await assertFails(mover("conta", "n1", { estado: "pagado", ...entrega("conta", 20) }, "pagado"));
  await assertSucceeds(mover("conta", "n1", { estado: "entregado", ...entrega("conta", 20) }, "entregado"));
  ok("el anticipo aprobado se entrega (no se 'paga')");
  const rinde = { estado: "rendido", rendicion: { monto_gastado: 17.25, vuelto: 2.75, at: new Date() }, recibos: [{ path: "caja_menuda_recibos/tecnico/2-b.jpg", tipo: "image/jpeg" }] };
  await assertFails(mover("otroTecnico", "n1", rinde, "rendido"));
  await assertFails(mover("conta", "n1", rinde, "rendido"));
  await assertFails(mover("tecnico", "n1", { ...rinde, recibos: [] }, "rendido"));
  await assertFails(mover("tecnico", "n1", { ...rinde, entrega: { monto: 99 } }, "rendido"));
  await assertSucceeds(mover("tecnico", "n1", rinde, "rendido"));
  ok("rinde quien recibió el anticipo, con factura, sin tocar lo entregado");
  await assertFails(mover("tecnico", "n1", { estado: "cerrado", cierre: { por_uid: "tecnico" } }, "cerrado"));
  await assertSucceeds(mover("conta", "n1", { estado: "entregado", rendicion_devuelta: { por_uid: "conta", at: new Date(), motivo: "Falta la factura del peaje" } }, "rendición devuelta"));
  await assertSucceeds(mover("tecnico", "n1", rinde, "rendido"));
  await assertSucceeds(mover("conta", "n1", { estado: "cerrado", cierre: { por_uid: "conta", por_nombre: "Cheila", at: new Date(), vuelto_recibido: 2.75 } }, "cerrado"));
  await assertFails(mover("conta", "n1", { estado: "rendido" }, "reabierto"));
  ok("el custodio devuelve la rendición o la cierra; cerrado es final");

  // ── Nada se borra; la configuración es de contabilidad ───────────────
  await assertFails(deleteDoc(g("admin", "r1")));
  await assertFails(deleteDoc(g("tecnico", "r2")));
  ok("nadie borra un gasto, ni administración");
  await assertSucceeds(setDoc(doc(as("conta"), "empresa/caja_menuda"), { fondo: 200, tope_recibo: 20 }));
  await assertSucceeds(setDoc(doc(as("admin"), "empresa/caja_menuda"), { fondo: 250, tope_recibo: 20 }));
  await assertFails(setDoc(doc(as("jefa"), "empresa/caja_menuda"), { fondo: 9999 }));
  await assertFails(setDoc(doc(as("conta"), "empresa/config"), { itbms_rate: 0 }));
  await assertSucceeds(getDoc(doc(as("tecnico"), "empresa/caja_menuda")));
  ok("el fondo y el tope los fijan contabilidad y administración; todos los leen");

  // ── Arqueos y reposiciones del fondo ─────────────────────────────────
  // Los crea el servidor (cajaMenudaReponer). El navegador solo anota que
  // el cheque ya se cobró.
  const rep = (u, id) => doc(as(u), `caja_menuda_reposiciones/${id}`);
  const sembrarRep = async (id, data) => testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), `caja_menuda_reposiciones/${id}`), { created_at: new Date(), ...data });
  });
  const reposicion = { tipo: "reposicion", numero: "REP-0001", estado: "preparada", fondo: 200, total: 183.18, n: 24,
    items: [], gasto_ids: ["r1"], esperado: 16.82, arqueo: { conteo: { b5: 2 }, efectivo: 10, diferencia: -6.82 }, created_by_uid: "conta" };
  await sembrarRep("rep1", reposicion);
  await sembrarRep("arq1", { ...reposicion, tipo: "arqueo", numero: "ARQ-0001", estado: "hecho" });
  const cobro = (u, extra = {}) => ({ estado: "repuesta", pago: { por_uid: u, por_nombre: USUARIOS[u].nombre, at: new Date(), referencia: "000444" }, updated_at: serverTimestamp(), ...extra });

  await assertSucceeds(getDoc(rep("conta", "rep1")));
  await assertSucceeds(getDocs(collection(as("admin"), "caja_menuda_reposiciones")));
  await assertFails(getDoc(rep("tecnico", "rep1")));
  await assertFails(getDoc(rep("jefa", "rep1")));
  await assertFails(getDocs(collection(as("vendedor"), "caja_menuda_reposiciones")));
  ok("los arqueos y las reposiciones solo los ve quien custodia el fondo");

  await assertFails(setDoc(rep("conta", "rep2"), reposicion));
  await assertFails(addDoc(collection(as("admin"), "caja_menuda_reposiciones"), reposicion));
  await assertFails(deleteDoc(rep("admin", "rep1")));
  ok("nadie crea ni borra una reposición desde el navegador: la arma el servidor");

  await assertFails(updateDoc(rep("tecnico", "rep1"), cobro("tecnico")));
  await assertFails(updateDoc(rep("conta", "rep1"), cobro("conta", { total: 1 })));
  await assertFails(updateDoc(rep("conta", "rep1"), cobro("conta", { items: [{ numero: "CM-9999" }] })));
  await assertFails(updateDoc(rep("conta", "rep1"), cobro("admin")));
  await assertFails(updateDoc(rep("conta", "arq1"), cobro("conta")));
  await assertSucceeds(updateDoc(rep("conta", "rep1"), cobro("conta")));
  await assertFails(updateDoc(rep("conta", "rep1"), { estado: "preparada" }));
  await assertFails(updateDoc(rep("admin", "rep1"), cobro("admin")));
  ok("el custodio anota el cheque cobrado, una vez, a su nombre y sin tocar el informe; un arqueo no se cobra");

  // La marca de la reposición en el gasto es del servidor.
  await assertFails(mover("conta", "r1", { reposicion_id: "rep1" }, "repuesto"));
  await assertFails(mover("conta", "r1", { por_reponer: false }, "repuesto"));
  await assertFails(mover("admin", "r1", { reposicion_id: "rep1", reposicion_numero: "REP-0001", por_reponer: false }, "repuesto"));
  ok("nadie marca un gasto como repuesto desde el navegador");
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await updateDoc(doc(ctx.firestore(), "caja_menuda/r1"), { reposicion_id: "rep1", reposicion_numero: "REP-0001", por_reponer: false });
  });
  await assertFails(mover("conta", "r1", { categoria: "Peaje" }, "reclasificado"));
  await assertSucceeds(mover("conta", "n1", { categoria: "Peaje" }, "reclasificado"));
  ok("un gasto que ya entró en una reposición no se reclasifica (el informe quedó congelado)");

  // ── Solicitudes de pago (2026-11-27) ─────────────────────────────────
  // Información financiera: la ven solo administración y contabilidad, y
  // nadie la escribe desde el navegador (todo paso entra por la callable).
  const sp = (uid, id) => doc(as(uid), `solicitudes_pago/${id}`);
  const solicitud = { numero: "SP-0001", estado: "revision", beneficiario: "ZEGNATEX, S.A.", monto: 3373.16, mediante: "ach", concepto: "Alquiler" };
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), "solicitudes_pago/sp1"), { ...solicitud, created_at: new Date() });
  });
  await assertSucceeds(getDoc(sp("conta", "sp1")));
  await assertSucceeds(getDoc(sp("admin", "sp1")));
  await assertSucceeds(getDocs(query(collection(as("admin2"), "solicitudes_pago"), where("estado", "in", ["borrador", "revision"]))));
  for (const uid of ["tecnico", "jefa", "vendedor", "recepcion"]) {
    await assertFails(getDoc(sp(uid, "sp1")));
    await assertFails(getDocs(collection(as(uid), "solicitudes_pago")));
  }
  ok("las solicitudes de pago las ven solo administración y contabilidad");

  for (const uid of ["conta", "admin", "admin2", "tecnico"]) {
    await assertFails(addDoc(collection(as(uid), "solicitudes_pago"), { ...solicitud, estado: "borrador" }));
    await assertFails(updateDoc(sp(uid, "sp1"), { estado: "aprobada" }));
    await assertFails(updateDoc(sp(uid, "sp1"), { monto: 1 }));
    await assertFails(deleteDoc(sp(uid, "sp1")));
  }
  ok("nadie crea, aprueba, cambia ni borra una solicitud desde el navegador: todo pasa por el servidor");

  // Quién revisa y quién aprueba lo fija administración, no contabilidad.
  await assertFails(setDoc(doc(as("conta"), "empresa/solicitudes_pago"), { revisor_uid: "conta", aprobador_uid: "conta" }));
  await assertFails(setDoc(doc(as("tecnico"), "empresa/solicitudes_pago"), { revisor_uid: "tecnico", aprobador_uid: "admin" }));
  await assertSucceeds(setDoc(doc(as("admin"), "empresa/solicitudes_pago"), { revisor_uid: "admin", aprobador_uid: "admin2" }));
  ok("quién revisa y quién aprueba lo decide solo administración");

  // ── Suplente de la caja (2026-12-29) ─────────────────────────────────
  await sembrar("u1", gasto("tecnico", { estado: "aprobado" }));
  await sembrar("u2", gasto("tecnico"));
  await sembrar("u3", gasto("suplente"));
  await sembrarRep("rep3", { ...reposicion, numero: "REP-0003" });
  for (const u of ["vendedor", "vencido", "futuro", "apagado"]) {
    await assertFails(getDoc(g(u, "u1")));
    await assertFails(getDoc(rep(u, "rep3")));
    await assertFails(getDocs(query(collection(as(u), "caja_menuda"), where("estado", "in", ["aprobado", "rendido"]))));
    await assertFails(mover(u, "u1", { estado: "pagado", ...entrega(u) }, "pagado"));
  }
  ok("sin suplencia vigente (vencida, por empezar o con la cuenta apagada) no hay caja");
  await assertSucceeds(getDocs(query(collection(as("suplente"), "caja_menuda"), where("estado", "in", ["aprobado", "rendido"]))));
  await assertSucceeds(getDocs(query(collection(as("suplente"), "caja_menuda"), where("por_reponer", "==", true))));
  await assertSucceeds(getDocs(collection(as("suplente"), "caja_menuda_reposiciones")));
  await assertSucceeds(mover("suplente", "u1", { estado: "pagado", ...entrega("suplente") }, "pagado"));
  await assertSucceeds(updateDoc(rep("suplente", "rep3"), cobro("suplente")));
  ok("el suplente vigente ve la bandeja, paga y anota el cheque cobrado");
  await assertFails(mover("suplente", "u2", aprob("suplente"), "aprobado"));
  await assertFails(mover("suplente", "u3", aprob("suplente"), "aprobado"));
  await assertFails(setDoc(doc(as("suplente"), "empresa/caja_menuda"), { fondo: 9999 }));
  await assertFails(getDoc(sp("suplente", "sp1")));
  ok("el suplente no aprueba, no cambia el fondo ni ve las solicitudes de pago");
  await assertFails(updateDoc(doc(as("vencido"), "usuarios/vencido"), { caja_suplente: { desde: new Date(0), hasta: new Date(Date.now() + 86400000) } }));
  await assertFails(updateDoc(doc(as("suplente"), "usuarios/suplente"), { "caja_suplente.hasta": new Date(Date.now() + 9 * 86400000) }));
  ok("nadie se da ni se alarga la suplencia");

  await testEnv.cleanup();
  console.log(`\nCAJA MENUDA: ${n} grupos de reglas OK`);
}
main().catch((e) => { console.error("FALLO:", e.message || e); process.exit(1); });

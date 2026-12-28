// Solicitudes a plataforma — la lógica pura (domain/solicitudPlataforma.js).
//
// De dónde salen las reglas: los correos de Recepción a quien administra la
// plataforma PoC (oct–dic 2026) y lo que pidió Alberto el 2026-12-07: que esa
// comunicación se maneje por la aplicación.
//
//   P1 — Armar la solicitud: la foto sale de la Base PoC; un cliente, con Unit ID.
//   P2 — El recorrido: quién puede hacer qué en cada paso.
//   P3 — "Me toca": plataforma lo suyo, el taller lo suyo; administración solo
//        cuando nadie atiende la plataforma.
//   P4 — Procesada con corrección: el nombre correcto del grupo cambia la foto
//        (caso INSTITUTO PANAMEÑO DE DEPORTES, 2026-11-27).
//   P5 — "No coincide": faltan, sobran, en cuáles radios (caso SHEBANDOWAN).
//   P6 — La hoja de programación de una orden: por serial, la más reciente.
//   P7 — Los avisos: a quién le toca, corto y con el enlace.
//   P8 — El servidor usa la misma lógica que la pantalla.
//
// Mejoras de la primera semana (Brenda, 2026-12-11; correo "RE: Desde hoy, lo
// de plataforma PoC se pide en el app"):
//   P16 — Cada tipo tiene su color en la lista.
//   P17 — Pedir la desconexión deja inactivos los radios (y reconectar, activos).
//   P18 — La foto guarda la telefónica, el teléfono del SIM y las notas.
//   P19 — Las etiquetas de entrega salen de la solicitud.
//   P20 — Todos los avisos llevan la tabla y lo que se pidió; el de crear IDs
//         con SIM va con copia a quien prepara los SIM Cards.
//   P21 — La orden trae un renglón con "Programación"; el detalle se abre aparte.
//
// Cambios remotos (Brenda, 2026-12-14; mismo hilo: GANDER y SITE ONE tenían
// cambios procesados que el taller no podía verificar, porque los radios
// estaban con el cliente):
//   P22 — Un cambio remoto no pasa por el taller: al procesarlo queda hecho.
//   P23 — "Los radios están con el cliente": se dice después, y la que ya
//         esperaba al taller queda hecha.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const P = require("../src/domain/solicitudPlataforma");

const cfg = { plataforma_responsables: [" Victor@Empresa.com ", "", null] };
const brenda = { uid: "bre", rol: "recepcion", email: "recepcion@empresa.com", nombre: "Brenda Martinez" };
const victor = { uid: "vic", rol: "recepcion", email: "victor@empresa.com", nombre: "Victor Mariche" };
const marcos = { uid: "mar", rol: "tecnico", email: "marcos@empresa.com", nombre: "Marcos Pérez" };
const solangel = { uid: "sol", rol: "jefe_taller", email: "taller@empresa.com", nombre: "Solangel Ho Sang" };
const alberto = { uid: "alb", rol: "administrador", email: "alberto@empresa.com", nombre: "Alberto" };
const vendedor = { uid: "ven", rol: "vendedor", email: "ventas@empresa.com", nombre: "Elvia" };

const dev = (n, o = {}) => ({ id: `d${n}`, cliente_id: "cli-1", cliente_nombre: "SHEBANDOWAN", serial: `24522A06${String(n).padStart(2, "0")}`,
  unit_id: String(275900 + n), radio_name: `BRAVO*${n}`, modelo: "HYT-P50", modelo_label: "HYTERA P50", ip: "main.cecomunica.net",
  gps: true, grupos: ["GENERAL", "SEGURIDAD"], gestion_id: "GA20261202-01", contrato_id: "SERV20261118-02", contrato_doc_id: "c1", ...o });

// Las notas del aviso como "Rótulo: texto" (2026-12-18: van aparte de las líneas).
const notas = (av) => ((av && av.notas) || []).map((n) => `${n.rotulo}: ${n.texto}`);

const sol = (o = {}) => {
  const { doc } = P.armar({ tipo: "crear" }, [dev(1), dev(2), dev(3)]);
  return { id: "s1", numero: "PL-0001", estado: "pendiente", abierta: true, vueltas: 0,
    pedida: { por_uid: "bre", por_nombre: "Brenda Martinez" }, ...doc, ...o };
};

test("P1 — armar: la foto sale de la Base PoC", () => {
  const { errores, doc } = P.armar({ tipo: "crear", nota: "  Entrega   el miércoles " }, [dev(1), dev(2)]);
  assert.deepEqual(errores, []);
  assert.equal(doc.tipo, "crear");
  assert.equal(doc.cliente_id, "cli-1");
  assert.equal(doc.cliente_nombre, "SHEBANDOWAN");
  assert.equal(doc.gestion_id, "GA20261202-01");
  assert.equal(doc.nota, "Entrega el miércoles");
  assert.equal(doc.n_equipos, 2);
  assert.deepEqual(doc.device_ids, ["d1", "d2"]);
  assert.deepEqual(doc.seriales_norm, ["24522A0601", "24522A0602"]);
  assert.deepEqual(doc.equipos[0], { device_id: "d1", serial: "24522A0601", unit_id: "275901", radio_name: "BRAVO*1",
    modelo: "HYTERA P50", ip: "main.cecomunica.net", gps: true, grupos: ["GENERAL", "SEGURIDAD"], sim: "",
    operador: "", telefono: "", notas: "" });
  assert.equal(P.titulo(doc), "Crear 2 IDs");
  assert.equal(P.titulo({ ...doc, equipos: [doc.equipos[0]] }), "Crear 1 ID");
  assert.equal(P.resumen(doc), "2 radios · HYTERA P50 · 2 grupos · main.cecomunica.net");
});

test("P1 — armar: lo que no se deja pedir", () => {
  const e = (datos, devs) => P.armar(datos, devs).errores.join(" | ");
  assert.match(e({ tipo: "otra" }, [dev(1)]), /qué se le pide/);
  assert.match(e({ tipo: "crear" }, []), /al menos un radio/);
  assert.match(e({ tipo: "crear" }, [dev(1), dev(2, { cliente_id: "cli-2" })]), /un solo cliente/);
  assert.match(e({ tipo: "crear" }, [dev(1), dev(1)]), /repetido/);
  assert.match(e({ tipo: "crear" }, [dev(1), dev(2, { unit_id: "" })]), /1 radio no tiene Unit ID.*24522A0602/);
  assert.match(e({ tipo: "crear" }, [dev(1, { deleted: true })]), /ficha cerrada/);
  assert.match(e({ tipo: "cambio" }, [dev(1)]), /qué hay que cambiar/);
  assert.deepEqual(P.armar({ tipo: "cambio", nota: "Agregar el grupo EMERGENCIA" }, [dev(1, { unit_id: "" })]).errores, [],
    "un cambio no exige Unit ID: exige decir qué cambia");
  const muchos = Array.from({ length: P.MAX_EQUIPOS + 1 }, (_, i) => dev(i + 1, { id: `x${i}` }));
  assert.match(e({ tipo: "crear" }, muchos), /hasta 200 radios/);
  // Radios de gestiones distintas: la solicitud no inventa una.
  assert.equal(P.armar({ tipo: "crear" }, [dev(1), dev(2, { gestion_id: "GR20261126-02" })]).doc.gestion_id, "");
  // Fichas viejas, solo con el nombre del cliente.
  const viejas = [dev(1, { cliente_id: "", cliente_nombre: "", cliente: "El Valle" }), dev(2, { cliente_id: "", cliente_nombre: "", cliente: "EL VALLE" })];
  assert.deepEqual(P.armar({ tipo: "crear" }, viejas).errores, []);
  assert.equal(P.armar({ tipo: "crear" }, viejas).doc.cliente_nombre, "El Valle");
});

test("P2 — el recorrido: quién puede hacer qué", () => {
  const a = (s, yo) => P.acciones(s, yo, cfg);
  const pend = sol();
  assert.deepEqual(a(pend, victor), ["procesar", "no_procede", "cancelar"], "Victor atiende la plataforma (y su rol es recepción)");
  assert.deepEqual(a(pend, brenda), ["cancelar"]);
  assert.deepEqual(a(pend, alberto), ["procesar", "no_procede", "cancelar"]);
  assert.deepEqual(a(pend, marcos), []);
  assert.deepEqual(a(pend, vendedor), []);

  const proc = sol({ estado: "procesada" });
  assert.deepEqual(a(proc, marcos), ["verificar", "devolver"]);
  assert.deepEqual(a(proc, solangel), ["verificar", "devolver"]);
  assert.deepEqual(a(proc, brenda), ["devolver"], "Recepción no verifica: no tiene el radio en la mano");
  assert.deepEqual(a(proc, alberto), ["verificar", "devolver"]);
  assert.deepEqual(a(proc, vendedor), []);

  const dev0 = sol({ estado: "devuelta" });
  assert.deepEqual(a(dev0, victor), ["procesar", "no_procede", "cancelar"]);
  assert.deepEqual(a(dev0, marcos), []);

  for (const estado of ["verificada", "hecha", "no_procede", "cancelada"]) {
    for (const yo of [victor, brenda, alberto, marcos]) assert.deepEqual(a(sol({ estado }), yo), [], `${estado}: cerrada para todos`);
  }
  assert.deepEqual(a(sol({ estado: "rara" }), alberto), []);
  assert.deepEqual(a(null, alberto), []);

  // Una lista mal guardada no habilita a nadie (queda administración).
  assert.deepEqual(P.acciones(pend, victor, { plataforma_responsables: "victor@empresa.com" }), ["cancelar"]);
  assert.deepEqual(P.responsables(cfg), ["victor@empresa.com"]);

  // mover respeta lo mismo.
  assert.throws(() => P.mover(pend, "procesar", {}, marcos, cfg), /no te toca/);
  assert.throws(() => P.mover(sol({ estado: "verificada" }), "procesar", {}, victor, cfg), /ya está cerrada/);
  assert.throws(() => P.mover(pend, "verificar", {}, marcos, cfg), /no te toca/, "no se verifica lo que plataforma no ha procesado");
  assert.equal(P.mover(pend, "procesar", {}, victor, cfg).estado, "procesada");
  assert.equal(P.mover(proc, "verificar", { nota: "ok" }, marcos, cfg).estado, "verificada");
  assert.equal(P.mover(pend, "cancelar", {}, brenda, cfg).estado, "cancelada");
  assert.throws(() => P.mover(pend, "no_procede", { motivo: " " }, victor, cfg), /por qué no procede/);
  const np = P.mover(pend, "no_procede", { motivo: "El cliente desistió del botón de pánico" }, victor, cfg);
  assert.equal(np.estado, "no_procede");
  assert.equal(np.campos.no_procede_motivo, "El cliente desistió del botón de pánico");
});

test("P3 — me toca", () => {
  const pend = sol();
  const proc = sol({ estado: "procesada" });
  assert.equal(P.meToca(pend, victor, cfg), true);
  assert.equal(P.meToca(pend, brenda, cfg), false);
  assert.equal(P.meToca(pend, alberto, cfg), false, "con alguien atendiendo la plataforma, la lista de administración no es la de Victor");
  assert.equal(P.meToca(pend, alberto, {}), true, "sin nadie configurado, le toca a administración");
  assert.equal(P.meToca(sol({ estado: "devuelta" }), victor, cfg), true);
  assert.equal(P.meToca(proc, marcos, cfg), true);
  assert.equal(P.meToca(proc, solangel, cfg), true);
  assert.equal(P.meToca(proc, victor, cfg), false);
  assert.equal(P.meToca(sol({ estado: "verificada" }), marcos, cfg), false);
  assert.match(P.esperaA(pend), /plataforma/);
  assert.match(P.esperaA(proc), /Taller/);
  assert.equal(P.esperaA(sol({ estado: "verificada" })), "");
});

test("P4 — procesada con corrección: el nombre correcto del grupo", () => {
  const s = sol({ equipos: [{ device_id: "d1", serial: "24522A0601", unit_id: "275919", radio_name: "BRAVO*1", modelo: "PNC360S-R", ip: "main.cecomunica.net", gps: true,
    grupos: ["GENERAL (Pan-Deportes)", "LOGISTICA"] }] });
  const m = P.mover(s, "procesar", { correccion: { nota: " ", renombres: [{ de: "general (pan-deportes)", a: "GENERAL PD" }, { de: "", a: "X" }, { de: "A", a: "A" }] } }, victor, cfg);
  assert.equal(m.estado, "procesada");
  assert.deepEqual(m.campos.correccion, { nota: "", renombres: [{ de: "general (pan-deportes)", a: "GENERAL PD" }] });
  assert.deepEqual(m.equipos[0].grupos, ["GENERAL PD", "LOGISTICA"]);
  assert.equal(m.historial.nota, 'El grupo "general (pan-deportes)" se llama "GENERAL PD"');

  // Sin corrección no se toca la foto.
  const limpio = P.mover(s, "procesar", {}, victor, cfg);
  assert.equal(limpio.campos.correccion, null);
  assert.equal(limpio.equipos, undefined);
  assert.equal(limpio.historial.nota, "");

  // Si el radio ya tenía el nombre nuevo, no queda duplicado.
  assert.deepEqual(P.renombrar(["GENERAL", "General PD", "GENERAL PD"], [{ de: "GENERAL", a: "GENERAL PD" }]), { grupos: ["GENERAL PD"], cambio: true });
  assert.deepEqual(P.renombrar(["A", "B"], [{ de: "C", a: "D" }]), { grupos: ["A", "B"], cambio: false });
  assert.equal(P.correccion({ nota: "", renombres: [] }), null);
  assert.deepEqual(P.correccion({ nota: "Quedó en el servidor gob" }), { nota: "Quedó en el servidor gob", renombres: [] });
});

test("P5 — no coincide: lo que el taller encontró", () => {
  const proc = sol({ estado: "procesada" });
  assert.throws(() => P.mover(proc, "devolver", { diferencias: {} }, marcos, cfg), /qué no coincide/);

  const m = P.mover(proc, "devolver", { diferencias: { faltan: ["SEGURIDAD", "seguridad", " COCINA "], sobran: "PRUEBA 1, PRUEBA 2", nota: "El radio solo trae 10 grupos" } }, marcos, cfg);
  assert.equal(m.estado, "devuelta");
  assert.deepEqual(m.campos.diferencias, { seriales: [], faltan: ["SEGURIDAD", "COCINA"], sobran: ["PRUEBA 1", "PRUEBA 2"], nota: "El radio solo trae 10 grupos" });
  assert.equal(m.campos.vueltas, 1);
  assert.equal(m.historial.nota, "Faltan 2: SEGURIDAD, COCINA · Sobran 2: PRUEBA 1, PRUEBA 2 · El radio solo trae 10 grupos");

  // Solo en algunos radios; un serial que no es de la solicitud se ignora.
  const uno = P.diferencias({ seriales: ["24522a-0602", "OTRO999"], faltan: ["GENERAL"] }, proc);
  assert.deepEqual(uno.errores, []);
  assert.deepEqual(uno.dif.seriales, ["24522A0602"]);
  assert.equal(P.textoDiferencias(uno.dif), "Falta: GENERAL · En 1 radio: 24522A0602");
  // Marcar todos es lo mismo que no marcar ninguno.
  assert.deepEqual(P.diferencias({ seriales: ["24522A0601", "24522A0602", "24522A0603"], nota: "x" }, proc).dif.seriales, []);

  // Segunda vuelta.
  assert.equal(P.mover(sol({ estado: "procesada", vueltas: 1 }), "devolver", { diferencias: { nota: "Sigue sin el selector" } }, brenda, cfg).campos.vueltas, 2);
});

test("P6 — la hoja de programación por serial", () => {
  const vieja = sol({ id: "a", numero: "PL-0001", estado: "verificada", created_at: new Date("2026-11-01T10:00:00Z") });
  const nueva = sol({ id: "b", numero: "PL-0007", estado: "procesada", created_at: new Date("2026-12-02T10:00:00Z"),
    equipos: [{ ...vieja.equipos[0], grupos: ["GENERAL", "SEGURIDAD", "COCINA"] }] });
  const cancelada = sol({ id: "c", numero: "PL-0009", estado: "cancelada", created_at: new Date("2026-12-05T10:00:00Z") });
  const hoja = P.hojaPorSerial([vieja, cancelada, nueva]);
  assert.equal(hoja.size, 3);
  assert.equal(hoja.get("24522A0601").sol.numero, "PL-0007", "manda la más reciente que no esté cancelada");
  assert.deepEqual(hoja.get("24522A0601").equipo.grupos, ["GENERAL", "SEGURIDAD", "COCINA"]);
  assert.equal(hoja.get("24522A0602").sol.numero, "PL-0001");
  assert.equal(hoja.get(P.serialNorm(" 24522a-0603 ")).equipo.unit_id, "275903");
  assert.equal(P.hojaPorSerial([]).size, 0);

  assert.equal(P.paraTaller(sol()).tono, "aviso");
  assert.match(P.paraTaller(sol()).texto, /todavía no ha procesado la solicitud PL-0001/);
  assert.match(P.paraTaller(sol({ estado: "procesada" })).texto, /radio en mano/);
  assert.match(P.paraTaller(sol({ estado: "verificada", verificada: { por_nombre: "Marcos Pérez" } })).texto, /Verificada por Marcos Pérez/);
  assert.equal(P.gruposIguales(sol()), true);
  assert.equal(P.gruposIguales(nueva), true);
  assert.equal(P.gruposIguales(sol({ equipos: [{ grupos: ["A"] }, { grupos: ["a", "B"] }] })), false);
  assert.deepEqual(P.gruposDe(sol({ equipos: [{ grupos: ["A"] }, { grupos: ["a", "B"] }] })), ["A", "B"]);
});

test("P7 — los avisos", () => {
  const s = sol({ nota: "Entrega el miércoles" });
  const ped = P.aviso("pedida", s, "Brenda Martinez");
  assert.deepEqual(ped.para, ["plataforma"]);
  assert.equal(ped.asunto, "PL-0001 · SHEBANDOWAN: crear 3 IDs");
  assert.match(ped.intro, /^Brenda Martinez pide crear 3 IDs para SHEBANDOWAN/);
  assert.equal(ped.tabla, true, "plataforma recibe la tabla, como en el correo de antes");
  assert.ok(ped.lineas.includes("gestión GA20261202-01 · contrato SERV20261118-02"));
  assert.ok(notas(ped).includes("Nota de quien la pidió: Entrega el miércoles"));
  assert.equal(ped.notas[0].de, "pidio");
  assert.equal(ped.cta.path, "/POC/plataforma.html?s=s1");

  const proc = P.aviso("procesada", sol({ estado: "procesada", correccion: { nota: "", renombres: [{ de: "GENERAL", a: "GENERAL PD" }] } }), "Victor Mariche");
  assert.deepEqual(proc.para, ["taller", "pidio"]);
  assert.match(proc.asunto, /procesada, ya se puede programar/);
  assert.ok(notas(proc).some((l) => /Corrección de plataforma: El grupo "GENERAL" se llama "GENERAL PD"/.test(l)));
  assert.equal(proc.notas.find((n) => /Corrección/.test(n.rotulo)).de, "plataforma");

  const dv = P.aviso("devuelta", sol({ estado: "devuelta", diferencias: { seriales: [], faltan: ["COCINA"], sobran: [], nota: "" } }), "Marcos Pérez");
  assert.deepEqual(dv.para, ["plataforma"]);
  assert.deepEqual(dv.cc, ["pidio"], "quien la pidió se entera sin tener que reenviar nada");
  assert.ok(dv.lineas.includes("Falta: COCINA"));

  assert.deepEqual(P.aviso("no_procede", sol({ no_procede_motivo: "El cliente desistió" }), "Victor").para, ["pidio"]);
  assert.deepEqual(P.aviso("cancelada", s, "Brenda").para, ["plataforma"]);
  assert.equal(P.aviso("verificada", s, "Marcos"), null, "la verificación cierra sin correo");
  assert.equal(P.aviso("pedida", null, "x"), null);

  const cambio = P.aviso("pedida", sol({ tipo: "cambio" }), "Brenda");
  assert.equal(cambio.asunto, "PL-0001 · SHEBANDOWAN: cambio en 3 radios");
  assert.match(cambio.intro, /pide un cambio en plataforma/);
});

// ── Fase 2 (2026-12-07): desconectar y reconectar también son solicitudes ──
//   P9  — No pasan por el taller: al procesarlas quedan hechas.
//   P10 — Lo que ya estaba pedido: no se repite; lo contrario se cancela solo.
//   P11 — Lo que pide el app (la entrega de un reemplazo).
const desc = (o = {}) => {
  const { doc } = P.armar({ tipo: "desconectar", nota: "Falta de pago — factura 11234" }, [dev(1, { sim_number: "8950701" }), dev(2)]);
  return { id: "s9", numero: "PL-0009", estado: "pendiente", abierta: true, vueltas: 0,
    pedida: { por_uid: "bre", por_nombre: "Brenda Martinez" }, ...doc, ...o };
};

test("P9 — desconectar y reconectar: sin taller, quedan hechas", () => {
  // Ni Unit ID ni nota obligatorios: la baja ya pasó en la Base PoC.
  assert.deepEqual(P.armar({ tipo: "desconectar" }, [dev(1, { unit_id: "" })]).errores, []);
  assert.deepEqual(P.armar({ tipo: "reconectar" }, [dev(1)]).errores, []);
  assert.match(P.armar({ tipo: "reconectar" }, [dev(1, { deleted: true })]).errores.join(" "), /ficha cerrada/);

  const s = desc();
  assert.equal(s.equipos[0].sim, "8950701", "la foto guarda el SIM que el radio tenía al pedir");
  assert.equal(P.titulo(s), "Desconectar 2 radios");
  assert.equal(P.titulo(desc({ tipo: "reconectar", equipos: [s.equipos[0]] })), "Reconectar 1 radio");
  assert.equal(P.resumen(s), "HYTERA P50 · main.cecomunica.net", "el título ya dice cuántos, y los grupos no cuentan");
  assert.equal(P.vaATaller(s), false);
  assert.equal(P.vaATaller(sol()), true);
  assert.equal(P.vaATaller({ tipo: "rara" }), true, "un tipo desconocido sigue el camino largo");

  assert.deepEqual(P.acciones(s, victor, cfg), ["procesar", "no_procede", "cancelar"]);
  assert.deepEqual(P.acciones(s, marcos, cfg), [], "el taller no tiene nada que hacer aquí");
  assert.equal(P.meToca(s, victor, cfg), true);

  const m = P.mover(s, "procesar", { correccion: { nota: " dos ya estaban  desconectados ", renombres: [{ de: "GENERAL", a: "X" }] } }, victor, cfg);
  assert.equal(m.estado, "hecha");
  assert.equal(m.firmar, "procesada");
  assert.equal(m.equipos, undefined, "no hay grupos que renombrar");
  assert.deepEqual(m.campos.correccion, { nota: "dos ya estaban desconectados", renombres: [] });
  assert.equal(m.historial.accion, "desconectados en plataforma");
  assert.equal(P.mover(desc({ tipo: "reconectar" }), "procesar", {}, victor, cfg).historial.accion, "reconectados en plataforma");
  assert.equal(P.mover(s, "procesar", {}, victor, cfg).campos.correccion, null);
  assert.ok(!P.ABIERTAS.includes("hecha"), "hecha es un cierre");
  assert.deepEqual(P.acciones(desc({ estado: "hecha" }), marcos, cfg), [], "nadie verifica una desconexión");
  assert.equal(P.meToca(desc({ estado: "hecha" }), marcos, cfg), false);

  // La hoja de programación de una orden no se entera de una desconexión.
  const crear = sol({ id: "a", numero: "PL-0001", estado: "verificada", created_at: new Date("2026-11-01T10:00:00Z") });
  const baja = desc({ created_at: new Date("2026-12-05T10:00:00Z") });
  assert.equal(P.hojaPorSerial([crear, baja]).get("24522A0601").sol.numero, "PL-0001");

  // Los avisos.
  const ped = P.aviso("pedida", s, "Brenda Martinez");
  assert.deepEqual(ped.para, ["plataforma"]);
  assert.equal(ped.asunto, "PL-0009 · SHEBANDOWAN: desconectar 2 radios");
  assert.match(ped.intro, /^Brenda Martinez pide desconectar 2 radios de SHEBANDOWAN en plataforma\. Cuando esté, márcala como hecha/);
  assert.ok(notas(ped).includes("Motivo de la desconexión: Falta de pago — factura 11234"));
  assert.equal(ped.tabla, true);
  const hecha = P.aviso("hecha", desc({ estado: "hecha", correccion: { nota: "Listo", renombres: [] } }), "Victor Mariche");
  assert.deepEqual(hecha.para, ["pidio"], "se entera quien la pidió; el taller no");
  assert.equal(hecha.asunto, "PL-0009 · SHEBANDOWAN: desconectados en plataforma");
  assert.match(hecha.intro, /Victor Mariche ya desconectó en plataforma los 2 radios/);
  assert.ok(notas(hecha).includes("Respuesta de plataforma: Listo"));
  const re1 = P.aviso("hecha", desc({ tipo: "reconectar", estado: "hecha", equipos: [s.equipos[0]] }), "Victor");
  assert.equal(re1.asunto, "PL-0009 · SHEBANDOWAN: reconectado en plataforma");
  assert.match(re1.intro, /ya reconectó en plataforma el radio/);
  assert.match(P.aviso("pedida", desc({ tipo: "reconectar", nota: "" }), "Brenda").intro, /pide reconectar 2 radios/);
});

test("P10 — lo que ya estaba pedido", () => {
  const baja = desc();                                   // d1 y d2, pendiente
  // Lo mismo otra vez: esos radios no se piden de nuevo.
  let c = P.cruzar("desconectar", ["d1", "d2", "d3"], [baja]);
  assert.deepEqual(c.saltar, ["d1", "d2"]);
  assert.deepEqual(c.ya, ["PL-0009"]);
  assert.deepEqual(c.cancelar, []);

  // El cliente pagó antes de que plataforma los desconectara: la reconexión
  // cubre toda la baja → la baja se cancela y no se pide nada.
  c = P.cruzar("reconectar", ["d1", "d2"], [baja]);
  assert.deepEqual(c.cancelar.map((s) => s.numero), ["PL-0009"]);
  assert.deepEqual(c.saltar, ["d1", "d2"]);
  assert.deepEqual(c.parciales, []);
  assert.match(P.motivoCruce("reconectar"), /Si ya los habías desconectado en plataforma, vuelve a conectarlos/);
  assert.match(P.motivoCruce("desconectar"), /Si ya los habías reconectado en plataforma, desconéctalos/);

  // Solo uno de los dos: la baja sigue, la reconexión se pide y lo deja dicho.
  c = P.cruzar("reconectar", ["d1", "d7"], [baja]);
  assert.deepEqual(c.cancelar, []);
  assert.deepEqual(c.saltar, []);
  assert.deepEqual(c.parciales, [{ numero: "PL-0009", n: 1 }]);

  // Lo ya atendido, lo de otro radio y las de crear IDs no cuentan.
  c = P.cruzar("reconectar", ["d1", "d2"], [desc({ estado: "hecha" }), desc({ equipos: [{ device_id: "d5" }] }), sol()]);
  assert.deepEqual(c, { saltar: [], cancelar: [], ya: [], parciales: [] });
  assert.deepEqual(P.cruzar("desconectar", [], null), { saltar: [], cancelar: [], ya: [], parciales: [] });

  // Cancelar deja el motivo, y el aviso lo lleva.
  const m = P.mover(baja, "cancelar", { motivo: "Se pidió por error" }, brenda, cfg);
  assert.equal(m.campos.cancelada_motivo, "Se pidió por error");
  assert.ok(notas(P.aviso("cancelada", desc({ cancelada_motivo: P.motivoCruce("reconectar") }), "Brenda")).some((l) => /^Por qué se canceló: Se reconectaron en la Base PoC/.test(l)));
});

test("P11 — lo que pide el app: el radio que sale en un reemplazo", () => {
  const cerrada = dev(1, { deleted: true, activo: false, sim_number: "", cierre: { sim_number: "8950799" } });
  // De una ficha cerrada, una persona solo pide la desconexión (Brenda,
  // 2026-12-18: tras una devolución, sin reabrir la ficha); el app también.
  assert.deepEqual(P.armar({ tipo: "desconectar" }, [cerrada]).errores, []);
  for (const t of ["crear", "reconectar"]) assert.match(P.armar({ tipo: t }, [cerrada]).errores.join(" "), /solo se pide la desconexión/);
  assert.match(P.armar({ tipo: "cambio", nota: "x" }, [cerrada]).errores.join(" "), /ficha cerrada/);
  const { errores, doc } = P.armar({ tipo: "desconectar", sistema: true, gestion_id: "GR20261126-02",
    origen: { tipo: "reemplazo", gestion_id: "GR20261126-02", orden_id: "2026112604" }, nota: "Sale por el reemplazo" }, [cerrada]);
  assert.deepEqual(errores, []);
  assert.equal(doc.gestion_id, "GR20261126-02", "la gestión es la del reemplazo, no la que registró el radio");
  assert.deepEqual(doc.origen, { tipo: "reemplazo", gestion_id: "GR20261126-02", orden_id: "2026112604" });
  assert.equal(doc.equipos[0].sim, "8950799", "el SIM que tenía al cerrarse la ficha");
  // Desde el navegador esos campos no entran.
  const ajeno = P.armar({ tipo: "desconectar", gestion_id: "FALSA", origen: { tipo: "reemplazo" } }, [dev(1)]).doc;
  assert.equal(ajeno.gestion_id, "GA20261202-01");
  assert.equal(ajeno.origen, undefined);
});

// ── Fase 3: las consolas de despacho ───────────────────────────────────────
// "ASESORIA EN PROTECCION, S.A. // CREAR CONSOLA // SERV20261008-01" → "consola
// creada. Contraseña: …" (oct-2026). La consola es una solicitud propia: la
// atiende quien crea las consolas, la verifica Recepción y la clave no viaja.
//   P12 — Pedir una consola: aparte de los radios, una por solicitud.
//   P13 — El recorrido: quién la atiende, quién la verifica, quién ve la clave.
//   P14 — La credencial: su forma, cuándo es obligatoria, y que no se filtra.
const consola = (o = {}) => ({ id: "con1", cliente_id: "cli-1", cliente_nombre: "MEDICINA LEGAL", serial: "CONSOLA", unit_id: "MEDLEGAL1",
  radio_name: "CONSOLA MED. LEGAL", modelo: "", ip: "gob.cecomunica.net", gps: false,
  grupos: ["ML-SEGURIDAD", "ML-ESCOLTA", "ML-TRANSPORTE", "ML-EMERGENCIA"], contrato_id: "SERV20261005-01", ...o });
const solCon = (o = {}) => ({ id: "s20", numero: "PL-0020", estado: "pendiente", abierta: true, vueltas: 0,
  pedida: { por_uid: "bre", por_nombre: "Brenda Martinez" }, ...P.armar({ tipo: "consola" }, [consola()]).doc, ...o });
// Victor atiende la plataforma; las consolas las crea Alberto (por lista) o administración.
const cfgCon = { ...cfg, plataforma_consolas: ["Alberto@Empresa.com"], poc_claves_lectores: ["marcos@empresa.com"] };
const zuleika = { uid: "zul", rol: "administrador", email: "zuleika@empresa.com", nombre: "Zuleika" };
const otraRecep = { uid: "otr", rol: "recepcion", email: "otra@empresa.com", nombre: "Otra" };

test("P12 — pedir una consola: aparte de los radios, una por solicitud", () => {
  const { errores, doc } = P.armar({ tipo: "consola", nota: "se instala el lunes" }, [consola()]);
  assert.deepEqual(errores, []);
  assert.equal(P.titulo(doc), "Crear consola");
  assert.equal(P.resumen(doc), "CONSOLA MED. LEGAL · 4 grupos · gob.cecomunica.net");
  assert.deepEqual(doc.seriales_norm, [], '"CONSOLA" no es un serial: no se busca desde una orden');
  assert.equal(P.esDeConsola(doc), true);
  assert.equal(P.vaATaller(doc), false);
  assert.equal(P.seVerifica(doc), true);
  assert.equal(P.esConsola({ serial: " consola " }), true);
  assert.equal(P.esConsola({ serial: "24522A0601" }), false);

  assert.match(P.armar({ tipo: "consola" }, [consola(), consola({ id: "con2", unit_id: "MEDLEGAL2" })]).errores.join(" "), /Cada consola va en su propia solicitud/);
  assert.match(P.armar({ tipo: "consola" }, [dev(1)]).errores.join(" "), /no es una consola/);
  assert.match(P.armar({ tipo: "consola_cambio" }, [consola()]).errores.join(" "), /qué hay que cambiar/);
  assert.deepEqual(P.armar({ tipo: "consola_cambio", nota: "agregar el grupo ML-MORGUE" }, [consola()]).errores, []);
  // Una consola no se cuela en un pedido de radios (iría a plataforma y al taller).
  assert.match(P.armar({ tipo: "crear" }, [dev(1), consola()]).errores.join(" "), /Las consolas se piden aparte/);
  assert.match(P.armar({ tipo: "cambio", nota: "x" }, [consola()]).errores.join(" "), /Las consolas se piden aparte/);
  // Desconectarla se pide como cualquier equipo (a quién le llega: P15).
  assert.deepEqual(P.armar({ tipo: "desconectar" }, [consola()]).errores, []);
  // La hoja de programación de una orden no la toma, y no se cruza con bajas.
  assert.equal(P.hojaPorSerial([solCon()]).size, 0);
  assert.deepEqual(P.cruzar("desconectar", ["con1"], [solCon()]), { saltar: [], cancelar: [], ya: [], parciales: [] });
});

test("P13 — consola: quién la atiende, quién la verifica, a quién le toca", () => {
  const s = solCon();
  // La atiende quien crea las consolas, o administración. NO quien atiende la plataforma.
  assert.deepEqual(P.acciones(s, alberto, cfgCon), ["procesar", "no_procede", "cancelar"]);
  assert.deepEqual(P.acciones(s, victor, cfgCon), ["cancelar"], "Victor pide (es recepción), pero no la procesa");
  assert.deepEqual(P.acciones(s, { ...victor, rol: "tecnico" }, cfgCon), []);
  assert.deepEqual(P.acciones(s, { ...marcos, email: "alberto@empresa.com" }, cfgCon), ["procesar", "no_procede"], "por la lista, sin ser administrador");
  assert.equal(P.meToca(s, alberto, cfgCon), true);
  assert.equal(P.meToca(s, zuleika, cfgCon), false, "hay quien crea las consolas: no es de toda administración");
  assert.equal(P.meToca(s, zuleika, cfg), true, "sin lista, es de administración");
  assert.equal(P.meToca(s, victor, cfgCon), false);
  assert.equal(P.esperaA(s), "Espera a quien crea las consolas");

  // Procesada: la verifica Recepción (entra a la consola), no el taller.
  const p = solCon({ estado: "procesada", credencial: { version: 1 } });
  assert.deepEqual(P.acciones(p, brenda, cfgCon), ["verificar", "devolver"]);
  assert.deepEqual(P.acciones(p, marcos, cfgCon), []);
  assert.deepEqual(P.acciones(p, solangel, cfgCon), []);
  assert.equal(P.meToca(p, brenda, cfgCon), true);
  assert.equal(P.meToca(p, marcos, cfgCon), false);
  assert.equal(P.meToca(solCon({ estado: "procesada", pedida: { por_uid: "zul" } }), zuleika, cfgCon), true, "si la pidió administración, le toca verificarla");
  assert.equal(P.esperaA(p), "Espera a Recepción: entrar a la consola y verificar");
  assert.equal(P.mover(p, "verificar", {}, brenda, cfgCon).estado, "verificada");
  const d = P.mover(p, "devolver", { diferencias: { faltan: ["ML-EMERGENCIA"], nota: "no entra con esa clave" } }, brenda, cfgCon);
  assert.equal(d.estado, "devuelta");
  assert.equal(P.esperaA({ ...p, estado: "devuelta" }), "Espera a quien crea las consolas: Recepción dice que no coincide");

  // Quién ve el usuario y la clave: administración, quien las crea, un lector
  // de la bóveda y quien la pidió. No toda Recepción, no el taller.
  assert.equal(P.puedeVerCredencial(p, brenda, cfgCon), true, "quien la pidió");
  assert.equal(P.puedeVerCredencial(p, alberto, cfgCon), true);
  assert.equal(P.puedeVerCredencial(p, zuleika, cfgCon), true);
  assert.equal(P.puedeVerCredencial(p, marcos, cfgCon), true, "lector de la bóveda");
  assert.equal(P.puedeVerCredencial(p, otraRecep, cfgCon), false, "otra persona de Recepción, no");
  assert.equal(P.puedeVerCredencial(p, victor, cfgCon), false);
  assert.equal(P.puedeVerCredencial(p, solangel, cfgCon), false);
  assert.equal(P.puedeVerCredencial(solCon(), brenda, cfgCon), false, "todavía no hay credencial");
  assert.equal(P.puedeVerCredencial(sol({ credencial: { version: 1 } }), alberto, cfgCon), false, "no es una consola");

  // Los avisos: a quien crea las consolas; a quien la pidió; nunca al taller.
  let a = P.aviso("pedida", s, "Brenda");
  assert.deepEqual([a.para, a.cc], [["consolas"], []]);
  assert.equal(a.asunto, "PL-0020 · MEDICINA LEGAL: crear consola");
  assert.match(a.intro, /deja ahí el usuario y la clave: quedan guardados en la bóveda y no viajan por correo/);
  a = P.aviso("procesada", p, "Alberto");
  assert.deepEqual(a.para, ["pidio"]);
  assert.equal(a.asunto, "PL-0020 · MEDICINA LEGAL: consola creada, falta verificar");
  assert.match(a.intro, /no van en este correo/);
  a = P.aviso("devuelta", { ...p, diferencias: d.campos.diferencias }, "Brenda");
  assert.deepEqual([a.para, a.cc], [["consolas"], ["pidio"]]);
  assert.ok(a.lineas.some((l) => /Falta: ML-EMERGENCIA · no entra con esa clave/.test(l)));
  assert.deepEqual(P.aviso("cancelada", s, "Brenda").para, ["consolas"]);
  assert.deepEqual(P.aviso("cancelada", sol(), "Brenda").para, ["plataforma"], "las de radios siguen yendo a plataforma");
  assert.equal(P.aviso("pedida", solCon({ tipo: "consola_cambio", nota: "agregar ML-MORGUE" }), "Brenda").asunto, "PL-0020 · MEDICINA LEGAL: cambio en la consola");
  assert.deepEqual(P.responsablesConsolas({ plataforma_consolas: "alberto@empresa.com" }), [], "una lista mal guardada no habilita a nadie");
});

// Alberto, 2026-12-08: "desconectar consola debe venir a mí también". Todo lo
// que es SOLO de consolas es de quien las crea, no de quien atiende la plataforma.
test("P15 — desconectar o reconectar una consola: a quien crea las consolas", () => {
  const firma = { id: "s30", numero: "PL-0030", estado: "pendiente", abierta: true, vueltas: 0, pedida: { por_uid: "bre", por_nombre: "Brenda Martinez" } };
  const con2 = consola({ id: "con2", unit_id: "MEDLEGAL2", radio_name: "CONSOLA MORGUE" });
  const d = { ...firma, ...P.armar({ tipo: "desconectar", nota: "Falta de pago" }, [consola(), con2]).doc };
  assert.equal(P.esDeConsola(d), false, "no es una solicitud de crear o cambiar consola");
  assert.equal(P.paraConsolas(d), true);
  assert.equal(P.paraConsolas(solCon()), true);
  assert.equal(P.paraConsolas(desc()), false, "la de radios sigue siendo de plataforma");
  assert.equal(P.paraConsolas({ tipo: "desconectar", equipos: [] }), false);
  assert.equal(P.titulo(d), "Desconectar 2 consolas");
  assert.equal(P.titulo({ ...d, tipo: "reconectar", equipos: d.equipos.slice(0, 1) }), "Reconectar 1 consola");
  assert.equal(P.resumen(d), "CONSOLA MED. LEGAL, CONSOLA MORGUE · gob.cecomunica.net");
  assert.equal(P.esperaA(d), "Espera a quien crea las consolas");

  // La atiende quien crea las consolas (o administración). Victor, que atiende la plataforma, no.
  assert.deepEqual(P.acciones(d, { ...marcos, email: "alberto@empresa.com" }, cfgCon), ["procesar", "no_procede"]);
  assert.deepEqual(P.acciones(d, victor, cfgCon), ["cancelar"], "Victor es recepción: la puede cancelar, no atender");
  assert.deepEqual(P.acciones(d, { ...victor, rol: "tecnico" }, cfgCon), []);
  assert.equal(P.meToca(d, alberto, cfgCon), true);
  assert.equal(P.meToca(d, victor, cfgCon), false);
  assert.equal(P.meToca(d, zuleika, cfgCon), false);
  assert.equal(P.meToca(d, zuleika, cfg), true, "sin lista de consolas, es de administración");
  // …y la de radios no cambió de dueño.
  assert.equal(P.meToca(desc(), victor, cfgCon), true);
  assert.equal(P.meToca(desc(), alberto, cfgCon), false);

  // Queda hecha, sin verificación; el historial habla de consolas.
  const m = P.mover(d, "procesar", {}, alberto, cfgCon);
  assert.equal(m.estado, "hecha");
  assert.equal(m.historial.accion, "desconectadas en plataforma");
  assert.equal(P.mover(desc(), "procesar", {}, victor, cfgCon).historial.accion, "desconectados en plataforma");
  assert.equal(P.meToca({ ...d, estado: "hecha" }, brenda, cfgCon), false);

  // Los avisos: a "consolas", y dicen consola, no radio.
  let a = P.aviso("pedida", d, "Brenda");
  assert.deepEqual(a.para, ["consolas"]);
  assert.equal(a.asunto, "PL-0030 · MEDICINA LEGAL: desconectar 2 consolas");
  assert.match(a.intro, /pide desconectar 2 consolas de MEDICINA LEGAL/);
  assert.ok(notas(a).includes("Motivo de la desconexión: Falta de pago"));
  a = P.aviso("hecha", { ...d, estado: "hecha" }, "Alberto");
  assert.deepEqual(a.para, ["pidio"]);
  assert.equal(a.asunto, "PL-0030 · MEDICINA LEGAL: desconectadas en plataforma");
  assert.match(a.intro, /ya desconectó en plataforma las 2 consolas de MEDICINA LEGAL/);
  assert.deepEqual(P.aviso("cancelada", d, "Brenda").para, ["consolas"]);
  const r1 = { ...d, tipo: "reconectar", equipos: d.equipos.slice(0, 1) };
  assert.equal(P.aviso("pedida", r1, "Brenda").asunto, "PL-0030 · MEDICINA LEGAL: reconectar 1 consola");
  assert.equal(P.aviso("hecha", r1, "Alberto").asunto, "PL-0030 · MEDICINA LEGAL: reconectada en plataforma");
  assert.deepEqual(P.aviso("pedida", desc(), "Brenda").para, ["plataforma"], "los radios siguen yendo a plataforma");

  // Radios y consolas no van en la misma solicitud: las atienden personas distintas.
  assert.match(P.armar({ tipo: "desconectar" }, [dev(1, { cliente_nombre: "MEDICINA LEGAL" }), consola()]).errores.join(" "), /Las consolas se desconectan en su propia solicitud/);
  assert.match(P.armar({ tipo: "reconectar" }, [dev(1, { cliente_nombre: "MEDICINA LEGAL" }), consola()]).errores.join(" "), /Las consolas se reconectan en su propia solicitud/);
  // Reconectar antes de que se atienda la desconexión la cancela, igual que con los radios.
  assert.deepEqual(P.cruzar("reconectar", ["con1", "con2"], [d]).cancelar.map((x) => x.numero), ["PL-0030"]);
});

test("P14 — consola: la credencial", () => {
  assert.deepEqual(P.credencial({}), { errores: [], credencial: null });
  assert.deepEqual(P.credencial({ usuario: " MEDLEGAL1 ", clave: " Kp7mWq3xTz9a " }), { errores: [], credencial: { usuario: "MEDLEGAL1", clave: "Kp7mWq3xTz9a" } });
  assert.match(P.credencial({ usuario: "MEDLEGAL1" }).errores[0], /Falta la clave/);
  assert.match(P.credencial({ clave: "Kp7mWq3xTz9a" }).errores[0], /Falta el usuario/);
  assert.match(P.credencial({ usuario: "MED LEGAL", clave: "Kp7mWq3xTz9a" }).errores[0], /sin espacios/);
  assert.match(P.credencial({ usuario: "MEDLEGAL1", clave: "abc" }).errores[0], /entre 6 y 64/);
  assert.match(P.credencial({ usuario: "MEDLEGAL1", clave: "con espacio 1" }).errores[0], /sin espacios/);

  const s = solCon();
  // Una consola nueva no se marca procesada sin dejar con qué se entra.
  assert.throws(() => P.mover(s, "procesar", {}, alberto, cfgCon), /Deja el usuario y la clave de la consola/);
  assert.throws(() => P.mover(s, "procesar", { credencial: { usuario: "MEDLEGAL1", clave: "abc" } }, alberto, cfgCon), /entre 6 y 64/);
  const m = P.mover(s, "procesar", { credencial: { usuario: "MEDLEGAL1", clave: "Kp7mWq3xTz9a" }, correccion: { nota: "quedó en gob" } }, alberto, cfgCon);
  assert.equal(m.estado, "procesada");
  assert.deepEqual(m.credencial, { usuario: "MEDLEGAL1", clave: "Kp7mWq3xTz9a" });
  // Lo que va al documento y al historial dice QUE se guardó, nunca qué.
  assert.equal(m.historial.nota, "usuario y clave en la bóveda · quedó en gob");
  assert.doesNotMatch(JSON.stringify([m.campos, m.historial]), /Kp7mWq3xTz9a|MEDLEGAL1/);

  // Tras un "no coincide", o en un cambio: solo si cambiaron.
  const dev2 = solCon({ estado: "devuelta", credencial: { version: 1 } });
  const m2 = P.mover(dev2, "procesar", {}, alberto, cfgCon);
  assert.equal(m2.estado, "procesada");
  assert.equal(m2.credencial, null);
  assert.equal(P.mover(dev2, "procesar", { credencial: { usuario: "MEDLEGAL1", clave: "Nueva2468xyz" } }, alberto, cfgCon).historial.nota, "usuario y clave nuevos, en la bóveda");
  const cambio = solCon({ tipo: "consola_cambio", nota: "agregar ML-MORGUE" });
  assert.equal(P.mover(cambio, "procesar", {}, alberto, cfgCon).credencial, null, "un cambio no exige credencial");
  // Sin credencial guardada, el correo no manda a buscar un botón que no existe.
  const sinCred = P.aviso("procesada", { ...cambio, estado: "procesada" }, "Alberto").intro;
  assert.ok(sinCred.includes(P.SIN_CREDENCIAL) && /confirma en el app que ve los grupos/.test(sinCred));
  assert.doesNotMatch(sinCred, /Ver usuario y clave/);
  assert.match(P.aviso("procesada", { ...cambio, estado: "procesada", credencial: { version: 1 } }, "Alberto").intro, /botón "Ver usuario y clave"/);
  // Ningún aviso lleva la credencial: el aviso se arma del documento, que no la tiene.
  const aviso = JSON.stringify(P.aviso("procesada", { ...s, ...m.campos, estado: "procesada", credencial: { version: 1 } }, "Alberto"));
  assert.doesNotMatch(aviso, /Kp7mWq3xTz9a/);
});

test("P8 — el servidor usa la misma lógica que la pantalla", () => {
  const raiz = path.join(__dirname, "..", "..");
  const pantalla = fs.readFileSync(path.join(raiz, "public", "js", "domain", "solicitudPlataforma.js"), "utf8");
  const servidor = fs.readFileSync(path.join(raiz, "functions", "src", "domain", "solicitudPlataforma.js"), "utf8");
  assert.equal(servidor, pantalla, "functions/src/domain/solicitudPlataforma.js tiene que ser copia exacta de public/js/domain/solicitudPlataforma.js");
  // El módulo siempre publica en window (el navegador) y en module.exports (functions).
  assert.match(pantalla, /window\.SolicitudPlataforma = API/);
});

// ── Mejoras de la primera semana (Brenda, 2026-12-11) ──────────────────────
const PUB = path.join(__dirname, "..", "..", "public");
const lee = (...p) => fs.readFileSync(path.join(PUB, ...p), "utf8");

test("P16 — cada tipo tiene su color en la lista", () => {
  assert.equal(P.tonoTipo({ tipo: "crear" }), "crear");
  assert.equal(P.tonoTipo({ tipo: "cambio" }), "cambio");
  assert.equal(P.tonoTipo({ tipo: "desconectar" }), "desconectar");
  assert.equal(P.tonoTipo({ tipo: "reconectar" }), "reconectar");
  assert.equal(P.tonoTipo({ tipo: "consola" }), "crear", "crear una consola es crear");
  assert.equal(P.tonoTipo({ tipo: "consola_cambio" }), "cambio");
  // Cuatro colores distintos: desconectar y crear no se confunden.
  assert.equal(new Set(["crear", "cambio", "desconectar", "reconectar"].map((t) => P.tonoTipo({ tipo: t }))).size, 4);
  const css = lee("css", "plataforma.css");
  for (const t of new Set(Object.values(P.TIPOS).map((x) => x.tono))) assert.match(css, new RegExp(`\\.pl-tt--${t} \\{`), `falta el color de "${t}" en plataforma.css`);
  assert.match(lee("js", "ui", "plataforma-ui.js"), /class="pl-tt pl-tt--\$\{P\(\)\.tonoTipo\(s\)\}"/);
  assert.match(lee("js", "pages", "plataforma-bandeja.js"), /U\(\)\.tipoHtml\(s\)/, "la tarjeta de la bandeja pinta el tipo con su color");
});

test("P17 — pedir la desconexión deja inactivos los radios; reconectar, activos", () => {
  const radios = [dev(1, { activo: true }), dev(2), dev(3, { activo: false }), dev(4, { activo: true, deleted: true })];
  // Sin el campo, un radio cuenta como activo (así lo lee la Base PoC).
  assert.deepEqual(P.cambianDeEstado("desconectar", radios).map((d) => d.id), ["d1", "d2"], "los activos de ficha abierta");
  assert.deepEqual(P.cambianDeEstado("reconectar", radios).map((d) => d.id), ["d3"], "los inactivos");
  assert.deepEqual(P.cambianDeEstado("crear", radios), [], "crear o cambiar no toca el estado");
  assert.deepEqual(P.cambianDeEstado("cambio", radios), []);
  assert.deepEqual(P.cambianDeEstado("desconectar", null), []);
  // El sello de la baja: un motivo de la lista, y el detalle recortado.
  assert.deepEqual(P.baja({ motivo: "falta_pago", detalle: "  factura   11234 " }), { motivo: "falta_pago", detalle: "factura 11234" });
  assert.deepEqual(P.baja({ motivo: "inventado" }), { motivo: "otro", detalle: "" });
  assert.deepEqual(P.baja(null), { motivo: "otro", detalle: "" });
  assert.equal(P.baja({ detalle: "x".repeat(300) }).detalle.length, 120);
  assert.equal(P.motivoBaja("falta_pago"), "Falta de pago");
  // Los mismos motivos que "Dar de baja" de la Base PoC.
  const baja = lee("js", "pages", "poc-baja.js");
  for (const m of P.MOTIVOS_BAJA) assert.ok(baja.includes(`v: '${m.v}',`) && baja.includes(`t: '${m.t}'`), `poc-baja.js no trae el motivo "${m.v}" / "${m.t}"`);
  assert.equal((baja.match(/\{ v: '[a-z_]+',\s+t: '/g) || []).length, P.MOTIVOS_BAJA.length, "poc-baja.js tiene un motivo que la solicitud no conoce");
  // El servidor lo hace en la misma transacción que el pedido, y deja el log.
  const srv = fs.readFileSync(path.join(__dirname, "..", "src", "callable", "solicitudesPlataforma.js"), "utf8");
  assert.match(srv, /const cambian = sistema \? \[\] : P\.cambianDeEstado\(tipo, devices\);/, "lo que pide el app solo no cambia el estado");
  assert.match(srv, /activo: false, inactivo_desde: ahora, inactivo_por: actor\.email \|\| null, inactivo_motivo: sello\.motivo, inactivo_detalle: sello\.detalle/);
  assert.match(srv, /tx\.set\(db\.collection\("poc_logs"\)\.doc\(\)/);
  assert.match(srv, /estado_cambiado: r\.estado/);
  // La pantalla: el diálogo pide el motivo y la Base PoC pregunta por los SIM.
  const ui = lee("js", "ui", "plataforma-ui.js");
  assert.match(ui, /id="plPedMotivo"/);
  assert.match(ui, /\.\.\.\(baja \? \{ baja \} : \{\}\)/);
  assert.match(lee("js", "pages", "poc-plataforma.js"), /SimLiberar\.procesarDesactivados\(cambios\)/);
});

test("P18 — la foto guarda la telefónica, el teléfono del SIM y las notas", () => {
  const e = P.equipo({ id: "d1", serial: "24813A0555", unit_id: "275992", operador: " TIGO ", sim_number: "8950702902419318338", sim_phone: 68203368, notas: "  Entregar   con clip " });
  assert.equal(e.operador, "TIGO");
  assert.equal(e.telefono, "68203368", "el teléfono puede venir como número");
  assert.equal(e.notas, "Entregar con clip");
  assert.equal(e.sim, "8950702902419318338");
  // Una ficha cerrada ya soltó el SIM: queda lo que tenía al cerrarse.
  const c = P.equipo({ id: "d2", serial: "X", deleted: true, operador: "", sim_number: "", cierre: { operador: "+MOVIL", sim_number: "8950701", sim_phone: "60001111" } });
  assert.deepEqual([c.operador, c.sim, c.telefono], ["+MOVIL", "8950701", "60001111"]);
  // La foto se completa con la Base PoC al mostrarla, sin tocar la solicitud
  // (las viejas no guardaban la telefónica; el SIM puede llegar después).
  const svc = lee("js", "services", "plataformaService.js");
  assert.match(svc, /P\(\)\.alDia\(e, fichas\.get\(e\.device_id\)\)/);
  assert.match(svc, /completar, consolasYGrupos, llamar/);
});

test("P19 — las etiquetas de entrega salen de la solicitud", () => {
  const { doc } = P.armar({ tipo: "crear" }, [
    dev(1, { operador: "TIGO", sim_number: "8950701", radio_name: "WPB18" }),
    dev(2, { operador: "+MOVIL", sim_number: "8950702", radio_name: "WPB17" }),
    dev(3),
  ]);
  const s = { ...doc, id: "s1", numero: "PL-0004" };
  const todas = P.etiquetas(s);
  assert.equal(todas.length, 3, "una por radio");
  assert.deepEqual(todas[0], { empresa: "SHEBANDOWAN", serial: "24522A0601", nombre: "WPB18", telefonica: "TIGO", sim: "8950701", unit_id: "275901" });
  assert.deepEqual([todas[2].telefonica, todas[2].sim], ["", ""], "sin SIM todavía: la etiqueta sale con el campo vacío");
  // Desde una orden: solo sus seriales, se escriban como se escriban.
  assert.deepEqual(P.etiquetas(s, ["24522a06-02"]).map((e) => e.serial), ["24522A0602"]);
  assert.deepEqual(P.etiquetas(s, []).length, 3, "sin seriales = todos");
  assert.deepEqual(P.etiquetas(null), []);
  // Una consola no lleva etiqueta.
  const con = P.armar({ tipo: "consola" }, [dev(9, { serial: "CONSOLA" })]).doc;
  assert.deepEqual(P.etiquetas(con), []);
  // La página usa los campos de la plantilla del taller.
  const pag = lee("js", "pages", "poc-etiquetas.js");
  for (const campo of ["Empresa", "Serial", "Nombre", "Telefónica", "SIM Card"]) assert.ok(pag.includes(`fila('${campo}'`), `a la etiqueta le falta "${campo}"`);
  assert.match(pag, /QC:/);
  assert.match(pag, /P\(\)\.etiquetas\(s, seriales\)/);
  assert.ok(fs.existsSync(path.join(PUB, "POC", "etiquetas.html")) && fs.existsSync(path.join(PUB, "js", "entry", "POC-etiquetas.js")));
  assert.match(lee("js", "ui", "plataforma-ui.js"), /\/POC\/etiquetas\.html\?/);
});

test("P20 — todos los avisos llevan la tabla y lo que se pidió", () => {
  const s = sol({ nota: "Entrega el miércoles" });
  const d = desc();
  const consola = { ...P.armar({ tipo: "consola" }, [dev(9, { serial: "CONSOLA" })]).doc, id: "s3", numero: "PL-0003", estado: "pendiente", pedida: { por_uid: "bre", por_nombre: "Brenda Martinez" } };
  const casos = [
    ["pedida", s], ["procesada", sol({ estado: "procesada" })],
    ["devuelta", sol({ estado: "devuelta", diferencias: { seriales: [], faltan: ["COCINA"], sobran: [], nota: "" } })],
    ["no_procede", sol({ no_procede_motivo: "El cliente desistió" })], ["cancelada", s],
    ["pedida", d], ["hecha", { ...d, estado: "hecha" }], ["cancelada", d],
    ["pedida", consola], ["procesada", { ...consola, estado: "procesada" }], ["devuelta", { ...consola, estado: "devuelta", diferencias: { seriales: [], faltan: [], sobran: [], nota: "no entra" } }],
  ];
  for (const [paso, x] of casos) {
    const av = P.aviso(paso, x, "Victor Mariche");
    assert.equal(av.tabla, true, `el aviso "${paso}" de ${x.tipo} va sin la tabla de equipos`);
    if (paso !== "pedida") assert.ok(av.lineas.includes("Pidió: Brenda Martinez"), `el aviso "${paso}" de ${x.tipo} no dice quién la pidió`);
  }
  // El caso del correo: "ya desconectó el radio de SEPROSA" no decía cuál ni por qué.
  const hecha = P.aviso("hecha", { ...d, estado: "hecha" }, "Victor Mariche");
  assert.ok(notas(hecha).includes("Motivo de la desconexión: Falta de pago — factura 11234"));
  assert.ok(notas(P.aviso("procesada", sol({ estado: "procesada", nota: "Entrega el miércoles" }), "Victor")).includes("Nota de quien la pidió: Entrega el miércoles"));
  // El primer aviso no repite a quien la pidió (ya lo dice la entrada).
  assert.ok(!P.aviso("pedida", s, "Brenda Martinez").lineas.some((l) => /^Pidió:/.test(l)));

  // Crear IDs de radios que ya traen SIM: copia a quien prepara los SIM Cards.
  const conSim = { ...s, ...P.armar({ tipo: "crear" }, [dev(1, { sim_number: "8950701", operador: "TIGO" }), dev(2)]).doc };
  const av = P.aviso("pedida", conSim, "Brenda Martinez");
  assert.deepEqual(av.cc, ["sims"]);
  assert.ok(av.lineas.includes("SIM Cards: la tabla dice cuál lleva cada radio."));
  assert.deepEqual(P.aviso("pedida", s, "Brenda").cc, [], "sin SIM en la Base PoC no hay nada que preparar");
  assert.deepEqual(P.aviso("pedida", { ...conSim, tipo: "cambio", nota: "agregar grupo" }, "Brenda").cc, [], "un cambio en un radio que ya tiene el cliente sigue por correo");
  assert.deepEqual(P.aviso("pedida", { ...d }, "Brenda").cc, [], "una desconexión no es de quien prepara los SIM");
  // Quién es: la lista de configuración; mal guardada no habilita a nadie.
  assert.deepEqual(P.responsablesSims({ plataforma_sims: [" Jose.Solis@Empresa.com ", "", null, "sin-arroba"] }), ["jose.solis@empresa.com"]);
  assert.deepEqual(P.responsablesSims({ plataforma_sims: "jose@empresa.com" }), []);
  assert.deepEqual(P.responsablesSims({}), []);
  // El servidor: sin nadie configurado, el rol de inventario; y la tabla con el SIM.
  const srv = fs.readFileSync(path.join(__dirname, "..", "src", "callable", "solicitudesPlataforma.js"), "utf8");
  assert.match(srv, /return r\.length \? r : correosDeRol\(\["inventario"\]\);/);
  assert.match(srv, /SIM Card<\/th>/);
  assert.match(srv, /const MAX_FILAS_CORREO = P\.MAX_EQUIPOS;/, "el correo de respaldo lleva todos los equipos");
  assert.match(srv, /\.\.\.\(av\.tabla \? \["", \.\.\.tablaTexto\(s\)\] : \[\]\)/, "y la versión de texto también");
  assert.match(lee("js", "core", "modulos.js"), /inventario:\s+\[[^\]]*"plataforma"/, "quien prepara los SIM entra a Plataforma PoC");
  assert.match(lee("js", "pages", "admin-config.js"), /key: 'plataforma_sims'/);
});

test("P21 — la orden trae un renglón con \"Programación\"; el detalle se abre aparte", () => {
  const orden = lee("js", "pages", "ordenes-plataforma.js");
  assert.match(orden, /data-pl-programacion data-pl-id=/, "el botón Programación");
  assert.match(orden, /<i data-lucide="folder-open"><\/i> Programación<\/button>/);
  assert.match(orden, /data-pl-etiquetas data-pl-id=/, "y el de Etiquetas");
  assert.doesNotMatch(orden, /U\(\)\.equiposHtml\(/, "la tabla de radios ya no va dentro de la orden");
  assert.doesNotMatch(orden, /U\(\)\.gruposHtml\(/, "ni los grupos");
  assert.match(orden, /solo: \['verificar', 'devolver'\]/, "\"Coincide\" y \"No coincide\" siguen a la mano");
  const ui = lee("js", "ui", "plataforma-ui.js");
  assert.match(ui, /async function programacion\(s0, \{ seriales = \[\], origen = 'orden', ordenId = null \} = \{\}\)/);
  assert.match(ui, /equiposHtml\(deAqui, \{ completa: true \}\)/, "la hoja completa: SIM, telefónica, teléfono y notas");
  assert.match(ui, /e\.target\.closest\('\[data-pl-programacion\], \[data-pl-etiquetas\]'\)/);
  assert.match(ui, /data-pl-filtro/, "con muchos radios, un filtro");
  assert.match(ui, /programacion, etiquetas, urlEtiquetas, cablear, iconos, esc, uso \}/);
});

const cambio = (o = {}) => {
  const { doc } = P.armar({ tipo: "cambio", nota: "Quitar todos los grupos", ...(o.remoto ? { remoto: true } : {}) }, [dev(1), dev(2)]);
  return { id: "s9", numero: "PL-0009", estado: "pendiente", abierta: true, vueltas: 0,
    pedida: { por_uid: "bre", por_nombre: "Brenda Martinez" }, ...doc, ...o };
};

test("P22 — un cambio remoto no pasa por el taller: al procesarlo queda hecho", () => {
  // Se dice al pedir, y solo vale para un cambio.
  assert.equal(P.armar({ tipo: "cambio", nota: "x", remoto: true }, [dev(1)]).doc.remoto, true);
  assert.ok(!("remoto" in P.armar({ tipo: "cambio", nota: "x" }, [dev(1)]).doc), "sin decirlo, es de taller como siempre");
  assert.ok(!("remoto" in P.armar({ tipo: "cambio", nota: "x", remoto: "si" }, [dev(1)]).doc), "solo un true de verdad");
  for (const tipo of ["crear", "desconectar", "reconectar"]) {
    assert.ok(!("remoto" in P.armar({ tipo, remoto: true }, [dev(1)]).doc), `${tipo} no es remoto`);
  }

  const r = cambio({ remoto: true });
  const t = cambio();
  assert.equal(P.esRemoto(r), true);
  assert.equal(P.esRemoto(t), false);
  assert.equal(P.esRemoto({ tipo: "crear", remoto: true }), false);
  assert.equal(P.vaATaller(r), false, "no la verifica el taller");
  assert.equal(P.vaATaller(t), true);
  assert.equal(P.seVerifica(r), false);
  assert.equal(P.deProgramacion(r), true, "pero la tabla es la completa, con los grupos");
  assert.equal(P.titulo(r), "Cambio remoto en 2 radios");
  assert.equal(P.titulo(t), "Cambio en 2 radios");
  assert.equal(P.resumen(r), "2 radios · HYTERA P50 · 2 grupos · main.cecomunica.net");
  assert.equal(P.esperaA(r), "Espera a plataforma");

  // Plataforma la deja hecha: no hay "procesada" ni taller de por medio.
  assert.deepEqual(P.acciones(r, victor, cfg), ["procesar", "no_procede", "cancelar"]);
  const m = P.mover(r, "procesar", { correccion: { nota: "Listo, que apaguen y enciendan" } }, victor, cfg);
  assert.equal(m.estado, "hecha");
  assert.equal(m.firmar, "procesada");
  assert.deepEqual(m.historial, { accion: "cambio hecho en plataforma", nota: "Listo, que apaguen y enciendan" });
  const hecha = { ...r, estado: "hecha", correccion: m.campos.correccion };
  assert.deepEqual(P.acciones(hecha, marcos, cfg), [], "al taller no le queda nada");
  assert.deepEqual(P.acciones(hecha, brenda, cfg), []);
  assert.equal(P.meToca(r, victor, cfg), true);
  assert.equal(P.meToca(hecha, marcos, cfg), false);
  assert.equal(P.meToca(hecha, solangel, cfg), false);

  // No sale en la hoja de programación de una orden.
  assert.equal(P.hojaPorSerial([{ ...r, created_at: 2 }]).size, 0);
  assert.equal(P.hojaPorSerial([{ ...t, created_at: 2 }]).size, 2);

  // Los avisos: a plataforma al pedir, a quien la pidió al quedar hecha. Nunca al taller.
  const p = P.aviso("pedida", r, "Brenda Martinez");
  assert.deepEqual([p.para, p.cc], [["plataforma"], []]);
  assert.equal(p.asunto, "PL-0009 · SHEBANDOWAN: cambio remoto en 2 radios");
  assert.match(p.intro, /Los radios están con el cliente: el cambio es remoto y no pasa por Taller\. Cuando esté, márcala como hecha/);
  assert.ok(notas(p).includes("Qué hay que cambiar: Quitar todos los grupos"));
  assert.equal(p.tabla, true);
  const h = P.aviso("hecha", hecha, "Victor Mariche");
  assert.deepEqual([h.para, h.cc], [["pidio"], []]);
  assert.equal(h.asunto, "PL-0009 · SHEBANDOWAN: cambio hecho en plataforma");
  assert.match(h.intro, /^Victor Mariche ya hizo en plataforma el cambio en los 2 radios de SHEBANDOWAN\./);
  assert.ok(notas(h).includes("Respuesta de plataforma: Listo, que apaguen y enciendan"));
  assert.ok(h.lineas.includes("Pidió: Brenda Martinez"));
  // El de taller sigue como estaba.
  assert.match(P.aviso("pedida", t, "Brenda Martinez").intro, /eso le avisa a Taller y a Recepción/);
  assert.deepEqual(P.aviso("procesada", { ...t, estado: "procesada" }, "Victor").para, ["taller", "pidio"]);

  // El servidor: guarda el dato, y la tabla del correo es la completa.
  const srv = fs.readFileSync(path.join(__dirname, "..", "src", "callable", "solicitudesPlataforma.js"), "utf8");
  assert.match(srv, /remoto: d\.remoto === true,/);
  assert.match(srv, /if \(!P\.deProgramacion\(s\)\) \{/);
  // Un cambio remoto sin atender cuenta como pendiente del radio: la nueva lo dice.
  const remotoPend = { ...sol({ tipo: "cambio", remoto: true, nota: "x" }), numero: "PL-0030" };
  assert.deepEqual(P.pendientes("cambio", ["d1"], [remotoPend]).otras.map((o) => o.numero), ["PL-0030"], "un cambio remoto sin atender también cuenta");
  assert.match(srv, /P\.pendientes\(tipo, ids, abiertas\)/);
  // La pantalla: al pedir un cambio se dice dónde están los radios.
  const ui = lee("js", "ui", "plataforma-ui.js");
  assert.match(ui, /name="plDonde" value="taller"/);
  assert.match(ui, /name="plDonde" value="cliente"/);
  assert.match(ui, /\.\.\.\(remoto \? \{ remoto: true \} : \{\}\)/);
});

test("P23 — \"los radios están con el cliente\": se dice después y deja de esperar al taller", () => {
  // Quién: quien pide (Recepción y administración). En un cambio abierto que aún no es remoto.
  const pend = cambio();
  const proc = cambio({ estado: "procesada" });
  assert.ok(P.acciones(pend, brenda, cfg).includes("remoto"));
  assert.ok(P.acciones(proc, brenda, cfg).includes("remoto"));
  assert.ok(P.acciones(cambio({ estado: "devuelta" }), alberto, cfg).includes("remoto"));
  assert.ok(!P.acciones(proc, marcos, cfg).includes("remoto"), "el taller no");
  assert.ok(!P.acciones(proc, solangel, cfg).includes("remoto"));
  assert.ok(!P.acciones(proc, vendedor, cfg).includes("remoto"));
  assert.ok(!P.acciones(cambio({ remoto: true }), brenda, cfg).includes("remoto"), "ya lo es");
  assert.ok(!P.acciones(sol({ estado: "procesada" }), brenda, cfg).includes("remoto"), "crear IDs siempre pasa por el taller");
  for (const estado of ["verificada", "hecha", "no_procede", "cancelada"]) {
    assert.ok(!P.acciones(cambio({ estado }), brenda, cfg).includes("remoto"), `cerrada (${estado})`);
  }
  assert.throws(() => P.mover(proc, "remoto", {}, marcos, cfg), /no te toca/);

  // Ya procesada y esperando al taller (GANDER, SITE ONE): queda hecha.
  const m = P.mover(proc, "remoto", {}, brenda, cfg);
  assert.equal(m.estado, "hecha");
  assert.equal(m.firmar, "remota");
  assert.deepEqual(m.campos, { remoto: true });
  assert.equal(m.historial.accion, "hecha: cambio remoto, sin verificación de Taller");
  const hecha = { ...proc, ...m.campos, estado: m.estado };
  assert.deepEqual(P.acciones(hecha, marcos, cfg), []);
  assert.equal(P.meToca(hecha, marcos, cfg), false);
  // Al taller, que tenía el aviso de verificarla, se le dice que ya no.
  const av = P.aviso("remota", hecha, "Brenda Martinez");
  assert.deepEqual([av.para, av.cc], [["taller"], []]);
  assert.equal(av.asunto, "PL-0009 · SHEBANDOWAN: cambio remoto, ya no hay que verificarla");
  assert.match(av.intro, /Brenda Martinez indicó que los radios están con el cliente/);
  assert.equal(av.tabla, true);

  // Todavía sin procesar: sigue esperando a plataforma, y al procesarla queda hecha.
  const m2 = P.mover(pend, "remoto", {}, brenda, cfg);
  assert.equal(m2.estado, "pendiente");
  assert.equal(m2.historial.accion, "cambio remoto: los radios están con el cliente");
  const pend2 = { ...pend, ...m2.campos };
  assert.equal(P.mover(pend2, "procesar", {}, victor, cfg).estado, "hecha");
  assert.equal(P.mover(pend, "procesar", {}, victor, cfg).estado, "procesada", "sin decirlo, sigue yendo al taller");

  // El servidor: la acción existe, solo avisa si cerró la solicitud y no reinicia la espera si no cambió de manos.
  const srv = fs.readFileSync(path.join(__dirname, "..", "src", "callable", "solicitudesPlataforma.js"), "utf8");
  assert.match(srv, /\["procesar", "no_procede", "verificar", "devolver", "cancelar", "remoto"\]\.includes\(accion\)/);
  assert.match(srv, /accion === "remoto" \? \(s\.estado === "hecha" \? "remota" : ""\)/);
  assert.match(srv, /\.\.\.\(m\.estado !== s\.estado \? \{ esperando_desde: ahora \} : \{\}\)/);
  // La pantalla: el botón y su diálogo.
  const ui = lee("js", "ui", "plataforma-ui.js");
  assert.match(ui, /remoto:\s+\{ label: 'Los radios están con el cliente'/);
  assert.match(ui, /if \(nombre === 'remoto'\) return remoto\(s\);/);
  assert.match(ui, /S\(\)\.llamar\('remoto', \{ id: s\.id \}\)/);
  // En la orden solo siguen "Coincide" y "No coincide".
  assert.match(lee("js", "pages", "ordenes-plataforma.js"), /solo: \['verificar', 'devolver'\]/);
});

// ── Observaciones de Brenda, 2026-12-18 ─────────────────────────────────────
//   P24 — Las notas guardan sus renglones, viñetas, numeración y negrita, y el
//         aviso separa lo que se pidió de lo que respondió plataforma.
//   P25 — De una ficha cerrada se pide la desconexión, salvo que otra ficha
//         viva ya use su Unit ID.
//   P26 — Un radio con una solicitud pendiente admite otra distinta; solo se
//         frena lo repetido.
//   P27 — La orden muestra todas las solicitudes abiertas de sus radios.
//   P28 — El SIM asignado después de pedir sale en las etiquetas y en
//         "Programación"; la copia de los avisos se configura.
test("P24 — notas con renglones, viñetas, numeración y negrita", () => {
  const t = "Agregar al grupo **SEGURIDAD**:\r\n- 24522A0601\n-   24522A0602   \n\n\n\n1. Primero el nombre\n2. Después el grupo\n\nGracias <b>";
  const g = P.textoLargo(t);
  assert.equal(g, "Agregar al grupo **SEGURIDAD**:\n- 24522A0601\n- 24522A0602\n\n1. Primero el nombre\n2. Después el grupo\n\nGracias <b>");
  assert.equal(P.texto(t), "Agregar al grupo **SEGURIDAD**: - 24522A0601 - 24522A0602 1. Primero el nombre 2. Después el grupo Gracias <b>", "texto() sigue juntándolo (campos de una línea)");
  const h = P.notaHtml(g);
  assert.equal(h, '<p>Agregar al grupo <b>SEGURIDAD</b>:</p><ul><li>24522A0601</li><li>24522A0602</li></ul><ol><li>Primero el nombre</li><li>Después el grupo</li></ol><p>Gracias &lt;b&gt;</p>');
  assert.match(P.notaHtml("3. tres\n4. cuatro"), /^<ol start="3">/);
  assert.equal(P.notaHtml("uno\ndos"), "<p>uno<br>dos</p>");
  assert.match(P.notaHtml("- a", { email: true }), /<ul style="[^"]+"><li style="[^"]+">a<\/li><\/ul>/, "el correo lleva estilos en línea");
  assert.equal(P.notaHtml(""), "");
  assert.equal(P.notaPlano("**ojo** con esto\n- uno"), "ojo con esto\n- uno");
  assert.equal(P.notaHtml("2 * 3 = 6 y ** suelto"), "<p>2 * 3 = 6 y ** suelto</p>", "un asterisco suelto no es negrita");
  // Se guarda con renglones al pedir, procesar, devolver, no procede.
  assert.equal(P.armar({ tipo: "cambio", nota: "Renombrar:\n- BRAVO*1 → GARITA" }, [dev(1)]).doc.nota, "Renombrar:\n- BRAVO*1 → GARITA");
  const s = sol({ estado: "pendiente" });
  assert.equal(P.mover(s, "procesar", { correccion: { nota: "Listo.\n\nEl GPS mañana." } }, victor, cfg).campos.correccion.nota, "Listo.\n\nEl GPS mañana.");
  assert.equal(P.mover(s, "no_procede", { motivo: "No:\n- ya existe" }, victor, cfg).campos.no_procede_motivo, "No:\n- ya existe");
  assert.equal(P.MAX_NOTA, 1500);
  assert.equal(P.textoLargo("x".repeat(2000)).length, 1500);
  // El aviso: lo pedido (gris) y lo respondido (azul), cada uno en su recuadro.
  const hecha = P.aviso("hecha", { ...sol({ tipo: "cambio", remoto: true, nota: "Cambiar nombre:\n- A\n- B" }), estado: "hecha", correccion: { nota: "Hecho.\nApaguen y enciendan.", renombres: [] } }, "Victor");
  assert.deepEqual(hecha.notas.map((n) => [n.de, n.rotulo]), [["pidio", "Qué hay que cambiar"], ["plataforma", "Respuesta de plataforma"]]);
  assert.ok(!hecha.lineas.some((l) => /Cambiar nombre|Hecho/.test(l)), "las notas ya no van mezcladas con las líneas");
  const srv = fs.readFileSync(path.join(__dirname, "..", "src", "callable", "solicitudesPlataforma.js"), "utf8");
  assert.match(srv, /P\.notaHtml\(n\.texto, \{ email: true \}\)/);
  assert.match(srv, /\.\.\.notasTexto\(av\.notas\)/, "y la versión de texto");
  const ui = lee("js", "ui", "plataforma-ui.js");
  assert.match(ui, /function barraFormato\(ta\)/);
  assert.match(ui, /textarea\[data-pl-nota\]/);
  for (const id of ["plPedNota", "plProcNota", "plHechaNota", "plDevNota"]) assert.match(ui, new RegExp(`id="${id}" data-pl-nota`), `la nota ${id} lleva la barra de formato`);
  assert.doesNotMatch(ui, /<p class="pl-nota[^"]*"><b>[^<]*:<\/b> \$\{esc\(/, "las notas ya no se pintan con esc() en un <p>");
});

test("P25 — ficha cerrada: se pide la desconexión, salvo que su Unit ID siga en uso", () => {
  const cerrada = dev(1, { deleted: true, activo: false, sim_number: "", cierre: { sim_number: "8950799", operador: "TIGO" } });
  const { errores, doc } = P.armar({ tipo: "desconectar", nota: "Devolución" }, [cerrada, dev(2)]);
  assert.deepEqual(errores, []);
  assert.equal(doc.equipos[0].sim, "8950799", "la tabla lleva el SIM que tenía al cerrarse");
  assert.deepEqual(P.cambianDeEstado("desconectar", [cerrada, dev(2)]).map((d) => d.id), ["d2"], "la ficha cerrada no se toca");
  // Otra ficha viva con el mismo Unit ID en el mismo servidor: el radio nuevo lo heredó.
  const viva = dev(5, { id: "d5", unit_id: cerrada.unit_id });
  assert.equal(P.reusaElId(cerrada, [cerrada, viva]).id, "d5");
  assert.equal(P.reusaElId(cerrada, [cerrada, { ...viva, deleted: true }]), null, "otra cerrada no cuenta");
  assert.equal(P.reusaElId(cerrada, [cerrada, { ...viva, ip: "gob.cecomunica.net" }]), null, "en otro servidor es otro ID");
  assert.equal(P.reusaElId({ ...cerrada, unit_id: "" }, [viva]), null);
  const srv = fs.readFileSync(path.join(__dirname, "..", "src", "callable", "solicitudesPlataforma.js"), "utf8");
  assert.match(srv, /if \(tipo === "desconectar" && !sistema\) \{/);
  assert.match(srv, /P\.reusaElId\(x, /);
  // La Base PoC ya no deja fuera las fichas cerradas; el diálogo solo ofrece desconectar.
  const base = lee("js", "pages", "poc-plataforma.js");
  assert.doesNotMatch(base, /quedaron fuera de la solicitud/);
  const ui = lee("js", "ui", "plataforma-ui.js");
  assert.match(ui, /if \(cerradas\) tipo = 'desconectar';/);
  assert.match(ui, /value="crear"\$\{tipo === 'crear' \? ' checked' : ''\}\$\{cerradas \? ' disabled' : ''\}/);
  assert.match(ui, /data-pl-cerradas/);
});

test("P26 — otra gestión sobre un radio con una pendiente: pasa, y la nota lo dice", () => {
  const renombrar = { ...sol({ tipo: "cambio", nota: "Renombrar BRAVO*1" }), numero: "PL-0021" };
  // Agregar varios a un grupo, uno de ellos ya con el cambio de nombre pendiente.
  let r = P.pendientes("cambio", ["d1", "d4", "d5"], [renombrar]);
  assert.equal(r.choca, null);
  assert.deepEqual(r.otras, [{ numero: "PL-0021", titulo: "Cambio en 3 radios", n: 1, serial: "24522A0601" }]);
  assert.deepEqual(P.textoPendientes(r.otras), ["Ojo: el radio 24522A0601 también está en PL-0021 (Cambio en 3 radios), sin atender."]);
  r = P.pendientes("cambio", ["d1", "d2"], [renombrar]);
  assert.match(P.textoPendientes(r.otras)[0], /^Ojo: 2 de estos radios también están en PL-0021/);
  // Crear el mismo ID dos veces, no.
  const crear = { ...sol(), numero: "PL-0022" };
  assert.equal(P.pendientes("crear", ["d2"], [crear]).choca.sol.numero, "PL-0022");
  assert.equal(P.pendientes("cambio", ["d2"], [crear]).choca, null, "un cambio sobre un ID por crear pasa, con su Ojo");
  assert.equal(P.pendientes("cambio", ["d2"], [crear]).otras[0].numero, "PL-0022");
  // Lo ya atendido, otras familias y otros radios no cuentan.
  assert.deepEqual(P.pendientes("cambio", ["d1"], [{ ...renombrar, estado: "procesada" }]).otras, []);
  const baja = { ...P.armar({ tipo: "desconectar" }, [dev(1)]).doc, id: "b", numero: "PL-0023", estado: "pendiente" };
  assert.deepEqual(P.pendientes("cambio", ["d1"], [baja]).otras, [], "desconectar se cruza aparte (cruzar)");
  assert.deepEqual(P.pendientes("cambio", ["d9"], [renombrar]).otras, []);
  // La misma consola dos veces, no.
  const con = { ...P.armar({ tipo: "consola" }, [dev(9, { serial: "CONSOLA" })]).doc, id: "c", numero: "PL-0024", estado: "pendiente" };
  assert.ok(P.pendientes("consola_cambio", ["d9"], [con]).choca);
  assert.equal(P.pendientes("crear", ["d9"], [con]).choca, null, "una consola pendiente no frena un radio");
  // El servidor: el Ojo va en su propio renglón y la respuesta dice cuáles siguen.
  const srv = fs.readFileSync(path.join(__dirname, "..", "src", "callable", "solicitudesPlataforma.js"), "utf8");
  assert.match(srv, /\.\.\.P\.textoPendientes\(otras\)/);
  assert.match(srv, /otras: otras\.map\(\(o\) => o\.numero\)/);
  assert.match(lee("js", "ui", "plataforma-ui.js"), /quedó dicho en la nota/);
});

test("P27 — la orden enseña todas las solicitudes abiertas de sus radios", () => {
  const at = (n) => ({ toMillis: () => n });
  const crear = { ...sol({ estado: "verificada" }), id: "a", numero: "PL-0001", created_at: at(1) };
  const nombre = { ...sol({ tipo: "cambio", nota: "x", estado: "procesada" }), id: "b", numero: "PL-0002", created_at: at(2),
    equipos: [crear.equipos[0]] };
  const grupo = { ...sol({ tipo: "cambio", nota: "y", estado: "pendiente" }), id: "c", numero: "PL-0003", created_at: at(3),
    equipos: [crear.equipos[0], crear.equipos[1]] };
  const g = P.hojaDeOrden([crear, nombre, grupo], ["24522A0601", "24522a06-02", "24522A0603"]);
  assert.deepEqual(g.map((x) => [x.sol.numero, x.seriales]), [
    ["PL-0001", ["24522A0603"]],
    ["PL-0002", ["24522A0601"]],
    ["PL-0003", ["24522A0601", "24522A0602"]],
  ], "las dos abiertas del 0601; el 0603, sin abiertas, con la última que tuvo");
  assert.ok(g[2].norms.has("24522A0602"));
  // Lo que no va al taller (remoto, desconectar) y lo cancelado no salen.
  const remoto = { ...grupo, id: "d", numero: "PL-0004", remoto: true, created_at: at(4) };
  const cancelada = { ...grupo, id: "e", numero: "PL-0005", estado: "cancelada", created_at: at(5) };
  assert.deepEqual(P.hojaDeOrden([remoto, cancelada], ["24522A0601"]), []);
  assert.deepEqual(P.hojaDeOrden([], ["X"]), []);
  assert.match(lee("js", "pages", "ordenes-plataforma.js"), /P\(\)\.hojaDeOrden\(sols, /);
});

test("P28 — el SIM que llega después; la copia de los avisos", () => {
  const foto = P.equipo(dev(1));   // se pidió sin SIM
  assert.equal(foto.sim, "");
  const ficha = dev(1, { sim_number: "8950702902419318338", operador: "TIGO", sim_phone: "68203368" });
  const a = P.alDia(foto, ficha);
  assert.deepEqual([a.sim, a.operador, a.telefono, a.sim_al_dia], ["8950702902419318338", "TIGO", "68203368", true]);
  // La ficha viva manda: si cambió el SIM, sale el nuevo.
  assert.equal(P.alDia({ ...foto, sim: "111" }, ficha).sim, "8950702902419318338");
  // Ya traía el mismo: no se marca.
  assert.equal(P.alDia({ ...foto, sim: "8950702902419318338" }, ficha).sim_al_dia, undefined);
  // Una ficha cerrada solo llena lo que falte.
  const cerrada = dev(1, { deleted: true, sim_number: "", cierre: { sim_number: "8950799", operador: "+MOVIL" } });
  assert.equal(P.alDia({ ...foto, sim: "8950700" }, cerrada).sim, "8950700");
  assert.equal(P.alDia(foto, cerrada).sim, "8950799");
  assert.equal(P.alDia(foto, null), foto, "sin ficha, la foto");
  // Las etiquetas salen de la foto al día.
  const s = { ...sol(), equipos: sol().equipos.map((e) => P.alDia(e, e.device_id === "d1" ? ficha : null)) };
  assert.equal(P.etiquetas(s)[0].sim, "8950702902419318338");
  assert.match(lee("js", "ui", "plataforma-ui.js"), /e\.sim_al_dia/);
  // La copia: lista de configuración; mal guardada no copia a nadie.
  assert.deepEqual(P.copiasAvisos({ plataforma_avisos_copia: [" Zuleika@Empresa.com ", "taller@empresa.com", "x"] }), ["zuleika@empresa.com", "taller@empresa.com"]);
  assert.deepEqual(P.copiasAvisos({ plataforma_avisos_copia: "zuleika@empresa.com" }), []);
  assert.deepEqual(P.copiasAvisos({}), []);
  const srv = fs.readFileSync(path.join(__dirname, "..", "src", "callable", "solicitudesPlataforma.js"), "utf8");
  assert.match(srv, /P\.copiasAvisos\(cfg\)\.filter\(\(e\) => e !== yo\)/);
  assert.match(lee("js", "pages", "admin-config.js"), /key: 'plataforma_avisos_copia'/);
});

test("P29 — a una consola se le agregan grupos, no IDs", () => {
  // La consola ya ve ML-SEGURIDAD; se le piden HTC (dos veces, distinto) y ML-SEGURIDAD.
  const { errores, doc } = P.armar({ tipo: "consola_cambio", grupos_agregar: ["HTC", "htc ", "ML-SEGURIDAD", ""] }, [consola()]);
  assert.deepEqual(errores, [], "sin nota también: los grupos dicen qué hay que hacer");
  assert.deepEqual(doc.grupos_agregar, ["HTC"], "solo lo que la consola no tiene, sin repetir");
  assert.equal(doc.agregar, undefined, "ningún radio viaja en la solicitud");
  assert.equal(P.titulo(doc), "Agregar 1 grupo a la consola");
  const av = P.aviso("pedida", { ...solCon(), ...doc }, "Brenda Martinez");
  assert.deepEqual(av.para, ["consolas"], "a quien crea las consolas, no a plataforma");
  assert.match(av.asunto, /agregar 1 grupo a la consola$/);
  assert.ok(av.lineas.includes("Grupos que se le agregan a la consola: HTC"));
  // Al procesarla, la ficha de la consola queda con sus grupos y los nuevos.
  assert.deepEqual(P.gruposConsolaTras(consola(), doc), [...consola().grupos, "HTC"]);
  assert.equal(P.gruposConsolaTras(consola({ grupos: ["htc"] }), doc), null, "si ya lo tiene, no hay nada que escribir");
  // Lo que se ofrece: los grupos del cliente (catálogo y radios vivos) que la consola no tiene.
  assert.deepEqual(P.gruposParaConsola(consola(), [dev(1, { grupos: ["HTC", "ML-SEGURIDAD"] }), dev(2, { grupos: ["VIEJO"], deleted: true })], ["ML-ESCOLTA", "NUEVO"]), ["HTC", "NUEVO"]);
  // Errores: ya los tiene todos; o no es un cambio en la consola.
  assert.match(P.armar({ tipo: "consola_cambio", grupos_agregar: ["ml-seguridad"] }, [consola()]).errores.join(), /ya tiene esos grupos/);
  assert.match(P.armar({ tipo: "consola_cambio" }, [consola()]).errores.join(), /Marca los grupos .* o escribe qué hay que cambiar/);
  assert.match(P.armar({ tipo: "cambio", nota: "x", grupos_agregar: ["HTC"] }, [dev(2)]).errores.join(), /cambio en la consola/);
  const ui = lee("js", "ui", "plataforma-ui.js");
  assert.match(ui, /value="consola_grupos"/);
  assert.match(ui, /grupos_agregar/);
  assert.doesNotMatch(ui, /agregar_ids/);
  const srv = fs.readFileSync(path.join(__dirname, "..", "src", "callable", "solicitudesPlataforma.js"), "utf8");
  assert.match(srv, /P\.gruposConsolaTras\(cv\.data\(\), s\)/, "procesar escribe los grupos en la ficha de la consola");
});

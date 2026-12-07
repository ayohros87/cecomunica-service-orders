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
    modelo: "HYTERA P50", ip: "main.cecomunica.net", gps: true, grupos: ["GENERAL", "SEGURIDAD"], sim: "" });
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
  assert.ok(ped.lineas.includes("Nota: Entrega el miércoles"));
  assert.equal(ped.cta.path, "/POC/plataforma.html?s=s1");

  const proc = P.aviso("procesada", sol({ estado: "procesada", correccion: { nota: "", renombres: [{ de: "GENERAL", a: "GENERAL PD" }] } }), "Victor Mariche");
  assert.deepEqual(proc.para, ["taller", "pidio"]);
  assert.match(proc.asunto, /procesada, ya se puede programar/);
  assert.ok(proc.lineas.some((l) => /Corrección de plataforma: El grupo "GENERAL" se llama "GENERAL PD"/.test(l)));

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
  assert.ok(ped.lineas.includes("Motivo: Falta de pago — factura 11234"));
  assert.equal(ped.tabla, true);
  const hecha = P.aviso("hecha", desc({ estado: "hecha", correccion: { nota: "Listo", renombres: [] } }), "Victor Mariche");
  assert.deepEqual(hecha.para, ["pidio"], "se entera quien la pidió; el taller no");
  assert.equal(hecha.asunto, "PL-0009 · SHEBANDOWAN: desconectados en plataforma");
  assert.match(hecha.intro, /Victor Mariche ya desconectó en plataforma los 2 radios/);
  assert.ok(hecha.lineas.includes("Nota de plataforma: Listo"));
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
  assert.ok(P.aviso("cancelada", desc({ cancelada_motivo: P.motivoCruce("reconectar") }), "Brenda").lineas.some((l) => /^Motivo: Se reconectaron en la Base PoC/.test(l)));
});

test("P11 — lo que pide el app: el radio que sale en un reemplazo", () => {
  const cerrada = dev(1, { deleted: true, activo: false, sim_number: "", cierre: { sim_number: "8950799" } });
  // Una persona no pide sobre una ficha cerrada; el app sí.
  assert.match(P.armar({ tipo: "desconectar" }, [cerrada]).errores.join(" "), /ficha cerrada/);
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

test("P8 — el servidor usa la misma lógica que la pantalla", () => {
  const raiz = path.join(__dirname, "..", "..");
  const pantalla = fs.readFileSync(path.join(raiz, "public", "js", "domain", "solicitudPlataforma.js"), "utf8");
  const servidor = fs.readFileSync(path.join(raiz, "functions", "src", "domain", "solicitudPlataforma.js"), "utf8");
  assert.equal(servidor, pantalla, "functions/src/domain/solicitudPlataforma.js tiene que ser copia exacta de public/js/domain/solicitudPlataforma.js");
  // El módulo siempre publica en window (el navegador) y en module.exports (functions).
  assert.match(pantalla, /window\.SolicitudPlataforma = API/);
});

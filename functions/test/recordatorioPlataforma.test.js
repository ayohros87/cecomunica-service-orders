// Fase 2 de las solicitudes a plataforma (2026-12-07): el recordatorio diario
// a quien atiende la plataforma (domain/recordatorioPlataforma.js) y la regla
// de qué radio se desconecta solo al entregarse un reemplazo
// (domain/plataformaSalientes.js; la usa lib/plataformaAuto.js).
//
//   R1 — Solo lo que espera a plataforma desde ayer o antes; lo más viejo, primero.
//   R2 — El correo: cuántas, la más vieja, las devueltas, y el enlace.
//   R3 — La copia sale de empresa/config.plataforma_copia.
//   A1 — Reemplazo: qué ficha del radio que sale se manda a desconectar.
const test = require("node:test");
const assert = require("node:assert/strict");
const R = require("../src/domain/recordatorioPlataforma");
const A = require("../src/domain/plataformaSalientes");

// Miércoles 9 de diciembre de 2026, 8:00 a. m. en Panamá (UTC-5).
const AHORA = new Date("2026-12-09T13:00:00Z");
const s = (o = {}) => ({ id: "s1", numero: "PL-0001", tipo: "crear", estado: "pendiente", cliente_nombre: "SHEBANDOWAN",
  equipos: [{}, {}, {}], esperando_desde: new Date("2026-12-08T15:00:00Z"), ...o });

test("R1 — qué entra en el recordatorio", () => {
  const items = R.pendientes({ ahora: AHORA, solicitudes: [
    s(),                                                                       // ayer
    s({ id: "s2", numero: "PL-0002", esperando_desde: new Date("2026-12-09T12:30:00Z") }),   // hoy 7:30: ya tuvo su aviso
    s({ id: "s3", numero: "PL-0003", estado: "devuelta", esperando_desde: new Date("2026-12-04T20:00:00Z") }),
    s({ id: "s4", numero: "PL-0004", estado: "procesada", esperando_desde: new Date("2026-12-01T20:00:00Z") }),  // espera al taller
    s({ id: "s5", numero: "PL-0005", estado: "hecha" }),
    s({ id: "s6", numero: "PL-0006", tipo: "desconectar", equipos: [{}], esperando_desde: { toMillis: () => new Date("2026-12-08T04:59:00Z").getTime() } }),  // el 7 a las 11:59 p. m. de Panamá
    s({ id: "s7", numero: "PL-0007", esperando_desde: null, created_at: null }),   // sin fecha: se recuerda
    null,
  ] });
  assert.deepEqual(items.map((i) => [i.numero, i.dias]), [["PL-0007", null], ["PL-0003", 5], ["PL-0006", 2], ["PL-0001", 1]]);
  assert.equal(items[1].devuelta, true);
  assert.equal(items[2].que, "Desconectar 1 radio");
  assert.deepEqual(R.pendientes({ ahora: AHORA, solicitudes: [] }), []);
});

test("R2 — el correo", () => {
  assert.equal(R.correo({ ahora: AHORA, solicitudes: [s({ esperando_desde: AHORA })], baseUrl: "https://app" }), null, "nada desde ayer: no sale correo");

  const uno = R.correo({ ahora: AHORA, solicitudes: [s()], baseUrl: "https://app" });
  assert.equal(uno.subject, "Plataforma PoC · espera 1 solicitud");
  assert.match(uno.preheader, /^Esta solicitud sigue esperando en plataforma\./);
  assert.match(uno.bodyContent, /desde ayer/);
  assert.match(uno.bodyContent, /href="https:\/\/app\/POC\/plataforma\.html\?s=s1"/);
  assert.equal(uno.ctaUrl, "https://app/POC/plataforma.html");
  assert.equal(uno.total, 1);

  const varios = R.correo({ ahora: AHORA, baseUrl: "https://app", solicitudes: [
    s(), s({ id: "s3", numero: "PL-0003", estado: "devuelta", cliente_nombre: "A & B <S.A.>", esperando_desde: new Date("2026-12-04T20:00:00Z") }),
  ] });
  assert.equal(varios.subject, "Plataforma PoC · esperan 2 solicitudes (la más vieja, hace 5 días)");
  assert.match(varios.preheader, /una la devolvió el taller porque no coincide/);
  assert.match(varios.bodyContent, /A &amp; B &lt;S\.A\.&gt;/, "los nombres van escapados");
  assert.ok(varios.bodyContent.indexOf("PL-0003") < varios.bodyContent.indexOf("PL-0001"), "lo más viejo va arriba");
  assert.match(varios.text, /PL-0003 · A & B <S\.A\.> · NO COINCIDE · Crear 3 IDs · hace 5 días/);
  assert.equal(varios.masViejo, 5);

  const muchas = Array.from({ length: R.MAX_FILAS + 3 }, (_, i) => s({ id: `x${i}`, numero: `PL-${1000 + i}` }));
  assert.match(R.correo({ ahora: AHORA, solicitudes: muchas, baseUrl: "" }).bodyContent, /…y 3 más\./);
});

test("R3 — la copia", () => {
  assert.deepEqual(R.copia({ plataforma_copia: [" Zuleika@Empresa.com ", "", null, "zuleika@empresa.com", "sin-arroba"] }), ["zuleika@empresa.com"]);
  assert.deepEqual(R.copia({ plataforma_copia: "zuleika@empresa.com" }), [], "una lista mal guardada no le escribe a nadie");
  assert.deepEqual(R.copia({}), []);
  assert.deepEqual(R.copia(null), []);
});

test("R4 — las consolas van en su propia cola", () => {
  const todas = [
    s(),                                                                                  // radios, ayer
    s({ id: "c1", numero: "PL-0010", tipo: "consola", cliente_nombre: "MEDICINA LEGAL", equipos: [{}], esperando_desde: new Date("2026-12-04T20:00:00Z") }),
    s({ id: "c2", numero: "PL-0011", tipo: "consola_cambio", estado: "devuelta", equipos: [{}] }),
    s({ id: "c3", numero: "PL-0012", tipo: "consola", estado: "procesada", equipos: [{}] }),   // espera a Recepción
  ];
  assert.deepEqual(R.pendientes({ ahora: AHORA, solicitudes: todas }).map((i) => i.numero), ["PL-0001"], "la cola de plataforma no trae consolas");
  const cons = R.pendientes({ ahora: AHORA, solicitudes: todas, de: "consolas" });
  assert.deepEqual(cons.map((i) => [i.numero, i.que]), [["PL-0010", "Crear consola"], ["PL-0011", "Cambio en consola"]]);

  const c = R.correo({ ahora: AHORA, solicitudes: todas, baseUrl: "https://app", de: "consolas" });
  assert.equal(c.subject, "Consolas PoC · esperan 2 solicitudes (la más vieja, hace 5 días)");
  assert.match(c.preheader, /^Estas 2 solicitudes de consolas siguen esperando a quien las atiende; una la devolvió Recepción porque no coincide\./);
  // Desconectar una consola también es de quien crea las consolas (2026-12-08).
  const baja = s({ id: "c4", numero: "PL-0013", tipo: "desconectar", cliente_nombre: "MEDICINA LEGAL", equipos: [{ serial: "CONSOLA", unit_id: "MEDLEGAL1" }] });
  assert.deepEqual(R.pendientes({ ahora: AHORA, solicitudes: [...todas, baja], de: "consolas" }).map((i) => [i.numero, i.que]).slice(-1), [["PL-0013", "Desconectar 1 consola"]]);
  assert.deepEqual(R.pendientes({ ahora: AHORA, solicitudes: [...todas, baja] }).map((i) => i.numero), ["PL-0001"], "y no sale en la cola de plataforma");
  const radios = s({ id: "s9", numero: "PL-0014", tipo: "desconectar", equipos: [{ serial: "24522A0601" }] });
  assert.deepEqual(R.pendientes({ ahora: AHORA, solicitudes: [radios], de: "consolas" }), [], "la baja de radios sigue en la de plataforma");
  assert.equal(R.correo({ ahora: AHORA, solicitudes: [s()], baseUrl: "", de: "consolas" }), null);
  assert.equal(R.correo({ ahora: AHORA, solicitudes: todas, baseUrl: "" }).subject, "Plataforma PoC · espera 1 solicitud");
});

test("A1 — reemplazo: qué ficha del radio que sale se desconecta", () => {
  const ahoraMs = AHORA.getTime();
  const f = (o = {}) => ({ id: "f1", cliente_id: "cli-1", serial: "24220A2188", unit_id: "271879", activo: true, deleted: false, ...o });
  const de = (fichas, c = { clienteId: "cli-1", clienteNombre: "IPD" }) => A.fichasADesconectar(fichas, { ...c, ahoraMs });

  assert.deepEqual(de([f()]).fichas.map((x) => x.id), ["f1"]);
  assert.match(de([]).motivo, /sin ficha PoC/);
  assert.match(de([f({ cliente_id: "cli-2" })]).motivo, /sin ficha PoC de ese cliente/, "el mismo serial con OTRO cliente no se toca");
  assert.match(de([f({ unit_id: " " })]).motivo, /no tiene Unit ID/);
  assert.match(de([f({ activo: false })]).motivo, /ya estaba inactiva/, "la baja de antes ya pidió su desconexión");
  // Ficha vieja, solo con el nombre del cliente.
  assert.equal(de([f({ cliente_id: "", cliente_nombre: " ipd " })]).fichas.length, 1);
  assert.equal(de([f({ cliente_id: "", cliente_nombre: "OTRO" })]).fichas.length, 0);

  // Ya volvió y la devolución cerró la ficha: vale la más reciente, si es de ahora.
  const hace = (dias) => ({ toMillis: () => ahoraMs - dias * 86400000 });
  const cerradas = [f({ id: "vieja", deleted: true, activo: false, cierre: { at: hace(400) } }), f({ id: "nueva", deleted: true, activo: false, cierre: { at: hace(2) } })];
  assert.deepEqual(de(cerradas).fichas.map((x) => x.id), ["nueva"]);
  assert.match(de([cerradas[0]]).motivo, /hace más de 30 días/);
  assert.match(de([f({ deleted: true, activo: false })]).motivo, /hace más de 30 días/, "sin fecha de cierre no se adivina");
  // Con una ficha viva, las cerradas no cuentan.
  assert.deepEqual(de([cerradas[1], f({ id: "viva" })]).fichas.map((x) => x.id), ["viva"]);
});

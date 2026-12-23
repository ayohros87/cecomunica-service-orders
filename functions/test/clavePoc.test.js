// Bóveda de claves PoC: la lógica pura (cifrado, permisos, tope, generador).
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const C = require("../src/domain/clavePoc");

const llave = crypto.randomBytes(32);

test("la clave generada mide 16 y no trae caracteres que se confunden", () => {
  for (let i = 0; i < 300; i++) {
    const c = C.generarClave();
    assert.equal(c.length, 16);
    assert.match(c, /^[A-Za-z0-9]+$/);
    assert.doesNotMatch(c, /[0O1lI]/);
  }
  assert.equal(new Set(Array.from({ length: 200 }, () => C.generarClave())).size, 200);
});

test("el generador usa el azar que se le pasa, sin sesgo de índice", () => {
  const vistos = [];
  const c = C.generarClave(4, (max) => { vistos.push(max); return max - 1; });
  assert.deepEqual(vistos, Array(4).fill(C.ALFABETO.length));
  assert.equal(c, C.ALFABETO.slice(-1).repeat(4));
});

test("la llave maestra: 32 bytes en base64 o nada", () => {
  assert.ok(C.llaveDesde(llave.toString("base64")));
  assert.ok(C.llaveDesde(`  ${llave.toString("base64")}\n`), "tolera el salto de línea del secreto");
  assert.equal(C.llaveDesde(""), null);
  assert.equal(C.llaveDesde(undefined), null);
  assert.equal(C.llaveDesde("MISSING_SECRET"), null);
  assert.equal(C.llaveDesde(crypto.randomBytes(16).toString("base64")), null, "16 bytes no es AES-256");
  assert.equal(C.llaveDesde(crypto.randomBytes(31).toString("base64")), null);
  assert.equal(C.llaveDesde("no es base64 pero mide lo suyo, de verdad que sí!!"), null);
});

test("cifra y descifra; cada cifrado usa un IV distinto", () => {
  const a = C.cifrar(llave, "Kp7mWq4RtX9nBh3E", "cli-1", 1);
  const b = C.cifrar(llave, "Kp7mWq4RtX9nBh3E", "cli-1", 1);
  assert.equal(C.descifrar(llave, a, "cli-1", 1), "Kp7mWq4RtX9nBh3E");
  assert.notEqual(a.iv, b.iv);
  assert.notEqual(a.clave_cifrada, b.clave_cifrada);
  assert.equal(Buffer.from(a.iv, "base64").length, 12);
  assert.equal(Buffer.from(a.tag, "base64").length, 16);
  assert.equal(a.clave_id, C.CLAVE_ID);
  assert.ok(!JSON.stringify(a).includes("Kp7mWq4RtX9nBh3E"), "el registro no trae la clave en claro");
});

test("no descifra con otra llave, otro cliente, otra versión ni un registro tocado", () => {
  const a = C.cifrar(llave, "secreto-de-prueba", "cli-1", 3);
  assert.throws(() => C.descifrar(crypto.randomBytes(32), a, "cli-1", 3));
  assert.throws(() => C.descifrar(llave, a, "cli-2", 3), "el AAD amarra la credencial");
  assert.throws(() => C.descifrar(llave, a, "cli-1", 4), "el AAD amarra la versión");
  const cuerpo = Buffer.from(a.clave_cifrada, "base64"); cuerpo[0] ^= 1;
  assert.throws(() => C.descifrar(llave, { ...a, clave_cifrada: cuerpo.toString("base64") }, "cli-1", 3));
  assert.throws(() => C.descifrar(llave, { ...a, tag: "" }, "cli-1", 3), /incompleto/);
  assert.throws(() => C.descifrar(llave, { ...a, iv: "AAAA" }, "cli-1", 3), /incompleto/);
});

test("permisos: administración todo; la lista solo ve; el resto nada", () => {
  const lectores = C.lectoresDe({ poc_claves_lectores: [" Victor@Empresa.com ", "", null, "tec@empresa.com"] });
  assert.deepEqual(lectores, ["victor@empresa.com", "tec@empresa.com"]);
  assert.deepEqual(C.permisos({ rol: "administrador", email: "a@x" }, lectores), { ver: true, administrar: true });
  assert.deepEqual(C.permisos({ rol: "recepcion", email: "VICTOR@empresa.com" }, lectores), { ver: true, administrar: false });
  assert.deepEqual(C.permisos({ rol: "tecnico", email: "tec@empresa.com" }, lectores), { ver: true, administrar: false });
  for (const rol of ["gerente", "vendedor", "recepcion", "tecnico", "tecnico_operativo", "jefe_taller", "inventario", "contabilidad", "vista"]) {
    assert.deepEqual(C.permisos({ rol, email: "otro@empresa.com" }, lectores), { ver: false, administrar: false }, rol);
  }
  assert.deepEqual(C.permisos({ rol: "tecnico", email: "" }, [""]), { ver: false, administrar: false }, "un correo vacío no cuela");
  assert.deepEqual(C.permisos({ rol: "administrador", email: "a@x", activo: false }, lectores), { ver: false, administrar: false });
  assert.deepEqual(C.lectoresDe(null), []);
  assert.deepEqual(C.lectoresDe({ poc_claves_lectores: "victor@empresa.com" }), [], "una lista mal guardada no abre nada");
});

test("la primera clave: administración siempre; quien atiende la plataforma, solo de un cliente nuevo", () => {
  const cfg = { plataforma_responsables: [" Victor@Empresa.com "] };
  const lector = { ver: true, administrar: false };
  const victor = { email: "victor@empresa.com" };
  assert.equal(C.puedeGenerar({ ver: true, administrar: true }, { email: "a@x" }, cfg, 58), true);
  assert.equal(C.puedeGenerar(lector, victor, cfg, 0), true);
  assert.equal(C.puedeGenerar(lector, victor, cfg, 1), false, "con radios en servicio, no");
  assert.equal(C.puedeGenerar(lector, victor, cfg, undefined), false, "sin saber cuántos, no");
  assert.equal(C.puedeGenerar(lector, { email: "tec@empresa.com" }, cfg, 0), false, "un técnico, no");
  assert.equal(C.puedeGenerar({ ver: false, administrar: false }, victor, cfg, 0), false, "fuera de la lista de lectores, no");
  assert.equal(C.puedeGenerar(lector, { email: "" }, { plataforma_responsables: [""] }, 0), false);
  assert.equal(C.puedeGenerar(lector, victor, { plataforma_responsables: "victor@empresa.com" }, 0), false);
  assert.ok(C.SOLO_ADMIN.includes("rotar") && C.SOLO_ADMIN.includes("revertir"));
});

test("radios en servicio: los que se están creando, las consolas y las fichas cerradas no cuentan", () => {
  const f = (id, x = {}) => ({ id, serial: `S${id}`, deleted: false, ...x });
  const crear = (estado, ...ids) => ({ tipo: "crear", estado, equipos: ids.map((device_id) => ({ device_id })) });
  assert.equal(C.radiosEnServicio([f("1"), f("2")], [crear("pendiente", "1", "2")]), 0);
  assert.equal(C.radiosEnServicio([f("1"), f("2")], [crear("devuelta", "1")]), 1);
  assert.equal(C.radiosEnServicio([f("1")], [crear("procesada", "1")]), 1, "ya creado, con la clave de siempre");
  assert.equal(C.radiosEnServicio([f("1")], [{ ...crear("pendiente", "1"), tipo: "cambio" }]), 1);
  assert.equal(C.radiosEnServicio([f("1", { deleted: true }), f("2", { serial: " consola " })], []), 0);
  assert.equal(C.radiosEnServicio([f("1", { activo: false })], []), 1, "suspendido: al reconectarlo entra con la de siempre");
  assert.equal(C.radiosEnServicio(null, null), 0);
});

test("un lector ve la vigente y la inmediata anterior; administración, todas", () => {
  const lector = { ver: true, administrar: false };
  const admin = { ver: true, administrar: true };
  assert.equal(C.puedeVerVersion(lector, 5, 5), true);
  assert.equal(C.puedeVerVersion(lector, 4, 5), true);
  assert.equal(C.puedeVerVersion(lector, 3, 5), false);
  assert.equal(C.puedeVerVersion(admin, 1, 5), true);
  assert.equal(C.puedeVerVersion(admin, 6, 5), false, "no existe todavía");
  assert.equal(C.puedeVerVersion(admin, 0, 5), false);
  assert.equal(C.puedeVerVersion(admin, 2.5, 5), false);
  assert.equal(C.puedeVerVersion(admin, NaN, 5), false);
  assert.equal(C.puedeVerVersion({ ver: false, administrar: false }, 5, 5), false);
});

test("tope por hora: 30 consultas y se reinicia al pasar la hora", () => {
  const t0 = 1_800_000_000_000;
  let lim = null;
  for (let i = 1; i <= C.LIMITE_POR_HORA; i++) {
    const v = C.ventana(lim, t0 + i * 1000);
    assert.equal(v.permitido, true, `consulta ${i}`);
    assert.equal(v.nuevo.cuenta, i);
    lim = v.nuevo;
  }
  const frenado = C.ventana(lim, t0 + 60_000);
  assert.equal(frenado.permitido, false);
  assert.equal(frenado.nuevo.cuenta, C.LIMITE_POR_HORA, "una negativa no suma");
  assert.ok(frenado.espera_s > 0 && frenado.espera_s <= 3600);
  const despues = C.ventana(lim, lim.inicio_ms + C.VENTANA_MS);
  assert.deepEqual(despues, { permitido: true, nuevo: { inicio_ms: lim.inicio_ms + C.VENTANA_MS, cuenta: 1 }, espera_s: 0 });
});

test("motivo e ids", () => {
  assert.equal(C.motivoLimpio("  un   técnico\n se fue "), "un técnico se fue");
  assert.equal(C.motivoLimpio("ab"), "");
  assert.equal(C.motivoLimpio(null), "");
  assert.equal(C.motivoLimpio("x".repeat(500)).length, C.MOTIVO_MAX);
  assert.equal(C.idOk("AbC123_-xyz"), true);
  for (const malo of ["", "a/b", "a b", ".", "..", null, 12, "x".repeat(129)]) assert.equal(C.idOk(malo), false, String(malo));
  assert.equal(C.idVersion(7), "v7");
});

// Los radios EN TALLER de un contrato entran al paso de seriales de la
// renovación, en "Continúa" (2026-12-09, decisión de Alberto).
//
// El 2026-11-25 una cuenta con sus 21 radios en_taller se renovó "sin
// equipos": el wizard solo miraba en_cliente / asignado_contrato /
// por_clasificar, dijo "el sistema no le atribuye ningún serial", se marcó la
// confirmación (falsa) y el contrato nació sin plan; terminó anulado. Ni
// siquiera se podían agregar a mano: "ya está en la lista" (no estaba).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { fuenteCentro } = require("./_helpers/centro");

function montar() {
  const ctx = {
    window: {}, console, JSON, Date, Math, Number, String, Array, Object, Set, Map, RegExp,
    setTimeout, encodeURIComponent, isNaN, parseFloat, parseInt,
    document: { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
      addEventListener() {}, removeEventListener() {} },
    Toast: { show() {} }, Modal: {},
    ROLES: { ADMIN: "administrador", GERENTE: "gerente", VENDEDOR: "vendedor", RECEPCION: "recepcion", INVENTARIO: "inventario" },
    firebase: { auth: () => ({ currentUser: { uid: "u1", email: "x@c.com" } }) },
    TransicionPlan: { DESTINO_AYUDA: { continua: "a", reemplaza: "b", devuelve: "c", no_tiene: "d" } },
  };
  vm.createContext(ctx);
  vm.runInContext(fuenteCentro(), ctx);
  const C = ctx.window.Centro;
  C.modelos = [];
  return C;
}
const eq = (id, estado, contrato) => ({ id, serial: id, estado, modelo_label: "HYTERA PNC360S",
  asignacion: contrato ? { contrato_doc_id: contrato, contrato_id: "CT-" + contrato, cliente_id: "cli" } : { cliente_id: "cli" } });

test("T1 — la cuenta incluye los radios en taller que cuelgan de un contrato, y solo esos", () => {
  const C = montar();
  C.equipos = [
    eq("TALLER1", "en_taller", "A"),          // en taller, del contrato que se renueva
    eq("TALLER2", "en_taller", "B"),          // en taller, de OTRO contrato del cliente
    eq("SUELTO1", "en_taller", null),         // reparación de un radio suelto (custodia)
    eq("CAMPO1", "en_cliente", "A"),
    eq("REVISION1", "devuelto_revision", "A"), // ya devuelto: no es de lo que continúa
    eq("BODEGA1", "en_bodega", null),
  ];
  const us = C._wcUnidadesCuenta(["A"]);
  const de = (id) => us.find((x) => x.u.id === id);
  assert.deepEqual(us.map((x) => x.u.id).sort(), ["CAMPO1", "TALLER1", "TALLER2"]);
  assert.equal(de("TALLER1").enTaller, true);
  assert.equal(de("TALLER1").fuente, "origen");
  assert.equal(de("TALLER1").deOrigen, true, "entra en la renovación");
  assert.equal(de("TALLER2").deOrigen, false, "el de otro contrato se ve, pero sigue en el suyo");
  assert.equal(de("CAMPO1").enTaller, false);
});

test("T2 — la cuenta con TODOS sus radios en taller ya no sale vacía", () => {
  const C = montar();
  C.equipos = Array.from({ length: 21 }, (_, i) => eq(`T${i}`, "en_taller", "A"));
  assert.equal(C._wcUnidadesCuenta(["A"]).length, 21);
});

test("T3 — el destino de un radio en taller arranca en Continúa y no ofrece \"El cliente no lo tiene\"", () => {
  const C = montar();
  const taller = C._wcDestinoCelda("TALLER1", { enTaller: true });
  assert.match(taller, /<option value="continua" selected/, "Continúa viene puesto");
  assert.doesNotMatch(taller, /value="no_tiene"/, "no lo tiene = se suelta de la cuenta: no aplica a uno que está con nosotros");
  assert.doesNotMatch(taller, /— elige —/, "no queda como pendiente por decidir");
  assert.match(taller, /value="reemplaza"/);
  assert.match(taller, /value="devuelve"/);
  assert.doesNotMatch(taller, /border-color:var\(--warn/, "sin el borde de \"falta elegir\"");
  // Lo que el vendedor ya eligió se respeta al repintar.
  assert.match(C._wcDestinoCelda("TALLER1", { enTaller: true, destino: "reemplaza" }), /<option value="reemplaza" selected/);
  // Y un "no_tiene" que llegara guardado no se cuela: vuelve a Continúa.
  assert.match(C._wcDestinoCelda("TALLER1", { enTaller: true, destino: "no_tiene" }), /<option value="continua" selected/);
});

test("T4 — el resto de los radios sigue igual: destino obligatorio, con las cuatro opciones", () => {
  const C = montar();
  const campo = C._wcDestinoCelda("CAMPO1", {});
  assert.match(campo, /<option value="" selected>— elige —/);
  for (const v of ["continua", "reemplaza", "devuelve", "no_tiene"]) assert.match(campo, new RegExp(`value="${v}"`));
  assert.match(campo, /border-color:var\(--warn/);
});

test("T5 — la fila dice que está en taller, y el servidor no lo saca de ahí", () => {
  const src = fuenteCentro();
  assert.match(src, /data-wcp-taller[^>]*>· en taller<\/span>/, "la columna \"Según el sistema\" lo dice");
  assert.match(src, /enTaller: x\.enTaller \}\)/, "la celda de destino sabe que está en taller");
  const fs = require("node:fs"); const path = require("node:path");
  const trigger = fs.readFileSync(path.join(__dirname, "..", "src", "triggers", "contratos", "onSerialWrite.js"), "utf8");
  assert.match(trigger, /noTocarDesde: \[pool\.ESTADOS\.EN_TALLER, pool\.ESTADOS\.EN_CLIENTE\]/,
    "onSerialWrite solo le cambia el contrato a una ficha en taller (lo prueba test-emulator/renovacion-en-taller.js)");
});

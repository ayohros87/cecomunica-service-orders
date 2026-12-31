// La OS de programación que el sistema ya creó por gestión se avisa ARRIBA del
// contrato y se confirma al guardar (public/js/pages/nueva-orden.js, 2026-12-31).
//
// Corre con `npm test` (node --test). Sin navegador ni red.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const RAIZ = path.join(__dirname, "..", "..");
const SRC = fs.readFileSync(path.join(RAIZ, "public", "js", "pages", "nueva-orden.js"), "utf8");
const HTML = fs.readFileSync(path.join(RAIZ, "public", "ordenes", "nueva-orden.html"), "utf8");

function el(id) {
  const oyentes = {};
  return {
    id, value: "", innerHTML: "", textContent: "", hidden: false, disabled: false, checked: false,
    style: {}, dataset: {}, options: [], selectedOptions: [], oyentes,
    classList: { add() {}, remove() {} }, setAttribute() {}, appendChild() {}, focus() {},
    scrollIntoView() { this.visto = true; }, closest: () => null, querySelector: () => null,
    addEventListener(ev, fn) { oyentes[ev] = fn; },
  };
}

function montar({ gestiones = [], ordenes = {}, confirma = true, falla = false } = {}) {
  const els = new Map();
  const get = (id) => { if (!els.has(id)) els.set(id, el(id)); return els.get(id); };
  const confirmaciones = [];
  const reservas = [];
  const sandbox = {
    console: { ...console, warn() {}, error() {} },
    document: { getElementById: get, createElement: () => el("tmp"), addEventListener() {}, querySelector: () => null },
    location: { search: "" },
    Toast: { show() {} },
    Modal: { confirm: async (o) => { confirmaciones.push(o); return confirma; } },
    UsuariosService: { getVendedores: async () => [] },
    ClientesService: { listClientes: async () => ({ docs: [] }) },
    ContratosService: { getContratosActivosPorCliente: async () => [] },
    EmpresaService: { getDoc: async () => null },
    OrdenesService: {
      getOrder: async (id) => ordenes[id] || null,
      maxSufijoOrdenDelDia: async () => 0,
      // Llegar aquí = la orden se iba a crear. Se corta para no simular el resto.
      reservarNumeroOrden: async () => { reservas.push(1); throw new Error("corte de la prueba"); },
    },
    firebase: {
      auth: () => ({ onAuthStateChanged() {} }),
      firestore: () => ({ collection: () => ({ where: () => ({ get: async () => {
        if (falla) throw new Error("sin permiso");
        return { docs: gestiones.map(g => ({ id: g.id, data: () => g })) };
      } }) }) }),
    },
  };
  vm.createContext(sandbox);
  sandbox.window = sandbox;
  vm.runInContext(SRC, sandbox, { filename: "nueva-orden.js" });
  get("cliente").value = "CLI1";
  get("cliente").options = [{ textContent: "Cliente" }];
  get("cliente").selectedIndex = 0;
  get("tipo").value = "PROGRAMACIÓN";
  get("contratoSelect").value = "docC";
  const guardar = () => get("ordenForm").oyentes.submit({ preventDefault() {} });
  return { sandbox, get, confirmaciones, reservas, guardar };
}

const G = (extra = {}) => ({ id: "GA1", estado: "en_proceso", ordenes: { programacion_ids: ["2026010101"] }, ...extra });
const ABIERTA = { 2026010101: { estado_reparacion: "POR ASIGNAR" } };

test("orden en curso: sale el aviso con el botón para abrirla", async () => {
  const h = montar({ gestiones: [G()], ordenes: ABIERTA });
  await h.sandbox.avisarOsDeGestiones("CLI1");
  const caja = h.get("gestionesOsHint");
  assert.equal(caja.hidden, false);
  assert.match(caja.innerHTML, /index\.html\?ids=2026010101/);
  assert.match(caja.innerHTML, /Abrir orden/);
});

test("el aviso va antes del contrato", () => {
  const aviso = HTML.indexOf('id="gestionesOsHint"');
  assert.ok(aviso > HTML.indexOf('id="contratoBlock"') && aviso < HTML.indexOf('id="contratoSelect"'));
});

test("no avisa en ENTRADA, ni con la orden entregada, eliminada o la gestión cerrada", async () => {
  const casos = [
    { tipo: "ENTRADA", gestiones: [G()], ordenes: ABIERTA },
    { gestiones: [G()], ordenes: { 2026010101: { estado_reparacion: "ENTREGADO AL CLIENTE" } } },
    { gestiones: [G()], ordenes: {} },
    { gestiones: [G({ estado: "cerrada" })], ordenes: ABIERTA },
    { gestiones: [G({ estado: "anulada" })], ordenes: ABIERTA },
  ];
  for (const c of casos) {
    const h = montar(c);
    if (c.tipo) h.get("tipo").value = c.tipo;
    await h.sandbox.avisarOsDeGestiones("CLI1");
    assert.equal(h.get("gestionesOsHint").hidden, true, JSON.stringify(c));
  }
});

test("guardar y «Volver»: no se crea la orden y el botón queda libre", async () => {
  const h = montar({ gestiones: [G()], ordenes: ABIERTA, confirma: false });
  await h.guardar();
  assert.match(h.confirmaciones[0].message, /2026010101/);
  assert.equal(h.reservas.length, 0);
  assert.equal(h.get("gestionesOsHint").visto, true);
  await h.guardar();
  assert.equal(h.confirmaciones.length, 2, "se puede volver a intentar");
});

test("guardar y «Crear otra orden»: sigue", async () => {
  const h = montar({ gestiones: [G()], ordenes: ABIERTA, confirma: true });
  await h.guardar();
  assert.equal(h.reservas.length, 1);
});

test("sin orden abierta, en ENTRADA o si no se pueden leer las gestiones: guarda sin preguntar", async () => {
  for (const c of [{}, { tipo: "ENTRADA", gestiones: [G()], ordenes: ABIERTA }, { falla: true }]) {
    const h = montar(c);
    if (c.tipo) h.get("tipo").value = c.tipo;
    await h.guardar();
    assert.equal(h.confirmaciones.length, 0);
    assert.equal(h.reservas.length, 1);
  }
});

// Lectura de las ventas del mes desde QuickBooks para el clasificador de
// ingresos del informe ejecutivo (admin/kpi-ingresos.html).
//
// Produce el mismo formato que el reporte «Ventas por Cliente Detalle» de QBO
// (un renglón por línea de factura o nota de crédito), que es lo que las reglas
// de public/js/domain/ingresosClasificador.js esperan:
//   { k, fecha:'dd/mm/aaaa', tipo, num, cli, prod, desc, cant, precio, imp }
// · prod = FullyQualifiedName del item ("Hytera:Piezas:…"): la categoría decide
//   Taller / Ventas, así que no sirve el nombre corto.
// · cli  = FullyQualifiedName del cliente ("Cadena:Cadena Sucursal").
// · Grupo (bundle "Mensualidad - X"): un renglón de encabezado con importe 0 y
//   luego sus componentes, igual que el reporte.
// · Nota de crédito: importes en negativo.
// · k = TxnId:LineId (estable entre lecturas: los cambios manuales se guardan por k).

// El cliente de QBO se carga al usarlo (toca Firestore al importarse): los
// tests inyectan `query` y no necesitan Firebase.
const qboQuery = (q) => require("./quickbooks/client").qboQuery(q);

const PAGINA = 1000;

function rangoMes(mes) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(mes || ""));
  if (!m) throw new Error(`Mes inválido: ${mes}`);
  const y = +m[1], mm = +m[2];
  if (mm < 1 || mm > 12) throw new Error(`Mes inválido: ${mes}`);
  const ultimo = new Date(Date.UTC(y, mm, 0)).getUTCDate();
  return { desde: `${m[1]}-${m[2]}-01`, hasta: `${m[1]}-${m[2]}-${String(ultimo).padStart(2, "0")}` };
}

async function todos(entidad, where, campos = "*", query = qboQuery) {
  const out = [];
  for (let pos = 1; ; pos += PAGINA) {
    const r = await query(`select ${campos} from ${entidad}${where ? ` where ${where}` : ""} startposition ${pos} maxresults ${PAGINA}`);
    const items = r[entidad] || [];
    out.push(...items);
    if (items.length < PAGINA) break;
  }
  return out;
}

const r2 = (x) => Math.round((Number(x) || 0) * 100) / 100;
const ddmmaaaa = (iso) => { const [y, m, d] = String(iso || "").split("-"); return d && m && y ? `${d}/${m}/${y}` : ""; };

// Un documento anulado en QBO (Void) queda con importes en 0 y la nota "Voided":
// el reporte de ventas no lo trae.
function esAnuladoQbo(doc) {
  return /\bvoided\b/i.test(doc.PrivateNote || "") && r2(doc.TotalAmt) === 0;
}

// docs: [{ doc, tipo:'Factura'|'Nota de crédito' }] · itemFqn/cliFqn: Map id → nombre completo
function normalizar(docs, itemFqn = new Map(), cliFqn = new Map()) {
  const lineas = [];
  for (const { doc, tipo } of docs) {
    if (esAnuladoQbo(doc)) continue;
    const signo = tipo === "Factura" ? 1 : -1;
    const base = {
      fecha: ddmmaaaa(doc.TxnDate), tipo, num: String(doc.DocNumber || doc.Id),
      cli: cliFqn.get(String(doc.CustomerRef?.value)) || doc.CustomerRef?.name || "",
    };
    const prodDe = (ref) => (ref ? (itemFqn.get(String(ref.value)) || ref.name || "") : "");
    const venta = (l, k) => {
      const d = l.SalesItemLineDetail || {};
      return { k, ...base, prod: prodDe(d.ItemRef), desc: l.Description || "",
        cant: d.Qty ?? null, precio: d.UnitPrice ?? null, imp: r2(signo * l.Amount) };
    };
    for (const l of doc.Line || []) {
      const k = `${doc.Id}:${l.Id ?? l.LineNum ?? lineas.length}`;
      switch (l.DetailType) {
        case "SalesItemLineDetail":
          lineas.push(venta(l, k));
          break;
        case "GroupLineDetail": {
          const g = l.GroupLineDetail || {};
          lineas.push({ k, ...base, prod: prodDe(g.GroupItemRef), desc: l.Description || "",
            cant: g.Quantity ?? null, precio: null, imp: 0 });
          (g.Line || []).forEach((s, i) => {
            if (s.DetailType === "SalesItemLineDetail") lineas.push(venta(s, `${k}.${s.Id ?? i}`));
          });
          break;
        }
        case "DiscountLineDetail":
          lineas.push({ k, ...base, prod: "", desc: l.Description || "Descuento", cant: null, precio: null,
            imp: r2(-signo * Math.abs(l.Amount || 0)) });
          break;
        case "DescriptionOnly":
          if (l.Description) lineas.push({ k, ...base, prod: "", desc: l.Description, cant: null, precio: null, imp: r2(signo * (l.Amount || 0)) });
          break;
        default: // SubTotalLineDetail y otros: no son ventas
          break;
      }
    }
  }
  return lineas;
}

// Lee de QBO las facturas y notas de crédito del mes. `query` se inyecta en tests.
async function leerMes(mes, query = qboQuery) {
  const { desde, hasta } = rangoMes(mes);
  const where = `TxnDate >= '${desde}' and TxnDate <= '${hasta}'`;
  const [facturas, notas] = await Promise.all([
    todos("Invoice", where, "*", query),
    todos("CreditMemo", where, "*", query),
  ]);
  const [items, clientes] = await Promise.all([
    todos("Item", "Active in (true, false)", "Id, FullyQualifiedName", query),
    todos("Customer", "Active in (true, false)", "Id, FullyQualifiedName", query),
  ]);
  const itemFqn = new Map(items.map((i) => [String(i.Id), i.FullyQualifiedName]));
  const cliFqn = new Map(clientes.map((c) => [String(c.Id), c.FullyQualifiedName]));
  const docs = [
    ...facturas.map((doc) => ({ doc, tipo: "Factura" })),
    ...notas.map((doc) => ({ doc, tipo: "Nota de crédito" })),
  ];
  // Orden del reporte: cliente, fecha, número.
  const lineas = normalizar(docs, itemFqn, cliFqn);
  const ord = (l) => `${l.cli}\u0000${l.fecha.split("/").reverse().join("")}\u0000${l.num}`;
  const idx = new Map(lineas.map((l, i) => [l, i]));
  lineas.sort((a, b) => (ord(a) < ord(b) ? -1 : ord(a) > ord(b) ? 1 : idx.get(a) - idx.get(b)));
  return { lineas, facturas: facturas.length, notas: notas.length, desde, hasta };
}

module.exports = { rangoMes, normalizar, leerMes, esAnuladoQbo };

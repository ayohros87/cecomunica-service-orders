/**
 * ingresos-qbo-verificar.js — compara la lectura de QuickBooks (lib/ingresosQbo)
 * contra una exportación «Ventas por Cliente Detalle» ya convertida a JSON.
 *
 * Sirve para confirmar, antes de cerrar un mes con el clasificador, que la API
 * trae lo mismo que el reporte que usaba Gerencia Administrativa: mismo total,
 * mismas facturas y mismo importe por factura. Solo LEE de QBO; no escribe nada
 * en Firestore salvo lo que el cliente de QBO hace al renovar su token (igual
 * que cualquier Cloud Function).
 *
 * USAGE (desde functions/, con los secretos en el entorno):
 *   QBO_CLIENT_ID=… QBO_CLIENT_SECRET=… node scripts/ingresos-qbo-verificar.js 2026-11 [export.json]
 * export.json: [{ fecha, tipo, num, cli, prod, desc, imp }] (opcional; sin él
 * solo imprime el resumen de la lectura). GUARDAR=archivo.json guarda los renglones leídos.
 */
const admin = require("firebase-admin");
admin.initializeApp({ projectId: "cecomunica-service-orders" });
const fs = require("node:fs");
const { leerMes } = require("../src/lib/ingresosQbo");

const mes = process.argv[2];
const archivo = process.argv[3];
const r2 = (x) => Math.round(x * 100) / 100;
const digitos = (n) => String(n).replace(/\D/g, "").replace(/^0+/, "");

(async () => {
  const { lineas, facturas, notas } = await leerMes(mes);
  const total = r2(lineas.reduce((a, l) => a + l.imp, 0));
  console.log(`QBO ${mes}: ${facturas} facturas, ${notas} notas de crédito, ${lineas.length} renglones, total ${total}`);
  console.log("Ejemplos de número:", [...new Set(lineas.map((l) => l.num))].slice(0, 3).join(" · "));
  if (process.env.GUARDAR) fs.writeFileSync(process.env.GUARDAR, JSON.stringify(lineas));
  if (!archivo) process.exit(0);

  const exp = JSON.parse(fs.readFileSync(archivo, "utf8"));
  const totExp = r2(exp.reduce((a, l) => a + (l.imp || 0), 0));
  console.log(`Exportación: ${exp.length} renglones, total ${totExp} → diferencia ${r2(total - totExp)}`);

  const porDoc = (ls) => {
    const m = new Map();
    for (const l of ls) {
      const k = `${/^nota/i.test(l.tipo) ? "NC" : "F"}${String(l.num).toUpperCase().startsWith("XXX") ? "XXX" : ""}${digitos(l.num)}`;
      const o = m.get(k) || { imp: 0, n: 0, cli: l.cli };
      o.imp = r2(o.imp + (l.imp || 0)); o.n++; m.set(k, o);
    }
    return m;
  };
  const a = porDoc(lineas), b = porDoc(exp);
  const difs = [];
  for (const k of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(k), y = b.get(k);
    if (!x || !y || x.imp !== y.imp || x.n !== y.n) difs.push({ doc: k, qbo: x ? `${x.imp} (${x.n})` : "—", export: y ? `${y.imp} (${y.n})` : "—", cli: (x || y).cli });
  }
  console.log(`Documentos: QBO ${a.size}, exportación ${b.size}, con diferencia ${difs.length}`);
  difs.slice(0, 40).forEach((d) => console.log("  ", d.doc, "| QBO", d.qbo, "| export", d.export, "|", d.cli));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

// Equipos DESCARTADOS en el control de calidad — lado servidor.
//
// Espejo de public/js/domain/descarteEntrega.js (allí está el porqué
// completo). Aquí solo vive lo que necesita el trigger del pool al entregar:
// QUÉ seriales de la orden se quedan en Cecomunica en vez de salir al cliente.
//
// Fuente: la última pasada de QC (`orden.qc.por_equipo`). Un descarte sin
// `destino` (anterior al 2026-10-08) se lee como 'cecomunica', el caso normal.
//
// Consumidor: triggers/ordenes/onOrdenWritePool.js.

const normSerial = (s) => String(s == null ? "" : s).trim().toUpperCase().replace(/[^A-Z0-9]/g, "");

/**
 * Descartes de la última pasada de QC, por serial normalizado.
 * @param {object|null} orden
 * @returns {Map<string, {destino:'cecomunica'|'cliente', causa:string, nota:string, serial:string}>}
 */
function descartesPorSerial(orden) {
  const out = new Map();
  const pe = orden && orden.qc && orden.qc.por_equipo;
  if (!pe || typeof pe !== "object") return out;
  for (const d of Object.values(pe)) {
    if (!d || d.resultado !== "descartado") continue;
    const s = normSerial(d.serial);
    if (!s) continue;
    out.set(s, {
      destino: d.destino === "cliente" ? "cliente" : "cecomunica",
      causa: d.causa === "dano_cliente" || d.causa === "garantia" ? d.causa : "",
      nota: String(d.nota || ""),
      serial: String(d.serial || ""),
    });
  }
  return out;
}

/** Seriales (normalizados) que se quedan en Cecomunica al entregar la orden. */
function serialesQueSeQuedan(orden) {
  const out = new Set();
  for (const [s, d] of descartesPorSerial(orden)) if (d.destino === "cecomunica") out.add(s);
  return out;
}

/**
 * Seriales (normalizados) descartados en la revisión de una ENTRADA. Esos
 * radios no aterrizan en bodega al cerrar: se quedan en cuarentena hasta que
 * bodega los dé de baja.
 */
function serialesDescartadosEnRevision(orden) {
  const out = new Set();
  for (const e of (Array.isArray(orden && orden.equipos) ? orden.equipos : [])) {
    if (!e || e.eliminado || e.descartado_revision !== true) continue;
    const s = normSerial(e.numero_de_serie || e.serial || e.SERIAL);
    if (s) out.add(s);
  }
  return out;
}

const CAUSAS = { garantia: "garantía", dano_cliente: "daño del cliente" };

const ms = (v) => {
  if (!v) return 0;
  if (typeof v.toMillis === "function") return v.toMillis();
  if (v instanceof Date) return v.getTime();
  if (typeof v === "number") return v;
  if (typeof v === "object" && typeof v._seconds === "number") return v._seconds * 1000;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : 0;
};

/**
 * ¿Sigue en pie el descarte del registro central (`equipos_descartados`) de
 * este radio? (Solangel 2026-11-26, SEGURIDAD PERMANENTE 25220A0507.)
 *
 * La marca de descarte de una ENTRADA vive en la propia orden; la del QC, en
 * OTRA orden. Un radio que el QC descartó, se sacó de la reparación y volvió
 * por una DEVOLUCIÓN llegaba al cierre de la ENTRADA sin marca y aterrizaba
 * DISPONIBLE en bodega. El registro central es la única fuente que cruza
 * órdenes.
 *
 * Deja de valer si se revocó, o si bodega lo liberó a sabiendas DESPUÉS del
 * descarte (movimiento `liberacion`: "Inspección OK", que desde 2026-12-02
 * avisa del descarte antes de confirmar).
 *
 * @param {object|null} registro  doc de equipos_descartados
 * @param {object[]} movimientos  kardex de la ficha del pool (puede ir vacío)
 * @returns {{orden_id:string, motivo:string, causa:string}|null}
 */
function descarteVigente(registro, movimientos) {
  if (!registro || registro.revocado === true) return null;
  const desde = ms(registro.descartado_at);
  const liberado = (movimientos || []).some((m) => m && m.tipo === "liberacion" && ms(m.at) > desde);
  if (liberado) return null;
  return {
    orden_id: String(registro.orden_id || ""),
    motivo: String(registro.motivo || ""),
    causa: registro.causa === "garantia" || registro.causa === "dano_cliente" ? registro.causa : "",
  };
}

module.exports = { normSerial, descartesPorSerial, serialesQueSeQuedan, serialesDescartadosEnRevision,
  descarteVigente, CAUSAS };

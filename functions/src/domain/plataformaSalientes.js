// Reemplazo entregado: qué ficha PoC del radio que SALE se manda a desconectar
// en plataforma. Pura (sin Firestore): la usa lib/plataformaAuto.js, que es
// quien explica el porqué de cada regla.
"use strict";

const DIAS_FICHA_CERRADA = 30;
const normNombre = (s) => (s ?? "").toString().trim().toUpperCase();
const ms = (t) => (t && typeof t.toMillis === "function" ? t.toMillis() : (t instanceof Date ? t.getTime() : Number(t) || 0));

// PURA. De las fichas PoC del serial que sale, las que hay que desconectar.
// → { fichas: [...], motivo: "" | por qué ninguna }
function fichasADesconectar(fichas, { clienteId = null, clienteNombre = "", ahoraMs = Date.now() } = {}) {
  const nombre = normNombre(clienteNombre);
  const suyas = (fichas || []).filter((f) => {
    if (!f) return false;
    if (f.cliente_id) return !!clienteId && f.cliente_id === clienteId;
    return !!nombre && normNombre(f.cliente_nombre || f.cliente || "") === nombre;
  });
  if (!suyas.length) return { fichas: [], motivo: "sin ficha PoC de ese cliente" };
  const conId = suyas.filter((f) => String(f.unit_id || "").trim());
  if (!conId.length) return { fichas: [], motivo: "la ficha PoC no tiene Unit ID" };
  const vivas = conId.filter((f) => f.deleted !== true);
  if (vivas.length) {
    const activas = vivas.filter((f) => f.activo !== false);
    return activas.length ? { fichas: activas, motivo: "" } : { fichas: [], motivo: "la ficha ya estaba inactiva (dada de baja antes)" };
  }
  // Ya volvió y la devolución cerró la ficha: vale la más reciente, si es de ahora.
  const cerradas = [...conId].sort((a, b) => ms(b.cierre && b.cierre.at) - ms(a.cierre && a.cierre.at));
  const ultima = cerradas[0];
  const cuando = ms(ultima.cierre && ultima.cierre.at);
  if (!cuando || ahoraMs - cuando > DIAS_FICHA_CERRADA * 86400000) return { fichas: [], motivo: `la ficha se cerró hace más de ${DIAS_FICHA_CERRADA} días` };
  return { fichas: [ultima], motivo: "" };
}

module.exports = { fichasADesconectar, DIAS_FICHA_CERRADA };

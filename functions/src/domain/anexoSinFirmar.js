// El Anexo A de un contrato que TODAVÍA NO SE FIRMA cambió — lógica PURA.
//
// El caso (Zuleika, 27-oct-2026, FETRATEDA SERV20261020-01): el contrato de
// renovación salió a firma con los 12 seriales asignados y ese mismo día el
// taller descartó dos radios (GR20261027-01/-02). El inventario quedó bien
// (los dos nuevos ligados al contrato), pero la lista de seriales del
// contrato seguía con los dos descartados y el papel que tenía el cliente
// también. Nadie avisó que esa copia ya no servía.
//
// La regla de siempre —el contrato FIRMADO no se reescribe; lo que explica el
// radio nuevo es la ENTREGA (project_reemplazo_no_cancela_contrato)— vale
// para lo firmado. Antes de la firma el papel no obliga a nadie: lo correcto
// es corregirlo y volver a mandarlo. Así que, mientras el contrato espera la
// firma y nada se ha entregado:
//   · la fila del contrato pasa del radio que sale al que entra;
//   · un enlace de firma digital pendiente que congeló el radio viejo se
//     retira (el cliente firmaría un Anexo A que no es el suyo);
//   · se avisa a quien elaboró el contrato que la copia enviada quedó vieja.
//
// Solo cuenta el radio que salió EN CASA (`saliente_en_casa`): el cliente
// nunca lo tuvo bajo este contrato. Si el saliente está con el cliente (una
// renovación que continúa con sus radios), el cliente lo tiene hasta que lo
// devuelva y la fila se queda — el Anexo A ya lo anota como reemplazo en curso.
const CF = require("./contratoFirma");

const norm = (s) => String(s || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");

// Estados de la solicitud de firma en los que el cliente YA firmó (aunque
// ventas no haya validado): a partir de ahí el papel es lo firmado.
const FIRMA_HECHA = new Set(["validacion", "firmado", "aceptado"]);

/**
 * ¿El Anexo A de este contrato todavía se puede corregir?
 * @returns {{aplica:boolean, porQue:string}}
 */
function puedeCorregirse(c) {
  if (!c || c.deleted === true) return { aplica: false, porQue: "el contrato no existe" };
  if (!CF.esperandoFirma(c)) return { aplica: false, porQue: "el contrato no está esperando la firma" };
  if (c.firmado_pendiente_validacion === true || FIRMA_HECHA.has(c.firma_solicitud_estado)) {
    return { aplica: false, porQue: "el cliente ya firmó (falta validar): el Anexo A firmado no se toca" };
  }
  if (c.entrega_confirmada === true || c.entrega_sin_firma) {
    return { aplica: false, porQue: "los radios ya se entregaron: el cambio lo explica la entrega" };
  }
  return { aplica: true, porQue: "" };
}

/**
 * Pares {cid, sale, entra, modelo, modelo_id} de una gestión de REEMPLAZO cuyo
 * saliente estaba en casa. `modeloEntrante` llega de lib/gestiones para no
 * duplicar la regla del modelo del radio nuevo.
 */
function paresDeReemplazo(g, modeloEntrante) {
  if (!g || g.tipo !== "reemplazo") return [];
  const out = [];
  for (const it of (g.items || [])) {
    if (!it || it.saliente_en_casa !== true) continue;
    const sale = String(it.serial_saliente || "").trim();
    const entra = String(it.serial_nuevo || "").trim();
    const cid = String(it.contrato_doc_id || "").trim();
    if (!sale || !entra || !cid || norm(sale) === norm(entra)) continue;
    const m = modeloEntrante ? modeloEntrante(it) : { modelo_id: it.modelo_id || null, modelo: it.modelo || "" };
    out.push({ cid, sale, entra, modelo: m.modelo || "", modelo_id: m.modelo_id || null });
  }
  return out;
}

/** Agrupa pares por contrato → Map cid → pares[]. */
function porContrato(pares) {
  const m = new Map();
  for (const p of (pares || [])) {
    if (!p || !p.cid) continue;
    if (!m.has(p.cid)) m.set(p.cid, []);
    m.get(p.cid).push(p);
  }
  return m;
}

/**
 * Qué filas de `contratos/{cid}/seriales` cambian. `filas` = [{id, serial}].
 * Se salta el par cuyo radio nuevo ya está en el contrato (re-entrega del
 * evento) o cuyo saliente no tiene fila (nada que corregir).
 * @returns {Array<{filaId, sale, entra, modelo, modelo_id}>}
 */
function filasACambiar(filas, pares) {
  const porSerial = new Map();
  const presentes = new Set();
  for (const f of (filas || [])) {
    const n = norm(f && f.serial);
    if (!n) continue;
    presentes.add(n);
    if (!porSerial.has(n)) porSerial.set(n, f.id);
  }
  const out = [];
  for (const p of (pares || [])) {
    const filaId = porSerial.get(norm(p.sale));
    if (!filaId || presentes.has(norm(p.entra))) continue;
    out.push({ filaId, sale: p.sale, entra: p.entra, modelo: p.modelo || "", modelo_id: p.modelo_id || null });
    presentes.add(norm(p.entra));
  }
  return out;
}

/**
 * ¿El enlace de firma pendiente congeló alguno de los radios que salieron?
 * Un enlace que no los lista (se generó después del cambio) sigue sirviendo.
 */
function enlaceObsoleto(solicitud, salientes) {
  if (!solicitud || solicitud.estado !== "pendiente") return false;
  const anexo = Array.isArray(solicitud.documento?.anexo) ? solicitud.documento.anexo : [];
  const set = new Set((salientes || []).map(norm).filter(Boolean));
  return anexo.some((u) => set.has(norm(u && u.serial)));
}

/** Parche de la solicitud de firma que se retira. */
function patchRetirarEnlace(ahora, pares) {
  return {
    estado: "cancelado",
    cancelado_at: ahora,
    cancelado_motivo: "seriales_cambiaron",
    cancelado_detalle: `Cambiaron los equipos del Anexo A: ${(pares || []).map((p) => `${p.sale} → ${p.entra}`).join(", ")}.`,
  };
}

module.exports = {
  norm, FIRMA_HECHA, puedeCorregirse, paresDeReemplazo, porContrato,
  filasACambiar, enlaceObsoleto, patchRetirarEnlace,
};

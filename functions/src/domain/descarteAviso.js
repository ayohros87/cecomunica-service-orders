// Equipo DESCARTADO → aviso por correo a quien hace el ajuste (2026-12-11,
// petición de Solangel y Brenda). Lógica PURA: el trigger
// onEquipoDescartadoWrite resuelve las direcciones y encola.
//
// EL HUECO. El descarte se veía en Almacén · Descartados y el radio pasaba a
// la cuarentena de bodega, pero nadie recibía nada: quien hace el ajuste de
// inventario solo se enteraba si alguien le escribía a mano.
//
// CUÁNDO SE AVISA. Una vez por descarte:
//   · el serial entra al registro (`equipos_descartados/{serial}`);
//   · vuelve a descartarse después de haber sido revocado;
//   · vuelve a descartarse en OTRA orden.
// Firmar otra vez el QC de la MISMA orden reescribe el registro y no avisa de
// nuevo. Una revocación no manda correo.

const CAUSAS = { garantia: "Falla (garantía)", dano_cliente: "Daño del cliente" };

const txt = (v) => String(v == null ? "" : v).trim();

/** ¿Esta escritura del registro es un descarte nuevo que hay que avisar? */
function esDescarteNuevo(antes, despues) {
  if (!despues || despues.revocado === true) return false;
  if (!antes || antes.revocado === true) return true;
  return txt(antes.orden_id) !== txt(despues.orden_id);
}

/**
 * @param {object|null} antes   doc antes de la escritura (null al crear)
 * @param {object|null} despues doc después (null si se borró)
 * @param {string} serialId     id del doc (serial normalizado)
 * @returns {null|{asunto:string, intro:string, filas:Array<[string,string]>, cta:{path:string,label:string}, sinReparar:boolean}}
 */
function aviso(antes, despues, serialId) {
  if (!esDescarteNuevo(antes, despues)) return null;
  const d = despues;
  const serial = txt(d.serial) || txt(serialId);
  const modelo = txt(d.modelo);
  const orden = txt(d.orden_id);
  const sinReparar = d.destino === "cliente";
  const intro = sinReparar
    ? "El taller descartó este equipo y se devuelve al cliente sin reparar: no queda en bodega."
    : "El taller descartó este equipo. Se queda en Cecomunica hasta que bodega le dé de baja; queda pendiente el ajuste de inventario.";
  const filas = [
    ["Serial", serial],
    ["Modelo", modelo],
    ["Cliente", txt(d.cliente)],
    ["Orden", orden],
    ["Dónde queda", sinReparar ? "Se devuelve al cliente sin reparar" : "Se queda en Cecomunica"],
    ["Causa", CAUSAS[d.causa] || ""],
    ["Motivo", txt(d.motivo)],
    ["Descartado por", txt(d.por_email)],
  ].filter(([, v]) => v);
  return {
    asunto: `Equipo descartado — ${[modelo, serial].filter(Boolean).join(" ")}${orden ? ` · Orden ${orden}` : ""}`,
    intro,
    filas,
    cta: { path: "/inventario/descartados.html", label: "Ver equipos descartados" },
    sinReparar,
  };
}

module.exports = { aviso, esDescarteNuevo, CAUSAS };

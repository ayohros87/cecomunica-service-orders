/**
 * _pareo-huecos.js — criterio COMPARTIDO entre analiza-huecos-seriales.js (que
 * reporta) y parea-huerfanas-contrato.js (que escribe). Vive aquí y no en
 * src/lib porque es herramienta de saneo, no código de producción — pero tiene
 * que ser UNO: un reporte que promete 147 pareos y un escritor que hace otra
 * cosa es peor que no tener reporte.
 *
 * EL PROBLEMA QUE RESUELVE
 *   Las migraciones (POC y órdenes) dejaron 1,776 fichas `en_cliente` con
 *   cliente conocido pero SIN contrato. Al mismo tiempo, contratos vigentes
 *   declaran equipos que no tienen ninguna ficha ligada. Muchas de esas dos
 *   listas son la misma cosa vista por dos lados.
 *
 * TRES ERRORES DE MEDIDA CORREGIDOS (2026-12-03) — la versión de agosto decía
 * 1,006 huecos en contratos al día donde había 583, y no veía los 168 de los
 * contratos vencidos sin renovar:
 *   1. Solo contaba como "ligada" la ficha en_cliente / asignado_contrato. Un
 *      radio amarrado a su contrato que está en el taller (programación antes
 *      de la entrega, reparación) tiene serial y contrato: no es hueco. Eran
 *      392 fichas.
 *   2. Botaba TODO contrato pasado de su fecha de vencimiento. Un contrato
 *      vencido que nadie renovó ni cerró sigue `activo`: el radio sigue con el
 *      cliente y se sigue cobrando. Es justo el que más importa ubicar.
 *   3. Contaba dos veces la flota de un contrato renovado: el viejo queda vivo
 *      detrás de `renovado_por_ids` y el nuevo declara los mismos radios.
 */
"use strict";

const { codigoTipo, estadoVencimiento } = require("../src/lib/vigencia");

const ESTADOS_CON_CLIENTE = ["asignado_contrato", "en_cliente"];
const VIVOS = ["activo", "aprobado"];
// Una ficha en uno de estos estados ya NO respalda al contrato aunque le quede
// la asignación pegada: el radio volvió, se vendió o se dio de baja.
const ESTADOS_FUERA_DEL_CONTRATO = ["en_bodega", "baja", "vendido"];

// Clave tolerante de modelo: minúsculas, sin puntuación, sin el sufijo -R.
const key = (s) => (s || "").toString().toLowerCase().normalize("NFD")
  .replace(/[^a-z0-9]+/g, "").replace(/r$/, "");

// ¿Esta huérfana puede llenar este hueco?
//
// `modelo_id` distinto NO descarta: el catálogo tiene la fila normal y la "-R"
// (refurbished) como dos modelos con id propio a propósito —el inventario
// necesita los dos buckets— pero físicamente son el mismo radio, y un contrato
// que dice "PNC360S" se satisface con una ficha "PNC360S-R". Cortar en el id
// descartaba esos pares: 355 pareos contra 410 cayendo al texto.
function casan(a, b) {
  if (a.mid && b.mid && a.mid === b.mid) return true;
  const x = a.mk, y = b.mk;
  if (!x || !y) return false;
  return x === y || (x.length >= 4 && y.includes(x)) || (y.length >= 4 && x.includes(y));
}

const estaVivo = (c) => !!c && !c.deleted && VIVOS.includes(c.estado);

/**
 * En qué situación está un contrato para efectos de "¿dónde están sus radios?".
 *
 *   al_dia              vivo y dentro de su plazo
 *   vencido_sin_renovar vivo, pasado de fecha, y nadie lo renovó ni lo cerró.
 *                       Sigue operando (el cron solo estampa
 *                       `vencimiento_estado`, no cambia `estado`).
 *   renovado            vivo, pero una renovación REAL viva ya lo releva. Un
 *                       REEMP amarrado como origen no renueva: solo sustituye
 *                       equipos (mismo criterio que recordatorioOperativo §H).
 *   cerrado             estado 'vencido' — terminal: terminación total o cierre
 *                       por devolución. Sus radios debieron volver.
 *   anulado / borrado / inexistente
 *
 * @param {Object|null} c       doc del contrato
 * @param {Map<string,Object>} todos  todos los contratos por doc id
 * @param {Date} [ahora]
 */
function situacionContrato(c, todos, ahora) {
  if (!c) return "inexistente";
  if (c.deleted) return "borrado";
  if (!VIVOS.includes(c.estado)) return c.estado === "vencido" ? "cerrado" : (c.estado || "sin_estado");
  const ids = Array.isArray(c.renovado_por_ids) ? c.renovado_por_ids : [];
  if (ids.some((rid) => { const r = todos.get(rid); return estaVivo(r) && codigoTipo(r) !== "REEMP"; })) return "renovado";
  // El campo estampado manda; la fecha cubre el día en que el cron no ha pasado.
  if (c.vencimiento_estado === "vencido"
    || estadoVencimiento(c.fecha_vencimiento, ahora || new Date()) === "vencido") return "vencido_sin_renovar";
  return "al_dia";
}

/**
 * Contratos VIVOS con su situación. "Vigente" aquí es "sigue operando", no
 * "dentro de plazo": incluye los pasados de fecha que nadie renovó ni cerró.
 * Cada uno sale con `situacion` (ver situacionContrato).
 * @param {FirebaseFirestore.QuerySnapshot} snap — colección `contratos` completa
 */
function contratosVigentes(snap, ahora) {
  const todos = todosLosContratos(snap);
  const out = [];
  for (const [id, c] of todos) {
    if (!estaVivo(c)) continue;
    out.push({ ...c, id, situacion: situacionContrato(c, todos, ahora) });
  }
  return out;
}

function todosLosContratos(snap) {
  const todos = new Map();
  snap.forEach((d) => todos.set(d.id, d.data()));
  return todos;
}

/**
 * Del pool: qué fichas respaldan a cada contrato, y qué fichas están con un
 * cliente pero sin contrato (las huérfanas, candidatas a parear).
 *
 * Una ficha respalda a su contrato en CUALQUIER estado salvo los que dicen que
 * el radio ya no es de ese contrato (en bodega, vendido, baja). En el taller
 * sigue siendo del contrato.
 * @param {FirebaseFirestore.QuerySnapshot} snap — colección `equipos_pool`
 * @returns {{asignadas:Map<string,number>, ligadas:Map<string,Set<string>>,
 *   porSerial:Map<string,Array>, huerfanas:Map<string,Array>, nombre:Map<string,string>}}
 */
function leerPool(snap) {
  const asignadas = new Map();
  const ligadas = new Map();
  const porSerial = new Map();
  const huerfanas = new Map();
  const nombre = new Map();
  snap.forEach((d) => {
    const u = d.data();
    const a = u.asignacion || {};
    const f = {
      id: d.id,
      norm: u.serial_norm || d.id.split("__")[0],
      serial: u.serial || u.serial_norm || d.id,
      mid: u.modelo_id || null,
      mk: key(u.modelo_label || u.modelo),
      modelo: u.modelo_label || u.modelo || "",
      estado: u.estado,
      propiedad: u.propiedad || null,
      contrato_doc_id: a.contrato_doc_id || null,
      contrato_id: a.contrato_id || "",
      cliente_id: a.cliente_id || null,
      cliente_nombre: a.cliente_nombre || "",
      usada: false,
    };
    if (!porSerial.has(f.norm)) porSerial.set(f.norm, []);
    porSerial.get(f.norm).push(f);

    if (f.contrato_doc_id) {
      if (ESTADOS_FUERA_DEL_CONTRATO.includes(u.estado)) return;
      asignadas.set(f.contrato_doc_id, (asignadas.get(f.contrato_doc_id) || 0) + 1);
      if (!ligadas.has(f.contrato_doc_id)) ligadas.set(f.contrato_doc_id, new Set());
      ligadas.get(f.contrato_doc_id).add(f.norm);
      return;
    }
    if (!ESTADOS_CON_CLIENTE.includes(u.estado)) return;
    if (!f.cliente_id) return;           // sin cliente no hay a quién pareárselo
    nombre.set(f.cliente_id, a.cliente_nombre || f.cliente_id);
    if (!huerfanas.has(f.cliente_id)) huerfanas.set(f.cliente_id, []);
    huerfanas.get(f.cliente_id).push(f);
  });
  return { asignadas, ligadas, porSerial, huerfanas, nombre };
}

/**
 * Cuántas unidades de cada contrato tienen serial conocido. Es el `cupo` que
 * consume huecosPorCliente.
 *
 * Un serial entra al contrato por DOS puertas y hay que mirar las dos: la
 * ficha del pool amarrada al contrato, y la fila en `contratos/{id}/seriales`.
 * Casi siempre son el mismo radio (onSerialWrite amarra la ficha al escribir
 * la fila); cuando no coinciden, la fila se clasifica:
 *   · sin ficha en el pool           → cuenta (el serial se conoce) y se avisa
 *   · ficha suelta del MISMO cliente → cuenta, se avisa, y esa huérfana se
 *     retira del pareo: ya tiene dueño, no puede llenar otro hueco
 *   · ficha en otro lado (bodega, baja, otro contrato, otro cliente)
 *                                    → NO cuenta: el pool dice que ese radio no
 *     está con este cliente. El contrato lista un radio que ya no tiene.
 *
 * @param {Array} vigentes — de contratosVigentes
 * @param {Object} pool — de leerPool (se MUTA: marca `usada` las huérfanas ya listadas)
 * @param {FirebaseFirestore.QuerySnapshot} serSnap — collectionGroup('seriales')
 * @returns {{cupo:Map<string,number>, avisos:Array}}
 */
function cubrir(vigentes, pool, serSnap) {
  const { normSerial } = require("../src/domain/equiposPool");
  const porId = new Map(vigentes.map((c) => [c.id, c]));
  const cupo = new Map();
  for (const c of vigentes) cupo.set(c.id, pool.asignadas.get(c.id) || 0);
  const avisos = [];
  const listados = new Map();
  const SIN = new Set();

  serSnap.forEach((d) => {
    const cid = d.ref.parent.parent && d.ref.parent.parent.id;
    const c = porId.get(cid);
    if (!c) return;
    const s = d.data();
    if (s.omitido) return;
    const norm = normSerial(s.serial || "");
    if (!norm) return;
    if (!listados.has(cid)) listados.set(cid, new Set());
    if (listados.get(cid).has(norm)) return;        // fila repetida
    listados.get(cid).add(norm);
    if ((pool.ligadas.get(cid) || SIN).has(norm)) return;   // ya la contó la ficha

    const aviso = (tipo, detalle) => avisos.push({
      tipo, detalle, serial: s.serial, modelo: s.modelo || "",
      contrato: c.contrato_id || c.id, contrato_doc_id: c.id,
      cliente_id: c.cliente_id || "", cliente: c.cliente_nombre || "",
    });
    const fichas = pool.porSerial.get(norm) || [];
    if (!fichas.length) {
      cupo.set(cid, cupo.get(cid) + 1);
      return aviso("sin_ficha", "el serial está en el contrato pero no existe en el inventario");
    }
    const suelta = fichas.find((f) => !f.contrato_doc_id
      && ESTADOS_CON_CLIENTE.includes(f.estado) && f.cliente_id === c.cliente_id);
    if (suelta) {
      suelta.usada = true;
      cupo.set(cid, cupo.get(cid) + 1);
      return aviso("ficha_sin_ligar", "la ficha está con el cliente pero no quedó amarrada al contrato");
    }
    // Si alguna ficha de ese serial ya es de otro contrato, esa es la que
    // explica dónde está el radio (ASAMBLEA, ALQ20260309-04: 35 de sus 52
    // seriales ya estaban amarrados a contratos de OTROS clientes).
    const f = fichas.find((x) => x.contrato_doc_id && x.contrato_doc_id !== cid) || fichas[0];
    const ajeno = f.cliente_id && f.cliente_id !== c.cliente_id;
    const donde = f.contrato_doc_id && f.contrato_doc_id !== cid
      ? `amarrado al contrato ${f.contrato_id || f.contrato_doc_id}${ajeno ? ` de ${f.cliente_nombre || "otro cliente"}` : " (mismo cliente)"}`
      : ajeno ? `con ${f.cliente_nombre || "otro cliente"} (${f.estado})`
        : `en estado ${f.estado || "desconocido"}`;
    return aviso("contradicha", `el inventario ubica ese radio ${donde}`);
  });

  // El reverso: ficha amarrada al contrato que el contrato no lista. Cuenta
  // como unidad con serial (ya está en `asignadas`); se avisa para revisión.
  for (const c of vigentes) {
    const lig = pool.ligadas.get(c.id);
    if (!lig) continue;
    const lista = listados.get(c.id) || SIN;
    for (const norm of lig) {
      if (lista.has(norm)) continue;
      const f = (pool.porSerial.get(norm) || []).find((x) => x.contrato_doc_id === c.id) || {};
      avisos.push({
        tipo: "ficha_sin_fila", detalle: "la ficha está amarrada al contrato pero el contrato no la lista",
        serial: f.serial || norm, modelo: f.modelo || "",
        contrato: c.contrato_id || c.id, contrato_doc_id: c.id,
        cliente_id: c.cliente_id || "", cliente: c.cliente_nombre || "",
      });
    }
  }
  return { cupo, avisos };
}

/**
 * Los huecos: por cada contrato, las líneas de `equipos[]` que su cupo de
 * unidades con serial no alcanza a cubrir. El cupo se consume por CONTRATO, no
 * por modelo — si tiene 3 con serial y 5 declaradas, faltan 2, y cuáles son se
 * decide por el orden de las líneas.
 *
 * Un contrato RENOVADO no genera hueco: sus radios los declara la renovación,
 * y contarlos en los dos duplicaba la flota (IPD: 62 + 62; Asamblea: 60 + 60).
 * @param {Map<string,number>} cupo — de cubrir()
 */
function huecosPorCliente(vigentes, cupo, nombre) {
  const huecos = new Map();
  for (const c of vigentes) {
    if (c.situacion === "renovado") continue;
    let resto = cupo.get(c.id) || 0;
    for (const e of (c.equipos || [])) {
      let n = Number(e.cantidad || 0);
      if (n <= 0) continue;
      const usa = Math.min(n, resto); resto -= usa; n -= usa;
      if (n <= 0) continue;
      const cli = c.cliente_id;
      if (!cli) continue;
      nombre.set(cli, c.cliente_nombre || cli);
      if (!huecos.has(cli)) huecos.set(cli, []);
      for (let i = 0; i < n; i++) {
        huecos.get(cli).push({
          mid: e.modelo_id || null,
          mk: key(e.modelo_label || e.modelo),
          modelo: e.modelo_label || e.modelo || "—",
          contrato: c.contrato_id || c.id,
          contrato_doc_id: c.id,
          seriales_estado: c.seriales_estado || "—",
          situacion: c.situacion,
          candidato: null,
        });
      }
    }
  }
  return huecos;
}

/**
 * Asigna huérfanas a huecos DENTRO de un cliente. Muta los items: les pone
 * `candidato`.
 *
 * DOS pasadas y el orden importa: primero los que casan por `modelo_id`
 * exacto, después los tolerantes por texto. En una sola pasada un hueco
 * ambiguo se lleva la huérfana que otro necesitaba en exacto, y el total sale
 * peor.
 * @returns {number} cuántos se parearon
 */
function parear(items, disponibles) {
  let n = 0;
  for (const it of items) {
    const h = disponibles.find((x) => !x.usada && it.mid && x.mid && it.mid === x.mid);
    if (h) { h.usada = true; it.candidato = h; n++; }
  }
  for (const it of items) {
    if (it.candidato) continue;
    const h = disponibles.find((x) => !x.usada && casan(it, x));
    if (h) { h.usada = true; it.candidato = h; n++; }
  }
  return n;
}

module.exports = {
  ESTADOS_CON_CLIENTE, ESTADOS_FUERA_DEL_CONTRATO, key, casan,
  todosLosContratos, situacionContrato, contratosVigentes,
  leerPool, cubrir, huecosPorCliente, parear,
};

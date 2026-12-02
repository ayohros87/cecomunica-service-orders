const { onDocumentWritten } = require("firebase-functions/v2/firestore");
const logger = require("firebase-functions/logger");
const pool = require("../../domain/equiposPool");
const { catalogo } = require("../../domain/modeloCatalogo");
const { decidirMarcaCancelacion } = require("../../domain/cancelacionEntrada");
const { decidirCierreTrasEntrada, buildCierre } = require("../../domain/cierreContrato");
const G = require("../../lib/gestiones");
const tandas = require("../../domain/entregaTandas");
const { incidenciaSuperada, reubicadaTrasEntrada, ubicadaTrasEntrada, fichaDeFila } = require("../../lib/incidenciasEntrada");
const { separarSinSerial } = require("../../domain/accesorioSinSerial");
const descarte = require("../../domain/descarteEntrega");
const { esOrdenInterna } = require("../../domain/clienteInterno");
const { filasARevisar } = require("../../domain/ordenSinInventario");
const { admin, db } = require("../../lib/admin");

// Pool de equipos ↔ órdenes de servicio ("migración por contacto", plan
// docs/plans/PLAN_POOL_EQUIPOS_SERIAL.md §3.4):
//   · equipo agregado a una orden viva → la unidad pasa a en_taller (si el
//     serial no existe en el pool se crea con origen migracion_orden). NO
//     aplica a las órdenes que no mueven inventario — inspección y VISITA
//     TÉCNICA, que ocurre en las instalaciones del cliente.
//   · orden pasa a "ENTREGADO AL CLIENTE" → sus unidades en_taller pasan a
//     en_cliente (eso sí es una entrega).
//   · equipo removido de la orden, u orden eliminada → la unidad sale del
//     taller SIN entregarse: vuelve al estado del que salió (bodega, asignada
//     al contrato o con el cliente), nunca a en_cliente por defecto.
// El serial de la orden es texto libre: nunca bloquea, solo registra.
const ENTREGADO = "ENTREGADO AL CLIENTE";
// Terminal propio de las ENTRADA: no se entregan al cliente, se cierran.
const CERRADA_ENTRADA = "CERRADA (ENTRADA)";
// Terminal de la VISITA TÉCNICA (se cierra en sitio, con firma del cliente).
const CERRADA_VISITA = "CERRADA (VISITA)";
// Terminal de la válvula de casos viejos: el cliente nunca vino por sus
// radios. NO es una entrega — las unidades siguen en nuestro estante.
const CERRADA_SIN_RETIRAR = "CERRADA (SIN RETIRAR)";
// Terminal de la orden cuyo CONTRATO se anuló y no va a proceder (2026-09-15).
// Tampoco es una entrega: el radio nunca salió de la casa.
const ANULADA = "ANULADA";
// Terminal de las órdenes del cliente INTERNO (maquillaje, revisión general):
// el radio no se entrega a nadie, vuelve a bodega (2026-11-20).
const CERRADA_A_BODEGA = "CERRADA (A BODEGA)";
// Orden de taller cuyo radio se le reemplazó al cliente (2026-11-26): la cierra
// lib/gestiones.cerrarSalienteEnOrdenOrigen, que ya mandó al saliente a
// revisión ANTES de escribir la orden. Aquí no se mueve nada más.
const CERRADA_REEMPLAZO = "CERRADA (REEMPLAZADO)";
const norm = (s) => String(s || "").trim().toUpperCase();
// Contratos que siguen vivos: solo esos vale la pena marcar para cancelar.
const VIGENTES = new Set(["activo", "aprobado"]);

function equiposDe(data) {
  if (!data || data.eliminado === true) return [];
  return (data.equipos || [])
    .filter((e) => e && !e.eliminado)
    .map((e) => ({
      serial: (e.serial || e.SERIAL || e.numero_de_serie || "").toString().trim(),
      modelo_id: e.modelo_id || null,
      modelo: (e.modelo || e.MODEL || e.modelo_nombre || "").toString().trim(),
    }))
    .filter((e) => e.serial);
}

// Aterriza en bodega los equipos de una ENTRADA que se cierra, y DEJA CONSTANCIA
// de lo que no pudo aterrizar.
//
// El bug que cierra (caso TIL PANAMA, 2026-08): `transicionar` devuelve
// "no-existe" cuando el serial de la fila no tiene ficha en el pool — un dígito
// mal tecleado basta. Antes ese retorno se ignoraba y el `catch` estaba vacío:
// el radio real se quedaba en cuarentena mientras sus 13 compañeros de tanda
// pasaban a bodega, y NADA lo decía. Estuvo nueve días fuera del inventario
// disponible sin que saltara un solo aviso.
//
// Ahora cada unidad que no aterriza queda anotada en la propia orden
// (`cierre_entrada_incidencias`) con el motivo, y la bandera
// `cierre_entrada_con_incidencias` la hace consultable — el correo diario la
// lee de ahí (recordatorioOperativo §G) en vez de barrer todas las órdenes.
//
// Motivos:
//   · sin_ficha  — el serial no existe en el pool. Casi siempre está mal
//                  escrito. Es el caso grave: hay un radio físico sin rastro.
//   · no_movio   — la ficha existe pero no estaba en un estado que el cierre
//                  pueda mover (vendida, de baja, o ya en bodega). Puede ser
//                  benigno; se anota igual para que alguien lo mire.
//
//   · otro_modelo — el serial SÍ está en el pool, pero la fila de la orden dice
//                  otro modelo y nada ata esa ficha a esta ENTRADA (o el serial
//                  está repartido entre varias fichas). Se corrige el modelo
//                  de la fila; `modelo_ficha` dice cuál es.
//
// Lo que NO es incidencia (2026-11-20, correo de Brenda): el radio que ya está
// en bodega, y el que una persona ubicó mientras la ENTRADA estuvo abierta
// (`ubicadaTrasEntrada`: baja, venta, liberación, corrección de bodega). Una
// ENTRADA de julio cerrada en noviembre no manda sobre lo que pasó en medio.
//
// `reintento` la usa la re-evaluación de abajo: al corregir el serial de una
// ENTRADA ya cerrada, esto vuelve a correr y el equipo aterriza tarde pero
// aterriza — que es exactamente lo que hubo que hacer a mano con el radio de TIL.

// ¿La ficha (de otro modelo que la fila) es el radio de ESTA entrada? Sí, si
// está en cuarentena esperando revisión, si cuelga de esta orden, o si el
// sistema la tiene con el mismo cliente que devuelve. Con eso el cierre la
// aterriza sin que nadie tenga que corregir el modelo de la fila.
function vieneDeEstaEntrada(ficha, ordenId, orden) {
  if (!ficha) return false;
  if (ficha.estado === pool.ESTADOS.DEVUELTO) return true;
  if (ficha.orden_actual_id && ficha.orden_actual_id === ordenId) return true;
  const cli = ficha.asignacion && ficha.asignacion.cliente_id;
  return !!(cli && orden && orden.cliente_id && cli === orden.cliente_id);
}

async function aterrizarEntrada(ordenId, after, equipos, { reintento = false } = {}) {
  const refMovE = { tipo: "orden", id: ordenId, label: after.numero_orden || ordenId };
  const incidencias = [];
  let aterrizados = 0;
  // Catálogo para repuntar a la fila -R lo que regresa de un cliente.
  try { await catalogo(); } catch (err) { logger.warn("[onOrdenWritePool] catálogo no disponible", { message: err.message }); }

  // Descartados en la revisión de la ENTRADA (2026-10-08): NO aterrizan en
  // bodega ni se repuntan a refurbished — no sirven. Se quedan en cuarentena
  // (devuelto_revision), cuya salida es manual: bodega los da de baja. Antes
  // caían en bodega "disponibles" y solo la alerta del serial los frenaba.
  const descartados = descarte.serialesDescartadosEnRevision(after);
  const abiertaMs = after.fecha_creacion?.toMillis?.() || 0;

  for (const e of equipos) {
    if (descartados.has(pool.normSerial(e.serial))) {
      try {
        await pool.transicionar(e.serial, e.modelo_id, e.modelo, {
          aEstado: pool.ESTADOS.DEVUELTO,
          soloDesde: [pool.ESTADOS.EN_TALLER, pool.ESTADOS.EN_CLIENTE, pool.ESTADOS.ASIGNADO],
          tipo: "descarte_revision",
          refMov: refMovE,
          notas: "Descartado en la revisión de entrada: queda en cuarentena hasta su baja",
          extra: { orden_actual_id: null },
        });
      } catch (err) {
        logger.warn("[onOrdenWritePool] no se pudo dejar en cuarentena un descartado de la ENTRADA",
          { ordenId, serial: e.serial, error: err.message });
      }
      continue;
    }
    // La ficha de esta fila. Se busca por serial y modelo y, si el modelo de la
    // fila no coincide con ninguna, vale la ÚNICA ficha de ese serial: el
    // modelo de la fila es una referencia, el radio es el serial (2026-11-20,
    // MUNICIPIO: fila "PNC460S-R", ficha PNC460-R → "no existe en inventario").
    let fila = { ficha: null, otroModelo: false, otras: [] };
    try {
      fila = await fichaDeFila(e);
    } catch (err) {
      logger.warn("[onOrdenWritePool] no se pudo buscar la ficha de la fila", { ordenId, serial: e.serial, error: err.message });
    }
    // Radio que alguien ya ubicó después de abrir esta ENTRADA (otro contrato,
    // otro cliente, el taller de otra orden): el cierre no lo saca de ahí.
    // Caso TROPICAL/GAMBOA, ver lib/incidenciasEntrada.js. No es incidencia:
    // el radio está donde tiene que estar.
    try {
      const { ref, data } = fila.ficha || {};
      if (data && data.estado !== pool.ESTADOS.DEVUELTO) {
        const movs = await ref.collection("movimientos").get();
        if (reubicadaTrasEntrada(movs.docs.map((d) => d.data()), { ordenId, desdeMs: abiertaMs })) {
          logger.info("[onOrdenWritePool] cierre de ENTRADA no mueve un radio ya reubicado",
            { ordenId, serial: e.serial, estado: data.estado, contrato: data.asignacion?.contrato_id || null });
          continue;
        }
      }
    } catch (err) {
      logger.warn("[onOrdenWritePool] no se pudo revisar el kardex antes del cierre", { ordenId, serial: e.serial, error: err.message });
    }
    // Descartado en OTRA orden (QC de una reparación) y sin liberar desde
    // entonces: no aterriza disponible. Se queda —o entra— en cuarentena.
    // Caso SEGURIDAD PERMANENTE 25220A0507 (Solangel 2026-11-26).
    try {
      const reg = await db.collection("equipos_descartados").doc(pool.normSerial(e.serial)).get();
      if (reg.exists) {
        const { ref, data } = fila.ficha || {};
        const kardex = ref ? (await ref.collection("movimientos").get()).docs.map((d) => d.data()) : [];
        const vig = descarte.descarteVigente(reg.data(), kardex);
        // Sin ficha sigue el camino normal: la incidencia sin_ficha avisa.
        if (vig && data) {
          if (data.estado !== pool.ESTADOS.DEVUELTO) {
            await pool.transicionarPorId(ref.id, {
              aEstado: pool.ESTADOS.DEVUELTO,
              soloDesde: [pool.ESTADOS.EN_TALLER, pool.ESTADOS.EN_CLIENTE, pool.ESTADOS.ASIGNADO],
              tipo: "descarte_revision",
              refMov: refMovE,
              notas: (`Descartado antes en la orden ${vig.orden_id || "¿?"}`
                + (vig.motivo ? ` (${vig.motivo})` : "")
                + ": queda en cuarentena hasta su baja").slice(0, 300),
              extra: { orden_actual_id: null },
            });
          }
          logger.info("[onOrdenWritePool] cierre de ENTRADA no aterriza un radio descartado",
            { ordenId, serial: e.serial, descartadoEn: vig.orden_id });
          continue;
        }
      }
    } catch (err) {
      logger.warn("[onOrdenWritePool] no se pudo consultar el registro de descartados", { ordenId, serial: e.serial, error: err.message });
    }
    let r = null;
    try {
      const mover = {
        aEstado: pool.ESTADOS.EN_BODEGA,
        // VENDIDO y BAJA quedan fuera a propósito: son hechos de
        // propiedad, no de ubicación, y no los revierte una entrada.
        soloDesde: [pool.ESTADOS.DEVUELTO, pool.ESTADOS.EN_TALLER,
                    pool.ESTADOS.EN_CLIENTE, pool.ESTADOS.ASIGNADO],
        tipo: "cierre_entrada",
        refMov: refMovE,
        notas: reintento
          ? "Entrada ya cerrada: el equipo aterriza en bodega al corregirse su serial"
          : "Entrada cerrada: el equipo queda disponible en bodega",
        // verificado:true — la ENTRADA ES la orden de inspección del
        // equipo devuelto: el taller lo tuvo en la mano y lo revisó, así
        // que eso YA es la confirmación humana. Otras vueltas a bodega
        // (p.ej. quitar un serial de un contrato, onSerialWrite) sí
        // dejan verificado:false porque nadie miró la unidad.
        extra: { orden_actual_id: null, asignacion: null, verificado: true },
      };
      if (!fila.otroModelo) {
        r = await pool.transicionar(e.serial, e.modelo_id, e.modelo, mover);
      } else if (vieneDeEstaEntrada(fila.ficha.data, ordenId, after)) {
        // Mismo serial, otro modelo en la fila, y la ficha dice que el radio
        // viene de aquí: es el mismo radio. Aterriza y el kardex lo cuenta.
        r = await pool.transicionarPorId(fila.ficha.ref.id, {
          ...mover,
          notas: `${mover.notas} (la fila de la orden dice "${e.modelo || "sin modelo"}"; la ficha es ${fila.ficha.data.modelo_label || "sin modelo"})`,
        });
      } else {
        // La ficha existe pero nada la ata a esta ENTRADA (está con otro
        // cliente, en otro taller…): no se toca; alguien tiene que mirarla.
        r = "otro-modelo";
      }
    } catch (err) {
      r = "error";
      logger.warn("[onOrdenWritePool] transicionar falló al cerrar ENTRADA",
        { ordenId, serial: e.serial, error: err.message });
    }
    if (r === "transicion") {
      aterrizados++;
      // "Una familia, dos filas" (2026-09-07, decisión de Alberto): un radio
      // que vuelve de un cliente y pasa la inspección de la ENTRADA es
      // refurbished — se repunta a la fila -R de su familia. Los descartados
      // no llegan aquí: se apartan arriba, a cuarentena.
      try {
        await pool.marcarRefurbished(e.serial, e.modelo_id, e.modelo, {
          refMov: refMovE, notas: "Regresó de un cliente y pasó la revisión de entrada",
        });
      } catch (err) {
        logger.warn("[onOrdenWritePool] no se pudo marcar refurbished", { ordenId, serial: e.serial, error: err.message });
      }
      continue;
    }
    // "sin-cambio" con la ficha YA en bodega es el caso idempotente (el trigger
    // corrió dos veces): no es incidencia. Se distingue releyendo la ficha.
    let estadoActual = null;
    let ahora = fila;
    try {
      ahora = await fichaDeFila(e);
      estadoActual = ahora.ficha ? ahora.ficha.data.estado : null;
    } catch { /* si no se puede releer, se anota igual */ }
    if (estadoActual === pool.ESTADOS.EN_BODEGA) continue;
    // Lo que una persona ya ubicó mientras la ENTRADA estuvo abierta (bodega lo
    // dio de baja, lo vendió, lo dejó en otro estado con el radio en la mano)
    // tampoco es incidencia: no hay nada que recepción pueda ni deba corregir.
    // Caso 24708A1206 (PANAMA JET): de baja el 5-oct, ENTRADA cerrada el 17-nov.
    if (ahora.ficha) {
      try {
        const movs = await ahora.ficha.ref.collection("movimientos").get();
        if (ubicadaTrasEntrada(movs.docs.map((d) => d.data()), { ordenId, desdeMs: abiertaMs })) {
          logger.info("[onOrdenWritePool] cierre de ENTRADA: el radio ya lo ubicó alguien, no se avisa",
            { ordenId, serial: e.serial, estado: estadoActual });
          continue;
        }
      } catch (err) {
        logger.warn("[onOrdenWritePool] no se pudo revisar el kardex tras el cierre", { ordenId, serial: e.serial, error: err.message });
      }
    }
    // Motivo, dicho como es: `sin_ficha` SOLO cuando el serial no está en el
    // pool. Si está pero con otro modelo, el aviso lo dice y nombra el modelo
    // de la ficha — "no existe" mandaba a buscar un dígito mal tecleado que no
    // había.
    const otras = ahora.ficha ? [ahora.ficha] : (ahora.otras || []);
    const conOtroModelo = ahora.otroModelo || (!ahora.ficha && otras.length > 0);
    incidencias.push({
      serial: e.serial,
      modelo: e.modelo || "",
      motivo: conOtroModelo ? "otro_modelo" : (ahora.ficha ? "no_movio" : "sin_ficha"),
      estado: estadoActual,
      ...(conOtroModelo
        ? { modelo_ficha: otras.map((f) => f.data.modelo_label || "sin modelo").join(" / ") }
        : {}),
    });
  }
  return { incidencias, aterrizados };
}

// Dos listas de incidencias son "la misma" si anotan los mismos hechos, sin
// importar el orden. El timestamp queda fuera a propósito: es lo único que
// cambiaría en una reescritura idéntica.
const claveInc = (i) => [pool.normSerial(i.serial), i.motivo || "", i.estado || "", i.modelo || ""].join("|");
const mismasIncidencias = (a, b) =>
  a.length === b.length && a.map(claveInc).sort().join("\n") === b.map(claveInc).sort().join("\n");

// Escribe (o limpia) el rastro de incidencias del cierre en la propia orden.
// Se limpia solo: cuando ya no queda ninguna, la bandera desaparece y la orden
// deja de salir en el correo — sin que nadie tenga que "marcar como resuelto".
async function anotarIncidencias(ordenId, after, incidencias) {
  const teniaAntes = !!after.cierre_entrada_con_incidencias;
  // Candado anti-bucle (2026-09-02): este trigger escucha la misma colección
  // que escribe. Si la lista no cambió, reescribirla solo refresca el
  // serverTimestamp, y ese "cambio" re-dispara el trigger, que reintenta,
  // vuelve a fallar igual y reescribe — para siempre. Así giró la orden
  // 2026082605 a ~14 vueltas/segundo del 27-ago al 1-sep (19.5M invocaciones,
  // $60+ de factura). Sin cambio real, no hay escritura.
  if (incidencias.length && teniaAntes
      && mismasIncidencias(incidencias, Array.isArray(after.cierre_entrada_incidencias) ? after.cierre_entrada_incidencias : [])) {
    return;
  }
  if (!incidencias.length) {
    if (!teniaAntes) return;
    await db.collection("ordenes_de_servicio").doc(ordenId).set({
      cierre_entrada_con_incidencias: admin.firestore.FieldValue.delete(),
      cierre_entrada_incidencias: admin.firestore.FieldValue.delete(),
    }, { merge: true });
    logger.info("[onOrdenWritePool] incidencias de cierre resueltas", { ordenId });
    return;
  }
  await db.collection("ordenes_de_servicio").doc(ordenId).set({
    cierre_entrada_con_incidencias: true,
    cierre_entrada_incidencias: incidencias,
    cierre_entrada_incidencias_at: admin.firestore.FieldValue.serverTimestamp(),
  }, { merge: true });
  // error y no warn: un radio que se cierra sin aterrizar es inventario que
  // desaparece en silencio, no un detalle de log.
  logger.error("[onOrdenWritePool] ENTRADA cerrada con equipos que NO aterrizaron", {
    ordenId, total: incidencias.length,
    sinFicha: incidencias.filter((i) => i.motivo === "sin_ficha").map((i) => i.serial),
  });
}

module.exports = onDocumentWritten(
  { document: "ordenes_de_servicio/{ordenId}", region: "us-central1" },
  async (event) => {
    const ordenId = event.params.ordenId;
    const before = event.data.before?.exists ? event.data.before.data() : null;
    const after  = event.data.after?.exists  ? event.data.after.data()  : null;
    if (!after && !before) return null;

    try {
      let antes   = equiposDe(before);
      let despues = after ? equiposDe(after) : [];
      // Accesorios sin serial (catálogo `sin_serial`): no son unidades del
      // pool. Se apartan aquí para que ningún bloque de abajo los busque, los
      // cree ni los reporte. Sin catálogo se sigue como antes.
      let ignorados = new Set();
      if (antes.length || despues.length) {
        try {
          const { porId } = await catalogo();
          const a = separarSinSerial(antes, porId);
          const d = separarSinSerial(despues, porId);
          antes = a.conSerial;
          despues = d.conSerial;
          ignorados = new Set(d.sinSerial.map((e) => pool.normSerial(e.serial)));
        } catch (err) {
          logger.warn("[onOrdenWritePool] catálogo no disponible para apartar accesorios", { ordenId, message: err.message });
        }
      }
      const keysDespues = new Set(despues.map((e) => pool.normSerial(e.serial)));
      const keysAntes   = new Set(antes.map((e) => pool.normSerial(e.serial)));

      // ── Cierre de una ENTRADA ────────────────────────────────────────────
      // La ENTRADA es el regreso físico del equipo. Mientras está abierta las
      // unidades siguen en cuarentena (devuelto_revision) porque el taller las
      // está revisando; al CERRARLA esa revisión terminó, así que aterrizan en
      // bodega y sueltan la asignación — misma convención que cualquier otra
      // entrada a bodega del sistema (onSerialWrite, onOrdenDevolucionWrite).
      // Va ANTES del bloque de inspección para que aplique también a las
      // ENTRADAs nacidas de una DEVOLUCIÓN, que si no se quedaban en cuarentena
      // para siempre.
      // `correccion_terminal` marca el backfill de estados históricos
      // (scripts/fix-entradas-mal-cerradas.js): esas ENTRADAs son de 2025 y se
      // cerraron mal como "ENTREGADO AL CLIENTE" porque CERRADA (ENTRADA) aún
      // no existía. Corregir el terminal NO debe mover inventario: dónde está
      // hoy ese equipo no se deduce de una orden de hace un año.
      const cerroEntrada = after
        && after.correccion_terminal !== true
        && norm(after.tipo_de_servicio) === "ENTRADA"
        && norm(after.estado_reparacion) === CERRADA_ENTRADA
        && norm(before?.estado_reparacion) !== CERRADA_ENTRADA;

      // ── ENTRADA ya cerrada que se corrige ────────────────────────────────
      // La otra mitad del arreglo. Si una ENTRADA cerró dejando equipos sin
      // aterrizar (serial mal tecleado), corregir ese serial tenía que
      // rescatarse a mano: el bloque de arriba solo corre en el INSTANTE del
      // cierre y ya nunca vuelve a mirar. Con el radio de TIL hubo que
      // renombrar la ficha y aplicar la transición perdida con un script.
      //
      // Ahora, mientras la orden tenga incidencias anotadas, cualquier
      // escritura la vuelve a evaluar: en cuanto el serial corregido resuelve
      // a una ficha real, el equipo aterriza en bodega y la anotación se
      // limpia sola. Solo entra si YA hay incidencias, así que no cuesta nada
      // en las órdenes sanas.
      if (after && after.cierre_entrada_con_incidencias === true
          && norm(after.tipo_de_servicio) === "ENTRADA"
          && norm(after.estado_reparacion) === CERRADA_ENTRADA
          && after.eliminado !== true
          && !cerroEntrada) {
        const seriales = new Set((after.cierre_entrada_incidencias || []).map((i) => pool.normSerial(i.serial)));
        // Solo se reintentan las filas problemáticas y las que las sustituyeron
        // (un serial corregido es una fila NUEVA a ojos del serial viejo), no
        // toda la orden: las demás ya están donde tienen que estar.
        const candidatos = despues.filter((e) => {
          const k = pool.normSerial(e.serial);
          return seriales.has(k) || !keysAntes.has(k);
        });
        // Incidencia de una fila que resultó ser accesorio sin serial (el
        // modelo se marcó después del cierre): no hay nada que aterrizar.
        const accesorios = [...seriales].filter((k) => ignorados.has(k));
        // Un radio que alguien ya ubicó después del cierre NO se reintenta:
        // aterrizarlo ahora lo sacaría del cliente que lo tiene (23905A0441,
        // entregado a SEPROSA). Su incidencia sale de la lista y ya.
        const superados = new Set();
        for (const e of candidatos) {
          const k = pool.normSerial(e.serial);
          if (!seriales.has(k)) continue;
          try {
            if (await incidenciaSuperada(e.serial, { ordenId, desde: after.fecha_cierre_entrada, abierta: after.fecha_creacion })) superados.add(k);
          } catch (err) {
            logger.warn("[onOrdenWritePool] no se pudo revisar el kardex de la incidencia", { ordenId, serial: e.serial, error: err.message });
          }
        }
        const aReintentar = candidatos.filter((e) => !superados.has(pool.normSerial(e.serial)));
        if (candidatos.length || accesorios.length) {
          const { incidencias, aterrizados } = aReintentar.length
            ? await aterrizarEntrada(ordenId, after, aReintentar, { reintento: true })
            : { incidencias: [], aterrizados: 0 };
          // Lo que ya no falla sale de la lista; lo que sigue fallando se queda.
          const resueltos = new Set([...candidatos.map((e) => pool.normSerial(e.serial)), ...accesorios]);
          const restantes = (after.cierre_entrada_incidencias || [])
            .filter((i) => !resueltos.has(pool.normSerial(i.serial)))
            .concat(incidencias);
          await anotarIncidencias(ordenId, after, restantes);
          if (aterrizados) {
            logger.info("[onOrdenWritePool] equipos rescatados de una ENTRADA ya cerrada",
              { ordenId, aterrizados, quedan: restantes.length });
          }
        }
        return null;
      }

      if (cerroEntrada) {
        const { incidencias, aterrizados } = await aterrizarEntrada(ordenId, after, despues);
        await anotarIncidencias(ordenId, after, incidencias);
        logger.info("[onOrdenWritePool] cierre de ENTRADA", {
          ordenId, unidades: despues.length, aterrizados, incidencias: incidencias.length });

        // El equipo volvió, pero el contrato sigue vivo: se marca para que
        // ventas lo cancele. NO se cancela solo — una ENTRADA también puede ser
        // una reparación o un reemplazo, y cancelar factura de por medio es
        // decisión humana (decidido con el usuario 2026-07-28).
        //
        // Solo si lo que volvió es equipo PROPIO del contrato. La ENTRADA de un
        // REEMPLAZO va ligada al REEMP (él disparó la devolución) pero trae los
        // radios sustituidos, que nunca fueron suyos: marcarlo pedía cancelar
        // un reemplazo cumplido (REEMP20260901-01, 2026-09-07). La regla vive
        // en domain/cancelacionEntrada.js; en la duda, marca.
        const c = after.contrato || {};
        if (c.aplica && c.contrato_doc_id) {
          try {
            const ref = db.collection("contratos").doc(c.contrato_doc_id);
            const snap = await ref.get();
            const estado = String(snap.exists ? (snap.data().estado || "") : "").toLowerCase();
            if (snap.exists && VIGENTES.has(estado)) {
              let propios = null;
              try {
                const ss = await ref.collection("seriales").get();
                propios = ss.docs.map((d) => d.data()?.serial).filter((s) => typeof s === "string");
              } catch (e) {
                logger.warn("[onOrdenWritePool] No se pudieron leer los seriales del contrato",
                  { ordenId, contrato: c.contrato_id || c.contrato_doc_id, err: String(e) });
              }
              // Los salientes de un reemplazo POR GESTIÓN son equipo propio del
              // contrato y aun así su regreso no lo termina: el cliente se
              // quedó con el entrante (ALQ20260902-01 / SilverKing,
              // 2026-09-17). `null` = no se pudieron leer: en la duda, marca.
              const sustituidos = await G.salientesDeReemplazo(c.contrato_doc_id);
              const decision = decidirMarcaCancelacion({
                devueltos: despues, propios, sustituidos: sustituidos || [],
              });
              // Antes de pedirle nada a nadie: un TEMPORAL o un DEMO sin una
              // sola unidad ya en campo terminó — se cierra solo (2026-09-14,
              // FANLYC/TEMP20260902-01). Ese era el "flujo propio" que
              // lib/vigencia.js daba por hecho y nunca existió. La regla vive
              // en domain/cierreContrato.js.
              let cerrado = false;
              if (decision.marcar) {
                const contrato = snap.data();
                let enCampo = null;
                try {
                  const agg = await db.collection("equipos_pool")
                    .where("asignacion.contrato_doc_id", "==", c.contrato_doc_id)
                    .where("estado", "in", ["en_cliente", "asignado_contrato"])
                    .count().get();
                  enCampo = agg.data().count;
                } catch (e) {
                  logger.warn("[onOrdenWritePool] No se pudo contar el equipo en campo del contrato",
                    { ordenId, contrato: c.contrato_id || c.contrato_doc_id, err: String(e) });
                }
                const fin = decidirCierreTrasEntrada({ contrato, unidadesEnCampo: enCampo });
                if (fin.cerrar) {
                  await ref.update(buildCierre(contrato, {
                    motivo: `Equipo devuelto completo en la ENTRADA ${after.numero_orden || ordenId}: el ${
                      contrato.tipo_contrato || "contrato temporal"} terminó`,
                    FieldValue: admin.firestore.FieldValue,
                  }));
                  cerrado = true;
                  logger.info("[onOrdenWritePool] Contrato temporal CERRADO tras la ENTRADA",
                    { ordenId, contrato: c.contrato_id || c.contrato_doc_id, unidades: despues.length });
                }
              }
              if (decision.marcar && !cerrado) {
                await ref.set({
                  cancelacion_pendiente: {
                    motivo: "entrada",
                    orden_entrada_id: ordenId,
                    orden_numero: after.numero_orden || ordenId,
                    cliente_nombre: after.cliente_nombre || "",
                    seriales: despues.map((e) => e.serial),
                    at: admin.firestore.FieldValue.serverTimestamp(),
                  },
                }, { merge: true });
                logger.info("[onOrdenWritePool] Contrato marcado para cancelar tras ENTRADA",
                  { ordenId, contrato: c.contrato_id || c.contrato_doc_id, unidades: despues.length, motivo: decision.motivo });
              } else {
                logger.info("[onOrdenWritePool] ENTRADA que no cancela el contrato (equipo ajeno o saliente de reemplazo)",
                  { ordenId, contrato: c.contrato_id || c.contrato_doc_id, unidades: despues.length,
                    motivo: decision.motivo, propios: (propios || []).length });
              }
            }
          } catch (err) {
            logger.warn("[onOrdenWritePool] No se pudo marcar el contrato", { ordenId, err: String(err) });
          }
        }
        return null;
      }

      // Órdenes que NO mueven inventario — solo enlazan/limpian orden_actual_id:
      //
      //   · INSPECCIÓN de entrada (creadas al cerrar una enmienda o anular un
      //     contrato — lib/ordenEntrada.js): sus equipos están en cuarentena
      //     (devuelto_revision) y DEBEN seguir ahí durante la inspección.
      //   · VISITA TÉCNICA: el técnico va a las instalaciones del cliente, el
      //     radio nunca sale de ahí (decisión del usuario 2026-07-28). Antes
      //     caía en el flujo normal y agregar equipos lo mandaba a en_taller;
      //     como el terminal de una visita es CERRADA (VISITA) y el retorno
      //     solo miraba ENTREGADO AL CLIENTE, la unidad se quedaba "en taller"
      //     para siempre. Las 8 de la orden 2026072701 eran justo eso.
      const esInspeccion = !!(after?.entrada_inspeccion || before?.entrada_inspeccion);
      const esVisita = /VISITA/.test(norm(after?.tipo_de_servicio || before?.tipo_de_servicio));
      if (esInspeccion || esVisita) {
        // Cada tipo cierra con su propio terminal; sin contemplarlos todos, el
        // link a la orden quedaba colgando en el pool para siempre.
        const cerrada = !after || after.eliminado === true
          || norm(after.estado_reparacion) === ENTREGADO
          || norm(after.estado_reparacion) === CERRADA_ENTRADA
          || norm(after.estado_reparacion) === CERRADA_VISITA;
        // Solo se va al pool por lo que pudo cambiar el enlace: la orden cambió
        // de momento, o trae un serial que antes no estaba. Guardar el trabajo
        // de un radio no cuenta (domain/ordenSinInventario.js, 2026-11-24: una
        // visita de 146 radios hacía 146 consultas por cada guardado).
        const eraDeEstas = !!before && (!!before.entrada_inspeccion || /VISITA/.test(norm(before.tipo_de_servicio)));
        const mismoMomento = !!after && eraDeEstas
          && (before.eliminado === true) === (after.eliminado === true)
          && norm(before.estado_reparacion) === norm(after.estado_reparacion);
        const equiposRef = filasARevisar({ antes, despues, mismoMomento, cerrada, clave: pool.normSerial });
        for (const e of equiposRef) {
          try {
            const { ref, data } = await pool.resolver(e.serial, e.modelo_id, e.modelo);
            if (!data) continue;
            if (cerrada) {
              if (data.orden_actual_id === ordenId) {
                await ref.set({ orden_actual_id: null }, { merge: true });
              }
            } else if (data.orden_actual_id !== ordenId) {
              await ref.set({ orden_actual_id: ordenId }, { merge: true });
            }
          } catch { /* best-effort por unidad */ }
        }
        return null;
      }

      const entregadaAhora = after && norm(after.estado_reparacion) === ENTREGADO
        && norm(before?.estado_reparacion) !== ENTREGADO;
      const yaEntregada = after && norm(after.estado_reparacion) === ENTREGADO;
      const eliminada = !after || after.eliminado === true;

      const refMov = { tipo: "orden", id: ordenId, label: after?.numero_orden || before?.numero_orden || ordenId };
      // Custodia del cliente de la orden — se estampa solo si la unidad no
      // tiene ya una asignación (nunca pisa la de un contrato).
      const fuente = after || before || {};
      const custodiaCliente = (fuente.cliente_nombre || fuente.cliente_id) ? {
        contrato_doc_id: null, contrato_id: "",
        cliente_id: fuente.cliente_id || "", cliente_nombre: fuente.cliente_nombre || "",
      } : null;

      // ── Tandas de entrega parcial (2026-09-09) ───────────────────────────
      // Una REPARACIÓN puede entregarse por partes: el cliente se lleva los
      // radios listos y el resto se queda en el taller. La orden NO cambia de
      // estado (sigue COMPLETADO — ver public/js/domain/entregaTandas.js), así
      // que sin esta rama las unidades que ya salieron seguirían "en taller"
      // hasta el cierre: semanas de inventario diciendo que tenemos radios que
      // están donde el cliente.
      //
      // ── Cierre por NO RETIRO (2026-09-09) ────────────────────────────────
      // El cliente nunca vino a buscar sus radios y la orden se archiva con
      // ellos todavía en nuestro estante. Es lo contrario de una entrega, y
      // por eso tiene terminal propio: si se hubiera cerrado como ENTREGADO,
      // la rama de arriba habría mandado a `en_cliente` radios que están aquí
      // — inventario mintiendo, en silencio, sobre equipo ajeno.
      //
      // Van a `no_retirado`: ubicación real (nuestra repisa), propiedad del
      // cliente. Ni en_taller (invisible sin orden viva) ni en_bodega (diría
      // que es nuestro y alquilable). Salen por las puertas explícitas de
      // Equipos por serial.
      //
      // Solo se mueven las que SIGUEN en el taller: lo que ya salió en una
      // tanda está en_cliente y `soloDesde` lo rebota — así una orden con
      // entrega parcial cierra bien sin devolverle radios al estante.
      // ── Orden ANULADA porque su contrato se anuló (2026-09-15) ──────────
      // Distinto del no retiro: aquí el radio NUNCA salió — no hay cliente que
      // lo tenga ni papel bajo el cual entregarlo. Vuelve a `en_bodega`, que es
      // donde de verdad está y de donde se puede volver a asignar; dejarlo en
      // `en_taller` lo condenaba a colgar de una orden muerta (los 13 radios de
      // CONCORD, sept-2026). `no_retirado` mentiría al revés: diría que es del
      // cliente y que espera que venga a buscarlo.
      //
      // `soloDesde` cubre las dos situaciones reales y rebota lo demás: lo que
      // ya salió en una tanda está en_cliente y NO se le quita al cliente por
      // anular el papel. `condicion` exige que la ficha siga apuntando a ESTA
      // orden, para no tocar un radio que ya lo reasignaron a otra.
      const anulada = after
        && norm(after.estado_reparacion) === ANULADA
        && norm(before?.estado_reparacion) !== ANULADA;
      if (anulada) {
        for (const e of despues) {
          try {
            await pool.transicionar(e.serial, e.modelo_id, e.modelo, {
              aEstado: pool.ESTADOS.EN_BODEGA,
              soloDesde: [pool.ESTADOS.EN_TALLER, pool.ESTADOS.ASIGNADO],
              condicion: (d) => d.orden_actual_id === ordenId,
              tipo: "liberacion",
              refMov,
              notas: String(after.anulada_motivo
                || `Orden anulada — el contrato ${after.anulada_por_contrato || ""} no procede`).slice(0, 300),
              extra: { orden_actual_id: null, asignacion: null },
            });
          } catch (err) {
            logger.warn("[onOrdenWritePool] No se pudo devolver la unidad a bodega tras anular la orden", {
              ordenId, serial: e.serial, message: err.message,
            });
          }
        }
        return null;
      }

      const cerroSinRetirar = after
        && norm(after.estado_reparacion) === CERRADA_SIN_RETIRAR
        && norm(before?.estado_reparacion) !== CERRADA_SIN_RETIRAR;
      if (cerroSinRetirar) {
        // El descartado que se queda en Cecomunica no es "del cliente en
        // nuestra repisa": va a cuarentena, igual que al entregar.
        const quedan = descarte.serialesQueSeQuedan(after);
        for (const e of despues) {
          if (quedan.has(pool.normSerial(e.serial))) {
            try {
              await pool.transicionar(e.serial, e.modelo_id, e.modelo, {
                aEstado: pool.ESTADOS.DEVUELTO,
                soloDesde: [pool.ESTADOS.EN_TALLER],
                condicion: (d) => d.orden_actual_id === ordenId,
                tipo: "descarte_qc",
                refMov,
                notas: "Descartado en control de calidad — se queda en Cecomunica",
                extra: { orden_actual_id: null },
              });
            } catch (err) {
              logger.warn("[onOrdenWritePool] No se pudo dejar en cuarentena un descartado", {
                ordenId, serial: e.serial, message: err.message,
              });
            }
            continue;
          }
          try {
            const r = await pool.transicionar(e.serial, e.modelo_id, e.modelo, {
              aEstado: pool.ESTADOS.NO_RETIRADO,
              soloDesde: [pool.ESTADOS.EN_TALLER],
              condicion: (d) => d.orden_actual_id === ordenId,
              tipo: "salida_taller",
              refMov,
              notas: String(after.sin_retirar?.motivo || "El cliente no retiró el equipo"),
              extra: {
                orden_actual_id: null,
                // Custodia: el radio es del cliente y está con nosotros. Sin
                // esto la ficha no diría de quién es lo que tenemos guardado.
                ...(custodiaCliente ? { asignacionSiFalta: custodiaCliente } : {}),
              },
            });
            if (r === "no-existe") {
              logger.error("[onOrdenWritePool] Cierre sin retirar con serial sin ficha", {
                ordenId, serial: e.serial,
              });
            }
          } catch (err) {
            logger.warn("[onOrdenWritePool] No se pudo dejar la unidad en no_retirado", {
              ordenId, serial: e.serial, message: err.message,
            });
          }
        }
        return null;
      }

      // Qué unidades entrega ESTA escritura lo decide domain/entregaTandas.js
      // (probado en test/entregaParcialTandas.test.js sin Firestore).
      //
      // La entrega FINAL no pasa por aquí: esa es la transición a ENTREGADO de
      // siempre, y su rama encuentra las unidades de tandas previas ya en
      // en_cliente con orden_actual_id nulo, así que no las mueve dos veces.
      for (const t of tandas.tandasNuevas(before, after)) {
        for (const u of t.equipos) {
          // El modelo sale de la fila viva de la orden: la tanda solo guarda
          // el serial y una etiqueta, y `resolver` necesita el modelo para
          // desempatar seriales repetidos entre modelos distintos.
          const fila = despues.find((x) => pool.normSerial(x.serial) === pool.normSerial(u.serial))
            || { serial: u.serial, modelo_id: null, modelo: "" };
          try {
            const r = await pool.transicionar(fila.serial, fila.modelo_id, fila.modelo, {
              aEstado: pool.ESTADOS.EN_CLIENTE,
              soloDesde: [pool.ESTADOS.EN_TALLER],
              condicion: (d) => d.orden_actual_id === ordenId,
              tipo: "salida_taller",
              refMov,
              notas: `Entrega parcial ${t.numero}`,
              extra: {
                orden_actual_id: null,
                ...(custodiaCliente ? { asignacionSiFalta: custodiaCliente } : {}),
              },
            });
            if (r === "no-existe") {
              // Mismo criterio que el cierre de ENTRADA: un serial sin ficha es
              // un radio físico sin rastro, no un detalle de log.
              logger.error("[onOrdenWritePool] Entrega parcial con serial sin ficha", {
                ordenId, tanda: t.numero, serial: fila.serial,
              });
            }
          } catch (err) {
            logger.warn("[onOrdenWritePool] No se pudo mover una unidad de la tanda", {
              ordenId, tanda: t.numero, serial: fila.serial, message: err.message,
            });
          }
        }
      }

      // Venta ↔ orden de PROGRAMACIÓN (fix 2026-07-27): el feed del home
      // sugiere "crear orden" mientras venta.orden_programacion_id esté vacío,
      // pero ese enlace solo lo estampaba el CTA venta→orden. Una orden creada
      // a mano (o ANTES de registrar la venta) dejaba la sugerencia viva para
      // siempre. Aquí se amarra por contacto: unidad VENDIDA del MISMO cliente
      // en una PROGRAMACIÓN viva → se estampa el enlace.
      const esProgramacion = String(after?.tipo_de_servicio || "")
        .toUpperCase().includes("PROGRAMA");
      const amarrarVenta = async (e) => {
        if (!esProgramacion) return;
        try {
          const { ref, data } = await pool.resolver(e.serial, e.modelo_id, e.modelo);
          if (!data || data.estado !== pool.ESTADOS.VENDIDO) return;
          if (!data.venta || data.venta.orden_programacion_id) return;
          const cv = data.venta.cliente_id || "";
          if (cv && after.cliente_id && cv !== after.cliente_id) return; // venta de otro cliente
          await ref.set({ venta: { orden_programacion_id: ordenId } }, { merge: true });
          logger.info("[onOrdenWritePool] Venta amarrada a orden de programación", { ordenId, serial: e.serial });
        } catch { /* best-effort por unidad */ }
      };

      // Una unidad VENDIDA conserva su estado (la venta es un hecho de
      // propiedad, no de ubicación) — al cerrar la orden solo se limpia el
      // enlace orden_actual_id, que transicionar() no toca por soloDesde.
      const soltarVendido = async (e) => {
        try {
          const { ref, data } = await pool.resolver(e.serial, e.modelo_id, e.modelo);
          if (data && data.estado === pool.ESTADOS.VENDIDO && data.orden_actual_id === ordenId) {
            await ref.set({ orden_actual_id: null }, { merge: true });
          }
        } catch { /* best-effort por unidad */ }
      };

      // Salida del taller SIN entrega (se quitó el equipo de la orden, o la
      // orden se eliminó): el radio nunca llegó al cliente, así que no puede
      // quedar en_cliente — eso lo saca del inventario disponible en silencio.
      // Vuelve a de donde salió: el kardex guarda el estado previo en el
      // movimiento ingreso_taller de esta misma orden.
      const devolverAlOrigen = async (e, notas) => {
        let destino = null;
        try {
          const r = await pool.resolver(e.serial, e.modelo_id, e.modelo);
          if (r.data) {
            const previo = await pool.estadoPrevioAOrden(r.ref, ordenId);
            destino = pool.destinoAlSalirDeOrden(r.data, previo);
          }
        } catch { /* best-effort por unidad: se cae al destino por defecto */ }
        const aEstado = destino || pool.ESTADOS.EN_CLIENTE;
        await pool.transicionar(e.serial, e.modelo_id, e.modelo, {
          aEstado,
          soloDesde: [pool.ESTADOS.EN_TALLER],
          condicion: (d) => d.orden_actual_id === ordenId,
          tipo: "salida_taller",
          refMov,
          notas,
          extra: {
            orden_actual_id: null,
            // Nadie miró la unidad al volver al estante: entra a la cola de
            // "verificar" (misma convención que onSerialWrite).
            ...(aEstado === pool.ESTADOS.EN_BODEGA ? { verificado: false } : {}),
            ...(aEstado === pool.ESTADOS.EN_CLIENTE && custodiaCliente
              ? { asignacionSiFalta: custodiaCliente } : {}),
          },
        });
        await soltarVendido(e);
      };

      // ── Orden interna DEVUELTA A BODEGA (2026-11-20, correo de Solangel) ──
      // Las órdenes de C COMUNICA (maquillaje, revisión general) no se
      // entregan: los radios vuelven al estante y de ahí salen a un cliente o
      // a una visita. Sin este cierre la orden se quedaba en "Completado" y
      // bodega liberaba cada radio a mano (más de 40 en noviembre). Solo se
      // mueve lo que SIGUE en esta orden: lo que ya salió por otro lado (se
      // vendió, se entregó, lo lleva un técnico) no se toca.
      //   · con contrato de un cliente → vuelve a "asignado" a ese contrato:
      //     pasó por maquillaje, no dejó de estar reservado.
      //   · lo demás → en_bodega, SIN custodia (la de C COMUNICA era el
      //     arrastre que después decía "figura con otro cliente").
      //   · descartado en el QC → cuarentena, igual que en los otros cierres.
      const yaABodega = after && norm(after.estado_reparacion) === CERRADA_A_BODEGA;
      if (yaABodega && norm(before?.estado_reparacion) !== CERRADA_A_BODEGA) {
        const quedan = descarte.serialesQueSeQuedan(after);
        const motivo = String(after.devuelta_bodega?.motivo || "").trim();
        for (const e of despues) {
          try {
            if (quedan.has(pool.normSerial(e.serial))) {
              await pool.transicionar(e.serial, e.modelo_id, e.modelo, {
                aEstado: pool.ESTADOS.DEVUELTO,
                soloDesde: [pool.ESTADOS.EN_TALLER],
                condicion: (d) => d.orden_actual_id === ordenId,
                tipo: "descarte_qc",
                refMov,
                notas: "Descartado en control de calidad — se queda en Cecomunica",
                extra: { orden_actual_id: null, asignacion: null },
              });
              continue;
            }
            const r = await pool.resolver(e.serial, e.modelo_id, e.modelo);
            const conContrato = !!(r.data && r.data.asignacion && r.data.asignacion.contrato_doc_id);
            await pool.transicionar(e.serial, e.modelo_id, e.modelo, {
              aEstado: conContrato ? pool.ESTADOS.ASIGNADO : pool.ESTADOS.EN_BODEGA,
              soloDesde: [pool.ESTADOS.EN_TALLER],
              condicion: (d) => d.orden_actual_id === ordenId,
              tipo: "salida_taller",
              refMov,
              notas: (`Orden devuelta a bodega${motivo ? `: ${motivo}` : ""}`).slice(0, 300),
              extra: { orden_actual_id: null, ...(conContrato ? {} : { asignacion: null }) },
            });
          } catch (err) {
            logger.warn("[onOrdenWritePool] No se pudo devolver la unidad a bodega al cerrar la orden interna", {
              ordenId, serial: e.serial, message: err.message,
            });
          }
        }
        return null;
      }
      // Ya cerrada: una edición posterior no vuelve a meter nada al taller.
      if (yaABodega) return null;
      // Igual con la cerrada por reemplazo: en la transición misma sí se deja
      // correr lo de abajo (la fila quitada rebota en soloDesde: el radio ya
      // está en revisión); después, ninguna edición mueve inventario.
      if (after && norm(after.estado_reparacion) === CERRADA_REEMPLAZO
          && norm(before?.estado_reparacion) === CERRADA_REEMPLAZO) return null;

      // Salida de taller: entrega de la orden, soft-delete, o borrado del doc.
      if (entregadaAhora || (eliminada && before?.eliminado !== true)) {
        const equiposFuente = despues.length ? despues : antes;
        // Descartados en el QC que se quedan en Cecomunica (2026-10-08): el
        // cliente no se los lleva, así que no pueden pasar a en_cliente. Van a
        // cuarentena (devuelto_revision), de donde bodega los da de baja.
        const descartes = entregadaAhora ? descarte.descartesPorSerial(after) : new Map();
        for (const e of equiposFuente) {
          const desc = descartes.get(pool.normSerial(e.serial));
          if (desc && desc.destino === "cecomunica") {
            await pool.transicionar(e.serial, e.modelo_id, e.modelo, {
              aEstado: pool.ESTADOS.DEVUELTO,
              soloDesde: [pool.ESTADOS.EN_TALLER],
              condicion: (d) => d.orden_actual_id === ordenId,
              tipo: "descarte_qc",
              refMov,
              notas: ("Descartado en control de calidad — se queda en Cecomunica"
                + (desc.causa ? ` (${descarte.CAUSAS[desc.causa]})` : "")
                + (desc.nota ? `: ${desc.nota}` : "")).slice(0, 300),
              extra: { orden_actual_id: null },
            });
            await soltarVendido(e);
            continue;
          }
          // Entrega: el radio SÍ llegó al cliente. Orden eliminada: no.
          if (entregadaAhora) {
            await pool.transicionar(e.serial, e.modelo_id, e.modelo, {
              aEstado: pool.ESTADOS.EN_CLIENTE,
              soloDesde: [pool.ESTADOS.EN_TALLER],
              condicion: (d) => d.orden_actual_id === ordenId,
              tipo: "salida_taller",
              refMov,
              notas: "",
              extra: { orden_actual_id: null, ...(custodiaCliente ? { asignacionSiFalta: custodiaCliente } : {}) },
            });
            await amarrarVenta(e);
            await soltarVendido(e);
          } else {
            await devolverAlOrigen(e, "Orden eliminada");
          }
        }
        return null;
      }
      if (yaEntregada || eliminada) return null;

      // Descartados en el QC que se quedan en Cecomunica (petición Solangel
      // 2026-10-30, caso SKY CHEFS B3600302): la cuarentena NO espera a la
      // ENTREGA. La reparación puede quedar abierta días (el cliente no ha
      // venido, el reemplazo va en otra orden) y mientras tanto bodega veía el
      // radio "en taller" aunque el taller ya lo había dado por perdido. Al
      // firmar el QC el radio pasa a devuelto_revision con su motivo en el
      // kardex, que es la bandeja de baja de bodega. La rama de ENTREGAR de
      // abajo sigue cubriendo las órdenes firmadas antes de este cambio;
      // `soloDesde: EN_TALLER` hace idempotentes las dos.
      // El descartado que SE DEVUELVE al cliente sin reparar no se toca: sale
      // a en_cliente con la entrega, como siempre.
      const descAhora = descarte.descartesPorSerial(after);
      const descAntes = descarte.descartesPorSerial(before);
      for (const e of despues) {
        const k = pool.normSerial(e.serial);
        const d = descAhora.get(k);
        if (d && d.destino === "cecomunica") {
          try {
            const r = await pool.transicionar(e.serial, e.modelo_id, e.modelo, {
              aEstado: pool.ESTADOS.DEVUELTO,
              soloDesde: [pool.ESTADOS.EN_TALLER],
              condicion: (doc) => doc.orden_actual_id === ordenId,
              tipo: "descarte_qc",
              refMov,
              notas: ("Descartado en control de calidad — se queda en Cecomunica"
                + (d.causa ? ` (${descarte.CAUSAS[d.causa]})` : "")
                + (d.nota ? `: ${d.nota}` : "")).slice(0, 300),
              extra: { orden_actual_id: null },
            });
            if (r === "no-existe") {
              logger.error("[onOrdenWritePool] Descarte de QC con serial sin ficha", { ordenId, serial: e.serial });
            }
          } catch (err) {
            logger.warn("[onOrdenWritePool] No se pudo dejar en cuarentena un descartado al firmar el QC", {
              ordenId, serial: e.serial, message: err.message,
            });
          }
          continue;
        }
        // Descarte retirado (el QC se repitió y esta vez el radio pasó): vuelve
        // al taller. Solo si sigue en la cuarentena a la que lo mandó este
        // trigger — si bodega ya lo dio de baja o lo aterrizó, no se mueve.
        const dAntes = descAntes.get(k);
        if (dAntes && dAntes.destino === "cecomunica") {
          try {
            await pool.transicionar(e.serial, e.modelo_id, e.modelo, {
              aEstado: pool.ESTADOS.EN_TALLER,
              soloDesde: [pool.ESTADOS.DEVUELTO],
              condicion: (doc) => !doc.orden_actual_id,
              tipo: "ingreso_taller",
              refMov,
              notas: "El control de calidad se repitió y el radio ya no está descartado: vuelve al taller",
              extra: { orden_actual_id: ordenId },
            });
          } catch (err) {
            logger.warn("[onOrdenWritePool] No se pudo devolver al taller un descarte retirado", {
              ordenId, serial: e.serial, message: err.message,
            });
          }
        }
      }

      // Equipos removidos de una orden viva → salen del taller.
      for (const e of antes.filter((x) => !keysDespues.has(pool.normSerial(x.serial)))) {
        await devolverAlOrigen(e, "Equipo removido de la orden");
      }

      // Equipos nuevos en la orden → entran al taller (upsert por contacto).
      const nuevos = despues.filter((x) => !keysAntes.has(pool.normSerial(x.serial)));
      // Orden del cliente INTERNO (maquillaje): el radio es de Cecomunica y
      // solo pasa por el taller. No se le estampa custodia ni propiedad de
      // "cliente": esa custodia sobrevivía a la orden y la entrega al cliente
      // real no la pisaba (APMT, 2026-10-28 — decisión cerrada 2026-11-20).
      const interna = nuevos.length ? await esOrdenInterna(after) : false;
      for (const e of nuevos) {
        const contrato = after.contrato || {};
        // Serial que aparece por primera vez en una orden SIN contrato: es
        // equipo del cliente (la flota propia ya existiría en el pool vía POC
        // o contrato). Con contrato vinculado, onSerialWrite refina después.
        const extra = { orden_actual_id: ordenId };
        if (!interna && !(contrato.aplica && contrato.contrato_doc_id)) {
          extra.propiedad = "cliente";
          if (custodiaCliente) extra.asignacionSiFalta = custodiaCliente;
        }
        if (contrato.aplica && contrato.contrato_doc_id) {
          extra.asignacion = {
            contrato_doc_id: contrato.contrato_doc_id,
            contrato_id:     contrato.contrato_id || "",
            cliente_id:      after.cliente_id || "",
            cliente_nombre:  after.cliente_nombre || "",
          };
        }
        const r = await pool.upsertContacto({
          serial: e.serial,
          modelo_id: e.modelo_id,
          modelo_label: e.modelo,
          estado: pool.ESTADOS.EN_TALLER,
          // Un radio VENDIDO que vuelve por servicio no pierde su venta: el
          // estado se conserva y solo se enlaza la orden (extra).
          noTocarDesde: [pool.ESTADOS.VENDIDO],
          tipo: "ingreso_taller",
          refMov,
          origen: "migracion_orden",
          extra,
        });
        if (r === "creado") logger.info("[onOrdenWritePool] Serial nuevo en pool desde orden", { ordenId, serial: e.serial });
      }

      // Amarre de ventas: al agregar equipos o al cambiar el estado de la
      // orden. El segundo caso cubre la venta registrada DESPUÉS de crear la
      // orden — el próximo avance de la orden la amarra y la sugerencia del
      // home muere sola.
      const estadoCambio = norm(before?.estado_reparacion) !== norm(after.estado_reparacion);
      if (esProgramacion && (nuevos.length || estadoCambio)) {
        for (const e of despues) await amarrarVenta(e);
      }
    } catch (e) {
      logger.warn("[onOrdenWritePool] Pool sync falló (no crítico)", { ordenId, message: e.message });
    }
    return null;
  }
);

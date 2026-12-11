// Reemplazos de una orden en su historial — lógica pura (2026-12-11).
//
// Petición de Solangel: cuando un radio de la orden se reemplaza, en el
// historial solo se veía la cotización; no decía QUÉ radio lo reemplazó.
//
// Por qué faltaba. La orden solo guarda la propuesta del taller
// (`reemplazos_propuestos[serial] = { gestion_id, … }`). El serial que bodega
// asigna vive en la gestión (`gestiones/{GR…}.items[].serial_nuevo`) y a la
// orden solo llegaba en un caso: cuando el reemplazo se entregaba con OTRA
// orden y el saliente seguía aquí (`reemplazos_entregados`). Asignado pero sin
// entregar, o entregado con esta misma orden, el historial no decía nada.
//
// `lineas(orden, gestiones)` devuelve una línea por propuesta. `gestiones` es
// un mapa id → doc de la gestión (o null si no se pudo leer; undefined si
// todavía se está leyendo). Las propuestas que ya salen por
// `reemplazos_entregados` no se repiten.
//
// Consumidor: ordenes-render.js (_buildTimelineHTML).
(function (root) {
  'use strict';

  const txt = (v) => String(v == null ? '' : v).trim();
  const norm = (v) => txt(v).toUpperCase().replace(/[^A-Z0-9]/g, '');

  /** Propuestas de reemplazo de la orden: [{ gid, serial, at, por, causa }]. */
  function propuestas(orden) {
    const out = [];
    const vistos = new Set();
    const push = (p, serial) => {
      const gid = txt(p && p.gestion_id);
      const s = txt(serial);
      if (!gid || !s) return;
      const k = `${gid}|${norm(s)}`;
      if (vistos.has(k)) return;
      vistos.add(k);
      out.push({ gid, serial: s, at: p.at || null, por: txt(p.por_email), causa: txt(p.causa) });
    };
    for (const [k, p] of Object.entries((orden && orden.reemplazos_propuestos) || {})) push(p, (p && p.serial) || k);
    const legacy = orden && orden.reemplazo_propuesto;
    if (legacy && legacy.gestion_id) for (const s of (legacy.seriales || [])) push(legacy, s);
    return out;
  }

  /** Ids de las gestiones que hay que leer para pintar el historial. */
  function gestionIds(orden) {
    const entregados = (orden && orden.reemplazos_entregados) || {};
    return [...new Set(propuestas(orden).map((p) => p.gid).filter((g) => !entregados[g]))];
  }

  function textoEntrega(g, ordenId) {
    const prog = txt(g.ordenes && g.ordenes.programacion_id);
    const otra = prog && prog !== txt(ordenId) ? ` con la orden ${prog}` : (prog ? ' con esta orden' : '');
    if (g.estado === 'cerrada') return `entregado${otra}`;
    return `por entregar${otra}`;
  }

  /**
   * @returns {Array<{gid:string, label:string, ts:any, by:string, pendiente:boolean}>}
   */
  function lineas(orden, gestiones) {
    const entregados = (orden && orden.reemplazos_entregados) || {};
    const ordenId = txt(orden && (orden.ordenId || orden.id));
    const out = [];
    for (const p of propuestas(orden)) {
      if (entregados[p.gid]) continue; // ya tiene su línea de "reemplazo entregado"
      const g = gestiones ? gestiones[p.gid] : undefined;
      const base = { gid: p.gid, ts: p.at, by: p.por, pendiente: false };
      const dano = p.causa === 'dano_cliente' ? ' por daño del cliente' : '';
      if (g === undefined) {
        out.push({ ...base, pendiente: true, label: `Reemplazo propuesto para ${p.serial}${dano} (${p.gid})` });
        continue;
      }
      if (!g) {
        out.push({ ...base, label: `Reemplazo propuesto para ${p.serial}${dano} (${p.gid})` });
        continue;
      }
      const items = Array.isArray(g.items) ? g.items : [];
      const it = items.find((x) => x && norm(x.serial_saliente) === norm(p.serial)) || (items.length === 1 ? items[0] : null) || {};
      const nuevo = txt(it.serial_nuevo);
      const modelo = txt(it.modelo_nuevo);
      if (g.estado === 'anulada') {
        out.push({ ...base, label: `Reemplazo propuesto para ${p.serial}${dano} (${p.gid}) — solicitud anulada: el radio no se reemplazó` });
      } else if (nuevo) {
        out.push({ ...base, label: `${p.serial} reemplazado por ${nuevo}${modelo ? ` (${modelo})` : ''}${dano} — ${textoEntrega(g, ordenId)} (${p.gid})` });
      } else {
        const espera = g.estado === 'pendiente_cliente' ? 'espera la aceptación del cliente'
          : g.estado === 'pendiente_aprobacion' ? 'espera la aprobación de administración'
          : 'bodega aún no asigna el radio de reemplazo';
        out.push({ ...base, label: `Reemplazo propuesto para ${p.serial}${dano} (${p.gid}) — ${espera}` });
      }
    }
    return out;
  }

  const api = { propuestas, gestionIds, lineas };
  root.ReemplazoHistorial = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

// Historial de taller de UN serial y alerta de reingreso — lógica pura
// (2026-12-15).
//
// Propuesta de Solangel (control de calidad, 15-dic-2026): al revisar un radio
// quiere saber si ya pasó por el taller hace poco o por la misma falla. Un
// radio entregado hace 15 días que vuelve no es un caso más: es una pista para
// inspeccionarlo a fondo.
//
// De dónde sale. Las órdenes de un serial se encuentran por `searchTokens`
// (el serial completo es un token: functions/src/lib/searchTokens.js). Esta
// capa no lee Firestore: recibe las órdenes ya leídas y arma
//   · filas(ordenes, serial)  → una fila por orden, la más reciente primero;
//   · reingreso(filas, actual, fallasActuales) → la alerta, o null.
//
// Qué cuenta como REINGRESO (medido sobre las órdenes ago–dic 2026: 83 casos
// en ≤30 días, 44 sin una devolución en medio):
//   · la orden actual y la anterior son de taller (reparación o programación);
//   · la anterior se ENTREGÓ (tiene fecha_entrega) antes de crearse la actual;
//   · entre una y otra no hubo una ENTRADA o DEVOLUCIÓN del mismo serial — eso
//     es un radio de alquiler que el cliente devolvió y se reprograma para
//     otro, no una falla que regresa.
// Niveles (Alberto, 2026-12-15, más amplios que los de la propuesta):
//   · rojo — volvió dentro de 15 días, o con la misma falla que la vez
//     anterior (a cualquier plazo);
//   · amarillo — volvió dentro de 60 días;
//   · info — volvió después de 60 días: ya no es urgente, pero que el radio
//     ya pasó por el taller (y qué tuvo) sigue sirviendo para diagnosticar.
// Que la falla de ahora sea DISTINTA no apaga la alerta: un radio que vuelve
// es una pista aunque sea por otra cosa.
//
// Consumidores: pages/ordenes-qc.js (franja en la tarjeta del radio) y
// ui/equipo-ficha.js (sección "Paso por taller").
(function (root) {
  'use strict';

  const DIA = 864e5;
  const ROJO_DIAS = 15;
  const AMARILLO_DIAS = 60;

  const txt = (v) => String(v == null ? '' : v).trim();
  /** Serial comparable: mayúsculas y solo letras y dígitos. */
  const norm = (v) => txt(v).toUpperCase().replace(/[^A-Z0-9]/g, '');

  /** El token con que el serial está en `searchTokens` (espejo de normalize()
   *  en functions/src/lib/searchTokens.js). */
  function tokenDe(serial) {
    return txt(serial).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, ' ').trim();
  }

  /** 'reparacion' | 'programacion' | 'entrada' | 'devolucion' | 'visita' | 'otro' */
  function tipoClave(tipo) {
    const t = txt(tipo).toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    if (t.includes('PROGRAM')) return 'programacion';
    if (t.includes('REPAR') || t.includes('MANTEN') || t.includes('GARANT')) return 'reparacion';
    if (t.includes('ENTRADA')) return 'entrada';
    if (t.includes('DEVOLU')) return 'devolucion';
    if (t.includes('VISITA')) return 'visita';
    return 'otro';
  }
  const esTaller = (clave) => clave === 'reparacion' || clave === 'programacion';

  /** Timestamp de Firestore, Date, ISO o {seconds} → Date | null. */
  function fecha(v) {
    if (!v) return null;
    if (v instanceof Date) return isNaN(v) ? null : v;
    if (typeof v.toDate === 'function') return v.toDate();
    if (typeof v.seconds === 'number') return new Date(v.seconds * 1000);
    if (typeof v._seconds === 'number') return new Date(v._seconds * 1000);
    const d = new Date(v);
    return isNaN(d) ? null : d;
  }

  /** Clave estable de una falla: punto del checklist + motivo de la lista. */
  const fallaKey = (f) => `${txt(f && f.punto)}|${txt(f && f.motivo)}`;
  /** "GPS: no fija posición" (+ el texto si el motivo fue "otro"). */
  function fallaLabel(f) {
    if (!f) return '';
    const base = txt(f.label) || [txt(f.punto_label), txt(f.motivo_label)].filter(Boolean).join(': ');
    return f.texto && !base.includes(txt(f.texto)) ? `${base} (${txt(f.texto)})` : base;
  }

  /** Las fallas que QC registró para el serial en una orden, de todas sus
   *  pasadas (la vigente en `qc.por_equipo`, las anteriores compactas en
   *  `qc_historial[].fallas_equipos`). Sin duplicar. */
  function fallasDe(orden, s) {
    const out = [];
    const vistas = new Set();
    const push = (f) => { const k = fallaKey(f); if (!vistas.has(k)) { vistas.add(k); out.push(f); } };
    for (const h of (orden && orden.qc_historial) || []) {
      for (const fe of (h && h.fallas_equipos) || []) {
        if (norm(fe.serial) === s) (fe.fallas || []).forEach(push);
      }
    }
    for (const d of Object.values((orden && orden.qc && orden.qc.por_equipo) || {})) {
      if (norm(d && d.serial) === s) (d.fallas || []).forEach(push);
    }
    return out;
  }

  /** Resultado de QC del serial en la orden, en palabras:
   *  aprobado | aprobado_2da (hubo devolución antes) | devuelta | descartado | pendiente | sin_qc */
  function resultadoQc(orden, s) {
    const qc = (orden && orden.qc) || null;
    const hist = Array.isArray(orden && orden.qc_historial) ? orden.qc_historial : [];
    // ¿Este radio fue devuelto alguna vez? Con revisión por equipo, la lista de
    // denegados lo dice; en una firma vieja (sin lista) cuenta toda devolución.
    const devueltoAntes = hist.some(h => h && h.resultado === 'rechazado'
      && (!Array.isArray(h.equipos_denegados) || !h.equipos_denegados.length
        || h.equipos_denegados.some(x => norm(x) === s)));
    if (!qc || !qc.resultado) return { clave: orden && orden.qc_requerido ? 'pendiente' : 'sin_qc', devueltoAntes };
    const pe = Object.values(qc.por_equipo || {}).find(d => norm(d && d.serial) === s) || null;
    if (pe && pe.resultado === 'descartado') return { clave: 'descartado', devueltoAntes, pe };
    if (qc.resultado === 'rechazado') return { clave: 'devuelta', devueltoAntes: true, pe };
    return { clave: devueltoAntes ? 'aprobado_2da' : 'aprobado', devueltoAntes, pe };
  }

  /**
   * Una fila por orden que tiene el serial, la más reciente primero.
   * Ignora órdenes eliminadas y equipos borrados de la orden.
   * @param {Array<{id:string}>} ordenes - docs con su id
   * @param {string} serial
   */
  function filas(ordenes, serial) {
    const s = norm(serial);
    if (!s) return [];
    const out = [];
    for (const o of ordenes || []) {
      if (!o || o.eliminado === true) continue;
      const eq = (o.equipos || []).find(e => e && !e.eliminado && norm(e.numero_de_serie || e.serial) === s);
      if (!eq) continue;
      const clave = tipoClave(o.tipo_de_servicio);
      const qc = resultadoQc(o, s);
      out.push({
        id: txt(o.id),
        tipo: txt(o.tipo_de_servicio),
        tipoClave: clave,
        taller: esTaller(clave),
        estado: txt(o.estado_reparacion),
        cliente: txt(o.cliente_nombre || o.cliente),
        cliente_id: txt(o.cliente_id),
        tecnico: txt(o.tecnico_asignado),
        creada: fecha(o.fecha_creacion),
        entregada: fecha(o.fecha_entrega),
        reportado: txt(eq.observaciones).toLowerCase() === 'sin observaciones' ? '' : txt(eq.observaciones),
        trabajo: txt(eq.trabajo_tecnico),
        qc: qc.clave,
        qcNota: txt(qc.pe && qc.pe.nota),
        revisor: txt(o.qc && o.qc.por_email),
        autoverificado: !!(o.qc && o.qc.autoverificado),
        fallas: fallasDe(o, s),
      });
    }
    out.sort((a, b) => (b.creada ? b.creada.getTime() : 0) - (a.creada ? a.creada.getTime() : 0));
    return out;
  }

  /**
   * La alerta de reingreso para la orden `actualId`, o null si no aplica.
   * @param {Array} fs - salida de filas() (incluye la orden actual)
   * @param {string} actualId
   * @param {Array} [fallasActuales] - las que QC está marcando ahora (para
   *        "falla repetida" en vivo)
   * @returns {null | {nivel:'rojo'|'amarillo'|'info', tipo:'inmediato'|'reingreso'|'antecedente'|'repetida',
   *                   dias:number, previa:Object, repetidas:Array}}
   */
  function reingreso(fs, actualId, fallasActuales = []) {
    const actual = (fs || []).find(f => f.id === txt(actualId));
    if (!actual || !actual.taller || !actual.creada) return null;
    const t0 = actual.creada.getTime();
    // La entrega de taller más reciente ANTES de que el radio volviera.
    const previas = (fs || []).filter(f => f.id !== actual.id && f.taller && f.entregada
      && f.entregada.getTime() <= t0);
    if (!previas.length) return null;
    const previa = previas.reduce((a, b) => (b.entregada.getTime() > a.entregada.getTime() ? b : a));
    // Una entrada o devolución entre medio: volvió porque el cliente lo
    // devolvió, no porque fallara.
    const devueltoEntre = (fs || []).some(f => (f.tipoClave === 'entrada' || f.tipoClave === 'devolucion')
      && f.creada && f.creada.getTime() >= previa.entregada.getTime() && f.creada.getTime() <= t0);
    if (devueltoEntre) return null;

    const dias = Math.max(0, Math.floor((t0 - previa.entregada.getTime()) / DIA));
    const prevKeys = new Set(previa.fallas.map(fallaKey));
    const repetidas = (fallasActuales || []).filter(f => prevKeys.has(fallaKey(f)));

    if (repetidas.length) return { nivel: 'rojo', tipo: 'repetida', dias, previa, repetidas };
    if (dias <= ROJO_DIAS) return { nivel: 'rojo', tipo: 'inmediato', dias, previa, repetidas };
    if (dias <= AMARILLO_DIAS) return { nivel: 'amarillo', tipo: 'reingreso', dias, previa, repetidas };
    return { nivel: 'info', tipo: 'antecedente', dias, previa, repetidas };
  }

  /** Cuántas veces pasó por taller y cuántas lo devolvió QC — para el resumen. */
  function resumen(fs) {
    const taller = (fs || []).filter(f => f.taller);
    return {
      ordenes: (fs || []).length,
      taller: taller.length,
      devoluciones: taller.filter(f => f.qc === 'devuelta' || f.qc === 'aprobado_2da').length,
    };
  }

  const api = {
    ROJO_DIAS, AMARILLO_DIAS,
    norm, tokenDe, tipoClave, fecha, fallaKey, fallaLabel, fallasDe, resultadoQc, filas, reingreso, resumen,
  };
  root.HistorialTaller = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

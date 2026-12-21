// Informe de activaciones del mes (el que Recepción armaba a mano en Excel).
//
// Puro: sin DOM ni Firestore. Recibe lo que la página leyó de la app y arma las
// mismas secciones del informe de Recepción, más las devoluciones recibidas:
//
//   Activaciones     contratos nuevos y adiciones (no TEMP) + aumentos (GA)
//   Temporales       contratos TEMP
//   Cancelaciones    gestiones de baja (GB)
//   Mora             bajas «Falta de pago» de la Base PoC, con su reconexión
//   Otras bajas      el resto de bajas de la Base PoC (robo, cierre, otro);
//                    «Cambio de equipo» no cuenta: el radio sigue en el cliente
//   Demos            gestiones GD
//   Reemplazos       gestiones GR
//   Renovaciones     contratos con acción «Renovación»
//   Devoluciones     radios que volvieron a bodega (orden de devolución)
//
// Cuenta el mes en que el equipo quedó LISTO (orden de programación completada),
// como hacía Recepción: un pedido de fin de mes que se programa en el siguiente
// cuenta en el siguiente; uno listo en oficina que el cliente aún no retira ya
// cuenta. Sin orden, vale la fecha de entrega del contrato. Lo pedido en el mes
// que no quedó listo se lista como pendiente y no suma. Lo pedido el mes anterior
// que quedó listo en este sí suma (nota «Pedido en …»).
// Las líneas que un aumento (GA) agrega al contrato (enmienda_id) son del GA.
// En la Base PoC cada radio cuenta una vez en el mes, aunque se le dé de baja
// varias veces; sigue desconectado si no tuvo reconexión antes del cierre.
//
// Entrada de armar():
//   mes          'YYYY-MM'
//   contratos    [{ id, contrato_id, codigo_tipo, accion, estado, cliente_nombre,
//                   equipos:[{modelo,cantidad,precio,modalidad}], total_mensual,
//                   fecha_creacion, fecha_entrega_ultima, entrega_gestion_tipo,
//                   creado_por_uid, deleted }]
//   gestiones    [{ id, tipo, estado, cliente_nombre, fecha_solicitud,
//                   responsable_uid, items, aumento, demo, causa, cobro, ordenes }]
//   ordenes      { [osId]: { tipo_de_servicio, estado_reparacion, fecha_entrega,
//                   fecha_completado, entrega_tardia, contrato, gestion } }
//   logs         poc_logs desde el inicio del mes hasta hoy
//                [{ equipo_id, accion, motivo, origen, fecha, ref, cambios:{antes} }]
//   usuarios     { [uid]: nombre }
// Las fechas pueden ser Date, Timestamp de Firestore ({toDate}) o texto ISO.
const InformeActivaciones = {

  SECCIONES: [
    ['activaciones', 'Activaciones', 'Contratos nuevos, adiciones y aumentos (GA).'],
    ['temporales', 'Temporales', 'Contratos TEMP.'],
    ['cancelaciones', 'Cancelaciones', 'Gestiones de baja de equipos (GB).'],
    ['mora', 'Desconexiones por mora', 'Bajas por falta de pago en la Base PoC. Un radio reconectado dentro del mismo mes no cuenta como baja. Solo radios PoC: las de Kenwood y DMR no se registran en la app.'],
    ['otras_bajas', 'Otras desconexiones', 'Bajas de la Base PoC por otros motivos (robo, cierre del servicio, otro).'],
    ['demos', 'Demos', 'Gestiones GD.'],
    ['reemplazos', 'Reemplazos', 'Gestiones GR.'],
    ['renovaciones', 'Renovaciones', 'Contratos con acción «Renovación».'],
    ['devoluciones', 'Devoluciones recibidas', 'Radios que volvieron a bodega con orden de devolución (fin de temporal, renovación, cancelación). Recepción no las listaba.'],
  ],

  ESTADO_GESTION: {
    pendiente_aprobacion: 'Por aprobar', pendiente_cliente: 'Esperando al cliente', pendiente_firma: 'Esperando firma',
    pendiente_bodega: 'En bodega', en_proceso: 'En proceso', en_demo: 'En demo', retorno: 'En retorno',
    cerrada: 'Cerrada', anulada: 'Anulada',
  },
  CONTRATO_FUERA: ['anulado', 'cancelado', 'rechazado', 'borrador'],

  // ── utilidades ──────────────────────────────────────────────────────────
  aDate(v) {
    if (!v) return null;
    if (v instanceof Date) return isNaN(v) ? null : v;
    if (typeof v.toDate === 'function') return v.toDate();
    if (typeof v === 'object' && typeof v.seconds === 'number') return new Date(v.seconds * 1000);
    const d = new Date(String(v).length === 10 ? v + 'T12:00:00-05:00' : v);
    return isNaN(d) ? null : d;
  },
  // Día en hora de Panamá (UTC−5, sin horario de verano).
  dia(v) {
    const d = this.aDate(v);
    return d ? new Date(d.getTime() - 5 * 3600e3).toISOString().slice(0, 10) : '';
  },
  enMes(v, mes) { return this.dia(v).slice(0, 7) === mes; },
  ddmm(v) { const s = this.dia(v); return s ? `${s.slice(8, 10)}/${s.slice(5, 7)}` : ''; },
  modeloCorto(m) { return String(m || '').replace(/^(HYTERA|KENWOOD|MOTOROLA|INRICO)\s+/i, '').trim() || '—'; },
  normCli(s) {
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  },
  modalidad(lista) {
    const s = new Set(lista.filter(Boolean).map((m) => /^prop|^vend|^venta|^cliente/i.test(m) ? 'Propio' : /^demo/i.test(m) ? 'Demo' : 'Alquiler'));
    return s.size === 0 ? '' : s.size === 1 ? [...s][0] : 'Mixto';
  },
  // [{modelo,cantidad}] → '3 PNC360S-R + 1 PNC460-R' (o 'PNC360S-R' si es uno solo).
  modelos(lineas) {
    const m = new Map();
    for (const l of lineas) { const k = this.modeloCorto(l.modelo); m.set(k, (m.get(k) || 0) + (Number(l.cantidad) || 0)); }
    if (m.size === 1) return [...m.keys()][0];
    return [...m].map(([k, n]) => `${n} ${k}`).join(' + ');
  },
  precios(lineas) {
    const s = [...new Set(lineas.map((l) => Number(l.precio)).filter((p) => !isNaN(p)))];
    return s.length === 0 ? null : s.length === 1 ? s[0] : s;
  },

  // Entrega según las órdenes de programación (las de la gestión, o las del
  // contrato que no son de una gestión). Devuelve { estado, fecha, texto, os }.
  entregaDe(ordenes) {
    const progs = ordenes.filter((o) => o && /PROGRAMACI/i.test(o.tipo_de_servicio || 'PROGRAMACIÓN'));
    const listo = progs.filter((o) => /COMPLETADO|ENTREGADO|CERRADA/i.test(o.estado_reparacion || '') && o.fecha_completado)
      .map((o) => this.aDate(o.fecha_completado)).filter(Boolean).sort((a, b) => a - b)[0] || null;
    const e = this.entregaSinListo(progs);
    e.listo = listo || (e.estado === 'entregado' ? e.fecha : null);
    if (e.estado === 'entregado' && listo && this.dia(listo) !== this.dia(e.fecha)) e.texto = `Listo ${this.ddmm(listo)} · entregado ${this.ddmm(e.fecha)}`;
    return e;
  },
  entregaSinListo(progs) {
    const entregada = progs.map((o) => ({ o, f: this.aDate((o.entrega_tardia && o.entrega_tardia.fecha_real) || o.fecha_entrega) }))
      .filter((x) => x.f && (/ENTREGADO/i.test(x.o.estado_reparacion || '') || x.o.fecha_entrega))
      .sort((a, b) => a.f - b.f)[0];
    if (entregada) return { estado: 'entregado', fecha: entregada.f, texto: `Entregado ${this.ddmm(entregada.f)}`, os: entregada.o.id || '' };
    const oficina = progs.find((o) => /COMPLETADO/i.test(o.estado_reparacion || ''));
    if (oficina) return { estado: 'oficina', fecha: this.aDate(oficina.fecha_completado), texto: `Listo en oficina desde ${this.ddmm(oficina.fecha_completado)}`, os: oficina.id || '' };
    if (progs.length) return { estado: 'pendiente', fecha: null, texto: 'Programación en curso', os: progs[0].id || '' };
    return { estado: 'pendiente', fecha: null, texto: 'Pendiente', os: '' };
  },

  // ── contratos ───────────────────────────────────────────────────────────
  // ¿Pedido en el mes o en el anterior? (mes 'YYYY-MM')
  pedidoReciente(v, mes) {
    const m = this.dia(v).slice(0, 7);
    if (!m) return false;
    const [y, mm] = mes.split('-').map(Number);
    const ant = mm === 1 ? `${y - 1}-12` : `${y}-${String(mm - 1).padStart(2, '0')}`;
    return m === mes || m === ant;
  },
  // Común a contratos y gestiones: ¿entra, cuenta y qué nota lleva?
  ubicar(fila, pedidoEl, mes) {
    const pedido = this.enMes(pedidoEl, mes);
    const listo = fila.entrega.listo;
    const listoEnMes = !!listo && this.enMes(listo, mes);
    const listoDespues = !listo || this.dia(listo).slice(0, 7) > mes;
    if (!this.pedidoReciente(pedidoEl, mes)) return null;
    if (!listoEnMes && !(pedido && listoDespues)) return null;
    fila.cuenta = listoEnMes;
    fila.anterior = !pedido;
    const notas = [];
    if (!pedido) notas.push(`Pedido en ${this.dia(pedidoEl).slice(0, 7)}`);
    if (!listoEnMes) notas.push(listo ? `Suma en ${this.dia(listo).slice(0, 7)}` : 'Pendiente al cierre');
    fila.nota = [...notas, fila.nota].filter(Boolean).join(' · ');
    return fila;
  },

  filaContrato(c, ordenesDelContrato, usuarios, mes) {
    const eq = (Array.isArray(c.equipos) ? c.equipos : []).filter((e) => !e.enmienda_id);
    let entrega;
    entrega = this.entregaDe(ordenesDelContrato.filter((o) => !o.gestion));
    if (entrega.estado !== 'entregado' && c.fecha_entrega_ultima && !c.entrega_gestion_tipo) {
      const f = this.aDate(c.fecha_entrega_ultima);
      const listo = entrega.listo && entrega.listo < f ? entrega.listo : f;
      entrega = { estado: 'entregado', fecha: f, listo, os: entrega.os,
        texto: this.dia(listo) !== this.dia(f) ? `Listo ${this.ddmm(listo)} · entregado ${this.ddmm(f)}` : `Entregado ${this.ddmm(f)}` };
    }
    if (entrega.estado === 'pendiente' && c.estado === 'pendiente_aprobacion') entrega = { ...entrega, estado: 'por_aprobar', texto: 'Por aprobar' };
    const cant = eq.reduce((a, e) => a + (Number(e.cantidad) || 0), 0) || Number(c.total_equipos) || 0;
    return this.ubicar({
      origen: 'contrato', numero: c.contrato_id || c.id, cliente: c.cliente_nombre || '',
      modalidad: this.modalidad(eq.map((e) => e.modalidad)), cant, modelo: this.modelos(eq),
      mens: this.precios(eq), total: Number(c.total_mensual) || null,
      vendedor: usuarios[c.creado_por_uid] || '', entrega, nota: '', fecha: this.dia(c.fecha_creacion),
    }, c.fecha_creacion, mes);
  },

  // ── gestiones ───────────────────────────────────────────────────────────
  filaGestion(g, ordenesDeGestion, usuarios, mes) {
    if (g.deleted || g.estado === 'anulada') return null;
    let entrega = this.entregaDe(ordenesDeGestion);
    if (entrega.estado !== 'entregado' && g.demo && g.demo.fecha_entrega) {
      const f = this.aDate(g.demo.fecha_entrega);
      entrega = { estado: 'entregado', fecha: f, listo: entrega.listo || f, texto: `Entregado ${this.ddmm(f)}`, os: entrega.os };
    }
    // Cerrada con la entrega hecha aunque su orden no diga ENTREGADO (reemplazo
    // que sale con la orden de taller): la fecha es la de la orden.
    if (entrega.estado !== 'entregado' && g.cierre && g.cierre.entrega === true) {
      const os = ordenesDeGestion.find((o) => o.fecha_completado) || null;
      const f = this.aDate(os ? os.fecha_completado : g.fecha_solicitud);
      entrega = { estado: 'entregado', fecha: f, listo: f, texto: `Entregado ${this.ddmm(f)}`, os: os ? os.id : '' };
    }
    if (entrega.estado === 'pendiente' && g.estado === 'pendiente_aprobacion') entrega = { ...entrega, estado: 'por_aprobar', texto: 'Por aprobar' };
    const base = {
      origen: 'gestion', tipo: g.tipo, cliente: g.cliente_nombre || '', vendedor: usuarios[g.responsable_uid] || '',
      entrega, estado: this.ESTADO_GESTION[g.estado] || g.estado || '', nota: '', fecha: this.dia(g.fecha_solicitud),
    };
    const fila = this.filaGestionDatos(g, base);
    return this.ubicar(fila, g.fecha_solicitud, mes);
  },
  filaGestionDatos(g, base) {
    if (g.tipo === 'aumento') {
      const a = g.aumento || {}; const ls = a.lineas || [];
      return { ...base, numero: a.contrato_id ? `${g.id} · ${a.contrato_id}` : g.id, modalidad: this.modalidad(ls.map((l) => l.modalidad)),
        cant: ls.reduce((s, l) => s + (Number(l.cantidad) || 0), 0), modelo: this.modelos(ls), mens: this.precios(ls),
        total: Number(a.totales && a.totales.total_mensual) || null };
    }
    if (g.tipo === 'demo') {
      const ls = (g.demo && g.demo.lineas) || [];
      return { ...base, numero: g.id, modalidad: 'Demo', cant: ls.reduce((s, l) => s + (Number(l.cantidad) || 0), 0),
        modelo: this.modelos(ls), mens: 0, total: 0, nota: (g.demo && g.demo.finalidad) || '' };
    }
    const items = Array.isArray(g.items) ? g.items : [];
    const ls = items.map((i) => ({ modelo: i.modelo_nuevo || i.modelo || i.modelo_solicitado, cantidad: 1 }));
    const fila = { ...base, numero: g.id, modalidad: this.modalidad(items.map((i) => i.elegibilidad)) || '',
      cant: items.length, modelo: ls.length ? this.modelos(ls) : '—', mens: null, total: null };
    if (g.tipo === 'reemplazo') {
      const dano = g.causa === 'dano_cliente';
      const monto = g.cobro && Number(g.cobro.monto);
      fila.nota = dano ? (monto ? `Daño del cliente · cobro B/. ${monto.toFixed(2)}` : 'Daño del cliente') : '';
    }
    return fila;
  },

  // ── Base PoC ────────────────────────────────────────────────────────────
  esMora(motivo) { return /falta de pago|mora|moros/i.test(motivo || ''); },
  esCambio(motivo) { return /cambio de equipo/i.test(motivo || ''); },
  antes(l) { return (l.cambios && l.cambios.antes) || {}; },

  // Agrupa bajas por cliente y día; la reconexión posterior de esos equipos
  // dice si siguen desconectados. Gerencia (dic-2026): una baja por mora que se
  // reconecta dentro del mismo mes no cuenta como baja.
  bajasPoc(logs, mes) {
    const [y, mm] = mes.split('-').map(Number);
    const finMes = new Date(Date.UTC(y, mm, 1, 5));
    const reconex = new Map();      // equipo_id → [fechas]
    for (const l of logs) if (l.accion === 'reconexion' || l.accion === 'restaurar') {
      const f = this.aDate(l.fecha); if (!f) continue;
      (reconex.get(l.equipo_id) || reconex.set(l.equipo_id, []).get(l.equipo_id)).push(f);
    }
    // Un radio, una vez: la primera baja del mes manda el cliente y el motivo;
    // la última, desde cuándo se mide la reconexión.
    const porEquipo = new Map();
    for (const l of logs.slice().sort((a, b) => this.aDate(a.fecha) - this.aDate(b.fecha))) {
      if (l.accion !== 'baja' || !this.enMes(l.fecha, mes) || this.esCambio(l.motivo)) continue;
      const f = this.aDate(l.fecha);
      const id = l.equipo_id || `${l.fecha}|${Math.random()}`;
      const e = porEquipo.get(id);
      if (e) { e.ultima = f; e.dias.add(this.ddmm(f)); continue; }
      const a = this.antes(l);
      porEquipo.set(id, { id, primera: f, ultima: f, dias: new Set([this.ddmm(f)]), motivo: l.motivo || '',
        cli: a.cliente_nombre || a.cliente || '—', modelo: a.modelo_label || a.modelo || '' });
    }
    const grupos = new Map();
    for (const e of porEquipo.values()) {
      const mora = this.esMora(e.motivo);
      const k = `${mora}|${this.normCli(e.cli)}|${mora ? '' : e.motivo.split('—')[0].trim()}`;
      const g = grupos.get(k) || grupos.set(k, { mora, cli: e.cli, motivo: e.motivo, eq: [] }).get(k);
      g.eq.push(e);
    }
    const filas = { mora: [], otras_bajas: [] };
    for (const g of grupos.values()) {
      const n = g.eq.length;
      const rec = g.eq.map((e) => (reconex.get(e.id) || []).filter((f) => f > e.ultima).sort((a, b) => a - b)[0]);
      const recCierre = rec.filter((f) => f && f < finMes);
      const recDespues = rec.filter((f) => f && f >= finMes);
      const siguen = n - recCierre.length;
      const ultimo = (xs) => this.ddmm(xs.sort((a, b) => a - b)[xs.length - 1]);
      const estado = siguen === 0 ? `Reconectado ${ultimo(recCierre)}`
        : [recCierre.length ? `${recCierre.length} de ${n} reconectados` : 'Desconectado al cierre',
          recDespues.length ? `${recDespues.length === siguen ? '' : recDespues.length + ' '}reconectado${recDespues.length > 1 ? 's' : ''} ${ultimo(recDespues)}` : '',
        ].filter(Boolean).join(' · ');
      const dias = [...new Set(g.eq.flatMap((e) => [...e.dias]))].sort((a, b) => a.slice(3).localeCompare(b.slice(3)) || a.localeCompare(b));
      const f0 = g.eq.map((e) => e.primera).sort((a, b) => a - b)[0];
      // Mora: solo cuentan los radios que siguen desconectados al cierre.
      const cuenta = !g.mora || siguen > 0;
      filas[g.mora ? 'mora' : 'otras_bajas'].push({
        origen: 'poc', numero: '', cliente: g.cli, modalidad: '', cant: g.mora && siguen > 0 ? siguen : n,
        reconectados: recCierre.length,
        modelo: this.modelos(g.eq.filter((e) => e.modelo).map((e) => ({ modelo: e.modelo, cantidad: 1 }))) || '—',
        mens: null, total: null, vendedor: '', anterior: false, cuenta, siguen,
        entrega: { estado: 'baja', fecha: f0, texto: `Baja ${dias.join(', ')}`, os: '' },
        estado, nota: g.mora ? '' : g.motivo, fecha: this.dia(f0),
      });
    }
    return filas;
  },

  devoluciones(logs, mes) {
    const grupos = new Map();
    for (const l of logs) {
      if (l.accion !== 'eliminar' || l.origen !== 'devolucion' || !this.enMes(l.fecha, mes)) continue;
      const a = this.antes(l);
      const cli = a.cliente_nombre || a.cliente || '—';
      const os = (l.ref && l.ref.id) || '';
      const k = `${this.normCli(cli)}|${os}`;
      const g = grupos.get(k) || grupos.set(k, { cli, os, f: this.aDate(l.fecha), modelos: [] }).get(k);
      g.modelos.push({ modelo: a.modelo_label || a.modelo || '', cantidad: 1 });
    }
    return [...grupos.values()].map((g) => ({
      origen: 'poc', numero: g.os ? `OS ${g.os}` : '', cliente: g.cli, modalidad: '', cant: g.modelos.length,
      modelo: this.modelos(g.modelos.filter((m) => m.modelo)) || '—', mens: null, total: null, vendedor: '', anterior: false, cuenta: true,
      entrega: { estado: 'devuelto', fecha: g.f, texto: `Recibido ${this.ddmm(g.f)}`, os: '' }, estado: '', nota: '', fecha: this.dia(g.f),
    }));
  },

  // ── informe ─────────────────────────────────────────────────────────────
  armar({ mes, contratos = [], gestiones = [], ordenes = {}, logs = [], usuarios = {} }) {
    const sec = Object.fromEntries(this.SECCIONES.map(([k]) => [k, []]));
    const ordenesLista = Object.entries(ordenes).map(([id, o]) => ({ id, ...o }));
    const porContrato = new Map(), porGestion = new Map();
    for (const o of ordenesLista) {
      const c = o.contrato && o.contrato.contrato_doc_id; if (c) (porContrato.get(c) || porContrato.set(c, []).get(c)).push(o);
      const g = o.gestion && o.gestion.id; if (g) (porGestion.get(g) || porGestion.set(g, []).get(g)).push(o);
    }
    for (const c of contratos) {
      const tipo = `${c.codigo_tipo || ''} ${c.contrato_id || ''}`;
      if (c.deleted || this.CONTRATO_FUERA.includes(c.estado) || /(^| )REEMP/i.test(tipo)) continue;
      const f = this.filaContrato(c, porContrato.get(c.id) || [], usuarios, mes);
      if (!f) continue;
      f.estado = c.estado || '';
      const k = /(^| )TEMP/i.test(tipo) ? 'temporales' : /renov/i.test(c.accion || '') ? 'renovaciones' : 'activaciones';
      sec[k].push(f);
    }
    const destino = { aumento: 'activaciones', demo: 'demos', reemplazo: 'reemplazos', baja: 'cancelaciones' };
    for (const g of gestiones) {
      const k = destino[g.tipo]; if (!k) continue;
      const progIds = new Set([...((g.ordenes && g.ordenes.programacion_ids) || []), (g.ordenes && g.ordenes.programacion_id)].filter(Boolean));
      const ords = [...(porGestion.get(g.id) || []), ...ordenesLista.filter((o) => progIds.has(o.id) && !(o.gestion && o.gestion.id === g.id))];
      const f = this.filaGestion(g, ords, usuarios, mes);
      if (f) sec[k].push(f);
    }
    const bajas = this.bajasPoc(logs, mes);
    sec.mora = bajas.mora; sec.otras_bajas = bajas.otras_bajas;
    sec.devoluciones = this.devoluciones(logs, mes);

    const avisos = [];
    const secciones = this.SECCIONES.map(([clave, titulo, nota]) => {
      const filas = sec[clave].sort((a, b) => (b.cuenta - a.cuenta) || String(a.fecha).localeCompare(String(b.fecha)) || String(a.cliente).localeCompare(String(b.cliente)));
      const total = filas.filter((f) => f.cuenta).reduce((s, f) => s + (f.cant || 0), 0);
      const pendientes = filas.filter((f) => !f.cuenta).reduce((s, f) => s + (f.cant || 0), 0);
      const siguen = (clave === 'mora' || clave === 'otras_bajas') ? filas.reduce((s, f) => s + (f.siguen || 0), 0) : null;
      const reconectados = clave === 'mora' ? filas.reduce((s, f) => s + (f.reconectados || 0), 0) : null;
      for (const f of filas) {
        if (f.entrega.estado === 'oficina') avisos.push(`${f.numero || f.cliente} (${f.cliente}): ${f.entrega.texto.toLowerCase()}; la entrega al cliente no está registrada.`);
        if (f.origen === 'gestion' && f.tipo === 'aumento' && f.entrega.estado === 'entregado' && /firma|aprobar/i.test(f.estado)) {
          avisos.push(`${f.numero}: entregado pero la gestión sigue «${f.estado.toLowerCase()}».`);
        }
      }
      return { clave, titulo, nota, filas, total, pendientes: clave === 'mora' ? 0 : pendientes, siguen, reconectados };
    });
    return { mes, secciones, avisos };
  },

  // Filas para Excel, con el mismo orden de columnas que el informe de Recepción.
  aExcel(inf) {
    const fmtMens = (m) => m == null ? '' : Array.isArray(m) ? m.join(' / ') : m;
    const aoa = [['Descripción', 'Número', 'Entrega', 'Cliente', 'Modalidad', 'Cant', 'Modelo', 'Mens.', 'Total', 'Vendedor', 'Estado', 'Nota']];
    for (const s of inf.secciones) {
      aoa.push([s.titulo.toUpperCase()]);
      for (const f of s.filas) {
        aoa.push([s.titulo, f.numero, f.entrega.texto, f.cliente, f.modalidad, f.cant, f.modelo, fmtMens(f.mens),
          f.total == null ? '' : f.total, f.vendedor, f.estado, [f.cuenta ? '' : 'No suma: ', f.nota].join('').trim()]);
      }
      aoa.push(['', '', '', '', 'TOTAL', s.total, s.pendientes ? `+ ${s.pendientes} pendientes`
        : s.reconectados ? `${s.reconectados} reconectados en el mes, no cuentan` : s.siguen != null ? `${s.siguen} siguen al cierre` : '']);
      aoa.push([]);
    }
    return aoa;
  },
};

if (typeof window !== 'undefined') window.InformeActivaciones = InformeActivaciones;
if (typeof module !== 'undefined') module.exports = InformeActivaciones;

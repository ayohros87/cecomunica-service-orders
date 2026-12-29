/* =============================================================
   GESTIONES — expedientes de operación por CLIENTE a nivel serial
   (Ola 1, docs/ARQUITECTURA_GESTIONES_POR_CLIENTE_2026-08-25.md).

   Una gestión opera sobre seriales concretos del cliente y puede
   cruzar contratos: el contrato queda como envoltura de facturación
   y cada ítem lleva su propio contrato_doc_id. Los efectos sobre el
   contrato (baja_cancelado, órdenes, linaje reemplaza_a) los derivan
   Cloud Functions a partir de la gestión — nunca el navegador.

   V1 (Ola 1): fundación — correlativo, crear, listar, contadores.
   Los wizards de reemplazo/demo y los triggers llegan en la Ola 2;
   baja/aumento/devolución/cambio_serial en las Olas 3–5.
   ============================================================= */

const GestionesService = {
  COL: 'gestiones',

  // tipo → { prefijo del correlativo, label }
  TIPOS: {
    reemplazo:     { prefijo: 'GR', label: 'Reemplazo' },
    demo:          { prefijo: 'GD', label: 'Demo' },
    baja:          { prefijo: 'GB', label: 'Baja de equipos' },
    aumento:       { prefijo: 'GA', label: 'Aumento de equipos' },
    devolucion:    { prefijo: 'GV', label: 'Devolución' },
    cambio_serial: { prefijo: 'GC', label: 'Cambio de serial' },
  },

  // Estados del expediente. No todos aplican a todos los tipos (en_demo /
  // retorno son de demo); la máquina fina por tipo la validan los triggers.
  ESTADOS: {
    pendiente_aprobacion: 'Pendiente de aprobación',
    // Reemplazo por DAÑO aprobado con cargo (2026-09-25): la cotización de la
    // reposición está con el cliente; bodega no asigna hasta que acepte.
    pendiente_cliente:    'Esperando que el cliente acepte el cobro',
    pendiente_firma:      'Esperando firma del cliente',
    pendiente_bodega:     'Pendiente de bodega',
    en_proceso:           'En proceso',
    en_demo:              'En demo',
    retorno:              'En retorno',
    cerrada:              'Cerrada',
    anulada:              'Anulada',
  },
  ABIERTAS: ['pendiente_aprobacion', 'pendiente_cliente', 'pendiente_firma', 'pendiente_bodega', 'en_proceso', 'en_demo', 'retorno'],

  // Anexo de aumento DORMIDO (Alberto, 2-oct-2026): a los 45 días de aprobado
  // sin la firma del cliente el cron caduca su enlace y lo marca; el estado
  // sigue 'pendiente_firma'. No es trámite de la cuenta ni cola de bodega;
  // lo reactiva el vendedor. Espejo de functions/src/domain/contratoDormido.js.
  dormida(g) { return g?.dormido === true && g?.estado === 'pendiente_firma'; },
  enTramite(g) { return this.ABIERTAS.includes(g?.estado) && !this.dormida(g); },

  // ¿Reemplazo por daño causado por el cliente? ¿Se le cobra? (la cortesía
  // aprobada sin cargo sigue siendo por daño, pero no cobra).
  esReposicionDano(g) { return g?.tipo === 'reemplazo' && g?.causa === 'dano_cliente'; },
  cobraCargo(g) { return this.esReposicionDano(g) && g?.cobro?.requiere === true; },

  tipoLabel(t)   { return this.TIPOS[t]?.label || t || '—'; },
  estadoLabel(e) { return this.ESTADOS[e] || e || '—'; },

  // Sello YYYYMMDD en hora LOCAL — mismo criterio (y misma trampa evitada)
  // que el correlativo de contratos: nada de toISOString()/UTC.
  _fechaStr(d = new Date()) {
    const p2 = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}`;
  },

  // GR20260826-01: reserva atómica en contadores/gestiones_{PREF}_{YYYYMMDD}
  // (patrón reservarSufijo de contratosService; colección nueva → sin piso).
  async reservarId(tipo) {
    const meta = this.TIPOS[tipo];
    if (!meta) throw new Error(`Tipo de gestión desconocido: ${tipo}`);
    const db = firebase.firestore();
    const fechaStr = this._fechaStr();
    const ref = db.collection('contadores').doc(`gestiones_${meta.prefijo}_${fechaStr}`);
    const seq = await db.runTransaction(async (t) => {
      const snap = await t.get(ref);
      const siguiente = (snap.exists ? Number(snap.data().seq || 0) : 0) + 1;
      t.set(ref, {
        seq: siguiente,
        prefijo: meta.prefijo,
        fecha: fechaStr,
        actualizado_en: firebase.firestore.FieldValue.serverTimestamp(),
      }, { merge: true });
      return siguiente;
    });
    return `${meta.prefijo}${fechaStr}-${String(seq).padStart(2, '0')}`;
  },

  // Crea el expediente. `data` trae tipo, cliente_id, cliente_nombre, items[],
  // origen, y lo específico del tipo. El doc-ID ES el correlativo legible.
  // Todos los items deben ser del MISMO cliente — el candado real está en la
  // regla y lo reforzarán los triggers; aquí se valida para fallar temprano.
  // `opts.id`: correlativo YA reservado con reservarId() — permite subir
  // anexos (la carta de baja) ANTES del create, para que el correo del
  // trigger onCreate ya los vea.
  async crear(data, { id: idReservado = null } = {}) {
    const db = firebase.firestore();
    const user = firebase.auth().currentUser;
    if (!data?.tipo || !this.TIPOS[data.tipo]) throw new Error('Tipo de gestión inválido');
    if (!data?.cliente_id) throw new Error('La gestión necesita cliente_id');

    const id = idReservado || await this.reservarId(data.tipo);
    const doc = {
      tipo: data.tipo,
      estado: data.estado || 'pendiente_bodega',
      cliente_id: data.cliente_id,
      cliente_nombre: data.cliente_nombre || '',
      origen: data.origen || { tipo: 'vendedor' },
      items: Array.isArray(data.items) ? data.items : [],
      // Además de los contratos de los ítems, una terminación total afecta a
      // TODOS sus contratos aunque no tengan fichas en el pool (renovación sin
      // equipo, custodia): sin esta unión, derivarBajaContrato jamás corría
      // para ellos y quedaban vigentes en silencio.
      contratos_afectados: Array.from(new Set([
        ...(data.items || []).map(i => i.contrato_doc_id).filter(Boolean),
        ...(Array.isArray(data.terminacion_total_de) ? data.terminacion_total_de : []),
      ])),
      ordenes: {},
      cierre: data.cierre || {},
      notas: data.notas || '',
      responsable_uid: user?.uid || null,
      responsable_email: user?.email || null,
      fecha_solicitud: firebase.firestore.FieldValue.serverTimestamp(),
      deleted: false,
      ...(data.demo ? { demo: data.demo } : {}),
      ...(data.aumento ? { aumento: data.aumento } : {}),
      // Estampa de regularización (plan 2026-09-08): la gestión nace sobre una
      // cuenta con deuda → queda dicho en el expediente, el correo y el aviso
      // a facturación. Nunca bloquea. Lo arma Regularizacion.estampa().
      ...(data.cuenta_regularizacion ? { cuenta_regularizacion: data.cuenta_regularizacion } : {}),
      ...(data.aprobacion ? { aprobacion: data.aprobacion } : {}),
      // Reemplazo: por qué se reemplaza (2026-09-25). 'dano_cliente' trae la
      // prueba (`dano.fotos`) y el cobro por decidir; 'falla' es el de siempre.
      ...(data.causa ? { causa: data.causa } : {}),
      ...(data.dano ? { dano: data.dano } : {}),
      ...(data.cobro ? { cobro: data.cobro } : {}),
      // Baja: la penalidad estimada y la fecha global viajan en el MISMO create
      // para que el correo de aprobación (trigger onCreate) ya traiga el desglose.
      ...(data.penalidad_estimada ? { penalidad_estimada: data.penalidad_estimada } : {}),
      ...(data.fecha_fin_facturacion ? { fecha_fin_facturacion: data.fecha_fin_facturacion } : {}),
      ...(data.motivo_codigo ? { motivo_codigo: data.motivo_codigo } : {}),
      // Carta del cliente subida ANTES del create (con el id reservado): así
      // el correo de aprobación del trigger onCreate ya la ve adjunta.
      ...(data.carta_path ? {
        carta_path: data.carta_path,
        carta_at: firebase.firestore.FieldValue.serverTimestamp(),
        carta_por: user?.email || null,
      } : {}),
      // Baja: terminación total de contrato(s), fecha de la nota del cliente,
      // término elegido y manejo de depósito (heredados de enmiendas).
      ...(Array.isArray(data.terminacion_total_de) && data.terminacion_total_de.length
        ? { terminacion_total_de: data.terminacion_total_de } : {}),
      ...(data.fecha_nota_cliente ? { fecha_nota_cliente: data.fecha_nota_cliente } : {}),
      ...(data.termino ? { termino: data.termino } : {}),
      ...(data.deposito ? { deposito: data.deposito } : {}),
    };
    await db.collection(this.COL).doc(id).set(doc);
    await this.registrarEvento(id, 'crear', `Gestión creada (${this.tipoLabel(data.tipo)})`);
    return id;
  },

  // Bitácora append-only del expediente.
  async registrarEvento(gestionId, accion, detalle) {
    const db = firebase.firestore();
    const user = firebase.auth().currentUser;
    try {
      await db.collection(this.COL).doc(gestionId).collection('eventos').add({
        accion,
        detalle: detalle || '',
        at: firebase.firestore.FieldValue.serverTimestamp(),
        por_uid: user?.uid || null,
        por_email: user?.email || null,
      });
    } catch (e) {
      console.warn('[gestiones] evento no registrado:', e?.message || e);
    }
  },

  async get(id) {
    const snap = await firebase.firestore().collection(this.COL).doc(id).get();
    return snap.exists ? { id: snap.id, ...snap.data() } : null;
  },

  // Todas las gestiones de un cliente (el eje del Centro de gestión).
  // Ordena en cliente para no exigir índice compuesto todavía.
  async listarPorCliente(clienteId, { limit = 100 } = {}) {
    const db = firebase.firestore();
    const snap = await db.collection(this.COL)
      .where('cliente_id', '==', clienteId)
      .limit(limit)
      .get();
    const out = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    out.sort((a, b) => (b.fecha_solicitud?.toMillis?.() || 0) - (a.fecha_solicitud?.toMillis?.() || 0));
    return out;
  },

  // Bandeja global por estado (o abiertas si no se pasa). Las abiertas se
  // filtran EN EL SERVIDOR: sin filtro, el limit se comía por orden de doc-ID
  // (GA… < GB… < GR…) y con >limit gestiones los reemplazos abiertos
  // desaparecían mientras aumentos viejos cerrados llenaban la página.
  async listar({ estado = null, limit = 200 } = {}) {
    const db = firebase.firestore();
    let q = db.collection(this.COL);
    q = estado ? q.where('estado', '==', estado) : q.where('estado', 'in', this.ABIERTAS);
    const snap = await q.limit(limit).get();
    const out = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    out.sort((a, b) => (b.fecha_solicitud?.toMillis?.() || 0) - (a.fecha_solicitud?.toMillis?.() || 0));
    return out;
  },

  // ── ARCHIVO (2026-09-09) ───────────────────────────────────────────────
  // Buscar en TODO el histórico, no solo en lo abierto ni solo dentro de un
  // cliente. Era el hueco real del sistema: nadie podía contestar "¿en qué
  // gestión salió el serial 8J4K02245?" ni "dame las bajas de agosto" sin
  // abrir cliente por cliente en el Centro.
  //
  // Reparto de trabajo, igual que la lista de contratos: el SERVIDOR filtra lo
  // que tiene índice (tipo, estado, rango de fechas) y el navegador filtra por
  // texto sobre lo que ya bajó. Las dos excepciones que sí van al servidor son
  // las que un archivo tiene que resolver exacto:
  //   · un correlativo (GR20260909-02) → lectura directa del documento;
  //   · un serial → array-contains sobre `seriales_norm`, que denormaliza el
  //     backfill (scripts/backfill-gestiones-archivo.js) y mantiene el trigger.
  //
  // `desde`/`hasta` son Date (o null). `hasta` se estira al final del día: el
  // usuario que escribe 30-sep quiere el 30 de septiembre incluido.
  async buscar({ texto = '', tipo = null, soloAbiertas = false, desde = null, hasta = null, limit = 200 } = {}) {
    const db = firebase.firestore();
    const txt = (texto || '').trim();

    // 1) ¿Es un correlativo? El doc-ID ES el número — una sola lectura.
    if (/^G[RDBAVC]\d{8}-\d+$/i.test(txt)) {
      const g = await this.get(txt.toUpperCase());
      return g && !g.deleted ? [g] : [];
    }

    let q = db.collection(this.COL).where('deleted', '==', false);

    // 2) ¿Es un serial? El pool ya normaliza igual (Serial.norm).
    const serial = window.Serial ? Serial.norm(txt) : txt.toUpperCase();
    const pareceSerial = txt.length >= 5 && !txt.includes(' ') && /\d/.test(txt) && /^[A-Za-z0-9-]+$/.test(txt);
    if (pareceSerial) q = q.where('seriales_norm', 'array-contains', serial);

    if (tipo) q = q.where('tipo', '==', tipo);
    else if (soloAbiertas) q = q.where('estado', 'in', this.ABIERTAS);

    if (desde) q = q.where('fecha_solicitud', '>=', desde);
    if (hasta) {
      const fin = new Date(hasta);
      fin.setHours(23, 59, 59, 999);
      q = q.where('fecha_solicitud', '<=', fin);
    }

    const snap = await q.orderBy('fecha_solicitud', 'desc').limit(limit).get();
    let out = snap.docs.map(d => ({ id: d.id, ...d.data() }));

    // 3) Filtro local por texto (cliente, responsable, notas). No sustituye a
    // las dos búsquedas exactas de arriba: acota lo que ya está en pantalla.
    if (txt && !pareceSerial) {
      const t = txt.toLowerCase();
      out = out.filter(g =>
        (g.cliente_nombre || '').toLowerCase().includes(t)
        || (g.id || '').toLowerCase().includes(t)
        || (g.responsable_email || '').toLowerCase().includes(t)
        || (g.contratos_afectados || []).some(c => String(c).toLowerCase().includes(t)));
    }
    // `tipo` y `soloAbiertas` juntos: el índice solo puede con uno de los dos
    // (el otro es una igualdad más sobre el mismo rango), así que el segundo
    // se aplica aquí.
    if (tipo && soloAbiertas) out = out.filter(g => this.ABIERTAS.includes(g.estado));
    return out;
  },

  // Bitácora del expediente para el archivo (subcolección append-only que
  // escribe registrarEvento). Orden cronológico: el archivo se lee como una
  // historia, de arriba hacia abajo.
  async eventos(gestionId, { limit = 50 } = {}) {
    const snap = await firebase.firestore().collection(this.COL).doc(gestionId)
      .collection('eventos').limit(limit).get();
    const out = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    out.sort((a, b) => (a.at?.toMillis?.() || 0) - (b.at?.toMillis?.() || 0));
    return out;
  },

  // Aprobación de la excepción por servicio al cliente (propio sin garantía,
  // decisión 2026-08-26 §8.1). Solo administrador — la regla de UI la valida
  // la página; el trigger onGestionWrite manda el correo a bodega al aprobar.
  // `cambioModelo` (2026-11-27): si el vendedor pidió OTRO modelo que el del
  // saliente, aprobar exige decir qué pasa con la tarifa — { tarifa, nota }.
  // Queda en `cambio_modelo_pedido.{serial saliente}` y, al asignar bodega ese
  // modelo, el servidor la hereda sin volver a preguntar.
  async aprobar(gestionId, { cambioModelo = null } = {}) {
    const user = firebase.auth().currentUser;
    const g = await this.get(gestionId);
    const pedidos = this.cambiosPedidos(g);
    const extra = {};
    if (pedidos.length) {
      const { tarifa, nota = '' } = cambioModelo || {};
      if (!['se_mantiene', 'se_ajusta'].includes(tarifa)) throw new Error('Este reemplazo cambia de modelo: indica qué pasa con la tarifa.');
      if (tarifa === 'se_ajusta' && !String(nota).trim()) throw new Error('Escribe la nota del ajuste.');
      const dec = {
        estado: 'aprobado', tarifa, nota: String(nota).trim() || null,
        decidido_por_uid: user?.uid || null, decidido_por_email: user?.email || null,
        decidido_at: firebase.firestore.FieldValue.serverTimestamp(),
      };
      extra.cambio_modelo_pedido = Object.fromEntries(pedidos.map(p => [p.clave,
        { saliente: p.saliente, de: p.de, de_id: p.de_id, a: p.a, a_id: p.a_id, ...dec }]));
    }
    // `cierre.aprobacion` no es condición de cierre en reemplazo/demo (la
    // compuerta va ANTES de bodega, no al final), pero sí deja el paso dado en
    // el expediente: sin él, el checklist tenía que adivinarlo por el estado.
    // El `motivo` con el que nació la gestión se conserva — dice QUÉ se
    // aprobó, y el correo del trigger se escribe distinto según cuál sea.
    await firebase.firestore().collection(this.COL).doc(gestionId).update({
      estado: 'pendiente_bodega',
      'cierre.aprobacion': true,
      aprobacion: {
        requiere: true,
        ...(g?.aprobacion?.motivo ? { motivo: g.aprobacion.motivo } : {}),
        aprobado_por_uid: user?.uid || null,
        aprobado_por_email: user?.email || null,
        at: firebase.firestore.FieldValue.serverTimestamp(),
      },
      ...extra,
    });
    const cm = pedidos.length
      ? ` CON CAMBIO DE MODELO (${pedidos.map(p => `${p.saliente}: ${p.de || '—'} → ${p.a || '—'}`).join('; ')}) — `
        + `tarifa: ${cambioModelo.tarifa === 'se_ajusta' ? 'se ajusta' : 'se mantiene'}${cambioModelo.nota ? ` (${String(cambioModelo.nota).trim()})` : ''}.`
      : '';
    await this.registrarEvento(gestionId, 'aprobar', `Gestión aprobada${cm} — pasa a Bodega para asignar seriales.`);
  },

  // Mismo criterio que lib/gestiones.cambiosPedidos del servidor: el vendedor
  // pidió un modelo de OTRA familia que el del radio que sale. Clave = serial
  // saliente normalizado.
  cambiosPedidos(g) {
    if (g?.tipo !== 'reemplazo') return [];
    const out = [];
    for (const it of (g.items || [])) {
      const saliente = String(it?.serial_saliente || '').trim();
      const aId = it?.modelo_solicitado_id || null;
      const a = String(it?.modelo_solicitado || '').trim();
      if (!saliente || (!aId && !a) || (!it.modelo_id && !it.modelo)) continue;
      if (EquiposPoolService._mismoModelo({ modelo_id: aId, modelo_label: a }, it.modelo_id || null, it.modelo || '')) continue;
      out.push({ clave: EquiposPoolService.normalizarSerial(saliente), saliente,
        de: String(it.modelo || '').trim(), de_id: it.modelo_id || null, a, a_id: aId });
    }
    return out;
  },

  // CAMBIO DE MODELO en un reemplazo (2026-09-29). Bodega puso un radio de
  // otra familia y el servidor devolvió la gestión a administración
  // (`cambio_modelo[serial].estado = 'pendiente'`). Decidir es sacarla de
  // pendiente_aprobacion: aprobada → la OS de programación sale sola;
  // rechazada → bodega recibe el aviso de poner otro radio. `tarifa` dice qué
  // pasa con el precio del cliente: 'se_mantiene' o 'se_ajusta' (el ajuste se
  // hace aparte, con una gestión de Ajuste de tarifa; aquí queda la decisión).
  cambiosModeloPendientes(g) {
    return Object.entries(g?.cambio_modelo || {})
      .filter(([, d]) => d && d.estado === 'pendiente')
      .map(([clave, d]) => ({ clave, ...d }));
  },

  async decidirCambioModelo(gestionId, { aprobar, tarifa = null, nota = '' }) {
    const user = firebase.auth().currentUser;
    const g = await this.get(gestionId);
    const pend = this.cambiosModeloPendientes(g);
    if (!pend.length) throw new Error('Esta gestión no tiene un cambio de modelo esperando.');
    // Detectado TARDE (la gestión ya salió de aprobación: programada o
    // entregada): solo se decide la tarifa — el radio ya va o ya está con el
    // cliente, así que no hay rechazo ni cambia el estado.
    const tardio = g.estado !== 'pendiente_aprobacion';
    if (tardio && !aprobar) throw new Error('El radio ya salió: solo queda decidir la tarifa.');
    if (aprobar && !['se_mantiene', 'se_ajusta'].includes(tarifa)) throw new Error('Indica qué pasa con la tarifa.');
    if ((!aprobar || tarifa === 'se_ajusta') && !String(nota || '').trim()) throw new Error('Escribe el motivo.');
    const decision = {
      estado: aprobar ? 'aprobado' : 'rechazado',
      ...(aprobar ? { tarifa } : {}),
      nota: String(nota || '').trim() || null,
      decidido_por_uid: user?.uid || null,
      decidido_por_email: user?.email || null,
      decidido_at: firebase.firestore.FieldValue.serverTimestamp(),
    };
    const upd = tardio ? {} : { estado: 'pendiente_bodega' };
    pend.forEach(p => { upd[`cambio_modelo.${p.clave}`] = { ...(g.cambio_modelo[p.clave] || {}), ...decision }; });
    await firebase.firestore().collection(this.COL).doc(gestionId).update(upd);
    const que = pend.map(p => `${p.serial}: ${p.de || '—'} → ${p.a || '—'}`).join('; ');
    await this.registrarEvento(gestionId, 'cambio_modelo', aprobar
      ? `Cambio de modelo APROBADO (${que}). Tarifa: ${tarifa === 'se_mantiene' ? 'se mantiene' : 'se ajusta'}${decision.nota ? ` — ${decision.nota}` : ''}.${tardio ? ' (Decidido después de programado.)' : ' La OS de programación sale sola.'}`
      : `Cambio de modelo RECHAZADO (${que}): ${decision.nota}. Bodega debe asignar un radio del modelo aprobado.`);
  },

  // Reemplazo por DAÑO — aprobar CON CARGO (2026-09-25). Administración fija
  // el monto (parte del valor de reposición del catálogo) y la gestión queda
  // esperando al cliente: el trigger arma la cotización de la reposición y
  // Bodega NO recibe aviso hasta que el cliente la acepte.
  async aprobarConCargo(gestionId, monto) {
    const user = firebase.auth().currentUser;
    const g = await this.get(gestionId);
    const m = Math.round(Number(monto) * 100) / 100;
    if (!(m > 0)) throw new Error('El monto de la reposición tiene que ser mayor que cero');
    await firebase.firestore().collection(this.COL).doc(gestionId).update({
      estado: 'pendiente_cliente',
      'cierre.aprobacion': true,
      aprobacion: {
        requiere: true, motivo: g?.aprobacion?.motivo || 'propuesta_taller', decision: 'con_cargo',
        aprobado_por_uid: user?.uid || null, aprobado_por_email: user?.email || null,
        at: firebase.firestore.FieldValue.serverTimestamp(),
      },
      cobro: {
        ...(g?.cobro || {}),
        requiere: true,
        monto: m,
        estado: 'por_cotizar',
        aprobado_por_email: user?.email || null,
      },
    });
    await this.registrarEvento(gestionId, 'aprobar_con_cargo',
      `Aprobado CON CARGO: $${m.toFixed(2)} + ITBMS si aplica. Se arma la cotización de la reposición; Bodega espera a que el cliente acepte.`);
  },

  // Reemplazo por DAÑO — aprobar SIN cargo, como cortesía (con motivo). Sigue
  // el camino de siempre: pasa a Bodega de una vez.
  async aprobarSinCargo(gestionId, motivo) {
    const user = firebase.auth().currentUser;
    const g = await this.get(gestionId);
    const mot = String(motivo || '').trim().slice(0, 300);
    if (mot.length < 5) throw new Error('Escribe por qué se repone sin cobrar');
    await firebase.firestore().collection(this.COL).doc(gestionId).update({
      estado: 'pendiente_bodega',
      'cierre.aprobacion': true,
      aprobacion: {
        requiere: true, motivo: g?.aprobacion?.motivo || 'propuesta_taller', decision: 'cortesia',
        aprobado_por_uid: user?.uid || null, aprobado_por_email: user?.email || null,
        at: firebase.firestore.FieldValue.serverTimestamp(),
      },
      cobro: {
        ...(g?.cobro || {}),
        requiere: false,
        estado: 'cortesia',
        cortesia: { motivo: mot, por_email: user?.email || null },
      },
    });
    await this.registrarEvento(gestionId, 'aprobar_cortesia', `Aprobado SIN cargo (cortesía): ${mot}`);
  },

  // Anular el expediente (nunca se borra). Vale para rechazar una excepción o
  // cancelar una gestión que no avanzó.
  async anular(gestionId, motivo) {
    // Motivo obligatorio, como al anular un contrato (auditoría UX
    // 2026-09-28): se guardaba '' y el expediente no decía por qué.
    motivo = String(motivo || '').trim();
    if (!motivo) throw new Error('Indica el motivo de la anulación');
    const user = firebase.auth().currentUser;
    await firebase.firestore().collection(this.COL).doc(gestionId).update({
      estado: 'anulada',
      anulada_motivo: motivo,
      anulada_por_uid: user?.uid || null,
      anulada_at: firebase.firestore.FieldValue.serverTimestamp(),
    });
    await this.registrarEvento(gestionId, 'anular', motivo ? `Anulada: ${motivo}` : 'Anulada.');
  },

  // Anexo DORMIDO (Alberto, 5-oct-2026; window.AnexoDormido): RETENER los
  // equipos 30 días más con motivo y fecha probable de firma. Rules:
  // esRetenerAnexoDormido (la segunda retención, solo administración).
  async retenerDormido(g, { motivo, fechaFirma }) {
    motivo = String(motivo || '').trim().slice(0, 300);
    if (motivo.length < 5) throw new Error('Escribe por qué se retienen los equipos');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fechaFirma || ''))) throw new Error('Indica la fecha probable de firma');
    const user = firebase.auth().currentUser;
    const hasta = AnexoDormido.retenerHasta(g);
    const n = AnexoDormido.retenciones(g) + 1;
    await firebase.firestore().collection(this.COL).doc(g.id).update({
      dormido_retencion: {
        n, motivo, fecha_firma: fechaFirma,
        por_uid: user?.uid || null, por_email: user?.email || null,
        at: firebase.firestore.FieldValue.serverTimestamp(),
      },
      dormido_retener_hasta: firebase.firestore.Timestamp.fromDate(hasta),
    });
    await this.registrarEvento(g.id, 'retener',
      `Equipos retenidos${n > 1 ? ` (retención ${n})` : ''} hasta el ${AnexoDormido.fecha(hasta)}: ${motivo} · firma probable ${fechaFirma.split('-').reverse().join('/')}`);
    return hasta;
  },

  // SOLTAR los equipos de un anexo dormido = anularlo con motivo. La
  // anulación de siempre (onGestionWrite → limpiarAnulacion) libera los radios
  // y elimina la orden de programación sin trabajar. Rules: esSoltarAnexoDormido.
  async soltarDormido(g, motivo) {
    motivo = String(motivo || '').trim().slice(0, 300);
    if (motivo.length < 5) throw new Error('Escribe por qué se sueltan los equipos');
    const user = firebase.auth().currentUser;
    const ahora = firebase.firestore.FieldValue.serverTimestamp();
    await firebase.firestore().collection(this.COL).doc(g.id).update({
      estado: 'anulada',
      anulada_motivo: motivo,
      anulada_por_uid: user?.uid || null,
      anulada_at: ahora,
      dormido_soltado: { modo: 'manual', por_uid: user?.uid || null, por_email: user?.email || null, at: ahora },
    });
    await this.registrarEvento(g.id, 'anular', `Equipos soltados (anexo dormido): ${motivo}`);
  },

  /* ── Corregir / anular un expediente que todavía no surtió efecto ── */

  // Estados en los que la gestión sigue BLANDA: nada se aplicó al contrato,
  // bodega no asignó seriales y no hay orden de servicio dando vueltas.
  EDITABLES: ['pendiente_aprobacion', 'pendiente_cliente', 'pendiente_firma', 'pendiente_bodega'],

  // Devuelve { ok, motivo }: la página DICE por qué no se puede en vez de
  // esconder el botón (misma decisión que el editor de contratos, 2026-09-09).
  // Se corrige una cantidad, un precio, una fecha o un motivo mal puestos sin
  // tener que anular y volver a crear la gestión — pero solo mientras nadie
  // haya actuado sobre ella.
  puedeEditarse(g) {
    if (!g) return { ok: false, motivo: 'Expediente no encontrado.' };
    if (g.estado === 'cerrada') return { ok: false, motivo: 'La gestión ya está cerrada.' };
    if (g.estado === 'anulada') return { ok: false, motivo: 'La gestión está anulada.' };
    if (!this.EDITABLES.includes(g.estado)) {
      return { ok: false, motivo: `Ya está ${this.estadoLabel(g.estado).toLowerCase()}: sus efectos están regados en contratos y órdenes. Anúlala si hay que rehacerla.` };
    }
    if (g.cierre?.derivacion === true) return { ok: false, motivo: 'Las líneas ya se aplicaron al contrato.' };
    if (g.cierre?.asignacion === true || g.ordenes?.programacion_id) {
      return { ok: false, motivo: 'Bodega ya asignó los seriales y salió la orden de programación.' };
    }
    if (g.cierre?.entrega === true) return { ok: false, motivo: 'Los equipos ya se entregaron.' };
    // En un CAMBIO DE SERIAL, `serial_nuevo` no prueba que bodega actuó: quien
    // abre la corrección puede proponer el serial real si lo tiene a mano
    // (Alberto 2026-09-15). Ahí la prueba es `cierre.asignacion`, que estampa
    // el trigger al aplicar la corrección — y ya se comprobó arriba.
    if ((g.aumento?.seriales_asignados || []).length || (g.demo?.seriales_asignados || []).length
        || (g.tipo !== 'cambio_serial' && (g.items || []).some(it => it.serial_nuevo))) {
      return { ok: false, motivo: 'Bodega ya asignó seriales a esta gestión — anúlala si hay que rehacerla.' };
    }
    if (g.firma_solicitud_estado === 'pendiente') {
      return { ok: false, motivo: 'El anexo está en manos del cliente para firma digital: retira el enlace primero.' };
    }
    if (g.anexo_firmado_path || g.anexo_firma_digital) return { ok: false, motivo: 'El anexo ya está firmado por el cliente.' };
    return { ok: true, motivo: '' };
  },

  // Anular: administración y gerencia siempre (mientras no esté cerrada,
  // anulada o entregada). Quien la creó puede anular LA SUYA mientras siga
  // blanda — antes, equivocarse al crearla dejaba al vendedor sin salida.
  puedeAnularse(g, { rol, uid } = {}) {
    if (!g) return { ok: false, motivo: 'Expediente no encontrado.' };
    if (['cerrada', 'anulada'].includes(g.estado)) {
      return { ok: false, motivo: `La gestión ya está ${this.estadoLabel(g.estado).toLowerCase()}.` };
    }
    if (g.cierre?.entrega === true) {
      return { ok: false, motivo: 'Los equipos ya se entregaron: lo físico no se deshace anulando.' };
    }
    if (['administrador', 'gerente'].includes(rol)) return { ok: true, motivo: '' };
    if (['vendedor', 'recepcion'].includes(rol) && uid && g.responsable_uid === uid) {
      if (!this.EDITABLES.includes(g.estado) || g.cierre?.derivacion === true || g.cierre?.asignacion === true) {
        return { ok: false, motivo: 'La gestión ya está en proceso — pídele a administración o gerencia que la anule.' };
      }
      return { ok: true, motivo: '' };
    }
    return { ok: false, motivo: 'Solo administración o gerencia puede anular una gestión que no creaste.' };
  },

  // Escribe la corrección. `cambios` viene con las claves del tipo (rutas con
  // punto incluidas: 'aumento.lineas', 'demo.finalidad'…); el estado NUNCA se
  // toca aquí. `resumen` es lo que queda dicho en la bitácora.
  async editar(gestionId, cambios, resumen) {
    const user = firebase.auth().currentUser;
    const chk = this.puedeEditarse(await this.get(gestionId));
    if (!chk.ok) throw new Error(chk.motivo);
    await firebase.firestore().collection(this.COL).doc(gestionId).update({
      ...cambios,
      editada: {
        at: firebase.firestore.FieldValue.serverTimestamp(),
        por_uid: user?.uid || null,
        por_email: user?.email || null,
      },
    });
    await this.registrarEvento(gestionId, 'editar', resumen || 'Expediente corregido antes de surtir efecto.');
  },

  // Retirar un enlace de firma que el cliente TODAVÍA no firmó — el mismo
  // gesto que en el contrato (2026-09-09, Alberto). La solicitud pasa a
  // 'cancelado' (quien abra el enlace verá "no válido") y el anexo vuelve a
  // poder corregirse; para firmar hay que mandar uno nuevo, con la copia al
  // día. Si el cliente firma en ese mismo instante, la regla ya no acepta
  // pendiente→cancelado y esto falla ruidosamente en vez de dejar el
  // expediente diciendo una cosa y la solicitud otra.
  async retirarEnlaceFirma(gestionId) {
    const g = await this.get(gestionId);
    if (!g) throw new Error('Expediente no encontrado.');
    if (g.cierre?.firma === true || g.anexo_firma_digital || g.anexo_firmado_path) {
      throw new Error('El anexo ya está firmado: el enlace no se retira.');
    }
    if (g.firma_solicitud_estado === 'validacion') {
      throw new Error('El cliente ya firmó y falta validar al firmante — no hay enlace que retirar.');
    }
    if (g.firma_solicitud_estado !== 'pendiente' || !g.firma_solicitud_id) {
      throw new Error('Este anexo no tiene un enlace de firma pendiente.');
    }
    const db = firebase.firestore();
    // La solicitud PRIMERO: es la que le sirve al cliente.
    await db.collection('firma_solicitudes').doc(g.firma_solicitud_id).update({ estado: 'cancelado' });
    await db.collection(this.COL).doc(gestionId).update({ firma_solicitud_estado: 'cancelado' });
    await this.registrarEvento(gestionId, 'firma',
      'Enlace de firma retirado: el que se le envió al cliente deja de servir. El anexo vuelve a poder corregirse; para firmar hay que enviar uno nuevo.');
  },

  // Aprobación de una BAJA por serial (admin/gerente — UNA sola aprobación por
  // gestión aunque cruce contratos, decisión §8.10). El trigger deriva el fin
  // de facturación por contrato y crea la devolución por serial.
  async aprobarBaja(gestionId) {
    const user = firebase.auth().currentUser;
    await firebase.firestore().collection(this.COL).doc(gestionId).update({
      estado: 'en_proceso',
      'cierre.aprobacion': true,
      aprobacion: {
        requiere: true,
        aprobado_por_uid: user?.uid || null,
        aprobado_por_email: user?.email || null,
        at: firebase.firestore.FieldValue.serverTimestamp(),
      },
    });
    await this.registrarEvento(gestionId, 'aprobar',
      'Baja aprobada — el sistema deriva el fin de facturación por contrato y crea la devolución por serial.');
  },

  // Bodega asigna los seriales de un REEMPLAZO: reescribe items[] con
  // serial_nuevo/pool_doc_id_nuevo por ítem. El trigger detecta la asignación
  // completa, mueve el pool y crea la(s) OS de programación.
  // Reemplazo y cambio de serial comparten la forma (items[] con el serial que
  // entra), pero no la historia: uno sustituye un radio, el otro corrige lo
  // que quedó mal anotado. La bitácora tiene que decir cuál de los dos fue.
  async asignarItems(gestionId, items, { tipo = 'reemplazo' } = {}) {
    await firebase.firestore().collection(this.COL).doc(gestionId).update({ items });
    // Solo cuenta como asignado lo que trae serial: "asignó: X→—" se leía como
    // hecho en GR20260917-03 (BALBOA), que se guardó sin ningún serial.
    const sale = (i) => i.serial_saliente || i.serial || '—';
    const con = items.filter(i => String(i.serial_nuevo || '').trim());
    const sin = items.filter(i => !String(i.serial_nuevo || '').trim());
    const pares = con.map(i => `${sale(i)}→${i.serial_nuevo}`).join(', ');
    const faltan = sin.length ? `${con.length ? ' · ' : ''}sin serial todavía: ${sin.map(sale).join(', ')}` : '';
    await this.registrarEvento(gestionId, 'asignar', !con.length
      ? `Bodega guardó sin asignar ningún serial (pendientes: ${sin.map(sale).join(', ') || '—'}).`
      : tipo === 'cambio_serial'
        ? `Bodega confirmó el serial real contra el radio: ${pares}${faltan}`
        : `Bodega asignó: ${pares}${faltan}`);
  },

  // Bodega CORRIGE seriales que ya asignó (2026-09-16). Solo deja el pedido:
  // aplicar la corrección —gestión, sus órdenes y el pool— es de onGestionWrite,
  // que consume el pedido en una transacción. El navegador no toca tres sitios
  // a la vez: si se cae a la mitad, queda medio corregido y nadie sabe dónde.
  async pedirCorreccionSeriales(gestionId, pares) {
    const lista = (pares || [])
      .filter(p => p && String(p.anterior || '').trim() && String(p.nuevo || '').trim())
      .map(p => ({
        anterior: String(p.anterior).trim(),
        nuevo: String(p.nuevo).trim(),
        modelo: p.modelo || '',
        modelo_id: p.modelo_id || null,
      }));
    if (!lista.length) throw new Error('No hay seriales que corregir.');
    const user = firebase.auth().currentUser;
    await firebase.firestore().collection(this.COL).doc(gestionId).update({
      correccion_seriales_pendiente: {
        pares: lista,
        por_uid: user?.uid || null,
        por_email: user?.email || null,
        at: new Date().toISOString(),
      },
    });
  },

  // Bodega CIERRA un reemplazo con la orden por la que el radio ya salió
  // (2026-12-14): la venta facturada crea su propia orden y la gestión se
  // quedaba esperando a bodega. Solo deja el pedido; onGestionWrite valida y
  // escribe gestión y orden (functions/src/lib/cierrePorOrden.js).
  async pedirCierrePorOrden(gestionId, ordenId, pares) {
    const lista = (pares || [])
      .filter(p => p && String(p.saliente || '').trim() && String(p.entrante || '').trim())
      .map(p => ({ saliente: String(p.saliente).trim(), entrante: String(p.entrante).trim() }));
    if (!ordenId || !lista.length) throw new Error('Falta la orden o el radio que sustituye.');
    const user = firebase.auth().currentUser;
    await firebase.firestore().collection(this.COL).doc(gestionId).update({
      cierre_por_orden_pendiente: {
        orden_id: String(ordenId),
        pares: lista,
        por_uid: user?.uid || null,
        por_email: user?.email || null,
        at: new Date().toISOString(),
      },
    });
  },

  // Órdenes de PROGRAMACIÓN del cliente por las que el radio de un reemplazo
  // pudo haber salido: desde (casi) la creación de la gestión, sin otra
  // gestión dueña, con al menos un radio del modelo que se sustituye que no
  // haya cerrado ya otro reemplazo. También las de OTRO modelo cuando la orden
  // nombra al radio que se sustituye: la venta puede llevar un modelo distinto
  // (2026-12-28). Primero las que lo nombran; después, las más recientes.
  async ordenesParaCierre(g, gid) {
    if (!g?.cliente_id) return [];
    const ns = (s) => String(s || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    const nm = (s) => String(s || '').trim().toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/^(HYTERA|KENWOOD|MOTOROLA|INRICO|SONIM)\s+/, '').replace(/[^A-Z0-9]/g, '');
    const ms = (t) => (t?.toMillis ? t.toMillis() : (t ? new Date(t).getTime() : 0)) || 0;
    const t0 = ms(g.creado_at || g.created_at || g.fecha_creacion || g.aprobacion?.at);
    const desde = t0 ? t0 - 3 * 86400000 : Date.now() - 180 * 86400000;
    const ids = new Set(), noms = new Set();
    (g.items || []).forEach(it => {
      [it.modelo_id, it.modelo_solicitado_id].filter(Boolean).forEach(x => ids.add(x));
      [it.modelo, it.modelo_solicitado].filter(Boolean).forEach(x => noms.add(nm(x)));
    });
    const delModelo = (e) => (e.modelo_id && ids.has(e.modelo_id)) || noms.has(nm(e.modelo || e.MODEL));
    // Seriales que se sustituyen, y cuáles nombra un texto (como palabra entera).
    const salientes = (g.items || []).map(it => ns(it.serial_saliente || it.serial)).filter(s => s.length >= 6);
    const nombrados = (...txt) => {
      const palabras = new Set(txt.join(' ').toUpperCase().split(/[^A-Z0-9]+/));
      return salientes.filter(s => palabras.has(s));
    };
    const snap = await firebase.firestore().collection('ordenes_de_servicio').where('cliente_id', '==', g.cliente_id).get();
    const out = [];
    snap.forEach(d => {
      const o = d.data() || {};
      if (o.eliminado || !/^PROGRAMA/.test(String(o.tipo_de_servicio || '').toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, ''))) return;
      if (ms(o.fecha_creacion) < desde) return;
      if (o.gestion?.id && o.gestion.id !== gid) return;
      const tomados = new Set();
      Object.entries(o.reemplazos_absorbidos || {}).forEach(([g2, ab]) => {
        if (g2 === gid || !ab) return;
        [ab.entrante, ...(ab.pares || []).map(p => p?.entrante)].filter(Boolean).forEach(s => tomados.add(ns(s)));
      });
      const radios = (Array.isArray(o.equipos) ? o.equipos : [])
        .filter(e => e && !e.eliminado)
        .map(e => ({ serial: ns(e.numero_de_serie || e.serial || e.SERIAL), modelo: e.modelo || e.MODEL || '', del_modelo: delModelo(e), nombra: nombrados(e.observaciones || '') }))
        .filter(r => r.serial && !tomados.has(r.serial));
      const nombra = radios.length > 0 && (nombrados(o.observaciones || '').length > 0 || radios.some(r => r.nombra.length));
      if (!nombra && !radios.some(r => r.del_modelo)) return;
      out.push({ id: d.id, at: ms(o.fecha_creacion), estado: o.estado_reparacion || '', nota: o.contrato?.motivo_no_aplica || o.contrato?.contrato_id || '', nombra, radios });
    });
    return out.sort((a, b) => (b.nombra - a.nombra) || (b.at - a.at)).slice(0, 6);
  },

  // Bodega asigna los seriales de un DEMO.
  async asignarDemo(gestionId, seriales) {
    await firebase.firestore().collection(this.COL).doc(gestionId).update({
      'demo.seriales_asignados': seriales,
    });
    await this.registrarEvento(gestionId, 'asignar',
      `Bodega asignó al demo: ${seriales.map(s => s.serial).join(', ')}`);
  },

  // Sube la carta a Storage y devuelve su path — SIN tocar el doc. Sirve para
  // subirla ANTES del create (id reservado) y que el correo del onCreate ya
  // la vea; el flujo post-create usa subirCartaBaja, que además estampa el doc.
  async subirCartaArchivo(gestionId, file) {
    // Un PDF de WhatsApp/escáner llega sin file.type: se mira también el nombre.
    const tipo = file.type || (/\.pdf$/i.test(file.name) ? 'application/pdf' : '');
    const ext = /pdf$/i.test(tipo) ? 'pdf' : 'jpg';
    const path = `gestiones_anexos/${gestionId}/carta-baja-${Date.now()}.${ext}`;
    await firebase.storage().ref(path).put(file, { contentType: tipo });
    return path;
  },

  // Carta de solicitud del cliente para una BAJA (obligatoria, pedido
  // 2026-08-27) — misma bodega de anexos que el aumento firmado.
  async subirCartaBaja(gestionId, file) {
    const user = firebase.auth().currentUser;
    const path = await this.subirCartaArchivo(gestionId, file);
    await firebase.firestore().collection(this.COL).doc(gestionId).update({
      carta_path: path,
      carta_at: firebase.firestore.FieldValue.serverTimestamp(),
      carta_por: user?.email || null,
    });
    await this.registrarEvento(gestionId, 'carta', 'Carta de solicitud del cliente adjuntada.');
  },

  async urlAnexo(path) {
    return firebase.storage().ref(path).getDownloadURL();
  },

  /* ── Aumento por enmienda firmada (Ola 4, decisión §8.2) ── */

  // Aprobación COMERCIAL del aumento (admin/gerente) → queda esperando la
  // firma del cliente en el anexo.
  async aprobarAumento(gestionId) {
    const user = firebase.auth().currentUser;
    await firebase.firestore().collection(this.COL).doc(gestionId).update({
      estado: 'pendiente_firma',
      'cierre.aprobacion': true,
      aprobacion: {
        requiere: true,
        aprobado_por_uid: user?.uid || null,
        aprobado_por_email: user?.email || null,
        at: firebase.firestore.FieldValue.serverTimestamp(),
      },
    });
    await this.registrarEvento(gestionId, 'aprobar',
      'Aumento aprobado comercialmente — imprimir el anexo y recoger la firma del cliente.');
  },

  // Registra el anexo FIRMADO (sube el archivo a Storage y avanza el estado).
  // El trigger aplica entonces las líneas al contrato y avisa a Bodega.
  async registrarFirmaAumento(gestionId, file) {
    const user = firebase.auth().currentUser;
    // Un PDF de WhatsApp/escáner llega sin file.type: se mira también el nombre.
    const tipo = file.type || (/\.pdf$/i.test(file.name) ? 'application/pdf' : '');
    const ext = /pdf$/i.test(tipo) ? 'pdf' : 'jpg';
    const path = `gestiones_anexos/${gestionId}/anexo-firmado-${Date.now()}.${ext}`;
    await firebase.storage().ref(path).put(file, { contentType: tipo });
    await firebase.firestore().collection(this.COL).doc(gestionId).update({
      estado: 'pendiente_bodega',
      'cierre.firma': true,
      anexo_firmado_path: path,
      anexo_firmado_at: firebase.firestore.FieldValue.serverTimestamp(),
      anexo_firmado_por: user?.email || null,
    });
    await this.registrarEvento(gestionId, 'firma',
      'Anexo firmado por el cliente registrado — el sistema aplica las líneas al contrato y avisa a Bodega.');
  },

  // Aprueba una ACTUALIZACIÓN DE SERIALES y la aplica de una vez (2026-09-09,
  // Alberto: "ese camino vamos a hacerlo sin firma solamente, ya que si vamos
  // a firmar será un contrato"). Salta el paso 'pendiente_firma': va directo
  // al estado que dispara B3 en onGestionWrite (pendiente_bodega +
  // cierre.firma), con `sin_firma` diciendo que nunca hubo firma y quién lo
  // aprobó. Solo para gestiones con `aumento.es_regularizacion`.
  async aprobarActualizacionSeriales(gestionId) {
    const user = firebase.auth().currentUser;
    const sello = {
      motivo: 'Actualización de seriales: se aplica sin firma del cliente (política 2026-09-09)',
      por_uid: user?.uid || null,
      por_email: user?.email || null,
      at: firebase.firestore.FieldValue.serverTimestamp(),
    };
    await firebase.firestore().collection(this.COL).doc(gestionId).update({
      estado: 'pendiente_bodega',
      'cierre.aprobacion': true,
      'cierre.firma': true,
      aprobacion: {
        requiere: true,
        aprobado_por_uid: user?.uid || null,
        aprobado_por_email: user?.email || null,
        at: firebase.firestore.FieldValue.serverTimestamp(),
      },
      sin_firma: sello,
    });
    await this.registrarEvento(gestionId, 'aprobar',
      'Actualización de seriales aprobada y aplicada — el contrato gana las líneas y los seriales se amarran. Sin firma del cliente: si hubiera que firmar, sería un contrato.');
  },

  // Cierra un anexo de REGULARIZACIÓN sin mandarlo a firmar (2026-09-09,
  // Alberto): "solo quiere dejar el sistema actualizado, sin enviar a firma".
  // Son radios que el cliente tiene desde hace años; el anexo no le pide nada
  // nuevo. Llega al mismo estado que la firma (pendiente_bodega +
  // cierre.firma) porque es lo que dispara B3 en onGestionWrite, y `sin_firma`
  // deja constancia de que NUNCA hubo firma del cliente: quién, cuándo y por
  // qué. Solo para regularizaciones — un aumento con radios nuevos no.
  async cerrarRegularizacionSinFirma(gestionId, motivo) {
    const user = firebase.auth().currentUser;
    await firebase.firestore().collection(this.COL).doc(gestionId).update({
      estado: 'pendiente_bodega',
      'cierre.firma': true,
      sin_firma: {
        motivo: (motivo || '').trim(),
        por_uid: user?.uid || null,
        por_email: user?.email || null,
        at: firebase.firestore.FieldValue.serverTimestamp(),
      },
    });
    await this.registrarEvento(gestionId, 'firma',
      `Regularización cerrada SIN firma del cliente (solo se pone al día el sistema)${(motivo || '').trim() ? ': ' + motivo.trim() : ''}. Las líneas se aplican al contrato igual que con un anexo firmado.`);
  },

  // Bodega asigna los seriales del AUMENTO.
  async asignarAumento(gestionId, seriales) {
    await firebase.firestore().collection(this.COL).doc(gestionId).update({
      'aumento.seriales_asignados': seriales,
    });
    await this.registrarEvento(gestionId, 'asignar',
      `Bodega asignó al aumento: ${seriales.map(s => s.serial).join(', ')}`);
  },

  async listarEventos(gestionId, { limit = 50 } = {}) {
    const snap = await firebase.firestore().collection(this.COL).doc(gestionId)
      .collection('eventos').limit(limit).get();
    const out = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    out.sort((a, b) => (b.at?.toMillis?.() || 0) - (a.at?.toMillis?.() || 0));
    return out;
  },

  // Conteo de abiertas de un cliente (KPI de la ficha 360). count() con
  // fallback a get acotado, mismo patrón que cancelacionesService.
  async contarAbiertasPorCliente(clienteId) {
    const db = firebase.firestore();
    const base = db.collection(this.COL).where('cliente_id', '==', clienteId);
    try {
      if (typeof base.count === 'function') {
        const s = await base.where('estado', 'in', this.ABIERTAS).count().get();
        const n = s.data().count;
        if (typeof n === 'number') return n;
      }
    } catch (e) { /* fallback */ }
    const snap = await base.limit(200).get();
    return snap.docs.filter(d => this.ABIERTAS.includes(d.data().estado)).length;
  },
};

window.GestionesService = GestionesService;

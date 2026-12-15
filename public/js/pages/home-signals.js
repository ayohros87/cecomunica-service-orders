/* =============================================================
   HomeSignals — fila de señales accionables del home.
   PLAN_REDISENO_COMMAND_CENTER.md §3 (F1).

   Reglas de visibilidad (en este orden):
     1. La señal declara el módulo del que proviene; solo se muestra
        si MODULOS.puedeVer(rolEfectivo, modulo) — misma fuente que
        las tarjetas del home. El rol efectivo respeta el modo
        "Ver como" del admin (solo visual).
     2. Piso real: firestore.rules (documentado en senalesService.js).
        Si una consulta falla por permisos, la tarjeta se quita en
        silencio — el home nunca se rompe por una señal.

   Los conteos los ejecuta SenalesService (capa de servicios; las
   páginas no llaman db.collection() directamente — ARQUITECTURA §3.5).
   Cache en sessionStorage con TTL 5 min por (uid, rol efectivo).
   ============================================================= */

window.HomeSignals = (() => {

  const TTL_MS = 5 * 60 * 1000;
  const CACHE_PREFIX = 'ccHomeSignals:v3';

  // Estados canónicos de ordenes_de_servicio (ver APP.ESTADOS en
  // ordenes-state.js — no se carga en el home; literales a propósito).
  const EST = {
    POR_ASIGNAR: 'POR ASIGNAR',
    MOSTRADOR: 'RECIBIDO EN MOSTRADOR',
    ASIGNADO: 'ASIGNADO',
    COMPLETADO: 'COMPLETADO (EN OFICINA)',
  };

  // ¿La señal sigue en su ventana de "Nuevo"? Fecha local del navegador.
  function _esNueva(sig) {
    if (!sig.nuevo?.hasta) return false;
    const d = new Date();
    const hoy = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return hoy <= sig.nuevo.hasta;
  }

  // Fila de un contrato por firmar (FIR/FIRV): "tranca la entrega" cuando la
  // orden ya salió — es lo que recepción no puede entregar sin la firma.
  function _filaFirma(r, esc) {
    return {
      txt: `<b>${esc(r.cliente)}</b> <span class="bj-id">${esc(r.contrato)}</span> · ${esc(r.clase)}`
        + (r.vendedor ? ` · ${esc(r.vendedor)}` : '')
        + (r.entregado_sin_firma ? ' · <b>ya entregado, firma pendiente</b>'
          : r.con_orden ? ' · <b>tranca la entrega</b>' : ''),
      dias: r.dias,
      cta: r.cliente_id
        ? { label: 'Pedir firma', href: `clientes/centro.html?id=${encodeURIComponent(r.cliente_id)}&contrato=${encodeURIComponent(r.id)}` }
        : null,
    };
  }

  // Catálogo. `modulo` = gate de visibilidad; `count(ctx)` → Promise<number>.
  const SIGNALS = {
    OPC: {
      modulo: 'ordenes', icon: 'clipboard-plus', moreIsBad: true, fresh: true,
      label: 'Órdenes por crear', sub: 'contratos y ventas',
      href: 'ordenes/index.html',
      count: ctx => window.HomeFeedOrdenes.contar(ctx),
      panel: (mount, ctx, onCount) => window.HomeFeedOrdenes.renderPanel(mount, ctx, onCount),
    },
    S1: {
      modulo: 'ordenes', icon: 'alert-circle', alert: true, moreIsBad: true,
      label: 'Órdenes por asignar', sub: 'sin técnico',
      href: 'ordenes/index.html?estado=POR%20ASIGNAR',
      // soloTaller: la DEVOLUCION vive en "POR ASIGNAR" pero jamás se asigna
      // (2026-09-02) — sin esto la señal contaba trabajo que no existe.
      // Cuenta desde las filas (memo compartida con el panel): las de más de
      // orden_stale_max_dias van al grupo "por depurar" y no suman.
      count: () => SenalesService.countOrdenesPorAsignar(),
      items: () => SenalesService.listOrdenesPorAsignar(),
      row: (r, esc) => ({
        txt: `<b>${esc(r.cliente)}</b> <span class="bj-id">${esc(r.id)}</span> · ${esc(r.tipo)}`,
        dias: r.dias,
        cta: { label: 'Abrir orden', href: `ordenes/index.html?ficha=${encodeURIComponent(r.id)}` },
      }),
      hrefLabel: 'Ver todas →',
      vacio: 'No hay órdenes pendientes de asignar.',
    },
    S2: {
      modulo: 'ordenes', icon: 'inbox',
      label: 'Recibidas en mostrador', sub: 'por procesar',
      href: 'ordenes/index.html?estado=RECIBIDO%20EN%20MOSTRADOR',
      count: () => SenalesService.countOrdenesPorEstado(EST.MOSTRADOR),
    },
    S3: {
      modulo: 'ordenes', icon: 'hammer',
      label: 'En taller (asignadas)', sub: 'en manos de técnicos',
      href: 'ordenes/index.html?estado=ASIGNADO',
      count: () => SenalesService.countOrdenesPorEstado(EST.ASIGNADO),
    },
    S4: {
      modulo: 'ordenes', icon: 'package-check',
      label: 'Completadas (en oficina)', sub: 'terminadas',
      href: 'ordenes/index.html?estado=COMPLETADO%20(EN%20OFICINA)',
      count: () => SenalesService.countOrdenesPorEstado(EST.COMPLETADO),
    },
    // El subconjunto de S4 que NO puede entregarse: el candado de QC lo
    // impide hasta que el jefe de taller firme. S4 decía "listas para
    // entregar" y contaba también estas.
    S4Q: {
      modulo: 'ordenes', icon: 'clipboard-check',
      label: 'Esperando control de calidad', sub: 'aún no se entregan',
      href: 'ordenes/index.html?qc=1',
      count: () => SenalesService.countOrdenesQcPendiente(),
      items: () => SenalesService.listQcCola(),
      row: (r, esc) => ({
        txt: `<b>${esc(r.cliente)}</b> <span class="bj-id">${esc(r.id)}</span> · ${esc(r.motivo)}`,
        dias: r.dias,
        cta: { label: 'Abrir orden', href: `ordenes/index.html?ficha=${encodeURIComponent(r.id)}` },
      }),
      vacio: 'Nada en cola. El taller está al día.',
    },
    // ── Detectores de la bandeja de pendientes (plan 2026-08-21) ──
    // "Listas para entregar": el eslabón humano más débil del ciclo — la
    // orden queda COMPLETADA con QC aprobado y nadie la marca ENTREGADO
    // (67 acumuladas al medirlo). Reemplaza a S4 para recepción: S4 era el
    // total de completadas (dato de estado), esta es SU cola accionable —
    // mismo razonamiento con el que S15 desplazó a S11.
    ENT: {
      modulo: 'ordenes', icon: 'package-check', alert: true, moreIsBad: true,
      label: 'Listas para entregar', sub: 'falta la entrega',
      href: 'ordenes/index.html?estado=COMPLETADO%20(EN%20OFICINA)',
      count: () => SenalesService.countListasParaEntregar(),
      items: () => SenalesService.listListasParaEntregar(),
      posponer: true, curso: true,
      row: (r, esc) => ({
        txt: `<b>${esc(r.cliente)}</b> <span class="bj-id">${esc(r.id)}</span>`
          + ` · ${r.equipos} equipo${r.equipos === 1 ? '' : 's'} · ${esc(r.tipo)}`
          // "nota impresa": el cliente firmó el papel y casi seguro ya se
          // llevó los radios — lo que falta es apretar el botón.
          + (r.nota_impresa ? ' · <b>nota impresa</b>' : '')
          + (r.seguimiento ? `<br><small>${esc(r.seguimiento)}</small>` : ''),
        dias: r.dias,
        // Deep-link ?entrega= abre el modal de entrega directamente
        // (el mismo que usan los correos de onComplete).
        cta: { label: 'Registrar entrega', href: `ordenes/index.html?entrega=${encodeURIComponent(r.id)}` },
      }),
      vacio: 'Todo lo terminado está entregado.',
    },
    // "Sin movimiento": abiertas y paradas dentro de la ventana accionable
    // (empresa/config.orden_stale_dias). Reemplaza a S3 para admin y jefe de
    // taller: "en taller (asignadas)" era un dato de estado; esta es la cola.
    EST: {
      modulo: 'ordenes', icon: 'hourglass', moreIsBad: true,
      label: 'Órdenes sin movimiento', sub: 'abiertas y paradas',
      href: 'ordenes/index.html',
      // "Abrir en su módulo" lleva las órdenes EXACTAS del panel (?ids=, el
      // mismo deep-link de los correos): son viejas y no salen en las 40
      // recientes de la lista (auditoría UX 2026-09-28, 4.1 #9).
      hrefDe: (rows) => rows.length
        ? `ordenes/index.html?ids=${rows.slice(0, 60).map(r => encodeURIComponent(r.id)).join(',')}`
        : 'ordenes/index.html',
      count: () => SenalesService.countEstancadas(),
      items: () => SenalesService.listEstancadas(),
      posponer: true, curso: true,
      row: (r, esc) => ({
        txt: `<b>${esc(r.cliente)}</b> <span class="bj-id">${esc(r.id)}</span>`
          + ` · ${esc(r.estado.toLowerCase())}${r.tecnico ? ' · ' + esc(r.tecnico) : ''}`,
        dias: r.dias,
        cta: { label: 'Abrir orden', href: `ordenes/index.html?ficha=${encodeURIComponent(r.id)}` },
      }),
      vacio: 'Ninguna orden parada. Buen ritmo.',
    },
    S5: {
      modulo: 'ordenes', icon: 'wrench',
      label: 'Mis órdenes asignadas', sub: 'en tu cola',
      href: 'ordenes/index.html?mias=1&estado=ASIGNADO',
      // Home por rol (2026-10-09): el técnico ve sus órdenes como LISTA, abierta
      // sola al entrar (AUTO_ABRIR), con la ficha de cada una a un clic. El
      // número sale de las mismas filas (sin las de más de 30 días, que van
      // en "por depurar"), para que tarjeta y panel digan lo mismo.
      count: async (ctx) => (await SenalesService.listMisOrdenes(ctx.uid, EST.ASIGNADO)).filter(r => !r.viejo).length,
      items: (ctx) => SenalesService.listMisOrdenes(ctx.uid, EST.ASIGNADO),
      row: (r, esc) => ({
        txt: `<b>${esc(r.cliente)}</b> <span class="bj-id">${esc(r.id)}</span> · ${esc(r.tipo)}`,
        dias: r.dias,
        cta: { label: 'Abrir orden', href: `ordenes/index.html?ficha=${encodeURIComponent(r.id)}` },
      }),
      hrefLabel: 'Ver en la bandeja →',
      vacio: 'No tienes órdenes asignadas.',
    },
    S7: {
      modulo: 'cotizaciones', icon: 'file-clock',
      label: 'Mis cotizaciones activas', sub: 'con movimiento en 60 días',
      // ?estado=activas: la lista aterriza con borrador+enviada+aprobada ya
      // filtradas y las trae TODAS, no solo las de la primera página
      // (auditoría UX 2026-09-28 §4.5 #12). Antes caía en "Todas".
      href: 'cotizaciones/index.html?estado=activas',
      count: (ctx) => SenalesService.countMisCotizacionesActivas(ctx.uid),
    },
    // "Contratos por firmar" (2026-09-29) reemplaza a S8 "Contratos por
    // activar": contaba todo contrato en 'aprobado' (203) —históricos legacy,
    // REEMP/DEMO que no llevan firma, borrados, ya entregados— y llevaba a la
    // lista de contratos, así que el número no pedía nada. Esta es la cola
    // que tranca entregas: seriales asignados, lleva firma y el cliente no ha
    // firmado. Cada fila abre el contrato en el Centro, donde sale el enlace
    // de firma. Pedir la firma es del VENDEDOR (FIRV, los suyos); gerencia ve
    // todos con el nombre del vendedor para supervisar. Recepción NO la ve
    // (2026-09-29): no le toca pedirla, y cuando la firma frena una entrega el
    // candado de ENTREGAR ya se lo dice con el enlace a la ficha.
    FIR: {
      modulo: 'centro', icon: 'pen-line', moreIsBad: true,
      // Marca temporal "Nuevo" (hasta el día indicado, inclusive): la señal
      // cambió de nombre y de número (203 → ~13) y sin aviso parecería un error.
      nuevo: { hasta: '2026-10-02', nota: 'Antes decía "Contratos por activar" y contaba más de 200 contratos viejos. Ahora solo cuenta los que de verdad esperan la firma del cliente.' },
      label: 'Contratos por firmar', sub: 'de todos los vendedores',
      href: 'clientes/centro.html',
      count: () => SenalesService.countContratosPorFirmar(),
      items: () => SenalesService.listContratosPorFirmar(),
      row: (r, esc) => _filaFirma(r, esc),
      hrefLabel: 'Abrir el Centro →',
      vacio: 'Ningún contrato esperando firma.',
    },
    FIRV: {
      modulo: 'centro', icon: 'pen-line', moreIsBad: true,
      // Marca temporal "Nuevo" (hasta el día indicado, inclusive): la señal
      // cambió de nombre y de número (203 → ~13) y sin aviso parecería un error.
      nuevo: { hasta: '2026-10-02', nota: 'Antes decía "Contratos por activar" y contaba más de 200 contratos viejos. Ahora solo cuenta los que de verdad esperan la firma del cliente.' },
      label: 'Mis contratos por firmar', sub: 'falta la firma',
      href: 'clientes/centro.html',
      count: (ctx) => SenalesService.countContratosPorFirmar({ uid: ctx.uid }),
      // items() se llama sin ctx: el elaborador sale del usuario autenticado.
      items: () => SenalesService.listContratosPorFirmar({ uid: firebase.auth().currentUser?.uid || null }),
      row: (r, esc) => _filaFirma(r, esc),
      hrefLabel: 'Abrir el Centro →',
      vacio: 'Ninguno de tus contratos espera firma.',
    },
    // UNA señal para todo lo que espera aprobación de administración/gerencia
    // (gestiones + contratos), igual que la bandeja del Centro. Antes eran dos
    // banners (S10 contratos, SAG gestiones) que a 0 se veían como dos cajas
    // vacías (Alberto, 2026-09-29).
    APR: {
      modulo: 'centro', icon: 'clipboard-check', moreIsBad: true, fresh: true,
      label: 'Pendientes por aprobar', sub: 'esperan tu revisión',
      href: 'clientes/centro.html',
      count: async () => {
        const [g, c] = await Promise.all(['gestiones', 'contratos'].map(t => window.AprobacionesService.contar(t)));
        return (Number(g) || 0) + (Number(c) || 0);
      },
      // Filas mezcladas, las que más días llevan esperando arriba (primera
      // página de cada cola; la bandeja del Centro trae el resto).
      items: async () => {
        const paginas = await Promise.all(['gestiones', 'contratos'].map(t =>
          window.AprobacionesService.listar(t).then(p => p.docs.map(r => ({ tipo: t, r }))).catch(() => [])));
        const ahora = Date.now();
        return paginas.flat().map(({ tipo, r }) => {
          const f = tipo === 'gestiones' ? (r.fecha_solicitud || r.created_at) : (r.fecha_creacion || r.created_at);
          const ms = f?.toDate ? f.toDate().getTime() : (f ? new Date(f).getTime() : null);
          return {
            id: r.id, col: tipo,
            cliente: r.cliente_nombre || 'Cliente sin nombre',
            referencia: tipo === 'gestiones' ? r.id : (r.contrato_id || r.id),
            clase: tipo === 'gestiones'
              ? (window.GestionesService?.tipoLabel ? GestionesService.tipoLabel(r.tipo) : (r.tipo || 'Gestión'))
              : (r.accion === 'Renovación' ? 'Renovación' : 'Contrato nuevo'),
            dias: ms ? Math.max(0, Math.floor((ahora - ms) / 86400000)) : 0,
            enlace: window.AprobacionesService.enlace(tipo, r),
          };
        }).sort((a, b) => b.dias - a.dias);
      },
      row: (r, esc) => ({
        txt: `<b>${esc(r.cliente)}</b> <span class="bj-id">${esc(r.referencia)}</span> · ${esc(r.clase)}`,
        dias: r.dias,
        cta: r.enlace ? { label: 'Revisar', href: `clientes/centro.html${r.enlace}` } : null,
      }),
      hrefLabel: 'Abrir el Centro →',
      vacio: 'Nada pendiente por aprobar.',
    },
    // Pendiente del plan original ("no contable server-side"): contable desde
    // que la app estampa `requiere_aprobacion` al guardar (auditoría A10).
    SAP: {
      modulo: 'cotizaciones', icon: 'file-check', moreIsBad: true,
      label: 'Cotizaciones por aprobar', sub: 'fuera de política',
      href: 'cotizaciones/index.html?estado=borrador&aprobar=1', // solo requiere_aprobacion (auditoría UX 2026-09-28, P0 #20)
      count: () => SenalesService.countCotizacionesPorAprobar(),
    },
    // Nota: "cotizaciones fuera de umbral por aprobar" NO es contable
    // server-side hoy — requiereAprobacion se calcula al vuelo
    // (CotizacionTotales) y no se persiste en el doc. Si se quiere esa
    // señal, primero hay que estampar el flag al guardar (feature aparte).
    S9: {
      modulo: 'piezas', icon: 'puzzle',
      label: 'Piezas sin stock', sub: 'reponer inventario',
      href: 'inventario/piezas.html?filtro=sin_stock', // aterriza filtrada (auditoría UX 2026-09-28)
      count: () => SenalesService.countPiezasSinStock(),
    },
    // Lotes PoC preparados por ventas que recepción no ha cargado (el
    // traspaso ya viaja dentro del app; auditoría UX 2026-09-28 §4.7 #9).
    LPC: {
      modulo: 'poc', icon: 'inbox',
      label: 'Lotes PoC por cargar', sub: 'preparados por ventas',
      href: 'POC/nuevo-batch.html',
      count: () => SenalesService.countLotesPocPorCargar(),
    },
    // Pool de equipos serializados (PLAN_CICLO_VIDA_EQUIPOS.md, Fase A). Los
    // href aterrizan en la pestaña/filtro EXACTOS de la señal (deep-links).
    S13: {
      modulo: 'equipos', icon: 'package-search', moreIsBad: true,
      deuda: true,
      label: 'Devueltos por inspeccionar', sub: 'regresaron de cliente, esperan inspección',
      href: 'almacen/index.html?tab=serial&estado=devuelto_revision',
      count: () => SenalesService.countEquiposPoolPorEstado('devuelto_revision'),
      items: () => SenalesService.listCuarentena(),
      curso: true,
      row: (r, esc) => ({
        txt: `<span class="bj-id">${esc(r.serial)}</span> <b>${esc(r.modelo)}</b>`
          + (r.cliente && r.cliente !== '—' ? ` · venía de ${esc(r.cliente)}` : ''),
        dias: r.dias,
        cta: { label: 'Abrir en el pool', href: 'almacen/index.html?tab=serial&estado=devuelto_revision' },
      }),
      vacio: 'Cuarentena al día: todo lo devuelto ya pasó inspección.',
    },
    S14: {
      modulo: 'equipos', icon: 'map-pin-off', moreIsBad: true,
      deuda: true,
      label: 'Equipos por clasificar', sub: 'ubicación sin contrato ni orden que la respalde',
      href: 'almacen/index.html?tab=serial&estado=por_clasificar',
      count: () => SenalesService.countEquiposPoolPorEstado('por_clasificar'),
    },
    // Bandeja de bodega (Almacén · Hoy): el trabajo que nace en un contrato y
    // que hasta ahora solo llegaba por correo. El gate acepta el módulo nuevo
    // o el viejo para no perder la señal a mitad de la migración.
    S15: {
      modulo: ['almacen', 'pendientes'], icon: 'scan-barcode', alert: true, moreIsBad: true,
      label: 'Seriales por asignar', sub: 'esperan a bodega',
      href: 'almacen/index.html',
      count: () => SenalesService.countSerialesPorAsignar(),
    },
    // Equipos apartados por anexos dormidos (Alberto, 5-oct-2026): la fecha
    // en que vuelven a bodega, y arriba los que bodega tiene que decidir (el
    // plazo venció con la orden ya trabajada en el taller).
    ADB: {
      modulo: ['almacen', 'pendientes'], icon: 'package-x', moreIsBad: true,
      label: 'Equipos apartados por anexos dormidos', sub: 'anexos sin firma a los 45 días',
      href: 'almacen/index.html',
      count: () => SenalesService.countAnexosDormidos(),
      items: () => SenalesService.listAnexosDormidos(),
      row: (r, esc) => ({
        txt: `<b>${esc(r.cliente)}</b> <span class="bj-id">${esc(r.id)}</span>`
          + (r.equipos ? ` · ${r.equipos} equipo(s)` : '')
          + (r.bodega ? ` · <b>orden trabajada: decide</b>` : ` · ${esc(r.resumen)}`),
        dias: r.dias,
        cta: { label: r.bodega ? 'Decidir' : 'Ver en Almacén', href: 'almacen/index.html' },
      }),
      hrefLabel: 'Abrir Almacén →',
      vacio: 'Ningún anexo dormido aparta equipos.',
    },
    // ── Regularización de cuentas (plan 2026-09-08) ──
    // La deuda D1–D7 la calcula el job en clientes.regularizacion; aquí solo
    // se lee. El vendedor ve SU cartera; gerencia/admin ven todas (REGG).
    REGV: {
      modulo: 'centro', icon: 'clipboard-list', alert: true, moreIsBad: true,
      // `mia`: deuda de SU cartera — en el teléfono sube a la fila de
      // pastillas en vez de esconderse con la deuda de toda la empresa.
      deuda: true, mia: true,
      label: 'Mis cuentas por regularizar', sub: 'operan, pero les faltan seriales o contratos',
      href: 'clientes/centro.html?filtro=regularizacion',
      count: (ctx) => SenalesService.countCuentasPorRegularizar({ uid: ctx.uid }),
      // items() se llama sin ctx: la cartera sale del usuario autenticado.
      items: () => SenalesService.listCuentasPorRegularizar({ uid: firebase.auth().currentUser?.uid || null }),
      row: (r, esc) => ({
        txt: `<b>${esc(r.cliente)}</b> · ${esc(r.nivel_label)} · ${r.puntos} punto${r.puntos === 1 ? '' : 's'}${r.puntuales ? ` · ${r.puntuales} gestión${r.puntuales === 1 ? '' : 'es'} puntual${r.puntuales === 1 ? '' : 'es'}` : ''}`,
        dias: r.dias,
        cta: { label: 'Abrir ficha', href: `clientes/centro.html?id=${encodeURIComponent(r.id)}` },
      }),
      vacio: 'Tu cartera está al día: todas las cuentas tienen sus seriales y contratos.',
    },
    REGG: {
      modulo: 'centro', icon: 'clipboard-list', moreIsBad: true,
      deuda: true,
      label: 'Cuentas por regularizar', sub: 'todas las carteras — las sin vendedor primero',
      href: 'clientes/regularizacion.html',
      count: () => SenalesService.countCuentasPorRegularizar({}),
      items: () => SenalesService.listCuentasPorRegularizar({}),
      row: (r, esc) => ({
        txt: `<b>${esc(r.cliente)}</b> · ${esc(r.nivel_label)} · ${r.puntos} punto${r.puntos === 1 ? '' : 's'} · ${r.vendedor ? esc(r.vendedor) : '<span style="color:var(--cg-bad-deep,#991B1B);">sin vendedor</span>'}${r.excede ? ' · <b>excede el margen</b>' : ''}`,
        dias: r.dias,
        cta: { label: 'Abrir ficha', href: `clientes/centro.html?id=${encodeURIComponent(r.id)}` },
      }),
      vacio: 'Ninguna cuenta con deuda de regularización.',
    },
    // ── Finanzas (plan de ejecución §3.8 D17): el home de contabilidad ──
    // Cheila abría un home sin señales (auditoría 2026-09-30, 08 C2). Las dos
    // colas que son suyas: lo que lleva más de una semana sin facturar y las
    // comisiones que ya puede confirmar. Cada fila abre el aviso (?aviso=).
    // Los predicados viven en SenalesService (plan §3.7 P8, 2026-10-02).
    // FAV también es de recepción, que es quien trabaja la bandeja: su gate
    // es el módulo suelto 'facturacion_bandeja' (sin el resto de Finanzas).
    FAV: {
      modulo: ['facturacion', 'facturacion_bandeja'], icon: 'inbox', alert: true, moreIsBad: true,
      label: 'Avisos sin facturar', sub: 'más de 7 días',
      href: 'facturacion/bandeja.html',
      count: () => SenalesService.countAvisosFacturacionViejos(),
      items: () => SenalesService.listAvisosFacturacionViejos(),
      row: (r, esc) => ({
        txt: `<b>${esc(r.cliente)}</b> <span class="bj-id">${esc(r.referencia)}</span> · ${esc(r.titulo)}`,
        dias: r.dias,
        cta: { label: 'Abrir aviso', href: `facturacion/bandeja.html?aviso=${encodeURIComponent(r.id)}` },
      }),
      hrefLabel: 'Abrir la bandeja →',
      vacio: 'Nada lleva más de una semana sin facturar.',
    },
    COM: {
      modulo: 'facturacion', icon: 'badge-dollar-sign', moreIsBad: true,
      label: 'Comisiones listas', sub: 'para confirmar el primer pago',
      // ?f=pago abre el chip "Falta el pago", donde se confirman en lote.
      href: 'facturacion/comisiones.html?f=pago',
      count: () => SenalesService.countComisionesListas(),
      items: () => SenalesService.listComisionesListas(),
      row: (r, esc) => ({
        txt: `<b>${esc(r.cliente)}</b> <span class="bj-id">${esc(r.referencia)}</span>${r.vendedor ? ' · ' + esc(r.vendedor) : ''}`,
        dias: r.dias,
        cta: { label: 'Abrir comisión', href: `facturacion/comisiones.html?aviso=${encodeURIComponent(r.id)}` },
      }),
      hrefLabel: 'Abrir comisiones →',
      vacio: 'Ninguna comisión espera confirmación.',
    },
    // Lo que te toca en Solicitudes de pago y en Caja menuda (2026-12-03).
    // Hasta ahora solo lo decía el correo. El conteo es el mismo del contador
    // del menú (js/services/tocaService.js); la tarjeta lleva a la pantalla,
    // que abre en "Me tocan".
    PAG: {
      modulo: 'pagos', icon: 'file-check', moreIsBad: true,
      label: 'Pagos que te tocan', sub: 'solicitudes de pago',
      href: 'pagos/index.html',
      nuevo: { hasta: '2026-12-31', nota: 'Las solicitudes de pago que esperan por ti.' },
      count: () => Layout.toca().then(T => T.contar({ fresco: true })).then(t => (t ? t.pagos : 0)),
    },
    CAJ: {
      modulo: 'caja', icon: 'banknote', moreIsBad: true,
      label: 'Caja menuda', sub: 'te toca aprobar o pagar',
      href: 'caja/index.html?ver=toca',
      nuevo: { hasta: '2026-12-31', nota: 'Los gastos de caja menuda que esperan por ti.' },
      count: () => Layout.toca().then(T => T.contar({ fresco: true })).then(t => (t ? t.caja : 0)),
    },
    // Órdenes de compra que esperan por ti (2026-12-04): por aprobar, o
    // tuyas en borrador o aprobadas sin mandar al proveedor.
    CMP: {
      modulo: 'compras', icon: 'shopping-cart', moreIsBad: true,
      label: 'Compras que te tocan', sub: 'órdenes de compra',
      href: 'compras/index.html',
      nuevo: { hasta: '2027-01-31', nota: 'Las órdenes de compra a proveedores que esperan por ti.' },
      count: () => Layout.toca().then(T => T.contar({ fresco: true })).then(t => (t ? t.compras || 0 : 0)),
    },
  };

  // Rol efectivo → señales (hasta 8; la rejilla se ajusta con data-n, ver
  // render). Cada señal pasa ADEMÁS por el gate de
  // módulo, así un error en esta lista nunca muestra datos de un módulo
  // que el rol no ve.
  // admin y jefe_taller ven S4Q (esperando QC) en lugar de S4 (completadas):
  // son los dos roles que pueden firmar el QC, así que la cola bloqueada es
  // accionable para ellos mientras que el total de completadas no lo es.
  // Recepción conserva S4 — entrega, pero no puede desbloquear.
  const POR_ROL = {
    // SAP (cotizaciones por aprobar) reemplaza a S6 (enviadas) para los
    // APROBADORES: lo que espera SU firma pesa más que lo que espera al
    // cliente. El vendedor conserva S7 (sus activas, que incluye enviadas).
    // EST (sin movimiento) desplaza a S3 para admin/jefe_taller, y ENT
    // (listas para entregar) a S4 para recepción: en ambos casos sale un
    // dato de estado y entra una cola con gente esperando — el mismo
    // razonamiento con el que S15 desplazó a S11. S3 y S4 siguen accesibles
    // desde la lista de órdenes (chips por estado).
    // REGV/REGG (cuentas por regularizar, plan 2026-09-08): el vendedor ve su
    // cartera; admin y gerencia ven todas, con las sin vendedor primero.
    // Hay administradores que también venden (2026-09-29: Zuleika con 12
    // cotizaciones, 3 contratos por firmar y 39 cuentas propias). Sus colas
    // de vendedor van con SOLO_SI_HAY: al admin que no vende no le llenan la
    // línea "Al día" con tres cosas que no son suyas.
    // Limpieza 2026-10-15 (uso real 30-sep→15-oct): el admin no registró
    // una sola acción sobre órdenes — por crear, por asignar, sin movimiento,
    // QC y lotes son colas de taller y recepción — pero sí abrió Facturación
    // pendiente 14 veces y Comisiones 9 sin tener tarjeta. FAV y COM entran
    // como tarjetas; las colas ajenas bajaron entonces a una línea
    // "Seguimiento" (ya no existe: ver el recorte de 2026-12-11, abajo).
    // PAG y CAJ (2026-12-03): lo que espera su aprobación en solicitudes de
    // pago y en caja menuda, junto a las otras cosas que aprueba.
    // Recorte 2026-12-11 (uso 22-oct → 11-dic, 244 visitas de dos admins): las
    // colas de taller y recepción sumaron 3 clics (por crear 1, por asignar 1,
    // sin movimiento 1; QC, lotes y "Cuentas por regularizar" —135 fijo— 0).
    // Salen OPC, EST, LPC y REGG; S1 y S4Q bajan a la tarjeta de Órdenes
    // (EN_TARJETA). La regularización completa sigue en el Centro (directorio
    // → "bandeja completa") y REGV, la cartera propia, se queda.
    administrador:     ['APR', 'SAP', 'PAG', 'CMP', 'CAJ', 'FAV', 'COM', 'S1', 'S4Q', 'S7', 'FIRV', 'REGV'],
    // gerencia también aprueba gestiones (misma regla que el Centro): la señal
    // unificada le trae las dos colas, antes solo veía contratos.
    // S1 (por asignar) solo para quien PUEDE asignar técnico ('asignar-tecnico'
    // en core/roles.js: admin, jefe de taller, recepción). Gerencia y ventas lo
    // veían en rojo sin poder hacer nada con él (repaso del home 2026-09-29).
    gerente:           ['APR', 'SAP', 'FIR', 'REGG'],
    // ENT para la jefa de taller desde 2026-11-11: ella es quien persigue el
    // retiro (lo llevaba en un Excel) y el chip "Listos" ya era su filtro
    // más usado en la bandeja.
    jefe_taller:       ['S1', 'EST', 'S4Q', 'SAP', 'ENT'],
    // FAV (avisos sin facturar > 7 d, P8 de Facturación 2026-10-02): la
    // bandeja envejecía porque nadie la veía envejecer (8 de 13 al 30-sep).
    // Desde 2026-12-11 sus conteos van en la tarjeta de cada módulo
    // (EN_TARJETA): recepción abrió el inicio 230 veces, tocó una tarjeta de
    // módulo 213 y una señal 3. El orden de esta lista es el orden dentro de
    // la tarjeta. Arriba queda solo OPC: su lista (crear la orden precargada,
    // descartar, reactivar un descarte) no existe en ninguna otra pantalla.
    // S1 (por asignar) sale: recepción no asigna técnico —lo hace la jefa de
    // taller— y por eso ya estaba relegada a "Seguimiento" desde octubre.
    recepcion:         ['OPC', 'ENT', 'S2', 'LPC', 'FAV'],
    vendedor:          ['S7', 'FIRV', 'REGV'],
    // S4P (mis completadas en oficina) salió el 2026-09-29: lo terminado ya
    // no es trabajo del técnico — espera a recepción — y el número solo crecía
    // (26-27 por técnico al medirlo). Sigue en la lista de órdenes (?mias=1).
    tecnico:           ['S5'],
    tecnico_operativo: ['S5'],
    // S14 (por clasificar) entra en lugar de S12 (por verificar): la ubicación
    // desconocida es un atraso accionable, mientras que "por verificar" es una
    // marca blanda — y su entrada bajó al marcar verificadas las ENTRADAs.
    // S12 sigue accesible desde Equipos por serial (filtro "sin verificar").
    // S15 (seriales por asignar) desplaza a S11 (equipos en bodega): S11 es un
    // dato de estado —ya está en los KPI de Inventario— y S15 es una cola con
    // gente esperando. (La fila ya no tiene tope fijo de 4: se ajusta a data-n.)
    // ADB (anexos dormidos, 5-oct-2026): los radios que aparta un anexo sin
    // firma y cuándo vuelven; los vencidos con orden trabajada los decide bodega.
    // S13 y S14 salieron el 2026-12-11: son totales de atraso (16 y 1,129) que
    // no bajan de un día a otro y nadie abrió desde aquí en ocho semanas.
    // Siguen en Almacén · Existencias (columnas Devueltos y Por clasificar).
    inventario:        ['S15', 'ADB', 'S9'],
    vista:             ['S1', 'S3', 'S4'],
    // Contabilidad (D17, 2026-10-01): sus dos colas de Finanzas en vez de un
    // home vacío. El gate de módulo ('facturacion') ya es suyo.
    contabilidad:      ['PAG', 'CMP', 'CAJ', 'FAV', 'COM'],
  };

  // Por rol: señales que se quitan (en vez de ir a "Al día") cuando están
  // en cero — colas propias que ese rol solo a veces tiene.
  const SOLO_SI_HAY = {
    administrador: ['S7', 'FIRV', 'REGV'],
  };
  // Por rol: señales que se pintan EN LA TARJETA DE SU MÓDULO ("27 por
  // entregar · 2 en mostrador" bajo "Órdenes") en vez de en la fila de arriba
  // (2026-12-11). El inicio es un lanzador: 555 clics en tarjetas de módulo
  // contra 105 en señales en siete semanas, y recepción casi ninguno (3). El
  // número va donde la gente ya hace clic: cada conteo es un enlace a su lista
  // filtrada y el resto de la tarjeta abre el módulo. Solo sale lo que no
  // está en cero. Aquí NO va una señal cuya lista solo existe en el inicio
  // (OPC): desde la tarjeta se navega, y esa lista no tiene adónde. Reemplaza a la franja "Seguimiento" (2026-10-15), que para
  // el admin eran cinco fichas de colas ajenas.
  const EN_TARJETA = {
    administrador: ['S1', 'S4Q'],
    recepcion: ['ENT', 'S2', 'LPC', 'FAV'],
  };
  const _enTarjeta = (id, rol) => (EN_TARJETA[rol] || []).includes(id);
  // Por rol: fichas que se quedan en la fila AUNQUE estén en cero (apagadas).
  // "Órdenes por crear" de recepción: con cero sigue siendo la única puerta a
  // los descartes, que se revierten desde el pie de su lista.
  const CON_CERO = { recepcion: ['OPC'] };
  const _conCero = (id, rol) => (CON_CERO[rol] || []).includes(id);
  // Texto del conteo en la tarjeta: fijo, o [uno, varios].
  const TXT_TARJETA = {
    ENT: 'por entregar', S2: 'en mostrador', S1: 'por asignar',
    S4Q: 'en control de calidad',
    LPC: ['lote por cargar', 'lotes por cargar'],
    FAV: ['aviso sin facturar', 'avisos sin facturar'],
  };
  // Por rol: señales que NAVEGAN a su bandeja en vez de abrirse aquí como
  // lista (2026-11-11). Hoy ENT de recepción vive en la tarjeta de Órdenes,
  // que siempre navega; el mapa queda para el rol que la tenga en la fila.
  const NAVEGA = { recepcion: ['ENT'] };
  const _navega = (id, rol) => (NAVEGA[rol] || []).includes(id);
  // Home por rol (2026-10-09). AUTO_ABRIR: la única señal del rol se abre sola
  // como lista (el técnico entra y ve sus órdenes, no un número). Esos roles
  // conservan la tarjeta; los demás ven la fila de fichas (ver render).
  const AUTO_ABRIR = { tecnico: 'S5', tecnico_operativo: 'S5' };

  /* ── Teléfono (2026-10-09): las tarjetas se vuelven UNA fila de pastillas
     ("20 Por asignar") que se desliza de lado, con el buscador arriba. El
     rótulo largo no cabe en una pastilla: este es el corto. Lo que no esté
     aquí usa el largo. En el teléfono se esconden la deuda de la empresa
     (`deuda` sin `mia`: clase kpi--deuda), "Todo al día" y "Actualizado". */
  const CORTO = {
    OPC: 'Por crear', S1: 'Por asignar', S2: 'En mostrador', S3: 'En taller',
    S4: 'Completadas', S4Q: 'Control de calidad', ENT: 'Por entregar',
    EST: 'Sin movimiento', S5: 'Mis órdenes',
    S7: 'Mis cotizaciones', FIR: 'Por firmar',
    FIRV: 'Por firmar', APR: 'Por aprobar', SAP: 'Cotizaciones por aprobar',
    S9: 'Sin stock', LPC: 'Lotes PoC',
    S13: 'Por inspeccionar', S14: 'Por clasificar', S15: 'Seriales por asignar',
    ADB: 'Apartados', REGV: 'Por regularizar', REGG: 'Por regularizar',
    FAV: 'Sin facturar', COM: 'Comisiones', PAG: 'Pagos', CAJ: 'Caja menuda', CMP: 'Compras',
  };
  function _cacheKey(uid, rol) { return `${CACHE_PREFIX}:${uid}:${rol}`; }

  function _readCache(uid, rol) {
    try {
      const raw = sessionStorage.getItem(_cacheKey(uid, rol));
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (Date.now() - data.t > TTL_MS) return null;
      return data.counts ? data : null;
    } catch { return null; }
  }

  function _writeCache(uid, rol, counts) {
    try {
      sessionStorage.setItem(_cacheKey(uid, rol), JSON.stringify({ t: Date.now(), counts }));
    } catch { /* storage lleno/bloqueado: sin cache */ }
    _writeLayout(uid, rol, counts);
  }

  /* ---- Último acomodo conocido (localStorage, 14 días) ----
     La caché de conteos vive en sessionStorage (5 min, por pestaña): en una
     pestaña nueva o al abrir el día, el camino frío pintaba TODAS las
     tarjetas en la rejilla como "cargando" —incluidas las que llevan
     semanas en 0— y solo al terminar los conteos se iban a "Al día"
     (Alberto, 2026-09-29: "se abren un montón de tabs en 0 que ya ni se
     usan antes de acomodarse"). Aquí solo se guarda QUÉ estaba en cero para
     que cada tarjeta nazca en su zona; los números siguen llegando del
     conteo. */
  const LAYOUT_KEY = (uid, rol) => `ccSignalsLayout:v1:${uid}:${rol}`;
  const LAYOUT_TTL_MS = 14 * 24 * 60 * 60 * 1000;
  function _readLayout(uid, rol) {
    try {
      const raw = localStorage.getItem(LAYOUT_KEY(uid, rol));
      if (!raw) return null;
      const d = JSON.parse(raw);
      return (Date.now() - (d.t || 0) > LAYOUT_TTL_MS) ? null : (d.ceros || null);
    } catch { return null; }
  }
  function _writeLayout(uid, rol, counts) {
    try {
      const ceros = {};
      Object.entries(counts || {}).forEach(([id, n]) => { ceros[id] = (n === 0 || n === '0'); });
      // Y los números (2026-09-30): en pestaña nueva se pintan de inmediato
      // como "últimos conocidos" mientras llegan los reales (ver render).
      localStorage.setItem(LAYOUT_KEY(uid, rol), JSON.stringify({ t: Date.now(), ceros, counts: counts || {} }));
    } catch { /* sin localStorage: la próxima vez se verá el esqueleto */ }
  }
  // Últimos números conocidos, solo si tienen menos de 12 h: más viejos que
  // eso confunden más de lo que ayudan (el turno anterior).
  const ULTIMOS_MAX_MS = 12 * 60 * 60 * 1000;
  function _readUltimos(uid, rol) {
    try {
      const raw = localStorage.getItem(LAYOUT_KEY(uid, rol));
      if (!raw) return null;
      const d = JSON.parse(raw);
      if (!d.counts || Date.now() - (d.t || 0) > ULTIMOS_MAX_MS) return null;
      return { t: d.t, counts: d.counts };
    } catch { return null; }
  }

  /* ---- Delta diario ("▲ N vs ayer") ----
     Snapshot por día en localStorage (aproximación por navegador): la
     primera visita del día guarda los conteos como snapshot de HOY y
     rota el anterior. El delta solo se muestra si el snapshot previo
     es exactamente de AYER. */
  const SNAP_KEY = (uid, rol) => `ccSignalsSnap:v1:${uid}:${rol}`;

  function _localDate(offsetDays = 0) {
    const d = new Date();
    d.setDate(d.getDate() + offsetDays);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  /** Rota el snapshot si cambió el día y devuelve los conteos de ayer (o null). */
  function _rotateSnapshot(uid, rol, counts) {
    try {
      const key = SNAP_KEY(uid, rol);
      const raw = localStorage.getItem(key);
      const snap = raw ? JSON.parse(raw) : null;
      const today = _localDate();
      if (!snap || snap.today?.date !== today) {
        localStorage.setItem(key, JSON.stringify({
          today: { date: today, counts },
          prev: snap?.today || null,
        }));
        return (snap?.today?.date === _localDate(-1)) ? snap.today.counts : null;
      }
      return (snap.prev?.date === _localDate(-1)) ? snap.prev.counts : null;
    } catch { return null; }
  }

  function _applyDeltas(mount, ids, counts, prevCounts) {
    if (!prevCounts) return;
    ids.forEach(id => {
      if (typeof counts[id] !== 'number' || typeof prevCounts[id] !== 'number') return;
      const diff = counts[id] - prevCounts[id];
      if (diff === 0) return;
      const tile = mount.querySelector(`[data-signal="${id}"] .kpi__delta`);
      if (!tile) return;
      const up = diff > 0;
      // Para señales de backlog (moreIsBad) subir es malo (rojo) y bajar bueno.
      const cls = SIGNALS[id].moreIsBad ? (up ? 'down' : 'up') : '';
      // .kpi__sub: lo que la ficha no muestra (solo "▲ 1"); la tarjeta sí.
      tile.innerHTML = `<span class="${cls}" title="${Math.abs(diff)} ${up ? 'más' : 'menos'} que ayer">${up ? '▲' : '▼'} ${Math.abs(diff)}<span class="kpi__sub"> vs ayer</span></span><span class="kpi__sub"> · ${SIGNALS[id].sub}</span>`;
    });
  }

  function _tileHtml(id, sig, navega = false) {
    // Con `items` la tarjeta se ABRE aquí mismo en filas (bandeja de
    // pendientes) en vez de navegar; el chevron lo anuncia. El href se
    // conserva como "Abrir en su módulo" dentro del panel.
    // Rótulo y (número + contexto) van cada uno en UNA línea que no envuelve
    // — lo que no cabe se recorta por CSS, así que el subtítulo completo va
    // en el title= de la tarjeta y no como tercera línea de texto.
    const abre = !navega && (typeof sig.items === 'function' || typeof sig.panel === 'function');
    const nueva = _esNueva(sig);
    const titulo = `${sig.label} — ${sig.sub}${nueva ? ` · Nuevo: ${sig.nuevo.nota}` : ''}`;
    return `
<a class="kpi${sig.alert ? ' kpi--alert' : ''}${abre ? ' kpi--abre' : ''}${nueva ? ' kpi--nuevo' : ''}${sig.deuda && !sig.mia ? ' kpi--deuda' : ''} is-loading" href="${sig.href}" data-signal="${id}" title="${titulo.replace(/"/g, '&quot;')}"${abre ? ' aria-expanded="false" role="button"' : ''}>
  <div class="kpi__label"><i data-lucide="${sig.icon}"></i> <span class="kpi__t">${sig.label}</span><span class="kpi__corto">${CORTO[id] || sig.label}</span>${nueva ? '<span class="kpi__nuevo">Nuevo</span>' : ''}${abre ? '<span class="kpi__chev" aria-hidden="true">▾</span>' : ''}</div>
  <div class="kpi__row">
    <div class="kpi__val num" data-signal-val="${id}">—</div>
    <div class="kpi__delta"><span class="kpi__sub">${sig.sub}</span></div>
  </div>
</a>`;
  }

  /* ══ Bandeja de pendientes: la señal es el encabezado de sus filas ══════
     (plan Pendientes, fase 2-3). Clic en una señal con `items` la abre AQUÍ
     — antes navegaba a una lista que carga las 40 órdenes más recientes,
     donde lo pendiente (viejo por definición) no aparecía. Un solo panel a
     la vez; las filas llegan del servidor al expandir (memo 5 min en
     SenalesService, compartida con el conteo).

     Posponer (señales con `posponer: true`): mini-formulario inline — el
     home no carga modal.js y no va a cargarlo por esto. El estado queda en
     el DOCUMENTO FUENTE (pendiente_snooze) y lo respetan esta bandeja y el
     correo diario.

     La fila, el panel, la antigüedad y los botones de texto son del kit de
     bandeja (js/ui/bandeja.js + css/bandeja.css, 2026-09-08): antes este
     archivo inyectaba 50 líneas de CSS propio. Semáforo de SEÑAL: ámbar a
     10 días, rojo a 30. Lo específico del posponer (.pend-snz-form) vive
     en ceco-command.css. */

  const MAX_FILAS_PANEL = 40;
  let _panelAbierto = null;   // id de la señal abierta

  /* Pinta el conteo de una señal. `is-cero` apaga la tarjeta cuando no hay
     nada que hacer (número en gris, sin la barra roja de alerta): un cero
     en rojo era la cosa más ruidosa del home y significaba lo contrario.
     El conteo puede llegar como "50+" (scan topado), de ahí el === 0. */
  // `sync:false` pinta el número EN SU SITIO sin mover la tarjeta: el
  // acomodo (rejilla / Seguimiento / Al día) se hace UNA vez cuando todos los
  // conteos llegaron. Antes cada conteo movía su tarjeta al llegar y el home
  // se armaba en tres o cuatro tandas (Alberto, 2026-09-29: "hay un enredo").
  function _pintaVal(mount, id, n, { sync = true } = {}) {
    // Las señales de tarjeta de módulo no tienen ficha: su número va allá.
    if (_enTarjeta(id, mount._renderOpts?.rolEfectivo)) {
      (mount._enTarjeta || (mount._enTarjeta = {}))[id] = n;
      _pintaTarjetas(mount);
      return;
    }
    const tile = mount.querySelector(`[data-signal="${id}"]`);
    const val = mount.querySelector(`[data-signal-val="${id}"]`);
    if (!tile || !val) return;
    if ((n === 0 || n === '0') && (SOLO_SI_HAY[mount._renderOpts?.rolEfectivo] || []).includes(id)) {
      tile.remove();
      if (sync) _sincronizarN(mount);
      return;
    }
    tile.classList.remove('is-loading');
    tile.classList.toggle('is-cero', n === 0 || n === '0');
    val.textContent = String(n);
    if (sync) _sincronizarN(mount);
  }

  // Lo que está en cero sale de la fila. Mover el mismo enlace (en vez de
  // borrarlo) conserva su panel, destino y eventos para cuando deje de estar
  // en cero; el orden no depende de qué consulta terminó primero. Un error o
  // un conteo todavía cargando sigue en la fila.
  // Fichas (todos menos el técnico, 2026-12-11): lo que está en cero no se
  // lista —"Al día: a · b · c" eran seis enlaces a colas vacías— y si TODO
  // está en cero queda una frase. Tarjeta (técnico): la línea de siempre.
  function _sincronizarN(mount) {
    const grid = mount.querySelector('.kpis');
    const cero = mount.querySelector('.kpis-zero');
    const items = mount.querySelector('.kpis-zero__items');
    if (!grid || !cero || !items) return;
    const orden = mount._signalOrder || [];
    for (const id of orden) {
      const tile = mount.querySelector(`[data-signal="${id}"]`);
      if (!tile) continue;
      const destino = (tile.classList.contains('is-cero') && !_conCero(id, mount._renderOpts?.rolEfectivo)) ? items : grid;
      if (tile.parentElement === destino) continue;
      const foco = tile.contains(document.activeElement) ? document.activeElement : null;
      const siguiente = Array.from(destino.children).find(el => el.dataset.signal && orden.indexOf(el.dataset.signal) > orden.indexOf(id));
      // El botón de recontar del teléfono es el último de la fila: las
      // fichas entran antes que él.
      destino.insertBefore(tile, siguiente || destino.querySelector(':scope > .kpis-refresh') || null);
      if (foco) foco.focus({ preventScroll: true });
    }
    const n = grid.querySelectorAll('.kpi').length;
    grid.setAttribute('data-n', String(n));
    grid.hidden = n === 0;
    const todoCero = n === 0 && items.children.length > 0;
    cero.hidden = mount.classList.contains('signals--chips') ? !todoCero : items.children.length === 0;
    mount.classList.toggle('signals-all-zero', todoCero);
  }

  /* ══ Conteos en la tarjeta del módulo (EN_TARJETA, 2026-12-11) ══════════
     "27 por entregar · 2 en mostrador" en lugar del subtítulo de la tarjeta.
     Solo lo que hay: ni ceros, ni "—" (no se pudo contar), ni lo que todavía
     no llega. La tarjeta es de index.html (#gridModulos); si no existe —el
     harness, otra página— no se pinta nada y el home sigue. */
  const _gridModulos = () => document.getElementById('gridModulos');

  function _tarjetaDe(grid, sig) {
    const mods = Array.isArray(sig.modulo) ? sig.modulo : [sig.modulo];
    for (const m of mods) {
      const card = grid.querySelector(`.mcard[data-mod="${m}"][data-visible="true"]`);
      if (card) return card;
    }
    return null;
  }

  function _pintaTarjetas(mount) {
    const grid = _gridModulos();
    if (!grid) return;
    const rol = mount._renderOpts?.rolEfectivo;
    const vals = mount._enTarjeta || {};
    const porTarjeta = new Map();
    (EN_TARJETA[rol] || []).forEach(id => {
      const sig = SIGNALS[id];
      const n = vals[id];
      if (!sig || n == null || n === 0 || n === '0' || n === '—') return;
      const card = _tarjetaDe(grid, sig);
      if (!card) return;
      const t = TXT_TARJETA[id] || (CORTO[id] || sig.label).toLowerCase();
      const txt = Array.isArray(t) ? t[n === 1 ? 0 : 1] : t;
      const titulo = `${sig.label} — ${sig.sub}`.replace(/"/g, '&quot;');
      if (!porTarjeta.has(card)) porTarjeta.set(card, []);
      porTarjeta.get(card).push(`<span class="mcard__pend-it" role="link" tabindex="0" data-pend-go="${id}" title="${titulo}"><b class="num">${_esc(n)}</b> ${txt}</span>`);
    });
    grid.querySelectorAll('.mcard').forEach(card => {
      const its = porTarjeta.get(card);
      let pend = card.querySelector('.mcard__pend');
      if (!its) { pend?.remove(); card.classList.remove('mcard--pend'); return; }
      if (!pend) {
        pend = document.createElement('span');
        pend.className = 'mcard__pend';
        (card.querySelector('.mcard__meta') || card).appendChild(pend);
      }
      // Sin "·" entre conteos: al partir en dos renglones quedaba colgando.
      const html = its.join('');
      // Repintar solo si cambió: un recuento no debe quitarle el foco a nadie.
      if (pend._html !== html) { pend._html = html; pend.innerHTML = html; }
      card.classList.add('mcard--pend');
    });
  }

  // Clic (o Enter) en un conteo de la tarjeta: a su lista filtrada. El resto
  // de la tarjeta sigue abriendo el módulo. Uso: `home.tarjeta.<id>`, aparte
  // de `home.modulo.<id>` (que index.html no suma cuando el clic fue aquí).
  function _wireTarjetas() {
    const grid = _gridModulos();
    if (!grid || grid._pendWired) return;
    grid._pendWired = true;
    const ir = (ev) => {
      const it = ev.target.closest?.('[data-pend-go]');
      if (!it || !grid.contains(it)) return;
      if (ev.type === 'keydown' && ev.key !== 'Enter') return;
      const sig = SIGNALS[it.dataset.pendGo];
      if (!sig) return;
      ev.preventDefault();
      if (window.Uso) Uso.accion(`home.tarjeta.${it.dataset.pendGo}`);
      if (ev.ctrlKey || ev.metaKey || ev.shiftKey) window.open(sig.href, '_blank', 'noopener');
      else location.href = sig.href;
    };
    grid.addEventListener('click', ir);
    grid.addEventListener('keydown', ir);
  }

  const _esc = (v) => Bandeja.esc(v);

  function _filaHtml(id, sig, r) {
    const row = sig.row(r, _esc);
    const snz = sig.posponer && !r.pospuesto
      ? Bandeja.btnTexto('posponer', { snz: r.id }, 'Sacarlo del ruido unos días, con motivo — también silencia el correo diario')
      : '';
    // "En curso": el dueño del pendiente es el ROL — tomar avisa, no bloquea,
    // y cualquiera del rol puede soltar (si quien lo tomó no está, el
    // pendiente no se queda secuestrado).
    const cursoTag = r.en_curso
      ? Bandeja.tag(`en curso · ${r.curso_por}${r.curso_dias ? ' · ' + r.curso_dias + 'd' : ''}`, 'info',
          'Alguien del rol ya lo está trabajando — no bloquea: cualquiera puede actuar o soltarlo')
      : '';
    const cursoBtn = r.pospuesto ? '' : (r.en_curso
      ? Bandeja.btnTexto('soltar', { soltar: r.id }, 'Liberarlo — por ejemplo, si quien lo tomó no está')
      : (sig.curso ? Bandeja.btnTexto('tomar', { tomar: r.id }, 'Avisar al resto del rol que lo estás trabajando') : ''));
    const tag = r.pospuesto
      ? Bandeja.tag(`pospuesto → ${r.snooze_hasta}`, 'aviso', r.snooze_motivo) + Bandeja.btnTexto('reactivar', { react: r.id })
      : '';
    return Bandeja.fila({
      txt: row.txt, dias: row.dias, clase: 'senal', off: !!r.pospuesto,
      data: { row: r.id, col: r.col },
      extraHtml: `${tag}${cursoTag}`,
      ctaHtml: `${cursoBtn}${snz}${row.cta && !r.pospuesto ? Bandeja.cta({ href: row.cta.href, label: row.cta.label, plano: true }) : ''}`,
    });
  }

  async function _renderPanel(panel, id, sig) {
    panel.dataset.signalPanel = id;
    if (typeof sig.panel === 'function') {
      const mount = panel.closest('[data-pend-mount]');
      const ctx = mount?._aprobacionesCtx;
      if (!ctx) return;
      await sig.panel(panel, ctx, n => {
        if (mount._aprobacionesCtx === ctx) _pintaVal(mount, id, n);
      });
      return;
    }
    panel.innerHTML = Bandeja.listaVacia('Cargando…');
    let rows;
    try { rows = await sig.items(panel.closest('[data-pend-mount]')?._renderOpts || {}); }
    catch (e) {
      console.warn('[HomeSignals] filas de', id, 'no disponibles:', e?.code || e);
      if (!panel.isConnected || panel.dataset.signalPanel !== id) return;
      panel.innerHTML = `<p class="bj-lista-vacia">No se pudieron cargar las filas. <a href="${sig.href}">Abrir en su módulo</a></p>`;
      return;
    }
    if (!panel.isConnected || panel.dataset.signalPanel !== id) return;
    // `viejo` (más de orden_stale_max_dias): casi seguro ya salió del taller.
    // Va en su propio grupo al final y no cuenta en la tarjeta.
    const activas = rows.filter(r => !r.pospuesto && !r.viejo);
    const viejas = rows.filter(r => !r.pospuesto && r.viejo);
    const pospuestas = rows.filter(r => r.pospuesto);
    const visibles = activas.slice(0, MAX_FILAS_PANEL);
    const resto = activas.length - visibles.length;

    const hrefPanel = typeof sig.hrefDe === 'function' ? sig.hrefDe(activas) : sig.href;
    panel.innerHTML = Bandeja.panelHead({ titulo: sig.label, n: activas.length, href: hrefPanel, hrefLabel: sig.hrefLabel })
      + (_esNueva(sig) ? `<p class="kpi-nuevo-nota"><b>Nuevo.</b> ${sig.nuevo.nota}</p>` : '')
      + (visibles.length
        ? visibles.map(r => _filaHtml(id, sig, r)).join('')
        : Bandeja.listaVacia(sig.vacio || 'Nada pendiente.'))
      + Bandeja.grupo({
        titulo: `Más de ${viejas[0]?.viejo || 30} días — por depurar`, n: viejas.length,
        filasHtml: viejas.slice(0, MAX_FILAS_PANEL).map(r => _filaHtml(id, sig, r)).join(''),
        notaHtml: viejas.length ? Bandeja.nota('Casi seguro ya no están en el taller: ciérralas o regístralas desde la orden. No suman en el número de la tarjeta.') : '',
      })
      + (pospuestas.length ? pospuestas.map(r => _filaHtml(id, sig, r)).join('') : '')
      + ((resto > 0 || pospuestas.length)
        ? Bandeja.pie(`${resto > 0 ? `…y ${resto} más — ábrelo en su módulo para verlo todo. ` : ''}${pospuestas.length ? `${pospuestas.length} pospuesto${pospuestas.length === 1 ? '' : 's'} (también fuera del correo diario).` : ''}`)
        : '');

    // Posponer inline: un formulario a la vez, debajo de su fila.
    panel.querySelectorAll('[data-snz]').forEach(btn => {
      btn.addEventListener('click', () => {
        panel.querySelector('.pend-snz-form')?.remove();
        const fila = btn.closest('.bj-row');
        const form = document.createElement('div');
        form.className = 'pend-snz-form';
        form.innerHTML = `
          <label style="font-size:var(--fs-caption);">días <input type="number" min="1" max="60" value="7"></label>
          <input type="text" placeholder="Motivo (obligatorio) — lo lee la siguiente persona" maxlength="140">
          <button type="button" class="ok">Posponer</button>
          <button type="button" class="no">Cancelar</button>`;
        fila.insertAdjacentElement('afterend', form);
        const [dias, motivo] = form.querySelectorAll('input');
        motivo.focus();
        form.querySelector('.no').onclick = () => form.remove();
        form.querySelector('.ok').onclick = async () => {
          const okBtn = form.querySelector('.ok');
          okBtn.disabled = true; okBtn.textContent = 'Guardando…';
          try {
            await SenalesService.posponerPendiente({
              col: fila.dataset.col, id: fila.dataset.row,
              dias: dias.value, motivo: motivo.value,
            });
            await _refrescarSenal(panel.closest('[data-pend-mount]'), id, sig);
            _renderPanel(panel, id, sig);
          } catch (e) {
            okBtn.disabled = false; okBtn.textContent = 'Posponer';
            motivo.placeholder = e?.message || 'No se pudo posponer';
            motivo.value = motivo.value || ''; motivo.focus();
          }
        };
      });
    });
    panel.querySelectorAll('[data-react]').forEach(btn => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          const fila = btn.closest('.bj-row');
          await SenalesService.reactivarPendiente({ col: fila.dataset.col, id: fila.dataset.row });
          await _refrescarSenal(panel.closest('[data-pend-mount]'), id, sig);
          _renderPanel(panel, id, sig);
        } catch (e) { btn.disabled = false; console.warn('[HomeSignals] reactivar:', e); }
      });
    });
    // Tomar / soltar no tocan el conteo (en curso sigue pendiente): solo
    // repintan el panel.
    const _accionCurso = (selector, fn) => {
      panel.querySelectorAll(selector).forEach(btn => {
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          try {
            const fila = btn.closest('.bj-row');
            await fn({ col: fila.dataset.col, id: fila.dataset.row });
            _renderPanel(panel, id, sig);
          } catch (e) { btn.disabled = false; console.warn('[HomeSignals] curso:', e); }
        });
      });
    };
    _accionCurso('[data-tomar]', (a) => SenalesService.tomarPendiente(a));
    _accionCurso('[data-soltar]', (a) => SenalesService.soltarPendiente(a));
  }

  // Tras posponer/reactivar el conteo del tile cambia: se recalcula esa señal
  // y se tira la caché de sesión para que la próxima visita no reviva el
  // número viejo.
  async function _refrescarSenal(mount, id, sig) {
    try {
      const n = await sig.count({});
      if (mount) _pintaVal(mount, id, n);
    } catch (e) { /* el conteo viejo se queda; la caché igual se invalida */ }
    try {
      Object.keys(sessionStorage)
        .filter(k => k.startsWith(CACHE_PREFIX))
        .forEach(k => sessionStorage.removeItem(k));
    } catch (e) { /* sin storage */ }
  }

  function _wireExpansion(mount) {
    mount.setAttribute('data-pend-mount', '1');
    // Re-render (p.ej. "Ver como" del admin): el innerHTML nuevo borró el
    // panel, así que el estado se resetea; el listener NO se duplica — dos
    // listeners harían que cada clic abriera y cerrara en el mismo acto.
    _panelAbierto = null;
    if (mount._pendWired) return;
    mount._pendWired = true;
    let panel = null;
    mount.addEventListener('click', (ev) => {
      const tile = ev.target.closest('[data-signal]');
      if (!tile || !mount.contains(tile)) return;
      const id = tile.dataset.signal;
      const sig = SIGNALS[id];
      // Uso (2026-10-15): qué señal se toca de verdad. `home.<id>` por clic
      // (abrir el panel o navegar); el segundo clic, que cierra, no cuenta.
      // La apertura automática del técnico (AUTO_ABRIR) no es un clic de nadie:
      // contaba 41 "clics" en S5 en cuatro semanas.
      if (_panelAbierto !== id && window.Uso && !mount._autoAbriendo) Uso.accion(`home.${id}`);
      if (!sig || (typeof sig.items !== 'function' && typeof sig.panel !== 'function')) return; // tile normal: navega
      if (_navega(id, mount._renderOpts?.rolEfectivo)) return;   // este rol la trabaja en su bandeja
      if (panel && !mount.contains(panel)) panel = null;
      ev.preventDefault();
      if (_panelAbierto === id) {                            // segundo clic: cierra
        panel?.remove(); panel = null; _panelAbierto = null;
        tile.setAttribute('aria-expanded', 'false');
        return;
      }
      mount.querySelectorAll('[data-signal][aria-expanded]')
        .forEach(t => t.setAttribute('aria-expanded', 'false'));
      if (!panel) {
        panel = document.createElement('div');
        panel.className = 'bj-panel';
        mount.appendChild(panel);
      }
      _panelAbierto = id;
      tile.setAttribute('aria-expanded', 'true');
      _renderPanel(panel, id, sig);
    });
  }

  /**
   * Renderiza la fila de señales en #mountId y dispara los conteos.
   * @param {Object} opts
   * @param {string} opts.rolEfectivo  rol tras "Ver como" (gating visual)
   * @param {string} opts.uid          uid REAL (las queries corren como el usuario real)
   * @param {string} [opts.mountId]    contenedor; default 'signalsRow'
   */
  async function render({ rolEfectivo, uid, user = null, mountId = 'signalsRow' }) {
    const mount = document.getElementById(mountId);
    if (!mount) return;

    const ids = (POR_ROL[rolEfectivo] || []).filter(id => {
      const sig = SIGNALS[id];
      if (!sig || !window.MODULOS) return false;
      // `modulo` puede ser string o lista (señales que migran de módulo, S15).
      const mods = Array.isArray(sig.modulo) ? sig.modulo : [sig.modulo];
      return mods.some(m => MODULOS.puedeVer(rolEfectivo, m));
    });

    // (El gate por aggregatesDisponibles() se quitó el 2026-08-24: era el
    // guard que escondió la fila COMPLETA desde el estreno — el SDK compat
    // nunca tuvo count() y nadie vio degradarse nada. Los conteos ahora
    // funcionan siempre, por agregado o por scan acotado.)
    // Antes de cualquier pintado: _pintaVal mira el rol para saber si un
    // conteo va a la fila o a la tarjeta de su módulo. Un render nuevo empieza
    // con las tarjetas limpias.
    mount._renderOpts = { rolEfectivo, uid, user };
    mount._enTarjeta = {};
    _pintaTarjetas(mount);
    _wireTarjetas();
    if (!ids.length) {
      mount.style.display = 'none';
      return;
    }

    // data-n = cuántas señales trae el rol: la rejilla se ajusta a ese número
    // en vez de asumir 4 fijas, que dejaba huérfana la quinta de admin y
    // gerencia en una segunda fila (ver .kpis en ceco-command.css).
    mount.style.display = '';
    mount._signalOrder = ids;
    mount.classList.remove('signals-all-zero');
    // Una fila de fichas (2026-12-11). Antes eran tres pisos —tarjetas,
    // "Seguimiento" y "Al día"— que medían 243 px para el admin y empujaban
    // el buscador y los módulos, que es lo que la gente usa. Ahora: una ficha
    // por señal que NO está en cero; las de EN_TARJETA van en su módulo.
    // El técnico (AUTO_ABRIR) conserva su tarjeta con la lista abierta.
    const chips = !AUTO_ABRIR[rolEfectivo];
    mount.classList.toggle('signals--chips', chips);
    const enFila = ids.filter(id => !_enTarjeta(id, rolEfectivo));
    mount.innerHTML = `<div class="kpis" data-n="${enFila.length}"${enFila.length ? '' : ' hidden'}>${enFila.map(id => _tileHtml(id, SIGNALS[id], _navega(id, rolEfectivo))).join('')}<button type="button" class="kpis-refresh" data-signals-refresh title="Volver a contar ahora" aria-label="Volver a contar"><i data-lucide="refresh-cw"></i></button></div>
      <div class="kpis-foot">
        <div class="kpis-zero" hidden><span class="kpis-zero__label">${chips ? 'Todo al día' : 'Al día:'}</span>
          <div class="kpis-zero__items" role="group" aria-label="Sin pendientes"></div></div>
      </div>`;
    if (typeof lucide !== 'undefined') lucide.createIcons();
    mount.querySelector('.kpis-refresh')?.addEventListener('click', () => _recontar(mount, true));
    // La expansión se cablea ANTES de resolver los conteos: el camino de la
    // caché hace `return` temprano y sin esto las señales cacheadas no abrían.
    _wireExpansion(mount, ids);
    _wireAprobaciones(mount, { rolEfectivo, uid, user });
    if (AUTO_ABRIR[rolEfectivo] && ids.includes(AUTO_ABRIR[rolEfectivo])) {
      const tile = mount.querySelector(`[data-signal="${AUTO_ABRIR[rolEfectivo]}"]`);
      if (tile) setTimeout(() => {
        if (_panelAbierto === AUTO_ABRIR[rolEfectivo]) return;
        mount._autoAbriendo = true;
        try { tile.click(); } finally { mount._autoAbriendo = false; }
      }, 0);
    }

    const setVal = (id, n, opts) => _pintaVal(mount, id, n, opts);
    const dropTile = (id, { sync = true } = {}) => {
      if (_enTarjeta(id, rolEfectivo)) { _pintaVal(mount, id, null); return; }
      mount.querySelector(`[data-signal="${id}"]`)?.remove();
      if (sync) _sincronizarN(mount);
    };

    // mount._renderOpts (arriba) también sirve para recontar al volver
    // (pageshow/visibilidad) o con el botón "Actualizar" sin repintar la fila
    // (auditoría UX 2026-09-28).

    const cacheHit = _readCache(uid, rolEfectivo);
    const cached = cacheHit && cacheHit.counts;
    if (cached) {
      // Un solo pintado desde la caché, INCLUIDAS las frescas (aprobaciones,
      // órdenes por crear) con su último valor conocido: así cada tarjeta
      // nace en la zona que le toca y el recuento de las frescas solo cambia
      // el número (y mueve la tarjeta únicamente si pasó de 0 a algo o al
      // revés). Antes las frescas nacían en la rejilla como "cargando" y
      // saltaban a "Al día" un segundo después.
      ids.forEach(id => {
        const v = cached[id];
        // number o string: el conteo por scan reporta "400+" cuando topa.
        if (typeof v === 'number' || typeof v === 'string') setVal(id, v, { sync: false });
        else if (!SIGNALS[id].fresh) dropTile(id, { sync: false });
      });
      _sincronizarN(mount);
      _applyDeltas(mount, ids, cached, _rotateSnapshot(uid, rolEfectivo, cached));
      _pintaActualizado(mount, cacheHit.t);
      await _refrescarAprobaciones(mount);
      return;
    }

    // Camino frío: los números se rellenan conforme llegan, pero las
    // tarjetas NO se mueven hasta que todos los conteos terminaron. Y nacen
    // ya en su zona si se sabe qué estaba en cero la última vez; si no se
    // sabe nada (primera visita en este navegador), la fila muestra un
    // esqueleto compacto en vez de ocho tarjetas "cargando".
    const ceros = _readLayout(uid, rolEfectivo);
    const ultimos = _readUltimos(uid, rolEfectivo);
    const grid = mount.querySelector('.kpis');
    let skel = null;
    if (ultimos) {
      // Pestaña nueva / primera del día (2026-09-30): los últimos números
      // conocidos salen YA, con su antigüedad en la franja ("Actualizado hace
      // N min"), y los reales los reemplazan al llegar. Las señales frescas
      // (aprobaciones) no se pintan viejas: esperan su conteo.
      // Las frescas también nacen con su último valor (2026-10-15): si esperan
      // "cargando" en su grupo, el grupo "Aprobar" en cero pintaba un recuadro
      // blanco grande durante un segundo antes de esconderse. El recuento
      // fresco las corrige enseguida, igual que en el camino de la caché.
      ids.forEach(id => {
        const v = ultimos.counts[id];
        if (typeof v === 'number' || typeof v === 'string') setVal(id, v, { sync: false });
      });
      _sincronizarN(mount);
      _pintaActualizado(mount, ultimos.t);
    } else if (ceros) {
      ids.forEach(id => {
        if (!ceros[id]) return;
        const tile = mount.querySelector(`[data-signal="${id}"]`);
        if (!tile) return;
        if ((SOLO_SI_HAY[rolEfectivo] || []).includes(id)) tile.remove();
        else tile.classList.add('is-cero');
      });
      _sincronizarN(mount);
    } else if (grid && enFila.length) {
      skel = document.createElement('div');
      skel.className = 'kpis-skel';
      skel.setAttribute('aria-busy', 'true');
      skel.setAttribute('aria-label', 'Contando pendientes…');
      grid.hidden = true;
      grid.insertAdjacentElement('beforebegin', skel);
    }
    const counts = {};
    await Promise.all(ids.map(async (id) => {
      try {
        counts[id] = await SIGNALS[id].count({ rolEfectivo, uid, user });
        setVal(id, counts[id], { sync: false });
      } catch (err) {
        // permiso denegado / índice faltante → fuera la tarjeta, el home sigue.
        console.warn(`[HomeSignals] señal ${id} no disponible:`, err?.code || err);
        // Una aprobación no debe desaparecer ni parecer cero si falta red.
        if (SIGNALS[id].fresh) setVal(id, '—', { sync: false });
        else dropTile(id, { sync: false });
      }
    }));
    if (skel) skel.remove();
    _sincronizarN(mount);   // también decide si la fila se ve (grid.hidden)
    _writeCache(uid, rolEfectivo, counts);
    _applyDeltas(mount, ids, counts, _rotateSnapshot(uid, rolEfectivo, counts));
    _pintaActualizado(mount, Date.now());
  }

  /* ── Frescura de los conteos (auditoría UX 2026-09-28, 4.1 #8) ──────────
     Los conteos salen de una caché de 5 min: asignabas una orden, volvías y
     "por asignar" seguía igual. Ahora (1) la fila dice de cuándo es el
     número, con un botón para actualizar, y (2) al volver a la pestaña o
     desde el bfcache se recuenta solo si el número tiene más de un minuto
     (cambiar de pestaña a cada rato no dispara consultas). */
  // 5 min, igual que el TTL de la caché de señales (2026-09-30). Con 60 s,
  // recepción recontaba 108 veces por hora al volver a la pestaña (audit
  // log), y cada recuento tiraba las listas memo y bajaba 250-350 docs. El
  // botón "Actualizar" sigue forzando.
  const RECUENTO_MIN_MS = 5 * 60 * 1000;

  function _haceTexto(t) {
    const min = Math.floor((Date.now() - t) / 60000);
    if (min < 1) return 'Actualizado hace un momento';
    return `Actualizado hace ${min} min`;
  }

  function _pintaActualizado(mount, t) {
    mount._renderT = t;
    let meta = mount.querySelector('.kpis-meta');
    if (!meta) {
      meta = document.createElement('div');
      meta.className = 'kpis-meta';
      meta.innerHTML = '<span class="kpis-meta__t"></span>'
        + '<button type="button" class="kpis-meta__btn" data-signals-refresh title="Volver a contar ahora">'
        + '<i data-lucide="refresh-cw"></i> Actualizar</button>';
      (mount.querySelector('.kpis-foot') || mount).appendChild(meta);
      meta.querySelector('[data-signals-refresh]').addEventListener('click', () => _recontar(mount, true));
      if (typeof lucide !== 'undefined') lucide.createIcons();
    }
    // En la fila de fichas el texto comparte renglón con ellas: recién contado
    // no dice nada, y después solo "hace N min" (la hora va en el title).
    const hora = new Date(t).toLocaleTimeString('es-PA', { hour: '2-digit', minute: '2-digit' });
    const corto = mount.classList.contains('signals--chips');
    const min = Math.floor((Date.now() - t) / 60000);
    meta.querySelector('.kpis-meta__t').textContent = corto ? (min < 1 ? '' : `hace ${min} min`) : _haceTexto(t);
    meta.title = corto ? `Conteos de las ${hora}` : hora;
  }

  // Recuenta las señales que siguen en pantalla SIN repintar la fila (un
  // panel abierto se queda abierto). Lo que falle conserva el número viejo.
  async function _recontar(mount, forzar = false) {
    const o = mount._renderOpts;
    if (!o || mount._recontando) return;
    if (!forzar && mount._renderT && Date.now() - mount._renderT < RECUENTO_MIN_MS) {
      _pintaActualizado(mount, mount._renderT);
      return;
    }
    mount._recontando = true;
    if (forzar && window.Uso) Uso.accion('home.actualizar');
    const btns = mount.querySelectorAll('[data-signals-refresh]');
    btns.forEach(b => { b.disabled = true; });
    try {
      // Las listas memo (5 min) solo se tiran cuando la persona pide
      // "Actualizar"; en el recuento automático el TTL ya las mantiene frescas.
      if (forzar && window.SenalesService?.invalidarListas) SenalesService.invalidarListas();
      if (forzar && window.TocaService?.invalidar) TocaService.invalidar();
      const previos = (_readCache(o.uid, o.rolEfectivo) || {}).counts || {};
      const counts = { ...previos };
      // Las `fresh` (aprobaciones, órdenes por crear) las recuenta
      // _refrescarAprobaciones: aquí solo con el botón, para no pagarlas dos veces.
      const ids = (mount._signalOrder || [])
        .filter(id => (mount.querySelector(`[data-signal="${id}"]`) || _enTarjeta(id, o.rolEfectivo)) && !SIGNALS[id].fresh);
      if (forzar) _refrescarAprobaciones(mount);
      await Promise.all(ids.map(async (id) => {
        try {
          const n = await SIGNALS[id].count(o);
          if (mount._renderOpts !== o) return;
          counts[id] = n;
          _pintaVal(mount, id, n, { sync: false });
        } catch (e) { /* se queda el número anterior */ }
      }));
      if (mount._renderOpts !== o) return;
      _sincronizarN(mount);   // un solo acomodo, no uno por conteo
      _writeCache(o.uid, o.rolEfectivo, counts);
      _pintaActualizado(mount, Date.now());
    } finally {
      mount._recontando = false;
      btns.forEach(b => { b.disabled = false; });
    }
  }

  // Aprobar en otra página/pestaña y volver (incluido bfcache) debe cambiar
  // el número, sin volver a ejecutar las consultas del resto del dashboard.
  async function _refrescarAprobaciones(mount) {
    const ctx = mount._aprobacionesCtx;
    if (!ctx) return;
    const nuevos = {};
    // En la fila (tiene ficha) o en la tarjeta de su módulo para este rol.
    const viva = (id) => !!mount.querySelector(`[data-signal="${id}"]`)
      || (_enTarjeta(id, mount._renderOpts?.rolEfectivo) && (mount._signalOrder || []).includes(id));
    await Promise.all(Object.entries(SIGNALS).filter(([, sig]) => sig.fresh).map(async ([id, sig]) => {
      if (!viva(id)) return;
      try {
        const n = await sig.count(ctx);
        if (mount._aprobacionesCtx !== ctx) return;
        nuevos[id] = n;
        _pintaVal(mount, id, n, { sync: false });
      } catch (e) {
        if (mount._aprobacionesCtx !== ctx) return;
        const tile = mount.querySelector(`[data-signal="${id}"]`);
        if (tile) {
          _pintaVal(mount, id, '—', { sync: false });
          tile.title = 'No se pudo consultar. Abre el Centro de gestión para reintentar.';
        } else if (viva(id)) {
          _pintaVal(mount, id, '—', { sync: false });   // en la tarjeta: no se pinta, tampoco un número viejo
        }
      }
    }));
    if (mount._aprobacionesCtx !== ctx) return;
    _sincronizarN(mount);   // un solo acomodo para todas las frescas
    // Su último valor entra a la caché para que la próxima carga las pinte
    // en su zona desde el primer momento (siempre se recuentan igual).
    const o = mount._renderOpts;
    if (o && Object.keys(nuevos).length) {
      const hit = _readCache(o.uid, o.rolEfectivo);
      if (hit && hit.counts) {
        const counts = { ...hit.counts, ...nuevos };
        try { sessionStorage.setItem(_cacheKey(o.uid, o.rolEfectivo), JSON.stringify({ t: hit.t, counts })); } catch { /* sin caché */ }
        _writeLayout(o.uid, o.rolEfectivo, counts);
      }
    }
  }

  function _wireAprobaciones(mount, ctx) {
    mount._aprobacionesCtx = ctx;
    if (mount._aprobacionesWired) return;
    mount._aprobacionesWired = true;
    // Además de las aprobaciones (siempre frescas), el resto se recuenta si
    // el número ya tiene más de un minuto (ver _recontar).
    window.addEventListener('pageshow', e => {
      if (e.persisted) { _refrescarAprobaciones(mount); _recontar(mount); }
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) { _refrescarAprobaciones(mount); _recontar(mount); }
    });
  }

  return { render, SIGNALS, POR_ROL, EN_TARJETA, CON_CERO };
})();

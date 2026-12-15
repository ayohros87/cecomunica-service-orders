// @ts-nocheck
/* ========================================
 * ORDENES RENDER - Row + equipment table builders
 * Pure DOM construction; does not read Firestore (callers pass data).
 * ======================================== */

function mostrarFeedbackEquipo(equipoId, tipo = 'success') {
  const fila = document.querySelector(`tr[data-equipo-id="${equipoId}"]`);
  if (!fila) return;

  fila.classList.remove('feedback-success', 'feedback-update');
  void fila.offsetWidth;
  fila.classList.add(`feedback-${tipo}`);

  setTimeout(() => {
    fila.classList.remove(`feedback-${tipo}`);
  }, 1200);
}
window.mostrarFeedbackEquipo = mostrarFeedbackEquipo;

function obtenerIconoLapiz(id, campo, valorActual) {
  return `
    <button class="lapiz" data-action="editar-campo-equipo" data-id="${id}" data-campo="${campo}" data-valor="${valorActual}">
      <svg xmlns="http://www.w3.org/2000/svg" class="lapiz-icon" viewBox="0 0 24 24" width="16" height="16">
        <path fill="#aaa" d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1.003 1.003 0 000-1.42l-2.34-2.34a1.003 1.003 0 00-1.42 0l-1.83 1.83 3.75 3.75 1.84-1.82z"/>
      </svg>
    </button>
  `;
}

// Edad en cola (§5.22, aprobado 2026-08-18): pill discreto junto a la fecha
// SOLO en POR ASIGNAR / RECIBIDO EN MOSTRADOR estancados — 9 órdenes >30 días
// eran inventario fantasma que la bandeja no distinguía de lo de ayer. Ámbar
// a los 14 días, rojo a los 30. Sin animación ni bloqueo: informa, no estorba.
// Desde 2026-11-11 también en COMPLETADO de PROGRAMACIÓN/REPARACIÓN (lo que
// espera retiro del cliente): cuenta desde fecha_completado, ámbar al umbral
// de escalación (retiro_escalacion_dias, 15) y rojo a los 30. Era el dato que
// la jefa de taller llevaba en un Excel aparte. Si la nota de entrega ya se
// imprimió, un segundo chip lo dice: casi siempre significa que el cliente ya
// se llevó los radios y falta registrar la entrega.
function edadChip(ordenData, estado) {
  const enRetiro = estado === "COMPLETADO (EN OFICINA)"
    && typeof esOrdenEntrada === 'function' && !esOrdenEntrada(ordenData) && !esOrdenVisita(ordenData);
  if (!enRetiro && estado !== "POR ASIGNAR" && estado !== "RECIBIDO EN MOSTRADOR") return "";
  // Para RECIBIDO cuenta desde la recepción si existe (estancado EN ese paso).
  const f = enRetiro ? ordenData.fecha_completado
    : (estado === "RECIBIDO EN MOSTRADOR" && ordenData.fecha_recepcion) ? ordenData.fecha_recepcion : ordenData.fecha_creacion;
  const ms = f?.toDate ? f.toDate().getTime() : (f ? new Date(f).getTime() : NaN);
  let out = "";
  if (isFinite(ms)) {
    const dias = Math.floor((Date.now() - ms) / 86400000);
    const umbral = enRetiro ? (window.SenalesService?._cfgMemo?.retiroDias || window.PendientesDomain?.DEFAULTS?.retiro_dias || 15) : 14;
    if (dias >= umbral) {
      const nivel = dias >= 30 ? "edad-chip--critica" : "edad-chip--alta";
      const que = enRetiro ? `${dias} días lista sin que el cliente la retire` : `${dias} días en «${estadoCompacto(estado, ordenData).toLowerCase()}»`;
      out += ` <span class="edad-chip ${nivel}" title="${que}">${dias} d</span>`;
    }
  }
  const imp = enRetiro && ordenData.nota_entrega_impresa;
  if (imp?.at) {
    out += ` <span class="edad-chip edad-chip--nota" title="Nota de entrega impresa el ${formatFecha(imp.at)}${imp.por_email ? ' por ' + escapeHtml(imp.por_email) : ''}. Si el cliente ya se llevó los equipos, falta registrar la entrega.">nota impresa</span>`;
  }
  return out;
}

// Seguimiento de retiro (Solangel, 2026-10-22): la última nota de lo hablado
// con el cliente que no retira. Una por orden; se edita desde el menú ⋯.
function seguimientoRetiroHtml(ordenData, estado) {
  const s = ordenData.seguimiento_retiro;
  if (estado !== "COMPLETADO (EN OFICINA)" || !s?.nota) return "";
  return `<div class="seg-retiro" title="Seguimiento de retiro · ${escapeHtml(s.por_email || '')} · ${formatFecha(s.at)}">${escapeHtml(s.nota)}</div>`;
}

// Tooltip del nombre de cliente truncado, en UNA pasada diferida.
// Medir por fila mientras se construye la tabla (scrollWidth/offsetWidth
// justo tras el appendChild) forzaba 50 layouts síncronos por pintado, y el
// primero de ellos caía con el <tbody> recién vaciado: ahí es donde se perdía
// la posición del scroll. Aquí se lee todo junto, en rAF, con la tabla ya
// completa: un solo layout y sin encogimiento intermedio.
function marcarClientesTruncados(scope) {
  const raices = Array.isArray(scope) ? scope.filter(Boolean) : (scope ? [scope] : [document]);
  requestAnimationFrame(() => {
    const pendientes = [];
    raices.forEach(r => {
      r.querySelectorAll?.('.cliente-text[data-nombre-completo]').forEach(el => {
        // Lectura pura: nada de escrituras en este bucle.
        if (el.scrollWidth > el.offsetWidth) pendientes.push(el);
      });
    });
    pendientes.forEach(el => { el.title = el.dataset.nombreCompleto; });
  });
}
window.marcarClientesTruncados = marcarClientesTruncados;

function renderizarOrdenYEquipos(ordenId, ordenData, equipos, contenedor) {
  const equiposNormalizados = Array.isArray(equipos) ? equipos : [];
  const sinEquipos = equiposNormalizados.length === 0;
  // Render only the layout the user is currently looking at. A
  // breakpoint-change listener at the bottom of this file triggers a
  // re-render when the user crosses the 768px boundary, so swapping
  // is correct even if the user resizes mid-session.
  const isMobile = APP.utils.isMobileLayout();

  function normalizarTipo(tipo) {
    return (tipo || "")
      .trim()
      .toUpperCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "");
  }

  const estado = (ordenData.estado_reparacion || "POR ASIGNAR").toUpperCase();
  // Contador único de fotos (auditoría UX 2026-09-28, 4.2 #16): se calcula
  // sobre el doc (galería de la orden + histórico por equipo), así una orden
  // vieja con fotos solo en equipos[i].fotos[] también muestra el badge.
  const fotosTallerCount = (typeof OrdenesService !== "undefined" && OrdenesService.contarFotosOrden)
    ? OrdenesService.contarFotosOrden(ordenData)
    : Number(ordenData.fotos_taller_count || 0);

  if (!isMobile) {
  const filaOrden = document.createElement("tr");
  filaOrden.setAttribute("data-orden-id", ordenId);
  const tieneNota = ordenData.nota_tecnica && ordenData.nota_tecnica.trim() !== "";
  const estiloNota = tieneNota ? 'background-color: #d4edda;' : '';
  const tooltipNota = tieneNota
    ? ordenData.nota_tecnica.slice(0, 80).replace(/"/g, "'")
    : 'Agregar nota técnica';
  const indicadorNota = tieneNota
    ? `<span class="nota-tecnica-indicador" title="Notas técnicas: ${tooltipNota}">🧠</span>`
    : "";
  const fotosBadge = fotosTallerCount > 0
    ? `<span class="fotos-taller-badge" title="Ver fotos de la orden" data-action="go-fotos-taller" data-orden-id="${ordenId}" data-stop-propagation="true" role="button" tabindex="0"><i data-lucide="camera"></i> ${fotosTallerCount}</span>`
    : "";

  filaOrden.style.cursor = "pointer";
  filaOrden.setAttribute('data-estado', estado);
  // Keyboard accessibility: row acts as a disclosure button.
  filaOrden.setAttribute('tabindex', '0');
  filaOrden.setAttribute('role', 'button');
  filaOrden.setAttribute('aria-expanded', 'false');
  filaOrden.setAttribute('aria-label', `Detalles de la orden ${ordenId}`);
  // (El dot de "trabajo" que abría la fila se retiró: trabajo_estado no tiene
  // escritor desde que se eliminó trabajar-orden [2026-07-06] — el punto gris
  // era ruido sin señal. Auditoría órdenes P2.)

  // Una DEVOLUCION no lleva equipos[]: lo suyo son los esperados del
  // check-in (devolucion.esperados). El triangulo "orden sin equipos" era
  // falsa alarma en TODAS las devoluciones (reporte del dueno 2026-09-03).
  const sinEquiposEsNormal = typeof esOrdenDevolucion === 'function' && esOrdenDevolucion(ordenData);
  const iconoAdvertencia = (sinEquipos && !sinEquiposEsNormal)
    ? '<span title="Orden sin equipos" style="cursor:help;margin-left:6px;vertical-align:middle;"><i data-lucide="alert-triangle" class="warn-icon" style="color:#d97706;width:15px;height:15px;"></i></span>'
    : '';

  let iconoContrato = '';
  // Orden nacida de una GESTIÓN del Centro (reemplazo, demo, aumento): el
  // amarre operativo es el expediente, tenga o no contrato interno — se
  // enlaza directo en vez del ícono rojo de "no aplica contrato" (2026-09-07).
  const gestionId = ordenData.gestion?.id ? String(ordenData.gestion.id) : '';
  const gestionLink = gestionId
    ? `<a class="orden-gestion-link" href="../clientes/centro.html?id=${encodeURIComponent(ordenData.cliente_id || '')}&g=${encodeURIComponent(gestionId)}"
         title="Gestión ${escapeHtml(gestionId)} — abrir el expediente en el Centro de gestión" data-stop-propagation="true"
         style="margin-left:4px;vertical-align:middle;text-decoration:none;display:inline-flex;align-items:center;gap:2px;font-size:var(--fs-micro);color:#1d4ed8;"><i data-lucide="folder-open" style="width:15px;height:15px;"></i>${escapeHtml(gestionId)}</a>`
    : '';
  if (normalizarTipo(ordenData.tipo_de_servicio) === "PROGRAMACION") {
    if (ordenData.contrato) {
      if (ordenData.contrato.aplica === true) {
        // El NÚMERO a la vista (Brenda, 2026-11-20): antes solo salía la
        // cadena verde con el número en el tooltip, mientras la gestión y la
        // factura sí se leían en la fila — para saber de qué contrato era una
        // orden había que abrirla. Quien ve el Centro llega al contrato con un
        // clic; el resto lo lee.
        const numero = String(ordenData.contrato.contrato_id || '').trim();
        const num = escapeHtml(numero);
        const estilo = 'margin-left:4px;vertical-align:middle;display:inline-flex;align-items:center;gap:2px;font-size:var(--fs-micro);color:#059669;white-space:nowrap;text-decoration:none;';
        const icono = '<i data-lucide="link" style="color:#059669;width:15px;height:15px;"></i>';
        const alCentro = !!(window.MODULOS && MODULOS.puedeVer(APP.state.userRole || '', 'centro')
          && ordenData.cliente_id && ordenData.contrato.contrato_doc_id);
        iconoContrato = !numero
          ? `<span title="Contrato: ID no disponible" style="cursor:help;${estilo}">${icono}</span>`
          : alCentro
            ? `<a class="orden-contrato-num" href="../clientes/centro.html?id=${encodeURIComponent(ordenData.cliente_id)}&contrato=${encodeURIComponent(ordenData.contrato.contrato_doc_id)}"
                 title="Contrato ${num} — abrirlo en el Centro de gestión" data-stop-propagation="true" style="${estilo}">${icono}${num}</a>`
            : `<span class="orden-contrato-num" title="Contrato ${num}" style="${estilo}">${icono}${num}</span>`;
      } else if (ordenData.contrato.aplica === false && gestionLink) {
        iconoContrato = '';
      } else if (ordenData.contrato.aplica === false && facturaVentaDe(ordenData)) {
        // Venta directa (Brenda, 2026-10-08): la factura es su amarre, como el
        // contrato en las demás. Se ve el número, no la prohibición roja.
        const fact = escapeHtml(facturaVentaDe(ordenData));
        iconoContrato = `<span title="Venta directa — factura ${fact}" style="cursor:help;margin-left:4px;vertical-align:middle;display:inline-flex;align-items:center;gap:2px;font-size:var(--fs-micro);color:#059669;"><i data-lucide="receipt" style="width:15px;height:15px;"></i>${fact}</span>`;
      } else if (ordenData.contrato.aplica === false) {
        const motivoShort = ordenData.contrato.motivo_no_aplica || 'Sin motivo';
        iconoContrato = `<span title="No aplica contrato: ${motivoShort}" style="cursor:help;margin-left:4px;vertical-align:middle;"><i data-lucide="ban" style="color:#dc2626;width:15px;height:15px;"></i></span>`;
      }
    } else {
      iconoContrato = '<span title="PROGRAMACIÓN sin contrato registrado" style="cursor:help;margin-left:4px;vertical-align:middle;"><i data-lucide="alert-triangle" style="color:#f59e0b;width:15px;height:15px;"></i></span>';
    }
  }

  filaOrden.innerHTML = `
    <td>
      <i data-lucide="chevron-right" class="flecha"></i>
      <button type="button" class="orden-id orden-id--btn" data-action="ver-ficha" data-orden-id="${ordenId}" data-stop-propagation="true" title="Abrir la ficha de la orden">${ordenId}</button>
      ${fotosBadge}
    </td>
    <td class="client-name-cell">
      <div class="cliente-cell">
        <span class="cliente-text">${escapeHtml(nombreClienteDe(ordenData))}</span>
        <span class="cliente-icon">${iconoAdvertencia}${iconoContrato}${gestionLink}</span>
      </div>${seguimientoRetiroHtml(ordenData, estado)}
    </td>
    <td>${(() => {
      // Reskin F4 slice 3 (propuesta): avatar de iniciales junto al técnico.
      const ini = String(ordenData.tecnico_asignado || '').trim()
        .split(/\s+/).map(p => p[0]).slice(0, 2).join('').toUpperCase();
      // El title lleva el nombre: en mesa estrecha solo se ve el avatar (P4).
      return ini ? `<span class="tec-avatar" title="${escapeHtml(ordenData.tecnico_asignado)}" aria-hidden="true">${ini}</span>` : '';
    })()}<span class="tec-nombre">${escapeHtml(ordenData.tecnico_asignado)}</span>${indicadorNota}</td>
    <td>${tipoChip(ordenData.tipo_de_servicio)}</td>
    <td><span class="chip-estado ${getEstadoClass(estado, ordenData)}" title="${estadoTooltip(estado, ordenData)}">${estadoLegible(estadoCompacto(estado, ordenData))}</span></td>
    <td>${formatFecha(ordenData.fecha_creacion)}${edadChip(ordenData, estado)}</td>
    <td class="col-fecha-entrega">${formatFecha(ordenData.fecha_entrega)}</td>
    <td class="acciones"><div class="acciones-wrap">${botonesFlujo(ordenId, estado, ordenData)}${botonesGestion(ordenId, estado, tooltipNota, estiloNota)}</div></td>
  `;

  // Row click/keydown handling is delegated at the table level — see
  // the `initOrdenRowDelegation` IIFE at the bottom of this file.
  // Marker attribute identifies rows that should toggle on click/Enter.
  filaOrden.setAttribute("data-orden-row", "1");
  // Nombre para las sondas automáticas (uso-auto.js): sin esto el clic en la
  // fila salía como "estado.orden-row", el control más pulsado y el menos claro.
  filaOrden.setAttribute("data-sonda", "fila-orden");

  contenedor.appendChild(filaOrden);
  // Fila de detalle LAZY (auditoría P3.17): antes se construía aquí, EAGER,
  // para las 50 órdenes de la página (~55% de los ~10,000 nodos de cada
  // pintado, oculta casi toda). Ahora la construye _crearFilaDetalle al
  // PRIMER expand (_toggleOrdenRow) — el snapshot re-pinta solo filas
  // compactas y las expandidas se reconstruyen al re-expandir
  // (renderOrdersList preserva cuáles estaban abiertas).

  // El tooltip del nombre largo se resuelve DESPUÉS, en una sola pasada
  // (marcarClientesTruncados). Medirlo aquí —scrollWidth/offsetWidth sobre
  // la fila recién insertada— forzaba un layout síncrono POR FILA, y como
  // renderOrdersList vacía el <tbody> antes de reconstruirlo, ese layout
  // ocurría con la tabla casi vacía: el documento se encogía, el navegador
  // recortaba window.scrollY al nuevo máximo y la página saltaba al tope
  // (reporte 2026-08-28: "hago scroll y me lanza hacia arriba"). El nombre
  // se guarda en un data-attr para no recalcularlo en la pasada diferida.
  const clientText = filaOrden.querySelector('.cliente-text');
  if (clientText) clientText.dataset.nombreCompleto = nombreClienteDe(ordenData);
  } // ── end !isMobile (desktop layout) ──────────────────────────────────

  if (isMobile) {
    const cardsWrap = document.getElementById("ordersCards");
    if (cardsWrap) {
    const card = document.createElement("div");
    card.className = "card-contrato";
    card.setAttribute("data-orden-id", ordenId);

    const estadoDisplay = (ordenData.estado_reparacion || "POR ASIGNAR").toUpperCase();
    // Drive the per-estado left-rail color (mirrors the desktop
    // table's tr[data-estado=*] rules so cards and rows match).
    card.setAttribute("data-estado", estadoDisplay);
    const tecnicoDisplay = ordenData.tecnico_asignado || "Sin asignar";
    const tieneNotaCard = ordenData.nota_tecnica && ordenData.nota_tecnica.trim() !== "";
    const indicadorNotaCard = tieneNotaCard
      ? `<span class="nota-tecnica-indicador" title="Notas técnicas: ${ordenData.nota_tecnica.slice(0, 80).replace(/"/g, "'")}">🧠</span>`
      : "";
    const tipoDisplay = ordenData.tipo_de_servicio || "—";
    const fotosBadgeMobile = fotosTallerCount > 0
      ? `<span class="fotos-taller-badge mobile" title="Ver fotos de la orden" data-action="go-fotos-taller" data-orden-id="${ordenId}" data-stop-propagation="true" role="button" tabindex="0"><i data-lucide="camera"></i> ${fotosTallerCount}</span>`
      : "";

    // Intervención progress for the card (per-equipo aggregate) —
    // mirrors the per-orden count rendered into the expand panel by
    // renderEquiposTabla (lines 380-384) so techs can scan progress
    // without expanding the order. Same source-of-truth fields:
    // trabajo_tecnico (filled) + intervencion_no_disponible.
    const eqConIntervencion = equiposNormalizados.filter(e => (e.trabajo_tecnico || "").trim()).length;
    const eqNoDisponibles   = equiposNormalizados.filter(e => e.intervencion_no_disponible).length;
    const interHechas       = eqConIntervencion + eqNoDisponibles;
    const totalEquipos      = equiposNormalizados.length;
    const progresoCls = totalEquipos === 0           ? ""
                      : interHechas === totalEquipos ? "card-contrato__progreso--done"
                      : interHechas > 0              ? "card-contrato__progreso--progress"
                      : "";
    const progresoHtml = totalEquipos > 0
      ? `<span class="card-contrato__progreso ${progresoCls}">Intervenciones ${interHechas}/${totalEquipos}</span>`
      : "";

    // botonesFlujo returns `<em>-</em>` when the user's role/order
    // state has no flujo action. That stray <em> in the mobile flex
    // acciones row would render as a literal "-" between buttons.
    // Suppress it on mobile.
    const flujoRaw  = botonesFlujo(ordenId, estado, ordenData);
    const flujoHtml = flujoRaw === "<em>-</em>" ? "" : flujoRaw;

    // Cliente-primero hierarchy (v3 — ui_kits/app-mobile design notes
    // v3/v5/v6). Actions reflect the technician's real flow on mobile:
    //   Tier 1   client (anchor, bold) + estado chip aligned to it
    //   Tier 2   #orden · tipo · técnico (· foto badge if any)
    //   Tier 3   Inicio date            + intervención progress n/m
    //   Actions  Equipos (gateway to per-equipo intervención)
    //          + Flujo (state-advance)
    //          + ··· overflow (Fotos, Notas, Imprimir, Editar, Eliminar)
    card.innerHTML = `
      <div class="card-contrato__tier1">
        <div class="card-contrato__cliente">${_enlacesContexto(ordenData).cliente}</div>
        <span class="chip-estado ${getEstadoClass(estadoDisplay, ordenData)}" title="${estadoTooltip(estadoDisplay, ordenData)}">${estadoCompacto(estadoDisplay, ordenData)}</span>
      </div>
      <div class="card-contrato__tier2">
        <button type="button" class="card-contrato__ord orden-id--btn" data-action="ver-ficha" data-orden-id="${ordenId}" data-stop-propagation="true" title="Abrir la ficha de la orden">#${ordenId}</button>
        <span class="card-contrato__sep" aria-hidden="true">·</span>
        <span class="card-contrato__tipo">${tipoDisplay}</span>
        <span class="card-contrato__sep" aria-hidden="true">·</span>
        <span class="card-contrato__tecnico">${tecnicoDisplay}${indicadorNotaCard}</span>
        ${fotosBadgeMobile}
      </div>
      <div class="card-contrato__tier3">
        <span>Inicio: ${formatFecha(ordenData.fecha_creacion)}${edadChip(ordenData, estado)}</span>
        ${seguimientoRetiroHtml(ordenData, estado)}
        ${progresoHtml}
        ${(() => { const k = _enlacesContexto(ordenData); return k.contrato ? `<span style="font-size:var(--fs-caption);">${k.contrato}</span>` : ''; })()}
        ${ordenData.gestion?.id ? `<a class="orden-gestion-link" data-stop-propagation="true" style="color:#1d4ed8;text-decoration:none;font-size:var(--fs-caption);"
            href="../clientes/centro.html?id=${encodeURIComponent(ordenData.cliente_id || '')}&g=${encodeURIComponent(String(ordenData.gestion.id))}"
            title="Abrir el expediente de la gestión">Gestión ${escapeHtml(String(ordenData.gestion.id))}</a>` : ''}
      </div>
      <div class="acciones">
        <button class="btn btn-primary" data-action="abrir-equipos-mobile" data-stop-propagation="true" data-orden-id="${ordenId}">
          <i data-lucide="package"></i> Equipos
        </button>
        ${flujoHtml}
        ${botonesGestion(ordenId, estado)}
      </div>
    `;

      cardsWrap.appendChild(card);
    }
  }
}
window.renderizarOrdenYEquipos = renderizarOrdenYEquipos;
// La ficha lateral (ordenes-ficha.js) reusa el historial.
window._buildTimelineHTML = (o) => _buildTimelineHTML(o);

// Build the audit-log timeline HTML for an order.
// Derives entries from the dedicated `fecha_*` timestamp fields the
// lifecycle handlers already write. Where the order also has an
// `entrega_por_email` (entrega flow) or `tecnico_asignado` (assign
// flow), the "by" line surfaces who did the action. The `os_logs`
// array carries `{ action, by }` but lacks per-entry timestamps
// (Firestore disallows serverTimestamp() in arrayUnion); the fecha_*
// fields give us both. ORDENES_INDEX_IMPROVEMENTS.md §5.7.
function _buildTimelineHTML(ordenData, opts = {}) {
  const safe = (s) => escapeHtml(String(s ?? ''));
  const entries = [];

  if (ordenData.fecha_creacion) {
    entries.push({
      icon: 'plus-circle',
      label: 'Orden creada',
      ts: ordenData.fecha_creacion,
      by: ordenData.creado_por_email || ordenData.created_by_email || '',
      kind: 'created'
    });
  }
  if (ordenData.fecha_recepcion) {
    entries.push({
      icon: 'package-plus',
      label: 'Recibida en mostrador',
      ts: ordenData.fecha_recepcion,
      by: ordenData.receptor_recepcion_nombre || ordenData.recepcion_por_email || '',
      kind: 'recibido'
    });
  }
  if (ordenData.fecha_asignacion) {
    entries.push({
      icon: 'user-check',
      label: 'Asignada a técnico',
      ts: ordenData.fecha_asignacion,
      by: ordenData.tecnico_asignado || '',
      kind: 'asignado'
    });
  }
  if (ordenData.fecha_completado) {
    entries.push({
      icon: 'check-circle',
      label: 'Completada en oficina',
      ts: ordenData.fecha_completado,
      by: ordenData.completado_por_email || '',
      kind: 'completado'
    });
  }
  if (ordenData.nota_entrega_impresa?.at) {
    entries.push({
      icon: 'clipboard-list',
      label: 'Nota de entrega impresa',
      ts: ordenData.nota_entrega_impresa.at,
      by: ordenData.nota_entrega_impresa.por_email || '',
      kind: 'completado'
    });
  }
  if (ordenData.seguimiento_retiro?.nota) {
    entries.push({
      icon: 'message-square',
      label: `Seguimiento de retiro: ${ordenData.seguimiento_retiro.nota}`,
      ts: ordenData.seguimiento_retiro.at,
      by: ordenData.seguimiento_retiro.por_email || '',
      kind: 'completado'
    });
  }
  if (ordenData.fecha_entrega) {
    // Firma en papel: la nota impresa es la ÚNICA prueba de esta entrega, así
    // que la línea dice si ya está guardada o si sigue en el archivador
    // (auditoría 2026-09-17). Sin esto, "firma en papel" se leía como
    // documentado cuando el papel podía no existir en ningún lado.
    const notaOk = !!ordenData.nota_firmada_url;
    entries.push({
      icon: ordenData.no_recibido ? 'alert-triangle' : 'package-check',
      label: ordenData.no_recibido
        ? `Entregada (firma en papel)${notaOk ? ' · nota guardada' : ' · falta subir la nota'}`
        : 'Entregada al cliente',
      ts: ordenData.fecha_entrega,
      by: ordenData.entrega_por_email || '',
      kind: ordenData.no_recibido ? 'no-recibido' : 'entregado',
      // El papel se puede subir después: con cola en el mostrador la entrega
      // no se tranca, pero la orden lo sigue pidiendo hasta que llegue.
      accion: !ordenData.no_recibido ? ''
        : notaOk
        ? `<a href="${ordenData.nota_firmada_url}" target="_blank" rel="noopener" class="timeline-accion">Ver la nota</a>`
        : `<button type="button" class="timeline-accion" data-action="subir-nota-firmada"
                   data-orden="${safe(ordenData.ordenId || ordenData.id || '')}">Subir la nota</button>`,
    });
  }
  // Orden interna devuelta a bodega (2026-11-20): el motivo es lo único que
  // explica por qué una orden completada no se entregó.
  if (ordenData.devuelta_bodega?.at) {
    const db = ordenData.devuelta_bodega;
    const nv = (db.vuelven || []).length;
    entries.push({
      icon: 'warehouse',
      label: `Devuelta a bodega · ${nv} radio${nv === 1 ? '' : 's'}${db.motivo ? ` — ${db.motivo}` : ''}`,
      ts: db.at,
      by: db.por_email || '',
      kind: 'completado'
    });
  }
  // Reemplazo entregado de un radio de esta orden (2026-11-26, correo de
  // Brenda): el radio viejo salió de la orden y no se entrega. Si no quedaba
  // nada más, la orden se cerró sola (CERRADA (REEMPLAZADO)).
  const _cr = ordenData.cerrada_reemplazo || null;
  for (const [gid, r] of Object.entries(ordenData.reemplazos_entregados || {})) {
    const sal = (r && r.salientes) || [];
    const ent = (r && r.entrantes) || [];
    const que = sal.length
      ? `${sal.join(', ')} reemplazado por ${ent.join(', ')} (${gid})${r.orden_entrega_id ? `, entregado con la orden ${r.orden_entrega_id}` : ''} — no se entrega; queda por revisar en Cecomunica`
      : `Reemplazo ${gid} entregado${r && r.orden_entrega_id ? ` con la orden ${r.orden_entrega_id}` : ''}`;
    const cierra = _cr && _cr.gestion_id === gid;
    entries.push({
      icon: 'replace',
      label: cierra ? `${que}. Orden cerrada: no queda nada por entregar` : que,
      ts: r && r.at,
      by: '',
      kind: 'completado'
    });
  }
  // Reemplazos propuestos desde esta orden (2026-12-11, petición de Solangel):
  // qué radio reemplazó al original, aunque todavía no se haya entregado o se
  // entregue con esta misma orden. El serial entrante vive en la gestión, así
  // que se lee aparte (_gestionesReemplazo) y la línea se completa al llegar.
  if (window.ReemplazoHistorial) {
    for (const l of ReemplazoHistorial.lineas(ordenData, _gestionesReemplazo(ordenData))) {
      entries.push({
        icon: 'replace',
        label: l.label,
        ts: l.ts,
        by: l.by,
        kind: 'completado'
      });
    }
  }
  if (ordenData.fecha_eliminacion) {
    entries.push({
      icon: 'trash-2',
      label: 'Eliminada',
      ts: ordenData.fecha_eliminacion,
      by: '',
      kind: 'eliminado'
    });
  }

  // Sort ascending by epoch — oldest at top, newest at bottom.
  entries.sort((a, b) => {
    const am = a.ts?.toMillis?.() ?? (a.ts instanceof Date ? a.ts.getTime() : 0);
    const bm = b.ts?.toMillis?.() ?? (b.ts instanceof Date ? b.ts.getTime() : 0);
    return am - bm;
  });

  if (entries.length === 0) return '';

  const rowsHtml = entries.map(e => `
    <div class="timeline-entry timeline-entry--${e.kind}">
      <span class="timeline-dot"><i data-lucide="${e.icon}" aria-hidden="true"></i></span>
      <div class="timeline-body">
        <div class="timeline-label">${safe(e.label)}</div>
        <div class="timeline-meta">
          <span class="timeline-date">${safe(formatFechaHora(e.ts))}</span>
          ${e.by ? `<span class="timeline-by">· ${safe(e.by)}</span>` : ''}
          ${e.accion || ''}
        </div>
      </div>
    </div>`).join('');

  // Plegada (orden abierta en la bandeja, 2026-12-14): el historial ocupaba
  // 150 px antes de los equipos, que es a lo que se viene. Queda en una línea
  // con el último paso y se despliega con un clic. Si algún paso trae una
  // acción (subir la nota firmada), nace abierta para no esconderla. La ficha
  // de solo lectura la sigue mostrando entera.
  if (opts.plegada) {
    const ultimo = entries[entries.length - 1];
    const abierta = opts.abierta || entries.some(e => e.accion);
    return `
    <details class="timeline-orden timeline-orden--plegada" data-plegada="1" data-timeline-orden="${safe(ordenData.ordenId || ordenData.id || '')}"${abierta ? ' open' : ''}>
      <summary class="timeline-header" data-stop-propagation="true" data-sonda="orden-linea-tiempo">
        <span class="icon"><i data-lucide="history"></i></span>
        <strong>Línea de tiempo</strong>
        <span class="timeline-resumen">${safe(ultimo.label)} · ${safe(formatFechaHora(ultimo.ts))}${ultimo.by ? ' · ' + safe(ultimo.by) : ''}</span>
        <span class="timeline-ver"><span class="timeline-ver__mas">Ver los ${entries.length} pasos</span><span class="timeline-ver__menos">Ocultar</span></span>
      </summary>
      <div class="timeline-entries">${rowsHtml}</div>
    </details>`;
  }

  return `
    <div class="timeline-orden" data-timeline-orden="${safe(ordenData.ordenId || ordenData.id || '')}">
      <div class="timeline-header">
        <span class="icon"><i data-lucide="history"></i></span>
        <strong>Línea de tiempo</strong>
      </div>
      <div class="timeline-entries">${rowsHtml}</div>
    </div>`;
}

// Gestiones de reemplazo que el historial necesita (2026-12-11). La orden solo
// guarda el id de la gestión; el radio que bodega asignó está en la gestión.
// Devuelve lo que ya está en caché (id → doc, o null si no se pudo leer) y
// pide lo que falta: al llegar, repinta los historiales de esa orden que estén
// en pantalla (detalle expandido y ficha lateral).
const _reemplazoGestionCache = new Map();   // gid → doc | null
const _reemplazoGestionEnVuelo = new Map(); // gid → Promise
const _reemplazoOrdenesPintadas = new Map(); // ordenId → ordenData

function _gestionesReemplazo(ordenData) {
  const out = {};
  const ids = ReemplazoHistorial.gestionIds(ordenData);
  if (!ids.length) return out;
  const ordenId = String(ordenData.ordenId || ordenData.id || '');
  const faltan = [];
  for (const gid of ids) {
    if (_reemplazoGestionCache.has(gid)) out[gid] = _reemplazoGestionCache.get(gid);
    else faltan.push(gid);
  }
  if (!faltan.length || !ordenId) return out;
  _reemplazoOrdenesPintadas.set(ordenId, ordenData);
  const lecturas = faltan.map((gid) => {
    if (!_reemplazoGestionEnVuelo.has(gid)) {
      _reemplazoGestionEnVuelo.set(gid, firebase.firestore().collection('gestiones').doc(gid).get()
        .then((s) => { _reemplazoGestionCache.set(gid, s.exists ? s.data() : null); })
        .catch((e) => {
          // Sin permiso o sin red: la línea se queda en "reemplazo propuesto".
          console.warn('[ordenes-render] gestión de reemplazo no leída', gid, e?.message || e);
          _reemplazoGestionCache.set(gid, null);
        })
        .finally(() => { _reemplazoGestionEnVuelo.delete(gid); }));
    }
    return _reemplazoGestionEnVuelo.get(gid);
  });
  Promise.all(lecturas).then(() => {
    const o = _reemplazoOrdenesPintadas.get(ordenId);
    _reemplazoOrdenesPintadas.delete(ordenId);
    if (!o) return;
    document.querySelectorAll('.timeline-orden[data-timeline-orden]').forEach((el) => {
      if (el.dataset.timelineOrden !== ordenId) return;
      const html = _buildTimelineHTML(o, { plegada: el.dataset.plegada === '1', abierta: !!el.open });
      if (!html) return;
      el.outerHTML = html;
    });
    if (window.lucide?.createIcons) { try { lucide.createIcons(); } catch (_) { /* no crítico */ } }
  });
  return out;
}

// LAZY RENDER: Genera la tabla de equipos solo cuando se expande
function renderEquiposTabla(ordenId, equipos, filaDetalle) {
  const container = filaDetalle.querySelector('.equipos-container');
  if (!container) return;

  if (equipos.length === 0) {
    container.innerHTML = '<em style="color: #666; padding: 20px; display: block;">No hay equipos asociados</em>';
  } else {
    const equiposConIntervencion = equipos.filter(e => (e.trabajo_tecnico || "").trim()).length;
    const equiposNoDisponibles = equipos.filter(e => e.intervencion_no_disponible).length;
    const equiposFinalizados = equiposConIntervencion + equiposNoDisponibles;
    const progresoPercent = equipos.length ? Math.round((equiposFinalizados / equipos.length) * 100) : 0;

    const equiposAccesoriosCompletos = equipos.filter(e => {
      return e.bateria && e.clip && e.cargador && e.fuente && e.antena && e.cubrepolvo;
    }).length;

    const ordenData = APP.state.orders.find(o => o.ordenId === ordenId);
    const estadoOrden = ordenData?.estado || '';
    const estadoUpper = estadoOrden.toUpperCase();
    const ordenCerrada = estadoUpper.includes('ENTREGAD') || estadoUpper.includes('ENTREGADA');

    const pendientesIntervencion = Math.max(0, equipos.length - equiposFinalizados);
    const hayContradiccion = ordenCerrada && pendientesIntervencion > 0;

    const progresoIndicador = document.querySelector(`.progreso-intervenciones-inline[data-orden-id="${ordenId}"]`);
    if (progresoIndicador) {
      const valorEl = progresoIndicador.querySelector('.progreso-valor');
      // Compact format: just "X / N". Detalle (intervenidos vs no
      // disponibles) queda en el title del contenedor para tooltip.
      if (valorEl) valorEl.textContent = `${equiposFinalizados} / ${equipos.length}`;
      progresoIndicador.title = `${equiposConIntervencion} intervenidos · ${equiposNoDisponibles} no disponibles · ${equipos.length} total`;

      // Estado para CSS — el look neutro ignora estos modificadores,
      // pero los mantenemos por si otras vistas dependen de ellos.
      progresoIndicador.classList.remove('completo', 'parcial', 'vacio');
      if (progresoPercent === 100) {
        progresoIndicador.classList.add('completo');
      } else if (progresoPercent > 0) {
        progresoIndicador.classList.add('parcial');
      } else {
        progresoIndicador.classList.add('vacio');
      }

      const btnPend = progresoIndicador.parentElement?.querySelector(`.btn-ir-pendiente[data-orden-id="${ordenId}"]`);
      if (btnPend) {
        const editable = !ordenCerrada && pendientesIntervencion > 0
          && typeof window.puedeEditarIntervencion === 'function' && window.puedeEditarIntervencion();
        btnPend.style.display = editable ? '' : 'none';
        btnPend.textContent = pendientesIntervencion === 1 ? 'Ir al pendiente →' : `Ir a los ${pendientesIntervencion} pendientes →`;
        btnPend.title = 'Abre la intervención del primer equipo que falta';
      }
    }

    const contradiccionBadge = document.querySelector(`.contradiccion-badge[data-orden-id="${ordenId}"]`);
    if (contradiccionBadge) {
      if (hayContradiccion) {
        contradiccionBadge.style.display = 'inline-flex';
        contradiccionBadge.innerHTML = `
          <i data-lucide="alert-triangle" class="badge-icon" style="width:14px;height:14px;"></i>
          <span class="badge-text">Orden cerrada con ${pendientesIntervencion} intervención(es) pendiente(s)</span>
        `;
        APP.utils.lucideRefresh(contradiccionBadge);
        contradiccionBadge.className = 'contradiccion-badge advertencia';
        contradiccionBadge.title = 'Esta orden fue entregada pero tiene equipos sin intervención registrada';
      } else {
        contradiccionBadge.style.display = 'none';
      }
    }

    const resumenOperativo = document.querySelector(`.resumen-operativo[data-orden-id="${ordenId}"]`);
    if (resumenOperativo && ordenCerrada) {
      resumenOperativo.querySelector('.resumen-equipos').textContent = equipos.length;
      resumenOperativo.querySelector('.resumen-intervenciones').textContent = `Intervenidos ${equiposConIntervencion} / No disp ${equiposNoDisponibles}`;
      resumenOperativo.querySelector('.resumen-accesorios').textContent = `${equiposAccesoriosCompletos}/${equipos.length}`;

      const itemIntervenciones = resumenOperativo.querySelector('.resumen-intervenciones').parentElement;
      const itemAccesorios = resumenOperativo.querySelector('.resumen-accesorios').parentElement;

      itemIntervenciones.classList.remove('completo', 'incompleto');
      itemAccesorios.classList.remove('completo', 'incompleto');

      if (equiposFinalizados === equipos.length) {
        itemIntervenciones.classList.add('completo');
      } else {
        itemIntervenciones.classList.add('incompleto');
      }

      if (equiposAccesoriosCompletos === equipos.length) {
        itemAccesorios.classList.add('completo');
      } else {
        itemAccesorios.classList.add('incompleto');
      }
    }

    container.innerHTML = `
      <table class="equipos-table">
        <!-- Debe coincidir con los .col-* de ordenes-index.css. Serie lleva el
             serial MAS los chips del pool, por eso es ancha; Observaciones se
             trunca a una linea con tooltip, por eso cedio espacio. -->
        <colgroup>
          <col class="ec-serie">
          <col class="ec-modelo">
          <col class="ec-intervencion">
          <col class="ec-accesorios">
          <col class="ec-observaciones">
          <col class="ec-acciones">
        </colgroup>
        <thead>
          <tr>
            <th class="col-serie">Serie</th>
            <th class="col-modelo">Modelo</th>
            <th class="col-intervencion">Intervención</th>
            <th class="col-accesorios">Accesorios</th>
            <th class="col-observaciones">Observaciones</th>
            <th class="col-acciones">⋯</th>
          </tr>
        </thead>
        <tbody>
          ${equipos.map(e => {
            const accesoriosPresentes = [e.bateria, e.clip, e.cargador, e.fuente, e.antena, e.cubrepolvo].filter(Boolean).length;
            const accesoriosTotal = 6;
            const accesoriosCompleto = accesoriosPresentes === accesoriosTotal;
            const noDisponible = !!e.intervencion_no_disponible;
            const motivoNoDisponible = (e.motivo_no_disponible || "").toString();
            const tieneIntervencion = !!(e.trabajo_tecnico || "").trim();
            // Fotos del equipo de los DOS orígenes (histórico por equipo +
            // galería de la orden etiquetada con este equipo).
            const fotosActivas = (typeof OrdenesService !== "undefined" && OrdenesService.fotosDeEquipo)
              ? OrdenesService.fotosDeEquipo(ordenData, e).length
              : (Array.isArray(e.fotos) ? e.fotos : []).filter(f => f && f.deleted !== true && !!f.url).length;
            // El badge de fotos abre la ficha de SOLO LECTURA (fotos + texto +
            // materiales): era el único indicio de que había fotos y no se
            // podía hacer clic (Solangel 2026-09-10).
            const fotosBadgeDesktop = fotosActivas > 0
              ? `<button type="button" class="equipo-fotos-badge equipo-fotos-badge--btn"
                   data-action="ver-intervencion-equipo" data-stop-propagation="true"
                   data-orden-id="${ordenId}" data-equipo-id="${e.id}"
                   title="Ver ${fotosActivas} foto(s) y la intervención"><i data-lucide="camera"></i> ${fotosActivas}</button>`
              : '';

            return `
            <tr data-equipo-id="${ordenId}_${e.id}" class="equipo-row ${ordenCerrada ? 'contexto-historico' : 'contexto-activo'} ${noDisponible ? 'no-disponible' : ''}">
              <td class="col-serie">
                <div class="celda-editable" data-id="${ordenId}_${e.id}" data-campo="numero_de_serie">
                  <span class="valor valor-primario">${e.numero_de_serie ? escapeHtml(e.numero_de_serie) : "-"}</span>
                  ${obtenerIconoLapiz(`${ordenId}_${e.id}`, 'numero_de_serie', e.numero_de_serie || '')}
                  ${fotosBadgeDesktop}
                </div>
                ${_badgeDescartadoDesktop(ordenData, e)}
              </td>

              <td class="col-modelo">
                <div class="celda-editable" data-id="${ordenId}_${e.id}" data-campo="modelo">
                  <span class="valor valor-primario">${e.modelo ? escapeHtml(e.modelo) : "-"}</span>
                  ${obtenerIconoLapiz(`${ordenId}_${e.id}`, 'modelo', e.modelo || '')}
                </div>
              </td>

              <td class="col-intervencion">
                <div class="intervencion-stack">
                  ${noDisponible
                    ? `<div class="intervencion-badge no-disponible" title="Equipo no disponible para intervención">
                         <button class="btn-intervencion" data-action="abrir-intervencion-desktop" data-stop-propagation="true" data-orden-id="${ordenId}" data-equipo-id="${e.id}">
                           <span class="icon"><i data-lucide="ban"></i></span>
                           <span class="label">No disponible</span>
                           <span class="chev"><i data-lucide="chevron-right"></i></span>
                         </button>
                       </div>`
                    : (tieneIntervencion
                      ? `<div class="intervencion-badge activa" title="Intervención registrada">
                          <div class="intervencion-content">
                            <button class="btn-intervencion" data-action="abrir-intervencion-desktop" data-stop-propagation="true" data-orden-id="${ordenId}" data-equipo-id="${e.id}">
                              <span class="icon"><i data-lucide="clipboard-check"></i></span>
                              <span class="label">Registrada</span>
                              <span class="chev"><i data-lucide="chevron-right"></i></span>
                            </button>
                            <span class="intervencion-text" title="${escapeHtml(e.trabajo_tecnico || '')}">${escapeHtml(e.trabajo_tecnico || '')}</span>
                          </div>
                         </div>`
                      : `<div class="intervencion-badge pendiente ${ordenCerrada ? 'historico' : 'activo'}" title="${ordenCerrada ? 'No se registró intervención (orden cerrada)' : 'Pendiente de intervención'}">
                           <button class="btn-intervencion" data-action="abrir-intervencion-desktop" data-stop-propagation="true" data-orden-id="${ordenId}" data-equipo-id="${e.id}">
                             <span class="icon">${ordenCerrada ? '<i data-lucide="file-x"></i>' : '<i data-lucide="clipboard-list"></i>'}</span>
                             <span class="label">${ordenCerrada ? 'No registrada' : 'Abrir intervención'}</span>
                             <span class="chev"><i data-lucide="chevron-right"></i></span>
                           </button>
                         </div>`
                    )
                  }
                </div>
              </td>

              <td class="col-accesorios">
                <div class="accesorios-wrapper ${accesoriosCompleto ? 'completo' : 'incompleto'}">
                  <div class="accesorios-group accesorios-group--chips">
                    <span class="accesorio-item accesorio-item--chip ${e.bateria ? 'activo' : 'inactivo'}" data-campo="bateria" title="${e.bateria ? 'Batería incluida' : 'Batería NO incluida'}">BAT</span>
                    <span class="accesorio-item accesorio-item--chip ${e.clip ? 'activo' : 'inactivo'}" data-campo="clip" title="${e.clip ? 'Clip incluido' : 'Clip NO incluido'}">CLIP</span>
                    <span class="accesorio-item accesorio-item--chip ${e.cargador ? 'activo' : 'inactivo'}" data-campo="cargador" title="${e.cargador ? 'Cargador incluido' : 'Cargador NO incluido'}">CARG</span>
                    <span class="accesorio-item accesorio-item--chip ${e.fuente ? 'activo' : 'inactivo'}" data-campo="fuente" title="${e.fuente ? 'Fuente incluida' : 'Fuente NO incluida'}">FNT</span>
                    <span class="accesorio-item accesorio-item--chip ${e.antena ? 'activo' : 'inactivo'}" data-campo="antena" title="${e.antena ? 'Antena incluida' : 'Antena NO incluida'}">ANT</span>
                    <span class="accesorio-item accesorio-item--chip ${e.cubrepolvo ? 'activo' : 'inactivo'}" data-campo="cubrepolvo" title="${e.cubrepolvo ? 'Cubre Polvo incluido' : 'Cubre Polvo NO incluido'}">CUB</span>
                  </div>
                  <span class="completitud-badge">${accesoriosPresentes}/${accesoriosTotal}</span>
                </div>
              </td>

              <td class="col-observaciones">
                <div class="celda-editable" data-id="${ordenId}_${e.id}" data-campo="observaciones">
                  <!-- escapeHtml en AMBOS: una comilla en la observacion rompia
                       el atributo title, y el cuerpo iba crudo al innerHTML. -->
                  <span class="valor" title="${escapeHtml(e.observaciones || '')}">${e.observaciones ? escapeHtml(e.observaciones) : "-"}</span>
                  ${obtenerIconoLapiz(`${ordenId}_${e.id}`, 'observaciones', e.observaciones || '')}
                </div>
              </td>

              <td class="col-acciones">
                ${botonProponerReemplazo(ordenId, ordenData, e)}
                ${botonCambioSerialTaller(ordenId, ordenData, e)}
                <button data-action="eliminar-equipo" data-id="${ordenId}_${e.id}" class="btn-eliminar-equipo" title="Eliminar equipo">
                  <i data-lucide="trash-2"></i>
                </button>
              </td>
            </tr>
          `}).join("")}
        </tbody>
      </table>
    `;
  }

  filaDetalle.setAttribute("data-equipos-loaded", "true");

  // Buscador de serial: solo con listas largas, y siempre re-aplicado — este
  // render acaba de reemplazar el <tbody> entero (pasa en cada snapshot),
  // así que el filtro vigente hay que volver a pintarlo sobre las filas nuevas.
  const barraBuscar = filaDetalle.querySelector('.equipos-buscador');
  if (barraBuscar) {
    const mostrarBuscador = equipos.length >= EQUIPOS_BUSCADOR_MIN;
    barraBuscar.style.display = mostrarBuscador ? '' : 'none';
    if (!mostrarBuscador) {
      const inp = barraBuscar.querySelector('.equipos-buscar-input');
      if (inp) inp.value = '';
    }
  }
  aplicarBusquedaSerialOrden(ordenId);

  APP.utils.lucideRefresh(filaDetalle);
  // Encadenado: el decorado del pool limpia los chips de la celda antes de
  // pintar; el de condiciones va después para que no se lo lleve.
  decorarEstadoPoolEnTabla(ordenId, equipos, filaDetalle)
    .then(() => decorarCondicionesEnTabla(ordenId, equipos, filaDetalle))
    .catch(() => {});
  // Hoja de programación (órdenes de PROGRAMACIÓN): lo pedido a plataforma
  // para estos seriales, con "Coincide / No coincide" (2026-12-07).
  if (window.OrdenPlataforma) OrdenPlataforma.pintar(ordenId, equipos, filaDetalle);
}

/* ── Proponer el reemplazo de UN radio (2026-09-09) ────────────────────────
   Quien ve que el equipo no tiene arreglo es el técnico, con el radio en la
   mano — y hasta hoy tenía que contárselo a alguien con acceso al Centro para
   que abriera la solicitud. La acción vive en la FILA DEL RADIO, no en el ⋯ de
   la orden: el técnico diagnostica uno por uno y cada propuesta es su propio
   expediente (ventas aprueba uno y rechaza otro sin arrastrar a los demás).
   El módulo que abre la hoja es diferido, así que la condición se evalúa aquí
   en corto; ordenes-reemplazo.js la vuelve a validar antes de escribir.      */
const ROLES_PROPONEN_REEMPLAZO = [ROLES.TECNICO, ROLES.TECNICO_OPERATIVO, ROLES.JEFE_TALLER, ROLES.ADMIN];

// Marca de descartado en la tabla de escritorio (2026-10-08): antes solo la
// tarjeta móvil lo decía. Cubre el descarte de la revisión de ENTRADA y el
// del QC, con su destino ("se queda" no sale en la entrega).
function _badgeDescartadoDesktop(ordenData, e) {
  const dq = window.DescarteEntrega ? DescarteEntrega.descarteDe(ordenData, e) : null;
  if (!dq && !e.descartado_revision) return '';
  const label = dq ? (dq.destino === 'cliente' ? 'Descartado · sin reparar' : 'Descartado · se queda') : 'Descartado';
  const title = dq ? [DescarteEntrega.DESTINOS[dq.destino], dq.nota].filter(Boolean).join(' — ') : (e.descarte_motivo || '');
  return `<span title="${escapeHtml(String(title))}" style="display:inline-flex;align-items:center;gap:4px;margin-top:3px;font-size:var(--fs-micro);font-weight:600;padding:1px 6px;border-radius:6px;background:#FEF2F2;color:#991B1B;border:1px solid #FECACA;"><i data-lucide="ban" style="width:12px;height:12px;"></i> ${label}</span>`;
}

// La propuesta que ya existe para un serial (o null). El mapa va por serial
// normalizado; `reemplazo_propuesto` es el formato de las primeras horas del
// 2026-09-09, cuando la propuesta era de la orden entera.
function propuestaReemplazoDe(ordenData, serial) {
  const k = _normSerialBusqueda(serial);
  if (!k) return null;
  const m = ordenData?.reemplazos_propuestos;
  if (m && m[k]) return m[k];
  const legacy = ordenData?.reemplazo_propuesto;
  if (legacy?.gestion_id && (legacy.seriales || []).some(s => _normSerialBusqueda(s) === k)) return legacy;
  return null;
}

function puedeProponerReemplazoEquipo(ordenData, equipo) {
  const rol = APP.state.userRole || '';
  if (!ROLES_PROPONEN_REEMPLAZO.includes(rol)) return false;
  if (!ordenData?.cliente_id) return false;
  if (!equipo || equipo.eliminado) return false;
  if (!String(equipo.numero_de_serie || equipo.serial || '').trim()) return false;
  const estado = String(ordenData.estado || ordenData.estado_reparacion || '').toUpperCase();
  return !(estado.includes('ENTREGAD') || estado.startsWith('CERRADA'));
}

function botonProponerReemplazo(ordenId, ordenData, equipo) {
  if (!puedeProponerReemplazoEquipo(ordenData, equipo)) return '';
  const serial = String(equipo.numero_de_serie || equipo.serial || '').trim();
  const ya = propuestaReemplazoDe(ordenData, serial);
  const title = ya
    ? `Reemplazo ya propuesto para ${serial} — solicitud ${ya.gestion_id}`
    : `Proponer el reemplazo de ${serial} (falla o daño del cliente) — lo decide administración`;
  return `<button data-action="proponer-reemplazo" data-stop-propagation="true"
            data-orden-id="${ordenId}" data-equipo-id="${escapeHtml(String(equipo.id))}"
            class="btn-proponer-reemplazo${ya ? ' propuesto' : ''}" title="${escapeHtml(title)}"
            aria-label="${escapeHtml(title)}"><i data-lucide="shield-check"></i></button>`;
}
window.botonProponerReemplazo = botonProponerReemplazo;
window.puedeProponerReemplazoEquipo = puedeProponerReemplazoEquipo;
window.propuestaReemplazoDe = propuestaReemplazoDe;

/* ── El taller avisa que un radio no sirve para la gestión (2026-09-16) ────
   Zuleika, caso R. SMITH ALTA PLAZA: los radios no se podían programar por su
   versión, el técnico no tenía dónde decirlo, la orden se cerró con esos
   seriales y recepción los dio por entregados. Para cuando se quiso cambiar,
   los radios ya figuraban con el cliente y el sistema los daba por no
   disponibles.

   Solo en órdenes que salieron de una GESTIÓN: es a ella a la que se le
   corrige el serial. En una orden suelta el camino es la gestión de cambio de
   serial desde el Centro.                                                   */
const ROLES_MARCAN_CAMBIO = [ROLES.TECNICO, ROLES.TECNICO_OPERATIVO, ROLES.JEFE_TALLER, ROLES.ADMIN];

function marcaCambioSerialDe(ordenData, serial) {
  const k = _normSerialBusqueda(serial);
  return (k && ordenData?.correcciones_solicitadas?.[k]) || null;
}

function puedeMarcarCambioSerial(ordenData, equipo) {
  if (!ROLES_MARCAN_CAMBIO.includes(APP.state.userRole || '')) return false;
  if (!ordenData?.gestion?.id) return false;
  if (!equipo || equipo.eliminado) return false;
  return !!String(equipo.numero_de_serie || equipo.serial || '').trim();
}

function botonCambioSerialTaller(ordenId, ordenData, equipo) {
  if (!puedeMarcarCambioSerial(ordenData, equipo)) return '';
  const serial = String(equipo.numero_de_serie || equipo.serial || '').trim();
  const ya = marcaCambioSerialDe(ordenData, serial);
  const title = ya
    ? `Ya avisado: ${serial} no sirve para ${ordenData.gestion.id} — bodega debe cambiarlo`
    : `Avisar que ${serial} no se puede usar en la gestión ${ordenData.gestion.id} (bodega lo cambia)`;
  return `<button data-action="marcar-cambio-serial" data-stop-propagation="true"
            data-orden-id="${ordenId}" data-equipo-id="${escapeHtml(String(equipo.id))}"
            class="btn-proponer-reemplazo${ya ? ' propuesto' : ''}" title="${escapeHtml(title)}"
            aria-label="${escapeHtml(title)}"><i data-lucide="replace"></i></button>`;
}
window.botonCambioSerialTaller = botonCambioSerialTaller;
window.puedeMarcarCambioSerial = puedeMarcarCambioSerial;
window.marcaCambioSerialDe = marcaCambioSerialDe;

// ── Buscador de serial dentro de una orden ────────────────────────────────
// Petición de recepción (2026-08-25): con la lista larga, encontrar el radio
// que se va a reemplazar obligaba a recorrerla a mano. El filtro deja a la
// vista solo las filas cuyo serial coincide, con la identidad tolerante del
// pool (guiones, espacios y mayúsculas dan igual: "PD-606" == "pd 606").
// Por debajo de este número de equipos la lista cabe de un vistazo y la barra
// solo añadiría ruido.
const EQUIPOS_BUSCADOR_MIN = 5;

function _normSerialBusqueda(v) {
  return Serial.norm(v);
}

// Arranque del buscador cuando la bandeja ya viene filtrada por serial: la
// orden se expande apuntando al radio que el usuario venía buscando.
function _serialDeLaBandeja() {
  return (document.getElementById('filtroSerial')?.value || '').trim();
}

function _filaDetalleDe(ordenId) {
  return document.querySelector(`tr.filaDetalle[data-orden-id="${ordenId}"]`);
}

function aplicarBusquedaSerialOrden(ordenId) {
  const filaDetalle = _filaDetalleDe(ordenId);
  if (!filaDetalle) return;
  const barra = filaDetalle.querySelector('.equipos-buscador');
  const input = filaDetalle.querySelector('.equipos-buscar-input');
  if (!barra || !input) return;
  const info = barra.querySelector('.equipos-buscar-info');
  const btnLimpiar = barra.querySelector('.equipos-buscar-limpiar');
  const filas = [...filaDetalle.querySelectorAll('tr.equipo-row')];

  filas.forEach(tr => tr.classList.remove('equipo-row--oculto', 'equipo-row--hit'));
  barra.classList.remove('sin-resultados');

  const q = _normSerialBusqueda(input.value);
  if (!q) {
    if (info) info.textContent = '';
    if (btnLimpiar) btnLimpiar.style.display = 'none';
    return;
  }

  let hits = 0;
  filas.forEach(tr => {
    // El serial visible de la fila; los chips del pool son nodos aparte, no
    // entran en el texto de .valor.
    const serial = tr.querySelector('.col-serie .valor')?.textContent || '';
    if (_normSerialBusqueda(serial).includes(q)) { tr.classList.add('equipo-row--hit'); hits++; }
    else tr.classList.add('equipo-row--oculto');
  });

  if (info) {
    info.textContent = hits
      ? `${hits} de ${filas.length} equipo${filas.length === 1 ? '' : 's'}`
      : 'Ningún serial de esta orden coincide — revísalo';
  }
  if (!hits) barra.classList.add('sin-resultados');
  if (btnLimpiar) btnLimpiar.style.display = '';
}
window.aplicarBusquedaSerialOrden = aplicarBusquedaSerialOrden;

function limpiarBusquedaSerialOrden(ordenId) {
  const input = _filaDetalleDe(ordenId)?.querySelector('.equipos-buscar-input');
  if (!input) return;
  input.value = '';
  aplicarBusquedaSerialOrden(ordenId);
  input.focus();
}
window.limpiarBusquedaSerialOrden = limpiarBusquedaSerialOrden;

// Tras cambiar un serial con el lápiz: si la búsqueda activa apuntaba al valor
// VIEJO, el re-render dejaría la lista en "sin coincidencias" justo después del
// cambio y parecería que el radio se perdió. Se re-apunta al serial nuevo, que
// además sirve de confirmación visual de lo que quedó guardado.
function reapuntarBusquedaSerialOrden(ordenId, serialViejo, serialNuevo) {
  const input = _filaDetalleDe(ordenId)?.querySelector('.equipos-buscar-input');
  if (!input) return;
  const q = _normSerialBusqueda(input.value);
  if (!q || !_normSerialBusqueda(serialViejo).includes(q)) return;
  input.value = String(serialNuevo || '').trim();
}
window.reapuntarBusquedaSerialOrden = reapuntarBusquedaSerialOrden;

// Delegados en document: la barra se crea y se re-crea con cada fila de
// detalle, igual que el resto de acciones de esta página.
document.addEventListener('input', (e) => {
  const input = e.target.closest?.('.equipos-buscar-input');
  if (!input) return;
  aplicarBusquedaSerialOrden(input.dataset.ordenId);
});

document.addEventListener('keydown', (e) => {
  const input = e.target.closest?.('.equipos-buscar-input');
  if (!input) return;
  if (e.key === 'Escape') {
    e.stopPropagation();          // no cerrar/colapsar nada más con esta tecla
    limpiarBusquedaSerialOrden(input.dataset.ordenId);
  } else if (e.key === 'Enter') {
    e.preventDefault();           // el filtro ya es en vivo; Enter no envía nada
  }
});

// Condición particular por serial (equipos_condiciones, petición Solangel
// 2026-09-04): el radio funciona pero arrastra una limitación. Se pinta en
// la columna Serie DESPUÉS del decorado del pool (que borra los .eqpool-chip
// de la celda antes de pintar los suyos). Si el registro no la tiene todavía
// pero el técnico la marcó en ESTA orden, también se ve — con otro título.
async function decorarCondicionesEnTabla(ordenId, equipos, filaDetalle) {
  if (typeof EquiposCondicionesService === 'undefined') return;
  const conSerial = (equipos || [])
    .map(e => ({ e, serial: String(e.numero_de_serie || e.serial || '').trim() }))
    .filter(x => x.serial);
  if (!conSerial.length) return;
  let mapa = new Map();
  try { mapa = await EquiposCondicionesService.buscarVarios(conSerial.map(x => x.serial)); } catch (err) { mapa = new Map(); }

  for (const { e, serial } of conSerial) {
    const celda = filaDetalle.querySelector(`tr[data-equipo-id="${ordenId}_${e.id}"] .col-serie .celda-editable`);
    if (!celda) continue;
    celda.querySelectorAll('.eqcond-chip').forEach(n => n.remove());
    const reg = mapa.get(EquiposCondicionesService.normalizar(serial));
    const local = e.condicion_especial ? String(e.condicion_texto || '').trim() : '';
    if (!reg && !local) continue;
    const texto = reg ? reg.condicion : local;
    const chip = document.createElement('a');
    chip.className = 'eqpool-chip eqpool-chip-aviso eqcond-chip';
    chip.style.cssText = 'text-decoration:none;cursor:pointer;';
    chip.textContent = `⚠ condición: ${EquiposCondicionesService.resumen(texto, 40)}`;
    chip.title = reg
      ? `Condición registrada por serial: ${reg.condicion}${reg.orden_id ? ' (orden ' + reg.orden_id + ')' : ''}. Click para ver la ficha.`
      : `Marcada en esta orden por el técnico: ${local}. Queda registrada por serial al firmar el QC.`;
    chip.addEventListener('click', (ev) => {
      ev.preventDefault(); ev.stopPropagation();
      if (window.EquipoFicha) EquipoFicha.abrir(serial);
    });
    celda.appendChild(chip);
  }
}

// Decora la columna Serie con el estado de la unidad en el pool de equipos
// serializados (equipos_pool): chip de estado con link al kardex y, si el
// serial figura asignado a OTRO cliente, un aviso — ayuda a detectar equipos
// mal identificados al recibirlos en taller. Best-effort y asíncrono: si el
// servicio no está o la consulta falla, la tabla queda igual que siempre.
// Caché por sesión del decorado del pool (auditoría órdenes P0): mientras
// una fila siguiera expandida, CADA snapshot re-consultaba equipos_pool por
// sus seriales. TTL 5 min; también se cachean los "sin ficha" (docs: [])
// para no re-preguntar por seriales que no existen en el pool.
const _poolDecoCache = new Map(); // serial_norm → { ts, docs: [] }

async function decorarEstadoPoolEnTabla(ordenId, equipos, filaDetalle) {
  if (typeof EquiposPoolService === 'undefined') return;
  const conSerial = (equipos || [])
    .map(e => ({ e, norm: EquiposPoolService.normalizarSerial(e.numero_de_serie || e.serial || '') }))
    .filter(x => x.norm);
  if (!conSerial.length) return;

  // Una query por chunk de 10 (limite del operador `in`) sobre serial_norm,
  // SOLO para los seriales sin caché fresca.
  const norms = [...new Set(conSerial.map(x => x.norm))];
  const docs = [];
  const faltan = [];
  const ahora = Date.now();
  norms.forEach(n => {
    const c = _poolDecoCache.get(n);
    if (c && (ahora - c.ts) < 300000) docs.push(...c.docs);
    else faltan.push(n);
  });
  if (faltan.length) {
    try {
      const db = firebase.firestore();
      const traidos = new Map(faltan.map(n => [n, []]));
      for (let i = 0; i < faltan.length; i += 10) {
        const snap = await db.collection('equipos_pool')
          .where('serial_norm', 'in', faltan.slice(i, i + 10)).get();
        snap.docs.forEach(d => {
          const doc = { id: d.id, ...d.data() };
          docs.push(doc);
          (traidos.get(doc.serial_norm) || []).push(doc);
        });
      }
      traidos.forEach((arr, n) => _poolDecoCache.set(n, { ts: ahora, docs: arr }));
    } catch (err) { return; }
  }
  if (!docs.length) return;

  const ordenData = APP.state.orders.find(o => o.ordenId === ordenId);
  const clienteOrdenId = ordenData?.cliente_id || '';

  for (const { e, norm } of conSerial) {
    const candidatos = docs.filter(d => d.serial_norm === norm);
    if (!candidatos.length) continue;
    // Con colisión de serial entre modelos, elige el doc del modelo del equipo.
    const unidad = candidatos.length === 1 ? candidatos[0]
      : (candidatos.find(d => EquiposPoolService._mismoModelo(d, e.modelo_id || null, e.modelo || '')) || candidatos[0]);

    const celda = filaDetalle.querySelector(`tr[data-equipo-id="${ordenId}_${e.id}"] .col-serie .celda-editable`);
    if (!celda) continue;
    celda.querySelectorAll('.eqpool-chip').forEach(n => n.remove());

    const chip = document.createElement('a');
    chip.className = `eqpool-chip eqpool-chip-${EquiposPoolService.ESTADO_LABELS[unidad.estado] ? unidad.estado : 'desconocido'}`;
    chip.href = EquiposPoolService.kardexUrl(unidad.serial || unidad.serial_norm);
    chip.style.textDecoration = 'none';
    chip.title = 'Estado en el pool de equipos — click para ver la ficha del equipo';
    chip.textContent = EquiposPoolService.ESTADO_LABELS[unidad.estado] || unidad.estado || '';
    // La Ficha del equipo es legible por CUALQUIER rol; el kardex de inventario
    // queda como fallback si el componente no está cargado.
    chip.addEventListener('click', (ev) => {
      if (window.EquipoFicha) { ev.preventDefault(); EquipoFicha.abrir(unidad.serial || unidad.serial_norm); }
    });
    celda.appendChild(chip);

    // R3 (2026-10-07): el dato de modelo de la ficha es flojo — sin modelo, o
    // de migración sin verificar. Se dice en el mostrador para que se complete
    // antes de que tranque un contrato o una renovación.
    const sinModelo = !unidad.modelo_id && !String(unidad.modelo_label || '').trim();
    const sinVerificar = !sinModelo && /^migracion/.test(String(unidad.origen || '')) && unidad.verificado !== true;
    if (sinModelo || sinVerificar) {
      const m = document.createElement('a');
      m.className = 'eqpool-chip eqpool-chip-aviso';
      m.href = EquiposPoolService.kardexUrl(unidad.serial || unidad.serial_norm);
      m.style.textDecoration = 'none';
      m.title = sinModelo
        ? 'La ficha del pool no tiene modelo: bodega lo completa en Almacén · Existencias (fila "sin modelo") o desde la ficha'
        : `La ficha dice ${unidad.modelo_label || unidad.modelo_id} por la migración y nadie lo ha verificado — un contrato o renovación puede corregirlo`;
      m.textContent = sinModelo ? 'sin modelo' : 'modelo sin verificar';
      m.addEventListener('click', (ev) => { if (window.EquipoFicha) { ev.preventDefault(); EquipoFicha.abrir(unidad.serial || unidad.serial_norm); } });
      celda.appendChild(m);
    }

    // Aviso suave: el pool dice que esta unidad esta con OTRO cliente.
    // Mismo texto y misma paleta que SerialField (.eqpool-chip-aviso) — es el
    // mismo hallazgo, solo que aqui sobre una fila ya guardada.
    const clientePool = unidad.asignacion?.cliente_id || '';
    if (clientePool && clienteOrdenId && clientePool !== clienteOrdenId) {
      const warn = document.createElement('span');
      warn.className = 'eqpool-chip eqpool-chip-aviso';
      warn.title = `En el pool esta unidad figura con ${unidad.asignacion?.cliente_nombre || 'otro cliente'} — verifica el serial`;
      warn.textContent = '⚠ otro cliente';
      celda.appendChild(warn);
    }
  }
}

function refrescarEquiposDeOrden(ordenId) {
  const ordenData = APP.state.orders.find(o => o.ordenId === ordenId);
  if (!ordenData) return;

  const filaDetalle = document.querySelector(`tr.filaDetalle[data-orden-id="${ordenId}"]`);
  if (filaDetalle && filaDetalle.getAttribute("data-equipos-loaded") !== "false") {
    const equipos = (ordenData.equipos || []).filter(e => !e.eliminado);
    renderEquiposTabla(ordenId, equipos, filaDetalle);
  }

  // Also re-render the mobile equipos modal if it's currently open.
  const mobileModal = document.getElementById("modalEquiposMobile");
  if (mobileModal && !mobileModal.classList.contains("hidden") && typeof window.abrirEquiposMobile === "function") {
    window.abrirEquiposMobile(ordenId);
  }
}
window.refrescarEquiposDeOrden = refrescarEquiposDeOrden;

// ===== Control de calidad (ordenes-qc.js) =====
// El botón Entregar queda visualmente bloqueado mientras el QC esté
// pendiente (qc_requerido sin aprobación vigente); entregarOrden re-valida
// al click y las rules lo exigen en la transición. Órdenes completadas
// antes del despliegue no llevan qc_requerido → sin candado (corte legacy).
function _qcPendiente(od) {
  return typeof OrdenesQC !== 'undefined' && OrdenesQC.qcPendiente(od);
}

function _btnEntregar(ordenId, od) {
  const bloqueado = _qcPendiente(od);
  const caducado  = typeof OrdenesQC !== 'undefined' && OrdenesQC.qcCaducado(od);
  const cls   = bloqueado ? ' btn-flujo--bloqueado' : '';
  const title = caducado
    ? 'El QC aprobado caducó: cambiaron los equipos de la orden'
    : (bloqueado ? 'Bloqueado: falta el control de calidad aprobado. Tócalo para ver qué falta.' : 'Entregar al cliente');
  // Bloqueado = candado visible, no solo más tenue (auditoría UX 2026-09-28,
  // 4.2 #12): al 20 % de opacidad nadie lo veía ni entendía por qué.
  const icono = bloqueado ? 'lock' : 'send';
  return `<button class="btn-flujo btn-flujo--entregar${cls}" title="${title}" aria-label="${bloqueado ? 'Entregar (bloqueado: falta QC)' : 'Entregar'}" data-action="entregar-orden" data-stop-propagation="true" data-orden-id="${ordenId}"><i data-lucide="${icono}"></i> Entregar</button>`;
}

// El contrato de la orden se ANULÓ (2026-09-15). Este botón SUSTITUYE a
// "Entregar": no es un aviso decorativo al lado, es que la siguiente acción de
// la fila dejó de ser entregar. Sin él, la única señal vivía dentro del menú ⋯
// —que hay que abrir para verlo— y la persona hacía el viaje completo: clic en
// Entregar, modal que la frena, y a empezar de nuevo. Respeta la regla de la
// bandeja (el estado es la única voz de color): no estrena chip ni color, usa
// el amarillo que ya significa "esto te está esperando", el mismo del QC.
function _btnResolverContratoAnulado(ordenId, od) {
  const n = Number(od?.contrato_anulado_revisar?.equipos_n || 0);
  const c = od?.contrato_anulado_revisar?.contrato || '';
  const title = `El contrato ${c} fue anulado: ${n || 'los'} equipo(s) preparados sin contrato bajo el cual entregar.`
    + ' Pásala al contrato nuevo del cliente, o anúlala.';
  return `<button class="btn-flujo btn-flujo--qc" title="${title.replace(/"/g, "'")}" data-action="resolver-contrato-anulado" data-stop-propagation="true" data-orden-id="${ordenId}"><i data-lucide="git-branch"></i> Resolver contrato</button>`;
}

// Órdenes de ENTRADA (inspección de devueltos): la revisión termina y las
// unidades quedan bajo control de inventario — no hay entrega al cliente,
// así que su terminal es "Cerrar entrada" (CERRADA (ENTRADA)), no Entregar.
// Orden INTERNA (C COMUNICA: maquillaje, revisión general): no se entrega a
// nadie — sus radios vuelven a bodega. Va junto a "Entregar", que se queda
// para lo que la empresa sí usa (pedido de Solangel, 2026-11-20).
function _btnDevolverBodega(ordenId, od, rol) {
  if (!window.OrdenInterna || !OrdenInterna.admiteDevolverABodega(od, rol)) return '';
  return `<button class="btn-flujo btn-flujo--completar" title="Orden interna: cerrarla y pasar sus radios a bodega, disponibles para un cliente o una visita" data-action="devolver-bodega" data-stop-propagation="true" data-orden-id="${ordenId}"><i data-lucide="warehouse"></i> A bodega</button>`;
}

function _btnCerrarEntrada(ordenId) {
  return `<button class="btn-flujo btn-flujo--completar" title="Cerrar entrada (los equipos quedan bajo control de inventario)" data-action="cerrar-entrada" data-stop-propagation="true" data-orden-id="${ordenId}"><i data-lucide="package-check"></i> Cerrar entrada</button>`;
}

// Botón de QC para jefe_taller/admin sobre órdenes COMPLETADO: resaltado
// mientras está pendiente, "Ver QC" una vez aprobado. También se ofrece en
// órdenes legacy sin la marca (QC voluntario, sin candado).
function _btnQc(ordenId, od, rol) {
  if (typeof OrdenesQC === 'undefined' || !OrdenesQC.puedeHacerQc(rol)) return '';
  if (OrdenesQC.qcAprobado(od)) {
    return `<button class="btn-flujo btn-flujo--qc-ok" title="Ver control de calidad aprobado" data-action="qc-orden" data-stop-propagation="true" data-orden-id="${ordenId}"><i data-lucide="clipboard-check"></i> Ver QC</button>`;
  }
  // Caducado = hubo una aprobación pero cambiaron los equipos desde la firma.
  if (OrdenesQC.qcCaducado(od)) {
    return `<button class="btn-flujo btn-flujo--qc" title="El QC caducó: cambiaron los equipos de la orden" data-action="qc-orden" data-stop-propagation="true" data-orden-id="${ordenId}"><i data-lucide="clipboard-check"></i> Repetir QC</button>`;
  }
  return `<button class="btn-flujo btn-flujo--qc" title="Realizar control de calidad" data-action="qc-orden" data-stop-propagation="true" data-orden-id="${ordenId}"><i data-lucide="clipboard-check"></i> QC</button>`;
}

// En ASIGNADO tras un rechazo de QC: acceso al motivo para el técnico
// (modal en solo-lectura fuera de COMPLETADO/rol QC).
function _btnQcRechazo(ordenId, od) {
  if (od?.qc?.resultado !== 'rechazado') return '';
  // Cuántos radios hay que corregir, EN LA FILA. Con revisión por equipo el
  // rechazo ya no es "la orden está mal": son 2 de 9 radios concretos, y el
  // técnico no debería tener que abrir el modal para enterarse de cuántos son
  // (pedido de la jefa de taller, 2026-08-20: "debe estar claro para el
  // técnico qué quedó pendiente").
  const denegados = Array.isArray(od?.qc?.equipos_denegados) ? od.qc.equipos_denegados : [];
  const n = denegados.length;
  const etiqueta = n ? `Corregir ${n}` : 'Devuelta por QC';
  const detalle = n
    ? `Control de calidad denegó ${n} equipo${n === 1 ? '' : 's'}: ${denegados.join(', ')}. Click para ver qué falló en cada uno.`
    : 'Ver por qué control de calidad devolvió la orden para corregir';
  return `<button class="btn-flujo btn-flujo--qc-rechazo" title="${escapeHtml(detalle)}" data-action="qc-orden" data-stop-propagation="true" data-orden-id="${ordenId}"><i data-lucide="clipboard-x"></i> ${escapeHtml(etiqueta)}</button>`;
}

// Chip "faltan N" de una orden de DEVOLUCIÓN abierta. Se pinta junto al botón
// de check-in para que el faltante se vea desde el listado — antes había que
// abrir la orden para enterarse de que el cliente devolvió 6 de 9.
// El conteo sale de pendientesDevolucion (ordenes-state.js), la misma fórmula
// que usan el modal de check-in y el recordatorio diario.
function badgePendientesDevolucion(od) {
  if (typeof pendientesDevolucion !== 'function') return '';
  const n = pendientesDevolucion(od);
  if (!n) return '';
  return `<span class="chip-estado chip-espera" style="margin-right:4px;white-space:nowrap;"
    title="El cliente todavía no ha devuelto ${n} equipo${n === 1 ? '' : 's'}">
    <i data-lucide="package-x" style="width:12px;height:12px;vertical-align:-1px;"></i> Faltan ${n}</span>`;
}
window.badgePendientesDevolucion = badgePendientesDevolucion;

// Chip "6 de 10 entregados" de una REPARACIÓN entregada por tandas. Sin esto,
// una orden a medio salir se ve en la bandeja igual que una intacta: el
// estado sigue siendo COMPLETADO (a propósito — ver domain/entregaTandas.js),
// así que el único aviso de que ya salió parte de los radios sería abrir la
// orden. Espeja a badgePendientesDevolucion, que resuelve lo mismo al revés.
function badgeEntregaParcial(od) {
  if (typeof EntregaTandas === 'undefined') return '';
  const r = EntregaTandas.resumen(od);
  if (!r.parcial) return '';
  return `<span class="chip-estado chip-espera" style="margin-right:4px;white-space:nowrap;"
    title="Entrega parcial: el cliente se llevó ${r.entregados} de ${r.total}; quedan ${r.pendientes} en el taller">
    <i data-lucide="package-check" style="width:12px;height:12px;vertical-align:-1px;"></i> ${r.entregados} de ${r.total}</span>`;
}
window.badgeEntregaParcial = badgeEntregaParcial;

function botonesFlujo(ordenId, estado, ordenData) {
  const rol = APP.state.userRole || "";
  let html = "";

  const od = ordenData || (APP.state.orders || []).find(x => x.ordenId === ordenId) || {};
  const esVisita = typeof esOrdenVisita === 'function' && esOrdenVisita(od);
  const esDevolucion = typeof esOrdenDevolucion === 'function' && esOrdenDevolucion(od);
  const esEntrada = typeof esOrdenEntrada === 'function' && esOrdenEntrada(od);
  const esProgramacion = typeof esOrdenProgramacion === 'function' && esOrdenProgramacion(od);
  // Tipos que arrancan directo en Asignar: la recepción en mostrador no aplica.
  //   · PROGRAMACIÓN — los equipos ya están en CECOMUNICA (bodega → taller),
  //     el cliente no entrega nada.
  //   · ENTRADA — el acuse del cliente lo firma la orden de DEVOLUCIÓN que
  //     recupera los equipos; la ENTRADA es la inspección posterior en taller.
  //     Pedir la firma otra vez duplicaba el trámite (decisión Alberto
  //     2026-09-01: "entrada se reemplazó por devolución").
  const sinRecepcion = esProgramacion || esEntrada;
  const tituloAsignarDirecto = esEntrada
    ? "Asignar técnico — el acuse del cliente ya lo firmó la devolución, sin recepción en mostrador"
    : "Asignar técnico — los equipos ya están en CECOMUNICA, sin recepción en mostrador";
  const btnAsignarDirecto = `<button class="btn-flujo btn-flujo--asignar" title="${tituloAsignarDirecto}" data-action="asignar-tecnico" data-stop-propagation="true" data-orden-id="${ordenId}"><i data-lucide="wrench"></i> Asignar</button>`;

  // Órdenes de DEVOLUCIÓN (recuperar equipos del cliente / confirmar
  // anulación): su flujo es el check-in por serial, no el de taller.
  if (esDevolucion) {
    const cerradaDev = (estado || '').toUpperCase() === 'CERRADA (DEVOLUCION)';
    if (!cerradaDev && rol !== ROLES.VISTA) {
      // Dos estados del mismo botón (ambos abren el check-in):
      //   · faltan equipos  → ámbar "Registrar equipos": es un prompt de captura.
      //     El verde con package-check se leía como "seriales ya registrados".
      //   · todos recibidos → verde: lo que falta es la FIRMA del acuse — con
      //     ella la orden se cierra sola (ordenes-devolucion.js: _cierraSola),
      //     así que el botón nombra el acuse, no un cierre que ya no se pulsa.
      //     Sin nada por firmar (contrato de papel) sigue diciendo "Lista para
      //     cerrar": ahí el cierre sí lo declara recepción.
      // Ojo: pendientesDevolucion da 0 también cuando una devolución
      // sin_contrato no declaró total_esperado — ahí NO está lista, no hay
      // contra qué comparar; se exige que haya habido algo esperado.
      const dev = od?.devolucion || {};
      const pend = typeof pendientesDevolucion === 'function' ? pendientesDevolucion(od) : 1;
      const huboEsperados = (dev.esperados || []).length > 0
        || (dev.esperados_por_modelo || []).some(m => Number(m.cantidad || 0) > 0)
        || Number(dev.total_esperado || 0) > 0;
      if (pend === 0 && huboEsperados) {
        const sinAcuse = (dev.esperados || [])
          .filter(e => e.resolucion === 'recibido' && !e.acuse_id).length;
        html += sinAcuse
          ? `<button class="btn-flujo btn-flujo--completar" title="El cliente ya devolvió todo — falta que firme el acuse de ${sinAcuse} unidad(es); con eso la orden se cierra sola" data-action="checkin-devolucion" data-stop-propagation="true" data-orden-id="${ordenId}"><i data-lucide="pen-line"></i> Firmar acuse</button>`
          : `<button class="btn-flujo btn-flujo--completar" title="El cliente ya devolvió todos los equipos — abre la devolución para cerrarla" data-action="checkin-devolucion" data-stop-propagation="true" data-orden-id="${ordenId}"><i data-lucide="package-check"></i> Lista para cerrar</button>`;
      } else {
        // Cuántos radios sigue debiendo el cliente, sin abrir el check-in: es el
        // dato que se perdía de vista cuando devuelven solo una parte.
        html += badgePendientesDevolucion(od);
        html += `<button class="btn-flujo btn-flujo--checkin-dev" title="Registrar por serial los equipos que el cliente devuelve" data-action="checkin-devolucion" data-stop-propagation="true" data-orden-id="${ordenId}"><i data-lucide="scan-barcode"></i> Registrar equipos</button>`;
      }
    } else {
      html += `<button class="btn-flujo btn-flujo--ver-entrega" title="Ver devolución" data-action="checkin-devolucion" data-stop-propagation="true" data-orden-id="${ordenId}"><i data-lucide="package-check"></i> Ver devolución</button>`;
    }
    return html;
  }

  // Visitas técnicas (trabajo de campo): no hay recepción en mostrador ni
  // entrega al cliente. Flujo propio: POR ASIGNAR → Asignar → ASIGNADO →
  // Cerrar visita (firma del personal de la empresa visitada o motivo).
  // COMPLETADO (EN OFICINA) cubre visitas legacy completadas sin firma:
  // también se les ofrece regularizar el cierre.
  if (esVisita && [ROLES.ADMIN, ROLES.RECEPCION, ROLES.JEFE_TALLER, ROLES.TECNICO, ROLES.TECNICO_OPERATIVO].includes(rol)) {
    const btnAsignar = `<button class="btn-flujo btn-flujo--asignar" title="Asignar técnico" data-action="asignar-tecnico" data-stop-propagation="true" data-orden-id="${ordenId}"><i data-lucide="wrench"></i> Asignar</button>`;
    const btnCerrar  = `<button class="btn-flujo btn-flujo--completar" title="Cerrar visita (firma en sitio)" data-action="cerrar-visita" data-stop-propagation="true" data-orden-id="${ordenId}"><i data-lucide="pen-line"></i> Cerrar visita</button>`;
    if ((estado === "POR ASIGNAR" || estado === "RECIBIDO EN MOSTRADOR") && rol !== ROLES.TECNICO_OPERATIVO) {
      html += btnAsignar;
    } else if (estado === "ASIGNADO" || estado === "COMPLETADO (EN OFICINA)") {
      html += btnCerrar;
    }
    if ((estado || "").toUpperCase() === "CERRADA (VISITA)") {
      html += `<button class="btn-flujo btn-flujo--ver-entrega" title="Ver cierre de visita" data-action="ver-entrega" data-stop-propagation="true" data-orden-id="${ordenId}"><i data-lucide="package-check"></i> Ver cierre</button>`;
      // Cotizar la visita ya cerrada (2026-09-04): el paso que antes vivía en
      // una hoja a mano. Desaparece en cuanto la orden ya tiene cotización.
      if (!od.cotizacion_doc_id && canRole(rol, 'preparar-cotizacion')) {
        html += `<button class="btn-flujo btn-flujo--ver-entrega" title="Preparar la cotización de esta visita" data-action="cotizar-orden" data-stop-propagation="true" data-orden-id="${ordenId}"><i data-lucide="receipt"></i> Cotizar</button>`;
      }
    }
    // Visitas legacy que llegaron a ENTREGADO por el flujo viejo: conservar
    // el acceso a su comprobante de entrega/recepción.
    if ((estado || "").toUpperCase().includes("ENTREGAD")
        && (od.firma_url || od.receptor_nombre || od.fecha_entrega || od.firma_recepcion_url || od.fecha_recepcion)) {
      html += `<button class="btn-flujo btn-flujo--ver-entrega" title="Ver entrega" data-action="ver-entrega" data-stop-propagation="true" data-orden-id="${ordenId}"><i data-lucide="package-check"></i> Ver entrega</button>`;
    }
    return html || "<em>-</em>";
  }

  // Visitas vistas por roles fuera del flujo de campo (vendedor, vista…):
  // solo consulta. Sin este corte, un vendedor vería "Entregar" en una
  // visita en COMPLETADO y la sacaría por el terminal equivocado
  // (ENTREGADO AL CLIENTE en vez de CERRADA (VISITA)).
  if (esVisita) {
    if ((estado || "").toUpperCase() === "CERRADA (VISITA)") {
      html += `<button class="btn-flujo btn-flujo--ver-entrega" title="Ver cierre de visita" data-action="ver-entrega" data-stop-propagation="true" data-orden-id="${ordenId}"><i data-lucide="package-check"></i> Ver cierre</button>`;
      if (!od.cotizacion_doc_id && canRole(rol, 'preparar-cotizacion')) {
        html += `<button class="btn-flujo btn-flujo--ver-entrega" title="Preparar la cotización de esta visita" data-action="cotizar-orden" data-stop-propagation="true" data-orden-id="${ordenId}"><i data-lucide="receipt"></i> Cotizar</button>`;
      }
    }
    if ((estado || "").toUpperCase().includes("ENTREGAD")
        && (od.firma_url || od.receptor_nombre || od.fecha_entrega || od.firma_recepcion_url || od.fecha_recepcion)) {
      html += `<button class="btn-flujo btn-flujo--ver-entrega" title="Ver entrega" data-action="ver-entrega" data-stop-propagation="true" data-orden-id="${ordenId}"><i data-lucide="package-check"></i> Ver entrega</button>`;
    }
    return html || "<em>-</em>";
  }

  // "6 de 10": una reparación entregada a medias sigue en COMPLETADO (a
  // propósito), así que sin este chip se ve igual que una intacta. Va antes
  // del dispatch por rol para pintarse una sola vez, y solo aparece cuando de
  // verdad hay una entrega parcial en curso.
  html += badgeEntregaParcial(od);

  // El contrato de la orden se anuló y falta decidir qué pasa con ella. Va
  // ANTES del dispatch por rol para que lo vea todo el que trabaja la fila, en
  // cualquier estado: la orden puede seguir avanzando (asignar, completar),
  // pero es trabajo que no va a poder entregarse hasta resolver el papel, y
  // callarlo hasta el final es lo que dejó 15 radios de CONCORD dando vueltas
  // desde agosto. Solo admin y recepción pueden resolverla — a los demás no se
  // les pone un botón que no les va a funcionar.
  const contratoAnulado = !!od.contrato_anulado_revisar;
  if (contratoAnulado && (rol === ROLES.ADMIN || rol === ROLES.RECEPCION)) {
    html += _btnResolverContratoAnulado(ordenId, od);
  }

  // jefe_taller (supervisor de taller) comparte el flujo completo con
  // admin/recepción: recibir → asignar → completar → entregar. Tiene el
  // permiso 'asignar-tecnico' en roles.js, así que debe ver el botón de
  // flujo igual que ellos.
  if (rol === ROLES.ADMIN || rol === ROLES.RECEPCION || rol === ROLES.JEFE_TALLER) {
    if (estado === "POR ASIGNAR") {
      // Primer paso obligatorio: recibir los equipos (acuse). No se puede
      // asignar hasta haber recibido — EXCEPTO en PROGRAMACIÓN y ENTRADA
      // (ver `sinRecepcion` arriba).
      html += sinRecepcion
        ? btnAsignarDirecto
        : `<button class="btn-flujo btn-flujo--recibir" title="Recibir equipos (primer paso)" data-action="recibir-mostrador" data-stop-propagation="true" data-orden-id="${ordenId}"><i data-lucide="package-plus"></i> Recibir</button>`;
    } else if (estado === "RECIBIDO EN MOSTRADOR") {
      html += `<button class="btn-flujo btn-flujo--asignar" title="Asignar técnico" data-action="asignar-tecnico" data-stop-propagation="true" data-orden-id="${ordenId}"><i data-lucide="wrench"></i> Asignar</button>`;
    } else if (estado === "ASIGNADO") {
      html += `<button class="btn-flujo btn-flujo--completar" title="Completar orden" data-action="completar-orden" data-stop-propagation="true" data-orden-id="${ordenId}"><i data-lucide="check-circle"></i> Completar</button>`;
      html += _btnQcRechazo(ordenId, od);
    } else if (estado === "COMPLETADO (EN OFICINA)") {
      // ENTRADA (inspección de devueltos): cierra sin entrega ni QC — la
      // revisión es el trabajo mismo y nada sale hacia el cliente.
      if (esEntrada) {
        html += _btnCerrarEntrada(ordenId);
      } else {
        html += _btnQc(ordenId, od, rol);
        html += _btnDevolverBodega(ordenId, od, rol);
        // "Entregar" se calla cuando el contrato está anulado: el candado lo
        // va a denegar igual (rules y el espejo del navegador), así que
        // ofrecerlo solo manda a la persona a chocar con un modal. Su
        // siguiente acción real es resolver el contrato, y ese botón ya está
        // puesto arriba.
        if (!contratoAnulado) html += _btnEntregar(ordenId, od);
      }
    }
  }

  else if (rol === ROLES.TECNICO) {
    if (estado === "POR ASIGNAR") {
      // El técnico también puede recibir (primer paso). Si recepción no la
      // recibió, puede saltarse el paso con "Asignar (saltar recepción)" del ⋯.
      // PROGRAMACIÓN y ENTRADA van directo a Asignar (ver `sinRecepcion`).
      html += sinRecepcion
        ? btnAsignarDirecto
        : `<button class="btn-flujo btn-flujo--recibir" title="Recibir equipos (primer paso)" data-action="recibir-mostrador" data-stop-propagation="true" data-orden-id="${ordenId}"><i data-lucide="package-plus"></i> Recibir</button>`;
    } else if (estado === "RECIBIDO EN MOSTRADOR") {
      html += `<button class="btn-flujo btn-flujo--asignar" title="Asignar técnico" data-action="asignar-tecnico" data-stop-propagation="true" data-orden-id="${ordenId}"><i data-lucide="wrench"></i> Asignar</button>`;
    } else if (estado === "ASIGNADO") {
      html += `<button class="btn-flujo btn-flujo--completar" title="Completar orden" data-action="completar-orden" data-stop-propagation="true" data-orden-id="${ordenId}"><i data-lucide="check-circle"></i> Completar</button>`;
      html += _btnQcRechazo(ordenId, od);
    } else if (estado === "COMPLETADO (EN OFICINA)") {
      html += esEntrada ? _btnCerrarEntrada(ordenId) : _btnEntregar(ordenId, od);
    }
  }

  else if (rol === ROLES.TECNICO_OPERATIVO) {
    if (estado === "ASIGNADO") {
      html += `<button class="btn-flujo btn-flujo--completar" title="Completar orden" data-action="completar-orden" data-stop-propagation="true" data-orden-id="${ordenId}"><i data-lucide="check-circle"></i> Completar</button>`;
      html += _btnQcRechazo(ordenId, od);
    } else if (estado === "COMPLETADO (EN OFICINA)") {
      html += esEntrada ? _btnCerrarEntrada(ordenId) : _btnEntregar(ordenId, od);
    }
  }

  else if (rol === ROLES.VENDEDOR) {
    if (estado === "COMPLETADO (EN OFICINA)") {
      // El vendedor entrega órdenes de taller, pero no cierra entradas
      // (inspección interna del taller/inventario).
      if (!esEntrada) html += _btnEntregar(ordenId, od);
    }
  }

  // Si la orden ya fue entregada (o la ENTRADA ya cerró) no queda acción de
  // flujo, así que "Ver entrega/recepción" vuelve inline (la columna quedaría
  // solo con ⋯). En estados con acción de flujo vive en el menú ⋯. En una
  // ENTRADA cerrada, "Ver recepción" muestra el acuse firmado del cliente.
  if ((estado || "").toUpperCase().includes("ENTREGAD")
      || (estado || "").toUpperCase() === "CERRADA (ENTRADA)") {
    const tieneEnt = !!(od.firma_url || od.receptor_nombre || od.fecha_entrega || od.sin_id || od.identificacion_path || od.identificacion_url);
    const tieneRec = !!(od.firma_recepcion_url || od.receptor_recepcion_nombre || od.fecha_recepcion);
    const tieneTan = typeof EntregaTandas !== 'undefined' && EntregaTandas.tandas(od).length > 0;
    if (tieneEnt || tieneRec || tieneTan) {
      const label = tieneEnt ? 'Ver entrega' : 'Ver recepción';
      html += `<button class="btn-flujo btn-flujo--ver-entrega" title="${label}" data-action="ver-entrega" data-stop-propagation="true" data-orden-id="${ordenId}"><i data-lucide="package-check"></i> ${label}</button>`;
    }
  }

  // Visita cerrada vista por roles fuera del flujo de visita (vendedor,
  // vista): igual pueden consultar el cierre (firma / motivo).
  if ((estado || "").toUpperCase() === "CERRADA (VISITA)") {
    html += `<button class="btn-flujo btn-flujo--ver-entrega" title="Ver cierre de visita" data-action="ver-entrega" data-stop-propagation="true" data-orden-id="${ordenId}"><i data-lucide="package-check"></i> Ver cierre</button>`;
  }

  return html || "<em>-</em>";
}
window.botonesFlujo = botonesFlujo;

function botonesGestion(ordenId, estado, tooltipNota = "", estiloNota = "") {
  const rol = APP.state.userRole || "";
  const estadoUpper = (estado || "").toUpperCase();

  const o = APP.state.orders.find(x => x.ordenId === ordenId) || {};
  const tieneNota = o.nota_tecnica && o.nota_tecnica.trim() !== "";
  const esVisita = typeof esOrdenVisita === 'function' && esOrdenVisita(o);
  const esDevolucion = typeof esOrdenDevolucion === 'function' && esOrdenDevolucion(o);
  // Tipos que NUNCA pasan por la recepción en mostrador, así que el atajo
  // "Asignar (saltar recepción)" del ⋯ no tiene paso que saltar:
  //   · PROGRAMACIÓN / ENTRADA / VISITA — su botón inline en POR ASIGNAR ya
  //     es "Asignar": el ítem del menú era el mismo botón dos veces.
  //   · DEVOLUCIÓN — no tiene flujo de taller en absoluto. Ahí el atajo era
  //     un bug: la mandaba a ASIGNADO y la sacaba del check-in por serial
  //     (su único camino a CERRADA (DEVOLUCION)), sin forma de volver.
  const sinPasoRecepcion = esVisita || esDevolucion
    || (typeof esOrdenProgramacion === 'function' && esOrdenProgramacion(o))
    || (typeof esOrdenEntrada === 'function' && esOrdenEntrada(o));

  let menuItems = [
    { icon: '<i data-lucide="camera"></i>', label: esVisita ? "Fotos de la visita" : "Fotos de taller", action: "go-fotos-taller", dataAttributes: `data-orden-id="${ordenId}"`, class: "" }
  ];
  let itemEliminar = null;   // va al final, separado (ver abajo)

  // Informe de visita — el registro estructurado del trabajo de campo
  // (reemplaza el volcado en notas técnicas). Primero en el menú para
  // que el técnico lo tenga a un tap en móvil.
  if (esVisita && rol !== ROLES.VISTA) {
    const tieneInforme = !!(o.informe_visita?.trabajo_realizado || "").trim();
    menuItems.unshift({
      icon: '<i data-lucide="clipboard-list"></i>',
      label: tieneInforme ? "Ver informe de visita" : "Llenar informe de visita",
      action: "informe-visita",
      dataAttributes: `data-orden-id="${ordenId}"`,
      class: "highlighted"
    });
  }

  // "Ver entrega/recepción" en el menú SOLO cuando todavía hay acción de
  // flujo (no entregada). Si ya fue entregada, el botón va inline (botonesFlujo)
  // para no duplicarlo.
  const tieneRecepcion = !!(o.firma_recepcion_url || o.receptor_recepcion_nombre || o.fecha_recepcion);
  const tieneEntrega   = !!(o.firma_url || o.receptor_nombre || o.fecha_entrega || o.sin_id || o.identificacion_path || o.identificacion_url);
  // Una entrega PARCIAL también tiene comprobante que consultar: sus notas
  // numeradas viven dentro de "Ver entrega" y sin esto una orden que solo
  // tiene tandas (aún sin entrega final) no tendría cómo llegar a ellas.
  const tieneTandas = typeof EntregaTandas !== 'undefined' && EntregaTandas.tandas(o).length > 0;
  if (!estadoUpper.includes("ENTREGAD") && (tieneRecepcion || tieneEntrega || tieneTandas)) {
    menuItems.unshift({
      icon: '<i data-lucide="package-check"></i>',
      label: tieneEntrega ? "Ver entrega" : "Ver recepción",
      action: "ver-entrega",
      dataAttributes: `data-orden-id="${ordenId}"`,
      class: "highlighted"
    });
  }

  // Asignar aunque recepción no haya recibido la orden: opción en el menú
  // para saltarse el paso de recibir en POR ASIGNAR. Para todos los roles
  // operativos (no para 'vista', que es solo lectura) y solo en los tipos que
  // sí llevan recepción — ver `sinPasoRecepcion`.
  if (estadoUpper === "POR ASIGNAR" && rol !== ROLES.VISTA && !sinPasoRecepcion) {
    menuItems.unshift({
      icon: '<i data-lucide="wrench"></i>',
      label: "Asignar (saltar recepción)",
      action: "asignar-tecnico",
      dataAttributes: `data-orden-id="${ordenId}"`,
      class: "highlighted"
    });
  }

  // Dividir una ENTRADA grande entre varios técnicos (Brenda, 2026-09-08:
  // 34 radios de Gamboa en una sola orden) o una PROGRAMACIÓN por modelo o
  // por lo que pida el cliente (Brenda, 2026-10-13). Solo mientras nadie la
  // haya tomado —POR ASIGNAR y sin técnico— y con equipos suficientes para
  // repartir. Quienes asignan: recepción, jefe de taller y admin.
  const esTipoDivisible = (typeof esOrdenEntrada === 'function' && esOrdenEntrada(o))
    || String(o.tipo_de_servicio || "").toUpperCase().includes("PROGRAMA");
  const esEntradaDivisible = esTipoDivisible
    && estadoUpper === "POR ASIGNAR" && !o.tecnico_uid && !o.tecnico_asignado
    && (o.equipos || []).filter(e => e && !e.eliminado).length >= 2
    && (rol === ROLES.ADMIN || rol === ROLES.RECEPCION || rol === ROLES.JEFE_TALLER);
  if (esEntradaDivisible) {
    menuItems.unshift({
      icon: '<i data-lucide="layers"></i>',
      label: "Dividir orden",
      action: "dividir-orden",
      dataAttributes: `data-orden-id="${ordenId}"`,
      class: "highlighted"
    });
  }


  // Entrega parcial (2026-09-09): el cliente se lleva los radios que ya están
  // listos y el resto se queda en el taller. Subrutina, no flujo principal:
  // vive en el ⋯ y el botón "Entregar" de la fila no se mueve. Solo
  // REPARACIÓN, solo en COMPLETADO y solo si quedan ≥2 pendientes (con uno
  // solo, la parcial ES la completa). Los mismos roles que ya entregan.
  const puedeEntregarParcial = estadoUpper === "COMPLETADO (EN OFICINA)"
    && rol !== ROLES.VISTA
    && typeof EntregaTandas !== 'undefined'
    && EntregaTandas.puedeEntregarParcial(o);
  if (puedeEntregarParcial) {
    const r = EntregaTandas.resumen(o);
    menuItems.unshift({
      icon: '<i data-lucide="package-check"></i>',
      label: r.tandas ? `Entregar otra parte (${r.entregados} de ${r.total} ya salieron)` : "Entregar solo algunos equipos",
      action: "entregar-parcial",
      dataAttributes: `data-orden-id="${ordenId}"`,
      class: "highlighted"
    });
  }

  // Devolver a bodega (2026-11-20): en COMPLETADO ya va como botón de la fila;
  // aquí queda para las órdenes internas que no se van a terminar.
  if (window.OrdenInterna && OrdenInterna.admiteDevolverABodega(o, rol)) {
    menuItems.push({
      icon: '<i data-lucide="warehouse"></i>', label: "Devolver a bodega…",
      action: "devolver-bodega", dataAttributes: `data-orden-id="${ordenId}"`, class: "",
    });
  }

  // Seguimiento de retiro (Solangel, 2026-10-22): qué se habló con el cliente
  // de una orden lista que no retira. Una nota por orden, visible en la fila,
  // en la señal del home y en el correo semanal al vendedor; reemplaza el
  // Excel de la jefa de taller. La escriben quienes llaman al cliente.
  if (estadoUpper === "COMPLETADO (EN OFICINA)"
      && [ROLES.ADMIN, ROLES.RECEPCION, ROLES.JEFE_TALLER, ROLES.VENDEDOR].includes(rol)) {
    const seg = !!o.seguimiento_retiro?.nota;
    menuItems.push({
      icon: '<i data-lucide="message-square"></i>',
      label: seg ? "Seguimiento de retiro" : "Anotar seguimiento de retiro",
      action: "seguimiento-retiro", dataAttributes: `data-orden-id="${ordenId}"`, class: seg ? 'highlighted' : ''
    });
  }

  // El técnico registra el cambio que hizo en sitio (2026-11-18, MACELLO):
  // antes solo admin/recepción veían la acción y el técnico no tenía cómo.
  const itemCambioEnSitio = (esVisita && !!o.cliente_id && estadoUpper !== "ANULADA"
    && (o.equipos || []).some(e => e && !e.eliminado && (e.numero_de_serie || e.serial)))
    ? { icon: '<i data-lucide="replace"></i>', label: "Registrar cambio de radio en sitio…", action: "regularizar-reemplazo", dataAttributes: `data-orden-id="${ordenId}"`, class: "" }
    : null;

  if (rol === ROLES.ADMIN || rol === ROLES.RECEPCION) {
    // Editar: SOLO cuando aplica (POR ASIGNAR). El item gris permanente era
    // ruido — en la mayoría de las filas no se podía usar (auditoría P2).
    // Eliminar: solo en estados NO terminales; una orden entregada/cerrada es
    // historial del cliente y se conserva (anular ≠ borrar).
    const esTerminal = estadoUpper.includes("ENTREGAD") || estadoUpper.startsWith("CERRADA")
      || estadoUpper === "ANULADA";
    menuItems.push(
      { icon: '<i data-lucide="printer"></i>', label: "Imprimir orden", action: "imprimir-orden-doc", dataAttributes: `data-orden-id="${ordenId}"`, class: "" },
      { icon: '<i data-lucide="clipboard-list"></i>', label: "Nota de entrega", action: "nota-entrega-doc", dataAttributes: `data-orden-id="${ordenId}"`, class: "" },
      { icon: '<i data-lucide="file-text"></i>', label: tieneNota ? "Ver notas técnicas" : "Agregar notas técnicas", action: "gestionar-notas", dataAttributes: `data-orden-id="${ordenId}"`, class: tieneNota ? 'highlighted' : '' }
    );
    if (estadoUpper === "POR ASIGNAR" || !esTerminal) menuItems.push({ divider: true });
    if (estadoUpper === "POR ASIGNAR") {
      menuItems.push({ icon: '<i data-lucide="pencil"></i>', label: "Editar orden", action: "editar-orden", dataAttributes: `data-orden-id="${ordenId}"`, class: "" });
    }
    // El contrato de esta orden se anuló y hay que decidir (2026-09-15). La
    // marca la pone el trigger de la anulación cuando la orden ya tiene
    // equipos preparados: hasta hoy esas órdenes no tenían salida por ningún
    // menú — ni entregar (el candado deniega), ni editar (solo POR ASIGNAR),
    // ni cerrar sin mentir. Va resaltado: es lo único accionable de la fila.
    if (o.contrato_anulado_revisar && !esTerminal) {
      menuItems.push({
        icon: '<i data-lucide="git-branch"></i>', label: "Resolver contrato anulado…",
        action: "resolver-contrato-anulado", dataAttributes: `data-orden-id="${ordenId}"`,
        class: 'highlighted',
      });
    }
    // Registrar como reemplazo a posteriori (2026-10-07, E1): el taller cambió
    // el radio del cliente en esta orden sin gestión de reemplazo (LIGO,
    // CEMENTO BAYANO). Solo órdenes de cliente con ≥2 radios y sin gestión.
    // En la VISITA (2026-11-18, MACELLO) el técnico cambia radios en sitio con
    // los que lleva: basta un radio del cliente en la orden, admite varios
    // cambios y sirve aunque la visita ya esté cerrada.
    const nRadios = (o.equipos || []).filter(e => e && !e.eliminado && (e.numero_de_serie || e.serial)).length;
    const puedeRegularizar = !!o.cliente_id && !esDevolucion && estadoUpper !== "ANULADA"
      && !(typeof esOrdenEntrada === 'function' && esOrdenEntrada(o))
      && (esVisita ? nRadios >= 1 : (!o.gestion?.id && nRadios >= 2));
    if (puedeRegularizar) {
      menuItems.push({
        icon: '<i data-lucide="replace"></i>', label: esVisita ? "Registrar cambio de radio en sitio…" : "Registrar como reemplazo…",
        action: "regularizar-reemplazo", dataAttributes: `data-orden-id="${ordenId}"`, class: "",
      });
    }
    // Entrega tardía (2026-10-07): el cliente ya se llevó los radios y la
    // orden se quedó "en oficina" (CEMENTO BAYANO, CONCORD). Cierra con la
    // fecha real y sin correo; el pool pasa al cliente. No aplica a ENTRADA,
    // VISITA ni DEVOLUCIÓN, que no se entregan.
    if (estadoUpper === "COMPLETADO (EN OFICINA)" && !esVisita && !esDevolucion
        && !(typeof esOrdenEntrada === 'function' && esOrdenEntrada(o))) {
      menuItems.push({
        icon: '<i data-lucide="calendar-check"></i>', label: "Registrar entrega tardía…",
        action: "entrega-tardia", dataAttributes: `data-orden-id="${ordenId}"`, class: "",
      });
    }
    // "Eliminar" se guarda para el FINAL del menú, separado (auditoría UX
    // 2026-09-28, 4.2 #10): en medio de 9-11 acciones se tocaba por error.
    if (!esTerminal) {
      itemEliminar = { icon: '<i data-lucide="trash-2"></i>', label: "Eliminar orden", action: "eliminar-orden", dataAttributes: `data-orden-id="${ordenId}"`, class: "danger" };
    }
  } else if (rol === ROLES.TECNICO || rol === ROLES.TECNICO_OPERATIVO) {
    menuItems.push(
      { icon: '<i data-lucide="printer"></i>', label: "Imprimir orden", action: "imprimir-orden", dataAttributes: `data-orden-id="${ordenId}"`, class: "" },
      { icon: '<i data-lucide="file-text"></i>', label: tieneNota ? "Ver notas técnicas" : "Agregar notas técnicas", action: "gestionar-notas", dataAttributes: `data-orden-id="${ordenId}"`, class: tieneNota ? 'highlighted' : '' }
    );
    if (itemCambioEnSitio) menuItems.push(itemCambioEnSitio);
  } else if (rol === ROLES.JEFE_TALLER) {
    if (itemCambioEnSitio) menuItems.push(itemCambioEnSitio);
    // Supervisor de taller: imprime la orden y sus documentos, y gestiona
    // notas técnicas — sin editar/eliminar la orden (eso queda en admin).
    menuItems.push(
      { icon: '<i data-lucide="printer"></i>', label: "Imprimir orden", action: "imprimir-orden-doc", dataAttributes: `data-orden-id="${ordenId}"`, class: "" },
      { icon: '<i data-lucide="clipboard-list"></i>', label: "Nota de entrega", action: "nota-entrega-doc", dataAttributes: `data-orden-id="${ordenId}"`, class: "" },
      { icon: '<i data-lucide="file-text"></i>', label: tieneNota ? "Ver notas técnicas" : "Agregar notas técnicas", action: "gestionar-notas", dataAttributes: `data-orden-id="${ordenId}"`, class: tieneNota ? 'highlighted' : '' }
    );
  } else if (rol === ROLES.VISTA) {
    menuItems.push(
      { icon: '<i data-lucide="printer"></i>', label: "Imprimir orden", action: "imprimir-orden", dataAttributes: `data-orden-id="${ordenId}"`, class: "" }
    );
  } else if (rol === ROLES.VENDEDOR) {
    // Entradas DIRECTAS también para el vendedor (auditoría UX 2026-09-28,
    // 4.2 #10): el modal intermedio "Imprimir / documentos" era un click más.
    menuItems.push(
      { icon: '<i data-lucide="printer"></i>', label: "Imprimir orden", action: "imprimir-orden-doc", dataAttributes: `data-orden-id="${ordenId}"`, class: "" },
      { icon: '<i data-lucide="clipboard-list"></i>', label: "Nota de entrega", action: "nota-entrega-doc", dataAttributes: `data-orden-id="${ordenId}"`, class: "" }
    );
  }

  // Cambiar técnico — reasignación esporádica para admin / supervisor de taller
  // (permiso 'reasignar-tecnico'). Solo cuando la orden YA tiene técnico y aún
  // NO se ha entregado: después de entregada no se cambia. Vive en el menú ⋯
  // por ser de uso poco frecuente, y usa un flujo aparte de "Asignar" que no
  // altera el estado de la orden.
  if (canRole(rol, 'reasignar-tecnico')
      && (o.tecnico_uid || o.tecnico_asignado)
      && !estadoUpper.includes("ENTREGAD")) {
    menuItems.push(
      { icon: '<i data-lucide="user-cog"></i>', label: "Cambiar técnico", action: "reasignar-tecnico", dataAttributes: `data-orden-id="${ordenId}"`, class: "" }
    );
  }

  // Cotizar — prepara una cotización (borrador) a partir de la orden y sus
  // intervenciones. Disponible para quienes pueden prepararla, incluidos los
  // técnicos de taller (preparan; la aprobación/envío es otro permiso).
  // Si la orden YA tiene cotización, el ⋯ ofrece verla en vez de armar otra
  // (auditoría UX 2026-09-28, 4.2 #4; mismo criterio que la visita). Quien no
  // entra al detalle de cotizaciones (técnicos) solo ve que ya existe.
  if (o.cotizacion_doc_id && canRole(rol, 'preparar-cotizacion')) {
    const puedeVerDetalle = [ROLES.ADMIN, ROLES.VENDEDOR, ROLES.JEFE_TALLER, ROLES.RECEPCION, ROLES.GERENTE].includes(rol);
    menuItems.push(puedeVerDetalle
      ? { icon: '<i data-lucide="receipt"></i>', label: `Ver cotización${o.cotizacion_id ? ' ' + escapeHtml(String(o.cotizacion_id)) : ''}`, action: "ver-cotizacion", dataAttributes: `data-cotizacion-id="${escapeHtml(String(o.cotizacion_doc_id))}"`, class: "" }
      : { icon: '<i data-lucide="receipt"></i>', label: "Cotización ya preparada", action: "", dataAttributes: "", class: "disabled" });
  } else if (canRole(rol, 'preparar-cotizacion')) {
    // Solo cuando hay algo que cotizar (auditoría de módulos 2026-09-30,
    // Cotizaciones C10): una intervención registrada en algún equipo (el
    // informe, en una visita) o una orden que ya pasó del taller. Antes el
    // ⋯ ofrecía "Cotizar" igual en POR ASIGNAR que en ENTREGADO.
    const hayIntervencion = esVisita
      ? !!(o.informe_visita?.trabajo_realizado || "").trim()
      : (Array.isArray(o.equipos) && o.equipos.some(e => e && e.eliminado !== true && String(e.trabajo_tecnico || "").trim()));
    const pasoElTaller = /COMPLETADO|ENTREGAD|CERRADA/.test(estadoUpper);
    menuItems.push(hayIntervencion || pasoElTaller
      ? { icon: '<i data-lucide="receipt"></i>', label: "Cotizar", action: "cotizar-orden", dataAttributes: `data-orden-id="${ordenId}"`, class: "" }
      : { icon: '<i data-lucide="receipt"></i>', label: "Cotizar · sin intervención registrada", action: "", dataAttributes: "", class: "disabled" });
  }

  // Clave PoC del cliente (2026-12-07): el técnico la copia desde la orden que
  // está programando, sin salir a buscar al cliente en Base PoC (y el técnico
  // operativo ni siquiera ve ese módulo). El ítem va en toda orden de cliente;
  // ceco-ui.css lo esconde a quien no puede ver claves (`solo-clave-poc`). No
  // se agrega a un menú que quedaría vacío para quien no la ve.
  if (o.cliente_id && window.ClavePoc && (menuItems.length || ClavePoc.puedeAhora()?.ver)) {
    menuItems.push({
      icon: '<i data-lucide="key"></i>', label: "Clave PoC del cliente", action: "clave-poc",
      dataAttributes: `data-orden-id="${ordenId}" data-cliente-id="${escapeHtml(String(o.cliente_id))}"`,
      class: "solo-clave-poc",
    });
  }

  if (itemEliminar) {
    if (menuItems.length && !menuItems[menuItems.length - 1].divider) menuItems.push({ divider: true });
    menuItems.push(itemEliminar);
  }

  if (menuItems.length === 0) return "<em>-</em>";

  const dropdownHtml = menuItems.map(item => {
    if (item.divider) {
      return '<div class="overflow-menu-divider"></div>';
    }
    const disabled = item.class.includes('disabled');
    const onclickAttr = disabled ? '' : `data-action="${item.action}" ${item.dataAttributes || ''}`;
    return `<button class="overflow-menu-item ${item.class}" ${onclickAttr} ${disabled ? 'disabled' : ''} data-stop-propagation="true">
      <span>${item.icon}</span>
      <span>${item.label}</span>
    </button>`;
  }).join('');

  // Imprimir a un clic (2026-10-13): recepción imprime la orden en papel unas
  // 14 veces al día y lo hacía desde dentro del ⋯ (dos clics y buscar el
  // ítem). El icono va directo en la fila; la entrada del menú se queda.
  const itemImprimir = menuItems.find(i => i.action === 'imprimir-orden' || i.action === 'imprimir-orden-doc');
  const btnImprimir = itemImprimir
    ? `<button type="button" class="btn-fila-icono" data-action="${itemImprimir.action}" data-orden-id="${ordenId}" data-stop-propagation="true" title="Imprimir orden" aria-label="Imprimir orden"><i data-lucide="printer"></i></button>`
    : '';

  return `${btnImprimir}
    <div class="overflow-menu">
      <button class="overflow-menu-btn" data-action="toggle-overflow-menu" data-stop-propagation="true" data-orden-id="${ordenId}" title="Más acciones">
        ⋯
      </button>
      <div class="overflow-menu-dropdown" id="overflow-menu-${ordenId}">
        ${dropdownHtml}
      </div>
    </div>
  `;
}
window.botonesGestion = botonesGestion;

// ── Conteos de los chips: SOLO del servidor (2026-09-30) ──────────────────
// Antes cada repintado ponía el conteo de lo CARGADO (50 órdenes) y el
// servidor lo corregía después, pero con throttle de 45 s: cualquier repintado
// dentro de esa ventana (el listener vivo repinta seguido) dejaba el número
// local encima — "Cerradas 27" con 1,855, "Listos 4" con 82. Ahora el último
// conteo del servidor se guarda aquí y es lo único que se pinta; mientras no
// llega (o si falla) el chip dice "—", nunca un número que parece real.
// Mismos count() agregados de las señales del home (1 lectura por cada 1,000
// contados), con throttle para no facturar por tecla.
const CHIPS_ABIERTOS = ['por_recibir', 'por_asignar', 'ASIGNADO', 'COMPLETADO (EN OFICINA)'];
const CHIPS_CERRADOS = ['ENTREGADO AL CLIENTE', 'CERRADA (VISITA)', 'CERRADA (DEVOLUCION)',
  'CERRADA (ENTRADA)', 'CERRADA (SIN RETIRAR)', 'CERRADA (A BODEGA)', 'CERRADA (REEMPLAZADO)', 'ANULADA'];
const _conteosSrv = {};
let _conteosSrvTs = 0;
let _conteosSrvEnVuelo = false;

function _pintarConteosChips() {
  const pinta = (key, n) => {
    document.querySelectorAll(`.bj-filtros [data-count="${key}"]`)
      .forEach(s => { s.textContent = n == null ? '—' : String(n); });
  };
  [...CHIPS_ABIERTOS, ...CHIPS_CERRADOS, 'qc'].forEach(k => pinta(k, _conteosSrv[k]));
  const cerradas = window.SenalesService
    ? SenalesService.sumaConteos(CHIPS_CERRADOS.map(k => _conteosSrv[k]))
    : null;
  pinta('cerradas', cerradas);
}

// Freno de 3 min (2026-10-02; antes 45 s): el listener vivo repinta seguido y
// cada recuento eran ~46 conteos (hoy ~22). Con la bandeja abierta, cobros
// llegó a 1,039 conteos en una hora y disparó el tripwire. Pestaña oculta: no
// se recuenta (se recuenta al volver, en el siguiente repintado).
const CONTEOS_CHIPS_MIN_MS = 3 * 60 * 1000;
async function _refrescarConteosServidor() {
  if (!window.SenalesService) return;
  if (document.hidden && _conteosSrvTs) return;
  if (_conteosSrvEnVuelo || (Date.now() - _conteosSrvTs) < CONTEOS_CHIPS_MIN_MS) return;
  _conteosSrvEnVuelo = true;
  try {
    const claves = [...CHIPS_ABIERTOS, ...CHIPS_CERRADOS];
    const [counts, qc] = await Promise.all([
      Promise.all(claves.map(k => SenalesService.countChipBandeja(k).catch(() => null))),
      SenalesService.countOrdenesQcPendiente().catch(() => null),
    ]);
    // Un conteo fallido no borra el último bueno.
    claves.forEach((k, i) => { if (counts[i] != null) _conteosSrv[k] = counts[i]; });
    if (qc != null) _conteosSrv.qc = qc;
    _conteosSrvTs = Date.now();
  } finally {
    _conteosSrvEnVuelo = false;
    _pintarConteosChips();
  }
}

// Nombre de pantalla del filtro activo, para el "Total: N · …" del resumen.
function _etiquetaFiltroEstado(valor) {
  if (!valor) return 'Todos';
  const EB = window.EstadosBandeja;
  const v = EB ? EB.vistaDe(valor) : null;
  if (v) return EB.VISTAS[v].etiqueta;
  if (window.CHIP_CERRADAS && CHIP_CERRADAS[valor]) return CHIP_CERRADAS[valor];
  return valor;
}

function actualizarResumen(lista) {
  const el = document.getElementById("resumenOrdenes");
  const total = (lista || []).length;

  _pintarConteosChips();
  // El chip de QC es un toggle (checkbox #filtroQcPendiente), no un estado:
  // su "activo" se sincroniza aquí, que corre tras cada aplicación de filtros
  // (incluye el deep-link ?qc=1 y el chip del dropdown Resumen).
  const qcOn = !!document.getElementById('filtroQcPendiente')?.checked;
  document.querySelectorAll('.bj-filtros [data-action="filtrar-qc"]').forEach(b => {
    b.classList.toggle('active', qcOn);
    b.setAttribute('aria-selected', String(qcOn));
  });
  // Corrección asíncrona con los conteos del servidor (throttled, ver arriba).
  _refrescarConteosServidor();

  if (!el) return;

  const filtroEstadoSelect = document.getElementById("filtroEstado");
  const estadoActivo = filtroEstadoSelect ? filtroEstadoSelect.value : "";
  const qcActivo = !!document.getElementById("filtroQcPendiente")?.checked;
  const estadoLabel = qcActivo ? "Pendientes de QC" : _etiquetaFiltroEstado(estadoActivo);

  // Texto plano, sin dropdown: el menú "Resumen" era la TERCERA copia del
  // filtro de estado (los chips y el select ya filtran). Queda el conteo del
  // listado actual, visible y anunciable (aria-live), espejado al header móvil.
  el.textContent = `Total: ${total} · ${estadoLabel}`;

  // mirror to mobile header summary (compact text only)
  const mh = document.getElementById("mobileResumen");
  if (mh) {
    mh.textContent = `Total: ${total} · ${estadoLabel}`;
  }
}

/**
 * Renders N skeleton rows into both `#ordersTable` and `#ordersCards`
 * during initial load. Replaces the spinner-only loading state with
 * a content-shaped placeholder — perceived perf bump per
 * ORDENES_INDEX_IMPROVEMENTS.md QW11. The actual data load wipes
 * `innerHTML` on both containers before rendering, so no explicit
 * "remove skeleton" step is needed.
 * @param {number} [count=8]
 */
function renderSkeletonRows(count = 8) {
  const skeletonRow = `
    <tr class="skeleton-row" aria-hidden="true">
      <td><span class="skel skel--num"></span></td>
      <td><span class="skel skel--md"></span></td>
      <td><span class="skel skel--sm"></span></td>
      <td><span class="skel skel--sm"></span></td>
      <td><span class="skel skel--pill"></span></td>
      <td><span class="skel skel--xs"></span></td>
      <td class="col-fecha-entrega"><span class="skel skel--xs"></span></td>
      <td><span class="skel skel--sm"></span></td>
    </tr>`;
  const skeletonCard = `
    <div class="card-contrato skeleton-card" aria-hidden="true">
      <div class="row"><span class="skel skel--md"></span><span class="skel skel--num"></span></div>
      <div class="row"><span class="skel skel--sm"></span><span class="skel skel--sm"></span></div>
      <div class="row"><span class="skel skel--pill"></span></div>
      <div class="row"><span class="skel skel--xs"></span><span class="skel skel--xs"></span></div>
    </div>`;

  const ordersTable = document.getElementById("ordersTable");
  const ordersCards = document.getElementById("ordersCards");
  if (ordersTable) ordersTable.innerHTML = skeletonRow.repeat(count);
  if (ordersCards) ordersCards.innerHTML = skeletonCard.repeat(count);
}
window.renderSkeletonRows = renderSkeletonRows;

/**
 * Renders a friendly empty state in both `#ordersTable` and `#ordersCards`
 * so the user sees the same message regardless of which layout the
 * current breakpoint shows. The "Limpiar filtros" CTA only appears when
 * the filter state is non-default — gated by `hasActiveFilters` from
 * ordenes-filters.js.
 *
 * ORDENES_INDEX_IMPROVEMENTS.md QW15 + §4.1.
 *
 * @param {string} message - Headline shown to the user
 * @param {Object} [opts]
 * @param {string} [opts.icon='inbox'] - Lucide icon name
 * @param {string} [opts.sublabel] - Optional secondary line
 * @param {Function} [opts.onRetry] - When set, renders a "Reintentar"
 *   button wired to this callback (load-error / timeout states).
 * @param {string} [opts.retryLabel='Reintentar'] - Retry button label
 */
function renderEmptyState(message, opts = {}) {
  const icon = opts.icon || 'inbox';
  const sublabel = opts.sublabel || '';
  // hasActiveFilters lives in ordenes-filters.js; guard for evaluation
  // order in case render is called before filters init.
  let activeFilters = false;
  try {
    if (typeof getActiveFilters === 'function' && typeof hasActiveFilters === 'function') {
      activeFilters = hasActiveFilters(getActiveFilters());
    }
  } catch { /* noop */ }

  // A retry action (error/timeout) takes precedence over the "limpiar
  // filtros" CTA — when the load itself failed, clearing filters wouldn't
  // help the user.
  const ctaHtml = opts.onRetry
    ? `<button class="btn btn-secondary empty-state__cta" data-action="reintentar-carga">
         <i data-lucide="refresh-cw"></i> ${opts.retryLabel || 'Reintentar'}
       </button>`
    : (activeFilters
      ? `<button class="btn btn-secondary empty-state__cta" data-action="limpiar-filtros">
           <i data-lucide="x"></i> Limpiar filtros
         </button>`
      : '');

  const cardHtml = `
    <div class="empty-state" role="status">
      <div class="empty-state__icon" aria-hidden="true"><i data-lucide="${icon}"></i></div>
      <p class="empty-state__msg">${message}</p>
      ${sublabel ? `<p class="empty-state__sub">${sublabel}</p>` : ''}
      ${ctaHtml}
    </div>`;

  const ordersTable = document.getElementById("ordersTable");
  if (ordersTable) {
    ordersTable.innerHTML = `<tr><td colspan="8" class="empty-state__cell">${cardHtml}</td></tr>`;
  }
  const ordersCards = document.getElementById("ordersCards");
  if (ordersCards) {
    ordersCards.innerHTML = cardHtml;
  }

  // Wire the retry button directly (not via the delegated table listener,
  // which only knows about row actions). One-shot: re-rendering replaces it.
  if (opts.onRetry) {
    [ordersTable, ordersCards].forEach(root => {
      const btn = root && root.querySelector('[data-action="reintentar-carga"]');
      if (btn) btn.addEventListener('click', () => opts.onRetry(), { once: true });
    });
  }

  APP.utils.lucideRefresh([ordersTable, ordersCards]);
}
window.renderEmptyState = renderEmptyState;

// Construye la fila de detalle de una orden — LAZY (auditoría P3.17): antes
// se armaba eager para las 50 órdenes (~55% de los ~10,000 nodos por pintado,
// oculta casi toda); ahora SOLO la llama _toggleOrdenRow al primer expand
// (y al re-expandir tras un re-render, vía renderOrdersList). Devuelve el
// <tr class="filaDetalle"> listo; renderEquiposTabla llena .equipos-container.
// Franja de contexto de la orden (auditoría de módulos 2026-09-30, 08 P8):
// el detalle no enlazaba al cliente ni al contrato — cada salto era Ctrl+K y
// teclear. Cliente → su ficha en el Centro; contrato → el Centro con el
// contrato abierto (?contrato=). Solo para los roles que ven el Centro
// (MODULOS, misma fuente que el rail): el técnico sigue viendo texto. Misma
// pestaña (Alberto no pidió pestaña nueva).
function _enlacesContexto(ordenData) {
  const rol = APP.state.userRole || '';
  const alCentro = !!(window.MODULOS && MODULOS.puedeVer(rol, 'centro') && ordenData.cliente_id);
  const nombre = escapeHtml(nombreClienteDe(ordenData));
  const base = `../clientes/centro.html?id=${encodeURIComponent(ordenData.cliente_id || '')}`;
  const cliente = alCentro
    ? `<a class="cliente-nombre orden-ctx-link" href="${base}" data-stop-propagation="true" title="Abrir el cliente en el Centro de gestión">${nombre}</a>`
    : `<span class="cliente-nombre">${nombre}</span>`;
  const c = ordenData.contrato || {};
  const numero = c.contrato_id || '';
  let contrato = '';
  if (c.aplica === true && numero) {
    contrato = alCentro && c.contrato_doc_id
      ? `<a class="orden-ctx-link orden-ctx-link--mono" href="${base}&contrato=${encodeURIComponent(c.contrato_doc_id)}" data-stop-propagation="true" title="Abrir el contrato ${escapeHtml(numero)} en el Centro de gestión">${escapeHtml(numero)}</a>`
      : `<span class="orden-ctx-link--mono" title="Contrato">${escapeHtml(numero)}</span>`;
  } else if (facturaVentaDe(ordenData)) {
    contrato = `<span class="orden-ctx-link--mono" title="Venta directa, sin contrato">Factura ${escapeHtml(facturaVentaDe(ordenData))}</span>`;
  }
  return { cliente, contrato };
}

// Número de factura de una orden de venta directa: origen_venta lo trae desde
// 2026-10-07 (pedidos_venta y nueva-orden?origen=venta). Las de antes solo lo
// dejaron en el motivo de "no aplica contrato" ("Venta directa — factura QBO X").
function facturaVentaDe(ordenData) {
  const f = String(ordenData.origen_venta?.factura_qbo || '').trim();
  if (f) return f;
  const m = /factura(?:\s+QBO)?\s+(.+)$/i.exec(String(ordenData.contrato?.motivo_no_aplica || ''));
  return m && /venta/i.test(ordenData.contrato.motivo_no_aplica) ? m[1].trim() : '';
}

function _crearFilaDetalle(ordenId, ordenData, equiposNormalizados) {
  const estado = (ordenData.estado_reparacion || "POR ASIGNAR").toUpperCase();
  const ordenCerrada = estado.includes('ENTREGAD') || estado.includes('ENTREGADA');
  const ctx = _enlacesContexto(ordenData);

  const filaDetalle = document.createElement("tr");
  filaDetalle.style.display = "none";
  filaDetalle.classList.add("filaDetalle");
  filaDetalle.setAttribute("data-orden-id", ordenId);
  filaDetalle.setAttribute("data-equipos-loaded", "false");

  // El colspan cuenta las columnas VISIBLES: con «Fecha entrega» oculta son 7.
  // Con 8 fijo la celda le inventaba a la tabla (table-layout: fixed) una
  // columna de más, que le quitaba la mitad del ancho al cliente: al abrir
  // cualquier orden, la columna Cliente bajaba de ~180 a 90 px (2026-12-14).
  // ordenes-filters.js lo reajusta si la columna cambia con órdenes abiertas.
  filaDetalle.innerHTML = `
    <td colspan="${document.body.classList.contains('hide-fecha-entrega') ? 7 : 8}" class="orden-expandida-wrapper">
      <div class="orden-expandida-card ${ordenCerrada ? 'orden-cerrada' : 'orden-activa'}">
        <div class="orden-header-compacto">
          <div class="header-col-izq header-line" title="Cliente: ${escapeHtml(nombreClienteDe(ordenData))} · Técnico: ${escapeHtml(ordenData.tecnico_asignado || 'Sin asignar')}">
            <span class="orden-numero"><strong>Orden ${ordenId}</strong></span>
            <span class="separador">•</span>
            ${ctx.cliente}
            ${ctx.contrato ? `<span class="separador">•</span>${ctx.contrato}` : ''}
            <span class="separador">•</span>
            <div class="progreso-intervenciones-inline ${ordenCerrada ? 'contexto-historico' : 'contexto-activo'}" data-orden-id="${ordenId}">
              <span class="icon"><i data-lucide="wrench"></i></span>
              <span class="progreso-valor">0/${equiposNormalizados.length}</span>
            </div>
            <!-- Atajo al primer equipo sin intervención (2026-11-24): en la
                 visita de 144 radios de DECAMERON los 3 pendientes estaban
                 125 filas abajo. Lo enseña actualizarProgreso a quien edita. -->
            <button type="button" class="btn-header-compact btn-ir-pendiente" data-action="abrir-siguiente-pendiente" data-stop-propagation="true" data-orden-id="${ordenId}" style="display:none;"></button>
            <span class="contradiccion-badge" data-orden-id="${ordenId}" style="display: none;"></span>
          </div>

          <div class="header-col-der">
            <!-- Una sola captura de equipos (auditoría UX 2026-09-28, 4.2 #16):
                 el "+" (agregar-equipo) y el batch eran dos pantallas para lo
                 mismo; queda nuevo-batch para uno o cien radios. -->
            <button class="btn-header-compact btn-agregar-equipo" data-action="nuevo-batch" data-stop-propagation="true" data-orden-id="${ordenId}" title="Agregar equipos a la orden">
              <i data-lucide="plus"></i>
            </button>
            <div class="overflow-menu mini-menu">
              <button class="btn-header-compact" data-action="toggle-order-actions" data-stop-propagation="true" data-orden-id="${ordenId}" title="Más acciones">
                ⋯
              </button>
              <div class="overflow-menu-dropdown" id="order-actions-${ordenId}">
                <button class="overflow-menu-item" data-action="copiar-seriales" data-stop-propagation="true" data-orden-id="${ordenId}"><i data-lucide="copy"></i> Copiar seriales</button>
                <button class="overflow-menu-item" data-action="activar-accesorios" data-stop-propagation="true" data-orden-id="${ordenId}"><i data-lucide="wrench"></i> Accesorios en lote</button>
              </div>
            </div>
            <button id="btnGuardarAccesorios_${ordenId}" class="btn-header-compact primary" data-action="guardar-accesorios" data-stop-propagation="true" data-orden-id="${ordenId}" style="display:none;" title="Guardar accesorios">
              <i data-lucide="save"></i>
            </button>
          </div>
        </div>

        <div class="accesorios-popover" id="popoverAccesorios_${ordenId}" style="display: none;">
          <div class="popover-content">
            <div class="popover-header-leyenda">
              <div class="leyenda-titulo">Leyenda de Accesorios</div>
              <button class="popover-close" data-action="close-popover" data-stop-propagation="true" data-orden-id="${ordenId}">×</button>
              <div class="leyenda-items-inline">
                <span class="leyenda-item"><span class="accesorio-item accesorio-item--chip activo">BAT</span> Batería</span>
                <span class="leyenda-item"><span class="accesorio-item accesorio-item--chip activo">CLIP</span> Clip</span>
                <span class="leyenda-item"><span class="accesorio-item accesorio-item--chip activo">CARG</span> Cargador</span>
                <span class="leyenda-item"><span class="accesorio-item accesorio-item--chip activo">FNT</span> Fuente</span>
                <span class="leyenda-item"><span class="accesorio-item accesorio-item--chip activo">ANT</span> Antena</span>
                <span class="leyenda-item"><span class="accesorio-item accesorio-item--chip activo">CUB</span> Cubre Polvo</span>
                <span class="separador-leyenda">|</span>
                <span class="estado-inline"><span class="accesorio-item accesorio-item--chip activo accesorio-item--mini">✓</span> Incluido</span>
                <span class="estado-inline"><span class="accesorio-item accesorio-item--chip inactivo accesorio-item--mini">✕</span> No incluido</span>
                <span class="separador-leyenda">|</span>
                <button type="button" class="btn-header-compact" data-action="accesorios-todos" data-valor="1" data-stop-propagation="true" data-orden-id="${ordenId}" title="Marcar los 6 accesorios en todos los equipos de la orden (luego Guardar)">Marcar todos</button>
                <button type="button" class="btn-header-compact" data-action="accesorios-todos" data-valor="0" data-stop-propagation="true" data-orden-id="${ordenId}" title="Quitar los accesorios de todos los equipos de la orden (luego Guardar)">Quitar todos</button>
              </div>
            </div>
          </div>
        </div>

        <div class="resumen-operativo" data-orden-id="${ordenId}" style="display: ${ordenCerrada ? 'block' : 'none'};">
          <div class="resumen-header">
            <span class="icon"><i data-lucide="bar-chart-2"></i></span>
            <strong>Resumen de Cierre</strong>
          </div>
          <div class="resumen-contenido">
            <div class="resumen-item">
              <span class="label">Total equipos:</span>
              <span class="valor resumen-equipos">0</span>
            </div>
            <div class="resumen-item">
              <span class="label">Intervenciones:</span>
              <span class="valor resumen-intervenciones">0/0</span>
            </div>
            <div class="resumen-item">
              <span class="label">Accesorios completos:</span>
              <span class="valor resumen-accesorios">0/0</span>
            </div>
          </div>
        </div>

        ${_buildTimelineHTML(ordenData, { plegada: true })}

        ${window.OrdenPlataforma ? OrdenPlataforma.hueco(ordenId, ordenData) : ''}

        <!-- Buscador de serial DENTRO de la orden (petición de recepción,
             2026-08-25): en órdenes con decenas de radios —y más aún cuando
             varios ya fueron reemplazados— ubicar a ojo el serial que hay que
             cambiar se presta a errores. Filtra las filas y resalta la
             coincidencia. Vive FUERA de .equipos-container a propósito:
             renderEquiposTabla reescribe ese contenedor en cada snapshot y el
             texto escrito se perdería. Solo aparece con listas largas
             (EQUIPOS_BUSCADOR_MIN); la visibilidad la decide ese render. -->
        <div class="equipos-buscador" data-orden-id="${ordenId}" style="display:none;">
          <i data-lucide="search" class="equipos-buscador-icono"></i>
          <input type="search" class="equipos-buscar-input" data-orden-id="${ordenId}"
                 placeholder="Buscar serial en esta orden…" aria-label="Buscar serial en esta orden"
                 autocomplete="off" spellcheck="false" value="${escapeHtml(_serialDeLaBandeja())}">
          <span class="equipos-buscar-info" aria-live="polite"></span>
          <button type="button" class="equipos-buscar-limpiar" data-action="limpiar-busqueda-serial"
                  data-stop-propagation="true" data-orden-id="${ordenId}" style="display:none;">
            Ver todos
          </button>
        </div>

        <div class="equipos-container">
          <div style="padding: 20px; text-align: center; color: #666;">
            <div class="loader" style="margin: 0 auto;"></div>
            <p style="margin-top: 10px;">Cargando equipos...</p>
          </div>
        </div>
      </div>
    </td>
  `;

  return filaDetalle;
}

// ── Row expansion: one delegated listener for the entire table ──────
// Replaces N per-row click + keydown listeners (50 rows × 2 = 100 listeners
// at full page) with a single pair on #ordersTable. Toggle state lives in
// the DOM (`data-equipos-loaded` + style.display); orden data is looked up
// from APP.state.orders by `data-orden-id`. ORDENES_INDEX_IMPROVEMENTS.md QW4.
function _toggleOrdenRow(filaOrden) {
  // Fila de detalle LAZY (P3.17): ya no existe pre-construida junto a cada
  // fila — se crea aquí al PRIMER expand con los datos frescos de APP.state.
  let filaDetalle = filaOrden.nextElementSibling;
  if (!filaDetalle || !filaDetalle.classList.contains('filaDetalle')) {
    const ordenId = filaOrden.dataset.ordenId;
    const orden = (APP.state.orders || []).find(o => o.ordenId === ordenId);
    if (!orden) return;
    const equipos = (orden.equipos || [])
      .filter(e => !e.eliminado)
      .sort((a, b) => String(a.numero_de_serie || '').localeCompare(String(b.numero_de_serie || '')));
    filaDetalle = _crearFilaDetalle(ordenId, orden, equipos);
    filaOrden.after(filaDetalle);
    APP.utils.lucideRefresh(filaDetalle);
  }

  filaOrden.classList.toggle('activo');
  const wasHidden = filaDetalle.style.display === 'none';
  filaDetalle.style.display = wasHidden ? 'table-row' : 'none';
  filaOrden.setAttribute('aria-expanded', wasHidden ? 'true' : 'false');

  if (wasHidden && filaDetalle.getAttribute('data-equipos-loaded') === 'false') {
    const ordenId = filaOrden.dataset.ordenId;
    const orden = (APP.state.orders || []).find(o => o.ordenId === ordenId);
    if (!orden) return;
    const equipos = (orden.equipos || [])
      .filter(e => !e.eliminado)
      .sort((a, b) => String(a.numero_de_serie || '').localeCompare(String(b.numero_de_serie || '')));
    renderEquiposTabla(ordenId, equipos, filaDetalle);
  }
}

// The script loads in <head> with no `defer`, so #ordersTable doesn't
// exist yet when this file evaluates. Document-level delegation works
// from any point in the page lifecycle and matches the existing pattern
// used by the data-action delegation in ordenes-events.js.
document.addEventListener('click', (e) => {
  const row = e.target.closest('tr[data-orden-row]');
  if (!row) return;
  if (e.target.closest('button') || e.target.closest('a') || e.target.closest('.overflow-menu')) return;
  _toggleOrdenRow(row);
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const row = e.target.closest('tr[data-orden-row]');
  if (!row) return;
  // Only handle key events that fired on the row itself — let nested
  // interactive elements keep their own keyboard semantics.
  if (e.target !== row) return;
  e.preventDefault();
  _toggleOrdenRow(row);
});

// ── Layout breakpoint listener ──────────────────────────────────────
// When the user resizes across the 768px boundary, the active layout
// changes (mobile cards ↔ desktop table). renderizarOrdenYEquipos only
// builds the active layout; without this listener the inactive layout
// would stay empty after a resize. Debounced 150ms because the change
// event can fire multiple times during a resize drag in some browsers.
(function watchLayoutBreakpoint() {
  if (typeof window.matchMedia !== 'function') return;
  const mql = window.matchMedia('(max-width: 768px)');
  let debounceTimer = null;
  let lastIsMobile = mql.matches;

  const onChange = () => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      const nowIsMobile = mql.matches;
      if (nowIsMobile === lastIsMobile) return;
      lastIsMobile = nowIsMobile;
      if (typeof aplicarFiltrosCombinados === 'function') {
        aplicarFiltrosCombinados();
      }
    }, 150);
  };

  // Modern + legacy listener registration.
  if (typeof mql.addEventListener === 'function') {
    mql.addEventListener('change', onChange);
  } else if (typeof mql.addListener === 'function') {
    mql.addListener(onChange);
  }
})();

// --- Puente window (F1, docs/plans/PLAN_MIGRACION_MODULAR.md) ---
// Estos nombres los usan otros archivos o el HTML (onclick / inline). Hoy son
// globales porque el archivo es un <script> clásico; al empaquetarse como
// módulo ES dejarían de serlo. El puente los publica de forma explícita.
Object.assign(window, {
  _toggleOrdenRow, actualizarResumen,
  // La ficha lateral (ordenes-ficha.js) los llama con `typeof x === 'function'`:
  // sin el puente, en el paquete de producción se quedaba sin los enlaces de
  // cliente y contrato, sin la factura y sin el chip de antigüedad, en silencio.
  _enlacesContexto, edadChip, facturaVentaDe
});

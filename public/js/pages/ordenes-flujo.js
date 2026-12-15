// @ts-nocheck
/* ========================================
 * ORDENES FLUJO - Lifecycle transitions
 * Asignar / Completar / Entregar / Eliminar / Agregar-equipo flows,
 * plus nota-entrega generators and serial copy. All actions delegate
 * to OrdenesService for Firestore writes and trigger a reload via
 * cargarOrdenesYEquipos.
 * ======================================== */

// ===== MODAL ASIGNAR / CAMBIAR TÉCNICO =====
// El mismo modal (#modalAsignar) sirve dos flujos:
//   · 'asignar'   → primera asignación; transiciona la orden a ASIGNADO.
//   · 'reasignar' → cambio esporádico de técnico (admin/jefe_taller) que NO
//                   toca el estado. Preselecciona el técnico actual.
// El modo viaja en el dataset del botón confirmar y lo lee confirmarAsignarTecnico.
function _abrirModalTecnico(ordenId, { modo }) {
  const modal = document.getElementById("modalAsignar");
  const select = document.getElementById("asignarTecnicoSelect");
  const btnConfirmar = modal && modal.querySelector("button[data-action='confirmar-asignar-tecnico']");
  const titulo = document.getElementById("modalAsignarTitle");

  if (!modal || !select || !btnConfirmar) {
    console.error("Modal elements not found");
    return;
  }

  const esReasignar = modo === "reasignar";
  btnConfirmar.dataset.ordenId = ordenId;
  btnConfirmar.dataset.modo = modo;

  // Título + texto del botón según el modo (el modal se reutiliza para ambos).
  if (titulo) {
    titulo.innerHTML = esReasignar
      ? '<i data-lucide="user-cog"></i> Cambiar técnico'
      : '<i data-lucide="wrench"></i> Asignar técnico';
  }
  btnConfirmar.textContent = esReasignar ? "Cambiar técnico" : "Asignar técnico";

  // Técnico actual, para preseleccionarlo en modo reasignar.
  const orden = (APP.state.orders || []).find(o => o.ordenId === ordenId) || {};
  const tecnicoActualUid = orden.tecnico_uid || "";

  select.innerHTML = '<option value="">Seleccionar técnico...</option>';

  OrdenesService.loadTechnicians()
    .then(technicians => {
      technicians.forEach(tech => {
        const option = document.createElement("option");
        option.value = tech.uid;
        // El nombre limpio viaja en dataset: es lo que se guarda en la orden
        // (tecnico_asignado) y lo que compara el filtro por técnico. El sufijo
        // del texto es solo visual, para distinguir al supervisor de taller.
        option.dataset.nombre = tech.nombre;
        option.textContent = tech.rol === "jefe_taller"
          ? `${tech.nombre} — supervisor` : tech.nombre;
        if (esReasignar && tech.uid === tecnicoActualUid) option.selected = true;
        select.appendChild(option);
      });
      // "Asignármela" (auditoría Q3): si quien abre el modal ES un técnico de
      // la lista, preseleccionarlo — el caso más común es el técnico tomando
      // su propia orden (4-5 clicks → 2, y sin riesgo de elegir al vecino).
      // Recepción/jefe no suelen estar en la lista y eligen normal.
      if (!esReasignar && !select.value) {
        const miUid = firebase.auth().currentUser?.uid || '';
        if (miUid && technicians.some(t => t.uid === miUid)) select.value = miUid;
      }
      select.style.borderColor = select.value ? 'var(--accent)' : 'var(--line)';
    })
    .catch(error => {
      console.error("Error cargando técnicos:", error);
      Toast.show("❌ Error cargando técnicos", "bad");
    });

  modal.onclick = function (e) {
    if (e.target === modal) {
      cerrarModalAsignar();
    }
  };

  // Modal.open wires Escape, Tab focus-trap, and saves/restores
  // focus on the previously-focused element. The `.hidden` class is
  // removed inside open(). ORDENES_INDEX_IMPROVEMENTS.md QW5.
  Modal.open("modalAsignar");
  // Re-pinta el icono del título recién inyectado (data-lucide).
  if (APP?.utils?.lucideRefresh) APP.utils.lucideRefresh(modal);
  else if (window.lucide?.createIcons) window.lucide.createIcons();
}

window.abrirModalAsignarTecnico = function (ordenId) {
  _abrirModalTecnico(ordenId, { modo: "asignar" });
};

window.abrirModalCambiarTecnico = function (ordenId) {
  _abrirModalTecnico(ordenId, { modo: "reasignar" });
};

window.cerrarModalAsignar = function () {
  const modal = document.getElementById("modalAsignar");
  if (!modal) return;
  Modal.close("modalAsignar");
  modal.classList.add("hidden");  // keep the .hidden class invariant
  const select = document.getElementById("asignarTecnicoSelect");
  if (select) select.value = "";
};

window.confirmarAsignarTecnico = async function (ordenId) {
  const select = document.getElementById("asignarTecnicoSelect");
  if (!select || !select.value) {
    Toast.show("⚠️ Selecciona un técnico", "bad");
    return;
  }

  const btnConfirmar = document.querySelector("#modalAsignar button[data-action='confirmar-asignar-tecnico']");
  const modo = (btnConfirmar && btnConfirmar.dataset.modo) || "asignar";
  const tecnicoUid = select.value;
  const opcion = select.options[select.selectedIndex];
  // dataset.nombre = nombre limpio (el texto puede traer el sufijo visual
  // "— supervisor", que no debe guardarse en tecnico_asignado).
  const tecnicoNombre = opcion.dataset.nombre || opcion.text;

  // Candado estándar (auditoría UX 2026-09-28, T3): un doble click hacía dos
  // escrituras y encolaba dos correos al técnico. Mientras corre, el botón
  // queda deshabilitado con "Guardando…" y un segundo click se ignora.
  const _candado = window.withBusy || ((_b, fn) => fn());
  return _candado(btnConfirmar, async () => {
  try {
    if (modo === "reasignar") {
      const orden = (APP.state.orders || []).find(o => o.ordenId === ordenId) || {};
      // Eligió el mismo técnico: nada que cambiar, solo cierra.
      if (tecnicoUid && tecnicoUid === orden.tecnico_uid) {
        cerrarModalAsignar();
        return;
      }
      await OrdenesService.reassignTechnician(ordenId, tecnicoUid, tecnicoNombre, {
        prevUid: orden.tecnico_uid || "",
        prevNombre: orden.tecnico_asignado || ""
      });
      Toast.show("✅ Técnico cambiado correctamente", "ok");
      window.Uso?.accion('ordenes.reasignar-tecnico:ok');
    } else {
      // Si la orden sigue en POR ASIGNAR, esta asignación se salta la
      // recepción en mostrador — va marcado a os_logs (auditoría P2).
      // PROGRAMACIÓN y ENTRADA no llevan recepción por diseño (su botón de
      // POR ASIGNAR ya es Asignar), así que NO se marcan: si contaran como
      // salto, la métrica de atajos —lo que sí es una excepción— quedaría
      // inservible.
      const ordenPrev = (APP.state.orders || []).find(o => o.ordenId === ordenId) || {};
      const sinRecepcion =
        (typeof esOrdenProgramacion === 'function' && esOrdenProgramacion(ordenPrev))
        || (typeof esOrdenEntrada === 'function' && esOrdenEntrada(ordenPrev));
      const saltoRecepcion = !sinRecepcion
        && (ordenPrev.estado_reparacion || "POR ASIGNAR").toUpperCase() === "POR ASIGNAR";
      await OrdenesService.assignTechnician(ordenId, tecnicoUid, tecnicoNombre, { saltoRecepcion });
      Toast.show("✅ Técnico asignado correctamente", "ok");
      // Resultado del paso (2026-12-11): `ordenes.<accion>` cuenta el clic que
      // abre el diálogo; `:ok` cuenta que se guardó. La resta son los abandonos.
      window.Uso?.accion('ordenes.asignar-tecnico:ok');
    }

    cerrarModalAsignar();
    // The live snapshot in ordenes-data.js picks up the Firestore write
    // and re-renders within milliseconds — no manual reload needed.
    // ORDENES_INDEX_IMPROVEMENTS.md §3.1.
  } catch (error) {
    console.error("Error asignando técnico:", error);
    Toast.show("❌ Error al asignar técnico", "bad");
  }
  }, { label: "Guardando…" });
};

window.completarOrden = async function (ordenId) {
  // Las ENTRADA (inspección de devueltos) no llevan candado de QC: la
  // revisión ES el trabajo de la orden y nada sale hacia el cliente.
  const orden = (APP.state.orders || []).find(o => o.ordenId === ordenId) || {};
  const esEntrada = typeof esOrdenEntrada === 'function' && esOrdenEntrada(orden);

  // Misma definición de "finalizado" que la barra de progreso de la fila:
  // trabajo_tecnico con texto o marcado no-disponible (ordenes-render.js).
  // Los índices van sobre la lista SIN eliminados — el mismo espacio que
  // usa updateTrabajoTecnico({equipoIdxs}).
  const equiposActivos = (orden.equipos || []).filter(e => !e.eliminado);
  const pendientesIdx = [];
  equiposActivos.forEach((e, i) => {
    if (!((e.trabajo_tecnico || '').trim() || e.intervencion_no_disponible)) pendientesIdx.push(i);
  });
  const sinIntervencion = pendientesIdx.length;

  // PROGRAMACIÓN (§5.20, aprobado 2026-08-18): la intervención es UNA por
  // orden — el mismo trabajo en todos los radios, y el 46% de equipos
  // quedaba sin texto con el modelo por-equipo. Al completar se pide UN
  // texto (pre-llenado: aceptar es un click) y se estampa a los pendientes
  // en un solo write. Vaciar el texto = completar sin estampar — el aviso
  // nunca bloqueó y sigue sin bloquear. Cancelar aborta el completar.
  const tipoNorm = String(orden.tipo_de_servicio || "").trim().toUpperCase()
    .normalize("NFD").replace(/[̀-ͯ]/g, "");
  if (tipoNorm === "PROGRAMACION" && !esEntrada && sinIntervencion > 0) {
    const texto = await Modal.prompt({
      title: `Completar orden ${ordenId}`,
      message: `${sinIntervencion} de ${equiposActivos.length} equipo(s) sin intervención registrada. En PROGRAMACIÓN el trabajo es el mismo para todos: este texto se estampa a los pendientes al completar.`,
      defaultValue: `Programación aplicada a los ${equiposActivos.length} radios de la orden.`,
      multiline: true,
      confirmLabel: "Estampar y completar",
    });
    if (texto === null) return; // canceló
    try {
      if (texto) {
        const user = firebase.auth().currentUser;
        await OrdenesService.updateTrabajoTecnico({
          ordenId, equipoIdxs: pendientesIdx, texto,
          uid: user?.uid || '', email: user?.email || ''
        });
      }
      await OrdenesService.completeOrder(ordenId, { qcRequerido: true });
      Toast.show(texto
        ? `✅ Intervención estampada en ${sinIntervencion} equipo(s) — orden completada`
        : "✅ Orden completada", "ok");
      // Live snapshot picks up the change — no manual reload.
    } catch (error) {
      console.error("Error completando orden:", error);
      Toast.show("❌ Error al completar orden", "bad");
    }
    return;
  }

  let msg = esEntrada
    ? `¿Marcar la revisión de la orden ${ordenId} como completada? A continuación se abre el cierre de la entrada.`
    : `¿Marcar la orden ${ordenId} como completada?`;

  // Aviso temprano (auditoría Q4): completar con equipos sin intervención se
  // descubría DESPUÉS — en el badge de contradicción o con un rechazo de QC
  // (~7 clicks + ida y vuelta del técnico). El aviso barato va en el confirm.
  // También aplica a ENTRADA (auditoría P2): ahí la revisión ES el trabajo —
  // completar sin texto significa inspección sin documentar (y no hay QC
  // después que lo atrape).
  if (sinIntervencion > 0) {
    msg += esEntrada
      ? ` ⚠️ ${sinIntervencion} de ${equiposActivos.length} equipo(s) aún no tienen la revisión registrada — la inspección quedaría sin documentar.`
      : ` ⚠️ ${sinIntervencion} de ${equiposActivos.length} equipo(s) aún no tienen intervención registrada — el control de calidad puede devolverla para corregir.`;
  }
  if (!await Modal.confirm({ message: msg })) return;

  try {
    await OrdenesService.completeOrder(ordenId, { qcRequerido: !esEntrada });

    Toast.show("✅ Orden completada", "ok");
    window.Uso?.accion('ordenes.completar-orden:ok');
    // Live snapshot picks up the change — no manual reload.

    // ENTRADA: encadenar el modal de cierre — completar y cerrar son casi
    // siempre el mismo momento, pero el cierre sigue siendo su propia
    // decisión (mueve inventario a bodega y es terminal): el modal conserva
    // el aviso de cotización y se puede cancelar; la orden queda en
    // COMPLETADO con su botón "Cerrar entrada" de siempre.
    if (esEntrada && typeof window.cerrarEntrada === 'function') {
      window.cerrarEntrada(ordenId);
    }
  } catch (error) {
    console.error("Error completando orden:", error);
    Toast.show("❌ Error al completar orden", "bad");
  }
};

// ── Candado de firma del contrato (2026-09-03, requerimiento de Zuleika) ──
// Una PROGRAMACIÓN entrega radios BAJO un contrato, y ese contrato debe estar
// firmado en la plataforma (firmado=true, o estado 'activo' — la firma es lo
// único que activa) ANTES de poner los radios en manos del cliente. Todo lo
// demás (aprobación, seriales, asignación de la orden) corre sin esperar la
// firma; el único punto duro es este. Las rules exigen lo mismo en la
// transición a ENTREGADO (respaldo contra escrituras directas, admin exento).
// Devuelve null si se puede entregar; si no, el contrato leído (para armar el
// mensaje). Sin señal clara (error de red, vínculo roto) NO bloquea aquí: las
// rules son el respaldo y un fallo de lectura no debe frenar una entrega.
async function contratoSinFirmarParaEntrega(orden) {
  const c = orden?.contrato;
  if (!(c && c.aplica === true && c.contrato_doc_id)) return null;
  if (!(typeof esOrdenProgramacion === 'function' && esOrdenProgramacion(orden))) return null;
  try {
    const ref = firebase.firestore().collection('contratos').doc(c.contrato_doc_id);
    // Un REEMPLAZO no lleva firma del cliente (2026-09-15, caso MACELLO / OS
    // 2026090310): sustituye una unidad por otra bajo el contrato que el
    // cliente YA firmó, así que no hay nada nuevo que firmar y la entrega no
    // se detiene. El tipo sale del DOC del contrato, no del prefijo del
    // número (hay un reemplazo numerado ALQ20251024-01).
    const puedeEntregar = (d) => !!d && (d.firmado === true || d.estado === 'activo'
      || (window.ContratoFirma && !ContratoFirma.lleva(d)));
    let snap = await ref.get();
    if (snap.exists && puedeEntregar(snap.data())) return null;
    // La caché multi-pestaña puede pintar viejo (patrón del Centro): antes de
    // bloquear una entrega, la firma se revalida contra el servidor — pudo
    // llegar hace un momento desde el celular del cliente.
    if (snap.metadata && snap.metadata.fromCache) {
      snap = await ref.get({ source: 'server' });
      if (snap.exists && puedeEntregar(snap.data())) return null;
    }
    if (!snap.exists) return null; // vínculo roto = problema de datos, no de firma
    return { id: c.contrato_doc_id, ...snap.data() };
  } catch (e) {
    console.warn('[entrega] no se pudo verificar la firma del contrato:', e);
    return null;
  }
}

// Por dónde SIGUE la entrega cuando un candado se salta (el override de admin
// o la puerta de recepción con la firma del contrato pendiente). Lo normal es
// el modal de la entrega de hoy; la entrega TARDÍA trae su propia hoja
// (`opts.continuar`) — sin esto, saltarse el candado desde "Registrar entrega
// tardía" abría el modal de hoy y le pedía la firma digital a un cliente que
// se llevó los radios hace meses (Brenda, SHEVET AHIM BETHEL, 2026-12-02).
function _seguirEntrega(orden, opts) {
  return (opts && typeof opts.continuar === 'function')
    ? opts.continuar
    : (extra) => abrirModalEntrega(orden.ordenId, extra);
}

function abrirModalFirmaPendiente(orden, contrato, opts = {}) {
  const seguir = _seguirEntrega(orden, opts);
  const esAdmin = (APP.state.userRole || '') === (typeof ROLES !== 'undefined' ? ROLES.ADMIN : 'administrador');
  const clienteId = orden.cliente_id || contrato.cliente_id || '';
  // Contrato MUERTO (anulado o vencido): no es que falte una firma — es que ya
  // no hay papel que firmar. Decirle "falta la firma" y ofrecerle mandar a
  // firmar un contrato anulado era un callejón sin salida (2026-09-15): ese
  // enlace no lleva a ninguna parte y la orden se queda trancada para siempre.
  // El trigger de la anulación ya no las deja mudas —estampa
  // `contrato_anulado_revisar` y le avisa a Recepción— pero la salida real la
  // decide una persona, y este es el momento en que está parada frente a ella.
  if (['anulado', 'vencido'].includes(contrato.estado)) {
    return abrirModalContratoMuerto(orden, contrato, { esAdmin, clienteId, seguir });
  }
  const enValidacion = contrato.firmado_pendiente_validacion === true;
  const detalle = enValidacion
    ? `La firma digital <b>ya llegó</b>, pero el firmante no coincide con el representante
       registrado: falta que ventas lo <b>valide</b> desde la ficha del cliente. En cuanto
       se acepte, el contrato queda activo y la entrega sale.`
    : `Desde la ficha del cliente se le puede <b>enviar el enlace de firma digital</b>
       (firma desde su celular, sin usuario, en minutos) o <b>subir el PDF firmado</b>
       si ya firmó en papel. Apenas quede firmado, esta entrega sale sin más trámite.`;
  // Hoja del kit (Modal.sheet, 2026-09-08); el override de admin cierra y abre la entrega.
  const url = `../clientes/centro.html?id=${encodeURIComponent(clienteId)}`;
  // Entrega con la firma del contrato PENDIENTE (2026-11-11, pedido de Brenda,
  // caso SERVICIOS DE INSPECCIÓN Y ASISTENCIA VEHICULAR): el cliente llega a
  // retirar con el contrato todavía sin firmar y lo único que quedaba era una
  // nota en papel con una firma ilegible. Recepción puede entregar dejando la
  // firma DIGITAL de quien recibe; la orden y el contrato quedan marcados y al
  // vendedor le llega un recordatorio diario hasta que entre la firma del
  // contrato (recordatorioOperativo, sección L). NO firma ni activa el
  // contrato. El anexo de un aumento tiene la misma puerta en su propia hoja
  // desde 2026-12-11 (abrirModalFirmaAnexoPendiente).
  // El vendedor también (2026-12-09, Brenda): cuando él mismo entrega en el
  // cliente, la entrega queda firmada en la plataforma en el momento y no en
  // una nota de papel que se registraba semanas después. La entrega TARDÍA
  // sigue siendo de recepción/admin (ordenes-entrega-tardia.js).
  const rolActual = APP.state.userRole || '';
  const esRecepcion = rolActual === (typeof ROLES !== 'undefined' ? ROLES.RECEPCION : 'recepcion');
  const esVendedor = rolActual === (typeof ROLES !== 'undefined' ? ROLES.VENDEDOR : 'vendedor');
  const puedePendiente = esRecepcion || esVendedor;
  const marca = {
    contrato_doc_id: contrato.id,
    contrato_id: contrato.contrato_id || orden.contrato?.contrato_id || '',
  };
  Modal.sheet({
    title: 'Falta la firma del contrato', icon: 'pen-line', size: 'md',
    html: `
      <p style="margin:0 0 8px;font-size:var(--fs-body-s);color:var(--fg-2,#374151);">
        Esta orden entrega equipos bajo el contrato
        <b>${escapeHtml(contrato.contrato_id || orden.contrato?.contrato_id || '—')}</b>,
        que todavía <b>no está firmado</b> en la plataforma. Lo normal es que el
        cliente firme el contrato antes de recibir los radios.
      </p>
      <p style="margin:0 0 ${puedePendiente ? 8 : 4}px;font-size:var(--fs-body-s);color:var(--fg-2,#374151);">${detalle}</p>
      ${!puedePendiente ? '' : opts.tardia ? `<p style="margin:0 0 4px;font-size:var(--fs-body-s);color:var(--fg-2,#374151);">
        <b>¿El cliente ya se llevó los radios?</b> Puedes registrar la entrega con la firma del contrato
        pendiente: indicas la fecha real y subes la <b>nota que firmó en papel</b>. El contrato queda marcado
        como «entregado con firma pendiente» y al vendedor le llega un recordatorio diario hasta
        que el contrato firmado esté en la plataforma.</p>` : `<p style="margin:0 0 4px;font-size:var(--fs-body-s);color:var(--fg-2,#374151);">
        <b>¿El cliente ya está aquí para retirar?</b> Puedes entregar con la firma del contrato
        pendiente: quien recibe deja su <b>firma digital de recibido</b>, el contrato queda marcado
        como «entregado con firma pendiente» y al vendedor le llega un recordatorio diario hasta
        que el contrato firmado esté en la plataforma.</p>`}`,
    buttons: [
      ...(esAdmin ? [{ action: 'override', label: 'Entregar sin firma (admin)' }] : []),
      ...(puedePendiente ? [{ action: 'pendiente', label: 'Entregar con la firma del contrato pendiente' }] : []),
      { action: 'cerrar', label: 'Cerrar' },
      ...(clienteId ? [{ action: 'ficha', label: 'Abrir la ficha y gestionar la firma', primary: true, icon: 'pen-line' }] : []),
    ],
    onAction: (a) => {
      // El override de admin también deja la marca (antes no dejaba rastro).
      if (a === 'override') { setTimeout(() => seguir({ contratoSinFirma: { ...marca, via: 'admin' } }), 0); return 'override'; }
      if (a === 'pendiente') { setTimeout(() => seguir({ contratoSinFirma: { ...marca, via: esVendedor ? 'vendedor' : 'recepcion' } }), 0); return 'pendiente'; }
      if (a === 'ficha') { location.href = url; return 'ficha'; }
      return null;
    },
  });
}

// El contrato de esta orden está ANULADO o VENCIDO. No hay firma que perseguir:
// la pregunta es otra — ¿el cliente firmó un contrato nuevo? Entonces esta orden
// pasa a ese contrato. ¿No? Entonces la orden ya no va a ninguna parte.
function abrirModalContratoMuerto(orden, contrato, { esAdmin, clienteId, seguir = _seguirEntrega(orden) }) {
  const num = escapeHtml(contrato.contrato_id || orden.contrato?.contrato_id || '—');
  const anulado = contrato.estado === 'anulado';
  const motivo = String(contrato.anulado_motivo || contrato.vencido_motivo || '').trim();
  const url = `../clientes/centro.html?id=${encodeURIComponent(clienteId)}`;
  const nEquipos = (orden.equipos || []).filter(e => !e.eliminado).length;
  Modal.sheet({
    title: anulado ? 'El contrato de esta orden está ANULADO' : 'El contrato de esta orden está vencido',
    icon: 'file-x', size: 'md',
    html: `
      <p style="margin:0 0 8px;font-size:var(--fs-body-s);color:var(--fg-2,#374151);">
        Esta orden entrega ${nEquipos ? `<b>${nEquipos} equipo(s)</b> ` : ''}bajo el contrato
        <b>${num}</b>, que está <b>${anulado ? 'anulado' : 'vencido'}</b>.
        ${motivo ? `Motivo: <i>${escapeHtml(motivo)}</i>.` : ''}
        No falta una firma: falta un contrato.
      </p>
      <p style="margin:0 0 4px;font-size:var(--fs-body-s);color:var(--fg-2,#374151);">
        Casi siempre anular es <b>rehacer el papel</b>: si el cliente ya tiene un contrato
        nuevo, esta orden debe <b>pasar a ese contrato</b> —con «Resolver esta orden…» la
        pasas tú mismo (recepción o administración)— y la entrega sale sola. Si no hay
        contrato nuevo, esta orden no va a ninguna parte y hay que <b>anularla</b>.
      </p>`,
    buttons: [
      ...(esAdmin ? [{ action: 'override', label: 'Entregar igual (admin)' }] : []),
      { action: 'cerrar', label: 'Cerrar' },
      ...(clienteId ? [{ action: 'ficha', label: 'Ver los contratos del cliente' }] : []),
      { action: 'resolver', label: 'Resolver esta orden…', primary: true, icon: 'git-branch' },
    ],
    onAction: (a) => {
      if (a === 'override') { setTimeout(() => seguir(), 0); return 'override'; }
      if (a === 'ficha') { location.href = url; return 'ficha'; }
      if (a === 'resolver') { setTimeout(() => abrirResolverContratoAnulado(orden.ordenId), 0); return 'resolver'; }
      return null;
    },
  });
}

// ── Las DOS PUERTAS de una orden con el contrato anulado (2026-09-15) ──────
// Mismo patrón que la válvula de casos viejos: aquí no hay un botón de
// "cerrar", hay dos caminos y hay que elegir, porque el sistema no puede saber
// cuál es sin preguntar — y equivocarse cuesta en las dos direcciones.
//
//   A · "El papel se rehizo" → la orden PASA al contrato nuevo. El trabajo es
//       el mismo: los mismos radios, la misma programación. El estado no se
//       toca y la entrega sale por el camino normal.
//   B · "El contrato no va a proceder" → la orden se ANULA con motivo, y los
//       radios que nunca salieron vuelven a bodega (onOrdenWritePool).
//
// Quién: admin y recepción — los mismos que editan la cabecera de una orden.
async function abrirResolverContratoAnulado(ordenId) {
  const rol = APP.state.userRole || '';
  const ADMIN = (typeof ROLES !== 'undefined' ? ROLES.ADMIN : 'administrador');
  const RECEP = (typeof ROLES !== 'undefined' ? ROLES.RECEPCION : 'recepcion');
  if (![ADMIN, RECEP].includes(rol)) {
    Toast.show('Solo administración o recepción resuelve una orden con el contrato anulado', 'warn');
    return;
  }
  const orden = await OrdenesService.getOrder(ordenId);
  if (!orden) { Toast.show('No se encontró la orden', 'bad'); return; }
  const nEquipos = (orden.equipos || []).filter(e => !e.eliminado).length;
  const actual = orden.contrato?.contrato_id || orden.contrato_anulado_revisar?.contrato || '—';

  // Contratos VIVOS del cliente, el más nuevo primero: son los candidatos a
  // recibir la orden. El que ya tiene (el anulado) no está: no está vivo.
  let candidatos = [];
  try {
    const snap = await firebase.firestore().collection('contratos')
      .where('cliente_id', '==', orden.cliente_id || '').get();
    candidatos = snap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .filter(c => !c.deleted && ['activo', 'aprobado'].includes(c.estado))
      .sort((a, b) => (b.fecha_creacion?.seconds || 0) - (a.fecha_creacion?.seconds || 0));
  } catch (e) {
    console.warn('[resolver] no se pudieron leer los contratos del cliente:', e);
  }

  const opt = (c) => {
    const unid = (c.equipos || []).reduce((s, l) => s + Number(l.cantidad || 0), 0);
    return `<option value="${escapeHtml(c.id)}" data-num="${escapeHtml(c.contrato_id || c.id)}">`
      + `${escapeHtml(c.contrato_id || c.id)} — ${escapeHtml(c.estado)}${unid ? ` · ${unid} unid.` : ''}</option>`;
  };

  Modal.sheet({
    title: 'Resolver la orden: su contrato fue anulado', icon: 'git-branch', size: 'lg',
    html: `
      <p style="margin:0 0 12px;font-size:var(--fs-body-s);color:var(--fg-2,#374151);">
        La orden <b>${escapeHtml(ordenId)}</b> tiene <b>${nEquipos} equipo(s)</b> preparados bajo el
        contrato <b>${escapeHtml(actual)}</b>, que está anulado. Elige qué pasa con ella.
      </p>

      <label class="rca-op" style="display:flex;gap:10px;align-items:flex-start;padding:12px;border:1px solid var(--border-default,#d1d5db);border-radius:10px;cursor:pointer;margin-bottom:8px;">
        <input type="radio" name="rcaTipo" value="repuntar" checked style="margin-top:3px;">
        <span><b>El papel se rehizo — la orden pasa al contrato nuevo</b><br>
          <small style="color:var(--fg-3,#6b7280);">Cambio de serial, de modelo, de representante, de precio…
          Los radios son los mismos y el trabajo ya está hecho: solo cambia bajo qué contrato se entregan.</small></span>
      </label>
      <div id="rcaBloque" style="margin:0 0 12px 30px;">
        <label style="display:block;font-weight:600;font-size:var(--fs-body-s);margin-bottom:4px;">Contrato nuevo</label>
        ${candidatos.length
          ? `<select class="form-input" id="rcaContrato" style="width:100%;max-width:420px;">
               <option value="">Elige el contrato…</option>${candidatos.map(opt).join('')}</select>`
          : `<p style="font-size:var(--fs-body-s);color:var(--warn-deep,#92400E);margin:0;">Este cliente no tiene
               ningún contrato vivo. Hay que crearlo primero en la ficha del cliente, o anular la orden.</p>`}
      </div>

      <label class="rca-op" style="display:flex;gap:10px;align-items:flex-start;padding:12px;border:1px solid var(--border-default,#d1d5db);border-radius:10px;cursor:pointer;">
        <input type="radio" name="rcaTipo" value="anular" style="margin-top:3px;">
        <span><b>El contrato no va a proceder — se anula la orden</b><br>
          <small style="color:var(--fg-3,#6b7280);">La orden se cierra en ANULADA y queda en el historial
          con el motivo. Los ${nEquipos} radio(s) que nunca salieron <b>vuelven a bodega</b> y se pueden
          volver a asignar. No se borra nada.</small></span>
      </label>
      <div id="rcaBloqueAnular" style="margin:8px 0 0 30px;display:none;">
        <label style="display:block;font-weight:600;font-size:var(--fs-body-s);margin-bottom:4px;">Motivo</label>
        <textarea class="form-input" id="rcaMotivo" rows="2" style="width:100%;resize:vertical;"
          placeholder="Ej: el cliente desistió y no se firmó contrato nuevo"></textarea>
      </div>`,
    buttons: [
      { action: 'cerrar', label: 'Cancelar' },
      { action: 'aplicar', label: 'Aplicar', primary: true },
    ],
    onMount: (root) => {
      const sync = () => {
        const tipo = root.querySelector('input[name="rcaTipo"]:checked')?.value;
        root.querySelector('#rcaBloque').style.display = tipo === 'repuntar' ? '' : 'none';
        root.querySelector('#rcaBloqueAnular').style.display = tipo === 'anular' ? '' : 'none';
      };
      root.querySelectorAll('input[name="rcaTipo"]').forEach(r => r.addEventListener('change', sync));
      sync();
    },
    onAction: async (a, root) => {
      if (a !== 'aplicar') return null;
      const tipo = root.querySelector('input[name="rcaTipo"]:checked')?.value;
      try {
        if (tipo === 'repuntar') {
          const sel = root.querySelector('#rcaContrato');
          const docId = sel?.value || '';
          if (!docId) { Toast.show('Elige a qué contrato pasa la orden', 'warn'); return false; }
          const num = sel.selectedOptions[0]?.dataset.num || '';
          const r = await OrdenesService.repuntarContratoOrden(ordenId, { contratoDocId: docId, contratoId: num });
          Toast.show(`Orden ${ordenId}: de ${r.de} a ${r.a}. Ya se puede entregar.`, 'ok');
        } else {
          const motivo = root.querySelector('#rcaMotivo')?.value || '';
          const r = await OrdenesService.anularOrden(ordenId, { motivo });
          Toast.show(`Orden ${ordenId} ANULADA — ${r.equipos} radio(s) vuelven a bodega.`, 'ok');
        }
        // El snapshot vivo de la bandeja repinta la fila solo.
        return tipo;
      } catch (e) {
        console.error(e);
        Toast.show(e.message || 'No se pudo resolver la orden', 'bad');
        return false;
      }
    },
  });
}
window.abrirResolverContratoAnulado = abrirResolverContratoAnulado;

// ── Candado de firma del ANEXO de aumento (2026-09-03, segunda vuelta) ────
// La OS de un aumento sale apenas bodega asigna, con el anexo todavía en
// firma — programar y completar corre todo en paralelo; el único punto duro
// es la entrega. El contrato marco ya está activo (el candado de arriba pasa
// de largo), así que aquí se verifica la firma del ANEXO: cierre.firma de la
// gestión. Las rules exigen lo mismo en la transición a ENTREGADO (respaldo,
// admin exento). Devuelve null si se puede entregar; si no, la gestión leída.
// Sin señal clara (error de red, vínculo roto) NO bloquea: rules respaldan.
async function anexoSinFirmarParaEntrega(orden) {
  const ge = orden?.gestion;
  if (!(ge && ge.tipo === 'aumento' && ge.id)) return null;
  try {
    const ref = firebase.firestore().collection('gestiones').doc(ge.id);
    const firmado = (d) => !!d && d.cierre?.firma === true;
    let snap = await ref.get();
    if (snap.exists && firmado(snap.data())) return null;
    // Caché multi-pestaña puede pintar viejo: la firma pudo llegar hace un
    // momento desde el celular del cliente — revalidar contra el servidor.
    if (snap.metadata && snap.metadata.fromCache) {
      snap = await ref.get({ source: 'server' });
      if (snap.exists && firmado(snap.data())) return null;
    }
    if (!snap.exists) return null; // vínculo roto = problema de datos, no de firma
    return { id: ge.id, ...snap.data() };
  } catch (e) {
    console.warn('[entrega] no se pudo verificar la firma del anexo:', e);
    return null;
  }
}

function abrirModalFirmaAnexoPendiente(orden, gestion, opts = {}) {
  const seguir = _seguirEntrega(orden, opts);
  const rolActual = APP.state.userRole || '';
  const esAdmin = rolActual === (typeof ROLES !== 'undefined' ? ROLES.ADMIN : 'administrador');
  const clienteId = orden.cliente_id || gestion.cliente_id || '';
  const url = `../clientes/centro.html?id=${encodeURIComponent(clienteId)}&g=${encodeURIComponent(gestion.id || '')}`;
  // Entrega con la firma del ANEXO pendiente (2026-12-11, pedido de Brenda,
  // caso SHEBANDOWAN — orden 2026120304, aumento GA20261202-01): la puerta del
  // contrato (arriba) no cubría el anexo de un aumento, y al vendedor que
  // entrega en el cliente le quedaba otra vez la nota en papel. Mismo trato:
  // recepción y el vendedor entregan dejando la firma DIGITAL de quien recibe;
  // la orden lleva la marca (`entrega_anexo_sin_firma`, las rules la exigen),
  // onOrdenWriteGestion marca la gestión y el vendedor recibe un recordatorio
  // diario hasta que entre la firma (recordatorioOperativo, sección M). NO
  // firma el anexo: sus líneas entran al contrato cuando el cliente firme.
  const esRecepcion = rolActual === (typeof ROLES !== 'undefined' ? ROLES.RECEPCION : 'recepcion');
  const esVendedor = rolActual === (typeof ROLES !== 'undefined' ? ROLES.VENDEDOR : 'vendedor');
  const puedePendiente = esRecepcion || esVendedor;
  const marca = {
    gestion_id: gestion.id || '',
    contrato_id: gestion.aumento?.contrato_id || orden.contrato?.contrato_id || '',
  };
  // Saltar este candado no salta el siguiente: antes de abrir la entrega se
  // revisa la factura de la venta (puedeEntregar se cortó en esta hoja). Si
  // falta, su hoja sigue por aquí mismo sin perder la marca del anexo.
  const seguirConMarca = async (extra) => {
    const sinFactura = await contratoSinFacturaParaEntrega(orden);
    if (sinFactura) {
      abrirModalFacturaPendiente(orden, sinFactura, { ...opts, continuar: (e2) => seguir({ ...extra, ...(e2 || {}) }) });
      return;
    }
    seguir(extra);
  };
  Modal.sheet({
    title: 'Falta la firma del anexo', icon: 'pen-line', size: 'md',
    html: `
      <p style="margin:0 0 8px;font-size:var(--fs-body-s);color:var(--fg-2,#374151);">
        Esta orden entrega los equipos del aumento
        <b>${escapeHtml(gestion.id || '—')}</b> (contrato
        <b>${escapeHtml(gestion.aumento?.contrato_id || orden.contrato?.contrato_id || '—')}</b>),
        y el <b>anexo todavía no está firmado</b>. La programación corre en
        paralelo, pero los radios no se entregan sin la firma del cliente.
      </p>
      <p style="margin:0 0 4px;font-size:var(--fs-body-s);color:var(--fg-2,#374151);">
        Desde el expediente del cliente se le puede <b>reenviar el enlace de firma
        digital</b> (firma desde su celular, en minutos) o <b>subir el anexo firmado</b>
        si ya firmó en papel. Apenas quede firmado, esta entrega sale sin más trámite.
      </p>
      ${!puedePendiente ? '' : opts.tardia ? `<p style="margin:8px 0 4px;font-size:var(--fs-body-s);color:var(--fg-2,#374151);">
        <b>¿El cliente ya se llevó los radios?</b> Puedes registrar la entrega con la firma del anexo
        pendiente: indicas la fecha real y subes la <b>nota que firmó en papel</b>. El aumento queda marcado
        como «entregado con la firma del anexo pendiente» y al vendedor le llega un recordatorio diario
        hasta que el anexo firmado esté en la plataforma.</p>` : `<p style="margin:8px 0 4px;font-size:var(--fs-body-s);color:var(--fg-2,#374151);">
        <b>¿El cliente ya está recibiendo los radios?</b> Puedes entregar con la firma del anexo
        pendiente: quien recibe deja su <b>firma digital de recibido</b>, el aumento queda marcado
        como «entregado con la firma del anexo pendiente» y al vendedor le llega un recordatorio diario
        hasta que el anexo firmado esté en la plataforma.</p>`}`,
    buttons: [
      ...(esAdmin ? [{ action: 'override', label: 'Entregar sin firma (admin)' }] : []),
      ...(puedePendiente ? [{ action: 'pendiente', label: 'Entregar con la firma del anexo pendiente' }] : []),
      { action: 'cerrar', label: 'Cerrar' },
      ...(clienteId ? [{ action: 'ficha', label: 'Abrir el expediente y gestionar la firma', primary: true, icon: 'pen-line' }] : []),
    ],
    onAction: (a) => {
      // El override de admin también deja la marca (antes no dejaba rastro).
      if (a === 'override') { setTimeout(() => seguirConMarca({ anexoSinFirma: { ...marca, via: 'admin' } }), 0); return 'override'; }
      if (a === 'pendiente') { setTimeout(() => seguirConMarca({ anexoSinFirma: { ...marca, via: esVendedor ? 'vendedor' : 'recepcion' } }), 0); return 'pendiente'; }
      if (a === 'ficha') { location.href = url; return 'ficha'; }
      return null;
    },
  });
}

// ── Candado de factura de la venta (2026-09-03, decisión de Zuleika) ──────
// Un contrato "Propio" VENDE los radios: la factura QBO debe estar registrada
// (Contratos → Equipos → "Registrar factura de venta") ANTES de ponerlos en
// manos del cliente. Igual que la firma: la preparación nunca espera — el
// único punto duro es la entrega. Las rules exigen lo mismo en la transición
// a ENTREGADO (respaldo contra escrituras directas, admin exento). Devuelve
// null si se puede entregar; si no, el contrato leído. Sin señal clara (error
// de red, vínculo roto) NO bloquea aquí: las rules son el respaldo.
async function contratoSinFacturaParaEntrega(orden) {
  const c = orden?.contrato;
  if (!(c && c.aplica === true && c.contrato_doc_id)) return null;
  if (!(typeof esOrdenProgramacion === 'function' && esOrdenProgramacion(orden))) return null;
  try {
    const ref = firebase.firestore().collection('contratos').doc(c.contrato_doc_id);
    // El candado aplica SOLO a ventas (tipo "Propio") — mismo criterio que
    // onSerialWrite/contratos-equipos. Alquiler/demo/temporal no facturan
    // equipos y pasan de largo.
    // SERV (2026-10-07): solo si onSerialWrite marcó una venta desde bodega en
    // línea propio (factura_venta_requerida) — mismo criterio que las rules.
    const exento = (d) => !!d && !(d.tipo_contrato === 'Propio' || d.codigo_tipo === 'PROP'
      || d.factura_venta_requerida === true);
    const facturada = (d) => !!(d && d.factura_venta && (d.factura_venta.numero || '').trim());
    let snap = await ref.get();
    let d = snap.exists ? snap.data() : null;
    if (d && (exento(d) || facturada(d))) return null;
    // Caché multi-pestaña puede pintar viejo (patrón del Centro): antes de
    // bloquear, se revalida contra el servidor — Recepción pudo registrar la
    // factura hace un momento en otra máquina.
    if (snap.metadata && snap.metadata.fromCache) {
      snap = await ref.get({ source: 'server' });
      d = snap.exists ? snap.data() : null;
      if (d && (exento(d) || facturada(d))) return null;
    }
    if (!d) return null; // vínculo roto = problema de datos, no de factura
    return { id: c.contrato_doc_id, ...d };
  } catch (e) {
    console.warn('[entrega] no se pudo verificar la factura de la venta:', e);
    return null;
  }
}

function abrirModalFacturaPendiente(orden, contrato, opts = {}) {
  const seguir = _seguirEntrega(orden, opts);
  const rol = APP.state.userRole || '';
  const esAdmin = rol === (typeof ROLES !== 'undefined' ? ROLES.ADMIN : 'administrador');
  const puedeRegistrar = typeof canRole === 'function' && canRole(rol, 'registrar-factura-venta');
  const detalle = puedeRegistrar
    ? `El botón te lleva a <b>Contratos</b> y abre directo el registro: se escribe el
       número de la factura de QuickBooks una sola vez y queda en el contrato y en
       cada serial. Al volver, esta entrega sale sin más trámite.`
    : `Recepción o gerencia la registran en <b>Contratos → Equipos del contrato →
       "Registrar factura de venta"</b>. Apenas quede registrada, esta entrega sale.`;
  const url = `../contratos/index.html?factura_venta=${encodeURIComponent(contrato.id)}`;
  Modal.sheet({
    title: 'Falta la factura de la venta', icon: 'receipt', size: 'md',
    html: `
      <p style="margin:0 0 8px;font-size:var(--fs-body-s);color:var(--fg-2,#374151);">
        Esta orden entrega radios <b>vendidos</b> bajo el contrato
        <b>${escapeHtml(contrato.contrato_id || orden.contrato?.contrato_id || '—')}</b>,
        y la factura de la venta todavía <b>no está registrada</b> en la plataforma.
        Los radios no se entregan sin facturar primero.
      </p>
      <p style="margin:0 0 4px;font-size:var(--fs-body-s);color:var(--fg-2,#374151);">${detalle}</p>`,
    buttons: [
      ...(esAdmin ? [{ action: 'override', label: 'Entregar sin factura (admin)' }] : []),
      { action: 'cerrar', label: 'Cerrar' },
      ...(puedeRegistrar ? [{ action: 'registrar', label: 'Registrar la factura', primary: true, icon: 'receipt' }] : []),
    ],
    onAction: (a) => {
      if (a === 'override') { setTimeout(() => seguir(), 0); return 'override'; }
      if (a === 'registrar') { location.href = url; return 'registrar'; }
      return null;
    },
  });
}

// Los cuatro candados que se corren ANTES de dejar salir un radio, en un
// solo lugar: los comparten la entrega completa (entregarOrden) y la entrega
// parcial por tandas (entregarParcialOrden). Vivían sueltos dentro de
// entregarOrden, y al aparecer el segundo camino era cuestión de tiempo que
// uno de los dos se quedara sin alguno.
//
// Devuelve true si se puede entregar. Si NO, ya dejó al operador frente a lo
// que le falta (el checklist de QC, o la hoja que explica qué firma/factura
// falta y cómo resolverla) — el llamador solo tiene que salirse.
async function puedeEntregar(orden, ordenId, opts = {}) {
  // Candado de QC: con control de calidad pendiente no se abre la entrega
  // (las rules además rechazan la transición). Al rol que puede ejecutar el
  // QC se le abre directamente el checklist.
  if (typeof OrdenesQC !== 'undefined' && OrdenesQC.qcPendiente(orden)) {
    const msg = OrdenesQC.qcCaducado(orden)
      ? 'El QC aprobado caducó: cambiaron los equipos de la orden. Hay que repetirlo.'
      : 'Esta orden requiere control de calidad antes de entregarse';
    if (OrdenesQC.puedeHacerQc(APP.state.userRole || '')) {
      Toast.show(msg, 'bad');
      OrdenesQC.abrir(ordenId);
    } else {
      Toast.show('⛔ ' + msg + ' (jefe de taller)', 'bad');
    }
    return false;
  }
  // Candado de firma del contrato (ver contratoSinFirmarParaEntrega arriba).
  const sinFirmar = await contratoSinFirmarParaEntrega(orden);
  if (sinFirmar) { abrirModalFirmaPendiente(orden, sinFirmar, opts); return false; }
  // Candado de firma del ANEXO (aumentos con la firma en paralelo — arriba).
  const anexoSinFirmar = await anexoSinFirmarParaEntrega(orden);
  if (anexoSinFirmar) { abrirModalFirmaAnexoPendiente(orden, anexoSinFirmar, opts); return false; }
  // Candado de factura de la venta (solo contratos "Propio" — ver arriba).
  const sinFactura = await contratoSinFacturaParaEntrega(orden);
  if (sinFactura) { abrirModalFacturaPendiente(orden, sinFactura, opts); return false; }
  return true;
}

// Los candados de la entrega, para quien entrega por otra puerta (entrega
// tardía, ordenes-entrega-tardia.js): una entrega tardía sigue siendo entrega.
window.puedeEntregarOrden = puedeEntregar;

window.entregarOrden = async function (ordenId, opts = {}) {
  const orden = (APP.state.orders || []).find(o => o.ordenId === ordenId) || {};
  if (!(await puedeEntregar(orden, ordenId))) return;
  abrirModalEntrega(ordenId, opts);
};

// Entrega PARCIAL — el cliente se lleva solo una tanda y la orden sigue
// abierta. Mismos candados que la entrega completa: lo único que cambia es
// que en vez del modal que CIERRA la orden se abre la hoja que registra la
// tanda (domain/entregaTandas.js + ordenes-entrega-parcial.js, diferido).
window.entregarParcialOrden = async function (ordenId) {
  const orden = (APP.state.orders || []).find(o => o.ordenId === ordenId) || {};
  if (!EntregaTandas.puedeEntregarParcial(orden)) {
    Toast.show('No hay suficientes equipos pendientes para una entrega parcial.', 'warn');
    return;
  }
  if (!(await puedeEntregar(orden, ordenId))) return;
  await CargaDiferida.entregaParcial();
  window.abrirEntregaParcial(ordenId);
};

// Cierre de una orden de ENTRADA (inspección de equipos devueltos): la
// revisión terminó y las unidades quedan bajo control de inventario — el
// destino final (bodega o baja) se decide por serial en Equipos por serial.
// Aquí NO hay entrega al cliente. Si la inspección encontró daños o
// faltantes cobrables, la cotización se emite antes de cerrar (aviso suave,
// no candado: cerrar sin cotizar es válido cuando no hay nada que cobrar).
window.cerrarEntrada = function (ordenId) {
  const orden = (APP.state.orders || []).find(o => o.ordenId === ordenId) || {};
  const cotizada = !!orden.cotizacion_emitida;
  const nEquipos = (orden.equipos || []).filter(e => !e.eliminado).length;

  // Equipos marcados como DESCARTADOS durante la revisión (modal de
  // intervención). El cierre es quien los escribe en el registro central
  // `equipos_descartados` — mismo momento que en QC lo hace la firma.
  const descartados = (orden.equipos || []).filter(e => !e.eliminado && e.descartado_revision);
  const avisoDescartes = descartados.length
    ? `<div style="border:1px solid #FECACA;background:#FEF2F2;color:#991B1B;border-radius:8px;padding:8px 12px;font-size:var(--fs-body-s);margin:10px 0;">
         ⛔ <b>${descartados.length} equipo(s) descartado(s) en la revisión</b> — al cerrar quedan en el registro de
         equipos descartados (alerta al teclear el serial en bodega o taller):
         <ul style="margin:6px 0 0;padding-left:18px;">
           ${descartados.map(e => `<li><span style="font-family:var(--font-mono,monospace);">${escapeHtml(String(e.numero_de_serie || e.serial || e.SERIAL || '-'))}</span>${e.descarte_motivo ? ' — ' + escapeHtml(String(e.descarte_motivo)) : ''}</li>`).join('')}
         </ul>
       </div>`
    : '';

  // Equipos marcados con CONDICIÓN PARTICULAR en la revisión (funcionan, pero
  // con una limitación). Mismo momento de registro que los descartados: el
  // cierre los escribe en `equipos_condiciones`. Un descartado no lleva
  // condición — ya no circula.
  const conCondicion = (orden.equipos || []).filter(e => !e.eliminado && !e.descartado_revision
    && e.condicion_especial && String(e.condicion_texto || '').trim());
  const avisoCondiciones = conCondicion.length
    ? `<div style="border:1px solid #FCD34D;background:#FFFBEB;color:#92400E;border-radius:8px;padding:8px 12px;font-size:var(--fs-body-s);margin:10px 0;">
         ⚠ <b>${conCondicion.length} equipo(s) con condición particular</b> — al cerrar quedan en el registro por serial
         (aviso al teclear el serial en bodega, taller o un contrato):
         <ul style="margin:6px 0 0;padding-left:18px;">
           ${conCondicion.map(e => `<li><span style="font-family:var(--font-mono,monospace);">${escapeHtml(String(e.numero_de_serie || e.serial || e.SERIAL || '-'))}</span> — ${escapeHtml(String(e.condicion_texto))}</li>`).join('')}
         </ul>
       </div>`
    : '';

  const avisoCot = cotizada
    ? `<div style="border:1px solid #a7f3d0;background:#ecfdf5;color:#065f46;border-radius:8px;padding:8px 12px;font-size:var(--fs-body-s);margin:10px 0;">✓ Cotización emitida para esta orden.</div>`
    : `<div style="border:1px solid #fde68a;background:#fffbeb;color:#92400e;border-radius:8px;padding:8px 12px;font-size:var(--fs-body-s);margin:10px 0;">Si la revisión encontró <b>daños o faltantes cobrables</b>, emite la cotización antes de cerrar (menú ⋯ → Cotizar). Si no hay nada que cobrar, cierra sin más.</div>`;

  let overlay = null, sheetApi = null;
  Modal.sheet({
    title: `Cerrar entrada — Orden ${ordenId}`, icon: 'package-check', size: 'md',
    html: `
        <p style="margin:0 0 4px;font-size:var(--fs-body-s);color:var(--fg-2,#374151);">
          La revisión de ${nEquipos || 'los'} equipo(s) terminó. Las unidades quedan bajo control de
          <b>inventario</b> — el destino final (bodega o baja) se decide por serial en
          <b>Inventario · Equipos por serial</b>. Esta orden <b>no se entrega al cliente</b>.
        </p>
        ${avisoDescartes}
        ${avisoCondiciones}
        ${avisoCot}
        <div class="form-field">
          <label class="form-label" for="cierreEntradaObs">Observaciones del cierre (opcional)</label>
          <textarea class="form-input form-textarea" id="cierreEntradaObs" rows="2"
            placeholder="Ej.: 2 unidades OK, 1 con antena quebrada — cotizado"></textarea>
        </div>`,
    footerHtml: `
        <button class="btn btn-secondary" data-close="1">Cancelar</button>
        <button class="btn btn-primary" id="cierreEntradaBtn"><i data-lucide="check"></i> Cerrar entrada</button>`,
    onMount: (root, api) => {
      overlay = root; sheetApi = api;
      root.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) api.close(null); });
    },
  });

  const cleanup = () => sheetApi.close(null);

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay || e.target.closest('[data-close]')) cleanup();
  });

  const btn = overlay.querySelector('#cierreEntradaBtn');
  btn.onclick = async () => {
    const observaciones = (overlay.querySelector('#cierreEntradaObs')?.value || '').trim();
    btn.disabled = true;
    btn.textContent = 'Guardando…';
    try {
      await OrdenesService.closeEntrada(ordenId, { observaciones });

      // Registro central de los descartados de la revisión — DESPUÉS del
      // cierre (el cierre no se bloquea por un fallo del registro) y con el
      // mismo fail-soft del QC: si algo falla, se pide registrarlo a mano.
      const fallos = [];
      if (descartados.length && typeof EquiposDescartadosService !== 'undefined') {
        for (const e of descartados) {
          const serial = String(e.numero_de_serie || e.serial || e.SERIAL || '');
          try {
            await EquiposDescartadosService.registrar({
              serial,
              modelo: String(e.modelo || e.MODEL || e.modelo_nombre || ''),
              modelo_id: String(e.modelo_id || ''),
              orden_id: ordenId,
              equipo_id: String(e.id || ''),
              cliente: typeof nombreClienteDe === 'function' ? nombreClienteDe(orden) : '',
              motivo: String(e.descarte_motivo || 'Descartado en revisión de entrada')
            });
          } catch (err2) {
            fallos.push(serial || '(sin serial)');
            console.error('[cerrarEntrada] no se registró el descarte de', serial, err2);
          }
        }
      }

      // Condiciones particulares — mismo fail-soft. Un fallo aquí no deshace
      // el cierre; se pide registrarla a mano desde la ficha del equipo.
      const fallosCond = [];
      if (conCondicion.length && typeof EquiposCondicionesService !== 'undefined') {
        for (const e of conCondicion) {
          const serial = String(e.numero_de_serie || e.serial || e.SERIAL || '');
          try {
            await EquiposCondicionesService.registrar({
              serial,
              condicion: String(e.condicion_texto || ''),
              modelo: String(e.modelo || e.MODEL || e.modelo_nombre || ''),
              modelo_id: String(e.modelo_id || ''),
              orden_id: ordenId,
              equipo_id: String(e.id || ''),
              cliente: typeof nombreClienteDe === 'function' ? nombreClienteDe(orden) : '',
              origen: 'entrada'
            });
            if (window.SerialField) SerialField.invalidar(serial);
          } catch (err2) {
            fallosCond.push(serial || '(sin serial)');
            console.error('[cerrarEntrada] no se registró la condición de', serial, err2);
          }
        }
      }

      cleanup();
      if (fallos.length) {
        Toast.show(`Entrada cerrada, pero NO se registró el descarte de ${fallos.join(', ')}. Regístralo en Almacén · Descartados → Registrar descarte.`, 'bad');
      } else if (fallosCond.length) {
        Toast.show(`Entrada cerrada, pero NO se registró la condición de ${fallosCond.join(', ')}. Regístrala a mano desde la ficha del equipo.`, 'bad');
      } else if (descartados.length || conCondicion.length) {
        const partes = [];
        if (descartados.length) partes.push(`${descartados.length} descartado(s)`);
        if (conCondicion.length) partes.push(`${conCondicion.length} con condición`);
        Toast.show(`✅ Entrada cerrada — ${partes.join(' y ')} quedaron en el registro`, 'ok');
      } else {
        Toast.show('✅ Entrada cerrada — unidades bajo control de inventario', 'ok');
      }
      // El snapshot en vivo de ordenes-data.js re-renderiza solo.
    } catch (err) {
      console.error('[cerrarEntrada]', err);
      Toast.show('❌ Error al cerrar la entrada: ' + err.message, 'bad');
      btn.disabled = false;
      btn.innerHTML = '<i data-lucide="check"></i> Cerrar entrada';
      APP.utils.lucideRefresh(btn);
    }
  };
};

window.eliminarOrden = async function (ordenId) {
  // Guardrails (auditoría órdenes P2): una orden entregada/cerrada es
  // historial del cliente (firma, QC, acuses) — no se elimina. El menú ⋯ ya
  // no ofrece la opción en terminales; esto cubre atajos y estado viejo en
  // pantalla. Las rules exigen lo mismo del lado del servidor.
  const o = APP.state.orders.find(x => x.ordenId === ordenId) || {};
  const estado = (o.estado_reparacion || "POR ASIGNAR").toUpperCase();
  if (estado.includes("ENTREGAD") || estado.startsWith("CERRADA")) {
    Toast.show("Una orden entregada o cerrada no se elimina — es historial del cliente.", "warn");
    return;
  }

  // El motivo es la fricción que reemplaza al confirm: queda en la orden y
  // en su bitácora (os_logs), y las rules piden mínimo 10 caracteres.
  const motivo = await Modal.prompt({
    title: `Eliminar orden ${ordenId}`,
    message: "La orden se oculta de la bandeja (borrado lógico). Indica el motivo — queda registrado en la orden:",
    placeholder: "Ej.: duplicada — se creó dos veces por error",
    multiline: true,
    confirmLabel: "Eliminar orden",
  });
  if (motivo === null) return; // canceló
  if (motivo.length < 10) {
    Toast.show("Describe el motivo (mínimo 10 caracteres).", "warn");
    return;
  }

  try {
    await OrdenesService.deleteOrder(ordenId, { motivo });

    Toast.show("✅ Orden eliminada", "ok");
    // Live snapshot picks up the eliminado:true write — no manual reload.
  } catch (error) {
    console.error("Error eliminando orden:", error);
    Toast.show("❌ Error al eliminar orden", "bad");
  }
};

// Una sola captura de equipos (auditoría UX 2026-09-28, 4.2 #16):
// agregar-equipo.html quedó como redirección a nuevo-batch, así que las dos
// entradas llevan al mismo sitio. `agregarEquipo` se conserva como alias.
window.nuevoBatch = function (ordenId) {
  window.location.href = `nuevo-batch.html?orden_id=${encodeURIComponent(ordenId)}`;
};

window.agregarEquipo = function (ordenId) {
  window.nuevoBatch(ordenId);
};

// Leyenda de QC para las notas de entrega: solo cuando el control de
// calidad quedó aprobado (ordenes-qc.js). La nota impresa la muestra
// junto al pie — vende el proceso ante el cliente.
function qcParaNota(orden) {
  const qc = orden?.qc;
  if (!qc || qc.resultado !== 'aprobado') return null;
  return {
    por: qc.por_email || '',
    fecha: qc.fecha?.toDate ? formatFecha(qc.fecha) : ''
  };
}

// (window.generarNotaEntrega + nota-entrega.html retirados en la auditoría P2:
// ninguna acción de la UI los alcanzaba — la nota vigente es la de
// intervenciones, abajo, vía el action 'nota-entrega-doc'.)

window.generarNotaEntregaIntervenciones = async function (ordenId) {
  const orden = APP.state.orders.find(o => o.ordenId === ordenId);
  if (!orden) {
    Toast.show("Orden no encontrada", 'bad');
    return;
  }

  // Abrir la ventana dentro del gesto del usuario (evita bloqueo de pop-ups);
  // la apuntamos al documento una vez resueltos los datos asíncronos.
  const win = window.open("about:blank", "_blank");

  const equipos = prepararEquiposParaNota(orden, true);

  // Adjunta las piezas/accesorios cambiados o reparados por el técnico (consumos
  // cobrables y de garantía) a cada equipo, para que la nota que firma el cliente
  // muestre nº de serie, modelo, piezas cambiadas y la intervención completa.
  try {
    const cons = await OrdenesService.getConsumos(ordenId);
    const porEquipo = {};
    (cons || []).forEach(c => {
      if ((c.tipo || 'cobro') === 'interno') return; // las internas no van en la nota del cliente
      const k = c.equipoId || 'X';
      (porEquipo[k] = porEquipo[k] || []).push({
        nombre: c.pieza_nombre || 'Pieza',
        sku: c.sku || '',
        qty: Number(c.qty || 0),
        tipo: c.tipo || 'cobro',
      });
    });
    equipos.forEach(eq => { eq.piezas = porEquipo[eq.id] || porEquipo[eq.serial] || []; });
  } catch (e) {
    console.warn('No se pudieron cargar las piezas del técnico para la nota:', e);
  }

  const data = {
    numeroOrden: orden.ordenId || "",
    cliente: nombreClienteDe(orden),
    observaciones: orden.observaciones || "",
    equipos,
    resumen: computeResumenTotales(equipos),
    qc: qcParaNota(orden)
  };

  localStorage.setItem("notaEntregaData", JSON.stringify(data));
  if (win) { win.location = BASE + "nota-entrega-intervenciones.html?imprimir=1"; }
  else { window.open(BASE + "nota-entrega-intervenciones.html?imprimir=1", "_blank"); }

  // Sello de la impresión (2026-11-11). La nota es el papel que el cliente
  // firma al llevarse los radios y no dejaba rastro: la orden seguía en
  // COMPLETADO sin que nadie supiera que ya salió (109 notas impresas contra
  // 60 entregas marcadas en 30 días). Con el sello, la fila y la señal
  // "Listas para entregar" dicen "nota impresa" y piden registrar la entrega.
  // Fallo no-fatal: la impresión no espera.
  if (orden.estado_reparacion === 'COMPLETADO (EN OFICINA)') {
    OrdenesService.updateOrder(ordenId, {
      nota_entrega_impresa: { at: firebase.firestore.FieldValue.serverTimestamp(), por_email: firebase.auth().currentUser?.email || '' },
    }).catch(e => console.warn('[notaEntrega] sello de impresión', e));
  }
};

function prepararEquiposParaNota(orden, incluirIntervencion = false) {
  const equipos = Array.isArray(orden?.equipos) ? orden.equipos : [];
  const unicos = [];
  const seen = new Set();

  equipos.forEach((e) => {
    if (!e || e.eliminado === true) return;
    // La nota la firma el cliente: el descartado que se queda en Cecomunica
    // no va (petición Solangel 2026-10-08).
    if (window.DescarteEntrega && DescarteEntrega.seQueda(orden, e)) return;

    const serial = String(e.numero_de_serie || "").trim();
    const modelo = String(e.modelo || "").trim();
    const nombre = String(e.nombre || "-").trim() || "-";
    const id = String(e.id || "").trim();

    const key = id ? `id:${id}` : `sm:${serial.toLowerCase()}|${modelo.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);

    const item = {
      id: id || serial,
      serial, modelo, nombre,
      bateria:  !!e.bateria,
      clip:     !!e.clip,
      cargador: !!e.cargador,
      fuente:   !!e.fuente,
      antena:   !!e.antena,
      cubrepolvo: !!e.cubrepolvo,
    };
    if (incluirIntervencion) {
      item.intervencion = String(e.trabajo_tecnico || "").trim();
    }
    if (window.DescarteEntrega && DescarteEntrega.sinReparar(orden, e)) item.sin_reparar = true;
    unicos.push(item);
  });

  return unicos;
}

// Shared helper: count radios + accessory totals from a list of
// equipos (either raw from Firestore or already-prepared via
// prepararEquiposParaNota). Returns { radios, bateria, clip,
// cargador, fuente, antena }. Used by print templates and the
// entrega modal to render a one-line totals summary.
function computeResumenTotales(equiposLike) {
  const list = (Array.isArray(equiposLike) ? equiposLike : [])
    .filter(e => e && e.eliminado !== true);
  const r = { radios: list.length, bateria: 0, clip: 0, cargador: 0, fuente: 0, antena: 0, cubrepolvo: 0 };
  list.forEach(e => {
    if (e.bateria)  r.bateria++;
    if (e.clip)     r.clip++;
    if (e.cargador) r.cargador++;
    if (e.fuente)   r.fuente++;
    if (e.antena)   r.antena++;
    if (e.cubrepolvo) r.cubrepolvo++;
  });
  return r;
}
window.computeResumenTotales = computeResumenTotales;

window.copiarSeriales = function (ordenId) {
  const filas = document.querySelectorAll(`.celda-editable[data-campo="numero_de_serie"][data-id^="${ordenId}_"] .valor`);
  const seriales = [...filas].map(f => f.textContent.trim()).filter(Boolean).join('\n');

  if (!seriales) {
    Toast.show("No hay seriales para copiar", 'warn');
    return;
  }

  navigator.clipboard.writeText(seriales)
    .then(() => Toast.show('✅ Seriales copiados al portapapeles', 'ok'))
    .catch(err => Toast.show(`Error al copiar: ${err}`, 'bad'));
};


// ===== MODAL ENTREGA DE EQUIPOS =====
(function () {
  let _ordenId = null;
  let _ctx = null;
  let _dibujando = false;
  let _canvasInited = false;
  // Cached cliente doc for the open modal — populated in abrirModalEntrega
  // so confirmarEntrega can detect email edits without an extra round-trip.
  let _clienteDoc = null;
  // 'entrega' (default) o 'recepcion'. _applyModo lo sincroniza con la UI;
  // confirmarEntrega lo lee para despachar a la rama correcta del flujo.
  let _modo = 'entrega';

  // ── Canvas helpers ──────────────────────────────────────────────
  function _initCanvas() {
    const canvas = document.getElementById('entregaFirmaCanvas');
    if (!canvas) return;
    _ctx = canvas.getContext('2d');
    _ctx.strokeStyle = '#000';
    _ctx.lineWidth = 2;
    _ctx.lineJoin = 'round';
    _ctx.lineCap = 'round';
    _resizeCanvas(canvas);

    const getPos = e => {
      const r = canvas.getBoundingClientRect();
      if (e.touches) return { x: e.touches[0].clientX - r.left, y: e.touches[0].clientY - r.top };
      return { x: e.offsetX, y: e.offsetY };
    };
    const start = e => { _dibujando = true; _ctx.beginPath(); const p = getPos(e); _ctx.moveTo(p.x, p.y); e.preventDefault(); };
    const move  = e => { if (!_dibujando) return; const p = getPos(e); _ctx.lineTo(p.x, p.y); _ctx.stroke(); e.preventDefault(); };
    const end   = e => { _dibujando = false; e.preventDefault(); };

    canvas.addEventListener('mousedown', start);
    canvas.addEventListener('mousemove', move);
    canvas.addEventListener('mouseup', end);
    canvas.addEventListener('mouseleave', end);
    canvas.addEventListener('touchstart', start, { passive: false });
    canvas.addEventListener('touchmove',  move,  { passive: false });
    canvas.addEventListener('touchend',   end,   { passive: false });
    _canvasInited = true;
  }

  function _resizeCanvas(canvas) {
    canvas = canvas || document.getElementById('entregaFirmaCanvas');
    if (!canvas) return;
    // Match backing store to devicePixelRatio so the captured signature is
    // sharp on retina/HiDPI displays. CSS size stays at 100% × 200px from
    // the inline style; we scale the drawing buffer up and apply a transform
    // so drawing coords remain in CSS pixels.
    const dpr  = Math.max(1, window.devicePixelRatio || 1);
    const cssW = canvas.clientWidth || canvas.offsetWidth || 300;
    const cssH = 200;
    canvas.width  = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    if (_ctx) {
      // setTransform (not scale) so re-running _resizeCanvas is idempotent.
      _ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      _ctx.fillStyle = '#fff';
      _ctx.fillRect(0, 0, cssW, cssH);
      _ctx.strokeStyle = '#000';
      _ctx.lineWidth = 2;
      _ctx.lineJoin = 'round';
      _ctx.lineCap = 'round';
    }
  }

  function _clearCanvas() {
    const canvas = document.getElementById('entregaFirmaCanvas');
    if (!canvas || !_ctx) return;
    _ctx.save();
    _ctx.setTransform(1, 0, 0, 1, 0, 0);
    _ctx.clearRect(0, 0, canvas.width, canvas.height);
    _ctx.fillStyle = '#fff';
    _ctx.fillRect(0, 0, canvas.width, canvas.height);
    _ctx.restore();
  }

  function _isCanvasEmpty() {
    const canvas = document.getElementById('entregaFirmaCanvas');
    if (!canvas) return true;
    return !canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some(v => v !== 255);
  }

  // ── Reset form ──────────────────────────────────────────────────
  function _reset() {
    const g = id => document.getElementById(id);

    const noRecibidoCb = g('entregaNoRecibido');
    if (noRecibidoCb) noRecibidoCb.checked = false;
    const motivo = g('entregaNoRecibidoMotivo');
    if (motivo) motivo.value = '';
    const persona = g('entregaPersonaInterna');
    if (persona) persona.value = '';

    const receptorNombre = g('entregaReceptorNombre');
    if (receptorNombre) receptorNombre.value = '';

    const sinIdCb = g('entregaSinId');
    if (sinIdCb) sinIdCb.checked = false;
    const cedulaInp = g('entregaReceptorCedula');
    if (cedulaInp) cedulaInp.value = '';
    const idVerif = g('entregaIdVerificada');
    if (idVerif) idVerif.checked = false;
    const fotoId = g('entregaFotoId');
    if (fotoId) fotoId.value = '';
    const preview = g('entregaPreviewId');
    if (preview) preview.innerHTML = '';
    const sinIdMotivo = g('entregaSinIdMotivo');
    if (sinIdMotivo) sinIdMotivo.value = '';

    const notas = g('entregaNotas');
    if (notas) notas.value = '';

    const clienteEmail = g('entregaClienteEmail');
    if (clienteEmail) clienteEmail.value = '';
    const clienteEmailHint = g('entregaClienteEmailHint');
    if (clienteEmailHint) {
      clienteEmailHint.textContent = 'Cargando email registrado…';
      clienteEmailHint.style.color = '';
    }
    _clienteDoc = null;

    // Reset visibility. Use classList — the global `.hidden` class
    // is `display:none !important`, so any prior inline style is moot
    // and must not be carried over either.
    const nb = g('entregaNoRecibidoBloque');
    if (nb) { nb.classList.add('hidden'); nb.style.display = ''; }
    const normalBloque = g('entregaNormalBloque');
    if (normalBloque) { normalBloque.classList.remove('hidden'); normalBloque.style.display = ''; }
    const conId = g('entregaConIdBloque');
    if (conId) { conId.classList.remove('hidden'); conId.style.display = ''; }
    const sinId = g('entregaSinIdBloque');
    if (sinId) { sinId.classList.add('hidden'); sinId.style.display = ''; }

    _clearCanvas();
    // Solicitud de tablet de un uso anterior del modal: se cancela — este
    // modal es transiente y compartido entre órdenes.
    _tabletReset(true);
  }

  // ── Resumen de la orden (equipos + totales) + leyenda ENTRADA ───
  function _escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }

  function _renderResumenEntrega(orden) {
    const ul  = document.getElementById('entregaResumenEquipos');
    const tot = document.getElementById('entregaResumenTotales');
    if (!ul || !tot) return;

    const vivos = (Array.isArray(orden?.equipos) ? orden.equipos : [])
      .filter(e => e && !e.eliminado);
    // Lo que el cliente se lleva. Los descartados que se quedan en Cecomunica
    // no entran en lo que firma (petición Solangel 2026-10-08); se avisan
    // aparte para que recepción sepa que no faltan.
    const { salen: equipos, seQuedan } = window.DescarteEntrega
      ? DescarteEntrega.separar(orden, vivos) : { salen: vivos, seQuedan: [] };
    const sinReparar = (e) => !!window.DescarteEntrega && DescarteEntrega.sinReparar(orden, e);

    const accs = [
      { key: 'bateria',  short: 'Bat',  plural: 'baterías'   },
      { key: 'clip',     short: 'Clip', plural: 'clips'      },
      { key: 'cargador', short: 'Carg', plural: 'cargadores' },
      { key: 'fuente',   short: 'Fnt',  plural: 'fuentes'    },
      { key: 'antena',   short: 'Ant',  plural: 'antenas'    },
      { key: 'cubrepolvo', short: 'CPolvo', plural: 'cubre polvos' },
    ];
    const totales = { bateria: 0, clip: 0, cargador: 0, fuente: 0, antena: 0, cubrepolvo: 0 };

    ul.innerHTML = equipos.length
      ? equipos.map((e, i) => {
          accs.forEach(a => { if (e[a.key]) totales[a.key]++; });
          const presentes = accs.filter(a => !!e[a.key]).map(a => a.short);
          const serial = _escapeHtml(e.numero_de_serie || '—');
          const modelo = e.modelo ? ` <span class="re-mod">${_escapeHtml(e.modelo)}</span>` : '';
          const accStr = presentes.length
            ? `<span class="re-acc">${presentes.join(' · ')}</span>`
            : `<span class="re-acc re-acc--none">sin acc.</span>`;
          const marca = sinReparar(e)
            ? ' <span class="re-acc" style="color:#991B1B;font-weight:600;">· se devuelve sin reparar</span>' : '';
          return `<li><span class="re-num">${i + 1}.</span> <span class="re-serial">${serial}</span>${modelo} ${accStr}${marca}</li>`;
        }).join('')
      : `<li class="re-empty">Sin equipos</li>`;

    const partes = [`<b>${equipos.length}</b> radio${equipos.length !== 1 ? 's' : ''}`];
    accs.forEach(a => { if (totales[a.key] > 0) partes.push(`<b>${totales[a.key]}</b> ${a.plural}`); });
    tot.innerHTML = partes.join(' · ') + (seQuedan.length
      ? `<div style="margin-top:6px;font-size:var(--fs-dense);color:#991B1B;">No se entrega${seQuedan.length !== 1 ? 'n' : ''} — descartado${seQuedan.length !== 1 ? 's' : ''} en control de calidad, se queda${seQuedan.length !== 1 ? 'n' : ''} en Cecomunica:
           <b>${seQuedan.map(e => _escapeHtml(e.numero_de_serie || e.serial || '—')).join(', ')}</b></div>`
      : '');
  }

  // Minimal RFC-style check — backend re-validates on send. Enough to
  // catch typos like missing "@" or domain before queueing the email.
  function _isValidEmail(s) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s || '').trim());
  }

  // Load the cliente doc and prefill the email input so the user can
  // review/edit before confirming delivery. Stored in _clienteDoc so
  // confirmarEntrega can diff against the original value.
  function _prefillClienteEmail(orden) {
    const input = document.getElementById('entregaClienteEmail');
    const hint  = document.getElementById('entregaClienteEmailHint');
    if (!input) return;

    if (!orden?.cliente_id) {
      _clienteDoc = null;
      if (hint) hint.textContent = 'No hay cliente vinculado a la orden. Ingrese el email manualmente si desea enviar la nota.';
      return;
    }

    ClientesService.getCliente(orden.cliente_id)
      .then(doc => {
        _clienteDoc = doc;
        if (doc?.email) {
          input.value = doc.email;
          if (hint) hint.textContent = 'Email registrado del cliente. Edítelo si necesita corregirlo antes de enviar.';
        } else if (hint) {
          hint.textContent = 'El cliente no tiene email registrado. Ingréselo para enviar la nota de entrega.';
        }
      })
      .catch(err => {
        console.warn('[abrirModalEntrega] cliente fetch failed', err);
        if (hint) {
          hint.textContent = 'No se pudo cargar el email del cliente. Ingréselo manualmente.';
          hint.style.color = 'var(--warn, #b45309)';
        }
      });
  }

  function _toggleLegendaEntrada(orden) {
    const el = document.getElementById('entregaLegendaEntrada');
    if (!el) return;
    const tipo = String(orden?.tipo_de_servicio || '').toUpperCase();
    // Cache tipo on the element so the no-recibido toggle can decide
    // whether to re-show the legend when the user unchecks it.
    el.dataset.tipo = tipo;
    el.classList.toggle('hidden', !tipo.includes('ENTRADA'));
  }

  // Reconfigura el modal compartido entre los flujos de entrega y
  // recepción. En 'recepcion' oculta los bloques que no aplican (ID,
  // sin-ID, no-recibido, leyenda ENTRADA) y cambia título/labels/botón.
  // Mantiene firma + nombre + email cliente, que son los únicos campos
  // requeridos para el acuse de recibo en mostrador.
  function _applyModo(modo) {
    _modo = (modo === 'recepcion') ? 'recepcion' : 'entrega';
    const root = document.getElementById('modalEntrega');
    if (root) root.dataset.modo = _modo;
    const esRecepcion = _modo === 'recepcion';

    const titulo = document.getElementById('entregaModalTituloPrefijo');
    if (titulo) titulo.textContent = esRecepcion ? 'Recepción en mostrador' : 'Entrega';

    // Lucide reemplaza el <i> con <svg> en el primer render, así que
    // un simple setAttribute no actualiza el icono. Re-creamos el <i>
    // y dejamos que lucideRefresh lo vuelva a renderizar.
    const icon = document.getElementById('entregaModalIcon');
    if (icon) {
      const fresh = document.createElement('i');
      fresh.id = 'entregaModalIcon';
      fresh.setAttribute('data-lucide', esRecepcion ? 'package-plus' : 'package-check');
      icon.replaceWith(fresh);
    }

    const receptorLabel = document.getElementById('entregaReceptorLabel');
    if (receptorLabel) receptorLabel.textContent = esRecepcion ? 'Nombre de quien entrega' : 'Nombre de quien recibe';

    const firmaLabel = document.getElementById('entregaFirmaLabel');
    if (firmaLabel) firmaLabel.textContent = esRecepcion ? 'Firma del que entrega' : 'Firma del receptor';

    const btnLabel = document.getElementById('btnConfirmarEntregaLabel');
    if (btnLabel) btnLabel.textContent = esRecepcion ? 'Confirmar Recepción' : 'Confirmar Entrega';

    // Containers que no aplican en recepción. .modal-entrega__alert--no-id
    // envuelve el bloque de foto-ID y el checkbox sin-ID; .modal-entrega__alert
    // envuelve el checkbox no-recibido y su sub-bloque.
    const root2 = document.getElementById('modalEntrega');
    const idAlert = root2?.querySelector('.modal-entrega__alert--no-id');
    if (idAlert) idAlert.classList.toggle('hidden', esRecepcion);
    const noRecibidoAlert = root2?.querySelector('.modal-entrega__alert');
    if (noRecibidoAlert) noRecibidoAlert.classList.toggle('hidden', esRecepcion);
    // La leyenda ENTRADA (daños/accesorios no devueltos → cotización) se
    // decide por tipo de orden en _toggleLegendaEntrada: es el texto que el
    // cliente firma AL DEJAR los equipos, así que aplica en recepción.

    // Notas de entrega solo aplican al flujo de entrega (van en el email).
    // En recepción no se envía email, así que el campo se oculta.
    const notasWrap = document.getElementById('entregaNotasWrap');
    if (notasWrap) notasWrap.classList.toggle('hidden', esRecepcion);

    // "Equipos recibidos sin firma" solo aplica en recepción. Se resetea a
    // desmarcado cada vez que se aplica el modo (firma visible, motivo oculto).
    const sinFirmaWrap   = document.getElementById('entregaRecepcionSinFirmaWrap');
    const sinFirmaCb     = document.getElementById('entregaRecepcionSinFirma');
    const sinFirmaBloque = document.getElementById('entregaRecepcionSinFirmaBloque');
    const sigWrap        = document.getElementById('entregaSigWrap');
    if (sinFirmaWrap)   sinFirmaWrap.classList.toggle('hidden', !esRecepcion);
    if (sinFirmaCb)     sinFirmaCb.checked = false;
    if (sinFirmaBloque) sinFirmaBloque.classList.add('hidden');
    if (sigWrap)        sigWrap.classList.remove('hidden');

    APP.utils.lucideRefresh(root2);
  }

  // ── Public API ──────────────────────────────────────────────────
  // opts.modo: 'entrega' (default) o 'recepcion' — comparte el modal
  // con `abrirModalRecepcion`, que es solo un envoltorio.
  window.abrirModalEntrega = function (ordenId, opts = {}) {
    _ordenId = ordenId;
    const labelEl = document.getElementById('entregaModalOrdenId');
    if (labelEl) labelEl.textContent = ordenId;

    _reset();
    _applyModo(opts.modo || 'entrega');

    // Entrega con la firma del CONTRATO pendiente (ver abrirModalFirmaPendiente):
    // la marca viaja en el write de la entrega y es lo que las rules aceptan
    // en lugar del contrato firmado. Por la puerta de recepción la firma de
    // quien recibe es DIGITAL sí o sí — tener esa constancia es la razón de
    // la excepción —, así que se esconde la rama de firma en papel.
    _contratoSinFirma = (opts.contratoSinFirma && opts.contratoSinFirma.contrato_doc_id) ? opts.contratoSinFirma : null;
    const avisoSF = document.getElementById('entregaAvisoContratoSinFirma');
    if (avisoSF) {
      avisoSF.classList.toggle('hidden', !_contratoSinFirma);
      const num = document.getElementById('entregaAvisoContratoSinFirmaNum');
      if (num) num.textContent = _contratoSinFirma?.contrato_id || '';
    }
    if (_contratoSinFirma && _contratoSinFirma.via !== 'admin') {
      document.getElementById('modalEntrega')?.querySelector('.modal-entrega__alert')?.classList.add('hidden');
    }
    // Lo mismo para el ANEXO de un aumento (ver abrirModalFirmaAnexoPendiente,
    // 2026-12-11): la marca nombra la gestión y viaja en el write.
    _anexoSinFirma = (opts.anexoSinFirma && opts.anexoSinFirma.gestion_id) ? opts.anexoSinFirma : null;
    const avisoAF = document.getElementById('entregaAvisoAnexoSinFirma');
    if (avisoAF) {
      avisoAF.classList.toggle('hidden', !_anexoSinFirma);
      const numA = document.getElementById('entregaAvisoAnexoSinFirmaNum');
      if (numA) numA.textContent = _anexoSinFirma?.gestion_id || '';
    }
    if (_anexoSinFirma && _anexoSinFirma.via !== 'admin') {
      document.getElementById('modalEntrega')?.querySelector('.modal-entrega__alert')?.classList.add('hidden');
    }

    const orden = APP.state.orders.find(o => o.ordenId === ordenId) || {};
    _renderResumenEntrega(orden);
    // La leyenda ENTRADA aplica en AMBOS modos, decidida por tipo de orden:
    // en recepción es justo el descargo que el cliente firma al dejar los
    // equipos (daños por mal uso / accesorios no devueltos → cotización).
    _toggleLegendaEntrada(orden);
    _prefillClienteEmail(orden);

    // Modal.open wires Escape, Tab focus-trap, and saves/restores focus.
    // ARIA attrs (role=dialog, aria-modal, aria-labelledby) are on the
    // HTML root in ordenes/index.html. ORDENES_INDEX_IMPROVEMENTS.md §3a.11.
    // onEscape:false (2026-09-02, pedido de recepción): una firma dibujada no
    // se pierde por un Escape accidental — se cierra solo con X / Cancelar.
    Modal.open('modalEntrega', { onEscape: false });

    // Init / resize canvas after it becomes visible so clientWidth is correct
    requestAnimationFrame(() => {
      if (!_canvasInited) {
        _initCanvas();
      } else {
        _resizeCanvas();
      }
    });

    // Backdrop click NO cierra (2026-09-02, pedido de recepción): el tap
    // afuera botaba el modal con la firma del cliente ya dibujada. Este modal
    // se cierra ÚNICAMENTE con la X o Cancelar.
    const modal = document.getElementById('modalEntrega');
    if (modal) modal.onclick = null;

    // Entrega RETROACTIVA (válvula de casos viejos): la orden lleva meses en
    // COMPLETADO porque el cliente ya se llevó los radios y nadie la marcó.
    // Se abre directo en "firma en papel" (`no_recibido`) — pedirle ahora una
    // firma digital al cliente por algo que se llevó en abril no tiene
    // sentido, y el flujo ya sabe exigir motivo y quién recibió.
    if (opts.noRecibido) {
      const cb = document.getElementById('entregaNoRecibido');
      if (cb && !cb.checked) { cb.checked = true; window._toggleEntregaNoRecibido(); }
    }
  };

  window.cerrarModalEntrega = function () {
    Modal.close('modalEntrega');
    const modal = document.getElementById('modalEntrega');
    if (modal) modal.classList.add('hidden');  // preserve .hidden invariant
    _tabletReset(true);
    _ordenId = null;
    _contratoSinFirma = null;
    _anexoSinFirma = null;
    // Reset modo so the next open defaults to 'entrega' even if the
    // modal was last used for recepción.
    _modo = 'entrega';
  };

  // Atajo público para abrir el modal en modo recepción — usado por
  // botonesFlujo cuando la orden está POR ASIGNAR.
  window.abrirModalRecepcion = function (ordenId) {
    window.abrirModalEntrega(ordenId, { modo: 'recepcion' });
  };

  window.limpiarEntregaFirma = _clearCanvas;

  // ── Firma en tablet (firmas_tablet + /firmar/tablet.html) ────────────
  // El PROTOCOLO (crear la solicitud, escucharla, cancelarla) vive en
  // js/ui/firmaTablet.js desde 2026-09-09: lo comparten este modal y la hoja
  // de entrega parcial. Aquí queda solo la UI, que es lo propio de cada
  // pantalla. El ciclo de vida sí es de aquí: este modal es TRANSIENTE y
  // compartido entre órdenes, así que la solicitud se cancela al cerrar o
  // reabrir en vez de sobrevivirlo. La firma llega como URL (la tablet ya la
  // subió a ordenes_firmas/) y el confirm la usa tal cual, sin canvas.
  // Marca de "entrega con la firma del contrato pendiente" del modal abierto
  // ({contrato_doc_id, contrato_id, via}) o null en una entrega normal.
  let _contratoSinFirma = null;
  // Ídem para el anexo de un aumento: {gestion_id, contrato_id, via} o null.
  let _anexoSinFirma = null;
  let _solTablet = null;    // id de la solicitud pendiente en firmas_tablet
  let _unsubTablet = null;
  let _firmaTablet = null;  // {url, nombre} cuando la tablet ya firmó

  function _tabletUI() {
    const esperando = !!_solTablet && !_firmaTablet;
    document.getElementById('entregaCanvasWrap')?.classList.toggle('hidden', esperando || !!_firmaTablet);
    document.getElementById('entregaTabletEspera')?.classList.toggle('hidden', !esperando);
    document.getElementById('entregaTabletListo')?.classList.toggle('hidden', !_firmaTablet);
    if (_firmaTablet) {
      const n = document.getElementById('entregaTabletNombre');
      if (n) n.textContent = (_firmaTablet.nombre || '—') + (_firmaTablet.cedula ? ` · Céd. ${_firmaTablet.cedula}` : '');
      const img = document.getElementById('entregaTabletPreview');
      if (img && _firmaTablet.url) img.src = _firmaTablet.url;
    }
  }

  // cancelarPendiente: true cuando el operador abandona (cerrar modal,
  // reabrir, Cancelar) — la solicitud pendiente se cancela para que no quede
  // huérfana en la tablet. La firmada no se toca: ya es constancia.
  function _tabletReset(cancelarPendiente) {
    _unsubTablet?.(); _unsubTablet = null;
    if (cancelarPendiente && _solTablet && !_firmaTablet) FirmaTablet.cancelar(_solTablet);
    _solTablet = null;
    _firmaTablet = null;
    _tabletUI();
  }

  window._entregaFirmarEnTablet = async function () {
    if (!_ordenId || _solTablet || _firmaTablet) return;
    if (!FirmaTablet.disponible()) {
      Toast.show('La firma en tablet es de la tablet del mostrador de recepción — en este dispositivo el cliente firma en el recuadro de aquí mismo.', 'warn');
      return;
    }
    const orden = APP.state.orders.find(o => o.ordenId === _ordenId) || {};
    const esRecepcion = _modo === 'recepcion';
    // En la entrega, la tablet muestra solo lo que el cliente se lleva: el
    // descartado que se queda en Cecomunica no se firma.
    const unidades = FirmaTablet.unidadesDeEquipos(!esRecepcion && window.DescarteEntrega
      ? DescarteEntrega.equiposQueSalen(orden) : orden.equipos);
    // La leyenda que firma el cliente: solo aplica al dejar equipos de una
    // ENTRADA (mismo criterio que _toggleLegendaEntrada).
    const leyenda = String(orden.tipo_de_servicio || '').toUpperCase().includes('ENTRADA')
      ? 'Los radios ingresarán al taller para su revisión. Cualquier daño identificado como causado por mal uso, así como los accesorios o equipos no devueltos, serán notificados oportunamente mediante cotización para su posterior facturación.'
      : null;
    try {
      _solTablet = await FirmaTablet.solicitar({
        tipo: esRecepcion ? 'recepcion' : 'entrega',
        ordenId: _ordenId,
        numero: _ordenId,
        titulo: esRecepcion ? 'Acuse de recibo en mostrador' : 'Acuse de entrega de equipos',
        nombreLabel: esRecepcion ? 'Nombre de quien entrega' : 'Nombre de quien recibe',
        leyenda,
        unidades,
        clienteNombre: orden.cliente_nombre || '',
        contratoId: orden.contrato?.contrato_id || null,
        // Sugerencia para la tablet (auditoría UX 2026-09-28, 4.2 #16): el
        // nombre que recepción ya tecleó, o el contacto de la orden. La tablet
        // lo prellena editable. OJO: FirmaTablet.solicitar (js/ui/firmaTablet.js)
        // todavía no escribe estas dos claves en el doc — ver reporte.
        nombre: (document.getElementById('entregaReceptorNombre')?.value || '').trim()
          || orden.contacto_nombre || orden.visita?.contacto_sitio || '',
        cedula: orden.contacto_cedula || '',
      });
      _firmaTablet = null;
      _unsubTablet = FirmaTablet.escuchar(_solTablet, {
        onFirmada: (f) => {
          _firmaTablet = f;
          _unsubTablet?.(); _unsubTablet = null; _solTablet = null;
          // El nombre que tecleó el cliente en la tablet prellena el campo
          // (editable); si recepción ya había escrito uno, se respeta.
          const inp = document.getElementById('entregaReceptorNombre');
          if (inp && !inp.value.trim() && f.nombre) inp.value = f.nombre;
          // La cédula que escribió en la tablet: es contra lo que recepción
          // compara el documento físico. Si ya había una escrita, se respeta.
          const ced = document.getElementById('entregaReceptorCedula');
          if (ced && !ced.value.trim() && f.cedula) ced.value = f.cedula;
          // Llegó una firma (quizá de otra persona): se verifica contra ella.
          window._entregaIdDatosCambiaron();
          _tabletUI();
          Toast.show('Firma recibida de la tablet.', 'ok');
        },
        onCancelada: () => _tabletReset(false),
      });
      _tabletUI();
      Toast.show('Solicitud enviada — ya aparece en la tablet del mostrador.', 'ok');
    } catch (err) {
      console.error('[_entregaFirmarEnTablet]', err);
      Toast.show('No se pudo enviar la solicitud a la tablet.', 'bad');
    }
  };

  window._entregaTabletCancelar = () => _tabletReset(true);
  // Descarta la firma recibida y vuelve al recuadro (p.ej. firmó la persona
  // equivocada). La firma queda archivada en la solicitud, pero la orden
  // solo guarda la que esté vigente al confirmar.
  window._entregaTabletDescartar = () => { _firmaTablet = null; window._entregaIdDatosCambiaron(); _tabletUI(); };

  // Exposed for data-action change handlers in ordenes-events.js.
  // Use classList.toggle('hidden', ...) — the global `.hidden` class
  // is `display:none !important`, so plain `style.display` can't
  // override it when the element starts with class="hidden".
  window._toggleEntregaNoRecibido = function () {
    const checked = !!document.getElementById('entregaNoRecibido')?.checked;
    const nb = document.getElementById('entregaNoRecibidoBloque');
    const norm = document.getElementById('entregaNormalBloque');
    const leg  = document.getElementById('entregaLegendaEntrada');
    if (nb)   nb.classList.toggle('hidden', !checked);
    if (norm) norm.classList.toggle('hidden', checked);
    // Hide ENTRADA legend when toggled into "firma en papel" (flag
    // histórico no_recibido): la leyenda es el texto que el cliente firma
    // digitalmente, y en esta rama ya firmó la nota impresa.
    if (leg && checked) leg.classList.add('hidden');
    if (leg && !checked) {
      const t = String(leg.dataset.tipo || '').toUpperCase();
      leg.classList.toggle('hidden', !t.includes('ENTRADA'));
    }
  };

  // El gancho "verifiqué la cédula" vale para el nombre y número que había
  // cuando se marcó: si cambian (se corrigen a mano o llegan de la tablet),
  // se desmarca y recepción vuelve a mirar el documento.
  window._entregaIdDatosCambiaron = function () {
    const cb = document.getElementById('entregaIdVerificada');
    if (cb) cb.checked = false;
  };

  window._toggleEntregaSinId = function () {
    const checked = !!document.getElementById('entregaSinId')?.checked;
    const conId = document.getElementById('entregaConIdBloque');
    const sinId = document.getElementById('entregaSinIdBloque');
    if (conId) conId.classList.toggle('hidden', checked);
    if (sinId) sinId.classList.toggle('hidden', !checked);
  };

  // Recepción: "equipos recibidos sin firma" — al marcar se oculta el canvas
  // de firma y se muestra el motivo (obligatorio).
  window._toggleEntregaSinFirma = function () {
    const checked = !!document.getElementById('entregaRecepcionSinFirma')?.checked;
    const bloque  = document.getElementById('entregaRecepcionSinFirmaBloque');
    const sigWrap = document.getElementById('entregaSigWrap');
    if (bloque)  bloque.classList.toggle('hidden', !checked);
    if (sigWrap) sigWrap.classList.toggle('hidden', checked);
  };

  window._entregaFotoIdChange = function (input) {
    const file = input.files[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    const preview = document.getElementById('entregaPreviewId');
    if (preview) preview.innerHTML = `<img src="${url}" style="max-width:100%;border:1px solid var(--line);border-radius:8px;margin-top:4px;">`;
  };

  // Foto de la NOTA FIRMADA en papel. A diferencia de la identificación, esto
  // no es PII del cliente: es el comprobante de la entrega, así que se guarda
  // como URL y se puede ver desde la orden sin pasar por un callable.
  window._entregaFotoPapelChange = function (input) {
    const file = input.files[0];
    const preview = document.getElementById('entregaPreviewPapel');
    if (!file || !preview) return;
    if (file.type === 'application/pdf') {
      preview.innerHTML = `<div style="font-size:var(--fs-caption);color:var(--fg-3,#6b7280);margin-top:4px;">
        <i data-lucide="file-text" style="width:14px;height:14px;vertical-align:-2px;"></i> ${FMT.esc(file.name)}</div>`;
      if (window.lucide) lucide.createIcons();
      return;
    }
    const url = URL.createObjectURL(file);
    preview.innerHTML = `<img src="${url}" style="max-width:100%;border:1px solid var(--line);border-radius:8px;margin-top:4px;">`;
  };

  // ── ID-photo upload preparation ─────────────────────────────────
  // Modern phones produce 4–6 MB JPEGs; without resizing, a year of
  // deliveries fills storage with multi-GB of ID photos and 4G techs
  // spend 10–30 s per upload. Resize to ≤1280 px on the longest edge,
  // re-encode as JPEG q=0.85. Skip when file is already small or not an
  // image (e.g. PDF). Fail open: on any error, upload the original.
  async function _prepareIdUpload(file) {
    const origExt = (file.name.split('.').pop() || 'jpg').toLowerCase();
    const origCT  = file.type || 'image/jpeg';
    if (!file.type.startsWith('image/') || file.size < 200 * 1024) {
      return { blob: file, contentType: origCT, ext: origExt };
    }
    try {
      const img = await createImageBitmap(file);
      const scale = Math.min(1, 1280 / Math.max(img.width, img.height));
      const w = Math.round(img.width  * scale);
      const h = Math.round(img.height * scale);
      const canvas = (typeof OffscreenCanvas !== 'undefined')
        ? new OffscreenCanvas(w, h)
        : Object.assign(document.createElement('canvas'), { width: w, height: h });
      canvas.getContext('2d').drawImage(img, 0, 0, w, h);
      const blob = canvas.convertToBlob
        ? await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 })
        : await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.85));
      if (!blob) throw new Error('toBlob returned null');
      return { blob, contentType: 'image/jpeg', ext: 'jpg' };
    } catch (err) {
      console.warn('[ordenes-flujo] ID image compression failed, uploading original', err);
      return { blob: file, contentType: origCT, ext: origExt };
    }
  }

  // Email HTML is now built server-side by
  // `functions/src/domain/emailRenderer.js → buildBodyNotaEntrega`.
  // The frontend enqueues a structured payload (`template` + `data`)
  // and `onMailQueued` renders the final HTML via `renderByTemplate`.
  // Single source of truth for branding (ORDENES_INDEX_IMPROVEMENTS §3a.12).

  // Distill the order doc down to just the fields the entrega email
  // needs. Mail queue docs are public to anyone with read on the
  // collection, so we ship the minimum, not the whole order.
  // `consumos` (opcional) son las piezas registradas por el técnico
  // (subcolección consumos); se adjuntan por equipo casando por equipoId
  // con fallback por serial (equipos legacy sin id).
  function _ordenEmailSnapshot(orden, consumos = []) {
    if (!orden || typeof orden !== 'object') return {};
    const consumosDe = (e) => (Array.isArray(consumos) ? consumos : []).filter(c => {
      if (!c || !c.equipoId) return false;
      const serial = e.numero_de_serie || e.SERIAL || e.serial || null;
      return (e.id && c.equipoId === e.id) || (serial && c.equipoId === serial);
    }).map(c => ({
      pieza_nombre: c.pieza_nombre || null,
      sku:          c.sku || null,
      qty:          Number(c.qty || 0),
      precio_unit:  Number(c.precio_unit || 0),
      tipo:         c.tipo || 'cobro',
    }));
    // El correo es la copia de lo que firmó el cliente: sin el descartado que
    // se queda en Cecomunica, y con la marca del que vuelve sin reparar.
    const DE = window.DescarteEntrega || null;
    const equipos = (Array.isArray(orden.equipos) ? orden.equipos : [])
      .filter(e => e && !e.eliminado && !(DE && DE.seQueda(orden, e)))
      .map(e => ({
        modelo:          e.modelo || null,
        numero_de_serie: e.numero_de_serie || e.SERIAL || e.serial || null,
        trabajo_tecnico: e.trabajo_tecnico || null,
        sin_reparar:     !!(DE && DE.sinReparar(orden, e)),
        // Accesorios (flags booleanos) — se listan en la nota como columna
        // "Accesorios", con la misma fuente de datos que "Imprimir orden".
        bateria:  !!e.bateria,
        clip:     !!e.clip,
        cargador: !!e.cargador,
        fuente:   !!e.fuente,
        antena:   !!e.antena,
        cubrepolvo: !!e.cubrepolvo,
        // Repuestos/accesorios usados por el técnico (tabla por equipo).
        consumos: consumosDe(e),
      }));
    return {
      cliente_nombre:    orden.cliente_nombre    || null,
      tecnico_asignado:  orden.tecnico_asignado  || null,
      tipo_de_servicio:  orden.tipo_de_servicio  || null,
      observaciones:     orden.observaciones     || null,
      equipos,
    };
  }

  // ── Submit recepción ────────────────────────────────────────────
  // Flujo simplificado: validar receptor + firma, subir firma a
  // Storage, llamar al service que escribe el estado RECIBIDO EN
  // MOSTRADOR. No envía email (el cliente se lleva la nota impresa
  // desde "Imprimir orden" si la necesita).
  async function _confirmarRecepcion(ordenId, user) {
    const receptorNombre = (document.getElementById('entregaReceptorNombre')?.value || '').trim();
    if (!receptorNombre) { Toast.show('Ingrese el nombre de quien entrega', 'bad'); return; }

    // "Equipos recibidos sin firma": omite la firma pero exige motivo.
    const sinFirma = !!document.getElementById('entregaRecepcionSinFirma')?.checked;
    const sinFirmaMotivo = sinFirma ? (document.getElementById('entregaRecepcionSinFirmaMotivo')?.value || '').trim() : '';
    if (sinFirma) {
      if (!sinFirmaMotivo) { Toast.show('Indique el motivo por el cual se reciben sin firma', 'bad'); return; }
    } else if (!_firmaTablet && _isCanvasEmpty()) {
      Toast.show('La firma del que entrega es obligatoria', 'bad'); return;
    }

    const btn = document.getElementById('btnConfirmarEntrega');
    if (btn) { btn.disabled = true; btn.textContent = 'Guardando…'; }

    try {
      let firmaUrl = null;
      if (!sinFirma && _firmaTablet?.url) {
        firmaUrl = _firmaTablet.url; // la tablet ya la subió a ordenes_firmas/
      } else if (!sinFirma) {
        const canvas = document.getElementById('entregaFirmaCanvas');
        const blob = await (await fetch(canvas.toDataURL('image/png'))).blob();
        const pathFirma = `ordenes_firmas/${ordenId}_recepcion_${Date.now()}.png`;
        await CargaDiferida.storage(); // SDK diferido (P3.15): se paga al firmar
        const refFirma = firebase.storage().ref(pathFirma);
        await refFirma.put(blob, { contentType: 'image/png' });
        firmaUrl = await refFirma.getDownloadURL();
      }

      await OrdenesService.receiveAtCounter(ordenId, {
        receptorNombre, firmaUrl, sinFirma, sinFirmaMotivo,
        cedula: (!sinFirma && _firmaTablet?.cedula) || '',
      });

      // Si el operador editó el email del cliente, persistirlo en su
      // doc — mismo patrón que confirmarEntrega. Fallo no-fatal.
      const clienteEmailInput = (document.getElementById('entregaClienteEmail')?.value || '').trim().toLowerCase();
      const orden = APP.state.orders.find(o => o.ordenId === ordenId) || {};
      if (clienteEmailInput && orden.cliente_id) {
        if (!_isValidEmail(clienteEmailInput)) {
          Toast.show('⚠️ Recepción registrada, pero el email del cliente no es válido', 'warn');
        } else {
          const clienteEmailOriginal = (_clienteDoc?.email || '').toLowerCase().trim();
          if (clienteEmailInput !== clienteEmailOriginal) {
            try {
              await ClientesService.updateCliente(orden.cliente_id, { email: clienteEmailInput });
            } catch (err) {
              console.warn('[confirmarRecepcion] no se pudo actualizar email del cliente', err);
            }
          }
        }
      }

      cerrarModalEntrega();
      Toast.show('✅ Recepción registrada correctamente', 'ok');
      window.Uso?.accion('ordenes.recibir-mostrador:ok');
    } catch (err) {
      console.error('[confirmarRecepcion]', err);
      Toast.show('❌ Error al registrar la recepción: ' + err.message, 'bad');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '<i data-lucide="check"></i> <span id="btnConfirmarEntregaLabel">Confirmar Recepción</span>';
        APP.utils.lucideRefresh(btn);
      }
    }
  }

  // ── Submit ──────────────────────────────────────────────────────
  window.confirmarEntrega = async function () {
    if (!_ordenId) return;
    const ordenId = _ordenId;
    const user = firebase.auth().currentUser;
    if (!user) { Toast.show('No hay usuario autenticado', 'bad'); return; }

    // Despacha al flujo de recepción cuando el modal fue abierto en ese
    // modo — comparte canvas/validaciones/firma pero salta no-recibido,
    // ID, leyenda y email automático.
    if (_modo === 'recepcion') {
      return _confirmarRecepcion(ordenId, user);
    }

    const noRecibido = !!document.getElementById('entregaNoRecibido')?.checked;
    const orden = APP.state.orders.find(o => o.ordenId === ordenId) || {};

    // Notas de entrega — opcionales, libres. Aplican a ambos flujos
    // (entrega normal y no-recibido) y se incluyen en el email.
    const notasEntrega = (document.getElementById('entregaNotas')?.value || '').trim();

    // Email del cliente — editable en el modal. Si está vacío se omite
    // el envío al cliente; si tiene formato inválido se aborta.
    const clienteEmailInput = (document.getElementById('entregaClienteEmail')?.value || '').trim().toLowerCase();
    if (clienteEmailInput && !_isValidEmail(clienteEmailInput)) {
      Toast.show('El email del cliente no tiene un formato válido', 'bad');
      return;
    }

    const btn = document.getElementById('btnConfirmarEntrega');
    if (btn) { btn.disabled = true; btn.textContent = 'Guardando…'; }

    try {
      let firestoreData = {
        estado_reparacion: 'ENTREGADO AL CLIENTE',
        no_recibido: noRecibido,
        notas_entrega: notasEntrega || null,
        fecha_entrega: firebase.firestore.FieldValue.serverTimestamp(),
        entrega_por_uid: user.uid,
        entrega_por_email: user.email,
        os_logs: firebase.firestore.FieldValue.arrayUnion({ action: 'ENTREGAR', by: user.uid })
      };
      let emailOpts = { noRecibido, notas: notasEntrega };

      // Entrega con la firma del contrato pendiente: la marca va en ESTE write
      // (las rules la exigen a recepción en lugar del contrato firmado) y
      // onOrdenEntregada la lleva al contrato.
      if (_contratoSinFirma) {
        if (noRecibido && _contratoSinFirma.via !== 'admin') {
          Toast.show('Con la firma del contrato pendiente, quien recibe firma digitalmente', 'bad');
          return;
        }
        firestoreData.entrega_contrato_sin_firma = {
          contrato_doc_id: _contratoSinFirma.contrato_doc_id,
          contrato_id: _contratoSinFirma.contrato_id || null,
          via: _contratoSinFirma.via || 'recepcion',
          por_uid: user.uid,
          por_email: user.email || null,
          at: firebase.firestore.FieldValue.serverTimestamp(),
        };
      }
      // Entrega con la firma del ANEXO pendiente (aumento): misma mecánica —
      // las rules aceptan esta marca en lugar de cierre.firma y
      // onOrdenWriteGestion la lleva a la gestión.
      if (_anexoSinFirma) {
        if (noRecibido && _anexoSinFirma.via !== 'admin') {
          Toast.show('Con la firma del anexo pendiente, quien recibe firma digitalmente', 'bad');
          return;
        }
        firestoreData.entrega_anexo_sin_firma = {
          gestion_id: _anexoSinFirma.gestion_id,
          contrato_id: _anexoSinFirma.contrato_id || null,
          via: _anexoSinFirma.via || 'recepcion',
          por_uid: user.uid,
          por_email: user.email || null,
          at: firebase.firestore.FieldValue.serverTimestamp(),
        };
      }

      if (noRecibido) {
        // ── Branch A: entrega con firma en papel (sin firma digital) ──
        // `no_recibido` es el nombre histórico del flag: el cliente SÍ
        // recibió y firmó la nota impresa; lo que falta es la firma digital.
        const motivo = (document.getElementById('entregaNoRecibidoMotivo')?.value || '').trim();
        const personaInterna = (document.getElementById('entregaPersonaInterna')?.value || '').trim();
        if (!motivo) { Toast.show('Indique por qué no se pudo firmar digitalmente', 'bad'); return; }
        if (!personaInterna) { Toast.show('Indique quién recibió los equipos por el cliente', 'bad'); return; }
        firestoreData.no_recibido_motivo = motivo;
        firestoreData.entrega_persona_interna = personaInterna;
        // La nota impresa que el cliente firmó. Se pide siempre; con cola en
        // el mostrador se puede cerrar sin ella, pero avisando que no queda
        // registro y con la razón obligatoria, que se guarda en la orden
        // (decisión de Alberto 2026-10-01, plan de ejecución §1 #3). La orden
        // la sigue pidiendo en su línea de tiempo hasta que alguien la suba.
        const filePapel = document.getElementById('entregaFotoPapel')?.files[0];
        if (!filePapel) {
          const razon = await Modal.prompt({
            title: 'Entrega sin la nota firmada',
            message: 'No quedará registro de la entrega en el sistema hasta que subas la nota firmada. ¿Por qué no la subes ahora?',
            placeholder: 'Ej.: hay cola en el mostrador; la subo esta tarde',
            multiline: true,
            confirmLabel: 'Cerrar sin nota',
            cancelLabel: 'Volver',
          });
          if (razon !== null && !String(razon).trim()) Toast.show('Indica por qué no subes la nota ahora', 'bad');
          if (!razon || !String(razon).trim()) return;   // "Volver" o sin razón: el finally reactiva el botón
          firestoreData.nota_firmada_omitida_motivo = String(razon).trim();
          firestoreData.nota_firmada_omitida_at = firebase.firestore.FieldValue.serverTimestamp();
        }
        if (filePapel) {
          await CargaDiferida.storage();
          const { blob, contentType, ext } = await _prepareIdUpload(filePapel);
          const pathPapel = `ordenes_notas_firmadas/${ordenId}_nota_${Date.now()}.${ext}`;
          const refPapel = firebase.storage().ref(pathPapel);
          await refPapel.put(blob, { contentType });
          firestoreData.nota_firmada_url = await refPapel.getDownloadURL();
          firestoreData.nota_firmada_path = pathPapel;
          firestoreData.nota_firmada_at = firebase.firestore.FieldValue.serverTimestamp();
        }
        emailOpts = { ...emailOpts, motivo, personaInterna };

      } else {
        // ── Branch B: normal delivery ──
        const receptorNombre = (document.getElementById('entregaReceptorNombre')?.value || '').trim();
        const sinId = !!document.getElementById('entregaSinId')?.checked;
        const sinIdMotivo = sinId ? (document.getElementById('entregaSinIdMotivo')?.value || '').trim() : '';

        if (!receptorNombre) { Toast.show('Ingrese el nombre de quien recibe', 'bad'); return; }
        if (!_firmaTablet && _isCanvasEmpty()) { Toast.show('La firma es obligatoria', 'bad'); return; }
        if (sinId && !sinIdMotivo) { Toast.show('Indique por qué el cliente no presentó identificación', 'bad'); return; }
        // Constancia de que recepción miró la cédula física (2026-11-17): o
        // la verificó, o quien retira no presentó identificación (con motivo).
        const receptorCedula = sinId ? '' : (document.getElementById('entregaReceptorCedula')?.value || '').trim()
          || (_firmaTablet?.cedula || '').trim();
        const idVerificada = !sinId && !!document.getElementById('entregaIdVerificada')?.checked;
        if (!sinId && receptorCedula.length < 4) { Toast.show('Escriba la cédula o pasaporte de quien recibe, o marque que no presentó identificación', 'bad'); return; }
        if (!sinId && !idVerificada) { Toast.show('Marque que verificó la cédula física de quien recibe, o que no presentó identificación', 'bad'); return; }

        // Firma: de la tablet (ya subida a Storage por /firmar/tablet.html)
        // o del canvas del modal.
        await CargaDiferida.storage(); // SDK diferido (P3.15): cubre firma + ID abajo
        let firmaUrl;
        if (_firmaTablet?.url) {
          firmaUrl = _firmaTablet.url;
        } else {
          const canvas = document.getElementById('entregaFirmaCanvas');
          const blob = await (await fetch(canvas.toDataURL('image/png'))).blob();
          const pathFirma = `ordenes_firmas/${ordenId}_firma_${Date.now()}.png`;
          const refFirma = firebase.storage().ref(pathFirma);
          await refFirma.put(blob, { contentType: 'image/png' });
          firmaUrl = await refFirma.getDownloadURL();
        }

        // Upload ID photo (if provided and not waived). We store only the
        // Storage PATH — never a tokenized download URL — because the ID is
        // sensitive PII. Admins view it via the getIdentificacionUrl callable
        // (short-lived signed URL). See storage.rules: read is locked off.
        let identificacionPath = null;
        if (!sinId) {
          const fileIdRaw = document.getElementById('entregaFotoId')?.files[0];
          if (fileIdRaw) {
            const { blob, contentType, ext } = await _prepareIdUpload(fileIdRaw);
            const pathId = `ordenes_identificacion/${ordenId}_id_${Date.now()}.${ext}`;
            const refId  = firebase.storage().ref(pathId);
            await refId.put(blob, { contentType });
            identificacionPath = pathId;
          }
        }

        firestoreData.receptor_nombre = receptorNombre;
        // Cédula de quien recibe: la del campo del modal (prellenado con la
        // que escribió en la tablet) — también cuando firma en el recuadro.
        firestoreData.receptor_cedula = receptorCedula || null;
        // Quién verificó la cédula física y cuándo. Sin copia del número: ya
        // está en receptor_cedula, y así no hay un segundo dato personal.
        firestoreData.id_verificada = idVerificada ? {
          por_uid: user.uid,
          por_email: user.email || null,
          at: firebase.firestore.FieldValue.serverTimestamp(),
        } : null;
        firestoreData.firma_url = firmaUrl;
        firestoreData.identificacion_path = identificacionPath;
        firestoreData.sin_id = sinId;
        firestoreData.sin_id_motivo = sinId ? sinIdMotivo : null;
        emailOpts = { ...emailOpts, receptorNombre, receptorCedula: receptorCedula || '', firmaUrl, sinId, sinIdMotivo };
      }

      await OrdenesService.mergeOrder(ordenId, firestoreData);

      // Look up recipient emails in parallel. _clienteDoc was populated
      // when the modal opened; refetch only if missing (e.g., modal opened
      // before the async load resolved or no orden.cliente_id at open time).
      const clienteDocPromise = _clienteDoc
        ? Promise.resolve(_clienteDoc)
        : (orden.cliente_id ? ClientesService.getCliente(orden.cliente_id).catch(() => null) : Promise.resolve(null));
      // Destinatarios de la nota: cliente, vendedor, recepción y jefa de taller.
      // El técnico ya no (decisión de Alberto 2026-10-01, plan de ejecución §1
      // #4): eran cinco correos por entrega y él no los leía.
      const [clienteDoc, vendedorDoc, empresaConfig, consumosOrden] = await Promise.all([
        clienteDocPromise,
        orden.vendedor_asignado ? UsuariosService.getUsuario(orden.vendedor_asignado).catch(() => null)    : Promise.resolve(null),
        // Buzón único de recepción (config de empresa) — lleva el control de entregas.
        EmpresaService.getConfig().catch(() => ({})),
        // Repuestos registrados por el técnico — se agrupan por equipo en el
        // correo. Fallo no-fatal: la nota sale sin esa tabla.
        OrdenesService.getConsumos(ordenId).catch(err => { console.warn('[confirmarEntrega] no se pudieron cargar los consumos', err); return []; }),
      ]);

      // Persist email change back to the cliente doc if the user edited
      // it. Skip when blank (user opted out of cliente email this time)
      // or when unchanged. Failure is non-fatal — the entrega already
      // saved; we just log so it can be retried manually later.
      const clienteEmailOriginal = (clienteDoc?.email || '').toLowerCase().trim();
      if (orden.cliente_id && clienteEmailInput && clienteEmailInput !== clienteEmailOriginal) {
        try {
          await ClientesService.updateCliente(orden.cliente_id, { email: clienteEmailInput });
        } catch (err) {
          console.warn('[confirmarEntrega] no se pudo actualizar email del cliente', err);
          Toast.show('⚠️ Entrega registrada, pero no se pudo actualizar el email del cliente', 'warn');
        }
      }
      const clienteEmailToUse = clienteEmailInput || clienteEmailOriginal;

      const subject = `Nota de Entrega — Orden ${ordenId}${noRecibido ? ' (Firma en papel)' : ''}`;
      // Structured payload — onMailQueued renders the body via
      // emailRenderer.renderByTemplate. fechaISO is included so the
      // email reflects the moment the entrega was confirmed even if
      // there's queue latency. ctaUrl se inyecta por-destinatario (abajo).
      const baseData = {
        ordenId,
        orden:  _ordenEmailSnapshot(orden, consumosOrden),
        opts:   { ...emailOpts, fechaISO: new Date().toISOString() },
      };

      // CTA "Ver orden": deep-link al índice INTERNO → abre el modal de
      // Entrega/Recepción sobre la lista completa de órdenes. Es útil para
      // el personal, pero NO debe ir al cliente: detrás del modal quedaría
      // expuesta toda la cartera de órdenes de la empresa (y la página exige
      // login del staff). Por eso el cliente recibe la nota SIN botón — el
      // cuerpo del correo ya es su comprobante completo (equipos, receptor,
      // firma, notas). Solo los internos llevan el deep-link.
      const internalCtaUrl = `https://app.cecomunica.net/ordenes/index.html?entrega=${encodeURIComponent(ordenId)}`;

      // Destinatarios. Set normaliza a minúsculas para no duplicar.
      const recepcionEmail = (empresaConfig?.email_recepcion_entregas || '').toLowerCase().trim();
      const clienteEmail   = (clienteEmailToUse || '').toLowerCase().trim();
      const internos = new Set();
      if (vendedorDoc?.email) internos.add(vendedorDoc.email.toLowerCase().trim());
      if (recepcionEmail)     internos.add(recepcionEmail);
      // Jefe de taller (empresa/config.email_taller — string o array).
      const tallerCfg = empresaConfig?.email_taller;
      (Array.isArray(tallerCfg) ? tallerCfg : (tallerCfg ? [tallerCfg] : []))
        .map(e => String(e || '').toLowerCase().trim())
        .filter(Boolean)
        .forEach(e => internos.add(e));
      // Si el correo del cliente coincide con uno interno, mándalo como cliente
      // (sin link) — nunca le des el deep-link a un destinatario externo.
      if (clienteEmail) internos.delete(clienteEmail);

      const jobs = [];
      if (clienteEmail) {
        jobs.push(MailService.enqueue({ to: clienteEmail, subject, template: 'nota_entrega', data: baseData }));
      }
      for (const to of internos) {
        if (!to) continue;
        // `interno: true` habilita columnas sensibles (precio/tipo) en la
        // tabla de repuestos — el cliente recibe la nota sin precios.
        jobs.push(MailService.enqueue({
          to, subject, template: 'nota_entrega',
          data: { ...baseData, ctaUrl: internalCtaUrl, interno: true },
        }));
      }
      await Promise.allSettled(jobs);

      cerrarModalEntrega();
      Toast.show('✅ Entrega registrada correctamente', 'ok');
      window.Uso?.accion('ordenes.entregar-orden:ok');
      // Live snapshot picks up the estado_reparacion + fecha_entrega
      // write — no manual reload.

    } catch (err) {
      console.error('[confirmarEntrega]', err);
      Toast.show('❌ Error al registrar la entrega: ' + err.message, 'bad');
    } finally {
      if (btn) {
        btn.disabled = false;
        // Preserva el span btnConfirmarEntregaLabel para que la próxima
        // apertura del modal (potencialmente en modo recepción) pueda
        // ajustar el texto vía _applyModo.
        btn.innerHTML = '<i data-lucide="check"></i> <span id="btnConfirmarEntregaLabel">Confirmar Entrega</span>';
        APP.utils.lucideRefresh(btn);
      }
    }
  };

})();


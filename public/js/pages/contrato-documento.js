// @ts-nocheck
// Documento de contrato v2 (2026-08-28) — la vista "papel" del contrato con el
// formato nuevo: secciones numeradas citables, Anexo A por serial (solo
// seriales de bodega, nunca inferidos), valor de reposición por unidad y
// firma digital estampada con su rastro. El formato anterior sigue en
// imprimir-contrato.html para los contratos ya firmados en papel.

(function () {
  const params = new URLSearchParams(window.location.search);
  const idParam = params.get('id');

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => `$${(Math.round((Number(n) + Number.EPSILON) * 100) / 100).toFixed(2)}`;
  const fecha = (ts) => {
    const d = ts?.toDate ? ts.toDate() : (ts ? new Date(ts) : null);
    return d && !isNaN(d) ? d : null;
  };

  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio',
    'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const NUM_LETRAS = { 1: 'un', 2: 'dos', 3: 'tres', 6: 'seis', 12: 'doce', 18: 'dieciocho', 24: 'veinticuatro', 36: 'treinta y seis' };

  // Enseña "Documentos del cliente ›" cuando el usuario puede verlos. Espera
  // a que la sesión resuelva; si el rol no aplica, el enlace se queda oculto.
  function mostrarEnlaceDocs(clienteId, contratoNumero) {
    // Mismos roles que el Centro (_puedeVerDocs): faltaba gerente (auditoría UX 2026-09-28).
    const PERMITIDOS = ['administrador', 'recepcion', 'gerente'];
    // Bandeja "Facturación pendiente": los mismos roles que la trabajan
    // (FacturacionAvisosService.ROLES). D13 de la auditoría de módulos: desde
    // el contrato se llega a su aviso con la búsqueda puesta (?q=), y de vuelta.
    const BANDEJA = ['administrador', 'recepcion', 'contabilidad'];
    firebase.auth().onAuthStateChanged(async (user) => {
      if (!user) return;
      try {
        const u = await UsuariosService.getUsuario(user.uid);
        if (!u || u.activo === false) return;
        const f = $('lnkFacturacion');
        if (f && contratoNumero && BANDEJA.includes(u.rol)) {
          f.href = `../facturacion/bandeja.html?q=${encodeURIComponent(contratoNumero)}`;
          f.hidden = false;
        }
        if (!PERMITIDOS.includes(u.rol)) return;
        const a = $('lnkDocs');
        if (!a) return;
        a.href = `../clientes/centro.html?id=${encodeURIComponent(clienteId)}&docs=1`;
        a.hidden = false;
      } catch (e) { console.warn('[documento] rol no disponible:', e?.message || e); }
    });
  }

  async function cargar() {
    const c = await ContratosService.resolverContrato(idParam);
    if (!c) { Toast.show('Contrato no encontrado', 'bad'); return; }
    const docId = c.id || idParam;
    // Todo lo que el documento lee después del contrato sale AHORA y junto
    // (2026-09-30): solicitud de firma, aprobador, flota del contrato y
    // modelos. Antes eran 4 viajes en serie con la hoja oculta hasta el final.
    const nada = (msg) => (e) => { console.warn(msg, e); return null; };
    const enVuelo = {
      firma: (c.firmado && c.firmado_digital?.solicitud_id)
        ? firebase.firestore().collection('firma_solicitudes').doc(c.firmado_digital.solicitud_id).get()
            .catch(nada('solicitud de firma no legible'))
        : Promise.resolve(null),
      aprobador: ((c.estado === 'activo' || c.estado === 'aprobado') && c.aprobado_por_uid)
        ? UsuariosService.getUsuario(c.aprobado_por_uid).catch(nada('aprobador no legible'))
        : Promise.resolve(null),
      unidades: EquiposPoolService.listarPorContrato(docId).catch(nada('pool no legible')),
      modelos: ModelosService.getModelos().catch(nada('modelos no legibles')),
      // Reemplazos del contrato: marcan en el Anexo A los radios ya
      // sustituidos (js/domain/anexoSustituidos.js).
      reemplazos: firebase.firestore().collection('gestiones')
        .where('contratos_afectados', 'array-contains', docId).get()
        .then((s) => s.docs.map((d) => ({ id: d.id, ...d.data() })))
        .catch(nada('reemplazos no legibles')),
    };

    // ── Toolbar / aviso de estado ──
    $('lnkFicha').href = `../clientes/centro.html?id=${encodeURIComponent(c.cliente_id || '')}`;
    // Documentos del cliente: se ofrecen solo a admin y recepción, espejo de
    // ALLOWED_ROLES de la callable getClienteDocUrl (y del menú del Centro).
    // El rol se pide dentro y no por `window.userRole`, que a esta altura del
    // arranque puede no estar puesto todavía.
    if (c.cliente_id) mostrarEnlaceDocs(c.cliente_id, c.contrato_id || '');
    // "Formato anterior" solo tiene sentido para lo de ANTES del corte
    // (2026-09-09): en un contrato nacido después, ese enlace ofrecía imprimir
    // un papel que el cliente nunca firmó. Se esconde, no se borra — los
    // históricos lo siguen necesitando.
    const lnkClasico = $('lnkClasico');
    lnkClasico.href = `imprimir-contrato.html?id=${encodeURIComponent(docId)}`;
    const nacidoDespuesDelCorte = window.DocumentoContrato
      && DocumentoContrato._millis(c.fecha_creacion) >= DocumentoContrato.CORTE_V2;
    if (nacidoDespuesDelCorte) lnkClasico.hidden = true;
    // Un REEMPLAZO no lleva firma del cliente (2026-09-15): avisarle "aprobado
    // pero sin firma" era declarar incompleto un documento que está completo.
    const llevaFirma = !window.ContratoFirma || ContratoFirma.lleva(c);
    // Orden de compra (2026-11-18): la OC de la entidad reemplaza este
    // documento; queda como términos estándar de referencia y se dice arriba.
    if (window.ContratoFirma?.esOC?.(c) && c.estado !== 'pendiente_aprobacion') {
      const av = $('avisoEstado');
      const oc = c.orden_compra;
      av.style.display = 'block';
      av.textContent = (oc
        ? `Formalizado con la orden de compra ${oc.numero || ''}${ContratoFirma.esGobierno(c) ? (oc.refrendo ? ` (refrendo ${oc.refrendo.numero || ''})` : ' — refrendo pendiente') : ''}.`
        : `Se formaliza con la orden de compra${ContratoFirma.esGobierno(c) ? ' refrendada' : ''} de la entidad — todavía no se ha registrado.`)
        + ' Este documento queda como términos estándar de referencia; no lleva la firma del cliente.';
    } else if (c.estado === 'pendiente_aprobacion' || (llevaFirma && !c.firmado && c.estado !== 'activo')) {
      const av = $('avisoEstado');
      av.style.display = 'block';
      av.textContent = c.estado === 'pendiente_aprobacion'
        ? 'Borrador — el contrato está pendiente de aprobación; el documento aún no lleva firmas.'
        : 'El contrato está aprobado pero aún sin la firma del cliente.'
          + (window.ContratoFirma?.entregadoSinFirma?.(c) ? ' Los equipos ya se entregaron: la firma del contrato quedó pendiente.' : '');
    }

    // ── Encabezado ──
    const numero = c.contrato_id || docId;
    $('hNumero').textContent = numero;
    $('hTipoDur').textContent = [c.tipo_contrato || c.codigo_tipo || '', c.duracion || ''].filter(Boolean).join(' · ');

    // ── Sección 1: partes ──
    const rucdv = (c.cliente_rucdv && String(c.cliente_rucdv).trim())
      || ((c.cliente_ruc || c.ruc || '') + (c.cliente_dv ? ` DV ${c.cliente_dv}` : '')).trim();
    const rep = c.representante || '____________________';
    // Cédula o pasaporte: la palabra la decide el documento, no el molde
    // (js/domain/docIdentidad.js) — un pasaporte impreso como "cédula" es una
    // declaración falsa en un contrato.
    const repDoc = window.DocIdentidad
      ? DocIdentidad.frase(c.representante_cedula, c.representante_doc_tipo)
      : `cédula ${c.representante_cedula || '________________'}`;
    $('sPartes').innerHTML = `<b>C COMUNICA, S.A.</b> (RUC 32977-27-249966 DV 39), en adelante
      <b>LA EMPRESA</b>, y <b>${esc(c.cliente_nombre || '—')}</b>${rucdv ? ` (RUC ${esc(rucdv)})` : ''},
      representada por <b>${esc(rep)}</b>, ${esc(repDoc)}, en adelante <b>EL CLIENTE</b>,
      convienen el presente contrato de servicio de comunicación conforme a las secciones y
      cláusulas siguientes, que se citan por su número.`;

    // ── Sección 2: líneas + totales (campos persistidos; fallback calculado) ──
    const esVenta = /venta/i.test(c.tipo_contrato || '') || (c.codigo_tipo || '').startsWith('VTA');
    let filas = '';
    let subEquipos = 0;
    (c.equipos || []).forEach((l) => {
      const cant = Number(l.cantidad || 0); const precio = Number(l.precio || 0);
      subEquipos += cant * precio;
      const nombre = l.modelo || l.descripcion || 'Equipos de comunicación';
      // Modalidad por línea (SERV mixto): la línea dice de quién es el equipo.
      const concepto = esVenta ? nombre
        : l.modalidad === 'propio' ? `Servicio ${nombre} — equipo del cliente`
        : `Alquiler ${nombre}`;
      filas += `<tr><td>${cant}</td><td>${esc(concepto)}</td>
        <td>${esVenta ? 'Único' : 'Mensual'}</td><td class="right">${money(precio)}</td><td class="right">${money(cant * precio)}</td></tr>`;
    });
    (c.cargos || []).forEach((x) => {
      const cant = Math.max(1, Number(x.cantidad || 1)); const monto = Number(x.monto || 0);
      const sers = (Array.isArray(x.seriales) && x.seriales.length)
        ? `<br><span class="mono" style="font-size:10.5px; color:#555;">Equipos: ${x.seriales.map(esc).join(', ')}</span>` : '';
      filas += `<tr><td>${cant}</td><td>${esc(x.concepto || '—')}${sers}</td>
        <td>${x.recurrente ? 'Mensual' : 'Único'}</td><td class="right">${money(monto)}</td><td class="right">${money(cant * monto)}</td></tr>`;
    });
    const subtotal = Number(c.subtotal ?? subEquipos) || subEquipos;
    const rate = Number(c.itbms_porcentaje ?? (window.FMT?.ITBMS_RATE ?? 0.07));
    const itbmsAplica = (typeof c.itbms_aplica === 'undefined') ? true : Boolean(c.itbms_aplica);
    const itbms = Number(c.itbms_monto ?? (itbmsAplica ? subtotal * rate : 0));
    const total = Number(c.total_con_itbms ?? (subtotal + itbms));
    const cargosUnico = Number(c.cargos_unico ?? 0);
    const primerPago = Number(c.primer_pago ?? total);
    filas += `<tr><td colspan="4" class="right">Subtotal ${esVenta ? '' : 'mensual'}</td><td class="right">${money(subtotal)}</td></tr>
      <tr><td colspan="4" class="right">${itbmsAplica ? `ITBMS (${Math.round(rate * 100)}%)` : 'ITBMS EXENTO'}</td><td class="right">${money(itbms)}</td></tr>
      <tr><td colspan="4" class="right" style="font-weight:700;">TOTAL ${esVenta ? '' : 'MENSUAL'}</td><td class="right" style="font-weight:700;">${money(total)}</td></tr>`;
    if (cargosUnico > 0 || primerPago > total + 0.005) {
      filas += `<tr><td colspan="4" class="right" style="font-weight:700; border-bottom:1.5px solid #111;">PRIMER PAGO (mes 1 + únicos c/ITBMS)</td>
        <td class="right" style="font-weight:700; border-bottom:1.5px solid #111;">${money(primerPago)}</td></tr>`;
    }
    $('tLineas').innerHTML = filas;
    const pagoBits = [];
    if (Number(c.deposito_monto || 0) > 0) pagoBits.push(`Depósito de garantía: <b>${money(c.deposito_monto)}</b> (cláusula 16)`);
    if (c.forma_pago) pagoBits.push(`Forma de pago: <b>${esc(c.forma_pago)}</b> (cláusulas 10 y 11)`);
    if (c.observaciones) pagoBits.push(esc(c.observaciones));
    $('pPago').innerHTML = pagoBits.join(' · ');

    // ── Secciones 3 y 4 + cláusulas 5-18 ──
    // Contrato FIRMADO digitalmente: el texto sale de la copia CONGELADA en la
    // solicitud de firma — lo que el cliente leyó y aceptó, inmutable aunque
    // las cláusulas del sistema cambien después. Sin firma digital (o enlaces
    // viejos sin copia), se muestra el texto vigente y se dice con claridad.
    let sFirma = null;
    if (c.firmado && c.firmado_digital?.solicitud_id) {
      const snap = await enVuelo.firma;
      sFirma = snap && snap.exists ? snap.data() : null;
    }
    const frozen = sFirma?.documento?.clausulas_html ? sFirma.documento : null;
    // duracion_dias MANDA sobre el texto (el formulario viejo puede pisarlo).
    const durDias = Number(c.duracion_dias || 0);
    const durNum = durDias > 0 ? durDias : Number(String(c.duracion || '').match(/\d+/)?.[0] || 0);
    const durUnidad = (durDias > 0 || /d[ií]a/i.test(String(c.duracion || '')))
      ? (durNum === 1 ? 'día' : 'días') : 'meses';
    const durHtml = `<b>${durNum
      ? `${NUM_LETRAS[durNum] || durNum} (${durNum}) ${durUnidad}` : esc(c.duracion || '____ meses')}</b>`;
    // Título: la renovación lo dice en la primera página (pedido de Brenda,
    // 2026-11-11). Va aquí y no en el encabezado porque depende de la
    // solicitud de firma: un documento firmado conserva su título.
    if (window.DocumentoContrato?.titulo) {
      const tit = DocumentoContrato.titulo(c, sFirma?.documento || null);
      $('hTitulo').textContent = tit.corto;
      $('hTituloLargo').textContent = tit.largo;
      if (tit.renovacion) document.title = 'Contrato de Renovación — Documento';
      if (tit.conserva_anterior) {
        const origen = (c.contrato_origen_refs || []).filter(Boolean).join(', ') || c.origen_legacy_ref || '';
        const av = $('avisoRenovacion');
        av.style.display = 'block';
        av.innerHTML = `<b>RENOVACIÓN</b> — este contrato es una renovación de equipos${origen ? ` (renueva ${esc(origen)})` : ''}.
          Se firmó antes de que el documento llevara el título «Contrato de renovación», por eso conserva el título con el que el cliente lo firmó.`;
      }
    }
    $('txtInventario').innerHTML = frozen?.inventario_html || ContratoV2Texto.inventarioHtml;
    $('txtVigencia').innerHTML = frozen?.vigencia_html || ContratoV2Texto.vigenciaHtml(durHtml);
    $('olClausulas').innerHTML = frozen?.clausulas_html || ContratoV2Texto.clausulasHtml;
    if (c.firmado && c.firmado_digital) {
      const av = $('avisoEstado');
      av.style.display = 'block';
      if (frozen) {
        av.style.background = '#E7F5EC'; av.style.borderColor = '#1FA56B'; av.style.color = '#17714B';
        av.textContent = `Texto conforme al firmado digitalmente — copia congelada en la solicitud de firma (versión ${frozen.texto_version || 'sin versión'}).`;
      } else {
        av.textContent = 'Este contrato se firmó digitalmente sobre el RESUMEN del enlace de firma: '
          + 'el texto completo no quedó congelado en esa solicitud. Las cláusulas mostradas son el '
          + 'texto vigente del sistema, como referencia — el firmado válido es el que vio el cliente.';
      }
    }

    // ── Firmas ──
    const nombreFirmaCliente = `${esc(rep)} · ${esc(c.cliente_nombre || '')}`;
    ['f1Cliente', 'f2Cliente', 'f3Cliente'].forEach((id) => { $(id).innerHTML = nombreFirmaCliente; });
    const fFirma = fecha(c.firmado_fecha) || fecha(c.fecha_activacion) || fecha(c.fecha_aprobacion);
    if (fFirma) $('pFechaFirma').textContent =
      `Panamá, ${fFirma.getDate()} de ${MESES[fFirma.getMonth()]} de ${fFirma.getFullYear()}.`;

    // Firma digital del cliente: el trazo vive en la solicitud de firma; el
    // rastro (nombre, cédula, hash) quedó estampado en el contrato.
    if (c.firmado && c.firmado_digital) {
      const fd = c.firmado_digital;
      const png = sFirma?.firma?.png || null;
      const fAt = fecha(fd.firmado_at);
      const sello = `<div>${png ? `<img class="trazo" src="${png}" alt="firma">` : ''}
        <div class="sello">✔ Firmado electrónicamente por ${esc(fd.firmante_nombre || rep)}<br>
        Cédula: ${esc(fd.firmante_cedula || '—')}${fd.firmante_cargo ? ` · ${esc(fd.firmante_cargo)}` : ''}<br>
        ${fAt ? fAt.toLocaleString('es-PA') : ''}${fd.hash ? `<br>Hash: <span class="mono">${esc(fd.hash.slice(0, 16))}…</span>` : ''}</div></div>`;
      document.querySelectorAll('[data-firma="cliente"]').forEach((el) => { el.innerHTML = sello; });
    } else if (c.firmado) {
      const fAt = fecha(c.firmado_fecha);
      const sello = `<div class="sello">✔ Firmado (respaldo físico/foto)${fAt ? `<br>${fAt.toLocaleDateString('es-PA')}` : ''}</div>`;
      document.querySelectorAll('[data-firma="cliente"]').forEach((el) => { el.innerHTML = sello; });
    }

    // Sello de LA EMPRESA (aprobador) en los espacios de la derecha.
    if ((c.estado === 'activo' || c.estado === 'aprobado') && c.aprobado_por_uid) {
      try {
        const u = await enVuelo.aprobador;
        const fAp = fecha(c.fecha_aprobacion);
        const sello = `<div class="sello">✔ Firmado electrónicamente por ${esc(u?.nombre || '—')}<br>
          ${esc(u?.cargo || 'Administración')}${fAp ? `<br>${fAp.toLocaleString('es-PA')}` : ''}</div>`;
        document.querySelectorAll('[data-firma="empresa"]').forEach((el) => { el.innerHTML = sello; });
      } catch (e) { console.warn('aprobador no legible', e); }
    }

    // ── Verificación (HMAC + QR de onContratoActivado) ──
    if (c.firma_url && c.firma_codigo && (c.estado === 'activo' || c.estado === 'aprobado')) {
      $('verifBox').style.display = 'flex';
      $('verifCodigo').textContent = c.firma_codigo;
      $('verifUrl').textContent = c.firma_url;
      $('folioVerif1').textContent = `Verificación: ${c.firma_url}`;
      if (window.QRCode) {
        const canvas = document.createElement('canvas');
        QRCode.toCanvas(canvas, c.firma_url, { width: 84 }, (err) => {
          if (!err) $('qrVerif').appendChild(canvas);
        });
      }
    }
    $('folio1').textContent = `${numero} · Página 1 (+ Anexo A)`;
    $('folio2').textContent = `${numero} · Condiciones generales`;

    // ── Anexo A: seriales CON SU TARIFA (2026-09-02, pedido de Alberto) ──
    // La tarifa por serial sale de su línea del contrato (modelo + modalidad)
    // más los servicios amarrados a ese serial (cargos con seriales — GPS).
    const unidades = (await enVuelo.unidades) || [];
    $('aSub').textContent = `Contrato ${numero} · ${c.cliente_nombre || ''}`;
    $('folioA').textContent = `Anexo A · ${numero}`;

    let modelosMap = {};
    try {
      const ms = await enVuelo.modelos;
      (ms || []).forEach((m) => { modelosMap[m.id] = m; });
      // ModeloFamilia: pareo serial↔línea por familia N/R y valor de
      // reposición con caída a la fila base ("una familia, dos filas").
      if (window.ModeloFamilia) ModeloFamilia.cargar(ms || []);
    } catch (e) { console.warn('modelos no legibles', e); }

    const norm = (s) => String(s || '').trim().toUpperCase();
    const tarifaDe = (serial, modeloId, modeloLabel, propiedad) => {
      const mod = propiedad === 'cliente' ? 'propio' : 'alquiler';
      const ls = c.equipos || [];
      let linea;
      if (window.ModeloFamilia) {
        const i = ModeloFamilia.lineaPara({ modelo_id: modeloId || null, modelo: modeloLabel || '', propiedad }, ls);
        linea = i >= 0 ? ls[i] : undefined;
      } else {
        linea = ls.find((l) =>
          (l.modalidad || 'alquiler') === mod
          && ((modeloId && l.modelo_id && l.modelo_id === modeloId)
              || (norm(l.modelo) && norm(l.modelo) === norm(modeloLabel))
              || (norm(modeloLabel) && norm(modeloLabel).includes(norm(l.modelo)) && norm(l.modelo))));
      }
      let extras = 0; const etiquetas = [];
      (c.cargos || []).forEach((cg) => {
        if (cg.recurrente && Array.isArray(cg.seriales) && cg.seriales.includes(serial)) {
          extras += Number(cg.monto || 0); etiquetas.push(cg.concepto || 'servicio');
        }
      });
      if (!linea && !extras) return { txt: '—' };
      const base = linea ? Number(linea.precio || 0) : 0;
      return { txt: `${money(base + extras)}${etiquetas.length ? ` <span style="font-size:9.5px; color:#555;">incl. ${esc(etiquetas.join(', '))}</span>` : ''}` };
    };
    const sustituidos = window.AnexoSustituidos
      ? AnexoSustituidos.clasificar((await enVuelo.reemplazos) || []) : new Map();
    const infoSust = (u) => sustituidos.get(window.AnexoSustituidos ? AnexoSustituidos.norm(u.serial || u.id) : '');
    const filaAnexo = (u, i) => {
      const t = tarifaDe(u.serial || u.id, u.modelo_id || null, u.modelo_label || u.modelo || '', u.propiedad);
      const sust = infoSust(u);
      const notaSust = sust
        ? `<br><span style="font:10px Arial,sans-serif; color:${sust.estado === 'incoherente' ? '#B91C1C' : '#555'};">${esc(AnexoSustituidos.nota(sust))}</span>` : '';
      return `<tr>
      <td>${i + 1}</td><td class="mono">${esc(u.serial || u.id)}${notaSust}</td>
      <td>${esc(u.modelo_label || u.modelo || '—')}</td>
      <td class="right">${u.tarifa_txt || t.txt}</td>
      <td>${u.propiedad === 'cliente' ? 'Del cliente' : 'C COMUNICA'}</td><td>☐</td></tr>`;
    };

    // El documento FIRMADO muestra el Anexo A CONGELADO (lo que el cliente
    // vio y firmó); lo asignado o cambiado DESPUÉS aparece aparte, como
    // registro informativo SIN firma — la firma jamás cubre lo no visto.
    const anexoFrozen = (frozen && Array.isArray(sFirma?.documento?.anexo) && sFirma.documento.anexo.length)
      ? sFirma.documento.anexo.map((x) => ({
          serial: x.serial, modelo_label: x.modelo,
          propiedad: x.propiedad === 'Del cliente' ? 'cliente' : 'cecomunica',
          tarifa_txt: (x.tarifa_mensual != null) ? money(x.tarifa_mensual) : null,
        }))
      : null;
    const fuente = anexoFrozen || unidades;
    $('aTotal').innerHTML = `${fuente.length} equipo(s)<br><span style="font-weight:400;color:#555;">${anexoFrozen ? 'al momento de la firma' : 'por serial'}</span>`;

    const filasA = fuente.map((u, i) => filaAnexo(u, i));
    // Filas en blanco para la verificación conjunta en sitio.
    const desde = fuente.length;
    for (let i = 0; i < (fuente.length ? 3 : 8); i++) {
      filasA.push(`<tr><td>${desde + i + 1}</td><td class="mono" style="color:#bbb;">____________</td>
        <td style="color:#bbb;">____________</td><td style="color:#bbb;">______</td>
        <td style="color:#bbb;">______</td><td>☐</td></tr>`);
    }
    if (!fuente.length) {
      filasA.unshift(`<tr><td colspan="6" style="color:#555; font-size:11px;">Sin seriales de
        bodega asignados a este contrato — filas en blanco para el levantamiento en verificación
        conjunta con EL CLIENTE:</td></tr>`);
    }
    $('tAnexoA').innerHTML = filasA.join('');

    // Radios cambiados ANTES de la firma (Zuleika, FETRATEDA 27-oct): el
    // sistema ya corrigió la lista (functions/src/lib/anexoSinFirmar.js) y
    // este documento sale bien; lo que hay que decir es que la copia que se
    // envió antes de esa fecha no sirve. Firmado o entregado, el aviso sobra.
    const cambiosAnexo = Array.isArray(c.anexo_cambios) ? c.anexo_cambios : [];
    if (!anexoFrozen && cambiosAnexo.length && c.estado === 'aprobado' && c.firmado !== true && !c.entrega_sin_firma) {
      const ult = cambiosAnexo[cambiosAnexo.length - 1];
      const fecha = ult.at_iso ? new Date(ult.at_iso).toLocaleDateString('es-PA', { day: '2-digit', month: 'long', year: 'numeric' }) : '';
      const pares = cambiosAnexo.map((x) => `${esc(x.sale)} → ${esc(x.entra)}`).join(', ');
      const av = $('avisoAnexoCambio');
      av.style.display = 'block';
      av.innerHTML = `<b>Los equipos de este contrato cambiaron antes de la firma</b>${fecha ? ` (${esc(fecha)})` : ''}: ${pares}.
        Este documento ya lista los radios correctos. Si el cliente tiene una copia impresa o un enlace de firma
        de antes de esa fecha, <b>no sirve</b>: imprime este y cámbiaselo${cambiosAnexo.some((x) => x.enlace_retirado) ? ', o genera un enlace nuevo desde la ficha (el anterior se retiró)' : ''}.`;
    }

    // Un radio que ya estaba en CECOMUNICA cuando se entregó su reemplazo no
    // puede salir en un papel para firmar: se bloquea la impresión (también
    // Ctrl+P, por CSS) y se dice qué serial y a quién avisar. Solo en el
    // Anexo VIVO — el congelado de la firma es lo que el cliente vio.
    const rotos = anexoFrozen ? [] : unidades.filter((u) => infoSust(u)?.estado === 'incoherente');
    if (rotos.length) {
      document.body.classList.add('no-imprimir');
      const av = $('avisoEstado');
      av.style.display = 'block';
      av.style.background = '#FEE2E2'; av.style.borderColor = '#DC2626'; av.style.color = '#991B1B';
      av.innerHTML = `<b>No imprimas este documento todavía.</b> El Anexo A lista
        ${rotos.length === 1 ? 'un radio que ya fue sustituido y que estaba' : `${rotos.length} radios que ya fueron sustituidos y que estaban`}
        en CECOMUNICA al hacer el cambio (${rotos.map((u) => esc(u.serial || u.id)).join(', ')}).
        Pídele a bodega que ${rotos.length === 1 ? 'lo saque' : 'los saque'} del contrato; al recargar, el documento sale correcto.`;
    }

    // Registro ACTUAL cuando difiere del firmado: informativo, sin firma —
    // los cambios constan en los anexos firmados que los originaron.
    if (anexoFrozen) {
      const setF = new Set(anexoFrozen.map((x) => String(x.serial)));
      const setC = new Set(unidades.map((u) => String(u.serial || u.id)));
      const difiere = setF.size !== setC.size || [...setC].some((s) => !setF.has(s));
      if (difiere) {
        const filasAct = unidades.map((u, i) => filaAnexo(u, i)).join('');
        document.getElementById('hojaAnexoA').insertAdjacentHTML('afterend', `
          <div class="hoja">
            <div class="cab" style="padding-bottom:8px;">
              <div style="font:700 12.5px Arial,sans-serif; color:var(--navy);">REGISTRO ACTUAL DE EQUIPOS — INFORMATIVO<br>
                <span style="font-weight:400; color:#555;">Contrato ${esc(numero)} · posterior a la firma</span></div>
            </div>
            <p style="font:11.5px/1.5 Arial,sans-serif; color:#555; margin:8px 0;">
              Este registro refleja los equipos y tarifas VIGENTES del contrato a la fecha de consulta.
              <b>No forma parte del documento firmado</b> (arriba, congelado tal como el cliente lo vio):
              cada cambio posterior consta en su propio anexo firmado.</p>
            <table>
              <thead><tr><th style="width:5%;">#</th><th>Serial</th><th>Modelo</th><th class="right">Tarifa/mes</th><th>Propiedad</th><th style="width:6%;"></th></tr></thead>
              <tbody>${filasAct}</tbody>
            </table>
          </div>`);
      }
    }

    // Resumen por modelo + valor de reposición (precio de venta del catálogo;
    // si el modelo no tiene, aplica el valor genérico del contrato: $200).
    const grupos = {};
    unidades.forEach((e) => {
      const k = e.modelo_label || e.modelo || '—';
      grupos[k] = grupos[k] || { ceco: 0, cli: 0, modelo_id: e.modelo_id || null };
      grupos[k][e.propiedad === 'cliente' ? 'cli' : 'ceco']++;
      if (!grupos[k].modelo_id && e.modelo_id) grupos[k].modelo_id = e.modelo_id;
    });
    let totC = 0; let totCli = 0;
    const filasR = Object.keys(grupos).sort().map((k) => {
      const g = grupos[k]; totC += g.ceco; totCli += g.cli;
      const m = g.modelo_id ? modelosMap[g.modelo_id] : null;
      // Precio de venta de la fila, o el de su modelo base (la -R rara vez lo
      // tiene); si nadie lo puso, el genérico del contrato ($200).
      const pv = (window.ModeloFamilia && g.modelo_id)
        ? ModeloFamilia.precioReferencia({ modelo_id: g.modelo_id, modelo: k }, 'precio_venta').valor
        : (Number(m?.precio_venta) > 0 ? Number(m.precio_venta) : null);
      const valor = g.ceco === 0 ? 'n/a (del cliente)'
        : `${money(pv || 200)} + ITBMS`;
      return `<tr><td>${esc(k)}</td><td class="right">${g.ceco || '—'}</td>
        <td class="right">${g.cli || '—'}</td><td class="right">${g.ceco + g.cli}</td>
        <td class="right">${valor}</td></tr>`;
    });
    filasR.push(`<tr><td style="font-weight:700;">TOTAL</td><td class="right" style="font-weight:700;">${totC}</td>
      <td class="right" style="font-weight:700;">${totCli}</td><td class="right" style="font-weight:700;">${totC + totCli}</td><td></td></tr>`);
    $('tResumenA').innerHTML = filasR.join('');

    $('doc').style.display = 'block';
  }

  // Mismo arranque que imprimir-contrato: los <script defer> ya cargaron los
  // servicios cuando corre este archivo (también defer, va de último).
  window.addEventListener('DOMContentLoaded', () => {
    cargar().catch((e) => {
      console.error(e);
      window.Toast?.show?.('No se pudo cargar el documento', 'bad');
    });
  });
})();

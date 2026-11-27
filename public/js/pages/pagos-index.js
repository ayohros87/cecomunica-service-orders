// @ts-nocheck
// Solicitudes de pago (pagos/index.html).
//
// Una sola lista para los tres que intervienen, con lo suyo arriba ("Me
// tocan"): contabilidad prepara y ENVÍA EN LOTE, quien revisa y quien aprueba
// marcan varias y las pasan juntas desde el teléfono, y contabilidad imprime
// las hojas para el Vo.Bo. del director y registra el pago.
//
// Se marcan con la casilla de cada tarjeta; abajo aparece la barra con lo que
// se puede hacer con las marcadas. Tocar la tarjeta abre la solicitud con su
// respaldo. Enlace de los correos: ?ver=mias · una solicitud: ?s=<id>.
(function () {
  const C = () => window.SolicitudesPago;
  const S = () => window.SolicitudesPagoService;
  const esc = (s) => FMT.esc(s);
  const $ = (id) => document.getElementById(id);
  const d = (n) => C().dinero(n);

  const FILTROS = [
    { id: 'borrador', label: 'Borradores', tono: 'neutro' },
    { id: 'revision', label: 'Por revisar', tono: 'aviso' },
    { id: 'aprobacion', label: 'Por aprobar', tono: 'aviso' },
    { id: 'aprobada', label: 'Por Vo.Bo.', tono: 'info' },
    { id: 'por_pagar', label: 'Por pagar', tono: 'info' },
    { id: 'hechas', label: 'Terminadas del mes', tono: 'listo' },
  ];
  // Lo que se hace con varias a la vez, en el orden de los botones.
  const EN_LOTE = ['imprimir', 'devolver', 'enviar', 'revisar', 'aprobar', 'vobo'];
  const BOTONES = {
    editar: { label: 'Corregir', icon: 'pencil' },
    anular: { label: 'Anular', danger: true },
    enviar: { label: 'Enviar a revisión', primary: true, icon: 'send' },
    revisar: { label: 'Dar por revisada', primary: true, icon: 'check' },
    aprobar: { label: 'Aprobar', primary: true, icon: 'check-check' },
    devolver: { label: 'Devolver', danger: true },
    imprimir: { label: 'Imprimir', icon: 'printer' },
    vobo: { label: 'Vo.Bo. recibido', primary: true, icon: 'stamp' },
    pagar: { label: 'Registrar el pago', primary: true, icon: 'banknote' },
  };

  let yo = null, cfg = null;
  let nombres = {};   // uid → nombre (administración)
  let admins = [];
  let todas = [];
  let filtro = 'mias';
  let mes = '';
  const sel = new Set();

  const ms = (t) => (t?.toMillis ? t.toMillis() : 0);
  const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const fCorta = (t) => { const x = t?.toDate ? t.toDate() : null; return x ? `${x.getDate()} ${MESES[x.getMonth()]}` : ''; };
  const fHora = (t) => { const x = t?.toDate ? t.toDate() : null; return x ? `${x.getDate()} ${MESES[x.getMonth()]}, ${x.toLocaleTimeString('es-PA', { hour: 'numeric', minute: '2-digit' })}` : ''; };
  const delMes = (s) => {
    const x = s.created_at?.toDate ? s.created_at.toDate() : null;
    return !!x && `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}` === mes;
  };
  const inicioDelMes = () => { const [y, m] = mes.split('-').map(Number); return new Date(y, m - 1, 1); };
  const suma = (lista) => lista.reduce((n, s) => n + Math.round((Number(s.monto) || 0) * 100), 0) / 100;
  const chip = (s) => { const e = C().ESTADOS[s.estado] || { label: s.estado, tono: 'neutro' }; return `<span class="bj-chip bj-chip--${e.tono}">${esc(e.label)}</span>`; };
  const fallo = (e) => { console.error('[pagos]', e); Toast.show(e?.message || 'No se pudo guardar.', 'bad'); };
  const iconos = (root) => { if (window.lucide?.createIcons) lucide.createIcons({ nodes: [root] }); };

  function deFiltro(id) {
    if (id === 'mias') return todas.filter(s => C().meToca(s, yo, cfg));
    if (id === 'hechas') return todas.filter(s => ['pagada', 'anulada'].includes(s.estado) && delMes(s));
    return todas.filter(s => s.estado === id);
  }
  // Lo urgente arriba; después lo que más lleva esperando.
  const visibles = () => {
    const lista = deFiltro(filtro);
    return filtro === 'hechas' ? lista : [...lista].sort((a, b) => (b.urgente === true) - (a.urgente === true) || ms(a.created_at) - ms(b.created_at));
  };
  const enLote = (s) => C().acciones(s, yo, cfg).filter(a => EN_LOTE.includes(a));
  const marcadas = () => todas.filter(s => sel.has(s.id));

  // ── Lista ───────────────────────────────────────────────────────────────
  function tarjeta(s) {
    const sub = [s.numero, C().MEDIANTE[s.mediante], s.lote, fCorta(s.created_at)].filter(Boolean).map(esc).join(' · ');
    const espera = C().esperaA(s, cfg, nombres);
    const marcable = enLote(s).length > 0;
    return `<div class="sp-card${sel.has(s.id) ? ' is-on' : ''}" data-sp-id="${esc(s.id)}">
      ${marcable ? `<label class="sp-check" title="Marcar para hacerlo junto con otras"><input type="checkbox" data-sp-sel="${esc(s.id)}"${sel.has(s.id) ? ' checked' : ''} aria-label="Marcar ${esc(s.numero || '')}"></label>` : '<span class="sp-check"></span>'}
      <button type="button" class="sp-card-b" data-sp-abrir="${esc(s.id)}">
        <span class="cm-card-monto">${d(s.monto)}</span>
        <span class="cm-card-main">
          <span class="cm-card-quien">${esc(s.beneficiario || '')}</span>
          <b>${esc(s.concepto || '')}</b>
          <span class="cm-card-sub">${sub}</span>
          ${espera ? `<span class="cm-card-espera${s.devolucion && s.estado === 'borrador' ? ' sp-devuelta' : ''}">${esc(espera)}</span>` : ''}
        </span>
        <span class="sp-chips">${s.urgente ? '<span class="bj-chip bj-chip--alerta">Urgente</span>' : ''}${chip(s)}</span>
      </button>
    </div>`;
  }

  function pintarFiltros() {
    const items = [{ id: 'mias', label: 'Me tocan', n: deFiltro('mias').length, all: true, active: filtro === 'mias' },
      ...FILTROS.map(f => ({ id: f.id, label: f.label, n: deFiltro(f.id).length, tono: f.tono, active: filtro === f.id }))];
    $('spFiltros').innerHTML = items.map(Bandeja.filtro).join('');
  }

  function pintarAviso() {
    const el = $('spAviso');
    if (C().configLista(cfg)) { el.hidden = true; return; }
    el.hidden = false;
    // El texto en un solo <span>: el aviso es flex y si no cada trozo queda como una pieza aparte.
    el.innerHTML = `<span>Falta decir <b>quién revisa y quién aprueba</b>: sin eso no se puede enviar nada.${yo.rol === 'administrador' ? '' : ' Lo fija administración.'}</span>
      ${yo.rol === 'administrador' ? '<button type="button" class="btn btn-ghost btn-sm" data-sp-config>Configurar</button>' : ''}`;
  }

  function pintarLista() {
    const lista = visibles();
    const marcables = lista.filter(s => enLote(s).length);
    $('spLista').innerHTML = (marcables.length > 1
      ? `<div class="sp-todas"><button type="button" class="btn btn-ghost btn-sm" data-sp-todas>${marcables.every(s => sel.has(s.id)) ? 'Desmarcar todas' : `Marcar las ${marcables.length}`}</button>
          <span>${lista.length} ${lista.length === 1 ? 'solicitud' : 'solicitudes'} · ${d(suma(lista))}</span></div>` : '')
      + (lista.length ? lista.map(tarjeta).join('')
        : Bandeja.vacio(filtro === 'mias' ? 'Nada espera por ti.' : (filtro === 'hechas' ? 'Nada terminado este mes.' : 'Nada en este paso.')));
    iconos($('spLista'));
  }

  // La barra de abajo: qué se puede hacer con TODAS las marcadas.
  function pintarBarra() {
    const lista = marcadas();
    const barra = $('spBarra');
    document.body.classList.toggle('sp-con-barra', lista.length > 0);
    if (!lista.length) { barra.hidden = true; return; }
    const comunes = EN_LOTE.filter(a => lista.every(s => C().acciones(s, yo, cfg).includes(a)));
    barra.hidden = false;
    barra.innerHTML = `<span class="sp-barra-n"><b>${lista.length}</b> ${lista.length === 1 ? 'marcada' : 'marcadas'} · <b>${d(suma(lista))}</b></span>
      <span class="sp-barra-b">
        <button type="button" class="btn btn-ghost btn-sm" data-sp-lote="limpiar">Quitar marcas</button>
        ${comunes.length ? comunes.map(a => `<button type="button" class="btn ${BOTONES[a].primary ? 'btn-primary' : BOTONES[a].danger ? 'btn-danger' : 'btn-ghost'} btn-sm" data-sp-lote="${a}"><i data-lucide="${BOTONES[a].icon || 'x'}"></i> ${esc(BOTONES[a].label)}</button>`).join('')
          : '<span class="sp-barra-no">Están en pasos distintos: marca solo las de un mismo paso.</span>'}
      </span>`;
    iconos(barra);
  }

  function pintar() { pintarAviso(); pintarFiltros(); pintarLista(); pintarBarra(); }

  async function cargar() {
    try {
      todas = await S().lista({ desde: inicioDelMes() });
      for (const id of [...sel]) if (!todas.some(s => s.id === id)) sel.delete(id);
      pintar();
    } catch (e) {
      console.error('[pagos] cargar:', e);
      $('spLista').innerHTML = `<div class="cm-vacio">No se pudo cargar. Revisa la conexión y recarga.</div>`;
    }
  }

  // ── Acciones (una o varias) ─────────────────────────────────────────────
  const hojasDe = (lista) => lista.map(s => C().hoja(s, cfg, { hoy: FMT.hoyISOPanama() }));
  const cuantas = (lista) => (lista.length === 1 ? `${lista[0].numero} (${d(lista[0].monto)})` : `${lista.length} solicitudes (${d(suma(lista))})`);

  // Devuelve true si algo cambió.
  async function hacer(accion, lista) {
    const ids = lista.map(s => s.id);
    try {
      switch (accion) {
        case 'imprimir':
          // En el orden de su número, que es como se arma el paquete para firmar.
          SolicitudHoja.abrir(hojasDe([...lista].sort((a, b) => String(a.numero).localeCompare(String(b.numero)))), { por: yo.nombre });
          return false;
        case 'enviar': {
          if (!C().configLista(cfg)) { Toast.show('Falta decir quién revisa y quién aprueba.', 'warn'); return false; }
          const res = await Modal.sheet({
            title: 'Enviar a revisión', icon: 'send', size: 'sm',
            html: `<div class="cm-form">
              <p class="cm-aviso cm-aviso--info">Envías <b>${esc(cuantas(lista))}</b> en un solo lote. A ${esc(nombres[cfg.revisor_uid] || 'quien revisa')} le llega <b>un correo</b> con todas; después pasan a ${esc(nombres[cfg.aprobador_uid] || 'quien aprueba')}.</p>
              <label class="sp-urgente"><input type="checkbox" id="spUrgente"> <span><b>Es urgente</b><small>El correo sale marcado URGENTE. Úsalo solo cuando no puede esperar al próximo lote.</small></span></label>
            </div>`,
            buttons: [{ action: 'cancelar', label: 'Cancelar' }, { action: 'ok', label: 'Enviar', primary: true, icon: 'send' }],
            async onAction(action, root) {
              if (action !== 'ok') return action;
              const btn = root.querySelector('[data-sheet-action="ok"]');
              btn.disabled = true;
              try { return await S().llamar('enviar', { ids, urgente: root.querySelector('#spUrgente').checked }); }
              catch (e) { fallo(e); btn.disabled = false; return false; }
            },
          });
          if (!res || res === 'cancelar') return false;
          Toast.show(`Lote ${res.lote} enviado: ${res.n} ${res.n === 1 ? 'solicitud' : 'solicitudes'} a revisión.`, 'ok');
          return true;
        }
        case 'revisar':
        case 'aprobar': {
          const ok = await Modal.confirm({
            title: accion === 'revisar' ? 'Dar por revisadas' : 'Aprobar',
            message: accion === 'revisar'
              ? `¿Revisaste ${esc(cuantas(lista))}? Pasan a la aprobación de ${esc(nombres[cfg.aprobador_uid] || 'quien aprueba')}.`
              : `¿Apruebas ${esc(cuantas(lista))}? Contabilidad las imprime para el Vo.Bo.`,
            confirmLabel: accion === 'revisar' ? 'Revisadas' : 'Aprobar',
          });
          if (!ok) return false;
          const r = await S().llamar(accion, { ids });
          Toast.show(accion === 'revisar' ? `${r.n} ${r.n === 1 ? 'revisada' : 'revisadas'}. Ya le avisamos a quien aprueba.` : `${r.n} ${r.n === 1 ? 'aprobada' : 'aprobadas'}. Ya le avisamos a contabilidad.`, 'ok');
          return true;
        }
        case 'devolver': {
          const m = await Modal.prompt({ title: 'Devolver a contabilidad', message: `¿Qué hay que corregir en ${esc(cuantas(lista))}? Le llega por correo a quien la preparó.`,
            placeholder: 'Ej.: falta la orden de compra', confirmLabel: 'Devolver', multiline: true });
          if (m == null) return false;
          if (String(m).trim().length < 3) { Toast.show('Escribe qué hay que corregir.', 'warn'); return false; }
          await S().llamar('devolver', { ids, motivo: m });
          Toast.show('Devuelta a contabilidad.', 'ok');
          return true;
        }
        case 'vobo': {
          const ok = await Modal.confirm({ title: 'Vo.Bo. recibido', message: `¿${esc(cuantas(lista))} ya ${lista.length === 1 ? 'tiene' : 'tienen'} la firma del Vo.Bo. en el papel? ${lista.length === 1 ? 'Queda lista' : 'Quedan listas'} para pagar.`, confirmLabel: 'Sí, ya firmó' });
          if (!ok) return false;
          await S().llamar('vobo', { ids });
          Toast.show('Anotado: lista para pagar.', 'ok');
          return true;
        }
        case 'anular': {
          const s = lista[0];
          const ok = await Modal.confirm({ title: 'Anular la solicitud', message: `¿Anular ${esc(s.numero || '')} — ${esc(s.beneficiario || '')} ${d(s.monto)}? No se puede deshacer.`, danger: true, confirmLabel: 'Anular' });
          if (!ok) return false;
          await S().llamar('anular', { id: s.id });
          Toast.show('Anulada.', 'ok');
          return true;
        }
        case 'editar': return !!(await formulario(lista[0]));
        case 'pagar': return !!(await hojaPagar(lista[0]));
        default: return false;
      }
    } catch (e) { fallo(e); await cargar(); return false; }
  }

  // ── Adjuntos ────────────────────────────────────────────────────────────
  function cargarAdjuntos(cont, adjuntos) {
    (adjuntos || []).forEach((r, i) => {
      const a = document.createElement('a');
      a.className = 'cm-recibo'; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Cargando…';
      cont.appendChild(a);
      S().urlAdjunto(r.path).then((url) => {
        a.href = url;
        if (r.tipo === 'application/pdf') { a.classList.add('is-pdf'); a.textContent = r.nombre || `Adjunto ${i + 1} (PDF)`; }
        else { a.textContent = ''; const img = new Image(); img.alt = `Adjunto ${i + 1}`; img.loading = 'lazy'; img.src = url; a.appendChild(img); }
      }).catch(() => { a.textContent = 'No se pudo cargar el adjunto'; a.classList.add('is-error'); });
    });
  }

  // ── Detalle ─────────────────────────────────────────────────────────────
  const dato = (k, v) => (v ? `<div class="cm-dato"><dt>${esc(k)}</dt><dd>${v}</dd></div>` : '');
  const firmaTxt = (f) => (f ? `${esc(f.por_nombre || '')}, ${fHora(f.at)}` : '');

  function detalleHtml(s) {
    const cajas = [];
    if (s.estado === 'borrador' && s.devolucion) {
      cajas.push(`<div class="cm-caja cm-caja--mal"><b>Devuelta por ${esc(s.devolucion.por_nombre || '')}</b><br>${esc(s.devolucion.motivo || '')}</div>`);
    }
    if (s.estado === 'aprobada') {
      cajas.push(`<div class="cm-caja">Ya está revisada y aprobada. <b>Imprímela</b> y llévala al Vo.Bo. de ${esc(C().voboDe(s, cfg) || 'dirección')}; cuando firme, anota "Vo.Bo. recibido".</div>`);
    }
    const facturas = (s.facturas || []).length ? `<table class="sp-tabla"><thead><tr><th>Factura</th><th>Descripción</th><th class="num">Monto</th></tr></thead><tbody>
      ${s.facturas.map(x => `<tr><td>${esc(x.numero || '—')}</td><td>${esc(x.descripcion || '')}</td><td class="num">${d(x.monto)}</td></tr>`).join('')}</tbody></table>` : '';
    const origen = s.origen ? `Caja menuda · ${esc(s.origen.numero || '')}` : '';
    const hist = (s.historial || []).map(h =>
      `<li><b>${esc(h.accion || '')}</b> · ${esc(h.por_nombre || '')} <span>${fHora(h.at)}</span>${h.nota ? `<em>${esc(h.nota)}</em>` : ''}</li>`).join('');
    return `<div class="cm-det" data-sp-det="${esc(s.id)}">
      <div class="cm-det-top">
        <span class="cm-det-monto">${d(s.monto)}</span>
        <span>${s.urgente ? '<span class="bj-chip bj-chip--alerta">Urgente</span> ' : ''}${chip(s)}<small>${esc([s.numero, C().MEDIANTE[s.mediante], s.lote].filter(Boolean).join(' · '))}</small></span>
      </div>
      ${cajas.join('')}
      <dl class="cm-datos">
        ${dato('Páguese a', esc(s.beneficiario))}
        ${dato('Concepto', esc(s.concepto))}
        ${dato('Mes que se paga', esc(s.mes))}
        ${dato('Solicitado por', esc(s.solicitado_por))}
        ${dato('Viene de', origen)}
        ${(s.consta || []).map(c => dato(c.que, `${esc(c.por || '')}${c.fecha ? `, ${esc(c.fecha.split('-').reverse().join('/'))}` : ''}`)).join('')}
        ${dato('Preparó', firmaTxt(s.preparado))}
        ${dato('Revisó', firmaTxt(s.revision))}
        ${dato('Aprobó', firmaTxt(s.aprobacion))}
        ${s.vobo ? dato('Vo.Bo.', `${esc(s.vobo.firmante || '')} (en papel) · lo anotó ${firmaTxt(s.vobo)}`) : ''}
        ${s.pago ? dato('Pagada', `${esc(C().MEDIANTE[s.pago.metodo] || '')} ${esc(s.pago.referencia || '')} · ${esc((s.pago.fecha || '').split('-').reverse().join('/'))} · ${esc(s.pago.por_nombre || '')}`) : ''}
      </dl>
      ${facturas}
      ${(s.recibos || []).length ? `<p class="form-hint" style="margin:0;">Lleva ${s.recibos.length} recibos de caja menuda: salen en la hoja impresa.</p>` : ''}
      <div class="cm-recibos" data-sp-adjuntos>${(s.adjuntos || []).length || s.pago?.comprobante ? '' : '<p class="cm-sin-recibo">Sin adjuntos.</p>'}</div>
      <details class="cm-hist"><summary>Historial</summary><ul>${hist}</ul></details>
    </div>`;
  }

  async function abrir(s) {
    const acciones = C().acciones(s, yo, cfg);
    const orden = [...acciones].sort((a, b) => (BOTONES[a].primary ? 1 : 0) - (BOTONES[b].primary ? 1 : 0));
    let pendiente = null; // lo que se hace al cerrarse esta hoja (abre otra)
    const res = await Modal.sheet({
      title: `Solicitud de pago ${s.numero || ''}`, icon: 'file-check', size: 'md', html: detalleHtml(s),
      buttons: orden.map(a => ({ action: a, ...BOTONES[a] })),
      onMount(root) { cargarAdjuntos(root.querySelector('[data-sp-adjuntos]'), [...(s.adjuntos || []), ...(s.pago?.comprobante ? [s.pago.comprobante] : [])]); },
      async onAction(action) {
        if (action === 'imprimir') { hacer('imprimir', [s]); return false; }
        pendiente = action;
        return 'seguir';
      },
    });
    if (res !== 'seguir' || !pendiente) return;
    if (await hacer(pendiente, [s])) await cargar();
  }

  // ── Preparar o corregir ─────────────────────────────────────────────────
  async function formulario(previo = null) {
    const f = previo
      ? { beneficiario: previo.beneficiario || '', monto: previo.monto, mediante: previo.mediante, concepto: previo.concepto || '', mes: previo.mes || '',
          solicitado_por: previo.solicitado_por || '', facturas: (previo.facturas || []).map(x => ({ ...x })), adjuntos: [...(previo.adjuntos || [])] }
      : { beneficiario: '', monto: '', mediante: 'ach', concepto: '', mes: '', solicitado_por: '', facturas: [], adjuntos: [] };
    const fijo = !!previo?.origen; // nació de caja menuda: el monto y el concepto son los del gasto
    const dis = fijo ? ' disabled' : '';
    const filaFactura = (x = {}) => `<div class="sp-fac">
        <input type="text" class="form-input" data-fac="numero" placeholder="N.º de factura" maxlength="40" value="${esc(x.numero || '')}"${dis}>
        <input type="text" class="form-input" data-fac="descripcion" placeholder="Descripción" maxlength="200" value="${esc(x.descripcion || '')}"${dis}>
        <input type="text" inputmode="decimal" class="form-input" data-fac="monto" placeholder="0.00" value="${x.monto != null && x.monto !== '' ? esc(x.monto) : ''}"${dis}>
        ${fijo ? '' : '<button type="button" class="sp-fac-x" data-fac-quitar aria-label="Quitar factura">×</button>'}</div>`;
    const html = `<div class="cm-form">
      ${fijo ? `<p class="cm-aviso cm-aviso--info">Viene de caja menuda (${esc(previo.origen.numero || '')}): el monto y el concepto son los del gasto. Aquí completas el mes y los adjuntos.</p>` : ''}
      <label class="cm-campo"><span>Páguese a la orden de</span>
        <input type="text" id="spBenef" class="form-input" maxlength="120" placeholder="Proveedor o persona" value="${esc(f.beneficiario)}"${dis}></label>
      <div class="cm-seg" role="radiogroup" aria-label="Mediante">
        ${Object.entries(C().MEDIANTE).map(([k, v]) => `<button type="button" class="cm-seg-btn${f.mediante === k ? ' is-on' : ''}" data-sp-med="${k}"${dis}><b>${esc(v === 'CHEQUE' ? 'Cheque' : v)}</b></button>`).join('')}
      </div>
      <label class="cm-campo"><span>En concepto de</span>
        <input type="text" id="spConcepto" class="form-input" maxlength="300" placeholder="Ej.: alquiler de oficina 5A, noviembre" value="${esc(f.concepto)}"${dis}></label>
      <div class="cm-campo"><span>Facturas que se pagan <em>(si son varias, una por línea)</em></span>
        <div id="spFacs">${f.facturas.map(filaFactura).join('')}</div>
        ${fijo ? '' : '<button type="button" class="btn btn-ghost btn-sm" id="spFacMas" style="align-self:flex-start;"><i data-lucide="plus"></i> Agregar factura</button>'}</div>
      <div class="cm-dos">
        <label class="cm-campo cm-campo--monto"><span>Monto a pagar</span>
          <span class="cm-monto-in"><i>$</i><input type="text" inputmode="decimal" id="spMonto" class="form-input" placeholder="0.00" value="${esc(f.monto)}" autocomplete="off"${dis}></span></label>
        <label class="cm-campo"><span>Mes que se paga <em>(opcional)</em></span>
          <input type="month" id="spMes" class="form-input" value="${esc(f.mes)}"></label>
      </div>
      <label class="cm-campo"><span>Solicitado por <em>(si no es contabilidad)</em></span>
        <input type="text" id="spSolicita" class="form-input" maxlength="80" value="${esc(f.solicitado_por)}"${dis}></label>
      <div class="cm-campo"><span>Factura y respaldo <em>(PDF o foto)</em></span>
        <div class="cm-fotos-lista" id="spAdj"></div>
        <label class="btn btn-ghost cm-foto-btn" style="align-self:flex-start;"><i data-lucide="paperclip"></i> Adjuntar
          <input type="file" accept="image/*,application/pdf" hidden id="spAdjFile"></label></div>
    </div>`;
    let subiendo = 0;
    const leerFacs = (root) => [...root.querySelectorAll('.sp-fac')].map(r => ({
      numero: r.querySelector('[data-fac="numero"]').value, descripcion: r.querySelector('[data-fac="descripcion"]').value, monto: r.querySelector('[data-fac="monto"]').value,
    })).filter(x => x.numero.trim() || x.descripcion.trim() || String(x.monto).trim());
    const res = await Modal.sheet({
      title: previo ? `Corregir ${previo.numero || ''}` : 'Nueva solicitud de pago', icon: 'file-check', size: 'md', html,
      buttons: [{ action: 'cancelar', label: 'Cancelar' }, { action: 'ok', label: previo ? 'Guardar' : 'Guardar borrador', primary: true }],
      onMount(root) {
        const pintarAdj = () => {
          root.querySelector('#spAdj').innerHTML = f.adjuntos.map((r, i) =>
            `<span class="cm-foto-chip"><i data-lucide="${r.tipo === 'application/pdf' ? 'file-text' : 'paperclip'}"></i>
              ${esc(r.nombre || `Adjunto ${i + 1}`)}<button type="button" data-adj-quitar="${i}" aria-label="Quitar">×</button></span>`).join('')
            + (subiendo ? '<span class="cm-foto-chip is-subiendo">Subiendo…</span>' : '');
          iconos(root.querySelector('#spAdj'));
        };
        // Con facturas detalladas, el monto es su suma.
        const sumar = () => {
          const facs = leerFacs(root);
          if (!facs.length || fijo) return;
          const t = facs.reduce((n, x) => n + Math.round((C().num(x.monto) || 0) * 100), 0) / 100;
          root.querySelector('#spMonto').value = t ? t.toFixed(2) : '';
        };
        root.addEventListener('click', (e) => {
          const m = e.target.closest('[data-sp-med]');
          if (m && !m.disabled) { f.mediante = m.dataset.spMed; root.querySelectorAll('[data-sp-med]').forEach(b => b.classList.toggle('is-on', b === m)); return; }
          if (e.target.closest('#spFacMas')) { root.querySelector('#spFacs').insertAdjacentHTML('beforeend', filaFactura()); return; }
          const q = e.target.closest('[data-fac-quitar]');
          if (q) { q.closest('.sp-fac').remove(); sumar(); return; }
          const a = e.target.closest('[data-adj-quitar]');
          if (a) { f.adjuntos.splice(Number(a.dataset.adjQuitar), 1); pintarAdj(); }
        });
        root.addEventListener('input', (e) => { if (e.target.matches('[data-fac="monto"]')) sumar(); });
        root.querySelector('#spAdjFile').addEventListener('change', async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          if (f.adjuntos.length >= C().MAX_ADJUNTOS) { Toast.show(`Máximo ${C().MAX_ADJUNTOS} adjuntos.`, 'warn'); return; }
          subiendo++; pintarAdj();
          try { f.adjuntos.push(await S().subirAdjunto(file)); }
          catch (err) { fallo(err); }
          finally { subiendo--; pintarAdj(); }
        });
        pintarAdj();
      },
      async onAction(action, root) {
        if (action !== 'ok') return action;
        if (subiendo) { Toast.show('Espera a que termine de subir el adjunto.', 'warn'); return false; }
        const datos = { ...f, beneficiario: root.querySelector('#spBenef').value, monto: root.querySelector('#spMonto').value,
          concepto: root.querySelector('#spConcepto').value, mes: root.querySelector('#spMes').value,
          solicitado_por: root.querySelector('#spSolicita').value, facturas: leerFacs(root) };
        const errores = C().validar(datos);
        if (errores.length) { Toast.show(errores[0], 'warn'); return false; }
        const btn = root.querySelector('[data-sheet-action="ok"]');
        btn.disabled = true;
        try { return await S().llamar('guardar', { id: previo?.id, datos: C().contenido(datos) }); }
        catch (e) { fallo(e); btn.disabled = false; return false; }
      },
    });
    if (!res || res === 'cancelar') return null;
    Toast.show(previo ? `${res.numero} corregida.` : `${res.numero} guardada como borrador. Márcala junto con las demás y envía el lote.`, 'ok');
    return res;
  }

  // ── Registrar el pago ───────────────────────────────────────────────────
  async function hojaPagar(s) {
    let cp = null, subiendo = false;
    const cheque = s.mediante === 'cheque';
    const res = await Modal.sheet({
      title: `Registrar el pago de ${s.numero || ''}`, icon: 'banknote', size: 'sm',
      html: `<div class="cm-form">
        <p class="cm-aviso cm-aviso--info">${esc(s.beneficiario || '')} · <b>${d(s.monto)}</b> por ${esc(cheque ? 'cheque' : 'ACH')}.</p>
        <label class="cm-campo"><span>Fecha del pago</span>
          <input type="date" id="spPagoFecha" class="form-input" max="${FMT.hoyISOPanama()}" value="${FMT.hoyISOPanama()}"></label>
        <label class="cm-campo"><span>${cheque ? 'Número del cheque' : 'Número de transacción del banco'}</span>
          <input type="text" id="spPagoRef" class="form-input" maxlength="60" autocomplete="off"></label>
        <div class="cm-campo"><span>Comprobante <em>(opcional)</em></span>
          <div class="cm-fotos-lista" id="spPagoCp"></div>
          <label class="btn btn-ghost cm-foto-btn" style="align-self:flex-start;"><i data-lucide="paperclip"></i> Adjuntar comprobante
            <input type="file" accept="image/*,application/pdf" hidden id="spPagoFile"></label></div>
      </div>`,
      buttons: [{ action: 'cancelar', label: 'Cancelar' }, { action: 'ok', label: 'Registrar', primary: true }],
      onMount(root) {
        root.querySelector('#spPagoFile').addEventListener('change', async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          const cont = root.querySelector('#spPagoCp');
          subiendo = true; cont.innerHTML = '<span class="cm-foto-chip is-subiendo">Subiendo…</span>';
          try { cp = await S().subirAdjunto(file); cont.innerHTML = `<span class="cm-foto-chip">${esc(cp.nombre || 'Comprobante')}</span>`; }
          catch (err) { cont.innerHTML = ''; fallo(err); }
          finally { subiendo = false; }
        });
      },
      async onAction(action, root) {
        if (action !== 'ok') return action;
        if (subiendo) { Toast.show('Espera a que termine de subir el comprobante.', 'warn'); return false; }
        const referencia = root.querySelector('#spPagoRef').value.trim();
        if (!referencia) { Toast.show(cheque ? 'Escribe el número del cheque.' : 'Escribe el número de transacción del banco.', 'warn'); return false; }
        const btn = root.querySelector('[data-sheet-action="ok"]');
        btn.disabled = true;
        try { return await S().llamar('pagar', { id: s.id, fecha: root.querySelector('#spPagoFecha').value, referencia, comprobante: cp }); }
        catch (e) { fallo(e); btn.disabled = false; return false; }
      },
    });
    if (!res || res === 'cancelar') return null;
    Toast.show(`${res.numero} pagada.`, 'ok');
    return res;
  }

  // ── Quién revisa, quién aprueba, quién pone el Vo.Bo. ───────────────────
  async function configurar() {
    const opciones = (uid) => `<option value="">Elige…</option>${admins.map(a => `<option value="${esc(a.uid)}"${a.uid === uid ? ' selected' : ''}>${esc(a.nombre)}</option>`).join('')}`;
    const campo = (id, label, v, ayuda) => `<label class="cm-campo"><span>${label}</span>
      <input type="text" id="${id}" class="form-input" value="${esc(v)}">${ayuda ? `<small class="form-hint">${ayuda}</small>` : ''}</label>`;
    const res = await Modal.sheet({
      title: 'Quién aprueba las solicitudes de pago', icon: 'settings-2', size: 'sm',
      html: `<div class="cm-form">
        <label class="cm-campo"><span>Revisa</span><select id="cfRevisor" class="form-input">${opciones(cfg.revisor_uid)}</select></label>
        <label class="cm-campo"><span>Aprueba</span><select id="cfAprobador" class="form-input">${opciones(cfg.aprobador_uid)}</select>
          <small class="form-hint">Tienen que ser dos personas distintas. A cada una le llega un correo cuando le toca.</small></label>
        ${campo('cfVobo', 'Vo.Bo. (en papel)', cfg.vobo_nombre)}
        ${campo('cfVoboDesde', 'Desde este monto ($) el Vo.Bo. cambia', cfg.vobo_mayor_desde)}
        ${campo('cfVoboMayor', 'Vo.Bo. de ese monto en adelante', cfg.vobo_mayor_nombre)}
      </div>`,
      buttons: [{ action: 'cancelar', label: 'Cancelar' }, { action: 'ok', label: 'Guardar', primary: true }],
      async onAction(action, root) {
        if (action !== 'ok') return action;
        const v = (id) => root.querySelector('#' + id).value;
        const nuevo = { revisor_uid: v('cfRevisor'), aprobador_uid: v('cfAprobador'), vobo_nombre: v('cfVobo'),
          vobo_mayor_desde: C().num(v('cfVoboDesde')), vobo_mayor_nombre: v('cfVoboMayor') };
        if (!nuevo.revisor_uid || !nuevo.aprobador_uid) { Toast.show('Elige quién revisa y quién aprueba.', 'warn'); return false; }
        if (nuevo.revisor_uid === nuevo.aprobador_uid) { Toast.show('Quien revisa y quien aprueba tienen que ser dos personas distintas.', 'warn'); return false; }
        if (!(nuevo.vobo_mayor_desde > 0)) { Toast.show('Escribe desde qué monto cambia el Vo.Bo.', 'warn'); return false; }
        try { cfg = await S().guardarConfig(nuevo); return 'hecho'; }
        catch (e) { console.error(e); Toast.show('No se pudo guardar.', 'bad'); return false; }
      },
    });
    if (res === 'hecho') { Toast.show('Guardado.', 'ok'); pintar(); }
  }

  // ── Excel del mes ───────────────────────────────────────────────────────
  // Las columnas que pidió Cheila para pasar los pagos a QuickBooks: fecha,
  // monto, número de factura y mes pagado, más quién firmó cada paso.
  async function excel() {
    const lista = todas.filter(delMes).sort((a, b) => ms(a.created_at) - ms(b.created_at));
    if (!lista.length) { Toast.show('No hay solicitudes en ese mes.', 'warn'); return; }
    try {
      const XLSX = await cargarXLSX();
      const f = (t) => (t?.toDate ? t.toDate().toLocaleDateString('es-PA') : '');
      const filas = lista.map(s => ({
        'N.º': s.numero || '',
        'Lote': s.lote || '',
        'Preparada el': f(s.created_at),
        'Beneficiario': s.beneficiario || '',
        'Concepto': s.concepto || '',
        'N.º de factura': (s.facturas || []).map(x => x.numero).filter(Boolean).join(', '),
        'Mes pagado': s.mes || '',
        'Monto': Number(s.monto) || 0,
        'Mediante': C().MEDIANTE[s.mediante] || '',
        'Estado': C().ESTADOS[s.estado]?.label || s.estado,
        'Urgente': s.urgente ? 'Sí' : '',
        'Preparó': s.preparado?.por_nombre || '',
        'Revisó': s.revision?.por_nombre || '',
        'Aprobó': s.aprobacion?.por_nombre || '',
        'Vo.Bo.': s.vobo?.firmante || '',
        'Fecha de pago': (s.pago?.fecha || '').split('-').reverse().join('/'),
        'Referencia del banco': s.pago?.referencia || '',
        'Viene de': s.origen?.numero || '',
      }));
      const ws = XLSX.utils.json_to_sheet(filas);
      ws['!cols'] = Object.keys(filas[0]).map(k => ({ wch: Math.max(12, k.length + 2) }));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Solicitudes de pago');
      XLSX.writeFile(wb, `solicitudes-de-pago-${mes}.xlsx`);
    } catch (e) { console.error(e); Toast.show(e.message || 'No se pudo generar el Excel.', 'bad'); }
  }

  document.addEventListener('DOMContentLoaded', () => {
    const hoy = new Date();
    mes = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}`;
    $('spMesVer').value = mes;
    $('spMesVer').addEventListener('change', () => { if (/^\d{4}-\d{2}$/.test($('spMesVer').value)) { mes = $('spMesVer').value; cargar(); } });
    $('spFiltros').addEventListener('click', (e) => {
      const b = e.target.closest('[data-f]');
      if (!b) return;
      filtro = b.dataset.f; sel.clear(); pintar();
    });
    $('spLista').addEventListener('change', (e) => {
      const c = e.target.closest('[data-sp-sel]');
      if (!c) return;
      if (c.checked) sel.add(c.dataset.spSel); else sel.delete(c.dataset.spSel);
      c.closest('.sp-card').classList.toggle('is-on', c.checked);
      pintarLista(); pintarBarra();
    });
    $('spLista').addEventListener('click', (e) => {
      if (e.target.closest('[data-sp-todas]')) {
        const marcables = visibles().filter(s => enLote(s).length);
        const todasOn = marcables.every(s => sel.has(s.id));
        for (const s of marcables) { if (todasOn) sel.delete(s.id); else sel.add(s.id); }
        pintarLista(); pintarBarra();
        return;
      }
      const b = e.target.closest('[data-sp-abrir]');
      if (!b) return;
      const s = todas.find(x => x.id === b.dataset.spAbrir);
      if (s) abrir(s);
    });
    $('spBarra').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-sp-lote]');
      if (!b) return;
      if (b.dataset.spLote === 'limpiar') { sel.clear(); pintarLista(); pintarBarra(); return; }
      b.disabled = true;
      try { if (await hacer(b.dataset.spLote, marcadas())) { sel.clear(); await cargar(); } }
      finally { b.disabled = false; }
    });
    $('spAviso').addEventListener('click', (e) => { if (e.target.closest('[data-sp-config]')) configurar(); });
    $('spNueva').addEventListener('click', async () => { if (await formulario()) { filtro = 'borrador'; await cargar(); } });
    $('spExcel').addEventListener('click', excel);
    $('spConfig').addEventListener('click', configurar);

    firebase.auth().onAuthStateChanged(async (user) => {
      if (!user) { window.location.href = '../login.html'; return; }
      try {
        const p = await Sesion.miPerfil(user);
        window.userRole = p.rol || '';
        if (!MODULOS.exigir(window.userRole, 'pagos')) return;
        yo = { uid: user.uid, rol: p.rol, nombre: p.nombre || user.displayName || '', email: user.email || '' };
        S().usar(yo);
        [cfg, admins] = await Promise.all([S().config(), S().administradores().catch(() => [])]);
        nombres = Object.fromEntries(admins.map(a => [a.uid, a.nombre]));
        $('spConfig').hidden = yo.rol !== 'administrador';
        const q = new URLSearchParams(location.search);
        if (FILTROS.some(f => f.id === q.get('ver'))) filtro = q.get('ver');
        await cargar();
        // Sin nada que me toque, mejor mostrar lo que hay en curso.
        if (filtro === 'mias' && !deFiltro('mias').length && !q.get('ver')) {
          const con = FILTROS.find(f => f.id !== 'hechas' && deFiltro(f.id).length);
          if (con) { filtro = con.id; pintar(); }
        }
        const s = q.get('s') && (todas.find(x => x.id === q.get('s')) || await S().get(q.get('s')).catch(() => null));
        if (s) abrir(s);
      } catch (e) {
        console.error('[pagos] arranque:', e);
        $('spLista').innerHTML = `<div class="cm-vacio">No se pudo cargar. Revisa la conexión y recarga.</div>`;
      }
    });
  });
})();

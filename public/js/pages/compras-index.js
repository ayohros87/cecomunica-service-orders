// @ts-nocheck
// Compras — órdenes de compra a proveedores (compras/index.html).
//
// Una sola lista para quien prepara y para quien aprueba, con lo suyo arriba
// ("Me tocan"). El recorrido: se prepara la orden (con el proveedor del
// maestro y sus condiciones ya puestas) → va a aprobación → se imprime y se
// le manda al proveedor → "Enviada al proveedor" (desde ahí bodega la ve, sin
// precios, en Almacén · Compras) → bodega anota lo que llega → se pide el
// pago, de una o de varias órdenes juntas, total o por abonos.
//
// Tocar una tarjeta abre la orden: en escritorio a la derecha de la lista, en
// el teléfono en una hoja. Las casillas sirven para hacer lo mismo con varias
// (enviar, aprobar, o pagar varias de un proveedor en UNA solicitud).
// Enlaces de los correos: ?ver=mias · una orden: ?o=<id>.
(function () {
  const C = () => window.Compras;
  const S = () => window.ComprasService;
  const esc = (s) => FMT.esc(s);
  const $ = (id) => document.getElementById(id);
  const d = (n, m) => C().dinero(n, m);

  const FILTROS = [
    { id: 'borrador', label: 'Borradores', tono: 'neutro' },
    { id: 'aprobacion', label: 'Por aprobar', tono: 'aviso' },
    { id: 'aprobada', label: 'Por enviar', title: 'Aprobadas: falta mandárselas al proveedor', tono: 'info' },
    { id: 'recibir', label: 'Por recibir', title: 'El proveedor ya las tiene; bodega espera la mercancía', tono: 'info' },
    { id: 'pagar', label: 'Por pagar', title: 'Con saldo pendiente', tono: 'aviso' },
    { id: 'hechas', label: 'Terminadas', title: 'Recibidas y pagadas, y anuladas, del mes elegido', tono: 'listo' },
  ];
  const CON_PAGO = ['enviada', 'parcial', 'recibida'];
  // Lo que se hace con varias a la vez.
  const EN_LOTE = ['enviar', 'aprobar', 'pagar'];
  const BOTONES = {
    editar: { label: 'Corregir', icon: 'pencil' },
    anular: { label: 'Anular', danger: true },
    enviar: { label: 'Enviar a aprobación', primary: true, icon: 'send' },
    aprobar: { label: 'Aprobar', primary: true, icon: 'check-check' },
    devolver: { label: 'Devolver', danger: true },
    previa: { label: 'Vista previa', icon: 'printer' },
    imprimir: { label: 'Imprimir la orden', icon: 'printer' },
    adjuntar: { label: 'Adjuntar', icon: 'paperclip' },
    enviada: { label: 'Enviada al proveedor', primary: true, icon: 'truck' },
    recibir: { label: 'Anotar lo que llegó', icon: 'package-check' },
    pagar: { label: 'Solicitar el pago', primary: true, icon: 'banknote' },
    cerrar: { label: 'Cerrar con lo que llegó' },
  };

  let yo = null, cfg = null;
  let nombres = {};
  let admins = [];
  let provs = [];
  let todas = [];
  let filtro = 'mias';
  let mes = '';
  const sel = new Set();
  let det = null;

  const ms = (t) => (t?.toMillis ? t.toMillis() : 0);
  const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const fHora = (t) => { const x = t?.toDate ? t.toDate() : null; return x ? `${x.getDate()} ${MESES[x.getMonth()]}, ${x.toLocaleTimeString('es-PA', { hour: 'numeric', minute: '2-digit' })}` : ''; };
  const delMes = (o) => String(o.fecha || '').slice(0, 7) === mes;
  const inicioDelMes = () => { const [y, m] = mes.split('-').map(Number); return new Date(y, m - 1, 1); };
  const chip = (o) => { const e = C().ESTADOS[o.estado] || { label: o.estado, tono: 'neutro' }; return `<span class="bj-chip bj-chip--${e.tono}">${esc(e.label)}</span>`; };
  const fallo = (e) => { console.error('[compras]', e); Toast.show(e?.message || 'No se pudo guardar.', 'bad'); };
  const iconos = (root) => { if (window.lucide?.createIcons) lucide.createIcons({ nodes: [root] }); };
  const prov = (o) => o.proveedor?.nombre || '';
  const terminada = (o) => o.estado === 'anulada' || (o.estado === 'recibida' && C().saldoDe(o) <= 0);

  // Lo que la pantalla ofrece además de lo que decide el dominio: ver cómo
  // queda impresa antes de aprobarla, y adjuntar (la callable lo admite
  // mientras la orden no esté anulada).
  function accionesDe(o) {
    const a = C().acciones(o, yo, cfg);
    if (['borrador', 'aprobacion'].includes(o.estado)) a.push('previa');
    if (o.estado !== 'anulada' && o.estado !== 'borrador') a.push('adjuntar');
    return a;
  }

  function deFiltro(id) {
    if (id === 'mias') return todas.filter(o => C().meToca(o, yo, cfg));
    if (id === 'recibir') return todas.filter(o => C().EN_CAMINO.includes(o.estado));
    if (id === 'pagar') return todas.filter(o => CON_PAGO.includes(o.estado) && C().saldoDe(o) > 0);
    if (id === 'hechas') return todas.filter(o => terminada(o) && delMes(o));
    return todas.filter(o => o.estado === id);
  }
  const visibles = () => {
    const lista = deFiltro(filtro);
    if (filtro === 'hechas') return lista;
    if (filtro === 'recibir') return [...lista].sort((a, b) => String(a.entrega_estimada || '9999').localeCompare(String(b.entrega_estimada || '9999')));
    return [...lista].sort((a, b) => ms(a.created_at) - ms(b.created_at));
  };
  const enLote = (o) => C().acciones(o, yo, cfg).filter(a => EN_LOTE.includes(a));
  const marcadas = () => todas.filter(o => sel.has(o.id));
  const mismoProveedor = (lista) => lista.every(o => prov(o) === prov(lista[0]) && (o.moneda || 'USD') === (lista[0].moneda || 'USD'));

  // "100 × NX3400K3S, 100 × KNB-57LAM y 1 más"
  function resumen(o) {
    const l = o.lineas || [];
    const txt = l.slice(0, 2).map(x => `${x.cantidad} × ${x.parte || x.descripcion || ''}`).join(', ');
    return l.length > 2 ? `${txt} y ${l.length - 2} más` : txt;
  }

  // ── Lista ───────────────────────────────────────────────────────────────
  function tarjeta(o) {
    const sub = [`OC ${o.numero || ''}`, C().TIPOS[o.tipo], C().dmy(o.fecha)].filter(Boolean).map(esc).join(' · ');
    const espera = C().esperaA(o, cfg, nombres);
    const pago = C().pagoTxt(o);
    const marcable = enLote(o).length > 0;
    const adj = (o.adjuntos || []).length;
    return `<div class="sp-card${sel.has(o.id) ? ' is-on' : ''}${det === o.id ? ' is-sel' : ''}" data-oc-id="${esc(o.id)}">
      ${marcable ? `<label class="sp-check" title="Marcar para hacerlo junto con otras"><input type="checkbox" data-oc-sel="${esc(o.id)}"${sel.has(o.id) ? ' checked' : ''} aria-label="Marcar ${esc(o.numero || '')}"></label>` : '<span class="sp-check"></span>'}
      <button type="button" class="sp-card-b" data-oc-abrir="${esc(o.id)}">
        <span class="cm-card-monto">${d(C().totalDe(o), o.moneda)}</span>
        <span class="cm-card-main">
          <span class="cm-card-quien">${esc(prov(o))}</span>
          <b>${esc(resumen(o))}</b>
          <span class="cm-card-sub">${sub}${adj ? ` · <span class="sp-clip" title="${adj} ${adj === 1 ? 'adjunto' : 'adjuntos'}"><i data-lucide="paperclip"></i>${adj}</span>` : ''}</span>
          ${espera ? `<span class="cm-card-espera${o.devolucion && o.estado === 'borrador' ? ' sp-devuelta' : ''}">${esc(espera)}</span>` : ''}
          ${pago ? `<span class="oc-pago">${esc(pago)}</span>` : ''}
        </span>
        <span class="sp-chips">${chip(o)}</span>
      </button>
    </div>`;
  }

  function pintarFiltros() {
    const items = [{ id: 'mias', label: 'Me tocan', n: deFiltro('mias').length, all: true, active: filtro === 'mias' },
      ...FILTROS.map(f => ({ id: f.id, label: f.label, title: f.title, n: deFiltro(f.id).length, tono: f.tono, active: filtro === f.id }))];
    $('ocFiltros').innerHTML = items.map(Bandeja.filtro).join('');
    $('ocMesGrupo').hidden = filtro !== 'hechas';
  }

  function pintarAviso() {
    const el = $('ocAviso');
    if (C().configLista(cfg)) { el.hidden = true; return; }
    el.hidden = false;
    el.innerHTML = `<span>Falta decir <b>quién aprueba</b> las órdenes de compra: sin eso no se puede enviar ninguna.${yo.rol === 'administrador' ? '' : ' Lo fija administración.'}</span>
      ${yo.rol === 'administrador' ? '<button type="button" class="btn btn-ghost btn-sm" data-oc-config>Configurar</button>' : ''}`;
  }

  const panelVisible = () => getComputedStyle($('ocDetalle')).display !== 'none';

  function pintarLista() {
    const lista = visibles();
    if (panelVisible()) { if (!lista.some(o => o.id === det)) det = lista[0]?.id || null; } else det = null;
    const marcables = lista.filter(o => enLote(o).length);
    $('ocLista').innerHTML = (marcables.length > 1
      ? `<div class="sp-todas"><button type="button" class="btn btn-ghost btn-sm" data-oc-todas>${marcables.every(o => sel.has(o.id)) ? 'Desmarcar todas' : `Marcar las ${marcables.length}`}</button>
          <span>${lista.length} ${lista.length === 1 ? 'orden' : 'órdenes'}</span></div>` : '')
      + (lista.length ? lista.map(tarjeta).join('')
        : Bandeja.vacio(filtro === 'mias' ? 'Nada espera por ti.' : (filtro === 'hechas' ? 'Nada terminado este mes.' : 'Nada en este paso.')));
    iconos($('ocLista'));
  }

  function pintarBarra() {
    const lista = marcadas();
    const barra = $('ocBarra');
    document.body.classList.toggle('sp-con-barra', lista.length > 0);
    if (!lista.length) { barra.hidden = true; return; }
    let comunes = EN_LOTE.filter(a => lista.every(o => C().acciones(o, yo, cfg).includes(a)));
    // Una solicitud de pago es para un solo proveedor.
    const pagoMezclado = comunes.includes('pagar') && !mismoProveedor(lista);
    if (pagoMezclado) comunes = comunes.filter(a => a !== 'pagar');
    const unaMoneda = lista.every(o => (o.moneda || 'USD') === (lista[0].moneda || 'USD'));
    const total = lista.reduce((n, o) => n + Math.round(C().totalDe(o) * 100), 0) / 100;
    barra.hidden = false;
    barra.innerHTML = `<span class="sp-barra-n"><b>${lista.length}</b> ${lista.length === 1 ? 'marcada' : 'marcadas'}${unaMoneda ? ` · <b>${d(total, lista[0].moneda)}</b>` : ''}</span>
      <span class="sp-barra-b">
        <button type="button" class="btn btn-ghost btn-sm" data-oc-lote="limpiar">Quitar marcas</button>
        ${comunes.length ? comunes.map(a => `<button type="button" class="btn ${BOTONES[a].primary ? 'btn-primary' : 'btn-ghost'} btn-sm" data-oc-lote="${a}"><i data-lucide="${BOTONES[a].icon}"></i> ${esc(a === 'pagar' && lista.length > 1 ? 'Una solicitud de pago para las ' + lista.length : BOTONES[a].label)}</button>`).join('')
          : `<span class="sp-barra-no">${pagoMezclado ? 'Para pagarlas juntas tienen que ser del mismo proveedor y la misma moneda.' : 'Están en pasos distintos: marca solo las de un mismo paso.'}</span>`}
      </span>`;
    iconos(barra);
  }

  const botonesHtml = (o) => {
    const orden = [...accionesDe(o)].sort((a, b) => (BOTONES[a].primary ? 1 : 0) - (BOTONES[b].primary ? 1 : 0));
    return orden.length ? `<div class="sp-acciones">${orden.map(a =>
      `<button type="button" class="btn ${BOTONES[a].danger ? 'btn-danger' : BOTONES[a].primary ? 'btn-primary' : 'btn-ghost'}" data-oc-accion="${a}">${BOTONES[a].icon ? `<i data-lucide="${BOTONES[a].icon}"></i> ` : ''}${esc(BOTONES[a].label)}</button>`).join('')}</div>` : '';
  };

  function pintarDetalle() {
    const cont = $('ocDetalle');
    if (!panelVisible()) { cont.innerHTML = ''; return; }
    const o = todas.find(x => x.id === det);
    if (!o) { cont.innerHTML = `<div class="sp-detalle-vacio">${visibles().length ? 'Elige una orden para verla completa.' : 'Aquí sale la orden con sus renglones, lo recibido y lo pagado.'}</div>`; return; }
    cont.innerHTML = detalleHtml(o) + botonesHtml(o);
    iconos(cont);
    cont.scrollTop = 0;
    cargarTodo(cont, o);
  }

  function pintar() { pintarAviso(); pintarFiltros(); pintarLista(); pintarDetalle(); pintarBarra(); }

  async function cargar() {
    try {
      todas = await S().lista({ desde: inicioDelMes() });
      for (const id of [...sel]) if (!todas.some(o => o.id === id)) sel.delete(id);
      pintar();
      if (window.Layout?.toca) Layout.toca().then(T => T.refrescar()).catch(() => {});
    } catch (e) {
      console.error('[compras] cargar:', e);
      $('ocLista').innerHTML = `<div class="cm-vacio">No se pudo cargar. Revisa la conexión y recarga.</div>`;
    }
  }

  // Los adjuntos de la orden y los de cada recepción (lo que fotografió bodega).
  function cargarTodo(root, o) {
    cargarAdjuntos(root.querySelector('[data-oc-adjuntos]'), o.adjuntos || []);
    (o.recepciones || []).forEach((r, i) => cargarAdjuntos(root.querySelector(`[data-oc-rec-adj="${i}"]`), r.adjuntos || []));
  }

  // ── Adjuntos (enlaces: la orden firmada, la cotización, la factura) ─────
  function cargarAdjuntos(cont, adjuntos) {
    if (!cont) return;
    (adjuntos || []).forEach((r, i) => {
      const a = document.createElement('a');
      a.className = 'cm-recibo'; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Cargando…';
      cont.appendChild(a);
      S().urlAdjunto(r.path).then((url) => {
        a.href = url;
        if (r.tipo === 'application/pdf') { a.classList.add('is-pdf'); a.textContent = r.nombre || `Adjunto ${i + 1} (PDF)`; }
        else { a.textContent = ''; const img = new Image(); img.alt = r.nombre || `Adjunto ${i + 1}`; img.loading = 'lazy'; img.src = url; a.appendChild(img); }
      }).catch(() => { a.textContent = 'No se pudo cargar el adjunto'; a.classList.add('is-error'); });
    });
  }

  // ── Detalle ─────────────────────────────────────────────────────────────
  const dato = (k, v) => (v ? `<div class="cm-dato"><dt>${esc(k)}</dt><dd>${v}</dd></div>` : '');
  const firmaTxt = (f) => (f ? `${esc(f.por_nombre || '')}, ${fHora(f.at)}` : '');
  const PAGO_ESTADO = { en_solicitud: 'En solicitud de pago', pagado: 'Pagado' };

  function detalleHtml(o) {
    const t = C().totales(o);
    const m = o.moneda;
    const cajas = [];
    if (o.estado === 'borrador' && o.devolucion) {
      cajas.push(`<div class="cm-caja cm-caja--mal"><b>Devuelta por ${esc(o.devolucion.por_nombre || '')}</b><br>${esc(o.devolucion.motivo || '')}</div>`);
    }
    if (o.estado === 'aprobada') {
      cajas.push(`<div class="cm-caja">Ya está aprobada. <b>Imprímela</b> (o guárdala en PDF) ${o.formato === 'hytera' ? ', fírmala ' : ' '}y mándasela al proveedor; después anota <b>"Enviada al proveedor"</b> para que bodega la espere.</div>`);
    }
    if (o.estado === 'anulada' && o.anulacion) {
      cajas.push(`<div class="cm-caja cm-caja--mal"><b>Anulada por ${esc(o.anulacion.por_nombre || '')}</b>${o.anulacion.motivo ? `<br>${esc(o.anulacion.motivo)}` : ''}</div>`);
    }
    if (o.cierre) cajas.push(`<div class="cm-caja"><b>Cerrada con mercancía pendiente</b> por ${esc(o.cierre.por_nombre || '')}: ${esc(o.cierre.motivo || '')}</div>`);
    const conRecibido = !['borrador', 'aprobacion', 'aprobada'].includes(o.estado);
    // El precio unitario con sus centavos (hasta 4 decimales en piezas chicas).
    const pu = (v) => (Number(v) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
    // Los totales van fuera de la tabla: en el teléfono la descripción baja
    // debajo del número de parte y la tabla queda en cuatro columnas.
    const tot = (label, monto, gran) => `<div${gran ? ' class="oc-gran"' : ''}><span>${label}</span><b>${monto}</b></div>`;
    const renglones = `<table class="sp-tabla oc-tabla"><thead><tr><th>Parte</th><th class="oc-col-desc">Descripción</th><th class="num">Pedido</th>${conRecibido ? '<th class="num">Llegó</th>' : ''}<th class="num">Precio</th><th class="num">Total</th></tr></thead><tbody>
      ${(o.lineas || []).map((l, i) => { const falta = C().pendienteDe(l); return `<tr><td><span class="oc-parte">${esc(l.parte || '—')}</span><small class="oc-desc-m">${esc(l.descripcion || '')}</small></td><td class="oc-col-desc">${esc(l.descripcion || '')}</td><td class="num">${esc(l.cantidad)}</td>
        ${conRecibido ? `<td class="num${falta ? ' oc-falta' : ' oc-ok'}">${esc(C().recibidoDe(l))}</td>` : ''}<td class="num">${pu(l.precio)}</td><td class="num">${d(t.lineas[i], m)}</td></tr>`; }).join('')}
    </tbody></table>
    <div class="oc-tots">
      ${tot('Subtotal', d(t.subtotal, m))}
      ${t.descuento ? tot('Descuento', '−' + d(t.descuento, m)) : ''}
      ${(o.cargos || []).map(c => tot(esc(c.concepto), d(c.monto, m))).join('')}
      ${t.itbms ? tot(`ITBMS ${esc(o.itbms_pct)}%`, d(t.itbms, m)) : ''}
      ${tot('Total', d(t.total, m), true)}
    </div>`;
    const pagos = (o.pagos || []).length ? `<h4 class="oc-h">Pagos</h4><table class="sp-tabla"><tbody>
      ${o.pagos.map(p => `<tr><td><a href="/pagos/index.html?s=${encodeURIComponent(p.sp_id || '')}">${esc(p.sp_numero || '')}</a></td>
        <td>${esc(PAGO_ESTADO[p.estado] || p.estado || '')}${p.fecha ? ` · ${esc(C().dmy(p.fecha))}` : ''}${p.referencia ? ` · ${esc(p.referencia)}` : ''}</td><td class="num">${d(p.monto, m)}</td></tr>`).join('')}
      <tr class="oc-tot"><td colspan="2">Pagado</td><td class="num">${d(C().pagadoDe(o), m)}</td></tr>
      <tr class="oc-tot oc-gran"><td colspan="2">Saldo</td><td class="num">${d(C().saldoDe(o), m)}</td></tr></tbody></table>` : '';
    const recepciones = (o.recepciones || []).length ? `<h4 class="oc-h">Lo que ha llegado</h4><div class="oc-recs">
      ${o.recepciones.map((r, i) => { const u = (r.lineas || []).reduce((n, x) => n + (x.cantidad || 0), 0); const nd = (r.diferencias || []).length; return `<div class="oc-rec-card">
        <span><b>${esc(r.numero || '')}</b> · ${esc(C().dmy(r.fecha))} · ${u} ${u === 1 ? 'unidad' : 'unidades'}${r.factura ? ` · factura ${esc(r.factura)}` : ''}
          <small>${esc(r.por_nombre || '')}${r.nota ? ` — ${esc(r.nota)}` : ''}</small>
          ${nd ? `<small class="oc-falta">${nd} ${nd === 1 ? 'diferencia' : 'diferencias'}: ${r.diferencias.map(x => esc(`${C().DIFERENCIAS[x.tipo] || ''}${x.cantidad ? ` (${x.cantidad})` : ''}: ${x.detalle}`)).join(' · ')}</small>` : ''}</span>
        <span class="oc-rec-b"><button type="button" class="btn btn-ghost btn-sm" data-oc-rec="${i}" data-que="constancia">Constancia</button>
          ${nd ? `<button type="button" class="btn btn-ghost btn-sm" data-oc-rec="${i}" data-que="diferencias">Informe de diferencias</button>` : ''}</span>
        <div class="cm-recibos" data-oc-rec-adj="${i}"></div>
      </div>`; }).join('')}</div>` : '';
    const hist = (o.historial || []).map(h =>
      `<li><b>${esc(h.accion || '')}</b> · ${esc(h.por_nombre || '')} <span>${fHora(h.at)}</span>${h.nota ? `<em>${esc(h.nota)}</em>` : ''}</li>`).join('');
    const p = o.proveedor || {};
    return `<div class="cm-det" data-oc-det="${esc(o.id)}">
      <div class="cm-det-top">
        <span class="cm-det-monto">${d(t.total, m)}</span>
        <span>${chip(o)}<small>${esc([`OC ${o.numero || ''}`, C().TIPOS[o.tipo], C().MONEDAS[m]?.papel].filter(Boolean).join(' · '))}</small></span>
      </div>
      ${cajas.join('')}
      <dl class="cm-datos">
        ${dato('Proveedor', `${esc(p.nombre || '')}${p.atencion ? ` · ${esc(p.atencion)}` : ''}${p.email ? ` · ${esc(p.email)}` : ''}`)}
        ${dato('Cotización', esc(o.cotizacion))}
        ${dato('N.º del proveedor', esc(o.numero_proveedor))}
        ${dato('Condiciones', esc([o.pago && `pago ${o.pago}`, o.precios && `precios ${o.precios}`, o.flete && `flete ${o.flete}`, o.tipo === 'internacional' ? (o.parciales ? 'admite entregas parciales' : 'sin entregas parciales') : ''].filter(Boolean).join(' · ')))}
        ${dato('Enviar a', esc(o.enviar_a).replace(/\n/g, '<br>'))}
        ${dato('Viaja', esc([C().TRANSPORTES[o.transporte], o.agente_carga].filter(Boolean).join(' · ')))}
        ${dato('Banco del proveedor', esc(o.banco).replace(/\n/g, '<br>'))}
        ${dato('Entrega estimada', esc(C().dmy(o.entrega_estimada)))}
        ${dato('Notas internas', esc(o.notas))}
        ${dato('Preparó', firmaTxt(o.preparado))}
        ${dato('Aprobó', firmaTxt(o.aprobacion))}
        ${dato('Enviada al proveedor', firmaTxt(o.enviada))}
        ${dato('Pago', esc(C().pagoTxt(o)))}
      </dl>
      ${renglones}
      ${recepciones}
      ${pagos}
      <div class="cm-recibos" data-oc-adjuntos>${(o.adjuntos || []).length ? '' : '<p class="cm-sin-recibo">Sin adjuntos.</p>'}</div>
      <details class="cm-hist"><summary>Historial</summary><ul>${hist}</ul></details>
    </div>`;
  }

  const paraBodega = (o) => ({ id: o.id, ...C().paraBodega(o) });
  function imprimirRecepcion(o, i, que) {
    const r = (o.recepciones || [])[i];
    if (!r) return;
    if (que === 'diferencias') CompraHoja.abrirDiferencias(C().informeDiferencias(o, r), { por: yo.nombre });
    else CompraHoja.abrirRecepcion(paraBodega(o), r, { por: yo.nombre });
  }

  async function abrir(o) {
    const orden = [...accionesDe(o)].sort((a, b) => (BOTONES[a].primary ? 1 : 0) - (BOTONES[b].primary ? 1 : 0));
    let pendiente = null;
    const res = await Modal.sheet({
      title: `Orden de compra ${o.numero || ''}`, icon: 'shopping-cart', size: 'lg', html: detalleHtml(o),
      buttons: orden.map(a => ({ action: a, ...BOTONES[a] })),
      onMount(root) {
        cargarTodo(root, o);
        root.addEventListener('click', (e) => { const b = e.target.closest('[data-oc-rec]'); if (b) imprimirRecepcion(o, Number(b.dataset.ocRec), b.dataset.que); });
      },
      async onAction(action) {
        if (action === 'imprimir' || action === 'previa') { hacer(action, [o]); return false; }
        pendiente = action;
        return 'seguir';
      },
    });
    if (res !== 'seguir' || !pendiente) return;
    if (await hacer(pendiente, [o])) await cargar();
  }

  // ── Acciones ────────────────────────────────────────────────────────────
  const cuantas = (lista) => (lista.length === 1 ? `la orden ${lista[0].numero} (${prov(lista[0])}, ${d(C().totalDe(lista[0]), lista[0].moneda)})` : `${lista.length} órdenes de compra`);

  // Devuelve true si algo cambió.
  async function hacer(accion, lista) {
    const ids = lista.map(o => o.id);
    const o = lista[0];
    try {
      switch (accion) {
        case 'previa':
        case 'imprimir':
          CompraHoja.abrir(C().hoja(o, { hoy: FMT.hoyISOPanama() }), { por: yo.nombre });
          return false;
        case 'editar': return !!(await formulario(o));
        case 'enviar': {
          if (!C().configLista(cfg)) { Toast.show('Falta decir quién aprueba las órdenes de compra.', 'warn'); return false; }
          const quien = [...new Set(lista.flatMap(x => C().quienesAprueban(x, cfg)))].map(u => nombres[u]).filter(Boolean).join(' y ');
          const ok = await Modal.confirm({ title: 'Enviar a aprobación', message: `¿Envías ${esc(cuantas(lista))} a la aprobación de ${esc(quien || 'quien aprueba')}? Le llega un correo. Ya no se puede cambiar, salvo que la devuelvan.`, confirmLabel: 'Enviar' });
          if (!ok) return false;
          const r = await S().llamar('enviar', { ids });
          Toast.show(`${r.n === 1 ? 'Enviada' : `${r.n} enviadas`} a aprobación.`, 'ok');
          return true;
        }
        case 'aprobar': {
          const ok = await Modal.confirm({ title: 'Aprobar', message: `¿Apruebas ${esc(cuantas(lista))}? Queda lista para imprimirla y mandársela al proveedor.`, confirmLabel: 'Aprobar' });
          if (!ok) return false;
          const r = await S().llamar('aprobar', { ids });
          Toast.show(`${r.n === 1 ? 'Aprobada' : `${r.n} aprobadas`}. Ya le avisamos a quien la preparó.`, 'ok');
          return true;
        }
        case 'devolver': {
          const m = await Modal.prompt({ title: 'Devolver la orden', message: `¿Qué hay que corregir en ${esc(cuantas(lista))}? Le llega por correo a quien la preparó.`,
            placeholder: 'Ej.: pedir otra cotización; la cantidad es demasiada', confirmLabel: 'Devolver', multiline: true });
          if (m == null) return false;
          if (String(m).trim().length < 3) { Toast.show('Escribe qué hay que corregir.', 'warn'); return false; }
          await S().llamar('devolver', { ids, motivo: m });
          Toast.show('Devuelta a quien la preparó.', 'ok');
          return true;
        }
        case 'enviada': return !!(await hojaEnviada(o));
        case 'recibir': {
          const r = await CompraRecepcion.abrir(paraBodega(o));
          if (!r) return false;
          Toast.show(r.estado === 'recibida' ? `Recepción ${r.recepcion} anotada: llegó todo.` : `Recepción ${r.recepcion} anotada: todavía falta mercancía.`, 'ok');
          return true;
        }
        case 'pagar': return !!(await hojaPagar(lista));
        case 'adjuntar': return !!(await hojaAdjuntar(o));
        case 'cerrar': {
          const m = await Modal.prompt({ title: 'Cerrar con lo que llegó', message: `La orden ${esc(o.numero || '')} queda como recibida aunque falte mercancía: bodega deja de esperarla. ¿Por qué ya no va a llegar lo que falta?`,
            placeholder: 'Ej.: el proveedor descontinuó el modelo y emitió nota de crédito', confirmLabel: 'Cerrar la orden', multiline: true });
          if (m == null) return false;
          if (String(m).trim().length < 3) { Toast.show('Escribe por qué se cierra.', 'warn'); return false; }
          await S().llamar('cerrar', { id: o.id, motivo: m });
          Toast.show('Cerrada con lo que llegó.', 'ok');
          return true;
        }
        case 'anular': {
          let motivo = '';
          if (o.estado === 'borrador') {
            const ok = await Modal.confirm({ title: 'Anular la orden', message: `¿Anular el borrador ${esc(o.numero || '')} — ${esc(prov(o))} ${d(C().totalDe(o), o.moneda)}? No se puede deshacer.`, danger: true, confirmLabel: 'Anular' });
            if (!ok) return false;
          } else {
            const m = await Modal.prompt({ title: 'Anular la orden', message: `La orden ${esc(o.numero || '')} ya está aprobada${o.estado === 'enviada' ? ' y enviada al proveedor' : ''}. ¿Por qué se anula? No se puede deshacer.`,
              placeholder: 'Ej.: el proveedor no tiene existencia', confirmLabel: 'Anular', multiline: true });
            if (m == null) return false;
            if (String(m).trim().length < 3) { Toast.show('Escribe por qué se anula.', 'warn'); return false; }
            motivo = m;
          }
          await S().llamar('anular', { id: o.id, motivo });
          Toast.show('Anulada.', 'ok');
          return true;
        }
        default: return false;
      }
    } catch (e) { fallo(e); await cargar(); return false; }
  }

  // ── "Enviada al proveedor" ──────────────────────────────────────────────
  async function hojaEnviada(o) {
    const res = await Modal.sheet({
      title: `Enviada al proveedor · ${o.numero || ''}`, icon: 'truck', size: 'sm',
      html: `<div class="cm-form">
        <p class="cm-aviso cm-aviso--info">Anota esto cuando <b>${esc(prov(o))}</b> ya tenga la orden. A bodega le llega un correo y la empieza a ver en Almacén · Compras, <b>sin precios</b>.</p>
        <label class="cm-campo"><span>N.º de orden o de confirmación del proveedor <em>(si lo dio)</em></span>
          <input type="text" id="ocEnvNum" class="form-input" maxlength="40" autocomplete="off" value="${esc(o.numero_proveedor || '')}"></label>
        <label class="cm-campo"><span>Cuándo se espera que llegue <em>(opcional)</em></span>
          <input type="date" id="ocEnvFecha" class="form-input" value="${esc(o.entrega_estimada || '')}"></label>
      </div>`,
      buttons: [{ action: 'cancelar', label: 'Cancelar' }, { action: 'ok', label: 'Ya se la mandé', primary: true, icon: 'truck' }],
      async onAction(action, root) {
        if (action !== 'ok') return null;
        const btn = root.querySelector('[data-sheet-action="ok"]');
        btn.disabled = true;
        try { return await S().llamar('enviada', { id: o.id, numero_proveedor: root.querySelector('#ocEnvNum').value, entrega_estimada: root.querySelector('#ocEnvFecha').value }); }
        catch (e) { fallo(e); btn.disabled = false; return false; }
      },
    });
    if (!res) return null;
    Toast.show(`Orden ${res.numero}: bodega ya la espera.`, 'ok');
    return res;
  }

  // ── Adjuntar (la orden firmada, la confirmación, la factura…) ───────────
  async function hojaAdjuntar(o) {
    const nuevos = [];
    let subiendo = 0;
    const res = await Modal.sheet({
      title: `Adjuntar a la orden ${o.numero || ''}`, icon: 'paperclip', size: 'sm',
      html: `<div class="cm-form">
        <p class="cm-aviso cm-aviso--info">La orden firmada, la confirmación del proveedor, su factura, el conocimiento de embarque… PDF o foto. Lo que adjuntes aquí viaja con la solicitud de pago.</p>
        <div class="cm-fotos-lista" id="ocAdjLista"></div>
        <label class="btn btn-ghost cm-foto-btn" style="align-self:flex-start;"><i data-lucide="paperclip"></i> Elegir archivo
          <input type="file" accept="image/*,application/pdf" hidden id="ocAdjFile"></label>
      </div>`,
      buttons: [{ action: 'cancelar', label: 'Cancelar' }, { action: 'ok', label: 'Guardar', primary: true }],
      onMount(root) {
        const pintarAdj = () => {
          root.querySelector('#ocAdjLista').innerHTML = nuevos.map((r, i) => `<span class="cm-foto-chip">${esc(r.nombre || `Adjunto ${i + 1}`)}</span>`).join('')
            + (subiendo ? '<span class="cm-foto-chip is-subiendo">Subiendo…</span>' : '');
        };
        root.querySelector('#ocAdjFile').addEventListener('change', async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          subiendo++; pintarAdj();
          try { nuevos.push(await S().subirAdjunto(file)); }
          catch (err) { fallo(err); }
          finally { subiendo--; pintarAdj(); }
        });
      },
      async onAction(action, root) {
        if (action !== 'ok') return null;
        if (subiendo) { Toast.show('Espera a que termine de subir.', 'warn'); return false; }
        if (!nuevos.length) { Toast.show('Elige el archivo.', 'warn'); return false; }
        const btn = root.querySelector('[data-sheet-action="ok"]');
        btn.disabled = true;
        try { return await S().llamar('adjuntar', { id: o.id, adjuntos: nuevos }); }
        catch (e) { fallo(e); btn.disabled = false; return false; }
      },
    });
    if (!res) return null;
    Toast.show('Adjunto guardado.', 'ok');
    return res;
  }

  // ── Solicitar el pago: una o varias órdenes, total o abono ──────────────
  // Lo que pidió Zuleika (2026-12-03): "seleccione una o varias órdenes de
  // compra para gestionar una sola solicitud de pago, así como registrar
  // abonos parciales o pagos totales". Sale como borrador en Solicitudes de
  // pago, con la orden y sus adjuntos; allá lleva su revisión, aprobación y
  // Vo.Bo., y al pagarse baja el saldo de cada orden.
  async function hojaPagar(lista) {
    if (!mismoProveedor(lista)) { Toast.show('Una solicitud de pago es para un solo proveedor y una sola moneda.', 'warn'); return null; }
    const base = lista[0];
    const m = base.moneda || 'USD';
    const enDolares = m === 'USD';
    // Las marcadas, y las demás del mismo proveedor que todavía deben algo.
    const elegidas = new Set(lista.map(o => o.id));
    const filas = todas.filter(o => prov(o) === prov(base) && (o.moneda || 'USD') === m && C().acciones(o, yo, cfg).includes('pagar'))
      .sort((a, b) => (elegidas.has(b.id) ? 1 : 0) - (elegidas.has(a.id) ? 1 : 0) || String(a.numero).localeCompare(String(b.numero)));
    let mediante = base.tipo === 'local' ? 'ach' : 'transferencia';
    const SP = window.SolicitudesPago;
    const html = `<div class="cm-form">
      <p class="cm-aviso cm-aviso--info">Se crea <b>una solicitud de pago</b> a nombre de <b>${esc(prov(base))}</b>, como borrador, con la orden y sus adjuntos. Allá sigue su revisión, aprobación y Vo.Bo.; al pagarse, baja el saldo de cada orden.</p>
      <div class="cm-campo"><span>Qué se paga <em>(el saldo completo o un abono)</em></span>
        <div class="oc-pagos">${filas.map(o => { const por = C().porSolicitarDe(o); const on = elegidas.has(o.id); return `<div class="oc-pago-f${on ? ' is-on' : ''}" data-pago="${esc(o.id)}">
          <label class="oc-pago-q"><input type="checkbox" data-pago-on${on ? ' checked' : ''}>
            <span><b>OC ${esc(o.numero || '')}</b> · total ${d(C().totalDe(o), m)}<small>${esc(C().pagoTxt(o))} · por solicitar ${d(por, m)}</small></span></label>
          <input type="text" inputmode="decimal" class="form-input" data-pago-monto value="${por.toFixed(2)}" aria-label="Monto para la orden ${esc(o.numero || '')}"${on ? '' : ' disabled'}>
          <input type="text" class="form-input" data-pago-fac maxlength="40" placeholder="Factura n.º" aria-label="Factura de la orden ${esc(o.numero || '')}"${on ? '' : ' disabled'}>
        </div>`; }).join('')}</div>
        <p class="oc-pago-suma" id="ocPagoSuma"></p></div>
      <div class="cm-campo"><span>Mediante</span>
        <div class="cm-seg sp-seg oc-seg3" role="radiogroup" aria-label="Mediante">
          ${Object.entries(SP.MEDIANTE).map(([k, v]) => `<button type="button" class="cm-seg-btn${mediante === k ? ' is-on' : ''}" data-pago-med="${k}"><b>${esc(v === 'ACH' ? v : v.charAt(0) + v.slice(1).toLowerCase())}</b></button>`).join('')}
        </div></div>
      ${enDolares ? '' : `<label class="cm-campo cm-campo--monto"><span>Cuánto sale del banco, en B/. <em>(la orden es en ${esc(C().MONEDAS[m]?.papel || m)}: pon el monto al cambio del día)</em></span>
        <span class="cm-monto-in"><i>$</i><input type="text" inputmode="decimal" id="ocPagoBalboas" class="form-input" placeholder="0.00" autocomplete="off"></span></label>`}
      <label class="cm-campo"><span>En concepto de <em>(opcional: si lo dejas vacío sale "Compra: OC …")</em></span>
        <input type="text" id="ocPagoConcepto" class="form-input" maxlength="300"></label>
    </div>`;
    const leer = (root) => [...root.querySelectorAll('.oc-pago-f')].filter(f => f.querySelector('[data-pago-on]').checked)
      .map(f => ({ id: f.dataset.pago, monto: C().num(f.querySelector('[data-pago-monto]').value), factura: f.querySelector('[data-pago-fac]').value.trim() }));
    const res = await Modal.sheet({
      title: 'Solicitar el pago', icon: 'banknote', size: 'lg', html,
      buttons: [{ action: 'cancelar', label: 'Cancelar' }, { action: 'ok', label: 'Crear la solicitud de pago', primary: true, icon: 'banknote' }],
      onMount(root) {
        const sumar = () => {
          const ap = leer(root);
          const t = ap.reduce((n, a) => n + Math.round((a.monto || 0) * 100), 0) / 100;
          root.querySelector('#ocPagoSuma').textContent = ap.length ? `${ap.length === 1 ? 'Una orden' : `${ap.length} órdenes`} · se solicita ${d(t, m)}` : 'Marca al menos una orden.';
        };
        root.addEventListener('change', (e) => {
          const c = e.target.closest('[data-pago-on]');
          if (!c) return;
          const f = c.closest('.oc-pago-f');
          f.classList.toggle('is-on', c.checked);
          f.querySelectorAll('[data-pago-monto], [data-pago-fac]').forEach(i => { i.disabled = !c.checked; });
          sumar();
        });
        root.addEventListener('input', (e) => { if (e.target.matches('[data-pago-monto]')) sumar(); });
        root.addEventListener('click', (e) => {
          const b = e.target.closest('[data-pago-med]');
          if (!b) return;
          mediante = b.dataset.pagoMed;
          root.querySelectorAll('[data-pago-med]').forEach(x => x.classList.toggle('is-on', x === b));
        });
        sumar();
      },
      async onAction(action, root) {
        if (action !== 'ok') return null;
        const aplicacion = leer(root);
        if (!aplicacion.length) { Toast.show('Marca al menos una orden.', 'warn'); return false; }
        for (const a of aplicacion) {
          const o = filas.find(x => x.id === a.id);
          if (!(a.monto > 0)) { Toast.show(`Escribe cuánto se le paga a la orden ${o.numero}.`, 'warn'); return false; }
          if (Math.round(a.monto * 100) > Math.round(C().porSolicitarDe(o) * 100)) { Toast.show(`A la orden ${o.numero} solo le quedan ${d(C().porSolicitarDe(o), m)} por solicitar.`, 'warn'); return false; }
        }
        const monto = enDolares ? null : C().num(root.querySelector('#ocPagoBalboas').value);
        if (!enDolares && !(monto > 0)) { Toast.show('Escribe cuánto sale del banco en B/.', 'warn'); return false; }
        const btn = root.querySelector('[data-sheet-action="ok"]');
        btn.disabled = true;
        try { return await S().solicitarPago({ aplicacion, mediante, monto, concepto: root.querySelector('#ocPagoConcepto').value }); }
        catch (e) { fallo(e); btn.disabled = false; return false; }
      },
    });
    if (!res) return null;
    Toast.show(`Solicitud ${res.numero} creada como borrador. Sigue en Solicitudes de pago.`, 'ok');
    return res;
  }

  // ── Preparar o corregir la orden ────────────────────────────────────────
  async function formulario(previo = null) {
    const soloLocal = !C().puedePreparar(yo.rol, 'internacional');
    const f = previo ? {
      proveedor_id: previo.proveedor_id || '', proveedor: { ...(previo.proveedor || {}) }, tipo: previo.tipo, moneda: previo.moneda,
      cotizacion: previo.cotizacion || '', pago: previo.pago || '', precios: previo.precios || '', flete: previo.flete || '', parciales: previo.parciales === true,
      enviar_a: previo.enviar_a || '', entrega_estimada: previo.entrega_estimada || '', instrucciones: previo.instrucciones || '', notas: previo.notas || '',
      numero_proveedor: previo.numero_proveedor || '', transporte: previo.transporte || '', agente_carga: previo.agente_carga || '',
      formato: previo.formato || '',
      lineas: (previo.lineas || []).map(l => ({ ...l })), cargos: (previo.cargos || []).map(c => ({ ...c })),
      descuento: previo.descuento || '', itbms_pct: previo.itbms_pct || 0, adjuntos: [...(previo.adjuntos || [])],
    } : {
      proveedor_id: '', proveedor: {}, tipo: soloLocal ? 'local' : 'internacional', moneda: 'USD', cotizacion: '', pago: '', precios: '', flete: '', parciales: false,
      enviar_a: '', entrega_estimada: '', instrucciones: '', notas: '', numero_proveedor: '', transporte: '', agente_carga: '', formato: '', lineas: [{}], cargos: [], descuento: '', itbms_pct: 0, adjuntos: [],
    };
    // Los proveedores que esta persona puede usar; el de la orden que se
    // corrige sale aunque ya esté desactivado.
    const elegibles = provs.filter(p => (p.activo !== false || p.id === f.proveedor_id) && C().puedePreparar(yo.rol, p.tipo));
    let catalogo = null;
    // Una orden que se corrige toma los datos fijos de hoy, como el servidor.
    const suProv = provs.find(p => p.id === f.proveedor_id);
    if (suProv) Object.assign(f, C().fijosDe(suProv));

    const filaLinea = (l = {}) => `<div class="oc-lin" data-ref="${esc(l.ref_id || '')}">
        <select class="form-input" data-lin="tipo" aria-label="Tipo">${Object.entries(C().LINEA_TIPOS).map(([k, v]) => `<option value="${k}"${(l.tipo || 'equipo') === k ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select>
        <input type="text" class="form-input" data-lin="parte" list="ocCatalogo" maxlength="60" placeholder="N.º de parte" value="${esc(l.parte || '')}" autocomplete="off">
        <input type="text" class="form-input" data-lin="descripcion" maxlength="300" placeholder="Descripción" value="${esc(l.descripcion || '')}">
        <input type="text" inputmode="numeric" class="form-input oc-num" data-lin="cantidad" placeholder="Cant." value="${l.cantidad != null ? esc(l.cantidad) : ''}">
        <input type="text" inputmode="decimal" class="form-input oc-num" data-lin="precio" placeholder="Precio" value="${l.precio != null ? esc(l.precio) : ''}">
        <span class="oc-lin-t" data-lin-total></span>
        <button type="button" class="oc-x" data-lin-quitar aria-label="Quitar renglón">×</button>
      </div>`;
    const filaCargo = (c = {}) => `<div class="oc-cargo">
        <input type="text" class="form-input" data-cargo="concepto" maxlength="60" placeholder="Flete, comisión del banco…" value="${esc(c.concepto || '')}">
        <input type="text" inputmode="decimal" class="form-input oc-num" data-cargo="monto" placeholder="0.00" value="${c.monto != null ? esc(c.monto) : ''}">
        <button type="button" class="oc-x" data-cargo-quitar aria-label="Quitar cargo">×</button>
      </div>`;
    const html = `<div class="cm-form oc-form">
      <div class="oc-cab">
        <label class="cm-campo"><span>Proveedor</span>
          <select id="ocProv" class="form-input"><option value="">Elige…</option>
            ${elegibles.map(p => `<option value="${esc(p.id)}"${p.id === f.proveedor_id ? ' selected' : ''}>${esc(p.nombre)}${p.activo === false ? ' (inactivo)' : ''}</option>`).join('')}
            <option value="__nuevo">＋ Nuevo proveedor…</option></select></label>
        <div class="cm-campo"><span>Compra</span>
          <div class="cm-seg sp-seg" role="radiogroup" aria-label="Tipo de compra">
            ${Object.entries(C().TIPOS).map(([k, v]) => `<button type="button" class="cm-seg-btn${f.tipo === k ? ' is-on' : ''}" data-oc-tipo="${k}"${soloLocal && k !== 'local' ? ' disabled title="Las internacionales las prepara administración"' : ''}><b>${esc(v)}</b></button>`).join('')}
          </div></div>
        <label class="cm-campo"><span>Moneda</span>
          <select id="ocMoneda" class="form-input">${Object.entries(C().MONEDAS).map(([k, v]) => `<option value="${k}"${f.moneda === k ? ' selected' : ''}>${esc(v.papel)}</option>`).join('')}</select></label>
      </div>
      <p class="cm-aviso cm-aviso--info" id="ocProvNota" hidden></p>
      <div class="oc-cond">
        <label class="cm-campo"><span>Cotización del proveedor</span><input type="text" id="ocCot" class="form-input" maxlength="60" value="${esc(f.cotizacion)}"></label>
        <label class="cm-campo"><span>Forma de pago</span><input type="text" id="ocPago" class="form-input" maxlength="160" placeholder="W/T, 30 días…" value="${esc(f.pago)}"></label>
        <label class="cm-campo"><span>Precios <em>(términos)</em></span><input type="text" id="ocPrecios" class="form-input" maxlength="60" placeholder="FOB Miami…" value="${esc(f.precios)}"></label>
        <label class="cm-campo" data-oc-sin-hytera><span>Flete</span><input type="text" id="ocFlete" class="form-input" maxlength="60" placeholder="Incluido, por cobrar…" value="${esc(f.flete)}"></label>
        <label class="cm-campo"><span>Entrega estimada</span><input type="date" id="ocEntrega" class="form-input" value="${esc(f.entrega_estimada)}"></label>
        <label class="cm-campo" data-oc-hytera><span>Cómo viaja</span><select id="ocTransporte" class="form-input"><option value="">Elige…</option>${Object.entries(C().TRANSPORTES).map(([k, v]) => `<option value="${k}"${f.transporte === k ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
        <label class="cm-campo" data-oc-hytera><span>Agente de carga <em>(si lo ponemos nosotros)</em></span><input type="text" id="ocAgente" class="form-input" maxlength="80" value="${esc(f.agente_carga)}"></label>
        <label class="oc-check" data-oc-sin-hytera><input type="checkbox" id="ocParciales"${f.parciales ? ' checked' : ''}> <span>Admite entregas parciales</span></label>
      </div>
      <div class="cm-campo"><span>Renglones <em>(equipos, piezas y accesorios)</em></span>
        <div class="oc-lin oc-lin-h"><span>Tipo</span><span>N.º de parte</span><span>Descripción</span><span class="num">Cant.</span><span class="num">Precio unit.</span><span class="num">Total</span><span></span></div>
        <div id="ocLineas">${f.lineas.map(filaLinea).join('')}</div>
        <datalist id="ocCatalogo"></datalist>
        <button type="button" class="btn btn-ghost btn-sm" id="ocLinMas" style="align-self:flex-start;"><i data-lucide="plus"></i> Agregar renglón</button>
      </div>
      <div class="oc-pie">
        <div class="oc-pie-izq">
          <div class="cm-campo"><span>Cargos adicionales <em>(se suman al total)</em></span>
            <div id="ocCargos">${f.cargos.map(filaCargo).join('')}</div>
            <button type="button" class="btn btn-ghost btn-sm" id="ocCargoMas" style="align-self:flex-start;"><i data-lucide="plus"></i> Agregar cargo</button></div>
          <div class="cm-dos" style="margin-top:0;">
            <label class="cm-campo"><span>Descuento</span><input type="text" inputmode="decimal" id="ocDesc" class="form-input" placeholder="0.00" value="${esc(f.descuento || '')}"></label>
            <label class="cm-campo"><span>ITBMS %</span><input type="text" inputmode="decimal" id="ocItbms" class="form-input" placeholder="0" value="${esc(f.itbms_pct || '')}"></label>
          </div>
        </div>
        <dl class="oc-totales" id="ocTotales"></dl>
      </div>
      <label class="cm-campo"><span>Enviar a <em>(si no es la oficina: el agente de carga, la bodega…)</em></span>
        <textarea id="ocEnviarA" class="form-input" rows="2" maxlength="500">${esc(f.enviar_a)}</textarea></label>
      <label class="cm-campo"><span>Instrucciones para el proveedor <em>(salen impresas)</em></span>
        <textarea id="ocInst" class="form-input" rows="3" maxlength="1500">${esc(f.instrucciones)}</textarea></label>
      <label class="cm-campo"><span>Notas internas <em>(no salen en la orden)</em></span>
        <input type="text" id="ocNotas" class="form-input" maxlength="500" value="${esc(f.notas)}"></label>
      <div class="cm-campo"><span>Cotización del proveedor <em>(PDF o foto: es lo que ve quien aprueba)</em></span>
        <div class="cm-fotos-lista" id="ocAdj"></div>
        <label class="btn btn-ghost cm-foto-btn" style="align-self:flex-start;"><i data-lucide="paperclip"></i> Adjuntar
          <input type="file" accept="image/*,application/pdf" hidden id="ocAdjFile"></label></div>
    </div>`;

    let subiendo = 0;
    const v = (root, id) => root.querySelector('#' + id).value;
    const leer = (root) => ({
      ...f,
      moneda: v(root, 'ocMoneda'), cotizacion: v(root, 'ocCot'), pago: v(root, 'ocPago'), precios: v(root, 'ocPrecios'), flete: v(root, 'ocFlete'),
      entrega_estimada: v(root, 'ocEntrega'), parciales: root.querySelector('#ocParciales').checked, enviar_a: v(root, 'ocEnviarA'),
      transporte: v(root, 'ocTransporte'), agente_carga: v(root, 'ocAgente'),
      instrucciones: v(root, 'ocInst'), notas: v(root, 'ocNotas'), descuento: v(root, 'ocDesc'), itbms_pct: v(root, 'ocItbms'),
      lineas: [...root.querySelectorAll('#ocLineas .oc-lin')].map(r => ({
        tipo: r.querySelector('[data-lin="tipo"]').value, ref_id: r.dataset.ref || '', parte: r.querySelector('[data-lin="parte"]').value,
        descripcion: r.querySelector('[data-lin="descripcion"]').value, cantidad: r.querySelector('[data-lin="cantidad"]').value, precio: r.querySelector('[data-lin="precio"]').value,
      })).filter(l => l.parte.trim() || l.descripcion.trim() || String(l.cantidad).trim() || String(l.precio).trim()),
      cargos: [...root.querySelectorAll('.oc-cargo')].map(r => ({ concepto: r.querySelector('[data-cargo="concepto"]').value, monto: r.querySelector('[data-cargo="monto"]').value }))
        .filter(c => c.concepto.trim() || String(c.monto).trim()),
    });

    const res = await Modal.sheet({
      title: previo ? `Corregir la orden ${previo.numero || ''}` : 'Nueva orden de compra', icon: 'shopping-cart', size: 'xl', html,
      buttons: [{ action: 'cancelar', label: 'Cancelar' }, { action: 'ok', label: previo ? 'Guardar' : 'Guardar borrador' },
        { action: 'enviar', label: 'Guardar y enviar a aprobación', primary: true, icon: 'send' }],
      onMount(root) {
        const pintarAdj = () => {
          root.querySelector('#ocAdj').innerHTML = f.adjuntos.map((r, i) =>
            `<span class="cm-foto-chip"><i data-lucide="${r.tipo === 'application/pdf' ? 'file-text' : 'paperclip'}"></i>
              ${esc(r.nombre || `Adjunto ${i + 1}`)}<button type="button" data-adj-quitar="${i}" aria-label="Quitar">×</button></span>`).join('')
            + (subiendo ? '<span class="cm-foto-chip is-subiendo">Subiendo…</span>' : '');
          iconos(root.querySelector('#ocAdj'));
        };
        const totales = () => {
          const datos = C().contenido(leer(root));
          const t = C().totales(datos);
          const m = datos.moneda;
          root.querySelectorAll('#ocLineas .oc-lin').forEach((r) => {
            const c = C().num(r.querySelector('[data-lin="cantidad"]').value), p = C().precio4(r.querySelector('[data-lin="precio"]').value);
            r.querySelector('[data-lin-total]').textContent = c > 0 && p >= 0 ? d(Math.round(c * p * 100) / 100, m) : '';
          });
          root.querySelector('#ocTotales').innerHTML = `<div><dt>Subtotal</dt><dd>${d(t.subtotal, m)}</dd></div>
            ${t.descuento ? `<div><dt>Descuento</dt><dd>−${d(t.descuento, m)}</dd></div>` : ''}
            ${t.cargos ? `<div><dt>Cargos</dt><dd>${d(t.cargos, m)}</dd></div>` : ''}
            ${t.itbms ? `<div><dt>ITBMS</dt><dd>${d(t.itbms, m)}</dd></div>` : ''}
            <div class="oc-gran"><dt>Total ${esc(C().MONEDAS[m]?.papel || '')}</dt><dd>${d(t.total, m)}</dd></div>`;
        };
        const notaProv = () => {
          const p = provs.find(x => x.id === f.proveedor_id);
          const el = root.querySelector('#ocProvNota');
          const partes = [];
          const hytera = f.formato === 'hytera';
          root.querySelectorAll('[data-oc-hytera]').forEach(x => { x.hidden = !hytera; });
          root.querySelectorAll('[data-oc-sin-hytera]').forEach(x => { x.hidden = hytera; });
          if (hytera) {
            const falta = C().faltaEnFormulario(p);
            partes.push(falta.length ? `Falta para llenar el formulario de Hytera: <b>${esc(falta.join(', '))}</b>. Complétalo en Más · Proveedores.`
              : 'Sale en el <b>formulario de Hytera</b>, ya lleno: aquí solo van los renglones y cómo viaja. Los datos del proveedor y del banco salen del maestro.');
          }
          if (p?.formato_propio) partes.push('Este proveedor usa <b>su propio formulario</b> de orden: registra aquí los renglones para llevar la aprobación, la recepción y el pago, y adjunta su formulario lleno.');
          if (p?.notas) partes.push(esc(p.notas));
          el.hidden = !partes.length;
          el.innerHTML = partes.join('<br>');
        };
        const ponerTipo = (tipo) => {
          const antes = f.tipo;
          f.tipo = tipo;
          root.querySelectorAll('[data-oc-tipo]').forEach(b => b.classList.toggle('is-on', b.dataset.ocTipo === tipo));
          // Las instrucciones de fábrica cambian con el tipo, si nadie las tocó.
          const inst = root.querySelector('#ocInst');
          if (f.formato) return;
          if (!inst.value.trim() || inst.value.trim() === (C().INSTRUCCIONES[antes] || '').trim()) inst.value = C().INSTRUCCIONES[tipo] || '';
        };
        // Al elegir el proveedor, la orden nace con sus condiciones.
        const ponerProveedor = (p) => {
          const s = C().semillaDe(p);
          Object.assign(f, C().fijosDe(p));
          f.proveedor_id = p.id; f.proveedor = s.proveedor;
          root.querySelector('#ocTransporte').value = s.transporte;
          root.querySelector('#ocMoneda').value = s.moneda;
          root.querySelector('#ocPago').value = s.pago; root.querySelector('#ocPrecios').value = s.precios; root.querySelector('#ocFlete').value = s.flete;
          root.querySelector('#ocParciales').checked = s.parciales; root.querySelector('#ocEnviarA').value = s.enviar_a;
          root.querySelector('#ocItbms').value = s.itbms_pct || '';
          root.querySelector('#ocInst').value = f.formato ? s.instrucciones : '';
          ponerTipo(s.tipo);
          notaProv(); totales();
        };
        const cargarCatalogo = () => {
          if (catalogo) return;
          catalogo = S().catalogo().then((lista) => {
            root.querySelector('#ocCatalogo').innerHTML = lista.map(x => `<option value="${esc(x.parte)}">${esc(x.descripcion)}</option>`).join('');
            return lista;
          }).catch(() => []);
        };
        root.addEventListener('focusin', (e) => { if (e.target.matches('[data-lin="parte"]')) cargarCatalogo(); });
        root.addEventListener('change', async (e) => {
          if (e.target.id === 'ocProv') {
            if (e.target.value === '__nuevo') {
              e.target.value = f.proveedor_id || '';
              const nuevo = await formProveedor(null);
              if (nuevo) {
                provs = await S().proveedores();
                if (C().puedePreparar(yo.rol, nuevo.tipo)) {
                  e.target.insertAdjacentHTML('afterbegin', `<option value="${esc(nuevo.id)}">${esc(nuevo.nombre)}</option>`);
                  e.target.value = nuevo.id; ponerProveedor(nuevo);
                } else {
                  Toast.show(`${nuevo.nombre} quedó como proveedor internacional: esas órdenes las prepara administración.`, 'warn');
                }
              }
              return;
            }
            const p = provs.find(x => x.id === e.target.value);
            if (p) ponerProveedor(p); else { Object.assign(f, C().fijosDe(null)); f.proveedor_id = ''; f.proveedor = {}; notaProv(); }
            return;
          }
          // El número de parte que coincide con el catálogo trae su descripción.
          if (e.target.matches('[data-lin="parte"]') && catalogo) {
            const fila = e.target.closest('.oc-lin');
            const lista = await catalogo;
            const hit = lista.find(x => x.parte.toLowerCase() === e.target.value.trim().toLowerCase());
            fila.dataset.ref = hit ? hit.ref_id : '';
            if (hit) {
              fila.querySelector('[data-lin="tipo"]').value = hit.tipo;
              const desc = fila.querySelector('[data-lin="descripcion"]');
              if (!desc.value.trim()) desc.value = hit.descripcion;
            }
          }
          if (e.target.id === 'ocMoneda') totales();
        });
        root.addEventListener('input', (e) => { if (e.target.matches('[data-lin], [data-cargo], #ocDesc, #ocItbms')) totales(); });
        root.addEventListener('click', (e) => {
          const t = e.target.closest('[data-oc-tipo]');
          if (t && !t.disabled) { ponerTipo(t.dataset.ocTipo); return; }
          if (e.target.closest('#ocLinMas')) {
            if (root.querySelectorAll('#ocLineas .oc-lin').length >= C().MAX_LINEAS) { Toast.show(`Máximo ${C().MAX_LINEAS} renglones.`, 'warn'); return; }
            root.querySelector('#ocLineas').insertAdjacentHTML('beforeend', filaLinea());
            root.querySelector('#ocLineas .oc-lin:last-child [data-lin="parte"]').focus();
            return;
          }
          if (e.target.closest('#ocCargoMas')) {
            if (root.querySelectorAll('.oc-cargo').length >= C().MAX_CARGOS) { Toast.show(`Máximo ${C().MAX_CARGOS} cargos.`, 'warn'); return; }
            root.querySelector('#ocCargos').insertAdjacentHTML('beforeend', filaCargo()); return;
          }
          const ql = e.target.closest('[data-lin-quitar]');
          if (ql) { ql.closest('.oc-lin').remove(); totales(); return; }
          const qc = e.target.closest('[data-cargo-quitar]');
          if (qc) { qc.closest('.oc-cargo').remove(); totales(); return; }
          const a = e.target.closest('[data-adj-quitar]');
          if (a) { f.adjuntos.splice(Number(a.dataset.adjQuitar), 1); pintarAdj(); }
        });
        root.querySelector('#ocAdjFile').addEventListener('change', async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          if (f.adjuntos.length >= C().MAX_ADJUNTOS) { Toast.show(`Máximo ${C().MAX_ADJUNTOS} adjuntos.`, 'warn'); return; }
          subiendo++; pintarAdj();
          try { f.adjuntos.push(await S().subirAdjunto(file)); }
          catch (err) { fallo(err); }
          finally { subiendo--; pintarAdj(); }
        });
        pintarAdj(); notaProv(); totales();
      },
      async onAction(action, root) {
        if (action !== 'ok' && action !== 'enviar') return null;
        if (subiendo) { Toast.show('Espera a que termine de subir el adjunto.', 'warn'); return false; }
        const datos = leer(root);
        const errores = C().validar(datos);
        if (errores.length) { Toast.show(errores[0], 'warn'); return false; }
        if (action === 'enviar' && !C().configLista(cfg)) { Toast.show('Falta decir quién aprueba: guárdala como borrador y pide que lo configuren.', 'warn'); return false; }
        const btns = [...root.querySelectorAll('[data-sheet-action="ok"], [data-sheet-action="enviar"]')];
        btns.forEach(b => { b.disabled = true; });
        try {
          const r = await S().llamar('guardar', { id: previo?.id, datos: C().contenido(datos) });
          if (action === 'enviar') {
            // Ya quedó guardada: si el envío falla, sigue como borrador.
            try { await S().llamar('enviar', { ids: [r.id] }); return { ...r, enviada: true }; }
            catch (e) { fallo(e); return { ...r, enviada: false }; }
          }
          return { ...r, enviada: false };
        } catch (e) { fallo(e); btns.forEach(b => { b.disabled = false; }); return false; }
      },
    });
    if (!res) return null;
    Toast.show(res.enviada ? `Orden ${res.numero} enviada a aprobación.` : `Orden ${res.numero} guardada como borrador.`, 'ok');
    return res;
  }

  async function nueva() {
    if (!provs.length) {
      const ok = await Modal.confirm({ title: 'Primero, el proveedor', message: 'Todavía no hay proveedores registrados. Registra el primero (nombre, dirección y condiciones) y las órdenes nacen con sus datos ya puestos.', confirmLabel: 'Registrar proveedor' });
      if (!ok) return;
      if (!(await formProveedor(null))) return;
      provs = await S().proveedores();
    }
    const r = await formulario(null);
    if (!r) return;
    filtro = r.enviada ? 'aprobacion' : 'borrador';
    det = r.id;
    await cargar();
  }

  // ── Proveedores ─────────────────────────────────────────────────────────
  async function formProveedor(previo) {
    // Quien solo prepara órdenes locales (contabilidad) da de alta proveedores
    // locales: uno internacional no le saldría luego al preparar la orden.
    const soloLocal = !C().puedePreparar(yo.rol, 'internacional');
    const nace = soloLocal ? 'local' : 'internacional';
    const p = C().contenidoProveedor(previo || { tipo: nace, moneda: 'USD', activo: true, itbms_pct: soloLocal ? 7 : 0 });
    let tipo = previo ? p.tipo : nace;
    const campo = (id, label, val, extra = '') => `<label class="cm-campo"><span>${label}</span><input type="text" id="${id}" class="form-input" value="${esc(val)}" ${extra}></label>`;
    const res = await Modal.sheet({
      title: previo ? `Proveedor: ${previo.nombre || ''}` : 'Nuevo proveedor', icon: 'building-2', size: 'md',
      html: `<div class="cm-form">
        ${campo('pvNombre', 'Nombre', previo ? p.nombre : '', 'maxlength="120" placeholder="Como sale en la orden"')}
        <div class="cm-dos" style="margin-top:0;">
          <div class="cm-campo"><span>Es un proveedor</span>
            <div class="cm-seg sp-seg" role="radiogroup" aria-label="Tipo de proveedor">
              ${Object.entries({ internacional: 'Internacional', local: 'Local' }).map(([k, v]) => `<button type="button" class="cm-seg-btn${tipo === k ? ' is-on' : ''}" data-pv-tipo="${k}"${soloLocal && k !== 'local' && tipo !== k ? ' disabled title="Los internacionales los da de alta administración"' : ''}><b>${v}</b></button>`).join('')}
            </div></div>
          <label class="cm-campo"><span>Cobra en</span>
            <select id="pvMoneda" class="form-input">${Object.entries(C().MONEDAS).map(([k, v]) => `<option value="${k}"${p.moneda === k ? ' selected' : ''}>${esc(v.papel)}</option>`).join('')}</select></label>
        </div>
        <label class="cm-campo"><span>Dirección <em>(como va en la orden)</em></span><textarea id="pvDireccion" class="form-input" rows="3" maxlength="400">${esc(p.direccion)}</textarea></label>
        <div class="cm-dos" style="margin-top:0;">
          ${campo('pvAtencion', 'Atención a', p.atencion, 'maxlength="80"')}
          ${campo('pvEmail', 'Correo', p.email, 'maxlength="120" inputmode="email"')}
        </div>
        <div class="cm-dos" style="margin-top:0;">
          ${campo('pvTelefono', 'Teléfono', p.telefono, 'maxlength="80"')}
          ${campo('pvCuenta', 'Nuestra cuenta con ellos <em>(n.º de cliente)</em>', p.cuenta, 'maxlength="40"')}
        </div>
        <p class="form-hint" style="margin:4px 0 -6px;">Condiciones con que nace cada orden (se pueden cambiar en la orden):</p>
        <div class="cm-dos" style="margin-top:0;">
          ${campo('pvPago', 'Forma de pago', p.pago, 'maxlength="160" placeholder="W/T, 30 días, 100% antes de embarcar…"')}
          ${campo('pvPrecios', 'Precios', p.precios, 'maxlength="60" placeholder="FOB Miami…"')}
        </div>
        <div class="cm-dos" style="margin-top:0;">
          ${campo('pvFlete', 'Flete', p.flete, 'maxlength="60" placeholder="Incluido…"')}
          ${campo('pvItbms', 'ITBMS %', p.itbms_pct || '', 'inputmode="decimal" placeholder="0 (7 los locales)"')}
        </div>
        <label class="cm-campo"><span>Enviar a <em>(si la mercancía no viene directo: el agente de carga)</em></span><textarea id="pvEnviarA" class="form-input" rows="2" maxlength="500">${esc(p.enviar_a)}</textarea></label>
        <label class="oc-check"><input type="checkbox" id="pvParciales"${p.parciales ? ' checked' : ''}> <span>Admite entregas parciales</span></label>
        <label class="cm-campo"><span>En qué papel sale la orden</span>
          <select id="pvFormato" class="form-input">${Object.entries(C().FORMATOS).map(([k, v]) => `<option value="${k}"${p.formato === k && !p.formato_propio ? ' selected' : ''}>${esc(v.label)}</option>`).join('')}
            <option value="__propio"${p.formato_propio ? ' selected' : ''}>Otro formulario del proveedor (se adjunta lleno)</option></select></label>
        <div class="cm-form" id="pvHytera"${p.formato === 'hytera' ? '' : ' hidden'}>
          <p class="cm-aviso cm-aviso--info">Con esto se llena el formulario de Hytera en cada orden. Un proveedor por cada empresa de Hytera (China, México): cada una tiene su razón social y su banco.</p>
          <label class="cm-campo"><span>Datos bancarios <em>(confírmalos por teléfono antes de escribirlos o cambiarlos)</em></span><textarea id="pvBanco" class="form-input" rows="4" maxlength="600">${esc(p.banco)}</textarea></label>
          <div class="cm-dos">
            ${campo('pvLugar', 'Lugar de firma', p.lugar_firma, 'maxlength="60" placeholder="Shenzhen, China…"')}
            ${campo('pvFirmante', 'Quién firma por ellos <em>(vacío: el proveedor)</em>', p.firmante, 'maxlength="120"')}
          </div>
          <div class="cm-dos">
            ${campo('pvComprador', 'Nuestro contacto', p.comprador, 'maxlength="80"')}
            ${campo('pvCompradorTel', 'Su teléfono', p.comprador_tel, 'maxlength="40"')}
          </div>
          <label class="cm-campo"><span>Cómo viaja</span><select id="pvTransporte" class="form-input"><option value="">Se elige en cada orden</option>${Object.entries(C().TRANSPORTES).map(([k, v]) => `<option value="${k}"${p.transporte === k ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
          <label class="cm-campo"><span>Observación <em>(Remark)</em></span><textarea id="pvObservacion" class="form-input" rows="2" maxlength="500">${esc(p.observacion)}</textarea></label>
        </div>
        ${campo('pvNotas', 'Notas <em>(salen al preparar una orden)</em>', p.notas, 'maxlength="500"')}
        ${previo ? `<label class="oc-check"><input type="checkbox" id="pvActivo"${p.activo ? ' checked' : ''}> <span>Activo <small>Desactivado, ya no sale al preparar órdenes nuevas.</small></span></label>` : ''}
      </div>`,
      buttons: [{ action: 'cancelar', label: 'Cancelar' }, { action: 'ok', label: 'Guardar', primary: true }],
      onMount(root) {
        root.addEventListener('click', (e) => {
          const b = e.target.closest('[data-pv-tipo]');
          if (!b || b.disabled) return;
          tipo = b.dataset.pvTipo;
          root.querySelectorAll('[data-pv-tipo]').forEach(x => x.classList.toggle('is-on', x === b));
          const it = root.querySelector('#pvItbms');
          if (tipo === 'local' && !it.value.trim()) it.value = '7';
        });
        root.querySelector('#pvFormato').addEventListener('change', (e) => { root.querySelector('#pvHytera').hidden = e.target.value !== 'hytera'; });
      },
      async onAction(action, root) {
        if (action !== 'ok') return null;
        const v = (id) => root.querySelector('#' + id).value;
        const datos = { nombre: v('pvNombre'), tipo, moneda: v('pvMoneda'), direccion: v('pvDireccion'), atencion: v('pvAtencion'), email: v('pvEmail'),
          telefono: v('pvTelefono'), cuenta: v('pvCuenta'), pago: v('pvPago'), precios: v('pvPrecios'), flete: v('pvFlete'), itbms_pct: C().num(v('pvItbms')) || 0,
          enviar_a: v('pvEnviarA'), parciales: root.querySelector('#pvParciales').checked, formato: v('pvFormato') === '__propio' ? '' : v('pvFormato'), formato_propio: v('pvFormato') === '__propio',
          banco: v('pvBanco'), lugar_firma: v('pvLugar'), firmante: v('pvFirmante'), comprador: v('pvComprador'), comprador_tel: v('pvCompradorTel'),
          transporte: v('pvTransporte'), observacion: v('pvObservacion'),
          notas: v('pvNotas'), activo: previo ? root.querySelector('#pvActivo').checked : true };
        const errores = C().validarProveedor(datos);
        if (errores.length) { Toast.show(errores[0], 'warn'); return false; }
        const igual = provs.find(x => x.id !== previo?.id && String(x.nombre || '').trim().toLowerCase() === datos.nombre.trim().toLowerCase());
        if (igual) { Toast.show('Ya hay un proveedor con ese nombre.', 'warn'); return false; }
        const btn = root.querySelector('[data-sheet-action="ok"]');
        btn.disabled = true;
        try { return await S().guardarProveedor(previo?.id || null, datos); }
        catch (e) { fallo(e); btn.disabled = false; return false; }
      },
    });
    if (res) Toast.show('Proveedor guardado.', 'ok');
    return res || null;
  }

  async function hojaProveedores() {
    for (;;) {
      const r = await Modal.sheet({
        title: 'Proveedores', icon: 'building-2', size: 'md',
        html: provs.length ? `<div class="oc-provs">${provs.map(p => `<button type="button" class="oc-prov${p.activo === false ? ' is-off' : ''}" data-pv="${esc(p.id)}">
            <span><b>${esc(p.nombre)}</b><small>${esc([p.tipo === 'local' ? 'Local' : 'Internacional', C().MONEDAS[p.moneda]?.papel, p.pago && `pago ${p.pago}`, p.precios, p.formato && C().FORMATOS[p.formato]?.label.toLowerCase(), p.formato_propio && 'formulario propio', p.activo === false && 'inactivo'].filter(Boolean).join(' · '))}</small></span>
            <i data-lucide="pencil"></i></button>`).join('')}</div>`
          : '<p class="cm-sin-recibo">Todavía no hay proveedores. Registra el primero.</p>',
        buttons: [{ action: 'cerrar', label: 'Cerrar' }, { action: 'nuevo', label: 'Nuevo proveedor', primary: true, icon: 'plus' }],
        onMount(root, api) {
          root.addEventListener('click', (e) => { const b = e.target.closest('[data-pv]'); if (b) api.close({ editar: b.dataset.pv }); });
        },
      });
      if (r === 'nuevo') { if (await formProveedor(null)) provs = await S().proveedores(); continue; }
      if (r && r.editar) { if (await formProveedor(provs.find(p => p.id === r.editar))) provs = await S().proveedores(); continue; }
      return;
    }
  }

  // ── Quién aprueba ───────────────────────────────────────────────────────
  // Zuleika (2026-12-03): "Solo el Gerente General puede aprobar cualquier
  // monto de las compras. La gerente administrativa solo aprueba compras
  // hasta el monto de 500."
  async function configurar() {
    const opciones = (uid, vacio) => `<option value="">${vacio}</option>${admins.map(a => `<option value="${esc(a.uid)}"${a.uid === uid ? ' selected' : ''}>${esc(a.nombre)}</option>`).join('')}`;
    const res = await Modal.sheet({
      title: 'Quién aprueba las órdenes de compra', icon: 'settings-2', size: 'sm',
      html: `<div class="cm-form">
        <label class="cm-campo"><span>Aprueba cualquier monto</span><select id="cfMayor" class="form-input">${opciones(cfg.aprobador_uid, 'Elige…')}</select></label>
        <label class="cm-campo"><span>Aprueba hasta el tope <em>(opcional)</em></span><select id="cfMenor" class="form-input">${opciones(cfg.aprobador_menor_uid, 'Nadie')}</select></label>
        <label class="cm-campo"><span>Tope</span>
          <input type="text" inputmode="decimal" id="cfTope" class="form-input" value="${esc(cfg.tope_menor)}">
          <small class="form-hint">Se compara con el total de la orden, en la moneda de la orden.</small></label>
        <label class="oc-check"><input type="checkbox" id="cfPropias"${cfg.menor_aprueba_propias ? ' checked' : ''}> <span>Quien aprueba hasta el tope puede aprobar las que preparó ella misma
          <small>Apagado: la que ella prepara sube a quien aprueba cualquier monto, aunque sea de poco.</small></span></label>
      </div>`,
      buttons: [{ action: 'cancelar', label: 'Cancelar' }, { action: 'ok', label: 'Guardar', primary: true }],
      async onAction(action, root) {
        if (action !== 'ok') return null;
        const nuevo = { aprobador_uid: root.querySelector('#cfMayor').value, aprobador_menor_uid: root.querySelector('#cfMenor').value || null,
          tope_menor: C().num(root.querySelector('#cfTope').value), menor_aprueba_propias: root.querySelector('#cfPropias').checked };
        if (!nuevo.aprobador_uid) { Toast.show('Elige quién aprueba cualquier monto.', 'warn'); return false; }
        if (nuevo.aprobador_menor_uid && !(nuevo.tope_menor > 0)) { Toast.show('Escribe el tope.', 'warn'); return false; }
        if (!(nuevo.tope_menor >= 0)) nuevo.tope_menor = 0;
        try { cfg = await S().guardarConfig(nuevo); return 'hecho'; }
        catch (e) { console.error(e); Toast.show('No se pudo guardar.', 'bad'); return false; }
      },
    });
    if (res === 'hecho') { Toast.show('Guardado.', 'ok'); pintar(); }
  }

  // ── Excel ───────────────────────────────────────────────────────────────
  // Dos hojas: las órdenes (con lo pagado y el saldo) y sus renglones (lo
  // pedido, lo recibido y el precio de cada parte: de ahí salen las compras
  // por proveedor y lo pendiente de recibir). Los últimos doce meses.
  async function excel() {
    try {
      const desde = new Date(); desde.setFullYear(desde.getFullYear() - 1);
      const lista = (await S().lista({ desde })).filter(o => o.estado !== 'anulada').sort((a, b) => String(a.numero).localeCompare(String(b.numero)));
      if (!lista.length) { Toast.show('No hay órdenes de compra todavía.', 'warn'); return; }
      const XLSX = await cargarXLSX();
      const f = (t) => (t?.toDate ? t.toDate().toLocaleDateString('es-PA') : '');
      const ordenes = lista.map(o => { const t = C().totales(o); return {
        'N.º': o.numero || '', 'Fecha': C().dmy(o.fecha), 'Proveedor': prov(o), 'Compra': C().TIPOS[o.tipo] || '', 'Moneda': o.moneda || '',
        'Subtotal': t.subtotal, 'Descuento': t.descuento, 'Cargos': t.cargos, 'ITBMS': t.itbms, 'Total': t.total,
        'Estado': C().ESTADOS[o.estado]?.label || o.estado, 'Pagado': C().pagadoDe(o), 'En solicitud de pago': C().enSolicitudDe(o), 'Saldo': C().saldoDe(o),
        'Cotización': o.cotizacion || '', 'N.º del proveedor': o.numero_proveedor || '', 'Forma de pago': o.pago || '',
        'Preparó': o.preparado?.por_nombre || '', 'Aprobó': o.aprobacion?.por_nombre || '', 'Enviada el': f(o.enviada?.at),
        'Entrega estimada': C().dmy(o.entrega_estimada), 'Recepciones': (o.recepciones || []).map(r => `${r.numero} ${C().dmy(r.fecha)}`).join(', '),
      }; });
      const renglones = lista.flatMap(o => { const t = C().totales(o); return (o.lineas || []).map((l, i) => ({
        'Orden': o.numero || '', 'Fecha': C().dmy(o.fecha), 'Proveedor': prov(o), 'Estado': C().ESTADOS[o.estado]?.label || o.estado, 'Moneda': o.moneda || '',
        'Tipo': C().LINEA_TIPOS[l.tipo] || '', 'N.º de parte': l.parte || '', 'Descripción': l.descripcion || '',
        'Pedido': Number(l.cantidad) || 0, 'Recibido': C().recibidoDe(l), 'Falta': ['enviada', 'parcial'].includes(o.estado) ? C().pendienteDe(l) : 0,
        'Precio unitario': Number(l.precio) || 0, 'Total': t.lineas[i] || 0,
      })); });
      const wb = XLSX.utils.book_new();
      for (const [nombre, filas] of [['Órdenes de compra', ordenes], ['Renglones', renglones]]) {
        const ws = XLSX.utils.json_to_sheet(filas);
        ws['!cols'] = Object.keys(filas[0] || {}).map(k => ({ wch: Math.max(12, k.length + 2) }));
        XLSX.utils.book_append_sheet(wb, ws, nombre);
      }
      XLSX.writeFile(wb, `compras-${FMT.hoyISOPanama()}.xlsx`);
    } catch (e) { console.error(e); Toast.show(e.message || 'No se pudo generar el Excel.', 'bad'); }
  }

  document.addEventListener('DOMContentLoaded', () => {
    const hoy = new Date();
    mes = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}`;
    $('ocMesVer').value = mes;
    $('ocMesVer').addEventListener('change', () => { if (/^\d{4}-\d{2}$/.test($('ocMesVer').value)) { mes = $('ocMesVer').value; cargar(); } });
    $('ocFiltros').addEventListener('click', (e) => {
      const b = e.target.closest('[data-f]');
      if (!b) return;
      filtro = b.dataset.f; sel.clear(); pintar();
    });
    $('ocLista').addEventListener('change', (e) => {
      const c = e.target.closest('[data-oc-sel]');
      if (!c) return;
      if (c.checked) sel.add(c.dataset.ocSel); else sel.delete(c.dataset.ocSel);
      pintarLista(); pintarBarra();
    });
    $('ocLista').addEventListener('click', (e) => {
      if (e.target.closest('[data-oc-todas]')) {
        const marcables = visibles().filter(o => enLote(o).length);
        const todasOn = marcables.every(o => sel.has(o.id));
        for (const o of marcables) { if (todasOn) sel.delete(o.id); else sel.add(o.id); }
        pintarLista(); pintarBarra();
        return;
      }
      const b = e.target.closest('[data-oc-abrir]');
      if (!b) return;
      const o = todas.find(x => x.id === b.dataset.ocAbrir);
      if (!o) return;
      if (!panelVisible()) { abrir(o); return; }
      det = o.id;
      $('ocLista').querySelectorAll('.sp-card').forEach(c => c.classList.toggle('is-sel', c.dataset.ocId === det));
      pintarDetalle();
    });
    $('ocDetalle').addEventListener('click', async (e) => {
      const o = todas.find(x => x.id === det);
      if (!o) return;
      const r = e.target.closest('[data-oc-rec]');
      if (r) { imprimirRecepcion(o, Number(r.dataset.ocRec), r.dataset.que); return; }
      const b = e.target.closest('[data-oc-accion]');
      if (!b) return;
      b.disabled = true;
      try { if (await hacer(b.dataset.ocAccion, [o])) { sel.delete(o.id); await cargar(); } }
      finally { b.disabled = false; }
    });
    document.addEventListener('keydown', (e) => {
      if (!['ArrowDown', 'ArrowUp'].includes(e.key) || e.altKey || e.ctrlKey || e.metaKey || !panelVisible()) return;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || '') || document.querySelector('.modal-backdrop.open, .overlay')) return;
      const lista = visibles();
      const i = lista.findIndex(o => o.id === det);
      const sig = lista[i + (e.key === 'ArrowDown' ? 1 : -1)];
      if (!sig) return;
      e.preventDefault();
      det = sig.id;
      $('ocLista').querySelectorAll('.sp-card').forEach(c => c.classList.toggle('is-sel', c.dataset.ocId === det));
      $('ocLista').querySelector('.sp-card.is-sel')?.scrollIntoView({ block: 'nearest' });
      pintarDetalle();
    });
    let conPanel = null;
    window.addEventListener('resize', () => { const p = panelVisible(); if (p !== conPanel) { conPanel = p; if (yo) { pintarLista(); pintarDetalle(); } } });
    $('ocBarra').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-oc-lote]');
      if (!b) return;
      if (b.dataset.ocLote === 'limpiar') { sel.clear(); pintarLista(); pintarBarra(); return; }
      b.disabled = true;
      try { if (await hacer(b.dataset.ocLote, marcadas())) { sel.clear(); await cargar(); } }
      finally { b.disabled = false; }
    });
    $('ocAviso').addEventListener('click', (e) => { if (e.target.closest('[data-oc-config]')) configurar(); });
    const cerrarMenu = () => document.querySelectorAll('.overflow-menu-dropdown.open').forEach(m => m.classList.remove('open'));
    $('ocNueva').addEventListener('click', nueva);
    $('ocNuevaM').addEventListener('click', nueva);
    $('ocProveedores').addEventListener('click', () => { cerrarMenu(); hojaProveedores(); });
    $('ocExcel').addEventListener('click', () => { cerrarMenu(); excel(); });
    $('ocConfig').addEventListener('click', () => { cerrarMenu(); configurar(); });

    firebase.auth().onAuthStateChanged(async (user) => {
      if (!user) { window.location.href = '../login.html'; return; }
      try {
        const p = await Sesion.miPerfil(user);
        window.userRole = p.rol || '';
        if (!MODULOS.exigir(window.userRole, 'compras')) return;
        yo = { uid: user.uid, rol: p.rol, nombre: p.nombre || user.displayName || '', email: user.email || '' };
        S().usar(yo);
        [cfg, admins, provs] = await Promise.all([S().config(), S().administradores().catch(() => []), S().proveedores().catch(() => [])]);
        nombres = Object.fromEntries(admins.map(a => [a.uid, a.nombre]));
        $('ocConfig').hidden = yo.rol !== 'administrador';
        $('ocConfig').style.display = yo.rol === 'administrador' ? '' : 'none';
        const q = new URLSearchParams(location.search);
        if (FILTROS.some(f => f.id === q.get('ver'))) filtro = q.get('ver');
        await cargar();
        if (filtro === 'mias' && !deFiltro('mias').length && !q.get('ver')) {
          const con = FILTROS.find(f => f.id !== 'hechas' && deFiltro(f.id).length);
          if (con) { filtro = con.id; pintar(); }
        }
        const o = q.get('o') && (todas.find(x => x.id === q.get('o')) || await S().get(q.get('o')).catch(() => null));
        const suFiltro = o && (FILTROS.some(f => f.id === o.estado) ? o.estado : (C().EN_CAMINO.includes(o.estado) ? 'recibir' : (terminada(o) ? 'hechas' : 'pagar')));
        if (o && panelVisible() && deFiltro(suFiltro).some(x => x.id === o.id)) { filtro = suFiltro; det = o.id; pintar(); }
        else if (o) abrir(o);
      } catch (e) {
        console.error('[compras] arranque:', e);
        $('ocLista').innerHTML = `<div class="cm-vacio">No se pudo cargar. Revisa la conexión y recarga.</div>`;
      }
    });
  });
})();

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
// respaldo: en escritorio, a la derecha de la lista (se revisa un lote
// bajando por la lista, con la factura a la vista); en el teléfono, en una
// hoja. Enlace de los correos: ?ver=mias · una solicitud: ?s=<id>.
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
    { id: 'hechas', label: 'Terminadas', title: 'Pagadas y anuladas del mes elegido', tono: 'listo' },
  ];
  // Lo que se hace con varias a la vez, en el orden de los botones.
  const EN_LOTE = ['imprimir', 'devolver', 'enviar', 'revisar', 'aprobar', 'vobo', 'cuadro', 'pagar'];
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
    // Solo en la barra: el cuadro de las ACH para que Finanzas las apruebe en el banco.
    cuadro: { label: 'Cuadro para el banco', icon: 'table' },
  };
  // Lo que envía quien revisa va directo a aprobación (saltaRevision).
  const etiqueta = (a) => (a === 'enviar' && C().saltaRevision(yo, cfg) ? 'Enviar a aprobación' : BOTONES[a].label);

  let yo = null, cfg = null;
  let nombres = {};   // uid → nombre (administración)
  let admins = [];
  let todas = [];
  let filtro = 'mias';
  let mes = '';
  const sel = new Set();
  let det = null; // la solicitud abierta a la derecha (escritorio)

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
  // Cómo se dice cada medio en la pantalla, y qué número lo respalda.
  const MED_TXT = { ach: 'ACH', cheque: 'Cheque', transferencia: 'Transferencia' };
  const REF_TXT = { ach: 'Número de transacción del banco', cheque: 'Número del cheque', transferencia: 'Número de la transferencia' };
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
    // El respaldo: cuántos adjuntos trae, o que va sin factura mientras
    // todavía se puede corregir (la que nace de caja menuda lleva el suyo allá).
    const adj = (s.adjuntos || []).length;
    const sinAdj = !adj && !s.origen && ['borrador', 'revision', 'aprobacion'].includes(s.estado);
    return `<div class="sp-card${sel.has(s.id) ? ' is-on' : ''}${det === s.id ? ' is-sel' : ''}" data-sp-id="${esc(s.id)}">
      ${marcable ? `<label class="sp-check" title="Marcar para hacerlo junto con otras"><input type="checkbox" data-sp-sel="${esc(s.id)}"${sel.has(s.id) ? ' checked' : ''} aria-label="Marcar ${esc(s.numero || '')}"></label>` : '<span class="sp-check"></span>'}
      <button type="button" class="sp-card-b" data-sp-abrir="${esc(s.id)}">
        <span class="cm-card-monto">${d(s.monto)}</span>
        <span class="cm-card-main">
          <span class="cm-card-quien">${esc(s.beneficiario || '')}</span>
          <b>${esc(s.concepto || '')}</b>
          <span class="cm-card-sub">${sub}${adj ? ` · <span class="sp-clip" title="${adj} ${adj === 1 ? 'adjunto' : 'adjuntos'}"><i data-lucide="paperclip"></i>${adj}</span>` : ''}</span>
          ${sinAdj ? '<span class="sp-sin-adj">Sin factura adjunta</span>' : ''}
          ${espera ? `<span class="cm-card-espera${s.devolucion && s.estado === 'borrador' ? ' sp-devuelta' : ''}">${esc(espera)}</span>` : ''}
        </span>
        <span class="sp-chips">${s.urgente ? '<span class="bj-chip bj-chip--alerta">Urgente</span>' : ''}${chip(s)}</span>
      </button>
    </div>`;
  }

  function pintarFiltros() {
    const items = [{ id: 'mias', label: 'Me tocan', n: deFiltro('mias').length, all: true, active: filtro === 'mias' },
      ...FILTROS.map(f => ({ id: f.id, label: f.label, title: f.title, n: deFiltro(f.id).length, tono: f.tono, active: filtro === f.id }))];
    $('spFiltros').innerHTML = items.map(Bandeja.filtro).join('');
    $('spMesGrupo').hidden = filtro !== 'hechas';
  }

  function pintarAviso() {
    const el = $('spAviso');
    if (C().configLista(cfg)) { el.hidden = true; return; }
    el.hidden = false;
    // El texto en un solo <span>: el aviso es flex y si no cada trozo queda como una pieza aparte.
    el.innerHTML = `<span>Falta decir <b>quién revisa y quién aprueba</b>: sin eso no se puede enviar nada.${yo.rol === 'administrador' ? '' : ' Lo fija administración.'}</span>
      ${yo.rol === 'administrador' ? '<button type="button" class="btn btn-ghost btn-sm" data-sp-config>Configurar</button>' : ''}`;
  }

  // ¿Hay sitio para el detalle al lado? (En pantalla angosta abre en hoja.)
  const panelVisible = () => getComputedStyle($('spDetalle')).display !== 'none';

  function pintarLista() {
    const lista = visibles();
    // En escritorio siempre hay una abierta: la que estaba, o la primera. Al
    // revisar o aprobar una, sale de la lista y queda abierta la siguiente.
    if (panelVisible()) { if (!lista.some(s => s.id === det)) det = lista[0]?.id || null; } else det = null;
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
    // El cuadro para el banco va con lo que ya tiene el Vo.Bo. y espera el pago.
    const puede = (s) => { const a = C().acciones(s, yo, cfg); return a.includes('pagar') ? [...a, 'cuadro'] : a; };
    const comunes = EN_LOTE.filter(a => lista.every(s => puede(s).includes(a)));
    barra.hidden = false;
    barra.innerHTML = `<span class="sp-barra-n"><b>${lista.length}</b> ${lista.length === 1 ? 'marcada' : 'marcadas'} · <b>${d(suma(lista))}</b></span>
      <span class="sp-barra-b">
        <button type="button" class="btn btn-ghost btn-sm" data-sp-lote="limpiar">Quitar marcas</button>
        ${comunes.length ? comunes.map(a => `<button type="button" class="btn ${BOTONES[a].primary ? 'btn-primary' : BOTONES[a].danger ? 'btn-danger' : 'btn-ghost'} btn-sm" data-sp-lote="${a}"><i data-lucide="${BOTONES[a].icon || 'x'}"></i> ${esc(etiqueta(a))}</button>`).join('')
          : '<span class="sp-barra-no">Están en pasos distintos: marca solo las de un mismo paso.</span>'}
      </span>`;
    iconos(barra);
  }

  // El detalle a la derecha: la solicitud, su factura y los botones que me tocan.
  function pintarDetalle() {
    const cont = $('spDetalle');
    if (!panelVisible()) { cont.innerHTML = ''; return; }
    const s = todas.find(x => x.id === det);
    if (!s) { cont.innerHTML = `<div class="sp-detalle-vacio">${visibles().length ? 'Elige una solicitud para ver su respaldo.' : 'Aquí sale la solicitud con su factura.'}</div>`; return; }
    const acciones = C().acciones(s, yo, cfg);
    const orden = [...acciones].sort((a, b) => (BOTONES[a].primary ? 1 : 0) - (BOTONES[b].primary ? 1 : 0));
    cont.innerHTML = detalleHtml(s) + (orden.length ? `<div class="sp-acciones">${orden.map(a =>
      `<button type="button" class="btn ${BOTONES[a].danger ? 'btn-danger' : BOTONES[a].primary ? 'btn-primary' : 'btn-ghost'}" data-sp-accion="${a}">${BOTONES[a].icon ? `<i data-lucide="${BOTONES[a].icon}"></i> ` : ''}${esc(etiqueta(a))}</button>`).join('')}</div>` : '');
    iconos(cont);
    cont.scrollTop = 0;
    cargarAdjuntos(cont.querySelector('[data-sp-adjuntos]'), [...(s.adjuntos || []), ...(s.pago?.comprobante ? [s.pago.comprobante] : [])], { incrustar: true });
  }

  function pintar() { pintarAviso(); pintarFiltros(); pintarLista(); pintarDetalle(); pintarBarra(); }

  async function cargar() {
    try {
      todas = await S().lista({ desde: inicioDelMes() });
      for (const id of [...sel]) if (!todas.some(s => s.id === id)) sel.delete(id);
      pintar();
      // El contador del menú lateral, al día con lo que se acaba de mover.
      if (window.Layout?.toca) Layout.toca().then(T => T.refrescar()).catch(() => {});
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
          // Quien revisa no se revisa a sí misma: lo suyo va directo a aprobar.
          const directo = C().saltaRevision(yo, cfg);
          const aprueba = esc(nombres[cfg.aprobador_uid] || 'quien aprueba');
          const res = await Modal.sheet({
            title: directo ? 'Enviar a aprobación' : 'Enviar a revisión', icon: 'send', size: 'sm',
            html: `<div class="cm-form">
              <p class="cm-aviso cm-aviso--info">${directo
                ? `Envías <b>${esc(cuantas(lista))}</b> en un solo lote. Como tú revisas, van <b>ya revisadas</b> con tu firma y a ${aprueba} le llega <b>un correo</b> para aprobarlas.`
                : `Envías <b>${esc(cuantas(lista))}</b> en un solo lote. A ${esc(nombres[cfg.revisor_uid] || 'quien revisa')} le llega <b>un correo</b> con todas; después pasan a ${aprueba}.`}</p>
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
          Toast.show(`Lote ${res.lote} enviado: ${res.n} ${res.n === 1 ? 'solicitud' : 'solicitudes'} a ${res.directo ? 'aprobación' : 'revisión'}.`, 'ok');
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
        case 'pagar': return lista.length === 1 ? !!(await hojaPagar(lista[0])) : await hojaPagarVarias(lista);
        case 'cuadro': await cuadroBanco(lista); return false;
        default: return false;
      }
    } catch (e) { fallo(e); await cargar(); return false; }
  }

  // ── El cuadro para el banco ─────────────────────────────────────────────
  // Lo que contabilidad pega en el correo a Finanzas para aprobar las ACH en
  // el banco (antes, un Excel pegado como imagen). Se copia como tabla de
  // verdad: en Outlook se pega con su formato. Estilos en línea, que es lo
  // único que respetan los correos.
  function cuadroHtml(c) {
    const td = 'border:1px solid #000;padding:3px 6px;vertical-align:top;';
    const th = `${td}font-weight:bold;font-style:italic;text-align:center;`;
    return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:10pt;color:#000;">
      <p style="margin:0 0 2px;">De: ${esc(c.de)}</p>
      <p style="margin:0 0 10px;">Asunto: ${esc(c.asunto)}</p>
      <table style="border-collapse:collapse;font-family:Arial,Helvetica,sans-serif;font-size:10pt;color:#000;">
        <tr><th style="${th}"></th><th style="${th}">Proveedor</th><th style="${th}">Monto</th><th style="${th}">Descripción</th></tr>
        ${c.filas.map(f => `<tr><td style="${td}text-align:center;">${f.n}</td><td style="${td}">${esc(f.proveedor)}</td><td style="${td}text-align:right;white-space:nowrap;">${esc(C().dinero(f.monto).slice(1))}</td><td style="${td}">${esc(f.descripcion)}</td></tr>`).join('')}
        <tr><td style="${td}"></td><td style="${td}font-weight:bold;">Total a transferir</td><td style="${td}font-weight:bold;text-align:right;white-space:nowrap;">${esc(C().dinero(c.total).slice(1))}</td><td style="${td}"></td></tr>
      </table>
    </div>`;
  }

  async function copiarCuadro(c, nodo) {
    const html = cuadroHtml(c);
    try {
      if (!navigator.clipboard || !window.ClipboardItem) throw new Error('sin ClipboardItem');
      await navigator.clipboard.write([new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([c.plano], { type: 'text/plain' }),
      })]);
      return true;
    } catch (e) {
      // Navegador sin portapapeles enriquecido: se selecciona el cuadro y se copia.
      try {
        const r = document.createRange(); r.selectNodeContents(nodo);
        const selec = window.getSelection(); selec.removeAllRanges(); selec.addRange(r);
        const ok = document.execCommand('copy'); selec.removeAllRanges();
        return ok;
      } catch (e2) { return false; }
    }
  }

  async function cuadroBanco(lista) {
    const c = C().cuadroBanco(lista, { hoy: FMT.hoyISOPanama(), por: yo.nombre || '' });
    if (!c.filas.length) { Toast.show('Ninguna de las marcadas va por ACH: el cuadro es para las ACH.', 'warn'); return; }
    const fuera = c.fuera.length
      ? `<p class="cm-aviso cm-aviso--warn" style="margin:0 0 10px;">No entran en el cuadro (no van por ACH): ${c.fuera.map(x => `<b>${esc(x.numero)}</b> (${esc(x.mediante)})`).join(', ')}.</p>` : '';
    await Modal.sheet({
      title: 'Cuadro para el banco', icon: 'table', size: 'xl',
      html: `${fuera}<p class="form-hint" style="margin:0 0 10px;">${c.filas.length === 1 ? '1 transacción' : `${c.filas.length} transacciones`} por <b>${esc(d(c.total))}</b>. Cópialo y pégalo en el correo a Finanzas; cuando las ejecuten, registra los pagos con estas mismas marcadas.</p>
        <div class="sp-cuadro" data-sp-cuadro style="overflow-x:auto;background:#fff;padding:12px;border:1px solid var(--border-subtle,#e5e7eb);border-radius:8px;">${cuadroHtml(c)}</div>`,
      buttons: [{ action: 'cerrar', label: 'Cerrar' }, { action: 'copiar', label: 'Copiar para el correo', primary: true, icon: 'copy' }],
      async onAction(action, root) {
        if (action !== 'copiar') return action;
        if (await copiarCuadro(c, root.querySelector('[data-sp-cuadro]'))) { Toast.show('Cuadro copiado: pégalo en el correo.', 'ok'); return 'copiado'; }
        Toast.show('No se pudo copiar. Selecciona el cuadro con el ratón y cópialo (Ctrl+C).', 'bad');
        return false;
      },
    });
  }

  // ── Adjuntos ────────────────────────────────────────────────────────────
  // `incrustar` (el panel del escritorio): el PDF se muestra ahí mismo, con su
  // enlace debajo por si el navegador no lo pinta. En la hoja del teléfono
  // queda como enlace, que es lo que abre bien un PDF en el móvil.
  function cargarAdjuntos(cont, adjuntos, { incrustar = false } = {}) {
    if (!cont) return;
    (adjuntos || []).forEach((r, i) => {
      const a = document.createElement('a');
      a.className = 'cm-recibo'; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Cargando…';
      cont.appendChild(a);
      S().urlAdjunto(r.path).then((url) => {
        a.href = url;
        if (r.tipo === 'application/pdf' && incrustar) {
          const caja = document.createElement('div');
          caja.className = 'sp-pdf-caja';
          const marco = document.createElement('iframe');
          marco.className = 'sp-pdf'; marco.title = r.nombre || `Adjunto ${i + 1}`; marco.loading = 'lazy'; marco.src = url;
          a.className = ''; a.textContent = `Abrir ${r.nombre || 'el PDF'} en otra pestaña`;
          a.replaceWith(caja); caja.appendChild(marco); caja.appendChild(a);
        } else if (r.tipo === 'application/pdf') { a.classList.add('is-pdf'); a.textContent = r.nombre || `Adjunto ${i + 1} (PDF)`; }
        else { a.textContent = ''; const img = new Image(); img.alt = `Adjunto ${i + 1}`; img.loading = 'lazy'; img.src = url; a.appendChild(img); }
      }).catch(() => { a.textContent = 'No se pudo cargar el adjunto'; a.classList.add('is-error'); });
    });
  }

  // ── Detalle ─────────────────────────────────────────────────────────────
  const dato = (k, v) => (v ? `<div class="cm-dato"><dt>${esc(k)}</dt><dd>${v}</dd></div>` : '');
  // El código de la firma es el mismo que sale en la hoja impresa: así se
  // compara el papel con el sistema.
  const codigoDe = (f) => (f && f.codigo ? ` · código <span class="sp-codigo">${esc(C().codigoTxt(f.codigo))}</span>` : '');
  const firmaTxt = (f) => (f ? `${esc(f.por_nombre || '')}, ${fHora(f.at)}${codigoDe(f)}` : '');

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
    const origen = esc(C().origenTxt(s.origen));
    const hist = (s.historial || []).map(h =>
      `<li><b>${esc(h.accion || '')}</b> · ${esc(h.por_nombre || '')} <span>${fHora(h.at)}</span>${codigoDe(h)}${h.nota ? `<em>${esc(h.nota)}</em>` : ''}</li>`).join('');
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
      buttons: orden.map(a => ({ action: a, ...BOTONES[a], label: etiqueta(a) })),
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
  // `semilla` = { mediante, mes } de la que se acaba de guardar, cuando se
  // preparan varias seguidas ("Guardar y hacer otra").
  async function formulario(previo = null, semilla = null) {
    const f = previo
      ? { beneficiario: previo.beneficiario || '', monto: previo.monto, mediante: previo.mediante, concepto: previo.concepto || '', mes: previo.mes || '',
          solicitado_por: previo.solicitado_por || '', facturas: (previo.facturas || []).map(x => ({ ...x })), adjuntos: [...(previo.adjuntos || [])] }
      : { beneficiario: '', monto: '', mediante: semilla?.mediante || 'ach', concepto: '', mes: semilla?.mes || '', solicitado_por: '', facturas: [], adjuntos: [] };
    const fijo = !!previo?.origen; // nació de caja menuda o de una orden de compra: el monto y el concepto vienen de allá
    const dis = fijo ? ' disabled' : '';
    const filaFactura = (x = {}) => `<div class="sp-fac">
        <input type="text" class="form-input" data-fac="numero" placeholder="N.º de factura" maxlength="40" value="${esc(x.numero || '')}"${dis}>
        <input type="text" class="form-input" data-fac="descripcion" placeholder="Descripción" maxlength="200" value="${esc(x.descripcion || '')}"${dis}>
        <input type="text" inputmode="decimal" class="form-input" data-fac="monto" placeholder="0.00" value="${x.monto != null && x.monto !== '' ? esc(x.monto) : ''}"${dis}>
        ${fijo ? '' : '<button type="button" class="sp-fac-x" data-fac-quitar aria-label="Quitar factura">×</button>'}</div>`;
    const html = `<div class="cm-form">
      ${fijo ? `<p class="cm-aviso cm-aviso--info">${previo.origen.tipo === 'compras'
        ? `Viene de Compras (${esc(previo.origen.numero || '')}): el proveedor, el monto y el concepto son los de la orden. Para cambiarlos, anula esta solicitud y pídela de nuevo desde la orden. Aquí completas el mes y los adjuntos.`
        : `Viene de caja menuda (${esc(previo.origen.numero || '')}): el monto y el concepto son los del gasto. Aquí completas el mes y los adjuntos.`}</p>` : ''}
      <label class="cm-campo"><span>Páguese a la orden de</span>
        <input type="text" id="spBenef" class="form-input" maxlength="120" placeholder="Proveedor o persona" value="${esc(f.beneficiario)}"${dis}></label>
      <div class="cm-seg sp-seg sp-seg3" role="radiogroup" aria-label="Mediante">
        ${Object.entries(C().MEDIANTE).map(([k, v]) => `<button type="button" class="cm-seg-btn${f.mediante === k ? ' is-on' : ''}" data-sp-med="${k}"${dis}><b>${esc(MED_TXT[k] || v)}</b></button>`).join('')}
      </div>
      <label class="cm-campo"><span>En concepto de</span>
        <input type="text" id="spConcepto" class="form-input" maxlength="300" placeholder="Ej.: alquiler de oficina 5A, noviembre" value="${esc(f.concepto)}"${dis}></label>
      <div class="cm-campo"><span>Facturas que se pagan <em>(si son varias, una por línea)</em></span>
        <div id="spFacs">${f.facturas.map(filaFactura).join('')}</div>
        ${fijo ? '' : '<button type="button" class="btn btn-ghost btn-sm" id="spFacMas" style="align-self:flex-start;"><i data-lucide="plus"></i> Agregar factura</button>'}</div>
      <div class="cm-campo"><span>Factura y respaldo <em>(PDF o foto: es lo que ve quien revisa y quien aprueba)</em></span>
        <div class="cm-fotos-lista" id="spAdj"></div>
        <label class="btn btn-ghost cm-foto-btn" style="align-self:flex-start;"><i data-lucide="paperclip"></i> Adjuntar
          <input type="file" accept="image/*,application/pdf" hidden id="spAdjFile"></label></div>
      <div class="cm-dos">
        <label class="cm-campo cm-campo--monto"><span>Monto a pagar</span>
          <span class="cm-monto-in"><i>$</i><input type="text" inputmode="decimal" id="spMonto" class="form-input" placeholder="0.00" value="${esc(f.monto)}" autocomplete="off"${dis}></span></label>
        <label class="cm-campo"><span>Mes que se paga <em>(opcional)</em></span>
          <input type="month" id="spMes" class="form-input" value="${esc(f.mes)}"></label>
      </div>
      <label class="cm-campo"><span>Solicitado por <em>(si no es contabilidad)</em></span>
        <input type="text" id="spSolicita" class="form-input" maxlength="80" value="${esc(f.solicitado_por)}"${dis}></label>
    </div>`;
    let subiendo = 0;
    const leerFacs = (root) => [...root.querySelectorAll('.sp-fac')].map(r => ({
      numero: r.querySelector('[data-fac="numero"]').value, descripcion: r.querySelector('[data-fac="descripcion"]').value, monto: r.querySelector('[data-fac="monto"]').value,
    })).filter(x => x.numero.trim() || x.descripcion.trim() || String(x.monto).trim());
    const res = await Modal.sheet({
      title: previo ? `Corregir ${previo.numero || ''}` : 'Nueva solicitud de pago', icon: 'file-check', size: 'md', html,
      // "Guardar y hacer otra": el lote se prepara de corrido, sin volver a
      // "Nueva solicitud" por cada una.
      buttons: [{ action: 'cancelar', label: 'Cancelar' },
        ...(previo ? [] : [{ action: 'otra', label: 'Guardar y hacer otra' }]),
        { action: 'ok', label: previo ? 'Guardar' : 'Guardar borrador', primary: true }],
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
        if (action !== 'ok' && action !== 'otra') return action;
        if (subiendo) { Toast.show('Espera a que termine de subir el adjunto.', 'warn'); return false; }
        const datos = { ...f, beneficiario: root.querySelector('#spBenef').value, monto: root.querySelector('#spMonto').value,
          concepto: root.querySelector('#spConcepto').value, mes: root.querySelector('#spMes').value,
          solicitado_por: root.querySelector('#spSolicita').value, facturas: leerFacs(root) };
        const errores = C().validar(datos);
        if (errores.length) { Toast.show(errores[0], 'warn'); return false; }
        const btns = [...root.querySelectorAll('[data-sheet-action="ok"], [data-sheet-action="otra"]')];
        btns.forEach(b => { b.disabled = true; });
        try {
          const r = await S().llamar('guardar', { id: previo?.id, datos: C().contenido(datos) });
          return { ...r, otra: action === 'otra', semilla: { mediante: datos.mediante, mes: datos.mes } };
        } catch (e) { fallo(e); btns.forEach(b => { b.disabled = false; }); return false; }
      },
    });
    if (!res || res === 'cancelar') return null;
    Toast.show(previo ? `${res.numero} corregida.`
      : (res.otra ? `${res.numero} guardada como borrador.` : `${res.numero} guardada como borrador. Márcala junto con las demás y envía el lote.`), 'ok');
    return res;
  }

  // Una o varias seguidas: se queda en el formulario mientras elijan "hacer otra".
  async function nuevas() {
    let hechas = 0, r = null;
    do { r = await formulario(null, r?.semilla || null); if (r) hechas++; } while (r?.otra);
    if (hechas) { filtro = 'borrador'; await cargar(); }
  }

  // ── Registrar el pago ───────────────────────────────────────────────────
  async function hojaPagar(s) {
    let cp = null, subiendo = false;
    const res = await Modal.sheet({
      title: `Registrar el pago de ${s.numero || ''}`, icon: 'banknote', size: 'sm',
      html: `<div class="cm-form">
        <p class="cm-aviso cm-aviso--info">${esc(s.beneficiario || '')} · <b>${d(s.monto)}</b> por ${esc(MED_TXT[s.mediante] === 'ACH' ? 'ACH' : String(MED_TXT[s.mediante] || 'ACH').toLowerCase())}.</p>
        <label class="cm-campo"><span>Fecha del pago</span>
          <input type="date" id="spPagoFecha" class="form-input" max="${FMT.hoyISOPanama()}" value="${FMT.hoyISOPanama()}"></label>
        <label class="cm-campo"><span>${esc(REF_TXT[s.mediante] || REF_TXT.ach)}</span>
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
        if (!referencia) { Toast.show(`Falta: ${(REF_TXT[s.mediante] || REF_TXT.ach).toLowerCase()}.`, 'warn'); return false; }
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

  // Varios pagos de una vez (2026-12-03): cuando sale el lote de ACH del
  // banco no hay que abrir una ventana por solicitud. Una fecha para todos,
  // la referencia de cada uno y, si se quiere, un mismo comprobante. Se
  // registran uno tras otro: si alguno falla, los que ya entraron quedan
  // marcados y se reintenta el resto sin salir.
  async function hojaPagarVarias(lista) {
    const orden = [...lista].sort((a, b) => String(a.numero).localeCompare(String(b.numero)));
    let cp = null, subiendo = false, hechas = 0, ocupado = false;
    const listos = new Set();
    await Modal.sheet({
      title: `Registrar ${orden.length} pagos`, icon: 'banknote', size: 'md',
      html: `<div class="cm-form">
        <p class="cm-aviso cm-aviso--info">Registras el pago de <b>${esc(cuantas(orden))}</b>. Una fecha para todos y la referencia de cada uno.</p>
        <label class="cm-campo"><span>Fecha del pago</span>
          <input type="date" id="spPagoFecha" class="form-input" max="${FMT.hoyISOPanama()}" value="${FMT.hoyISOPanama()}"></label>
        <div class="cm-campo"><span>Referencia de cada pago <em>(transacción del banco o número del cheque)</em></span>
          <div class="sp-pagos">${orden.map(s => `<div class="sp-pago" data-pago="${esc(s.id)}">
            <span class="sp-pago-q"><b>${esc(s.numero || '')}</b> · ${d(s.monto)}<small>${esc(C().MEDIANTE[s.mediante] || '')} · ${esc(s.beneficiario || '')}</small></span>
            <input type="text" class="form-input" data-pago-ref maxlength="60" autocomplete="off" placeholder="${s.mediante === 'cheque' ? 'N.º del cheque' : 'N.º de transacción'}" aria-label="Referencia de ${esc(s.numero || '')}">
          </div>`).join('')}</div>
          <button type="button" class="btn btn-ghost btn-sm" id="spPagoCopiar" style="align-self:flex-start;">Usar la primera referencia en todas</button></div>
        <div class="cm-campo"><span>Comprobante <em>(opcional; el mismo para todas)</em></span>
          <div class="cm-fotos-lista" id="spPagoCp"></div>
          <label class="btn btn-ghost cm-foto-btn" style="align-self:flex-start;"><i data-lucide="paperclip"></i> Adjuntar comprobante
            <input type="file" accept="image/*,application/pdf" hidden id="spPagoFile"></label></div>
      </div>`,
      buttons: [{ action: 'cancelar', label: 'Cancelar' }, { action: 'ok', label: `Registrar los ${orden.length}`, primary: true }],
      onMount(root) {
        // Al escribir la que faltaba se le quita la marca roja.
        root.querySelector('.sp-pagos').addEventListener('input', (e) => e.target.closest('.sp-pago')?.classList.remove('is-mal'));
        root.querySelector('#spPagoCopiar').addEventListener('click', () => {
          const refs = [...root.querySelectorAll('[data-pago-ref]')];
          const v = refs[0]?.value.trim();
          if (!v) { Toast.show('Escribe la primera referencia.', 'warn'); refs[0]?.focus(); return; }
          refs.forEach(i => { if (!i.disabled) { i.value = v; i.closest('.sp-pago').classList.remove('is-mal'); } });
        });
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
        if (ocupado) return false;
        if (subiendo) { Toast.show('Espera a que termine de subir el comprobante.', 'warn'); return false; }
        const fecha = root.querySelector('#spPagoFecha').value;
        const filas = [...root.querySelectorAll('.sp-pago')].filter(f => !listos.has(f.dataset.pago));
        const vacia = filas.find(f => !f.querySelector('[data-pago-ref]').value.trim());
        filas.forEach(f => f.classList.toggle('is-mal', f === vacia));
        if (vacia) { Toast.show('Falta la referencia de una de las solicitudes.', 'warn'); vacia.querySelector('[data-pago-ref]').focus(); return false; }
        const btn = root.querySelector('[data-sheet-action="ok"]');
        ocupado = true; btn.disabled = true;
        try {
          for (const f of filas) {
            const ref = f.querySelector('[data-pago-ref]');
            await S().llamar('pagar', { id: f.dataset.pago, fecha, referencia: ref.value.trim(), comprobante: cp });
            listos.add(f.dataset.pago); hechas++;
            f.classList.add('is-ok'); ref.disabled = true;
          }
          return 'hecho';
        } catch (e) {
          fallo(e);
          Toast.show(hechas ? `Se registraron ${hechas} de ${orden.length}. Revisa la que falló y vuelve a registrar.` : 'No se registró ninguno.', 'warn');
          return false;
        } finally { ocupado = false; btn.disabled = false; }
      },
    });
    if (hechas) Toast.show(hechas === 1 ? '1 pago registrado.' : `${hechas} pagos registrados.`, 'ok');
    return hechas > 0;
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
      if (!s) return;
      if (!panelVisible()) { abrir(s); return; }
      det = s.id;
      $('spLista').querySelectorAll('.sp-card').forEach(c => c.classList.toggle('is-sel', c.dataset.spId === det));
      pintarDetalle();
    });
    // Los botones del detalle (escritorio).
    $('spDetalle').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-sp-accion]');
      if (!b) return;
      const s = todas.find(x => x.id === det);
      if (!s) return;
      b.disabled = true;
      try { if (await hacer(b.dataset.spAccion, [s])) { sel.delete(s.id); await cargar(); } }
      finally { b.disabled = false; }
    });
    // Flechas arriba y abajo: recorrer el lote sin el ratón.
    document.addEventListener('keydown', (e) => {
      if (!['ArrowDown', 'ArrowUp'].includes(e.key) || e.altKey || e.ctrlKey || e.metaKey || !panelVisible()) return;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || '') || document.querySelector('.modal-backdrop.open, .overlay')) return;
      const lista = visibles();
      const i = lista.findIndex(s => s.id === det);
      const sig = lista[i + (e.key === 'ArrowDown' ? 1 : -1)];
      if (!sig) return;
      e.preventDefault();
      det = sig.id;
      $('spLista').querySelectorAll('.sp-card').forEach(c => c.classList.toggle('is-sel', c.dataset.spId === det));
      $('spLista').querySelector('.sp-card.is-sel')?.scrollIntoView({ block: 'nearest' });
      pintarDetalle();
    });
    // Si la ventana cruza el ancho en que el detalle cabe al lado, se repinta.
    let conPanel = null;
    window.addEventListener('resize', () => { const p = panelVisible(); if (p !== conPanel) { conPanel = p; if (yo) { pintarLista(); pintarDetalle(); } } });
    $('spBarra').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-sp-lote]');
      if (!b) return;
      if (b.dataset.spLote === 'limpiar') { sel.clear(); pintarLista(); pintarBarra(); return; }
      b.disabled = true;
      try { if (await hacer(b.dataset.spLote, marcadas())) { sel.clear(); await cargar(); } }
      finally { b.disabled = false; }
    });
    $('spAviso').addEventListener('click', (e) => { if (e.target.closest('[data-sp-config]')) configurar(); });
    // "Nueva solicitud" va en el topbar (en el teléfono, en la barra). "Excel
    // del mes" y "Quién aprueba" viven en el menú "Más"; el Excel sale además
    // junto al mes cuando se miran las terminadas.
    const cerrarMenu = () => document.querySelectorAll('.overflow-menu-dropdown.open').forEach(m => m.classList.remove('open'));
    $('spNueva').addEventListener('click', nuevas);
    $('spNuevaM').addEventListener('click', nuevas);
    $('spExcel').addEventListener('click', () => { cerrarMenu(); excel(); });
    $('spExcelMes').addEventListener('click', excel);
    $('spConfig').addEventListener('click', () => { cerrarMenu(); configurar(); });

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
        $('spConfig').style.display = yo.rol === 'administrador' ? '' : 'none';
        const q = new URLSearchParams(location.search);
        if (FILTROS.some(f => f.id === q.get('ver'))) filtro = q.get('ver');
        await cargar();
        // Sin nada que me toque, mejor mostrar lo que hay en curso.
        if (filtro === 'mias' && !deFiltro('mias').length && !q.get('ver')) {
          const con = FILTROS.find(f => f.id !== 'hechas' && deFiltro(f.id).length);
          if (con) { filtro = con.id; pintar(); }
        }
        const s = q.get('s') && (todas.find(x => x.id === q.get('s')) || await S().get(q.get('s')).catch(() => null));
        // El enlace a una solicitud: en escritorio queda abierta a la derecha,
        // en el filtro de su paso; en el teléfono (o si es de otro mes), en hoja.
        const suFiltro = s && (FILTROS.some(f => f.id === s.estado) ? s.estado : 'hechas');
        if (s && panelVisible() && deFiltro(suFiltro).some(x => x.id === s.id)) { filtro = suFiltro; det = s.id; pintar(); }
        else if (s) abrir(s);
      } catch (e) {
        console.error('[pagos] arranque:', e);
        $('spLista').innerHTML = `<div class="cm-vacio">No se pudo cargar. Revisa la conexión y recarga.</div>`;
      }
    });
  });
})();

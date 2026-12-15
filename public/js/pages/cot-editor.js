// @ts-nocheck
// Editor de cotización — compartido por nueva-cotizacion.html y editar-cotizacion.html
// Renderiza el grid de 2 columnas: paneles (Cliente / Renglones / Condiciones) + Resumen.
(() => {
  let draft = null;
  let catalogos = null;
  let dragId = null;
  let overId = null;
  let subiendo = [];        // adjuntos en curso: [{ tmpId, nombre, pct }]
  // Rutas subidas en ESTA sesión del editor y todavía sin guardar: son las
  // únicas que se pueden borrar de Storage al quitarlas (ver quitarAdjunto).
  const subidosEnSesion = new Set();
  let userRol = null;       // rol del usuario actual (para política de envío)
  let policyCfg = null;     // { descuentoMaxPct, totalMax } desde empresa/config
  let dirty = false;        // hay cambios en pantalla que aún no se han guardado

  const $ = (id) => document.getElementById(id);
  const esc = FMT.esc; // helper canónico (core/formatting.js)
  const T = window.CotizacionTotales;

  // ── Utils ──────────────────────────────────────────────────────
  // Toda mutación del borrador ensucia la pantalla: el editor no autoguarda y
  // salir sin pulsar Guardar descarta el cambio en silencio (incidente
  // COT-2026-0040: se destildó la carta de presentación y la cotización salió
  // con ella porque el envío lee el documento de Firestore, no esta pantalla).
  // ── Respaldo local del borrador (auditoría A7) ──────────────────────────
  // Cerrar la pestaña, un crash o un "Salir" descuidado perdían TODOS los
  // renglones (decisión vieja de no tener autosave). El respaldo vive en
  // localStorage por usuario+documento, se escribe con debounce en cada
  // edición y se ofrece una vez al volver; guardar o descartar lo limpia.
  let _bkKey = null;
  let _bkTimer = null;
  function _bkProgramar() {
    if (!_bkKey) return;
    clearTimeout(_bkTimer);
    _bkTimer = setTimeout(() => {
      try { localStorage.setItem(_bkKey, JSON.stringify({ ts: Date.now(), draft })); }
      catch (_) { /* storage lleno o bloqueado: el respaldo es best-effort */ }
    }, 1200);
  }
  // Escritura inmediata (sin debounce) — antes de salir a crear el cliente.
  function _bkForzar() {
    if (!_bkKey) return;
    clearTimeout(_bkTimer);
    try { localStorage.setItem(_bkKey, JSON.stringify({ ts: Date.now(), draft })); }
    catch (_) { /* best-effort */ }
  }
  function _bkLimpiar() {
    clearTimeout(_bkTimer);
    if (_bkKey) { try { localStorage.removeItem(_bkKey); } catch (_) { /* sin storage */ } }
  }

  function marcarSucio() { dirty = true; _bkProgramar(); }
  function set(patch) { draft = { ...draft, ...patch }; marcarSucio(); renderTodo(); }
  function setItems(items) { draft = { ...draft, items }; marcarSucio(); renderItems(); renderSummary(); }
  function setCondiciones(condiciones) { draft = { ...draft, condiciones }; marcarSucio(); renderCondiciones(); }
  function fmtFechaCorta(iso) { return FMT.dateShort(iso); } // delega en el helper canónico

  // El subtítulo tiene que decir lo que Guardar hará DE VERDAD. Era un texto
  // fijo ("Al guardar se enviará una solicitud de aprobación a
  // ventas@cecomunica.com") heredado de cuando toda cotización pasaba por
  // aprobación; hoy un vendedor dentro de política envía la suya sin molestar
  // a nadie, y el texto lo hacía creer lo contrario (reporte COT-2026-0042:
  // $160.50, sin descuento — no se encoló ningún correo). Se recalcula en cada
  // render, así que cambia solo al cruzar el umbral mientras se arma.
  function subtituloNueva() {
    if (!userRol) return 'Al guardar quedará en borrador.';
    // El borrador entero, no un objeto armado a mano: requiereAprobacionPara
    // recalcula desde los items y necesita `itbmsPct` y `plazoMeses` para dar
    // el mismo veredicto que dará Guardar. Con el objeto recortado de antes,
    // el ITBMS salía 0 y una cotización al filo del techo se anunciaba como
    // "dentro de tu límite" y luego se guardaba pidiendo aprobación.
    const pol = CotState.requiereAprobacionPara({ doc: draft, rol: userRol, policy: policyCfg });
    if (!pol.requiere) {
      return 'Está dentro de tu límite de envío directo: al guardar queda lista para que tú mismo la envíes al cliente.';
    }
    return 'Requiere aprobación — ' + (pol.motivos[0] || '') + ' Al guardar se enviará la solicitud al aprobador.';
  }

  // ── Render principal ──────────────────────────────────────────
  function renderTodo() {
    const esNueva = document.body.dataset.modo === 'nueva';
    const titulo = esNueva ? 'Nueva cotización' : (draft.id || draft._docId);
    const subtitulo = esNueva ? subtituloNueva() : ('Editando · ' + (CotState.ESTADOS[draft.estado] || {}).label);

    $('editorMount').innerHTML = `
      <nav class="app-breadcrumbs" aria-label="Breadcrumb">
        <a href="index.html">Cotizaciones</a>
        <span class="app-breadcrumbs-sep"><i data-lucide="chevron-right"></i></span>
        <span class="app-breadcrumbs-current">${esc(titulo)}</span>
      </nav>

      <!-- Encabezado de contexto (formato único 2026-09-03): número, estado y
           acciones — misma anatomía que la ficha del cliente y las órdenes. -->
      <div class="ds-card ds-card-padded" style="margin-bottom:var(--sp-4);">
        <div class="fk-contexto" style="margin-bottom:0;">
          <div class="fk-avatar" style="font-size:var(--fs-micro);">COT</div>
          <div class="fk-quien">
            <h2 style="margin:0; font-size:18px; ${esNueva ? '' : 'font-family:var(--font-mono, ui-monospace);'}">${esc(titulo)}</h2>
            <p class="fk-meta" id="cotSubtitulo">${esc(subtitulo)}</p>
            ${esNueva ? '' : `<div class="fk-chips"><span class="fk-chip">${esc((CotState.ESTADOS[draft.estado] || {}).label || draft.estado || '')}</span></div>`}
          </div>
          <div class="fk-acciones">
            <button class="btn btn-ghost" id="btnCancelar"><i data-lucide="x"></i> Cancelar</button>
            <button class="btn btn-secondary" id="btnPreview"><i data-lucide="eye"></i> Vista previa</button>
            <button class="btn btn-primary" id="btnGuardar"><i data-lucide="save"></i> Guardar</button>
          </div>
        </div>
      </div>

      <div class="cc-editor-grid">
        <div>
          <!-- Cliente y datos -->
          <div class="cc-panel">
            <div class="cc-panel-head"><h3><i data-lucide="building-2"></i> Cliente y datos</h3></div>
            <div class="cc-panel-body" id="panelCliente"></div>
          </div>

          <!-- Renglones -->
          <div class="cc-panel">
            <div class="cc-panel-head">
              <h3><i data-lucide="list"></i> Renglones</h3>
              <span id="renglonesMeta" style="font-size:var(--fs-caption); color:var(--fg-3);"></span>
            </div>
            <div class="cc-panel-body">
              <div class="cc-items">
                <div class="cc-items-head">
                  <span></span><span>Descripción</span><span class="c">Cant.</span>
                  <span class="c">Modalidad</span>
                  <span class="r">Precio unit.</span><span class="c">Desc. %</span>
                  <span class="r">Total</span><span></span>
                </div>
                <div id="itemsList"></div>
              </div>
              <button class="btn btn-secondary cc-add-row" id="btnAddItem"><i data-lucide="plus"></i> Agregar renglón</button>
            </div>
          </div>

          <!-- Condiciones -->
          <div class="cc-panel">
            <div class="cc-panel-head">
              <h3><i data-lucide="clipboard-check"></i> Condiciones</h3>
              <select class="form-select" id="plantillaCond" style="width:240px; height:32px;">
                <option value="">Aplicar plantilla…</option>
                ${CotState.PLANTILLAS_COND.map(p => `<option value="${p.id}">${esc(p.nombre)}</option>`).join('')}
              </select>
            </div>
            <div class="cc-panel-body">
              <div id="condList"></div>
              <button class="btn btn-secondary cc-add-row" id="btnAddCond"><i data-lucide="plus"></i> Agregar condición</button>
            </div>
          </div>

          <!-- Carta de presentación. Solo cotizaciones comerciales: las de taller
               salen de una orden de servicio, el cliente ya nos conoce. -->
          ${CotState.esCotizacionDeTaller(draft) ? '' : `
          <div class="cc-panel">
            <div class="cc-panel-head"><h3><i data-lucide="file-text"></i> Carta de presentación</h3></div>
            <div class="cc-panel-body">
              <label style="display:flex; align-items:flex-start; gap:10px; cursor:pointer; font-size:var(--fs-body-s); line-height:1.5;">
                <input type="checkbox" id="chkCarta" ${draft.incluye_carta !== false ? 'checked' : ''} style="width:18px; height:18px; flex:none; margin-top:1px;">
                <span>
                  <b>Incluir carta de presentación</b><br>
                  <span style="color:var(--fg-3);">Antepone 2 páginas institucionales (quiénes somos, cifras, servicios y sectores) al documento que recibe el cliente. Desmárcala si es un cliente recurrente que ya la conoce.</span>
                  <span id="cartaEstado" style="display:block; margin-top:6px; font-weight:600; color:var(--fg-2);"></span>
                </span>
              </label>
            </div>
          </div>
          `}

          <!-- Adjuntos (brochures / fichas técnicas que viajan con la propuesta) -->
          <div class="cc-panel">
            <div class="cc-panel-head">
              <h3><i data-lucide="paperclip"></i> Adjuntos</h3>
              <span id="adjuntosMeta" style="font-size:var(--fs-caption); color:var(--fg-3);"></span>
            </div>
            <div class="cc-panel-body">
              <p style="font-size:var(--fs-dense); color:var(--fg-3); margin:0 0 12px; line-height:1.5;">
                Archivos que se enviarán junto con la cotización al cliente (p.ej. el brochure del radio). PDF o imágenes, hasta 10 MB cada uno.
              </p>
              <div id="adjuntosList"></div>
              <input type="file" id="inpAdjunto" accept="application/pdf,image/*" multiple hidden>
              <button class="btn btn-secondary cc-add-row" id="btnAddAdjunto"><i data-lucide="paperclip"></i> Agregar archivo</button>
            </div>
          </div>
        </div>

        <!-- Sidebar resumen -->
        <div class="cc-summary">
          <div class="cc-panel">
            <div class="cc-panel-head"><h3><i data-lucide="calculator"></i> Resumen</h3></div>
            <div class="cc-panel-body" id="panelResumen"></div>
          </div>
        </div>
      </div>
    `;

    renderCliente();
    renderItems();
    renderCondiciones();
    renderAdjuntos();
    renderSummary();
    bindHeader();
    // Ausente en cotizaciones de taller (el panel no se renderiza).
    const chkCarta = $('chkCarta');
    if (chkCarta) { chkCarta.addEventListener('change', onToggleCarta); pintarEstadoCarta(); }
    if (typeof lucide !== 'undefined') lucide.createIcons();
  }

  function pintarEstadoCarta() {
    const el = $('cartaEstado');
    if (!el) return;
    const on = draft.incluye_carta !== false;
    el.textContent = on
      ? '→ Se enviará CON la carta (2 páginas antes de la cotización).'
      : '→ Se enviará SIN la carta.';
    el.style.color = on ? 'var(--fg-2)' : 'var(--warn)';
  }

  // La casilla se persiste al instante en una cotización ya creada. El envío al
  // cliente —sea desde el detalle o al aprobar desde el listado— lee el
  // documento de Firestore, no este borrador: si el destildado esperaba a que
  // alguien pulsara Guardar, salía la carta igual (COT-2026-0040). En una
  // cotización nueva todavía no hay documento: viaja en el primer Guardar.
  async function onToggleCarta(e) {
    const chk = e.target;
    const val = chk.checked;
    draft.incluye_carta = val;
    pintarEstadoCarta();
    if (!draft._docId) { marcarSucio(); return; }
    chk.disabled = true;
    try {
      await CotizacionesService.updateCotizacion(draft._docId, {
        incluye_carta: val,
        fecha_modificacion: firebase.firestore.FieldValue.serverTimestamp(),
      });
      Toast.show(val ? 'Se enviará con carta de presentación.' : 'Se enviará sin carta de presentación.', 'ok');
    } catch (err) {
      draft.incluye_carta = !val;
      chk.checked = !val;
      pintarEstadoCarta();
      Toast.show('No se pudo guardar la casilla: ' + (err?.message || err), 'bad');
    } finally {
      chk.disabled = false;
    }
  }

  // ── Cliente y meta ────────────────────────────────────────────
  function renderCliente() {
    const cliente = catalogos.clientesById[draft.clienteId] || {};
    const emisor = catalogos.emisor;
    const vence = T.validezVence(draft);
    // Valores efectivos (override por-cotización si el usuario los completó)
    const dirA = draft.dirigido_a || cliente.representante || '';
    const dirEmail = draft.dirigido_email || cliente.email || '';
    $('panelCliente').innerHTML = `
      <div class="cc-dp">
        <div class="cc-dp-card">
          <div class="cc-dp-lbl">De</div>
          <div class="cc-dp-co">${esc(emisor.razon)}</div>
          <div class="cc-dp-ln">
            RUC <span class="mono">${esc(emisor.ruc)}</span><br>
            ${esc(emisor.dir1)}<br>${esc(emisor.dir2)}<br>
            Tel <span class="mono">${esc(emisor.tel)}</span>
          </div>
        </div>
        <div class="form-field">
          <label class="form-label" style="display:flex; align-items:center; justify-content:space-between;">
            <span>Cliente (Para) <span class="req"></span></span>
            <button type="button" class="btn btn-ghost btn-sm" id="btnNuevoCliente" style="height:24px; padding:0 8px; font-size:var(--fs-micro);">
              <i data-lucide="plus"></i> Nuevo cliente
            </button>
          </label>
          <div id="comboCliente"></div>
          <div class="cc-dp-ln" style="margin-top:8px;">
            ${cliente.representante ? `<b>Representante legal:</b> ${esc(cliente.representante)}<br>` : ''}
            RUC <span class="mono">${esc(cliente.ruc || '—')}</span><br>
            Tel <span class="mono">${esc(cliente.tel || '—')}</span> · ${esc(cliente.email || '')}
          </div>
        </div>
      </div>

      <!-- Dirigido a / Email destinatario (override del cliente) -->
      <div class="cc-meta-grid" style="margin-top:16px; grid-template-columns:1fr 1fr;">
        <div class="form-field">
          <label class="form-label">Atención / Dirigido a</label>
          <input type="text" class="form-input" id="inpDirigidoA"
                 value="${esc(dirA)}"
                 placeholder="${esc(cliente.representante || 'Nombre del destinatario')}">
          <span class="form-hint" style="font-size:var(--fs-micro); color:var(--fg-3);">
            Por defecto se usa el representante legal del cliente. Puedes cambiarlo si la cotización va a otra persona.
          </span>
        </div>
        <div class="form-field">
          <label class="form-label">Email destinatario</label>
          <input type="email" class="form-input" id="inpDirigidoEmail"
                 value="${esc(dirEmail)}"
                 placeholder="${esc(cliente.email || 'destino@empresa.com')}">
          <span class="form-hint" style="font-size:var(--fs-micro); color:var(--fg-3);">
            Correo al que se enviará la cotización (puede diferir del email del cliente).
          </span>
        </div>
      </div>

      <div class="cc-meta-grid" style="margin-top:16px;">
        <div class="form-field">
          <label class="form-label">Fecha</label>
          <input type="date" class="form-input" id="inpFecha" value="${esc(draft.fecha)}">
        </div>
        <div class="form-field">
          <label class="form-label">Validez (días)</label>
          <input type="number" class="form-input" id="inpValidez" min="1" value="${esc(draft.validezDias)}">
        </div>
        <div class="form-field">
          <label class="form-label">Moneda</label>
          <select class="form-select" id="selMoneda">
            <option value="USD" ${draft.moneda === 'USD' ? 'selected' : ''}>USD</option>
            <option value="PAB" ${draft.moneda === 'PAB' ? 'selected' : ''}>PAB</option>
          </select>
        </div>
        <div class="form-field">
          <label class="form-label">Vendedor (firmante)</label>
          <select class="form-select" id="selEjec">
            <option value="">—</option>
            ${catalogos.ejecutivos.map(e => `<option value="${esc(e.id)}" ${e.id === draft.ejecutivoId ? 'selected' : ''}>${esc(e.nombre)}</option>`).join('')}
          </select>
        </div>
        <div class="form-field">
          <label class="form-label">Vence</label>
          <input type="text" class="form-input" disabled value="${esc(fmtFechaCorta(vence))}">
        </div>
      </div>

      <div class="form-field" style="margin-top:16px;">
        <label class="form-label">Texto de introducción</label>
        <textarea class="form-textarea" rows="2" id="inpIntro">${esc(draft.intro)}</textarea>
      </div>
    `;

    $('btnNuevoCliente').addEventListener('click', () => {
      const destino = '../clientes/ficha.html?nuevo=1&from=cotizacion';
      // Auditoría UX 2026-09-28 (P0 #19): la ficha vuelve a nueva-cotizacion
      // con ?cliente_id=; en modo NUEVA se fuerza el respaldo para que lo
      // escrito se recupere al volver (y el cliente se aplica encima). En
      // edición el regreso cae en otra cotización nueva: pasa por salir().
      if (document.body.dataset.modo === 'nueva') {
        if (dirty) { _bkForzar(); dirty = false; }
        location.href = destino;
      } else {
        salir(destino);
      }
    });
    CotState.mountClienteCombo('comboCliente', {
      clientes: catalogos.clientes,
      selectedId: draft.clienteId,
      onSelect: (newId) => {
        // Auto-ajusta ITBMS al flag itbms_exento del cliente (mismo patrón que contratos).
        const cli = catalogos.clientesById[newId];
        const patch = { clienteId: newId };
        if (cli) {
          patch.itbmsPct = cli.itbms_exento ? 0 : Math.round(FMT.ITBMS_RATE * 100);
        }
        set(patch);
      },
    });
    $('inpDirigidoA').addEventListener('input', (e) => { draft.dirigido_a = e.target.value; });
    $('inpDirigidoEmail').addEventListener('input', (e) => { draft.dirigido_email = e.target.value; });
    $('inpFecha').addEventListener('change', (e) => { draft.fecha = e.target.value; renderCliente(); });
    $('inpValidez').addEventListener('input', (e) => { draft.validezDias = Number(e.target.value || 0); });
    $('inpValidez').addEventListener('change', () => renderCliente());
    $('selMoneda').addEventListener('change', (e) => { draft.moneda = e.target.value; });
    $('selEjec').addEventListener('change', (e) => { draft.ejecutivoId = e.target.value; });
    $('inpIntro').addEventListener('input', (e) => { draft.intro = e.target.value; });
    if (typeof lucide !== 'undefined') lucide.createIcons();
  }

  // ── Renglones ─────────────────────────────────────────────────
  function renderItems() {
    const total = draft.items.length;
    const unidades = T.cuenta(draft.items);
    $('renglonesMeta').textContent = total + ' líneas · ' + unidades + ' unidades';

    const list = $('itemsList');
    list.innerHTML = draft.items.map(it => itemRowHtml(it)).join('');

    // Bind por fila
    list.querySelectorAll('.cc-item-row').forEach(row => bindItemRow(row));
    if (typeof lucide !== 'undefined') lucide.createIcons();
  }

  // Sufijo "/mes" del total de un renglón que se cobra cada mes.
  const perMes = (it) => (T.esMensual(it) ? '<span class="cc-per">/mes</span>' : '');

  // Título del precio según cómo se cobra el renglón.
  const tituloPrecio = (it) => (T.esMensual(it) ? 'Precio POR MES de cada unidad' : 'Precio unitario (pago único)');

  function itemRowHtml(it) {
    const mod = T.modalidadDe(it);
    const totalLinea = FMT.money(T.lineTotal(it));
    // Las cuatro modalidades: venta/alquiler (equipo) y servicio único/mensual
    // (activación, GPS, consola…). Un select y no botones: cuatro no caben.
    const opciones = Object.entries(T.MODALIDADES).map(([k, m]) =>
      `<option value="${k}" ${k === mod ? 'selected' : ''}>${m.label}</option>`).join('');
    return `
      <div class="cc-item-row cc-mod-${mod}" data-id="${it.id}" draggable="true">
        <span class="cc-item-reorden">
          <span class="cc-item-handle" title="Arrastrar para reordenar"><i data-lucide="grip-vertical"></i></span>
          <span class="cc-item-arrows">
            <button type="button" class="cc-arrow cc-arrow-up" aria-label="Subir renglón" title="Subir"><i data-lucide="chevron-up"></i></button>
            <button type="button" class="cc-arrow cc-arrow-down" aria-label="Bajar renglón" title="Bajar"><i data-lucide="chevron-down"></i></button>
          </span>
        </span>
        <div class="cc-item-desc">
          <input class="form-input cc-item-nombre" placeholder="Buscar producto o escribir descripción…" value="${esc(it.nombre)}" autocomplete="off">
          <div class="cc-item-spec"><input class="form-input cc-item-spec-input" placeholder="Especificación (opcional)" value="${esc(it.spec)}"></div>
          <div class="cc-cat-pop" hidden></div>
        </div>
        <input class="form-input ctr-input cc-item-cant" type="number" min="0" value="${esc(it.cant)}">
        <select class="form-select cc-item-mod" aria-label="Modalidad del renglón"
          title="Equipo en venta o alquiler, o servicio de pago único o mensual">${opciones}</select>
        <input class="form-input num-input cc-item-precio" type="number" min="0" step="0.01" value="${esc(it.precio)}"
          title="${tituloPrecio(it)}">
        <input class="form-input ctr-input cc-item-descpct" type="number" min="0" max="100" value="${esc(it.desc)}">
        <span class="cc-item-total">${totalLinea}${perMes(it)}</span>
        <button class="btn btn-ghost btn-icon btn-sm cc-item-del" title="Eliminar"><i data-lucide="trash-2"></i></button>
      </div>
    `;
  }

  // Mueve un renglón `delta` posiciones. Es la misma operación que hace el
  // drop del arrastre; existe aparte porque los eventos HTML5 de arrastre no
  // se disparan en pantallas táctiles — en iPad la manija mostraba el cursor
  // de agarre y no pasaba nada.
  function moverItem(id, delta) {
    const arr = draft.items.slice();
    const i = arr.findIndex(x => x.id === id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= arr.length) return;
    [arr[i], arr[j]] = [arr[j], arr[i]];
    setItems(arr);
    // El re-render destruye el botón que tenía el foco: se devuelve al mismo
    // botón de la fila movida para poder encadenar pulsaciones.
    const sel = delta < 0 ? '.cc-arrow-up' : '.cc-arrow-down';
    document.querySelector(`.cc-item-row[data-id="${id}"] ${sel}`)?.focus();
  }

  function bindItemRow(row) {
    const id = row.dataset.id;
    const getIt = () => draft.items.find(x => x.id === id);
    const upd = (patch) => {
      const it = getIt(); if (!it) return;
      Object.assign(it, patch);
      // Actualiza total de la fila sin re-render completo (con su "/mes": antes
      // se perdía al teclear y el total mensual parecía un pago único).
      row.querySelector('.cc-item-total').innerHTML = FMT.money(T.lineTotal(it)) + perMes(it);
      renderSummary();
    };

    row.querySelector('.cc-item-nombre').addEventListener('input', (e) => { upd({ nombre: e.target.value }); openCatPop(row, e.target.value); });
    row.querySelector('.cc-item-nombre').addEventListener('focus', (e) => openCatPop(row, e.target.value));
    row.querySelector('.cc-item-nombre').addEventListener('keydown', (e) => onCatKeydown(e, row));
    row.querySelector('.cc-item-spec-input').addEventListener('input', (e) => { const it = getIt(); if (it) it.spec = e.target.value; });
    // Clamp (auditoría): el min/max del HTML no bloquea el tecleo — un "150"
    // en descuento producía totales NEGATIVOS sin ninguna señal.
    row.querySelector('.cc-item-cant').addEventListener('input', (e) => upd({ cant: Math.max(0, Number(e.target.value || 0)) }));
    row.querySelector('.cc-item-precio').addEventListener('input', (e) => upd({ precio: Math.max(0, Number(e.target.value || 0)) }));
    row.querySelector('.cc-item-descpct').addEventListener('input', (e) => {
      if (Number(e.target.value) > 100) e.target.value = 100;
      upd({ desc: Math.min(100, Math.max(0, Number(e.target.value || 0))) });
    });
    row.querySelector('.cc-item-del').addEventListener('click', () => {
      setItems(draft.items.filter(x => x.id !== id));
    });

    // Reorden sin arrastre (táctil y teclado).
    row.querySelector('.cc-arrow-up').addEventListener('click', () => moverItem(id, -1));
    row.querySelector('.cc-arrow-down').addEventListener('click', () => moverItem(id, +1));

    // Modalidad: al cambiar se re-renderiza la fila entera porque cambian el
    // rótulo del total (/mes), el título del precio y el color del borde.
    row.querySelector('.cc-item-mod').addEventListener('change', (e) => {
      const it = getIt(); if (!it) return;
      const nueva = e.target.value;
      if (T.modalidadDe(it) === nueva) return;
      it.modalidad = nueva;
      // Un EQUIPO del catálogo tiene un precio de venta y otro de alquiler: el
      // guardado es el de la otra modalidad y no significa nada en esta, así
      // que se propone el del catálogo o se limpia. Un servicio, o un renglón
      // escrito a mano, conserva su precio: pasar "GPS $12" de Venta a
      // Servicio mensual es corregir CÓMO se cobra, no cuánto.
      const cat = (catalogos.catalogo || []).find(c => !c.esCargo && it.modelo && c.modelo === it.modelo);
      const equipo = nueva === 'venta' || nueva === 'alquiler';
      let sinPrecio = false;
      if (cat && equipo) {
        const sug = CotState.precioSugerido(cat, nueva);
        it.precio = sug != null ? sug : 0;
        sinPrecio = sug == null;
      }
      if (!draft.plazoMeses && T.esMensual(it)) draft.plazoMeses = 12;
      renderItems();
      renderSummary();
      if (sinPrecio) {
        Toast.show(`${cat.nombre} no tiene ${nueva === 'alquiler' ? 'tarifa de alquiler' : 'precio de venta'} en el catálogo — escríbelo a mano.`, 'warn');
      }
    });

    // Drag/drop
    row.addEventListener('dragstart', () => { dragId = id; row.classList.add('cc-dragging'); });
    row.addEventListener('dragend', () => { row.classList.remove('cc-dragging'); dragId = null; clearDragOver(); });
    row.addEventListener('dragover', (e) => { e.preventDefault(); if (dragId && dragId !== id) { clearDragOver(); row.classList.add('cc-drag-over'); overId = id; } });
    row.addEventListener('drop', (e) => {
      e.preventDefault();
      if (!dragId || dragId === id) return;
      const arr = draft.items.slice();
      const fi = arr.findIndex(x => x.id === dragId);
      const ti = arr.findIndex(x => x.id === id);
      const [moved] = arr.splice(fi, 1);
      arr.splice(ti, 0, moved);
      setItems(arr);
    });
  }

  function clearDragOver() {
    document.querySelectorAll('.cc-item-row.cc-drag-over').forEach(el => el.classList.remove('cc-drag-over'));
    overId = null;
  }

  // ── Autocompletar catálogo ────────────────────────────────────
  function openCatPop(row, term) {
    const pop = row.querySelector('.cc-cat-pop');
    const t = (term || '').toLowerCase();
    const matches = (catalogos.catalogo || [])
      .filter(c => c.activo !== false)
      .filter(c => !t || (c.nombre + ' ' + c.modelo + ' ' + c.cat).toLowerCase().includes(t))
      .slice(0, 8);
    if (!matches.length) { pop.hidden = true; pop.innerHTML = ''; return; }
    // Los dos precios a la vista, con el de la modalidad de esta fila
    // resaltado: el vendedor decide con la comparación delante, y "sin
    // precio" se dice en vez de mostrar un $0.00 que parece una ganga.
    const it = draft.items.find(x => x.id === row.dataset.id);
    const mod = T.modalidadDe(it);
    const precioChip = (p, m) => {
      const v = CotState.precioSugerido(p, m);
      const activo = m === mod ? ' es-activo' : '';
      const txt = v != null ? FMT.money(v) + (T.MODALIDADES[m].mensual ? '/mes' : '') : 'sin precio';
      return `<span class="cc-cat-price${activo}${v == null ? ' es-vacio' : ''}">${txt}</span>`;
    };
    // Un servicio del catálogo de cargos (activación, GPS, consola…) trae su
    // forma de cobro: un solo chip, con su modalidad.
    pop.innerHTML = matches.map((p, i) => `
      <div class="cc-cat-item${i === 0 ? ' active' : ''}" data-key="${esc(p.key)}">
        <div class="cc-cat-name">${esc(p.nombre)}</div>
        <div class="cc-cat-meta">
          ${p.esCargo
            ? `<span>${esc(T.MODALIDADES[p.modalidad].label)}</span>${precioChip(p, p.modalidad)}`
            : `<span class="cc-cat-model">${esc(p.modelo)}</span>
          <span>${esc(p.cat)}</span>
          ${precioChip(p, 'venta')}
          ${precioChip(p, 'alquiler')}`}
        </div>
      </div>
    `).join('');
    pop.hidden = false;
    pop.querySelectorAll('.cc-cat-item').forEach(el => {
      el.addEventListener('mousedown', (ev) => { ev.preventDefault(); pickCat(row, el.dataset.key); });
    });
  }
  function pickCat(row, key) {
    const p = (catalogos.catalogo || []).find(x => x.key === key);
    if (!p) return;
    const id = row.dataset.id;
    const it = draft.items.find(x => x.id === id);
    if (!it) return;
    // Servicio del catálogo de cargos: el renglón toma su modalidad (único o
    // mensual) y su monto, igual que en el contrato. Se repinta la fila entera
    // porque cambian el selector, el borde y el "/mes".
    if (p.esCargo) {
      it.modelo = ''; it.nombre = p.nombre; it.spec = p.spec || '';
      it.modalidad = p.modalidad;
      const sug = CotState.precioSugerido(p, p.modalidad);
      it.precio = sug != null ? sug : 0;
      if (!draft.plazoMeses && T.esMensual(it)) draft.plazoMeses = 12;
      renderItems();
      renderSummary();
      if (sug == null) {
        Toast.show(`${p.nombre} no tiene monto en el catálogo de cargos — escríbelo a mano.`, 'warn');
        document.querySelector(`.cc-item-row[data-id="${id}"] .cc-item-precio`)?.focus();
      }
      return;
    }
    // Un equipo sobre un renglón que estaba como servicio vuelve a venta: el
    // catálogo de equipos solo tiene precio de venta y de alquiler.
    if (!['venta', 'alquiler'].includes(T.modalidadDe(it))) {
      it.modalidad = 'venta';
      row.className = 'cc-item-row cc-mod-venta';
      row.querySelector('.cc-item-mod').value = 'venta';
    }
    // El precio que se carga depende de la modalidad de ESTA fila: el de venta
    // es un pago único y el de alquiler es por mes.
    const mod = T.modalidadDe(it);
    const sug = CotState.precioSugerido(p, mod);
    it.modelo = p.modelo; it.nombre = p.nombre; it.spec = p.spec;
    it.precio = sug != null ? sug : 0;
    row.querySelector('.cc-item-nombre').value = p.nombre;
    row.querySelector('.cc-item-spec-input').value = p.spec || '';
    row.querySelector('.cc-item-precio').value = it.precio;
    row.querySelector('.cc-item-total').innerHTML =
      FMT.money(T.lineTotal(it)) + perMes(it);
    row.querySelector('.cc-cat-pop').hidden = true;
    // Sin precio cargado NO se escribe 0 en silencio: un cero parece un precio
    // real y así salían propuestas en $0.00. Se avisa y se enfoca el campo.
    if (sug == null) {
      Toast.show(`${p.nombre} no tiene ${mod === 'alquiler' ? 'tarifa de alquiler' : 'precio de venta'} en el catálogo — escríbelo a mano.`, 'warn');
      row.querySelector('.cc-item-precio').focus();
    }
    renderSummary();
  }
  function onCatKeydown(e, row) {
    const pop = row.querySelector('.cc-cat-pop');
    if (pop.hidden) return;
    const items = [...pop.querySelectorAll('.cc-cat-item')];
    const idx = items.findIndex(el => el.classList.contains('active'));
    if (e.key === 'ArrowDown') { e.preventDefault(); const n = Math.min(idx + 1, items.length - 1); items.forEach(i => i.classList.remove('active')); items[n]?.classList.add('active'); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); const n = Math.max(idx - 1, 0); items.forEach(i => i.classList.remove('active')); items[n]?.classList.add('active'); }
    else if (e.key === 'Enter') { e.preventDefault(); const act = items.find(i => i.classList.contains('active')); if (act) pickCat(row, act.dataset.key); }
    else if (e.key === 'Escape') { pop.hidden = true; }
  }

  // Cierra popovers al click fuera
  document.addEventListener('mousedown', (e) => {
    document.querySelectorAll('.cc-item-row').forEach(row => {
      if (!row.contains(e.target)) row.querySelector('.cc-cat-pop').hidden = true;
    });
  });

  // ── Condiciones ───────────────────────────────────────────────
  function renderCondiciones() {
    const cont = $('condList');
    cont.innerHTML = draft.condiciones.map((c, i) => `
      <div class="cc-cond-row" data-i="${i}">
        <input class="form-input cc-cond-k" placeholder="Concepto" value="${esc(c.k)}">
        <input class="form-input cc-cond-v" placeholder="Detalle" value="${esc(c.v)}">
        <button class="btn btn-ghost btn-icon btn-sm cc-item-del" title="Eliminar"><i data-lucide="trash-2"></i></button>
      </div>
    `).join('');
    cont.querySelectorAll('.cc-cond-row').forEach(row => {
      const i = Number(row.dataset.i);
      row.querySelector('.cc-cond-k').addEventListener('input', (e) => { draft.condiciones[i].k = e.target.value; });
      row.querySelector('.cc-cond-v').addEventListener('input', (e) => { draft.condiciones[i].v = e.target.value; });
      row.querySelector('.cc-item-del').addEventListener('click', () => {
        setCondiciones(draft.condiciones.filter((_, j) => j !== i));
      });
    });
    if (typeof lucide !== 'undefined') lucide.createIcons();
  }

  // ── Adjuntos ──────────────────────────────────────────────────
  const ADJUNTO_MAX_BYTES = 10 * 1024 * 1024;

  function fmtBytes(n) {
    n = Number(n || 0);
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return Math.round(n / 1024) + ' KB';
    return (n / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function setAdjuntos(adjuntos) { draft = { ...draft, adjuntos }; marcarSucio(); renderAdjuntos(); }

  function renderAdjuntos() {
    const list = $('adjuntosList');
    const meta = $('adjuntosMeta');
    if (!list) return;
    const adj = draft.adjuntos || [];
    const totalBytes = adj.reduce((s, a) => s + Number(a.size || 0), 0);
    if (meta) meta.textContent = adj.length
      ? `${adj.length} archivo${adj.length === 1 ? '' : 's'} · ${fmtBytes(totalBytes)}`
      : '';

    const rowsGuardados = adj.map(a => `
      <div class="cc-cond-row" data-adj-id="${esc(a.id)}" style="grid-template-columns:1fr auto;">
        <div style="display:flex; align-items:center; gap:8px; min-width:0;">
          <i data-lucide="${a.content_type === 'application/pdf' ? 'file-text' : 'image'}" style="flex:0 0 auto; color:var(--fg-3);"></i>
          <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
            ${a.url ? `<a href="${esc(a.url)}" target="_blank" rel="noopener" style="color:var(--accent-text); text-decoration:none;">${esc(a.nombre)}</a>` : esc(a.nombre)}
            <span style="color:var(--fg-3); font-size:var(--fs-caption);"> · ${fmtBytes(a.size)}</span>
          </span>
        </div>
        <button class="btn btn-ghost btn-icon btn-sm cc-adj-del" title="Quitar"><i data-lucide="trash-2"></i></button>
      </div>
    `).join('');

    const rowsSubiendo = subiendo.map(u => `
      <div class="cc-cond-row" style="grid-template-columns:1fr auto;">
        <div style="display:flex; align-items:center; gap:8px; min-width:0;">
          <i data-lucide="loader" style="flex:0 0 auto; color:var(--fg-3);"></i>
          <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
            ${esc(u.nombre)} <span style="color:var(--fg-3); font-size:var(--fs-caption);"> · subiendo ${u.pct}%</span>
          </span>
        </div>
        <span></span>
      </div>
    `).join('');

    list.innerHTML = rowsGuardados + rowsSubiendo;
    list.querySelectorAll('.cc-adj-del').forEach(btn => {
      btn.addEventListener('click', () => {
        quitarAdjunto(btn.closest('[data-adj-id]')?.dataset.adjId);
      });
    });
    if (typeof lucide !== 'undefined') lucide.createIcons();
  }

  // Quitar un adjunto (auditoría UX 2026-09-28 §4.5 #12): antes solo se
  // desreferenciaba y el archivo quedaba en Storage para siempre. Si se subió
  // en esta sesión, ningún documento guardado lo nombra y se borra ya. Uno que
  // venía guardado NO: el cambio aún no se guardó y puede estar en una copia
  // (Duplicar) o en un correo en cola; lo recoge el job semanal
  // purgeAdjuntosCotizacionHuerfanos cuando nadie lo nombre.
  function quitarAdjunto(id) {
    const a = (draft.adjuntos || []).find(x => x.id === id);
    setAdjuntos((draft.adjuntos || []).filter(x => x.id !== id));
    if (a?.path && subidosEnSesion.has(a.path)) {
      subidosEnSesion.delete(a.path);
      CotizacionesService.borrarAdjunto(a.path);
    }
  }

  function onAdjuntoSeleccionado(e) {
    const files = [...(e.target.files || [])];
    e.target.value = '';   // permite re-seleccionar el mismo archivo
    files.forEach(file => {
      const okTipo = file.type === 'application/pdf' || /^image\//.test(file.type);
      if (!okTipo) { Toast.show(`"${file.name}" no es PDF ni imagen — se omitió.`, 'warn'); return; }
      if (file.size > ADJUNTO_MAX_BYTES) { Toast.show(`"${file.name}" supera 10 MB — se omitió.`, 'warn'); return; }
      const tmpId = CotState.uid();
      subiendo.push({ tmpId, nombre: file.name, pct: 0 });
      renderAdjuntos();
      CotizacionesService.uploadAdjunto({
        file,
        onProgress: (pct) => {
          const u = subiendo.find(x => x.tmpId === tmpId);
          if (u) { u.pct = pct; renderAdjuntos(); }
        },
        onDone: (meta) => {
          subiendo = subiendo.filter(x => x.tmpId !== tmpId);
          if (meta.path) subidosEnSesion.add(meta.path);
          draft.adjuntos = [...(draft.adjuntos || []), meta];
          renderAdjuntos();
          Toast.show(`"${meta.nombre}" adjuntado`, 'ok');
        },
        onError: (err) => {
          subiendo = subiendo.filter(x => x.tmpId !== tmpId);
          renderAdjuntos();
          Toast.show('No se pudo subir el archivo: ' + (err?.message || err), 'bad');
        },
      });
    });
  }

  // ── Resumen ───────────────────────────────────────────────────

  // El markup vive en CotState: lo comparten el editor, el detalle y la
  // impresión, y tres copias es como se termina mostrando un número distinto
  // en cada pantalla para la misma cotización. Aquí solo se le pasa el campo
  // de plazo, que es lo único editable del bloque.
  function bloqueTotales(t) {
    const plazoInput = `
      <div class="form-field">
        <label class="form-label" for="inpPlazo">Plazo (meses)</label>
        <input type="number" class="form-input" id="inpPlazo" min="0" max="120" step="1" value="${esc(draft.plazoMeses || '')}" placeholder="36">
      </div>`;
    return CotState.bloqueTotalesHtml(t, draft, { plazoInput });
  }

  function renderSummary() {
    const t = T.calcTotales(draft);
    const cli = catalogos.clientesById[draft.clienteId] || {};
    const itbmsRatePct = Math.round(FMT.ITBMS_RATE * 100);
    const exentoHint = cli.itbms_exento
      ? `<span class="form-hint" style="font-size:var(--fs-micro); color:var(--accent-text);">Cliente exento de ITBMS${cli.itbms_motivo_exencion ? ' · ' + esc(cli.itbms_motivo_exencion) : ''}</span>`
      : '';
    $('panelResumen').innerHTML = `
      <div class="cc-sum-controls">
        <div class="form-field">
          <label class="form-label">Descuento global %</label>
          <input type="number" class="form-input" id="inpDesc" min="0" max="100" value="${esc(draft.descuentoPct)}">
          <span style="display:block; font-size:var(--fs-caption); color:var(--fg-3); margin-top:2px;">
            Sobre ${Number(policyCfg?.descuentoMaxPct ?? T.POLICY_DEFAULT.descuentoMaxPct)}% de descuento —global <b>o en cualquier renglón</b>— o ${FMT.money(Number(policyCfg?.totalMax ?? T.POLICY_DEFAULT.totalMax))} requiere aprobación.${t.hayAlquiler ? ' Lo mensual cuenta hasta 12 meses.' : ''}
          </span>
        </div>
        <div class="form-field">
          <label class="form-label">ITBMS</label>
          <select class="form-select" id="selItbms">
            <option value="${itbmsRatePct}" ${draft.itbmsPct > 0 ? 'selected' : ''}>${itbmsRatePct}%</option>
            <option value="0" ${draft.itbmsPct === 0 ? 'selected' : ''}>0% (exento)</option>
          </select>
          ${exentoHint}
        </div>
      </div>
      ${bloqueTotales(t)}

      <div style="display:flex; flex-direction:column; gap:8px; margin-top:20px;">
        <button class="btn btn-primary" id="btnGuardar2" style="width:100%;"><i data-lucide="save"></i> Guardar cotización</button>
        <button class="btn btn-secondary" id="btnPreview2" style="width:100%;"><i data-lucide="printer"></i> Vista previa / Imprimir</button>
      </div>
    `;
    $('inpDesc').addEventListener('input', (e) => {
      if (Number(e.target.value) > 100) e.target.value = 100;   // clamp: 150% daba totales negativos
      draft.descuentoPct = Math.min(100, Math.max(0, Number(e.target.value || 0)));
      renderSummary();
    });
    $('selItbms').addEventListener('change', (e) => { draft.itbmsPct = Number(e.target.value); renderSummary(); });
    // El campo de plazo solo existe cuando hay renglones mensuales.
    $('inpPlazo')?.addEventListener('input', (e) => {
      draft.plazoMeses = Math.max(0, Math.min(120, Math.round(Number(e.target.value || 0))));
      marcarSucio();
      renderSummary();
    });
    $('btnGuardar2').addEventListener('click', guardar);
    $('btnPreview2').addEventListener('click', preview);
    // El aviso de política del header se recalculaba solo en renderTodo():
    // cambiar descuento o items —justo las dos variables del umbral— lo
    // dejaba obsoleto. renderSummary corre en cada cambio de monto.
    const sub = $('cotSubtitulo');
    if (sub && document.body.dataset.modo === 'nueva') sub.textContent = subtituloNueva();
    if (typeof lucide !== 'undefined') lucide.createIcons();
  }

  // Salir con cambios en pantalla los descarta. Se confirma antes de navegar
  // (Cancelar / breadcrumb) y se avisa al cerrar la pestaña; `salir()` centraliza
  // la pregunta para que ningún camino de salida se la salte.
  async function salir(destino) {
    if (dirty) {
      const ok = await Modal.confirm({
        title: 'Cambios sin guardar',
        message: 'Hay cambios en pantalla que todavía no se han guardado. Si sales ahora se descartan y la cotización se enviará con los datos guardados.',
        danger: true,
        confirmLabel: 'Salir y descartar',
      });
      if (!ok) return;
      _bkLimpiar();   // descartar explícito: el respaldo tampoco debe revivirlo
      dirty = false;
    }
    location.href = destino;
  }

  // Si se llegó desde el Centro de gestión (?from=centro&cliente_id=…),
  // Cancelar y el breadcrumb devuelven al Centro de ese cliente en vez de a
  // la lista de cotizaciones — cotizar desde el Centro no debe sacarte de él.
  function destinoSalida() {
    const p = new URLSearchParams(location.search);
    const cid = p.get('cliente_id');
    if (p.get('from') === 'centro' && cid) return '../clientes/centro.html?id=' + encodeURIComponent(cid);
    return 'index.html';
  }

  function bindHeader() {
    $('btnCancelar').addEventListener('click', () => salir(destinoSalida()));
    const bcIndex = document.querySelector('.app-breadcrumbs a[href="index.html"]');
    if (bcIndex) bcIndex.addEventListener('click', (e) => { e.preventDefault(); salir(destinoSalida()); });
    $('btnGuardar').addEventListener('click', guardar);
    $('btnPreview').addEventListener('click', preview);
    $('btnAddItem').addEventListener('click', () => {
      setItems([...draft.items, { id: CotState.uid(), modelo: '', nombre: '', spec: '', cant: 1, precio: 0, desc: 0 }]);
    });
    $('btnAddCond').addEventListener('click', () => {
      setCondiciones([...draft.condiciones, { k: '', v: '' }]);
    });
    $('btnAddAdjunto').addEventListener('click', () => $('inpAdjunto').click());
    $('inpAdjunto').addEventListener('change', onAdjuntoSeleccionado);
    $('plantillaCond').addEventListener('change', (e) => {
      const p = CotState.PLANTILLAS_COND.find(x => x.id === e.target.value);
      if (p) setCondiciones(JSON.parse(JSON.stringify(p.cond)));
      e.target.value = '';
    });
  }

  // ── Guardar / preview ─────────────────────────────────────────
  async function validar() {
    if (!draft.clienteId) { Toast.show('Selecciona un cliente.', 'warn'); return false; }
    if (!draft.items || !draft.items.length) { Toast.show('Agrega al menos un renglón.', 'warn'); return false; }
    if (subiendo.length) { Toast.show('Espera a que terminen de subir los adjuntos.', 'warn'); return false; }
    // Renglones a medio llenar (auditoría): antes se podía guardar Y ENVIAR
    // una cotización con líneas sin descripción o en $0.00 sin ninguna señal.
    // Sin descripción se bloquea; en cero se pregunta (hay cortesías legítimas).
    const sinNombre = draft.items.filter(it => !(it.nombre || '').trim()).length;
    if (sinNombre) { Toast.show(`Hay ${sinNombre} renglón(es) sin descripción — complétalos o elimínalos.`, 'warn'); return false; }
    const enCero = draft.items.filter(it => !(Number(it.cant) > 0) || !(Number(it.precio) > 0)).length;
    if (enCero) {
      const ok = await Modal.confirm({
        title: 'Renglones en cero',
        message: `${enCero} renglón(es) tienen cantidad o precio en 0 y saldrían en $0.00 al cliente. ¿Guardar así?`,
        confirmLabel: 'Guardar así',
      });
      if (!ok) return false;
    }
    return true;
  }

  // Guard anti doble-submit. En modo nueva había además una ventana de 800 ms
  // post-éxito en la que un segundo click repetía addCotizacion con el MISMO
  // draft.id → dos documentos con el mismo número COT (el correlativo
  // transaccional no protege: el número ya está reservado en el draft).
  let guardando = false;

  async function guardar() {
    if (guardando) return;
    guardando = true;   // antes del await de validar(): cubre el confirm abierto
    if (!(await validar())) { guardando = false; return; }
    const btnsGuardar = [document.getElementById('btnGuardar'), document.getElementById('btnGuardar2')].filter(Boolean);
    btnsGuardar.forEach(b => { b.disabled = true; });
    const esNueva = document.body.dataset.modo === 'nueva';
    const user = firebase.auth().currentUser;
    try {
      if (esNueva) {
        if (!draft.id) draft.id = await CotState.nextCotizacionId();
        // Todas las cotizaciones nuevas nacen en borrador, pendientes de aprobación interna.
        draft.estado = 'borrador';
        draft.creado_por_uid = user?.uid || null;
        draft.creado_por_email = user?.email || null;
        const doc = CotState.toDoc(draft, { catalogos });
        doc.fecha_creacion = firebase.firestore.FieldValue.serverTimestamp();
        doc.fecha_modificacion = firebase.firestore.FieldValue.serverTimestamp();
        // Flag PERSISTIDO (auditoría A10): requiereAprobacion se calculaba
        // solo al vuelo — sin campo no hay señal contable server-side ni
        // piso futuro en rules para borrador→enviada.
        const polDoc = CotState.requiereAprobacionPara({ doc, rol: userRol, policy: policyCfg });
        doc.requiere_aprobacion = polDoc.requiere;
        const ref = await CotizacionesService.addCotizacion(doc);
        dirty = false;
        _bkLimpiar();
        // Si el creador puede enviar y la cotización está DENTRO de política, no se
        // molesta al aprobador: la envía él mismo desde el detalle. Solo se encola la
        // solicitud de aprobación cuando excede el umbral (o el rol no puede enviar).
        const pol = CotState.requiereAprobacionPara({ doc, rol: userRol, policy: policyCfg });
        // Dentro de política el detalle abre directo el panel de envío
        // (?enviar=1): el vendedor ya no tiene que buscar el botón (auditoría UX 2026-09-28, #10).
        let destino = 'detalle-cotizacion.html?id=' + encodeURIComponent(ref.id);
        if (!pol.requiere) {
          Toast.show('Cotización ' + draft.id + ' guardada · abriendo el envío al cliente.', 'ok');
          destino += '&enviar=1';
        } else {
          await enqueueAprobacionMail(doc, ref.id, user);
          Toast.show('Cotización ' + draft.id + ' guardada · solicitud de aprobación enviada', 'ok');
        }
        setTimeout(() => { location.href = destino; }, 800);
      } else {
        // Defensa adicional: nunca persistir cambios sobre una cotización no editable.
        if (!CotState.esEditable(draft.estado)) {
          Toast.show('Esta cotización ya no es editable.', 'warn');
          guardando = false;
          btnsGuardar.forEach(b => { b.disabled = false; });
          return;
        }
        const doc = CotState.toDoc(draft, { catalogos });
        doc.fecha_modificacion = firebase.firestore.FieldValue.serverTimestamp();
        // Reevaluar el flag al editar: los montos pudieron cruzar el umbral.
        doc.requiere_aprobacion = CotState.requiereAprobacionPara({ doc, rol: userRol, policy: policyCfg }).requiere;
        await CotizacionesService.updateCotizacion(draft._docId, doc);
        dirty = false;
        _bkLimpiar();
        Toast.show('Cambios guardados', 'ok');
        location.href = 'detalle-cotizacion.html?id=' + encodeURIComponent(draft._docId);
      }
    } catch (err) {
      console.error(err);
      Toast.show('Error al guardar: ' + (err?.message || err), 'bad');
      guardando = false;
      btnsGuardar.forEach(b => { b.disabled = false; });
    }
  }

  // Encola correo de solicitud de aprobación a ventas@cecomunica.com — la lógica
  // vive en CotState para que duplicar (lista / detalle) reuse el mismo correo.
  async function enqueueAprobacionMail(doc, docId, user) {
    try {
      await CotState.enqueueAprobacionMail({ doc, docId, user });
    } catch (e) {
      console.warn('No se pudo encolar el correo de aprobación:', e);
      Toast.show('Cotización guardada, pero no se pudo encolar el correo de aprobación.', 'warn');
    }
  }

  // Vista previa: NUNCA persiste. Serializa el borrador tal como está en pantalla
  // y lo abre en la página de impresión en modo preview (mismo layout que el
  // documento final). El guardado solo ocurre con el botón "Guardar".
  // validar() es async: sin await la promesa siempre es "verdadera" y nunca
  // bloqueaba (auditoría UX 2026-09-28, #7).
  async function preview() {
    if (!(await validar())) return;
    try {
      sessionStorage.setItem('cotPreviewDraft', JSON.stringify(draft));
    } catch (e) {
      console.warn('No se pudo preparar la vista previa:', e);
      Toast.show('No se pudo abrir la vista previa.', 'bad');
      return;
    }
    window.open('imprimir-cotizacion.html?preview=1', '_blank');
  }

  // ── Bootstrap ─────────────────────────────────────────────────
  firebase.auth().onAuthStateChanged(async (user) => {
    if (!user) { location.href = '../login.html'; return; }
    verificarAccesoYAplicarVisibilidad(async (rol) => {
      const permitidos = [ROLES.ADMIN, ROLES.VENDEDOR, ROLES.JEFE_TALLER];
      if (!permitidos.includes(rol)) { Toast.show('Sin acceso', 'bad'); location.href = '../index.html'; return; }
      userRol = rol;

      const esNueva = document.body.dataset.modo === 'nueva';
      const params = new URLSearchParams(location.search);
      // En edición, la cotización sale en paralelo con los catálogos y la
      // config (2026-09-30): antes esperaba a que terminaran.
      const docEnVuelo = (!esNueva && params.get('id'))
        ? CotizacionesService.getCotizacion(params.get('id')) : null;
      if (docEnVuelo) docEnVuelo.catch(() => {});
      const [catalogosListos, cfgPolicy] = await Promise.all([
        CotState.bootstrapCatalogos(),
        EmpresaService.getConfig().catch(() => null),
      ]);
      catalogos = catalogosListos;
      try { policyCfg = cfgPolicy ? T.policyFromConfig(cfgPolicy) : T.POLICY_DEFAULT; }
      catch (e) { policyCfg = T.POLICY_DEFAULT; }

      if (esNueva) {
        const ejecId = catalogos.ejecutivos.find(e => e.id === user.uid)?.id || catalogos.ejecutivos[0]?.id || '';
        const preselectCliente = params.get('cliente_id') || '';
        draft = CotState.nuevaCotizacion({ ejecutivoId: ejecId, clienteId: preselectCliente });
        // Si hay cliente preseleccionado, alinea ITBMS al flag del cliente.
        if (preselectCliente) {
          const cli = catalogos.clientesById[preselectCliente];
          if (cli) draft.itbmsPct = cli.itbms_exento ? 0 : Math.round(FMT.ITBMS_RATE * 100);
        }
      } else {
        const docId = params.get('id');
        if (!docId) { Toast.show('Falta id', 'bad'); location.href = 'index.html'; return; }
        const doc = await (docEnVuelo || CotizacionesService.getCotizacion(docId));
        if (!doc) { Toast.show('No encontrada', 'bad'); location.href = 'index.html'; return; }
        draft = CotState.toUi(doc);
        // Solo se editan borradores. Una cotización aprobada/enviada/convertida/
        // rechazada/vencida es un registro inmutable (ni admin la edita): si se
        // llega por URL directa, se redirige al detalle.
        if (!CotState.esEditable(draft.estado)) {
          const lbl = (CotState.ESTADOS[draft.estado] || {}).label || draft.estado;
          Toast.show('Esta cotización (' + lbl + ') ya no es editable. Usa "Duplicar" para crear una nueva versión.', 'warn');
          location.href = 'detalle-cotizacion.html?id=' + encodeURIComponent(docId);
          return;
        }
        // Vendedor solo puede editar lo suyo
        if (AUTH.is(ROLES.VENDEDOR) && draft.creado_por_uid && draft.creado_por_uid !== user.uid) {
          Toast.show('Solo el creador o un administrador puede editar esta cotización.', 'bad');
          location.href = 'detalle-cotizacion.html?id=' + encodeURIComponent(docId);
          return;
        }
      }

      // Respaldo local: ofrecer recuperación ANTES del primer render. En modo
      // nueva también recupera el correlativo ya reservado (no quema otro).
      _bkKey = 'cot_respaldo_' + user.uid + '_' + (esNueva ? 'nueva' : params.get('id'));
      try {
        const raw = localStorage.getItem(_bkKey);
        if (raw) {
          const bk = JSON.parse(raw);
          const vigente = bk && bk.draft && (Date.now() - (bk.ts || 0)) < 3 * 86400000;
          if (vigente) {
            const n = (bk.draft.items || []).length;
            const edadMin = Math.max(1, Math.round((Date.now() - bk.ts) / 60000));
            const edadTxt = edadMin < 60 ? `${edadMin} min` : `${Math.round(edadMin / 60)} h`;
            const ok = await Modal.confirm({
              title: 'Recuperar borrador sin guardar',
              message: `Quedó un borrador de esta cotización que no llegó a guardarse (${n} renglón(es), hace ${edadTxt}). ¿Recuperarlo y seguir donde ibas?`,
              confirmLabel: 'Recuperar',
              cancelLabel: 'Descartar respaldo',
            });
            if (ok) {
              draft = { ...draft, ...bk.draft }; dirty = true;
              // El cliente recién creado (?cliente_id=) va DESPUÉS del merge:
              // antes el respaldo lo pisaba junto con el ITBMS (P0 #19).
              const cidParam = esNueva ? params.get('cliente_id') : '';
              if (cidParam) {
                draft.clienteId = cidParam;
                const cli = catalogos.clientesById[cidParam];
                if (cli) draft.itbmsPct = cli.itbms_exento ? 0 : Math.round(FMT.ITBMS_RATE * 100);
              }
            }
            else _bkLimpiar();
          } else {
            _bkLimpiar();
          }
        }
      } catch (_) { _bkLimpiar(); }

      renderTodo();

      // Cualquier edición de un campo ensucia la pantalla. Delegado en el mount
      // (que sobrevive a los re-render de renderTodo) y en fase de captura para
      // no depender de que cada handler se acuerde de marcarlo. La casilla de la
      // carta se excluye: se persiste sola, no queda pendiente de Guardar. El
      // buscador del combo de cliente también: teclear ahí es navegar, no
      // editar — lo que sí ensucia es elegir, y eso pasa por set().
      const mount = $('editorMount');
      if (mount) {
        const marcar = (e) => {
          if (e.target?.id === 'chkCarta') return;
          if (e.target?.dataset?.comboBusqueda) return;
          marcarSucio();
        };
        mount.addEventListener('input', marcar, true);
        mount.addEventListener('change', marcar, true);
      }
      window.addEventListener('beforeunload', (e) => {
        if (!dirty) return;
        e.preventDefault();
        e.returnValue = '';
      });
    });
  });
})();

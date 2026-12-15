// Asistente "Registrar venta" (venta directa facturada en QuickBooks) —
// componente reutilizable extraído de Inventario · Equipos por serial
// (2026-08-10) para que el espacio /almacen/ pueda montarlo sin depender de
// esa página. UNA sola implementación: la página vieja delega aquí
// (EquiposPool.abrirVenta → AsistenteVenta.abrir).
//
// La factura ya existe en QBO; aquí solo se descuenta la unidad de bodega
// (estado vendido, propiedad cliente) con el vínculo a esa factura.
//
// API:
//   AsistenteVenta.abrir({ user, serialesPrefill, desdeUnidadId, rol, onDone })
//     user            — firebase.auth().currentUser del llamador (el
//                       componente NO gatea rol: confía en que la página ya
//                       lo hizo, igual que hoy).
//     serialesPrefill — opcional: array (o string) de seriales para
//                       pre-llenar el textarea (venta desde una fila/ficha).
//     desdeUnidadId   — opcional: id de la unidad del pool desde cuya fila se
//                       abrió la venta; desambigua seriales compartidos con
//                       2+ unidades en bodega.
//     rol             — opcional: rol efectivo del usuario; decide el CTA
//                       post-venta "Crear orden de programación" (canRole
//                       'crear-orden'). Si falta, se cae a window.userRole.
//     onDone          — callback(resumen) tras registrar la venta, para que
//                       la página refresque. resumen = { ok, errores, vendidas }.
//
// El overlay es propio (mismo patrón que js/ui/equipo-ficha.js): clases
// .overlay/.modal del kit ceco-ui, cierre por ✕ / click-fuera / Escape.
// No depende de markup en el HTML de la página.
//
// Dependencias del host: firebase compat (global), EquiposPoolService,
// ClientesService, FMT (core/formatting.js — normalize para el autocomplete),
// Modal (js/ui/modal.js) y ceco-ui.css. Opcionales: Toast, lucide, roles.js
// (canRole, para el CTA post-venta).
window.AsistenteVenta = {

  _opts: null,
  _el: null,            // overlay montado
  _busy: false,         // bloquea el cierre mientras la venta corre
  _desdeUnidadId: null, // unidad concreta (fila) — desambigua serial compartido

  // Autocompletado de cliente — mismo patrón que POC/vendedores-batch: caché
  // local de clientes (6h, misma clave 'cache_clientes_v1') + sugerencias por
  // subcadena normalizada. La venta debe quedar ligada a un cliente existente
  // de la app; un nombre libre solo pasa como excepción confirmada.
  _clientesCache: null,
  _clienteSel: null,
  _cliTimer: null,
  _cliRefrescado: false, // ya se releyó del servidor en esta apertura

  _esc(s) {
    if (window.FMT && typeof FMT.esc === 'function') return FMT.esc(s);
    return String(s ?? '').replace(/[&<>"']/g, m => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;',
    }[m]));
  },

  _toast(msg, tipo) {
    if (window.Toast) Toast.show(msg, tipo);
  },

  // ¿El error es un rechazo de firestore.rules? (code 'permission-denied', o
  // el texto "PERMISSION_DENIED" que trae la transacción).
  _esPermiso(e) {
    return /permission.denied/i.test(`${e?.code || ''} ${e?.message || e || ''}`);
  },

  abrir(opts = {}) {
    this._opts = opts || {};
    this._desdeUnidadId = opts.desdeUnidadId || null;
    this._clienteSel = null;
    this._cliRefrescado = false;
    this._render();
    const pref = opts.serialesPrefill;
    this._el.querySelector('#asvSeriales').value =
      Array.isArray(pref) ? pref.join('\n') : (pref || '');
    // Pedido de recepción (pedidos_venta, 2026-10-07): cliente y factura ya
    // vienen decididos — bodega solo escanea los seriales.
    const p = opts.pedido;
    if (p) {
      this._clienteSel = { id: p.cliente_id || '', nombre: p.cliente_nombre || '' };
      const cli = this._el.querySelector('#asvCliente');
      const fac = this._el.querySelector('#asvFactura');
      cli.value = p.cliente_nombre || ''; cli.readOnly = true;
      fac.value = p.factura || ''; fac.readOnly = true;
      this._el.querySelector('#asvClienteHint')?.remove();
      const lineas = (p.lineas || []).map(l => `${Number(l.cantidad || 0)} × ${this._esc(l.modelo || '?')}`).join(', ');
      const aviso = this._el.querySelector('#asvPedido');
      aviso.style.display = '';
      aviso.innerHTML = `Pedido de ${this._esc(p.creado_por_email || 'recepción')}: <b>${lineas}</b>`
        + (p.reposicion ? `<br><b>Reposición de un radio alquilado</b> (${this._esc((p.reposicion.items || []).map(i => i.serial_saliente).join(', '))}): asigna uno del mismo modelo; al registrar, el sistema lo deja de CECOMUNICA en el contrato y da de baja el perdido.` : '')
        + (p.notas ? `<br>Notas: ${this._esc(p.notas)}` : '')
        + `<br>Al registrar, ${p.requiere_programacion !== false ? 'el sistema crea la orden de programación y ' : ''}le avisa a recepción con los seriales.`;
    }
    this._cargarClientesCache().catch(e => console.error('Error al precargar clientes:', e));
  },

  // `fresh` ignora las DOS cachés (memoria y localStorage) y relee del servidor.
  // Un cliente recién creado en otra máquina no está en ninguna de las dos, y
  // hasta 2026-08-10 eso lo volvía invisible aquí durante horas.
  async _cargarClientesCache(fresh = false) {
    if (this._clientesCache && !fresh) return this._clientesCache;
    if (!fresh) {
      try {
        const raw = localStorage.getItem('cache_clientes_v1');
        if (raw) {
          const { exp, data } = JSON.parse(raw);
          if (exp && Date.now() < exp && Array.isArray(data) && data.length) {
            this._clientesCache = data;
            return data;
          }
        }
      } catch (_) { /* caché ilegible: se reconstruye */ }
    }
    const clientes = await ClientesService.getAllClientes({ fresh });
    this._clientesCache = clientes.map(c => {
      const nombre = (c.nombre || '').toString();
      return { id: c.id, nombre, norm: FMT.normalize(nombre) };
    });
    try {
      localStorage.setItem('cache_clientes_v1',
        JSON.stringify({ exp: Date.now() + 6 * 60 * 60 * 1000, data: this._clientesCache }));
    } catch (_) { /* localStorage lleno: seguimos solo en memoria */ }
    return this._clientesCache;
  },

  // Combo de cliente (EntityCombo adoptando el input #asvCliente, 2026-09-08).
  // Con cero coincidencias se relee del servidor UNA vez por apertura antes
  // de decir que no existe — es la diferencia entre facturar y no poder.
  async _montarCombo() {
    const input = this._el?.querySelector('#asvCliente');
    if (!input || typeof EntityCombo === 'undefined') return;
    try { await this._cargarClientesCache(); } catch (e) { console.error('Error al cargar clientes:', e); }
    const combo = EntityCombo.montar(null, {
      input,
      items: this._clientesCache || [],
      id: (c) => c.id, label: (c) => c.nombre, campos: (c) => [c.nombre],
      limite: 30,
      vacio: (q) => {
        if (!this._cliRefrescado && q && q.trim().length >= 2) {
          this._cliRefrescado = true;
          this._cargarClientesCache(true).then(() => combo.setItems(this._clientesCache || [])).catch(() => {});
          return '<div class="combo-empty">Buscando en el servidor…</div>';
        }
        return '<div class="combo-empty">No hay un cliente con ese nombre. Puedes registrar la venta por excepción.</div>';
      },
      onSelect: (id, c) => { this._clienteSel = c ? { id: c.id, nombre: c.nombre } : null; },
    });
    this._combo = combo;
  },

  async guardar() {
    const esc = this._esc.bind(this);
    const cliente = this._el.querySelector('#asvCliente').value.trim();
    const factura = this._el.querySelector('#asvFactura').value.trim();
    const notas   = this._el.querySelector('#asvNotas').value.trim();
    const seriales = this._el.querySelector('#asvSeriales').value
      .split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    if (!seriales.length) { this._toast('Pega o escanea al menos un serial.', 'bad'); return; }
    if (!cliente) { this._toast('Indica a quién se vendió (el cliente de la factura).', 'bad'); return; }

    // El cliente debe existir en la app: o se eligió de las sugerencias, o el
    // texto coincide exacto con uno del caché. Un nombre libre solo pasa como
    // excepción confirmada y la venta queda marcada (cliente_excepcion).
    let clienteSel = (this._clienteSel && this._clienteSel.nombre === cliente)
      ? this._clienteSel : null;
    let clienteExcepcion = false;
    if (!clienteSel) {
      try { await this._cargarClientesCache(); } catch (e) { console.error('Error al cargar clientes:', e); }
      const needle = FMT.normalize(cliente);
      const buscar = () => (this._clientesCache || []).find(c => c.norm === needle);
      // Nunca marcar "cliente no registrado" contra una caché vieja: antes de
      // ofrecer la excepción se relee del servidor.
      let hit = buscar();
      if (!hit && !this._cliRefrescado) {
        this._cliRefrescado = true;
        try { await this._cargarClientesCache(true); } catch (e) { console.error('Error al refrescar clientes:', e); }
        hit = buscar();
      }
      if (hit) {
        clienteSel = { id: hit.id, nombre: hit.nombre };
      } else {
        if (!await Modal.confirm({
          title: 'Cliente no registrado',
          message: `<strong>${esc(cliente)}</strong> no existe como cliente en la app.<br><br>
            Lo normal es elegirlo de las sugerencias al escribir. ¿Registrar la venta
            <strong>por excepción</strong> con este nombre tal cual? Quedará marcada como
            venta a cliente no registrado.`,
          confirmLabel: 'Registrar por excepción',
        })) return;
        clienteSel = { id: '', nombre: cliente };
        clienteExcepcion = true;
      }
    }

    const btn = this._el.querySelector('#asvBtnGuardar');
    btn.disabled = true;
    this._busy = true;
    try {
      const user = this._opts.user || firebase.auth().currentUser;
      // Validación previa: solo se venden unidades EN BODEGA. Lo demás se
      // reporta (no está en el pool / otro estado / colisión ambigua) y la
      // venta puede seguir con las válidas.
      const vendibles = [], problemas = [];
      const vistos = new Set();
      // Consulta por lotes `in` de 10 (auditoría UX 2026-09-28, T12): antes una
      // consulta por serial. El progreso sigue visible en el botón — con 30+
      // seriales el botón deshabilitado a secas parecía cuelgue.
      const validosTanda = seriales.filter(s => EquiposPoolService.esSerialValido(EquiposPoolService.normalizarSerial(s)));
      const progreso = (i, n) => { btn.textContent = `Validando ${i}/${n}…`; };
      const porNorm = EquiposPoolService.findBySeriales
        ? await EquiposPoolService.findBySeriales(validosTanda, progreso)
        : null;
      let revisados = 0;
      for (const s of seriales) {
        const norm = EquiposPoolService.normalizarSerial(s);
        if (!EquiposPoolService.esSerialValido(norm)) { problemas.push(`${esc(s)}: serial inválido`); continue; }
        if (vistos.has(norm)) continue;
        vistos.add(norm);
        let docs;
        if (porNorm) docs = porNorm.get(norm) || [];
        else { progreso(++revisados, seriales.length); docs = await EquiposPoolService.findBySerial(s); }
        if (!docs.length) { problemas.push(`${esc(norm)}: no está en el inventario de equipos`); continue; }
        const enBodega = docs.filter(d => d.estado === 'en_bodega');
        if (!enBodega.length) {
          const estados = docs.map(d => EquiposPoolService.ESTADO_LABELS[d.estado] || d.estado).join(', ');
          // Serial ya asignado a un contrato: no es un error de bodega — es el
          // flujo contrato-primero. La factura de esa venta se registra desde
          // el contrato (Contratos → Equipos → "Registrar factura de venta"),
          // no por aquí. Sin esta pista Recepción quedaba en callejón sin
          // salida (Zuleika 2026-09-03).
          const conContrato = docs.find(d => d.asignacion?.contrato_doc_id);
          const pista = conContrato
            ? ` — está en el contrato ${esc(conContrato.asignacion.contrato_id || 'sin número')}: la factura de esa venta se registra en Contratos → Equipos del contrato`
            : '';
          problemas.push(`${esc(norm)}: no está en bodega (${esc(estados)})${pista}`);
          continue;
        }
        // Serial compartido con 2+ unidades en bodega: solo es inequívoco si la
        // venta se abrió desde la fila de una unidad concreta.
        const unidad = enBodega.length === 1 ? enBodega[0]
          : enBodega.find(d => d.id === this._desdeUnidadId);
        if (!unidad) { problemas.push(`${esc(norm)}: serial en 2+ modelos en bodega — regístralo desde el botón de venta de su fila`); continue; }
        // Radio que trajo un cliente (Almacén · Equipos del cliente): ya es
        // suyo, no se le puede vender a nadie.
        const dueno = EquiposPoolService.propietarioCliente ? EquiposPoolService.propietarioCliente(unidad) : null;
        if (dueno) { problemas.push(`${esc(norm)}: es del cliente ${esc(dueno.cliente_nombre || dueno.cliente_id)} (lo trajo para su contrato) — no se vende`); continue; }
        vendibles.push(unidad);
      }

      if (!vendibles.length) {
        this._toast('Ningún serial se puede vender: ' + problemas.join(' · ').replace(/<[^>]*>/g, ''), 'bad');
        return;
      }
      const detalle = vendibles.map(u =>
        `<span style="font-family:var(--font-mono);">${esc(u.serial || u.serial_norm)}</span> (${esc(u.modelo_label || 'sin modelo')})`).join('<br>');
      let avisos = problemas.length
        ? `<br><br><strong>${problemas.length} serial(es) NO se venderán:</strong><br>${problemas.join('<br>')}` : '';
      const pedido = this._opts.pedido || null;
      const esperados = pedido ? (pedido.lineas || []).reduce((s, l) => s + Number(l.cantidad || 0), 0) : 0;
      if (pedido && esperados && vendibles.length !== esperados) {
        avisos += `<br><br><strong>Ojo:</strong> recepción pidió <b>${esperados}</b> equipo(s) y aquí van <b>${vendibles.length}</b>. El pedido se cierra con estos.`;
      }
      if (!await Modal.confirm({
        title: 'Registrar venta',
        message: `Venta a <strong>${esc(clienteSel.nombre)}</strong>${clienteExcepcion ? ' <em>(por excepción — no registrado en la app)</em>' : ''}${factura ? ` — factura QBO <strong>${esc(factura)}</strong>` : ''}.<br>
          Salen de bodega de forma permanente:<br><br>${detalle}${avisos}`,
        confirmLabel: `Vender ${vendibles.length} equipo(s)`,
      })) return;

      let ok = 0; const errores = []; const vendidas = [];
      for (const u of vendibles) {
        try {
          await EquiposPoolService.vender(u.id, {
            factura, notas,
            cliente_id: clienteSel.id, cliente_nombre: clienteSel.nombre,
            cliente_excepcion: clienteExcepcion,
            pedido_id: pedido?.id || null,
          }, user);
          ok++;
          vendidas.push(u);
        } catch (e) {
          // Las rules de equipos_pool solo dejan vender a bodega y
          // administración: el mensaje crudo ("PERMISSION_DENIED: evaluation
          // error at L847…") no le dice nada a quien lo ve.
          if (AsistenteVenta._esPermiso(e)) {
            this._cerrarForzado();
            this._toast('No tienes permiso para registrar ventas: es de bodega y administración.', 'bad');
            return;
          }
          errores.push(`${u.serial || u.id}: ${e.message || e}`);
        }
      }
      this._cerrarForzado();
      let msg = `${ok} equipo(s) registrados como vendidos.`;
      if (errores.length) msg += ` ${errores.length} fallaron: ${errores.join(' · ')}`;
      // Pedido de recepción: se cierra con lo que sí se vendió y el servidor
      // crea la orden y le escribe a recepción. Sin CTA de orden aquí.
      if (pedido && ok > 0) {
        try {
          await PedidosVentaService.marcarAsignado(pedido.id, vendidas, user);
          msg += ' Recepción recibe los seriales por correo.';
        } catch (e) {
          console.error('No se pudo cerrar el pedido de venta:', e);
          msg += ' OJO: los equipos quedaron vendidos pero el pedido no se cerró — avísale a recepción.';
          errores.push('pedido');
        }
        this._toast(msg, errores.length ? 'warn' : 'ok');
        this._onDone({ ok, errores, vendidas });
        return;
      }
      this._toast(msg, errores.length ? 'warn' : 'ok');
      this._onDone({ ok, errores, vendidas });

      // Encadenamiento venta → orden de PROGRAMACIÓN: los radios vendidos casi
      // siempre pasan por el taller a programarse antes de entregarse. El CTA
      // lleva a nueva-orden con el formulario precargado (cliente, seriales,
      // "no aplica contrato" + motivo); crear la orden sigue siendo decisión
      // humana. Requiere cliente con ficha (el select de la orden usa
      // cliente_id) y un rol que pueda crear órdenes (inventario no puede).
      const rol = this._opts.rol || window.userRole || null;
      if (ok > 0 && clienteSel.id && !clienteExcepcion
          && typeof canRole === 'function' && canRole(rol, 'crear-orden')) {
        const crear = await Modal.confirm({
          title: 'Venta registrada',
          message: `¿Crear la orden de servicio de <strong>PROGRAMACIÓN</strong> para
            <strong>${esc(clienteSel.nombre)}</strong> con los ${ok} equipo(s) vendidos?<br>
            El formulario llega precargado — nada se crea hasta que lo guardes.`,
          confirmLabel: 'Crear orden de programación',
        });
        if (crear) {
          const qs = new URLSearchParams({
            tipo: 'PROGRAMACION', origen: 'venta',
            cliente_id: clienteSel.id,
            seriales: vendidas.map(u => u.serial || u.serial_norm).join(','),
          });
          if (factura) qs.set('factura', factura);
          window.location.href = `../ordenes/nueva-orden.html?${qs.toString()}`;
        }
      }
    } catch (e) {
      console.error('Error al registrar la venta:', e);
      this._toast(AsistenteVenta._esPermiso(e)
        ? 'No tienes permiso para registrar ventas: es de bodega y administración.'
        : 'Error al registrar la venta: ' + (e.message || e), 'bad');
    } finally {
      this._busy = false;
      btn.disabled = false;
      btn.innerHTML = '<i data-lucide="check"></i> Registrar venta';
      if (typeof lucide !== 'undefined') lucide.createIcons({ nodes: [btn] });
    }
  },

  _onDone(resumen) {
    if (typeof this._opts?.onDone !== 'function') return;
    try { this._opts.onDone(resumen); }
    catch (e) { console.error('onDone del asistente de venta falló:', e); }
  },

  // ── Overlay propio (patrón equipo-ficha._render) ─────────────────────
  // El desplegable del cliente es .combo-list del kit (EntityCombo): sin CSS
  // propio.
  // Hoja del kit (Modal.sheet, 2026-09-08); closable consulta _busy.
  _render() {
    this._cerrarForzado();
    let overlay = null;
    Modal.sheet({
      title: 'Registrar venta de equipos', icon: 'banknote', size: 'md',
      closable: () => !this._busy,
      html: `
          <p style="font-size:var(--fs-body-s); color:var(--fg-2); margin:0 0 var(--sp-3);">
            Para equipos <strong>vendidos sin contrato de servicio</strong>: la factura ya se emitió en
            QuickBooks; aquí solo se descuentan de bodega. Solo se venden unidades
            <span class="eqpool-chip eqpool-chip-en_bodega">En bodega</span> — lo demás se avisa antes de confirmar.
          </p>
          <p id="asvPedido" style="display:none; font-size:var(--fs-body-s); background:var(--accent-50, #EFF6FF); border-radius:6px; padding:8px 10px; margin:0 0 var(--sp-3);"></p>
          <div class="form-field">
            <label class="form-label" for="asvSeriales">Seriales <span class="optional">(uno por línea — acepta lector de código de barras)</span></label>
            <textarea class="form-input" id="asvSeriales" rows="5" placeholder="B12345678&#10;B12345679&#10;…" style="font-family:var(--font-mono);"></textarea>
            <p id="asvContador" style="font-size:var(--fs-caption); color:var(--fg-2); margin:4px 0 0; display:none;"></p>
          </div>
          <div style="display:flex; gap:var(--sp-3);">
            <div class="form-field" style="flex:2;">
              <label class="form-label" for="asvCliente">Cliente (de la factura)</label>
              <div style="position:relative;">
                <input class="form-input" id="asvCliente" type="text" placeholder="Escribe para buscar el cliente…"
                       autocomplete="off">
              </div>
              <span class="form-hint" id="asvClienteHint">Elígelo de la lista. Si no existe en la app, la venta se registra por excepción.</span>
            </div>
            <div class="form-field" style="flex:1.2;">
              <label class="form-label" for="asvFactura">Factura QBO <span class="optional">(recomendado)</span></label>
              <input class="form-input" id="asvFactura" type="text" placeholder="001-0000010274">
            </div>
          </div>
          <div class="form-field">
            <label class="form-label" for="asvNotas">Notas <span class="optional">(opcional)</span></label>
            <input class="form-input" id="asvNotas" type="text">
          </div>
`,
      footerHtml: `
          <button class="btn btn-ghost" data-action="cerrar">Cancelar</button>
          <button class="btn btn-primary" id="asvBtnGuardar"><i data-lucide="check"></i> Registrar venta</button>`,
      onMount: (root, api) => {
        overlay = root; root.id = 'asistenteVentaOverlay';
        this._el = root; this._api = api;
        root.addEventListener('click', (e) => { if (e.target.closest('[data-action="cerrar"]')) this._cerrar(); });
      },
    }).then(() => { if (this._el === overlay) { this._el = null; this._api = null; } });

    this._montarCombo();
    overlay.querySelector('#asvSeriales').addEventListener('input', () => this._actualizarContador());
    overlay.querySelector('#asvBtnGuardar').addEventListener('click', () => this.guardar());
    if (typeof lucide !== 'undefined') lucide.createIcons();
    overlay.querySelector('#asvSeriales').focus();
  },

  // Contador en vivo (auditoría): mismo motivo que en Recibir — al escanear
  // nadie mira la pantalla y el repetido solo aparecía al validar.
  _actualizarContador() {
    const el  = this._el?.querySelector('#asvContador');
    const txt = this._el?.querySelector('#asvSeriales');
    if (!el || !txt) return;
    const lineas = txt.value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    if (!lineas.length) { el.style.display = 'none'; return; }
    // Se nombra cuál se repite (auditoría UX 2026-09-28, T12).
    const vistos = new Set(), lista = [];
    let repetidos = 0;
    for (const s of lineas) {
      const k = EquiposPoolService.normalizarSerial(s);
      if (!k) continue;
      if (vistos.has(k)) { repetidos++; if (!lista.includes(k)) lista.push(k); } else vistos.add(k);
    }
    el.style.display = '';
    el.innerHTML = `<b>${lineas.length}</b> serial(es) en la tanda` +
      (repetidos ? ` · <b style="color:#B45309;">${repetidos} repetido(s): ${this._esc(lista.slice(0, 6).join(', '))}${lista.length > 6 ? '…' : ''}</b> — se venden una sola vez` : '');
  },

  // Cierra el overlay — salvo mientras la venta corre (los confirm viven
  // encima; un Escape ahí no debe tumbar el formulario a medias).
  _cerrar() {
    if (this._busy) return;
    this._cerrarForzado();
  },

  _cerrarForzado() {
    clearTimeout(this._cliTimer);
    const api = this._api;
    this._el = null; this._api = null;
    if (api) api.close(null);
  },
};

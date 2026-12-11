// @ts-nocheck
// Asignación de SIMs desde el pool (sim_cards) a los equipos seleccionados en
// la lista POC. Los SIMs se asignan en orden: primer SIM marcado → primer
// equipo de la tabla, y así sucesivamente. Cada asignación corre en
// transacción (SimCardsService.asignar) — si otra usuaria tomó un SIM primero,
// ese par se reporta como fallido sin frenar el resto.
window.PocSimPool = {
  _devices: [],       // [{id, ...data}] equipos seleccionados, en orden de tabla
  _sims: [],          // SIMs disponibles del pool
  _marcados: new Set(),// ids de SIMs seleccionados — persiste al cambiar filtro/operador
                       // (la selección NO puede vivir en el DOM: al filtrar, los SIMs
                       //  de otro operador se dejan de renderizar y perderían su check)

  async abrir() {
    if (PocState.esLectura()) {
      Toast.show('Modo lectura: tu rol no puede asignar SIMs.', 'bad');
      return;
    }
    const seleccionados = PocList.obtenerSeleccionados();
    if (seleccionados.length === 0) { Toast.show('Selecciona al menos un equipo.', 'bad'); return; }

    try {
      // Data fresca de cada equipo (serial/cliente para el registro y el log),
      // en paralelo — el orden de `seleccionados` (orden de tabla) se preserva.
      const [devices, sims] = await Promise.all([
        Promise.all(seleccionados.map(({ id }) => PocService.getPocDevice(id))),
        SimCardsService.listar({ estado: 'disponible' }),
      ]);
      this._devices = devices.filter(Boolean);
      this._sims = sims;
      this._marcados = new Set(); // arranca sin selección
    } catch (e) {
      console.error('Error al abrir el pool de SIMs:', e);
      Toast.show('Error al cargar los SIMs disponibles: ' + (e.message || e), 'bad');
      return;
    }

    // Filtro de operador con los operadores presentes en los disponibles.
    const ops = [...new Set(this._sims.map(s => (s.operador || '').trim()).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' }));
    const sel = document.getElementById('poolFiltroOperador');
    sel.innerHTML = '<option value="">Todos los operadores</option>' +
      ops.map(op => `<option value="${FMT.esc(op)}">${FMT.esc(op)}</option>`).join('');
    document.getElementById('poolBusqueda').value = '';

    this.render();
    Modal.open('simPoolModal');
  },

  cerrar() {
    Modal.close('simPoolModal');
    this._devices = [];
    this._sims = [];
    this._marcados = new Set();
  },

  _simsFiltrados() {
    const q  = (document.getElementById('poolBusqueda')?.value || '').trim().toLowerCase();
    const op = document.getElementById('poolFiltroOperador')?.value || '';
    return this._sims.filter(s => {
      if (op && (s.operador || '').trim() !== op) return false;
      if (q && !`${s.sim_number} ${s.sim_phone || ''} ${s.operador || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
  },

  render() {
    const esc = FMT.esc;

    // Resumen de equipos seleccionados; los que ya tienen SIM se marcan (se
    // les reemplazará y el SIM anterior vuelve al pool si estaba registrado).
    const conSim = this._devices.filter(d => (d.sim_number || '').trim()).length;
    document.getElementById('poolEquiposResumen').innerHTML = `
      <strong>${this._devices.length}</strong> equipos seleccionados
      ${conSim ? `<span style="color:#a16207;"> · ${conSim} ya tienen SIM (se reemplazará)</span>` : ''}
      <span class="form-hint" style="display:block; margin-top:2px;">
        ${this._devices.map(d => esc(d.serial || d.unit_id || d.id)).join(', ')}
      </span>`;

    // Los checks salen del Set persistente (this._marcados), no del DOM: así los
    // SIMs seleccionados de otro operador conservan su selección aunque el filtro
    // actual no los muestre.
    const lista = this._simsFiltrados();
    const tbody = document.getElementById('poolTabla');
    tbody.innerHTML = lista.length ? lista.map(s => `
      <tr>
        <td style="width:34px;"><input type="checkbox" class="pool-check" data-sonda="pool-marcar" value="${esc(s.id)}"
          ${this._marcados.has(s.id) ? 'checked' : ''} onchange="PocSimPool.toggle(this.value, this.checked)"></td>
        <td class="td-mono">${esc(s.sim_number)}</td>
        <td class="td-mono">${esc(s.sim_phone || '—')}</td>
        <td>${esc(s.operador || '—')}</td>
      </tr>`).join('')
      : `<tr><td colspan="4" style="text-align:center; color:var(--fg-3); padding:var(--sp-4);">
           ${this._sims.length ? 'Sin SIMs con el filtro actual.' : 'No hay SIMs disponibles en el pool. Cárgalos en POC → SIM cards.'}
         </td></tr>`;
    this.actualizarContador();
  },

  // Marca/desmarca un SIM en el Set persistente. Lo llama cada checkbox.
  toggle(id, checked) {
    if (checked) this._marcados.add(id); else this._marcados.delete(id);
    this.actualizarContador();
  },

  // Todos los seleccionados (de cualquier operador), en el orden estable del pool
  // — no en el orden de clic ni el del filtro — para un emparejamiento SIM↔equipo
  // determinístico.
  seleccionados() {
    return this._sims.filter(s => this._marcados.has(s.id)).map(s => s.id);
  },

  actualizarContador() {
    const total    = this.seleccionados().length;
    const visibles = this._simsFiltrados().filter(s => this._marcados.has(s.id)).length;
    const ocultos  = total - visibles;
    const el = document.getElementById('poolContador');
    el.textContent = `${total} de ${this._devices.length} SIMs seleccionados`
      + (ocultos ? ` · ${ocultos} en otros operadores` : '');
    el.style.color = total === this._devices.length ? '#15803d' : 'var(--fg-2)';
  },

  // Auto-marca los primeros N SIMs del filtro actual (N = equipos seleccionados),
  // reemplazando la selección previa.
  autoSeleccionar() {
    this._marcados = new Set(this._simsFiltrados().slice(0, this._devices.length).map(s => s.id));
    this.render();
  },

  async procesar() {
    const simIds = this.seleccionados();
    if (!simIds.length) { Toast.show('Marca al menos un SIM del pool.', 'bad'); return; }
    if (simIds.length > this._devices.length) {
      Toast.show(`Marcaste ${simIds.length} SIMs para ${this._devices.length} equipos. Desmarca los que sobran.`, 'bad');
      return;
    }
    // Asignación PARCIAL (Brenda, 2026-11-18): si faltan SIMs en el pool se
    // guardan los que sí aparecieron — antes "deben coincidir" bloqueaba todo
    // y había que volver a seleccionar los radios y repetir la búsqueda. Los
    // SIMs van, en orden, a los PRIMEROS equipos de la tabla; el resto queda
    // pendiente y seleccionado para seguir con ellos.
    const conSim    = this._devices.slice(0, simIds.length);
    const pendientes = this._devices.slice(simIds.length);

    // Un SIM "disponible" en el pool puede estar puesto en un radio vivo (24
    // hoy): avisa con el radio y el cliente y pide motivo, no bloquea
    // (auditoría de módulos 2026-10-01, PoC R2/D2).
    const revisionSim = await PocSimConflicto.revisar(conSim.map((d, i) => ({
      id: d.id, sim_number: simIds[i], serial: d.serial || '', cliente: PocState.nombreClienteDe(d),
    })));
    if (revisionSim.cancelado) return;

    const esc = FMT.esc;
    const etiqueta = (d) => esc(String(d.serial || d.unit_id || d.id));
    let mensaje = `Vas a asignar ${simIds.length} SIMs del pool a los equipos seleccionados. El operador de cada equipo se tomará del SIM. ¿Continuar?`;
    if (pendientes.length) {
      // Con menos SIMs que equipos hay que VER qué radio recibe cuál y cuáles
      // se quedan sin SIM: el emparejamiento es por orden, no se elige.
      const pares = conSim.map((d, i) => `<li><span class="td-mono">${etiqueta(d)}</span> ← <span class="td-mono">${esc(simIds[i])}</span></li>`).join('');
      mensaje = `Marcaste <b>${simIds.length}</b> SIM${simIds.length === 1 ? '' : 's'} para <b>${this._devices.length}</b> equipos. Se asigna${simIds.length === 1 ? '' : 'n'} así:
        <ul style="margin:8px 0 8px 18px;max-height:180px;overflow:auto;">${pares}</ul>
        <b>${pendientes.length === 1 ? 'Queda sin SIM' : `Quedan sin SIM (${pendientes.length})`}:</b> <span class="td-mono">${pendientes.map(etiqueta).join(', ')}</span>.
        ${pendientes.length === 1 ? 'Seguirá seleccionado' : 'Seguirán seleccionados'} para asignarle${pendientes.length === 1 ? '' : 's'} SIM después. ¿Continuar?`;
    }
    if (!await Modal.confirm({
      ...(pendientes.length ? { title: 'Asignación parcial', confirmLabel: `Asignar ${simIds.length}` } : {}),
      message: mensaje,
    })) return;

    const user = firebase.auth().currentUser;
    let ok = 0;
    const fallidos = [];
    const asignadosIds = [];

    for (let i = 0; i < conSim.length; i++) {
      const device = conSim[i];
      const clienteNombre = PocState.nombreClienteDe(device);
      let simAsignado;
      try {
        simAsignado = await SimCardsService.asignar(simIds[i], {
          id: device.id,
          serial: device.serial || '',
          cliente_nombre: clienteNombre,
        }, user);
        ok++;
        asignadosIds.push(device.id);
      } catch (e) {
        console.error(`Fallo asignando SIM ${simIds[i]} a ${device.serial}:`, e);
        fallidos.push(simIds[i]);
        continue;
      }

      // Trabajo POST-commit: la asignación ya persistió — un fallo aquí no
      // debe contarla como fallida (el toast de "lo tomó otra sesión" sería
      // falso). Solo se loguea a consola.
      const simConflicto = PocSimConflicto.campo(revisionSim, device.id, user);
      try {
        if (simConflicto) await PocService.updatePocDevice(device.id, { sim_conflicto: simConflicto });
        else if (device.sim_conflicto) await PocService.updatePocDevice(device.id, { sim_conflicto: firebase.firestore.FieldValue.delete() });
      } catch (e) {
        console.warn(`Asignación de ${simIds[i]} OK, pero no se pudo guardar el motivo del SIM:`, e);
      }
      // La fila y la memoria de búsqueda se actualizan en el acto: la
      // transacción no produce snapshot local y refresh() repintaba con el
      // SIM viejo hasta la próxima búsqueda (B1).
      PocList.aplicarCambioLocal(device.id, { ...simAsignado, ...(simConflicto ? { sim_conflicto: simConflicto } : {}) });
      try {
        // Si el equipo tenía otro SIM y ese SIM estaba en el pool asignado a
        // este equipo, vuelve como disponible (SIM físicamente intercambiado).
        const prevSim = SimCardsService.normalizarSim(device.sim_number);
        if (prevSim && prevSim !== SimCardsService.normalizarSim(simIds[i])) {
          const prevDoc = await SimCardsService.getSim(prevSim);
          if (prevDoc && prevDoc.estado === 'asignado' && prevDoc.asignado_a?.device_id === device.id) {
            await SimCardsService.liberar({
              sim_number: prevSim, sim_phone: prevDoc.sim_phone, operador: prevDoc.operador,
              desde: { device_id: device.id, serial: device.serial || '', cliente_nombre: clienteNombre },
            }, user);
          }
        }

        PocService.addLog({
          equipo_id: device.id,
          fecha:     firebase.firestore.FieldValue.serverTimestamp(),
          usuario:   user?.email,
          ...(simConflicto ? { motivo: simConflicto.motivo, sim_conflicto: simConflicto } : {}),
          cambios:   {
            antes:   device,
            despues: { ...device, ...simAsignado, ...(simConflicto ? { sim_conflicto: simConflicto } : {}) },
          },
        }).catch(e => console.warn('poc_log write failed (non-critical):', e));
      } catch (e) {
        console.warn(`Asignación de ${simIds[i]} OK, pero falló la liberación del SIM anterior o el log:`, e);
      }
    }

    // Parcial: los que ya recibieron SIM se desmarcan y quedan seleccionados
    // SOLO los pendientes — "Asignar del pool" otra vez sigue con ellos.
    if (pendientes.length && asignadosIds.length) {
      const hechos = new Set(asignadosIds);
      document.querySelectorAll('#devicesTable tr[data-id]').forEach(fila => {
        if (!hechos.has(fila.dataset.id)) return;
        const cb = fila.querySelector('.seleccion-sim');
        if (cb) cb.checked = false;
      });
      PocList.actualizarSeleccion();
    }

    if (fallidos.length) {
      Toast.show(`${ok} asignados. ${fallidos.length} SIMs ya no estaban disponibles (los tomó otra sesión): ${fallidos.slice(0, 3).join(', ')}${fallidos.length > 3 ? '…' : ''}`, 'bad');
    } else if (pendientes.length) {
      Toast.show(`${ok} equipo${ok === 1 ? '' : 's'} con SIM del pool. ${pendientes.length === 1 ? 'Queda 1 seleccionado' : `Quedan ${pendientes.length} seleccionados`} sin SIM.`, 'ok');
    } else {
      Toast.show(`${ok} equipos actualizados con SIM y operador del pool.`, 'ok');
    }
    this.cerrar();
    // Sin refresh(): las filas ya se repintaron con aplicarCambioLocal y la
    // selección se conserva para Imprimir / Copiar seriales (en la asignación
    // completa; en la parcial quedan solo los pendientes, ver arriba).
  },
};

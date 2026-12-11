// @ts-nocheck
// POC edit drawer — open, close, save
window.PocEdit = {
  _docId: null,
  _row:   null,
  _data:  null,
  _catalogo: [],   // grupos del catálogo del cliente (clientes/{id}.poc_grupos)
  _prefijo: null,  // prefijo de 3 letras del cliente (clientes/{id}.poc_grupo_prefix)

  abrir(row, docId, data) {
    if (PocState.esLectura()) {
      Toast.show('Modo lectura: el rol técnico no puede editar PoC.', 'bad');
      return;
    }
    this._docId = docId;
    this._row   = row;
    this._data  = data;

    document.querySelectorAll('tr.row-editing').forEach(r => r.classList.remove('row-editing'));
    row.classList.add('row-editing');

    document.getElementById('drawer-serial').value     = data.serial     || '';
    document.getElementById('drawer-unit-id').value    = data.unit_id    || '';
    document.getElementById('drawer-radio-name').value = data.radio_name || '';

    // SerialField: el drawer era el punto SIN validación alguna del serial —
    // un dedazo aquí desincronizaba POC↔pool en silencio. El chip persistente
    // avisa (otro cliente / sin registro / fichas en conflicto) sin bloquear.
    const serialInput = document.getElementById('drawer-serial');
    if (typeof SerialField !== 'undefined' && typeof EquiposPoolService !== 'undefined' && serialInput) {
      SerialField.adjuntar(serialInput, {
        clienteId: () => this._resolverClienteId(this._data),
        modelo: () => {
          const sel = document.getElementById('drawer-modelo');
          const opt = sel?.selectedOptions?.[0];
          return (sel?.value && opt) ? { modelo_id: sel.value, modelo_label: opt.textContent || '' } : null;
        },
      });
      serialInput._sfRefrescar?.();
    }

    // Populate the modelo dropdown from the active-models list, preselecting
    // the device's current modelo.
    const modeloIdActual = PocState.obtenerModeloId(data);
    document.getElementById('drawer-modelo').innerHTML =
      PocState.buildModeloOptionsHTML(modeloIdActual);

    document.getElementById('drawer-grupos').value     = (data.grupos || []).join(', ');
    // Mensaje "crear grupo" según rol: el vendedor no entra a Administrar grupos.
    const ghint = document.getElementById('drawerGruposHint');
    if (ghint) {
      ghint.innerHTML = (PocState.rolActual === ROLES.VENDEDOR)
        ? 'Toca un grupo del catálogo para añadir o quitar. Para crear uno nuevo, <strong>pídele a recepción</strong>.'
        : 'Toca un grupo del catálogo para añadir o quitar. Para crear uno nuevo, ve a <strong>Administrar grupos</strong> (menú “Más” en POC).';
    }
    // Catálogo del cliente → chips toggle encima del input (async, no bloquea).
    // Equipos legacy no traen cliente_id → se resuelve por nombre contra
    // clientesMap para que también vean los grupos nuevos del catálogo.
    this._cargarCatalogo(this._resolverClienteId(data));
    document.getElementById('drawer-activo').checked   = data.activo !== false;
    document.getElementById('drawer-sim-number').value = data.sim_number || '';
    document.getElementById('drawer-sim-phone').value  = data.sim_phone  || '';
    document.getElementById('drawer-ip').value         = data.ip         || '';
    document.getElementById('drawer-gps').checked      = data.gps        || false;
    document.getElementById('drawer-notas').value      = data.notas      || '';

    const sel = document.getElementById('drawer-operador');
    sel.innerHTML = '<option value="">Seleccione...</option>';
    const opList = [...(PocState.listaOperadores || [])];
    if (data.operador && !opList.includes(data.operador)) opList.push(data.operador);
    opList.forEach(op => {
      const opt = document.createElement('option');
      opt.value = op;
      opt.textContent = op;
      if (op === data.operador) opt.selected = true;
      sel.appendChild(opt);
    });

    Modal.open('editDrawerOverlay');
  },

  cerrar() {
    Modal.close('editDrawerOverlay');
    if (this._row) this._row.classList.remove('row-editing');
    this._docId = null;
    this._row   = null;
    this._data  = null;
    this._catalogo = [];
  },

  // cliente_id del equipo, o para legacy (solo `cliente` string) el id del
  // cliente cuyo nombre coincide (accent/case-insensitive) en clientesMap.
  _resolverClienteId(data) {
    if (data?.cliente_id) return data.cliente_id;
    const nombre = FMT.normalize(data?.cliente || '');
    if (!nombre) return null;
    for (const [id, n] of Object.entries(PocState.clientesMap || {})) {
      if (FMT.normalize(n) === nombre) return id;
    }
    return null;
  },

  // ── Catálogo de grupos del cliente ──────────────────────────────────
  // Carga clientes/{id}.poc_grupos y pinta chips toggle. Sin cliente
  // resoluble → sin catálogo (solo chips de los grupos que ya trae el equipo).
  async _cargarCatalogo(clienteId) {
    this._catalogo = [];
    this._prefijo = null;
    try {
      if (clienteId) {
        // fresh: la caché del SDK puede no tener los grupos que recepción/admin
        // acaba de crear en otra sesión (mismo motivo que vendedores-batch).
        const [cat, pfx] = await Promise.all([
          PocService.getCatalogoGrupos(clienteId, { fresh: true }),
          PocService.getGrupoPrefix(clienteId),
        ]);
        this._catalogo = Array.isArray(cat) ? cat : [];
        this._prefijo = pfx || null;
      }
    } catch (e) {
      console.warn('No se pudo cargar el catálogo de grupos:', e?.code || e);
    }
    this.renderGruposChips();
  },

  _inputGrupos() {
    return FMT.dedupGrupos((document.getElementById('drawer-grupos').value || '').split(','));
  },
  _setInputGrupos(arr) {
    document.getElementById('drawer-grupos').value = FMT.dedupGrupos(arr).join(', ');
  },

  renderGruposChips() {
    const cont = document.getElementById('drawer-grupos-catalog');
    if (!cont) return;
    // Total de grupos del cliente junto a la etiqueta: llevar la cuenta a ojo
    // en clientes grandes (renombres/fusiones en curso) se presta a errores.
    const cnt = document.getElementById('drawer-grupos-count');
    if (cnt) {
      const total = (this._catalogo || []).length;
      cnt.textContent = total ? `· ${total} grupo${total === 1 ? '' : 's'} en total` : '';
    }
    const seleccion = this._inputGrupos();
    const selNorms = new Set(seleccion.map(g => FMT.normalize(g)));
    // Universo = catálogo ∪ grupos que ya trae el equipo (para no perder de
    // vista los escritos a mano; se marcan punteados como "fuera de catálogo").
    const universo = [];
    const vistos = new Set();
    const push = (g) => { const k = FMT.normalize(g); if (k && !vistos.has(k)) { vistos.add(k); universo.push(g); } };
    (this._catalogo || []).forEach(push);
    seleccion.forEach(push);
    if (!universo.length) {
      cont.innerHTML = '<span class="drawer-grupos-empty">Sin grupos en el catálogo. Escríbelos abajo o créalos en Admin · Grupos.</span>';
      return;
    }
    universo.sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' }));
    const catNorms = new Set((this._catalogo || []).map(c => FMT.normalize(c)));
    cont.innerHTML = universo.map(g => {
      const activo = selNorms.has(FMT.normalize(g));
      const extra  = !catNorms.has(FMT.normalize(g));
      const safe = (g || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
      return `<button type="button" class="grupo-chip ${activo ? 'is-active' : ''} ${extra ? 'is-extra' : ''}" data-sonda="grupo-chip" data-grupo="${safe}">${safe}${activo ? ' ✓' : ''}</button>`;
    }).join('');
    cont.querySelectorAll('.grupo-chip').forEach(btn => {
      btn.addEventListener('click', () => this.toggleGrupoChip(btn.dataset.grupo));
    });
  },

  toggleGrupoChip(nombre) {
    const arr = this._inputGrupos();
    const k = FMT.normalize(nombre);
    const idx = arr.findIndex(g => FMT.normalize(g) === k);
    if (idx >= 0) arr.splice(idx, 1);
    else arr.push(nombre);
    this._setInputGrupos(arr);
    this.renderGruposChips();
  },

  async guardar() {
    if (!this._docId) return;
    try {
      // Candado anti-formulario-vacío (consola Site One, 2026-06-30): un
      // guardado con serial, unit ID y nombre en blanco a la vez deja el
      // equipo invisible para toda búsqueda de la lista. Ningún equipo
      // legítimo vive así, o sea que ese estado solo puede ser un form que
      // se vació sin querer.
      const idVacios = ['drawer-serial', 'drawer-unit-id', 'drawer-radio-name']
        .every(id => !(document.getElementById(id).value || '').trim());
      if (idVacios) {
        Toast.show('No se guardó: serial, unit ID y nombre están vacíos. Completa al menos uno.', 'bad');
        return;
      }
      const docId        = this._docId;
      const rowRef       = this._row;
      const originalData = this._data;
      let grupos = FMT.dedupGrupos(
        document.getElementById('drawer-grupos').value.split(',')
      );
      // Si el cliente tiene prefijo, todos los grupos quedan como PREFIJO-Nombre.
      if (this._prefijo) {
        grupos = FMT.dedupGrupos(grupos.map(g => FMT.aplicarPrefijoGrupo(this._prefijo, g)));
      }
      // Segundo candado del mismo incidente: la consola Site One perdió sus
      // 32 grupos por un guardado en blanco. Vaciar de un golpe TODOS los
      // grupos de un equipo que tenía varios casi nunca es una edición real,
      // pero puede serlo — se confirma en vez de bloquear.
      const gruposAntes = Array.isArray(originalData?.grupos)
        ? originalData.grupos.filter(g => (g || '').toString().trim()).length : 0;
      if (gruposAntes >= 3 && grupos.length === 0) {
        if (!await Modal.confirm({ title: 'Quitar todos los grupos', confirmLabel: 'Continuar', danger: true,
          message: `Este equipo tenía ${gruposAntes} grupos y este guardado los quita TODOS.<br><br>¿Seguro que quieres continuar?` })) return;
      }
      // Unit ID repetido en el mismo cliente: solo se valida si cambió, para no
      // trancar la edición de otros campos en equipos con choques viejos
      // (auditoría UX 2026-09-28, 4.7 #4).
      const unitNuevo = (document.getElementById('drawer-unit-id').value || '').trim();
      if (unitNuevo && unitNuevo !== String(originalData?.unit_id ?? '').trim()) {
        const choques = await PocState.choquesUnitId([{ id: docId, unit_id: unitNuevo,
          cliente_id: originalData?.cliente_id || null, cliente: originalData?.cliente || null }]);
        if (choques.length) {
          Toast.show(`No se guardó: el Unit ID ${unitNuevo} ya lo usa ${PocState.etiquetaEquipo(choques[0].otro)} de este cliente.`, 'bad');
          return;
        }
      }
      const user   = firebase.auth().currentUser;

      // Modelo is now picked from a dropdown — write the canonical FK and a
      // label snapshot (modelo_label) matching the field name used by the
      // vendedores-batch flow. Other alias keys are cleared below.
      const newModeloId    = (document.getElementById('drawer-modelo').value || '').trim();
      const newModeloLabel = newModeloId ? (PocState.modelosMap[newModeloId] || '') : '';
      const oldModeloId    = PocState.obtenerModeloId(originalData);
      const modeloEditado  = newModeloId !== oldModeloId;

      // Fields sent to Firestore update() — FieldValue sentinels are valid here.
      const updatePayload = {
        serial:           document.getElementById('drawer-serial').value,
        unit_id:          document.getElementById('drawer-unit-id').value.trim(),
        unit_id_num:      PocService.unitIdNum(document.getElementById('drawer-unit-id').value),
        radio_name:       document.getElementById('drawer-radio-name').value,
        modelo_id:        newModeloId || firebase.firestore.FieldValue.delete(),
        modelo_label:     newModeloLabel,
        grupos,
        activo:           document.getElementById('drawer-activo').checked,
        sim_number:       document.getElementById('drawer-sim-number').value,
        sim_phone:        document.getElementById('drawer-sim-phone').value,
        operador:         document.getElementById('drawer-operador').value,
        ip:               document.getElementById('drawer-ip').value,
        gps:              document.getElementById('drawer-gps').checked,
        notas:            document.getElementById('drawer-notas').value,
        updated_at:       firebase.firestore.FieldValue.serverTimestamp(),
        updated_by:       user?.uid   || null,
        updated_by_email: user?.email || null
      };

      // Stale aliases that obtenerModeloTexto could fall back to. We now write
      // modelo_id (FK) and modelo_label (snapshot) as the only sources of truth,
      // so drop every other variant so none shadow the new value.
      const MODEL_ALIAS_KEYS_TO_CLEAR = [
        'modeloId', 'model_id', 'modelId',
        'modeloLabel', 'Modelo', 'modelo',
        'model_label', 'modelLabel', 'model'
      ];

      if (modeloEditado) {
        MODEL_ALIAS_KEYS_TO_CLEAR.forEach(k => {
          if (k in (originalData || {})) {
            updatePayload[k] = firebase.firestore.FieldValue.delete();
          }
        });
      }

      // Baja / reactivación (PocBaja, Brenda 2026-10-16): al pasar a inactivo
      // se pide el motivo y la ficha queda sellada con fecha; al volver a
      // activo se borra el sello. `activo` ausente se lee como inactivo, igual
      // que la lista lo pinta.
      const estabaActivo = !!originalData?.activo;
      const quedaActivo  = !!updatePayload.activo;
      if (estabaActivo && !quedaActivo) {
        const baja = await PocBaja.pedirMotivo({
          n: 1, confirmLabel: 'Guardar',
          extraHtml: `<b>${FMT.esc(updatePayload.serial || originalData?.unit_id || 'El radio')}</b> pasa a <b>inactivo</b>. La ficha no se cierra: el radio sigue con el cliente y se puede reactivar.`,
        });
        if (!baja) return;
        Object.assign(updatePayload, PocBaja.sello(user, baja));
      } else if (!estabaActivo && quedaActivo) {
        Object.assign(updatePayload, PocBaja.limpieza(originalData || {}));
      }

      // SIM que ya está en otro radio: avisa con el radio y el cliente y pide
      // motivo; no bloquea (auditoría de módulos 2026-10-01, PoC R2/D2). Solo
      // si el SIM cambió, para no trancar la edición de otros campos.
      let revisionSim = null;
      const simNuevoN = SimCardsService.normalizarSim(updatePayload.sim_number);
      const simPrevN  = SimCardsService.normalizarSim(originalData?.sim_number);
      if (simNuevoN && simNuevoN !== simPrevN) {
        revisionSim = await PocSimConflicto.revisar([{
          id: docId, sim_number: updatePayload.sim_number, serial: updatePayload.serial,
          cliente: PocState.nombreClienteDe(originalData || {}),
        }]);
        if (revisionSim.cancelado) return;
        const sc = PocSimConflicto.campo(revisionSim, docId, user);
        if (sc) updatePayload.sim_conflicto = sc;
        else if (originalData?.sim_conflicto) updatePayload.sim_conflicto = firebase.firestore.FieldValue.delete();
      }

      await PocService.updatePocDevice(docId, updatePayload);

      // Clean snapshot for the UI row and audit log — strip FieldValue sentinels.
      const cleanFields = PocService.stripSentinels(updatePayload);

      PocService.addLog({
        equipo_id: docId,
        fecha:     firebase.firestore.FieldValue.serverTimestamp(),
        usuario:   user?.email,
        ...(cleanFields.sim_conflicto ? { motivo: cleanFields.sim_conflicto.motivo, sim_conflicto: cleanFields.sim_conflicto } : {}),
        cambios:   { antes: originalData || {}, despues: cleanFields }
      }).catch(e => console.warn('poc_log write failed (non-critical):', e));

      const mergedData = { ...originalData, ...cleanFields };
      if (modeloEditado) {
        MODEL_ALIAS_KEYS_TO_CLEAR.forEach(k => delete mergedData[k]);
        // FieldValue.delete() sentinels were filtered out of cleanFields, so
        // when the user cleared the modelo we must also drop the inherited FK.
        if (!newModeloId) delete mergedData.modelo_id;
      }
      // Los FieldValue.delete() del sello no sobreviven a stripSentinels:
      // al reactivar, el snapshot de la fila también se queda sin sello.
      if (!estabaActivo && quedaActivo) PocBaja.CAMPOS.forEach(k => delete mergedData[k]);

      // Equipo desactivado con SIM → ofrecer devolver el SIM al pool.
      const liberados = await SimLiberar.procesarDesactivados([
        { id: docId, antes: originalData || {}, despues: mergedData },
      ]);
      if (liberados.has(docId)) {
        mergedData.sim_number = ''; mergedData.sim_phone = ''; mergedData.operador = '';
      } else if (mergedData.activo !== false) {
        // SIM tecleado a mano que existe disponible en el pool → marcarlo
        // asignado para que no se ofrezca dos veces. Best-effort.
        const simNuevo = SimCardsService.normalizarSim(mergedData.sim_number);
        const simPrev  = SimCardsService.normalizarSim(originalData?.sim_number);
        if (simNuevo && simNuevo !== simPrev) {
          SimCardsService.marcarAsignadoSiExiste(simNuevo, {
            id: docId, serial: mergedData.serial || '',
            cliente_nombre: PocState.nombreClienteDe(mergedData),
          }, user);
        }
      }

      this.cerrar();
      Toast.show('Cambios guardados', 'ok');
      const newRow = PocList._buildRow(docId, mergedData);
      rowRef.replaceWith(newRow);
      if (typeof lucide !== 'undefined') lucide.createIcons();
    } catch (err) {
      console.error('Error en guardar():', err);
      Toast.show('Error al guardar: ' + (err.message || err), 'bad');
    }
  },

  init() {
    const overlay = document.getElementById('editDrawerOverlay');
    if (overlay) overlay.addEventListener('click', (e) => { if (e.target === overlay) this.cerrar(); });
    // Escribir a mano en el input refleja en los chips (activa/atenúa).
    const gi = document.getElementById('drawer-grupos');
    if (gi) gi.addEventListener('input', () => this.renderGruposChips());
  }
};

PocEdit.init();

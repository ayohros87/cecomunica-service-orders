// @ts-nocheck
// Anotar lo que llegó de una orden de compra. La misma ventana para bodega
// (compras/recibir.html) y para administración (compras/index.html). Trabaja
// sobre el espejo SIN precios (compras_recepcion/{id} o Compras.paraBodega):
// aquí no hay un solo monto.
//
//   CompraRecepcion.abrir(espejo) → { recepcion, estado, diferencias } | null
//
// Por renglón: cuánto llegó (hasta lo que faltaba). Lo que no cuadra — de
// menos, de más, dañado, otra cosa — va aparte como "diferencia", con su
// explicación: de ahí sale el informe para reclamarle al proveedor.
window.CompraRecepcion = (() => {
  const C = () => window.Compras;
  const S = () => window.ComprasService;
  const esc = (s) => FMT.esc(s);
  const iconos = (root) => { if (window.lucide?.createIcons) lucide.createIcons({ nodes: [root] }); };

  async function abrir(o) {
    const pendientes = (o.lineas || []).map((l, i) => ({ ...l, i, falta: C().pendienteDe(l) }));
    const adjuntos = [];
    let subiendo = 0;
    const filaDif = () => `<div class="oc-dif">
        <select class="form-input" data-dif="i" aria-label="Renglón">
          <option value="">No está en la orden</option>
          ${(o.lineas || []).map((l, i) => `<option value="${i}">${i + 1}. ${esc(l.parte || l.descripcion || '')}</option>`).join('')}
        </select>
        <select class="form-input" data-dif="tipo" aria-label="Qué pasó">
          ${Object.entries(C().DIFERENCIAS).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}
        </select>
        <input type="text" inputmode="numeric" class="form-input" data-dif="cantidad" placeholder="Cant." aria-label="Cantidad">
        <input type="text" class="form-input" data-dif="detalle" maxlength="300" placeholder="Qué llegó y qué se esperaba" aria-label="Detalle">
        <button type="button" class="oc-x" data-dif-quitar aria-label="Quitar">×</button>
      </div>`;
    const html = `<div class="cm-form">
      <p class="cm-aviso cm-aviso--info"><b>${esc(o.proveedor || '')}</b> · orden ${esc(o.numero || '')}${o.numero_proveedor ? ` · su n.º ${esc(o.numero_proveedor)}` : ''}. Cuenta contra la factura del proveedor y anota lo que llegó hoy.</p>
      <div class="cm-dos" style="margin-top:0;">
        <label class="cm-campo"><span>Llegó el</span>
          <input type="date" id="ocRecFecha" class="form-input" max="${FMT.hoyISOPanama()}" value="${FMT.hoyISOPanama()}"></label>
        <label class="cm-campo"><span>Factura del proveedor <em>(n.º)</em></span>
          <input type="text" id="ocRecFactura" class="form-input" maxlength="40" autocomplete="off"></label>
      </div>
      <div class="cm-campo"><span>Cuánto llegó de cada renglón</span>
        <div class="oc-rec">
          ${pendientes.map(l => `<div class="oc-rec-f${l.falta ? '' : ' is-completo'}" data-rec="${l.i}">
            <span class="oc-rec-q"><b>${esc(l.parte || '—')}</b><small>${esc(l.descripcion || '')}</small></span>
            <span class="oc-rec-n">${l.falta ? `faltan <b>${l.falta}</b> de ${esc(l.cantidad)}` : `completo (${esc(l.cantidad)})`}</span>
            <input type="text" inputmode="numeric" class="form-input" data-rec-cant placeholder="0" aria-label="Llegaron de ${esc(l.parte || '')}"${l.falta ? '' : ' disabled'}>
          </div>`).join('')}
        </div>
        <button type="button" class="btn btn-ghost btn-sm" id="ocRecTodo" style="align-self:flex-start;"><i data-lucide="check-check"></i> Llegó todo lo que faltaba</button>
      </div>
      <div class="cm-campo"><span>Lo que no cuadra <em>(de menos, de más, dañado u otra cosa)</em></span>
        <div id="ocDifs"></div>
        <button type="button" class="btn btn-ghost btn-sm" id="ocDifMas" style="align-self:flex-start;"><i data-lucide="plus"></i> Agregar una diferencia</button>
      </div>
      <div class="cm-campo"><span>Factura, lista de empaque o fotos <em>(opcional)</em></span>
        <div class="cm-fotos-lista" id="ocRecAdj"></div>
        <label class="btn btn-ghost cm-foto-btn" style="align-self:flex-start;"><i data-lucide="paperclip"></i> Adjuntar
          <input type="file" accept="image/*,application/pdf" hidden id="ocRecFile"></label></div>
      <label class="cm-campo"><span>Nota <em>(opcional)</em></span>
        <textarea id="ocRecNota" class="form-input" rows="2" maxlength="500"></textarea></label>
    </div>`;

    return Modal.sheet({
      title: `Anotar lo que llegó · ${o.numero || ''}`, icon: 'package-check', size: 'lg', html,
      buttons: [{ action: 'cancelar', label: 'Cancelar' }, { action: 'ok', label: 'Registrar la recepción', primary: true, icon: 'package-check' }],
      onMount(root) {
        const pintarAdj = () => {
          root.querySelector('#ocRecAdj').innerHTML = adjuntos.map((r, i) =>
            `<span class="cm-foto-chip">${esc(r.nombre || `Adjunto ${i + 1}`)}<button type="button" data-adj-quitar="${i}" aria-label="Quitar">×</button></span>`).join('')
            + (subiendo ? '<span class="cm-foto-chip is-subiendo">Subiendo…</span>' : '');
        };
        root.addEventListener('click', (e) => {
          if (e.target.closest('#ocRecTodo')) {
            root.querySelectorAll('.oc-rec-f').forEach(f => { const l = pendientes[Number(f.dataset.rec)]; if (l.falta) f.querySelector('[data-rec-cant]').value = l.falta; });
            return;
          }
          if (e.target.closest('#ocDifMas')) { root.querySelector('#ocDifs').insertAdjacentHTML('beforeend', filaDif()); return; }
          const q = e.target.closest('[data-dif-quitar]');
          if (q) { q.closest('.oc-dif').remove(); return; }
          const a = e.target.closest('[data-adj-quitar]');
          if (a) { adjuntos.splice(Number(a.dataset.adjQuitar), 1); pintarAdj(); }
        });
        root.querySelector('#ocRecFile').addEventListener('change', async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          if (adjuntos.length >= 6) { Toast.show('Máximo 6 adjuntos por recepción.', 'warn'); return; }
          subiendo++; pintarAdj();
          try { adjuntos.push(await S().subirAdjunto(file)); }
          catch (err) { console.error(err); Toast.show(err?.message || 'No se pudo subir.', 'bad'); }
          finally { subiendo--; pintarAdj(); }
        });
        iconos(root);
      },
      async onAction(action, root) {
        if (action !== 'ok') return null;
        if (subiendo) { Toast.show('Espera a que termine de subir el adjunto.', 'warn'); return false; }
        const recepcion = {
          fecha: root.querySelector('#ocRecFecha').value,
          factura: root.querySelector('#ocRecFactura').value,
          nota: root.querySelector('#ocRecNota').value,
          lineas: [...root.querySelectorAll('.oc-rec-f')].map(f => ({ i: Number(f.dataset.rec), cantidad: f.querySelector('[data-rec-cant]').value.trim() }))
            .filter(x => x.cantidad !== '').map(x => ({ i: x.i, cantidad: C().entero(x.cantidad) })),
          diferencias: [...root.querySelectorAll('.oc-dif')].map(f => ({
            i: f.querySelector('[data-dif="i"]').value, tipo: f.querySelector('[data-dif="tipo"]').value,
            cantidad: f.querySelector('[data-dif="cantidad"]').value, detalle: f.querySelector('[data-dif="detalle"]').value,
          })),
          adjuntos,
        };
        const errores = C().validarRecepcion(o, recepcion);
        if (errores.length) { Toast.show(errores[0], 'warn'); return false; }
        const btn = root.querySelector('[data-sheet-action="ok"]');
        btn.disabled = true;
        try { return await S().llamar('recibir', { id: o.id, recepcion }); }
        catch (e) { console.error('[compras] recibir:', e); Toast.show(e?.message || 'No se pudo registrar.', 'bad'); btn.disabled = false; return false; }
      },
    });
  }

  return { abrir };
})();

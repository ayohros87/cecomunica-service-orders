// @ts-nocheck
/* =============================================================
   Entrega tardía (recepción, 2026-10-07).

   La orden quedó en COMPLETADO (EN OFICINA) pero el cliente se llevó los
   radios hace días o meses y nadie lo marcó (CEMENTO BAYANO 2026070104,
   CONCORD 2026080705: 15 radios "en taller" que el cliente tenía desde
   agosto, y el wizard de reemplazo trancó a Elvia). Hasta hoy la salida era
   un script. Aquí recepción registra la fecha real, quién recibió y una
   nota; OrdenesService.registrarEntregaTardia mueve el pool y cierra la
   orden con `correccion_terminal` (sin correo, fuera de los KPIs del día).

   Mismos candados que "Entregar" (QC, firma del contrato, anexo, factura):
   una entrega tardía sigue siendo una entrega.

   Contrato SIN FIRMAR (2026-12-03, Brenda, SHEVET AHIM BETHEL 2026091403):
   recepción pasa el candado con "Entregar con la firma del contrato
   pendiente", pero eso abría el modal de la entrega de HOY, que exige la
   firma digital de quien recibe — imposible con un cliente que se llevó el
   radio en septiembre. Ahora el candado sigue en ESTA hoja (`continuar`), la
   marca `entrega_contrato_sin_firma` viaja en el write (las rules la exigen
   a recepción) y la constancia es la nota firmada en papel, que se sube aquí
   mismo. El contrato queda «entregado con firma pendiente» igual que siempre.

   ANEXO de un aumento sin firmar (2026-12-11, Brenda, SHEBANDOWAN): misma
   puerta y misma mecánica, con la marca `entrega_anexo_sin_firma` (nombra la
   gestión) en lugar de la del contrato.

   Diferido (CargaDiferida.entregaTardia). Expone window.abrirEntregaTardia.
   ============================================================= */
(function () {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const hoyPanama = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Panama' });
  const fmtFecha = (ts) => {
    const ms = ts?.toMillis?.() ?? (ts?.seconds ? ts.seconds * 1000 : null);
    return ms ? new Date(ms).toLocaleDateString('es-PA', { timeZone: 'America/Panama' }) : '—';
  };

  async function abrirEntregaTardia(ordenId) {
    const rol = APP.state.userRole || '';
    if (rol !== ROLES.ADMIN && rol !== ROLES.RECEPCION) { Toast.show('Solo recepción o administración registran una entrega tardía.', 'warn'); return; }
    const orden = (APP.state.orders || []).find(o => o.ordenId === ordenId) || await OrdenesService.getOrder(ordenId);
    if (!orden) { Toast.show('Orden no encontrada', 'bad'); return; }
    if ((orden.estado_reparacion || '') !== 'COMPLETADO (EN OFICINA)') { Toast.show('Solo una orden en COMPLETADO (EN OFICINA) admite una entrega tardía.', 'warn'); return; }
    // Los mismos candados que Entregar (expuesto por ordenes-flujo.js). Si uno
    // se salta —admin, o recepción con la firma del contrato pendiente— se
    // sigue en esta hoja, no en el modal de la entrega de hoy.
    if (typeof window.puedeEntregarOrden === 'function') {
      const libre = await window.puedeEntregarOrden(orden, ordenId, {
        tardia: true,
        continuar: (extra) => abrirHoja(orden, ordenId, extra || {}),
      });
      if (!libre) return;
    }
    return abrirHoja(orden, ordenId, {});
  }

  // La nota impresa que el cliente firmó: misma ruta y mismas reglas de
  // Storage que la del modal de entrega (imagen o PDF, menos de 10 MB).
  async function subirNotaFirmada(ordenId, file) {
    if (window.CargaDiferida?.storage) await CargaDiferida.storage();
    const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
    const path = `ordenes_notas_firmadas/${ordenId}_nota_${Date.now()}.${ext}`;
    const ref = firebase.storage().ref(path);
    await ref.put(file, { contentType: file.type || 'image/jpeg' });
    return { url: await ref.getDownloadURL(), path };
  }

  async function abrirHoja(orden, ordenId, { contratoSinFirma = null, anexoSinFirma = null } = {}) {
    const equipos = (typeof EntregaTandas !== 'undefined')
      ? EntregaTandas.equiposPendientes(orden)
      : (orden.equipos || []).filter(e => e && !e.eliminado);
    const lista = equipos.map(e => `<li style="font-family:var(--mono,monospace);font-size:var(--fs-dense);">${esc(e.numero_de_serie || e.serial || '(sin serial)')} <span style="color:var(--fg-3);font-family:inherit;">· ${esc(e.modelo || '')}</span></li>`).join('');

    const res = await Modal.sheet({
      title: `Registrar entrega tardía · orden ${ordenId}`,
      icon: 'calendar-check', size: 'md',
      html: `
        <p style="margin:0 0 10px;font-size:var(--fs-body-s);line-height:1.45;">
          <b>${esc(orden.cliente_nombre || orden.cliente || 'Cliente')}</b> · completada el ${esc(fmtFecha(orden.fecha_completado))}.
          El cliente ya se llevó estos radios y la orden se quedó "en oficina". Esto la cierra como <b>entregada en la fecha real</b>
          y pasa los radios al cliente en el inventario. No manda correo ni cuenta como entrega de hoy.
        </p>
        <ul style="margin:0 0 12px 18px;padding:0;max-height:120px;overflow:auto;">${lista || '<li style="color:var(--fg-3);">Sin equipos pendientes.</li>'}</ul>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
          <div>
            <label class="form-label" for="etFecha">¿Cuándo se entregó? *</label>
            <input type="date" id="etFecha" class="form-input" max="${hoyPanama()}" value="${hoyPanama()}">
          </div>
          <div>
            <label class="form-label" for="etReceptor">¿Quién recibió?</label>
            <input type="text" id="etReceptor" class="form-input" placeholder="Nombre (opcional)">
          </div>
        </div>
        <label class="form-label" for="etNotas" style="margin-top:10px;">¿Cómo se sabe? *</label>
        <textarea id="etNotas" class="form-input" rows="2" placeholder="Ej.: lo confirmó el vendedor con el cliente; el radio aparece en la Base PoC desde agosto"></textarea>
        <label class="form-label" for="etNota" style="margin-top:10px;">Nota de entrega firmada en papel</label>
        <input type="file" id="etNota" class="form-input" accept="image/*,application/pdf">
        <div style="margin-top:4px;font-size:var(--fs-caption);color:var(--fg-3);">Foto o PDF de la nota que firmó el cliente. Si no la tienes a mano, se sube después desde la línea de tiempo de la orden.</div>
        ${contratoSinFirma ? `<div style="margin-top:10px;padding:8px 12px;border:1px solid #FCD34D;background:#FFFBEB;color:#92400E;border-radius:6px;font-size:var(--fs-body-s);line-height:1.45;">
          <b>Entrega con la firma del contrato pendiente.</b> El contrato <b>${esc(contratoSinFirma.contrato_id || orden.contrato?.contrato_id || '')}</b>
          todavía no está firmado: esto <b>no lo firma</b>. Queda marcado y el vendedor recibe un recordatorio diario hasta que el contrato firmado esté en la plataforma.</div>` : ''}
        ${anexoSinFirma ? `<div style="margin-top:10px;padding:8px 12px;border:1px solid #FCD34D;background:#FFFBEB;color:#92400E;border-radius:6px;font-size:var(--fs-body-s);line-height:1.45;">
          <b>Entrega con la firma del anexo pendiente.</b> El anexo del aumento <b>${esc(anexoSinFirma.gestion_id || orden.gestion?.id || '')}</b>
          todavía no está firmado: esto <b>no lo firma</b>. Queda marcado y el vendedor recibe un recordatorio diario hasta que el anexo firmado esté en la plataforma.</div>` : ''}
        <div id="etAviso" role="alert" style="display:none;margin-top:10px;padding:8px 12px;border:1px solid #FCD34D;background:#FFFBEB;color:#92400E;border-radius:6px;font-size:var(--fs-body-s);"></div>`,
      buttons: [
        { action: 'cerrar', label: 'Cancelar' },
        { action: 'registrar', label: 'Registrar entrega', primary: true, icon: 'check' },
      ],
      onAction: async (a, root) => {
        if (a !== 'registrar') return null;
        const avisoEl = root.querySelector('#etAviso');
        const avisar = (m) => { avisoEl.textContent = m; avisoEl.style.display = ''; return false; };
        const f = root.querySelector('#etFecha').value;
        if (!f) return avisar('Indica la fecha real de la entrega.');
        // Mediodía de Panamá: la fecha que se escribió es la que se lee.
        const fecha = new Date(`${f}T12:00:00-05:00`);
        if (Number.isNaN(fecha.getTime()) || fecha.getTime() > Date.now() + 60_000) return avisar('La fecha no puede ser futura.');
        const notas = (root.querySelector('#etNotas').value || '').trim();
        if (notas.length < 10) return avisar('Di en una frase cómo se sabe que se entregó (mínimo 10 caracteres).');
        const receptor = (root.querySelector('#etReceptor').value || '').trim();
        const fileNota = root.querySelector('#etNota')?.files?.[0] || null;
        if (fileNota && fileNota.size >= 10 * 1024 * 1024) return avisar('La nota pesa más de 10 MB: tómale una foto más liviana o escanéala de nuevo.');
        if (fileNota && fileNota.type && !(/^image\//.test(fileNota.type) || fileNota.type === 'application/pdf')) return avisar('La nota tiene que ser una imagen o un PDF.');
        const botones = root.querySelectorAll('button');
        botones.forEach(b => { b.disabled = true; });
        try {
          // La nota primero: si no sube, no se movió nada todavía.
          const notaFirmada = fileNota ? await subirNotaFirmada(ordenId, fileNota) : null;
          const r = await OrdenesService.registrarEntregaTardia(ordenId, { fecha, receptor, notas, contratoSinFirma, anexoSinFirma, notaFirmada });
          return r;
        } catch (err) {
          console.error('[entrega-tardia]', err);
          botones.forEach(b => { b.disabled = false; });
          return avisar(err.message || 'No se pudo registrar la entrega.');
        }
      },
    });
    if (!res || res === 'cerrar' || typeof res !== 'object') return;
    const n = res.movidos.length;
    window.Uso?.accion('ordenes.entrega-tardia:ok');   // resultado del paso (ver ordenes-flujo.js)
    Toast.show(`✅ Orden ${ordenId} entregada · ${n} radio${n === 1 ? '' : 's'} pasaron al cliente`, 'ok');
    if (res.omitidos.length) {
      await Modal.alert({
        title: 'Radios que no se movieron', icon: 'alert-triangle',
        message: 'La orden quedó entregada, pero estos radios no se tocaron en el inventario:<br>'
          + res.omitidos.map(o => `<b style="font-family:var(--mono,monospace);">${esc(o.serial)}</b> · ${esc(o.motivo)}`).join('<br>')
          + '<br><br>Si alguno sí está con el cliente, bodega lo corrige desde la ficha del radio ("Corregir ubicación").',
      });
    }
    // El snapshot en vivo de la bandeja recoge el cambio: sin recarga manual.
  }

  window.abrirEntregaTardia = abrirEntregaTardia;
})();

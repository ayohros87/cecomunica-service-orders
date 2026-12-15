// Historial de taller de un serial — lectura y pintura (2026-12-15).
//
// La lógica (qué es un reingreso, qué fallas tuvo) vive en
// domain/historialTaller.js; aquí solo se lee Firestore y se arma el HTML.
// Lo usan la tarjeta del radio en control de calidad (pages/ordenes-qc.js) y la
// Ficha del equipo (ui/equipo-ficha.js), que abre desde cualquier página.
window.HistorialTallerUI = {

  // Las órdenes se encuentran por el serial completo, que es un token de
  // `searchTokens`. 60 alcanza de sobra: el radio con más órdenes desde julio
  // tiene 6. Cache corta por serial: el QC de 10 radios y la ficha que se abre
  // encima no repiten la lectura.
  _LIMITE: 60,
  _cache: new Map(),
  _TTL: 60 * 1000,

  async cargar(serial) {
    const H = window.HistorialTaller;
    if (!H) return [];
    const tok = H.tokenDe(serial);
    if (!tok) return [];
    const c = this._cache.get(tok);
    if (c && Date.now() - c.at < this._TTL) return c.filas;
    const snap = await firebase.firestore().collection('ordenes_de_servicio')
      .where('searchTokens', 'array-contains', tok).limit(this._LIMITE).get();
    const filas = H.filas(snap.docs.map(d => ({ id: d.id, ...d.data() })), serial);
    this._cache.set(tok, { at: Date.now(), filas });
    return filas;
  },

  // Tras firmar un QC el historial de esos seriales cambió: se descarta la
  // copia para que la ficha que se abra después no muestre "En revisión".
  invalidar(seriales) {
    const H = window.HistorialTaller;
    if (!H) return;
    (Array.isArray(seriales) ? seriales : [seriales]).forEach(s => this._cache.delete(H.tokenDe(s)));
  },

  _esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, m => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;',
    }[m]));
  },

  _dia(d) {
    if (!d) return '—';
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
  },

  // Resultado de QC → tono de la insignia (.insignia de ceco-ui.css).
  QC_LABEL: {
    aprobado:     { t: 'Aprobado',             tono: 'listo' },
    aprobado_2da: { t: 'Aprobado en 2.ª rev.', tono: 'listo' },
    devuelta:     { t: 'Devuelta a taller',    tono: 'alerta' },
    descartado:   { t: 'Descartado',           tono: 'alerta' },
    pendiente:    { t: 'En revisión',          tono: 'aviso' },
    sin_qc:       { t: '',                     tono: '' },
  },

  _chip(t, tono) {
    return `<span class="insignia insignia--sm" data-tono="${tono}">${this._esc(t)}</span>`;
  },

  /** Franja de reingreso para la tarjeta del radio. `alerta` de HistorialTaller.reingreso(). */
  bannerHtml(alerta, serial) {
    if (!alerta) return '';
    const esc = this._esc.bind(this);
    const H = window.HistorialTaller;
    const titulo = alerta.tipo === 'repetida' ? 'Falla repetida'
      : (alerta.tipo === 'inmediato' ? 'Reingreso inmediato'
        : (alerta.tipo === 'antecedente' ? 'Ya pasó por el taller' : 'Reingreso'));
    const p = alerta.previa;
    const linea1 = `Salió el ${this._dia(p.entregada)} (orden ${esc(p.id)}) y volvió a los ${alerta.dias} día${alerta.dias === 1 ? '' : 's'}.`;
    const fallasPrev = (p.fallas || []).map(f => H.fallaLabel(f)).filter(Boolean);
    let linea2 = '';
    if (alerta.repetidas && alerta.repetidas.length) {
      linea2 = `Vuelve con la misma falla: ${esc(alerta.repetidas.map(f => H.fallaLabel(f)).join(', '))}.`;
    } else if (fallasPrev.length) {
      linea2 = `La vez anterior QC anotó: ${esc(fallasPrev.join(', '))}.`;
    } else if (p.trabajo) {
      linea2 = `La vez anterior el técnico hizo: ${esc(p.trabajo.length > 140 ? p.trabajo.slice(0, 140) + '…' : p.trabajo)}`;
    }
    return `
      <div class="ht-banner qc-reingreso" data-nivel="${alerta.nivel}">
        <span class="ht-banner__punto"></span>
        <div class="ht-banner__texto">
          <b>${titulo}</b><br>${linea1}${linea2 ? `<br>${linea2}` : ''}
          ${alerta.nivel === 'info' ? '' : '<div class="ht-banner__pie">Revísalo a fondo antes de aprobar.</div>'}
        </div>
        <button type="button" class="btn btn-secondary btn-sm qc-ver-historial" data-serial="${esc(serial)}">Ver historial</button>
      </div>`;
  },

  /** Tabla "Paso por taller": una fila por orden, la más reciente primero. */
  tablaHtml(fs, { actualId = '' } = {}) {
    const esc = this._esc.bind(this);
    const H = window.HistorialTaller;
    if (!fs || !fs.length) {
      return '<div class="ht-vacio">No hay órdenes de taller con este serial.</div>';
    }
    const r = H.resumen(fs);
    const filasHtml = fs.map(f => {
      const q = this.QC_LABEL[f.qc] || this.QC_LABEL.sin_qc;
      const fallas = f.fallas.map(x => H.fallaLabel(x)).filter(Boolean).join(', ');
      const detalle = [
        f.reportado ? `<b>Reportado:</b> ${esc(f.reportado)}` : '',
        f.trabajo ? `<b>Técnico:</b> ${esc(f.trabajo.length > 180 ? f.trabajo.slice(0, 180) + '…' : f.trabajo)}` : '',
        fallas ? `<b class="ht-falla">Falla en QC:</b> ${esc(fallas)}` : '',
        !fallas && f.qcNota ? `<b>Nota de QC:</b> ${esc(f.qcNota)}` : '',
      ].filter(Boolean).join('<br>');
      const actual = f.id === actualId;
      return `
        <div class="ht-fila${actual ? ' ht-fila--actual' : ''}">
          <div class="ht-fila__cab">
            <span class="ht-fila__fecha">${this._dia(f.creada)}</span>
            <a class="ht-fila__id" href="/ordenes/index.html?ids=${encodeURIComponent(f.id)}">${esc(f.id)}</a>
            <span>${esc(f.tipo || '—')}</span>
            ${q.t ? this._chip(q.t, q.tono) : ''}
            ${actual ? this._chip('Esta orden', 'info') : ''}
            <span class="ht-tenue">${esc(f.cliente)}</span>
            ${f.entregada ? `<span class="ht-tenue">· entregada ${this._dia(f.entregada)}</span>` : ''}
            ${f.revisor ? `<span class="ht-tenue">· QC ${esc(f.revisor.split('@')[0])}${f.autoverificado ? ' (autoverificado)' : ''}</span>` : ''}
          </div>
          ${detalle ? `<div class="ht-fila__detalle">${detalle}</div>` : ''}
        </div>`;
    }).join('');
    return `
      <div class="ht-resumen">
        ${r.ordenes} ${r.ordenes === 1 ? 'orden' : 'órdenes'} · ${r.taller} de taller${r.devoluciones ? ` · ${r.devoluciones} con devolución en QC` : ''}
      </div>
      <div class="ht-lista">${filasHtml}</div>`;
  },
};

// @ts-nocheck
/* ========================================
 * POC AGRUPAR — una cabecera por cliente/contrato en la Base PoC
 *
 * Revisión de las pantallas más usadas (2026-12-14): cada fila repetía el
 * nombre del cliente y su contrato, la columna Cliente se llevaba 240 px y la
 * tabla medía 1627 px en un marco de 1170 (Grupos y SIM quedaban detrás de un
 * scroll de lado). Cuando las filas contiguas comparten cliente y contrato,
 * el nombre sube a UNA cabecera por tramo y la columna se oculta: lo demás
 * cabe sin correr de lado.
 *
 * No toca cómo se pintan las filas: observa #devicesTable y, tras cada
 * repintado, inserta filas <tr class="poc-grp"> (sin data-id, así que ni la
 * selección ni los conteos las ven). La celda de cliente sigue en el DOM
 * (PocState.COL no se mueve); solo se oculta por CSS.
 *
 * Solo agrupa cuando ayuda: al ordenar por Unit ID casi cada radio sería su
 * propio tramo y habría una cabecera por fila, así que ahí la columna Cliente
 * vuelve. Tampoco agrupa en las vistas de duplicados, que traen sus propias
 * cabeceras.
 *
 * 2026-12-15: cada cabecera lleva una casilla que marca (o desmarca) los
 * radios de SU tramo — pedido de la dirección: en la lista los grupos
 * recientes salen arriba y no había forma de tomar uno entero sin marcar
 * radio por radio (fila-marcar era el clic más repetido de la pantalla).
 * ======================================== */
(function () {
  // 11 y no 12: la cabecera solo existe con la columna Cliente oculta, y una
  // celda que abarcara 12 le inventaría a la tabla una columna vacía.
  const COL_CLIENTE = 1, COL_IP = 5, COLUMNAS = 11;
  let obs = null, agendado = false, firma = '';

  const tabla = () => document.querySelector('table.app-table[aria-label="Base PoC"]');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function datosDe(tr) {
    const celda = tr.cells[COL_CLIENTE];
    const enlace = celda?.querySelector('a.eq-link');
    return {
      nombre: (celda?.querySelector('strong')?.textContent || '').trim(),
      contrato: (enlace?.textContent || '').trim(),
      href: enlace?.getAttribute('href') || '',
      incompleta: !!celda?.querySelector('[data-incomplete]'),
    };
  }

  function cabecera(g) {
    const tr = document.createElement('tr');
    tr.className = 'poc-grp';
    const n = g.filas.length;
    const inc = g.incompletas;
    // Solo donde las filas traen casilla (un rol de solo lectura no selecciona).
    const marcable = g.filas.some((f) => f.querySelector('.seleccion-sim'));
    const quien = esc(g.nombre || 'este grupo');
    tr.innerHTML = `<td colspan="${COLUMNAS}"><div class="poc-grp__fila">
      ${marcable ? `<input type="checkbox" class="poc-grp__chk" data-sonda="grupo-marcar" aria-label="Seleccionar los ${n} radios de ${quien}" title="Seleccionar ${n === 1 ? 'el radio' : `los ${n} radios`} de ${quien}${g.contrato ? ' · ' + esc(g.contrato) : ''} que están en la lista">` : ''}
      <strong class="poc-grp__nombre">${esc(g.nombre || 'Sin cliente')}</strong>
      ${g.contrato ? `<a class="eq-link poc-grp__contrato" href="${esc(g.href)}" data-sonda="fila-contrato" title="Contrato vinculado — buscar en la lista de contratos">${esc(g.contrato)}</a>` : ''}
      <span class="poc-grp__n">${n} radio${n === 1 ? '' : 's'}</span>
      ${inc ? `<span class="insignia insignia--sm" data-tono="alerta" title="Fichas sin cliente, sin serial o sin Unit ID">${inc} incompleta${inc === 1 ? '' : 's'}</span>` : ''}
    </div></td>`;
    return tr;
  }

  // Las casillas de radio que siguen a una cabecera, hasta la siguiente.
  function casillasDe(cab) {
    const out = [];
    for (let tr = cab.nextElementSibling; tr && !tr.classList.contains('poc-grp'); tr = tr.nextElementSibling) {
      const cb = tr.querySelector('.seleccion-sim');
      if (cb) out.push(cb);
    }
    return out;
  }

  // La casilla de cada cabecera refleja su tramo: todo, nada o parte. La
  // llama PocList.actualizarSeleccion, que corre tras cualquier cambio de
  // selección (fila, encabezado, "Seleccionar los N", contrato reciente).
  function sincronizar() {
    const tbody = document.getElementById('devicesTable');
    if (!tbody) return;
    tbody.querySelectorAll('tr.poc-grp').forEach((cab) => {
      const chk = cab.querySelector('.poc-grp__chk');
      if (!chk) return;
      const cbs = casillasDe(cab);
      const n = cbs.filter((c) => c.checked).length;
      chk.checked = cbs.length > 0 && n === cbs.length;
      chk.indeterminate = n > 0 && n < cbs.length;
    });
  }

  function agrupar() {
    agendado = false;
    const tbody = document.getElementById('devicesTable');
    const t = tabla();
    if (!tbody || !t) return;
    const filas = [...tbody.querySelectorAll('tr[data-id]')];
    // Una fila con campos abiertos (edición en masa, SIM en la fila) necesita
    // ancho libre: la tabla deja el ancho fijo mientras dure.
    const editando = !!tbody.querySelector('td:not(:first-child) :is(input, select)');
    const tramos = [];
    filas.forEach((tr) => {
      const d = datosDe(tr);
      const ip = tr.cells[COL_IP];
      if (ip?.dataset.ip && !ip.title) ip.title = ip.dataset.ip;
      if (tr.hasAttribute('data-incompleta') !== d.incompleta) tr.toggleAttribute('data-incompleta', d.incompleta);
      const clave = d.nombre + '\u0001' + d.contrato;
      const u = tramos[tramos.length - 1];
      if (u && u.clave === clave) { u.filas.push(tr); if (d.incompleta) u.incompletas++; }
      else tramos.push({ clave, nombre: d.nombre, contrato: d.contrato, href: d.href, filas: [tr], incompletas: d.incompleta ? 1 : 0 });
    });
    const especial = !!tbody.querySelector('tr.poc-dup-head, tr.poc-dup-revisar');
    const conviene = !especial && filas.length >= 2 && tramos.length * 1.5 <= filas.length;
    const nueva = (conviene ? 'G' : 'L') + (editando ? 'E' : '') + '|' + (conviene ? tramos.map((g) => g.clave + '\u0002' + g.filas.length + '\u0002' + g.incompletas + '\u0002' + g.filas[0].dataset.id).join('\u0003') : '');
    const puestas = [...tbody.querySelectorAll('tr.poc-grp')];
    const enSitio = conviene
      ? puestas.length === tramos.length && puestas.every((c, i) => c.nextElementSibling === tramos[i].filas[0])
      : puestas.length === 0;
    if (nueva === firma && enSitio) return;
    firma = nueva;
    obs?.disconnect();
    try {
      puestas.forEach((c) => c.remove());
      t.classList.toggle('poc-agrupada', conviene);
      t.classList.toggle('poc-editando', editando);
      if (conviene) tramos.forEach((g) => tbody.insertBefore(cabecera(g), g.filas[0]));
    } finally {
      obs?.observe(tbody, { childList: true, subtree: true });
    }
    sincronizar();
  }

  function agendar() {
    if (agendado) return;
    agendado = true;
    requestAnimationFrame(agrupar);
  }

  function iniciar() {
    const tbody = document.getElementById('devicesTable');
    if (!tbody || obs) return;
    obs = new MutationObserver(agendar);
    obs.observe(tbody, { childList: true, subtree: true });
    // La cabecera no es una fila de radio: un clic en ella no abre nada.
    tbody.addEventListener('click', (e) => {
      if (e.target.closest('tr.poc-grp') && !e.target.closest('a')) e.stopPropagation();
    }, true);
    // La casilla de la cabecera marca su tramo y deja que la lista recuente.
    tbody.addEventListener('change', (e) => {
      const chk = e.target?.closest?.('.poc-grp__chk');
      if (!chk) return;
      const cab = chk.closest('tr.poc-grp');
      casillasDe(cab).forEach((cb) => { cb.checked = chk.checked; });
      if (chk.checked) window.PocList?._marcaVia?.('grupo');
      if (window.PocList?.actualizarSeleccion) window.PocList.actualizarSeleccion();
      else sincronizar();
    });
    agendar();
  }

  window.PocAgrupar = { sincronizar };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();
})();

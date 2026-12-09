// @ts-nocheck
// La hoja de programación dentro de la orden (2026-12-07).
//
// El técnico programaba con lo que Recepción le reenviaba por correo
// ("Reenvío Programación": Unit ID, nombre y grupos de cada radio), porque la
// orden no lo mostraba. Y cuando el radio no coincidía, el aviso volvía por
// Recepción hasta quien administra la plataforma.
//
// Ahora la orden de PROGRAMACIÓN trae, para sus seriales, lo que se le pidió
// a plataforma (js/domain/solicitudPlataforma.js): en qué va la solicitud, el
// Unit ID, el nombre y los grupos de cada radio, y dos botones con el radio
// en mano: "Coincide" o "No coincide" (que va directo a plataforma).
//
// La hoja se busca por serial, una vez al abrir la orden, y se guarda cinco
// minutos: el listado se repinta con cada cambio y no debe volver a leer.
window.OrdenPlataforma = (() => {
  const TTL_MS = 5 * 60 * 1000;
  const _cache = new Map();   // ordenId → { ts, firma, sols }
  const _vistas = new Set();  // órdenes que ya contaron su hoja (sonda de uso: una por carga)
  const P = () => window.SolicitudPlataforma;
  const U = () => window.PlataformaUI;
  const listo = () => !!(window.SolicitudPlataforma && window.PlataformaService && window.PlataformaUI);

  const esProgramacion = (o) => /PROGRAMACI/.test(String(o?.tipo_de_servicio || '').toUpperCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, ''));

  // El hueco donde va la hoja (lo ponen la fila desplegada y la ficha).
  const hueco = (ordenId, o) => (listo() && esProgramacion(o)
    ? `<div class="pl-hoja" data-pl-hoja="${U().esc(ordenId)}" hidden></div>` : '');

  function yo() {
    const u = firebase.auth().currentUser;
    return { uid: u?.uid || '', email: u?.email || '', rol: window.APP?.state?.userRole || window.userRole || '' };
  }

  async function _solicitudes(ordenId, seriales, fresco) {
    const firma = [...new Set(seriales.map(P().serialNorm).filter(Boolean))].sort().join('|');
    const c = _cache.get(ordenId);
    if (!fresco && c && c.firma === firma && Date.now() - c.ts < TTL_MS) return c.sols;
    const sols = firma ? await PlataformaService.porSeriales(seriales) : [];
    _cache.set(ordenId, { ts: Date.now(), firma, sols });
    return sols;
  }

  function _html(ordenId, equipos, sols) {
    const hoja = P().hojaPorSerial(sols);
    // Los seriales de ESTA orden, agrupados por la solicitud que los trae.
    const porSol = new Map();
    for (const e of equipos) {
      const n = P().serialNorm(e.numero_de_serie || e.serial);
      const h = n && hoja.get(n);
      if (!h) continue;
      if (!porSol.has(h.sol.id)) porSol.set(h.sol.id, { sol: h.sol, norms: new Set(), seriales: [] });
      const g = porSol.get(h.sol.id);
      if (!g.norms.has(n)) { g.norms.add(n); g.seriales.push(h.equipo.serial); }
    }
    if (!porSol.size) return '';
    const esc = U().esc;
    const bloques = [...porSol.values()].map(({ sol, norms, seriales }) => {
      const t = P().paraTaller(sol);
      const deAqui = { equipos: (sol.equipos || []).filter(e => norms.has(P().serialNorm(e.serial))) };
      const grupos = P().gruposDe(deAqui);
      const iguales = P().gruposIguales(deAqui);
      const c = P().textoCorreccion(sol.correccion);
      const faltan = sol.estado === 'devuelta' && sol.diferencias ? (sol.diferencias.faltan || []) : [];
      const otros = (sol.equipos || []).length - deAqui.equipos.length;
      return `<div class="pl-hoja-sol" data-pl-seriales="${esc(seriales.join(','))}">
        <p class="pl-nota pl-nota--${t.tono}">${esc(t.texto)}</p>
        ${sol.estado === 'devuelta' && sol.diferencias ? `<p class="pl-nota pl-nota--alerta"><b>No coincidió:</b> ${esc(P().textoDiferencias(sol.diferencias))}</p>` : ''}
        ${c && ['procesada', 'verificada'].includes(sol.estado) ? `<p class="pl-nota pl-nota--info"><b>Corrección de plataforma:</b> ${esc(c)}</p>` : ''}
        ${iguales && grupos.length ? `<div class="pl-bloque">
          <div class="pl-bloque-t"><span>Grupos (${grupos.length})${deAqui.equipos.length > 1 ? ', los mismos en todos' : ''}</span>
            <button type="button" class="pl-link" data-pl-copiar="grupos" data-pl-id="${esc(sol.id)}" data-stop-propagation="true"><i data-lucide="copy"></i> Copiar</button></div>
          ${U().gruposHtml(grupos, { faltan })}
        </div>` : ''}
        ${U().equiposHtml(sol, { solo: norms })}
        ${otros > 0 ? `<p class="pl-mas">La solicitud ${esc(sol.numero || '')} trae ${otros} radio${otros === 1 ? '' : 's'} más, que no ${otros === 1 ? 'está' : 'están'} en esta orden.</p>` : ''}
        <div class="pl-acciones">${U().botonesHtml(sol, yo(), window.EMPRESA_CONFIG || {}, { solo: ['verificar', 'devolver'] })}</div>
      </div>`;
    }).join('');
    return `<div class="pl-hoja-t"><i data-lucide="network"></i> Hoja de programación
        <a class="pl-link" href="../POC/plataforma.html" target="_blank" rel="noopener" data-stop-propagation="true">Plataforma PoC</a></div>${bloques}`;
  }

  // Pinta la hoja en el hueco de `raiz` (la fila desplegada o la ficha).
  async function pintar(ordenId, equipos, raiz, { fresco = false } = {}) {
    const caja = raiz?.querySelector?.('[data-pl-hoja]');
    if (!caja || !listo()) return;
    const vivos = (equipos || []).filter(e => e && !e.eliminado);
    const seriales = vivos.map(e => e.numero_de_serie || e.serial).filter(Boolean);
    let sols;
    try { sols = await _solicitudes(ordenId, seriales, fresco); } catch (e) { console.warn('[OrdenPlataforma]', e); return; }
    if (!caja.isConnected) return;
    const html = _html(ordenId, vivos, sols);
    if (caja._plHtml !== html) {
      caja._plHtml = html;
      caja.innerHTML = html;
      U().iconos(caja);
    }
    caja.hidden = !html;
    if (html && !_vistas.has(ordenId)) { _vistas.add(ordenId); U().uso('orden.hoja'); }
    caja._plArgs = { ordenId, equipos, raiz };   // el listado se repinta: siempre los últimos
    U().cablear(caja, {
      origen: 'orden',
      buscar: (id) => (_cache.get(ordenId)?.sols || []).find(s => s.id === id) || null,
      seriales: (b) => String(b.closest('[data-pl-seriales]')?.dataset.plSeriales || '').split(',').filter(Boolean),
      alCambiar: () => { const a = caja._plArgs; return pintar(a.ordenId, a.equipos, a.raiz, { fresco: true }); },
    });
  }

  return { hueco, pintar, esProgramacion };
})();

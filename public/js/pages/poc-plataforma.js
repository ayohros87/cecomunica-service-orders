// @ts-nocheck
// Base PoC → "Pedir a plataforma" (2026-12-07).
//
// Antes Recepción copiaba la tabla de los radios seleccionados a un correo
// ("CLIENTE // CREAR IDS // gestión") para quien administra la plataforma.
// Ahora, con los radios marcados, este botón crea la solicitud: plataforma la
// recibe con la tabla, la marca procesada en Plataforma PoC y el taller la ve
// en su orden y confirma que coincide con el radio.
//
// El diálogo y las reglas son los de js/ui/plataforma-ui.js y
// js/domain/solicitudPlataforma.js; aquí solo se arma la selección.
window.PocPlataforma = {
  async pedir() {
    if (PocState.esLectura()) { Toast.show('Las solicitudes a plataforma las pide Recepción.', 'bad'); return; }
    if (window.PocBulk?._modo) { Toast.show('Termina o cancela la edición en masa primero.', 'bad'); return; }
    const sel = PocList.obtenerSeleccionados();
    if (!sel.length) { Toast.show('Marca los radios que le vas a pedir a plataforma.', 'bad'); return; }
    if (sel.length > SolicitudPlataforma.MAX_EQUIPOS) {
      Toast.show(`Una solicitud lleva hasta ${SolicitudPlataforma.MAX_EQUIPOS} radios: divídela en dos.`, 'bad');
      return;
    }
    // Fichas FRESCAS: lo que se pide es lo que dice la Base PoC ahora, no lo
    // que tenía la fila cuando se pintó.
    let radios;
    try {
      radios = (await Promise.all(sel.map(({ id }) => PocService.getPocDevice(id)))).filter(Boolean);
    } catch (e) {
      console.error('[PocPlataforma] leer equipos', e);
      Toast.show('No se pudieron leer los equipos. Revisa tu conexión e intenta de nuevo.', 'bad');
      return;
    }
    const vivos = radios.filter(d => d.deleted !== true);
    if (!vivos.length) { Toast.show('Los seleccionados son fichas cerradas: no se le piden a plataforma.', 'warn'); return; }
    if (vivos.length < radios.length) Toast.show(`${radios.length - vivos.length} ficha(s) cerrada(s) quedaron fuera de la solicitud.`, 'warn');
    // Las fichas viejas traen solo el id del cliente: el nombre sale del mapa de la lista.
    const conNombre = vivos.map(d => ({ ...d, cliente_nombre: d.cliente_nombre || PocState.nombreClienteDe(d) || '' }));
    const r = await PlataformaUI.pedir(conNombre);
    if (r && (r.estado_cambiado || []).length) await this.trasCambiarEstado(r, conNombre);
    return r;
  },

  // Pedir la desconexión dejó inactivos los radios que seguían activos (lo
  // hace el servidor, en el mismo paso; Brenda, 2026-12-11). Aquí lo que
  // "Dar de baja" hace después: la pregunta de los SIM y la lista en lo que
  // acaba de pasar. Con una reconexión, la lista vuelve a "Todos".
  async trasCambiarEstado(r, radios) {
    const tocados = new Set(r.estado_cambiado);
    // El cambio lo hizo el servidor: la lista lo pinta ya, sin esperar a que
    // le llegue (misma forma que deja "Dar de baja" / "Reconectar").
    const baja = r.tipo === 'desconectar';
    const sello = baja
      ? { activo: false, inactivo_desde: firebase.firestore.Timestamp.now(), inactivo_por: firebase.auth().currentUser?.email || null,
        inactivo_motivo: r.baja?.motivo || 'otro', inactivo_detalle: r.baja?.detalle || '' }
      : { activo: true, inactivo_desde: null, inactivo_por: null, inactivo_motivo: null, inactivo_detalle: null };
    for (const id of tocados) { try { PocList.aplicarCambioLocal(id, sello); } catch (_) { /* la lista se recarga abajo */ } }
    if (baja) {
      const cambios = radios.filter(d => tocados.has(d.id)).map(d => ({ id: d.id, antes: d, despues: { ...d, activo: false } }));
      try { if (window.SimLiberar) await SimLiberar.procesarDesactivados(cambios); }
      catch (e) { console.warn('[PocPlataforma] liberar SIM falló (no crítico):', e); }
      const chip = document.getElementById('soloRecientes');
      if (chip && !chip.checked) { chip.checked = true; PocList.manejarCambioRecientes(); }
      else PocList.refresh();
      return;
    }
    const chip = document.getElementById('soloRecientes');
    if (chip) chip.checked = false;
    const seg = document.querySelector('input[name="pocEstadoActivo"][value="todos"]');
    if (seg) seg.checked = true;
    PocList.cambiarEstadoActivo('todos');
  },
};

// El botón es nuevo y no se notaba (Alberto, 2026-12-09): mientras dure la
// beta de Plataforma PoC lleva la marca "Nuevo" y, al pasar el cursor o
// llegar con el teclado, una tarjeta que explica cómo funciona. Vence sola
// con la beta (js/ui/beta.js): el botón vuelve a ser uno más de la barra.
const PL_COMO_FUNCIONA = `
  <p class="pl-como-t">Nuevo: los IDs se piden desde aquí</p>
  <p class="pl-como-sub">Reemplaza el correo "CREAR IDS".</p>
  <ol>
    <li><b>Marca</b> en la lista los radios (o la consola).</li>
    <li><b>Pulsa este botón</b> y elige qué pides: crear los IDs, un cambio, desconectar o reconectar (el radio cambia solo a inactivo o a activo).</li>
    <li><b>Plataforma</b> recibe el aviso con la tabla y la marca procesada. <b>Taller</b> la ve en su orden y confirma con el radio en mano.</li>
  </ol>
  <p class="pl-como-pie">Le das seguimiento en el menú, en "Plataforma PoC". "Dar de baja" y "Reconectar" ya lo piden solos.</p>`;

function plMarcarNuevo(btn) {
  if (!btn || !window.Beta?.activa('plataforma_poc')) return;
  btn.removeAttribute('title');   // la tarjeta dice más, y no se pisan
  btn.classList.add('pl-btn-nuevo');
  btn.insertAdjacentHTML('beforeend', '<span class="pl-nuevo">Nuevo</span>');
  let tarjeta = null;
  let contado = false;
  const quitar = () => { if (tarjeta) { tarjeta.remove(); tarjeta = null; btn.removeAttribute('aria-describedby'); } };
  const poner = () => {
    if (tarjeta) return;
    tarjeta = document.createElement('div');
    tarjeta.id = 'plComoFunciona';
    tarjeta.className = 'pl-como';
    tarjeta.setAttribute('role', 'tooltip');
    tarjeta.innerHTML = PL_COMO_FUNCIONA;
    document.body.appendChild(tarjeta);
    btn.setAttribute('aria-describedby', tarjeta.id);
    // Debajo del botón, sin salirse de la pantalla.
    const r = btn.getBoundingClientRect();
    tarjeta.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - tarjeta.offsetWidth - 8))}px`;
    tarjeta.style.top = `${r.bottom + 8}px`;
    if (!contado && window.Uso) { contado = true; Uso.accion('plataforma.base.como-funciona'); }
  };
  btn.addEventListener('mouseenter', poner);
  btn.addEventListener('focus', poner);
  for (const ev of ['mouseleave', 'blur', 'click']) btn.addEventListener(ev, quitar);
  window.addEventListener('scroll', quitar, { passive: true, capture: true });
}

document.addEventListener('DOMContentLoaded', () => {
  const btn = document.getElementById('btnPedirPlataforma');
  btn?.addEventListener('click', () => PocPlataforma.pedir());
  plMarcarNuevo(btn);
});

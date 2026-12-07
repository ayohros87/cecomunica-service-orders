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
    return PlataformaUI.pedir(conNombre);
  },
};

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('btnPedirPlataforma')?.addEventListener('click', () => PocPlataforma.pedir());
});

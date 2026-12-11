// Expone: window.AutoImprimir
// Depende de: nada.
//
// Imprimir al abrir (2026-12-11, revisión de uso). Las hojas de impresión
// abrían en una pestaña nueva y esperaban un SEGUNDO clic en "Imprimir": en
// 52 días la orden se abrió para imprimir 555 veces, la nota de entrega 267 y
// "Guardar e imprimir" 129; desde que se cuentan los clics, 31 de cada 35
// aperturas de la orden terminaron en ese segundo clic.
//
// Con `?imprimir=1` en la URL (lo ponen los botones de imprimir, no un enlace
// de correo ni quien pega la dirección) la hoja llama a window.print() sola en
// cuanto termina de pintarse: la página avisa con AutoImprimir.listo().
//
//   AutoImprimir.listo()                  imprime; la pestaña queda abierta
//   AutoImprimir.listo({ cerrar: true })  imprime y, al cerrarse el diálogo,
//                                         cierra la pestaña (orden y nota de
//                                         entrega: se abrieron solo para eso)
//
// El cierre no distingue "imprimió" de "canceló": el navegador no lo dice. Por
// eso la cotización no se cierra (esa hoja también se usa para mirar y tiene
// Volver / Editar). Y solo se cierra si el diálogo estuvo abierto de verdad:
// donde print() vuelve al instante (algunos navegadores de teléfono) cerrar
// mataría la impresión.
(function () {
  let hecho = false;
  const espera = (ms) => new Promise((r) => setTimeout(r, ms));

  function pedido(win) {
    try { return new URLSearchParams(win.location.search).get('imprimir') === '1'; }
    catch (_) { return false; }
  }

  // Las imágenes (logo, firmas) y las fuentes tienen que estar: una hoja
  // impresa antes de tiempo sale sin logo. Con tope, para no quedarse esperando
  // una imagen que no va a llegar.
  async function recursos(doc) {
    const pendientes = Array.from(doc.images || []).filter((i) => !i.complete)
      .map((i) => new Promise((r) => {
        i.addEventListener('load', r, { once: true });
        i.addEventListener('error', r, { once: true });
      }));
    await Promise.race([Promise.all(pendientes), espera(2500)]);
    if (doc.fonts && doc.fonts.ready) await Promise.race([doc.fonts.ready, espera(1500)]);
  }

  async function listo(opts) {
    const win = (opts && opts.window) || (typeof window !== 'undefined' ? window : null);
    if (!win || hecho || !pedido(win)) return false;
    hecho = true;
    const cerrar = !!(opts && opts.cerrar);
    try { await recursos(win.document); } catch (_) { /* se imprime igual */ }
    await espera(60);   // deja que el navegador pinte lo último que se escribió
    const t0 = Date.now();
    if (cerrar) {
      win.addEventListener('afterprint', () => {
        if (Date.now() - t0 < 700) return;   // print() no bloqueó: no era un diálogo
        setTimeout(() => { try { win.close(); } catch (_) { /* pestaña no abierta por script */ } }, 150);
      }, { once: true });
    }
    try { win.print(); } catch (_) { /* queda el botón Imprimir */ }
    return true;
  }

  const API = { listo, pedido: () => (typeof window !== 'undefined' ? pedido(window) : false) };
  if (typeof window !== 'undefined') window.AutoImprimir = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})();

// Funciones en BETA (2026-10-21): un chip "Beta" junto a lo nuevo, con fecha
// de vencimiento. Pasada la fecha el chip desaparece solo, sin otro deploy —
// la función sigue, solo deja de anunciarse como nueva.
//
// Uso: Beta.chip('clave') → HTML del chip ('' si venció o no existe).
//      Beta.activa('clave') → boolean.
(function () {
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

  window.Beta = {
    // clave → { hasta: 'YYYY-MM-DD' (último día visible, hora de Panamá), nota }
    FUNCIONES: {
      // Zuleika / Brenda: programación de radios en la renovación (JSON para
      // recepción, lote desde la renovación, archivo parcial y segundo archivo).
      programacion_renovacion: {
        hasta: '2026-11-20',
        nota: 'Función nueva (beta hasta el 20 de noviembre): si algo no cuadra, avísale a Alberto.',
      },
      // Módulos enteros en prueba (Alberto, 2026-12-02: "ponle un tag de beta
      // a estos módulos"). El chip sale en la tarjeta del inicio y en el
      // título de la página; MODULOS.CATALOGO los liga con `beta: 'clave'`.
      caja_menuda: {
        hasta: '2027-01-31',
        nota: 'Módulo nuevo, en prueba (beta hasta el 31 de enero): si algo no cuadra, avísale a Alberto.',
      },
      solicitudes_pago: {
        hasta: '2027-01-31',
        nota: 'Módulo nuevo, en prueba (beta hasta el 31 de enero): si algo no cuadra, avísale a Alberto.',
      },
      compras: {
        hasta: '2027-01-31',
        nota: 'Módulo nuevo, en prueba (beta hasta el 31 de enero): si algo no cuadra, avísale a Alberto.',
      },
      // Solicitudes a plataforma PoC (Alberto, 2026-12-08: "agrega el tab de
      // beta también a plataforma").
      plataforma_poc: {
        hasta: '2027-01-31',
        nota: 'Módulo nuevo, en prueba (beta hasta el 31 de enero): si algo no cuadra, avísale a Alberto.',
      },
    },

    activa(clave, hoy = new Date()) {
      const f = this.FUNCIONES[clave];
      if (!f) return false;
      return hoy.getTime() <= new Date(`${f.hasta}T23:59:59-05:00`).getTime();
    },

    chip(clave) {
      if (!this.activa(clave)) return '';
      return `<span class="beta-chip" title="${esc(this.FUNCIONES[clave].nota)}" style="display:inline-block; margin-left:6px; ` +
        `padding:1px 7px; border-radius:999px; font-size:var(--fs-micro); font-weight:700; letter-spacing:.04em; ` +
        `text-transform:uppercase; vertical-align:middle; line-height:1.5; background:#EDE9FE; color:#5B21B6; ` +
        `border:1px solid #C4B5FD;">Beta</span>`;
    },
  };
})();

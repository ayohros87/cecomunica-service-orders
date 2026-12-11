// @ts-nocheck
// Etiquetas de entrega (Brenda, 2026-12-11).
//
// El taller identifica cada radio que entrega con una etiqueta (plantilla
// "PLANTILLA OFICIAL ETIQUETAS CECOMUNICA": Empresa, Serial, Nombre,
// Telefónica, SIM Card, y el recuadro de QC con su fecha). La llenaba a mano,
// copiando de la tabla que Recepción mandaba por correo al pedir los IDs. Ese
// correo ya no existe: los datos están en la solicitud a plataforma, y esta
// página arma las etiquetas sola, 8 por hoja carta.
//
//   POC/etiquetas.html?s=<id de la solicitud>[&seriales=A,B,C]
// `seriales`: solo los radios de una orden (la abre "Etiquetas" desde ahí).
// Las solicitudes viejas no guardaban la telefónica: PlataformaService.completar
// la trae de la Base PoC. Estilos y medidas: css/etiquetas.css (.et-).
(() => {
  const $ = (id) => document.getElementById(id);
  const P = () => window.SolicitudPlataforma;
  const S = () => window.PlataformaService;
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const POR_HOJA = 8;

  // "2026-12-11" → "11 dic 2026": con el mes en letras no se confunde el día
  // con el mes. Sin fecha queda la raya para escribirla a mano.
  const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const fechaTxt = (iso) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    return m && MESES[+m[2] - 1] ? `${+m[3]} ${MESES[+m[2] - 1]} ${m[1]}` : '___ / ___ / _____';
  };
  const hoyIso = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Panama' });

  function etiqueta(e, fecha) {
    const fila = (rotulo, valor, dos) => `<div class="et-f${dos ? ' et-f--2' : ''}"><dt>${rotulo}</dt><dd>${dos ? `<span>${esc(valor)}</span>` : esc(valor)}</dd></div>`;
    return `<section class="et" data-et-serial="${esc(e.serial)}">
      <div class="et-cab"><img src="/brand/cecomunica-monogram.svg" alt="">
        <div class="et-marca"><b>CECOMUNICA</b><span>Soluciones en Comunicaciones</span></div></div>
      <dl class="et-campos">
        ${fila('Empresa', e.empresa, true)}
        ${fila('Serial', e.serial)}
        ${fila('Nombre', e.nombre)}
        ${fila('Telefónica', e.telefonica)}
        ${fila('SIM Card', e.sim)}
      </dl>
      <div class="et-pie"><b class="et-qc-l">QC:</b><span class="et-qc"></span><b class="et-fecha-l">Fecha:</b><span class="et-fecha">${esc(fecha)}</span></div>
    </section>`;
  }

  function pintar(lista) {
    const fecha = fechaTxt($('etFecha').value);
    const hojas = [];
    for (let i = 0; i < lista.length; i += POR_HOJA) hojas.push(lista.slice(i, i + POR_HOJA));
    $('etHojas').innerHTML = hojas.map(h => `<div class="et-hoja">${h.map(e => etiqueta(e, fecha)).join('')}</div>`).join('');
    // Un nombre de empresa largo: se le baja la letra hasta que quepa en sus dos renglones.
    document.querySelectorAll('.et-f--2 dd > span').forEach(sp => {
      let pt = 7.5;
      while (sp.scrollHeight > sp.clientHeight + 1 && pt > 5) { pt -= 0.5; sp.parentElement.style.fontSize = `${pt}pt`; }
    });
  }

  function vacio(msg) {
    $('etSub').textContent = '';
    $('etHojas').innerHTML = `<p class="et-vacio">${esc(msg)}</p>`;
  }

  async function cargar() {
    const q = new URLSearchParams(location.search);
    const id = q.get('s') || '';
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) { vacio('Falta la solicitud. Abre las etiquetas desde la orden de programación o desde Plataforma PoC.'); return; }
    let s = await S().get(id);
    if (!s) { vacio('Esa solicitud ya no existe.'); return; }
    s = await S().completar(s);
    const seriales = (q.get('seriales') || '').split(',').map(x => x.trim()).filter(Boolean);
    const lista = P().etiquetas(s, seriales);
    if (!lista.length) { vacio(P().paraConsolas(s) ? 'Las consolas no llevan etiqueta de entrega.' : 'Ningún radio de esta solicitud coincide con los de la orden.'); return; }
    const total = P().etiquetas(s).length;
    const sinSim = lista.filter(e => !e.sim).length;
    $('etSub').textContent = [s.cliente_nombre || 'Cliente sin nombre', s.numero || '',
      `${lista.length === 1 ? '1 etiqueta' : `${lista.length} etiquetas`}${lista.length < total ? ` de los ${total} radios de la solicitud` : ''}`,
      `${Math.ceil(lista.length / POR_HOJA) === 1 ? '1 hoja' : `${Math.ceil(lista.length / POR_HOJA)} hojas`}`,
      sinSim ? `${sinSim === 1 ? '1 radio todavía no tiene' : `${sinSim} radios todavía no tienen`} SIM en la Base PoC` : ''].filter(Boolean).join(' · ');
    document.title = `Etiquetas ${s.numero || ''} - ${s.cliente_nombre || 'Cecomunica'}`;
    $('etAyuda').hidden = false;
    pintar(lista);
    $('etFecha').addEventListener('change', () => pintar(lista));
    const btn = $('etImprimir');
    btn.disabled = false;
    btn.addEventListener('click', () => {
      try { window.Uso?.accion('plataforma.etiquetas.imprimir'); } catch (_) { /* telemetría: nunca estorba */ }
      window.print();
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    $('etFecha').value = hoyIso();
    firebase.auth().onAuthStateChanged(async (user) => {
      if (!user) { window.location.href = '../login.html'; return; }
      try {
        const p = await Sesion.miPerfil(user);
        window.userRole = p.rol || '';
        // Las ve quien ve las solicitudes: taller, Recepción, plataforma.
        if (!MODULOS.exigir(window.userRole, ['plataforma', 'ordenes'])) return;
        await cargar();
      } catch (e) {
        console.error('[etiquetas] arranque:', e);
        vacio('No se pudieron cargar las etiquetas. Revisa la conexión y recarga.');
      }
    });
  });
})();

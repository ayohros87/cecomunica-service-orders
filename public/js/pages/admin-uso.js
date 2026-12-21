// Expone: window.AdminUso
// Depende de: window.firebase, window.ROLES, window.Toast, window.Icons
//
// Admin · Uso del app (2026-09-30). Lee uso_diario/{YYYY-MM-DD} (lo escribe
// firebase-init en cada página vista con sesión) y arma tres vistas: páginas
// vistas por día, pantallas más usadas y uso por usuario. Solo admin: las
// reglas de uso_diario no dejan leer a nadie más.
window.AdminUso = (() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const fmt = (n) => Number(n || 0).toLocaleString('es-PA');
  const hoyPanama = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Panama' });
  const diaMenos = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };

  let _nombres = null;
  async function nombres() {
    if (_nombres) return _nombres;
    const snap = await firebase.firestore().collection('usuarios').get();
    _nombres = new Map(snap.docs.map((d) => [d.id, d.data().nombre || d.data().email || d.id]));
    return _nombres;
  }

  async function cargar() {
    const dias = Number($('selRango').value || 30);
    const hasta = hoyPanama();
    const desde = diaMenos(hasta, dias - 1);
    $('usoResumen').textContent = 'Cargando…';
    const FP = firebase.firestore.FieldPath;
    const [snap, mapaNombres] = await Promise.all([
      firebase.firestore().collection('uso_diario')
        .where(FP.documentId(), '>=', desde).where(FP.documentId(), '<=', hasta).get(),
      nombres().catch(() => new Map()),
    ]);

    const porDia = new Map();
    const porPagina = new Map();    // slug → {vistas, usuarios:Set}
    const porUsuario = new Map();   // uid → {vistas, paginas:Map}
    const porAccion = new Map();    // slug → {veces, usuarios:Set}
    const dispositivos = new Map(); // movil|escritorio → vistas
    const origenes = new Map();     // "desde>hasta" → vistas
    const suma = (mapa, k, n) => mapa.set(k, (mapa.get(k) || 0) + Number(n || 0));
    snap.docs.forEach((doc) => {
      const d = doc.data() || {};
      Object.entries(d.acciones || {}).forEach(([slug, n]) => {
        const a = porAccion.get(slug) || { veces: 0, usuarios: new Set() };
        a.veces += Number(n || 0);
        porAccion.set(slug, a);
      });
      Object.entries(d.usuarios_acciones || {}).forEach(([uid, accs]) =>
        Object.keys(accs || {}).forEach((slug) => porAccion.get(slug)?.usuarios.add(uid)));
      Object.entries(d.dispositivos || {}).forEach(([k, n]) => suma(dispositivos, k, n));
      Object.entries(d.origenes || {}).forEach(([k, n]) => suma(origenes, k, n));
      let totalDia = 0;
      Object.entries(d.paginas || {}).forEach(([slug, n]) => {
        totalDia += Number(n || 0);
        const p = porPagina.get(slug) || { vistas: 0, usuarios: new Set() };
        p.vistas += Number(n || 0);
        porPagina.set(slug, p);
      });
      porDia.set(doc.id, totalDia);
      Object.entries(d.usuarios || {}).forEach(([uid, pags]) => {
        const u = porUsuario.get(uid) || { vistas: 0, paginas: new Map() };
        Object.entries(pags || {}).forEach(([slug, n]) => {
          u.vistas += Number(n || 0);
          u.paginas.set(slug, (u.paginas.get(slug) || 0) + Number(n || 0));
          porPagina.get(slug)?.usuarios.add(uid);
        });
        porUsuario.set(uid, u);
      });
    });

    // Por día (incluye los días sin datos, en cero).
    const serie = [];
    for (let i = dias - 1; i >= 0; i--) { const k = diaMenos(hasta, i); serie.push([k, porDia.get(k) || 0]); }
    const maxDia = Math.max(1, ...serie.map(([, n]) => n));
    $('usoDias').innerHTML = serie.map(([k, n]) =>
      `<div style="height:${Math.round((n / maxDia) * 100)}%" title="${esc(k)}: ${fmt(n)} vistas"></div>`).join('');

    const total = serie.reduce((s, [, n]) => s + n, 0);
    $('usoResumen').textContent = `${fmt(total)} páginas vistas · ${fmt(porUsuario.size)} usuarios · ${desde} a ${hasta}`;

    // Pantallas.
    const paginas = [...porPagina].sort((a, b) => b[1].vistas - a[1].vistas);
    const maxPag = Math.max(1, ...paginas.map(([, p]) => p.vistas));
    $('usoPaginas').innerHTML = paginas.length
      ? `<table><thead><tr><th>Pantalla</th><th class="num">Vistas</th><th class="num">Usuarios</th><th style="width:30%"></th></tr></thead><tbody>
        ${paginas.map(([slug, p]) => `<tr><td>${esc(slug)}</td><td class="num">${fmt(p.vistas)}</td><td class="num">${fmt(p.usuarios.size)}</td>
          <td><div class="uso-barra" style="width:${Math.round((p.vistas / maxPag) * 100)}%"></div></td></tr>`).join('')}
        </tbody></table>`
      : '<div class="uso-vacio">Todavía no hay datos en este rango. Se empezó a contar el 30 de septiembre de 2026.</div>';

    // Lo que hay en `acciones` son seis cosas distintas (UsoAuto.clase): las
    // sondas puestas a mano, los clics automáticos, los errores, las vistas
    // desde el teléfono, las vistas por hora y cómo se cargaron los datos.
    // Hasta el 2026-12-09 salían todas en una sola lista y los avisos de
    // caché (delta-ok) tapaban lo que la gente pulsa.
    const clase = (slug) => (window.UsoAuto ? UsoAuto.clase(slug) : 'accion');
    const partir = (slug) => (window.UsoAuto ? UsoAuto.partir(slug) : { pagina: '', nombre: slug });
    const grupos = { accion: [], clic: [], error: [], movil: [], hora: [], salud: [], pantalla: [] };
    porAccion.forEach((a, slug) => (grupos[clase(slug)] || grupos.accion).push([slug, a]));
    Object.values(grupos).forEach((g) => g.sort((a, b) => b[1].veces - a[1].veces));
    const tabla = (filas, cabecera, vacio, celda) => {
      const max = Math.max(1, ...filas.map(([, a]) => a.veces));
      return filas.length
        ? `<table><thead><tr>${cabecera}<th class="num">Veces</th><th class="num">Usuarios</th><th style="width:25%"></th></tr></thead><tbody>
          ${filas.map(([slug, a]) => `<tr>${celda(slug)}<td class="num">${fmt(a.veces)}</td><td class="num">${fmt(a.usuarios.size)}</td>
            <td><div class="uso-barra" style="width:${Math.round((a.veces / max) * 100)}%"></div></td></tr>`).join('')}
          </tbody></table>`
        : `<div class="uso-vacio">${vacio}</div>`;
    };

    // Acciones puestas a mano (desde 2026-10-09).
    $('usoAcciones').innerHTML = tabla(grupos.accion, '<th>Acción</th>',
      'Todavía no hay acciones en este rango. Se empezaron a contar el 9 de octubre de 2026.',
      (slug) => `<td>${esc(slug)}</td>`);

    // Clics automáticos (desde 2026-12-09), con filtro por pantalla.
    _clics = grupos.clic.map(([slug, a]) => ({ ...partir(slug), veces: a.veces, usuarios: a.usuarios.size }));
    const pantallas = new Map();
    _clics.forEach((c) => pantallas.set(c.pagina, (pantallas.get(c.pagina) || 0) + c.veces));
    const previa = $('selPantallaClics').value;
    $('selPantallaClics').innerHTML = '<option value="">Todas las pantallas</option>'
      + [...pantallas].sort((a, b) => b[1] - a[1]).map(([p, n]) => `<option value="${esc(p)}">${esc(p)} (${fmt(n)})</option>`).join('');
    if (pantallas.has(previa)) $('selPantallaClics').value = previa;
    pintarClics();

    // Errores de JavaScript por pantalla (desde 2026-12-09).
    $('usoErrores').innerHTML = tabla(grupos.error, '<th>Pantalla</th><th>Tipo · archivo:línea:columna</th>',
      'Ningún error de JavaScript en este rango. Se cuentan desde el 9 de diciembre de 2026.',
      (slug) => { const p = partir(slug); return `<td>${esc(p.pagina)}</td><td>${esc(p.nombre)}</td>`; });

    // Desde el teléfono: qué pantalla y cuánta gente.
    $('usoMovil').innerHTML = tabla(grupos.movil, '<th>Pantalla</th>',
      'Nadie entró desde el teléfono en este rango (se cuenta por pantalla desde el 9 de diciembre de 2026).',
      (slug) => `<td>${esc(slug.slice('movil.'.length))}</td>`);

    // Ancho útil y escala (desde 2026-12-21): "pantalla.1366.z125".
    const elPantalla = $('usoPantalla');
    if (elPantalla) elPantalla.innerHTML = tabla(grupos.pantalla, '<th>Ancho útil desde</th><th>Escala</th>',
      'Sin datos en este rango. Se cuenta desde el 21 de diciembre de 2026.',
      (slug) => { const [, ancho, z] = slug.split('.'); return `<td>${ancho === '0' ? 'hasta 768 px' : esc(ancho) + ' px'}</td><td>${esc(String(z || '').replace(/^z/, ''))} %</td>`; });

    // Carga de datos: delta, caché y pool completo.
    $('usoSalud').innerHTML = tabla(grupos.salud, '<th>Aviso</th>',
      'Sin avisos de carga en este rango.', (slug) => `<td>${esc(slug)}</td>`);

    // Vistas por hora del día (Panamá).
    const porHora = new Map(grupos.hora.map(([slug, a]) => [slug.slice('hora.'.length), a.veces]));
    const maxHora = Math.max(1, ...porHora.values());
    $('usoHoras').innerHTML = porHora.size
      ? Array.from({ length: 24 }, (_, h) => {
          const k = String(h).padStart(2, '0'); const n = porHora.get(k) || 0;
          return `<div style="height:${Math.round((n / maxHora) * 100)}%" title="${k}:00 — ${fmt(n)} vistas"></div>`;
        }).join('')
      : '';
    $('usoHorasVacio').style.display = porHora.size ? 'none' : '';

    // Dispositivo: móvil vs escritorio, en vistas y en porcentaje.
    const totDisp = [...dispositivos.values()].reduce((s, n) => s + n, 0);
    $('usoDispositivos').innerHTML = totDisp
      ? `<table><tbody>${[['escritorio', 'Escritorio'], ['movil', 'Teléfono']].map(([k, label]) => {
          const n = dispositivos.get(k) || 0;
          return `<tr><td>${label}</td><td class="num">${fmt(n)}</td><td class="num">${Math.round((n / totDisp) * 100)}%</td>
            <td style="width:40%"><div class="uso-barra" style="width:${Math.round((n / totDisp) * 100)}%"></div></td></tr>`;
        }).join('')}</tbody></table>`
      : '<div class="uso-vacio">Sin datos de dispositivo en este rango.</div>';

    // Orígenes: los 15 saltos más frecuentes entre pantallas propias.
    const saltos = [...origenes].sort((a, b) => b[1] - a[1]).slice(0, 15);
    $('usoOrigenes').innerHTML = saltos.length
      ? `<table><tbody>${saltos.map(([k, n]) => {
          const [de, a] = k.split('>');
          return `<tr><td style="font-size:var(--fs-dense);">${esc(de)} <span class="ts">→</span> ${esc(a)}</td><td class="num">${fmt(n)}</td></tr>`;
        }).join('')}</tbody></table>`
      : '<div class="uso-vacio">Sin datos de origen en este rango.</div>';

    pintarIntentos(desde, mapaNombres).catch((e) => {
      console.error('[admin/uso] intentos', e);
      $('usoIntentos').innerHTML = '<div class="uso-vacio">No se pudieron cargar los intentos.</div>';
    });

    // Usuarios.
    const usuarios = [...porUsuario].sort((a, b) => b[1].vistas - a[1].vistas);
    $('usoUsuarios').innerHTML = usuarios.length
      ? `<table><thead><tr><th>Usuario</th><th class="num">Vistas</th><th>Pantallas principales</th></tr></thead><tbody>
        ${usuarios.map(([uid, u]) => {
          const top = [...u.paginas].sort((a, b) => b[1] - a[1]).slice(0, 3)
            .map(([s, n]) => `${esc(s)} (${fmt(n)})`).join(' · ');
          return `<tr><td>${esc(mapaNombres.get(uid) || uid)}</td><td class="num">${fmt(u.vistas)}</td><td style="font-size:var(--fs-caption);">${top}</td></tr>`;
        }).join('')}
        </tbody></table>`
      : '<div class="uso-vacio">Sin datos en este rango.</div>';
  }

  // Clics automáticos: los 80 controles más pulsados, de todas las pantallas o
  // de la elegida. El nombre es el del código (id, data-*, función del onclick).
  let _clics = [];
  function pintarClics() {
    const pantalla = $('selPantallaClics').value;
    const filas = _clics.filter((c) => !pantalla || c.pagina === pantalla).slice(0, 80);
    const max = Math.max(1, ...filas.map((c) => c.veces));
    $('usoClics').innerHTML = filas.length
      ? `<table><thead><tr>${pantalla ? '' : '<th>Pantalla</th>'}<th>Control</th><th class="num">Veces</th><th class="num">Usuarios</th><th style="width:25%"></th></tr></thead><tbody>
        ${filas.map((c) => `<tr>${pantalla ? '' : `<td>${esc(c.pagina)}</td>`}<td>${esc(c.nombre)}</td><td class="num">${fmt(c.veces)}</td><td class="num">${fmt(c.usuarios)}</td>
          <td><div class="uso-barra" style="width:${Math.round((c.veces / max) * 100)}%"></div></td></tr>`).join('')}
        </tbody></table>`
      : '<div class="uso-vacio">Todavía no hay clics en este rango. Se cuentan solos, en todas las pantallas, desde el 9 de diciembre de 2026.</div>';
  }

  // Envíos frenados o fallidos (intentos_fallidos, 2026-10-05): lo que un
  // vendedor creyó enviar y no se guardó, con el motivo exacto.
  async function pintarIntentos(desde, mapaNombres) {
    const snap = await firebase.firestore().collection('intentos_fallidos')
      .where('fecha', '>=', desde).orderBy('fecha', 'desc').limit(200).get();
    const filas = snap.docs.map((d) => d.data())
      .sort((a, b) => (b.at?.toMillis?.() || 0) - (a.at?.toMillis?.() || 0));
    const hora = (t) => t?.toDate ? t.toDate().toLocaleString('es-PA', { timeZone: 'America/Panama', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
    $('usoIntentos').innerHTML = filas.length
      ? `<table><thead><tr><th>Cuándo</th><th>Quién</th><th>Trámite</th><th>Cliente</th><th>Qué pasó</th></tr></thead><tbody>
        ${filas.map((f) => `<tr>
          <td style="white-space:nowrap;">${esc(hora(f.at) || f.fecha)}</td>
          <td>${esc(mapaNombres.get(f.uid) || f.email || f.uid)}</td>
          <td>${esc(f.etiqueta || f.accion)}</td>
          <td>${f.cliente_id ? `<a href="../clientes/centro.html?id=${encodeURIComponent(f.cliente_id)}">${esc(f.cliente_nombre || f.cliente_id)}</a>` : '—'}</td>
          <td style="font-size:var(--fs-dense);">${f.resultado === 'error' ? '<b style="color:#991B1B;">Error</b> · ' : ''}${(f.mensajes || []).map(esc).join(' · ')}${f.error ? `<div class="ts">${esc(f.error)}</div>` : ''}</td>
        </tr>`).join('')}
        </tbody></table>`
      : '<div class="uso-vacio">Ningún envío frenado en este rango.</div>';
  }

  function init() {
    verificarAccesoYAplicarVisibilidad((rol) => {
      if (rol !== ROLES.ADMIN) {
        if (window.Toast) Toast.show('Acceso restringido a administradores.', 'bad');
        setTimeout(() => { location.href = '../index.html'; }, 1200);
        return;
      }
      $('selRango').addEventListener('change', () => cargar().catch(fallo));
      $('selPantallaClics').addEventListener('change', pintarClics);
      cargar().catch(fallo);
    });
  }
  function fallo(e) {
    console.error('[admin/uso]', e);
    $('usoResumen').textContent = 'No se pudo cargar el uso.';
    if (window.Toast) Toast.show('No se pudo cargar el uso del app.', 'bad');
  }

  document.addEventListener('DOMContentLoaded', init);
  return { cargar };
})();

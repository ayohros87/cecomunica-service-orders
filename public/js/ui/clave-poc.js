// Clave PoC — el cajón para copiar la clave de WalkieFleet de un cliente
// (2026-12-07). Lo abren la llave de Base PoC y "Clave PoC del cliente" del
// menú de una orden.
//
// La clave se COPIA Y PEGA, no se teclea: en el servidor WalkieFleet (quien
// crea los usuarios) y en el programa de programación (el técnico). Por eso el
// botón principal es "Copiar clave"; verla en pantalla es secundario y se
// oculta sola.
//
// El navegador no lee la bóveda: todo pasa por la callable `clavePoc`, que
// decide quién ve, lleva el tope por hora y deja el rastro. Aquí la clave vive
// solo en memoria, mientras el cajón está abierto y a lo sumo cinco minutos
// (para volver a copiarla sin gastar otra consulta), y nunca entra al HTML
// como marcado: se escribe con textContent.
//
//   await ClavePoc.puede()                       → { ver, administrar }
//   ClavePoc.puedeAhora()                        → lo mismo, sin esperar (null si aún no se sabe)
//   ClavePoc.abrir({ clienteId, clienteNombre, ordenId? })
(function () {
  'use strict';

  const OCULTAR_S = 30;                  // la clave a la vista
  const RETENER_MS = 5 * 60 * 1000;      // la clave en memoria para volver a copiarla
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[m]));
  const llamar = (datos) => firebase.functions().httpsCallable('clavePoc')(datos).then((r) => r.data);
  const fecha = (ms) => (ms ? new Date(ms).toLocaleDateString('es-PA', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
  const ORIGEN = { generada: 'Generada', rotada: 'Rotada', revertida: 'Se volvió a una anterior' };

  let _puede = null;          // Promise<{ver, administrar}>
  let _puedeAhora = null;

  // Solo decide si se PINTA la llave: quien de verdad autoriza es la función.
  function puede() {
    if (_puede) return _puede;
    _puede = (async () => {
      const nada = { ver: false, administrar: false };
      try {
        const user = firebase.auth().currentUser;
        if (!user) return nada;
        const rol = await Sesion.rol(user.uid);
        if (rol === ROLES.ADMIN) return { ver: true, administrar: true };
        const cfg = await EmpresaService.getConfig();
        const lista = (Array.isArray(cfg.poc_claves_lectores) ? cfg.poc_claves_lectores : []).map((e) => String(e || '').trim().toLowerCase());
        const email = String(user.email || '').trim().toLowerCase();
        return { ver: !!email && lista.includes(email), administrar: false };
      } catch (e) {
        console.warn('[ClavePoc.puede]', e?.code || e);
        _puede = null;                    // un fallo de red no deja la llave escondida para siempre
        return nada;
      }
    })();
    _puede.then((p) => { _puedeAhora = p; });
    return _puede;
  }

  // Los errores de la función ya vienen redactados para la persona. El único
  // que no: la función todavía sin desplegar.
  function mensajeDe(e) {
    const code = String(e?.code || '');
    const msg = String(e?.message || '');
    if (code === 'functions/not-found' && !/clave|cliente|versi[oó]n/i.test(msg)) return 'La bóveda de claves PoC todavía no está activada. Avísale a administración.';
    if (code === 'functions/internal' || code === 'functions/unavailable' || code === 'functions/deadline-exceeded' || !msg || /^internal$/i.test(msg)) {
      return 'No se pudo consultar la bóveda. Revisa la conexión y vuelve a intentar.';
    }
    return msg;
  }

  async function copiar(texto) {
    try {
      await navigator.clipboard.writeText(texto);
      return true;
    } catch (e) {
      return false;
    }
  }

  function abrir({ clienteId, clienteNombre = '', ordenId = null } = {}) {
    if (!clienteId || !window.Modal?.sheet) return Promise.resolve(null);
    const base = { clienteId, ...(ordenId ? { ordenId } : {}) };
    // copia: el resultado del último "copiar", dicho DENTRO del cajón. Un aviso
    // flotante taparía el nombre del cliente y la X (salen arriba a la derecha).
    const st = { cargando: true, error: '', aviso: '', estado: null, ocupado: false, copia: null };
    // La clave que se tiene en memoria: { clave, version, vigente }.
    let retenida = null; let tRetener = null; let tOcultar = null; let tCopia = null; let segundos = 0; let cuerpo = null; let cerrado = false;

    const soltar = () => {
      retenida = null; segundos = 0;
      clearTimeout(tRetener); clearInterval(tOcultar);
      tRetener = null; tOcultar = null;
    };
    const retener = (r) => {
      soltar();
      retenida = r;
      tRetener = setTimeout(() => { soltar(); pintar(); }, RETENER_MS);
    };
    const mostrar = () => {
      clearInterval(tOcultar);
      segundos = OCULTAR_S;
      tOcultar = setInterval(() => {
        segundos -= 1;
        if (segundos <= 0) { clearInterval(tOcultar); tOcultar = null; segundos = 0; pintar(); return; }
        const el = cuerpo?.querySelector('[data-clave-cuenta]');
        if (el) el.textContent = `Se oculta sola en ${segundos} s`;
      }, 1000);
    };
    const ocultar = () => { clearInterval(tOcultar); tOcultar = null; segundos = 0; };

    const filaVersion = (v, perm) => {
      const acciones = v.vigente ? '' : `
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;">
          <button type="button" class="btn btn-secondary btn-sm" data-clave-accion="copiar-version" data-version="${v.version}"><i data-lucide="copy"></i> Copiar</button>
          ${perm.administrar ? `<button type="button" class="btn btn-ghost btn-sm" data-clave-accion="revertir" data-version="${v.version}"><i data-lucide="undo-2"></i> Volver a esta clave</button>` : ''}
        </div>`;
      const origen = v.origen === 'revertida' && v.revertida_de
        ? `Se volvió a la versión ${v.revertida_de}` : (ORIGEN[v.origen] || '');
      return `
        <li style="padding:10px 0;border-top:1px solid var(--border-subtle,#EEF2F6);">
          <div style="display:flex;gap:8px;align-items:baseline;flex-wrap:wrap;">
            <strong>Versión ${v.version}</strong>
            ${v.vigente ? '<span class="badge" style="background:var(--accent-soft,#E6F4FB);color:var(--accent-press,#005781);border-radius:999px;padding:1px 8px;font-size:var(--fs-micro);font-weight:600;">Vigente</span>' : ''}
            <span style="font-size:var(--fs-caption);color:var(--fg-3,#4A5560);">${esc(origen)} · ${esc(fecha(v.at))}${v.por ? ' · ' + esc(v.por) : ''}</span>
          </div>
          ${v.motivo ? `<div style="font-size:var(--fs-dense);color:var(--fg-2,#2B3640);margin-top:2px;">Motivo: ${esc(v.motivo)}</div>` : ''}
          ${acciones}
        </li>`;
    };

    function pintar() {
      if (!cuerpo || cerrado) return;
      const e = st.estado;
      const perm = e?.puede || { ver: false, administrar: false };
      const nombre = `<div style="font-size:17px;font-weight:600;line-height:1.35;">${esc(clienteNombre || 'Cliente')}</div>`;
      let html = '';
      if (st.cargando) {
        html = `${nombre}<p style="margin:12px 0 0;color:var(--fg-3,#4A5560);">Consultando la bóveda…</p>`;
      } else if (st.error && !e) {
        html = `${nombre}
          <div role="alert" style="margin-top:12px;padding:10px 12px;border-radius:6px;background:#FBEAEA;border:1px solid #E9B7B7;color:#7A1F1F;font-size:var(--fs-body-s);">${esc(st.error)}</div>
          <button type="button" class="btn btn-secondary" data-clave-accion="reintentar" style="margin-top:12px;"><i data-lucide="refresh-cw"></i> Reintentar</button>`;
      } else if (e && !e.existe) {
        html = `${nombre}
          <div style="margin-top:12px;border:1px dashed var(--border-default,#C2CCD6);border-radius:6px;padding:14px;display:flex;flex-direction:column;gap:10px;">
            <p style="margin:0;font-size:var(--fs-body-s);"><strong>Este cliente todavía no tiene clave propia.</strong> ${e.en_servicio
              ? `Tiene ${e.en_servicio} ${e.en_servicio === 1 ? 'radio' : 'radios'} en servicio: todos, también los nuevos, usan la clave de siempre.`
              : 'Es un cliente nuevo: todos sus radios van a usar la misma clave.'}</p>
            ${!e.configurada ? '<p style="margin:0;font-size:var(--fs-body-s);color:#7A1F1F;">La bóveda todavía no está configurada: falta la llave maestra en el servidor.</p>'
              : e.puede_generar ? '<button type="button" class="btn btn-primary" data-clave-accion="generar"><i data-lucide="key"></i> Generar clave</button>'
              : e.en_servicio ? ''
              : '<p style="margin:0;font-size:var(--fs-body-s);color:var(--fg-3,#4A5560);">La genera quien atiende la plataforma al crear los IDs. Espera a que la solicitud esté procesada antes de programar.</p>'}
          </div>`;
      } else if (e) {
        const vigente = retenida && retenida.vigente ? retenida : null;
        const aLaVista = !!vigente && segundos > 0;
        const otra = retenida && !retenida.vigente ? retenida : null;
        const historial = (e.versiones || []).filter((v) => !v.vigente || perm.administrar);
        html = `${nombre}
          <p style="margin:2px 0 0;color:var(--fg-3,#4A5560);font-size:var(--fs-body-s);">Con esta clave entran a WalkieFleet los radios de este cliente. Cópiala y pégala: no hace falta teclearla.</p>
          ${st.error ? `<div role="alert" style="margin-top:12px;padding:10px 12px;border-radius:6px;background:#FBEAEA;border:1px solid #E9B7B7;color:#7A1F1F;font-size:var(--fs-body-s);">${esc(st.error)}</div>` : ''}
          ${st.aviso ? `<div role="status" style="margin-top:12px;padding:10px 12px;border-radius:6px;background:#FDF6E3;border:1px solid #E9CD8B;color:#5C4306;font-size:var(--fs-body-s);">${esc(st.aviso)}</div>` : ''}
          <div style="margin-top:14px;background:var(--surface-sunken,#EEF2F6);border:1px solid var(--border-subtle,#DDE4EB);border-radius:6px;padding:14px;">
            <div data-clave-texto aria-live="polite" style="font-family:var(--font-mono,monospace);font-weight:600;font-size:20px;letter-spacing:.04em;word-break:break-all;user-select:all;">••••••••••••••••</div>
            ${aLaVista ? `<div data-clave-cuenta style="margin-top:8px;font-size:var(--fs-caption);color:var(--fg-3,#4A5560);">Se oculta sola en ${segundos} s</div>` : ''}
          </div>
          <div style="display:flex;gap:8px;margin-top:10px;">
            <button type="button" class="btn btn-primary" data-clave-accion="copiar" style="flex:1;" ${st.ocupado || !e.configurada ? 'disabled' : ''}><i data-lucide="copy"></i> ${vigente ? 'Copiar de nuevo' : 'Copiar clave'}</button>
            <button type="button" class="btn btn-secondary" data-clave-accion="${aLaVista ? 'ocultar' : 'ver'}" ${st.ocupado || !e.configurada ? 'disabled' : ''}><i data-lucide="${aLaVista ? 'eye-off' : 'eye'}"></i> ${aLaVista ? 'Ocultar' : 'Ver'}</button>
          </div>
          ${st.copia ? (st.copia.ok
            ? `<div role="status" style="display:flex;align-items:center;gap:6px;margin-top:8px;font-size:var(--fs-body-s);font-weight:600;color:#1B6B3A;"><i data-lucide="check" style="width:16px;height:16px;"></i> ${esc(st.copia.texto)}</div>`
            : `<div role="alert" style="margin-top:8px;padding:8px 10px;border-radius:6px;background:#FDF6E3;border:1px solid #E9CD8B;color:#5C4306;font-size:var(--fs-body-s);">${esc(st.copia.texto)}</div>`) : ''}
          ${!e.configurada ? '<p style="margin:8px 0 0;font-size:var(--fs-body-s);color:#7A1F1F;">La bóveda no está configurada: falta la llave maestra en el servidor.</p>' : ''}
          <dl style="margin:14px 0 0;display:grid;grid-template-columns:auto 1fr;gap:4px 14px;font-size:var(--fs-body-s);">
            <dt style="color:var(--fg-3,#4A5560);">Versión</dt><dd style="margin:0;font-weight:600;">${e.version}</dd>
            <dt style="color:var(--fg-3,#4A5560);">${e.version > 1 ? 'Último cambio' : 'Creada'}</dt><dd style="margin:0;font-weight:600;">${esc(fecha(e.actualizada_at))}${e.actualizada_por ? ' · ' + esc(e.actualizada_por) : ''}</dd>
          </dl>
          <p style="margin:10px 0 0;font-size:var(--fs-caption);color:var(--fg-3,#4A5560);">Cada consulta queda registrada con tu nombre${ordenId ? ' y esta orden' : ''}. Máximo ${e.limite_por_hora || 30} por hora.${vigente ? ' Durante 5 minutos puedes volver a copiarla sin otra consulta.' : ''}</p>
          ${otra ? `<div role="status" style="margin-top:12px;padding:10px 12px;border-radius:6px;background:var(--surface-sunken,#EEF2F6);font-size:var(--fs-body-s);">Tienes copiada la clave de la <strong>versión ${otra.version}</strong>, no la vigente.</div>` : ''}
          ${perm.administrar ? `<div style="margin-top:14px;padding-top:14px;border-top:1px solid var(--border-subtle,#EEF2F6);">
            <button type="button" class="btn btn-secondary" data-clave-accion="rotar" style="width:100%;" ${st.ocupado || !e.configurada ? 'disabled' : ''}><i data-lucide="refresh-cw"></i> Rotar clave</button>
          </div>` : ''}
          ${historial.length ? `<div style="margin-top:16px;">
            <div style="display:flex;align-items:center;gap:6px;font-size:var(--fs-caption);font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--fg-3,#4A5560);"><i data-lucide="history" style="width:14px;height:14px;"></i> ${perm.administrar ? 'Historial de claves' : 'Clave anterior'}</div>
            <p style="margin:4px 0 0;font-size:var(--fs-caption);color:var(--fg-3,#4A5560);">${perm.administrar ? 'Ninguna se borra. Los radios sin reprogramar siguen con la anterior.' : 'La que todavía tienen los radios sin reprogramar.'}</p>
            <ul style="list-style:none;margin:6px 0 0;padding:0;">${historial.map((v) => filaVersion(v, perm)).join('')}</ul>
          </div>` : ''}`;
      }
      cuerpo.innerHTML = html;
      // La clave nunca pasa por innerHTML.
      const txt = cuerpo.querySelector('[data-clave-texto]');
      if (txt && retenida && retenida.vigente && segundos > 0) txt.textContent = retenida.clave;
      if (window.Icons?.pintar) Icons.pintar(cuerpo); else if (window.lucide?.createIcons) lucide.createIcons({ nodes: [cuerpo] });
    }

    async function cargar() {
      st.cargando = true; st.error = ''; pintar();
      try {
        st.estado = await llamar({ accion: 'estado', ...base });
      } catch (e) {
        st.estado = null; st.error = mensajeDe(e);
      }
      st.cargando = false; pintar();
    }

    // Trae la clave (una consulta, con su rastro) y la deja retenida.
    async function traer(version) {
      st.ocupado = true; st.error = ''; pintar();
      try {
        const r = await llamar({ accion: 'ver', ...base, ...(version ? { version } : {}) });
        retener({ clave: r.clave, version: r.version, vigente: r.vigente });
        return retenida;
      } catch (e) {
        st.error = mensajeDe(e);
        return null;
      } finally {
        st.ocupado = false;
      }
    }

    async function alPortapapeles(r, etiqueta) {
      clearTimeout(tCopia);
      if (await copiar(r.clave)) {
        st.copia = { ok: true, texto: `${etiqueta} copiada. Pégala donde la necesitas.` };
        tCopia = setTimeout(() => { st.copia = null; pintar(); }, 4000);
        if (window.Uso) Uso.accion('clave-poc.copiar');
        return;
      }
      // El navegador no dejó copiar sola (pasa si la pestaña perdió el foco
      // mientras llegaba la respuesta): se muestra y el segundo toque sí copia.
      if (r.vigente) mostrar();
      st.copia = { ok: false, texto: 'El navegador no dejó copiarla sola. Vuelve a tocar el botón de copiar.' };
    }

    const pedirMotivo = (title, message, placeholder) => Modal.prompt({ title, message, placeholder, multiline: true, confirmLabel: 'Continuar' })
      .then((m) => (m == null ? null : String(m).trim()));

    async function cambiar(accion, extra, hecho) {
      st.ocupado = true; st.error = ''; st.aviso = ''; st.copia = null; pintar();
      try {
        await llamar({ accion, ...base, ...extra });
        soltar();
        st.aviso = hecho;
        st.estado = await llamar({ accion: 'estado', ...base });
        if (window.Uso) Uso.accion(`clave-poc.${accion}`);
      } catch (e) {
        st.error = mensajeDe(e);
      }
      st.ocupado = false; pintar();
    }

    const ACCIONES = {
      reintentar: cargar,
      async copiar() {
        const r = (retenida && retenida.vigente) ? retenida : await traer();
        if (r) await alPortapapeles(r, 'Clave');
        pintar();
      },
      async ver() {
        const r = (retenida && retenida.vigente) ? retenida : await traer();
        if (r) mostrar();
        pintar();
      },
      ocultar() { ocultar(); pintar(); },
      async 'copiar-version'(el) {
        const n = Number(el.dataset.version);
        const r = (retenida && retenida.version === n) ? retenida : await traer(n);
        if (r) await alPortapapeles(r, `Clave de la versión ${n}`);
        pintar();
      },
      async generar() {
        // Una sola clave por cliente: con radios en servicio, generarla obliga
        // a cambiarlos todos (Alberto, 2026-12-22).
        const n = st.estado?.en_servicio || 0;
        if (n && !await Modal.confirm({ message: `Este cliente ya tiene <b>${n}</b> ${n === 1 ? 'radio' : 'radios'} en servicio con la clave de siempre. Si generas una propia, hay que cambiarla en WalkieFleet y reprogramar <b>todos</b> sus radios. ¿Generarla?` })) return;
        await cambiar('generar', {}, 'Clave generada. Falta crearla en el servidor WalkieFleet y ponerla en los radios.');
      },
      async rotar() {
        const motivo = await pedirMotivo('Rotar la clave',
          'Se genera una clave nueva y la actual queda guardada en el historial. La nueva no llega sola a ningún lado: hay que cambiarla en el servidor WalkieFleet y reprogramar los radios. Escribe el motivo; queda en la auditoría.',
          'Ej.: un técnico que la conocía ya no trabaja con nosotros');
        if (motivo == null) return;
        if (motivo.length < 3) { st.error = 'Para rotar hace falta el motivo.'; pintar(); return; }
        await cambiar('rotar', { motivo }, 'Clave rotada. Los radios siguen con la anterior hasta que se cambie en el servidor y se reprogramen.');
      },
      async revertir(el) {
        const n = Number(el.dataset.version);
        const motivo = await pedirMotivo(`Volver a la clave de la versión ${n}`,
          `La clave de la versión ${n} vuelve a ser la vigente, como una versión nueva; la actual queda en el historial. Escribe el motivo; queda en la auditoría.`,
          'Ej.: el servidor nunca se cambió, los radios siguen con esa');
        if (motivo == null) return;
        if (motivo.length < 3) { st.error = 'Para volver a una clave anterior hace falta el motivo.'; pintar(); return; }
        await cambiar('revertir', { version: n, motivo }, `La clave de la versión ${n} vuelve a ser la vigente.`);
      },
    };

    return Modal.sheet({
      title: 'Clave PoC', icon: 'key', size: 'sm',
      html: '<div data-clave-cuerpo></div>',
      onMount(root) {
        // Cajón lateral, como "Editar equipo": se consulta contra la lista de atrás.
        root.classList.add('is-drawer');
        cuerpo = root.querySelector('[data-clave-cuerpo]');
        cuerpo.addEventListener('click', (ev) => {
          const el = ev.target.closest('[data-clave-accion]');
          if (!el || el.disabled || st.ocupado) return;
          const fn = ACCIONES[el.dataset.claveAccion];
          if (fn) Promise.resolve(fn(el)).catch((e) => { console.error('[ClavePoc]', e?.code || e?.message); st.ocupado = false; st.error = mensajeDe(e); pintar(); });
        });
        cargar();
      },
    }).finally(() => { cerrado = true; soltar(); clearTimeout(tCopia); cuerpo = null; });
  }

  window.ClavePoc = { puede, puedeAhora: () => _puedeAhora, abrir };

  // Las pantallas pintan su llave SIEMPRE, con la clase `solo-clave-poc`
  // (oculta en ceco-ui.css); aquí se destapa para quien puede ver claves. Así
  // ninguna lista espera este permiso para pintar ni tiene que repintarse.
  try {
    firebase.auth().onAuthStateChanged((user) => {
      _puede = null; _puedeAhora = null;
      document.documentElement.classList.remove('puede-clave-poc');
      if (user) puede().then((p) => document.documentElement.classList.toggle('puede-clave-poc', !!p.ver));
    });
  } catch (e) { console.warn('[ClavePoc] sin auth:', e?.message || e); }
})();

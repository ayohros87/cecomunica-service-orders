/* =============================================================
   IntentoEnvio — que un envío frenado no se pierda (2026-10-05).

   Caso COMPAÑÍA GOLY: Elvia "hizo" una gestión que nunca existió. El
   wizard la frenó con un aviso que duró 4 segundos arriba de la pantalla
   y no quedó rastro: ni ella ni administración pudieron saber qué pasó.

   vigilar(info, fn) corre `fn` (el submit de un wizard) mirando los
   avisos que muestra. Si terminó con un aviso 'warn'/'bad' (o con una
   excepción) y SIN un 'ok':
     1. el motivo queda FIJO en el modal, encima de los botones, hasta el
        siguiente intento o hasta cerrar el modal;
     2. se registra en intentos_fallidos/{auto} — quién, qué trámite, qué
        cliente, qué mensaje — y administración lo ve en admin/uso.html.
   El registro es best-effort: si falla, el vendedor igual ve el aviso.

   info: { accion, etiqueta, btn?, contexto?: () => ({ cliente_id, cliente_nombre, ... }) }
   withBusy lo usa solo cuando recibe opts.intento.

   frenar(mensajes, { para }) — VARIOS motivos a la vez (2026-12-11, revisión
   de uso). Los wizards validaban en fila y frenaban en lo primero que
   faltaba: cada clic en "Guardar" descubría un motivo más (un contrato del
   18 de noviembre: 24 envíos frenados en 53 minutos; los 58 del registro
   traen un solo mensaje cada uno). El wizard junta todo lo que falta y lo
   pasa aquí: la lista entera queda en el aviso fijo y en el registro (hasta
   5), y en pantalla sale UN aviso, no uno por motivo.
   ============================================================= */
(function () {
  const COL = 'intentos_fallidos';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const hoyPanama = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Panama' });

  // Dónde se ancla el aviso: el pie del modal donde vive el botón; sin botón
  // (onclick sin `this`), el último modal abierto.
  //
  // Modal SIN pie (Zuleika 2026-12-03, reemplazo de TROPICAL RESORTS): los
  // wizards de reemplazo, demo y cambio de serial traen sus botones dentro
  // del cuerpo (Centro._abrirModal), así que no hay `.modal-footer`. Aquí se
  // devolvía null y el aviso fijo no salía: le dio diez veces a "Enviar
  // solicitud" sin elegir el motivo y solo vio "no hace nada". Ahí el ancla es
  // la fila de botones: el aviso queda justo encima, igual que con pie.
  function _pie(btn) {
    const desdeBtn = btn && btn.closest ? btn.closest('.modal-footer') : null;
    if (desdeBtn) return desdeBtn;
    if (btn && btn.closest && btn.parentNode && btn.closest('.modal-body')) return btn.parentNode;
    const pies = document.querySelectorAll('.modal-footer');
    return pies.length ? pies[pies.length - 1] : null;
  }

  function limpiarAviso(btn) {
    const pie = _pie(btn);
    const prev = pie && pie.previousElementSibling;
    if (prev && prev.classList.contains('intento-aviso')) prev.remove();
  }

  function mostrarAviso(btn, mensajes, esError) {
    const pie = _pie(btn);
    if (!pie) return;               // sin modal: el toast es lo que hay
    limpiarAviso(btn);
    const caja = document.createElement('div');
    caja.className = 'intento-aviso';
    caja.setAttribute('role', 'alert');
    const tono = esError
      ? 'background:#FEF2F2; border-color:#FCA5A5; color:#991B1B;'
      : 'background:#FFFBEB; border-color:#FCD34D; color:#92400E;';
    // Entre cuerpo y pie va con el margen lateral del modal; dentro del cuerpo
    // (modal sin pie) el padding ya lo pone el cuerpo.
    const margen = pie.classList && pie.classList.contains('modal-footer') ? '0 20px 12px' : '12px 0 0';
    caja.style.cssText = `margin:${margen}; padding:10px 14px; border:1px solid; border-radius:6px; font-size:var(--fs-body-s); line-height:1.45; ${tono}`;
    const titulo = esError
      ? 'No se guardó — hubo un error. Ya quedó registrado para administración.'
      : 'No se envió todavía. Corrige esto y vuelve a darle al botón:';
    caja.innerHTML = `<b>${esc(titulo)}</b>`
      + (mensajes.length === 1
        ? `<div style="margin-top:4px;">${esc(mensajes[0])}</div>`
        : `<ul style="margin:4px 0 0; padding-left:18px;">${mensajes.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>`);
    pie.parentNode.insertBefore(caja, pie);
    try { caja.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (_) { /* jsdom */ }
  }

  async function registrar(info, mensajes, errorTxt, ctx) {
    try {
      if (!window.firebase?.firestore) return;
      const user = firebase.auth().currentUser;
      if (!user) return;
      const doc = {
        uid: user.uid,
        email: user.email || null,
        accion: String(info.accion || 'desconocida').slice(0, 80),
        etiqueta: String(info.etiqueta || info.accion || '').slice(0, 120),
        resultado: errorTxt ? 'error' : 'frenado',
        mensajes: mensajes.slice(0, 5).map((m) => String(m).slice(0, 500)),
        error: errorTxt ? String(errorTxt).slice(0, 1000) : null,
        pagina: String(location.pathname || '').slice(0, 200),
        cliente_id: ctx.cliente_id ? String(ctx.cliente_id).slice(0, 100) : null,
        cliente_nombre: ctx.cliente_nombre ? String(ctx.cliente_nombre).slice(0, 200) : null,
        fecha: hoyPanama(),
        at: firebase.firestore.FieldValue.serverTimestamp(),
      };
      await firebase.firestore().collection(COL).add(doc);
    } catch (e) {
      console.warn('[intento] no se pudo registrar', e);
    }
  }

  // La vigilancia en curso: frenar() le suma mensajes sin pasar por un toast
  // cada uno. Se guarda la anterior por si un vigilar corre dentro de otro.
  let _activa = null;

  function frenar(mensajes, opts) {
    const lista = (Array.isArray(mensajes) ? mensajes : [mensajes])
      .map((m) => String(m == null ? '' : m).trim()).filter(Boolean);
    if (!lista.length) return;
    const T = window.Toast;
    if (!_activa) {              // sin vigilancia (wizard sin aviso fijo): como siempre
      if (T) lista.forEach((m) => T.show(m, 'warn'));
      return;
    }
    lista.forEach((m) => _activa.capt.push({ msg: m, type: 'warn' }));
    if (!T || !_activa.showOrig) return;
    const para = (opts && opts.para) || 'enviar';
    _activa.showOrig.call(T, lista.length === 1
      ? lista[0]
      : `Faltan ${lista.length} cosas para ${para}: están en la lista de abajo, encima del botón`, 'warn');
  }

  async function vigilar(info, fn) {
    const btn = info.btn || null;
    const capt = [];
    let errorConsola = null;
    let errorLanzado = null;
    const T = window.Toast;
    const showOrig = T ? T.show : null;
    const persistOrig = T ? T.persist : null;
    const consoleOrig = console.error;
    if (T) {
      T.show = function (msg, type = 'ok', ms) {
        capt.push({ msg: String(msg == null ? '' : msg), type });
        return showOrig.call(this, msg, type, ms);
      };
      // El aviso con botón (_toastAccion: "Contrato creado · Ver documento")
      // va por persist: también cuenta como éxito.
      if (persistOrig) {
        T.persist = function (msg, type = 'ok') {
          capt.push({ msg: String(msg == null ? '' : msg), type });
          return persistOrig.call(this, msg, type);
        };
      }
    }
    // Los wizards atrapan su excepción y muestran un genérico ("No se pudo
    // crear el ajuste"): el detalle real solo pasa por console.error.
    console.error = function (...args) {
      if (!errorConsola) {
        const e = args.find((a) => a instanceof Error) || args[0];
        errorConsola = e instanceof Error ? (e.code ? `${e.code}: ${e.message}` : e.message) : String(e);
      }
      return consoleOrig.apply(this, args);
    };
    limpiarAviso(btn);
    const previa = _activa;
    _activa = { capt, showOrig };
    try {
      return await fn();
    } catch (e) {
      errorLanzado = e;
      throw e;
    } finally {
      _activa = previa;
      if (T) { T.show = showOrig; if (persistOrig) T.persist = persistOrig; }
      console.error = consoleOrig;
      const exito = capt.some((c) => c.type === 'ok');
      const malos = capt.filter((c) => c.type === 'warn' || c.type === 'bad').map((c) => c.msg);
      const errTxt = errorLanzado
        ? (errorLanzado.code ? `${errorLanzado.code}: ${errorLanzado.message}` : (errorLanzado.message || String(errorLanzado)))
        : (capt.some((c) => c.type === 'bad') ? errorConsola : null);
      if (errorLanzado && !malos.length) malos.push(errorLanzado.message || 'No se pudo completar la acción');
      if (malos.length && !exito) {
        const esError = !!errTxt || capt.some((c) => c.type === 'bad');
        mostrarAviso(btn, malos, esError);
        let ctx = {};
        try { ctx = (typeof info.contexto === 'function' ? info.contexto() : info.contexto) || {}; } catch (_) { /* contexto roto no bloquea */ }
        registrar(info, malos, errTxt, ctx);
      }
    }
  }

  window.IntentoEnvio = { vigilar, frenar, limpiarAviso, COL };
})();

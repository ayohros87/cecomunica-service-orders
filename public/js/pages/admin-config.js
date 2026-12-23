/**
 * admin-config.js — editor for empresa/config (admin-tunable parameters).
 *
 * Loads current values via EmpresaService.getConfig() (defaults applied),
 * presents an editable form grouped by section, validates client-side, saves
 * via setConfig().
 *
 * The defaults live in EmpresaService.CONFIG_DEFAULTS — single source of
 * truth shared with consumers (see empresaService.js comment).
 */
(function () {
  'use strict';

  // Secciones temáticas (orden = orden de render + del nav). Cada campo declara
  // su `section`; un campo con section desconocida cae en la última.
  const SECTIONS = [
    { key: 'facturacion', label: 'Facturación y cotizaciones', icon: 'calculator' },
    { key: 'correos',     label: 'Correos y notificaciones',   icon: 'mail',
      // Panorama para el admin: qué correos son fijos (se mandan solos) y dónde
      // se configuran los que no viven en esta sección. HTML literal propio.
      intro: `
        <p style="margin:0 0 8px;"><b>Cada campo dice qué correo afecta y quién lo recibe.</b>
        Estos correos se envían <b>solos, sin configuración</b> (destinatarios automáticos):</p>
        <ul style="margin:0 0 8px 18px; padding:0; line-height:1.7;">
          <li><b>Contrato creado</b> → ventas@cecomunica.com + quien lo creó</li>
          <li><b>Enmiendas de baja</b> (creada/aprobada/rechazada/cerrada) → aprobadores y solicitante</li>
          <li><b>Cambio de serial</b> → inventario + vendedor + quien lo solicitó</li>
          <li><b>Anulación de contrato</b> → quien anuló + quien elaboró el contrato</li>
          <li><b>Equipos por devolver</b> (al registrar transición y recordatorio semanal de los lunes) → vendedor del cliente + recepción + ventas@cecomunica.com</li>
        </ul>
        <p style="margin:0;">Otros correos se configuran en su propia sección:
        <b>solicitud de seriales</b> en “Seriales”, <b>aprobadores de cotización</b> en “Facturación y cotizaciones”.</p>` },
    { key: 'inventario',  label: 'Inventario y piezas',        icon: 'package' },
    { key: 'seriales',    label: 'Seriales',                   icon: 'hash' },
    { key: 'operacion',   label: 'Operación',                  icon: 'activity' },
    { key: 'pii',         label: 'Privacidad (fotos de cédula)', icon: 'shield' },
  ];

  const FIELDS = [
    // ITBMS en porcentaje en la UI (7 = 7%) y fracción al guardar (0.07):
    // auditoría UX 2026-09-28, antes se escribía 0.07 a mano.
    { key: 'itbms_rate',                section: 'facturacion', label: 'Tasa ITBMS (%)',
      type: 'rate', min: 0,     max: 0.25,  step: 0.1,
      hint: 'Porcentaje entre 0 y 25 (escribe 7 para 7%). Cambia de inmediato los cálculos de cotizaciones, contratos y órdenes nuevas.' },
    { key: 'cotizacion_validez_dias',   section: 'facturacion', label: 'Validez por defecto de cotización (días)',
      type: 'int',  min: 1,     max: 365,
      hint: 'Aplicado a cotizaciones nuevas. No afecta las ya creadas.' },
    { key: 'cotizacion_descuento_max_pct', section: 'facturacion', label: 'Descuento máximo sin aprobación (%)',
      type: 'int',  min: 0,     max: 100,
      hint: 'Un vendedor envía la cotización al cliente él mismo mientras el descuento no pase de este porcentaje; por encima, requiere aprobación. Cuenta el MAYOR de los dos: el descuento global y el descuento de cualquier renglón — 25% en un solo renglón ya pide aprobación aunque el global sea 0%. Aplica a cotizaciones nuevas y a las que se editen; no reevalúa las ya enviadas.' },
    { key: 'cotizacion_total_max', section: 'facturacion', label: 'Total máximo sin aprobación (USD)',
      type: 'int',  min: 0,     max: 1000000,
      hint: 'Total (con ITBMS) hasta el cual un vendedor envía la cotización sin aprobación. Por encima, requiere aprobación aunque no lleve ningún descuento. Se evalúa junto con el descuento máximo: basta que uno de los dos se exceda.' },
    { key: 'cotizacion_aprobacion_to', section: 'facturacion', label: 'Aprobadores de cotización (notificación)',
      type: 'user-picker', emptyHint: 'se notificará a ventas@cecomunica.com',
      hint: 'Usuarios que reciben la solicitud de aprobación cuando se prepara una cotización. Filtra por rol y selecciona uno o varios. Vacío = se notifica a ventas@cecomunica.com.' },
    { key: 'cotizaciones_supervisores', section: 'facturacion', label: 'Supervisión de cotizaciones (ver todas)',
      type: 'user-picker', emptyHint: 'solo admin, gerente y jefe de taller ven todas',
      hint: 'Usuarios habilitados a VER todas las cotizaciones (listado y detalle) sin importar su rol — p.ej. coordinación de ventas. Es acceso de solo lectura: no otorga edición, aprobación ni envío.' },

    { key: 'mail_bcc_cotizacion', section: 'correos', label: 'Cotización enviada al cliente → copia oculta (BCC)',
      type: 'user-picker', emptyHint: 'sin copia oculta',
      hint: 'Cada cotización que se envía al cliente lleva copia oculta a estos correos (el cliente no los ve). Selecciona usuarios o agrega un buzón externo (ej. un grupo). Útil para que coordinación de ventas reciba cada propuesta al momento.' },
    { key: 'mail_orden_creada_to', section: 'correos', label: 'Nueva orden creada → aviso',
      type: 'user-picker', emptyHint: 'se notifica a tecnico@cecomunica.com',
      hint: 'Quién recibe el aviso cuando se crea una orden de servicio (antes iba fijo a tecnico@cecomunica.com). El primero va como destinatario y el resto en copia. Vacío = tecnico@cecomunica.com.' },
    { key: 'mail_cc_orden_completada', section: 'correos', label: 'Orden de servicio completada → copias (CC)',
      type: 'user-picker', emptyHint: 'sin copias adicionales',
      hint: 'Se añaden en copia al correo que avisa que una orden quedó COMPLETADA (en oficina). Selecciona usuarios o agrega un buzón externo.' },
    { key: 'email_retiro_escalacion', section: 'correos', label: 'Listas sin retirar (semanal) → además del taller y el vendedor',
      type: 'user-picker', emptyHint: 'solo el jefe de taller y el vendedor de cada cuenta',
      hint: 'Cada lunes sale un correo con las órdenes listas que el cliente no ha retirado en los días configurados en Operación. Va al jefe de taller con copia al vendedor de cada cuenta; aquí puedes sumar a quien más deba verlo (apoyo a ventas, bodega).' },
    { key: 'mail_cc_contrato_aprobado', section: 'correos', label: 'Contrato aprobado (PDF interno) → copias (CC)',
      type: 'user-picker', emptyHint: 'sin copias adicionales',
      hint: 'Se añaden en copia al correo interno "Contrato APROBADO" (el del PDF que va a activaciones con copia al vendedor). No aplica al reenvío manual del PDF al cliente. Selecciona usuarios o agrega un buzón externo.' },
    { key: 'email_recepcion_entregas', section: 'correos', label: 'Nota de ENTREGA al cliente → copia a recepción',
      type: 'email',
      hint: 'Correo ÚNICO (por eso no es selector) que recibe copia de cada nota de entrega de una orden — recepción lleva el control de lo que sale. No confundir con "equipos devueltos" (campo siguiente). Vacío = no se copia.' },
    { key: 'email_recepcion', section: 'correos', label: 'Equipos DEVUELTOS por el cliente → recepción',
      type: 'user-picker', emptyHint: 'se notifica a todos los usuarios con rol Recepción',
      hint: 'Quién de recepción recibe: (1) la orden de ENTRADA que se crea sola cuando un cliente devuelve equipos (baja o anulación), y (2) los avisos de equipos pendientes de devolución (transiciones de renovación/reemplazo + recordatorio semanal). El vendedor del cliente siempre va incluido. Vacío = todos los usuarios con rol Recepción.' },
    { key: 'email_taller', section: 'correos', label: 'Avisos al taller (jefe de taller) → CC',
      type: 'user-picker', emptyHint: 'si está vacío, se notifica a los usuarios con rol Jefe de taller',
      hint: 'Usuarios que reciben copia de: orden COMPLETADA, cada nota de entrega, las órdenes de ENTRADA (equipos devueltos que hay que inspeccionar), las órdenes estancadas y la cola de control de calidad. Típicamente el jefe de taller — filtra por ese rol para encontrarlo rápido. Vacío = se notifica a todos los usuarios con rol Jefe de taller.' },
    { key: 'email_bodega', section: 'correos', label: 'Piezas usadas en una orden → bodega',
      type: 'user-picker', emptyHint: 'si está vacío, se notifica a los usuarios con rol Inventario',
      hint: 'Quién recibe el resumen de piezas usadas (baterías, antenas, clips…) apenas sale la cotización de una orden de taller, para reponer o ajustar inventario sin esperar a que el técnico regrese. Incluye las piezas de garantía, que no se le cobran al cliente pero salieron de bodega igual. Vacío = se notifica a todos los usuarios con rol Inventario.' },
    { key: 'email_descartes', section: 'correos', label: 'Equipo descartado → quien hace el ajuste',
      type: 'user-picker', emptyHint: 'si está vacío, se notifica a los mismos de bodega',
      hint: 'Quién recibe un correo cada vez que el taller marca un equipo como descartado (en el control de calidad, en la revisión de una entrada o a mano en Almacén · Descartados), con el serial, el modelo, el cliente, la orden, el motivo y si se queda en Cecomunica o se devuelve sin reparar. Sirve para hacer el ajuste de inventario sin esperar a que alguien avise.' },
    { key: 'email_cobranza', section: 'correos', label: 'Equipos NO devueltos (por cobrar) → cobranza',
      type: 'user-picker', emptyHint: 'si está vacío, se notifica a recepción',
      hint: 'Quién recibe el resumen diario de los equipos que un cliente no devolvió y hay que facturarle, con el monto y cuántos días llevan. Ahí mismo se avisa cuáles pasaron a cobranza (a los 10 días) y cuáles no se pueden facturar todavía porque les falta ponerles precio. Vacío = se notifica a recepción, que es quien cierra las devoluciones.' },

    { key: 'email_expediente', section: 'correos', label: 'Documentos que sube el cliente (expediente) → quién los revisa',
      type: 'user-picker', emptyHint: 'si está vacío, se usa el buzón de cobranza de arriba',
      hint: 'Quién recibe el aviso cuando un cliente sube documentos a su expediente desde el enlace (Aviso de Operación o Registro Público, cédula del representante, recibo de servicio) para abrirlos y marcarlos como revisados. Vacío = el mismo buzón de cobranza.' },

    { key: 'stock_minimo_default',      section: 'inventario', label: 'Stock mínimo por defecto (piezas nuevas)',
      type: 'int',  min: 0,     max: 1000,
      hint: 'Placeholder usado al crear una pieza nueva. No modifica las existentes.' },
    { key: 'piezas_categorias', section: 'inventario', label: 'Categorías de piezas',
      type: 'lines',
      hint: 'Una por línea. Alimentan el selector de categoría en Piezas y Tarifas y los grupos del catálogo al cotizar una orden. Quitar una categoría no toca las piezas que ya la tienen (se conservan como valor legacy).' },

    { key: 'email_solicitud_seriales', section: 'seriales', label: 'Solicitud de seriales (notificación)',
      type: 'user-picker', emptyHint: 'se usa inventario@cecomunica.com',
      hint: 'Usuarios que reciben el correo "Solicitud de seriales" cuando se aprueba un contrato con equipos. Selecciona uno o varios. Vacío = se usa inventario@cecomunica.com.' },
    { key: 'seriales_recordatorio_dias', section: 'seriales', label: 'Recordatorio de seriales (días)',
      type: 'int', min: 1, max: 30,
      hint: 'Cada cuántos días se le recuerda a inventario un contrato con seriales pendientes (hasta 4 veces). El badge "Seriales pendientes" en la lista queda como recordatorio permanente.' },
    { key: 'seriales_editores_extra', section: 'seriales', label: 'Editar seriales tras "asignados" (además de admin)',
      type: 'user-picker', emptyHint: 'solo administradores',
      hint: 'Cuando los seriales de un contrato quedan "asignados", la pantalla se bloquea en solo-lectura para evitar cambios accidentales. Los administradores siempre pueden reabrir y editar; aquí puedes habilitar usuarios específicos (aunque no sean admin) para reabrir y editar seriales ya asignados. Vacío = solo administradores.' },

    { key: 'qc_revisores_extra', section: 'operacion', label: 'Firmar control de calidad (además de admin y jefe de taller)',
      type: 'user-picker', emptyHint: 'solo administradores y el jefe de taller',
      hint: 'Ninguna orden de taller se entrega hasta que el control de calidad quede aprobado, y hoy lo firma casi siempre la misma persona. Aquí puedes habilitar suplentes: usuarios que podrán firmar el QC aunque no sean administradores ni jefe de taller. Sin nadie configurado, si esa persona falta la cola de entregas se detiene. Vacío = solo administradores y jefe de taller.' },

    { key: 'poc_claves_lectores', section: 'operacion', label: 'Ver claves PoC (además de administradores)',
      type: 'user-picker', emptyHint: 'solo administradores',
      hint: 'Usuarios que pueden COPIAR la clave PoC de un cliente (la contraseña con la que sus radios entran a WalkieFleet) aunque no sean administradores: quien crea los usuarios en el servidor y los técnicos que programan los radios. La abren con la llave en Base PoC o desde el menú de la orden. No pueden rotarla, y generarla solo quien además atiende la plataforma, para clientes nuevos. Ven solo la vigente y la inmediata anterior, y cada consulta queda en Auditoría (máximo 30 por hora). Vacío = solo administradores.' },

    { key: 'plataforma_responsables', section: 'operacion', label: 'Atiende la plataforma PoC (crea los IDs y los grupos)',
      type: 'user-picker', emptyHint: 'administración',
      hint: 'Quien crea los IDs y los grupos en el servidor PoC. Recibe las solicitudes que Recepción hace desde la Base PoC (botón "Pedir a plataforma") y las marca como procesadas en Base PoC · Plataforma; el taller confirma después, con el radio en mano, que coincide. Vacío = las solicitudes le llegan a administración.' },
    { key: 'plataforma_consolas', section: 'operacion', label: 'Crea las consolas de despacho PoC',
      type: 'user-picker', emptyHint: 'administración',
      hint: 'Quien crea las consolas en el servidor PoC. Recibe las solicitudes de consola que hace Recepción (al dar de alta una consola, o con "Pedir a plataforma" en la Base PoC) y, al marcarlas procesadas, deja el usuario y la clave: quedan cifrados en la bóveda y no viajan por correo. Los ven quien pidió la consola, quien la creó, los lectores de claves PoC y administración; cada consulta queda en Auditoría. Recepción entra a la consola y confirma que ve los grupos. También recibe las solicitudes de desconectar o reconectar una consola (esas no van a quien atiende la plataforma). Vacío = las solicitudes de consola le llegan a administración.' },
    { key: 'plataforma_sims', section: 'operacion', label: 'Prepara los SIM Cards de una programación',
      type: 'user-picker', emptyHint: 'quien tenga el rol de inventario',
      hint: 'Cuando Recepción pide crear IDs de radios que ya traen SIM en la Base PoC, esta persona recibe copia del aviso, con la tabla que dice qué SIM Card lleva cada radio; antes era un correo aparte. También lo consulta en Plataforma PoC. No aplica a cambios de SIM de un radio que ya tiene el cliente: eso sigue por correo. Vacío = le llega a quien tenga el rol de inventario.' },
    { key: 'plataforma_avisos_copia', section: 'operacion', label: 'Solicitudes a plataforma PoC → copia de todos los avisos',
      type: 'user-picker', emptyHint: 'sin copia',
      hint: 'Reciben copia de cada aviso de las solicitudes a plataforma: lo que pide Recepción, lo que responde plataforma (procesada, hecha, no procede), lo que devuelve el taller y las cancelaciones. Sirve para seguir las gestiones y tener el historial por correo cuando quien pidió no está, sin que nadie reenvíe nada. Vacío = sin copia.' },
    { key: 'plataforma_copia', section: 'operacion', label: 'Recordatorio diario de plataforma PoC → copia',
      type: 'user-picker', emptyHint: 'sin copia',
      hint: 'De lunes a viernes a las 8:00 a. m., quien atiende la plataforma recibe un correo con las solicitudes que esperan desde el día anterior (por crear, desconectar o reconectar, y las que el taller devolvió); quien crea las consolas recibe el suyo aparte, con todo lo de consolas. Aquí va quien recibe copia de esos recordatorios. Vacío = sin copia.' },

    { key: 'comisiones_pagos_extra', section: 'operacion', label: 'Registrar pagos de clientes en Comisiones (además de admin y contabilidad)',
      type: 'user-picker', emptyHint: 'solo administradores y contabilidad',
      hint: 'Usuarios que pueden confirmar (o deshacer) el primer pago de un cliente en Finanzas · Comisiones — normalmente Cobros, que es quien ve el estado de cuenta. NO pueden cerrar períodos ni liberar comisiones, y no ven el CSV ni los totales por vendedor. Entran desde su bandeja de Facturación pendiente, botón "Pagos de clientes". Vacío = solo administradores y contabilidad.' },

    { key: 'orden_stale_dias',         section: 'operacion', label: 'Días para marcar orden como "sin movimiento"',
      type: 'int',  min: 3,     max: 60,
      hint: 'Umbral usado en el panel de Operación para el flag de stale y en el correo diario de órdenes estancadas al taller (recordatorioOperativo).' },
    { key: 'retiro_escalacion_dias',    section: 'operacion', label: 'Orden lista sin retirar: días para escalar',
      type: 'int',  min: 3,     max: 90,
      hint: 'Una orden terminada y con QC que el cliente no retira en estos días pasa a ámbar en la bandeja y entra en el correo semanal "Listas sin retirar" al jefe de taller y al vendedor. A los 30 días pasa a rojo. Vacío = 15.' },
    { key: 'entrada_recordatorio_dias', section: 'operacion', label: 'Aviso de cuarentena sin inspección (días)',
      type: 'int',  min: 1,     max: 60,
      hint: 'Días que una unidad puede estar en cuarentena de entrada (devuelto_revision) sin inspección antes de que recepción reciba el aviso diario. La salida de cuarentena es manual: inspección OK → bodega, o baja.' },
    { key: 'devolucion_sla_dias', section: 'operacion', label: 'SLA de devoluciones de equipos (días)',
      type: 'int',  min: 1,     max: 90,
      hint: 'Días que una orden de DEVOLUCIÓN puede estar abierta con unidades sin resolver antes de escalar en el correo diario a recepción. El mismo correo lista los equipos "pendiente de devolución" que no están en ninguna orden.' },

    { key: 'pii_retention_dias',        section: 'pii', label: 'Retención PII (días)',
      type: 'int',  min: 30,    max: 730,
      hint: 'Días antes de purgar fotos de identificación. Verifica con legal antes de bajar de 60.' },
    { key: 'pii_purge_enabled',         section: 'pii', label: 'Purga PII habilitada',
      type: 'bool',
      hint: 'Interruptor general: apagado, el sistema no borra ninguna foto de cédula (la vista previa sigue funcionando). También se cambia en Privacidad de fotos de cédula.' },
  ];

  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  // Cargado una vez en load() para alimentar los campos tipo 'user-picker'.
  let _users = [];

  // Cambios sin guardar: alimenta la barra sticky y el aviso al salir.
  let dirty = false;

  // Etiquetas de rol: fuente única en AdminMetrics (auditoría UX 2026-09-28).
  const rolLabel = (r) => AdminMetrics.ROL_LABELS[r] || (r || '—');

  // Valores tal como se cargaron: base del "antes → después" al guardar.
  let _cargado = {};

  function $(id) { return document.getElementById(id); }
  function setText(id, txt) { const el = $(id); if (el) el.textContent = txt; }
  function esc(s) { return FMT.esc(s); } // helper canónico (core/formatting.js)

  function etiquetaCampo(key) { return FIELDS.find(f => f.key === key)?.label || key; }
  function nombreDeUid(uid) {
    const u = uid && _users.find(x => x.uid === uid);
    return u ? (u.nombre || u.email) : null;
  }
  // Valor legible para el "antes → después".
  function fmtValor(key, v) {
    const f = FIELDS.find(x => x.key === key);
    if (v == null || v === '') return '(vacío)';
    if (f?.type === 'rate') return `${Math.round(Number(v) * 100000) / 1000}%`;
    if (f?.type === 'bool') return v ? 'Sí' : 'No';
    if (Array.isArray(v)) return v.length ? v.join(', ') : '(vacío)';
    return String(v);
  }

  // ── Render: nav de secciones + tarjetas por sección ────────────────────────
  function renderForm(current) {
    const form = $('configForm');
    if (!form) return;

    const bySection = new Map(SECTIONS.map(s => [s.key, []]));
    const fallback = SECTIONS[SECTIONS.length - 1].key;
    FIELDS.forEach(f => (bySection.get(f.section) || bySection.get(fallback)).push(f));

    form.innerHTML = SECTIONS.map(s => {
      const fields = bySection.get(s.key) || [];
      if (!fields.length) return '';
      return `
        <section class="cfg-section" id="sec-${s.key}">
          <div class="cfg-section-head">
            <i data-lucide="${s.icon}"></i>
            <h2>${esc(s.label)}</h2>
          </div>
          ${s.intro ? `<div class="ts cfg-section-intro" style="margin:0 0 var(--sp-3); padding:12px 14px; border:1px solid var(--border-subtle,#e5e7eb); border-radius:10px; background:var(--surface-sunken,#f8fafc); color:var(--fg-2); line-height:1.6;">${s.intro}</div>` : ''}
          <div class="cfg-section-body">
            ${fields.map(f => fieldHtml(current, f)).join('')}
          </div>
        </section>`;
    }).join('');

    renderNav();
  }

  function renderNav() {
    const nav = $('configNav');
    if (!nav) return;
    nav.innerHTML = SECTIONS
      .filter(s => FIELDS.some(f => f.section === s.key))
      .map(s => `<a href="#sec-${s.key}"><i data-lucide="${s.icon}"></i> ${esc(s.label)}</a>`)
      .join('');
  }

  function fieldHtml(current, f) {
    const v = current[f.key];
    let input;
    if (f.type === 'user-picker') {
      input = renderUserPicker(f.key, Array.isArray(v) ? v : [], f.emptyHint);
    } else if (f.type === 'emails' || f.type === 'lines') {
      const text = Array.isArray(v) ? v.join('\n') : '';
      const rows = f.type === 'lines' ? 6 : 3;
      input = `<textarea id="fld-${f.key}" class="form-input" rows="${rows}" style="font-family:inherit;font-size:var(--fs-body-s);">${esc(text)}</textarea>`;
    } else if (f.type === 'email') {
      const val = (typeof v === 'string' ? v : '');
      input = `<input type="email" id="fld-${f.key}" class="form-input" value="${esc(val)}" placeholder="recepcion@cecomunica.com" style="max-width:320px;">`;
    } else if (f.type === 'rate') {
      // Se muestra como % (0.07 → 7); readForm lo devuelve a fracción.
      const pct = (v === '' || v == null || !Number.isFinite(Number(v))) ? '' : Math.round(Number(v) * 100000) / 1000;
      input = `<span style="display:inline-flex;align-items:center;gap:6px;"><input type="number" id="fld-${f.key}" class="form-input" min="${f.min * 100}" max="${f.max * 100}" step="${f.step}" value="${esc(pct)}" style="width:120px;"> %</span>`;
    } else if (f.type === 'bool') {
      const checked = v === true ? 'checked' : '';
      input = `<label style="display:inline-flex;align-items:center;gap:8px;cursor:pointer;font-size:var(--fs-body-s);"><input type="checkbox" id="fld-${f.key}" ${checked} style="width:18px;height:18px;"> Habilitada</label>`;
    } else {
      input = `<input type="number" id="fld-${f.key}" class="form-input" min="${f.min}" max="${f.max}" step="1" value="${esc(v)}" style="width:140px;">`;
    }
    return `
      <div class="form-field cfg-field">
        <label class="form-label" for="fld-${f.key}">${esc(f.label)}</label>
        ${input}
        <div class="ts cfg-hint">${esc(f.hint)}</div>
        <div class="ts fld-error" data-for="${f.key}" style="display:none;color:#b91c1c;margin-top:4px;"></div>
      </div>`;
  }

  // ── user-picker compacto: resumen con chips + panel plegable ───────────────
  // Guarda un array de emails. Los checkboxes siguen siendo la fuente de verdad
  // para usuarios (readForm lee :checked); los correos EXTERNOS (buzones que no
  // son usuarios de la plataforma, ej. grupos) viven en root._externos y se
  // agregan con el campo "correo externo" del panel. Los valores guardados que
  // no coinciden con ningún usuario se preservan como externos (no se pierden).
  function renderUserPicker(key, selectedEmails, emptyHint) {
    const sel = new Set((selectedEmails || []).map(e => String(e).toLowerCase()));
    const usables = _users
      .filter(u => u.activo !== false && EMAIL_RE.test(String(u.email || '')))
      .sort((a, b) => String(a.nombre || a.email).localeCompare(String(b.nombre || b.email)));

    if (!usables.length) {
      return `<div id="fld-${key}" class="up-root ts" data-empty="1" style="color:var(--fg-3);">
        No se pudieron cargar usuarios (o ninguno tiene email). Recarga la página.</div>`;
    }

    const userEmails = new Set(usables.map(u => String(u.email).toLowerCase()));
    const externos = [...sel].filter(e => !userEmails.has(e));

    const roles = [...new Set(usables.map(u => u.rol).filter(Boolean))].sort();
    const rolOpts = ['<option value="">Todos los roles</option>']
      .concat(roles.map(r => `<option value="${esc(r)}">${esc(rolLabel(r))}</option>`)).join('');

    const items = usables.map(u => {
      const checked = sel.has(String(u.email).toLowerCase()) ? 'checked' : '';
      return `<label class="up-item" data-rol="${esc(u.rol || '')}" data-search="${esc((u.nombre || '') + ' ' + (u.email || '')).toLowerCase()}">
        <input type="checkbox" value="${esc(u.email)}" ${checked}>
        <span class="up-name">${esc(u.nombre || u.email)}</span>
        <span class="ts up-item-meta">${esc(u.email)} · ${esc(rolLabel(u.rol))}</span>
      </label>`;
    }).join('');

    return `<div id="fld-${key}" class="up-root is-collapsed" data-key="${key}" data-externos="${esc(JSON.stringify(externos))}" data-empty-hint="${esc(emptyHint || 'se notificará a ventas@cecomunica.com')}">
      <div class="up-summary">
        <div class="up-chips"></div>
        <button type="button" class="btn btn-ghost btn-sm up-toggle"><i data-lucide="pencil"></i> Editar</button>
      </div>
      <div class="up-panel">
        <div class="up-filters">
          <select class="form-input up-filter-rol" style="width:200px;">${rolOpts}</select>
          <input type="text" class="form-input up-filter-q" placeholder="Buscar nombre o email…" style="flex:1;min-width:180px;">
        </div>
        <div class="up-list">${items}</div>
        <div style="display:flex; gap:6px; margin-top:8px; align-items:center;">
          <input type="email" class="form-input up-ext-input" placeholder="O agrega un correo externo (ej. grupo@cecomunica.com)…" style="flex:1; height:34px; font-size:var(--fs-body-s);">
          <button type="button" class="btn btn-ghost btn-sm up-ext-add"><i data-lucide="plus"></i> Agregar</button>
        </div>
        <div class="ts up-count" style="margin-top:6px;"></div>
      </div>
    </div>`;
  }

  function wireUserPickers() {
    document.querySelectorAll('.up-root[data-key]').forEach(root => {
      const filterRol = root.querySelector('.up-filter-rol');
      const filterQ   = root.querySelector('.up-filter-q');
      const items     = [...root.querySelectorAll('.up-item')];
      const countEl   = root.querySelector('.up-count');
      const chipsEl   = root.querySelector('.up-chips');
      const emptyHint = root.getAttribute('data-empty-hint') || 'se notificará a ventas@cecomunica.com';

      const applyFilter = () => {
        const r = (filterRol?.value || '').trim();
        const q = (filterQ?.value || '').trim().toLowerCase();
        items.forEach(it => {
          const okRol = !r || it.dataset.rol === r;
          const okQ   = !q || (it.dataset.search || '').includes(q);
          it.style.display = (okRol && okQ) ? '' : 'none';
        });
      };

      // Correos externos (buzones que no son usuarios) — fuente: root._externos.
      try { root._externos = JSON.parse(root.dataset.externos || '[]'); }
      catch (e) { root._externos = []; }

      const refresh = () => {
        const checked = items.filter(i => i.querySelector('input').checked);
        const ext = root._externos || [];
        const total = checked.length + ext.length;
        if (countEl) countEl.textContent = total ? `${total} seleccionado${total === 1 ? '' : 's'}${ext.length ? ` (${ext.length} externo${ext.length === 1 ? '' : 's'})` : ''}` : `Sin selección — ${emptyHint}`;
        if (chipsEl) {
          const chipsUsuarios = checked.map(it => {
            const email = it.querySelector('input').value;
            const name = it.querySelector('.up-name')?.textContent || email;
            return `<span class="up-chip"><span>${esc(name)}</span><button type="button" class="up-chip-x" data-email="${esc(email)}" title="Quitar">×</button></span>`;
          }).join('');
          const chipsExternos = ext.map(e =>
            `<span class="up-chip" title="Correo externo (no es usuario de la plataforma)" style="background:#eef2ff;"><span>${esc(e)}</span><button type="button" class="up-chip-x" data-ext="1" data-email="${esc(e)}" title="Quitar">×</button></span>`
          ).join('');
          chipsEl.innerHTML = (chipsUsuarios + chipsExternos) || `<span class="up-empty">${esc(emptyHint)}</span>`;
        }
      };

      root.querySelector('.up-toggle')?.addEventListener('click', () => {
        root.classList.toggle('is-collapsed');
        if (!root.classList.contains('is-collapsed')) setTimeout(() => filterQ?.focus(), 30);
      });
      filterRol?.addEventListener('change', applyFilter);
      filterQ?.addEventListener('input', applyFilter);
      root.addEventListener('change', e => { if (e.target.matches('input[type="checkbox"]')) refresh(); });
      // Quitar un chip = desmarcar el checkbox (usuario) o sacar de la lista (externo).
      chipsEl?.addEventListener('click', e => {
        const btn = e.target.closest('.up-chip-x');
        if (!btn) return;
        if (btn.dataset.ext) {
          root._externos = (root._externos || []).filter(x => x !== btn.dataset.email);
          refresh(); markDirty();
          return;
        }
        const cb = items.map(i => i.querySelector('input')).find(c => c.value === btn.dataset.email);
        if (cb) { cb.checked = false; refresh(); markDirty(); }
      });

      // Agregar correo externo (Enter o botón). Si el correo resulta ser de un
      // usuario de la lista, se marca su checkbox en vez de duplicarlo.
      const extInput = root.querySelector('.up-ext-input');
      const agregarExterno = () => {
        const v = (extInput?.value || '').trim().toLowerCase();
        if (!v) return;
        if (!EMAIL_RE.test(v)) { if (window.Toast) Toast.show(`Email inválido: ${v}`, 'bad'); return; }
        const cbUsuario = items.map(i => i.querySelector('input')).find(c => c.value.toLowerCase() === v);
        if (cbUsuario) cbUsuario.checked = true;
        else if (!(root._externos || []).includes(v)) root._externos = [...(root._externos || []), v];
        extInput.value = '';
        refresh(); markDirty();
      };
      root.querySelector('.up-ext-add')?.addEventListener('click', agregarExterno);
      extInput?.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); agregarExterno(); }
      });

      refresh();
    });
  }

  function readForm() {
    const out = {};
    const errors = {};
    for (const f of FIELDS) {
      const el = $('fld-' + f.key);
      if (!el) continue;
      const raw = el.value;
      if (f.type === 'user-picker') {
        // Si la lista no cargó, no tocar el valor guardado (setConfig hace merge).
        if (el.dataset.empty === '1') continue;
        const emails = [...el.querySelectorAll('input[type="checkbox"]:checked')]
          .map(c => c.value.trim()).filter(Boolean);
        // Correos externos agregados a mano (buzones que no son usuarios).
        let externos = Array.isArray(el._externos) ? el._externos : null;
        if (externos === null) {
          try { externos = JSON.parse(el.dataset.externos || '[]'); } catch (e) { externos = []; }
        }
        const uniq = [...new Set([...emails, ...externos].map(e => String(e).toLowerCase()))];
        if (uniq.length > 20) errors[f.key] = 'Máximo 20 destinatarios.';
        out[f.key] = uniq;
        continue;
      } else if (f.type === 'bool') {
        out[f.key] = !!el.checked;
        continue;
      } else if (f.type === 'emails') {
        const list = raw.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
        if (list.length > 10) errors[f.key] = 'Máximo 10 emails.';
        const bad = list.find(s => !EMAIL_RE.test(s));
        if (bad) errors[f.key] = `Email inválido: ${bad}`;
        out[f.key] = list;
      } else if (f.type === 'lines') {
        // Lista de strings libres (una por línea), deduplicada conservando orden.
        const list = [...new Set(raw.split(/\r?\n/).map(s => s.trim()).filter(Boolean))];
        if (list.length > 30) errors[f.key] = 'Máximo 30 líneas.';
        out[f.key] = list;
      } else if (f.type === 'email') {
        const val = (raw || '').trim();
        if (val && !EMAIL_RE.test(val)) errors[f.key] = `Email inválido: ${val}`;
        out[f.key] = val;
      } else if (f.type === 'rate') {
        // La UI habla en %; se guarda como fracción (7 → 0.07).
        const pct = Number(raw);
        if (raw === '' || !Number.isFinite(pct) || pct < f.min * 100 || pct > f.max * 100) errors[f.key] = `Debe estar entre ${f.min * 100}% y ${f.max * 100}%.`;
        out[f.key] = Math.round(pct * 10) / 1000;
      } else {
        const n = Number(raw);
        if (!Number.isInteger(n) || n < f.min || n > f.max) errors[f.key] = `Entero entre ${f.min} y ${f.max}.`;
        out[f.key] = n;
      }
    }
    return { values: out, errors };
  }

  function showErrors(errors) {
    document.querySelectorAll('.fld-error').forEach(el => { el.style.display = 'none'; el.textContent = ''; });
    let firstField = null;
    for (const key in errors) {
      const el = document.querySelector(`.fld-error[data-for="${key}"]`);
      if (el) { el.style.display = ''; el.textContent = errors[key]; }
      if (!firstField) firstField = $('fld-' + key);
    }
    if (firstField) {
      // Abre el user-picker si el error está adentro, para que el foco se vea.
      firstField.closest('.up-root')?.classList.remove('is-collapsed');
      firstField.scrollIntoView({ behavior: 'smooth', block: 'center' });
      firstField.focus({ preventScroll: true });
    }
  }

  // ── Cambios sin guardar ────────────────────────────────────────────────────
  function markDirty() { if (!dirty) { dirty = true; updateDirtyUI(); } }
  function clearDirty() { dirty = false; updateDirtyUI(); }
  function updateDirtyUI() {
    $('cfgSavebar')?.classList.toggle('is-visible', dirty);
    $('btnSave')?.classList.toggle('has-changes', dirty);
  }

  async function load() {
    setText('lastUpdate', 'Cargando…');
    try {
      const [cfg] = await Promise.all([
        EmpresaService.getConfig({ fresh: true }), // se edita aquí: nunca desde el memo de sesión
        (async () => { try { _users = await UsuariosAdminService.listAll(); } catch (e) { console.warn('[admin/config] no se pudieron cargar usuarios:', e); _users = []; } })(),
      ]);
      _cargado = cfg;
      renderForm(cfg);
      wireUserPickers();
      clearDirty();
      const meta = $('configMeta');
      if (meta) {
        const ts = cfg.updated_at;
        // Nombre (o correo) de quien editó; el uid solo si es lo único que hay
        // (ediciones anteriores al 2026-09-28).
        const who = cfg.editado_por_nombre || cfg.editado_por_email || nombreDeUid(cfg.updated_by) || cfg.updated_by;
        meta.innerHTML = ts
          ? `Última edición: ${new Date(ts.toMillis ? ts.toMillis() : ts).toLocaleString('es-PA', { hour12: false })} por <strong>${esc(who || '—')}</strong>. <a href="auditoria.html?tipo=config">Ver historial de cambios</a>`
          : 'Sin ediciones registradas (usando valores de fábrica).';
      }
      setText('lastUpdate', `Actualizado ${new Date().toLocaleTimeString('es-PA', { hour12: false })}`);
      if (typeof lucide !== 'undefined') lucide.createIcons();
    } catch (err) {
      console.error('[admin/config] load:', err);
      if (window.Toast) Toast.show('Error cargando configuración: ' + (err.message || err.code || err), 'bad');
    }
  }

  async function save() {
    const { values, errors } = readForm();
    if (Object.keys(errors).length) {
      showErrors(errors);
      if (window.Toast) Toast.show('Corrige los errores antes de guardar.', 'bad');
      return;
    }
    // Solo los campos que cambiaron, con antes → después (auditoría UX
    // 2026-09-28): el confirm genérico no decía qué se iba a tocar.
    const cambios = EmpresaService.diffConfig(_cargado, values);
    if (!cambios.length) {
      clearDirty();
      if (window.Toast) Toast.show('No hay cambios que guardar.', '');
      return;
    }
    const lista = cambios.map(c =>
      `<li><strong>${esc(etiquetaCampo(c.campo))}</strong>: ${esc(fmtValor(c.campo, c.antes))} → ${esc(fmtValor(c.campo, c.despues))}</li>`).join('');
    const ok = await Modal.confirm({
      title: 'Guardar configuración',
      message: `Se ${cambios.length === 1 ? 'cambiará 1 valor' : `cambiarán ${cambios.length} valores`}:<ul style="margin:8px 0 8px 18px;padding:0;line-height:1.6;">${lista}</ul>Aplica de inmediato a las operaciones nuevas.`,
      confirmLabel: 'Guardar',
    });
    if (!ok) return;
    try {
      // Solo se escriben los campos cambiados (merge): los que nadie tocó no
      // se reescriben.
      const patch = Object.fromEntries(cambios.map(c => [c.campo, c.despues]));
      await EmpresaService.setConfig(patch);
      await registrarCambios('configuracion', cambios);
      clearDirty();
      if (window.Toast) Toast.show('Configuración guardada.', 'ok');
      await load();
    } catch (err) {
      console.error('[admin/config] save:', err);
      if (window.Toast) Toast.show('Error guardando: ' + (err.message || err.code || err), 'bad');
    }
  }

  // Deja el guardado en admin_audit (lo muestra Auditoría como "Configuración").
  // Si falla (p. ej. falta la regla), el guardado ya ocurrió: solo se avisa.
  async function registrarCambios(origen, cambios) {
    try {
      await EmpresaService.registrarAdminAudit('config', { origen, cambios });
    } catch (e) {
      console.warn('[admin/config] no se pudo registrar en admin_audit:', e);
      if (window.Toast) Toast.show('Guardado, pero no quedó en el historial de cambios.', 'warn');
    }
  }

  async function descartar() {
    if (!dirty) return;
    const ok = await Modal.confirm({
      title: 'Descartar cambios',
      message: 'Se perderán los cambios sin guardar y se recargarán los valores actuales. ¿Continuar?',
      danger: true,
      confirmLabel: 'Descartar',
    });
    if (!ok) return;
    await load();
  }

  async function exportSnapshot() {
    try {
      const config     = await EmpresaService.getDoc('config', { fresh: true });
      const operadores = await EmpresaService.getDoc('operadores', { fresh: true }).catch(() => null);
      const snapshot = {
        exported_at: new Date().toISOString(),
        exported_by: firebase.auth().currentUser?.email || firebase.auth().currentUser?.uid || 'unknown',
        defaults:    EmpresaService.CONFIG_DEFAULTS,
        config:      config || null,
        operadores:  operadores || null,
      };
      const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement('a');
      const ts   = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `cecomunica_empresa_config_${ts}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      if (window.Toast) Toast.show('Snapshot descargado.', 'ok');
    } catch (err) {
      console.error('[admin/config] export:', err);
      if (window.Toast) Toast.show('Error: ' + (err.message || err.code), 'bad');
    }
  }

  function wireUI() {
    $('btnSave')?.addEventListener('click', save);
    $('btnSaveBar')?.addEventListener('click', save);
    $('btnDiscardBar')?.addEventListener('click', descartar);
    $('btnReload')?.addEventListener('click', async () => {
      if (dirty && !await Modal.confirm({ title: 'Recargar', message: 'Hay cambios sin guardar. ¿Recargar y descartarlos?', danger: true, confirmLabel: 'Recargar' })) return;
      load();
    });
    $('btnExport')?.addEventListener('click', exportSnapshot);

    // Marca "sucio" ante cualquier edición dentro del formulario.
    const form = $('configForm');
    if (form) {
      form.addEventListener('input', markDirty);
      form.addEventListener('change', markDirty);
    }

    // Aviso del navegador al salir con cambios pendientes.
    window.addEventListener('beforeunload', (e) => {
      if (dirty) { e.preventDefault(); e.returnValue = ''; }
    });

    // Nav de secciones: scroll suave respetando el offset del topbar sticky.
    $('configNav')?.addEventListener('click', (e) => {
      const a = e.target.closest('a[href^="#sec-"]');
      if (!a) return;
      e.preventDefault();
      document.getElementById(a.getAttribute('href').slice(1))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    verificarAccesoYAplicarVisibilidad((rol) => {
      if (rol !== ROLES.ADMIN) {
        if (window.Toast) Toast.show('Acceso restringido a administradores.', 'bad');
        setTimeout(() => { location.href = '../index.html'; }, 1200);
        return;
      }
      wireUI();
      load();
    });
  });
})();

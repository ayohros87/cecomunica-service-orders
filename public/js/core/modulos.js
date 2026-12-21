/* =============================================================
   MODULOS — fuente única de visibilidad de módulos por rol.
   Extraído de public/index.html (Phase F0 del rediseño Command
   Center, PLAN_REDISENO_COMMAND_CENTER.md). La consumen:
     (a) las tarjetas del home (index.html)
     (b) el rail de navegación (Layout.renderShell)
     (c) el gating de señales/KPIs (js/pages/home-signals.js)
   Nota: esto es visibilidad de UI. El piso de permisos real vive
   en firestore.rules — nada de lo que se oculte aquí concede ni
   quita acceso a datos.
   ============================================================= */

window.MODULOS = (() => {

  // Rol → módulos visibles. "firma" disponible para todo el personal.
  // gerente (ausente del mapa histórico del home): supervisa comercial
  // (aprueba cotizaciones comerciales, aprueba/anula contratos) y tiene
  // ver-inventario/ver-progreso en roles.js.
  // "pendientes" (bandeja de trabajo de bodega, inventario/pendientes.html):
  // es la vía por la que `inventario` ve el trabajo que nace en un contrato
  // SIN darle el módulo Contratos — de ahí que lo tengan justo los dos roles
  // que trabajan esa cola.
  // "almacen" (espacio de trabajo /almacen/, propuesta 2026-08): absorbe la
  // bandeja de pendientes y es la entrada primaria de bodega; los módulos
  // viejos (inventario/equipos/piezas/pendientes) siguen vivos durante la
  // migración para el rail de sus páginas.
  // "centro" (Centro de gestión de clientes, Ola 1 de gestiones por cliente):
  // la vista 360 del cliente y el punto de partida de las gestiones — la
  // ÚNICA entrada al mundo clientes desde el home/rail (decisión 2026-09-03).
  // El grid de edición masiva (/clientes/index.html) ya no es un módulo
  // navegable: se llega SOLO desde el menú del Centro, marcado "avanzada"
  // (admin/recepción; la página conserva su propio guard de roles).
  const visiblesPorRol = {
    // admin/contabilidad llegan a la bandeja por Finanzas → Bandeja; el módulo
    // suelto "facturacion_bandeja" es solo para recepción (una sola entrada
    // por rol, sin duplicar tarjetas en el home — Alberto 2026-09-04).
    // "caja" (caja menuda, 2026-11-26): abierta a todo el personal el
    // 2026-12-16 (Alberto, a pedido de Zuleika): pide cualquiera y aprueba su
    // jefe (usuarios/{uid}.jefe_uid). Para el personal se llama "Solicitar
    // viático o reembolso"; "Caja menuda" queda para gerencia y contabilidad
    // (ver `personal` en el catálogo y MODULOS.vista). "vista" (solo lectura)
    // no la tiene: no pide gastos.
    // "pagos" (solicitudes de pago, 2026-11-27): información financiera, solo
    // administración y contabilidad (así lo exigen también las reglas).
    // "compras" (órdenes de compra a proveedores, 2026-12-04): precios de
    // compra, solo administración y contabilidad. Bodega recibe la mercancía
    // en Almacén · Compras (compras/recibir.html), sin precios.
    // "plataforma" (solicitudes a plataforma, 2026-12-07): lo que Recepción le
    // pide a quien administra la plataforma PoC (crear IDs, grupos) y lo que el
    // taller verifica con el radio en mano. La ven los que intervienen:
    // Recepción (pide y da seguimiento), el taller (verifica) y quien atiende
    // la plataforma, que hoy tiene rol recepción y se identifica por correo
    // (empresa/config.plataforma_responsables).
    // "kpi" (informe a la junta, 2026-12-21): clasificación de ingresos,
    // activaciones del mes e informe mensual. Solo administración.
    administrador: ["ordenes", "poc", "plataforma", "almacen", "inventario", "equipos", "pendientes", "facturacion", "caja", "pagos", "compras", "vendedores", "centro", "contratos", "cotizaciones", "piezas", "firma", "kpi"],
    gerente:       ["ordenes", "poc", "plataforma", "almacen", "inventario", "equipos", "centro", "contratos", "cotizaciones", "caja", "firma"],
    // inventario perdió "centro" el 2026-09-03: bodega asigna los seriales de
    // las gestiones desde Almacén · Asignar, ya no desde la ficha del cliente.
    // + "plataforma" el 2026-12-11 (Brenda): quien prepara los SIM Cards de
    // una programación consulta ahí cuál lleva cada radio. Solo lectura.
    inventario:    ["almacen", "inventario", "equipos", "pendientes", "piezas", "plataforma", "caja", "firma"],
    // contratos: archivo de CONSULTA (Alberto 2026-09-28). centro (D17, Alberto
    // 2026-10-01): contabilidad ve Finanzas, Centro de gestión y Clientes — el
    // Centro ES la entrada a clientes; ahí entra de consulta (sin gestiones).
    contabilidad:  ["facturacion", "caja", "pagos", "compras", "contratos", "centro", "firma"],
    vista:         ["ordenes", "poc", "plataforma", "firma"],
    tecnico:       ["ordenes", "poc", "plataforma", "caja", "firma"],
    // "no-devueltos" (2026-10-15): la jefa de taller cotiza la reposición de
    // los equipos que el cliente no devolvió; los demás llegan por Almacén.
    jefe_taller:   ["ordenes", "poc", "plataforma", "cotizaciones", "no-devueltos", "caja", "firma"],
    // "facturacion_bandeja" (2026-09-04): la cola de Recepción para facturar a
    // mano en QuickBooks. Es un módulo APARTE del espacio Finanzas a propósito:
    // la información financiera de la empresa (tarifas, costos, QuickBooks,
    // panorama) es solo admin/contabilidad (need-to-know, Alberto 2026-09-04).
    // Recepción ve la bandeja y nada más del espacio.
    recepcion:     ["ordenes", "poc", "plataforma", "vendedores", "centro", "contratos", "facturacion_bandeja", "caja", "firma"],
    vendedor:      ["ordenes", "vendedores", "centro", "contratos", "cotizaciones", "caja", "firma"],
    tecnico_operativo: ["ordenes", "plataforma", "caja", "firma"]
  };

  // Catálogo de módulos navegables (auditoría A9): fuente ÚNICA de id, label,
  // icono y href — la consumen el rail (Layout.renderRail), el buscador
  // global (searchPalette.GROUP_META) y, desde la auditoría UX 2026-09-28, las
  // tarjetas del home (index.html las genera de aquí: antes eran HTML estático
  // con etiquetas distintas a las del rail y una tarjeta muerta).
  // `subtitulo` y `keywords` son de la tarjeta del home; `tecla` es el atajo
  // de una tecla del home (index.html) y se pinta en la tarjeta. `beta` es una
  // clave de js/ui/beta.js: chip "Beta" en la tarjeta mientras no venza.
  const CATALOGO = [
    { grupo: 'Operación', items: [
      { id: 'ordenes',     label: 'Órdenes',           icon: 'settings-2',  href: '/ordenes/index.html',
        subtitulo: 'Recepción, técnicos, estados y equipos', tecla: 'O',
        keywords: 'ordenes servicio reparaciones equipos tecnicos' },
      { id: 'poc',         label: 'Base PoC',          icon: 'radio-tower', href: '/POC/index.html',
        subtitulo: 'Radios, SIM, IP, grupos y notas', tecla: 'P',
        keywords: 'poc base datos radios sim ip gps grupos' },
      { id: 'plataforma',  label: 'Plataforma PoC',    icon: 'network',     href: '/POC/plataforma.html',
        subtitulo: 'IDs por crear y lo que falta verificar', beta: 'plataforma_poc',
        keywords: 'plataforma poc ids crear id unit grupos servidor walkiefleet programacion verificar procesado solicitud' },
      { id: 'vendedores',  label: 'Preparar lote (Ventas)', icon: 'briefcase', href: '/POC/vendedores-batch.html',
        subtitulo: 'Prepara el archivo que recepción carga', tecla: 'V',
        keywords: 'vendedores ventas preparar lote batch registro equipos radios' },
    ]},
    { grupo: 'Comercial', items: [
      { id: 'centro',       label: 'Centro de gestión', icon: 'compass', href: '/clientes/centro.html',
        subtitulo: 'La vista 360 del cliente', tecla: 'G',
        keywords: 'centro gestion clientes cartera flota equipos gestiones reemplazo demo baja aumento renovacion' },
      { id: 'cotizaciones', label: 'Cotizaciones', icon: 'receipt',   href: '/cotizaciones/index.html',
        subtitulo: 'Crear, editar e imprimir', tecla: 'Q',
        keywords: 'cotizaciones ventas proformas ofertas clientes' },
      { id: 'contratos',    label: 'Contratos',    icon: 'file-text', href: '/contratos/index.html',
        subtitulo: 'Altas, renovaciones y estados', tecla: 'C',
        keywords: 'contratos clientes facturacion vigencia seriales' },
    ]},
    { grupo: 'Almacén · finanzas', items: [
      { id: 'almacen',     label: 'Almacén',  icon: 'warehouse',  href: '/almacen/index.html',
        subtitulo: 'Hoy · Existencias · Piezas', tecla: 'I',
        keywords: 'almacen inventario bodega radios stock equipos serial pool kardex pendientes bandeja seriales piezas repuestos conteo' },
      // "piezas" NO es un módulo del rail (Alberto 2026-09-10): el repuesto se
      // trabaja DENTRO del espacio Almacén, en su pestaña (js/ui/almacen-nav.js).
      // El id sigue vivo en visiblesPorRol porque gatea la señal S9 del home
      // ("Piezas sin stock"), que aterriza directo en la página.
      // Entrada directa para la jefa de taller (2026-10-15); para bodega y
      // recepción es una pestaña del espacio Almacén y no sale en su rail.
      { id: 'no-devueltos', label: 'Equipos no devueltos', icon: 'hand-coins', href: '/inventario/no-devueltos.html',
        subtitulo: 'Cotizar y cobrar lo que el cliente no devolvió',
        keywords: 'no devueltos equipos perdidos cobro reposicion cotizar' },
      { id: 'facturacion_bandeja', label: 'Facturación pendiente', icon: 'inbox', href: '/facturacion/bandeja.html',
        subtitulo: 'Qué facturar en QuickBooks y activar en POC',
        keywords: 'facturacion pendiente bandeja quickbooks poc recepcion avisos' },
      { id: 'facturacion', label: 'Finanzas', icon: 'calculator', href: '/facturacion/bandeja.html',
        subtitulo: 'Catálogo · QuickBooks · Emisión',
        keywords: 'finanzas facturacion contabilidad tarifas alquiler cargos modelos quickbooks activacion' },
      { id: 'caja', label: 'Caja menuda', icon: 'banknote', href: '/caja/index.html',
        subtitulo: 'Reembolsos y anticipos', beta: 'caja_menuda',
        // Lo que ve el personal (todos menos `gerencia`): pide, no administra.
        personal: { label: 'Solicitar viático o reembolso', subtitulo: 'Pide y sigue lo que te deben', titulo: 'Viáticos y reembolsos' },
        gerencia: ['administrador', 'gerente', 'contabilidad'],
        keywords: 'caja menuda gasto reembolso anticipo viatico peaje combustible estacionamiento factura efectivo' },
      { id: 'pagos', label: 'Solicitudes de pago', icon: 'file-check', href: '/pagos/index.html',
        subtitulo: 'Revisar, aprobar y pagar', beta: 'solicitudes_pago',
        keywords: 'solicitud solicitudes pago pagos proveedor ach cheque aprobar revisar vobo visto bueno lote factura' },
      { id: 'compras', label: 'Compras', icon: 'shopping-cart', href: '/compras/index.html',
        subtitulo: 'Órdenes de compra a proveedores', beta: 'compras',
        keywords: 'compras orden de compra proveedor proveedores oc pedido importacion epcom hytera sepura recibir mercancia abono saldo' },
    ]},
    { grupo: 'Gerencia', items: [
      { id: 'kpi', label: 'Informe a la junta', icon: 'presentation', href: '/admin/kpi-reportes.html',
        subtitulo: 'Ingresos de QuickBooks, activaciones e informe mensual',
        keywords: 'kpi informe junta directiva reporte ejecutivo ingresos clasificacion quickbooks activaciones churn suscriptores mensual' },
    ]},
  ];

  // Rol → nombre legible (auditoría UX 2026-09-28): una sola tabla para el
  // pie del rail, el saludo y el banner "Ver como" del home y el perfil.
  const ROL_LABELS = {
    administrador: 'Administración', gerente: 'Gerencia', recepcion: 'Recepción',
    jefe_taller: 'Jefe de taller', tecnico: 'Técnico', tecnico_operativo: 'Técnico operativo',
    vendedor: 'Ventas', inventario: 'Inventario', contabilidad: 'Contabilidad', vista: 'Solo lectura',
  };

  function rolLabel(rol) {
    return ROL_LABELS[rol] || rol || '';
  }

  // El módulo como lo ve ese rol: algunos tienen otro nombre para el personal
  // (`personal`) que para quien los administra (`gerencia`). Lo usan el rail,
  // las tarjetas del inicio y la página misma.
  function vista(item, rol) {
    if (!item || !item.personal || (item.gerencia || []).includes(rol)) return item;
    return Object.assign({}, item, item.personal);
  }
  function vistaDe(id, rol) {
    for (const g of CATALOGO) for (const it of g.items) if (it.id === id) return vista(it, rol);
    return null;
  }

  function deRol(rol) {
    return visiblesPorRol[rol] || [];
  }

  function puedeVer(rol, modulo) {
    return deRol(rol).includes(modulo);
  }

  // Rol efectivo para el modo "Ver como" (?as=ROL, solo admin, solo visual).
  // No afecta queries ni reglas: los datos siguen leyéndose como el usuario real.
  function rolEfectivo(rolReal, searchParams) {
    const asParam = (searchParams || new URLSearchParams(location.search)).get('as');
    const ok = asParam && rolReal === 'administrador'
      && visiblesPorRol[asParam] && asParam !== 'administrador';
    return ok ? asParam : rolReal;
  }

  // Guarda ÚNICA de pantalla (2026-10-09). Antes cada bandeja hacía lo suyo:
  // unas redirigían al home, otras reemplazaban el <body> por un "Acceso
  // restringido" rojo, otras pintaban un mensaje y cuatro no tenían guarda.
  // Ahora hay una regla (el mapa visiblesPorRol de arriba, el mismo que arma
  // el rail) y un comportamiento (aviso + al inicio).
  //   MODULOS.exigir(rol, 'centro')               → true si puede; si no, rechaza
  //   MODULOS.exigir(rol, ['ordenes', 'almacen']) → basta con ver uno
  //   { ademas: cond }  permiso extra que también deja pasar (p. ej. los
  //                     supervisores de cotizaciones por correo, o quien puede
  //                     gestionar seriales en Almacén · Asignar)
  //   MODULOS.rechazar(motivo?)  el mismo rechazo para páginas con criterio propio
  function rechazar(motivo) {
    try { if (window.Toast) window.Toast.show(motivo || 'Esta pantalla no es de tu rol.', 'warn'); } catch { /* sin toast */ }
    setTimeout(() => { location.replace('/index.html'); }, 900);
    return false;
  }
  function exigir(rol, modulos, opts) {
    const ids = Array.isArray(modulos) ? modulos : [modulos];
    const o = opts || {};
    if (o.ademas === true || ids.some((m) => puedeVer(rol, m))) return true;
    return rechazar(o.motivo);
  }

  return { visiblesPorRol, CATALOGO, ROL_LABELS, rolLabel, vista, vistaDe, deRol, puedeVer, rolEfectivo, exigir, rechazar };
})();

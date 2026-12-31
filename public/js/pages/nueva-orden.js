// @ts-nocheck
    const form = document.getElementById("ordenForm");
    // Guardia de salida (kit de formularios): media orden a medio llenar no se
    // pierde en silencio al cerrar la pestaña. El submit la libera solo.
    if (window.FormKit) FormKit.guardia(form);
    const mensaje = document.getElementById("mensaje");
    const clienteSelect = document.getElementById("cliente");
    const tipoSelect = document.getElementById("tipo");
    const numeroInput = document.getElementById("numero");
    
    // Variables para el bloque de contrato
    const contratoBlock = document.getElementById("contratoBlock");
    const contratoSelect = document.getElementById("contratoSelect");
    const contratoNoAplica = document.getElementById("contratoNoAplica");
    const contratoMotivo = document.getElementById("contratoMotivo");
    const contratoMotivoField = document.getElementById("contratoMotivoField");
    const contratoLabel = document.getElementById("contratoLabel");
    
    // Función para normalizar el tipo de servicio (sin tildes, sin espacios, mayúsculas)
    function normalizarTipo(tipo) {
      return (tipo || "")
        .trim()
        .toUpperCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, ""); // Elimina diacríticos (tildes)
    }
    
    // Función para verificar si es tipo PROGRAMACION
    function esProgramacion(tipo) {
      return normalizarTipo(tipo) === "PROGRAMACION";
    }

    function esEntrada(tipo) {
      return normalizarTipo(tipo) === "ENTRADA";
    }

    // PROGRAMACIÓN entrega equipo bajo un contrato; ENTRADA lo recibe de vuelta.
    // Las dos puntas del ciclo necesitan saber de qué contrato se trata: sin eso
    // la devolución no se puede amarrar y la cancelación del contrato queda en el
    // aire (de 460 ENTRADAs históricas, solo 3 tenían contrato — las que nacieron
    // automáticamente de una DEVOLUCIÓN).
    function requiereContrato(tipo) {
      return esProgramacion(tipo) || esEntrada(tipo);
    }

    // VISITA TECNICA: trabajo de campo (torres, repetidores, sitios del
    // cliente). Pide sitio/contacto al crear; el cierre es en sitio con
    // firma (ordenes-visita.js), sin entrega posterior.
    function esVisita(tipo) {
      return normalizarTipo(tipo).includes("VISITA");
    }

    const visitaBlock    = document.getElementById("visitaBlock");
    const visitaSitio    = document.getElementById("visitaSitio");
    const visitaContacto = document.getElementById("visitaContacto");

    function toggleVisitaBlock(tipo) {
      const es = esVisita(tipo);
      visitaBlock.style.display = es ? "block" : "none";
      visitaSitio.required = es;
      if (!es) { visitaSitio.value = ""; visitaContacto.value = ""; }
    }
    
    // ── Vendedor del CONTRATO (petición de recepción, 2026-08-26) ───────────
    // En una PROGRAMACIÓN/ENTRADA el vendedor es quien elaboró el contrato
    // (contratos.creado_por_uid — el mismo uid que va en CC del correo de
    // "contrato aprobado"). Recepción no lo tenía a mano en esta pantalla: el
    // único lugar donde aparecía era ese correo, así que se elegía de memoria
    // y se colaban errores (P.H. PLAZA DEL ESTE: la orden se rehízo entera por
    // haber puesto el vendedor equivocado). Ahora lo trae el contrato, se
    // muestra en la lista de contratos y queda editable.
    let _vendedoresCache = null;             // [{ id, nombre, email }]
    const _vendedorPorContrato = new Map();  // contrato_doc_id → uid del elaborador
    // Contratos cuyos seriales bodega NO ha cerrado con "Listo para programar"
    // (seriales_estado 'pendiente'). Una PROGRAMACIÓN sobre ellos se bloquea:
    // la orden se creaba igual con "Guardar avance" y el contrato quedaba
    // pendiente para siempre en Almacén (Solangel, 2026-12-14).
    const _serialesSinCerrar = new Set();
    const MSG_SERIALES_SIN_CERRAR = (ref) =>
      `Bodega todavía no cerró los seriales de ${ref}: falta que pulse "Listo para programar" en Almacén · Asignar. `
      + `La orden de programación se crea después de ese paso.`;
    // El campo trae un error fijo ("Selecciona un contrato o marca 'No
    // aplica'") que sale con cualquier has-error; aquí no aplica y confunde.
    function avisoSerialesSinCerrar(mostrar) {
      const campo = contratoSelect.closest?.(".form-field");
      campo?.querySelectorAll(".form-error-msg:not([data-no-err])").forEach(m => { m.style.display = mostrar ? "none" : ""; });
      if (mostrar) {
        const ref = contratoSelect.selectedOptions[0]?.dataset.ref || "este contrato";
        errorJuntoAlCampo(contratoSelect, MSG_SERIALES_SIN_CERRAR(ref));
      } else {
        campo?.classList.remove("has-error");
      }
    }

    async function getVendedores() {
      if (!_vendedoresCache) _vendedoresCache = await UsuariosService.getVendedores();
      return _vendedoresCache;
    }

    function nombreVendedor(uid) {
      const v = (_vendedoresCache || []).find(x => x.id === uid);
      return v ? (v.nombre || v.email || v.id) : "";
    }

    function mostrarHintVendedor(texto) {
      const hint = document.getElementById("vendedorHint");
      if (!hint) return;
      hint.textContent = texto || "";
      hint.hidden = !texto;
    }

    // Guardia contra la OS duplicada (Brenda, 2026-09-08 y 2026-12-30): un
    // aumento, reemplazo o demo del Centro YA crea su OS de programación con
    // los seriales cargados; recepción, acostumbrada a crear la orden a mano
    // tras el contrato, la volvía a crear. El primer aviso era una nota debajo
    // del contrato: la lista desplegada la tapaba y no se leía. Ahora va
    // ARRIBA del contrato, con botón para abrir la orden, y al guardar hay que
    // confirmar que de verdad es otra (confirmarOtraOs).
    //
    // Devuelve [{ gestion, ordenes: [id] }] con las OS que siguen en curso: la
    // gestión puede seguir abierta (falta una firma) con la orden ya entregada.
    async function osAbiertasDeGestiones(clienteId) {
      if (!clienteId) return [];
      const snap = await firebase.firestore().collection("gestiones")
        .where("cliente_id", "==", clienteId).get();
      const conOs = snap.docs.map(d => ({ id: d.id, ...d.data() }))
        .filter(g => !g.deleted && !["cerrada", "anulada"].includes(g.estado) && (g.ordenes?.programacion_ids || []).length)
        .sort((a, b) => String(b.id).localeCompare(String(a.id)));
      const filas = await Promise.all(conOs.map(async g => {
        const vivas = await Promise.all(g.ordenes.programacion_ids.map(async id => {
          try {
            const o = await OrdenesService.getOrder(id);   // null = eliminada
            return o && !/^(ENTREGAD|CERRADA)/i.test(String(o.estado_reparacion || "")) ? id : null;
          } catch (e) { return id; }   // ilegible: mejor avisar de más
        }));
        return { gestion: g.id, ordenes: vivas.filter(Boolean) };
      }));
      return filas.filter(f => f.ordenes.length);
    }

    const escOs = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
    let _avisoOsTurno = 0;   // cambiar de cliente rápido: solo pinta la última consulta

    async function avisarOsDeGestiones(clienteId) {
      const caja = document.getElementById("gestionesOsHint");
      if (!caja) return;
      const turno = ++_avisoOsTurno;
      caja.hidden = true; caja.innerHTML = "";
      if (!clienteId || !esProgramacion(tipoSelect.value)) return;
      try {
        const abiertas = await osAbiertasDeGestiones(clienteId);
        if (turno !== _avisoOsTurno || !abiertas.length) return;
        caja.innerHTML = `<strong>Este cliente ya tiene una orden de programación creada por el sistema.</strong> `
          + `Trae los equipos y el contrato: si es para ese trámite, ábrela y trabájala. No hay que crear otra.`
          + abiertas.map(f => `<div class="os-abierta"><span><b>${escOs(f.ordenes.join(", "))}</b> · gestión ${escOs(f.gestion)}</span>`
            + `<a class="btn btn-primary btn-sm" href="index.html?ids=${encodeURIComponent(f.ordenes.join(","))}">Abrir orden</a></div>`).join("");
        caja.hidden = false;
      } catch (e) { console.warn("gestiones del cliente ilegibles:", e); }
    }

    // Al guardar se vuelve a consultar: la gestión pudo crear su OS con esta
    // pantalla abierta. true = seguir. Si no se puede leer, no frena la orden.
    async function confirmarOtraOs(clienteId) {
      let abiertas = [];
      try { abiertas = await osAbiertasDeGestiones(clienteId); }
      catch (e) { console.warn("gestiones del cliente ilegibles:", e); return true; }
      if (!abiertas.length) return true;
      const ids = abiertas.flatMap(f => f.ordenes);
      return Modal.confirm({
        title: "Ya hay una orden de programación",
        message: `El sistema ya creó ${ids.length > 1 ? "las órdenes" : "la orden"} <b>${escOs(ids.join(", "))}</b> para este cliente, `
          + `por la gestión ${escOs(abiertas.map(f => f.gestion).join(", "))}. Crea otra solo si es para un trámite distinto.`,
        confirmLabel: "Crear otra orden",
        cancelLabel: "Volver",
        danger: true,
      });
    }

    // Rellena el select de vendedores y preselecciona `preseleccionUid`. Sin
    // preselección conserva lo que ya estaba elegido (el select se re-arma en
    // varios puntos y no debe perder la elección del usuario).
    async function poblarVendedores(preseleccionUid = "") {
      const vendSelect = document.getElementById("vendedor");
      if (!vendSelect) return;
      const actual = vendSelect.value;
      const vendedores = await getVendedores();
      vendSelect.innerHTML = '<option value="">Seleccione vendedor</option>';
      vendedores.forEach(v => {
        const opt = document.createElement("option");
        opt.value = v.id;
        opt.textContent = (v.nombre || v.email || v.id);
        vendSelect.appendChild(opt);
      });
      const elegir = preseleccionUid || actual;
      if (elegir && [...vendSelect.options].some(o => o.value === elegir)) vendSelect.value = elegir;
    }

    // Aplica al select el vendedor del contrato elegido. No fuerza nada: si el
    // elaborador no está en el catálogo de vendedores (contratos viejos hechos
    // por recepción o por un usuario dado de baja) deja lo que haya y lo dice.
    async function aplicarVendedorDelContrato() {
      const contratoDocId = contratoSelect.value;
      if (!contratoDocId) { mostrarHintVendedor(""); return; }
      const uid = _vendedorPorContrato.get(contratoDocId) || "";
      await poblarVendedores(uid);
      const ref = contratoSelect.selectedOptions[0]?.dataset.ref || "el contrato";
      const nombre = uid ? nombreVendedor(uid) : "";
      if (nombre) {
        mostrarHintVendedor(`Tomado de ${ref} — lo elaboró ${nombre}. Cámbialo solo si no corresponde.`);
      } else if (uid) {
        // Contrato hecho por alguien que no figura como vendedor (recepción,
        // un usuario dado de baja): no se puede preseleccionar nada.
        mostrarHintVendedor(`Quien elaboró ${ref} no está en la lista de vendedores — selecciónalo a mano.`);
      } else {
        mostrarHintVendedor(`${ref} no registra quién lo elaboró — selecciona el vendedor a mano.`);
      }
    }

    // Función para cargar contratos del cliente
    async function cargarContratosDelCliente(clienteId) {
      contratoSelect.innerHTML = '<option value="">Seleccione contrato</option>';
      mostrarHintVendedor("");
      _serialesSinCerrar.clear();

      if (!clienteId) return;

      try {
        await getVendedores(); // para poder nombrar al elaborador en cada opción
        // ✅ Query simplificado: Firestore no requiere orderBy para deleted cuando usamos == false
        // Esto evita errores de índice compuesto
        const contratosCliente = await ContratosService.getContratosActivosPorCliente(clienteId);

        contratosCliente.forEach(contrato => {
          const option = document.createElement("option");
          option.value = contrato.id;

          // Formato: CT-XXX — Tipo — Estado — 📻 X equipos — 🧑‍💼 Vendedor
          const contratoId = contrato.contrato_id || contrato.id;
          const tipoContrato = contrato.tipo_contrato || "N/A";
          const estado = contrato.estado || "N/A";

          // Agregar total de equipos si existe
          const total = Number(contrato.total_equipos);
          const extra = Number.isFinite(total) ? ` — 📻 ${total} equipos` : "";

          // Elaborador del contrato = vendedor de la orden (ver bloque de arriba).
          const uidVendedor = contrato.creado_por_uid || "";
          if (uidVendedor) _vendedorPorContrato.set(contrato.id, uidVendedor);
          const nombre = uidVendedor ? nombreVendedor(uidVendedor) : "";
          const vend = nombre ? ` — 🧑‍💼 ${nombre}` : "";

          option.dataset.ref = contratoId;
          const sinCerrar = contrato.seriales_estado === "pendiente";
          if (sinCerrar) _serialesSinCerrar.add(contrato.id);
          option.textContent = `${contratoId} — ${tipoContrato} — ${estado}${extra}${vend}`
            + (sinCerrar ? " — ⏳ seriales sin cerrar en bodega" : "");
          contratoSelect.appendChild(option);
        });

        if (contratosCliente.length === 0) {
          const option = document.createElement("option");
          option.value = "";
          option.textContent = "(No hay contratos vigentes)";
          option.disabled = true;
          contratoSelect.appendChild(option);
        }
        avisarOsDeGestiones(clienteId);
      } catch (error) {
        console.error("Error cargando contratos:", error);
        mostrarMensaje("No se pudieron cargar los contratos: " + error.message, "rojo");
      }
    }

    // Event listener para tipo de servicio
    tipoSelect.addEventListener("change", async function() {
      const tipo = tipoSelect.value;
      toggleVisitaBlock(tipo);

      if (requiereContrato(tipo)) {
        // Mostrar bloque de contrato
        contratoBlock.style.display = "block";
        
        // Por defecto: aplica contrato (checkbox desmarcado)
        contratoNoAplica.checked = false;
        contratoSelect.disabled = false;
        contratoSelect.required = true;
        contratoLabel.classList.add("req");
        contratoMotivoField.style.display = "none";
        contratoMotivo.required = false;
        contratoMotivo.value = "";
        
        // Cargar contratos si hay cliente seleccionado
        if (clienteSelect.value) {
          await cargarContratosDelCliente(clienteSelect.value);
        }
      } else {
        // Ocultar y limpiar bloque de contrato
        contratoBlock.style.display = "none";
        contratoSelect.value = "";
        contratoSelect.required = false;
        contratoLabel.classList.remove("req");
        contratoNoAplica.checked = false;
        contratoMotivo.value = "";
        contratoMotivo.required = false;
        contratoMotivoField.style.display = "none";
      }
    });
    
    // Event listener para cambio de cliente
    clienteSelect.addEventListener("change", async function() {
      // Si el tipo actual pide contrato, recargar los del cliente
      if (requiereContrato(tipoSelect.value) && clienteSelect.value) {
        contratoSelect.value = ""; // Limpiar selección previa
        await cargarContratosDelCliente(clienteSelect.value);
      }
    });

    // Elegir contrato fija el vendedor (el que lo elaboró).
    contratoSelect.addEventListener("change", () => {
      aplicarVendedorDelContrato();
      avisoSerialesSinCerrar(false);
      if (esProgramacion(tipoSelect.value) && _serialesSinCerrar.has(contratoSelect.value)) avisoSerialesSinCerrar(true);
    });
    
    // Event listener para checkbox "No aplica"
    contratoNoAplica.addEventListener("change", function() {
      if (contratoNoAplica.checked) {
        // No aplica contrato
        contratoSelect.disabled = true;
        contratoSelect.value = "";
        contratoSelect.required = false;
        contratoLabel.classList.remove("req");
        
        contratoMotivoField.style.display = "block";
        contratoMotivo.required = true;
      } else {
        // Sí aplica contrato
        contratoSelect.disabled = false;
        contratoSelect.required = true;
        contratoLabel.classList.add("req");
        
        contratoMotivoField.style.display = "none";
        contratoMotivo.value = "";
        contratoMotivo.required = false;
      }
    });
    
    function mostrarMensaje(texto, tipo = 'verde') {
      mensaje.textContent = texto;
      mensaje.style.display = 'block';
      if (tipo === 'verde') {
        mensaje.style.background = '#d4edda';
        mensaje.style.color = '#155724';
        mensaje.style.border = '2px solid #28a745';
      } else {
        mensaje.style.background = '#f8d7da';
        mensaje.style.color = '#721c24';
        mensaje.style.border = '2px solid #dc3545';
      }
    }

    function fechaBaseHoy() {
      const f = new Date();
      const p2 = (n) => String(n).padStart(2, '0');
      return `${f.getFullYear()}${p2(f.getMonth() + 1)}${p2(f.getDate())}`;
    }

    // Solo VISTA PREVIA (auditoría A5): el número REAL se reserva al guardar
    // con el contador atómico (contadores/ordenes_YYYYMMDD). Calcularlo aquí
    // con listAll() era un full-scan de la colección por cada alta, con
    // carrera de concurrencia (dos usuarios simultáneos → mismo número →
    // setOrder pisaba el doc) y tope de 99 órdenes/día por el slice(-2).
    async function generarNumeroOrden() {
      numeroInput.value = '';
      numeroInput.placeholder = `${fechaBaseHoy()}·· (se asigna al guardar)`;
      numeroInput.title = 'El correlativo definitivo se reserva al guardar la orden.';
    }

    // Catálogo en memoria + select filtrable (auditoría A6): ~2,000 opciones
    // en un select nativo sin búsqueda era el punto de captura más caro de
    // equivocarse — el cliente elegido contamina contrato, entrega y correo.
    // FilteredSelect (js/ui/filtered-select.js, 2026-09-08): la caja filtra
    // las opciones y con UNA sola la auto-selecciona y dispara change.
    let _clientesFS = null;

    async function cargarClientes() {
  // loadClientes lee de la caché local y solo va al servidor cada 5 min
  // (2026-09-30); listClientes({limit:2000}) bajaba los 457 clientes siempre.
  const docs = [...(await ClientesService.loadClientes()).values()];
  _clientesFS = FilteredSelect.montar({ select: clienteSelect, filtro: 'clienteFiltro', items: docs,
    id: (c) => c.id, label: (c) => c.nombre, placeholder: 'Seleccione un cliente' });
  clienteSelect.addEventListener("change", async () => {
  const clienteId = clienteSelect.value;
  if (!clienteId) return;

  try {
    const c = await ClientesService.getCliente(clienteId);
    if (c) {
      // Manda el contrato si ya hay uno elegido (su elaborador ES el vendedor
      // de la orden); el vendedor asignado del cliente es el respaldo, y hoy
      // está vacío en la mayoría de las fichas.
      const uidContrato = _vendedorPorContrato.get(contratoSelect.value) || "";
      await poblarVendedores(uidContrato || c.vendedor_asignado || "");
    }
  } catch (e) {
    console.error("Error cargando vendedor:", e);
  }
});

}




    async function cargarTiposDeServicio() {
      const snap = await EmpresaService.getDoc("tipo_de_servicio");
      if (snap) {
        const lista = snap.list || [];
        lista.forEach(nombre => {
          const option = document.createElement("option");
          option.value = nombre;
          option.textContent = nombre;
          tipoSelect.appendChild(option);
        });
      }
    }

   // Alta rápida de cliente con nombre + RUC (opcional) + correo (auditoría
   // UX 2026-09-28, 4.2 #14): el Modal.prompt de solo nombre dejaba fichas
   // sin RUC ni correo que luego trancaban el contrato y la factura. El RUC
   // va por partes (js/ui/rucInput.js), igual que la ficha del cliente.
   document.getElementById("crearCliente").addEventListener("click", async () => {
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[m]));
  const filtro = document.getElementById("clienteFiltro")?.value?.trim() || "";
  let rucW = null;
  const creado = await Modal.sheet({
    title: "Nuevo cliente",
    icon: "user-plus",
    size: "md",
    html: `
      <div class="form-field">
        <label class="form-label" for="ncNombre">Nombre o razón social <span class="req"></span></label>
        <input class="form-input" id="ncNombre" type="text" autocomplete="off" value="${esc(filtro)}">
        <span class="form-error-msg" data-nc-err="nombre"></span>
      </div>
      <div class="ruc-bloque" id="ncRucBloque" style="margin-bottom:0;">
        <div class="form-field ruc-campo">
          <span class="form-label" id="ncRucLabel">RUC / Cédula <small>(opcional)</small></span>
          <div data-ruc-widget role="group" aria-labelledby="ncRucLabel"></div>
          <input type="hidden" id="ruc">
          <input type="hidden" id="ruc_tipo">
          <span class="form-error-msg" data-ruc-msg>Completa el RUC.</span>
        </div>
        <div class="form-field ruc-dv">
          <label class="form-label" for="dv">DV</label>
          <input class="form-input" type="text" id="dv" inputmode="numeric" maxlength="2" autocomplete="off" style="font-family:var(--font-mono);">
        </div>
        <div class="ruc-estado" data-ruc-estado aria-live="polite"></div>
      </div>
      <div class="form-field">
        <label class="form-label" for="ncEmail">Correo <small>(opcional)</small></label>
        <input class="form-input" id="ncEmail" type="email" autocomplete="off" placeholder="facturacion@empresa.com">
        <span class="form-error-msg" data-nc-err="email"></span>
      </div>
      <p class="form-hint" style="margin:0;">El resto de la ficha (dirección, representante…) se completa luego en Clientes.</p>`,
    buttons: [
      { action: "cancelar", label: "Cancelar" },
      { action: "crear", label: "Crear cliente", primary: true, icon: "check" },
    ],
    onMount(root) {
      if (window.RucInput) {
        try { rucW = RucInput.montar(root.querySelector("#ncRucBloque")); } catch (e) { console.warn("RucInput:", e); }
      } else {
        root.querySelector("#ncRucBloque").hidden = true;
      }
      setTimeout(() => root.querySelector("#ncNombre")?.focus(), 30);
    },
    async onAction(action, root) {
      if (action !== "crear") return null;
      const marcar = (clave, texto) => {
        const span = root.querySelector(`[data-nc-err="${clave}"]`);
        if (span) { span.textContent = texto; span.closest(".form-field")?.classList.add("has-error"); }
      };
      root.querySelectorAll(".form-field.has-error").forEach(f => f.classList.remove("has-error"));
      const nombre = root.querySelector("#ncNombre").value.trim();
      const email = root.querySelector("#ncEmail").value.trim().toLowerCase();
      if (!nombre) { marcar("nombre", "Escribe el nombre del cliente."); return false; }
      if (/[\\/.#[\]$]/.test(nombre)) { marcar("nombre", "El nombre no puede llevar / . # [ ] $"); return false; }
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { marcar("email", "Ese correo no parece válido."); return false; }
      const probRuc = rucW ? rucW.problema() : null;
      if (probRuc) { Toast.show(probRuc, "bad"); return false; }

      const btn = root.querySelector('[data-sheet-action="crear"]');
      const r = await withBusy(btn, async () => {
        const raw = {
          nombre,
          email,
          ruc: root.querySelector("#ruc").value,
          ruc_tipo: root.querySelector("#ruc_tipo").value,
          dv: root.querySelector("#dv").value,
        };
        const cliente = ClientesService.buildClientePayload(raw, { user: window.currentUser || firebase.auth().currentUser, isCreate: true });
        if (cliente.rucdv_norm && cliente.dv_norm && await ClientesService.existsActiveByNorm("rucdv_norm", cliente.rucdv_norm)) {
          Toast.show("Ya existe un cliente con ese RUC + DV.", "bad"); return false;
        }
        if (cliente.ruc_norm && await ClientesService.existsActiveByNorm("ruc_norm", cliente.ruc_norm)) {
          Toast.show("Ya existe un cliente con ese RUC/Cédula.", "bad"); return false;
        }
        if (await ClientesService.existsActiveByNorm("nombre_norm", cliente.nombre_norm)) {
          marcar("nombre", "Ya existe un cliente con ese nombre: búscalo en la lista."); return false;
        }
        const id = await ClientesService.createCliente(cliente);
        return { id, nombre: cliente.nombre };
      }, { label: "Creando…", rethrow: false, mensajeError: "No se pudo crear el cliente" });
      return r && r.id ? r : false;
    },
  });
  if (!creado || !creado.id) return;

  Toast.show("Cliente registrado.", "ok");
  await cargarClientes();

  // Seleccionar automáticamente el recién creado
  const f = document.getElementById("clienteFiltro");
  if (f) f.value = "";
  if ([...clienteSelect.options].some(o => o.value === creado.id)) {
    clienteSelect.value = creado.id;
  } else {
    for (let i = 0; i < clienteSelect.options.length; i++) {
      if (clienteSelect.options[i].textContent === creado.nombre) { clienteSelect.selectedIndex = i; break; }
    }
  }
  clienteSelect.dispatchEvent(new Event("change"));
  clienteSelect.closest(".form-field")?.classList.remove("has-error");
});


    firebase.auth().onAuthStateChanged(async user => {
      if (!user) {
        Toast.show('No ha iniciado sesión. Redirigiendo al login...', 'bad');
        window.location.href = "../login.html";
      } else {
        window.currentUser = user;
        await cargarClientes();
        await cargarTiposDeServicio();
        await generarNumeroOrden();
        await aplicarPrefillDesdeParams();
      }
    });

    // Prefill "venta directa" (?origen=venta&factura=&seriales=) — CTA del
    // registro de venta en inventario/equipos.html. Al guardar, la orden nace
    // con esos equipos y el vínculo a la factura (ver submit).
    let prefillVenta = null;

    // Precarga desde query params (?cliente_id=&contrato_doc_id=&tipo=) — CTA
    // "Crear orden de programación" desde la lista de contratos (Fase D.2) y
    // CTA post-venta del pool de equipos (?origen=venta).
    // Solo prepara el formulario: crear la orden sigue siendo decisión humana.
    async function aplicarPrefillDesdeParams() {
      const p = new URLSearchParams(window.location.search);
      const cid           = p.get("cliente_id");
      const contratoDocId = p.get("contrato_doc_id");
      const tipo          = p.get("tipo");
      const origen        = p.get("origen");
      if (!cid && !tipo && !contratoDocId) return;

      if (cid && [...clienteSelect.options].some(o => o.value === cid)) {
        clienteSelect.value = cid;
        clienteSelect.dispatchEvent(new Event("change")); // carga el vendedor asignado
      }
      if (tipo) {
        // Las opciones vienen de empresa/tipo_de_servicio (con tildes); el
        // parámetro llega normalizado — matchear ambos normalizados.
        const opt = [...tipoSelect.options].find(o => normalizarTipo(o.value) === normalizarTipo(tipo));
        if (opt) tipoSelect.value = opt.value;
      }
      toggleVisitaBlock(tipoSelect.value);
      // Bloque de contrato: mismo setup que el change handler de tipo, pero en
      // línea para poder esperar la carga y preseleccionar el contrato.
      if (requiereContrato(tipoSelect.value)) {
        contratoBlock.style.display = "block";
        if (origen === "venta") {
          // Venta directa: sin contrato por definición — "No aplica" con el
          // motivo autollenado (editable). El change handler arma el resto.
          const factura = (p.get("factura") || "").trim();
          contratoNoAplica.checked = true;
          contratoNoAplica.dispatchEvent(new Event("change"));
          contratoMotivo.value = factura
            ? `Venta directa — factura QBO ${factura}` : "Venta directa";
          const seriales = (p.get("seriales") || "")
            .split(",").map(s => s.trim()).filter(Boolean);
          if (seriales.length) {
            prefillVenta = { factura, seriales };
            mostrarMensaje(`Orden desde venta directa: al guardar se agregarán ${seriales.length} equipo(s) vendidos (${seriales.join(", ")}).`);
          }
        } else {
          contratoNoAplica.checked = false;
          contratoSelect.disabled = false;
          contratoSelect.required = true;
          contratoLabel.classList.add("req");
          contratoMotivoField.style.display = "none";
          if (clienteSelect.value) await cargarContratosDelCliente(clienteSelect.value);
          if (contratoDocId && [...contratoSelect.options].some(o => o.value === contratoDocId)) {
            contratoSelect.value = contratoDocId;
            await aplicarVendedorDelContrato(); // el contrato precargado también trae su vendedor
          }
        }
      }
    }

    // Guard anti doble-submit (mismo patrón que agregar-equipo.js): dos clicks
    // rápidos hacían dos setOrder al MISMO id (pisándose el doc, con el log
    // CREAR duplicado) y encolaban DOS correos de notificación.
    let guardandoOrden = false;

    // Error de negocio JUNTO AL CAMPO (formato único): marca el .form-field,
    // enfoca, y además avisa por mensaje/toast como antes.
    function errorJuntoAlCampo(el, texto) {
      const campo = el.closest(".form-field");
      campo?.classList.add("has-error");
      // El texto va DENTRO del campo (auditoría UX 2026-09-28, 4.2 #14): en
      // #mensaje, al pie de un formulario largo, no se veía.
      if (campo) {
        let msg = campo.querySelector(".form-error-msg[data-no-err]");
        if (!msg) {
          msg = document.createElement("span");
          msg.className = "form-error-msg";
          msg.dataset.noErr = "1";
          campo.appendChild(msg);
        }
        msg.textContent = texto;
      }
      el.focus();
      el.scrollIntoView({ block: "center", behavior: "smooth" });
      mostrarMensaje(texto, "rojo");
    }

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (guardandoOrden) return;
      [visitaSitio, contratoSelect, contratoMotivo, clienteSelect, tipoSelect].forEach(el =>
        el.closest(".form-field")?.classList.remove("has-error"));
      if (!clienteSelect.value) {
        errorJuntoAlCampo(clienteSelect, "Selecciona un cliente (o créalo con el botón +).");
        return;
      }
      if (!tipoSelect.value) {
        errorJuntoAlCampo(tipoSelect, "Selecciona el tipo de servicio.");
        return;
      }

      // Validación específica para VISITA TECNICA
      if (esVisita(tipoSelect.value) && !visitaSitio.value.trim()) {
        errorJuntoAlCampo(visitaSitio, "Para VISITA TÉCNICA indica el sitio o la ubicación de la visita.");
        return;
      }

      // Validación para los tipos que van amarrados a un contrato
      if (requiereContrato(tipoSelect.value)) {
        if (!contratoNoAplica.checked) {
          // Debe tener contrato seleccionado
          if (!contratoSelect.value) {
            const t = esEntrada(tipoSelect.value) ? "ENTRADA" : "PROGRAMACIÓN";
            errorJuntoAlCampo(contratoSelect, `Para ${t} selecciona un contrato o marca 'No aplica'.`);
            return;
          }
          if (esProgramacion(tipoSelect.value) && _serialesSinCerrar.has(contratoSelect.value)) {
            avisoSerialesSinCerrar(true);
            return;
          }
        } else {
          // Debe tener motivo REAL (auditoría órdenes P2): con el campo libre
          // se colaban "n/a" y puntos — el motivo es lo único que explica por
          // qué una PROGRAMACIÓN/ENTRADA quedó fuera de contrato.
          if (contratoMotivo.value.trim().length < 10) {
            errorJuntoAlCampo(contratoMotivo, "Indica el motivo por el cual no aplica contrato (mínimo 10 caracteres).");
            return;
          }
        }
      }

      // Validaciones pasadas: candado puesto ANTES de la preparación async
      // (el prefill de venta puede tardar segundos y era la ventana del doble
      // click). Se libera solo si el guardado falla.
      guardandoOrden = true;
      const btnSubmitOrden = form.querySelector("button[type='submit']");
      if (btnSubmitOrden) btnSubmitOrden.disabled = true;

      // Venta directa no nace de una gestión: no hay nada que duplicar.
      if (esProgramacion(tipoSelect.value) && !prefillVenta && !(await confirmarOtraOs(clienteSelect.value))) {
        guardandoOrden = false;
        if (btnSubmitOrden) btnSubmitOrden.disabled = false;
        await avisarOsDeGestiones(clienteSelect.value);
        document.getElementById("gestionesOsHint")?.scrollIntoView({ block: "center", behavior: "smooth" });
        return;
      }

      // Correlativo REAL, reservado dentro del candado anti doble-submit:
      // transacción atómica + piso del día para sembrar el contador la
      // primera vez. String(seq).padStart(2) crece a 3 dígitos a partir de
      // la orden 100 — levanta el tope de 99/día sin cambiar el formato.
      let id;
      try {
        const fechaStr = fechaBaseHoy();
        let piso = 0;
        try { piso = await OrdenesService.maxSufijoOrdenDelDia(fechaStr); }
        catch (_) { /* piso 0: la reserva atómica garantiza unicidad igual */ }
        const seq = await OrdenesService.reservarNumeroOrden(fechaStr, piso);
        id = `${fechaStr}${String(seq).padStart(2, '0')}`;
        numeroInput.value = id;
      } catch (e) {
        console.error("No se pudo reservar el número de orden:", e);
        mostrarMensaje("No se pudo reservar el número de orden. Revisa la conexión e intenta de nuevo.", "rojo");
        guardandoOrden = false;
        if (btnSubmitOrden) btnSubmitOrden.disabled = false;
        return;
      }

      const cliente_id = clienteSelect.value;
      const cliente_nombre = clienteSelect.options[clienteSelect.selectedIndex]?.textContent || "";

      // Equipos de la venta directa (prefill ?origen=venta): la orden nace con
      // los seriales vendidos, con el modelo resuelto desde el pool. Accesorios
      // en falso y observaciones por defecto — editables en la orden después.
      const equiposVenta = [];
      const poolIdsVenta = [];
      if (prefillVenta) {
        for (const s of prefillVenta.seriales) {
          let unidad = null;
          try {
            const docs = await EquiposPoolService.findBySerial(s);
            // Con colisión de serial entre modelos, la unidad recién vendida
            // es la que está en estado 'vendido'.
            unidad = docs.find(d => d.estado === "vendido") || docs[0] || null;
          } catch (e) { console.warn("Pool no disponible para", s, e); }
          if (unidad) poolIdsVenta.push(unidad.id);
          equiposVenta.push(EquipoNormalize.normalize({
            id: crypto.randomUUID(),
            modelo_id: unidad?.modelo_id || "",
            modelo: unidad?.modelo_label || "",
            serial: s,
            numero_de_serie: s,
            bateria: false, clip: false, cargador: false,
            fuente: false, antena: false, cubrepolvo: false,
            observaciones: "sin observaciones",
          }));
        }
      }

        const data = {
          cliente_id,
          cliente_nombre,
          vendedor_asignado: document.getElementById("vendedor").value || "",
          tipo_de_servicio: tipoSelect.value,
          estado_reparacion: "POR ASIGNAR",
          fecha_creacion: firebase.firestore.FieldValue.serverTimestamp(),
          observaciones: document.getElementById("observaciones").value?.trim() || "",
          equipos: equiposVenta,
          creado_por_uid: window.currentUser?.uid || "",
          creado_por_email: window.currentUser?.email || "",
          eliminado: false,
          os_logs: firebase.firestore.FieldValue.arrayUnion({
            action: "CREAR",
            by: window.currentUser?.uid || ""
          })
        };
        
        // Datos de sitio solo si tipo = VISITA TECNICA
        if (esVisita(tipoSelect.value)) {
          data.visita = {
            sitio: visitaSitio.value.trim(),
            contacto_sitio: visitaContacto.value.trim() || null
          };
        }

        // El bloque de contrato se guarda para PROGRAMACIÓN y ENTRADA
        if (requiereContrato(tipoSelect.value)) {
          if (contratoNoAplica.checked) {
            // No aplica contrato
            data.contrato = {
              aplica: false,
              contrato_doc_id: null,
              contrato_id: null,
              motivo_no_aplica: contratoMotivo.value.trim()
            };
          } else {
            // Sí aplica contrato - obtener contrato_id del documento
            const contratoDocId = contratoSelect.value;
            let contratoId = null;
            
            try {
              const contratoDoc = await ContratosService.getContrato(contratoDocId);
              if (contratoDoc) {
                contratoId = contratoDoc.contrato_id || null;
              }
            } catch (error) {
              console.warn("No se pudo obtener contrato_id:", error);
            }
            
            data.contrato = {
              aplica: true,
              contrato_doc_id: contratoDocId,
              contrato_id: contratoId,
              motivo_no_aplica: null
            };
          }
        }

        // Vínculo con la venta directa que originó la orden (trazabilidad
        // factura QBO ↔ orden; el espejo en el pool se escribe tras guardar).
        if (prefillVenta) {
          data.origen_venta = {
            factura_qbo: prefillVenta.factura || null,
            seriales: prefillVenta.seriales,
          };
        }

      try {
        await OrdenesService.setOrder(id, data);

        // Amarre inverso: deja en cada unidad vendida el id de esta orden y una
        // línea en su kardex. Best-effort — si el rol no puede escribir el pool
        // (rules: puedeGestionarSeriales), la orden ya quedó creada igual.
        for (const poolId of poolIdsVenta) {
          try {
            await EquiposPoolService.vincularOrdenProgramacion(poolId, id, window.currentUser);
          } catch (e) { console.warn("No se pudo vincular la orden en el pool:", poolId, e); }
        }
        
        // ✅ Enviar notificación de orden creada. Destinatarios configurables
        // en empresa/config.mail_orden_creada_to (primero = to, resto = cc);
        // el literal es el fallback ante config vacía o Firestore caído.
try {
const destinos = (window.EMPRESA_CONFIG?.mail_orden_creada_to || []).filter(Boolean);
const to = destinos[0] || "tecnico@cecomunica.com";
const cc = destinos.slice(1);
// Nombre del vendedor y enlace directo a la orden (auditoría UX 2026-09-28,
// P0 #8): el select guarda el UID y el correo mostraba ese UID; el enlace
// iba a la bandeja sin ?orden= y había que buscarla a mano.
const vendUid = data.vendedor_asignado || "";
const vendNombre = vendUid
  ? (nombreVendedor(vendUid) || document.getElementById("vendedor")?.selectedOptions?.[0]?.textContent?.trim() || "")
  : "";
const vendTxt = vendNombre || (vendUid ? "Asignado (sin nombre en la ficha)" : "No asignado");
const enlaceOrden = `${window.location.origin}/ordenes/index.html?orden=${encodeURIComponent(id)}`;
const fechaCreacion = new Date().toLocaleString("es-PA", { timeZone: "America/Panama", dateStyle: "short", timeStyle: "short" });
const escMail = (v) => String(v ?? "").replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[m]));
await MailService.enqueue({
  to,
  ...(cc.length ? { cc } : {}),
  subject: `Nueva Orden Creada – ${id}`,
  text: `
Se ha creado una nueva Orden de Servicio.

📋 Orden: ${id}
👤 Cliente: ${cliente_nombre}
🧑‍💼 Vendedor: ${vendTxt}
🔧 Tipo de servicio: ${data.tipo_de_servicio}
📅 Fecha de creación: ${fechaCreacion}

${enlaceOrden}
  `.trim(),
  html: `
<p>Se ha creado una nueva <strong>Orden de Servicio</strong>.</p>
<ul>
  <li><strong>Orden:</strong> ${id}</li>
  <li><strong>Cliente:</strong> ${escMail(cliente_nombre)}</li>
  <li><strong>Vendedor:</strong> ${escMail(vendTxt)}</li>
  <li><strong>Tipo de servicio:</strong> ${data.tipo_de_servicio}</li>
  <li><strong>Fecha de creación:</strong> ${fechaCreacion}</li>
</ul>
<p><a href="${enlaceOrden}">Abrir la orden en la plataforma</a></p>
  `.trim(),
  createdAt: firebase.firestore.FieldValue.serverTimestamp()
});

  console.log("📧 Email de orden creada encolado a", to);
} catch (err) {
  console.error("❌ Error encolando email:", err);
}

        // Aterrizaje según lo que sigue (auditoría Q1): la orden nace sin
        // equipos y el redirect al index obligaba a buscarla, expandirla y
        // entrar a "+" (~4-5 interacciones extra en el flujo más repetido de
        // recepción). VISITA no lleva equipos y la venta directa ya los trae:
        // esas aterrizan en la orden dentro de la lista (?orden= la filtra).
        //
        // Con contrato vinculado los seriales YA están decididos en el contrato:
        // teclearlos uno por uno en agregar-equipo era volver a capturar lo que
        // el sistema ya sabe (observación de recepción, ago-2026 — por eso el
        // panel de "órdenes por crear" se usaba poco: la orden terminaba
        // creándose por el camino largo solo para llegar al batch). Esas
        // aterrizan en el batch, y la PROGRAMACIÓN además jala sola del contrato
        // (?jalar=contrato). En ENTRADA no se auto-jala: vuelve lo que el
        // cliente devuelve, que puede ser una parte del contrato — el botón
        // "Jalar del contrato" queda a un click.
        const conContrato = requiereContrato(tipoSelect.value)
          && !contratoNoAplica.checked && !!contratoSelect.value;
        let destino, aviso;
        if (conContrato) {
          const auto = esProgramacion(tipoSelect.value);
          destino = `nuevo-batch.html?orden_id=${encodeURIComponent(id)}${auto ? "&jalar=contrato" : ""}`;
          aviso = auto
            ? "Orden guardada. Abriendo la carga de equipos con los seriales del contrato…"
            : "Orden guardada. Abriendo la carga de equipos…";
        } else if (!prefillVenta && !esVisita(tipoSelect.value)) {
          // Una sola captura (auditoría UX 2026-09-28, 4.2 #16): antes
          // aterrizaba en agregar-equipo.html; ahora en el batch, que abre
          // con una fila lista para el primer serial.
          destino = `nuevo-batch.html?orden_id=${encodeURIComponent(id)}`;
          aviso = "Orden guardada. Abriendo la captura de equipos…";
        } else {
          destino = `index.html?orden=${encodeURIComponent(id)}`;
          aviso = "Orden guardada.";
        }
        mostrarMensaje(aviso);
        setTimeout(() => window.location.href = destino, 800);
      } catch (error) {
        mostrarMensaje("Error al guardar: " + error.message, "rojo");
        guardandoOrden = false;
        if (btnSubmitOrden) btnSubmitOrden.disabled = false;
      }
    });

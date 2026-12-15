// @ts-nocheck
// Nuevo batch de equipos — LA captura de equipos de una orden (auditoría UX
// 2026-09-28, 4.2 #16): antes había dos pantallas para lo mismo
// (agregar-equipo.html, un fieldset por radio, y este batch en tabla) con
// reglas distintas de dedup, aterrizaje y autocompletado. agregar-equipo.html
// quedó como redirección a esta página con los mismos parámetros.
// Siempre va asociada a una orden (?orden_id=…).
//
// Flujo:
//   • "Jalar desde POC" trae los seriales del cliente Y su modelo reconocido
//     automáticamente, una fila por equipo.
//   • "Agregar a la tabla" suma filas desde seriales pegados.
//   • Cada fila es editable (serial · modelo · accesorios con "Todos" ·
//     observaciones) y se puede duplicar N veces con el mismo modelo.
//   • Teclear o escanear un serial autocompleta el modelo desde el pool.
//   • "Guardar todos" agrega los equipos a la orden y aterriza en ella;
//     "Guardar y recibir" abre además el acuse de recepción (?recibir=1).

let modelos = [];

let ordenId = "";
let clienteId = "";
let clienteNombre = "";
// Estado + tipo de la orden: deciden si se ofrece "Guardar y recibir".
let ordenEstado = "";
let ordenTipo = "";
let contratoDocId = "";      // contrato vinculado a la orden (si aplica)
let contratoIdVisible = "";
// serialLower -> { serial, modelo, modelo_id } del contrato. Es la verdad del
// modelo por serial: la tabla la muestra por fila y avisa cuando no coincide.
let contratoSeriales = new Map();
// Gestión que creó la orden (aumento GA / reemplazo GR / demo GD). Sus seriales
// NO están en contratos/{id}/seriales (bodega los asigna en la gestión y en el
// pool), así que "Jalar del contrato" no los trae y la validación por fila los
// marcaría "fuera del contrato". La gestión es el amarre operativo de esa OS:
// se ofrece "Jalar de la gestión" y sus seriales entran al mapa de validación.
let gestionOrden = null;

// Seriales asignados por bodega en la gestión, con el modelo (misma lectura
// que el lote de POC, nuevo-batch.js del POC).
function serialesDeGestion(g) {
  if (!g) return [];
  const lista = g.tipo === "reemplazo"
    ? (g.items || []).map(it => ({ serial: it.serial_nuevo, modelo: it.modelo_nuevo || it.modelo_solicitado || it.modelo, modelo_id: it.modelo_id_nuevo || it.modelo_solicitado_id || it.modelo_id }))
    : ((g.tipo === "aumento" ? g.aumento?.seriales_asignados : g.demo?.seriales_asignados) || []);
  return lista
    .map(s => ({ serial: String(s.serial || "").trim(), modelo: s.modelo || "", modelo_id: s.modelo_id || "" }))
    .filter(s => s.serial);
}

function mezclarSerialesGestion(mapa) {
  for (const s of serialesDeGestion(gestionOrden)) {
    const k = ContratosService._serialKey(s.serial);
    if (!mapa.has(k)) mapa.set(k, s);
  }
  return mapa;
}

let filaSeq = 0;

// Escapes mínimos para inyectar valores de usuario en el markup de la fila.
const escAttr = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const escHtml = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const normName = (s) => FMT.normalizeNombre(s);   // core/formatting.js

const $ = (id) => document.getElementById(id);

// Tipos cuya recepción NO pasa por el mostrador (no se ofrece "Guardar y recibir").
function sinMostrador(tipo) {
  const t = String(tipo || "").toUpperCase().normalize("NFD").replace(new RegExp("[\\u0300-\\u036f]", "g"), "");
  return ["PROGRAMACION", "ENTRADA", "VISITA", "DEVOLUCION"].some(x => t.includes(x));
}

const ACCESORIOS = ["bateria", "clip", "cargador", "fuente", "antena", "cubrepolvo"];

// Accesorios marcados en una fila, como objeto {bateria:true, …}.
function accesoriosDeFila(tr) {
  const acc = {};
  ACCESORIOS.forEach(a => { acc[a] = !!tr.querySelector(`.${a}`)?.checked; });
  return acc;
}

// Modelo del pool para un serial reconocido (por id del catálogo o, si el
// pool solo trae la etiqueta, por nombre normalizado). Null si es ambiguo.
function modeloDelPool({ docs, unidad }) {
  const u = unidad || (Array.isArray(docs) && docs.length === 1 ? docs[0] : null);
  if (!u) return null;
  const porId = modelos.find(m => m.id === u.modelo_id);
  return porId || modelos.find(m => normName(m.nombre) === normName(u.modelo_label || u.modelo || "")) || null;
}

let _serialesContratoEnVuelo = null;

async function cargarModelos() {
  const raw = await ModelosService.getModelos();
  modelos = raw
    .map(m => ({ id: m.id, nombre: (m.modelo || m.nombre || "(sin nombre)").trim(), activo: m.activo !== false }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' }));
}

function modelOptionsHtml(selectedId = "") {
  // Un modelo retirado del catálogo (activo:false) no se ofrece; si la fila
  // ya lo trae, se queda como opción para no perder el dato.
  return `<option value="">Seleccione modelo</option>` +
    modelos.filter(m => m.activo !== false || m.id === selectedId).map(m => `<option value="${m.id}" ${m.id === selectedId ? 'selected' : ''}>${escHtml(m.nombre)}</option>`).join('');
}

async function cargarOrden(modelosEnVuelo = null) {
  ordenId = new URLSearchParams(window.location.search).get("orden_id") || "";
  if (!ordenId) {
    Toast.show("Falta el número de orden. Abre el batch desde una orden.", "bad");
    return;
  }
  $("ordenNumero").value = ordenId;

  const data = await OrdenesService.getOrder(ordenId);
  if (!data) {
    Toast.show("No se encontró la orden " + ordenId, "bad");
    return;
  }

  // Cliente, seriales del contrato y gestión solo dependen de la orden: salen
  // AL MISMO TIEMPO (2026-09-30), antes eran hasta 3 viajes en serie.
  const cdId = (data.contrato?.aplica && data.contrato?.contrato_doc_id) ? data.contrato.contrato_doc_id : "";
  const necesitaCliente = !(typeof data.cliente === "string" && data.cliente) && !data.cliente?.nombre && data.cliente_id;
  const clienteEnVuelo = necesitaCliente
    ? ClientesService.getCliente(data.cliente_id).catch(e => { console.error("Error cargando cliente:", e); return null; })
    : Promise.resolve(null);
  // Una sola lectura de los seriales del contrato: la usan el "Según el
  // contrato" por fila y el jalado (?jalar=contrato), que antes la repetía.
  _serialesContratoEnVuelo = cdId ? ContratosService.getSerialesManual(cdId) : null;
  if (_serialesContratoEnVuelo) _serialesContratoEnVuelo.catch(() => {});
  const gestionEnVuelo = data.gestion?.id
    ? firebase.firestore().collection("gestiones").doc(data.gestion.id).get()
    : null;
  if (gestionEnVuelo) gestionEnVuelo.catch(() => {});

  let nombreCliente = "";
  if (typeof data.cliente === "string" && data.cliente) {
    nombreCliente = data.cliente;
  } else if (data.cliente?.nombre) {
    nombreCliente = data.cliente.nombre;
  } else if (data.cliente_id) {
    const cli = await clienteEnVuelo;
    if (cli) nombreCliente = cli.nombre || "";
  }

  clienteNombre = nombreCliente;
  clienteId = data.cliente_id || "";
  $("cliente").value = nombreCliente || "—";
  ordenTipo = data.tipo_de_servicio || data.tipo || "";
  ordenEstado = String(data.estado_reparacion || "POR ASIGNAR").toUpperCase();
  $("tipo").value = ordenTipo;

  // "Guardar y recibir" (auditoría UX 2026-09-28, 4.2 #13) solo donde existe
  // el paso de recepción en mostrador: POR ASIGNAR y tipo que no arranca en
  // Asignar (PROGRAMACIÓN, ENTRADA, VISITA) ni es DEVOLUCIÓN (su recepción es
  // el check-in por serial). Misma regla que ?recibir=1 en ordenes-index.js.
  const btnRecibir = $("btnGuardarRecibir");
  if (btnRecibir) btnRecibir.hidden = sinMostrador(ordenTipo) || ordenEstado !== "POR ASIGNAR";

  // Orden con contrato vinculado (PROGRAMACIÓN) → ofrecer "Jalar del contrato".
  contratoDocId = (data.contrato?.aplica && data.contrato?.contrato_doc_id) ? data.contrato.contrato_doc_id : "";
  contratoIdVisible = data.contrato?.contrato_id || "";
  const btnContrato = $("btnJalarContrato");
  if (btnContrato && contratoDocId) btnContrato.style.display = "";

  // Seriales del contrato (serial -> modelo): permite mostrar "Según el contrato"
  // por fila y avisar de desajustes antes de guardar.
  if (contratoDocId) {
    try { contratoSeriales = await ContratosService.getModeloPorSerial(contratoDocId, _serialesContratoEnVuelo); }
    catch (e) { console.warn("No se pudieron cargar los seriales del contrato:", e); }
  }

  // Orden creada por una gestión → "Jalar de la gestión" y sus seriales
  // cuentan como "del contrato" en la validación por fila.
  if (data.gestion?.id) {
    try {
      const gs = await gestionEnVuelo;
      gestionOrden = gs.exists ? { id: gs.id, ...gs.data() } : null;
    } catch (e) { console.warn("No se pudo leer la gestión de la orden:", e); }
    if (gestionOrden && serialesDeGestion(gestionOrden).length) {
      mezclarSerialesGestion(contratoSeriales);
      const btnG = $("btnJalarGestion");
      if (btnG) {
        btnG.style.display = "";
        btnG.innerHTML = `<i data-lucide="git-branch"></i> Jalar de la gestión ${escHtml(gestionOrden.id)}`;
      }
    }
  }

  if (modelosEnVuelo) await modelosEnVuelo;
  // Modelo común (defaults para filas pegadas / "aplicar a todas").
  $("comunModelo").innerHTML = `<option value="">— Sin modelo —</option>` +
    modelos.filter(m => m.activo !== false).map(m => `<option value="${m.id}">${escHtml(m.nombre)}</option>`).join('');
}

// Conjunto de seriales (en minúsculas) ya presentes en la tabla, para deduplicar.
function serialesActuales() {
  const set = new Set();
  document.querySelectorAll("#filasBatch tr").forEach(tr => {
    const v = tr.querySelector(".serie")?.value.trim().toLowerCase();
    if (v) set.add(v);
  });
  return set;
}

// Retira las filas sin serial antes de una carga en bloque (pegar, duplicar
// con seriales, jalar del contrato/gestión/POC). La página abre con una fila
// en blanco para escanear; si recepción pega 75 seriales, esa fila quedaba de
// #1 vacía, el conteo llegaba a 76 y el guardado la rechazaba porque "Aplicar
// a todas" ya le había puesto modelo y observación (Brenda, 2026-10-06).
function quitarFilasSinSerial() {
  document.querySelectorAll("#filasBatch tr").forEach(tr => {
    if (!tr.querySelector(".serie")?.value.trim()) tr.remove();
  });
  renumber();
}

// `obsComun` marca que la observación de la fila la puso "Aplicar a todas" y no
// una mano — es lo que permite volver a aplicarla corregida sin borrar fila por
// fila (ver aplicarComunes).
function addRow({ serial = "", modeloId = "", accesorios = {}, observaciones = "", obsComun = false, focus = false } = {}) {
  const acc = accesorios || {};
  const id = `fila_${filaSeq++}`;
  const tr = document.createElement("tr");
  tr.id = id;
  tr.innerHTML = `
    <td class="batch-num"><span class="rowdot" title=""></span><span class="num"></span></td>
    <td><input type="text" class="serie table-input sm" value="${escAttr(serial)}" placeholder="Serial"></td>
    <td><select class="modelo table-select">${modelOptionsHtml(modeloId)}</select></td>
    <td class="contrato-cell"></td>
    <td>
      <div class="batch-acc">
        <label title="Marcar o desmarcar todos los accesorios de esta fila"><input type="checkbox" class="todos-accesorios" ${ACCESORIOS.every(a => acc[a]) ? 'checked' : ''}> <b>Todos</b></label>
        <label title="Batería"><input type="checkbox" class="bateria" ${acc.bateria ? 'checked' : ''}> Bat</label>
        <label title="Clip"><input type="checkbox" class="clip" ${acc.clip ? 'checked' : ''}> Clip</label>
        <label title="Cargador"><input type="checkbox" class="cargador" ${acc.cargador ? 'checked' : ''}> Carg</label>
        <label title="Fuente"><input type="checkbox" class="fuente" ${acc.fuente ? 'checked' : ''}> Fte</label>
        <label title="Antena"><input type="checkbox" class="antena" ${acc.antena ? 'checked' : ''}> Ant</label>
        <label title="Cubre Polvo"><input type="checkbox" class="cubrepolvo" ${acc.cubrepolvo ? 'checked' : ''}> CPolvo</label>
      </div>
    </td>
    <td><input type="text" class="observaciones table-input sm" value="${escAttr(observaciones)}" placeholder="Observaciones"></td>
    <td class="batch-acciones">
      <button type="button" class="btn btn-ghost btn-sm" title="Duplicar esta fila (mismo modelo, accesorios y observación)" onclick="duplicarFila(this)"><i data-lucide="copy"></i></button>
      <button type="button" class="btn btn-ghost btn-sm" title="Eliminar fila" onclick="eliminarFila(this)"><i data-lucide="trash-2"></i></button>
    </td>
  `;
  $("filasBatch").appendChild(tr);
  if (obsComun && observaciones) {
    const obsInput = tr.querySelector(".observaciones");
    if (obsInput) obsInput.dataset.comun = "1";
  }
  // "Todos" por fila (venía de agregar-equipo): marca/desmarca los seis y se
  // mantiene en sync cuando se toca uno suelto.
  const todos = tr.querySelector(".todos-accesorios");
  if (todos) {
    todos.addEventListener("change", function () {
      ACCESORIOS.forEach(a => { const c = tr.querySelector(`.${a}`); if (c) c.checked = this.checked; });
    });
    ACCESORIOS.forEach(a => tr.querySelector(`.${a}`)?.addEventListener("change", () => {
      todos.checked = ACCESORIOS.every(x => !!tr.querySelector(`.${x}`)?.checked);
    }));
  }
  // Iconos solo de esta fila: createIcons() sin root barría la página por
  // cada fila, O(n²) al jalar decenas de seriales (2026-09-30).
  if (window.Icons) Icons.pintar(tr); else if (typeof lucide !== 'undefined') lucide.createIcons({ root: tr });
  renumber();
  const serieInput = tr.querySelector(".serie");
  // SerialField: la validación viva de esta página era solo CONTRA EL CONTRATO;
  // el chip agrega la dimensión que faltaba — el estado en el pool (un serial
  // de otro cliente pasaba de largo aquí). onInfo autocompleta el modelo si la
  // fila no lo tiene (PLAN_CICLO_VIDA_EQUIPOS.md D.3; venía de agregar-equipo).
  if (serieInput && typeof SerialField !== 'undefined' && typeof EquiposPoolService !== 'undefined') {
    SerialField.adjuntar(serieInput, {
      clienteId: () => clienteId || null,
      modelo: () => {
        const sel = tr.querySelector('.modelo');
        const opt = sel?.selectedOptions?.[0];
        return (sel?.value && opt) ? { modelo_id: sel.value, modelo_label: opt.textContent || '' } : null;
      },
      onInfo: (info) => {
        const sel = tr.querySelector(".modelo");
        if (!sel || sel.value) return;
        const m = modeloDelPool(info || {});
        if (!m) return;
        sel.value = m.id;
        refrescarContrato();
        Toast.show(`Serial reconocido en el pool: ${m.nombre}.`, "ok");
      },
      onUsarModelo: (unidad) => {
        const sel = tr.querySelector(".modelo");
        const m = modeloDelPool({ unidad });
        if (!sel || !m) { Toast.show("Ese modelo no está en la lista: corrígelo a mano.", "warn"); return false; }
        sel.value = m.id;
        refrescarContrato();
        return true;
      },
    });
  }
  // Enter en el serial = fila nueva con el foco en su serial (o la siguiente
  // fila si ya existe). Es lo que manda un lector de barras al terminar de
  // leer; antes dejaba el cursor donde estaba y recepción tecleaba "Agregar
  // fila" por cada radio (auditoría de módulos 2026-09-30, 01 R5). Con el
  // serial vacío no hace nada: así no se crean filas en blanco por un Enter
  // de más.
  if (serieInput) {
    serieInput.addEventListener("keydown", (ev) => {
      if (ev.key !== "Enter" || ev.isComposing) return;
      ev.preventDefault();
      if (!serieInput.value.trim()) return;
      const siguiente = tr.nextElementSibling?.querySelector?.(".serie");
      if (siguiente) siguiente.focus();
      else addRow({ focus: true });
    });
  }
  if (focus) serieInput?.focus();
  return tr;
}

// ── Duplicar N filas del mismo modelo (venía de agregar-equipo) ───────────
// Toma modelo + accesorios + observación de UNA fila (la del botón, o la
// última) y crea una fila por serial pegado; sin seriales, crea N filas
// vacías con esos mismos valores para escanear uno por uno.
let _filaReferencia = null;

function abrirDuplicar(tr) {
  if (!tr) { Toast.show("Primero agrega y llena una fila para duplicar.", "warn"); return; }
  _filaReferencia = tr;
  const modeloId = tr.querySelector(".modelo")?.value || "";
  const nombre = modelos.find(m => m.id === modeloId)?.nombre || "sin modelo";
  const n = tr.querySelector(".batch-num .num")?.textContent || "";
  const info = $("dupInfo");
  if (info) info.textContent = `Se copiará el modelo (${nombre}), los accesorios y la observación de la fila ${n || "elegida"}. Pega un serial por línea, o indica cuántas filas vacías crear.`;
  const ta = $("dupSeriales");
  if (ta) ta.value = "";
  const cant = $("dupCantidad");
  if (cant) cant.value = "";
  if (typeof Modal !== "undefined" && Modal.open) Modal.open("overlayDuplicar");
  setTimeout(() => ta?.focus(), 50);
}

window.duplicarFila = (btn) => abrirDuplicar(btn?.closest("tr"));

window.abrirDuplicarMultiples = () => {
  const filas = document.querySelectorAll("#filasBatch tr");
  abrirDuplicar(filas.length ? filas[filas.length - 1] : null);
};

window.cerrarDuplicarMultiples = () => {
  if (typeof Modal !== "undefined" && Modal.close) Modal.close("overlayDuplicar");
  _filaReferencia = null;
};

window.aplicarDuplicarMultiples = () => {
  const ref = _filaReferencia;
  if (!ref) { Toast.show("No hay fila de referencia para duplicar.", "warn"); return; }
  const modeloId = ref.querySelector(".modelo")?.value || "";
  const accesorios = accesoriosDeFila(ref);
  const observaciones = (ref.querySelector(".observaciones")?.value || "").trim();

  const lineas = ($("dupSeriales")?.value || "").split("\n").map(s => s.trim()).filter(Boolean);
  const cantidad = Math.max(0, Math.min(200, parseInt($("dupCantidad")?.value || "0", 10) || 0));
  if (!lineas.length && !cantidad) { Toast.show("Pega al menos un serial o indica cuántas filas crear.", "warn"); return; }

  let agregados = 0, duplicados = 0;
  if (lineas.length) {
    quitarFilasSinSerial();
    const presentes = serialesActuales();
    lineas.forEach(serial => {
      const k = serial.toLowerCase();
      if (presentes.has(k)) { duplicados++; return; }
      presentes.add(k);
      addRow({ serial, modeloId, accesorios, observaciones });
      agregados++;
    });
  } else {
    for (let i = 0; i < cantidad; i++) addRow({ modeloId, accesorios, observaciones, focus: i === 0 });
    agregados = cantidad;
  }

  window.cerrarDuplicarMultiples();
  let msg = `${agregados} fila(s) duplicada(s).`;
  if (duplicados) msg += ` ${duplicados} serial(es) ya estaban en la tabla.`;
  Toast.show(msg, agregados ? "ok" : "warn");
};

window.eliminarFila = (btn) => {
  btn.closest("tr")?.remove();
  renumber();
};

function renumber() {
  const filas = document.querySelectorAll("#filasBatch tr");
  filas.forEach((tr, i) => { const n = tr.querySelector(".batch-num .num"); if (n) n.textContent = i + 1; });
  $("emptyBatch").style.display = filas.length ? "none" : "";
  $("tablaWrap").style.display = filas.length ? "" : "none";
  $("contadorBatch").textContent = filas.length ? `${filas.length} equipo(s)` : "";
  if (!filas.length) mostrarOrigenEquipos("");
  refrescarContrato();
}

// ── Validación visual contra el contrato ──────────────────────────────────
// El contrato define qué modelo es cada serial. Por fila mostramos ese modelo,
// marcamos el estado (coincide / variante X-vs-X-R / distinto / falta / fuera del
// contrato) y ofrecemos "usar" para corregir. Antes esto se corregía en silencio
// al guardar; ahora el técnico lo ve y decide.
const baseModelo = (s) => normName(s).replace(/-r$/, "").replace(/\s*pro$/, "").trim();

function modeloIdDeContrato(c) {
  if (!c) return "";
  const idsValidos = new Set(modelos.map(m => m.id));
  if (c.modelo_id && idsValidos.has(c.modelo_id)) return c.modelo_id;
  const porNombre = new Map(modelos.map(m => [normName(m.nombre), m.id]));
  return porNombre.get(normName(c.modelo || "")) || "";
}

function refrescarContrato() {
  const filas = Array.from(document.querySelectorAll("#filasBatch tr"));
  const hayContrato = contratoSeriales.size > 0;
  const btnUsar = `<button type="button" class="c-usar" title="Poner el modelo que dice el contrato" onclick="usarModeloContrato(this)">usar</button>`;
  let ok = 0, variante = 0, distinto = 0, sinModelo = 0, fuera = 0;

  filas.forEach(tr => {
    const serial   = (tr.querySelector(".serie")?.value || "").trim();
    const modeloId = tr.querySelector(".modelo")?.value || "";
    const celda = tr.querySelector(".contrato-cell");
    const dot   = tr.querySelector(".rowdot");
    const sel   = tr.querySelector(".modelo");
    tr.classList.remove("fila-warn", "fila-bad");
    if (sel) sel.classList.remove("falta");
    let estado = "", html = '<span class="c-muted">—</span>', titulo = "";

    if (!hayContrato)      { html = '<span class="c-muted">sin contrato</span>'; }
    else if (!serial)      { html = '<span class="c-muted">—</span>'; }
    else {
      const c = contratoSeriales.get(ContratosService._serialKey(serial));
      if (!c) {
        estado = "warn"; fuera++;
        html = '<span class="c-tag warn">no está en el contrato</span>';
        titulo = "Este serial no aparece en el contrato de la orden";
      } else {
        const nombreEsperado = escHtml(c.modelo || "");
        const esperado = modeloIdDeContrato(c);
        if (!modeloId) {
          estado = "bad"; sinModelo++;
          if (sel) sel.classList.add("falta");
          html = `<span class="c-val">${nombreEsperado}</span><span class="c-tag bad">falta</span>${btnUsar}`;
          titulo = "Sin modelo — el contrato dice " + (c.modelo || "");
        } else if (esperado && modeloId === esperado) {
          estado = "ok"; ok++;
          html = `<span class="c-val">${nombreEsperado}</span><span class="c-tag ok">coincide</span>`;
          titulo = "Coincide con el contrato";
        } else {
          const actual = modelos.find(m => m.id === modeloId)?.nombre || "";
          const esVar = baseModelo(actual) === baseModelo(c.modelo || "");
          if (esVar) { estado = "warn"; variante++; } else { estado = "bad"; distinto++; }
          html = `<span class="c-val">${nombreEsperado}</span>` +
                 `<span class="c-tag ${esVar ? "warn" : "bad"}">${esVar ? "variante" : "distinto"}</span>${btnUsar}`;
          titulo = esVar ? "Misma familia, distinta variante (X / X-R)" : "El contrato dice otro modelo";
        }
      }
    }

    if (celda) celda.innerHTML = html;
    if (dot) { dot.className = "rowdot" + (estado ? " " + estado : ""); dot.title = titulo; }
    if (estado === "warn") tr.classList.add("fila-warn");
    if (estado === "bad")  tr.classList.add("fila-bad");
  });

  const resumen = $("resumenContrato");
  if (resumen) {
    if (!hayContrato || !filas.length) resumen.innerHTML = "";
    else {
      const partes = [`<span class="c-pill ok">● ${ok} coinciden</span>`];
      if (variante)  partes.push(`<span class="c-pill warn">▲ ${variante} variante (X / X-R)</span>`);
      if (distinto)  partes.push(`<span class="c-pill bad">▲ ${distinto} modelo distinto</span>`);
      if (sinModelo) partes.push(`<span class="c-pill bad">▲ ${sinModelo} sin modelo</span>`);
      if (fuera)     partes.push(`<span class="c-pill warn">▲ ${fuera} fuera del contrato</span>`);
      resumen.innerHTML = partes.join("");
    }
  }
  const n = variante + distinto + sinModelo;
  const btnBulk = $("btnUsarContrato");
  if (btnBulk) {
    btnBulk.style.display = (hayContrato && n) ? "" : "none";
    btnBulk.innerHTML = `<i data-lucide="wand-2"></i> Usar los del contrato en los ${n} que no coinciden`;
    if (typeof lucide !== "undefined") lucide.createIcons();
  }
}

// Pone en la fila el modelo que dice el contrato para su serial.
window.usarModeloContrato = (btn) => {
  const tr = btn?.closest("tr");
  if (!tr) return;
  const serial = (tr.querySelector(".serie")?.value || "").trim();
  const id = modeloIdDeContrato(contratoSeriales.get(ContratosService._serialKey(serial)));
  if (!id) { Toast.show("El modelo que indica el contrato no está en el catálogo de modelos.", "warn"); return; }
  const sel = tr.querySelector(".modelo");
  if (sel) sel.value = id;
  refrescarContrato();
};

// Corrige de golpe todas las filas que no coinciden con el contrato.
window.usarContratoEnTodos = () => {
  let n = 0;
  document.querySelectorAll("#filasBatch tr").forEach(tr => {
    const serial = (tr.querySelector(".serie")?.value || "").trim();
    const id = modeloIdDeContrato(contratoSeriales.get(ContratosService._serialKey(serial)));
    const sel = tr.querySelector(".modelo");
    if (id && sel && sel.value !== id) { sel.value = id; n++; }
  });
  refrescarContrato();
  Toast.show(n ? `${n} modelo(s) ajustados al del contrato.` : "Todos ya coincidían con el contrato.", n ? "ok" : "warn");
};

window.agregarFila = () => addRow({ focus: true });

// Trae los seriales asignados al CONTRATO vinculado a la orden (subcolección
// contratos/{id}/seriales) — el caso típico de una orden de PROGRAMACIÓN para
// entrega: los seriales ya se eligieron en el contrato y aquí no se re-teclean.
// El modelo entra por modelo_id del contrato (misma FK del catálogo) o, en su
// defecto, por nombre normalizado.
//
// `auto` = la página se abrió con ?jalar=contrato (recién creada la orden de
// PROGRAMACIÓN): mismo jalado, pero sin gritar cuando no hay nada que traer —
// nadie pidió el jalado, la página se ofreció sola.
window.jalarSerialesDesdeContrato = async ({ auto = false } = {}) => {
  if (!contratoDocId) { Toast.show("La orden no tiene contrato vinculado.", "warn"); return; }
  const btn = $("btnJalarContrato");
  if (btn) btn.disabled = true;
  try {
    const seriales = await (_serialesContratoEnVuelo || ContratosService.getSerialesManual(contratoDocId));
    _serialesContratoEnVuelo = null; // un segundo clic relee (pudo cambiar)
    const conSerial = (seriales || []).filter(s => String(s.serial || "").trim());
    if (!conSerial.length) {
      Toast.show(auto
        ? "El contrato todavía no tiene seriales asignados: captura los equipos aquí."
        : "El contrato no tiene seriales asignados todavía.", "warn");
      return;
    }

    const modeloPorNombre = new Map(modelos.map(m => [normName(m.nombre), m.id]));
    const idsValidos = new Set(modelos.map(m => m.id));
    quitarFilasSinSerial();
    const presentes = serialesActuales();
    let agregados = 0, omitidos = 0;
    for (const s of conSerial) {
      const serial = String(s.serial).trim();
      const key = serial.toLowerCase();
      if (presentes.has(key)) { omitidos++; continue; }
      const modeloId = (s.modelo_id && idsValidos.has(s.modelo_id))
        ? s.modelo_id
        : (modeloPorNombre.get(normName(s.modelo || "")) || "");
      addRow({ serial, modeloId });
      presentes.add(key);
      agregados++;
    }
    if (agregados) mostrarOrigenEquipos(`Jalado del contrato${contratoIdVisible ? ` ${contratoIdVisible}` : ""}`);
    let msg = `${agregados} equipo(s) jalados del contrato${auto ? " — revisa y guarda" : ""}.`;
    if (omitidos) msg += ` ${omitidos} ya estaban en la tabla.`;
    Toast.show(agregados ? msg : "Esos seriales ya estaban en la tabla.", agregados ? "ok" : "warn");
  } catch (e) {
    console.error("Error jalando seriales del contrato:", e);
    Toast.show("No se pudieron traer los seriales del contrato.", "bad");
  } finally {
    if (btn) btn.disabled = false;
  }
};

// Trae a la tabla los seriales que bodega asignó en la gestión que creó la
// orden (con su modelo). Deduplica contra la tabla, igual que el contrato.
window.jalarSerialesDesdeGestion = async () => {
  const lista = serialesDeGestion(gestionOrden);
  if (!lista.length) { Toast.show("La gestión no tiene seriales asignados todavía.", "warn"); return; }
  const btn = $("btnJalarGestion");
  if (btn) btn.disabled = true;
  try {
    const modeloPorNombre = new Map(modelos.map(m => [normName(m.nombre), m.id]));
    const idsValidos = new Set(modelos.map(m => m.id));
    quitarFilasSinSerial();
    const presentes = serialesActuales();
    let agregados = 0, omitidos = 0;
    for (const s of lista) {
      const key = s.serial.toLowerCase();
      if (presentes.has(key)) { omitidos++; continue; }
      const modeloId = (s.modelo_id && idsValidos.has(s.modelo_id))
        ? s.modelo_id
        : (modeloPorNombre.get(normName(s.modelo || "")) || "");
      addRow({ serial: s.serial, modeloId });
      presentes.add(key);
      agregados++;
    }
    if (agregados) mostrarOrigenEquipos(`Jalado de la gestión ${gestionOrden.id}`);
    let msg = `${agregados} equipo(s) jalados de la gestión ${gestionOrden.id}.`;
    if (omitidos) msg += ` ${omitidos} ya estaban en la tabla.`;
    Toast.show(agregados ? msg : "Esos seriales ya estaban en la tabla.", agregados ? "ok" : "warn");
  } finally {
    if (btn) btn.disabled = false;
  }
};

// Enforcement del modelo del contrato: con una orden vinculada a contrato, el
// modelo de cada serial es el del contrato (contratos/{id}/seriales), no el que
// quedó en la tabla. Corrige por serial cualquier modelo que no coincida y
// devuelve los seriales que no pertenecen al contrato para avisar. Es la contra-
// parte del arreglo de POC: en ambos flujos el modelo se liga por serial, no por
// posición ni por elección manual suelta.
async function enforceContratoModelos() {
  if (!contratoDocId) return { corregidos: 0, fuera: [] };
  let mapa;
  try {
    mapa = await ContratosService.getModeloPorSerial(contratoDocId);
  } catch (e) {
    console.warn("No se pudo cargar el modelo por serial del contrato:", e);
    return { corregidos: 0, fuera: [] };
  }
  // Los seriales de la gestión que creó la orden (anexo GA) no están en el
  // contrato pero son suyos: no se avisan como ajenos.
  mezclarSerialesGestion(mapa);
  if (!mapa.size) return { corregidos: 0, fuera: [] };

  const modeloPorNombre = new Map(modelos.map(m => [normName(m.nombre), m.id]));
  const idsValidos = new Set(modelos.map(m => m.id));
  let corregidos = 0;
  const fuera = [];
  document.querySelectorAll("#filasBatch tr").forEach(tr => {
    const serial = tr.querySelector(".serie")?.value.trim();
    if (!serial) return;
    const c = mapa.get(ContratosService._serialKey(serial));
    if (!c) { fuera.push(serial); return; }
    const catId = (c.modelo_id && idsValidos.has(c.modelo_id))
      ? c.modelo_id
      : (modeloPorNombre.get(normName(c.modelo || "")) || "");
    const sel = tr.querySelector(".modelo");
    if (catId && sel && sel.value !== catId) { sel.value = catId; corregidos++; }
  });
  return { corregidos, fuera };
}

// Trae los seriales del cliente desde POC. Un cliente puede tener cientos de
// equipos acumulados de importaciones viejas, pero al crear una orden normalmente
// solo interesan los del ÚLTIMO batch importado. Por eso, en vez de volcar TODO,
// detecta los batches de importación (equipos creados en la misma sesión,
// agrupados por cercanía de `created_at`) y deja elegir cuál jalar — el último
// importado aparece primero. "Jalar todos" conserva el comportamiento anterior.
window.jalarSerialesDesdePoc = async () => {
  if (typeof PocService === "undefined") { Toast.show("POC no está disponible.", "bad"); return; }
  if (!clienteId && !clienteNombre) { Toast.show("La orden no tiene un cliente asociado para buscar en POC.", "warn"); return; }

  const btn = $("btnJalarPoc");
  if (btn) btn.disabled = true;
  try {
    let devices = await PocService.getByCliente({ clienteId, clienteNombre });
    devices = (devices || []).filter(d => d.deleted !== true && String(d.serial || "").trim());
    if (!devices.length) { Toast.show("No hay equipos en POC para este cliente.", "warn"); return; }

    const batches = agruparDevicesPorBatch(devices);

    // Un solo batch: no hay nada que elegir, jala directo.
    let seleccion, origen;
    if (batches.length <= 1) {
      seleccion = devices;
      origen = origenDeBatch(batches[0]);
    } else {
      const elegido = await abrirSelectorBatchPoc(batches, devices.length);
      if (elegido === null) return;                       // cancelado
      if (elegido === "__todos__") { seleccion = devices; origen = "todos los batches"; }
      else { seleccion = elegido.devices; origen = origenDeBatch(elegido); }
    }

    volcarDevicesEnTabla(seleccion, origen);
  } catch (e) {
    console.error("Error consultando POC:", e);
    Toast.show("No se pudo consultar POC.", "bad");
  } finally {
    if (btn) btn.disabled = false;
  }
};

// created_at (Firestore Timestamp | Date | epoch) → milisegundos. 0 si falta.
function deviceMillis(d) {
  const t = d?.created_at;
  if (!t) return 0;
  if (typeof t.toMillis === "function") return t.toMillis();
  if (typeof t.seconds === "number") return t.seconds * 1000;
  const n = new Date(t).getTime();
  return Number.isNaN(n) ? 0 : n;
}

// Detecta los "batches" de importación de un cliente agrupando los equipos por
// cercanía de `created_at`: los de una misma importación se crean en ráfaga
// (segundos), mientras que entre dos importaciones distintas hay horas o días de
// diferencia. Recorre los equipos del más nuevo al más viejo y abre un corte
// nuevo cuando el salto entre dos consecutivos supera BATCH_GAP_MS. Devuelve los
// batches del más reciente al más viejo, cada uno etiquetado con su fecha.
const BATCH_GAP_MS = 2 * 60 * 60 * 1000; // 2 h
function agruparDevicesPorBatch(devices) {
  const ordenados = devices
    .map(d => ({ d, ms: deviceMillis(d) }))
    .sort((a, b) => b.ms - a.ms);

  const batches = [];
  let actual = null;
  let prevMs = null;
  for (const { d, ms } of ordenados) {
    if (actual === null || (prevMs - ms) > BATCH_GAP_MS) {
      actual = { devices: [], maxTs: d.created_at || null };
      batches.push(actual);
    }
    actual.devices.push(d);
    prevMs = ms;
  }

  batches.forEach(b => { b.nombre = b.maxTs ? FMT.date(b.maxTs) : "Sin fecha"; });
  return batches;
}

// Descriptor legible del batch jalado (para la nota de origen). Vacío si no hay
// fecha utilizable; en ese caso la nota solo dirá "POC".
function origenDeBatch(batch) {
  const fecha = batch?.nombre && batch.nombre !== "Sin fecha" ? batch.nombre : "";
  return fecha ? `batch del ${fecha}` : "";
}

// Pinta (o esconde) la nota persistente de "de dónde se jalaron los equipos",
// análoga a la anotación de origen en contratos-seriales.
function mostrarOrigenEquipos(texto) {
  const el = $("origenEquipos");
  const txt = $("origenEquiposTexto");
  if (!el || !txt) return;
  if (texto) { txt.textContent = texto; el.style.display = ""; }
  else { el.style.display = "none"; }
}

// Vuelca una lista de devices POC en la tabla: una fila por equipo con su
// serial Y el modelo reconocido automáticamente. Deduplica contra la tabla.
function volcarDevicesEnTabla(devices, origen = "") {
  const modeloPorNombre = new Map(modelos.map(m => [normName(m.nombre), m.id]));
  if ((devices || []).some(d => String(d.serial || "").trim())) quitarFilasSinSerial();
  const yaPresentes = serialesActuales();

  let agregados = 0, reconocidos = 0, omitidos = 0;
  (devices || []).forEach(d => {
    const serial = String(d.serial || "").trim();
    if (!serial) return;
    if (yaPresentes.has(serial.toLowerCase())) { omitidos++; return; }
    const modeloId = modeloPorNombre.get(normName(d.modelo_label || d.modelo || "")) || "";
    if (modeloId) reconocidos++;
    addRow({ serial, modeloId });
    yaPresentes.add(serial.toLowerCase());
    agregados++;
  });

  // Nota persistente = solo el ORIGEN (de dónde se jaló). El conteo va en el
  // Toast: meterlo aquí choca con el contador del header tras un segundo jalado.
  if (agregados) {
    const partes = ["Jalado desde POC"];
    if (origen) partes.push(origen);
    mostrarOrigenEquipos(partes.join(" · "));
  }

  let msg = `${agregados} equipo(s) jalados desde POC · ${reconocidos} con modelo reconocido.`;
  if (omitidos) msg += ` ${omitidos} ya estaban en la tabla.`;
  Toast.show(agregados ? msg : "Esos seriales ya estaban en la tabla.", agregados ? "ok" : "warn");
}

// Modal para elegir el batch de importación a jalar. Resuelve con el batch
// elegido, la cadena "__todos__", o null si se cancela. Construido a mano (no hay
// picker de lista en Modal) siguiendo el patrón de Modal.confirm.
function abrirSelectorBatchPoc(batches, total) {
  const filas = batches.map((b, i) => `
    <button type="button" class="lote-item" data-idx="${i}">
      <span class="lote-nombre">${escHtml(b.nombre)}${i === 0 ? ' <span class="lote-badge">último</span>' : ''}</span>
      <span class="lote-meta">${b.devices.length} equipo(s)</span>
    </button>`).join("");
  return Modal.sheet({
    title: "Jalar equipos desde POC", icon: "download", size: "md",
    html: `<p style="margin:0 0 10px;font-size:var(--fs-body-s);color:var(--fg-3)">Elige el batch de importación a jalar. El último importado aparece primero; solo se jalarán los equipos de ese batch.</p>
      <div class="lote-list">${filas}</div>`,
    buttons: [{ action: "cancel", label: "Cancelar" }, { action: "todos", label: `Jalar todos (${total})` }],
    onMount: (root, api) => root.addEventListener("click", (e) => {
      const item = e.target.closest(".lote-item");
      if (item) api.close(batches[Number(item.dataset.idx)]);
    }),
    onAction: (a) => (a === "todos" ? "__todos__" : null),
  });
}

// Agrega filas desde el textarea de seriales pegados, aplicando los valores
// comunes (modelo / accesorios / observaciones) como defaults editables.
window.agregarDesdePegado = () => {
  const lineas = $("pegarSeriales").value.split("\n").map(s => s.trim()).filter(Boolean);
  if (!lineas.length) { Toast.show("Pega al menos un serial.", "warn"); return; }

  quitarFilasSinSerial();
  const yaPresentes = serialesActuales();
  const defaults = leerComunes();

  let agregados = 0, duplicados = 0;
  lineas.forEach(serial => {
    const k = serial.toLowerCase();
    if (yaPresentes.has(k)) { duplicados++; return; }
    yaPresentes.add(k);
    addRow({ serial, modeloId: defaults.modeloId, accesorios: defaults.accesorios, observaciones: defaults.observaciones, obsComun: true });
    agregados++;
  });

  $("pegarSeriales").value = "";
  let msg = `${agregados} fila(s) agregadas.`;
  if (duplicados) msg += ` ${duplicados} serial(es) duplicado(s) omitido(s).`;
  Toast.show(msg, agregados ? "ok" : "warn");
};

function leerComunes() {
  return {
    modeloId: $("comunModelo").value || "",
    accesorios: {
      bateria:  $("comunBateria").checked,
      clip:     $("comunClip").checked,
      cargador: $("comunCargador").checked,
      fuente:   $("comunFuente").checked,
      antena:   $("comunAntena").checked,
      cubrepolvo: $("comunCubrePolvo").checked,
    },
    observaciones: $("comunObs").value.trim(),
  };
}

// Aplica los valores comunes a las filas existentes:
//   • Modelo: solo a filas SIN modelo (respeta los reconocidos por POC/contrato).
//   • Accesorios: marca los seleccionados en todas las filas (no desmarca).
//   • Observaciones: a las filas vacías Y a las que ya traían la observación
//     común. Corregir la descripción y volver a aplicar obligaba antes a borrar
//     una por una las observaciones ya puestas (observación de recepción,
//     ago-2026): lo que la máquina escribió, la máquina lo reescribe; lo que se
//     escribió a mano en la fila no se pisa nunca (el input de la fila borra la
//     marca `data-comun`, ver init).
window.aplicarComunes = () => {
  const filas = document.querySelectorAll("#filasBatch tr");
  if (!filas.length) { Toast.show("No hay filas a las que aplicar.", "warn"); return; }

  const { modeloId, accesorios, observaciones } = leerComunes();
  let obsReescritas = 0, obsRespetadas = 0;
  filas.forEach(tr => {
    const sel = tr.querySelector(".modelo");
    if (modeloId && sel && !sel.value) sel.value = modeloId;
    if (accesorios.bateria)  tr.querySelector(".bateria").checked = true;
    if (accesorios.clip)     tr.querySelector(".clip").checked = true;
    if (accesorios.cargador) tr.querySelector(".cargador").checked = true;
    if (accesorios.fuente)   tr.querySelector(".fuente").checked = true;
    if (accesorios.antena)   tr.querySelector(".antena").checked = true;
    if (accesorios.cubrepolvo) tr.querySelector(".cubrepolvo").checked = true;
    const obs = tr.querySelector(".observaciones");
    // Vaciar el campo común no borra en masa lo ya escrito: para quitar una
    // observación se borra en su fila.
    if (!observaciones || !obs) return;
    const actual = obs.value.trim();
    if (!actual)                      { obs.value = observaciones; obs.dataset.comun = "1"; }
    else if (obs.dataset.comun === "1") {
      if (actual !== observaciones) obsReescritas++;
      obs.value = observaciones;
    }
    else obsRespetadas++;
  });

  const partes = [`Valores comunes aplicados a ${filas.length} fila(s).`];
  if (obsReescritas) partes.push(`${obsReescritas} observación(es) actualizada(s).`);
  if (obsRespetadas) partes.push(`${obsRespetadas} con observación propia sin tocar.`);
  Toast.show(partes.join(" "), "ok");
};

// Guard contra doble clic: guardar hace dos viajes a Firestore (leer la orden
// + escribir); cada clic extra en esa ventana re-anexaba las mismas filas
// (caso 2026071706 en agregar-equipo: 5 radios → 115 filas).
let guardandoBatch = false;

// `recibir` = "Guardar y recibir": aterriza en la bandeja con el acuse de
// recepción abierto (index.html?orden=<id>&recibir=1, ordenes-index.js).
window.guardarBatch = async ({ recibir = false, imprimir = false } = {}) => {
  if (!ordenId) { Toast.show("Falta el número de orden.", "bad"); return; }
  if (guardandoBatch) return;

  // "Guardar e imprimir" (2026-10-13): la pestaña de la hoja se abre AQUÍ,
  // dentro del clic, porque después de los await el navegador la bloquearía
  // como popup. Se le pone la URL cuando la orden ya tiene los equipos y se
  // cierra si el guardado no llega a término.
  const ventanaHoja = imprimir ? window.open('', '_blank') : null;
  if (ventanaHoja) {
    try { ventanaHoja.document.write('<p style="font:14px system-ui;padding:24px;">Preparando la orden para imprimir…</p>'); } catch { /* sin acceso: igual se navega */ }
  }
  const abandonar = () => { if (ventanaHoja) { try { ventanaHoja.close(); } catch { /* ya cerrada */ } } };

  // Con contrato vinculado, el modelo del contrato manda por serial: corrige en
  // la tabla cualquier modelo que no coincida y avisa de seriales ajenos ANTES
  // de leer las filas (así se guardan ya corregidas).
  if (contratoDocId) {
    const { corregidos, fuera } = await enforceContratoModelos();
    if (fuera.length) {
      const ok = await Modal.confirm({ title: "Seriales fuera del contrato", confirmLabel: "Continuar de todos modos", message:
        `Estos seriales NO están en el contrato vinculado a la orden: ${fuera.join(", ")}.<br><br>` +
        `Se guardarán con el modelo elegido en la tabla.` });
      if (!ok) { abandonar(); return; }
    }
    if (corregidos) Toast.show(`${corregidos} modelo(s) ajustados al del contrato.`, "ok");
  }

  const filas = Array.from(document.querySelectorAll("#filasBatch tr"));
  const nuevosEquipos = [];

  for (const tr of filas) {
    const serial = tr.querySelector(".serie").value.trim();
    const modeloId = tr.querySelector(".modelo").value;
    const bateria  = tr.querySelector(".bateria").checked;
    const clip     = tr.querySelector(".clip").checked;
    const cargador = tr.querySelector(".cargador").checked;
    const fuente   = tr.querySelector(".fuente").checked;
    const antena   = tr.querySelector(".antena").checked;
    const cubrepolvo = tr.querySelector(".cubrepolvo").checked;
    const observaciones = tr.querySelector(".observaciones").value.trim();

    // Fila totalmente vacía: se ignora.
    if (!serial && !modeloId && !bateria && !clip && !cargador && !fuente && !antena && !cubrepolvo && !observaciones) continue;

    // Una fila con datos pero sin serial no se puede guardar.
    if (!serial) {
      Toast.show("Hay una fila sin serial. Complétala o elimínala.", "warn");
      tr.querySelector(".serie")?.focus();
      abandonar();
      return;
    }

    nuevosEquipos.push(EquipoNormalize.normalize({
      id: crypto.randomUUID(),
      modelo_id: modeloId || "",
      modelo: modelos.find(m => m.id === modeloId)?.nombre || "",
      serial,
      // Alias de escritura mantenido mientras los lectores consolidan en `serial`.
      numero_de_serie: serial,
      bateria, clip, cargador, fuente, antena, cubrepolvo,
      observaciones: observaciones || "sin observaciones",
    }));
  }

  if (!nuevosEquipos.length) { Toast.show("Agrega al menos un equipo con serial.", "warn"); abandonar(); return; }

  // Los botones de guardar se trancan juntos.
  const botones = [$("btnGuardar"), $("btnGuardarRecibir"), $("btnGuardarImprimir")].filter(Boolean);
  const soltar = () => { guardandoBatch = false; botones.forEach(b => { b.disabled = false; }); };
  guardandoBatch = true;
  botones.forEach(b => { b.disabled = true; });
  try {
    const ordenData = await OrdenesService.getOrder(ordenId);
    if (!ordenData) { Toast.show("No se encontró la orden.", "bad"); soltar(); abandonar(); return; }
    const equiposExistentes = ordenData.equipos || [];

    // La tabla deduplica contra sí misma, pero no contra lo YA guardado en la
    // orden — un segundo guardado con las mismas filas duplicaría seriales.
    const presentesEnOrden = new Set(
      equiposExistentes
        .filter(e => !e.eliminado)
        .map(e => String(e.serial || e.numero_de_serie || "").trim().toLowerCase())
        .filter(Boolean)
    );
    const aGuardar = nuevosEquipos.filter(e => !presentesEnOrden.has(String(e.serial).trim().toLowerCase()));
    const omitidos = nuevosEquipos.length - aGuardar.length;

    if (!aGuardar.length) {
      Toast.show(`Esos ${omitidos} serial(es) ya están guardados en la orden — nada que agregar.`, "warn");
      soltar();
      abandonar();
      return;
    }

    await OrdenesService.updateOrder(ordenId, { equipos: [...equiposExistentes, ...aGuardar] });

    let msg = `✅ Se guardaron ${aGuardar.length} equipo(s) en la orden.`;
    if (omitidos) msg += ` ${omitidos} ya estaban guardados.`;
    Toast.show(msg, "ok");
    // La hoja de la orden, ya con los equipos, en la pestaña que se abrió al
    // clic. imprimir-orden.html la lee de Firestore por ?id=.
    if (ventanaHoja) {
      try {
        ventanaHoja.location.href = new URL(`imprimir-orden.html?id=${encodeURIComponent(ordenId)}&imprimir=1`, location.href).href;
        if (window.Uso) Uso.accion('ordenes.guardar-e-imprimir');
      } catch (e) { console.warn('[nuevo-batch] no se pudo abrir la hoja:', e); }
    }
    // Aterrizaje CON la orden a la vista (auditoría órdenes P1.9): ?orden= la
    // deja filtrada en la bandeja; &recibir=1 abre el acuse de recepción.
    const destino = `index.html?orden=${encodeURIComponent(ordenId)}` + (recibir ? "&recibir=1" : "");
    // Tras guardar la página redirige: los botones se quedan trancados.
    setTimeout(() => { window.location.href = destino; }, 600);
  } catch (e) {
    console.error("Error guardando batch:", e);
    Toast.show("No se pudieron guardar los equipos.", "bad");
    soltar();
    abandonar();
  }
};

function wireComunTodos() {
  const todos = $("comunTodos");
  if (!todos) return;
  todos.addEventListener("change", function () {
    ["comunBateria", "comunClip", "comunCargador", "comunFuente", "comunAntena", "comunCubrePolvo"]
      .forEach(idc => { const el = $(idc); if (el) el.checked = this.checked; });
  });
}

async function init() {
  try {
    // Modelos y orden en paralelo (2026-09-30); cargarOrden espera los
    // modelos solo donde los usa.
    const modelosEnVuelo = cargarModelos();
    modelosEnVuelo.catch(() => {});
    await cargarOrden(modelosEnVuelo);
    await modelosEnVuelo;
    wireComunTodos();
    // Editar el serial o el modelo revalida la fila contra el contrato.
    // Tocar a mano una observación la saca del control de "valores comunes"
    // (deja de re-escribirse al aplicar; ver aplicarComunes).
    const cuerpo = $("filasBatch");
    if (cuerpo) {
      cuerpo.addEventListener("input",  (e) => {
        if (e.target?.classList?.contains("observaciones")) delete e.target.dataset.comun;
        refrescarContrato();
      });
      cuerpo.addEventListener("change", () => refrescarContrato());
    }
    renumber();

    // Llegada desde "Guardar orden" con contrato vinculado: la tabla se llena
    // sola con los seriales del contrato. Es exactamente el click que recepción
    // daba siempre a continuación.
    const jalar = new URLSearchParams(window.location.search).get("jalar");
    if (jalar === "contrato" && contratoDocId) {
      await window.jalarSerialesDesdeContrato({ auto: true });
    }

    // Captura manual (lo que era agregar-equipo): sin contrato ni gestión de
    // donde jalar, la tabla abre con una fila lista para escanear el primer
    // serial. Con fuente de seriales se deja vacía para no estorbar al jalado.
    const hayFuente = !!contratoDocId || serialesDeGestion(gestionOrden).length > 0;
    if (!jalar && !hayFuente && !document.querySelectorAll("#filasBatch tr").length) {
      addRow({ focus: true });
    }
  } catch (error) {
    console.error("Error al iniciar la página:", error);
    Toast.show("Error al cargar la página.", "bad");
  }
}

firebase.auth().onAuthStateChanged(async (user) => {
  if (!user) {
    window.location.href = "/login.html";
  } else {
    await init();
  }
});

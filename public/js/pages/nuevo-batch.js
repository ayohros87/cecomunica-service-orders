// @ts-nocheck
    // ── Modelo por serial desde el CONTRATO (fuente de verdad) ──────────────
    // Antes el modelo entraba por POSICIÓN del archivo del vendedor
    // (detallesBatch[i]), lo que desalineaba serial↔modelo si el pegado no seguía
    // el orden exacto del archivo. Ahora, cuando el batch se vincula a un
    // contrato, el modelo de cada serial se resuelve POR SERIAL contra
    // contratos/{id}/seriales — así el modelo del contrato coincide siempre con
    // lo que se registra, sin importar el orden en que se peguen los seriales.
    let modeloById = new Map();              // modelo_id → { modelo, label }
    let modeloContratoPorSerial = new Map(); // serialNorm → { serial, modelo, modelo_id }

    // ── Detalle POR SERIAL (reemplazos, 2026-09-10) ────────────────────────
    // El archivo del vendedor casa POR POSICIÓN: detallesBatch[i] con la línea
    // i del pegado. Eso ya obliga a `alinearSerialesConJson`, y para un
    // reemplazo sería peor todavía —el nombre y los grupos de un radio caerían
    // sobre otro solo con reordenar el textarea, y aquí no hay archivo que
    // delate el cruce—. Cuando el detalle sale de la ficha del saliente, el
    // dueño del dato es ESTE mapa, indexado por el serial que ENTRA;
    // `detallesBatch` pasa a ser la vista posicional que se re-arma sola desde
    // aquí en cada render. Los objetos son los MISMOS (misma referencia), así
    // que editar los grupos en el preview escribe en los dos.
    let detallePorSerial = new Map();        // Serial.clave(entrante) → detalle
    let detalleFuente = '';                  // valor del select que llenó el mapa

    async function cargarModelosCatalogo() {
      try {
        const raw = await ModelosService.getModelos();
        modeloById = new Map((raw || []).map(m => {
          const modelo = (m.modelo || '').toString().trim();
          const marca  = (m.marca  || '').toString().trim();
          return [m.id, { modelo, label: `${marca} ${modelo}`.trim() || modelo }];
        }));
      } catch (e) {
        console.warn('[nuevo-batch] no se pudo cargar el catálogo de modelos:', e);
      }
    }

    // modelo_id (+ fallback de texto) → etiqueta completa "MARCA MODELO".
    function labelModelo(modeloId, modeloFallback) {
      const cat = modeloId ? modeloById.get(modeloId) : null;
      return cat ? cat.label : (modeloFallback || '');
    }

    // Carga el mapa serial→modelo del contrato elegido y pinta el preview. Se
    // llama al cambiar de contrato y (lazy) antes de guardar, para no depender de
    // que el usuario haya pulsado "Jalar seriales".
    // ── Consolas del contrato (recepción, 26-ago-2026) ──────────────────────
    // "Al cargar el archivo JSON el batch únicamente reconoce los 18 radios,
    // las 2 consolas no se reflejan". Y no se van a reflejar nunca: una consola
    // no tiene serial y en el contrato va como CARGO ("Consola" ×2), no como
    // equipo — no está en contratos/{id}/seriales ni en el archivo del
    // vendedor. Lo que sí se puede es avisar aquí, que es donde recepción se da
    // cuenta, y mandarla al alta que sí las crea.
    let contratosPorId = new Map();   // contrato_doc_id → doc del contrato

    function renderAvisoConsolas() {
      const caja = document.getElementById("avisoConsolas");
      if (!caja) return;
      const contratoDocId = document.getElementById("contratoJalar")?.value || "";
      const n = ConsolasContrato.contratadas(contratosPorId.get(contratoDocId));
      if (!n) { caja.hidden = true; caja.innerHTML = ""; return; }
      const clienteId = document.getElementById("cliente")?.value || "";
      const url = `nueva-consola.html?cliente_id=${encodeURIComponent(clienteId)}` +
        `&contrato_doc_id=${encodeURIComponent(contratoDocId)}`;
      caja.innerHTML = `Este contrato incluye <b>${n} consola(s)</b>. No entran en este lote: ` +
        `una consola no tiene serial ni modelo, va como cargo del contrato. ` +
        `<a href="${url}">Créalas aquí</a> cuando termines con los radios.`;
      caja.hidden = false;
    }

    // ── Gestiones como fuente de seriales (Brenda, recepción, 2026-09-08) ──
    // Un aumento (GA), reemplazo (GR) o demo (GD) del Centro crea la OS de
    // programación con los seriales que bodega asignó, pero esos seriales NO
    // entran a contratos/{id}/seriales: "Jalar" del contrato no los trae, y
    // una adenda a contrato en papel (Falcon) ni siquiera tiene contrato en el
    // sistema. La gestión es el amarre operativo (mismo criterio que la OS), así
    // que el select ofrece las gestiones del cliente con OS de programación y
    // "Jalar" trae sus seriales con el modelo que bodega asignó. El valor en el
    // select va con prefijo "g:" para distinguirlo de un contrato.
    let gestionesPorId = new Map();   // gestion_id → doc de la gestión
    const esValorGestion = (v) => typeof v === 'string' && v.startsWith('g:');
    const gestionDe = (v) => esValorGestion(v) ? gestionesPorId.get(v.slice(2)) : null;

    // `saliente` solo lo trae el reemplazo, y es la llave de todo lo de abajo:
    // el par entrante↔saliente ya está escrito en la gestión, así que el nombre,
    // los grupos y el GPS del radio nuevo se pueden jalar de la ficha POC del
    // radio al que sustituye, sin que nadie arme otro archivo.
    function serialesDeGestion(g) {
      if (!g) return [];
      const lista = g.tipo === 'reemplazo'
        ? (g.items || []).map(it => ({ serial: it.serial_nuevo, modelo: it.modelo_nuevo || it.modelo_solicitado || it.modelo, modelo_id: it.modelo_id_nuevo || it.modelo_solicitado_id || it.modelo_id, saliente: it.serial_saliente }))
        : ((g.tipo === 'aumento' ? g.aumento?.seriales_asignados : g.demo?.seriales_asignados) || []);
      return lista
        .map(s => ({ serial: String(s.serial || '').trim(), modelo: s.modelo || '', modelo_id: s.modelo_id || '', saliente: String(s.saliente || '').trim() }))
        .filter(s => s.serial);
    }

    // Pares entrante→saliente del reemplazo elegido (los que bodega ya asignó).
    // Vacío si la fuente no es una gestión de reemplazo.
    // También una renovación con radios que se reemplazan (ver más abajo).
    function paresReemplazo() {
      const valor = document.getElementById('contratoJalar')?.value || '';
      if (planRenovacionDe(valor)) return salientesDeRenovacion(valor).pares;
      const g = gestionDe(valor);
      if (!g || g.tipo !== 'reemplazo') return [];
      return serialesDeGestion(g).filter(s => s.saliente);
    }

    // ── Factura de venta directa como fuente (Brenda, 2026-10-08) ──
    // Un radio vendido por factura (sin contrato) no está en ningún contrato ni
    // gestión: recepción tecleaba serial y modelo y anotaba la factura en las
    // notas (Goly, factura 11076). Bodega ya dejó en el pool cada unidad vendida
    // con venta.factura y su modelo, así que el select ofrece las facturas del
    // cliente y "Jalar" trae serial + modelo. Valor con prefijo "v:".
    let ventasPorFactura = new Map();   // factura → { factura, pedido_id, seriales[] }
    const esValorVenta = (v) => typeof v === 'string' && v.startsWith('v:');
    const ventaDe = (v) => esValorVenta(v) ? ventasPorFactura.get(v.slice(2)) : null;
    // "11076" → "Factura 11076"; "FACTURA 10848" / "NO FISCAL 10959" quedan como vienen.
    const facturaLabel = (f) => /^\d/.test(String(f)) ? `Factura ${f}` : String(f);

    async function cargarVentasDelCliente(clienteId) {
      const snap = await firebase.firestore().collection('equipos_pool')
        .where('venta.cliente_id', '==', clienteId).limit(300).get();
      const map = new Map();
      snap.docs.map(d => d.data())
        .filter(p => p.estado === 'vendido' && String(p.venta?.factura || '').trim())
        .forEach(p => {
          const f = String(p.venta.factura).trim();
          if (!map.has(f)) map.set(f, { factura: f, pedido_id: p.venta.pedido_id || null, at: 0, seriales: [] });
          const v = map.get(f);
          const at = p.venta.at?.toMillis ? p.venta.at.toMillis() : 0;
          if (at > v.at) v.at = at;
          v.seriales.push({ serial: String(p.serial || '').trim(), modelo: p.modelo_label || '', modelo_id: p.modelo_id || '', en_poc: !!p.poc_device_id });
        });
      return map;
    }

    // Mapa serialNorm → { serial, modelo, modelo_id } de la fuente elegida:
    // contrato (subcolección seriales) o gestión (seriales asignados por bodega).
    async function mapaSerialesDe(valor) {
      if (!valor) return new Map();
      if (esValorVenta(valor)) {
        const map = new Map();
        for (const s of (ventaDe(valor)?.seriales || [])) if (s.serial) map.set(ContratosService._serialKey(s.serial), s);
        return map;
      }
      if (esValorGestion(valor)) {
        const map = new Map();
        for (const s of serialesDeGestion(gestionDe(valor))) map.set(ContratosService._serialKey(s.serial), s);
        return map;
      }
      // Renovación: los que CONTINÚAN están en el contrato (el plan los copia
      // a la subcolección) pero no se cambian ni se reprograman — ya tienen su
      // ficha en POC, y re-registrarlos les cambiaría el Unit ID. No entran.
      const map = await ContratosService.getModeloPorSerial(valor);
      const cont = continuanDeRenovacion(valor);
      if (cont.size) for (const k of [...map.keys()]) if (cont.has(k)) map.delete(k);
      return map;
    }

    // ── Renovación como fuente (Zuleika, 2026-10-21) ──────────────────────
    // Una renovación con plan por serial dice qué radios salen ('reemplaza'),
    // cuáles siguen ('continua') y, por diferencia con las líneas, cuántos
    // son nuevos de más. Los que entran se parean con los que salen POR
    // MODELO (el entrante declarado en el plan): antes de la entrega no hay
    // pareo serial a serial, y dos radios del mismo modelo recién sacados de
    // bodega son intercambiables. Lo que sobra es un radio NUEVO: no hay de
    // dónde copiar su programación, la tiene que enviar el vendedor.
    // Chip "Beta" de todo lo de programación en renovaciones (js/ui/beta.js).
    const betaChip = () => (typeof Beta !== 'undefined' ? Beta.chip('programacion_renovacion') : '');
    const FALTA_NUEVO = 'RADIO NUEVO — el vendedor debe enviar nombre, grupos y GPS';
    const FALTA_RELLENO = 'NO VENÍA EN EL ARCHIVO — pídele al vendedor nombre, grupos y GPS';

    function planRenovacionDe(valor) {
      const c = (!valor || esValorGestion(valor) || esValorVenta(valor)) ? null : contratosPorId.get(valor);
      return c?.transicion_plan?.nivel === 'serial' ? c.transicion_plan : null;
    }
    function continuanDeRenovacion(valor) {
      const plan = planRenovacionDe(valor);
      return new Set((plan?.unidades || []).filter(u => u.destino === 'continua')
        .map(u => ContratosService._serialKey(u.serial_norm || u.serial)).filter(Boolean));
    }
    const _claveMod = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/R$/, '');

    // { pares: [{serial, saliente}], nuevos: [serial] } de la renovación elegida.
    function salientesDeRenovacion(valor) {
      const plan = planRenovacionDe(valor);
      const salen = (plan?.unidades || []).filter(u => u.destino === 'reemplaza' && String(u.serial || '').trim())
        .map(u => ({ saliente: String(u.serial).trim(), id: u.reemplazo_modelo_id || u.modelo_id || '',
          txt: _claveMod(u.reemplazo_modelo || u.modelo), usado: false }));
      if (!salen.length) return { pares: [], nuevos: [] };
      const entran = [...modeloContratoPorSerial.values()].filter(v => String(v.serial || '').trim());
      const pares = [], sueltos = [];
      for (const e of entran) {                       // 1 · mismo modelo_id
        const s = salen.find(x => !x.usado && x.id && x.id === e.modelo_id);
        if (s) { s.usado = true; pares.push({ serial: e.serial, saliente: s.saliente }); } else sueltos.push(e);
      }
      const nuevos = [];
      for (const e of sueltos) {                      // 2 · mismo modelo por texto (-R tolerante)
        const t = _claveMod(labelModelo(e.modelo_id, e.modelo));
        const s = t && salen.find(x => !x.usado && x.txt && (x.txt === t || x.txt.includes(t) || t.includes(x.txt)));
        if (s) { s.usado = true; pares.push({ serial: e.serial, saliente: s.saliente }); } else nuevos.push(e.serial);
      }
      return { pares, nuevos };
    }

    async function cargarModeloContrato(contratoDocId) {
      renderAvisoConsolas();
      // Cambió la fuente: lo jalado del saliente anterior ya no aplica. (Se
      // compara contra la fuente que lo llenó para no soltarlo en la recarga
      // perezosa que hace el guardado con la MISMA fuente.)
      if (detalleFuente && detalleFuente !== (contratoDocId || '')) olvidarDetalleSaliente();
      modeloContratoPorSerial = await mapaSerialesDe(contratoDocId);
      // Al (re)vincular un contrato se recalcula qué modelos entran al lote:
      // manda el archivo del vendedor si ya está cargado.
      modelosSeleccionados = seleccionPorDefecto();
      refrescarPreviews();
      return modeloContratoPorSerial;
    }

    function renderPreviewContrato() {
      const cont = document.getElementById('previewContrato');
      if (!cont) return;
      if (!modeloContratoPorSerial.size) { cont.innerHTML = ''; return; }
      const esc = (s) => String(s ?? '').replace(/</g, '&lt;');
      const filas = Array.from(modeloContratoPorSerial.values())
        .map(v => `<tr><td>${esc(v.serial)}</td><td>${esc(labelModelo(v.modelo_id, v.modelo))}</td></tr>`)
        .join('');
      cont.innerHTML =
        `<table><thead><tr><th>Serial del contrato (${modeloContratoPorSerial.size})</th><th>Modelo</th></tr></thead><tbody>${filas}</tbody></table>`;
    }

    // Resuelve el modelo de un serial: PRIMERO el contrato (por serial,
    // autoritativo); si no está, el archivo del vendedor (posicional, como antes).
    function resolverModeloSerial(serial, detalle) {
      const c = modeloContratoPorSerial.get(ContratosService._serialKey(serial));
      if (c && (c.modelo_id || c.modelo)) {
        const label = labelModelo(c.modelo_id, c.modelo);
        return { modelo_id: c.modelo_id || null, modelo_label: label, modelo: label };
      }
      const label = detalle.modelo_label || detalle.modeloLabel || detalle.modelo || '';
      return { modelo_id: detalle.modelo_id || detalle.modeloId || null, modelo_label: label, modelo: label };
    }

    // Normaliza texto de modelo para comparar (minúsculas, espacios colapsados).
    // Los modelos son ASCII (HYTERA PNC360S-R, HYT-P50…), no hace falta quitar
    // acentos.
    function normModeloTxt(s) {
      return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
    }

    // modelo_id de una fila del archivo del vendedor: usa modelo_id si es válido;
    // si no, lo resuelve por etiqueta/nombre contra el catálogo.
    function resolverModeloIdJson(detalle) {
      if (detalle.modelo_id && modeloById.has(detalle.modelo_id)) return detalle.modelo_id;
      const txt = normModeloTxt(detalle.modelo_label || detalle.modeloLabel || detalle.modelo || '');
      if (!txt) return '';
      for (const [id, v] of modeloById) {
        if (normModeloTxt(v.label) === txt || normModeloTxt(v.modelo) === txt) return id;
      }
      return '';
    }

    // ── Filtro por modelo del contrato ───────────────────────────────────────
    // Un contrato casi nunca se carga entero a PoC. Gamboa ALQ20260806-02 tiene
    // 74 seriales (45 NX-420-R + 22 PNC360S-R + 7 NX-920-R) y el lote eran solo
    // los 22 PNC: "Jalar" traía los 74, el candado "filas del archivo ===
    // seriales pegados" bloqueaba el guardado, y la única salida era teclear los
    // seriales a mano — justo lo que ese candado vino a evitar. Ahora se eligen
    // los modelos a cargar y por defecto se toman los que trae el archivo del
    // vendedor, que ya dice exactamente qué se está creando (no hace falta una
    // lista fija de "modelos PoC", que habría que mantener a mano).
    let modelosSeleccionados = null;   // Set<modelo_id> · null = todos

    // Seriales del contrato agrupados por modelo, del grupo más grande al menor.
    function gruposModeloContrato() {
      const g = new Map();
      for (const v of modeloContratoPorSerial.values()) {
        const id = v.modelo_id || '';
        if (!g.has(id)) g.set(id, { id, label: labelModelo(v.modelo_id, v.modelo) || '(sin modelo)', seriales: [] });
        const s = String(v.serial || '').trim();
        if (s) g.get(id).seriales.push(s);
      }
      return [...g.values()].sort((a, b) => b.seriales.length - a.seriales.length);
    }

    function modeloSeleccionado(modeloId) {
      return !modelosSeleccionados || modelosSeleccionados.has(modeloId || '');
    }

    // modelo_id de los modelos que trae el archivo del vendedor — solo los que el
    // catálogo reconoce. Si no se resuelve ninguno se devuelve vacío y NO se
    // filtra nada (mismo comportamiento que antes del filtro).
    function modelosDelArchivo() {
      const s = new Set();
      // Las filas de relleno no son del archivo: no deciden qué modelos entran.
      (detallesBatch || []).filter(d => !d._relleno).forEach(d => { const id = resolverModeloIdJson(d); if (id) s.add(id); });
      return s;
    }

    // Selección por defecto al vincular un contrato: los modelos del archivo,
    // siempre que el contrato traiga alguno y quede algo que filtrar.
    function seleccionPorDefecto() {
      const grupos = gruposModeloContrato();
      if (grupos.length < 2) return null;
      const delArchivo = modelosDelArchivo();
      const cruce = grupos.filter(g => delArchivo.has(g.id));
      return (cruce.length && cruce.length < grupos.length) ? new Set(cruce.map(g => g.id)) : null;
    }

    // Chips "Modelos a cargar". Solo aparecen si el contrato tiene más de un
    // modelo — con uno solo no hay nada que elegir y serían ruido.
    function renderFiltroModelos() {
      const cont = document.getElementById('filtroModelos');
      if (!cont) return;
      const grupos = gruposModeloContrato();
      if (grupos.length < 2) { cont.innerHTML = ''; return; }
      const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
      const total = grupos.reduce((n, g) => n + g.seriales.length, 0);
      const elegidos = grupos.filter(g => modeloSeleccionado(g.id))
        .reduce((n, g) => n + g.seriales.length, 0);
      const chips = grupos.map(g => {
        const on = modeloSeleccionado(g.id);
        return `<button type="button" class="fm-chip${on ? ' on' : ''}" data-mid="${esc(g.id)}" ` +
          `aria-pressed="${on}" title="${on ? 'Sacar del lote' : 'Agregar al lote'} los ${g.seriales.length} ${esc(g.label)} del contrato">` +
          `${esc(g.label)} <b>${g.seriales.length}</b></button>`;
      }).join('');
      cont.innerHTML = `<div class="fm-wrap"><span class="fm-lbl">Modelos a cargar</span>${chips}` +
        `<span class="fm-tot">${elegidos} de ${total} seriales del contrato</span></div>`;
    }

    // Deja en el textarea exactamente los seriales del contrato de los modelos
    // elegidos. Los seriales que NO son del contrato (pegados a mano) se
    // conservan: el filtro solo manda sobre lo que vino del contrato.
    function sincronizarSerialesConFiltro() {
      const ta = document.getElementById('seriales');
      if (!ta || !modeloContratoPorSerial.size) return { agregados: 0, quitados: 0 };
      const actuales = ta.value.split('\n').map(s => s.trim()).filter(Boolean);
      const quedan = actuales.filter(s => {
        const c = modeloContratoPorSerial.get(ContratosService._serialKey(s));
        return !c || modeloSeleccionado(c.modelo_id);
      });
      const vistos = new Set(quedan.map(s => ContratosService._serialKey(s)));
      const nuevos = [];
      for (const v of modeloContratoPorSerial.values()) {
        const s = String(v.serial || '').trim();
        const k = ContratosService._serialKey(s);
        if (!s || vistos.has(k) || !modeloSeleccionado(v.modelo_id)) continue;
        nuevos.push(s); vistos.add(k);
      }
      ta.value = [...quedan, ...nuevos].join('\n');
      refrescarPreviews();
      return { agregados: nuevos.length, quitados: actuales.length - quedan.length };
    }

    // Click en un chip: enciende/apaga ese modelo y re-sincroniza el pegado.
    function alternarModeloFiltro(modeloId) {
      const grupos = gruposModeloContrato();
      if (grupos.length < 2) return;
      const sel = modelosSeleccionados ? new Set(modelosSeleccionados) : new Set(grupos.map(g => g.id));
      if (sel.has(modeloId)) sel.delete(modeloId); else sel.add(modeloId);
      if (!sel.size) { Toast.show('Deja al menos un modelo seleccionado.', 'warn'); return; }
      modelosSeleccionados = sel.size === grupos.length ? null : sel;
      const r = sincronizarSerialesConFiltro();
      const etiqueta = grupos.find(x => x.id === modeloId)?.label || '';
      Toast.show(r.quitados
        ? `${r.quitados} serial(es) ${etiqueta} fuera del lote.`
        : `${r.agregados} serial(es) ${etiqueta} agregados al lote.`, 'ok');
    }

    // Salida del candado de conteo (filas del archivo === seriales pegados): con
    // un contrato multi-modelo el desajuste suele ser exactamente eso — el
    // contrato entero contra un lote de un solo modelo. Se ofrece recortar a los
    // modelos del archivo, y SOLO si el recorte deja justo las filas del archivo;
    // si no cuadra, no hay nada que ofrecer y el candado bloquea como siempre.
    async function recortarAModelosDelArchivo() {
      if (!modeloContratoPorSerial.size || !detallesBatch?.length) return false;
      const delArchivo = modelosDelArchivo();
      if (!delArchivo.size) return false;
      const ta = document.getElementById('seriales');
      const actuales = ta.value.split('\n').map(s => s.trim()).filter(Boolean);
      const quedan = actuales.filter(s => {
        const c = modeloContratoPorSerial.get(ContratosService._serialKey(s));
        return !c || delArchivo.has(c.modelo_id || '');
      });
      const fuera = actuales.length - quedan.length;
      if (!fuera || quedan.length !== detallesBatch.length) return false;
      const nombres = [...delArchivo].map(id => modeloById.get(id)?.label || id).join(', ');
      const ok = await Modal.confirm({ title: 'Lote parcial', confirmLabel: `Crear solo ${quedan.length}`, message:
        `El contrato tiene ${actuales.length} seriales, pero el archivo del vendedor trae ${detallesBatch.length} equipos (${nombres}).<br><br>` +
        `¿Crear solo esos ${quedan.length} y dejar los otros ${fuera} fuera del lote?<br><br>` +
        `Los ${fuera} que quedan fuera NO se tocan: siguen en el contrato, solo no se crean en PoC ahora.` });
      if (!ok) return false;
      modelosSeleccionados = new Set(delArchivo);
      ta.value = quedan.join('\n');
      refrescarPreviews();
      return true;
    }

    // Reordena el textarea de seriales para que el MODELO de cada serial (según el
    // contrato) coincida, posición a posición, con el orden de modelos del archivo
    // del vendedor — así el nombre/GPS/grupos (que van por posición) caen sobre un
    // serial de su mismo modelo. Requiere archivo cargado + contrato vinculado (para
    // conocer el modelo de cada serial). Los seriales cuyo modelo no aparece en el
    // archivo (o sobrantes) quedan al final.
    function alinearSerialesConJson() {
      const ta = document.getElementById('seriales');
      if (!ta) return;
      const seriales = ta.value.split('\n').map(s => s.trim()).filter(Boolean);
      if (!detallesBatch?.length || !modeloContratoPorSerial.size || !seriales.length) return;

      const jsonIds = detallesBatch.map(resolverModeloIdJson);
      const pools = new Map();                 // modelo_id → [seriales], orden estable
      for (const s of seriales) {
        const mid = modeloContratoPorSerial.get(ContratosService._serialKey(s))?.modelo_id || '';
        if (!pools.has(mid)) pools.set(mid, []);
        pools.get(mid).push(s);
      }
      const nuevo = [];
      for (const mid of jsonIds) {
        const pool = pools.get(mid);
        if (pool && pool.length) nuevo.push(pool.shift());
      }
      const sobra = [];
      pools.forEach(arr => sobra.push(...arr));
      const resultado = [...nuevo, ...sobra];
      // Aviso visible cuando el orden cambió: antes el reordenamiento era
      // silencioso y el usuario no sabía por qué su lista quedó distinta.
      const movidos = resultado.filter((s, i) => s !== seriales[i]).length;
      ta.value = resultado.join('\n');
      if (movidos > 0 && typeof Toast !== 'undefined') {
        Toast.show(`Se reordenaron ${movidos} serial(es) para alinear cada uno con el modelo de su fila en el archivo del vendedor (revisa el preview).`, 'warn');
      }
    }

    // ── Jalar la configuración del radio SALIENTE ──────────────────────────
    // Un reemplazo no tiene archivo del vendedor: el radio nuevo hereda el
    // nombre, los grupos y el GPS del que sustituye, y ese dato ya está en POC
    // —en la ficha del saliente—. Antes había que armar un JSON a mano solo
    // para volver a teclear lo que el sistema ya sabía.
    //
    // Lo que NO se hereda (Alberto, 2026-09-10): el Unit ID (el lote sigue
    // asignando su propio consecutivo) y el SIM (puede cambiar; el SIM del
    // saliente se libera aparte, como en cualquier ficha que se cierra).

    // El detalle del serial que entra, creándolo vacío si no lo hay. Vacío es
    // una fila legítima: el saliente puede no tener ficha en POC, y recepción
    // la completa a mano en el preview. Se guarda en el mapa para que esas
    // ediciones sobrevivan al re-render.
    function detalleDeEntrante(serial) {
      const k = ContratosService._serialKey(serial);
      if (!k) return normalizarDetalleBatch({});
      let d = detallePorSerial.get(k);
      if (!d) {
        d = normalizarDetalleBatch({});
        d._sinSaliente = true;
        detallePorSerial.set(k, d);
      }
      // El modelo del radio que ENTRA lo manda el contrato o la gestión, nunca
      // la ficha del saliente (un reemplazo puede cambiar de modelo).
      const c = modeloContratoPorSerial.get(k);
      if (c) {
        const label = labelModelo(c.modelo_id, c.modelo);
        d.modelo_id = c.modelo_id || '';
        d.modelo_label = label;
        d.modelo = label;
      }
      return d;
    }

    // Re-arma la vista posicional desde el mapa, en el orden del textarea. Es
    // la contraparte de alinearSerialesConJson: allá se mueven los seriales
    // para alcanzar al archivo; aquí se mueve el detalle para alcanzar a los
    // seriales, que es lo correcto cuando cada detalle sabe a qué serial va.
    function realinearDetallesPorSerial() {
      if (!detallePorSerial.size) return;
      const seriales = document.getElementById('seriales').value.split('\n').map(s => s.trim()).filter(Boolean);
      detallesBatch = seriales.map(detalleDeEntrante);
    }

    // Archivo del vendedor PARCIAL (Alberto, 2026-10-21): agrega al final una
    // fila en blanco, marcada, por cada serial que el archivo no cubre, con el
    // modelo que el contrato dice de ese serial. Las alinea alinearSerialesConJson
    // con el resto; si después sobran (se quitaron seriales) se retiran solas.
    function completarFilasFaltantes() {
      if (detallePorSerial.size || !detallesBatch?.length) return 0;
      const seriales = document.getElementById('seriales').value.split('\n').map(s => s.trim()).filter(Boolean);
      const n = Math.max(0, seriales.length - detallesBatch.length);
      for (let i = detallesBatch.length; i < seriales.length; i++) {
        const c = modeloContratoPorSerial.get(ContratosService._serialKey(seriales[i]));
        const label = c ? labelModelo(c.modelo_id, c.modelo) : '';
        const d = normalizarDetalleBatch({ modelo_id: c?.modelo_id || '', modelo_label: label, cliente_id: detallesBatch[0]?.cliente_id || '' });
        d._relleno = true;
        d.falta = FALTA_RELLENO;
        detallesBatch.push(d);
      }
      if (n) refrescarPreviews();
      return n;
    }
    // ── Segundo archivo del vendedor para lo que falta (Alberto, 2026-10-21) ──
    // Con radios pendientes (marcados `falta` y todavía vacíos), un archivo o
    // lote nuevo del vendedor puede COMPLETAR solo esos en vez de reemplazar
    // el lote entero. Casa por modelo: el de cada fila pendiente es el que el
    // contrato dice de su serial (o el de la fila); las filas del archivo sin
    // modelo reconocible se toman en orden.
    function filasPorCompletar() {
      return (detallesBatch || []).map((d, i) => ({ d, i }))
        .filter(({ d }) => d.falta && !String(d.radio_name || '').trim() && !(d.grupos || []).length);
    }
    function completarConArchivo(data, origen) {
      if (detallePorSerial.size) realinearDetallesPorSerial();
      const seriales = document.getElementById('seriales').value.split('\n').map(s => s.trim()).filter(Boolean);
      const pend = filasPorCompletar().map(({ d, i }) => {
        const c = modeloContratoPorSerial.get(ContratosService._serialKey(seriales[i] || ''));
        return { d, mid: c?.modelo_id || resolverModeloIdJson(d) || '', ok: false };
      });
      const mids = data.map(f => resolverModeloIdJson(f));
      const usadas = new Set();
      const tomar = (p, cond) => {
        const j = data.findIndex((_, k) => !usadas.has(k) && cond(k));
        if (j < 0) return;
        const f = data[j];
        usadas.add(j);
        p.ok = true;
        p.d.radio_name = f.radio_name || '';
        p.d.gps = !!f.gps;
        p.d.grupos = Array.isArray(f.grupos) ? f.grupos.slice() : [];
        p.d.falta = `Completado con ${origen}`;
      };
      for (const p of pend) if (p.mid) tomar(p, k => mids[k] && mids[k] === p.mid);   // 1 · mismo modelo
      for (const p of pend) if (!p.ok) tomar(p, k => !mids[k]);                       // 2 · archivo sin modelo
      for (const p of pend) if (!p.ok && !p.mid) tomar(p, () => true);                // 3 · fila sin modelo
      const completados = pend.filter(p => p.ok).length;
      return { completados, siguen: pend.length - completados, sobran: data.length - usadas.size };
    }

    // Filas de relleno que ya no tienen serial (se quitaron del pegado).
    function soltarRellenoSobrante() {
      if (detallePorSerial.size || !detallesBatch?.length) return;
      const n = document.getElementById('seriales').value.split('\n').map(s => s.trim()).filter(Boolean).length;
      while (detallesBatch.length > n && detallesBatch[detallesBatch.length - 1]?._relleno) detallesBatch.pop();
    }

    // Suelta el detalle jalado cuando cambia la fuente (otro cliente, otro
    // contrato, otra gestión): el nombre de un radio de OTRO reemplazo no tiene
    // nada que hacer en este lote.
    function olvidarDetalleSaliente() {
      if (!detallePorSerial.size) return;
      detallePorSerial = new Map();
      detalleFuente = '';
      detallesBatch = [];
    }

    async function jalarConfigSalientes({ auto = false } = {}) {
      const pares = paresReemplazo();
      if (!pares.length) {
        if (!auto) Toast.show('Elige primero una gestión de REEMPLAZO con seriales asignados por bodega.', 'warn');
        return 0;
      }
      // En automático no se pisa un archivo del vendedor ya cargado.
      if (auto && detallesBatch?.length && !detallePorSerial.size) return 0;

      const selCliente = document.getElementById('cliente');
      const clienteId = selCliente?.value || '';
      const clienteNombre = (selCliente?.selectedOptions[0]?.textContent || '').trim();
      if (!clienteId && !clienteNombre) {
        if (!auto) Toast.show('Elige primero el cliente.', 'warn');
        return 0;
      }

      const btn = document.getElementById('btnJalarSaliente');
      if (btn) btn.disabled = true;
      try {
        const mapa = await PocService.configDelSaliente({
          clienteId, clienteNombre, salientes: pares.map(p => p.saliente), fresh: true,
        });

        let con = 0, sin = 0, cerradas = 0, ambiguas = 0;
        for (const p of pares) {
          const k = ContratosService._serialKey(p.serial);
          if (!k) continue;
          const cfg = mapa.get(Serial.clave(p.saliente)) || null;
          const d = normalizarDetalleBatch({
            radio_name: cfg?.radio_name || '',
            gps: cfg?.gps || false,
            grupos: cfg ? cfg.grupos.slice() : [],
          });
          d._saliente = p.saliente;
          d._salienteCfg = cfg;
          d._sinSaliente = !cfg;
          if (!cfg) d.falta = 'SIN FICHA DEL RADIO QUE SALE — el vendedor debe enviar nombre, grupos y GPS';
          detallePorSerial.set(k, d);
          if (cfg) { con++; if (cfg.cerrada) cerradas++; if (cfg.ambigua) ambiguas++; } else sin++;
        }
        // Renovación: los que entran sin saliente que les toque son radios
        // nuevos. Van en blanco y marcados; su programación la manda el vendedor.
        const nuevos = planRenovacionDe(document.getElementById('contratoJalar')?.value || '')
          ? salientesDeRenovacion(document.getElementById('contratoJalar').value).nuevos : [];
        for (const s of nuevos) {
          const k = ContratosService._serialKey(s);
          if (!k) continue;
          const d = normalizarDetalleBatch({});
          d._nuevo = true;
          d.falta = FALTA_NUEVO;
          detallePorSerial.set(k, d);
        }
        detalleFuente = document.getElementById('contratoJalar')?.value || '';
        // refrescarPreviews y no renderPreviewCombinado a secas: además de
        // realinear y pintar, RETIRA el preview simple del contrato — si no,
        // quedan las dos tablas una encima de la otra (visto en el emulador).
        refrescarPreviews();

        const partes = [`${con} radio(s) con la configuración de su saliente`];
        if (cerradas) partes.push(`${cerradas} de ficha ya cerrada`);
        if (ambiguas) partes.push(`${ambiguas} con más de una ficha viva (se tomó la más reciente)`);
        if (sin) partes.push(`${sin} sin ficha en POC — complétalos abajo`);
        if (nuevos.length) partes.push(`${nuevos.length} radio(s) nuevo(s) sin programación — el vendedor tiene que enviártela`);
        Toast.show(partes.join(' · ') + '.', (sin || nuevos.length) ? 'warn' : 'ok');
        return con;
      } catch (e) {
        console.error('[nuevo-batch] no se pudo jalar la configuración del saliente:', e);
        Toast.show('No se pudo leer la configuración de los radios salientes. Revisa tu conexión.', 'bad');
        return 0;
      } finally {
        if (btn) btn.disabled = false;
      }
    }

    // El botón solo existe para los reemplazos — en un contrato normal no hay
    // saliente del que copiar.
    function actualizarBotonSaliente() {
      const caja = document.getElementById('nbSalienteBox');
      if (!caja) return;
      const pares = paresReemplazo();
      caja.hidden = !pares.length;
      // El paso 1 se llama "Cargar el archivo del vendedor" y en un reemplazo
      // no hay archivo — decirlo en el encabezado evita que recepción lo busque.
      const nota = document.getElementById('nbPaso1Nota');
      const esRenovacion = !!planRenovacionDe(document.getElementById('contratoJalar')?.value || '');
      if (nota) nota.textContent = !pares.length ? ''
        : esRenovacion ? '— los que se reemplazan no necesitan archivo; los nuevos sí' : '— un reemplazo no necesita archivo';
      const btn = document.getElementById('btnJalarSaliente');
      if (btn) {
        btn.innerHTML = (detallePorSerial.size
          ? '<i data-lucide="refresh-cw"></i> Volver a jalar del saliente'
          : `<i data-lucide="copy"></i> Jalar nombre, grupos y GPS de ${pares.length} radio(s) saliente(s)`)
          + (esRenovacion ? betaChip() : '');
        if (window.lucide?.createIcons) { try { lucide.createIcons(); } catch (_) {} }
      }
    }

    // Catálogo de grupos del cliente (para sugerir al agregar y validar). Se carga
    // al elegir/auto-seleccionar el cliente. Puede quedar vacío (cliente sin
    // catálogo) — en ese caso las sugerencias salen solo de los grupos del lote.
    let catalogoGruposCliente = [];
    async function cargarCatalogoGrupos(clienteId) {
      catalogoGruposCliente = [];
      if (!clienteId) return;
      try {
        const cat = await PocService.getCatalogoGrupos(clienteId);
        if (Array.isArray(cat)) catalogoGruposCliente = cat;
      } catch (e) { console.warn('[nuevo-batch] no se pudo cargar el catálogo de grupos:', e); }
    }

    // Clave de modelo de una fila (para "aplicar a todo el modelo").
    function _modeloKeyDe(d) {
      return (d && d.modelo_id) ? d.modelo_id : normModeloTxt(d?.modelo_label || d?.modelo || '');
    }

    // Preview combinado y EDITABLE (lo que se creará): una fila por equipo del
    // archivo, con el serial ya alineado, nombre, modelo, GPS y GRUPOS editables.
    // Marca en rojo desalineación de modelo / serial faltante, y en ámbar las filas
    // SIN grupos. Recepción corrige aquí mismo antes de guardar (chips: agregar/
    // quitar; "a todo el modelo" copia los grupos de la fila a todas las de su
    // modelo — resuelve faltantes y limpia grupos corruptos de un golpe).
    function renderPreviewCombinado() {
      const preview = document.getElementById('previewVendedor');
      if (!preview) return;
      if (!detallesBatch?.length) { preview.innerHTML = ''; return; }
      const seriales = document.getElementById('seriales').value.split('\n').map(s => s.trim()).filter(Boolean);
      const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
      const escAttr = (s) => esc(s).replace(/"/g, '&quot;');
      // Cuántos equipos comparten cada modelo (para el botón "copiar a los N …").
      const conteoModelo = {};
      detallesBatch.forEach(d => { const k = _modeloKeyDe(d); conteoModelo[k] = (conteoModelo[k] || 0) + 1; });
      // Con detalle jalado del saliente se agrega la columna "Origen": de qué
      // radio salió el nombre y los grupos de cada fila. Sin ella, recepción
      // estaría revisando datos que aparecieron solos.
      // Las filas con `falta` (radio nuevo, o que no venía en un archivo
      // parcial) también la muestran: ahí dice qué hay que pedirle al vendedor.
      const conOrigen = detallePorSerial.size > 0 || detallesBatch.some(d => d.falta);
      let malCount = 0, faltan = 0, sinGrupos = 0, sinNombre = 0, sinFicha = 0, sinProgramacion = 0;
      const filas = detallesBatch.map((d, i) => {
        const serial = seriales[i] || '';
        if (!serial) faltan++;
        const c = serial ? modeloContratoPorSerial.get(ContratosService._serialKey(serial)) : null;
        const modeloLabel = c ? labelModelo(c.modelo_id, c.modelo) : (d.modelo_label || d.modelo || '—');
        const jsonId = resolverModeloIdJson(d);
        const mal = !!(c && jsonId && c.modelo_id !== jsonId);
        if (mal) malCount++;
        const grupos = Array.isArray(d.grupos) ? d.grupos : [];
        const vacio = grupos.length === 0;
        if (vacio) sinGrupos++;
        // Chips con tooltip (nombre completo) y texto truncado por CSS si es largo.
        const chips = grupos.map((g, gi) =>
          `<span class="gchip" title="${escAttr(g)}"><span class="gchip-txt">${esc(g)}</span>` +
          `<button type="button" class="gchip-x" title="Quitar grupo" onclick="grupoQuitar(${i},${gi})">×</button></span>`
        ).join('');
        const modeloCorto = esc(modeloLabel).replace('HYTERA ', '');
        const sameCount = conteoModelo[_modeloKeyDe(d)] || 1;
        // Control de agregar: input (Enter) + botón "+ agregar". Permite varios seguidos.
        const addCtrl =
          `<span class="gadd-wrap">` +
            `<input class="gadd" id="gadd-${i}" list="catalogoGruposList" placeholder="escribe o elige un grupo…" ` +
              `onkeydown="if(event.key==='Enter'){event.preventDefault();grupoAgregar(${i},this);}">` +
            `<button type="button" class="gadd-btn" title="Agregar el grupo escrito" ` +
              `onclick="grupoAgregar(${i},document.getElementById('gadd-${i}'))">+ agregar</button>` +
          `</span>`;
        // "Copiar a los N del modelo" — solo si la fila ya tiene grupos que copiar.
        const aplicarBtn = grupos.length
          ? `<button type="button" class="gaplicar" ` +
              `title="Copiar estos ${grupos.length} grupo(s) a los ${sameCount} equipos ${escAttr(modeloLabel)}" ` +
              `onclick="grupoAplicarModelo(${i})">⎘ copiar a los ${sameCount} ${modeloCorto}</button>`
          : '';
        const gruposCell =
          `<div class="grupos-edit">` +
            `<div class="gchips-row">${chips || '<span class="falta">— sin grupos —</span>'}</div>` +
            `<div class="gctrl-row">${addCtrl}${aplicarBtn}</div>` +
          `</div>`;

        if (!String(d.radio_name || '').trim()) sinNombre++;

        // De dónde salió lo de esta fila. `_saliente` sin `_salienteCfg` es el
        // caso a mirar: el radio que sale no tiene ficha en POC (nunca se
        // registró, o está con otro cliente) y no hay nada que copiar.
        let origenCell = '';
        const vacia = !String(d.radio_name || '').trim() && !grupos.length;
        if (d.falta && vacia) sinProgramacion++;
        if (conOrigen) {
          const sal = d._saliente || '';
          const cfg = d._salienteCfg || null;
          if (d.falta && !sal) {
            origenCell = `<td class="origen-cell"><span class="${vacia ? 'falta' : ''}">${esc(d.falta)}</span></td>`;
          } else if (sal && cfg) {
            const f = cfg.fecha ? cfg.fecha.toLocaleDateString('es-PA', { day: '2-digit', month: 'short' }) : '';
            const notas = [];
            if (cfg.cerrada) notas.push('ficha ya cerrada');
            if (cfg.ambigua) notas.push('tenía varias fichas vivas — se tomó la última');
            if (!notas.length && f) notas.push(`ficha del ${f}`);
            origenCell = `<td class="origen-cell"><span class="mono" title="Nombre, grupos y GPS copiados de la ficha POC de ${escAttr(sal)}">← ${esc(sal)}</span>` +
              (notas.length ? `<div class="origen-sub">${esc(notas.join(' · '))}</div>` : '') + `</td>`;
          } else if (sal) {
            sinFicha++;
            origenCell = `<td class="origen-cell"><span class="mono">← ${esc(sal)}</span>` +
              `<div class="origen-sub falta">sin ficha en POC — el vendedor debe enviar nombre, grupos y GPS</div></td>`;
          } else {
            origenCell = `<td class="origen-cell"><span class="falta">—</span></td>`;
          }
        }

        return `<tr class="${mal ? 'fila-mal' : ''}${vacio ? ' fila-sin-grupos' : ''}">
          <td>${i + 1}</td>
          <td class="mono" title="${escAttr(serial)}">${serial ? esc(serial) : '<span class="falta">— falta —</span>'}</td>
          ${origenCell}
          <td><input class="nb-nombre" type="text" value="${escAttr(d.radio_name || '')}" placeholder="nombre del radio"
                aria-label="Nombre del radio ${i + 1}" oninput="nombreEditar(${i}, this)"></td>
          <td class="modelo-cell" title="${escAttr(modeloLabel)}">${esc(modeloLabel)}</td>
          <td><input class="nb-gps" type="checkbox" ${d.gps ? 'checked' : ''}
                aria-label="GPS del radio ${i + 1}" onchange="gpsEditar(${i}, this)"></td>
          <td class="grupos-cell">${gruposCell}</td>
        </tr>`;
      }).join('');

      // Sugerencias del datalist = catálogo del cliente ∪ grupos ya usados en el lote.
      const usados = new Set(catalogoGruposCliente);
      detallesBatch.forEach(d => (d.grupos || []).forEach(g => usados.add(g)));
      const datalist = `<datalist id="catalogoGruposList">` +
        [...usados].map(g => `<option value="${escAttr(g)}">`).join('') + `</datalist>`;

      const problemas = [];
      if (malCount) problemas.push(`${malCount} sin cuadrar por modelo`);
      if (faltan)   problemas.push(`${faltan} sin serial`);
      if (sinFicha) problemas.push(`${sinFicha} sin ficha del saliente`);
      if (sinProgramacion) problemas.push(`${sinProgramacion} sin programación — el vendedor tiene que enviarla`);
      if (sinNombre) problemas.push(`${sinNombre} sin nombre`);
      if (sinGrupos) problemas.push(`${sinGrupos} sin grupos`);
      // Archivo PARCIAL: hay más seriales que filas. Recepción puede cargar el
      // lote completo agregando las filas que faltan en blanco (Alberto,
      // 2026-10-21); si en cambio sobran seriales, los quita del pegado.
      const sobran = detallePorSerial.size ? 0 : Math.max(0, seriales.length - detallesBatch.length);
      const avisoParcial = sobran
        ? `<div class="preview-aviso">${betaChip()} ⚠ El archivo trae ${detallesBatch.length} radio(s) y hay ${seriales.length} seriales: ` +
          `<b>${sobran} radio(s) no venían en el archivo</b>. ` +
          `<button type="button" class="gadd-btn" onclick="completarFilasFaltantes()">Agregar ${sobran === 1 ? 'la fila que falta' : `las ${sobran} filas que faltan`}</button> ` +
          `y llénalas con lo que te envíe el vendedor, o quita esos seriales del lote.</div>`
        : '';
      const aviso = avisoParcial + (problemas.length
        ? `<div class="preview-aviso">${sinProgramacion ? betaChip() + ' ' : ''}⚠ ${problemas.join(' · ')}. Corrige abajo antes de guardar — edita los grupos o usa "a todo el modelo" para copiarlos.</div>`
        : (sobran ? '' : `<div class="preview-ok">✅ ${detallesBatch.length} equipos · ${detallePorSerial.size ? 'configuración jalada de los salientes' : 'seriales alineados'} y grupos completos</div>`));
      // La tabla scrollea DENTRO de su caja: con la columna de origen y el
      // modelo sin partir, en pantalla angosta no debe empujar la página.
      preview.innerHTML = `${datalist}${aviso}<div id="previewPoolAviso"></div><div class="pv-scroll"><table>
        <thead><tr><th>#</th><th>Serial</th>${conOrigen ? `<th>${detallePorSerial.size ? 'Reemplaza a' : 'Programación'}</th>` : ''}<th>Nombre</th><th>Modelo</th><th>GPS</th><th>Grupos (editables)</th></tr></thead>
        <tbody>${filas}</tbody></table></div>`;
      avisarSerialesAjenos(seriales);
    }

    // Aviso de seriales AJENOS (auditoría 2026-08-04, R3). Este es el único
    // punto de captura masiva sin ninguna señal del pool, y es donde más ha
    // costado: un serial de otro cliente pegado en el lote crea un device POC
    // a nombre equivocado (incidentes Sociedad Israelita / Municipio). El
    // modelo lo sigue mandando el CONTRATO —esa regla no cambia—; esto solo
    // añade "ojo, este radio figura con otro cliente". Best-effort y asíncrono:
    // si el pool no está o la consulta falla, el preview queda igual que antes.
    async function avisarSerialesAjenos(seriales) {
      const caja = document.getElementById('previewPoolAviso');
      if (!caja || typeof EquiposPoolService === 'undefined') return;
      const clienteId = document.getElementById('cliente')?.value || '';
      if (!clienteId) return;

      const norms = [...new Set((seriales || [])
        .map(s => EquiposPoolService.normalizarSerial(s))
        .filter(n => n && EquiposPoolService.esSerialValido(n)))];
      if (!norms.length) { caja.innerHTML = ''; return; }

      const docs = [];
      try {
        const db = firebase.firestore();
        for (let i = 0; i < norms.length; i += 10) {
          const snap = await db.collection('equipos_pool')
            .where('serial_norm', 'in', norms.slice(i, i + 10)).get();
          snap.docs.forEach(d => docs.push(d.data()));
        }
      } catch (e) { return; }

      const ajenos = docs.filter(d => d.asignacion?.cliente_id
        && d.asignacion.cliente_id !== clienteId);
      if (!ajenos.length) { caja.innerHTML = ''; return; }

      const esc2 = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
      const filasAj = ajenos.slice(0, 12).map(d => `
        <li style="margin:2px 0;">
          <a href="#" data-ficha="${esc2(d.serial || d.serial_norm)}" style="font-family:var(--font-mono,monospace);color:inherit;">${esc2(d.serial || d.serial_norm)}</a>
          — figura con <b>${esc2(d.asignacion.cliente_nombre || 'otro cliente')}</b>
        </li>`).join('');
      caja.innerHTML = `
        <div class="preview-aviso" style="text-align:left;">
          ⚠ ${ajenos.length} serial(es) de este lote figuran en el inventario con OTRO cliente.
          Verifica que no se hayan colado radios ajenos antes de guardar.
          <ul style="margin:6px 0 0; padding-left:18px;">${filasAj}</ul>
          ${ajenos.length > 12 ? `<div style="margin-top:4px;">…y ${ajenos.length - 12} más.</div>` : ''}
        </div>`;
      caja.onclick = (ev) => {
        const a = ev.target.closest('[data-ficha]');
        if (!a) return;
        ev.preventDefault();
        window.EquipoFicha?.abrir(a.getAttribute('data-ficha'));
      };
    }

    // ── Edición de nombre y GPS en el preview ────────────────────────────────
    // Antes solo los grupos se podían corregir aquí: el nombre y el GPS venían
    // del archivo del vendedor y se arreglaban en el archivo. En un reemplazo
    // no hay archivo —el dato sale de la ficha del saliente, y a veces no hay
    // ficha— así que tiene que poderse escribir en la tabla.
    // Sin re-render: un re-render en cada tecla se come el foco.
    function nombreEditar(i, el) {
      if (!detallesBatch[i]) return;
      detallesBatch[i].radio_name = el.value;
    }
    function gpsEditar(i, el) {
      if (!detallesBatch[i]) return;
      detallesBatch[i].gps = !!el.checked;
    }

    // ── Edición de grupos en el preview (global para los onclick inline) ──────
    function grupoQuitar(i, gi) {
      const arr = detallesBatch[i] && detallesBatch[i].grupos;
      if (Array.isArray(arr)) { arr.splice(gi, 1); renderPreviewCombinado(); }
    }
    function grupoAgregar(i, inputEl) {
      const val = (inputEl && inputEl.value || '').trim();
      if (!val || !detallesBatch[i]) { if (inputEl) inputEl.focus(); return; }
      if (!Array.isArray(detallesBatch[i].grupos)) detallesBatch[i].grupos = [];
      const arr = detallesBatch[i].grupos;
      const norm = FMT.normalize(val);
      if (!arr.some(g => FMT.normalize(g) === norm)) arr.push(val);
      renderPreviewCombinado();
      // Re-enfoca (y limpia) el mismo input para poder agregar VARIOS grupos seguidos
      // sin volver a hacer clic — el re-render recrea el input, así que hay que
      // volver a enfocarlo por id.
      const inp = document.getElementById('gadd-' + i);
      if (inp) { inp.value = ''; inp.focus(); }
    }
    function grupoAplicarModelo(i) {
      const src = detallesBatch[i];
      if (!src) return;
      const key = _modeloKeyDe(src);
      const grupos = (Array.isArray(src.grupos) ? src.grupos : []).slice();
      let n = 0;
      detallesBatch.forEach(d => { if (_modeloKeyDe(d) === key) { d.grupos = grupos.slice(); n++; } });
      renderPreviewCombinado();
      Toast.show(`Grupos aplicados a ${n} equipo(s) ${src.modelo_label || src.modelo || ''}.`, 'ok');
    }

    // Orquesta los previews: con archivo cargado, alinea los seriales y muestra el
    // combinado (ocultando el simple del contrato); si solo hay contrato, muestra
    // el simple serial→modelo.
    function refrescarPreviews() {
      const pc = document.getElementById('previewContrato');
      // Sin contrato vinculado no hay modelos que elegir: la selección se suelta
      // para que el próximo contrato arranque con su propio criterio.
      if (!modeloContratoPorSerial.size) modelosSeleccionados = null;
      renderFiltroModelos();
      renderAvisoConsolas();   // el contrato pudo cambiar (o restaurarse) sin pasar por cargarModeloContrato
      actualizarBotonSaliente();
      // Con detalle por serial no se reordena nada: cada fila sabe a qué serial
      // va, así que se re-arma la vista en el orden que tenga el pegado.
      if (detallePorSerial.size) realinearDetallesPorSerial();
      soltarRellenoSobrante();
      if (detallesBatch?.length) {
        if (!detallePorSerial.size) alinearSerialesConJson();
        renderPreviewCombinado();
        if (pc) pc.innerHTML = '';
      } else {
        renderPreviewContrato();
        const pv = document.getElementById('previewVendedor');
        if (pv) pv.innerHTML = '';
      }
      actualizarAvisoSinContrato();
    }

    // Aviso NON-BLOCKING: hay material para crear equipos (seriales pegados o
    // archivo cargado) pero ningún contrato vinculado — quedarían sin ancla al
    // contrato/pool y con el modelo posicional del archivo. No bloquea: un lote
    // sin contrato es legítimo (demos, préstamos), solo se advierte.
    function actualizarAvisoSinContrato() {
      const aviso = document.getElementById('avisoSinContrato');
      if (!aviso) return;
      const sel = document.getElementById('contratoJalar');
      const sinContrato = !sel?.value;
      const hayMaterial = !!document.getElementById('seriales')?.value.trim() || !!detallesBatch?.length;
      aviso.hidden = !(sinContrato && hayMaterial);
      // Si el cliente TIENE contratos vigentes y ninguno está elegido, casi
      // siempre es un olvido y no un lote suelto legítimo — el aviso lo dice
      // con el número de opciones disponibles. Sigue sin bloquear el guardado.
      const disponibles = sel ? [...sel.options].filter(o => o.value).length : 0;
      const extra = document.getElementById('avisoSinContratoExtra');
      if (extra) extra.textContent = (!aviso.hidden && disponibles)
        ? ` Este cliente tiene ${disponibles} contrato(s) vigente(s) sin elegir — revísalo antes de crear los equipos.`
        : '';
    }

    async function cargarSelect(ruta, id) {
      const docId = ruta.split('/')[1];
      const snap = await EmpresaService.getDoc(docId);
      const select = document.getElementById(id);
      if (snap) {
        (snap.list || []).forEach(item => {
          const option = new Option(item, item);
          select.appendChild(option);
        });
      }
    }
async function cargarListaSelect(ruta, selectId) {
  const docId = ruta.split('/')[1];
  const snap = await EmpresaService.getDoc(docId);
  const select = document.getElementById(selectId);

  select.innerHTML = '<option value="" disabled selected>Seleccione...</option>';

  if (snap) {
    const lista = snap.list || [];
    lista.sort().forEach(item => {
      const option = document.createElement("option");
      option.value = item;
      option.textContent = item;
      select.appendChild(option);
    });
  }
}

async function mostrarUltimosUnitIDs() {
  const recientes = await PocService.getRecent(5);

  const ul = document.getElementById("ultimosUnitIDs");
  ul.innerHTML = "";

  recientes.forEach(d => {
    const item = document.createElement("li");
    item.textContent = `${d.unit_id || "(sin Unit ID)"} – ${d.radio_name || "(sin nombre)"}`;
    ul.appendChild(item);
  });
}



async function agregarElemento(ruta, selectId, label) {
  const nuevo = await Modal.prompt({ title: `Nuevo ${label}`, confirmLabel: 'Agregar', message: `Nuevo ${label}:` });
  if (nuevo) {
    const docId = ruta.split('/')[1];
    const snap = await EmpresaService.getDoc(docId);
    const lista = snap ? (snap.list || []) : [];
    if (!lista.includes(nuevo)) {
      lista.push(nuevo);
      await EmpresaService.setDoc(docId, { list: lista });
      const option = new Option(nuevo, nuevo);
      const select = document.getElementById(selectId);
      select.appendChild(option);
      select.value = nuevo;
    }
  }
}
async function cargarClientes() {
  // Caché local + revalidación cada 5 min (2026-09-30), no 457 docs del servidor.
  const docs = [...(await ClientesService.loadClientes()).values()];
  const select = document.getElementById("cliente");
  select.innerHTML = '<option value="" disabled selected>Seleccione...</option>';
  docs.forEach(d => {
    const option = document.createElement("option");
    option.value = d.id;
    option.textContent = d.nombre;
    option.dataset.ip = d.ip || ""; // IP asignado del cliente (para auto-jalar)
    select.appendChild(option);
  });
}

// Aplica el IP asignado del cliente al <select id="ip">. Si el cliente no tiene
// IP, limpia la selección y muestra el aviso "Sin información de IP".
//
// NO pisa el IP que recepción ya eligió a mano mientras el cliente NO cambie:
// cargar el archivo del vendedor re-dispara onClienteChange y antes dejaba el
// campo en el IP de la ficha (o en blanco), borrando la corrección —
// Municipio de Arraiján, 2026-09-09: la ficha arrastra "gob.cecomunica.com"
// del import de 2025 y todos sus lotes van a "gob.cecomunica.net". Es el mismo
// caso que el select de contrato (ver cargarContratosDelCliente).
function aplicarIpDelCliente() {
  const clienteSelect = document.getElementById("cliente");
  const ipSelect = document.getElementById("ip");
  const aviso = document.getElementById("ipSinInfo");
  const ipCliente = (clienteSelect.selectedOptions[0]?.dataset.ip || "").trim();
  const clienteId = clienteSelect.value || "";
  const mismoCliente = !!clienteId && clienteId === ipSelect.dataset.clienteId;
  const elegidoAMano = (ipSelect.value || "").trim();
  const conservar = mismoCliente && !!elegidoAMano;
  ipSelect.dataset.clienteId = clienteId;

  if (ipCliente) {
    if (![...ipSelect.options].some(o => o.value === ipCliente)) {
      ipSelect.appendChild(new Option(ipCliente, ipCliente));
    }
    if (!conservar) ipSelect.value = ipCliente;
    if (aviso) aviso.style.display = "none";
  } else {
    if (!conservar) ipSelect.value = "";
    if (aviso) aviso.style.display = "";
  }
}

// Cambio de cliente (manual o automático desde el JSON): jala el IP y carga los
// contratos del cliente. Async para poder esperar los contratos antes de intentar
// jalar seriales en el flujo automático.
async function onClienteChange() {
  aplicarIpDelCliente();
  const clienteId = document.getElementById("cliente")?.value || "";
  await cargarCatalogoGrupos(clienteId); // sugerencias de grupos al editar el preview
  await cargarContratosDelCliente();
}

// Normaliza nombres para comparar (sin acentos, minúsculas, espacios colapsados).
function normNombreCliente(s) { return FMT.normalizeNombre(s); }   // core/formatting.js

// ── Vínculo POC ↔ contrato (PLAN_CICLO_VIDA_EQUIPOS.md, conexión POC) ──────
// Carga los contratos vigentes del cliente en el select "contratoJalar". Elegir
// uno vincula el BATCH completo al contrato (contrato_doc_id/contrato_id en
// cada device) y habilita "Jalar seriales" para no re-teclearlos.
async function cargarContratosDelCliente() {
  const sel = document.getElementById("contratoJalar");
  if (!sel) return;
  // Conserva el contrato ya elegido cuando el cliente NO cambia. Cargar el
  // archivo del vendedor re-dispara esta carga (autoSeleccionarCliente →
  // onClienteChange) y antes reconstruía el <select> desde cero, borrando el
  // contrato que recepción había vinculado a mano: el lote se creaba sin ancla
  // al contrato y no hay forma de re-vincularlo desde la UI (UDELAS y Fortaleza
  // Security, 2026-07-30 — UDELAS necesitó script). El re-enganche automático
  // (autoJalarContrato) no lo cubría: solo elige si es inequívoco, y ahí había
  // 3 contratos vigentes y ninguno con las 10 filas del archivo.
  const contratoPrevio = sel.value || "";
  const clienteId = document.getElementById("cliente")?.value || "";
  const mismoCliente = !!clienteId && clienteId === sel.dataset.clienteId;
  if (!mismoCliente) { modeloContratoPorSerial = new Map(); olvidarDetalleSaliente(); refrescarPreviews(); }
  if (!clienteId) {
    sel.dataset.clienteId = "";
    sel.innerHTML = '<option value="">Selecciona el cliente primero…</option>';
    refrescarPreviews();
    return;
  }
  sel.innerHTML = '<option value="">Cargando contratos…</option>';
  try {
    const contratos = await ContratosService.getContratosActivosPorCliente(clienteId);
    contratosPorId = new Map(contratos.map(c => [c.id, c]));  // para el aviso de consolas
    const esc = (s) => String(s ?? '').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    const opcionesContratos = contratos.map(c => {
      const label = `${c.contrato_id || c.id} · ${c.tipo_contrato || ''} · ${c.estado || ''}`;
      return `<option value="${c.id}" data-ref="${esc(c.contrato_id || c.id)}">${esc(label)}</option>`;
    }).join('');
    // Gestiones del cliente con OS de programación y seriales (no anuladas).
    // Lectura directa: gestionesService no está cargado en esta página.
    let gestiones = [];
    try {
      const gs = await firebase.firestore().collection('gestiones').where('cliente_id', '==', clienteId).limit(100).get();
      gestiones = gs.docs.map(d => ({ id: d.id, ...d.data() }))
        .filter(g => g.estado !== 'anulada' && (g.ordenes?.programacion_ids || []).length && serialesDeGestion(g).length)
        .sort((a, b) => String(b.id).localeCompare(String(a.id)));
    } catch (e) { console.warn('[nuevo-batch] gestiones del cliente ilegibles', e); }
    gestionesPorId = new Map(gestiones.map(g => [g.id, g]));
    const opcionesGestiones = gestiones.map(g => {
      const a = g.aumento || {};
      const que = g.tipo === 'aumento'
        ? (a.contrato_papel && !a.contrato_doc_id ? `adenda a contrato en papel ${a.contrato_id || ''}` : `anexo al contrato ${a.contrato_id || ''}`)
        : g.tipo === 'reemplazo' ? 'reemplazo' : 'demo';
      const label = `${g.id} · ${que} · ${serialesDeGestion(g).length} serial(es) · OS ${(g.ordenes.programacion_ids || []).join(', ')}`;
      return `<option value="g:${esc(g.id)}" data-ref="${esc(a.contrato_id || '')}">${esc(label)}</option>`;
    }).join('');
    // Facturas de venta directa del cliente (pool vendido). Las que ya están
    // completas en PoC van al final: casi siempre se busca la más reciente.
    try { ventasPorFactura = await cargarVentasDelCliente(clienteId); }
    catch (e) { ventasPorFactura = new Map(); console.warn('[nuevo-batch] ventas del cliente ilegibles', e); }
    const opcionesVentas = [...ventasPorFactura.values()]
      .sort((a, b) => (a.seriales.every(s => s.en_poc) - b.seriales.every(s => s.en_poc)) || (b.at - a.at))
      .map(v => {
        const modelos = [...new Set(v.seriales.map(s => s.modelo).filter(Boolean))].join(', ');
        const enPoc = v.seriales.filter(s => s.en_poc).length;
        const label = `${facturaLabel(v.factura)} · ${v.seriales.length} equipo(s)${modelos ? ` · ${modelos}` : ''}`
          + (enPoc ? ` · ${enPoc === v.seriales.length ? 'ya en PoC' : `${enPoc} ya en PoC`}` : '');
        return `<option value="v:${esc(v.factura)}" data-ref="">${esc(label)}</option>`;
      }).join('');
    sel.innerHTML = (contratos.length || gestiones.length || ventasPorFactura.size)
      ? '<option value="">Sin vincular a contrato</option>'
        + (opcionesContratos ? `<optgroup label="Contratos vigentes">${opcionesContratos}</optgroup>` : '')
        + (opcionesGestiones ? `<optgroup label="Gestiones con OS de programación (aumento, reemplazo, demo)">${opcionesGestiones}</optgroup>` : '')
        + (opcionesVentas ? `<optgroup label="Facturas de venta directa (sin contrato)">${opcionesVentas}</optgroup>` : '')
      : '<option value="">El cliente no tiene contratos vigentes, gestiones con OS ni facturas de venta</option>';
    sel.dataset.clienteId = clienteId;
    const restaurado = mismoCliente && contratoPrevio
      && [...sel.options].some(o => o.value === contratoPrevio);
    if (restaurado) sel.value = contratoPrevio;
    // Mismo cliente pero el contrato elegido ya no está en la lista: el binding
    // serial→modelo quedó huérfano, hay que soltarlo.
    else if (mismoCliente) { modeloContratoPorSerial = new Map(); olvidarDetalleSaliente(); }
    refrescarPreviews();
  } catch (e) {
    console.warn("No se pudieron cargar los contratos del cliente", e);
    sel.dataset.clienteId = "";
    modeloContratoPorSerial = new Map();
    sel.innerHTML = '<option value="">No se pudieron cargar los contratos</option>';
    refrescarPreviews();
  }
}

// Trae al textarea los seriales del contrato de los MODELOS elegidos (por
// defecto, los que trae el archivo del vendedor). Los seriales pegados a mano
// que no son del contrato se conservan; los del contrato de un modelo apagado
// salen del lote.
async function jalarSerialesDesdeContrato() {
  const sel = document.getElementById("contratoJalar");
  const contratoDocId = sel?.value || "";
  if (!contratoDocId) { Toast.show('Elige primero un contrato o una gestión del cliente.', 'warn'); return; }
  const btn = document.getElementById("btnJalarContrato");
  if (btn) btn.disabled = true;
  try {
    // Trae serial + modelo del contrato (fuente de verdad) o de la gestión, fija
    // el filtro de modelos por defecto y pinta el preview.
    const mapa = await cargarModeloContrato(contratoDocId);
    if (!mapa.size) {
      Toast.show(esValorGestion(contratoDocId) ? 'La gestión no tiene seriales asignados todavía.' : 'El contrato no tiene seriales asignados todavía.', 'warn');
      return;
    }

    const r = sincronizarSerialesConFiltro();
    const elegidos = gruposModeloContrato().filter(g => modeloSeleccionado(g.id));
    const nElegidos = elegidos.reduce((n, g) => n + g.seriales.length, 0);

    if (nElegidos < mapa.size) {
      Toast.show(
        `Se jalaron ${nElegidos} de ${mapa.size} seriales del contrato — solo ${elegidos.map(g => g.label).join(', ')}. ` +
        `Los otros ${mapa.size - nElegidos} quedaron fuera del lote; cámbialo en "Modelos a cargar".`, 'ok');
    } else {
      const yaEstaban = mapa.size - r.agregados;
      Toast.show(r.agregados
        ? `${r.agregados} serial(es) jalados del contrato con su modelo.${yaEstaban > 0 ? ` ${yaEstaban} ya estaban.` : ''}`
        : 'Todos los seriales del contrato ya estaban en la lista.', r.agregados ? 'ok' : 'warn');
    }

    const nCont = continuanDeRenovacion(contratoDocId).size;
    if (nCont) Toast.show(`${nCont} radio(s) de esta renovación continúan: no se cambian y ya tienen su ficha en POC, así que no entran al lote.`, 'ok');

    // Reemplazo: el nombre, los grupos y el GPS salen de la ficha del radio que
    // sustituye cada uno. Va solo —sin archivo del vendedor no hay nada que
    // pisar— para que un reemplazo se registre sin cargar ningún JSON.
    await jalarConfigSalientes({ auto: true });
  } catch (e) {
    console.error("Error jalando seriales del contrato:", e);
    Toast.show('No se pudieron traer los seriales del contrato.', 'bad');
  } finally {
    if (btn) btn.disabled = false;
  }
}

// ── Automatización del batch (menos clics para recepción) ─────────────────
// Al cargar el JSON del vendedor, éste ya trae el cliente: se selecciona solo,
// se jala su IP, se cargan sus contratos, se propone el próximo Unit ID y se
// intentan jalar los seriales del contrato — dejando solo revisar y guardar.

// Selecciona el cliente del JSON en el <select> (por cliente_id; si no, por
// nombre normalizado) y dispara la cascada IP + contratos. Devuelve true si lo
// encontró y seleccionó.
async function autoSeleccionarCliente(clienteId, clienteNombre) {
  const select = document.getElementById("cliente");
  if (!select) return false;
  let opt = clienteId ? [...select.options].find(o => o.value === clienteId) : null;
  if (!opt && clienteNombre) {
    const objetivo = normNombreCliente(clienteNombre);
    opt = [...select.options].find(o => normNombreCliente(o.textContent) === objetivo);
  }
  if (!opt) {
    Toast.show(`El archivo es del cliente "${clienteNombre || clienteId}", que no está en la lista. Selecciónalo o créalo manualmente.`, 'warn');
    return false;
  }
  select.value = opt.value;
  await onClienteChange();   // jala IP + carga contratos (esperado)
  return true;
}

// Propone el próximo Unit ID en el campo, sin pisar lo que el usuario ya escribió.
// Usa el máximo entre los equipos MÁS RECIENTES (no el máximo global: hay clientes
// legacy con numeraciones altas aparte —p.ej. GIRAG en ~8.01M— que no son la
// secuencia corriente). Así continúa el número del último batch creado.
async function proponerProximoUnitId() {
  const input = document.getElementById("unit_id_inicial");
  if (!input || input.value.trim()) return;
  try {
    const snap = await firebase.firestore().collection('poc_devices')
      .orderBy('created_at', 'desc').limit(100).get();
    let max = 0;
    snap.forEach(d => { const n = d.data().unit_id_num; if (typeof n === 'number' && n > max) max = n; });
    if (max > 0) input.value = String(max + 1);
  } catch (e) {
    console.warn('[nuevo-batch] no se pudo proponer el próximo Unit ID:', e);
  }
}

// Intenta elegir el contrato y jalar sus seriales sin intervención. Auto-elige
// solo si es inequívoco: un único contrato vigente, o —con varios— el único cuyo
// número de seriales coincide con la cantidad de equipos del archivo. Si es
// ambiguo, deja el select para que recepción elija. Devuelve el nombre del
// contrato jalado o null.
async function autoJalarContrato(cantidadEsperada) {
  const sel = document.getElementById("contratoJalar");
  if (!sel) return null;
  // Elección manual de recepción (conservada al cargar el archivo): manda. Solo
  // se jalan sus seriales — la heurística de abajo no debe pisarla con otro
  // contrato que "cuadre" por cantidad.
  if (sel.value) {
    await jalarSerialesDesdeContrato();
    return sel.selectedOptions[0]?.getAttribute("data-ref") || sel.value;
  }
  const opciones = [...sel.options].filter(o => o.value); // contratos reales
  if (!opciones.length) return null;
  let elegido = null;
  if (opciones.length === 1) {
    elegido = opciones[0];
  } else if (cantidadEsperada) {
    const matches = [];
    for (const o of opciones) {
      try {
        const mapa = await mapaSerialesDe(o.value);
        if (mapa.size === cantidadEsperada) matches.push(o);
      } catch (_) {}
    }
    if (matches.length === 1) elegido = matches[0];
  }
  if (!elegido) return null;
  sel.value = elegido.value;
  await jalarSerialesDesdeContrato();   // llena textarea + alinea + preview
  return elegido.getAttribute("data-ref") || elegido.value;
}


    // Data-sanity validator + normalize-on-write: trim/whitespace-collapse,
    // accent+case insensitive dedup, drop the magnifying-glass placeholder and
    // single-symbol noise that older imports occasionally carried.
    function limpiarGrupos(grupos = []) {
      const sane = (grupos || [])
        .map(g => FMT.normalizeGrupo(g))
        .filter(g =>
          g !== "" &&
          g !== "🔍" &&
          !/^[🔍]+$/.test(g) &&
          g.length > 1
        );
      return FMT.dedupGrupos(sane);
    }

    document.addEventListener("DOMContentLoaded", async () => {
      firebase.auth().onAuthStateChanged(async user => {
        if (!user) return window.location.href = "/login.html";

        // Solo administrador y recepción cargan lotes (mismo criterio que
        // PocState.esLectura en la lista). La página no tenía guard y
        // cualquier rol logueado podía escribir poc_devices (auditoría UX
        // 2026-09-28, 4.7 #3). roles.js no se carga aquí: literales.
        const rolNB = await Sesion.rol(user.uid).catch(() => null);
        if (!["administrador", "recepcion"].includes(rolNB)) {
          Toast.show("Solo recepción o administración cargan lotes PoC. Te llevamos a la Base PoC.", "warn");
          setTimeout(() => { window.location.href = "/POC/index.html"; }, 1200);
          return;
        }

        await cargarClientes();
        await cargarListaSelect("empresa/IPs", "ip");
        await mostrarUltimosUnitIDs();
        await cargarModelosCatalogo();
        await proponerProximoUnitId(); // prefill del próximo Unit ID al abrir

        // Cola de lotes preparados por ventas. Clic delegado: la tabla se
        // re-pinta al cargar o descartar.
        document.getElementById("nbLotesPrepLista")?.addEventListener("click", (e) => {
          const c = e.target.closest?.("[data-lote-cargar]");
          if (c) { cargarLotePreparado(c.getAttribute("data-lote-cargar")); return; }
          const d = e.target.closest?.("[data-lote-descartar]");
          if (d) descartarLotePreparadoUI(d.getAttribute("data-lote-descartar"));
        });
        const loteUrl = loteDeLaUrl();
        await cargarLotesPreparados();
        if (loteUrl) await cargarLotePreparado(loteUrl);

        // Auto-jalar el IP asignado del cliente al elegirlo.
        document.getElementById("cliente").addEventListener("change", onClienteChange);
        document.getElementById("btnJalarContrato")?.addEventListener("click", jalarSerialesDesdeContrato);
        // Elegir un contrato liga el modelo por serial (aunque no se pulse "Jalar").
        document.getElementById("contratoJalar")?.addEventListener("change", (e) => cargarModeloContrato(e.target.value || null));
        // Chips "Modelos a cargar": elegir qué modelos del contrato entran al lote.
        document.getElementById("filtroModelos")?.addEventListener("click", (e) => {
          const chip = e.target.closest('.fm-chip');
          if (chip) alternarModeloFiltro(chip.getAttribute('data-mid') || '');
        });
        // Pegar seriales a mano también debe encender/apagar el aviso sin-contrato.
        document.getElementById("seriales")?.addEventListener("input", actualizarAvisoSinContrato);
        // Reemplazo: jalar la configuración de los salientes. Si todavía no hay
        // seriales, "Jalar" del contrato ya la trae de una vez.
        document.getElementById("btnJalarSaliente")?.addEventListener("click", async () => {
          if (!modeloContratoPorSerial.size) { await jalarSerialesDesdeContrato(); return; }
          await jalarConfigSalientes();
        });
document.getElementById("addCliente").onclick = async () => {
  const nombre = await Modal.prompt({ title: 'Nuevo cliente', confirmLabel: 'Crear', message: 'Nombre del nuevo cliente:' });
  if (!nombre) return;

  const nombreLimpio = nombre.trim();
  const regexProhibidos = /[\\/\\.#[\\]\\$]/;

  if (regexProhibidos.test(nombreLimpio)) {
    Toast.show('El nombre contiene caracteres no permitidos: / . # [ ]', 'bad');
    return;
  }

  await registrarCliente(nombreLimpio);
  await cargarClientes();

  // Selecciona automáticamente si se encuentra
  const select = document.getElementById("cliente");
  for (let i = 0; i < select.options.length; i++) {
    if (select.options[i].textContent === nombreLimpio) {
      select.selectedIndex = i;
      break;
    }
  }
  onClienteChange(); // cliente nuevo → sin IP → muestra el aviso

  Toast.show('Cliente registrado y cargado.', 'ok');
};


        document.getElementById("addIP").onclick = () => agregarElemento("empresa/IPs", "ip", "IP");

        // Drag-and-drop para la zona de carga del JSON (el click ya lo maneja el <label>).
        const vendorInput = document.getElementById("vendorJson");
        const dropZone = vendorInput?.closest(".form-file-zone");
        if (dropZone) {
          const cancelar = e => { e.preventDefault(); e.stopPropagation(); };
          ["dragenter", "dragover"].forEach(ev => dropZone.addEventListener(ev, e => {
            cancelar(e);
            dropZone.classList.add("drag-over");
          }));
          ["dragleave", "dragend"].forEach(ev => dropZone.addEventListener(ev, e => {
            cancelar(e);
            dropZone.classList.remove("drag-over");
          }));
          dropZone.addEventListener("drop", e => {
            cancelar(e);
            dropZone.classList.remove("drag-over");
            const file = e.dataTransfer?.files?.[0];
            procesarArchivoJSON(file);
          });
        }


      });

      // Candado anti doble-submit: los lotes de Sociedad Israelita (may/jul-2026)
      // se crearon 2-3 veces por reenvíos del mismo formulario. Mientras un
      // guardado está en curso, cualquier submit adicional se ignora y el botón
      // queda deshabilitado hasta terminar (o hasta fallar una validación).
      let _guardando = false;

      document.getElementById("batchForm").addEventListener("submit", async e => {
        e.preventDefault();
        if (_guardando) return;

        const btnSubmit = document.querySelector('#batchForm button[type="submit"]');
        const bloquear = (v) => { _guardando = v; if (btnSubmit) btnSubmit.disabled = v; };

        let seriales = document.getElementById("seriales").value.trim().split('\n').map(s => s.trim()).filter(s => s);
        // El pegado se puede editar a mano sin pasar por el preview: con detalle
        // por serial se re-arma aquí, contra la lista que de verdad se va a
        // guardar (así el conteo cuadra y cada nombre va con SU serial).
        realinearDetallesPorSerial();
        const unitIdInicial = parseInt(document.getElementById("unit_id_inicial").value.trim(), 10);

        if (isNaN(unitIdInicial)) {
          Toast.show('Debe ingresar un número válido para Unit ID inicial.', 'bad');
          return;
        }

        if (seriales.length === 0) {
          document.querySelector('.nb-adv')?.setAttribute('open', 'open'); // abre "Editar seriales manualmente"
          Toast.show('No hay seriales. Cárgalos con el archivo (jala del contrato) o ábrelos en "Editar seriales manualmente".', 'bad');
          return;
        }

        const clienteSelect = document.getElementById("cliente");
        const cliente = clienteSelect.value;
        // IP asignado del cliente al cargar la página (para decidir write-back).
        const ipOriginalCliente = (clienteSelect.selectedOptions[0]?.dataset.ip || "").trim();
        const ipElegido = document.getElementById("ip").value.trim();
        // registrarCliente va DESPUÉS de todas las validaciones y confirmaciones
        // (antes corría aquí y un lote cancelado dejaba un cliente creado;
        // auditoría UX 2026-09-28, 4.7 #5).

        if ((detallesBatch || []).length > 0 && detallesBatch.length !== seriales.length) {
          // Última red: si el sobrante son justo los modelos que el archivo no
          // trae, se ofrece recortar en vez de mandar a recepción a teclear.
          if (await recortarAModelosDelArchivo()) {
            seriales = document.getElementById("seriales").value.trim().split('\n').map(s => s.trim()).filter(s => s);
          }
          // Archivo PARCIAL (menos filas que seriales): no se bloquea —
          // recepción puede cargar el lote completo con los que faltan en
          // blanco y marcados (Alberto, 2026-10-21).
          if (detallesBatch.length < seriales.length) {
            const n = seriales.length - detallesBatch.length;
            const ok = await Modal.confirm({ title: 'El archivo viene incompleto', confirmLabel: `Agregar ${n === 1 ? 'la fila' : `las ${n} filas`} en blanco`, message:
              `El archivo trae ${detallesBatch.length} radio(s) y hay ${seriales.length} seriales: <b>${n} no venían en el archivo</b>.<br><br>` +
              `Se agregan en blanco y marcados para que los llenes con lo que te envíe el vendedor. ` +
              `Si esos seriales no van en este lote, cancela y quítalos.` });
            if (!ok) return;
            completarFilasFaltantes();
          }
          if (detallesBatch.length !== seriales.length) {
            Toast.show(`El archivo JSON tiene ${detallesBatch.length} filas pero ingresaste ${seriales.length} seriales. Deben coincidir para guardar modelo por equipo.`, 'bad');
            return;
          }
        }

        // ✅ Hard-stop: Block save if invalid groups detected in batch
        const gruposInvalidos = (detallesBatch || [])
          .flatMap(d => d.grupos || [])
          .some(g => g === "🔍");

        if (gruposInvalidos) {
          Toast.show('El archivo contiene un grupo inválido (🔍). Corrige el archivo antes de continuar.', 'bad');
          return;
        }

        // ── Validación de duplicados (previene lotes repetidos) ──────────
        // 1) Seriales repetidos dentro del mismo pegado.
        const vistos = new Set(), repetidosLocal = [];
        for (const s of seriales) {
          const k = s.toUpperCase();
          if (vistos.has(k)) repetidosLocal.push(s); else vistos.add(k);
        }
        if (repetidosLocal.length) {
          Toast.show(`Seriales repetidos en la lista: ${repetidosLocal.join(', ')}`, 'bad');
          return;
        }

        // Fichas POC viejas que este guardado CIERRA al terminar: las de este
        // cliente siempre, y las de otros clientes si recepción lo elige.
        const cerrarFichas = [];

        bloquear(true);
        try {
          // 2) Seriales que YA existen como equipo no borrado. Con el MISMO
          //    cliente casi siempre es una ficha ANTERIOR que no se cerró: el
          //    radio volvió, se vuelve a programar y el lote nuevo trae SU
          //    PROPIO Unit ID y SU PROPIO SIM (Municipio de Arraiján,
          //    2026-09-09 — 20 radios trancados por esto). Antes era un
          //    hard-stop que mandaba a borrar las fichas una por una desde POC.
          //    Ahora el lote se crea NUEVO y las fichas viejas se cierran en el
          //    mismo guardado, para que el radio no quede con dos registros
          //    abiertos en la plataforma.
          //    Para OTRO cliente solo se avisa (decisión 2026-07-22): el radio
          //    pudo reasignarse por reemplazo/devolución sin que nadie liberara
          //    el device viejo — quien registra confirma y queda a cargo de
          //    depurar el anterior para no dejarlo duplicado.
          const dbq = firebase.firestore();
          const nombreClienteSel = (clienteSelect.selectedOptions[0]?.textContent || '').trim().toUpperCase();
          const candidatosMismo = new Map();   // serialKey → [devices vivos del mismo cliente]
          const otrosDocs = [];                // fichas vivas de OTROS clientes
          for (let i = 0; i < seriales.length; i += 10) {
            const snap = await dbq.collection('poc_devices')
              .where('serial', 'in', seriales.slice(i, i + 10)).get();
            snap.forEach(doc => {
              const v = doc.data();
              if (v.deleted === true) return;
              const esMismo = v.cliente_id
                ? v.cliente_id === cliente
                : (v.cliente_nombre || v.cliente || '').trim().toUpperCase() === nombreClienteSel;
              if (!esMismo) {
                otrosDocs.push({ id: doc.id, ...v });
                return;
              }
              const k = Serial.clave(v.serial);
              if (!candidatosMismo.has(k)) candidatosMismo.set(k, []);
              candidatosMismo.get(k).push({ id: doc.id, ...v });
            });
          }
          if (candidatosMismo.size) {
            // Se cierran TODAS las fichas vivas de esos seriales con este
            // cliente (si un serial trae más de una, es dato sucio anterior al
            // candado y tampoco puede quedarse abierto).
            for (const lista of candidatosMismo.values()) {
              lista.sort((a, b) => (b.created_at?.toMillis?.() || 0) - (a.created_at?.toMillis?.() || 0));
              cerrarFichas.push(...lista);
            }
            const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
            const filas = cerrarFichas.slice(0, 12).map(d => {
              const fecha = d.created_at?.toDate?.().toLocaleDateString('es-PA') || 'sin fecha';
              return `<strong>${esc(d.serial)}</strong> — Unit ID ${esc(d.unit_id || '—')}` +
                `${d.contrato_id ? ` · contrato ${esc(d.contrato_id)}` : ''}` +
                `${d.sim_number ? ` · SIM ${esc(d.sim_number)}` : ''}` +
                ` · ${d.activo === false ? 'inactiva' : 'ACTIVA'} · del ${esc(fecha)}`;
            }).join('<br>');
            const mas = cerrarFichas.length > 12 ? `<br>… y ${cerrarFichas.length - 12} más` : '';
            const activas = cerrarFichas.filter(d => d.activo !== false).length;
            const conSim = cerrarFichas.filter(d => (d.sim_number || '').toString().trim()).length;
            const ok = await Modal.confirm({
              title: 'Estos radios ya tienen ficha abierta en POC con este cliente',
              confirmLabel: 'Crear el lote y cerrar las fichas viejas',
              cancelLabel: 'Cancelar',
              message:
                `${cerrarFichas.length === 1 ? 'Este radio arrastra' : `Estos radios arrastran ${cerrarFichas.length}`} ` +
                `ficha${cerrarFichas.length === 1 ? '' : 's'} de un registro anterior con este mismo cliente:<br><br>${filas}${mas}<br><br>` +
                `El lote se crea <strong>nuevo</strong>, con el Unit ID y el SIM que le toquen ahora. ` +
                `Las fichas de arriba se <strong>cierran</strong> (baja lógica) para que el radio no quede con dos ` +
                `registros abiertos en la plataforma; quedan en el historial y se pueden restaurar desde POC.` +
                (conSim ? `<br><br>${conSim} de esas fichas trae un SIM viejo. Te pregunto aparte qué hacer con ${conSim === 1 ? 'él' : 'ellos'}: ` +
                  `si el SIM ya está asignado a otro radio en el pool, no se toca.` : '') +
                (activas ? `<br><br>⚠️ ${activas} figura${activas === 1 ? '' : 'n'} todavía <strong>ACTIVA${activas === 1 ? '' : 'S'}</strong> en la plataforma.` : ''),
            });
            if (!ok) { bloquear(false); return; }
          }
          if (otrosDocs.length) {
            // Antes esto solo avisaba y mandaba a "borrar el equipo del cliente
            // anterior" a mano — nadie lo hacía, y por eso hay seriales vivos en
            // dos y tres cuentas a la vez (817 al 2026-09-09). Ahora se puede
            // limpiar aquí mismo, sin salir del lote y sin obligar a hacerlo:
            // un serial mal tecleado también cae en esta lista.
            const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
            const filas = otrosDocs.slice(0, 12).map(d => {
              const fecha = d.created_at?.toDate?.().toLocaleDateString('es-PA') || 'sin fecha';
              return `<strong>${esc(d.serial)}</strong> — ${esc(d.cliente_nombre || d.cliente || 'sin cliente')}` +
                ` · Unit ID ${esc(d.unit_id || '—')}${d.sim_number ? ` · SIM ${esc(d.sim_number)}` : ''}` +
                ` · ${d.activo === false ? 'inactiva' : 'ACTIVA'} · del ${esc(fecha)}`;
            }).join('<br>');
            const mas = otrosDocs.length > 12 ? `<br>… y ${otrosDocs.length - 12} más` : '';
            const cuerpo =
              `Estos seriales tienen ficha abierta en POC con <strong>otro cliente</strong>:<br><br>${filas}${mas}<br><br>` +
              `Si el radio se reasignó (reemplazo, devolución o evento), esas fichas ya no valen — el mismo radio no puede ` +
              `estar vivo en dos cuentas a la vez, y dejarlas abiertas es lo que después tranca otros lotes. ` +
              `Si crees que el serial está mal tecleado, cancela y revísalo.`;
            const accion = typeof Modal.sheet === 'function'
              ? await Modal.sheet({
                  title: 'Estos radios figuran con otro cliente', icon: 'users', size: 'lg', html: cuerpo,
                  buttons: [
                    { action: 'cancelar', label: 'Cancelar' },
                    { action: 'seguir', label: 'Crear sin tocarlas' },
                    { action: 'cerrar', label: 'Crear y cerrar esas fichas', primary: true },
                  ],
                })
              : (await Modal.confirm({ title: 'Seriales con otro cliente', confirmLabel: 'Continuar de todos modos', message: cuerpo }) ? 'seguir' : 'cancelar');
            if (!accion || accion === 'cancelar') { bloquear(false); return; }
            if (accion === 'cerrar') cerrarFichas.push(...otrosDocs);
          }

          // 3) Unit IDs del rango nuevo ya usados por equipos no borrados del
          //    mismo cliente. Las fichas que se cierran en este mismo guardado
          //    NO cuentan: su Unit ID queda libre.
          const idsACerrar = new Set(cerrarFichas.map(d => d.id));
          const delCliente = await PocService.getByCliente({ clienteId: cliente, fresh: true });
          const unitsEnUso = new Set(delCliente
            .filter(d => d.deleted !== true && !idsACerrar.has(d.id))
            .map(d => (d.unit_id ?? '').toString().trim()).filter(Boolean));
          const choques = [];
          for (let i = 0; i < seriales.length; i++) {
            const u = String(unitIdInicial + i);
            if (unitsEnUso.has(u)) choques.push(u);
          }
          if (choques.length) {
            Toast.show(`Estos Unit ID ya están en uso por este cliente: ${choques.join(', ')}. Cambia el Unit ID inicial.`, 'bad');
            bloquear(false);
            return;
          }
        } catch (err) {
          console.error('[nuevo-batch] validación de duplicados falló:', err);
          Toast.show('No se pudo validar duplicados. Revisa tu conexión e intenta de nuevo.', 'bad');
          bloquear(false);
          return;
        }

        // Vínculo POC ↔ contrato: si el batch se asoció a un contrato, cada
        // device lo referencia (contrato_doc_id/contrato_id). Es el ancla que
        // conecta POC con contratos y con el pool de equipos.
        const contratoSel   = document.getElementById("contratoJalar");
        const fuente        = contratoSel?.value || null;
        // Gestión como fuente: el ancla es la gestión (gestion_id); el contrato
        // es el de su anexo si existe en el sistema, o el número de papel de
        // la adenda (solo referencia, sin contrato_doc_id).
        const gestionSel    = gestionDe(fuente);
        // Factura de venta directa: sin contrato, el ancla es la factura.
        const ventaSel      = ventaDe(fuente);
        const contratoDocId = ventaSel ? null : gestionSel ? (gestionSel.aumento?.contrato_doc_id || null) : fuente;
        const contratoRef   = gestionSel
          ? (gestionSel.aumento?.contrato_id || null)
          : (contratoDocId ? (contratoSel.selectedOptions[0]?.getAttribute("data-ref") || null) : null);

        // Modelo autoritativo por serial: con contrato vinculado, el modelo de
        // cada serial se toma del contrato (no del archivo del vendedor). Carga
        // lazy por si se eligió el contrato sin pulsar "Jalar seriales".
        if (fuente && !modeloContratoPorSerial.size) {
          try { await cargarModeloContrato(fuente); } catch (_) {}
        }

        // Advertencia NON-BLOCKING al crear sin contrato (caso Pandeportes
        // 2026-07-24: lote re-creado suelto y hubo que vincularlo a mano).
        if (!fuente) {
          Toast.show('Ojo: el lote se está creando SIN contrato vinculado. Los equipos no quedarán anclados a ningún contrato.', 'warn');
        } else if (ventaSel) {
          Toast.show(`Lote anclado a la ${facturaLabel(ventaSel.factura).toLowerCase()} (venta directa, sin contrato).`, 'ok');
        } else if (gestionSel && !contratoDocId) {
          Toast.show(`Lote anclado a la gestión ${gestionSel.id}${contratoRef ? ` (contrato en papel ${contratoRef})` : ' (sin contrato, por diseño)'}.`, 'ok');
        }

        // Garantía final: alinear los seriales al orden del archivo del vendedor
        // (por modelo) para que nombre/GPS/grupos casen por posición; luego re-leer
        // el textarea ya ordenado y usar ESE orden para crear.
        if (detallePorSerial.size) {
          realinearDetallesPorSerial();
          renderPreviewCombinado();
        } else if (contratoDocId && detallesBatch?.length && modeloContratoPorSerial.size) {
          alinearSerialesConJson();
          renderPreviewCombinado();
        }
        const serialesFinal = document.getElementById("seriales").value
          .split('\n').map(s => s.trim()).filter(Boolean);

        if (contratoDocId && modeloContratoPorSerial.size) {
          const fuera = serialesFinal.filter(s => !modeloContratoPorSerial.has(ContratosService._serialKey(s)));
          if (fuera.length) {
            const ok = await Modal.confirm({ title: 'Seriales fuera del contrato', confirmLabel: 'Continuar de todos modos', message:
              `Estos seriales NO están en el contrato seleccionado: ${fuera.join(', ')}.<br><br>` +
              `Se guardarán con el modelo del archivo del vendedor (emparejado por posición), que puede quedar equivocado. ` +
              `Lo ideal es corregir el contrato o el pegado.` });
            if (!ok) { bloquear(false); return; }
          }
          // Filas donde el modelo del serial no cuadra con el del archivo (nombre
          // potencialmente desalineado): avisar antes de crear.
          if (detallesBatch?.length) {
            let mal = 0;
            for (let i = 0; i < serialesFinal.length; i++) {
              const c = modeloContratoPorSerial.get(ContratosService._serialKey(serialesFinal[i]));
              const jsonId = resolverModeloIdJson(normalizarDetalleBatch(detallesBatch[i] || {}));
              if (c && jsonId && c.modelo_id !== jsonId) mal++;
            }
            if (mal) {
              const ok = await Modal.confirm({ title: 'Modelos que no cuadran', confirmLabel: 'Guardar de todos modos', message:
                `${mal} equipo(s) no cuadran por modelo entre el archivo del vendedor y el contrato — ` +
                `su NOMBRE podría quedar desalineado. Revisa el resumen de abajo.` });
              if (!ok) { bloquear(false); return; }
            }
          }
        }

        // Candado suave: equipos que quedarían SIN grupos (fuente incompleta, como
        // el JSON de MIDES con los PNC460 vacíos). Se puede completar en el preview
        // con "a todo el modelo"; si aun así se guarda vacío, se avisa.
        // Radios sin programación (nuevos, sin ficha del saliente o que no
        // venían en el archivo): se pueden guardar en blanco, pero que quede
        // dicho que la programación la debe el vendedor.
        const vaciaDeFalta = (d) => d.falta && !String(d.radio_name || '').trim() && !limpiarGrupos(d.grupos || []).length;
        const sinProg = (detallesBatch || []).filter(vaciaDeFalta).length;
        if (sinProg) {
          const ok = await Modal.confirm({ title: 'Radios sin programación', confirmLabel: 'Guardarlos en blanco', message:
            `${betaChip()} <b>${sinProg} radio(s) se guardarán sin nombre ni grupos</b> (marcados en la vista previa). ` +
            `Su programación la tiene que enviar el vendedor; cuando llegue, complétala en POC.<br><br>` +
            `Si ya te la envió, cancela y llénala en la vista previa.` });
          if (!ok) { bloquear(false); return; }
        }
        if (detallesBatch?.length) {
          const sinGrupos = detallesBatch.filter(d => !vaciaDeFalta(d) && limpiarGrupos(d.grupos || []).length === 0).length;
          if (sinGrupos) {
            const ok = await Modal.confirm({ title: 'Equipos sin grupos', confirmLabel: 'Guardar de todos modos', message:
              `${sinGrupos} equipo(s) se guardarán SIN grupos. Puedes completarlos en la vista previa ` +
              `(edita los grupos o usa "a todo el modelo").` });
            if (!ok) { bloquear(false); return; }
          }
        }

        let loteGuardado = false, totalLote = 0;
        try {
        await registrarCliente(clienteSelect.selectedOptions[0].textContent);
        const btnSubmitRef = document.querySelector('#batchForm [type="submit"]');
        const btnLabelOriginal = btnSubmitRef ? btnSubmitRef.innerHTML : '';
        const nuevos = [];
        for (let i = 0; i < serialesFinal.length; i++) {
         const detalle = normalizarDetalleBatch(detallesBatch?.[i] || {});
         const modeloResuelto = resolverModeloSerial(serialesFinal[i], detalle);
         const data = {
        cliente_id: cliente,
        cliente_nombre: document.getElementById("cliente").selectedOptions[0].textContent,
        contrato_doc_id: contratoDocId,
        contrato_id: contratoRef,
        ...(gestionSel ? { gestion_id: gestionSel.id, gestion_tipo: gestionSel.tipo || null } : {}),
        ...(ventaSel ? { venta_factura: ventaSel.factura, venta_pedido_id: ventaSel.pedido_id || null } : {}),
        ip: document.getElementById("ip").value,
        serial: serialesFinal[i],
        unit_id: String(unitIdInicial + i), // Unit ID consecutivo
        unit_id_num: unitIdInicial + i,     // espejo numérico para ordenar
        radio_name: "",
        notas: document.getElementById("notas").value,
        creado_por_uid: firebase.auth().currentUser.uid,
        creado_por_email: firebase.auth().currentUser.email,
        created_at: firebase.firestore.FieldValue.serverTimestamp(),
        updated_at: firebase.firestore.FieldValue.serverTimestamp(),
        radio_name: detalle.radio_name || "",
        gps: detalle.gps ?? false,
        modelo: modeloResuelto.modelo,
        modelo_id: modeloResuelto.modelo_id,
        modelo_label: modeloResuelto.modelo_label,
        grupos: limpiarGrupos(detalle.grupos || []),
        activo: true,
        deleted: false
        };
          nuevos.push(data);
        }
        // WriteBatch en tandas de 400: el lote entra entero o no entra
        // (auditoría UX 2026-09-28, 4.7 #8). Progreso visible por tanda.
        totalLote = nuevos.length;
        const idsCreados = await PocService.addPocDevicesBatch(nuevos, {
          onProgress: (hechos, total) => {
            if (btnSubmitRef) btnSubmitRef.textContent = `Guardando ${Math.min(total, hechos + 400)}/${total}…`;
          },
        });
        loteGuardado = true;

        // Lote de la cola: queda 'cargado' con los ids creados (el vendedor lo
        // ve en "Mis lotes enviados"). Best-effort: los equipos ya existen.
        if (loteActivo) {
          try {
            const u = firebase.auth().currentUser;
            const nombre = window.Sesion?.nombre ? await Sesion.nombre(u) : "";
            await PocService.marcarLotePreparadoCargado(loteActivo.id, idsCreados || [], { user: u, nombre });
          } catch (e) {
            console.warn("[nuevo-batch] no se pudo marcar el lote preparado como cargado:", e);
            Toast.show(`Los equipos se crearon, pero el lote #${loteActivo.codigo} sigue en la cola. Descártalo con el motivo "ya cargado".`, "warn");
          }
        }
        // Los lotes que solo completaron radios pendientes también quedan
        // 'cargados' — si no, se quedarían en la cola como si faltaran.
        for (const l of lotesQueCompletan) {
          try {
            const u = firebase.auth().currentUser;
            const nombre = window.Sesion?.nombre ? await Sesion.nombre(u) : "";
            await PocService.marcarLotePreparadoCargado(l.id, idsCreados || [], { user: u, nombre });
          } catch (e) {
            console.warn("[nuevo-batch] no se pudo marcar el lote que completa como cargado:", e);
            Toast.show(`Los equipos se crearon, pero el lote #${l.codigo} sigue en la cola. Descártalo con el motivo "ya cargado".`, "warn");
          }
        }

        // Fichas viejas: se cierran DESPUÉS de crear el lote nuevo — si la
        // creación falla a medias, el cliente no se queda sin ningún
        // registro. El trigger del pool tolera el orden: el desenlace
        // solo suelta la ficha del pool si sigue apuntando al device viejo.
        let cerradas = 0, fallaronCierres = 0;
        if (cerrarFichas.length) {
          const user = firebase.auth().currentUser;
          const cambios = [];
          for (const vieja of cerrarFichas) {
            if (btnSubmitRef) btnSubmitRef.textContent = `Cerrando fichas viejas ${cerradas + fallaronCierres + 1}/${cerrarFichas.length}…`;
            try {
              await PocService.softDeletePocDevice(vieja.id, { antes: vieja, user, origen: 'nuevo-batch' });
              cambios.push({ id: vieja.id, antes: vieja, despues: { ...vieja, deleted: true } });
              cerradas++;
            } catch (e) {
              console.error('[nuevo-batch] no se pudo cerrar la ficha vieja', vieja.id, e);
              fallaronCierres++;
            }
          }
          // SIM del registro viejo: la pregunta la hace el mismo módulo que la
          // lista de POC. Si el pool ya tiene ese SIM en OTRO equipo (se
          // reasignó), liberarDeEquipo limpia solo la ficha y no toca el pool.
          if (cambios.length && window.SimLiberar) {
            try { await SimLiberar.procesarDesactivados(cambios); }
            catch (e) { console.warn('[nuevo-batch] liberación de SIMs no completada:', e); }
          }
          if (fallaronCierres) {
            Toast.show(`El lote se creó, pero ${fallaronCierres} ficha(s) vieja(s) no se pudieron cerrar. Ciérralas desde POC para no dejar el radio duplicado.`, 'bad');
          }
        }

        // Write-back del IP a la ficha del cliente:
        //  - cliente sin IP → guarda el elegido sin preguntar (comportamiento
        //    original).
        //  - cliente CON un IP distinto al elegido → pregunta si corregir la
        //    ficha, para que la corrección no muera en el lote (antes el único
        //    camino era el formulario de Editar Cliente).
        if (cliente && ipElegido && ipElegido !== ipOriginalCliente) {
          let actualizarFicha = !ipOriginalCliente;
          if (!actualizarFicha) {
            actualizarFicha = await Modal.confirm({
              message: `La empresa tiene asignado el IP "${ipOriginalCliente}" y este lote se creó con "${ipElegido}". ¿Actualizar también el IP asignado de la empresa?`,
            });
          }
          if (actualizarFicha) {
            try {
              await ClientesService.updateCliente(cliente, { ip: ipElegido });
            } catch (err) {
              console.warn("[nuevo-batch] no se pudo guardar el IP en el cliente:", err?.code || err);
            }
          }
        }

        Toast.show(cerradas
          ? `Listo: ${serialesFinal.length} equipo(s) creado(s) y ${cerradas} ficha(s) vieja(s) cerrada(s).`
          : 'Equipos creados correctamente.', 'ok');
        // La hoja de programación sale de aquí mismo (2026-10-12). El log de
        // uso mostró el rodeo de recepción tras cada lote: volver a la Base
        // PoC, filtrar el cliente, marcar los recién creados e imprimir (8 de
        // 8 entradas a la lista terminaban en imprimir-equipos). Ahora el lote
        // recién guardado se imprime con un clic; "Ir a la Base PoC" sigue ahí.
        await ofrecerImpresionDelLote(idsCreados || [], serialesFinal.length);
        window.location.href = "index.html";
        } catch (err) {
          console.error('[nuevo-batch] error creando equipos:', err);
          const parciales = err?.guardados || 0;
          Toast.show(loteGuardado
            ? 'Los equipos se crearon, pero falló un paso posterior. Revisa la lista antes de reintentar.'
            : (parciales
              ? `Error al crear los equipos: se guardaron ${parciales} de ${totalLote} antes del fallo. Revisa la lista antes de reintentar.`
              : 'Error al crear los equipos. No se guardó ninguno del lote; puedes reintentar.'), 'bad');
          const b = document.querySelector('#batchForm [type="submit"]');
          if (b && b.textContent.startsWith('Guardando')) b.textContent = 'Crear equipos';
          bloquear(false);
        }
      });
    });

// Hoja de programación del lote recién creado, sin pasar por la lista. La
// pestaña de impresión se abre DENTRO del clic del botón (onAction corre en
// el handler del click), para que el navegador no la bloquee como popup.
// Resuelve siempre: el guardado ya terminó y la página sigue a la Base PoC.
//
// "Pedir a plataforma" (2026-12-07): el paso que seguía era copiar la tabla a
// un correo para quien crea los IDs en el servidor. Ahora es un botón de esta
// misma hoja; la hoja se queda abierta después de pedir, para imprimir.
async function ofrecerImpresionDelLote(ids, n) {
  if (!ids.length || typeof window.Modal?.sheet !== 'function') return;
  const esc = s => (window.FMT?.esc ? FMT.esc(s) : String(s));
  const cliente = document.getElementById('cliente')?.selectedOptions?.[0]?.textContent || '';
  const puedePedir = !!(window.PlataformaUI && window.PlataformaService && window.SolicitudPlataforma);
  let pedido = false;   // sonda de uso: ¿salió de la hoja sin pedirle los IDs a plataforma?
  try {
    await Modal.sheet({
      title: 'Lote guardado', icon: 'check-circle', size: 'md', closable: false,
      html: `<p style="margin:0;font-size:var(--fs-body);line-height:1.5;">` +
        `<strong>${n}</strong> equipo(s) de <strong>${esc(cliente)}</strong> ya están en la Base PoC. ` +
        `${puedePedir ? 'Pídele a plataforma que cree los IDs y, si quieres, imprime la hoja de programación.' : '¿Imprimes la hoja de programación ahora?'}</p>`,
      buttons: [
        { action: 'lista', label: 'Ir a la Base PoC' },
        { action: 'imprimir', label: 'Imprimir la hoja', icon: 'printer', primary: !puedePedir },
        ...(puedePedir ? [{ action: 'pedir', label: 'Pedir a plataforma', icon: 'send', primary: true }] : []),
      ],
      onAction: async (action, root) => {
        if (action === 'pedir') {
          const btn = root.querySelector('[data-sheet-action="pedir"]');
          try {
            const radios = (await Promise.all(ids.map(id => PocService.getPocDevice(id)))).filter(d => d && d.deleted !== true);
            const r = await PlataformaUI.pedir(radios, { origen: 'lote' });
            if (r) pedido = true;
            if (r && btn) { btn.disabled = true; btn.textContent = `Pedido: ${r.numero}`; }
          } catch (e) {
            console.error('[nuevo-batch] pedir a plataforma:', e);
            Toast.show('No se pudo abrir la solicitud. Pídela desde la Base PoC.', 'bad');
          }
          return false;   // la hoja sigue abierta: falta imprimir o ir a la lista
        }
        if (puedePedir && !pedido && window.Uso) Uso.accion('plataforma.lote.sin-pedir');
        if (action !== 'imprimir') return action;
        window.open(`imprimir-equipos.html?ids=${encodeURIComponent(JSON.stringify(ids))}`, '_blank');
        if (window.Uso) Uso.accion('poc.imprimir-lote');
        return action;
      },
    });
  } catch (e) { console.warn('[nuevo-batch] hoja del lote:', e); }
}

let detallesBatch = [];

function obtenerValor(...valores) {
  for (const valor of valores) {
    if (typeof valor === "string" && valor.trim() !== "") return valor.trim();
    if (valor !== undefined && valor !== null && typeof valor !== "string") return valor;
  }
  return "";
}

function normalizarBooleanGPS(valor) {
  if (typeof valor === "boolean") return valor;
  if (typeof valor === "number") return valor === 1;
  if (typeof valor === "string") {
    const v = valor.trim().toLowerCase();
    return ["true", "1", "si", "sí", "yes", "y", "✅", "🛰️"].includes(v);
  }
  return false;
}

function normalizarDetalleBatch(item = {}) {
  const modeloIdRaw = obtenerValor(
    item.modelo_id,
    item.modeloId,
    item.model_id,
    item.modelId
  );
  const modeloLabelRaw = obtenerValor(
    item.modelo_label,
    item.modeloLabel,
    item.model_label,
    item.modelLabel,
    item.Modelo,
    item.modelo,
    item.model
  );

  return {
    ...item,
    radio_name: obtenerValor(item.radio_name, item.radioName, item.nombre_radio, item.nombreRadio, item.Nombre, item.nombre),
    gps: normalizarBooleanGPS(obtenerValor(item.gps, item.GPS)),
    modelo_id: typeof modeloIdRaw === "string" ? modeloIdRaw.trim() : String(modeloIdRaw || "").trim(),
    modelo_label: typeof modeloLabelRaw === "string" ? modeloLabelRaw.trim() : String(modeloLabelRaw || "").trim(),
    modelo: typeof modeloLabelRaw === "string" ? modeloLabelRaw.trim() : String(modeloLabelRaw || ""),
    grupos: Array.isArray(item.grupos)
      ? item.grupos
      : (typeof item.grupos === "string" ? item.grupos.split(",") : [])
  };
}

function cargarDesdeJSON(input) {
  procesarArchivoJSON(input.files[0]);
  // Permite re-adjuntar el mismo archivo (de lo contrario 'change' no se vuelve a disparar).
  input.value = "";
}

function procesarArchivoJSON(file) {
  if (!file) return;

  const esJson = file.type === "application/json" || /\.json$/i.test(file.name);
  if (!esJson) {
    Toast.show('El archivo debe ser un .json', 'bad');
    return;
  }

  const reader = new FileReader();
  reader.onload = async function (e) {
    try {
      const dataRaw = JSON.parse(e.target.result);
      // Un archivo suelto no es un lote de la cola: si REEMPLAZA al que se
      // abrió, este guardado ya no lo marca como cargado. Si solo completa
      // los que faltan, el lote de la cola sigue siendo la base.
      await aplicarLoteVendedor(dataRaw, { origen: `Archivo ${file.name || 'cargado'}`, alReemplazar: soltarLotePreparado });
    } catch (err) {
      Toast.show('Error al leer el archivo JSON: ' + err, 'bad');
    }
  };
  reader.readAsText(file);
}

// Cascada del lote del vendedor. La comparten el archivo JSON y los lotes
// preparados de la cola (poc_lotes_preparados.filas es el mismo arreglo), así
// que "Cargar" deja la página exactamente como soltar el archivo.
async function aplicarLoteVendedor(dataRaw, { origen = 'Archivo cargado', alReemplazar = null } = {}) {
  if (!Array.isArray(dataRaw)) throw "Formato inválido";
  const data = dataRaw.map(normalizarDetalleBatch);

  // Hay radios esperando su programación: este archivo puede ser lo que el
  // vendedor mandó para ellos. Solo si es del MISMO cliente.
  const pend = filasPorCompletar().length;
  const clienteActual = document.getElementById("cliente")?.value || "";
  const otroCliente = !!(data[0]?.cliente_id && clienteActual && data[0].cliente_id !== clienteActual);
  if (pend && !otroCliente) {
    const cuerpo = `${betaChip()} En el lote hay <b>${pend} radio(s) sin programación</b> y este archivo trae ${data.length}.<br><br>` +
      `<b>Completar</b> llena solo esos ${pend} (por modelo) y deja todo lo demás como está. ` +
      `<b>Reemplazar</b> descarta el lote actual y empieza con este archivo.`;
    const accion = typeof Modal.sheet === 'function'
      ? await Modal.sheet({ title: '¿Este archivo completa lo que falta?', icon: 'file-plus', html: cuerpo, buttons: [
          { action: 'cancelar', label: 'Cancelar' },
          { action: 'reemplazar', label: 'Reemplazar el lote' },
          { action: 'completar', label: `Completar los ${pend}`, primary: true },
        ] })
      : (await Modal.confirm({ title: '¿Este archivo completa lo que falta?', confirmLabel: `Completar los ${pend}`, message: cuerpo }) ? 'completar' : 'cancelar');
    if (!accion || accion === 'cancelar') return null;
    if (accion === 'completar') {
      const r = completarConArchivo(data, origen);
      refrescarPreviews();
      const partes = [`${origen}: ${r.completados} radio(s) completados`];
      if (r.siguen) partes.push(`${r.siguen} siguen sin programación — pídesela al vendedor`);
      if (r.sobran) partes.push(`${r.sobran} fila(s) del archivo no tenían a quién completar (otro modelo o ya llenos)`);
      Toast.show(partes.join(' · ') + '.', (r.siguen || r.sobran) ? 'warn' : 'ok');
      return { modo: 'completar', ...r };
    }
  }
  if (alReemplazar) alReemplazar();
  // El archivo manda sobre lo jalado del saliente: si recepción sube un
  // JSON, ese es el detalle del lote (y vuelve a casar por posición).
  olvidarDetalleSaliente();
  detallesBatch = data;

  // El JSON del vendedor manda: dispara toda la cascada para que recepción
  // solo revise y guarde.
  //  1) Auto-seleccionar el cliente del archivo → jala IP + carga contratos.
  const clienteOk = await autoSeleccionarCliente(data[0]?.cliente_id || "", data[0]?.cliente_nombre || "");
  //  2) Proponer el próximo Unit ID (si el campo está vacío).
  await proponerProximoUnitId();
  //  3) Intentar jalar los seriales del contrato automáticamente.
  let contratoJalado = null;
  if (clienteOk) {
    try { contratoJalado = await autoJalarContrato(data.length); }
    catch (err) { console.warn('[nuevo-batch] auto-jalar contrato falló:', err); }
  }
  //  4) Pintar el preview combinado (auto-jalar ya lo refresca; esto cubre el
  //     caso sin contrato jalado).
  refrescarPreviews();

  const partes = [`${origen}: ${data.length} equipos`];
  if (clienteOk) partes.push('cliente e IP autocompletados');
  if (contratoJalado) partes.push(`seriales jalados del contrato ${contratoJalado}`);
  else if (clienteOk) partes.push('elige el contrato y jala los seriales');
  Toast.show(partes.join(' · ') + '.', 'ok');
  return data;
}

// ── Lotes preparados por ventas (traspaso dentro del app) ──────────────────
// El vendedor envía el lote desde "Preparar lote (Ventas)" y cae aquí, en la
// cola; ya no viaja un archivo por correo o WhatsApp (auditoría UX
// 2026-09-28, 4.7 #9). `loteActivo` es el lote abierto con "Cargar": al crear
// los equipos se marca 'cargado' con sus ids.
let loteActivo = null;
let lotesQueCompletan = [];   // lotes de la cola que solo completaron radios pendientes
let lotesPendientes = [];

function soltarLotePreparado() {
  loteActivo = null;
  lotesQueCompletan = [];
  const nota = document.getElementById("nbPaso1Nota");
  if (nota) nota.textContent = "";
}

function _escLote(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function haceCuantoLote(ms) {
  if (!ms) return "";
  const min = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (min < 1) return "hace un momento";
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.round(h / 24);
  return `hace ${d} día${d === 1 ? "" : "s"}`;
}

async function cargarLotesPreparados() {
  const box = document.getElementById("nbLotesPrep");
  const cont = document.getElementById("nbLotesPrepLista");
  if (!box || !cont) return;
  try {
    lotesPendientes = await PocService.getLotesPendientes();
  } catch (e) {
    console.warn("[nuevo-batch] no se pudieron leer los lotes preparados:", e);
    return;
  }
  box.hidden = !lotesPendientes.length;
  const cnt = document.getElementById("nbLotesPrepCount");
  if (cnt) cnt.textContent = String(lotesPendientes.length);
  cont.innerHTML = lotesPendientes.map(l => {
    const vend = l.creado_por_nombre || l.creado_por_email || "—";
    const parte = l.partes > 1 ? ` · parte ${l.parte} de ${l.partes}` : "";
    const activo = (loteActivo && loteActivo.id === l.id) || lotesQueCompletan.some(x => x.id === l.id);
    return `<tr${activo ? ' class="nb-lote-activo"' : ""}>
      <td><strong>${_escLote(l.cliente_nombre || "sin cliente")}</strong><div class="nb-lote-sub">#${_escLote(l.codigo || l.id.slice(0, 6))}${parte}${l.notas ? " · " + _escLote(l.notas) : ""}</div></td>
      <td>${_escLote(vend)}</td>
      <td style="text-align:right;">${l.total ?? (l.filas || []).length}</td>
      <td>${_escLote(haceCuantoLote(l.creado_at?.toMillis?.()))}</td>
      <td class="nb-lote-acc">
        <button type="button" class="btn btn-primary btn-sm" data-lote-cargar="${_escLote(l.id)}"><i data-lucide="upload"></i> ${activo ? "Abierto" : "Cargar"}</button>
        <button type="button" class="btn btn-ghost btn-sm" data-lote-descartar="${_escLote(l.id)}" title="Descartar este lote"><i data-lucide="x-circle"></i> Descartar</button>
      </td></tr>`;
  }).join("");
  if (typeof lucide !== "undefined") lucide.createIcons();
}

// Abre un lote de la cola: lee el doc FRESCO (otra recepcionista pudo
// cargarlo) y lo pasa por la misma cascada que el archivo.
async function cargarLotePreparado(id) {
  if (!id) return false;
  let lote;
  try { lote = await PocService.getLotePreparado(id); }
  catch (e) {
    console.error("[nuevo-batch] no se pudo leer el lote preparado:", e);
    Toast.show("No se pudo abrir el lote. Revisa tu conexión e intenta de nuevo.", "bad");
    return false;
  }
  if (!lote) { Toast.show("Ese lote ya no existe.", "bad"); return false; }
  if (lote.estado !== "pendiente") {
    const quien = lote.estado === "cargado"
      ? `ya lo cargó ${lote.cargado_por?.nombre || lote.cargado_por?.email || "recepción"}`
      : `se descartó${lote.motivo_descarte ? ": " + lote.motivo_descarte : ""}`;
    Toast.show(`El lote #${lote.codigo || id.slice(0, 6)} de ${lote.cliente_nombre || "este cliente"} ${quien}.`, "warn");
    cargarLotesPreparados();
    return false;
  }
  let r;
  try {
    r = await aplicarLoteVendedor(lote.filas || [], { origen: `Lote #${lote.codigo || id.slice(0, 6)} de ${lote.creado_por_nombre || "ventas"}`, alReemplazar: soltarLotePreparado });
  } catch (err) {
    Toast.show("El lote tiene un formato inválido: " + err, "bad");
    return false;
  }
  if (r === null) return false;
  // Completó lo que faltaba: el lote base sigue mandando, y este también se
  // marca 'cargado' al guardar (el vendedor lo ve en "Mis lotes enviados").
  if (r?.modo === 'completar') {
    lotesQueCompletan.push({ id, codigo: lote.codigo || id.slice(0, 6) });
    cargarLotesPreparados();
    return true;
  }
  loteActivo = { id, codigo: lote.codigo || id.slice(0, 6), cliente_nombre: lote.cliente_nombre || "" };
  const notas = document.getElementById("notas");
  if (notas && !notas.value.trim() && lote.notas) notas.value = lote.notas;
  const nota = document.getElementById("nbPaso1Nota");
  if (nota) nota.textContent = `lote #${loteActivo.codigo} de ${lote.creado_por_nombre || lote.creado_por_email || "ventas"}`;
  cargarLotesPreparados();
  return true;
}

async function descartarLotePreparadoUI(id) {
  const l = lotesPendientes.find(x => x.id === id);
  const motivo = await Modal.prompt({
    title: "Descartar lote preparado",
    confirmLabel: "Descartar",
    multiline: true,
    message: `El lote #${_escLote(l?.codigo || id.slice(0, 6))} de ${_escLote(l?.cliente_nombre || "este cliente")} sale de la cola. ` +
      "No se borra: el vendedor verá el motivo en sus lotes enviados. ¿Por qué se descarta?",
  });
  if (motivo == null) return;
  if (String(motivo).trim().length < 3) { Toast.show("Escribe el motivo (el vendedor lo va a leer).", "warn"); return; }
  try {
    const user = firebase.auth().currentUser;
    const nombre = window.Sesion?.nombre ? await Sesion.nombre(user) : "";
    await PocService.descartarLotePreparado(id, motivo, { user, nombre });
    if (loteActivo && loteActivo.id === id) soltarLotePreparado();
    Toast.show("Lote descartado.", "ok");
  } catch (e) {
    console.error("[nuevo-batch] no se pudo descartar el lote:", e);
    Toast.show("No se pudo descartar (quizá otra persona ya lo cargó). Actualizo la lista.", "bad");
  }
  cargarLotesPreparados();
}

// ?lote=<id> (enlace del correo y de la señal del home): abre el lote directo.
function loteDeLaUrl() {
  const m = /[?&]lote=([^&#]+)/.exec(window.location?.search || "");
  return m ? decodeURIComponent(m[1]) : "";
}

async function registrarCliente(nombreCliente) {
  if (!nombreCliente) return;

  const nombre = nombreCliente.trim();
  if (await ClientesService.existsByNorm("nombre", nombre)) return; // ya existe

  await ClientesService.createCliente({
    nombre,
    fecha_creacion: new Date()
  });
}



// --- Puente window (F1, docs/plans/PLAN_MIGRACION_MODULAR.md) ---
// Estos nombres los usan otros archivos o el HTML (onclick / inline). Hoy son
// globales porque el archivo es un <script> clásico; al empaquetarse como
// módulo ES dejarían de serlo. El puente los publica de forma explícita.
Object.assign(window, {
  cargarDesdeJSON, cargarLotePreparado, gpsEditar, grupoAgregar, grupoAplicarModelo, grupoQuitar,
  nombreEditar,
  // onclick="completarFilasFaltantes()" del aviso "Agregar las N filas que
  // faltan": sin el puente el botón daba ReferenceError en producción.
  completarFilasFaltantes
});

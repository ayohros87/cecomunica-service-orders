/**
 * admin-kpi-ingresos.js — clasificador de ingresos del mes (informe ejecutivo).
 *
 * Asistente en cinco pasos sobre kpi_ingresos/{mes}:
 *   1 Traer     lee de QuickBooks las ventas del mes (callable ingresosQbo); el
 *               Excel «Ventas por Cliente Detalle» queda de respaldo.
 *   2 Clasificar corre las reglas (js/domain/ingresosClasificador.js) en el navegador.
 *   3 Revisar   cambios manuales por renglón o factura, con motivo y bitácora.
 *   4 Ajustes   gobierno no facturado, notas de las NC grandes, segmento por modelo.
 *   5 Informe   columna del mes, puente contra QuickBooks, cuadre con contabilidad
 *               y cierre: escribe recurrente/POC/sistema/ventas/otros/ajustes/total
 *               en kpi_reports/{mes} (el resto del reporte —suscriptores, comentarios,
 *               estado— no se toca).
 *
 * Las reglas no se guardan: se recalculan de la foto de QBO. Lo que se guarda es
 * lo que decide una persona (cambios, ajustes, notas, cierre).
 *
 * Archivo nuevo: Firebase modular (PLAN_MIGRACION_MODULAR.md §8). KpiReportsService
 * (compat) se reutiliza tal cual para kpi_reports.
 */
import { dbModular as db, auth, fns } from '/js/firebase-init.js';
import { doc, collection, getDoc, getDocs, setDoc, writeBatch, serverTimestamp } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';

(function () {
  'use strict';

  const IC = () => window.IngresosClasificador;
  const K = () => window.KpiDerived;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fm = (n) => (n == null || isNaN(n)) ? '—'
    : (n < 0 ? '−' : '') + Math.abs(n).toLocaleString('es-PA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const PASOS = [['traer', 'Traer'], ['clasificar', 'Clasificar'], ['revisar', 'Revisar'], ['ajustes', 'Ajustes'], ['informe', 'Informe']];
  const PAGINA = 60;
  const UMBRAL_NOTA = 5000;     // NC desde este monto piden nota para la junta
  const TROZO = 300;
  const COLOR = {
    'Recurrente': 'var(--navy)', 'Contratos': 'var(--accent)', 'Taller': 'var(--ki-taller, #7A5AF8)', 'Ventas': 'var(--ok)',
    'Otros Meses Gobierno': 'var(--fg-4)', 'Otros Meses': 'var(--fg-4)', 'Otros Ingresos': 'var(--fg-4)',
    'Notas de Crédito': 'var(--bad)', 'Facturas anuladas': 'var(--gray-300)', 'Facturas XXX': 'var(--gray-300)', 'Por revisar': 'var(--warn)',
  };

  const S = {
    mes: null, doc: null, lineas: [], byK: new Map(), reglas: null,
    ov: {}, bitacora: [], gob: [], notas: {}, contab: null, cerrado: false,
    segExtra: {}, prevKpi: null, gobCopiado: false,
    paso: 'traer', filtro: 'Por revisar', q: '', page: 0, porFactura: true,
  };

  const refMes = () => doc(db, 'kpi_ingresos', S.mes);
  const refConfig = () => doc(db, 'kpi_ingresos', 'config');
  const yo = () => auth.currentUser;
  function icons() { if (window.lucide?.createIcons) lucide.createIcons(); }

  function mesAnterior(key) { return K().addMonths(key, -1); }
  function mesPorDefecto() {
    const h = new Date();
    return mesAnterior(K().mesKey(h.getFullYear(), h.getMonth() + 1));
  }

  // ── datos ────────────────────────────────────────────────────────────────
  function tabs() {
    if (!S.reglas) return {};
    return Object.assign({}, S.reglas.tab, S.ov);
  }
  function tabDe(l) { return S.ov[l.k] ?? S.reglas.tab[l.k]; }
  function informe() {
    return IC().informe(S.lineas, tabs(), {
      gob: S.gob.map((g) => ({ seg: g.seg, monto: g.monto })),
      segExtra: S.segExtra, anuladas: S.reglas.anuladas,
    });
  }

  async function guardar(campos) {
    const u = yo();
    const data = { ...campos, updated_at: serverTimestamp(), updated_by: u ? u.uid : null };
    await setDoc(refMes(), data, { mergeFields: Object.keys(data) });
  }
  let tGuardar = null;
  // Guardado con espera. Las fuentes pendientes se juntan: escribir una nota
  // justo después de tocar el gobierno no facturado no debe perder lo segundo.
  const pendientes = [];
  function guardarLuego(campos) {
    pendientes.push(campos);
    clearTimeout(tGuardar);
    tGuardar = setTimeout(() => { guardarYa(); }, 600);
  }
  // Escribe ya lo pendiente (antes de cambiar de mes o de cerrar: refMes()
  // sigue a S.mes y un guardado tardío caería en el otro mes).
  function guardarYa() {
    clearTimeout(tGuardar);
    if (!pendientes.length) return Promise.resolve();
    const data = Object.assign({}, ...pendientes.splice(0).map((f) => f()));
    return guardar(data).catch((e) => Toast.show('No se guardó: ' + e.message, 'bad'));
  }

  async function cargarMes(mes) {
    await guardarYa();
    S.mes = mes;
    $('mes').value = mes;
    $('estadoCarga').hidden = false;
    $('estadoCarga').textContent = `Cargando ${K().labelLargo(mes).toLowerCase()}…`;
    PASOS.forEach(([k]) => { $('p-' + k).hidden = true; });
    const [snap, trozos, cfg, prevKpi, prevIng] = await Promise.all([
      getDoc(refMes()),
      getDocs(collection(db, 'kpi_ingresos', mes, 'lineas')),
      getDoc(refConfig()),
      KpiReportsService.getMes(mesAnterior(mes)),
      getDoc(doc(db, 'kpi_ingresos', mesAnterior(mes))),
    ]);
    const d = snap.exists() ? snap.data() : {};
    S.doc = d;
    S.lineas = trozos.docs.sort((a, b) => a.id.localeCompare(b.id)).flatMap((x) => x.data().lineas || []);
    S.byK = new Map(S.lineas.map((l) => [l.k, l]));
    S.ov = d.overrides || {};
    S.bitacora = d.bitacora || [];
    S.notas = d.notas || {};
    S.contab = d.contab ?? null;
    S.cerrado = !!d.cerrado;
    S.segExtra = (cfg.exists() && cfg.data().segmentos) || {};
    S.prevKpi = prevKpi;
    S.gobCopiado = false;
    if (Array.isArray(d.gob)) S.gob = d.gob;
    else {
      // Primer uso del mes: se parte de los clientes del mes anterior (el COMPARA cambia poco).
      const pg = prevIng.exists() ? prevIng.data().gob : null;
      S.gob = Array.isArray(pg) ? pg.map((g) => ({ ...g })) : [];
      S.gobCopiado = S.gob.length > 0;
    }
    S.reglas = S.lineas.length ? IC().clasificar(S.lineas, mes) : null;
    $('estadoCarga').hidden = true;
    const h = location.hash.slice(1);
    irA(PASOS.some(([k]) => k === h) ? h : (S.lineas.length ? (S.paso === 'traer' ? 'clasificar' : S.paso) : 'traer'), true);
  }

  // ── navegación ───────────────────────────────────────────────────────────
  function irA(paso, sinScroll) {
    if (!S.lineas.length && paso !== 'traer') paso = 'traer';
    S.paso = paso;
    if (location.hash !== '#' + paso) history.replaceState(null, '', `?mes=${S.mes}#${paso}`);
    pintar();
    if (!sinScroll) window.scrollTo(0, 0);
  }
  function pintarPasos() {
    const i = PASOS.findIndex(([k]) => k === S.paso);
    $('pasos').innerHTML = PASOS.map(([k, l], j) =>
      `<button type="button" data-paso="${k}" class="${k === S.paso ? 'on' : ''} ${j < i || (S.cerrado && j <= 4) ? 'hecho' : ''}" ${!S.lineas.length && j > 0 ? 'disabled' : ''}>
        <b>${j + 1}</b>${l}</button>`).join('');
    $('bannerCerrado').hidden = !S.cerrado;
    if (S.cerrado) {
      const f = S.doc.cerrado_at?.toDate ? S.doc.cerrado_at.toDate().toLocaleString('es-PA') : '';
      $('cerradoTxt').textContent = `${K().labelLargo(S.mes)} está cerrado${f ? ' desde el ' + f : ''}. Sus números ya están en el reporte a la junta.`;
    }
  }
  function pintar() {
    pintarPasos();
    PASOS.forEach(([k]) => { $('p-' + k).hidden = k !== S.paso; });
    ({ traer: pTraer, clasificar: pClasificar, revisar: pRevisar, ajustes: pAjustes, informe: pInforme })[S.paso]();
    icons();
  }

  // ── 1 traer ──────────────────────────────────────────────────────────────
  function pTraer() {
    const lec = S.doc.lectura;
    const cuando = S.doc.leido_at?.toDate ? S.doc.leido_at.toDate().toLocaleString('es-PA') : null;
    $('lecturaInfo').innerHTML = lec
      ? `<b>${S.doc.fuente === 'excel' ? 'Cargado desde Excel' : 'Leído de QuickBooks'}</b>${cuando ? ' el ' + esc(cuando) : ''}<br>
         ${lec.renglones.toLocaleString('es-PA')} renglones · ${lec.facturas ?? '—'} facturas · ${lec.notas ?? '—'} notas de crédito · B/. ${fm(lec.total)}`
      : 'Todavía no se han traído las ventas de este mes.';
    $('btnLeer').innerHTML = `<i data-lucide="refresh-cw"></i> ${lec ? 'Volver a leer de QuickBooks' : 'Leer de QuickBooks'}`;
    $('btnLeer').className = `btn ${lec ? 'btn-ghost' : 'btn-primary'}`;
    $('btnLeer').disabled = S.cerrado;
    $('btnExcel').disabled = S.cerrado;
    $('btnAClasificar').hidden = !S.lineas.length;

    if (!S.lineas.length) { $('checksTraer').innerHTML = ''; return; }
    const { y, m } = K().parseKey(S.mes);
    const sufijo = `/${String(m).padStart(2, '0')}/${y}`;
    const fuera = S.lineas.filter((l) => !String(l.fecha).endsWith(sufijo)).length;
    const dias = [...new Set(S.lineas.map((l) => String(l.fecha).slice(0, 2)))].sort();
    const ultimoDia = new Date(y, m, 0).getDate();
    const xxx = new Set(S.lineas.filter((l) => String(l.num).toUpperCase().startsWith('XXX')).map((l) => l.num)).size;
    const docs = new Set(S.lineas.map((l) => l.tipo + l.num)).size;
    const ch = [
      [fuera === 0, fuera === 0 ? `Todos los renglones son de ${K().labelLargo(S.mes).toLowerCase()}` : `${fuera} renglones con fecha fuera del mes`],
      [+dias[dias.length - 1] >= ultimoDia - 3, `Facturas del día ${+dias[0]} al ${+dias[dias.length - 1]} (el mes tiene ${ultimoDia})`],
      [true, `${docs} documentos, ${S.lineas.length.toLocaleString('es-PA')} renglones`],
      [null, xxx ? `${xxx} facturas XXX: quedan fuera del informe porque no se fiscalizaron` : 'Sin facturas XXX'],
    ];
    $('checksTraer').innerHTML = ch.map(([ok, t]) => `<li><span class="ki-dot ${ok === false ? 'warn' : ok === null ? 'info' : ''}">${ok === false ? '!' : ok === null ? 'i' : '✓'}</span><span>${esc(t)}</span></li>`).join('');
  }

  async function leerQbo() {
    const btn = $('btnLeer');
    if (S.lineas.length && Object.keys(S.ov).length) {
      const ok = await Modal.confirm({ title: 'Volver a leer', message: 'Se reemplaza la foto de las ventas. Los cambios manuales se conservan en los renglones que sigan existiendo.' });
      if (!ok) return;
    }
    btn.disabled = true;
    btn.innerHTML = '<i data-lucide="loader"></i> Leyendo QuickBooks…'; icons();
    try {
      const { data } = await httpsCallable(fns, 'ingresosQbo', { timeout: 150000 })({ action: 'leer', mes: S.mes });
      Toast.show(`Leídos ${data.renglones.toLocaleString('es-PA')} renglones de QuickBooks.`, 'ok');
      await cargarMes(S.mes);
      irA('traer', true);
    } catch (err) {
      console.error(err);
      Toast.show('No se pudo leer QuickBooks: ' + (err.message || err), 'bad');
      btn.disabled = false; pTraer(); icons();
    }
  }

  async function subirExcel(file) {
    try {
      await cargarXLSX();
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: false });
      let lineas = null, error = null;
      for (const nombre of wb.SheetNames) {
        try { lineas = IC().parseExcel(XLSX.utils.sheet_to_json(wb.Sheets[nombre], { header: 1, raw: true })); break; }
        catch (e) { error = e; }
      }
      if (!lineas) throw error || new Error('El archivo no tiene hojas.');
      const total = IC().r2(lineas.reduce((a, l) => a + l.imp, 0));
      const ok = await Modal.confirm({ title: 'Cargar Excel de respaldo',
        message: `${file.name}: ${lineas.length.toLocaleString('es-PA')} renglones por B/. ${fm(total)}. Reemplaza la lectura actual del mes. ¿Continuar?` });
      if (!ok) return;
      const trozosViejos = await getDocs(collection(db, 'kpi_ingresos', S.mes, 'lineas'));
      const n = Math.ceil(lineas.length / TROZO);
      const batch = writeBatch(db);
      trozosViejos.docs.filter((d) => !(Number(d.id) < n)).forEach((d) => batch.delete(d.ref));
      for (let i = 0; i < n; i++) {
        batch.set(doc(db, 'kpi_ingresos', S.mes, 'lineas', String(i).padStart(3, '0')), { i, lineas: lineas.slice(i * TROZO, (i + 1) * TROZO) });
      }
      const facturas = new Set(lineas.filter((l) => !IC().esNota(l.tipo)).map((l) => l.num)).size;
      const notas = new Set(lineas.filter((l) => IC().esNota(l.tipo)).map((l) => l.num)).size;
      batch.set(refMes(), {
        mes: S.mes, fuente: 'excel', archivo: file.name,
        leido_at: serverTimestamp(), leido_por: yo()?.uid || null,
        lectura: { renglones: lineas.length, facturas, notas, total, trozos: n },
      }, { merge: true });
      await batch.commit();
      Toast.show('Excel cargado.', 'ok');
      await cargarMes(S.mes);
      irA('traer', true);
    } catch (err) {
      console.error(err);
      Toast.show('No pude leer el Excel: ' + err.message, 'bad');
    }
  }

  // ── 2 clasificar ─────────────────────────────────────────────────────────
  function pClasificar() {
    const inf = informe();
    const pr = inf.nTab['Por revisar'] || 0, ed = Object.keys(S.ov).length;
    $('clasTitulo').textContent = pr ? `${pr} renglones esperan su decisión` : 'Todo clasificado';
    $('clasLead').textContent = `Las reglas clasificaron ${(S.lineas.length - pr).toLocaleString('es-PA')} de ${S.lineas.length.toLocaleString('es-PA')} renglones${ed ? `; hay ${ed} cambios manuales` : ''}.`;
    const ts = IC().PESTANAS.filter((t) => inf.nTab[t]);
    const max = Math.max(...ts.map((t) => Math.abs(inf.porTab[t])), 1);
    $('barras').innerHTML = ts.map((t) => `<button type="button" class="ki-bar" data-tab="${esc(t)}">
        <span class="lbl">${esc(t)}</span>
        <span class="tr"><i style="width:${Math.abs(inf.porTab[t]) / max * 100}%;background:${COLOR[t] || 'var(--fg-4)'}"></i></span>
        <span class="v">${fm(inf.porTab[t])}</span><span class="n">${inf.nTab[t]}</span></button>`).join('');
    $('clasStats').innerHTML = [['Total del informe', inf.total_ingresos], ['Recurrente', inf.recurrente], ['Ventas', inf.ventas]]
      .map(([l, v]) => `<div class="ki-stat"><span>${l}</span><b>${fm(v)}</b></div>`).join('');
    const clis = [...new Set(S.lineas.filter((l) => tabDe(l) === 'Por revisar').map((l) => l.cli))];
    $('clasPend').innerHTML = pr
      ? `<div class="ki-callout"><span class="ki-dot warn">!</span><div><b>${pr} por revisar · B/. ${fm(inf.porTab['Por revisar'])}</b><div class="ts">${esc(clis.slice(0, 6).join(', '))}${clis.length > 6 ? '…' : ''}</div></div></div>`
      : '<div class="ki-callout ok"><span class="ki-dot">✓</span><b>No queda nada por revisar.</b></div>';
  }

  // ── 3 revisar ────────────────────────────────────────────────────────────
  function filtradas() {
    const q = IC().norm(S.q.trim());
    return S.lineas.filter((l) => {
      const t = tabDe(l);
      if (S.filtro === 'Editados') { if (!(l.k in S.ov)) return false; }
      else if (S.filtro !== 'Todos' && t !== S.filtro) return false;
      return !q || IC().norm(`${l.cli} ${l.num} ${l.prod} ${l.desc}`).includes(q);
    });
  }
  function pRevisar() {
    const inf = informe(), ed = Object.keys(S.ov).length;
    $('chips').innerHTML = ['Por revisar', 'Editados', 'Todos', ...IC().PESTANAS.filter((t) => t !== 'Por revisar')].map((t) => {
      const c = t === 'Todos' ? S.lineas.length : t === 'Editados' ? ed : (inf.nTab[t] || 0);
      if (!c && !['Por revisar', 'Editados', 'Todos'].includes(t)) return '';
      return `<button type="button" class="ki-chip ${S.filtro === t ? 'on' : ''} ${t === 'Por revisar' && c ? 'warn' : ''}" data-filtro="${esc(t)}">${esc(t)} <em>${c}</em></button>`;
    }).join('');
    const lista = filtradas(), paginas = Math.max(1, Math.ceil(lista.length / PAGINA));
    S.page = Math.min(S.page, paginas - 1);
    const parte = lista.slice(S.page * PAGINA, (S.page + 1) * PAGINA);
    let prev = null;
    const opciones = (t) => IC().PESTANAS.map((x) => `<option ${x === t ? 'selected' : ''}>${esc(x)}</option>`).join('');
    $('tbodyLineas').innerHTML = parte.length ? parte.map((l) => {
      const t = tabDe(l), nueva = l.num !== prev; prev = l.num;
      const man = l.k in S.ov;
      return `<tr class="${man ? 'ki-ed' : ''} ${nueva ? 'ki-nueva' : ''}">
        <td>${nueva ? `<b>${esc(l.num)}</b><div class="ts">${esc(l.fecha)}${IC().esNota(l.tipo) ? ' · NC' : ''}</div>` : ''}</td>
        <td>${nueva ? esc(l.cli) : ''}</td>
        <td class="ki-desc"><b>${esc(l.prod || '—')}</b>${esc(l.desc)}</td>
        <td class="num">${fm(l.imp)}</td>
        <td><select data-k="${esc(l.k)}" aria-label="Pestaña del renglón" ${S.cerrado ? 'disabled' : ''}>${opciones(t)}</select>
          <div class="ki-why">${man ? '<b>Cambio manual.</b> ' : ''}${esc(S.reglas.razon[l.k] || '')}</div></td>
      </tr>`;
    }).join('') : `<tr><td colspan="5" class="ts" style="padding:24px;">${S.filtro === 'Por revisar' ? 'No queda nada por revisar.' : 'Sin renglones para este filtro.'}</td></tr>`;
    $('pagInfo').textContent = lista.length ? `${S.page * PAGINA + 1}–${Math.min(lista.length, (S.page + 1) * PAGINA)} de ${lista.length}` : '';
    $('btnPrev').disabled = S.page === 0;
    $('btnNext').disabled = S.page >= paginas - 1;
    pintarBitacora();
    $('revStats').innerHTML = `<div class="ki-stat"><span>Total del informe</span><b>${fm(inf.total_ingresos)}</b></div>
      <div class="ki-stat"><span>Por revisar</span><b class="${inf.nTab['Por revisar'] ? 'warn' : 'ok'}">${inf.nTab['Por revisar'] || 0}</b></div>`;
  }
  function pintarBitacora() {
    $('bitVacia').hidden = S.bitacora.length > 0;
    $('btnDeshacer').disabled = !S.bitacora.length || S.cerrado;
    $('bitacora').innerHTML = S.bitacora.slice().reverse().slice(0, 80).map((e, j) => {
      const i = S.bitacora.length - 1 - j;
      const f = e.ts ? new Date(e.ts).toLocaleString('es-PA', { dateStyle: 'short', timeStyle: 'short' }) : '';
      return `<li><b>${esc(e.num)}</b> ${esc(e.cli)}<br>${esc(e.de)} → <b>${esc(e.a)}</b> · ${e.ks.length} renglón${e.ks.length > 1 ? 'es' : ''} · B/. ${fm(e.monto)}
        ${e.motivo ? `<br><span class="ts">${esc(e.motivo)}</span>` : ''}
        <div class="ki-bit-pie"><span class="ts">${esc(e.por || '')} · ${esc(f)}</span>
        <label><input type="checkbox" data-regla="${i}" ${e.regla ? 'checked' : ''} ${S.cerrado ? 'disabled' : ''}> Proponer como regla</label></div></li>`;
    }).join('');
  }
  function guardarCambios() {
    return guardar({ overrides: S.ov, bitacora: S.bitacora.slice(-1000) })
      .catch((e) => Toast.show('No se guardó el cambio: ' + e.message, 'bad'));
  }
  function cambiar(k, a) {
    const l = S.byK.get(k); if (!l) return;
    const de = tabDe(l);
    if (de === a) return;
    const ks = S.porFactura ? S.lineas.filter((x) => x.num === l.num && x.tipo === l.tipo && tabDe(x) === de).map((x) => x.k) : [k];
    ks.forEach((x) => { if (S.reglas.tab[x] === a) delete S.ov[x]; else S.ov[x] = a; });
    S.bitacora.push({ ks, de, a, num: l.num, cli: l.cli, monto: IC().r2(ks.reduce((s, x) => s + S.byK.get(x).imp, 0)),
      motivo: $('motivo').value.trim(), regla: false, ts: new Date().toISOString(), por: yo()?.email || '' });
    $('motivo').value = '';
    guardarCambios();
    pRevisar();
    Toast.show(`${ks.length} renglón${ks.length > 1 ? 'es' : ''} → ${a}`, 'ok');
  }
  function deshacer() {
    const e = S.bitacora.pop(); if (!e) return;
    e.ks.forEach((x) => { if (S.reglas.tab[x] === e.de) delete S.ov[x]; else S.ov[x] = e.de; });
    guardarCambios();
    pRevisar();
    Toast.show('Cambio deshecho.', 'ok');
  }

  // ── 4 ajustes ────────────────────────────────────────────────────────────
  function pAjustes() {
    const inf = informe(), dis = S.cerrado ? 'disabled' : '';
    $('gobAviso').hidden = !S.gobCopiado;
    $('tbodyGob').innerHTML = S.gob.length ? S.gob.map((g, i) => `<tr>
        <td><input id="gc${i}" data-g="${i}" data-campo="cliente" value="${esc(g.cliente)}" aria-label="Cliente" ${dis}></td>
        <td><select id="gs${i}" data-g="${i}" data-campo="seg" aria-label="Segmento" ${dis}>
          <option value="poc" ${g.seg === 'poc' ? 'selected' : ''}>POC</option>
          <option value="sistema" ${g.seg !== 'poc' ? 'selected' : ''}>Sistema y otros</option></select></td>
        <td class="num"><input id="gm${i}" data-g="${i}" data-campo="monto" inputmode="decimal" value="${esc(g.monto)}" aria-label="Monto" ${dis}></td>
        <td><button type="button" class="btn btn-ghost btn-sm" data-quitar-gob="${i}" title="Quitar" ${dis}><i data-lucide="x"></i></button></td>
      </tr>`).join('') : '<tr><td colspan="4" class="ts" style="padding:14px;">Sin clientes de gobierno no facturado este mes.</td></tr>';
    $('gobTot').textContent = `POC B/. ${fm(inf.gob_poc)} · Sistema y otros B/. ${fm(inf.gob_sistema)}`;
    $('btnAgregarGob').disabled = S.cerrado;

    $('ncs').innerHTML = (inf.ncs.length ? inf.ncs.map((o) => {
      const grande = o.monto >= UMBRAL_NOTA;
      return `<div class="ki-nc"><div class="ki-row"><b class="ki-sp">NC ${esc(o.num)} · ${esc(o.cli)}</b><b>B/. ${fm(o.monto)}</b></div>
        ${grande ? `<label class="ki-fld">Nota para la junta<textarea id="nota-${esc(o.num)}" data-nota="${esc(o.num)}" rows="3" ${dis}>${esc(S.notas[o.num] || '')}</textarea></label>`
          : '<p class="ts" style="margin:4px 0 0;">Ajuste ordinario: no necesita nota.</p>'}</div>`;
    }).join('') : '<p class="ts">No hay notas de crédito que resten este mes.</p>')
      + `<div class="ki-row ki-nc-tot"><b class="ki-sp">Otros - Ajustes</b><b>B/. ${fm(inf.ajustes)}</b></div>`;

    const modelos = IC().recurrentePorModelo(S.lineas, tabs(), S.segExtra);
    $('tbodyModelos').innerHTML = modelos.map((o) => `<tr>
        <td><b>${esc(o.modelo)}</b>${o.seg !== o.regla ? ' <span class="ts">(cambiado)</span>' : ''}</td>
        <td class="num">${o.facturas}</td><td class="num">${fm(o.imp)}</td>
        <td>${o.modelo === '(sin modelo)' ? '<span class="ts">Sistema y otros</span>' : `<select data-modelo="${esc(o.modelo)}" aria-label="Segmento de ${esc(o.modelo)}" ${dis}>
          <option value="poc" ${o.seg === 'poc' ? 'selected' : ''}>POC</option>
          <option value="sistema" ${o.seg !== 'poc' ? 'selected' : ''}>Sistema y otros</option></select>`}</td>
      </tr>`).join('');
    $('segTot').textContent = `Recurrente facturado: POC B/. ${fm(inf.poc - inf.gob_poc)} · Sistema y otros B/. ${fm(inf.sistema - inf.gob_sistema)}`;
  }
  const guardarGob = () => guardarLuego(() => ({ gob: S.gob.map((g) => ({ cliente: g.cliente || '', seg: g.seg === 'poc' ? 'poc' : 'sistema', monto: Number(g.monto) || 0 })) }));
  const guardarNotas = () => guardarLuego(() => ({ notas: S.notas }));
  async function cambiarSegmento(modelo, seg) {
    const base = IC().recurrentePorModelo(S.lineas, tabs(), null).find((o) => o.modelo === modelo);
    if (base && base.regla === seg) delete S.segExtra[modelo]; else S.segExtra[modelo] = seg;
    try {
      await setDoc(refConfig(), { segmentos: S.segExtra, updated_at: serverTimestamp(), updated_by: yo()?.uid || null }, { mergeFields: ['segmentos', 'updated_at', 'updated_by'] });
      Toast.show(`${modelo} → ${seg === 'poc' ? 'POC' : 'Sistema y otros'} (vale para todos los meses)`, 'ok');
    } catch (e) { Toast.show('No se guardó: ' + e.message, 'bad'); }
    pAjustes(); icons();
  }

  // ── 5 informe ────────────────────────────────────────────────────────────
  function filasInforme(inf) {
    const p = S.prevKpi || {};
    const pd = p.ingresos_desglose || {};
    return [
      ['Ingresos recurrentes', p.recurrente, inf.recurrente, ''],
      ['POC', p.poc, inf.poc, 'sub'],
      ['Sistema y otros', p.sistema, inf.sistema, 'sub'],
      ['Prorrateos y contratos nuevos', pd.contratos, inf.contratos, ''],
      ['Mano de obra y piezas', pd.taller, inf.taller, ''],
      ['Ingresos por ventas', p.ventas, inf.ventas, ''],
      ['Otros - Ajustes (se restan)', p.ajustes, inf.ajustes, 'neg'],
      ['Total ingresos', p.total_ingresos, inf.total_ingresos, 'tot'],
    ];
  }
  function chequeos(inf) {
    const sinXxx = IC().r2(inf.total_qbo - (inf.porTab['Facturas XXX'] || 0));
    const c = S.contab == null || S.contab === '' ? null : Number(S.contab);
    return [
      [!(inf.nTab['Por revisar'] > 0), inf.nTab['Por revisar'] ? `Quedan ${inf.nTab['Por revisar']} renglones por revisar` : 'No queda nada por revisar'],
      [inf.ncs.every((o) => o.monto < UMBRAL_NOTA || (S.notas[o.num] || '').trim()), 'Notas de crédito grandes con su nota para la junta'],
      [c != null && Math.abs(c - sinXxx) <= 1, c == null ? 'Falta el cuadre con contabilidad'
        : (Math.abs(c - sinXxx) <= 1 ? 'Cuadra con contabilidad' : `No cuadra con contabilidad: diferencia B/. ${fm(IC().r2(sinXxx - c))}`)],
    ];
  }
  function pInforme() {
    const inf = informe();
    const prevLbl = K().labelCorto(mesAnterior(S.mes)), lbl = K().labelCorto(S.mes);
    $('infTitulo').textContent = `${K().labelLargo(S.mes)} cierra en B/. ${fm(inf.total_ingresos)}`;
    const pt = S.prevKpi?.total_ingresos;
    $('infLead').textContent = pt ? `${inf.total_ingresos >= pt ? '+' : '−'}${Math.abs((inf.total_ingresos / pt - 1) * 100).toFixed(1)} % frente a ${K().labelLargo(mesAnterior(S.mes)).toLowerCase()}.` : '';
    $('thPrev').textContent = prevLbl.charAt(0).toUpperCase() + prevLbl.slice(1);
    $('thMes').textContent = lbl.charAt(0).toUpperCase() + lbl.slice(1);
    $('tbodyInforme').innerHTML = filasInforme(inf).map(([n, a, b, c]) => `<tr class="ki-fr-${c || 'n'}">
        <td>${n}</td><td class="num ts">${fm(a)}</td><td class="num">${fm(b)}</td></tr>`).join('');

    // Puente: de lo leído en QBO al total del informe.
    const fuera = ['Otros Meses Gobierno', 'Otros Meses', 'Otros Ingresos', 'Por revisar'].filter((t) => inf.porTab[t]);
    const anul = IC().r2((inf.porTab['Facturas anuladas'] || 0) + (inf.porTab['Notas de Crédito'] || 0) + inf.ajustes);
    const sinXxx = IC().r2(inf.total_qbo - (inf.porTab['Facturas XXX'] || 0));
    const filas = [
      ['Ventas netas en QuickBooks (sin XXX)', sinXxx, 'b'],
      ...fuera.map((t) => [`− ${t}`, -inf.porTab[t], '']),
      ...(Math.abs(anul) > 0.005 ? [['− Anuladas que no se cancelan con su NC', -anul, '']] : []),
      ['+ Gobierno no facturado', inf.gob_poc + inf.gob_sistema, ''],
      ['= Total del informe', inf.total_ingresos, 'b'],
    ];
    $('tbodyPuente').innerHTML = filas.map(([n, v, c]) => `<tr class="${c ? 'ki-b' : ''}"><td>${esc(n)}</td><td class="num">${fm(v)}</td></tr>`).join('');

    $('notasInforme').innerHTML = inf.ncs.filter((o) => o.monto >= UMBRAL_NOTA && (S.notas[o.num] || '').trim())
      .map((o) => `<div class="ki-nota">${esc(S.notas[o.num].trim())} Sin este crédito, el ingreso del mes sería B/. ${fm(inf.total_ingresos + o.monto)}.</div>`).join('');

    const ch = chequeos(inf);
    $('checksInforme').innerHTML = ch.map(([ok, t]) => `<li><span class="ki-dot ${ok ? '' : 'warn'}">${ok ? '✓' : '!'}</span><span>${esc(t)}</span></li>`).join('');
    const inp = $('contab');
    if (document.activeElement !== inp) inp.value = S.contab ?? '';
    inp.disabled = S.cerrado;
    $('contabRef').textContent = `QuickBooks sin XXX: B/. ${fm(sinXxx)}`;
    $('btnCerrar').hidden = S.cerrado;
    $('btnCerrar').disabled = !ch[0][0] || !ch[1][0];
    $('btnCerrar').title = ch[0][0] && ch[1][0] ? '' : 'Resuelva lo pendiente primero';
    $('btnReabrir').hidden = !S.cerrado;
    $('lnkReporte').hidden = !S.cerrado;
  }

  async function cerrar() {
    await guardarYa();
    const inf = informe();
    const ch = chequeos(inf);
    const msg = ch[2][0] ? '' : '\n\nOjo: todavía no cuadra con contabilidad.';
    const ok = await Modal.confirm({ title: `Cerrar ${K().labelLargo(S.mes)}`,
      message: `Total B/. ${fm(inf.total_ingresos)}. Se escriben los ingresos del mes en el reporte a la junta y el mes queda fijo.${msg}` });
    if (!ok) return;
    $('btnCerrar').disabled = true;
    const notas = inf.ncs.filter((o) => (S.notas[o.num] || '').trim()).map((o) => ({ num: o.num, cli: o.cli, monto: o.monto, texto: S.notas[o.num].trim() }));
    const resultado = {
      poc: inf.poc, sistema: inf.sistema, recurrente: inf.recurrente, contratos: inf.contratos, taller: inf.taller,
      otros: inf.otros, ventas: inf.ventas, ajustes: inf.ajustes, total_ingresos: inf.total_ingresos,
      gob_poc: inf.gob_poc, gob_sistema: inf.gob_sistema, total_qbo: inf.total_qbo, renglones: S.lineas.length,
    };
    try {
      const existe = await KpiReportsService.getMes(S.mes);
      await KpiReportsService.upsertMes(S.mes, {
        recurrente: inf.recurrente, poc: inf.poc, sistema: inf.sistema,
        contratos: inf.contratos, taller: inf.taller,
        ventas: inf.ventas, otros: inf.otros, ajustes: inf.ajustes, total_ingresos: inf.total_ingresos, concilia: true,
        ingresos_desglose: { contratos: inf.contratos, taller: inf.taller, gob_poc: inf.gob_poc, gob_sistema: inf.gob_sistema, notas },
        ingresos_fuente: 'clasificador',
        ...(existe ? {} : { fuente: 'clasificador', estado: 'borrador' }),
      });
      await guardar({ cerrado: true, cerrado_at: serverTimestamp(), cerrado_por: yo()?.uid || null,
        resultado, contab: S.contab ?? null });
      Toast.show(`${K().labelLargo(S.mes)} cerrado y pasado al reporte.`, 'ok');
      await cargarMes(S.mes);
      irA('informe', true);
    } catch (e) {
      console.error(e);
      Toast.show('No se pudo cerrar: ' + e.message, 'bad');
      $('btnCerrar').disabled = false;
    }
  }
  async function reabrir() {
    const ok = await Modal.confirm({ title: `Reabrir ${K().labelLargo(S.mes)}`,
      message: 'El mes vuelve a ser editable. El reporte a la junta conserva los números del cierre hasta que lo vuelva a cerrar.' });
    if (!ok) return;
    S.bitacora.push({ ks: [], de: 'cerrado', a: 'reabierto', num: '—', cli: 'Mes reabierto', monto: 0, motivo: '', regla: false, ts: new Date().toISOString(), por: yo()?.email || '' });
    await guardar({ cerrado: false, bitacora: S.bitacora.slice(-1000) });
    await cargarMes(S.mes);
  }
  function copiarColumna() {
    const inf = informe();
    const t = [['Ingreso Recurrente POC', inf.poc], ['Ingreso Recurrente Sistema y otros', inf.sistema],
      ['Prorrateos y contratos nuevos', inf.contratos], ['Mano de Obra y piezas', inf.taller], ['Ingresos por Ventas', inf.ventas],
      ['Otros - Ajustes', inf.ajustes], ['Total Ingresos', inf.total_ingresos]].map(([l, v]) => `${l}\t${v.toFixed(2)}`).join('\n');
    navigator.clipboard.writeText(t).then(() => Toast.show('Columna copiada: péguela en el Excel.', 'ok'), () => Toast.show('El navegador no dejó copiar.', 'bad'));
  }

  // ── eventos ──────────────────────────────────────────────────────────────
  function enlazar() {
    document.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b || b.disabled) return;
      if (b.dataset.paso) irA(b.dataset.paso);
      else if (b.dataset.tab) { S.filtro = b.dataset.tab; S.page = 0; irA('revisar'); }
      else if (b.dataset.filtro) { S.filtro = b.dataset.filtro; S.page = 0; pRevisar(); }
      else if (b.dataset.quitarGob) { S.gob.splice(+b.dataset.quitarGob, 1); guardarGob(); pAjustes(); icons(); }
      else {
        switch (b.id) {
          case 'btnLeer': leerQbo(); break;
          case 'btnExcel': $('fileExcel').click(); break;
          case 'btnAClasificar': irA('clasificar'); break;
          case 'btnARevisar': S.filtro = 'Por revisar'; S.page = 0; irA('revisar'); break;
          case 'btnAAjustes': irA('ajustes'); break;
          case 'btnAInforme': irA('informe'); break;
          case 'btnPrev': S.page--; pRevisar(); break;
          case 'btnNext': S.page++; pRevisar(); break;
          case 'btnDeshacer': deshacer(); break;
          case 'btnAgregarGob': S.gob.push({ cliente: '', seg: 'poc', monto: 0 }); guardarGob(); pAjustes(); icons(); break;
          case 'btnCopiar': copiarColumna(); break;
          case 'btnCerrar': cerrar(); break;
          case 'btnReabrir': reabrir(); break;
          default: break;
        }
      }
    });
    document.addEventListener('change', (e) => {
      const t = e.target;
      if (t.matches('#tbodyLineas select')) cambiar(t.dataset.k, t.value);
      else if (t.id === 'porFactura') S.porFactura = t.checked;
      else if (t.dataset.regla !== undefined) { S.bitacora[+t.dataset.regla].regla = t.checked; guardarCambios(); }
      else if (t.dataset.modelo) cambiarSegmento(t.dataset.modelo, t.value);
      else if (t.dataset.g !== undefined && t.tagName === 'SELECT') { S.gob[+t.dataset.g].seg = t.value; guardarGob(); pAjustes(); icons(); }
      else if (t.id === 'fileExcel' && t.files[0]) { const f = t.files[0]; t.value = ''; subirExcel(f); }
      else if (t.id === 'mes' && /^\d{4}-\d{2}$/.test(t.value) && t.value !== S.mes) {
        cargarMes(t.value).catch((err) => Toast.show('Error al cargar: ' + err.message, 'bad'));
      }
    });
    document.addEventListener('input', (e) => {
      const t = e.target;
      if (t.id === 'q') { S.q = t.value; S.page = 0; pRevisar(); }
      else if (t.dataset.g !== undefined && t.tagName === 'INPUT') {
        const g = S.gob[+t.dataset.g];
        g[t.dataset.campo] = t.dataset.campo === 'monto' ? (parseFloat(t.value.replace(/[^\d.-]/g, '')) || 0) : t.value;
        guardarGob();
        const inf = informe();
        $('gobTot').textContent = `POC B/. ${fm(inf.gob_poc)} · Sistema y otros B/. ${fm(inf.gob_sistema)}`;
      } else if (t.dataset.nota) { S.notas[t.dataset.nota] = t.value; guardarNotas(); }
      else if (t.id === 'contab') {
        const v = t.value.replace(/[^\d.-]/g, '');
        S.contab = v === '' ? null : Number(v);
        guardarLuego(() => ({ contab: S.contab }));
        pInforme();
      }
    });
    addEventListener('pagehide', () => { guardarYa(); });
    addEventListener('hashchange', () => {
      const h = location.hash.slice(1);
      if (PASOS.some(([k]) => k === h) && h !== S.paso) irA(h);
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    verificarAccesoYAplicarVisibilidad((rol) => {
      if (rol !== ROLES.ADMIN) {
        if (window.Toast) Toast.show('Acceso restringido a administradores.', 'bad');
        setTimeout(() => { location.href = '../index.html'; }, 1200);
        return;
      }
      enlazar();
      const q = new URLSearchParams(location.search).get('mes');
      cargarMes(/^\d{4}-\d{2}$/.test(q || '') ? q : mesPorDefecto()).catch((err) => {
        console.error(err);
        $('estadoCarga').textContent = 'Error al cargar: ' + err.message;
      });
      icons();
    });
  });
})();

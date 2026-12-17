/**
 * admin-kpi-activaciones.js — informe de activaciones del mes (solo administración).
 *
 * Lee de la app lo que Recepción juntaba a mano para el informe ejecutivo
 * (contratos, gestiones, órdenes de programación y la bitácora de la Base PoC)
 * y lo arma con js/domain/informeActivaciones.js. Solo lectura: no escribe nada.
 *
 * Archivo nuevo: Firebase modular (PLAN_MIGRACION_MODULAR.md §8).
 */
import { dbModular as db } from '/js/firebase-init.js';
import { collection, query, where, getDocs, doc, getDoc } from 'firebase/firestore';

(function () {
  'use strict';

  const IA = () => window.InformeActivaciones;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const TROZO = 30;     // máximo de valores en un filtro «in»

  const S = { mes: null, inf: null, carga: 0 };
  function icons() { if (window.lucide?.createIcons) lucide.createIcons(); }

  // ── meses (Panamá, UTC−5) ─────────────────────────────────────────────────
  function sumarMes(mes, n) {
    const [y, m] = mes.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1 + n, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  }
  function inicio(mes) { const [y, m] = mes.split('-').map(Number); return new Date(Date.UTC(y, m - 1, 1, 5)); }
  function mesPorDefecto() {
    const h = new Date(Date.now() - 5 * 3600e3);
    return sumarMes(`${h.getUTCFullYear()}-${String(h.getUTCMonth() + 1).padStart(2, '0')}`, -1);
  }
  function nombreMes(mes) { const [y, m] = mes.split('-').map(Number); return `${MESES[m - 1]} ${y}`; }

  // ── lectura ───────────────────────────────────────────────────────────────
  async function porTrozos(campo, valores, destino) {
    for (let i = 0; i < valores.length; i += TROZO) {
      const snap = await getDocs(query(collection(db, 'ordenes_de_servicio'), where(campo, 'in', valores.slice(i, i + TROZO))));
      snap.forEach((d) => { destino[d.id] = d.data(); });
    }
  }

  async function leer(mes) {
    const ini = inicio(mes), fin = inicio(sumarMes(mes, 1)), desde = inicio(sumarMes(mes, -1));
    // La bitácora se lee hasta dos meses después del cierre para saber si los
    // radios dados de baja se reconectaron.
    const hasta = new Date(Math.min(Date.now() + 60e3, inicio(sumarMes(mes, 3)).getTime()));
    const [snapU, snapC, snapG, snapL] = await Promise.all([
      getDocs(collection(db, 'usuarios')),
      getDocs(query(collection(db, 'contratos'), where('fecha_creacion', '>=', desde), where('fecha_creacion', '<', fin))),
      getDocs(query(collection(db, 'gestiones'), where('fecha_solicitud', '>=', desde), where('fecha_solicitud', '<', fin))),
      getDocs(query(collection(db, 'poc_logs'), where('fecha', '>=', ini), where('fecha', '<', hasta))),
    ]);
    const usuarios = {};
    snapU.forEach((d) => { const u = d.data(); usuarios[d.id] = u.nombre || u.displayName || u.email || ''; });
    const contratos = snapC.docs.map((d) => ({ id: d.id, ...d.data() }));
    const gestiones = snapG.docs.map((d) => ({ id: d.id, ...d.data() }));
    const logs = snapL.docs.map((d) => d.data());

    const ordenes = {};
    await porTrozos('contrato.contrato_doc_id', contratos.map((c) => c.id), ordenes);
    await porTrozos('gestion.id', gestiones.map((g) => g.id), ordenes);
    const faltan = [...new Set(gestiones.flatMap((g) => [...((g.ordenes && g.ordenes.programacion_ids) || []), g.ordenes && g.ordenes.programacion_id]))]
      .filter((id) => id && !ordenes[id]);
    await Promise.all(faltan.map(async (id) => { const d = await getDoc(doc(db, 'ordenes_de_servicio', id)); if (d.exists()) ordenes[id] = d.data(); }));
    return { mes, contratos, gestiones, ordenes, logs, usuarios };
  }

  async function cargar(mes) {
    S.mes = mes;
    const yo = ++S.carga;
    $('mes').value = mes;
    history.replaceState(null, '', `?mes=${mes}`);
    $('estadoCarga').hidden = false;
    $('estadoCarga').textContent = `Leyendo ${nombreMes(mes)}…`;
    $('contenido').hidden = true;
    $('btnExcel').disabled = true;
    const datos = await leer(mes);
    if (yo !== S.carga) return;
    S.inf = IA().armar(datos);
    $('estadoCarga').hidden = true;
    pintar();
    $('contenido').hidden = false;
    $('btnExcel').disabled = false;
  }

  // ── pintar ────────────────────────────────────────────────────────────────
  const COLS = [
    ['numero', 'Número', (f) => esc(f.numero).replace(' · ', '<br>'), 'nw'],
    ['entrega', 'Listo / entrega', (f) => tagEntrega(f.entrega)],
    ['cliente', 'Cliente', (f) => esc(f.cliente), 'cli'],
    ['modalidad', 'Modalidad', (f) => esc(f.modalidad)],
    ['cant', 'Cant.', (f) => esc(f.cant), 'num cant'],
    ['modelo', 'Modelo', (f) => esc(f.modelo).replace(/-/g, '\u2011')],
    ['mens', 'Mens.', (f) => esc(mens(f.mens)), 'num'],
    ['total', 'Total mes', (f) => (f.total == null ? '' : esc(Number(f.total).toFixed(2))), 'num'],
    ['vendedor', 'Vendedor', (f) => esc(f.vendedor)],
    ['estado', 'Estado', (f) => tagEstado(f.estado)],
    ['nota', 'Nota', (f) => `<span class="ka-nota">${esc(f.nota)}</span>`],
  ];
  const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
  const POC = ['mora', 'otras_bajas', 'devoluciones'];
  function mens(m) { return m == null ? '' : Array.isArray(m) ? m.join(' / ') : m === 0 ? '' : m; }
  function tagEntrega(e) {
    const cls = e.estado === 'entregado' || e.estado === 'devuelto' ? 'ok' : e.estado === 'oficina' ? 'warn' : '';
    return `<span class="ka-tag ${cls}">${esc(e.texto)}</span>${e.os ? `<div class="ka-nota">OS ${esc(e.os)}</div>` : ''}`;
  }
  function tagEstado(s) {
    if (!s) return '';
    const cls = /^reconectado/i.test(s) ? 'ok' : /desconectado/i.test(s) ? 'bad' : /reconectados/i.test(s) ? 'warn' : '';
    return `<span class="ka-tag ${cls}">${esc(s)}</span>`;
  }
  function valor(f, k) {
    if (k === 'entrega') return f.entrega && f.entrega.texto;
    if (k === 'mens') return mens(f.mens);
    return f[k];
  }

  function pintar() {
    const inf = S.inf;
    $('resumen').innerHTML = inf.secciones.map((s) => {
      const extra = s.siguen != null ? `${s.siguen} siguen desconectados al cierre`
        : s.pendientes ? `+ ${s.pendientes} pedidos, no listos al cierre` : plural(s.filas.length, 'renglón', 'renglones');
      return `<a class="ka-tile" href="#sec-${s.clave}"><div class="n">${s.total}</div><div class="t">${esc(s.titulo)}</div><div class="s">${esc(extra)}</div></a>`;
    }).join('');

    $('avisos').hidden = !inf.avisos.length;
    $('avisosLista').innerHTML = inf.avisos.map((a) => `<li>${esc(a)}</li>`).join('');

    $('secciones').innerHTML = inf.secciones.map((s) => {
      const cols = COLS.filter(([k]) => s.filas.some((f) => { const v = valor(f, k); return v != null && v !== '' && v !== '—'; }));
      const nSuma = s.filas.filter((f) => f.cuenta).length, nFuera = s.filas.length - nSuma;
      const sub = plural(nSuma, 'renglón', 'renglones') + (s.siguen != null ? ` · ${s.siguen} siguen desconectados al cierre`
        : nFuera ? ` · ${plural(nFuera, 'pedido', 'pedidos')} (${s.pendientes} radios) sin listo al cierre: no suma${nFuera === 1 ? '' : 'n'}` : '');
      const tabla = !s.filas.length ? `<p class="ka-vacio">Nada en ${esc(nombreMes(S.mes))}.</p>` : `
        <div class="app-table-wrap"><table class="app-table ka-tabla">
          <thead><tr>${cols.map(([k, t, , c]) => `<th class="${c || ''}">${k === 'entrega' && POC.includes(s.clave) ? 'Fecha' : t}</th>`).join('')}</tr></thead>
          <tbody>${s.filas.map((f) => `<tr class="${f.cuenta ? '' : 'fuera'}" ${f.cuenta ? '' : 'title="No suma en este mes"'}>${cols.map(([, , fn, c]) => `<td class="${c || ''}">${fn(f)}</td>`).join('')}</tr>`).join('')}</tbody>
        </table></div>`;
      return `<section class="ka-sec" id="sec-${s.clave}">
        <div class="ka-sec-head"><h2>${esc(s.titulo)}</h2><span class="tot">${s.total}</span><p class="ts">${esc(sub)}</p></div>
        <p class="ka-sec-nota">${esc(s.nota)}</p>${tabla}</section>`;
    }).join('');
    icons();
  }

  // ── Excel ─────────────────────────────────────────────────────────────────
  async function exportar() {
    if (!S.inf) return;
    await cargarXLSX();
    const ws = XLSX.utils.aoa_to_sheet(IA().aExcel(S.inf));
    ws['!cols'] = [18, 30, 28, 36, 10, 6, 28, 10, 10, 18, 18, 40].map((w) => ({ wch: w }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, nombreMes(S.mes).toUpperCase().slice(0, 31));
    XLSX.writeFile(wb, `Activaciones ${S.mes}.xlsx`);
  }

  function enlazar() {
    $('mes').addEventListener('change', (e) => {
      if (/^\d{4}-\d{2}$/.test(e.target.value)) cargar(e.target.value).catch(fallo);
    });
    $('btnExcel').addEventListener('click', () => exportar().catch((err) => {
      console.error(err);
      if (window.Toast) Toast.show('No se pudo generar el Excel: ' + err.message, 'bad');
    }));
  }
  function fallo(err) {
    console.error(err);
    $('estadoCarga').hidden = false;
    $('estadoCarga').textContent = 'Error al leer: ' + err.message;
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
      cargar(/^\d{4}-\d{2}$/.test(q || '') ? q : mesPorDefecto()).catch(fallo);
      icons();
    });
  });
})();

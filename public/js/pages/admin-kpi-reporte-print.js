/**
 * admin-kpi-reporte-print.js — informe mensual a la junta directiva.
 *
 * ?mes=YYYY-MM elige el corte (por defecto, el último mes archivado). Las
 * cifras salen de kpi_reports (domain/informeMensual.js); «Operación del mes»
 * se calcula en vivo con el informe de activaciones y el clasificador de
 * ingresos. Los comentarios los escribe gerencia en el archivo de KPIs: si
 * están vacíos, el informe no muestra ninguno.
 */
import { dbModular as db } from '/js/firebase-init.js';
import { doc, getDoc } from 'firebase/firestore';
import { leerActivaciones } from '/js/services/activacionesLectura.js';

(function () {
  'use strict';

  const IM = () => window.InformeMensual;
  const state = { docs: [], byId: {}, mes: null, ops: null };
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const fm = (v, dec = 0) => IM().num(v, dec);

  // ── tablas ───────────────────────────────────────────────────────────────
  function celdaVar(a, b, opts, sinVar) {
    const r = sinVar ? null : IM().variacion(a, b, opts);
    return r ? `<td class="v ${r.tono}">${r.texto}</td>` : '<td class="v">—</td>';
  }

  function encabezado(inf, conVarAnio) {
    const t = inf.titulos;
    return `<thead>
      <tr><th></th><th class="g" colspan="3">Contra el mes anterior</th><th class="g" colspan="2">Contra ${esc(t.anioLargo)}</th>
        <th class="g" colspan="${conVarAnio ? 3 : 2}">Acumulado ${esc(t.rango)}</th></tr>
      <tr><th>${conVarAnio ? 'Concepto' : 'Indicador'}</th><th>${t.mes}</th><th>${t.ant}</th><th>Var.</th>
        <th class="sp">${t.anio}</th><th>Var.</th><th class="sp">${inf.y}</th><th>${inf.y - 1}</th>${conVarAnio ? '<th>Var.</th>' : ''}</tr>
    </thead>`;
  }

  function tablaIngresos(inf) {
    const filas = inf.ingresos.map((r) => {
      const o = { modo: 'pct', bueno: 1 };
      return `<tr class="${r.cls || ''}"><td>${esc(r.concepto)}</td>
        <td class="mes">${fm(r.a)}</td><td>${fm(r.b)}</td>${celdaVar(r.a, r.b, o, r.sinVar)}
        <td class="sp">${fm(r.c)}</td>${celdaVar(r.a, r.c, o, r.sinVar)}
        <td class="sp">${fm(r.ya)}</td><td>${fm(r.yb)}</td>${celdaVar(r.ya, r.yb, o, r.sinVar)}</tr>`;
    }).join('');
    return `<table class="r">${encabezado(inf, true)}<tbody>${filas}</tbody></table>`;
  }

  function tablaSuscriptores(inf) {
    const filas = inf.suscriptores.map((r) => {
      const f = (v) => (v == null ? '—' : (r.signo && v > 0 ? '+' : '') + fm(v, r.dec || 0) + (r.suf || ''));
      const o = { modo: r.modo, bueno: r.bueno ?? 1 };
      return `<tr class="${r.cls || ''}"><td>${esc(r.concepto)}</td>
        <td class="mes">${f(r.a)}</td><td>${f(r.b)}</td>${celdaVar(r.a, r.b, o)}
        <td class="sp">${f(r.c)}</td>${celdaVar(r.a, r.c, o)}
        <td class="sp">${f(r.ya)}</td><td>${f(r.yb)}</td></tr>`;
    }).join('');
    return `<table class="r">${encabezado(inf, false)}<tbody>${filas}</tbody></table>`;
  }

  function tablaLineas(inf) {
    const t = inf.titulos;
    const filas = inf.lineas.map((l) => `<tr class="${l.cls || ''}"><td>${esc(l.linea)}</td>
      <td class="mes">${fm(l.a)}</td><td>${fm(l.b)}</td><td>${fm(l.c)}</td>${celdaVar(l.a, l.c, { modo: 'abs' })}</tr>`).join('');
    return `<table class="r"><thead><tr><th>Línea</th><th>${t.mes}</th><th>${t.ant}</th><th>${t.anio}</th><th>Var. año</th></tr></thead>
      <tbody>${filas}</tbody></table>`;
  }

  // Solo lo que escribió gerencia, tal cual. Sin texto, no hay recuadro.
  function comentarios(partes) {
    const hay = partes.filter(([, texto]) => texto);
    if (!hay.length) return '';
    return `<div class="comment-box"><b class="h">Comentarios de gerencia</b>
      ${hay.map(([tit, texto]) => `<p>${tit ? `<b>${esc(tit)}.</b> ` : ''}${esc(texto)}</p>`).join('')}</div>`;
  }

  // ── gráficas (SVG, para que la impresión y el PDF salgan iguales) ────────
  const W = 330, H = 150, PT = 16, PB = 18;

  function grafIngresos(meses) {
    const max = Math.max(...meses.map((x) => Math.max(x.total ?? 0, x.rec ?? 0)), 1);
    const ih = H - PT - PB, paso = W / meses.length, bw = paso * 0.72;
    const yy = (v) => PT + ih - v / max * ih;
    const iMax = meses.reduce((im, x, i) => ((x.total ?? 0) > (meses[im].total ?? 0) ? i : im), 0);
    const p = [];
    meses.forEach((x, i) => {
      const cx = i * paso + paso / 2, x0 = cx - bw / 2;
      const rec = Math.min(x.rec ?? 0, x.total ?? x.rec ?? 0), resto = Math.max((x.total ?? 0) - (x.rec ?? 0), 0);
      if (rec > 0) p.push(`<rect class="rec" x="${x0.toFixed(1)}" y="${yy(rec).toFixed(1)}" width="${bw.toFixed(1)}" height="${(rec / max * ih).toFixed(1)}"/>`);
      if (resto > 0) p.push(`<rect class="resto" x="${x0.toFixed(1)}" y="${yy(rec + resto).toFixed(1)}" width="${bw.toFixed(1)}" height="${(resto / max * ih).toFixed(1)}"/>`);
      if ((i === meses.length - 1 || i === iMax) && x.total != null) {
        p.push(`<text class="n" x="${cx.toFixed(1)}" y="${(yy(Math.max(x.total, x.rec ?? 0)) - 3).toFixed(1)}" text-anchor="middle">${fm(x.total / 1000)}k</text>`);
      }
      p.push(`<text x="${cx.toFixed(1)}" y="${H - 4}" text-anchor="middle">${x.label}</text>`);
    });
    p.push(`<line class="base" x1="0" x2="${W}" y1="${PT + ih}" y2="${PT + ih}"/>`);
    return `<svg class="graf" viewBox="0 0 ${W} ${H}" role="img" aria-label="Ingresos de los últimos 13 meses">${p.join('')}</svg>`;
  }

  function grafChurn(meses, prom) {
    const max = Math.max(...meses.map((x) => x.churn ?? 0), prom ?? 0, 0.5);
    const ih = H - PT - PB, paso = W / meses.length, bw = paso * 0.62;
    const yy = (v) => PT + ih - v / max * ih;
    const p = [];
    meses.forEach((x, i) => {
      const cx = i * paso + paso / 2, ult = i === meses.length - 1;
      if (x.churn != null) {
        p.push(`<rect class="churn${ult ? ' ult' : ''}" x="${(cx - bw / 2).toFixed(1)}" y="${yy(x.churn).toFixed(1)}" width="${bw.toFixed(1)}" height="${(x.churn / max * ih).toFixed(1)}"/>`);
        if (ult || x.churn === Math.max(...meses.map((z) => z.churn ?? 0))) {
          p.push(`<text class="n" x="${cx.toFixed(1)}" y="${(yy(x.churn) - 3).toFixed(1)}" text-anchor="middle">${x.churn.toFixed(1)}</text>`);
        }
      }
      p.push(`<text x="${cx.toFixed(1)}" y="${H - 4}" text-anchor="middle">${x.label}</text>`);
    });
    p.push(`<line class="base" x1="0" x2="${W}" y1="${PT + ih}" y2="${PT + ih}"/>`);
    if (prom != null) p.push(`<line class="prom" x1="0" x2="${W}" y1="${yy(prom).toFixed(1)}" y2="${yy(prom).toFixed(1)}"/>`);
    return `<svg class="graf" viewBox="0 0 ${W} ${H}" role="img" aria-label="Churn de los últimos 13 meses">${p.join('')}</svg>`;
  }

  // ── operación del mes (en vivo desde la app) ─────────────────────────────
  async function calcularOperacion(mes) {
    const datos = await leerActivaciones(mes);
    const inf = window.InformeActivaciones.armar(datos);
    const sec = Object.fromEntries(inf.secciones.map((s) => [s.clave, s]));
    const enOficina = inf.secciones.reduce((n, s) => n + s.filas.filter((f) => f.cuenta !== false && f.entrega?.estado === 'oficina').length, 0);
    let gob = null;
    try {
      const snap = await getDoc(doc(db, 'kpi_ingresos', mes));
      const lista = snap.exists() && Array.isArray(snap.data().gob) ? snap.data().gob.filter((g) => Number(g.monto) > 0) : [];
      if (lista.length) gob = { monto: lista.reduce((s, g) => s + Number(g.monto), 0), n: lista.length };
    } catch (_) { /* sin clasificador del mes: no se muestra ese indicador */ }
    const movimientos = inf.secciones.reduce((n, s) => n + s.filas.length, 0);
    return {
      movimientos,
      sinListo: (sec.activaciones?.pendientes || 0) + (sec.temporales?.pendientes || 0),
      mora: sec.mora ? { total: sec.mora.total || 0, reconectados: sec.mora.reconectados || 0 } : null,
      enOficina, gob,
    };
  }

  function htmlOperacion(o) {
    if (!o) return '<p class="ops-espera">Calculando con los datos de la app…</p>';
    if (o.error) return `<p class="ops-espera">No se pudo calcular: ${esc(o.error)}</p>`;
    if (!o.movimientos) return '<p class="ops-espera">La app no tiene movimientos registrados para este mes.</p>';
    const s = (n, uno, varios) => `${fm(n)} ${n === 1 ? uno : varios}`;
    const items = [
      `<div><b>${s(o.sinListo, 'radio', 'radios')}</b>${o.sinListo === 1 ? 'pedido que no quedó listo' : 'pedidos que no quedaron listos'} al cierre</div>`,
      o.mora && (o.mora.total || o.mora.reconectados) ? `<div><b>${s(o.mora.total, 'radio', 'radios')}</b>${o.mora.total === 1 ? 'cortado' : 'cortados'} por mora sin reconexión al cierre${o.mora.reconectados ? `; ${fm(o.mora.reconectados)} más se reconectaron en el mes y no cuentan` : ''}</div>` : '',
      o.gob ? `<div><b>B/. ${fm(o.gob.monto, 2)}</b>de servicio a gobierno sin facturar (${s(o.gob.n, 'entidad', 'entidades')})</div>` : '',
      `<div><b>${s(o.enOficina, 'equipo', 'equipos')}</b>${o.enOficina === 1 ? 'listo' : 'listos'} en oficina sin entrega registrada</div>`,
    ];
    return `<div class="ops">${items.join('')}</div>`;
  }

  // ── render ───────────────────────────────────────────────────────────────
  function render(mes) {
    state.mes = mes;
    const inf = IM().armar(state.docs, mes);
    const t = inf.titulos;
    const c = inf.comentarios;
    const parts = [];

    parts.push(`<div class="mast">
        <img src="../brand/logo-lockup-horizontal.svg" alt="Cecomunica">
        <div class="meta">Informe a la junta directiva · confidencial<br>Corte al ${esc(t.corte)}</div>
      </div>
      <h1>Informe mensual · ${esc(t.largo)}</h1>
      <p class="sub">Cifras en B/. Var. = variación de ${esc(t.largo)} (o del acumulado ${inf.y}) contra la columna anterior.</p>`);

    // Ingresos: la tabla principal.
    parts.push(`<h2>Ingresos</h2>${tablaIngresos(inf)}`);
    if (inf.split) {
      parts.push(`<p class="nota">Recurrente de ${esc(IM().MESES[inf.m - 1])}: POC B/. ${fm(inf.split.poc)} (${inf.split.pctPoc.toFixed(0)} %), Sistema y otros B/. ${fm(inf.split.sistema)} (${(100 - inf.split.pctPoc).toFixed(0)} %).</p>`);
    }
    if (inf.notasCredito.length) {
      parts.push(`<p class="nota">Notas de crédito del mes:</p><ul class="notas-cr">${inf.notasCredito
        .map((n) => `<li>${n.num ? esc(n.num) + ' · ' : ''}B/. ${fm(n.monto, 2)}: ${esc(n.texto)}</li>`).join('')}</ul>`);
    }
    parts.push(comentarios([['Ingresos', c.ingresos], ['Ingreso recurrente', c.recurrente]]));

    parts.push(`<h2>Suscriptores</h2>${tablaSuscriptores(inf)}
      <p class="nota">Churn = bajas del mes ÷ suscriptores al cierre del mes anterior; en el acumulado, el promedio mensual. ARPU = ingreso recurrente ÷ suscriptores al cierre; en el acumulado, el promedio mensual.</p>`);
    for (const k of inf.control) {
      parts.push(`<p class="nota">Control ${k.anio}: suscriptores al inicio del año (${fm(k.inicio)}) + activaciones netas (${fm(k.netas)}) = ${fm(k.calculado)}; el cierre registrado es ${fm(k.cierre)}.</p>`);
    }
    parts.push(comentarios([['', c.suscriptores]]));

    parts.push(`<div class="dos">
      ${inf.lineas ? `<div><h2>Suscriptores por línea</h2>${tablaLineas(inf)}</div>` : ''}
      <div><h2>Operación del mes</h2><div id="ops">${htmlOperacion(state.ops?.mes === mes ? state.ops.datos : null)}</div></div>
    </div>`);

    parts.push(`<div class="dos">
      <div><h2>Ingresos · 13 meses</h2>${grafIngresos(inf.graf.meses)}
        <div class="ley"><span><i class="rec"></i>Recurrente</span><span><i class="resto"></i>Resto, neto de ajustes</span></div></div>
      <div><h2>Churn · 13 meses</h2>${grafChurn(inf.graf.meses, inf.graf.churnProm12)}
        <div class="ley"><span><i class="churn"></i>Churn del mes, %</span>${inf.graf.churnProm12 != null
          ? `<span><i class="prom"></i>Promedio 12 meses: ${inf.graf.churnProm12.toFixed(2)} %</span>` : ''}</div></div>
    </div>`);

    const fuentes = [
      `${inf.fuentes.archivo ? esc(inf.fuentes.archivo) : 'Archivo de KPIs'} para ingresos y suscriptores`,
      ...(inf.fuentes.clasificador || inf.split ? ['clasificador de ingresos de la app (QuickBooks) para POC / Sistema y otros'] : []),
      'informe de activaciones y Base PoC de la app para operación',
    ];
    parts.push(`<p class="pie">Fuentes: ${fuentes.join('; ')}.</p>`);

    $('reporte').innerHTML = parts.join('');

    const publicado = inf.estado === 'publicado';
    $('watermark').hidden = publicado;
    $('badgeEstado').innerHTML = publicado ? '' : '<span class="badge-borrador">BORRADOR</span>';
    document.title = `Informe mensual ${t.largo} — Cecomunica`;
  }

  // Calcula «Operación del mes» y la pone en la hoja. Devuelve la promesa para
  // que el PDF espere a tenerla.
  function cargarOperacion(mes) {
    if (state.ops?.mes === mes) return state.ops.promesa;
    const ops = { mes, datos: null };
    ops.promesa = calcularOperacion(mes)
      .catch((err) => { console.error(err); return { error: err.message || String(err) }; })
      .then((datos) => {
        ops.datos = datos;
        if (state.mes === mes && $('ops')) $('ops').innerHTML = htmlOperacion(datos);
        return datos;
      });
    state.ops = ops;
    return ops.promesa;
  }

  // ── snapshot PDF (callable kpiReportSnapshot) ────────────────────────────
  // Documento HTML autónomo con el render actual: mismo CSS de esta página
  // (#report-css), logo embebido como data URI y marca de agua si el mes sigue
  // en borrador. El callable lo convierte a PDF y lo archiva en Storage.
  async function buildStandaloneHtml() {
    const css = document.getElementById('report-css')?.textContent || '';
    let inner = $('reporte').innerHTML;
    try {
      const resp = await fetch('../brand/logo-lockup-horizontal.svg');
      if (resp.ok) {
        const svg = await resp.text();
        const dataUri = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svg)));
        inner = inner.replace('src="../brand/logo-lockup-horizontal.svg"', `src="${dataUri}"`);
      }
    } catch (_) { /* sin logo embebido el PDF sale con el texto alternativo */ }
    const borrador = state.byId[state.mes]?.estado !== 'publicado';
    const sinComentarios = document.body.classList.contains('sin-comentarios');
    return `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Barlow:wght@500;600;700&family=IBM+Plex+Sans:wght@400;500;600;700&display=swap">
<style>${css}</style></head>
<body${sinComentarios ? ' class="sin-comentarios"' : ''}>
<div class="sheet">
${borrador ? '<div class="watermark"><span>BORRADOR</span></div>' : ''}
<div class="contenido">${inner}</div>
</div>
</body></html>`;
  }

  function renderPdfInfo() {
    const d = state.byId[state.mes];
    const el = $('pdfInfo');
    if (!d?.pdf_path) { el.textContent = ''; return; }
    const cuando = d.pdf_generated_at?.toDate
      ? d.pdf_generated_at.toDate().toLocaleDateString('es-PA') : '';
    el.innerHTML = `PDF archivado${cuando ? ' el ' + cuando : ''} · <a href="#" id="lnkVerPdf">ver</a>`;
    $('lnkVerPdf').addEventListener('click', async (e) => {
      e.preventDefault();
      e.target.textContent = 'abriendo…';
      try {
        const { data } = await firebase.functions().httpsCallable('kpiReportSnapshot')({ action: 'url', mes: state.mes });
        // Misma pestaña: window.open después de un await suele bloquearse.
        location.href = data.url;
      } catch (err) {
        e.target.textContent = 'ver';
        avisarPdf('No pude obtener el PDF: ' + (err.message || err));
      }
    });
  }

  // Esta página no carga ceco-ui.css: el error queda también escrito junto al
  // botón, por si el diálogo sale sin estilo.
  function avisarPdf(msg) {
    const info = $('pdfInfo');
    if (info) info.textContent = msg;
    if (window.Modal?.alert) Modal.alert({ title: 'PDF', message: msg });
  }

  // publicar=true (flujo «Publicar» del archivo): el PDF se arma sin marca de
  // agua y el mes se marca publicado SOLO si el PDF se archivó.
  async function archivarPdf({ publicar = false } = {}) {
    const btn = $('btnSnapshot');
    btn.disabled = true;
    const prev = btn.textContent;
    btn.textContent = 'Generando…';
    const d = state.byId[state.mes];
    const estadoPrevio = d?.estado;
    try {
      await cargarOperacion(state.mes);
      if (publicar && d) { d.estado = 'publicado'; render(state.mes); }
      const html = await buildStandaloneHtml();
      const { data } = await firebase.functions().httpsCallable('kpiReportSnapshot')({
        action: 'generate', mes: state.mes, html,
      });
      d.pdf_path = data.path;
      d.pdf_generated_at = null;
      if (publicar) {
        try {
          await KpiReportsService.setEstado(state.mes, 'publicado');
        } catch (e) {
          d.estado = estadoPrevio; render(state.mes);
          throw new Error('el PDF se archivó, pero no se pudo marcar el mes como publicado (' + (e.message || e) + '). Vuelve a intentar desde el archivo de KPIs.');
        }
      }
      $('pdfInfo').innerHTML = `PDF archivado ✓${publicar ? ' · mes publicado' : ''} · <a href="${esc(data.url)}" target="_blank" rel="noopener">descargar</a>`;
    } catch (err) {
      console.error(err);
      if (publicar && d && d.estado !== estadoPrevio) { d.estado = estadoPrevio; render(state.mes); }
      avisarPdf(publicar
        ? 'No se publicó: ' + (err.message || err) + ' El mes sigue en borrador.'
        : 'Error al archivar el PDF: ' + (err.message || err));
    } finally {
      btn.disabled = false;
      btn.textContent = prev;
    }
  }

  // ── init ─────────────────────────────────────────────────────────────────
  function mostrar(mes) {
    render(mes);
    renderPdfInfo();
    cargarOperacion(mes);
  }

  document.addEventListener('DOMContentLoaded', () => {
    verificarAccesoYAplicarVisibilidad(async (rol) => {
      if (rol !== ROLES.ADMIN) { location.href = '../index.html'; return; }
      try {
        state.docs = await KpiReportsService.listAll();
      } catch (err) {
        console.error(err);
        $('estadoVacio').hidden = false;
        $('estadoVacio').textContent = 'Error al cargar los datos: ' + err.message;
        return;
      }
      if (!state.docs.length) {
        $('estadoVacio').hidden = false;
        $('estadoVacio').innerHTML = 'Sin datos archivados aún. Importa el Financial Report desde <a href="kpi-reportes.html">el archivo de KPIs</a>.';
        return;
      }
      state.byId = Object.fromEntries(state.docs.map((d) => [d.id, d]));
      const qs = new URLSearchParams(location.search);
      const param = qs.get('mes');
      state.mes = state.byId[param] ? param : state.docs[state.docs.length - 1].id;

      $('sheet').hidden = false;
      $('selMes').innerHTML = [...state.docs].reverse()
        .map((d) => `<option value="${d.id}" ${d.id === state.mes ? 'selected' : ''}>${IM().largo(d.id)}</option>`)
        .join('');
      mostrar(state.mes);

      $('selMes').addEventListener('change', (e) => {
        history.replaceState(null, '', `?mes=${e.target.value}`);
        mostrar(e.target.value);
      });
      $('chkComentarios').addEventListener('change', (e) => {
        document.body.classList.toggle('sin-comentarios', !e.target.checked);
      });
      $('btnSnapshot').addEventListener('click', () => archivarPdf());
      $('btnImprimir').addEventListener('click', async () => {
        await cargarOperacion(state.mes);
        window.print();
      });

      // ?archivar=1: llega del flujo «Publicar» del archivo; con publicar=1
      // publica el mes al terminar.
      if (qs.get('archivar') === '1') {
        history.replaceState(null, '', `?mes=${state.mes}`);
        archivarPdf({ publicar: qs.get('publicar') === '1' });
      }
    });
  });
})();

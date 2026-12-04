// @ts-nocheck
// Almacén · Compras (compras/recibir.html): lo que viene en camino.
//
// Bodega ve aquí las órdenes que ya tiene el proveedor — renglones y
// cantidades, SIN precios (lee compras_recepcion, el espejo que escribe el
// servidor) — y anota lo que llega. Puede imprimir la hoja para contar y,
// ya anotada, la constancia para firmar y pasarle a contabilidad; si hubo
// diferencias, el informe para reclamarle al proveedor.
(function () {
  const C = () => window.Compras;
  const S = () => window.ComprasService;
  const esc = (s) => FMT.esc(s);
  const $ = (id) => document.getElementById(id);
  const iconos = (root) => { if (window.lucide?.createIcons) lucide.createIcons({ nodes: [root] }); };

  let yo = null;
  let abiertas = [], hechas = [];
  const puedeRecibir = () => C().ROLES_RECIBEN.includes(yo?.rol);

  function tarjeta(o, { hecha = false } = {}) {
    const falta = (o.lineas || []).reduce((n, l) => n + C().pendienteDe(l), 0);
    const cuando = o.entrega_estimada ? `se espera el ${C().dmy(o.entrega_estimada)}` : (o.enviada_el ? `pedida el ${C().dmy(o.enviada_el)}` : '');
    return `<div class="ocb-card" data-ocb="${esc(o.id)}">
      <div class="ocb-top">
        <h3>${esc(o.proveedor || '')}
          <small>Orden ${esc(o.numero || '')}${o.numero_proveedor ? ` · su n.º ${esc(o.numero_proveedor)}` : ''}${cuando ? ` · ${esc(cuando)}` : ''}</small></h3>
        <span class="ocb-b">
          ${hecha ? '' : `<span class="bj-chip bj-chip--${o.estado === 'parcial' ? 'aviso' : 'info'}">${o.estado === 'parcial' ? `Faltan ${falta}` : 'Por llegar'}</span>`}
          ${hecha ? (o.cerrada_con_faltante ? '<span class="bj-chip bj-chip--neutro">Cerrada con faltante</span>' : '<span class="bj-chip bj-chip--listo">Completa</span>') : ''}
        </span>
      </div>
      <table class="sp-tabla oc-tabla"><thead><tr><th>Parte</th><th>Descripción</th><th class="num">Pedido</th><th class="num">Llegó</th><th class="num">Falta</th></tr></thead><tbody>
        ${(o.lineas || []).map(l => { const f = C().pendienteDe(l); return `<tr><td class="oc-parte">${esc(l.parte || '—')}</td><td>${esc(l.descripcion || '')}</td>
          <td class="num">${esc(l.cantidad)}</td><td class="num">${esc(C().recibidoDe(l))}</td><td class="num${f && !hecha ? ' oc-falta' : ''}">${f}</td></tr>`; }).join('')}
      </tbody></table>
      ${(o.recepciones || []).length ? `<div class="oc-recs" style="margin-top:10px;">${o.recepciones.map((r, i) => { const u = (r.lineas || []).reduce((n, x) => n + (x.cantidad || 0), 0); const nd = (r.diferencias || []).length; return `<div class="oc-rec-card">
          <span><b>${esc(r.numero || '')}</b> · ${esc(C().dmy(r.fecha))} · ${u} ${u === 1 ? 'unidad' : 'unidades'}${r.factura ? ` · factura ${esc(r.factura)}` : ''}
            <small>${esc(r.por_nombre || '')}${nd ? ` · ${nd} ${nd === 1 ? 'diferencia' : 'diferencias'}` : ''}</small></span>
          <span class="oc-rec-b"><button type="button" class="btn btn-ghost btn-sm" data-ocb-rec="${i}" data-que="constancia"><i data-lucide="printer"></i> Constancia</button>
            ${nd ? `<button type="button" class="btn btn-ghost btn-sm" data-ocb-rec="${i}" data-que="diferencias"><i data-lucide="printer"></i> Diferencias</button>` : ''}</span>
        </div>`; }).join('')}</div>` : ''}
      ${hecha ? '' : `<div class="ocb-b" style="margin-top:12px; justify-content:flex-end;">
        <button type="button" class="btn btn-ghost" data-ocb-accion="conteo"><i data-lucide="printer"></i> Hoja para contar</button>
        ${puedeRecibir() ? '<button type="button" class="btn btn-primary" data-ocb-accion="recibir"><i data-lucide="package-check"></i> Anotar lo que llegó</button>' : ''}
      </div>`}
    </div>`;
  }

  function pintar() {
    $('ocbLista').innerHTML = abiertas.length ? abiertas.map(o => tarjeta(o)).join('')
      : Bandeja.vacio('No hay compras en camino.', 'package-check');
    $('ocbHechasT').hidden = !hechas.length;
    $('ocbHechas').innerHTML = hechas.map(o => tarjeta(o, { hecha: true })).join('');
    iconos($('ocbLista')); iconos($('ocbHechas'));
  }

  async function cargar() {
    try {
      [abiertas, hechas] = await Promise.all([S().porRecibir(), S().recibidas({ limite: 8 }).catch(() => [])]);
      pintar();
    } catch (e) {
      console.error('[compras-recibir] cargar:', e);
      $('ocbLista').innerHTML = `<div class="cm-vacio">No se pudo cargar. Revisa la conexión y recarga.</div>`;
    }
  }

  async function clic(e) {
    const card = e.target.closest('[data-ocb]');
    if (!card) return;
    const o = [...abiertas, ...hechas].find(x => x.id === card.dataset.ocb);
    if (!o) return;
    const rec = e.target.closest('[data-ocb-rec]');
    if (rec) {
      const r = (o.recepciones || [])[Number(rec.dataset.ocbRec)];
      if (!r) return;
      if (rec.dataset.que === 'diferencias') CompraHoja.abrirDiferencias(C().informeDiferencias(o, r), { por: yo.nombre });
      else CompraHoja.abrirRecepcion(o, r, { por: yo.nombre });
      return;
    }
    const b = e.target.closest('[data-ocb-accion]');
    if (!b) return;
    if (b.dataset.ocbAccion === 'conteo') { CompraHoja.abrirRecepcion(o, null, { por: yo.nombre }); return; }
    if (b.dataset.ocbAccion === 'recibir') {
      const r = await CompraRecepcion.abrir(o);
      if (!r) return;
      Toast.show(r.estado === 'recibida' ? `Recepción ${r.recepcion} anotada: llegó todo.` : `Recepción ${r.recepcion} anotada: todavía falta mercancía.`, 'ok');
      await cargar();
      // Con la recepción recién anotada: la constancia para firmar y, si no
      // cuadró algo, el informe de diferencias.
      const nueva = [...abiertas, ...hechas].find(x => x.id === o.id);
      const hecha = nueva && (nueva.recepciones || []).find(x => x.numero === r.recepcion);
      if (!hecha) return;
      const ok = await Modal.confirm({ title: 'Imprimir la constancia', message: `¿Imprimes la constancia de la recepción ${esc(r.recepcion)} para firmarla y pasársela a contabilidad?${r.diferencias ? ' También sale el informe de diferencias.' : ''}`, confirmLabel: 'Imprimir' });
      if (!ok) return;
      CompraHoja.abrirRecepcion(nueva, hecha, { por: yo.nombre });
      if (r.diferencias) CompraHoja.abrirDiferencias(C().informeDiferencias(nueva, hecha), { por: yo.nombre });
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    $('ocbLista').addEventListener('click', clic);
    $('ocbHechas').addEventListener('click', clic);
    firebase.auth().onAuthStateChanged(async (user) => {
      if (!user) { window.location.href = '../login.html'; return; }
      try {
        const p = await Sesion.miPerfil(user);
        window.userRole = p.rol || '';
        if (!MODULOS.exigir(window.userRole, ['almacen', 'compras'])) return;
        yo = { uid: user.uid, rol: p.rol, nombre: p.nombre || user.displayName || '', email: user.email || '' };
        S().usar(yo);
        await cargar();
      } catch (e) {
        console.error('[compras-recibir] arranque:', e);
        $('ocbLista').innerHTML = `<div class="cm-vacio">No se pudo cargar. Revisa la conexión y recarga.</div>`;
      }
    });
  });
})();

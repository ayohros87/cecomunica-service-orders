// Clasificador de ingresos del mes para el informe ejecutivo (Financial Report).
//
// Puro: sin DOM ni Firestore. Recibe los renglones de ventas del mes (facturas y
// notas de crédito de QuickBooks, uno por línea) y decide la pestaña de cada uno
// con las reglas acordadas con Gerencia Administrativa (procedimiento del
// 04-dic-2026 y ajustes posteriores). Es el port de clasificar.py, validado
// renglón por renglón contra noviembre 2026 (99.6 % vs la clasificación manual;
// las diferencias son casos en que la regla acordada cambió después).
//
// Renglón: { k, fecha:'dd/mm/aaaa', tipo:'Factura'|'Nota de crédito', num, cli,
//            prod, desc, cant, precio, imp }
//   k    = clave estable (TxnId:LineId en QBO) — los cambios manuales se guardan por k.
//   prod = nombre completo del producto en QBO ("Hytera:Piezas:…").
//
// Reglas (en orden):
//   · Facturas XXX: no se fiscalizaron, fuera del informe.
//   · Notas de crédito: pestaña propia. La que anula una factura del mismo mes
//     (mismo cliente, mismo importe) se cancela con ella: ninguna de las dos cuenta.
//   · Producto Piezas / Mano de obra → Taller. Radios y Accesorios → Ventas.
//   · PARTES VARIAS: batería, clip o antena → Ventas; radio no devuelto,
//     descartado o hurtado → Ventas; lo demás es pieza → Taller.
//   · Servicios: prorrateo, temporal, contrato del mes o activación → Contratos;
//     si la factura cita otro mes → Otros Meses (Gobierno); si no → Recurrente.
//   · Factura del día 1 que cita otro mes → Por revisar (plantilla vieja).
//   · En Recurrente queda una factura por cliente; las demás → Por revisar.
const IngresosClasificador = {

  PESTANAS: ['Recurrente', 'Contratos', 'Taller', 'Ventas', 'Otros Meses Gobierno', 'Otros Meses',
    'Otros Ingresos', 'Notas de Crédito', 'Facturas anuladas', 'Facturas XXX', 'Por revisar'],

  // Pestañas que entran al total del informe (las NC entran por "ajustes").
  EN_INFORME: ['Recurrente', 'Contratos', 'Taller', 'Ventas'],

  MESES: ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
    'septiembre', 'octubre', 'noviembre', 'diciembre'],

  GOB_PAL: ['ministerio', 'autoridad', 'municipio', 'instituto panameno', 'universidad',
    'asamblea', 'agencia panama', 'direccion general', 'contraloria', 'caja de seguro',
    'policia', 'servicio nacional', 'tribunal', 'corte suprema', 'defensoria', 'procuraduria',
    'instituto de medicina legal', 'alcaldia', 'registro publico', 'aeronautica'],

  SERVICIO_RECURRENTE: /^(mensualidad|servicio de mantenimiento|servicio de frecuencia|otros servicios:servicio|[a-z]+:alquileres:)/,
  NO_DEVUELTO: /no devuelt|descartad|robad|hurtad|extraviad|perdid|radios? .*no devuel/,
  // PARTES VARIAS: batería, clip y antena son accesorios (Ventas). 17-dic-2026.
  ACCESORIO_PV: /bater|\bclip|antena/,

  // ── utilidades ─────────────────────────────────────────────────────────
  norm(s) {
    return String(s ?? '').normalize('NFKD').replace(/[^\x00-\x7f]/g, '').toLowerCase();
  },
  r2(x) { return Math.round(x * 100) / 100; },
  esGobierno(cli) { const c = this.norm(cli); return this.GOB_PAL.some((p) => c.includes(p)); },
  esNota(tipo) { return this.norm(tipo).startsWith('nota'); },

  tipoLinea(prod) {
    const p = this.norm(prod);
    if (p.includes(':piezas:') || p.startsWith('mano de obra')) return 'pieza';
    if (p.includes('alquiler')) return 'servicio';          // p.ej. Motorola:Accesorios:Alquiler - 8550
    if (p.includes(':radios:') || p.includes(':accesorios:')) return 'equipo';
    if (p.startsWith('partes varias')) return 'partes';
    if (p.includes('instalacion')) return 'instalacion';
    if (p.includes('gastos administrativos') || p.includes('reembolso')) return 'otro';
    if (this.SERVICIO_RECURRENTE.test(p)) return 'servicio';
    return 'otro';
  },

  // Meses que cita un texto: Set de "mes|año" ("11|2026", "11|" sin año, "multi|").
  mesesCitados(texto) {
    let t = this.norm(texto);
    t = t.replace(/hasta el \d{1,2} de [a-z]+(,? 20\d\d)?/g, ' ');   // fin de un temporal, no el período
    const out = new Set();
    this.MESES.forEach((m, i) => {
      let idx = t.indexOf(m);
      while (idx >= 0) {
        const fin = idx + m.length;
        const y = t.slice(fin, fin + 12).match(/(20\d\d)/);
        out.add(`${i + 1}|${y ? y[1] : ''}`);
        idx = t.indexOf(m, fin);
      }
    });
    if (/por \d+ meses|meses de .* a /.test(t)) out.add('multi|');
    return out;
  },

  // 'actual' | 'otro' | null según los meses citados en los textos de la factura.
  periodo(textos, mes, anio) {
    const ms = new Set();
    for (const t of textos) for (const x of this.mesesCitados(t)) ms.add(x);
    if (!ms.size) return null;
    const lista = [...ms].map((x) => x.split('|'));
    if (lista.some(([m]) => m === 'multi')) return 'otro';
    if (lista.every(([m, y]) => +m === mes && (y === '' || +y === anio))) return 'actual';
    return 'otro';
  },

  _agrupar(lineas) {
    const por = new Map();   // orden de primera aparición, como el dict de Python
    for (const l of lineas) {
      const key = `${l.tipo}\u0000${l.num}`;
      if (!por.has(key)) por.set(key, { tipo: l.tipo, num: l.num, lineas: [] });
      por.get(key).lineas.push(l);
    }
    return [...por.values()];
  },

  // Facturas anuladas totalmente por una NC del mismo mes → { numFactura: numNC }
  anuladas(grupos) {
    const inv = grupos.filter((g) => !this.esNota(g.tipo));
    const out = {};
    for (const nc of grupos.filter((g) => this.esNota(g.tipo))) {
      const tot = this.r2(nc.lineas.reduce((a, l) => a + (l.imp || 0), 0));
      const txt = nc.lineas.map((l) => this.norm(l.desc)).join(' ');
      const refs = new Set([...txt.matchAll(/factura[^0-9]{0,12}(\d{4,5})/g)].map((m) => m[1]));
      const cand = [];
      for (const g of inv) {
        if (g.lineas[0].cli !== nc.lineas[0].cli) continue;
        if (this.r2(g.lineas.reduce((a, l) => a + (l.imp || 0), 0)) !== -tot) continue;
        const suf = String(g.num).replace(/\D/g, '').slice(-5);
        cand.push([refs.has(suf) || [...refs].some((r) => suf.endsWith(r)), g.num]);
      }
      // sorted(reverse=True) de tuplas (bool, num)
      cand.sort((a, b) => (a[0] !== b[0] ? (a[0] ? -1 : 1) : (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0)));
      if (cand.length && (cand[0][0] || cand.length === 1)) out[cand[0][1]] = nc.num;
    }
    return out;
  },

  // → { tab:{k:pestaña}, razon:{k:texto}, anuladas:{numFactura:numNC} }
  clasificar(lineas, mesKey) {
    const [anio, mes] = mesKey.split('-').map(Number);
    const grupos = this._agrupar(lineas);
    const anuladas = this.anuladas(grupos);
    const tab = {}, razon = {};
    const set = (l, t, r) => { tab[l.k] = t; razon[l.k] = r; };

    for (const { tipo, num, lineas: ls } of grupos) {
      const cli = ls[0].cli;
      const textos = ls.map((l) => l.desc);
      const txt = this.norm(textos.join(' '));
      if (String(num).toUpperCase().startsWith('XXX')) { ls.forEach((l) => set(l, 'Facturas XXX', 'Factura XXX: no fiscalizada, fuera del informe')); continue; }
      if (this.esNota(tipo)) { ls.forEach((l) => set(l, 'Notas de Crédito', 'Nota de crédito')); continue; }
      if (num in anuladas) { ls.forEach((l) => set(l, 'Facturas anuladas', `Anulada por la NC ${anuladas[num]}`)); continue; }
      if (this.norm(cli).includes('asociacion cristiana de comunic')) { ls.forEach((l) => set(l, 'Otros Ingresos', 'Cliente de otros ingresos')); continue; }

      const tipos = ls.map((l) => this.tipoLinea(l.prod));
      const hayEquipo = tipos.includes('equipo');
      let serv, servRazon;
      if (this.norm(cli).includes('colon container') && ls.every((l) => this.norm(l.prod).startsWith('servicio de mantenimiento'))) {
        serv = 'Contratos'; servRazon = 'Mantenimiento por contrato';
      } else if (txt.includes('prorrateo') || txt.includes('temporal') || /contrato\s*(n|no|#|:)/.test(txt)
                 || ls.some((l) => this.norm(l.prod).startsWith('otros servicios:activacion'))) {
        serv = 'Contratos';
        servRazon = txt.includes('prorrateo') ? 'Prorrateo'
          : (txt.includes('temporal') ? 'Servicio temporal'
            : (/contrato\s*(n|no|#|:)/.test(txt) ? 'Contrato nuevo del mes' : 'Activación de contrato'));
      } else {
        const p = this.periodo(textos, mes, anio);
        if (p === 'otro' && String(ls[0].fecha).startsWith('01/')) {
          serv = 'Por revisar'; servRazon = 'Factura del día 1 que cita otro mes: posible plantilla vieja';
        } else if (p === 'otro') {
          serv = this.esGobierno(cli) ? 'Otros Meses Gobierno' : 'Otros Meses';
          servRazon = 'Cita otro mes' + (serv === 'Otros Meses Gobierno' ? ' (gobierno)' : '');
        } else {
          serv = 'Recurrente'; servRazon = 'Mensualidad del mes';
        }
      }

      let ultimo = null, arrastra = false;
      ls.forEach((l, i) => {
        const tp = tipos[i];
        const d = this.norm(l.desc);
        let c, r;
        if (tp === 'pieza') { c = 'Taller'; r = 'Producto de la categoría Piezas'; }
        else if (tp === 'equipo') { c = 'Ventas'; r = 'Producto de la categoría Radios o Accesorios'; }
        else if (tp === 'partes') {
          if (this.NO_DEVUELTO.test(d)) { c = 'Ventas'; r = 'PARTES VARIAS: radio o accesorio no devuelto, descartado o hurtado'; arrastra = true; }
          else if (this.ACCESORIO_PV.test(d) && !d.startsWith('entrada')) { c = 'Ventas'; r = 'PARTES VARIAS: batería, clip o antena'; }
          // Lo que sigue a un cobro por no devuelto ("Accesorios no devueltos: cargadores" → "Fuente")
          // es parte de ese cobro. Tras un clip o una batería, no: el resto es pieza.
          else if (arrastra && !d.startsWith('entrada')) { c = 'Ventas'; r = 'PARTES VARIAS: sigue al cobro por no devuelto'; }
          else { c = 'Taller'; r = 'PARTES VARIAS: pieza de reparación'; }
        } else if (tp === 'instalacion') {
          if (!d.includes('instal')) { c = 'Ventas'; r = 'Material de instalación'; }
          else if (hayEquipo) { c = 'Ventas'; r = 'Instalación con venta de equipo'; }
          else if (serv === 'Contratos') { c = 'Contratos'; r = 'Instalación de contrato'; }
          else { c = 'Taller'; r = 'Instalación'; }
        } else if (tp === 'servicio') { c = serv; r = servRazon; }
        else { c = ultimo || serv; r = 'Sigue a su factura'; }   // descuentos y renglones sueltos
        set(l, c, r);
        if (tp !== 'partes' || c !== 'Ventas') arrastra = tp === 'equipo';
        ultimo = c;
      });
    }

    // En Recurrente queda una factura por cliente (la del día 1 primero); las demás se revisan.
    const rec = new Map();
    for (const { num, lineas: ls } of grupos) {
      if (!ls.some((l) => tab[l.k] === 'Recurrente')) continue;
      const cli = ls[0].cli;
      if (!rec.has(cli)) rec.set(cli, new Map());
      rec.get(cli).set(num, String(ls[0].fecha).slice(0, 2) !== '01');
    }
    for (const fs of rec.values()) {
      const orden = [...fs.entries()].map(([n, b]) => [b, n])
        .sort((a, b) => (a[0] !== b[0] ? (a[0] ? 1 : -1) : (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)));
      for (const [, n] of orden.slice(1)) {
        for (const g of grupos) {
          if (g.num !== n) continue;
          for (const l of g.lineas) {
            if (tab[l.k] === 'Recurrente') { tab[l.k] = 'Por revisar'; razon[l.k] = 'Segunda factura recurrente del cliente en el mes'; }
          }
        }
      }
    }
    return { tab, razon, anuladas };
  },

  // ── segmento del recurrente: POC | Sistema y otros ──────────────────────
  // Por el modelo del producto ("Alquiler - PNC-360", "Mensualidad - PNC360").
  // Los renglones sin modelo (mantenimiento, frecuencia, consola, GPS…) siguen al
  // modelo más cercano de su factura. `extra` = { modeloNormalizado: 'poc'|'sistema' }
  // guardado por el usuario, que manda sobre la regla.
  SEG_POC: /\b(pnc|mnc)[- ]?\d|hyt[- ]?p50|\bsc[- ]?[57]80\b|inrico|sim ?card|simcard/,
  SEGMENTOS: { poc: 'POC', sistema: 'Sistema y otros' },

  // Modelo canónico: "Alquiler - PNC-360" y "Mensualidad - PNC360" → "PNC360".
  canon(s) { return this.norm(s).replace(/[\s-]+/g, '').toUpperCase(); },
  modelo(prod) {
    const ult = this.norm(prod).split(':').pop().trim();   // "alquiler - pnc-360"
    const m = ult.match(/^(?:alquiler|mensualidad)\s*(?:-\s*|\s)(.+)$/);
    return m ? this.canon(m[1]) : null;
  },
  // El producto con marca ("Inrico:Alquileres:Alquiler - S100") decide el segmento
  // del modelo; el bundle "Mensualidad - S100" (sin marca) toma el de su modelo.
  segmentoModelo(modelo, prod, extra, porModelo) {
    if (modelo && extra && extra[modelo]) return extra[modelo];
    if (modelo && porModelo && porModelo.has(modelo)) return porModelo.get(modelo);
    return this.SEG_POC.test(this.norm(prod)) ? 'poc' : 'sistema';
  },
  // → { k: { modelo, seg } }. Cada renglón toma el modelo de su propio producto o,
  // si no tiene (mantenimiento, frecuencia, consola, GPS…), el más cercano de su
  // factura: primero el siguiente (el bundle "Mensualidad - X" va antes de sus
  // componentes), luego el anterior. Sin ninguno en la factura → Sistema y otros.
  asignarModelos(lineas, extra) {
    const out = {};
    const modeloDe = (l) => {
      const p = this.norm(l.prod);
      const conModelo = /(?:alquiler|mensualidad)\s*-|^mensualidad\s/.test(p) || p.startsWith('inrico:') || /sim ?card/.test(p);
      if (!conModelo && this.tipoLinea(l.prod) !== 'equipo') return null;
      return this.modelo(l.prod) || this.canon(p.split(':').pop());
    };
    const porModelo = new Map();   // segmento de cada modelo según su producto con marca
    for (const l of lineas) {
      const m = modeloDe(l);
      if (m && this.norm(l.prod).includes(':') && !porModelo.has(m)) {
        porModelo.set(m, this.SEG_POC.test(this.norm(l.prod)) ? 'poc' : 'sistema');
      }
    }
    for (const g of this._agrupar(lineas)) {
      const ls = g.lineas;
      const propio = ls.map((l) => {
        const modelo = modeloDe(l);
        return modelo ? { modelo, seg: this.segmentoModelo(modelo, l.prod, extra, porModelo) } : null;
      });
      ls.forEach((l, i) => {
        let s = propio[i];
        for (let j = i + 1; !s && j < ls.length; j++) s = propio[j];
        for (let j = i - 1; !s && j >= 0; j--) s = propio[j];
        out[l.k] = s || { modelo: null, seg: 'sistema' };
      });
    }
    return out;
  },
  // → { k: 'poc'|'sistema' }
  segmentos(lineas, extra) {
    const m = this.asignarModelos(lineas, extra);
    return Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v.seg]));
  },
  // Recurrente por modelo, para revisar y corregir el segmento: [{ modelo, seg, imp, n, regla }]
  recurrentePorModelo(lineas, tabs, extra) {
    const rec = lineas.filter((l) => tabs[l.k] === 'Recurrente');
    const m = this.asignarModelos(rec, extra), base = this.asignarModelos(rec, null);
    const acc = new Map();
    for (const l of rec) {
      const { modelo, seg } = m[l.k];
      const key = modelo || '(sin modelo)';
      const o = acc.get(key) || { modelo: key, seg, regla: base[l.k].seg, imp: 0, n: 0, facturas: new Set() };
      o.imp += l.imp; o.n++; o.facturas.add(l.num); acc.set(key, o);
    }
    return [...acc.values()].map((o) => ({ ...o, imp: this.r2(o.imp), facturas: o.facturas.size }))
      .sort((a, b) => b.imp - a.imp);
  },

  // ── informe del mes ───────────────────────────────────────────────────
  // tabs = { k: pestaña } (reglas + cambios manuales). gob = [{ cliente, seg, monto }].
  // Las NC que anulan una factura del mes no restan (se cancelan con ella).
  informe(lineas, tabs, { gob = [], segExtra = null, anuladas = {} } = {}) {
    const ncAnula = new Set(Object.values(anuladas));
    const seg = this.segmentos(lineas.filter((l) => tabs[l.k] === 'Recurrente'), segExtra);
    const r = { poc: 0, sistema: 0, contratos: 0, taller: 0, ventas: 0, ajustes: 0, gob_poc: 0, gob_sistema: 0 };
    const ncs = new Map();
    const porTab = {}, nTab = {};
    this.PESTANAS.forEach((t) => { porTab[t] = 0; nTab[t] = 0; });
    for (const l of lineas) {
      const t = tabs[l.k];
      porTab[t] = (porTab[t] || 0) + l.imp; nTab[t] = (nTab[t] || 0) + 1;
      if (t === 'Recurrente') r[seg[l.k]] += l.imp;
      else if (t === 'Contratos') r.contratos += l.imp;
      else if (t === 'Taller') r.taller += l.imp;
      else if (t === 'Ventas') r.ventas += l.imp;
      else if (t === 'Notas de Crédito' && !ncAnula.has(l.num)) {
        r.ajustes -= l.imp;
        const o = ncs.get(l.num) || { num: l.num, cli: l.cli, monto: 0 };
        o.monto -= l.imp; ncs.set(l.num, o);
      }
    }
    for (const g of gob) {
      const v = Number(g.monto) || 0;
      if (g.seg === 'poc') r.gob_poc += v; else r.gob_sistema += v;
    }
    const R = this.r2.bind(this);
    const poc = R(r.poc + r.gob_poc), sistema = R(r.sistema + r.gob_sistema);
    const recurrente = R(poc + sistema);
    const otros = R(r.contratos + r.taller);
    const ventas = R(r.ventas), ajustes = R(r.ajustes);
    Object.keys(porTab).forEach((t) => { porTab[t] = R(porTab[t]); });
    return {
      poc, sistema, recurrente,
      contratos: R(r.contratos), taller: R(r.taller), otros, ventas, ajustes,
      gob_poc: R(r.gob_poc), gob_sistema: R(r.gob_sistema),
      total_ingresos: R(recurrente + otros + ventas - ajustes),
      ncs: [...ncs.values()].map((o) => ({ ...o, monto: R(o.monto) })).sort((a, b) => b.monto - a.monto),
      porTab, nTab,
      total_qbo: R(lineas.reduce((a, l) => a + l.imp, 0)),
    };
  },

  // ── respaldo: Excel "Ventas por Cliente Detalle" exportado de QBO ──────
  // rows = SheetJS header:1 raw:true. Encabezado: Fecha | Tipo | Número | Producto |
  // Descripción | Cantidad | Precio | Importe | Saldo | Cliente. Las filas de cliente
  // y de "Total para…" no traen fecha y se saltan.
  parseExcel(rows) {
    let h = -1, col = {};
    for (let i = 0; i < Math.min(rows.length, 15); i++) {
      const c = (rows[i] || []).map((x) => this.norm(x));
      const f = c.findIndex((x) => x.startsWith('fecha'));
      if (f >= 0 && c.some((x) => x.startsWith('importe'))) {
        h = i;
        const find = (re) => c.findIndex((x) => re.test(x));
        col = { fecha: f, tipo: find(/^tipo/), num: find(/^numero|^num/), prod: find(/producto/), desc: find(/^descrip/),
          cant: find(/^cantidad/), precio: find(/^precio/), imp: find(/^importe/), cli: find(/^cliente/) };
        break;
      }
    }
    if (h < 0) throw new Error('No encontré el encabezado (Fecha, Tipo, Número, Producto…). ¿Es el reporte «Ventas por Cliente Detalle»?');
    const num = (v) => (typeof v === 'number' ? v : (v == null || v === '' ? 0 : Number(String(v).replace(/[^\d.-]/g, '')) || 0));
    const fecha = (v) => {
      if (typeof v === 'number') {   // serial de Excel
        const d = new Date(Math.round((v - 25569) * 86400000));
        return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
      }
      if (v instanceof Date) return `${String(v.getDate()).padStart(2, '0')}/${String(v.getMonth() + 1).padStart(2, '0')}/${v.getFullYear()}`;
      return String(v ?? '').trim();
    };
    const out = [];
    for (let i = h + 1; i < rows.length; i++) {
      const r = rows[i] || [];
      const f = fecha(r[col.fecha]);
      if (!/^\d{2}\/\d{2}\/\d{4}$/.test(f)) continue;
      out.push({ k: `x${i}`, fecha: f, tipo: String(r[col.tipo] ?? '').trim(), num: String(r[col.num] ?? '').trim(),
        cli: String(r[col.cli] ?? '').trim(), prod: String(r[col.prod] ?? '').trim(), desc: String(r[col.desc] ?? '').trim(),
        cant: num(r[col.cant]), precio: num(r[col.precio]), imp: this.r2(num(r[col.imp])) });
    }
    if (!out.length) throw new Error('El archivo no trae renglones con fecha.');
    return out;
  },
};

if (typeof window !== 'undefined') window.IngresosClasificador = IngresosClasificador;
if (typeof module !== 'undefined') module.exports = IngresosClasificador;

// Informe mensual a la junta: arma las cifras del mes desde kpi_reports (sin
// DOM ni Firestore). Cada fila compara el mes contra el anterior, contra el
// mismo mes del año pasado y el acumulado enero–mes contra el del año pasado.
//
// Los comentarios del informe los escribe gerencia en el archivo de KPIs; aquí
// solo se pasan tal cual. Este módulo no redacta texto sobre las cifras.
const InformeMensual = {

  MESES: ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio',
          'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'],
  CORTO: ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'],

  parse(mes) { const [y, m] = mes.split('-').map(Number); return { y, m }; },
  key(y, m) { return `${y}-${String(m).padStart(2, '0')}`; },
  sumar(mes, n) {
    const { y, m } = this.parse(mes);
    const t = y * 12 + (m - 1) + n;
    return this.key(Math.floor(t / 12), (t % 12) + 1);
  },
  corto(mes) { const { y, m } = this.parse(mes); return `${this.CORTO[m - 1]} ${y}`; },
  largo(mes) { const { y, m } = this.parse(mes); return `${this.MESES[m - 1]} ${y}`; },
  corte(mes) {
    const { y, m } = this.parse(mes);
    return `${new Date(Date.UTC(y, m, 0)).getUTCDate()} de ${this.MESES[m - 1]} de ${y}`;
  },

  // Valor de un campo en un doc. contratos/taller: del import del Financial
  // Report o, si el mes lo cerró el clasificador, de su desglose.
  // churn (en %): bajas del mes ÷ suscriptores al cierre del mes anterior; si
  // ese mes no está archivado, el churn que trae el doc.
  valor(d, f, byId) {
    if (!d) return null;
    const n = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
    switch (f) {
      case 'contratos':
      case 'taller': return n(d[f]) ?? n(d.ingresos_desglose?.[f]);
      case 'bruto': return n(d.recurrente) == null ? null : d.recurrente + (n(d.ventas) ?? 0) + (n(d.otros) ?? 0);
      case 'ajustes': return n(d.ajustes) == null ? null : -d.ajustes;
      case 'netas': return n(d.act_brutas) == null || n(d.bajas) == null ? null : d.act_brutas - d.bajas;
      case 'churn': {
        const base = byId && d.id ? n(byId[this.sumar(d.id, -1)]?.total_subs) : null;
        if (base && n(d.bajas) != null) return d.bajas / base * 100;
        return n(d.churn) == null ? null : d.churn * 100;
      }
      case 'arpu': return n(d.recurrente) == null || !n(d.total_subs) ? null : d.recurrente / d.total_subs;
      default: return n(d[f]);
    }
  },

  // Meses enero..mes del año de `mes`.
  mesesDelAnio(mes) {
    const { y, m } = this.parse(mes);
    return Array.from({ length: m }, (_, i) => this.key(y, i + 1));
  },
  // Suma del acumulado; null si falta algún mes (una suma parcial engaña).
  suma(byId, mes, f) {
    let s = 0;
    for (const k of this.mesesDelAnio(mes)) {
      const v = this.valor(byId[k], f, byId);
      if (v == null) return null;
      s += v;
    }
    return Math.round(s * 100) / 100;
  },
  // Promedio mensual del acumulado (churn, ARPU); null si falta algún mes.
  promedio(byId, mes, f) {
    const ks = this.mesesDelAnio(mes);
    const s = this.suma(byId, mes, f);
    return s == null ? null : s / ks.length;
  },

  armar(docs, mes) {
    const byId = {};
    for (const d of docs) byId[d.id] = d;
    const d = byId[mes];
    if (!d) return null;
    const { y, m } = this.parse(mes);
    const ant = this.sumar(mes, -1), anio = this.sumar(mes, -12);
    const dA = byId[ant], dY = byId[anio];
    const v = (doc, f) => this.valor(doc, f, byId);

    const fila = (concepto, f, extra = {}) => ({
      concepto, a: v(d, f), b: v(dA, f), c: v(dY, f),
      ya: this.suma(byId, mes, f), yb: this.suma(byId, anio, f), ...extra,
    });

    const ingresos = [
      fila('Ingreso recurrente', 'recurrente'),
      fila('Contratos y prorrateos', 'contratos'),
      fila('Mano de obra y piezas', 'taller'),
      fila('Ventas de equipos', 'ventas'),
      fila('Ingreso bruto', 'bruto', { cls: 'sub' }),
      fila('Ajustes y notas de crédito', 'ajustes', { sinVar: true }),
      fila('Total ingresos', 'total_ingresos', { cls: 't' }),
    ];

    const dic = (yy) => v(byId[this.key(yy, 12)], 'total_subs');
    const suscriptores = [
      { concepto: 'Al inicio del período', a: v(dA, 'total_subs'), b: v(byId[this.sumar(mes, -2)], 'total_subs'),
        c: v(byId[this.sumar(mes, -13)], 'total_subs'), ya: dic(y - 1), yb: dic(y - 2), modo: 'abs' },
      { ...fila('Activaciones brutas', 'act_brutas'), modo: 'abs' },
      { ...fila('Bajas', 'bajas'), modo: 'abs', bueno: -1 },
      { ...fila('Activaciones netas', 'netas'), modo: 'abs', signo: true },
      { concepto: 'Al cierre', a: v(d, 'total_subs'), b: v(dA, 'total_subs'), c: v(dY, 'total_subs'),
        ya: v(d, 'total_subs'), yb: v(dY, 'total_subs'), modo: 'abs', cls: 't' },
      { concepto: 'Churn', a: v(d, 'churn'), b: v(dA, 'churn'), c: v(dY, 'churn'),
        ya: this.promedio(byId, mes, 'churn'), yb: this.promedio(byId, anio, 'churn'),
        modo: 'pp', bueno: -1, dec: 2, suf: ' %' },
      { concepto: 'ARPU recurrente', a: v(d, 'arpu'), b: v(dA, 'arpu'), c: v(dY, 'arpu'),
        ya: this.promedio(byId, mes, 'arpu'), yb: this.promedio(byId, anio, 'arpu'), modo: 'abs2', dec: 2 },
    ];

    // Control de los conteos: inicio del año + netas del año contra el cierre.
    const control = [];
    for (const [yy, hasta] of [[y, mes], [y - 1, anio]]) {
      const inicio = dic(yy - 1), netas = this.suma(byId, hasta, 'netas'), cierre = v(byId[hasta], 'total_subs');
      if (inicio != null && netas != null && cierre != null && inicio + netas !== cierre) {
        control.push({ anio: yy, inicio, netas, calculado: inicio + netas, cierre });
      }
    }

    const LINEAS = [['POC', 'subs_poc'], ['Trunking', 'subs_trunking'], ['Kenwood', 'subs_kenwood']];
    let lineas = null;
    if (LINEAS.some(([, f]) => v(d, f) != null)) {
      lineas = LINEAS.map(([linea, f]) => ({ linea, a: v(d, f), b: v(dA, f), c: v(dY, f) }));
      const tot = (k) => (lineas.every((l) => l[k] != null) ? lineas.reduce((s, l) => s + l[k], 0) : null);
      lineas.push({ linea: 'Total', a: tot('a'), b: tot('b'), c: tot('c'), cls: 't' });
    }

    const split = d.poc != null && d.sistema != null && d.poc + d.sistema > 0
      ? { poc: d.poc, sistema: d.sistema, pctPoc: d.poc / (d.poc + d.sistema) * 100 } : null;

    const meses = [];
    for (let i = 12; i >= 0; i--) {
      const k = this.sumar(mes, -i), x = byId[k];
      meses.push({ key: k, label: this.CORTO[this.parse(k).m - 1].toLowerCase(),
        rec: v(x, 'recurrente'), total: v(x, 'total_ingresos'), churn: v(x, 'churn') });
    }
    const ult12 = meses.slice(1).map((x) => x.churn).filter((x) => x != null);
    const churnProm12 = ult12.length === 12 ? ult12.reduce((a, b) => a + b, 0) / 12 : null;

    const com = d.comentarios || {};
    const limpio = (t) => (typeof t === 'string' ? t.trim() : '');

    return {
      mes, ant, anio, y, m,
      titulos: { mes: this.corto(mes), ant: this.corto(ant), anio: this.corto(anio),
        largo: this.largo(mes), anioLargo: this.largo(anio), corte: this.corte(mes),
        rango: m === 1 ? 'enero' : `enero–${this.MESES[m - 1]}` },
      ingresos, suscriptores, control, lineas, split,
      notasCredito: (d.ingresos_desglose?.notas || []).filter((n) => limpio(n.texto))
        .map((n) => ({ num: n.num, monto: n.monto, texto: limpio(n.texto) })),
      graf: { meses, churnProm12 },
      comentarios: { ingresos: limpio(com.ingresos), recurrente: limpio(com.recurrente), suscriptores: limpio(com.suscriptores) },
      estado: d.estado === 'publicado' ? 'publicado' : 'borrador',
      fuentes: { archivo: d.source_file || '', clasificador: d.ingresos_fuente === 'clasificador' },
    };
  },

  // Variación de a contra b. modo: pct | pp | abs | abs2. bueno = 1 si subir
  // es bueno, −1 si es malo. → { texto, tono: 'up'|'down'|'' } o null.
  variacion(a, b, { modo = 'pct', bueno = 1 } = {}) {
    if (a == null || b == null) return null;
    let d, texto;
    const signo = (x) => (x > 0 ? '+' : x < 0 ? '−' : '');
    if (modo === 'pct') {
      if (!(b > 0) || a < 0) return null;
      d = a / b - 1;
      texto = `${signo(d)}${Math.abs(d * 100).toFixed(1)} %`;
    } else if (modo === 'pp') {
      d = a - b;
      texto = `${signo(d)}${Math.abs(d).toFixed(2)} pp`;
    } else {
      d = a - b;
      texto = `${signo(d)}${this.num(Math.abs(d), modo === 'abs2' ? 2 : 0)}`;
    }
    const tono = Math.abs(d) < 1e-9 ? '' : d * bueno > 0 ? 'up' : 'down';
    return { texto, tono };
  },

  num(v, dec = 0) {
    if (v == null) return '—';
    const s = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
    return (v < 0 && s.replace(/[0.,]/g, '') !== '' ? '−' : '') + s;
  },
};

if (typeof window !== 'undefined') window.InformeMensual = InformeMensual;
if (typeof module !== 'undefined') module.exports = InformeMensual;

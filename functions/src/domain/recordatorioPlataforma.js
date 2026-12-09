// Recordatorio de lo que sigue esperando a PLATAFORMA (fase 2 de las
// solicitudes a plataforma, 2026-12-07).
//
// Antes, lo que no se contestaba se perseguía con "dándole seguimiento" por
// correo: la lista de UIDs de Flota 3 Balboa se pidió un 13 y se contestó el
// 17; Medicina Legal esperó cuatro días. Ahora la solicitud dice desde cuándo
// espera, y cada mañana quien atiende la plataforma recibe UN correo con su
// cola, con copia a quien supervisa (empresa/config.plataforma_copia).
//
// Las mismas reglas del recordatorio de aprobaciones:
//   · solo lo que espera desde AYER O ANTES (día de Panamá): lo de hoy ya
//     tuvo su aviso de hoy;
//   · sin tope ni escalamiento: sale cada día hábil hasta que se atienda;
//   · no escribe en los documentos.
// Lo que espera al TALLER (procesada, falta verificar) no entra: el técnico lo
// tiene en su orden y en el contador del menú.
//
// Fase 3: las CONSOLAS tienen su propia cola y su propio correo, porque las
// atiende otra persona (empresa/config.plataforma_consolas). `de` dice cuál:
// "plataforma" (lo de siempre) o "consolas". En la de consolas entra TODO lo
// que es solo de consolas: crearlas, cambiarlas, desconectarlas y reconectarlas
// (P.paraConsolas).
//
// Pura, sin Firestore. El cron (triggers/scheduled/recordatorioPlataforma.js)
// solo lee y encola.
const P = require("./solicitudPlataforma");
const { escapeHtml } = require("./emailRenderer");
const { inicioDelDia, diasDesde } = require("./recordatorioAprobaciones");

const MAX_FILAS = 40;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function aMs(t) {
  if (t == null || t === "") return null;
  if (typeof t.toMillis === "function") return t.toMillis();
  if (typeof t.toDate === "function") return t.toDate().getTime();
  if (typeof t._seconds === "number") return t._seconds * 1000;
  if (typeof t.seconds === "number") return t.seconds * 1000;
  const n = new Date(t).getTime();
  return Number.isFinite(n) ? n : null;
}

// Quién recibe copia (empresa/config.plataforma_copia): correos válidos, sin repetir.
function copia(config) {
  const l = config && Array.isArray(config.plataforma_copia) ? config.plataforma_copia : [];
  return [...new Set(l.map(P.correo).filter((e) => EMAIL_RE.test(e)))];
}

// Lo que espera a plataforma (o a quien crea las consolas) desde ayer o
// antes; lo más viejo, primero.
function pendientes({ ahora, solicitudes = [], de = "plataforma" }) {
  const ahoraMs = ahora.getTime();
  const hoy = inicioDelDia(ahoraMs);
  const consolas = de === "consolas";
  const items = [];
  for (const s of solicitudes) {
    if (!s || !P.DE_PLATAFORMA.includes(s.estado)) continue;
    if (P.paraConsolas(s) !== consolas) continue;
    const desdeMs = aMs(s.esperando_desde) ?? aMs(s.created_at);
    // Sin fecha no se sabe: se recuerda.
    if (desdeMs != null && desdeMs >= hoy) continue;
    items.push({
      id: s.id, numero: s.numero || "", cliente: s.cliente_nombre || "Cliente sin nombre",
      que: P.titulo(s), devuelta: s.estado === "devuelta",
      dias: desdeMs == null ? null : diasDesde(desdeMs, ahoraMs),
    });
  }
  return items.sort((a, b) => ((b.dias ?? 9999) - (a.dias ?? 9999)) || String(a.numero).localeCompare(String(b.numero)));
}

const espera = (dias) => (dias == null ? "" : dias <= 1 ? "desde ayer" : `hace ${dias} días`);

/**
 * El correo del día, o null si nada espera desde ayer.
 * → { subject, preheader, bodyContent, text, ctaUrl, ctaLabel, total, masViejo }
 */
function correo({ ahora, solicitudes = [], baseUrl = "", de = "plataforma" }) {
  const items = pendientes({ ahora, solicitudes, de });
  if (!items.length) return null;
  const consolas = de === "consolas";
  const total = items.length;
  const masViejo = Math.max(0, ...items.map((i) => i.dias || 0));
  const devueltas = items.filter((i) => i.devuelta).length;
  const subject = `${consolas ? "Consolas PoC" : "Plataforma PoC"} · ${total === 1 ? "espera 1 solicitud" : `esperan ${total} solicitudes`}${masViejo >= 2 ? ` (la más vieja, hace ${masViejo} días)` : ""}`;
  const intro = consolas
    ? `${total === 1 ? "Esta solicitud de consolas sigue" : `Estas ${total} solicitudes de consolas siguen`} esperando a quien las atiende${devueltas ? `; ${devueltas === 1 ? "una la devolvió" : `${devueltas} las devolvió`} Recepción porque no coincide` : ""}. Al marcarlas en el app se le avisa a quien las pidió.`
    : `${total === 1 ? "Esta solicitud sigue" : `Estas ${total} solicitudes siguen`} esperando en plataforma${devueltas ? `; ${devueltas === 1 ? "una la devolvió" : `${devueltas} las devolvió`} el taller porque no coincide con el radio` : ""}. Al marcarlas en el app se le avisa a Taller y a quien las pidió.`;

  const td = "padding:5px 12px 5px 0;vertical-align:top;";
  const visibles = items.slice(0, MAX_FILAS);
  const url = (i) => `${baseUrl}/POC/plataforma.html?s=${encodeURIComponent(i.id || "")}`;
  const bodyContent = `
      <p style="margin:0 0 10px;font:14px/1.5 Arial,sans-serif;">${escapeHtml(intro)}</p>
      <table role="presentation" style="border-collapse:collapse;font:14px Arial,sans-serif;margin:0 0 4px;">
        ${visibles.map((i) => `<tr><td style="${td}white-space:nowrap;"><a href="${escapeHtml(url(i))}">${escapeHtml(i.numero)}</a></td><td style="${td}">${escapeHtml(i.cliente)}</td><td style="${td}">${i.devuelta ? '<b style="color:#b91c1c;">No coincide</b> · ' : ""}${escapeHtml(i.que)}</td><td style="${td}color:#6b7280;white-space:nowrap;">${escapeHtml(espera(i.dias))}</td></tr>`).join("")}
      </table>
      ${total > MAX_FILAS ? `<p style="margin:0 0 4px;font:13px Arial,sans-serif;color:#6b7280;">…y ${total - MAX_FILAS} más.</p>` : ""}
      <p style="margin:14px 0 0;font:12px/1.5 Arial,sans-serif;color:#6b7280;">Este recordatorio sale de lunes a viernes a las 8:00 a. m. mientras haya solicitudes esperando desde el día anterior.</p>`;
  const text = [intro, "",
    ...visibles.map((i) => [i.numero, i.cliente, i.devuelta ? "NO COINCIDE" : "", i.que, espera(i.dias)].filter(Boolean).join(" · ")),
    "", `Abrir Plataforma PoC: ${baseUrl}/POC/plataforma.html`].join("\n");

  return {
    subject, preheader: intro, bodyContent, text,
    ctaUrl: `${baseUrl}/POC/plataforma.html`, ctaLabel: "Abrir Plataforma PoC",
    total, masViejo,
  };
}

module.exports = { pendientes, correo, copia, MAX_FILAS };

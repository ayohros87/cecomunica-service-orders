// La copia firmada del cliente: PDF + correo, una sola vez (lib/copiaFirmada.js
// — 2026-11-30). Todo entra por `deps`: sin red, sin Chromium, sin credenciales.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { enviarCopia } = require("../src/lib/copiaFirmada");

const TEXTO = { texto_version: "v2-test", inventario_html: "INV", vigencia_html: "VIG", clausulas_html: "<li>CL</li>" };
const solicitud = (extra = {}) => ({
  estado: "activado", contrato_id: "ALQ1", cliente_id: "cli1", cliente_nombre: "ACME", hash: "abc123",
  representante: { nombre: "Ana", cedula: "8-1-1" },
  resumen: { total_mensual: 10, equipos: [], cargos: [] },
  documento: { ...TEXTO },
  firma: { nombre: "Ana", cedula: "8-1-1", email: "ana@acme.com", firmado_at: new Date("2026-11-30T15:00:00Z") },
  ...extra,
});

// Doble de Firestore con transacciones EN SERIE (como las resuelve Firestore
// cuando dos chocan sobre el mismo doc), Storage, cola de correo y Chromium.
function mundo({ sol = solicitud(), cliente = { representante_email: "legal@acme.com" }, pdf, firmarUrl } = {}) {
  const docs = new Map([["firma_solicitudes/S1", sol], ["clientes/cli1", cliente]]);
  const mails = [], guardados = [], eventos = [], avisos = [];
  let cola = Promise.resolve();
  let renders = 0;
  const ref = (col, id) => ({
    get: async () => ({ exists: docs.has(`${col}/${id}`) && docs.get(`${col}/${id}`) != null, data: () => docs.get(`${col}/${id}`) }),
    update: async (u) => { docs.set(`${col}/${id}`, { ...docs.get(`${col}/${id}`), ...u }); },
    _k: `${col}/${id}`,
  });
  const db = {
    collection: (col) => ({ doc: (id) => ref(col, id) }),
    runTransaction: (fn) => {
      const r = cola.then(async () => {
        const escrituras = [];
        const tx = {
          get: (rf) => rf.get(),
          update: (rf, u) => escrituras.push([rf, u]),
        };
        const out = await fn(tx);
        for (const [rf, u] of escrituras) await rf.update(u);
        return out;
      });
      cola = r.catch(() => {});
      return r;
    },
  };
  const bucket = { file: (path) => ({
    save: async (buf, opts) => { guardados.push({ path, bytes: buf.length, contentType: opts.contentType }); },
    getSignedUrl: firmarUrl || (async () => [`https://storage.googleapis.com/b/${encodeURIComponent(path)}?X-Goog-Signature=x`]),
  }) };
  const deps = {
    db, bucket,
    htmlAPdf: pdf || (async (html) => { renders++; return Buffer.from(`%PDF ${html.length}`); }),
    encolarCorreo: async (m) => { mails.push(m); return `mail${mails.length}`; },
    registrarEvento: async (gid, accion, detalle) => { eventos.push({ gid, accion, detalle }); },
    ahora: () => "AHORA",
    appBaseUrl: "https://app.test",
    logger: { info() {}, warn: (m, x) => avisos.push([m, x]), error: (m, x) => avisos.push([m, x]) },
  };
  return { deps, docs, mails, guardados, eventos, avisos, renders: () => renders, sol: () => docs.get("firma_solicitudes/S1") };
}

test("firmado y activado: PDF guardado y adjunto, correo a quien firmó y a la ficha", async () => {
  const m = mundo();
  const r = await enviarCopia("S1", m.deps);
  assert.equal(r.estado, "enviada");
  assert.equal(m.guardados.length, 1);
  assert.equal(m.guardados[0].path, "firmas_constancia/S1/Contrato ALQ1 - firmado.pdf");
  assert.equal(m.guardados[0].contentType, "application/pdf");
  assert.equal(m.mails.length, 1);
  const mail = m.mails[0];
  assert.equal(mail.to, "ana@acme.com,legal@acme.com");
  assert.equal(mail.attachments.length, 1);
  assert.equal(mail.attachments[0].filename, "Contrato ALQ1 - firmado.pdf");
  assert.match(mail.attachments[0].path, /^https:\/\/storage\.googleapis\.com\//, "lib/mail solo adjunta URLs de Storage");
  assert.match(mail.bodyContent, /Adjunto va su copia en PDF/);
  assert.equal(mail.ctaUrl, "https://app.test/firmar/?s=S1");
  assert.deepEqual(mail.meta, { firma_solicitud: "S1", paso: "copia_cliente", con_pdf: true });
  const cc = m.sol().copia_cliente;
  assert.equal(cc.estado, "enviada");
  assert.equal(cc.con_pdf, true);
  assert.equal(cc.mail_id, "mail1");
  assert.equal(cc.pdf_path, "firmas_constancia/S1/Contrato ALQ1 - firmado.pdf");
});

test("la solicitud se lee sin sesión: ahí no quedan las direcciones, solo cuántas", async () => {
  const m = mundo();
  await enviarCopia("S1", m.deps);
  const cc = m.sol().copia_cliente;
  assert.equal(cc.destinatarios, 2);
  assert.doesNotMatch(JSON.stringify(cc), /legal@acme\.com/, "el correo de la ficha no se publica en el enlace portador");
});

test("una sola vez: la re-entrega del evento no manda el correo dos veces", async () => {
  const m = mundo();
  await enviarCopia("S1", m.deps);
  const r2 = await enviarCopia("S1", m.deps);
  assert.equal(r2.estado, "omitida");
  assert.equal(m.mails.length, 1);
  assert.equal(m.renders(), 1);
});

test("una sola vez también con dos invocaciones A LA VEZ (la reserva va antes del efecto)", async () => {
  const m = mundo();
  const rs = await Promise.all([enviarCopia("S1", m.deps), enviarCopia("S1", m.deps)]);
  assert.deepEqual(rs.map((r) => r.estado).sort(), ["enviada", "omitida"]);
  assert.equal(m.mails.length, 1, "dos correos al cliente por la misma firma");
  assert.equal(m.guardados.length, 1);
});

test("solo cuando la solicitud está 'activado'", async () => {
  for (const estado of ["pendiente", "firmado", "validacion", "aceptado", "cancelado", "caducado"]) {
    const m = mundo({ sol: solicitud({ estado }) });
    const r = await enviarCopia("S1", m.deps);
    assert.equal(r.estado, "omitida", estado);
    assert.equal(m.mails.length, 0);
    assert.equal(m.sol().copia_cliente, undefined, "ni siquiera la reserva");
  }
  const m = mundo();
  m.docs.delete("firma_solicitudes/S1");
  assert.equal((await enviarCopia("S1", m.deps)).estado, "omitida");
});

test("si Chromium falla, el correo sale igual — sin adjunto y sin prometerlo", async () => {
  const m = mundo({ pdf: async () => { throw new Error("Chromium no arrancó"); } });
  const r = await enviarCopia("S1", m.deps);
  assert.equal(r.estado, "enviada");
  assert.equal(r.con_pdf, false);
  assert.equal(m.mails.length, 1);
  assert.equal(m.mails[0].attachments, undefined);
  assert.doesNotMatch(m.mails[0].bodyContent, /Adjunto/);
  assert.match(m.sol().copia_cliente.pdf_error, /Chromium no arrancó/);
  assert.equal(m.guardados.length, 0);
});

test("sin texto congelado no se arma PDF con el texto de hoy: va el enlace", async () => {
  const m = mundo({ sol: solicitud({ documento: {} }) });
  const r = await enviarCopia("S1", m.deps);
  assert.equal(r.estado, "enviada");
  assert.equal(m.renders(), 0, "ni se llamó a Chromium");
  assert.equal(m.mails[0].attachments, undefined);
  assert.match(m.sol().copia_cliente.pdf_error, /texto congelado/);
});

test("sin ningún correo: el PDF se guarda igual y queda dicho que nadie lo recibió", async () => {
  const sol = solicitud();
  delete sol.firma.email;
  const m = mundo({ sol, cliente: { email: "cli1@sin.email.cecomunica.com" } });
  const r = await enviarCopia("S1", m.deps);
  assert.equal(r.estado, "sin_correo");
  assert.equal(m.mails.length, 0);
  assert.equal(m.guardados.length, 1, "la constancia queda archivada para mandarla a mano");
  assert.equal(m.sol().copia_cliente.pdf_path, "firmas_constancia/S1/Contrato ALQ1 - firmado.pdf");
});

test("firmó un apoderado y la ficha no tiene correo: la copia le llega a él", async () => {
  const sol = solicitud();
  sol.firma.email = "apoderado@bufete.com";
  const m = mundo({ sol, cliente: {} });
  await enviarCopia("S1", m.deps);
  assert.equal(m.mails[0].to, "apoderado@bufete.com");
});

test("sin URL firmada, un PDF chico viaja dentro de la cola; uno grande no", async () => {
  const sinUrl = async () => { throw new Error("signBlob denegado"); };
  const chico = mundo({ firmarUrl: sinUrl });
  await enviarCopia("S1", chico.deps);
  const adj = chico.mails[0].attachments[0];
  assert.equal(adj.encoding, "base64");
  assert.equal(Buffer.from(adj.content, "base64").toString().startsWith("%PDF"), true);
  assert.equal(adj.path, undefined);

  const grande = mundo({ firmarUrl: sinUrl, pdf: async () => Buffer.alloc(600 * 1024) });
  const r = await enviarCopia("S1", grande.deps);
  assert.equal(r.estado, "enviada");
  assert.equal(grande.mails[0].attachments, undefined, "no cabe en un doc de Firestore");
  assert.doesNotMatch(grande.mails[0].bodyContent, /Adjunto/);
  assert.equal(grande.guardados.length, 1, "pero quedó guardado");
});

test("anexo: el expediente cuenta a dónde fue la copia", async () => {
  const sol = solicitud({ tipo: "anexo_aumento", gestion_id: "GA1", titulo: "Anexo de aumento GA1 — contrato ALQ1",
    documento: { texto_version: "v", intro_html: "I", marco_html: "M", clausulas_html: "C" } });
  const m = mundo({ sol });
  await enviarCopia("S1", m.deps);
  assert.equal(m.mails[0].subject, "Su anexo GA1 firmado — copia y constancia");
  assert.equal(m.guardados[0].path, "firmas_constancia/S1/Anexo GA1 al contrato ALQ1 - firmado.pdf");
  assert.equal(m.eventos.length, 1);
  assert.equal(m.eventos[0].gid, "GA1");
  assert.match(m.eventos[0].detalle, /ana@acme\.com, legal@acme\.com.*con el PDF adjunto/);

  const sin = solicitud({ tipo: "anexo_aumento", gestion_id: "GA1", documento: { texto_version: "v", intro_html: "I", marco_html: "M", clausulas_html: "C" } });
  delete sin.firma.email;
  const m2 = mundo({ sol: sin, cliente: {} });
  await enviarCopia("S1", m2.deps);
  assert.match(m2.eventos[0].detalle, /NO enviada/);
});

test("si la cola de correo revienta, queda como fallo — y no se reintenta solo en bucle", async () => {
  const m = mundo();
  m.deps.encolarCorreo = async () => { throw new Error("Firestore caído"); };
  const r = await enviarCopia("S1", m.deps);
  assert.equal(r.estado, "fallo");
  assert.match(m.sol().copia_cliente.error, /Firestore caído/);
  assert.equal((await enviarCopia("S1", m.deps)).estado, "omitida");
});

test("el PDF del contrato lleva su verificación pública; el del anexo no inventa una", async () => {
  let html = "";
  const m = mundo({ sol: solicitud({ contrato_doc_id: "c1" }), pdf: async (h) => { html = h; return Buffer.from("%PDF"); } });
  m.docs.set("contratos/c1", { firma_url: "https://verify.cecomunica.net/c/c1?v=ABC123" });
  await enviarCopia("S1", m.deps);
  assert.match(html, /Verificación del contrato/);
  assert.match(html, /https:\/\/verify\.cecomunica\.net\/c\/c1\?v=ABC123/);

  const a = mundo({ pdf: async (h) => { html = h; return Buffer.from("%PDF"); },
    sol: solicitud({ tipo: "anexo_aumento", gestion_id: "GA1", contrato_doc_id: "c1",
      documento: { texto_version: "v", intro_html: "I", marco_html: "M", clausulas_html: "C" } }) });
  a.docs.set("contratos/c1", { firma_url: "https://verify.cecomunica.net/c/c1?v=ABC123" });
  await enviarCopia("S1", a.deps);
  assert.doesNotMatch(html, /Verificación del contrato/);

  // Sin contrato a la mano (o sin su sello) el PDF sale igual.
  const s = mundo({ sol: solicitud({ contrato_doc_id: "noexiste" }), pdf: async (h) => { html = h; return Buffer.from("%PDF"); } });
  assert.equal((await enviarCopia("S1", s.deps)).con_pdf, true);
  assert.doesNotMatch(html, /Verificación del contrato/);
});

// Copia oculta a ventas (2026-12-07): la casa se queda con el mismo correo y
// el mismo PDF que recibió el cliente.
test("ventas va en copia OCULTA: ni en 'para' ni en 'cc', y el enlace portador no la publica", async () => {
  const m = mundo();
  m.deps.copiaOculta = async () => "Ventas@cecomunica.com";
  await enviarCopia("S1", m.deps);
  const mail = m.mails[0];
  assert.equal(mail.bcc, "ventas@cecomunica.com");
  assert.equal(mail.to, "ana@acme.com,legal@acme.com", "el cliente no ve el buzón interno");
  assert.equal(mail.cc, null);
  assert.equal(mail.attachments.length, 1, "a ventas le llega con el mismo PDF");
  assert.doesNotMatch(JSON.stringify(m.sol().copia_cliente), /ventas@/);
});

test("copia oculta: sin buzón, con un buzón que ya va en 'para' o si no se puede leer, el cliente recibe igual", async () => {
  const sin = mundo();
  await enviarCopia("S1", sin.deps);
  assert.equal("bcc" in sin.mails[0], false, "sin dep no se manda un bcc vacío a la cola");

  const repetido = mundo();
  repetido.deps.copiaOculta = async () => "legal@acme.com, ventas@cecomunica.com; no-es-correo";
  await enviarCopia("S1", repetido.deps);
  assert.equal(repetido.mails[0].bcc, "ventas@cecomunica.com", "quien ya va en 'para' no se repite; lo inválido se descarta");

  const caido = mundo();
  caido.deps.copiaOculta = async () => { throw new Error("config ilegible"); };
  const r = await enviarCopia("S1", caido.deps);
  assert.equal(r.estado, "enviada");
  assert.equal("bcc" in caido.mails[0], false);
});

test("copia oculta: si el cliente no tiene a dónde recibirla, a ventas no le sale un correo huérfano", async () => {
  const m = mundo({ sol: solicitud({ firma: { nombre: "Ana", cedula: "8-1-1" } }), cliente: {} });
  m.deps.copiaOculta = async () => "ventas@cecomunica.com";
  const r = await enviarCopia("S1", m.deps);
  assert.equal(r.estado, "sin_correo");
  assert.equal(m.mails.length, 0);
});

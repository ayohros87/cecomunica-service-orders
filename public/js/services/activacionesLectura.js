// Lectura de Firestore para el informe de activaciones del mes
// (domain/informeActivaciones.js). La usan admin/kpi-activaciones y el
// informe mensual a la junta.
import { dbModular as db } from '/js/firebase-init.js';
import { collection, query, where, getDocs, doc, getDoc } from 'firebase/firestore';

const TROZO = 30;     // máximo de valores en un filtro «in»

function sumarMes(mes, n) {
  const [y, m] = mes.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
// Inicio del mes en Panamá (UTC−5).
function inicio(mes) { const [y, m] = mes.split('-').map(Number); return new Date(Date.UTC(y, m - 1, 1, 5)); }

async function porTrozos(campo, valores, destino) {
  for (let i = 0; i < valores.length; i += TROZO) {
    const snap = await getDocs(query(collection(db, 'ordenes_de_servicio'), where(campo, 'in', valores.slice(i, i + TROZO))));
    snap.forEach((d) => { destino[d.id] = d.data(); });
  }
}

export async function leerActivaciones(mes) {
  const ini = inicio(mes), fin = inicio(sumarMes(mes, 1)), desde = inicio(sumarMes(mes, -1));
  // La bitácora se lee hasta tres meses después del cierre para saber si los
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

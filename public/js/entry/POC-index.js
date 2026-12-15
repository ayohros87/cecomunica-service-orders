// Entry de POC/index.html (F2, docs/plans/PLAN_MIGRACION_MODULAR.md).
// Mismo orden que tenían las etiquetas <script defer> que reemplaza: cada
// archivo sigue publicando sus globales en window (puente F1), así que el
// orden importa igual que antes. Vite lo empaqueta y le pone hash.
import '/js/firebase-init.js';
import '/js/services/pocService.js';
import '/js/services/usuariosService.js';
import '/js/services/modelosService.js';
import '/js/services/clientesService.js';
import '/js/services/empresaService.js';
import '/js/services/simCardsService.js';
import '/js/core/xlsx-loader.js';
import '/js/ui/toast.js';
import '/js/ui/busy.js'; // withBusy de la edición masiva (auditoría UX 2026-09-28)
import '/js/ui/modal.js';
import '/js/ui/clave-poc.js'; // la llave de cada fila abre la clave PoC del cliente (2026-12-07)
import '/js/services/equiposPoolService.js';
import '/js/services/equiposDescartadosService.js';
import '/js/services/equiposCondicionesService.js';
import '/js/domain/historialTaller.js';
import '/js/ui/historial-taller-ui.js';
import '/js/ui/equipo-ficha.js';
import '/js/ui/serial-field.js';
import '/js/firebase-aggregates.js'; // totales de la base en la cabecera (count() del servidor, P4)
import '/js/pages/poc-state.js';
import '/js/pages/poc-sim-liberar.js';
import '/js/pages/poc-sim-conflicto.js'; // SIM en otro radio: avisa y pide motivo (R2/D2)
import '/js/pages/poc-baja.js';          // baja con fecha y motivo + chip "Baja reciente" (Brenda, 2026-10-16)
import '/js/domain/solicitudPlataforma.js';
import '/js/services/plataformaService.js';
import '/js/ui/plataforma-ui.js';
import '/js/ui/beta.js';                // "Pedir a plataforma" se anuncia como nuevo mientras dure la beta
import '/js/pages/poc-plataforma.js';   // "Pedir a plataforma": la solicitud que reemplaza el correo "CREAR IDS" (2026-12-07)
import '/js/pages/poc-grupos-masa.js';   // agregar grupos a varios radios del mismo cliente (Brenda, 2026-11-18)
import '/js/pages/poc-edit.js';
import '/js/pages/poc-bulk.js';
import '/js/pages/poc-sim.js';
import '/js/pages/poc-sim-pool.js';
import '/js/pages/poc-sim-inline.js'; // SIM en la fila: editor en sitio con lector (P5)
import '/js/pages/poc-list.js';
import '/js/pages/poc-agrupar.js'; // una cabecera por cliente/contrato en vez de repetirlo en cada fila (2026-12-14)
import '/js/pages/poc-index.js';
import '/js/vendor/lucide.min.js';
import '/js/core/icons.js';

// Entry de POC/nuevo-batch.html (F2, docs/plans/PLAN_MIGRACION_MODULAR.md).
// Mismo orden que tenían las etiquetas <script defer> que reemplaza: cada
// archivo sigue publicando sus globales en window (puente F1), así que el
// orden importa igual que antes. Vite lo empaqueta y le pone hash.
import '/js/firebase-init.js';
import '/js/services/pocService.js';
import '/js/services/modelosService.js';
import '/js/services/clientesService.js';
import '/js/services/empresaService.js';
import '/js/services/contratosService.js';
import '/js/domain/consolasContrato.js';
import '/js/services/equiposPoolService.js';
import '/js/services/equiposDescartadosService.js';
import '/js/domain/historialTaller.js';
import '/js/ui/historial-taller-ui.js';
import '/js/ui/equipo-ficha.js';
import '/js/services/simCardsService.js';
import '/js/pages/poc-sim-liberar.js';
import '/js/ui/toast.js';
import '/js/ui/modal.js';
// Chip "Beta" con vencimiento (2026-10-21).
import '/js/ui/beta.js';
import '/js/vendor/lucide.min.js';
import '/js/core/icons.js';
// "Pedir a plataforma" al terminar de guardar el lote (2026-12-07).
import '/js/domain/solicitudPlataforma.js';
import '/js/services/plataformaService.js';
import '/js/ui/plataforma-ui.js';
import '/js/pages/nuevo-batch.js';

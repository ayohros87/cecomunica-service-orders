// Entry de ordenes/nuevo-batch.html (F2, docs/plans/PLAN_MIGRACION_MODULAR.md).
// Mismo orden que tenían las etiquetas <script defer> que reemplaza: cada
// archivo sigue publicando sus globales en window (puente F1), así que el
// orden importa igual que antes. Vite lo empaqueta y le pone hash.
import '/js/firebase-init.js';
import '/js/services/contratosService.js';
import '/js/services/modelosService.js';
import '/js/services/ordenesService.js';
import '/js/services/clientesService.js';
import '/js/services/pocService.js';
import '/js/ui/toast.js';
import '/js/ui/modal.js';
import '/js/services/equiposPoolService.js';
import '/js/services/equiposDescartadosService.js';
import '/js/services/equiposCondicionesService.js';
import '/js/domain/historialTaller.js';
import '/js/ui/historial-taller-ui.js';
import '/js/ui/equipo-ficha.js';
import '/js/ui/serial-field.js';
import '/js/domain/equipoNormalize.js';
import '/js/pages/ordenes-nuevo-batch.js';
import '/js/vendor/lucide.min.js';
import '/js/core/icons.js';

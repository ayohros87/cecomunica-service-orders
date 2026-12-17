const admin = require("firebase-admin");
const { setGlobalOptions } = require("firebase-functions/v2");
admin.initializeApp();

// Cap de escalado por defecto para TODAS las funciones (las opciones por-función
// lo pueden sobreescribir). Evita que un endpoint HTTP abusado o un loop de
// triggers dispare instancias sin tope (costo). 10 es holgado para uso interno.
setGlobalOptions({ maxInstances: 10 });

const { onContratoActivado, onContratoAprobadoSolicitaSeriales, onSerialesAsignadasSendPdf } = require("./src/triggers/contratos/onApproval");
const { onContratoOrdenWrite, onOrdenWriteSyncContratoCache, onOrdenHardDelete }     = require("./src/triggers/ordenes/onWriteCacheSync");

exports.sendMail                      = require("./src/http/sendMail");
exports.sendContractPdf               = require("./src/http/sendContractPdf");
exports.quickbooksOAuth               = require("./src/http/quickbooksOAuth");
exports.quickbooksWebhook             = require("./src/http/quickbooksWebhook");
exports.onContratoActivado                 = onContratoActivado;
exports.onContratoAprobadoSolicitaSeriales = onContratoAprobadoSolicitaSeriales;
exports.onSerialesAsignadasSendPdf         = onSerialesAsignadasSendPdf;
// onContratoActivadoSendPdf retirada 2026-07-17 (no-op desde el cambio a envío
// post-seriales): el próximo deploy de functions pedirá borrar el CF — aceptar.
exports.onMailQueued                  = require("./src/triggers/mail/onMailQueued");
exports.onContratoAnuladoNotify       = require("./src/triggers/contratos/onAnnulment");
exports.onCancelacionWrite            = require("./src/triggers/cancelaciones/onCancelacionWrite");
exports.onSerialWrite                 = require("./src/triggers/contratos/onSerialWrite");
exports.onSerialCambio                = require("./src/triggers/contratos/onSerialCambio");
// Transición renovación/reemplazo: aplica linaje del mapeo al pool (PLAN_CICLO_VIDA_EQUIPOS.md C.2)
exports.onMapeoWrite                  = require("./src/triggers/contratos/onMapeoWrite");
// Al confirmarse la entrega del contrato nuevo con origen vinculado: auto-registra
// la devolución de todo el alquiler de los contratos originales (regla 2026-07-20)
exports.onEntregaTransicion           = require("./src/triggers/contratos/onEntregaTransicion");
// Back-pointer del linaje: el contrato ORIGEN queda marcado con renovado_por_ids
// para que su propia fila pueda decir "debería estar devolviendo equipos"
exports.onLinajeWrite                 = require("./src/triggers/contratos/onLinajeWrite");
// Pool de equipos por serial — migración por contacto (PLAN_POOL_EQUIPOS_SERIAL.md)
exports.onEntregaPool                 = require("./src/triggers/contratos/onEntregaPool");
// La ENTREGA le avisa a facturación: promueve el aviso que quedó "esperando la
// entrega" y manda el correo que el de activación prometió (PLAN_COMISIONES F1)
exports.onEntregaFacturacion          = require("./src/triggers/contratos/onEntregaFacturacion");
// Comisiones: firma y entrega son hechos del contrato / de la gestión y se
// re-derivan solos cuando se mueven (PLAN_COMISIONES F2)
const comReq = require("./src/triggers/comisiones/onRequisitos");
exports.onComisionRequisitosContrato  = comReq.onComisionRequisitosContrato;
exports.onComisionRequisitosGestion   = comReq.onComisionRequisitosGestion;
// Ola 7: al activarse una RENOVACIÓN, la custodia del cliente se amarra sola
// al contrato nuevo (regularización automática de la cuenta)
exports.onRenovacionActivada          = require("./src/triggers/contratos/onRenovacionActivada");
// Corrección del plan de seriales de una renovación ya aprobada (Centro →
// "Seriales de la cuenta"): re-aplica solo la diferencia (lib/planRenovacion).
exports.onPlanRenovacion              = require("./src/triggers/contratos/onPlanRenovacion");
// Firma digital de contratos: procesa la firma del cliente (enlace portador),
// valida al firmante contra el representante y activa el contrato
exports.onFirmaContrato               = require("./src/triggers/firmas/onFirmaContrato");
exports.onFirmaCopiaCliente           = require("./src/triggers/firmas/onFirmaCopiaCliente");
exports.onOrdenWritePool              = require("./src/triggers/ordenes/onOrdenWritePool");
// Check-in de órdenes de DEVOLUCIÓN: aplica cada resolución al pool y crea la
// ENTRADA de inspección al cerrar (recibido→cuarentena, nunca_salio→bodega)
exports.onOrdenDevolucionWrite        = require("./src/triggers/ordenes/onOrdenDevolucionWrite");
exports.onPocDeviceWritePool          = require("./src/triggers/poc/onPocDeviceWritePool");
exports.onPocDeviceSello              = require("./src/triggers/poc/onPocDeviceSello");
// Lote PoC que ventas envía → correo a recepción con vendedor, cliente y contrato
exports.onLotePocPreparado            = require("./src/triggers/poc/onLotePocPreparado");
// Caja menuda: numera cada gasto (CM-0001) y avisa por correo a quien le toca
exports.onCajaMenudaWrite             = require("./src/triggers/caja/onCajaMenudaWrite");
// Equipo descartado (QC, revisión de ENTRADA o alta manual) → correo a quien hace el ajuste
exports.onEquipoDescartadoWrite       = require("./src/triggers/pool/onEquipoDescartadoWrite");
exports.onOrdenCompletada             = require("./src/triggers/ordenes/onComplete");
exports.onConsumoPiezasBodega         = require("./src/triggers/ordenes/onConsumoPiezasBodega");
exports.onContratoOrdenWrite          = onContratoOrdenWrite;
exports.onOrdenWriteSyncContratoCache = onOrdenWriteSyncContratoCache;
exports.onOrdenHardDelete             = onOrdenHardDelete;
exports.onOrdenWriteSearchTokens      = require("./src/triggers/ordenes/onWriteSearchTokens");
exports.purgePIIRetention             = require("./src/triggers/scheduled/purgePIIRetention");
exports.onCotizacionOpened            = require("./src/triggers/cotizaciones/onOpened");
exports.onCotizacionEstadoChange      = require("./src/triggers/cotizaciones/onEstadoChange");
exports.markCotizacionesVencidas      = require("./src/triggers/scheduled/markCotizacionesVencidas");
// Semanal: el espejo público del QR (verificaciones/) dice lo que dice el contrato (auditoría 2026-09-30, Contratos R1)
exports.cuadreVerificaciones          = require("./src/triggers/scheduled/cuadreVerificaciones");
// Diario: aprobado sin firmar a los 45 días → solicitud caducada y contrato dormido (decisión 7, 1-oct-2026)
exports.dormirContratosSinFirma       = require("./src/triggers/scheduled/dormirContratosSinFirma");
// El cliente acepta o rechaza desde el enlace público (auditoría UX 2026-09-28 §4.5 #12)
exports.responderCotizacionPublica    = require("./src/callable/responderCotizacionPublica");
// searchTokens de cotizaciones: un solo punto para los 3 escritores (editor, taller, reposición)
exports.onCotizacionSearchTokens      = require("./src/triggers/cotizaciones/onSearchTokens");
// Política de envío validada en el servidor: corrige requiere_aprobacion y devuelve a borrador el envío sin aprobación
exports.onCotizacionPolitica          = require("./src/triggers/cotizaciones/onPolitica");
// Semanal: borra de Storage los adjuntos de cotización que ningún doc referencia (dry-run por defecto)
exports.purgeAdjuntosCotizacionHuerfanos = require("./src/triggers/scheduled/purgeAdjuntosCotizacionHuerfanos");
exports.recordatorioSeriales          = require("./src/triggers/scheduled/recordatorioSeriales");
// recordatorioTransiciones (semanal de unidades pendiente_devolucion) retirado
// 2026-07-20: lo reemplaza la sección C de recordatorioOperativo — órdenes de
// DEVOLUCIÓN vencidas por SLA + unidades sueltas sin orden. Al desplegar,
// aceptar el borrado del CF cuando el deploy lo pregunte.
// Diario: órdenes estancadas (taller) + cuarentena sin inspección (recepción)
// + devoluciones vencidas/sueltas (recepción)
exports.recordatorioOperativo         = require("./src/triggers/scheduled/recordatorioOperativo");
// La salud del catálogo ("una familia, dos filas") ya no tiene cron propio:
// la arma agregadoPoolDiario con el mismo barrido del pool (2026-11-11).
exports.manageUser                    = require("./src/callable/manageUser");
exports.cajaMenudaReponer             = require("./src/callable/cajaMenudaReponer");
exports.solicitudesPago               = require("./src/callable/solicitudesPago");
exports.compras                       = require("./src/callable/compras");
// Lunes a viernes 8:00: a cada quien, lo que espera su revisión o aprobación
// desde el día anterior en Solicitudes de pago, Compras y Caja menuda.
exports.recordatorioAprobaciones      = require("./src/triggers/scheduled/recordatorioAprobaciones");
exports.recordatorioPlataforma        = require("./src/triggers/scheduled/recordatorioPlataforma");
exports.rebuildContractCache          = require("./src/callable/rebuildContractCache");
exports.runBackfill                   = require("./src/callable/runBackfill");
exports.previewEmail                  = require("./src/callable/previewEmail");
exports.getIdentificacionUrl          = require("./src/callable/getIdentificacionUrl");
exports.getClienteDocUrl              = require("./src/callable/getClienteDocUrl");
// Bóveda de claves PoC por cliente (2026-12-07): cifradas, con historial de
// versiones y auditoría de cada consulta. Necesita el secreto POC_CLAVES_KEY.
exports.clavePoc                      = require("./src/callable/clavePoc");
// Solicitudes a plataforma (2026-12-07): lo que Recepción le pedía por correo a
// quien administra la plataforma PoC (crear IDs, grupos), con estado y con la
// verificación del taller. Un aviso corto a quien le toca.
exports.solicitudesPlataforma          = require("./src/callable/solicitudesPlataforma");
// Expediente legal: el cliente sube sus documentos desde un enlace (2026-11-25).
exports.documentosClientePublico      = require("./src/callable/documentosClientePublico");
exports.onClienteDocumentoWrite       = require("./src/triggers/clientes/onClienteDocumentoWrite");
// Evidencia de identidad de la firma digital (cédula + selfie): URL firmada
// de corta vida, gated a admin/gerencia, con auditoría por vista
exports.getFirmaIdentidadUrl          = require("./src/callable/getFirmaIdentidadUrl");
exports.kpiReportSnapshot             = require("./src/callable/kpiReportSnapshot");
// Clasificador de ingresos del informe ejecutivo: lee de QBO las ventas del mes (2026-12-17).
exports.ingresosQbo                   = require("./src/callable/ingresosQbo");
exports.listQBOItems                  = require("./src/callable/listQBOItems");
exports.listQBOPiezas                 = require("./src/callable/listQBOPiezas");
exports.listQBOEquipos                = require("./src/callable/listQBOEquipos");
exports.gestionarFacturacion          = require("./src/callable/gestionarFacturacion");
exports.confirmarEntregaContrato      = require("./src/callable/confirmarEntregaContrato");
// Declarar después de anular cuál contrato sustituye al anulado (2026-10-07).
exports.declararSustitutoContrato     = require("./src/callable/declararSustitutoContrato");
// Trasladar un contrato a otra ficha de cliente / cambio de razón social (2026-10-07).
exports.trasladarContratoCliente      = require("./src/callable/trasladarContratoCliente");
exports.trasladarCuentaCliente        = require("./src/callable/trasladarCuentaCliente");
// Completar modelo en lote (propuesta) y regularizar un reemplazo hecho por fuera (2026-10-07).
exports.proponerModeloSinFicha        = require("./src/callable/proponerModeloSinFicha");
exports.regularizarReemplazoOrden     = require("./src/callable/regularizarReemplazoOrden");
// Salida de radios a una visita técnica: bodega se los entrega al técnico y los recibe de vuelta (2026-11-18).
exports.salidaRadiosVisita            = require("./src/callable/salidaRadiosVisita");
// Devolver a bodega una orden interna de C COMUNICA (maquillaje): la cierra y sus radios vuelven al estante (2026-11-20).
exports.devolverOrdenABodega          = require("./src/callable/devolverOrdenABodega");
exports.onOrdenEntregada              = require("./src/triggers/ordenes/onOrdenEntregada");
exports.facturacionDiaria             = require("./src/triggers/scheduled/facturacionDiaria");
exports.calcularFacturaContrato       = require("./src/callable/calcularFacturaContrato");
exports.listQBOCustomers              = require("./src/callable/listQBOCustomers");
exports.qboStatus                     = require("./src/callable/qboStatus");
exports.migrarIdentificacionPII       = require("./src/callable/migrarIdentificacionPII");
exports.fusionarPoolFicha             = require("./src/callable/fusionarPoolFicha");
// Semanal: drift pool ↔ contratos/órdenes/POC → admin_reportes/conciliacion_pool
exports.conciliacionPool              = require("./src/triggers/scheduled/conciliacionPool");
// Resumen del pool por modelo (auditoría de consumo 2026-09-10): Existencias
// leía las 7,592 fichas en cada apertura (~197k lecturas/día, el mayor
// consumidor del proyecto). El trigger aplica deltas sin leer el pool; el job
// de las 05:30 recalcula desde cero y corrige la deriva.
exports.onPoolAgregado                = require("./src/triggers/pool/onPoolAgregado");
exports.agregadoPoolDiario            = require("./src/triggers/scheduled/agregadoPoolDiario");
// Gestiones por cliente (Ola 2 — reemplazo/demo): máquina de estados del
// expediente (correos bodega/recepción/admin, OS de programación, cierre 4/4)
exports.onGestionWrite                = require("./src/triggers/gestiones/onGestionWrite");
// Equipos no devueltos: "Cotizar la reposición" arma la cotización de taller
// en el servidor (Solangel, 2026-10-15)
exports.onCobroEquipoWrite            = require("./src/triggers/cobros/onCobroEquipoWrite");
// Venta facturada por recepción → bodega asigna seriales → OS de programación
// y aviso a recepción con los seriales (Brenda, 2026-10-07)
exports.onPedidoVentaWrite            = require("./src/triggers/ventas/onPedidoVentaWrite");
// Avance seamless desde las órdenes: PROG entregada → devolución + linaje;
// devolución sin pendientes → entrada completada
exports.onOrdenWriteGestion           = require("./src/triggers/gestiones/onOrdenWriteGestion");
// Índice del archivo (2026-09-09): denormaliza los seriales del expediente en
// `seriales_norm` para poder buscarlos con array-contains desde /contratos/.
exports.onGestionArchivo              = require("./src/triggers/gestiones/onGestionArchivo");
// Bandeja "Facturación pendiente" (2026-09-04): reenvío del correo + estado derivado.
exports.onFacturacionAvisoWrite       = require("./src/triggers/facturacion/onFacturacionAvisoWrite");
// Cierra el círculo de la cotización de taller (2026-09-14): cuando Recepción
// marca QBO, quien elaboró la cotización recibe el número de factura.
exports.onCotizacionFacturada         = require("./src/triggers/facturacion/onCotizacionFacturada");
// Historial de la ficha del cliente: quién cambió qué (representante, RUC,
// vendedor…) — diff server-side en clientes/{id}/historial, inmutable por rules
exports.onClienteHistorial            = require("./src/triggers/clientes/onClienteHistorial");
// Desactivar un cliente CIERRA sus contratos vigentes (regla 2026-09-14): la
// desactivación es el acto que declara terminada la cuenta.
exports.onClienteDesactivado          = require("./src/triggers/clientes/onClienteDesactivado");
// Sello sync_at en toda escritura: la lista de clientes de los formularios se
// arma por delta desde la caché local (auditoría de lecturas 2026-10-28).
exports.onClienteSello                = require("./src/triggers/clientes/onClienteSello");
// Regularización de cuentas (docs/plans/PLAN_REGULARIZACION_CUENTAS.md): la
// deuda D1–D7 por cuenta vive en clientes/{id}.regularizacion. Barrido diario
// 06:50 + barrido de marcadas cada 10 min; los triggers solo marcan.
const { regularizacionDiaria, regularizacionMarcadas } = require("./src/triggers/scheduled/regularizacionCuentas");
const { onPoolMarcaRegularizacion, onContratoMarcaRegularizacion, onGestionMarcaRegularizacion } = require("./src/triggers/regularizacion/onMarcaRegularizacion");
exports.regularizacionDiaria          = regularizacionDiaria;
exports.regularizacionMarcadas        = regularizacionMarcadas;
exports.onPoolMarcaRegularizacion     = onPoolMarcaRegularizacion;
exports.onContratoMarcaRegularizacion = onContratoMarcaRegularizacion;
exports.onGestionMarcaRegularizacion  = onGestionMarcaRegularizacion;

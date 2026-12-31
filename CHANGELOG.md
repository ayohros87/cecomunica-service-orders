# Changelog

## [Nueva orden: avisa si el sistema ya creó la de programación] — 2026-12-31

> Un aumento, reemplazo o demo crea solo su orden de programación. Recepción
> la volvía a crear a mano: el aviso que había quedaba tapado por la lista de
> contratos.
>
> - **El aviso va arriba del contrato**, con el botón «Abrir orden». Solo sale
>   en PROGRAMACIÓN y si esa orden sigue en curso.
> - **Al guardar se confirma** que la orden es para otro trámite. No sale en
>   una venta directa.
> - El correo «OS de programación lista» dice que no hay que crear otra orden.
> - Pruebas: `nuevaOrdenYaCreada.test.js`.

## [Caja menuda: suplente con fecha de vencimiento] — 2026-12-29

> Para cubrir a contabilidad unos días había que cambiarle el rol a alguien.
>
> - **Suplente de la caja.** Una persona lleva la caja entre dos fechas sin
>   cambiar de rol: ve la bandeja, paga, entrega, cierra rendiciones, cuenta el
>   efectivo y arma la reposición. Recibe los avisos de contabilidad y le sale
>   el contador en el menú. El acceso vence solo.
> - **No puede** aprobar gastos por ser suplente, cambiar el fondo o el tope,
>   ni ver o crear solicitudes de pago.
> - Se da, se cambia o se quita con `functions/scripts/caja-suplente.js`; queda
>   en la auditoría de usuarios.
> - Pruebas: S1 de `cajaMenuda.test.js`, `caja-menuda-rules.js` y el recorrido
>   `emu-test-caja-menuda.mjs`, que ahora corre el servidor de su propia copia.

## [Recordatorio de aprobaciones: a quien da la aprobación final, todos los días] — 2026-12-29

> El correo de las 8:00 solo sale si algo espera desde el día anterior. Sin
> correo no se sabía si no había nada o si se había dañado.
>
> - **Quien da la aprobación final de los pagos lo recibe de lunes a viernes,
>   siempre.** Si no hay nada, dice «no tienes nada por aprobar». Trae también
>   lo que llegó esa misma mañana.
> - Para los demás no cambia nada.
> - Pruebas: R21 y R22 de `recordatorioAprobaciones.test.js`.

## [Asignar: el reemplazo que salió con otro modelo también se cierra] — 2026-12-28

> En Almacén · Asignar, «¿El radio ya salió por otra orden?» solo ofrecía
> órdenes con un radio del mismo modelo. Si la venta llevó otro, la orden no
> aparecía y el reemplazo quedaba en bodega con recordatorios todos los días.
>
> - **Se ofrece la orden que nombra al radio sustituido**, en sus notas o en la
>   línea del equipo, aunque el modelo sea otro. Va de primera y propone el
>   radio que la orden dice que lo sustituye.
> - **La tarifa la sigue decidiendo administración.** El cierre no se frena,
>   porque el radio ya salió, pero la gestión guarda el modelo real, llega el
>   correo «Decide la tarifa» y queda el botón en el expediente. Si ese modelo
>   ya se aprobó con el reemplazo, no se pregunta otra vez.
> - Pruebas: `cierrePorOrden.test.js` y `emu-test-cierre-por-orden.mjs`.

## [Pagos: lo aprobado sale de la lista de quien revisa · Consolas: el correo no promete un botón que no está] — 2026-12-28

> - **Solicitudes de pago.** Lo que prepara quien revisa se quedaba en su «Me
>   tocan» hasta el pago. Ahora, una vez aprobado, lo sigue contabilidad: sale
>   de esa lista y del contador del menú, y el correo «Aprobada» va a
>   contabilidad. Quien revisa lo encuentra en «Por Vo.Bo.» y «Por pagar», con
>   las mismas acciones. Lo que prepara cualquier otra persona no cambia.
> - **Cambio en consola.** Guardar usuario y clave es opcional en un cambio,
>   pero el correo mandaba siempre al botón «Ver usuario y clave». Sin
>   credencial guardada, el correo y la solicitud dicen que se entra con los de
>   siempre y a quién pedirlos.
> - Pruebas: S2, P14 y `emu-test-solicitudes-pago.mjs`.

## [Compras: el formulario de Hytera lo llena el sistema] — 2026-12-23

> Hytera solo acepta su propio formulario, y hasta hoy se llenaba en Excel y se
> adjuntaba. A mano quedaban datos de una orden en otra: el total en letras de
> otra compra, la razón social cortada, los ítems mal numerados.
>
> - **Sale lleno, listo para firmar.** La orden se prepara y se aprueba como
>   todas; al imprimirla sale el «PURCHASE ORDER» de Hytera, con su logo. El
>   número de cada ítem, los importes, el total y el total en letras se
>   calculan. Sin aprobar sale cruzada como borrador.
> - **Los datos fijos van en el proveedor** (Más · Proveedores · «En qué papel
>   sale la orden»): banco, lugar de firma, quién firma, nuestro contacto,
>   cómo viaja y la observación. Uno por cada empresa de Hytera. El servidor
>   los copia del proveedor al guardar: no se escriben en cada orden, y si
>   falta alguno la orden no se guarda y dice cuál.
> - **Número con su prefijo:** `AMPACE` + fecha + consecutivo del día, el mismo
>   en la lista, el pago y la bodega.
> - **Bodega** sigue sin ver precios ni datos del banco.
> - **Forma de pago** admite 160 caracteres (antes 80).
> - Los proveedores con otro formulario propio siguen igual: se adjunta lleno.
> - Pruebas: C14, las reglas de `proveedores` y `emu-test-compras-hytera.mjs`.

## [Un push que mueve `main` ya no pasa en rojo] — 2026-12-23

> `CLAUDE.md` dice que no se empuja con `npm run verificar` en rojo, pero una
> regla escrita no detiene un push: durante la semana en rojo, varios se
> hicieron sabiéndolo. Ahora lo detiene git.
>
> - **Hook `pre-push`.** Cada push que mueve `main` corre `npm run verificar`
>   en la carpeta desde la que se empuja y se rechaza si algo queda en rojo.
>   Tarda unos 40 segundos. Las demás ramas, los tags y los borrados pasan sin
>   revisar.
> - **Verifica lo que de verdad se empuja.** Como revisa los archivos de la
>   carpeta, rechaza el push si la carpeta no está en el commit que se empuja,
>   si hay cambios sin commit en archivos con seguimiento o si faltan las
>   dependencias, y dice qué hacer. Avisa, sin rechazar, si hay archivos sin
>   seguimiento en `public/` o `functions/`.
> - **Dónde vive.** Git ejecuta `.git/hooks/pre-push` del clon, que vale para
>   todos sus worktrees. La copia con seguimiento está en
>   `tools/git-hooks/pre-push`; los hooks no viajan con el repo, así que en un
>   clon nuevo se instala con el `cp` que dice `CLAUDE.md`.
> - **Lo que no cubre:** el deploy (`firebase deploy` no pasa por el hook) y lo
>   que solo corre en el CI (lucide en defer y las pruebas de reglas con el
>   emulador). Después del push se sigue mirando el CI.

## [CI de vuelta en verde y guardas que ya no dicen «OK» a secas] — 2026-12-23

> `main` llevaba en rojo desde el 16 de diciembre, siempre en el mismo paso:
> «Estilos en línea y hex a mano no suben». Como el CI se detiene ahí, tampoco
> corría el lint ni las pruebas unitarias (corridas a mano: en verde).
>
> - **Por qué pasó.** `check-estilos`, `check-tokens` y `check-modular` solo
>   fallaban con `--estricto`; corridos a secas informaban y salían 0. Varias
>   sesiones los corrieron así, vieron «OK» y empujaron. Con el CI ya en rojo,
>   las siguientes lo dieron por heredado.
> - **Guardas estrictos sin pedirlo.** Los tres salen 1 cuando fallan.
>   `--informe` es el modo que solo informa; `--estricto` se sigue aceptando.
> - **`npm run verificar`.** Un solo comando con los pasos del CI que no
>   necesitan emulador (build, sintaxis, los cuatro guardas, carga de
>   `functions/index.js`, lint y pruebas unitarias). Corre todos aunque uno
>   falle y sale 1 si alguno quedó en rojo. `-- --rapido` deja fuera el build y
>   las pruebas.
> - **`CLAUDE.md` en la raíz**, con ese comando y las reglas para empujar: no
>   se empuja en rojo, «ya estaba en rojo» no es permiso, y después del push se
>   mira el CI.
> - **Clasificador de ingresos (`admin/kpi-ingresos`).** Sus colores escritos a
>   mano pasan a los tokens de la hoja base, casi todos con el mismo valor. Los
>   de la cabecera azul y el morado de «Taller», que la hoja base no tiene,
>   quedan como tokens de la pantalla. Cambian a la vista, apenas: el texto
>   ámbar de los avisos es un tono más oscuro (mejor contraste) y los bordes y
>   fondos de los dos recuadros de aviso toman los tonos de estado del sistema.
> - **La base del guarda baja** a 4,300 estilos en línea y 2,179 hex.
> - **El paso del emulador en el CI usa Java 25.** Detrás del rojo de estilos
>   había otro: la última versión de firebase-tools ya no acepta Java 21 y las
>   pruebas de reglas ni arrancaban. Corridas a mano pasan.

## [Recordatorio de las 8:00: también contratos, gestiones y cotizaciones] — 2026-12-23

> El correo de lunes a viernes con lo que espera tu decisión ya no se queda en
> pagos, compras y caja menuda.
>
> - **Contratos y gestiones por aprobar:** a administración y gerencia.
> - **Cotizaciones fuera de política:** las comerciales a administración; las de
>   servicio a la jefatura de taller (sin jefatura, a administración).
> - Sigue siendo un solo correo por persona y solo con lo que llegó ayer o
>   antes. Lo que volvió a la cola cuenta desde que volvió.

## [Claves PoC: listas para empezar con clientes nuevos] — 2026-12-22

> Una sola clave por cliente, empezando por los clientes nuevos.
>
> - **La clave, donde se trabaja.** Botón «Clave PoC» en la solicitud de
>   Plataforma PoC y en la hoja «Programación» de la orden. Solo lo ve quien
>   está en «Ver claves PoC» (Configuración); la consulta del técnico anota la
>   orden.
> - **Quien atiende la plataforma genera la primera clave de un cliente
>   nuevo** (sin radios en servicio), si además está en esa lista. Rotar y
>   volver atrás sigue siendo de administración.
> - **Cliente con radios en servicio:** la pantalla dice que todos, también los
>   nuevos, usan la clave de siempre. Administración puede generarle una
>   propia, con aviso de cuántos radios hay que cambiar.
> - **Arreglo:** la ficha lateral de la orden ofrecía «Clave PoC del cliente» a
>   quien no podía verla (el servidor la negaba).

## [Control de calidad: punto «SIM card»] — 2026-12-22

> Pedido de la jefatura de taller: verificar la SIM antes de entregar.
>
> - **Punto nuevo en los dos checklists** (programación y reparación): «SIM
>   card funciona correctamente». Como los demás, se marca OK, Falla o N/A; un
>   radio sin SIM lo marca N/A. «Todo OK» lo incluye.
> - **Motivos de falla:** «Desconectada» y «Sin datos» (más «Otro»). La falla
>   queda como «SIM card: desconectada» / «SIM card: sin datos» en el serial, en
>   el historial del equipo y en la alerta de falla repetida.
> - **Reglas:** el mínimo de puntos para aprobar sube a 6 en programación y 5
>   en reparación. Una pantalla de QC abierta desde antes del cambio tiene que
>   recargarse para poder aprobar.

## [Base PoC: un buscador para todo, cerradas solas, selección con Mayús] — 2026-12-21

> Sale de releer el uso de la pantalla antes (10–15 dic) y después (16–19 dic)
> del cambio del 15 de diciembre. Dos cosas de aquel cambio salieron mal y se
> deshacen: **recordar el campo del buscador** (subieron las búsquedas sin
> resultado por quedar en el campo equivocado) y **plegar los filtros** tras
> «Más filtros» en pantallas angostas (nadie de recepción lo abrió y «Baja
> reciente» dejó de usarse).
>
> - **Buscador «Todo».** El buscador ya no pide elegir el campo: escribe un
>   cliente, un serial, un Unit ID, un nombre de radio, un SIM o un teléfono y
>   busca en todos a la vez. El selector sigue ahí para afinar (Serial, Unit
>   ID, Cliente…), y «Limpiar» lo devuelve a «Todo».
> - **Cerradas solas.** Si la búsqueda no encuentra radios vivos pero sí fichas
>   cerradas, las enseña de una vez con un aviso («Sin equipos activos. Se
>   muestran N fichas cerradas…»), sin el paso de pulsar «Ver el histórico» y
>   sin dejar prendido «Incluir cerradas».
> - **«Baja reciente» siempre a la vista**, a un clic, en cualquier ancho.
> - **Menú «Más filtros».** «Incluir cerradas», «Solo incompletos», «Sin
>   contrato» y las cuatro herramientas de duplicados (antes el botón
>   «Duplicados») pasan a un solo menú al final de la barra. El filtro que esté
>   prendido aparece como etiqueta en la barra para verlo y apagarlo. La barra
>   cabe en una fila a 1366 px.
> - **Mayús + clic** marca el tramo de radios entre la última casilla y la que
>   se pulsa.
> - **Medición nueva** (`uso_diario`): con qué se arma la selección al usar una
>   acción (`poc.sel.<fila|grupo|contrato|todo|activos|rango-fila|mixta>.<1|2-5|6-20|21mas>`),
>   `poc.seleccion-rango`, `poc.historico-auto`, los filtros del menú
>   (`filtro-menu-*`) y, en todas las pantallas, el ancho útil y la escala con
>   que trabaja cada quien (`pantalla.<ancho>.z<escala>`), con su tabla en
>   `admin/uso.html`. El ancho empieza a acumularse desde hoy.
## [Acceso al informe a la junta desde el inicio] — 2026-12-21

> - El inicio tiene una tarjeta «Informe a la junta», en el grupo Gerencia, que
>   lleva al archivo de KPIs (`admin/kpi-reportes.html`). Desde ahí se llega a
>   la clasificación de ingresos, a las activaciones del mes y al informe.
> - Solo la ve administración: módulo `kpi` en `js/core/modulos.js`. Por eso
>   también sale en el menú lateral y en el buscador de los administradores.

## [Mora reconectada en el mes no cuenta como baja] — 2026-12-21

> Criterio de gerencia: una baja por mora que se reconecta dentro del mismo mes
> no cuenta como baja.
>
> - En el informe de activaciones (`public/js/domain/informeActivaciones.js`),
>   esas filas de mora salen en gris y no suman.
> - Si solo una parte del grupo se reconecta, cuentan los radios que siguen
>   desconectados al cierre.
> - La sección muestra cuántos se reconectaron en el mes.
> - «Operación del mes» del informe a la junta usa el mismo criterio.

## [Plataforma PoC: observaciones de Recepción] — 2026-12-21

> - **Fichas cerradas.** De un radio devuelto (ficha cerrada en la Base PoC) se
>   pide la desconexión sin reabrir la ficha. Solo eso: crear, cambiar o
>   reconectar siguen pidiendo una ficha viva. No se deja pedir si su Unit ID
>   ya lo usa otro radio activo (el reemplazo), para no dejarlo sin servicio.
> - **Notas con formato.** La nota guarda sus renglones y trae negrita,
>   viñetas y numeración (botones y Ctrl+B). Llega así al correo, a la bandeja
>   y al historial. En el correo, lo que se pidió y lo que respondió
>   plataforma van cada uno en su recuadro. Tope: 1500 caracteres.
> - **Otra gestión sobre un radio pendiente.** Se puede pedir un cambio sobre un
>   radio que ya tiene otra solicitud sin atender. La nota le dice a
>   plataforma cuál sigue pendiente. Lo mismo dos veces (crear sobre crear,
>   consola sobre consola) sigue sin dejarse.
> - **El SIM que llega después.** Si el SIM se asigna después de pedir, la hoja
>   de programación de la orden y las etiquetas lo toman de la Base PoC,
>   marcado «al día».
> - **La orden con varias solicitudes.** La orden enseña todas las solicitudes
>   abiertas de sus radios, no solo la última.
> - **Copia de los avisos.** `empresa/config.plataforma_avisos_copia` (en
>   Configuración → Operación). Quien esté en esa lista recibe copia de todo:
>   lo que se pide y lo que responde plataforma.
> - **Agregar grupos a una consola que ya existe.** A una consola se le
>   agregan grupos, no IDs: meter un ID en un grupo sigue siendo un cambio de
>   radio que atiende plataforma. Hay una quinta opción en «Pedir a
>   plataforma», «Agregar grupos a una consola». Si se marca la consola junto
>   con los radios, la consola sale elegida y los grupos de esos radios que la
>   consola no tiene salen marcados. Con la consola sola, «Agregarle grupos o
>   cambiar algo» trae las mismas casillas. Le llega a quien crea las
>   consolas, no a plataforma. Al marcarla procesada, los grupos quedan en la
>   ficha de la consola en la Base PoC.
>
> Pruebas: unitarias, suite del emulador (35 bloques) y recorrido en el
> navegador contra el emulador.

## [Informe mensual a la junta, formato nuevo] — 2026-12-17

> El reporte a la junta (`admin/kpi-reporte-print.html`) se rehízo como un
> informe mensual. Reemplaza al anterior, que estaba centrado en el acumulado.
>
> - **Ingresos.** Es la tabla principal. Cada concepto se compara contra el mes
>   anterior, contra el mismo mes del año pasado y en el acumulado enero–mes
>   contra el del año pasado. Los conceptos son recurrente, contratos y
>   prorrateos, mano de obra y piezas, ventas, ingreso bruto, ajustes y total.
> - **Suscriptores.** Con el mismo formato: inicio, activaciones brutas, bajas,
>   netas, cierre, churn y ARPU. Le siguen los suscriptores por línea (POC,
>   Trunking, Kenwood).
> - **Operación del mes.** Se calcula en vivo con el informe de activaciones y
>   el clasificador de ingresos:
>   - radios pedidos que no quedaron listos;
>   - radios cortados por mora que siguen desconectados;
>   - gobierno sin facturar;
>   - equipos listos en oficina sin entrega registrada.
> - **Gráficas.** Ingresos y churn de los últimos 13 meses.
> - **Comentarios.** El informe muestra solo lo que gerencia escribe en el
>   archivo de KPIs, tal cual. Si no hay texto, no sale nada; la app no redacta
>   comentarios. También salen las notas de crédito que se explicaron en el
>   clasificador.
> - **Churn.** Ahora es bajas del mes ÷ suscriptores al cierre del mes anterior.
>   El acumulado es el promedio mensual.
> - **Importación del Financial Report.** Lee también contratos y prorrateos,
>   mano de obra y piezas, y los suscriptores por línea del detalle. El editor
>   del mes tiene esos campos y el clasificador escribe contratos y taller al
>   cerrar.
> - **Reglas** en `public/js/domain/informeMensual.js`. La lectura del informe
>   de activaciones se movió a `public/js/services/activacionesLectura.js`
>   para usarla en las dos páginas.
> - **Pruebas:** `functions/test/informeMensual.test.js` y
>   `tools/emulador-almacen/emu-test-kpi-reporte.mjs`.

## [Informe de activaciones del mes desde la app] — 2026-12-17

> El informe de activaciones que Recepción armaba a mano en Excel sale ahora de la
> app. Está en Admin · Activaciones del mes (`admin/kpi-activaciones.html`) y es
> solo para administración y solo de lectura. Tiene las mismas secciones:
> activaciones (contratos nuevos y aumentos GA), temporales, cancelaciones (GB),
> desconexiones por mora y otras bajas de la Base PoC, demos (GD), reemplazos (GR)
> y renovaciones. Se agregan las devoluciones recibidas.
>
> - **Reglas** (`public/js/domain/informeActivaciones.js`):
>   - Un renglón cuenta el mes en que el equipo quedó listo, es decir, cuando se
>     completó su orden de programación, igual que en el informe manual.
>   - Lo pedido en el mes que todavía no está listo se muestra pero no suma.
>   - Las líneas que un aumento agrega al contrato se cuentan una sola vez.
>   - Las entregas hechas por una gestión no cuentan como activación.
>   - En la Base PoC cada radio cuenta una vez en el mes, con su reconexión antes
>     o después del cierre. «Cambio de equipo» no es baja.
> - **Avisos.** El informe marca los equipos listos en oficina cuya entrega no
>   está registrada.
> - **Excel** con el mismo orden de columnas que el informe de Recepción.
> - **Límite.** Las bajas de Kenwood y DMR no se registran en la app y hay que
>   agregarlas a mano.
> - **Enlaces.** Se llega desde el panel de administración y desde el reporte a
>   la junta.
>
> Además, los datos de prueba del clasificador de ingresos pasan a ser montos
> ficticios.

## [Clasificación de ingresos del mes: de QuickBooks al reporte a la junta] — 2026-12-17

> Los ingresos del Financial Report ya no se clasifican a mano en Excel.
> Admin · Clasificación de ingresos (`admin/kpi-ingresos.html`) es un asistente
> de cinco pasos:
>
> 1. **Traer.** Lee de QuickBooks las facturas y notas de crédito del mes, con
>    su detalle por renglón (callable `ingresosQbo`, `lib/ingresosQbo.js`). El
>    Excel «Ventas por Cliente Detalle» queda solo como respaldo.
> 2. **Clasificar.** Aplica las reglas de administración
>    (`public/js/domain/ingresosClasificador.js`): Recurrente, Contratos (SERV,
>    prorrateos, temporales), Taller y Ventas por la categoría del producto en
>    QuickBooks, y PARTES VARIAS (batería, clip y antena a Ventas; descartado o
>    hurtado a Ventas; lo demás a Taller). También separa Otros Meses, Otros
>    Ingresos, NC, anuladas y XXX. Lo que no se puede decidir queda en
>    «Por revisar».
> 3. **Revisar.** Se cambia la pestaña de un renglón o de la factura completa.
>    Cada cambio queda en la bitácora con su motivo y se puede deshacer.
> 4. **Ajustes.** Gobierno no facturado por cliente y segmento, notas para la
>    junta en las NC desde B/. 5,000, y el segmento de cada modelo.
> 5. **Informe.** Línea por línea contra el mes anterior, el puente desde
>    QuickBooks y el cuadre con contabilidad. Al cerrar se escribe
>    `kpi_reports/{mes}`; suscriptores, comentarios y estado no se tocan.
>
> **El recurrente se parte en POC y Sistema y otros** (ya no hay LTE). El
> segmento sale del modelo:
>
> - POC: PNC, MNC, P50, SC580/780, Inrico y SIM.
> - Sistema y otros: Kenwood, DMR y lo demás.
>
> El reporte a la junta y el formulario de edición muestran POC y Sistema y
> otros en los meses que los tienen. Los meses anteriores siguen con Kenwood y
> Hytera. Al reimportar el Excel histórico no se pisan los ingresos de un mes
> cerrado en el clasificador.
>
> Con noviembre 2026, la lectura de QuickBooks y el cierre coinciden con la
> clasificación hecha a mano.
>
> Pruebas: `functions/test/ingresos*.test.js` y
> `tools/emulador-almacen/emu-test-kpi-ingresos.mjs` (con `LINEAS=` usa
> renglones reales).

## [Caja menuda abierta a todo el personal · «Solicitar viático o reembolso»] — 2026-12-16

> Pedido de Zuleika (correo «VIATICOS»): que todos registren sus viáticos y
> reembolsos en el sistema, que los apruebe su jefe inmediato y que, aprobados,
> lleguen solos a quien maneja la caja y se le avise al solicitante. Ese
> recorrido ya existía; faltaba abrir el módulo, que estaba en piloto.
>
> - **Abierto a todos los roles que piden**: gerencia, inventario, técnicos,
>   jefa de taller, recepción, ventas y técnicos operativos. «Solo lectura» no.
> - **Jefes ya asignados** en Usuarios: todos reportan a Zuleika, Reynaldo a
>   Víctor y Zuleika a Alberto.
> - **El personal lo ve como «Solicitar viático o reembolso»** en el menú
>   lateral y en el inicio. La página se llama «Viáticos y reembolsos», con
>   «Mis solicitudes» y el botón «Solicitar». Administración, gerencia y
>   contabilidad lo siguen viendo como «Caja menuda»
>   (`MODULOS.vista` / `vistaDe` y `personal` en el catálogo).
> - El formulario se titula «Nueva solicitud».
>
> Prueba: `functions/test/cajaAbiertaPersonal.test.js`.

## [Reposición por daño · se usa la cotización que ya hizo el taller y el precio negociado llega al aprobador] — 2026-12-16

> Pedido de Solangel (caso KADIMA, orden 2026121001). Ella cotizó la
> reposición antes de pedir el reemplazo (COT-2026-0316, $150 con 10 %, el
> cliente la aceptó y se facturó). Al aprobarse el reemplazo con cargo, el
> sistema no la vio y armó otra (COT-2026-0321, $180, en borrador). La gestión
> se quedó esperando una respuesta que el cliente ya había dado y Bodega nunca
> recibió el aviso. Se aprobó con $180 porque el aprobador solo veía el catálogo.
>
> - **La cotización previa se adopta.** Al aprobar con cargo, el servidor busca
>   en la orden una cotización viva del mismo cliente que cobre ese serial
>   (borrador, enviada, aprobada o aceptada; nunca rechazada, vencida ni
>   descartada). Si la hay, la reposición se cobra en ella y no nace otra
>   cotización. Si ya estaba aceptada, la gestión pasa directo a Bodega, sin
>   abrir otra fila de facturación. Si el monto aprobado no coincide, vale la
>   cotización y la diferencia queda escrita. La jefa de taller recibe «Se usó
>   tu cotización».
> - **Precio negociado en la propuesta.** En «Daño causado por el cliente», el
>   técnico puede señalar la cotización que ya envió y escribir el precio que
>   habló con el cliente, con una nota. Es una propuesta: `cobro.monto` sigue
>   siendo solo de administración. El correo de aprobación y el expediente
>   muestran catálogo y negociado, y «Aprobar con cargo» viene lleno con el
>   negociado.
> - Anular una gestión adoptada suelta la cotización del taller y no la
>   descarta. La cotización adoptada conserva el candado de materiales de la
>   orden, como cualquier cotización de taller.

## [Base PoC · casilla por grupo, última carga del contrato, Nombre ceñido y filtros en una fila] — 2026-12-15

> Pedido de la dirección, con el uso real de la pantalla en la mano
> (`uso_diario`, sondas automáticas del 10 al 15 de diciembre).
>
> - **Casilla por grupo.** Cada cabecera de cliente/contrato trae una casilla
>   que marca o desmarca los radios de ese tramo; queda a medias si solo hay
>   parte. Marcar radio por radio era el clic más repetido de la pantalla
>   (107 en cuatro días).
> - **«Contratos recientes» abre la última carga**, no todo el contrato. Un
>   contrato junta los radios con que nació y los de cada aumento; al abrirlo
>   salían todos y lo que se busca son los últimos que pidió el cliente.
>   Última carga = las fichas creadas el mismo día que la más nueva del
>   contrato (más las de su misma gestión). Si el contrato tiene más, un
>   aviso sobre la tabla lo dice («6 radios del 16 nov. El contrato tiene
>   21») y deja ver el contrato entero y volver. El menú muestra ese conteo y
>   la fecha.
> - **Nombre ceñido, Grupos con el ancho libre.** El Nombre se quedaba con
>   todo lo que sobraba (592 px a 1920) para un dato de 7 letras de mediana;
>   los Grupos iban en 150 px y cortados a 20 letras. Ahora el Nombre mide
>   96–152 px y Grupos muestra lo que quepa, partiendo la línea entre grupos
>   y no en el guion. La lupa y la edición en masa siguen con la lista entera.
> - **Filtros en una fila.** Buscador, estado y «Contratos recientes» quedan
>   siempre a la vista. «Baja reciente» (5 usos), «Incluir cerradas» (4),
>   «Solo incompletos» (2), «Sin contrato» (2) y «Duplicados» (0) se pliegan
>   tras «Más filtros» en pantallas de menos de 1700 px; a 1366 el buscador
>   pasa de 300 a 465 px. Un filtro prendido sigue a la vista aunque la barra
>   esté plegada, y abierta o plegada se recuerda. A 1920 se ven todos, como
>   antes.
> - **El campo del buscador se queda.** «Limpiar» lo devolvía a «Cliente» y
>   quien busca por serial lo cambiaba en cada búsqueda (67 cambios del
>   selector por 60 búsquedas). Ahora se conserva y se recuerda en el
>   navegador.
> - **Sondas nuevas:** `grupo-marcar`, `pocMasFiltrosBtn`,
>   `contrato-ver-todo`, `contrato-solo-ultima` y
>   `poc.contrato.{ultima-carga|todo|completo}`. Los filtros ya se contaban
>   desde el 10 de diciembre (`chk:soloRecientes` y demás).
>
> Prueba nueva en emulador: `emu-test-poc-ultima-carga.mjs`.
## [Control de calidad · plazos de reingreso más amplios] — 2026-12-15

> Pedido de Alberto sobre la alerta de reingreso del QC: los plazos de la
> propuesta (7 y 30 días) se quedaban cortos, y un radio que vuelve debe
> avisar aunque no sea por la misma falla.
>
> - **Rojo:** volvió dentro de 15 días, o con la misma falla que la vez
>   anterior (a cualquier plazo). **Amarillo:** dentro de 60 días.
> - **Nuevo nivel informativo (azul), «Ya pasó por el taller»:** volvió
>   después de 60 días. Dice qué orden fue y qué se encontró, sin pedir
>   revisión a fondo.
> - Una falla distinta a la anterior no apaga la alerta. Sigue sin contar
>   lo que volvió por ENTRADA o DEVOLUCIÓN.
> - El aviso de arriba del modal cuenta los tres niveles.
> - Medido desde agosto (1.532 radios en órdenes de taller): 31 en rojo,
>   25 en amarillo y 10 informativos (con historia solo desde julio).

## [Control de calidad · falla por punto, reingresos e historial por serial] — 2026-12-15

> Propuesta de Solangel (15-dic-2026, «Propuesta de mejora del control de
> calidad»): el QC decidía si un radio salía, pero no registraba qué falló
> ni si el radio ya había pasado por el taller. Lo que quiere ver: si un
> equipo entregado hace 15 días vuelve, que es una pista para inspeccionarlo
> a fondo.
>
> - **Falla por punto.** Cada punto del checklist pasa a OK / Falla / N/A. Al
>   marcar Falla se elige el motivo de una lista por punto (p. ej. «GPS: no
>   fija posición») u «Otro» con texto. Denegar y descartar exigen al menos
>   una Falla; la nota queda opcional. Aprobar un radio con una Falla pide la
>   condición con que sale, precargada con la falla (queda pegada al serial).
>   Se guarda en `qc.por_equipo[].fallas` y, compacto, en
>   `qc_historial[].fallas_equipos`. El resumen `qc.checklist` dice `falla`
>   en ese punto (la regla de Firestore cuenta claves, no valores).
> - **Alerta de reingreso** en la tarjeta de cada radio
>   (`domain/historialTaller.js`): roja si volvió en menos de 7 días o con la
>   misma falla que la vez anterior; amarilla entre 7 y 30 días. No cuenta un
>   radio que volvió por una ENTRADA o DEVOLUCIÓN (alquiler devuelto). Medido
>   en las órdenes ago–dic: 44 reingresos en ≤30 días, 16 en rojo.
> - **Paso por taller** en la Ficha del equipo: todas las órdenes del serial
>   con lo reportado, lo que hizo el técnico, el resultado de QC y la falla.
>   Sale también para radios del cliente que no están en el pool. Se abre
>   desde «Ver historial» en la alerta y desde Órdenes · Más · Historial de
>   equipo.
> - **Autoverificado.** Si quien firma el QC es el técnico asignado o quien
>   completó la orden, la firma queda marcada (`qc.autoverificado`) y el modal
>   lo avisa antes. Si completó una orden de otro técnico, el aviso recuerda
>   que la completa el técnico. No se bloquea.
> - **Datos técnicos opcionales** por radio (firmware, perfil, SIM, batería,
>   llamada de prueba, accesorios) en `por_equipo[].datos_tecnicos`.
> - Pruebas: `functions/test/qcFallas.test.js` y
>   `tools/emulador-almacen/emu-test-qc-fallas-historial.mjs` (26 pasos en el
>   app real contra el emulador).

## [Legibilidad · la letra de toda la app sube un paso] — 2026-12-15

> Revisión de legibilidad con criterio de ingeniería industrial. Medido en
> 41 pantallas a 1366×768: el 60 % de lo que se lee (ponderado por uso real)
> iba a 13 px o menos y casi nada llegaba a 16. A 60 cm de la pantalla
> ISO 9241-303 pide unos 16 minutos de arco, que son ~16 px; 11 px solo los
> cumple a 41 cm. El 97 % del uso es de escritorio.
>
> - **La escala sube un paso en los tokens** (`ceco-ui.css` y
>   `ceco-command.css`): micro 11→12, caption/label/eyebrow 12→13, dense
>   13→14, body-s y mono 14→15, body 15→16, lead 16→17, body-l 17→18.
>   Título (20) y página (24) no cambian.
> - **1.225 tamaños escritos a mano** (`style="font-size:11px"` y parecidos)
>   pasan al token de su mismo paso en 143 archivos, para que sigan a la
>   escala. No se tocan los documentos que se imprimen o se envían (orden,
>   cotización, nota de entrega, etiquetas, contrato, correos), las páginas
>   públicas de firma ni las que no cargan la hoja base.
> - **Columnas:** Órdenes, Base PoC y Cotizaciones ajustan sus anchos fijos a
>   la letra nueva. En Órdenes el número dejaba de caber por 6 px y la celda
>   lo cambiaba entero por «…». En Cotizaciones el cliente parte en dos
>   líneas antes que cortarse (celdas cortadas a 1366 px: 146 → 35).
> - **Contraste:** «(opcional)» en los formularios y la segunda línea de
>   Inventario · Modelos pasan de 2,5:1 a gris `--fg-3`.
> - **Blancos de clic:** casillas de Base PoC (13 px) y de Almacén ·
>   Avanzado (15 px) a 18 px; el número de orden mide 24 px de alto.
> - **Arreglo encontrado al medir:** en Cotizaciones el botón «Respuesta del
>   cliente» de las cotizaciones de taller no se veía — pedía el icono
>   `circle-check`, que el juego de iconos de la app no trae; ahora
>   `check-circle` (lista, detalle y editor).
>
> Resultado a 1366×768, texto por debajo de 14 px: Órdenes 81 % → 32 %,
> Base PoC 94 % → 38 %, Cotizaciones 86 % → 33 %, Centro (ficha) 31 % → 6 %,
> Inicio 66 % → 23 %. Las filas crecen 1–2 px. Sin desbordes nuevos a 1366,
> 1280 ni 390 px.
>
> Queda igual, y anotado: la lista de Contratos ya se salía de la pantalla
> hacia la derecha (590 px a 1366; ahora 651) y los impresos siguen a
> ~7,5 pt.

## [Almacén · Existencias con tira de cifras, modelo primero y diferencias en palabras] — 2026-12-14

> Séptima y última pantalla de la revisión «las más usadas».
>
> - **Una tira de cifras** en vez de cinco tarjetas de alto desigual; la
>   explicación larga de «Por inspeccionar» y «Diferencias recientes» pasa
>   al `title` y queda una línea («72 más en entrada abierta»).
> - **El modelo va primero y la marca en gris al lado** («AP516U Hytera»);
>   «HYTERA» y «Hytera» se muestran igual. El buscador y el Excel siguen
>   usando la marca como está guardada.
> - **Las casillas vacías son un punto tenue**, no una raya por celda.
> - **Diferencia en palabras:** «cuadra» y «sin conteo» en gris; la píldora
>   queda para la diferencia que hay que mirar (ámbar si sobra, roja si
>   falta) y gris para la que es contra un conteo viejo, que lo dice junto a
>   la fecha.
> - **Fechas como «8 sep 2025»** (antes 09/08/2025, que se lee como 9 de
>   agosto).
> - El filtro de estado usa el `select` del kit; «Copiar reporte» y «Excel»
>   pasan a botones discretos. Caben 15 modelos en pantalla (eran 11).
> - **Hoy:** la nota de la cola de transiciones ya no nombra el archivo
>   donde se enciende.

## [Almacén · bodega cierra un reemplazo con la orden por la que ya salió] — 2026-12-14

> Correo de Solangel: 9 pendientes en Almacén · Asignar que José "ya
> gestionó". Eran reemplazos (GR…) aprobados cuyo radio salió por la **venta
> facturada**: la venta crea su propia orden de PROGRAMACIÓN, el radio llega
> al cliente y la gestión se quedaba esperando a bodega para siempre, con
> recordatorio diario.
>
> - **Panel «¿El radio ya salió por otra orden?»** en el reemplazo por
>   asignar: lista las órdenes de PROGRAMACIÓN del mismo cliente desde la
>   fecha de la gestión, con un radio del modelo que se sustituye que no haya
>   cerrado ya otro reemplazo. Bodega elige qué radio de la orden sustituye a
>   cada saliente y pulsa **Cerrar con esta orden**. Nada sale del estante y
>   no se crea otra orden.
> - El navegador solo deja el pedido (`cierre_por_orden_pendiente`, regla
>   `esCierrePorOrdenGestion`: administración/inventario, solo ese campo,
>   reemplazo en bodega). `onGestionWrite` (sección C4,
>   `lib/cierrePorOrden.js`) valida — mismo cliente, PROGRAMACIÓN, radio en la
>   orden, sin repetir — y en una transacción amarra los seriales, pone la
>   orden como su programación y la marca con `reemplazos_absorbidos` (el
>   enganche de la orden de origen). Si no cuadra, deja el motivo en
>   `cierre_por_orden_rechazo` y bodega lo ve en el panel.
> - `onOrdenWriteGestion`: si la orden **ya estaba entregada**, la entrega se
>   registra al ganar la marca; si no, al entregarse. La gestión cierra sola.
>   Anularla después no elimina esa orden.
> - `cierrePorOrden.test.js` (6) y `emu-test-cierre-por-orden` (16, con
>   functions; siembra importada para no encolar triggers de clientes).
## [Centro del cliente · cifras en la cabecera, aviso en palabras y barra de cuatro tramos] — 2026-12-14

> Sexta de siete pantallas de la revisión «las más usadas».
>
> - **Cinco cifras en la cabecera** (contratos vigentes, radios con el
>   cliente, próximo vencimiento, mensual, órdenes abiertas), cada una con su
>   contexto al lado: «36 en contrato», «en 4 meses», «13 radios en taller».
>   Eran cuatro cajas en la columna derecha, debajo de «Qué está esperando»,
>   más una fila de enlaces sueltos. Bodega sigue sin ver el Mensual.
> - **El aviso dice qué falta, no cuántos puntos:** «116 radios en campo sin
>   contrato · 2 contratos sin seriales declarados» en vez de «cuenta sin
>   regularizar (118 puntos)». Va en una banda bajo las cifras.
> - **Identidad con iconos** (RUC, teléfono, correo, vendedor) en vez de una
>   frase corrida.
> - **El verbo sugerido es el único botón lleno.** El orden de los seis no
>   cambia.
> - **«Dónde están los N radios»:** la barra pasa de un color por contrato a
>   cuatro tramos con leyenda (en contrato · con el cliente sin contrato · en
>   taller · por clasificar en bodega).
> - **La tabla dice cuándo vence** («3 abr 2027 · en 4 meses») en vez de
>   repetir «Vigente» en cada fila; la píldora queda para vencido y por
>   vencer. Sin la columna Estado, los modelos caben en una línea.
> - **«Qué está esperando»:** título corto y detalle debajo, sin «radio(s)»,
>   y los botones de cada fila se ven como botones.
> - `emu-test-ficha-v3` espera ahora cinco cifras. Los verbos llevan
>   `scroll-margin` para no quedar bajo la barra superior fija.

## [Cotizaciones · detalle con un solo botón lleno y los renglones primero] — 2026-12-14

> Quinta de siete pantallas de la revisión «las más usadas».
>
> - **Un solo botón lleno:** el paso que toca («Respuesta del cliente»,
>   «Aprobar y enviar», «Enviar al cliente»…). Antes convivían tres rellenos
>   (verde, azul marino y el azul de «Imprimir / PDF»). Imprimir y Reenviar
>   van con borde; Duplicar y Rehacer pasan al menú «Más». Imprimir solo es
>   el primario cuando no hay otro paso (cotización ya cerrada).
> - **Los renglones van antes que los datos del cliente**, que ahora caben en
>   una rejilla de tres por fila.
> - **Los pasos del taller en una línea** (eran cuatro cajas de color), y el
>   paso resaltado dice «Siguiente» en vez de «Estás aquí»: es el primero sin
>   hacer, y en una cotización Enviada caía sobre «Aceptada · en facturación».
> - **«Cambiar estado» no pinta una tarjeta vacía** cuando no hay nada que
>   cambiar (estado final o vista de solo lectura).
> - Mismos `id` en todos los botones. `emu-test-cotizacion-servicios`,
>   `-no-devueltos-taller`, `-cotizar-contacto`, `-aspecto`, `-sistema` y
>   `-sondas-auto` en verde.

## [Órdenes · la orden abierta: botón de intervención, accesorios enteros y línea de tiempo plegada] — 2026-12-14

> Cuarta de siete pantallas de la revisión «las más usadas».
>
> - **«Abrir intervención» es un botón** (azul, primario) donde había una
>   píldora ámbar que decía «Pendiente». Es la acción más usada de la app
>   (387 veces en 25 días). Mismo `data-action`, misma sonda.
> - **Los seis accesorios y su conteo caben en una línea** (el sexto chip y
>   el «2/6» se cortaban) y **la observación se lee en tres líneas** en vez
>   de cortarse a 20 letras.
> - **La línea de tiempo nace plegada** en una línea con el último paso y
>   «Ver los N pasos»; antes ocupaba ~150 px encima de los equipos. Nace
>   abierta si algún paso trae una acción (subir la nota firmada). La ficha
>   de solo lectura la sigue mostrando entera.
> - **Abrir una orden ya no encoge la columna Cliente a 90 px** (la fila de
>   detalle abarcaba una columna de más; publicado aparte en `dc418a6b`).
> - Los anchos de columna de la tabla de equipos pasan de `style=""` a CSS.

## [Cotizaciones · lista de una línea y filtros en dos filas] — 2026-12-14

> Tercera de siete pantallas de la revisión «las más usadas».
>
> - **Filas de 44 px** (antes 61–82): 13 cotizaciones por pantalla a 1440×900
>   donde cabían 6. Cliente en una línea (entero en el title) con el correo
>   debajo en letra chica.
> - **La tabla cabe en su marco** (medía 1243 px en 1170) y las acciones de
>   cada fila están siempre a la vista, en gris, en vez de aparecer al pasar
>   el ratón fuera del borde.
> - **Filtros:** «Taller | Ventas | Todas» baja junto al buscador (antes una
>   fila propia), los estados van en una sola línea y los chips en 0
>   («Aprobada 0») se ocultan en las tres vistas, no solo en Taller.
> - **«Total USD»** en la cabecera y solo el número en la fila; «Taller» se
>   lee como texto junto al chip de estado, que es el único con color.
> - La tira de números ya no corta sus leyendas: van bajo la etiqueta y
>   enteras en el title.
> - `emu-test-aspecto`, `-barra-unica`, `-sistema`, `-sondas-auto`,
>   `-cotizacion-servicios` y `-cotizar-contacto` en verde.

## [Base PoC · agrupada por cliente y sin scroll de lado] — 2026-12-14

> Segunda de siete pantallas de la revisión «las más usadas».
>
> - **Una cabecera por cliente/contrato** (`js/pages/poc-agrupar.js`): cuando
>   las filas contiguas comparten cliente y contrato, el nombre sube a una
>   cabecera con el número de radios y la columna Cliente se oculta. Al
>   ordenar por Unit ID (cada radio sería su propio tramo) la columna vuelve
>   sola. La vista de duplicados no cambia.
> - **La tabla cabe en su marco a 1440**: medía 1627 px en 1170 y Grupos y SIM
>   quedaban detrás de un scroll de lado. Ahora 1170 en 1170.
> - **Filas de 44 px** (antes 63–101): caben 16–17 radios donde cabían 6. El
>   SIM va arriba y el teléfono abajo; de la IP se ve el host y el dominio
>   queda en el title; la lupa de Grupos mide 13 px en vez de 24.
> - El buscador ya no se encoge a 60 px cuando los filtros llenan la fila.
> - Con campos abiertos (edición en masa, SIM en la fila) la tabla vuelve al
>   ancho libre. Las cabeceras no llevan `data-id`: ni la selección ni los
>   conteos las ven (dos `tbody.rows.length` pasaron a contar `tr[data-id]`).
> - Prueba nueva `emu-test-poc-agrupar.mjs` (19 comprobaciones); además
>   `-poc-sondas`, `-poc-masa`, `-poc-activos-seleccion`, `-baja-poc`,
>   `-clave-poc` y `-plataforma` en verde.

## [Almacén · cerrar la asignación de seriales con "Listo para programar"] — 2026-12-14

> Solangel (14-dic): a José le seguía saliendo "Asignar seriales" en el inicio
> aunque ya había asignado y la orden ya existía. Causa: asignaba con
> **Guardar avance**, que deja el contrato `pendiente`; solo **Listo para
> programar** lo pasa a `asignados`. Y nueva orden dejaba crear la
> PROGRAMACIÓN igual, así que nadie notaba que faltaba el cierre (ni el PDF a
> activaciones, que sale con ese paso).
>
> - **Almacén · Asignar**: leyenda que explica qué hace cada botón; si los
>   seriales ya están guardados, aviso ámbar "falta pulsar Listo para
>   programar". Pie con recordatorio y tooltips en los dos botones.
> - **Guardar avance con todo lleno** ofrece cerrar en el acto ("Listo para
>   programar" / "Lo cierro después"); si se pospone, el aviso dice que el
>   contrato sigue pendiente.
> - **Almacén · Hoy**: la fila de un contrato con todo guardado dice
>   "N/N guardados · falta pulsar Listo para programar" y su botón es
>   "Cerrar: Listo para programar".
> - **Nueva orden**: una PROGRAMACIÓN sobre un contrato con seriales sin
>   cerrar se bloquea con el motivo; la opción del contrato lo marca
>   ("⏳ seriales sin cerrar en bodega"). ENTRADA no cambia.
> - Prueba: `tools/emulador-almacen/emu-test-cierre-seriales.mjs`.
## [Órdenes · bandeja de una línea por orden] — 2026-12-14

> Primera de siete pantallas de la revisión «las más usadas, antes y después»
> (Órdenes es el 17 % de las vistas).
>
> - **Filas de 44 px** (antes 55, y 91 cuando las acciones partían): a 1440×900
>   caben 13–15 órdenes donde cabían 10. La edad («28 d») va junto a la fecha
>   y no debajo.
> - **La etapa es una píldora neutra** con el punto del mismo color que su chip
>   de filtro, y se lee «Por recibir» en vez de «POR RECIBIR». El rojo y el
>   ámbar quedan solo para la edad, que es lo que avisa.
> - **El cliente ya no se corta:** parte en dos líneas y el contrato o la
>   gestión siguen al nombre en vez de bajar a una línea propia.
> - **Acciones a la derecha**, con imprimir y ⋯ siempre en el mismo sitio; la
>   cabecera dice «Siguiente paso». «Fecha creación» pasa a «Creada».
> - **Filtros en una línea** a 1440: Tipo y Técnico quedan junto al buscador,
>   antes de «Avanzado» y «Presets».
> - Sin cambios en la vista de tarjetas (teléfono), ni en ids, `data-action` o
>   filtros. Probado con `emu-test-aspecto`, `-sistema`, `-ficha-orden`,
>   `-imprimir-orden`, `-p4`, `-barra-unica`, `-sondas-auto` y `-poc-sondas`.

## [Design system · página de referencia viva y documentación al día] — 2026-12-14

> Cuarta tanda de la auditoría.
>
> - **`/sistema.html`**: referencia viva. Carga `ceco-ui.css` de producción y
>   muestra cada pieza con su clase real: insignias y tonos, colores de texto,
>   escala de letra, botones, formularios, tabla, avisos, radios y utilidades.
>   Sin JS ni datos. `emu-test-sistema.mjs` (bloque D) mide que todo su texto
>   pase 4.5:1.
> - **Botón rojo legible.** Esa medición encontró que `.btn-danger` (blanco
>   sobre `--bad`) daba 4.49:1. Ahora usa `--bad-solid` (#C23B3B, 5.3:1) con
>   `--bad-solid-hover`, en las dos hojas base.
> - **Documentación de `design-system/`**: el README dice qué manda para la app
>   (tokens de producción, tonos, `.insignia`, escala, guardas) y reconoce la
>   deuda (emoji, colores a mano en plantillas JS). `colors_and_type.css` se
>   igualó a producción (`--blue-600`, bordes, `--fg-3`, `--fs-body-s`) y
>   suma tonos, `--accent-text` y la escala de la app. `SKILL.md`: navy y
>   azules corregidos.
>
> Pendiente de la auditoría, a decidir: sacar los estilos en línea de las
> plantillas JS (4,384; el freno ya impide que suban), capas `z-index` y
> cortes de pantalla con nombre, radios de 8 y 12 px, y los tokens que nadie
> usa.

## [Design system · escala de letra de la app, radios y utilidades] — 2026-12-14

> Tercera tanda de la auditoría. No cambia cómo se ve nada (cuatro pantallas
> comparadas píxel a píxel antes y después): cambia de dónde sale el valor.
>
> - **Escala de letra propia de la app**, siete pasos: `--fs-micro` 11,
>   `--fs-caption` 12, `--fs-dense` 13, `--fs-body-s` 14, `--fs-lead` 16,
>   `--fs-title` 20, `--fs-page` 24. Los `--fs-display-*` / `--fs-h*` son los
>   del sitio de marketing y siguen ahí.
> - **754 tamaños y 179 radios escritos a mano** en las hojas CSS pasan a su
>   token. Tamaño de letra con token: de 5 % a 90 %; radios: de 37 % a 73 %.
>   Quedan a mano los valores fuera de escala (15 y 18 px; radios de 8 y 12 px),
>   a decidir.
> - **Utilidades `u-*`** en `ceco-ui.css` para lo que más se repite como
>   `style="…"` en plantillas JS: `u-sec`, `u-nota`, `u-micro`, `u-fuerte`,
>   `u-mono`, `u-num`, `u-der`, `u-centro`, `u-nowrap`, `u-fila` (`--wrap`,
>   `--sep`), `u-pila`, `u-crece`.
> - `ceco-command.css` define la escala y los radios con los mismos nombres
>   (bandeja, rail y buscador cargan con cualquiera de las dos hojas);
>   `check-tokens.js` los vigila y además comprueba que esas tres hojas no
>   usen tokens que la portada no define.

## [Design system · una sola paleta de estado y el componente `.insignia`] — 2026-12-14

> Segunda tanda de la auditoría. «Pendiente» se pintaba de siete maneras según
> el módulo (17 familias de clases, cada una con su ámbar, verde y rojo).
>
> - **Cinco tonos, en tokens** (`--tono-{neutro,info,aviso,alerta,listo}-{bg,fg,bd}`),
>   definidos en las dos hojas base. Texto ≥ 4.5:1 sobre su fondo.
> - **Las familias viejas toman sus colores de ahí**, sin tocar HTML ni JS:
>   `.badge.*`, `.estado-*`, `.bj-chip--*`, `.cg-chip--*`, `.chip-estado`
>   (cotizada, aprobada, lista, cancelada, por asignar), `.chip-prioridad`,
>   `.equipo-status-badge--*`, `.pl-tt--*`, `.alert-banner`… En las hojas CSS
>   se reemplazaron 420 ámbar, verde y rojo escritos a mano. Las etapas con
>   matiz propio (recibida azul, diagnóstico violeta, reparación naranja) no
>   cambian. `.equipo-status-badge--warn` era rojo fuerte; ahora es el tono
>   alerta, como el resto.
> - **Texto de estado legible:** donde se escribía con el color lleno
>   (`var(--ok)` 2.8:1, `var(--warn)` 2.1:1) ahora va el tono de texto
>   (`--ok-deep`, `--warn-deep`, `--bad-deep`). Iconos y puntos no cambian.
> - **`.insignia`** para código nuevo: `<span class="insignia" data-tono="aviso">`,
>   con `--sm`, `--punto` y `--borde`. (No se llama `.estado` porque esa clase
>   ya se usa como gancho en 66 sitios.)
> - **`tools/check-tokens.js`** (en CI): los tokens compartidos valen lo mismo
>   en `ceco-ui.css` y `ceco-command.css`. Avisa de tokens usados en JS que
>   nadie define; así salieron `--bg-1` y `--bg-2` (asistente de importación:
>   la pista de la barra de progreso no se veía), ya con alias.
> - Base de `check-estilos` baja de 2,682 a 2,251 hex a mano.
> - `emu-test-sistema.mjs` bloque C: cada tono se pinta igual en todas las
>   familias cargadas y pasa 4.5:1. `emu-test-plataforma.mjs`: los dos colores
>   esperados pasan a los tonos nuevos.
>
> Pendiente: los mismos colores escritos dentro de plantillas JS y de bloques
> `<style>` de páginas (no se tocaron: hay correos y documentos para imprimir
> donde `var()` no funciona, y hay que separarlos uno por uno).

## [Design system · día 1: bordes que faltaban, contraste y freno] — 2026-12-14

> Primera tanda de la auditoría del design system (seis mejoras por impacto;
> esta es la que se arregla con pocas líneas).
>
> - **46 bordes que no se dibujaban.** Las plantillas JS de Almacén (asignar
>   equipos), gestiones, el asistente de importación y el asignador de seriales
>   usan `var(--border)`, un token que no existía en ninguna hoja: el navegador
>   descartaba la declaración entera. Ahora `--border` es alias de
>   `--border-default` (`ceco-ui.css`) y de `--line` (`ceco-command.css`).
> - **Gris secundario legible.** `--fg-3` pasa de #6B7884 a #5C6975: 5.6:1
>   sobre blanco y 5.0:1 sobre `--surface-sunken` (antes 4.5 y 4.0; los
>   encabezados de tabla no llegaban al mínimo de 4.5).
> - **Azul para texto.** Nuevo `--accent-text` (#0074AC, 5.1:1). Lo usan los
>   enlaces, pestañas y chips activos y números destacados que antes pintaban
>   texto con `--accent` (#0091D7, 3.5:1). `--accent` sigue en fondos, bordes
>   e iconos.
> - **`--fg-4` solo para lo apagado.** Las notas y ayudas que usaban el gris
>   claro (2.5:1) pasan a `--fg-3`; placeholders, iconos, separadores y
>   estados deshabilitados se quedan como estaban.
> - **Verde con texto blanco.** `.btn-accent` y `.btn--ok` usan `--ok-deep`
>   (#157A4F, 5.4:1; antes #1FA56B, 3.2:1). Quedan definidos `--ok-deep`,
>   `--warn-deep` y `--bad-deep`, que ya se usaban con valor de respaldo.
> - **Freno a los estilos a mano** (`tools/check-estilos.js`, en CI): el total
>   de `style="…"` y de colores hex en `public/` no puede superar
>   `tools/estilos-base.json` (4,384 y 2,682). No obliga a migrar; impide
>   empeorar. `--actualizar` cuando el total baja o si está justificado subirlo.
> - Test nuevo `emu-test-sistema.mjs`: tokens definidos en las dos hojas base,
>   el borde con `var(--border)` se pinta, y contraste ≥ 4.5 en encabezados de
>   tabla y en el azul de texto, en seis pantallas.
## [Solicitudes de pago: lo que envía quien revisa va directo a aprobación] — 2026-12-14

> Zuleika, correo del 2026-12-14 ("SOLICITUDES DE PAGO - APP DE CECOMUNICA"):
> cuando ella genera una solicitud, el sistema le manda a ella misma el correo
> para revisarla; al ser ella quien la genera, debería ir directo a Alberto
> para aprobación.
>
> - **Si envía quien revisa, el lote pasa directo a aprobación**
>   (`saltaRevision(yo, cfg)` en `domain/solicitudesPago.js`, la misma en
>   pantalla y servidor). La solicitud queda con dos firmas de Zuleika, cada
>   una con su código: la del envío y la de la revisión (`revision.al_enviar:
>   true`), y en el historial "enviada a aprobación" + "revisada". Lo impreso
>   la muestra como revisada por ella.
> - **Un solo correo, a quien aprueba**, que dice que ya va revisada. A ella
>   no le llega nada.
> - El botón y la ventana dicen "Enviar a aprobación" cuando quien envía es
>   quien revisa. Lo que envía contabilidad sigue igual (revisión → aprobación),
>   y quien aprueba no se salta la revisión.
>
> Pruebas: `functions/test/solicitudesPago.test.js` (S12) y
> `tools/emulador-almacen/emu-test-solicitudes-pago.mjs` (bloque 10).

## [COPASECUVA: 15 radios liberados para Pan Deportes, orden 2026081205] — 2026-12-17

> Luis Escudero (bodega), correo del 2026-12-17: necesita 360R para Pan
> Deportes y de lo liberado antes le quedan 13. Se liberan 15 (orden de 42 a
> 27). No mandó seriales: son los 15 primeros PNC360S-R de la orden.
> `functions/scripts/libera-15-pan-deportes-copasecuva-2026081205.js`, mismo
> procedimiento. El contrato ALQ20260723-01 sigue en 82, sin firma: faltan 55.

## [COPASECUVA: 20 radios más liberados de la orden 2026081205] — 2026-12-14

> Brenda, correo del 2026-12-14: soltar otros 20 radios de la orden de
> programación 2026081205 (tenía 62, queda en 42) para asignarlos a otros
> clientes. `functions/scripts/libera-20-mas-copasecuva-2026081205.js`, mismo
> procedimiento que la primera tanda; ahora resuelve cada ficha con el modelo
> de la línea de la orden (uno era PNC460-R, no PNC360S-R). Brenda escribió
> "5220A0504": es 25220A0504. El contrato ALQ20260723-01 sigue en 82, sin
> firma, con 42 seriales. Ejecutado en producción: los 20 en bodega, sin
> contrato ni orden, por verificar.

## [Plataforma PoC: cambios remotos] — 2026-12-14

> Brenda, correo del 2026-12-14 (mismo hilo): un cambio en un radio que ya
> existe puede ser de radios que están en bodega o taller, o de radios que
> están con el cliente y se cambian desde plataforma. Los segundos quedaban
> en "Procesada · falta verificar" para siempre: el taller no tiene el radio
> para comparar (PL-0003 de GANDER y PL-0005 de SITE ONE).
>
> - **Al pedir un cambio se dice dónde están los radios**: "En bodega o
>   taller" o "Con el cliente (cambio remoto)". Hay que elegir una. El remoto
>   se guarda con `remoto: true` y sigue el circuito corto de desconectar y
>   reconectar: plataforma lo marca **hecha** y se le avisa a quien lo pidió;
>   no pasa por el taller ni sale en la hoja de programación de una orden.
>   En las listas sale como "Cambio remoto en N radios", con la tabla
>   completa (los grupos son lo que plataforma tiene que dejar igual).
> - **"Los radios están con el cliente"**, botón nuevo en los cambios abiertos
>   para quien pide (Recepción y administración). Si plataforma ya la había
>   procesado, la solicitud queda hecha en el momento y al taller le llega un
>   aviso de que ya no tiene que verificarla; si todavía no, sigue esperando
>   a plataforma (sin reiniciar el tiempo de espera) y al procesarla queda
>   hecha. Sirve para las que ya estaban atascadas y para cuando se elige mal
>   al pedir.
> - `vaATaller(s)` ya no es solo el tipo: un cambio remoto no va. Lo que
>   decide cómo se pinta la tabla (con o sin grupos) pasó a
>   `deProgramacion(s)`, que sí es por tipo.
>
> Pruebas: `functions/test/solicitudPlataforma.test.js` (P22, P23),
> `functions/test-emulator/solicitudes-plataforma.js` (tres bloques) y
> `tools/emulador-almacen/emu-test-plataforma.mjs` (sección 7b).

## [Plataforma PoC: mejoras de la primera semana] — 2026-12-11

> Seis peticiones de Brenda (correo del 2026-12-11, respuesta a "Desde hoy, lo
> de plataforma PoC se pide en el app").
>
> - **Cada tipo de solicitud con su color** en la lista de Plataforma PoC:
>   crear en verde, cambio en violeta, desconectar en rojo, reconectar en azul
>   (`TIPOS[..].tono` → `.pl-tt--*`). Antes todo salía en gris.
> - **Pedir la desconexión deja el radio inactivo.** "Pedir a plataforma →
>   Desconectar" desde la Base PoC creaba la solicitud pero el radio seguía en
>   verde. Ahora el servidor lo pasa a inactivo en la misma transacción, con
>   el motivo de la baja (el diálogo lo pregunta), la fecha, quién y su rastro
>   en `poc_logs`; la pantalla hace después la pregunta de los SIM, igual que
>   "Dar de baja". "Reconectar" hace el camino de vuelta. Lo que pide el app
>   solo (el radio que sale en un reemplazo) no cambia el estado.
> - **«Programación» en la orden.** La hoja de programación ocupaba la orden
>   entera. Ahora queda un renglón (en qué va la solicitud, Coincide / No
>   coincide) con el botón «Programación», que abre la hoja completa: cliente,
>   cada radio con su Unit ID, nombre, modelo, SIM Card, telefónica y teléfono,
>   los grupos y las notas. Con muchos radios la tabla tiene su propio scroll y
>   un filtro. Las solicitudes anteriores traen la telefónica y las notas de
>   la Base PoC (`PlataformaService.completar`).
> - **Etiquetas de entrega.** Nueva página `POC/etiquetas.html` con la
>   plantilla del taller (Empresa, Serial, Nombre, Telefónica, SIM Card, QC y
>   fecha; 80,8 × 58,3 mm, 8 por hoja carta), ya llena. Se abre con
>   "Etiquetas" desde la orden, desde «Programación» o desde Plataforma PoC.
> - **El SIM de cada radio, a la vista.** La foto de la solicitud guarda
>   también la telefónica, el teléfono y las notas; las tablas y los correos
>   llevan SIM Card y Telefónica. Al pedir crear IDs de radios con SIM, quien
>   prepara los SIM Cards recibe copia (`plataforma_sims` en Admin ·
>   Configuración; vacío = el rol de inventario), y ese rol ahora entra a
>   Plataforma PoC a consultar. Cambiar el SIM de un radio que ya tiene el
>   cliente sigue por correo.
> - **Avisos con el detalle.** Los correos de procesada, hecha, devuelta, no
>   procede y cancelada llevan la tabla completa de equipos (sin tope de 40),
>   quién la pidió y su nota o motivo: sirven de respaldo.
>
> No migra datos: los radios que se pidieron desconectar antes de este cambio
> y siguen activos (PL-0012) se pasan a inactivo con "Dar de baja".

## [Base PoC: todo el botonerío se cuenta; los botones de fila no se pierden] — 2026-12-11

> Repaso de los botones de la Base PoC con los tres primeros días de sondas
> automáticas (125 vistas, 320 clics, 283 de ellos de recepción).
>
> - **Lo que no se contaba, ahora sí.** Los botones de cada fila (llave, lápiz,
>   cerrar ficha, reabrir), la casilla de cada radio, los enlaces al contrato y
>   a la gestión, el segmento Todos/Activos/Inactivos, "Mostrar N más", "Ver el
>   histórico", los contratos del menú "Contratos recientes", los botones de la
>   vista de duplicados, Guardar y Operador del editor de SIM en la fila, la
>   casilla de cada SIM del pool y el "Menú principal" del topbar (en toda la
>   app) no tenían nombre para `uso-auto.js`. Llevan `data-sonda` o `id`.
> - **Tres sondas con el porqué.** `poc.buscar-por.<campo>` (por cuál campo se
>   busca), `poc.busca-cero.<campo>` (búsqueda que no encontró nada, una por
>   intento) y `poc.sin-seleccion.<botón>` (se pulsó un botón que exige
>   selección sin nada marcado). De lo escrito no se guarda nada.
> - **Los chips de grupo ya no dejan el nombre del grupo en el contador.** Salían
>   como `grupo:<NOMBRE>.tienen`; ahora `grupo-chip` y `masa-grupo-chip`.
> - **La columna de acciones queda pegada a la derecha.** Con el menú lateral
>   desplegado, a 1920 la tabla pasaba 97 px de su marco y "Editar equipo" y
>   "Cerrar ficha" quedaban fuera; a 1366 siempre estuvieron detrás del scroll
>   de lado. Una fila con campos abiertos (editor de SIM, edición en masa) no
>   se pega, para no tapar sus botones. El sello de baja va en dos renglones y
>   la columna "Activo" deja de medir 212 px.
> - **Cambiar el campo con texto ya escrito vuelve a buscar.** Antes había que
>   tocar el texto para que "Serial" hiciera efecto.
> - **Sin nada seleccionado, los botones que exigen selección se ven apagados**
>   (siguen dando su aviso al pulsarlos).
> - **"Mostrar todo" ya no le pone un "Restaurar" a cada ficha viva**: era un
>   cuarto botón que reabría lo que ya estaba abierto.
>
> Prueba: `tools/emulador-almacen/emu-test-poc-sondas.mjs`.
>
> **Pendiente, a decidir con dos semanas de datos:** una búsqueda que mire
> todas las columnas (el selector de campo se cambió 30 veces por 34
> búsquedas); si "Copiar seriales", "Contratos recientes", "Duplicados",
> "Importar" y "SIM cards" siguen en cero, pasarlos a un menú; "Mostrar todo"
> pinta las ~4,000 fichas de una vez y nadie lo pulsó.

## [Aviso de equipo descartado y radio de reemplazo en el historial] — 2026-12-11

> Dos peticiones de Solangel (correo del 2026-12-11).
>
> - **Equipo descartado → correo a quien hace el ajuste.** Antes el descarte
>   solo quedaba en Almacén · Descartados y en la cuarentena de bodega: nadie
>   recibía nada. Ahora cada descarte nuevo (firma del QC, cierre de una
>   ENTRADA con radio descartado o alta manual) manda un correo con serial,
>   modelo, cliente, orden, motivo, causa y destino. Trigger
>   `onEquipoDescartadoWrite` sobre `equipos_descartados/{serial}`; el criterio
>   vive en `functions/src/domain/descarteAviso.js`. Repetir el QC de la misma
>   orden no reenvía; revocar no manda correo. Destinatarios en Admin ·
>   Configuración · Correos (`email_descartes`); vacío = los de bodega.
> - **El historial de la orden dice qué radio reemplazó al original.** Solo lo
>   decía cuando el reemplazo se entregaba con otra orden. Ahora hay una línea
>   por cada reemplazo propuesto, con el serial y modelo entrantes, si ya se
>   entregó y con qué orden, o qué se está esperando. El serial entrante se lee
>   de la gestión (`public/js/domain/reemplazoHistorial.js`, usado por
>   `_buildTimelineHTML`). Aplica a las órdenes existentes.

## [Aspecto unificado: botones, topbar, anchos, filas y letra] — 2026-12-11

> Repaso visual de las pantallas más usadas (Órdenes, Centro, Base PoC,
> Cotizaciones, Almacén, formularios). La app se veía como varias apps: cada
> módulo con su ancho, su alto de fila y su forma de encabezado.
>
> - **Un `<a class="btn">` es un botón.** Salían subrayados y en azul o morado
>   de enlace ("Menú principal", "Volver", "Cancelar", "Nueva cotización",
>   "Devolver a bodega"…): 346 a la vista en un barrido de 85 pantallas, 0 ahora.
>   Una regla en `ceco-ui.css`.
> - **El topbar ya no repite el rail cuando está desplegado.** Buscar, Menú
>   principal y Cerrar sesión se ocultan (`.topbar-dup`) y el topbar queda para
>   las acciones de la página. **Cerrar sesión también está en el pie del
>   rail.** Con el rail contraído (iconos sin rótulo) y en móvil los tres
>   siguen arriba — corregido el mismo día: al principio se ocultaban siempre
>   en escritorio y quien usa el rail contraído se quedó sin botones con nombre.
> - **Dos anchos de página** en vez de seis: listas, tablas y bandejas a todo
>   el ancho (Centro, Cotizaciones y las pantallas de administración ya no van
>   centradas con márgenes); formularios y fichas a 1120 px, como el Inicio.
>   Aparte: cuatro formularios de ajustes (720) y el editor de cotizaciones.
> - **Cotizaciones**: sin segundo título ni fila de tarjetas — "Nueva
>   cotización" va en el topbar, los cuatro números en una tira de una línea;
>   chips de estado en una línea desde 1561 px (fila típica 61 px; con tres
>   chips apilados eran 112); fechas y "Mostrar eliminadas" bajo **Avanzado**,
>   que cuenta los filtros puestos aunque esté plegado.
> - **Base PoC**: filas de ~120 → ~82 px a 1366 (Cliente con ancho mínimo, lo
>   que es un dato no parte línea) y "Cerrar ficha" deja de ser un botón rojo
>   en cada fila: icono gris, rojo al pasar el cursor. Igual en el pool de SIM.
> - **Órdenes**: una fila con cuatro acciones se salía de la tabla y le ponía
>   barra horizontal a toda la página; ahora parte sus acciones en dos líneas.
> - **Almacén · Hoy** pintaba a los ~5.7 s con el spinner en medio: esperaba a
>   "por cuadrar" (consultas en fila) antes de mostrar nada. Ahora pinta en ~1 s
>   y ese grupo se suma al llegar ("Buscando radios por cuadrar…").
> - **Letra**: el cuerpo pasa de 13 a 14 px, nada baja de 11 y se acaban los
>   medios píxeles (12.5 → 13, 13.5 → 14, 11.5 → 12). 1,162 declaraciones en
>   146 archivos, hecho por script. **Los impresos no se tocan**: hojas
>   `print-*.css`, bloques `@media print`, páginas de documentos y las
>   plantillas que arman impresos dentro de los JS quedaron fuera, y contrato,
>   orden, nota de entrega, anexo y PDF de cotización miden igual antes y
>   después (tamaños y alto, en pantalla y en impresión).
> - **Inicio**: los iconos de Perfil, Panel y Cerrar sesión salían a 40 px
>   (una regla pensada para el logo) y la lupa del buscador quedaba fuera de
>   la caja; corregidos.
>
> Pruebas: `tools/emulador-almacen/emu-test-aspecto.mjs` (nueva);
> `emu-test-cerrar-sesion.mjs` ahora usa el botón del rail.
>
> **Pendiente, no es de este cambio:** Contratos corre de lado ~580 px a 1366
> (su tabla no cabe y la página entera se desplaza). En Cotizaciones, a menos
> de 1561 px el tercer chip sigue bajando: la columna de acciones (hasta siete
> iconos) no deja sitio.

## [Inicio: una fila de fichas y los conteos en la tarjeta del módulo] — 2026-12-11

> De los contadores de uso (22-oct → 11-dic, 35 días con datos, sin los
> vendedores, que entran directo al Centro): **555 clics en tarjetas de módulo
> contra 105 en señales** (36 de esos son la lista del técnico), **13 de las 26
> señales sin un solo clic**, y recepción con 230 visitas, 213 clics en un
> módulo y 3 en una señal. La franja del admin medía 243 px en tres pisos
> (tarjetas, "Seguimiento", "Al día") y cargaba tres números que no se mueven:
> 27, 135 y 1,129.
>
> - **Una fila de fichas** en lugar de las tarjetas grandes, sobre la franja
>   azul: solo lo que **no está en cero**. Lo que está en cero no se lista (se
>   va la línea "Al día: a · b · c") y, si todo lo está, queda "✓ Todo al día".
>   El buscador y los módulos suben de 367 a 156 px (admin, escritorio). La
>   ficha sigue abriendo su lista debajo. "Actualizado hace un momento" ya no
>   se escribe: recién contado solo queda "Actualizar"; después, "hace N min".
> - **Conteos en la tarjeta del módulo**, donde ya se hace clic. Recepción:
>   "11 por entregar · 2 en mostrador" en Órdenes, "1 lote por cargar" en Base
>   PoC, "8 avisos sin facturar" en Facturación pendiente. Cada conteo lleva a
>   su lista filtrada; el resto de la tarjeta abre el módulo. Sin rojo.
> - **Recepción** conserva arriba una sola ficha, "Órdenes por crear": su lista
>   (crear la orden precargada, descartar, reactivar) solo existe en el inicio,
>   así que se queda aunque esté en cero. "Por asignar" sale de su inicio: no
>   asigna técnico.
> - **Administrador**: quedan las aprobaciones, Avisos sin facturar, Comisiones
>   y Mis cuentas por regularizar. "Por asignar" y "control de calidad" bajan a
>   la tarjeta de Órdenes. Salen Órdenes por crear, Sin movimiento, Lotes PoC y
>   Cuentas por regularizar (3 clics entre todas en siete semanas). Siguen en
>   el inicio de quien las trabaja (y con "Ver como"); la regularización
>   completa, en el Centro.
> - **Bodega**: salen "Devueltos por inspeccionar" y "Equipos por clasificar"
>   (totales de atraso, 0 clics). Siguen en Almacén · Existencias.
> - **Sin cambios**: el técnico (su tarjeta con la lista abierta), las cinco
>   señales de la jefa de taller (ahora en fichas), gerencia, contabilidad y
>   el teléfono, que ya era una fila de pastillas.
> - **Contadores nuevos**: `home.buscar:enter|solo|modulo` (no había forma de
>   saber si el buscador del inicio se usa), `home.atajo.<módulo>` (la tecla
>   se contaba como clic en la tarjeta), `home.tarjeta.<señal>` y
>   `buscador.ctrl-k`.
> - Verificado: `functions/test/inicioFichas.test.js` (F1–F7) y, en un
>   navegador contra el emulador, `tools/emulador-almacen/emu-test-home-rol.mjs`
>   (vendedor, técnico, admin, recepción, jefa de taller: fila, tarjetas, clic
>   en un conteo, ficha que abre su lista, atajo) y `emu-home-movil.mjs`.

## [Entregar con la firma del anexo pendiente] — 2026-12-11

> Pedido de Brenda (correo del 11-dic, SHEBANDOWAN — orden 2026120304, aumento
> GA20261202-01 al contrato PROP20260731-01). La puerta "Entregar con la firma
> del contrato pendiente" (11-nov; vendedores desde el 9-dic) solo cubría el
> contrato: la hoja "Falta la firma del anexo" de un **aumento** no la ofrecía.
>
> - La hoja "Falta la firma del anexo" le ofrece a **recepción y al vendedor**
>   "Entregar con la firma del anexo pendiente": la entrega de siempre, con la
>   firma **digital** de quien recibe. El write declara la excepción
>   (`entrega_anexo_sin_firma`, nombra la gestión) y las rules la aceptan solo
>   a esos dos roles, solo al entregar y solo para esa gestión. El override de
>   admin también deja la marca. También por "Registrar entrega tardía"
>   (recepción, con la nota en papel).
> - Saltar la firma del anexo **no salta la factura de la venta**: la hoja la
>   revisa antes de abrir la entrega.
> - **No firma el anexo.** `onOrdenWriteGestion` marca la gestión
>   (`entrega_sin_firma`) y el Centro la muestra como **Entregado · firma del
>   anexo pendiente**. Las líneas entran al contrato cuando el cliente firme.
> - **Recordatorio diario al vendedor** (recordatorioOperativo, sección M) con
>   cliente, aumento, fecha de entrega y días; se apaga solo al firmarse. El
>   aviso de cada 5 días (sección J, "equipos apartados") salta estos casos.
> - **Corregido de paso:** un anexo que se firmaba *después* de entregado
>   (antes solo pasaba con el override de admin) dejaba sus líneas en
>   `pendiente_entrega` para siempre. Ahora entran vigentes, con el tramo
>   contado desde la fecha de la entrega.
> - Un aumento ya entregado no se duerme a los 45 días (su enlace de firma
>   sigue vivo), y el aviso a Facturación de "aumento entregado" dice que el
>   anexo salió sin firmar.
> - Verificado: `functions/test/entregaFirmaPendiente.test.js` (P4, P13–P18),
>   `functions/test-emulator/rules-entrega-anexo-firma-pendiente.js` y
>   `functions/test-emulator/rules.js` (ruleset completo, 30 equipos). No se
>   probó en un navegador.

## [Revisión de uso: lo que los clics pedían] — 2026-12-11

> Se leyeron los contadores de uso (`uso_diario`, 52 días: 13,948 vistas, 15
> personas) y los envíos frenados (`intentos_fallidos`, 58). Lo que sigue es lo
> que esos números señalaron y se podía resolver en pantalla. Lo que es de
> proceso (entregas tardías, quién firma el QC, el ir y venir Órdenes ↔ PoC)
> no se tocó: es conversación, no código.
>
> **Órdenes**
>
> - **Imprimir es un clic, no dos.** "Imprimir orden", "Guardar e imprimir" y
>   la nota de entrega abren la hoja y el diálogo de impresión sale solo
>   (`?imprimir=1`, `js/ui/auto-imprimir.js`); al terminar, esa pestaña se
>   cierra. La hoja de la orden se abrió 555 veces y cada una pedía un segundo
>   clic. Un enlace sin el parámetro (correo, dirección pegada) se comporta
>   como antes. La cotización también imprime sola desde su botón, pero no se
>   cierra; la vista previa del editor y la hoja de PoC no cambian.
> - **La bandeja se abre como la dejaste**: el chip de estado y "Mías" se
>   recuerdan por usuario en ese navegador. Un enlace con filtros manda
>   siempre, los estados cerrados no se recuerdan y "Limpiar" lo olvida.
> - **"Limpiar" limpia todo**: también el recorte que deja un enlace
>   (`?orden=` al volver de crear una orden — 38 clics en tres días a un botón
>   que no lo quitaba) y la cola de QC.
> - **Dos botones de la ficha lateral no hacían nada**: "Ver cotización" y
>   "Clave PoC" perdían el dato que necesitan al pasar del menú a la ficha.
>
> **Cotizaciones**
>
> - **Volver del detalle deja la lista donde estaba**: búsqueda, estado,
>   fechas, orden y posición. Solo al volver de una cotización o con Atrás;
>   entrar desde el inicio abre la lista de siempre.
>
> **Centro del cliente**
>
> - **El contrato dice todo lo que falta de una vez.** "Guardar contrato"
>   frenaba con un motivo por clic (un episodio: 24 envíos en 53 minutos). Ahora
>   junta todo lo que aplica, la lista queda fija encima del botón
>   (`IntentoEnvio.frenar`) y la pantalla va al primero. El aviso del serial
>   sin línea nombra el botón que lo resuelve. La pregunta del contrato
>   duplicado se hace después de las comprobaciones, no antes.
> - **Reemplazo: todos los seriales en un envío**, y un selector "Mismo motivo
>   para los marcados que no lo tienen" cuando hay dos o más. Igual en
>   "Corregir reemplazo".
> - **Barra de acciones: Temporal en lugar de Demo.** Demo se usó 5 veces desde
>   la barra; "Contrato temporal" se buscó 15 veces dentro de "Más". Demo sigue
>   en Más acciones › Dar equipos.
>
> **Sondas** (`js/core/uso-auto.js`, `admin/uso.html`)
>
> - **Los errores dicen dónde**: `error.<pantalla>.js:<archivo>:<línea>:<columna>`
>   (el archivo servido; con `vite build --sourcemap` del mismo commit se llega
>   al fuente). Sigue sin guardarse el mensaje.
> - **Los pasos de la orden dejan su resultado**: `ordenes.<paso>:ok` al
>   guardarse recibir, asignar, reasignar, completar, QC (y `:rechazo`),
>   entregar y entrega tardía. Antes solo se contaba el clic que abre el diálogo.
> - **"Confirmar" ya dice qué se confirmó**: los botones de los diálogos
>   compartidos llevan delante el control que se pulsó antes
>   (`eliminar-orden#confirm`). Eran 1 de cada 5 clics contados.
> - Nombre propio para la fila de la orden, la fila de la cotización y dos
>   enlaces del archivo de contratos; las acciones de nombre largo ya no salen
>   como "action".
> - **Qué se corrige al editar una orden**: al guardar la cabecera se cuenta
>   qué campo cambió (`ordenes.editar:<campo>`), nunca su valor. De 341 órdenes
>   se editaron 62, y 31 de las 58 que nacen de una gestión.
>
> **Control de calidad**
>
> - **«Devolver para corregir» en lugar de «Rechazar»**, en el botón, la
>   confirmación, el historial, la fila de la orden, la tabla de progreso y el
>   correo al técnico. En 230 revisiones hubo 7 devoluciones, y problemas
>   anotados en observaciones de órdenes aprobadas. Los datos no cambian
>   (`qc.resultado: 'rechazado'`, log `QC_RECHAZADO`, reglas).
>
> **CI en verde**
>
> - Dos botones que fallaban en producción por no estar publicados en `window`
>   (revisión modular estricta): «Agregar las N filas que faltan» del lote
>   de PoC (POC/nuevo-batch) daba error, y la ficha lateral de la orden salía sin enlaces de
>   cliente y contrato, sin factura y sin el chip de antigüedad.
> - Lint: un BOM literal en una expresión regular y `setImmediate` sin declarar.
>
> - Verificado: `functions/test/revisionUso.test.js`,
>   `functions/test/usoAuto.test.js` (A8–A10). No se probó en un navegador.

## [Renovación a la vista en el documento · entrega con la firma del contrato pendiente] — 2026-11-11

> Dos pedidos de Brenda (correos del 2-nov).
>
> **La renovación se reconoce en el papel.** Todo contrato del Centro sale con
> prefijo SERV, sea de cliente nuevo o renovación de equipos, y la primera
> página decía lo mismo en los dos; el 28-oct una renovación de Riba Smith La
> Siesta se fiscalizó como contrato regular y terminó en notas de crédito.
>
> - Con Acción = Renovación el documento se titula **CONTRATO DE RENOVACIÓN DE
>   SERVICIO DE COMUNICACIÓN** (y "CONTRATO DE RENOVACIÓN" junto al número). El
>   prefijo y la numeración no cambian (`DocumentoContrato.titulo`).
> - **Un documento firmado no cambia de título**: la firma digital conserva el
>   que quedó congelado en su solicitud (`documento.titulo`, desde hoy) y la
>   firma en papel el de su fecha. Las renovaciones ya firmadas lo dicen en un
>   aviso de pantalla que no se imprime.
> - Chip **Renovación** en el archivo de contratos y en el Centro.
>
> **Entregar con la firma del contrato pendiente.** El candado del 2026-09-03
> no dejaba abrir la firma digital de recibido si el contrato no estaba
> firmado; cuando el cliente llegaba a retirar así (SERVICIOS DE INSPECCIÓN Y
> ASISTENCIA VEHICULAR, 2-nov) solo quedaba una nota en papel.
>
> - La hoja "Falta la firma del contrato" le ofrece a **recepción** "Entregar
>   con la firma del contrato pendiente": la entrega de siempre, con la firma
>   **digital** de quien recibe. El write declara la excepción
>   (`entrega_contrato_sin_firma`) y las rules la aceptan solo a recepción,
>   solo al entregar y solo para ese contrato. El override de admin también
>   deja la marca.
> - **No firma ni activa el contrato.** `onOrdenEntregada` lo marca
>   (`entrega_sin_firma`) y queda como **Entregado · firma pendiente** en el
>   archivo, el Centro (sigue en trámite) y la señal "Contratos por firmar".
> - **Recordatorio diario al vendedor** (recordatorioOperativo, sección L) con
>   cliente, contrato, fecha de entrega y días; se apaga solo al firmarse.
> - Firmar después de entregar ya no abre una segunda alta en Facturación
>   pendiente: vale la que nació con la entrega.
> - El candado del **anexo** de un aumento (GA) no se tocó.
> - Verificado: `functions/test/tituloRenovacion.test.js`,
>   `functions/test/entregaFirmaPendiente.test.js` y
>   `functions/test-emulator/rules-entrega-firma-pendiente.js`.

## [Equipo no devuelto: se cotiza antes de cobrarse] — 2026-10-15

> Solangel: cuando un cliente no devuelve un radio, le manda la cotización del
> valor de reposición, espera el visto bueno y después se factura. El sistema
> no tenía ese paso (el renglón de "Equipos no devueltos" iba directo a
> cobranza), así que lo hacía en Excel.
>
> - **"Cotizar la reposición"** en cada renglón abierto de Equipos no
>   devueltos. El servidor arma la misma cotización de taller que usa el
>   reemplazo por daño, en borrador, firmada por la jefatura de taller y
>   enlazada al renglón (`cobro_equipo_id`). El renglón muestra COT-… y su estado.
> - **El cliente acepta** → fila en Facturación pendiente que dice "equipo no
>   devuelto" (no hay radio que entregar ni bodega que avisar). **Recepción
>   marca QBO** → el renglón se cierra como facturado con el número y la ficha
>   del equipo pasa a "vendido", como hacía a mano el botón Facturar.
> - **El cliente rechaza** → el renglón sigue abierto y pasa a cobranza.
> - **La jefa de taller ve la bandeja** desde su rail ("Equipos no devueltos"),
>   sin las pestañas de Almacén; las reglas solo le dejan pedir la cotización.
> - Verificado: `functions/test-emulator/no-devuelto-cotizacion.js` (crear,
>   aceptar, facturar, rechazar, ecos) y `tools/emulador-almacen/emu-test-no-devueltos-taller.mjs`.

## [Cotizar desde la orden: el contacto de Reparaciones se recuerda] — 2026-10-13

> Solangel explicó su flujo: entra las piezas una por una desde la hoja física
> (el catálogo tiene 16 piezas; 209 de las 413 líneas de taller de los últimos
> seis meses van a mano), escribe a mano el motivo de ingreso, y edita la
> cotización ya creada solo para cambiar el destinatario, porque el contacto
> de Reparaciones no es el de Ventas.
>
> - **"Atención a" y "Correo del destinatario" en Cotizar orden**, precargados
>   con el contacto de la última cotización de taller del mismo cliente (la
>   ayuda dice de cuál salió). Vacíos, va al representante y correo de la ficha.
> - **La introducción nace con el motivo de ingreso**: las observaciones que
>   recepción escribió en la orden. Se corrige ahí mismo.
> - **El correo cambiado al enviar queda en la cotización** (antes solo se
>   usaba para ese envío y el documento seguía con el de Ventas).
> - `tools/uso/piezas-a-mano.js` (solo lectura): piezas escritas a mano en las
>   cotizaciones de taller que no están en el catálogo, para que inventario
>   las dé de alta; deja un CSV al lado.
> - Verificado en el emulador: `tools/emulador-almacen/emu-test-cotizar-contacto.mjs`.

## [Imprimir la orden a un clic] — 2026-10-13

> Brenda abre la hoja de la orden unas 14 veces al día: la imprime en papel y
> también la usa para ver la orden completa. Hasta hoy "Imprimir orden" vivía
> dentro del ⋯ de la fila (dos clics y buscar el ítem) y, tras cargar los
> equipos del lote, había que volver a la bandeja, encontrar la orden y abrir
> el menú.
>
> - **Icono de imprimir en la fila**, al lado del ⋯, para todos los roles que
>   ya lo tenían en el menú (el menú lo conserva). La ficha lateral lo lista
>   entre sus verbos.
> - **"Guardar e imprimir" en Nuevo lote de equipos**: guarda los equipos,
>   abre la hoja de la orden en otra pestaña (abierta dentro del clic para que
>   el navegador no la bloquee) y aterriza en la bandeja con la orden a la
>   vista, como "Guardar todos". Si el guardado no termina, la pestaña se
>   cierra sola.
> - Verificado en el emulador: `tools/emulador-almacen/emu-test-imprimir-orden.mjs`.

## [Dos rodeos menos, según el log de uso] — 2026-10-12

> Con 4 días de acciones y orígenes en `uso_diario`: las vendedoras cargaban
> el inicio 13-15 veces cada una para que las mandara al Centro, y recepción
> terminaba cada lote PoC volviendo a la lista, filtrando y marcando los
> recién creados para imprimir la hoja (8 de 8 entradas a la lista acababan
> en imprimir-equipos).
>
> - **La vendedora aterriza en el Centro.** Desde el login va directo (el rol
>   se lee una vez y queda en caché, cero lecturas de más) y, si entra por la
>   URL del inicio con la pestaña tibia, salta antes de esperar a Auth y a
>   Firestore. El camino frío sigue igual, con el rol confirmado.
> - **"Lote guardado · Imprimir la hoja".** Al crear el lote PoC sale una hoja
>   con el conteo y dos botones: imprimir la hoja de programación de SOLO esos
>   equipos (otra pestaña, como desde la lista) o ir a la Base PoC.
> - Verificado en el emulador: `tools/emulador-almacen/emu-test-flujos-ahorro.mjs`.

## [Centro: el inicio, versión 2] — 2026-10-09

> Alberto: "que sea más navegable y más amigable, mejor a la vista, que sea un
> disfrute estar en esa página". Lo que había: seis controles en una línea, la
> bandeja gris de aprobaciones, la lista de 30 en 30 con "Cargar más" (ocho
> clics hasta la Z) y "Por regularizar" en 165 de 249 cuentas.
>
> - **El buscador es el protagonista.** Saludo y fecha arriba, atajo `/`, y al
>   teclear salen Clientes · Seriales · Contratos agrupados sin salir de la
>   página, con flechas y Enter. Un serial abre la ficha en Equipos con la fila
>   filtrada. El RUC se encuentra con guiones o sin ellos.
> - **Cuatro señales con número** (pendientes por aprobar, sin firmar, por
>   vencer en 60 días, por regularizar): tocarlas filtra la lista. La bandeja
>   de aprobaciones se pliega detrás de su señal.
> - **Recientes:** las últimas seis cuentas que abriste, a un clic.
> - **Directorio por letra** con índice A–Z y filas de 52 px: nombre y RUC,
>   alias o representante, vendedor con iniciales y UN chip de estado. El
>   directorio entero llega de una vez (caché local primero), así que buscar y
>   filtrar no cuesta lecturas. Filtros: Mi cartera/Todos, Vendedor, Por
>   regularizar, Sin vendedor, Vencen pronto, Firma pendiente, Solo activas.
> - **Cartera chica en tarjetas.** Con doce cuentas o menos, la vendedora ve
>   tarjetas con el estado en una frase, los números y los verbos de uso
>   diario; al lado, "Tu semana" y sus cotizaciones abiertas.
> - Teléfono: buscador arriba, señales y filtros deslizables, lista por letra
>   con índice al borde, Nuevo cliente en el dock.
> - Verificado en el emulador con datos reales (admin, gerencia, vendedora,
>   teléfono): `tools/emulador-almacen/emu-test-inicio.mjs`.

## [Centro: la ficha del cliente, versión 3] — 2026-10-08

> Alberto: "la ficha es confusa, los badges de arriba esconden funciones y
> ventas los ignora". Cambia el envase de la ficha individual, no las reglas.
>
> - **Cabecera sin badges.** Debajo del nombre, una frase en palabras ("La
>   cuenta pide atención: 2 trámites en curso · por regularizar (3 puntos)")
>   con un enlace a "Qué está esperando". Nada ahí se aprieta por error.
> - **Barra de verbos fija.** Cotizar · Agregar equipos · Reemplazar · Demo ·
>   Renovar cuenta (o Nuevo contrato, o Ver renovación en trámite) · Más
>   acciones. Siempre en el mismo orden; lo que la cuenta pide primero se marca
>   como "Sugerido" pero no se mueve; lo que no aplica sale en gris con el
>   motivo, nunca escondido.
> - **Pestañas en lugar de acordeones.** Resumen, Contratos, Equipos,
>   Gestiones, Documentos y Actividad, cada una con su conteo. Resumen trae
>   "Equipos por contrato" y "Últimos movimientos" (contratos, gestiones y
>   órdenes en una sola línea de tiempo).
> - **"Qué está esperando" a la derecha, siempre visible:** la cola de antes,
>   con quién le toca y un botón por fila; debajo "La cuenta" en números y el
>   Contacto del cliente.
> - **Equipos con selección.** Se marcan radios (uno a uno o todo un contrato) y
>   la barra inferior abre Reemplazar, Dar de baja o Corregir serial con esas
>   filas ya marcadas en el wizard.
> - **"Más acciones" es un panel completo** por intención (Dar equipos,
>   Cambiar, Actualizar, Retirar, Contratos, Cliente y documentos), con
>   buscador. Absorbe el "⋯" de la cabecera.
> - En el teléfono los verbos van en una fila que se desliza, "Qué está
>   esperando" sube arriba de las pestañas y el dock trae Acciones + la sugerida.

## [Home: una cotización borrada ya no pide visto bueno] — 2026-09-29

> Alberto vio en el home "1 cotización por aprobar" y la cotización llevaba
> una semana eliminada (COT-2026-0117, BRIHER, borrada el 22 de septiembre).
> Las tres señales de cotizaciones del home (por aprobar, enviadas y mis
> activas) contaban sin mirar `deleted`. Ahora filtran `deleted == false`
> tanto en el agregado del servidor como en el scan de respaldo. Es una
> igualdad directa y no la resta que usan las órdenes, porque toda
> cotización nace con `deleted: false` (verificado: 147 documentos, ninguno
> sin el campo). Test: `functions/test/senalesCotizacionesEliminadas.test.js`.

## [Remates de la auditoría UX: 7 chips en Órdenes, Alquiler/Propio/Mixto y política en el servidor] — 2026-09-28

> Tercera tanda del día, a partir del recorrido de Alberto por lo desplegado:
>
> - **De 12 chips a 7 en Órdenes.** Los seis estados cerrados (entregado,
>   visita, devolución, entrada, sin retirar, anulada) viven en un solo chip
>   "Cerradas" con menú y conteos; la barra queda con las colas de trabajo.
> - **Alquiler / Propio / Mixto vuelve a leerse de un vistazo.** Como un mismo
>   contrato lleva equipos en alquiler y propios, la vieja nomenclatura ALQ/PROP
>   ya no aplicaba. Ahora una etiqueta derivada de las líneas ("Mixto · 12 alq /
>   3 prop") aparece en el archivo, en el Centro y en el correo de activación,
>   con chips de filtro y sinónimos "alq"/"prop" en el buscador.
> - **La política de aprobación se valida en el servidor.** Una Function
>   recalcula si la cotización requiere aprobación y devuelve a borrador
>   cualquier envío que la salte, avisando al aprobador; el detalle lo muestra
>   y ofrece "Solicitar aprobación".
> - **Un solo camino para cerrar una cotización:** "Validez vencida" entra en
>   "Cerrar cotización" y desaparece del panel "Cambiar estado".
> - **Menores:** "Cecomunica" en todos los impresos y correos; los enlaces
>   viejos a la página de equipos van directo a Almacén; la señal "Mis
>   cotizaciones activas" cuenta también las aprobadas; quitar un adjunto lo
>   borra de inmediato; la verificación pública marca vencido también cuando el
>   contrato vence por fecha; la carga de piezas por CSV ya no exige precio (lo
>   pone Finanzas); el documento de arquitectura describe el sistema real.

## [Segunda ola de la auditoría UX: los proyectos de fondo] — 2026-09-28

> Mismo día, después de desplegar los 31 P0 y los quick wins, se ejecutaron
> los proyectos P2 de `docs/AUDITORIA_UX_2026-09-28.md` §7 (`6001797..`):
>
> - **El cliente responde desde el enlace.** La cotización pública tiene
>   "¿Aceptas esta cotización?": nombre, comentario y listo. Una Cloud Function
>   valida el token del enlace, exige que esté enviada y vigente, deja el mismo
>   rastro que "Respuesta del cliente" y le avisa al vendedor. Además la lista
>   busca en el servidor por tokens (con rango de fechas) y los KPIs cuentan
>   todo el histórico, no "las N cargadas".
> - **El lote PoC viaja dentro del app.** Ventas pulsa "Enviar a recepción";
>   recepción ve la cola "Lotes preparados por ventas" en Nuevo lote, con
>   "Cargar" (misma cascada que el archivo) y "Descartar" con motivo; el home
>   avisa "Lotes PoC por cargar". Se acabó el JSON por WhatsApp.
> - **Órdenes viejas se encuentran.** "hospi" o "202609" ya encuentran; hay
>   rango de fechas combinable con el estado y "hay más" con Cargar más. Una
>   sola captura de equipos (nuevo-batch absorbió agregar-equipo), el contrato
>   de una ENTRADA se corrige desde editar-orden, y las fotos son una sola
>   galería por orden con etiqueta de serial.
> - **Una sola casa para los equipos.** La página avanzada de equipos es ahora
>   una pestaña del espacio Almacén; los lotes tienen barra, Detener y reporte;
>   Asignar imprime la lista por serial y verifica por escaneo antes de "Listo
>   para programar" (con sustituto del mismo modelo si el radio no aparece);
>   dañados y con condición ya no cuentan como disponibles; las piezas tienen
>   kardex y sus precios solo se editan en Finanzas.
> - **El Centro en 17 archivos.** `clientes-centro.js` (7,772 líneas) quedó
>   partido por secciones sin cambiar lógica; "le toca a" es un dato y no una
>   expresión regular sobre el texto; la línea de tiempo del contrato llega
>   hasta Programación y Entrega; los documentos del cliente viven en la ficha
>   y el formulario viejo desapareció.
> - **Shell.** El home tiene rail; un solo canon de botón con alias; los tres
>   pickers comparten núcleo; la firma pública usa el mismo lienzo; el buscador
>   global consulta por tokens y recuerda los últimos 8 abiertos. Las 11
>   pruebas que llevaban meses en rojo por la migración a Vite leen los entries.
> - **Decisiones de Alberto:** contabilidad ve Contratos desde el home; el
>   vendedor ya no ve "Nueva orden"; cada quien guarda cargo y teléfono de su
>   firma de correo.
>
> Por correr después del deploy: los backfills de tokens de búsqueda
> (`functions/scripts/backfill-cotizaciones-search-tokens.js` y
> `backfill-ordenes-search-tokens.js`, dry-run y luego `--apply`).

## [Auditoría UX de ingeniería industrial: 31 datos falsos y callejones cerrados en un día] — 2026-09-28

> Segunda auditoría UX/UI completa del app (`docs/AUDITORIA_UX_2026-09-28.md`),
> esta vez con lente de ingeniería industrial: para qué sirve cada pantalla,
> cuántas interacciones cuesta cada tarea y qué entiende alguien nuevo. Desde
> agosto el sistema cambió de piel (cero diálogos nativos, Ctrl+K en 62
> páginas, renovación de 22 a 5 clicks), así que la fricción de hoy ya no eran
> botones muertos: eran **números que mienten, nombres que no coinciden y
> caminos sin salida**. Los 31 P0 y ~90 quick wins se ejecutaron el mismo día,
> un commit por módulo (`f668b56..a93a04d`). Lo más visible:
>
> - **Datos falsos corregidos.** Los 4 KPI del panel admin y 3 chequeos de
>   Operación e Integridad usaban estados que no existen (`'COMPLETADA'`,
>   `'ENTREGADA'`): "Órdenes abiertas" contaba solo POR ASIGNAR y "entregadas
>   sin firma" siempre salía en verde. El reporte de pendientes omitía toda
>   orden creada en la app (ordenaba por un campo que solo escribía el
>   importador). Existencias no contaba los "no retirados". Una renovación
>   aprobada pero sin firmar ya marcaba "renovado ✓" a sus orígenes. El rechazo
>   del gerente a una cotización quedaba como "el cliente declinó" y bajaba la
>   tasa de cierre del vendedor. La verificación pública certificaba "Contrato
>   válido y activo" sin mirar el estado: un anulado se certificaba como vigente.
> - **Pérdida de datos cerrada.** El formulario viejo de cliente borraba los
>   correos de firma y acuses, las etiquetas y reactivaba al cliente al guardar.
>   El importador de órdenes mandaba los equipos a una orden fantasma y pisaba
>   firmas y QC. Las 6 acciones que crean gestiones no tenían candado: dos clicks
>   eran dos expedientes y dos correos. Ahora hay un candado único (`withBusy`)
>   en gestiones, aprobaciones, asignar técnico, enviar cotización, edición
>   masiva de PoC y masivas de clientes.
> - **Callejones y textos que mentían.** Bodega recibía "regístrelo en
>   Descartados" (sin alta) y "abre un cambio de serial desde la ficha del
>   cliente" (sin tener el módulo); "Registro (Ventas) · Carga rápida" no
>   registraba nada; "seriales consecutivos" no lo eran; "+ Grupo" no existía;
>   "Ver como" estaba roto; cerrar sesión desde /contratos/ o /admin/ daba 404;
>   Ctrl+F en el home te mandaba a la firma de correo.
> - **Un nombre y un color por estado.** En Órdenes "POR ASIGNAR" se lee "Por
>   recibir" y "RECIBIDO" "Por asignar" (los datos no cambian); "Listo (falta
>   QC)" / "Listo para entregar"; ANULADA en gris con chip. En cotizaciones el
>   éxito ya es verde ("Aceptada") y no gris. En el pool "Cuarentena" se llama
>   "Devuelto · por inspeccionar" en todas partes, "Condición" es "Tipo" y la
>   palabra "pool" salió de la pantalla. "Base PoC" y "Preparar lote (Ventas)"
>   se llaman igual en el home, el rail y el título. El app se llama
>   "Plataforma"; "Centro de gestión" queda para el módulo.
> - **Menos interacciones donde más se repite.** "Guardar y siguiente" y
>   "Marcar todos" en la intervención; "Guardar y recibir" al cargar equipos;
>   "firmó en papel" arriba del bloque de firma (7 de cada 10 entregas);
>   guardar una cotización en política aterriza con el envío abierto; el DV se
>   calcula solo; Enter avanza de casilla con el lector de barras (−19 por
>   contrato de 20); "Corregir serial" en la ficha de Almacén (4 en vez de 8);
>   ±N con motivo en piezas (2 en vez de 10 clicks); cierre de comisiones en
>   lote; la tablet prellena nombre y cédula.
> - **Bloqueos que faltaban.** No se manda a firmar un contrato mientras bodega
>   no asigne los seriales (el Anexo A salía vacío); subir el firmado y aprobar
>   una terminación confirman con consecuencias; los radios descartados en QC
>   ya no vuelven a bodega ni al estante; "Inspección OK" en lote no salta al
>   taller; el Customer de QuickBooks es 1 a 1.
> - **Rules y trazabilidad.** `empresa/*` solo lo escribe administración (salvo
>   facturacion_config e IPs); `poc_devices` solo lo crean admin y recepción;
>   bodega registra descartes; nueva colección `admin_audit` con el antes/después
>   de configuración, fusiones y migraciones (la fusión de duplicados ya no es
>   "reversible" de mentira: guarda los valores previos).
> - **Limpieza.** `public/tools/` (8 páginas que con `vite` escribían en
>   producción sin rol) y ~2,440 líneas del módulo viejo de contratos con sus
>   tests. Las tarjetas del home salen del catálogo único.
>
> Quedaron abiertas seis decisiones de negocio (contabilidad sin Contratos,
> "Alquiler" por defecto, vendedor con "Nueva orden", cargo/teléfono propios,
> descripciones de rol, "Ejecutivo de Ventas" impreso) y los proyectos P2 de la
> sección 7 del informe.

## [El equipo devuelto sigue estando en POC — ahora como ficha cerrada] — 2026-09-16

> Brenda: *"cuando posteriormente voy a buscar los seriales en PoC para
> enviárselos al Sr. Mariche para su desconexión, me he encontrado con que
> algunos seriales ya no aparecen"*. Los casos: HASDAY (1 radio), Inst. Alberto
> Einstein (2), AB SECURITY (1, con captura del antes y el después).
>
> No era un borrado accidental: desde el 2026-09-09 la devolución **cierra** la
> ficha de POC del radio que volvió, que es lo que destrancó a recepción
> (Arraiján: 20 radios de un evento trancados por 3 fichas del evento anterior).
> Lo que estaba mal era lo demás: cerrar hacía **desaparecer** la ficha de la
> pantalla, y de paso le borraba el SIM y el operador — justo el dato con el que
> se pide la desconexión del airtime. Después del cierre no quedaba de dónde
> sacarlo.
>
> - **Cerrar ya no es desaparecer.** La ficha cerrada guarda la foto de lo que
>   tenía (SIM, teléfono, operador), con el motivo y **la orden de devolución**
>   que la cerró.
> - **"Incluir cerradas"** en la barra de filtros de POC: la búsqueda también
>   trae los equipos que el cliente ya devolvió, con su SIM viejo a la vista y
>   una etiqueta *Cerrada 15/09/2026 · DEVOLUCIÓN 2026091508*. Son de consulta:
>   no se editan ni se borran, solo se pueden **reabrir** si se cerraron por error.
> - **El "No se encontraron resultados" ahora avisa.** Si el serial que se buscó
>   existe pero está cerrado, el resumen lo dice —*"hay 1 ficha cerrada (equipo
>   devuelto)"*— con un botón para verla. Ya no hay que adivinar si el equipo
>   nunca estuvo en POC o si es que lo devolvieron.
> - **Y la propia orden de devolución lo trae**: al recibir cada unidad, su
>   ficha de POC queda en la orden — bloque *"Desconexión del airtime — datos
>   de POC"* con **Unit ID y nombre del radio**, que es con lo que el proveedor
>   desconecta, y un botón **Copiar para desconexión** que deja la lista lista
>   para pegar en el correo. Ya no hay que ir a POC a capturar pantallas ANTES
>   de recibir, con el cliente en el mostrador. El SIM y el operador no van ahí:
>   viven en la ficha cerrada, que es su lugar.
> - **Se recuperó lo ya perdido**: 1,169 fichas cerradas antes de hoy volvieron
>   a tener su foto de cierre (958 con SIM) reconstruida desde `poc_logs`, y
>   las 6 devoluciones ya hechas (HASDAY, Einstein, AB SECURITY, Tocumen, Club
>   Unión, Importadora Centroamericana) quedaron con sus datos de POC dentro de
>   la orden.
> - Se sigue pagando solo lo que se usa: el histórico (~1,800 fichas) se lee
>   únicamente al prender el toggle o cuando una búsqueda quedó en cero.

## [Cerrar una cotización por "otro motivo", con el motivo escrito] — 2026-09-16

> "Cerrar cotización" solo tenía dos salidas: **Convertida** o **Rechazada**. El
> caso más común no era ninguna de las dos — *se va a hacer otra cotización con
> otra cantidad de equipos* — y el vendedor no tenía más remedio que marcar
> "Rechazada". Una mentira que además costaba caro: esa cotización entraba como
> oportunidad **perdida** en la tasa de cierre, y la que la reemplazaba entraba
> como una oportunidad nueva. La misma venta castigaba dos veces al vendedor.
>
> - **Tercera salida: "Otro motivo"**, que pide el motivo en palabras del
>   vendedor y no cierra la hoja sin texto ("Se rehace con 12 radios en vez de
>   20"). El motivo queda en el **historial** de la cotización y en el tooltip
>   del chip del listado — no hay que abrirla para saber qué pasó.
> - Estado nuevo **`descartada`**, gris a propósito: ni ganada ni perdida. **No
>   cuenta como oportunidad** en la tasa de cierre, y en el tablero de
>   operación se cuenta aparte de las rechazadas. Desde ahí se puede devolver a
>   borrador, o duplicarla — que es el camino real del "se rehace".
> - Disponible **en los dos lados**: el botón "Cerrar cotización" del detalle y
>   la banderita de la fila del listado usan la misma hoja, y ahora también el
>   mismo sellado de campos (`CotState.patchCierre`) — antes cada pantalla
>   estampaba los suyos por su cuenta.
> - De paso: la hoja **reventaba** al abrirse (`esc is not defined`) en cuanto
>   se le pasaba el importe como texto, o sea siempre que se abría desde el
>   detalle. Nadie podía cerrar una cotización desde ahí.

## [El taller avisa desde la fila del radio que un serial no sirve] — 2026-09-16

> Zuleika, sobre el caso R. SMITH ALTA PLAZA: *"en este tipo de caso donde hay
> cambio de seriales, debería ser solicitado directamente por Taller desde el
> momento en que se determina la necesidad del cambio, quizás en la intervención
> del técnico"*.
>
> Tiene razón, y es la raíz del caso. Los radios **no se podían programar por su
> versión**. Quien lo ve es el técnico, con el radio delante y la orden abierta
> — pero no tenía dónde decirlo. Así que la orden se cerró con esos seriales,
> recepción los dio por entregados, y para cuando se quiso cambiarlos los radios
> ya figuraban con el cliente: el sistema los daba por **no disponibles** y la
> única salida fue abrir un demo nuevo.
>
> La corrección de bodega arregla el desastre *después*; esto lo evita *antes*.
>
> - **Un botón en la fila del radio**, al lado de "proponer reemplazo" y con el
>   mismo molde: el técnico marca cuál no sirve y por qué, arrancando con lo que
>   ya escribió en la intervención. Solo en órdenes que salieron de una gestión
>   — es a ella a la que se le corrige el serial.
> - **No es un reemplazo, y el texto lo dice.** El reemplazo es para el radio
>   *del cliente* que se dañó, y abre una devolución para ir a buscarlo. Aquí el
>   radio nunca salió: simplemente se va otro en su lugar.
> - **El técnico dice cuál no; bodega elige cuál sí.** Las reglas lo sostienen:
>   el taller solo puede tocar la marca — ni los seriales asignados, ni el
>   estado, ni el cierre.
> - **El aviso a bodega lleva el enlace directo al modo corrección**, y no se
>   repite en cada escritura del expediente: solo se avisa de las marcas nuevas.
>   La marca se limpia sola cuando bodega corrige ese serial, y solo ese — otro
>   radio marcado sigue esperando su cambio.
> - En el modo corrección las filas marcadas van con **su motivo y quién avisó**.
>   Es lo que le contesta a bodega *"¿y cuál cambio?"* sin ir a leer el
>   expediente, y el banner lo dice aunque entre por la cola y no por el correo.
> - **Las tres fichas fantasma de R. SMITH quedaron borradas**
>   (`18607A05001`, `18607A0500123`, `18607A05123`): las había creado el camino
>   viejo al probarlo. El script comprueba antes que nadie las cite y no borra la
>   que aparezca en algún lado. La flota del cliente vuelve a 10 equipos reales.

## [Bodega puede corregir los seriales de una gestión sin anularla] — 2026-09-16

> Alberto: *"también debe haber un camino para corregir las gestiones, por
> ejemplo una gestión de aumento o reemplazo"*.
>
> No lo había. En cuanto bodega completa la asignación de un aumento, un demo o
> un reemplazo, **la OS de programación sale sola y con ella el expediente deja
> de ser editable**. Un serial mal tecleado, un radio cambiado en el mostrador o
> la decisión de mandar otros radios obligaban a **anular la gestión entera** y
> rehacerla — la vuelta larga que tuvo que dar el caso R. SMITH ALTA PLAZA.
>
> Y la otra puerta, la que la gente sí encontraba, era peor: **editar el serial
> dentro de la orden** cambiaba la orden, dejaba la gestión diciendo el serial
> viejo y hacía que el pool **diera de alta una ficha por contacto**. Un dedazo
> creaba un equipo inventado — de ahí salieron las tres fichas fantasma de
> R. SMITH (`18607A05001`, `18607A0500123`, `18607A05123`).
>
> - **"Corregir seriales…"** en el menú del expediente, que lleva a
>   *Almacén · Asignar* en modo corrección: bodega es quien tiene el radio en la
>   mano. Una fila por serial —el que está puesto arriba, el correcto abajo— con
>   la misma política dura de siempre.
> - **Bodega solo deja el pedido**; aplicarlo es del trigger, que lo consume en
>   una transacción. El navegador no toca tres sitios a la vez: si se cae a la
>   mitad, queda medio corregido y nadie sabe dónde.
> - **Regla de oro: el que entra toma el lugar exacto del que sale** — hereda su
>   estado, su asignación y su orden. Así no hay que enumerar casos (en taller,
>   asignado, con el cliente) ni adivinar a dónde va cada uno.
> - **El que sale vuelve al estante**, y solo se marca *verificar físicamente*
>   si la gestión ya se había entregado. Si nunca salió, estaba en bodega y ahí
>   sigue: marcarlo sería ruido.
> - **Llega a todas las órdenes de la gestión**, no solo a la de programación:
>   una devolución que espera el serial viejo deja al cliente devolviendo un
>   radio que el sistema no reconoce, y el check-in cae en cuarentena.
> - **La puerta vieja se cierra donde importa**: editar el serial de una orden
>   que nació de una gestión ahora explica y manda al expediente. En órdenes
>   sueltas (entrada, visita, programación manual) sigue igual.
> - Solo administración e inventario, y solo **hasta que la gestión cierre**:
>   después ya alimentó devoluciones y facturación.
> - Probado contra el emulador (`test-emulator/correccion-gestion.js`) con demo
>   entregado, aumento sin entregar, política dura e idempotencia. Al escribir la
>   prueba de reglas salió una trampa que vale anotar: **escribir el mismo valor
>   deja el diff vacío y `hasOnly()` lo acepta en cualquier predicado** — la
>   prueba pasa por una razón que no es la que se está probando.

## [Corregir un serial mal registrado vuelve a tener puerta, ahora como gestión] — 2026-09-15

> Alberto: *"verifica qué pasó con la opción de solicitar cambio de serial que
> teníamos en el módulo de contratos viejos"* → *"modélalo como una gestión
> mejor"*.
>
> Pasó que se quedó **sin puerta**. La opción nació el 2026-07-01 en el menú de
> la lista de contratos y el 2026-09-09, cuando */contratos/* pasó a ser archivo
> de solo lectura, se fue con las otras 13 acciones — pero al Centro **nunca
> llegó**. El modal seguía en el repo (hasta recibió mejoras el 8-sep, un día
> antes de quedar desconectado) y ninguna página lo cargaba.
>
> Lo engañoso es que **media tubería seguía viva**: las reglas, el trigger
> `onSerialCambio`, el modo reemplazo de bodega y la cola de inventario. Salida
> abierta, entrada tapiada. Y la página de seriales seguía mandando a la gente
> a *"la lista de Contratos → Solicitar cambio de serial"*, una puerta que ya no
> existía.
>
> - **Es una gestión del cliente** (`cambio_serial`, prefijo **GC** — la Ola 5
>   que el plan dejaba pendiente), no un modal colgado del contrato. Con eso
>   hereda expediente, bitácora, edición, anulación y archivo, y deja de exigir
>   que el contrato esté en *aprobado*: la ventana la define el equipo, no el
>   papel.
> - **Centro › Nueva gestión › "Corregir un serial mal registrado"**, sobre la
>   flota del cliente. Va **directo a bodega, sin aprobación**: corregir un typo
>   no saca equipo del estante ni cambia la facturación, y hacerlo esperar una
>   firma es trancar el trámite corto con el largo.
> - **El serial real se puede proponer al abrirla.** Recepción muchas veces ya
>   lo sabe (el caso CDP fue *"este serial no es el de la factura 10317"*);
>   bodega lo verifica contra el radio en vez de empezar de cero.
> - **Almacén · Asignar sin picklist y sin "tomar del estante"**, con el banner
>   diciendo que **no hay nada que sacar**. Si esto se lee como un reemplazo,
>   alguien sale a buscar un radio que ya está con el cliente.
> - **Se aplica sola.** Al confirmarse, el trigger reescribe la fila de seriales
>   del contrato y deja que `onSerialWrite` haga el intercambio de siempre: el
>   serial equivocado vuelve al estante marcado *verificar físicamente* y el
>   real queda con el cliente. Avisa la corrección a activaciones y la gestión
>   cierra sola. Un solo dueño del camino pool←contrato.
> - **Candado de cliente en el trigger**: el `contrato_doc_id` viaja en el ítem,
>   o sea que lo escribe el navegador. Sin comprobarlo, una gestión mal armada
>   le cambiaría los seriales al contrato de otro cliente en silencio.
> - **Canal viejo cerrado.** La única solicitud que quedaba colgada (CDP
>   HOLDINGS, duplicada de una que ya se había resuelto 26314A1691 → 26314A1687)
>   se anuló con `scripts/cerrar-cambios-serial-viejos.js`, que **avisa en vez
>   de barrer** si el contrato todavía lista el serial que se pedía cambiar.
>   Corregidos los tres avisos que mandaban a la puerta que ya no existe.
> - Probado contra el emulador (`test-emulator/cambio-serial.js` y
>   `cambio-serial-rules.js`). Valió la pena: el harness destapó que el trigger
>   descartaba `cambio_serial` en la primera línea.

## [El radio vendido también entra al contrato de su dueño] — 2026-09-15

> Solís: *"estos radios 25219A0944, 24708A1192 los amarré con la factura 10762,
> le envié las series a Brenda para la orden ya que en el contrato cuando lo
> abro en facturación pendiente sale acceso restringido"*.
>
> JEAN SIMANCAS compró dos PNC360S-R **y además** contrató la frecuencia: el
> contrato `SERV20260911-01` los lista con modalidad **propio** a $15+ITBMS cada
> uno. Bodega hizo bien su parte —registró la venta con la factura 10762— y con
> eso mismo se trancó: la política dura de *Almacén · Asignar* exige que el
> serial esté **en bodega**, un radio `vendido` cae como `ocupado`, y el panel de
> bloqueo **solo ofrece "Volver a editar"** (el *"Asignar de todos modos"* existe
> nada más para el caso *modelo distinto*). La única excepción prevista pedía
> renovación o reemplazo, y este contrato es *Nuevo*.
>
> Lo peor no era el candado sino que no había marcha atrás: **`vendido` no tenía
> ninguna acción en la ficha del equipo**. Un número de factura mal tecleado
> dejaba el radio congelado para siempre.
>
> - **El dueño puede poner su radio en su contrato**: `permitirContrato` deja
>   pasar una unidad `vendido` del **mismo cliente** sin exigir que el contrato
>   sea renovación — comprar el equipo y pagar la frecuencia es la promo que se
>   vende, y pasa en contratos nuevos. El dueño se reconoce por `asignacion` o
>   por `venta.cliente_id`. Para el resto de los `ocupado` el candado sigue igual.
> - **Anular venta → bodega** (`EquiposPoolService.anularVenta`, acción nueva en
>   la ficha para admin e inventario): el radio vuelve al estante, deja de ser
>   del cliente y se le borra la factura equivocada. El kardex conserva el número
>   anulado y el motivo.
> - Caso cerrado a mano: los dos seriales quedaron asignados al contrato
>   (`asignado_contrato`, propiedad *del cliente*, factura 10762 intacta) y su
>   orden de programación 2026091404 ya los espera.
> - **JEAN SIMANCAS estaba duplicado**: la ficha completa (RUC 8-147-389) tenía
>   el contrato; una ficha pelada del 8-sep tenía las ventas. Fusionadas — con lo
>   que *Admin · Clientes duplicados* no cubre: `equipos_pool.asignacion` y
>   `equipos_pool.venta`.
> - Lo de *"acceso restringido"* **no es un error**: */facturacion/bandeja.html*
>   es de administración, recepción y contabilidad (need-to-know). Bodega no
>   tiene nada que hacer ahí.

## [Anular el contrato resuelve también sus órdenes de servicio] — 2026-09-15

> Alberto, al revisar las órdenes que quedaban trancadas: *"si el contrato se
> anuló, la orden se debería anular también, verifica por qué no se anularía"*.
>
> **No se anulaba porque nadie la tocaba.** El trigger de la anulación cerraba la
> facturación, resolvía el pool y abría la devolución, pero no miraba
> `ordenes_de_servicio` por ningún lado. El contrato moría y su orden seguía viva
> en la bandeja para siempre — y desde el candado de firma de la entrega
> (2026-09-03) ya ni podía entregarse: un contrato anulado no está firmado ni
> activo, así que la única salida era el override de admin. Medido: **24 órdenes
> colgaban de un contrato anulado**, 4 todavía vivas — tres COMPLETADAS con 15,
> 10 y 1 radio esperando una entrega imposible desde julio y agosto, con los
> radios en taller o en bodega, no con el cliente.
>
> **Tres salidas, no dos.** La versión obvia —"contrato anulado, orden anulada"—
> se probó contra los 4 casos reales y habría destrozado 3: en los tres el cliente
> SÍ tenía un contrato nuevo, ese contrato nuevo **no tenía orden propia**, y la
> orden vieja era la única que llevaba el trabajo. Anularlas habría tirado a la
> basura 26 radios ya preparados.
>
> - **Sustitución con sustituto declarado → se REPUNTA** al contrato nuevo: el
>   papel se rehizo, el trabajo es el mismo y los seriales ya se traspasaron.
> - **Sin sustituto y sin un solo serial → ANULADA.** No hay nada que perder.
> - **Sin sustituto pero con equipos preparados → se SEÑALA.** El estado no se
>   toca; la orden queda con el aviso encima y el correo de la anulación se lo
>   dice a Recepción por número y con el conteo de radios, para que una persona
>   decida. Adivinar cuesta caro en las dos direcciones: anular tira trabajo,
>   callarse lo vuelve fantasma.
>
> Lo ya entregado o cerrado no se toca nunca, y se **cierra, no se borra**.
> `ANULADA` pasa a ser un estado canónico y entra en los terminales de
> **Admin · Operación**, donde se contaba como *"sin asignar"*.
>
> Y el callejón sin salida que quedaba en pantalla: el modal de entrega de una
> orden con contrato anulado decía *"falta la firma"* y ofrecía **mandar a firmar
> un contrato anulado**. Ahora dice que el contrato está anulado, con su motivo, y
> cuáles son las dos salidas reales.
>
> **Segunda vuelta — la salida la maneja una persona, no solo el trigger.**
> Alberto: *"en caso se anula el contrato por cambio de serial o que en verdad el
> contrato no va a proceder, debe haber una forma en el sistema de destrabar
> estas órdenes"*. Se revisaron los cinco caminos existentes y **ninguno servía**:
> *Editar orden* (que sí cambia el contrato) solo abre en POR ASIGNAR y las
> trancadas están en COMPLETADO; *Eliminar orden* borra en vez de cerrar;
> *CERRADA (SIN RETIRAR)* mentiría diciendo que el cliente no vino a buscar unos
> radios que ni contrato tienen; *Entregar sin firma (admin)* entrega bajo un
> contrato muerto y deja al pool jurando que el cliente los tiene; y `ANULADA` no
> la permitía `ordenTransicionLegal` — no existía en la UI y el pool ni se
> enteraba.
>
> - **Las dos puertas**, mismo patrón que la válvula de casos viejos: aquí no hay
>   un botón de *cerrar*, hay dos caminos y hay que elegir. *"El papel se rehizo"*
>   → la orden **pasa al contrato nuevo** (picker de los contratos vivos del
>   cliente), sin tocar el estado: el trabajo es el mismo y la entrega sale por el
>   camino normal. *"El contrato no va a proceder"* → **ANULADA con motivo**, y
>   los radios que nunca salieron **vuelven a bodega** — sin quitarle al cliente
>   uno ya entregado en una tanda, ni tocar uno ya reasignado a otra orden.
>   Vive en el ⋯ de la fila y en el modal de entrega. Admin y recepción.
> - **El Centro lo recuerda donde el dato por fin existe.** Al anular casi nunca
>   se sabe cuál será el contrato nuevo (se anula primero y se rehace después, por
>   eso el sustituto del modal es opcional), así que el trigger no puede repuntar
>   solo. La cola *Ahora* de la ficha del cliente saca la orden con su conteo de
>   radios y el CTA lleva a la orden, donde viven las dos puertas — la decisión no
>   se duplica en dos pantallas. Sin índice ni query nueva.
> - Los deep-links usan `?ids=` y no `?orden=`: estas órdenes son de julio y
>   agosto, y la bandeja carga las 40 más recientes — `?orden=` solo filtra lo ya
>   cargado y la persona aterrizaría en una lista vacía.
> - **La fila avisa.** *"¿Le va a aparecer alguna señal en la orden para que sepa
>   que tiene que gestionar la anulación?"* — no: la señal vivía dentro del ⋯, que
>   hay que abrir para verlo, y la fila seguía ofreciendo **Entregar** como si nada.
>   Ahora **"Resolver contrato" sustituye a "Entregar"**: no es un aviso decorativo
>   al lado, es que la siguiente acción de esa orden dejó de ser entregar, y
>   ofrecer un botón que el candado va a denegar igual solo manda a la persona a
>   chocar con un modal. En POR ASIGNAR y ASIGNADO sale *junto* al botón del flujo
>   — la orden sí puede avanzar, pero es trabajo que no se podrá entregar hasta
>   resolver el papel. Sin chip ni color nuevo (el estado sigue siendo la única voz
>   de color): usa el amarillo que ya significa *"esto te está esperando"*. Solo a
>   admin y recepción; al técnico no se le pinta una acción que no puede hacer.

## [El contrato de REEMPLAZO no lleva firma del cliente — y el DEMO tampoco] — 2026-09-15

> Brenda: *"En esta orden aparece que el contrato de reemplazo aún no ha sido
> firmado y, por esta razón, no permite realizar la entrega… en total son 3
> radios que fueron reemplazados y los tres fueron entregados al cliente por la
> vendedora el 04 de septiembre… los equipos no continúen apareciendo como si
> todavía estuvieran en la empresa, cuando en realidad ya se encuentran en poder
> del cliente"* (MACELLO, S.A., OS 2026090310). La orden hermana —la 2026090306,
> del mismo cliente y el mismo día— sí salió, y esa diferencia era todo el
> síntoma: su REEMP estaba firmado por casualidad.
>
> **Un reemplazo no pacta nada.** No hay precio nuevo, ni plazo nuevo, ni
> obligación nueva: sustituye una unidad por otra bajo el contrato que el cliente
> YA firmó. Por eso **79 de los 82 REEMP del sistema están sin firmar** — esa es
> su forma normal, no un pendiente. El candado de firma de la entrega
> (2026-09-03, requerimiento de Zuleika) no miraba el tipo de contrato y tenía
> **4 órdenes vivas trancadas con 33 radios**, la de MIDES desde el 21 de julio
> con 30 equipos — radios que el sistema seguía contando como si estuvieran en la
> empresa.
>
> Y firmarlo tampoco era inocuo: la firma **activa** el contrato, y una
> activación le crea un aviso de facturación con su comisión — un cobro que
> nadie pactó por unos radios que solo cambiaron de número de serie.
>
> - **Un solo predicado**, `js/domain/contratoFirma.js` con su espejo en
>   `functions/src/domain/contratoFirma.js` y en `firestore.rules`: *¿este
>   contrato lleva firma del cliente?* El tipo sale del **documento**, no del
>   prefijo del número — hay un reemplazo numerado `ALQ20251024-01`.
> - **La entrega sale**: `contratoFirmadoParaEntregar()` en rules y su espejo del
>   navegador (`ordenes-flujo`) eximen al reemplazo. El resto del candado no se
>   toca: un alquiler sin firmar sigue sin entregarse.
> - **El Centro deja de pedir la firma**: la cola *Ahora* pide la **entrega** del
>   reemplazo; su trámite se cierra cuando los equipos se entregan (antes se
>   quedaba para siempre en *"Esperando firma"*); la línea de tiempo pinta
>   aprobación → programación → entrega en vez de dos pasos que nunca iba a dar;
>   y ya no se ofrece *Enviar para firma* ni *Subir el contrato firmado*, con
>   candado en las dos acciones y no solo el botón escondido. *Retirar el enlace
>   de firma* se queda: si a uno se le mandó por error, hay que poder retirarlo.
> - **El correo al vendedor** de un reemplazo aprobado dice que sigue la
>   **entrega**. Ese mismo correo (*"APROBADO — sigue la firma del cliente"*) era
>   el que mandaba a la vendedora a perseguir una firma que no existía.
> - El documento del contrato deja de avisar *"aprobado pero aún sin la firma
>   del cliente"* sobre un papel que está completo.
>
> **Segunda vuelta — el DEMO.** Al repasar el resto de los tipos (*"verifica si
> alguna otra gestión no lleva firma y requiere el mismo arreglo, como demo y
> similares"*) apareció el mismo cuadro, y peor: **14 de 14 demos entregados
> nunca se firmaron**, ninguno llega jamás a `activo`, y **el sistema ya se
> contradecía solo** — un demo creado como *gestión* no tiene paso de firma, pero
> el mismo demo creado como *contrato* exigía la firma para entregar, con 14
> órdenes vivas trancadas por esa contradicción. El demo se exime igual que el
> reemplazo: es un préstamo de evaluación y su custodia la documentan la nota de
> entrega y el retorno.
>
> El **temporal se queda pidiendo firma**: es un alquiler de evento con precio (2
> de 4 entregados sí están firmados) y ahí la firma sí documenta la custodia. Va
> al harness de reglas como control negativo para que la exención no se derrame.
>
> En **gestiones no había nada que arreglar**: solo el `aumento` lleva paso de
> firma y es el único que mira `anexoFirmadoParaEntregar()`; reemplazo, demo y
> baja no lo tienen, y las órdenes que nacen de una gestión demo salen con
> `contrato.aplica: false`, así que el candado del contrato ni las mira.

## [La intervención se puede LEER sin poder editarla] — 2026-09-10

> Solangel (jefatura de taller): *"no tengo acceso para visualizar las fotos ni
> una vista previa de la información que los muchachos cargan en el apartado de
> Intervenciones… con contar con la opción de visualizar la información, ver las
> fotografías y descargarlas, sería suficiente. No es necesario que tenga
> permisos de edición"*. El modal de intervención estaba abierto solo a técnico,
> técnico operativo, recepción y admin: su rol (`jefe_taller`) recibía un toast
> **"Sin permisos para editar"** y ahí se acababa. Las fotos del descarte
> (humedad, golpes) —justo lo que ella adjunta a la cotización del cliente— no
> se veían por ningún lado, y en móvil el ojo de la tarjeta solo mostraba el
> texto pelado.
>
> - **Ficha de la intervención en solo lectura** (`verIntervencionEquipo`): la
>   misma información del modal del técnico —texto con su firma y fecha,
>   descarte con motivo, condición particular, materiales registrados (incluidos
>   los de fuera de catálogo) y las fotos— sin un solo control que escriba.
>   Sello *"solo lectura"* en el encabezado y navegación **Equipo N de M** para
>   recorrer la orden sin cerrar y volver a abrir.
> - **Quien no puede editar entra donde antes rebotaba**: el botón de
>   intervención de la fila (escritorio) y de la tarjeta (móvil) abren la ficha
>   en vez de mostrar el toast. El badge de fotos de la columna SERIE, que era
>   el único indicio de que había fotos, ahora es un botón que abre la misma
>   ficha.
> - **Descargar las fotos**: botón *Descargar* en el visor y *Descargar las N
>   fotos* en la ficha. Se bajan como blob con nombre legible
>   (`serial_fecha.jpg`) porque la URL de Storage es cross-origin y un
>   `<a download>` a secas solo las abre en otra pestaña; si el fetch falla, se
>   abre la imagen como último recurso. *Copiar la información* deja el texto,
>   el motivo del descarte y los materiales listos para pegar en la cotización.
> - El visor de fotos se sube por encima de la hoja (z 10050) y **Escape cierra
>   el visor, no la ficha de abajo**. En solo lectura no aparece *Eliminar*
>   aunque el rol pudiera borrar: la ficha no está editando nada.
> - **Kit:** en el teléfono la hoja de `Modal.sheet` salía con su ancho de
>   escritorio y se cortaba por la derecha — el ancho lo escribe como estilo
>   *inline* y le ganaba a la media query. `max-width: 100% !important` a ≤768px
>   (aplica a TODAS las hojas del kit, no solo a esta).

## [El reemplazo lo aprueba administración — y sigue sin firma del cliente] — 2026-09-10

> Alberto: *"la gestión de reemplazo no debe llevar firma de cliente y sí debe
> llevar aprobación de ventas, parece que ese paso se está saltando"*. Se
> estaba saltando: el wizard del Centro solo mandaba a aprobación la
> **excepción** (equipo propio del cliente y sin garantía vigente). Todo lo
> demás —que es la mayoría, alquiler— nacía en `pendiente_bodega` y el trigger
> le escribía al estante de una vez, así que administración se enteraba del reemplazo
> con el radio ya asignado y la devolución del saliente en marcha. El único
> camino que sí pasaba por administración era la propuesta del taller.
>
> **Cómo se llama en pantalla** (Alberto, mismo día): *"ventas no es el vendedor,
> ventas es admin realmente... el correo ventas le llega a los admin de la
> empresa, solo tiene el nombre ventas"*. `ventas@cecomunica.com` es la
> dirección del buzón; los rótulos dicen **administración**, porque a un
> vendedor "aprobación de ventas" le suena a que se la aprueba él mismo. Se
> corrigieron también los textos del camino del taller, que arrastraban el
> mismo nombre desde el 2026-09-09.
>
> - **Todo reemplazo nace en `pendiente_aprobacion`**, con `aprobacion.motivo`
>   diciendo si es un reemplazo normal o la excepción. El candado ya no vive
>   solo en el wizard: `reemplazoNaceEnAprobacion()` en las reglas rebota un
>   reemplazo creado en cualquier otro estado, venga de quien venga. El demo
>   sigue entrando derecho por bodega — no saca nada del contrato del cliente.
> - **La firma no se toca: el reemplazo no la lleva.** No hay anexo que firmar
>   (el contrato no cambia, se sustituye una unidad por otra). Ya era así en
>   los tres sitios que mandan —`CIERRE_POR_TIPO`, `CIERRE_DEFS` y el menú de
>   acciones—; ahora hay guardias que lo congelan para que la aprobación nueva
>   no arrastre la firma con ella.
> - **El correo dice qué se está aprobando**: quién lo pidió, cuántos
>   radios y una columna *"Sale por"* (Alquiler · Propio en garantía · Propio
>   SIN garantía) por serial. El párrafo de excepción sale solo cuando la hay,
>   y el vendedor va en copia. Antes el correo afirmaba "propios sin garantía"
>   sin mirar el dato — mismo vicio del caso GA20260909-03.
> - **La aprobación se ve en el expediente**: paso "Aprobación" (Administración) al
>   frente del checklist y `cierre.aprobacion` estampado al aprobar. Los
>   reemplazos viejos no estrenan un paso pendiente para siempre: sin
>   `aprobacion.requiere` no se pinta, y si el flag no está pero la gestión ya
>   salió de `pendiente_aprobacion`, el paso se da por dado.
> - **Dos incoherencias que salieron de paso**: `puedeAprobar()` exigía ADMIN a
>   secas y le apagaba el botón a un gerente con el motivo *"solo
>   administración o gerencia aprueba"* —que él sí cumplía—; y la cola de
>   aprobaciones le escondía los reemplazos a gerencia. Las reglas
>   (`esAprobacionGestion`) siempre admitieron a los dos.
> - Guardias: `functions/test/reemplazoAprobacionAdmin.test.js` (8, uno de ellos
>   exige que el expediente NO diga "de ventas") y cinco
>   assertions nuevas en `functions/test-emulator/rules.js`.

## [Dividir una orden de ENTRADA entre varios técnicos] — 2026-09-08

> Petición de Brenda: la devolución de Tropical Resorts (Gamboa), 34 NX-420-R
> renovados, cayó completa en la ENTRADA 2026090806 y, como una orden lleva UN
> técnico, la inspección de los 34 radios quedaba en una sola persona.
>
> - **Menú ⋯ → "Dividir orden"** en las ENTRADA que siguen **POR ASIGNAR y sin
>   técnico** con 2+ equipos (recepción, jefe de taller y admin). Mismo candado
>   con el que las tandas nuevas de la devolución siguen entrando a la orden:
>   una vez tomada, es del técnico y no se toca.
> - **Dos formas** en la misma hoja: *Repartir parejo* en N órdenes (34 en 4 →
>   9 · 9 · 8 · 8; la madre conserva el primer bloque) o *a mano* marcando los
>   equipos que pasan a UNA orden nueva (se puede repetir).
> - **Las hijas heredan** cliente, contrato, `entrada_inspeccion` (la devolución
>   de origen), la recepción sellada por el acuse (firma, receptor, fecha) y
>   nacen POR ASIGNAR con su propio número del día; `dividida_de` / `dividida_en`
>   ligan madre e hijas y la observación auto-generada reescribe el conteo en
>   ambas. NO heredan notas técnicas ni fotos. Los equipos SALEN del array de la
>   madre (no se marcan `eliminado`): así cada orden cierra y aterriza en
>   bodega solo lo suyo (onOrdenWritePool trata a la hija igual que a la madre).
> - **Transacción** (`OrdenesService.dividirOrden`): relee la madre, rechaza si
>   ya fue tomada, si un equipo elegido ya no está o si la madre quedaría
>   vacía. Números reservados con el contador del día, como nueva-orden.
> - Módulo diferido `ordenes-dividir.js` (CargaDiferida.dividir). Test contra el
>   emulador con las reglas reales: `functions/test-emulator/dividir-orden.js`.
> - Límite conocido: la corrección pre-firma que espeja onOrdenDevolucionWrite
>   solo llega a la madre (`orden_entrada_id`); en una hija se corrige en la
>   propia orden. En la práctica se divide después de firmado el acuse.

## [Equipos con condición particular, pegada al serial] — 2026-09-04

> Petición de Solangel (taller): un radio que funciona pero arrastra una
> limitación que el taller no puede resolver (conector del auricular que
> pide microsoldadura) se asignaba sin que nadie lo supiera. Alberto sumó
> que, si ese radio vuelve a taller por cualquier proceso, el técnico lo vea
> sin volver a descifrar el mismo problema. Es la variante "amarilla" del
> descarte: no prohíbe, advierte — y vive por SERIAL, no por orden.
>
> - **Registro** `equipos_condiciones` (doc = serial normalizado, como
>   descartados): `condicion`, `vigente`, `historial[]` append-only. Nunca se
>   borra: se **levanta** cuando el radio se repara de verdad. Reglas: técnico,
>   recepción, jefe_taller, inventario y admin registran (`vigente == true`);
>   levantar solo jefe_taller (+ suplentes de QC), inventario y admin.
> - **Se marca** en la intervención del técnico ("Funciona, pero con una
>   condición particular" + texto obligatorio, en cualquier tipo de orden;
>   excluyente con "no disponible" y con el descarte) y en la ficha del
>   equipo. El registro por serial lo escribe la **firma del QC** ("aprobado
>   con condición", viene pre-marcada si el técnico la puso) o el **cierre de
>   una ENTRADA**. En el QC, una condición ya registrada sale resaltada en la
>   tarjeta del radio con "se resolvió en esta orden — levantar al firmar".
> - **Salta** como chip amarillo en todo campo de serial (SerialField), en la
>   fila y la tarjeta del equipo dentro de la orden, arriba del modal de
>   intervención ("este equipo ya tiene una condición registrada"), en el
>   panel "Revisión antes de guardar" de Almacén · Asignar y Contratos ·
>   Seriales (aviso, no candado: la condición es justamente "sirve para un
>   cliente que no use esa función"), y en la ficha del equipo con historial.
> - **Listado** Inventario · Con condición (`inventario/condiciones.html`),
>   pestaña en Almacén y entrada en el menú ⋯ de Órdenes.
> - Test `functions/test/equiposCondiciones.test.js` (normalización = pool,
>   `vigente: true` al registrar, la misma condición no re-escribe, levantar
>   deja traza, la regla existe y exige `vigente == true` al técnico).

## [Renovación: seriales de la cuenta + correo a activaciones con el documento v2] — 2026-09-04

> Reclamo de Alberto (caso CENTRO CULTURAL CHINO PANAMEÑO, SERV20260904-01):
> (1) al aprobar desde el Centro, el correo a activaciones salía con "el
> contrato viejo" — adjuntaba el PDF del formato anterior
> (`templates/imprimir-contrato.html`) y enlazaba a `imprimir-contrato.html`,
> cuando el contrato real desde el 2026-08-31 es el documento v2; (2) una
> renovación sin equipo no aclaraba qué seriales siguen con el cliente: la
> tabla del wizard solo listaba fichas colgadas de un contrato de origen del
> sistema (los legacy no tienen), mientras el pool tenía 22 fichas amarradas
> al cliente por la migración POC sin verificar.
>
> - **Correo a activaciones**: `lib/documentoContrato.esDocumentoV2` (SERV,
>   marca `documento_version:'v2'` del Centro, o firma digital) → el correo
>   enlaza a `contratos/documento.html` y NO adjunta el PDF viejo; los
>   legacy siguen igual. En renovaciones con plan lista los seriales que
>   continúan y los que el cliente declaró no tener.
> - **Plan de seriales de la renovación** (Centro → Renovar cuenta): la
>   tabla es LA CUENTA COMPLETA (origen, custodia sin contrato, migración
>   sin verificar) con destino por serial: continúa / se devuelve / se
>   reemplaza (solo con equipo) / **el cliente no lo tiene**; más "Agregar
>   serial" (busca la ficha en el pool y avisa si está con otro cliente; sin
>   ficha pide el modelo). Conciliación viva contra las líneas y "Cuadrar
>   cantidades"; en renovación SIN equipo la cantidad de la línea tiene que
>   ser la de los que continúan (candado al guardar).
> - **Aplicación al aprobar** (`lib/planRenovacion.js`, llamado desde
>   onContratoActivado antes de jalarSerialesPropios): 'continúa' → fila en
>   `contratos/{cid}/seriales` (→ Anexo A que el cliente firma; onSerialWrite
>   mueve el pool); 'no lo tiene' → `pool.soltarDelCliente` (por_clasificar,
>   sin asignación, verificado:false, rastro en `ultima_asignacion`).
>   Idempotente por hash del plan (`plan_aplicado`).
> - **Corregir antes de la firma**: "Seriales de la cuenta" en el expediente
>   y en Ver contrato de una renovación aprobada y sin firmar; guarda solo
>   `transicion_plan` y el trigger nuevo `onPlanRenovacion` aplica la
>   diferencia (quita filas propias, suelta fichas). Cubre SERV20260904-01,
>   que se aprobó sin plan.
> - onRenovacionActivada y jalarSerialesPropios ya no amarran por cupo lo
>   que el plan declaró devuelto/no tenido. onEntregaTransicion acepta la
>   renovación sin equipo cuando el plan declara devoluciones (reclama SOLO
>   las declaradas — `soloDeclaradas`) y lee por ficha los salientes en
>   custodia. `no_tiene` nunca se reclama.
> - Aprobación (contratos/index.html) muestra el plan declarado (chips por
>   destino, agregados marcados) también en renovación sin equipo.
> - **Ajuste del mismo día (Alberto)**: "se reemplaza" está siempre y
>   pregunta POR QUÉ — uno nuevo del mismo modelo u OTRO modelo del
>   catálogo (`reemplazo_modelo_id`; bodega asigna el entrante y el pareo
>   del linaje usa ese modelo). El **destino es obligatorio** en cada
>   serial (arranca en "— elige —"; sin cuenta hay que confirmarlo).
>   **Refurbished por serial** (`refurbished` en la unidad y en la fila).
>   Las casillas "renovación sin equipo" y "refurbished" del wizard
>   desaparecen: se DERIVAN del plan (`TransicionPlan.derivarModalidad`) —
>   sin equipo = sin reemplazos ni unidades de más en las líneas. Una
>   renovación sin equipo con reemplazos sí pide a bodega los seriales de
>   los reemplazos y espera su entrega.
> - **Editar un contrato APROBADO** (editar-contrato.html): si cambian
>   líneas, cargos, duración o ITBMS vuelve a *pendiente de aprobación*
>   con rastro (`reaprobacion`) y aviso a ventas@
>   (`ContratoTarifario.requiereReaprobacion`). Con enlace de firma
>   pendiente no se edita. Con plan por serial, la modalidad se deriva y
>   las casillas se ocultan.

## [Arranque rápido: por qué demoraba entrar a los módulos] — 2026-08-13

> Investigación disparada por "me demora entrar a órdenes a veces" + un 503
> en consola. El 503 resultó ser dos cosas distintas: `listQBOItems`
> devolviendo `unavailable` cuando QuickBooks no responde (puntual, ya
> manejado) y el canal realtime de Firestore (transitorio de Google, se
> reintenta solo). La demora real era estructural y se atacó por fases:
>
> - **`lucide.min.js` (401 KB) cargaba SÍNCRONO en 72 páginas** justo antes
>   de `</head>`: bloqueaba el primer pintado de todo. Ahora va en `defer`
>   con `?v=1` seguido de `js/core/icons.js` (nuevo), que hace el barrido
>   inicial; los 83 guards inline viejos quedan como no-ops. CI vigila que
>   no regrese (grep en ci.yml). `/js/vendor/**` se sirve con caché de 30
>   días immutable.
> - **Fuentes self-hosted**: el `@import` de Google Fonts dentro de
>   ceco-ui/ceco-command era una cadena render-blocking de 4 saltos y 2
>   dominios. Los 12 woff2 latin viven ahora en `/brand/fonts/` (mismos
>   binarios que servía Google), `@font-face` con swap duplicado en ambos
>   CSS ("mantener en sync"). Cierra el pendiente del plan Command Center.
> - **`window.Sesion` (firebase-init)**: cada página releía `usuarios/{uid}`
>   2-4 veces antes de pintar. Ahora: single-flight (1 lectura por carga,
>   compartida), sessionStorage TTL 30 min (navegación warm pinta SIN red),
>   revalidación background con reload-once si el rol cambió (guard
>   anti-loop). El rol cacheado es solo UI — rules sigue siendo el piso.
>   `empresa/config` con el mismo patrón. CONTRATO: el callback de
>   `verificarAccesoYAplicarVisibilidad` se invoca EXACTAMENTE una vez.
> - **Preconnect** a gstatic/identitytoolkit/firestore en todas las páginas
>   con SDK (61 + las 4 prioritarias a mano).
> - **Home**: el saludo ya no bloquea el grid (await de usuarios/{uid}
>   eliminado); el grid se revela ANTES de señales/feeds; feeds con shimmer
>   y acotados (devoluciones: orderBy cancelacion_pendiente.at + limit 50,
>   verificado que las 33 marcas vivas tienen .at; S4Q: filtro server-side
>   + limit 200). 2 índices compuestos nuevos en firestore.indexes.json —
>   **desplegar índices ANTES que hosting**.
> - **Contratos**: precarga de nombres en paralelo y fuera del primer paint
>   (celda '…' + rellenarNombresCreador); cache-first de la primera página;
>   iconos scoped (cargarIconos en una pasada + Map, era O(n²) con un
>   createIcons POR FILA).
> - **POC**: buscador con debounce 300 ms + mínimo 2 chars (antes CADA
>   TECLA barría los 5,225 poc_devices) + memo 60 s del barrido; guard del
>   botón "Cargar más" (el doble wiring duplicaba filas); cache-first de la
>   primera página; los mapas (clientes completa ~413) ya no retienen la
>   lista.
> - **Caché js/css: 600s → 3600s** (+ SWR 86400) tras dar `?v=` a
>   ceco-ui.css (73 páginas lo cargaban sin versión), layout.js?v=cc10 y
>   firebase-init.js?v=ses1 en todas partes.
>
> Queda fuera a propósito: `login.html` (carga sync deliberada, solo se le
> fijó `?v=1` a lucide), `/verify/**` y `verificar-contrato.html` (públicas,
> sin cambios de red), `admin/kpi-reporte-print.html` (sigue con Google
> Fonts vía <link>; candidato a migrar después).

## [ENTRADA y VISITA: terminales que llegaron tarde] — 2026-08-11

> Los otros dos tipos de orden atascados en "COMPLETADO (EN OFICINA)". Aquí la
> hipótesis del feature tardío **sí se sostiene**, al revés que en PROGRAMACIÓN:
> sus terminales propios (`CERRADA (ENTRADA)` el 2026-07-21, `CERRADA (VISITA)`
> el 2026-07-28) no existían, y sin botón que apretar el técnico marcaba el
> trabajo hecho y ahí moría la orden.
>
> **ENTRADA: 197 corregidas, 214 → 17.** El corte por fecha es el que manda: lo
> anterior al 2026-07-21 es hueco histórico, lo posterior es proceso. Cerrarlas
> por la vía normal habría sido un desastre — `onOrdenWritePool` manda a bodega
> todo lo que esté en cuarentena, taller, asignado **o con el cliente**: **1,000
> unidades, 739 de ellas hoy en poder del cliente**. La ubicación real de un
> radio no se deduce de una orden de hace un año.
>
> Se usó `correccion_terminal: true`, el mismo mecanismo del arreglo del
> 2026-07-28: arregla el estado y frena el trigger. Verificado después: el pool
> quedó intacto (`en_taller` 381, `en_cliente` 3114, `devuelto_revision` 113) y
> ningún contrato recibió `cancelacion_pendiente` — la marca también frena eso.
> `fix-entradas-mal-cerradas.js` acepta ahora `--desde` y `--hasta-fecha`; su
> comportamiento por defecto no cambia.
>
> **VISITA TÉCNICA: 21, listas pero SIN CORRER.** Corte perfectamente limpio —
> todas entre el 2026-02-03 y el 2026-07-17, ninguna posterior al terminal. El
> inventario no es problema (una visita ocurre en las instalaciones del cliente;
> `onOrdenWritePool` las manda a su rama `esVisita`, que solo limpia
> `orden_actual_id`). El problema es **`onComplete`**, que cuenta
> `CERRADA (VISITA)` para las estadísticas del técnico y manda correo: cerrarlas
> dispararía **21 correos** al taller y a ventas sobre visitas de hace meses y
> sumaría una segunda marca a cada técnico, que ya contó al pasar por COMPLETADO.
>
> Por eso `correccion_terminal` ahora también se respeta en `onComplete` — la
> marca significa lo mismo en los dos triggers: *esto se está moviendo hoy pero
> pasó hace meses, no te comportes como si acabara de ocurrir*.
> `cierra-visitas-historicas.js` queda escrito y con dry-run verificado, pero
> **no se corre hasta desplegar functions**: sin el guard vivo, los 21 correos
> salen igual.

## [138 programaciones cerradas y el censo de contratos sin origen] — 2026-08-11

> Continuación del cambio de abajo. Dos preguntas del equipo: ¿las 173
> PROGRAMACIÓN paradas en "COMPLETADO (EN OFICINA)" son viejas de cuando no
> existía el paso de entrega? ¿y qué se hace con los 67 contratos sin origen?
>
> **Las 173: la hipótesis no se sostiene, pero cerrarlas sí.** El terminal
> "ENTREGADO AL CLIENTE" existe desde el primer día y 572 órdenes lo alcanzaron.
> El atasco parecía empezar en 2025-09 —0% antes, 19-79% después— pero eso es un
> espejismo de migración: **el 100% de las órdenes anteriores a 2025-09 vienen
> importadas** (`estado_migrado_de`) y entraron ya terminales. O sea que el
> atasco no es histórico: es la conducta nativa del sistema y sigue viva hoy
> (46% en agosto). Es proceso, no código.
>
> Lo que sí justifica cerrarlas es otra evidencia, más fuerte: **713 de los 950
> radios de esas órdenes ya figuran `en_cliente`**. El equipo salió hace rato;
> lo único que quedó atrás es el estado de la orden.
>
> Segmentadas por lo que cerrarlas MOVERÍA (leyendo el serial igual que
> `onOrdenWritePool.equiposDe`, que cae a `numero_de_serie` — las órdenes viejas
> no tienen el campo `serial`):
>
> | | órdenes | qué pasa al cerrar |
> |---|---|---|
> | **A** · nada en taller + evidencia de que salió | **138** | cero movimiento de inventario |
> | **B** · nada en taller, sin evidencia | 8 | cero movimiento, pero sin prueba |
> | **C** · con unidades en taller | 27 | moverían 111 radios a `en_cliente` |
>
> **Se cerró A** con `cierra-programaciones-historicas.js`. Pre-vuelo verificado
> contra los cuatro triggers que reaccionan, y todas las predicciones se
> cumplieron: `en_taller` intacto en 381, 0 órdenes de DEVOLUCIÓN nuevas,
> `entrega_confirmada` 52 → 95 (los 43 contratos previstos), 8 unidades
> `asignado_contrato` → `en_cliente` de dos contratos cuyo equipo ya había
> salido. Facturación no se toca: `onOrdenEntregada` solo deja la señal de
> readiness; activar es el callable aparte. **PROGRAMACIÓN parada: 173 → 35.**
>
> B y C quedan: B no tiene prueba de entrega y una (DECAMERON 2026062301) dice
> explícitamente que los radios se programaron "en caso de que se necesite
> reemplazo" — puede que nunca salieran. C incluye trabajo de esta semana.
> Cerrarlas sería afirmar entregas que quizá no ocurrieron.
>
> **Los 67 sin origen se reducen a 16.** 33 son Adiciones (la regla no se las
> exige: no generan devolución), 36 están anulados (los resuelve `onAnnulment`)
> y 2 ya tienen su transición a mano. Quedan **16 accionables**, y de esos solo
> **3** tienen un origen deducible sin ambigüedad; 8 tienen varios candidatos
> (COMPAÑÍA GOLY tiene tres renovaciones peleándose el mismo pool) y 5 no tienen
> ninguno — su original es de papel.
>
> Por eso **no hay backfill**: adivinar mal no deja un hueco, crea una orden
> pidiéndole al cliente radios que no debe. Lo que faltaba era saber cuáles son,
> y eso lo da `scripts/analiza-origen-faltante.js` (solo lectura): lista los
> accionables, propone candidatos marcando con ◆ los que tienen equipo colgando,
> y da el deep-link a la pantalla donde se vincula.

## [El vínculo al contrato original deja de ser opcional] — 2026-08-11

> Reporte: "los contratos de reemplazo y renovación no están asociando los
> seriales que se deben devolver". Caso REEMP20260811-01 (FUNDACION BENEFICA
> MAGEN DAVID ACADEMY). No los asociaba mal: **nunca llegaba a asociarlos**, y
> la cadena estaba cortada en tres puntos.
>
> **1. El vínculo al original era opcional y nadie lo llenaba.** El formulario
> lo ofrecía como enlace SUAVE: sin marcar nada quedaba `origen_tipo: 'ninguno'`
> y el contrato no apuntaba a ningún original. Medido contra producción:
> **67 de 74** contratos transicionables no-legacy sin origen, y de las 25
> renovaciones, **cero**. El propio `linaje.js` ya lo decía en un comentario
> ("hoy es el caso de la enorme mayoría"), pero nada lo exigía.
>
> **2. Sin origen, el automático nunca corre.** `onEntregaTransicion` corta en
> `!origenIds.length`, y es el único que crea los mapeos de devolución y la
> orden de recuperación. Contratos con `transicion_auto_at` en toda la base:
> **0**. El auto-registro no se había ejecutado ni una vez desde que existe.
>
> **3. El fallback manual ofrecía los radios equivocados.** Sin vínculo, la
> pantalla de transición lista "todos los equipos del cliente" filtrados a
> `asignado_contrato|en_cliente`. Para REEMP20260811-01 ofrecía 3 radios de un
> DEMO de 2025 y de otro reemplazo, y escondía los 10 HYTERA P50 que la
> observación mandaba reemplazar: están `en_taller` porque su orden de
> programación (2026072107) quedó en "COMPLETADO (EN OFICINA)" y nunca pasó a
> "ENTREGADO AL CLIENTE".
>
> **Este cambio ataca el 1**, que es el que desatasca los otros dos. En
> Renovación y Reemplazo el original es obligatorio, con el escape explícito
> "es de papel / no está en el sistema" — que ahora **exige su referencia**: sin
> ella la excepción no deja rastro y se vuelve un "siguiente" más del
> formulario. Nadie queda bloqueado; la excepción se declara.
>
> La **Adición queda fuera a propósito**, mismo corte que usa
> `onEntregaTransicion`: agrega unidades a un contrato vigente, el cliente
> conserva lo de antes y no hay devolución (exigirlo abriría las recuperaciones
> falsas de NADCAR y ACQUA TRES del 2026-08-10). Se le sigue ofreciendo el
> vínculo, sin exigirlo.
>
> El criterio vive en `js/domain/origenContrato.js` — fuente única para pintar
> la exigencia, bloquear el guardado y derivar `origen_tipo`, mismo patrón que
> `transicionPendiente.js`. La validación va **antes** de reservar el
> correlativo: rechazar después quemaba un número de contrato. De paso, la
> pantalla de transición escribía `origen_tipo: 'sistema'`, un cuarto valor que
> ningún lector contemplaba; ahora escribe `'interno'` como el formulario.
>
> **Sigue pendiente** (no lo toca este cambio): las **173 de 758** órdenes de
> programación paradas en "COMPLETADO (EN OFICINA)" que dejan el inventario
> congelado en el taller, y ampliar el fallback de salientes a `en_taller` sin
> orden viva. 202/202 tests.

## [Devolución: cuatro reglas que decidían por tipo en vez de por evidencia] — 2026-08-10

> La columna nueva destapó tres casos que el equipo mandó a revisar. Ninguno lo
> causó la columna: los tres ya estaban en producción, y el chip fue lo que los
> hizo visibles.
>
> **1. Una Adición no devuelve nada (bug).** `onEntregaTransicion` metía
> `accion === 'Adición'` en el mismo saco que Renovación/Reemplazo y, al
> confirmarse la entrega, reclamaba TODAS las unidades del contrato original.
> Pero una adición AGREGA equipo a un contrato que sigue vigente. NADCAR
> (ALQ20260803-01) añadió 8 radios y el sistema abrió una orden pidiendo los 10
> del contrato original —que sigue ACTIVO— y marcó las 10 fichas
> `pendiente_devolucion`. Deshecho con `fix-adicion-devolucion-falsa.js`.
> **`Adición` sigue en `transicionPendiente.js`**: ese predicado es el del CTA y
> una adición pura necesita cerrarse con `cerrarSinReemplazos()`. Los dos
> divergen a propósito — uno pregunta "¿hay que registrar algo?", el otro
> "¿se devuelve el origen?".
>
> **2. La anulación sin entrega devuelve a bodega sola.** El pool ya distingue
> `asignado_contrato` (reservado, nunca salió) de `en_cliente` (entregado). Si
> el contrato anulado nunca confirmó entrega, el equipo no cruzó la puerta:
> pedirle a un humano que confirme lo que el dato ya dice es trabajo inventado.
> Ahora se libera solo. **No revive lo retirado el 2026-07-20** —aquello mandaba
> a cuarentena FINGIENDO una devolución—; esto suelta una reserva. Lo que sí
> salió sigue pasando por el check-in.
>
> **3. Ser origen de una renovación no es deber equipo.** El chip gris salía por
> `renovado_por_ids`, y medido contra producción la regla fallaba en **5 de 6**:
> tres tenían la renovación SIN ENTREGAR (el cliente conserva su equipo con todo
> derecho hasta recibir el nuevo) y dos no tenían una sola ficha colgando. El
> momento en que el origen empieza a deber es la ENTREGA, y de eso ya se encarga
> `onEntregaTransicion`: crea el tiquete, o marca el origen `no_aplica`
> **verificado contra el pool** en vez de dejar que la UI adivine.
>
> **4. Una orden eliminada seguía reclamando equipo.** Encontrado al limpiar:
> el script borraba la orden y `onOrdenDevolucionWrite`, al reaccionar a ESA
> escritura, volvía a estampar el tiquete. El chip sobrevivía a la orden que lo
> justificaba. Ahora `eliminado: true` quita el tiquete y, si era el último,
> borra los campos — la fila vuelve a no mostrar chip en vez de quedarse en
> "completa · 0 de 0".
>
> El hilo común es el mismo de la corrección del 2026-08-07: **derivar del tipo
> de contrato en vez de mirar la evidencia**. Los cuatro arreglos van en el
> trigger, no en el chip.
>
> Datos: 10 fichas de NADCAR liberadas, 4 de ACQUA TRES a bodega, 2 órdenes
> falsas eliminadas. El dry-run evitó un error propio — el primer filtro habría
> borrado también una orden legítima nacida de una anulación, así que la firma
> del bug pasó a ser `origen.tipo === 'renovacion'` **y** contrato de Adición.
>
> **Estado final: 10 filas con chip de 497** (1 pendiente, 1 completa,
> 1 no aplica, 7 sin registro) — contra 16 antes, y ahora cada una es real.
> DESPLEGADO 2026-08-10. 144/144 tests, 54 grupos de reglas verdes.

## [Contratos: columna "Devolución" en la lista] — 2026-08-07

> El equipo pidió saber **desde el index** si un contrato que fue renovación o
> reemplazo —o que se anuló/dio de baja— todavía tiene equipos con el cliente.
> El dato ya existía y era correcto (`pendientesDevolucion()` sobre la orden de
> DEVOLUCIÓN); lo que faltaba era llevarlo a la fila sin una lectura por renglón.
>
> **Espejo denormalizado.** `onOrdenDevolucionWrite` estampa en el contrato
> `devolucion_tiquetes` (mapa por id de orden) más los derivados planos
> `devolucion_estado` / `devolucion_pendientes` / `devolucion_esperado`. El mapa
> —y no un contador suelto— porque un contrato puede ser reclamado por VARIOS
> tiquetes (multi-origen, o una baja parcial y luego una renovación): escribir
> solo la clave de esta orden hace la operación idempotente sin consultar todas
> las órdenes. Transacción, por dos check-ins simultáneos sobre el mismo contrato.
>
> **El chip se marca en los DOS contratos.** Los equipos pendientes son del
> contrato VIEJO, pero el tiquete cuelga del NUEVO. `crearOrdenDevolucion` ahora
> recibe `contratoOrigenIds` y lo denormaliza en la orden, así que el espejo
> también marca la fila del origen. Para que el origen se entere de que fue
> renovado hizo falta un back-pointer: trigger nuevo `onLinajeWrite` →
> `renovado_por_ids[]`.
>
> **Estado "sin registro" (gris punteado).** Es el más importante de los cinco:
> con 5 de 232 contratos transicionables vinculados, la enorme mayoría cae ahí.
> Pintarlos verde sería mentir — el sistema no sabe si el cliente devolvió. Esa
> columna es, de hecho, la cola de trabajo de vinculación.
>
> **El filtro no puede ser server-side**: `sin_registro` es la AUSENCIA del campo
> y Firestore no consulta por eso. El toggle filtra sobre lo ya cargado y el
> resumen del pie lo dice ("de N cargado(s)"); además ignora "Mostrar inactivos",
> porque esconder los anulados vaciaría la bandeja de los casos más caros.
>
> Fases 0–2 del plan (`docs/plans/PLAN_DEVOLUCION_EN_CONTRATOS.md`). La Fase 3
> —contar sin tiquete, leyendo el pool— queda diferida a propósito: pide un
> trigger sobre `equipos_pool` (hoy no hay ninguno) y su valor depende de cuántos
> `sin_registro` sobrevivan al trabajo de vinculación.
>
> **El chip gris exige evidencia de que hubo equipo.** Al medir contra
> producción tras el backfill, el gris salía **86 veces y 80 eran anulados** —
> pero 73 de esos 80 no tenían entrega confirmada NI un solo serial. El patrón
> normal de la anulación es "se capturó mal y se rehizo el mismo día": nunca
> salió un radio. Una bandeja que da falsa alarma 9 de cada 10 veces se deja de
> mirar en una semana, así que `sin_registro` pide además `huboEquipo()`
> (`seriales_count > 0` o `entrega_confirmada`). Las líneas de equipo cotizadas
> NO cuentan: que el contrato liste 5 radios no prueba que salieran.
> Resultado: **86 → 12 grises** (7 anulados + 5 renovaciones), todos reales.
>
> Esto también respondió la pregunta abierta de los legacy: excluirlos solo
> quitaba 9 de 86, no era la palanca. La palanca era la evidencia de entrega.
>
> **DESPLEGADO 2026-08-07** (rules + 5 functions + hosting ×2). Backfills
> corridos: 7 contratos origen con back-pointer, 4 contratos con espejo
> (3 pendiente, 1 completa). Estado final en producción: 16 filas con chip de
> 497 contratos — 3 pendiente, 1 completa, 12 sin registro.
>
> Verificado: 139/139 tests (25 nuevos), lint sin errores, 54 grupos de reglas
> verdes contra el emulador, y render real de la lista en jsdom + Chrome headless.

## [Bandeja: cola de transiciones apagada + diagnóstico del atraso] — 2026-08-07

> `ColaInventarioService.COLA_TRANSICIONES_ACTIVA = false`: la tercera cola de
> la bandeja de bodega nace apagada (ni se consulta ni se ve). No es trabajo del
> día, es un atraso acumulado que no le corresponde a bodega descubrir.
>
> Diagnóstico contra producción (solo lectura, 2026-08-07). De **232 contratos
> transicionables** vigentes: 189 legacy, **1 con mapeos registrados**, **42
> pendientes**.
>
> **Ojo con el denominador**: los 232 mezclan tres poblaciones. El selector de
> contrato de origen existe desde el **2026-07-16** (`544889d`) y el multi-origen
> desde el 2026-07-20 (`dfdd9b4`); antes nadie pudo vincular nada, y los legacy
> están fuera del circuito por diseño. Repartidos por fecha de creación:
>
> | población | total | vinculados |
> |---|---|---|
> | legacy (fuera del circuito) | 189 | 0 |
> | no legacy, anteriores al selector | 12 | 0 |
> | **no legacy, desde el selector** | **31** | **5 (16%)** |
>
> Y de esos 31, otros **10 llevan `origen_tipo: 'legacy'`** — el vendedor SÍ hizo
> el paso, marcó "el contrato original es de papel". O sea: **15 de 31 bien
> resueltos, 16 saltados** — y de los 16, **14 tenían el contrato original a la
> vista en la lista** (el resto no tenía nada que elegir y le faltó marcar la
> casilla de papel). El caso peor es COMPAÑÍA GOLY, con 16 contratos vigentes en
> el selector: elegir entre 16 sin orden ni filtro empuja a "ninguno".
>
> Nada de esto lo rescata `onEntregaTransicion`, que exige `contrato_origen_ids`
> para auto-registrar. El callejón sin salida de las adiciones puras YA estaba
> resuelto (`cerrarSinReemplazos()` escribe un marcador y limpia el CTA) y el
> origen se puede vincular a posteriori desde la misma página: las herramientas
> están, el uso no.
>
> Consecuencia: sin transición registrada el saliente nunca queda
> `pendiente_devolucion` y el cliente figura con los radios de los dos contratos
> a la vez (46 unidades marcadas en el pool contra 42 contratos sin registrar).
>
> Corrección de raíz pendiente de decidir: volver **obligatorio** el contrato de
> origen en Renovación/Reemplazo cuando el cliente tiene contratos vigentes en la
> app. Mientras tanto, el atraso se tría aparte y la cola se enciende cambiando
> el booleano.

## [Pendientes de inventario: bandeja de bodega sin el módulo Contratos] — 2026-08-06

> El rol `inventario` no tiene el módulo Contratos (`js/core/modulos.js`), pero
> tres colas de trabajo suyas nacen DENTRO de un contrato y solo le llegaban por
> correo: si el correo se borraba, el trabajo desaparecía de su vista. Nueva
> página **`inventario/pendientes.html`** que las junta:
>
> 1. **Seriales por asignar** — `seriales_estado == 'pendiente'` (lo estampa
>    `onContratoAprobadoSolicitaSeriales`).
> 2. **Cambios de serial** — `seriales_cambio_pendiente` (lo mantiene
>    `onSerialCambio`); el detalle (qué seriales y por qué) sale de la
>    subcolección `seriales_cambios`.
> 3. **Transiciones** — renovación/adición/reemplazo sin mapeo registrado.
>
> La proyección (`js/services/colaInventarioService.js`) copia solo lo
> operativo —contrato, cliente, modelo, cantidad, progreso, antigüedad— y **no**
> los precios de `equipos[]` ni los totales; el test
> `functions/test/colaInventarioPendientes.test.js` lo congela. Nuevo módulo de
> visibilidad `pendientes` (admin + inventario) con entrada de rail, badge
> (agregados `count()`, cache 5 min) y tarjeta en el home; la señal **S15
> "Seriales por asignar"** desplaza a S11 en la fila de inventario. El predicado
> de transición se extrajo a `js/domain/transicionPendiente.js` — antes estaba
> inlineado en `contratos-list.js` y la bandeja lo habría duplicado.
>
> **Es un límite de UI, no un candado**: `contratos` sigue siendo
> `read: if isSignedIn()` en las reglas, así que el doc completo (con precios)
> sigue viajando al navegador y `/contratos/index.html` se abre escribiendo la
> URL. El candado real —proyección server-side mantenida por trigger + cerrar el
> read de `contratos` por rol— es una fase aparte: obliga a auditar TODOS los
> lectores de la colección (fichas de equipo, órdenes, POC, facturación). Sin
> cambios de reglas ni de índices (la compuesta `seriales_estado + estado` ya
> existía).

## [Ventas directas: estado `vendido` + "Registrar venta" en el pool] — 2026-07-17

> Fase 0 de la conexión con las ventas de QuickBooks: un equipo vendido SIN
> contrato de servicio se factura solo en QBO y no tocaba la app — si el serial
> estaba `en_bodega` quedaba como disponible para siempre. Ahora Inventario ·
> Equipos tiene "Registrar venta" (menú y botón por fila en Bodega): pega los
> seriales + cliente + nº de factura QBO → cada unidad pasa a **`vendido`**
> (propiedad `cliente`, `asignacion.cliente_nombre` = comprador, campo `venta`
> con el vínculo a la factura, movimiento `venta` en el kardex). Solo se venden
> unidades `en_bodega` (validación previa con resumen de lo que no aplica;
> `esperado` en la transacción evita ventas dobles). `vendido` NO es terminal
> como `baja`: el radio vendido puede volver a taller por una orden (contacto
> normal). Pestaña "Baja / Venta", chips en CSS compartido, `ESTADOS.VENDIDO`
> espejado en functions. Sin cambios de reglas. Fase 1 (bandeja alimentada por
> el webhook `Invoice:Create` de QBO, que ya recibe eventos) queda pendiente.

## [Pool de equipos: liberar seriales al anular contrato] — 2026-07-15

> Hueco de F2: anular un contrato solo actualizaba el doc del contrato (los
> docs de `contratos/{id}/seriales` se conservan como historial), así que
> `onSerialWrite` nunca liberaba las unidades del pool — quedaban en
> `asignado_contrato`/`en_cliente` apuntando al contrato muerto (inventario
> fantasma). Ahora `onAnnulment` recorre la subcolección de seriales y libera
> cada unidad cuya asignación apunte a ese contrato: → `en_bodega`,
> `verificado:false`, movimiento `liberacion` con el motivo de anulación
> ("verificar físicamente"). No crítico: un fallo no bloquea el correo.

## [Pool de equipos por serial (F1–F4)] — 2026-07-14

> Trazabilidad de cada equipo físico por serial desde que entra a bodega:
> entradas, asignación a contratos desde el pool, entregas, taller y bajas.
> Plan y decisiones: `docs/plans/PLAN_POOL_EQUIPOS_SERIAL.md`. SIN desplegar.

- **F1 — Fundación** (`e7a46be`): colección `equipos_pool` (doc ID = serial
  normalizado, patrón sim_cards) con **failsafe de colisión entre modelos**
  (seriales Kenwood repetidos NX420/NX920: segundo doc sufijado
  `serial__modelo` + flag `serial_compartido`; búsqueda canónica por campo
  `serial_norm`). Kardex append-only en subcolección `movimientos`. Estados:
  en_bodega → asignado_contrato → en_cliente → en_taller (+ en_poc,
  devuelto_revision, baja). `EquiposPoolService` + página
  `inventario/equipos.html` (tabs, KPIs, recibir con lector de barras / toma
  física, import/export Excel, historia, verificar/inspección/baja) + reglas +
  navegación (rail/módulos/home; visible admin/gerente/inventario).
- **F2 — Migración por contacto** (`7a8c652`): el pool se puebla solo cuando un
  serial toca los flujos existentes (docs `verificado:false`, origen
  `migracion_*`). `functions/src/domain/equiposPool.js` (espejo de la
  normalización del frontend — mantener sincronizados) + `onSerialWrite`
  extendido (alta→asignado/en_cliente; removido→en_bodega sin verificar) +
  triggers nuevos `onEntregaPool`, `onOrdenWritePool`, `onPocDeviceWritePool`.
- **F3 — Carga inicial** (`d5367ae`): backfill `seedPoolEquipos` en
  `runBackfill` (dry-run; precedencia contrato > POC > orden; reporta
  colisiones y grafías sospechosas) + tarjeta en admin/backfills +
  **conciliación pool vs conteo manual** en la página del pool (la métrica de
  avance de la migración; el conteo semanal sigue vivo hasta cuadrar).
- **F4 — Asignar desde el pool** (`ca51d71`): botón "Tomar del pool (bodega)"
  en `contratos/seriales.html` + validación suave (avisa si el serial figura en
  otro estado/cliente u otro modelo; nunca bloquea durante la transición).
- **F5 — Endurecimiento**: NO implementada a propósito — se dispara cuando la
  conciliación quede en cero 3–4 semanas (ver plan §4.4/§4.5).

## [Brand y design-system: separar lo vigente de lo histórico] — 2026-07-14

> Objetivo: que al abrir `public/brand/` o `design-system/` quede claro cuál ES
> el branding/look actual, sin material que parezca un rediseño pendiente.

- **`design-system/archivo/`** nuevo: ahí van las propuestas ya implementadas o
  descartadas — `logo-concepts/`, `new-logo/` (era copia byte-idéntica de los
  app-icons ya shippeados), `rediseno-command-center/` (implementado 2026-07-14),
  `cotizacion/`, `firma-y-cotizacion/`, `emails/` (portadas a public/css y
  functions/templates). Su README documenta dónde vive hoy cada pieza.
- **`design-system/README.md`**: nota de estado al inicio (sistema implementado
  y vigente, no propuesta) + índice actualizado (faltaban ui_kits/app y mobile).
- **`public/brand/LEEME.md`** nuevo: qué es cada asset (monograma, lockups,
  wordmark, app-icons) y por qué `logo_cecomunica.png` y los favicons viven en
  la raíz de `public/` (URLs absolutas en emails enviados / convención web).
- **`public/brand/kpi report/` → `local-data/kpi-report/`**: la data financiera
  confidencial no era branding y vivía dentro de hosting dependiendo de un
  ignore; ahora está fuera de `public/` por completo. Actualizados `.gitignore`
  (entrada `local-data/`), `firebase.json` (se retira el ignore) y el backup
  .bat (respalda `local-data/`, que es lo único irreproducible).

## [Reorganización de archivos y carpetas del repo] — 2026-07-14

> Solo movimientos/renombres (git mv, historia preservada) + rutas actualizadas.
> Cero cambios de lógica; lint 0 errores y unit tests 6/6 tras el cambio.

- **Docs → `docs/`**: planes (`PLAN_*`, QUICKBOOKS_INTEGRATION, DS_ADOPTION,
  FACTURACION_ACTIVACION) en `docs/plans/`; referencia (AUDITORIA,
  CSS_IMPROVEMENTS, FACTURACION_COMO_FUNCIONA, EMAIL_QUICKBOOKS_EQUIPO) en
  `docs/`. En raíz quedan solo los vivos: CHANGELOG, ARQUITECTURA, OUTSTANDING,
  NEXT.
- **`public/mejoras solicitadas/` y `public/notes.txt` → `docs/`**: eran
  documentación dentro de hosting; se retiran sus entradas de
  `firebase.json → hosting.ignore`.
- **Scripts one-shot → `functions/scripts/`**: backfill-*, migrate-*,
  rebuild-* y fix-renov-sin-equipo-atascados; requires relativos ajustados.
  Fix real: `fix-renov-*.js` no estaba cubierto por ningún patrón de ignore y
  se subía en cada deploy de functions — ahora `"scripts"` cubre todo.
- **`Cecomunica Design System/` → `design-system/`**: 126 archivos; el nombre
  con espacios/ñ generaba paths entrecomillados en git. Referencias de ruta
  actualizadas en `public/css/*.css` y docs vivos (este changelog se deja
  histórico).
- **`backup_cecomunica_v3.bat`** actualizado a la estructura actual (copiaba
  `js/`, `css/`, `ordenes/` de la raíz que ya no existen; no copiaba
  `functions/src`); quoting del zip corregido.

## [Rediseño Command Center — señales v2: delta diario + contratos por aprobar] — 2026-07-14

> Cierra el backlog de señales del home (PLAN §3, notas).

- **Delta diario "▲/▼ N vs ayer"**: snapshot de conteos por día en
  `localStorage` (aproximación por navegador); el delta solo aparece si el
  snapshot previo es exactamente de ayer. En señales de backlog
  (`moreIsBad`: por asignar, por aprobar) subir pinta rojo y bajar verde;
  el resto neutral.
- **Nueva señal S10 "Contratos por aprobar"** (`estado == 'pendiente_aprobacion'`,
  legible por cualquier autenticado según rules): asignada a **gerente**, cuya
  fila pasa a S1 · S10 · S6 · S8 — su trabajo real de aprobación.
- **Decisión documentada**: "cotizaciones fuera de umbral por aprobar" NO es
  contable server-side — `requiereAprobacion` se calcula al vuelo
  (CotizacionTotales) y no se persiste. Si se quiere esa señal, primero hay
  que estampar el flag al guardar (feature aparte, fuera de este rediseño).
- Cache bump `?v=cc6` en el home (ceco-command.css + home-signals.js).

### QA targets
- Gerente: fila con Por asignar / Contratos por aprobar / Cotizaciones enviadas /
  Contratos por activar.
- Segunda visita en días consecutivos: deltas "vs ayer" con color según señal.
- Primer día (sin snapshot previo): tiles sin delta, solo el subtítulo.

## [Rediseño Command Center — unificación cromática de estados de orden] — 2026-07-14

> Backlog del rediseño. Hallazgo: chips de filtro y badges de fila estaban en
> DESACUERDO (chip Completado azul vs badge verde; chip Entregado verde vs
> badge gris). Ahora chip, badge y KPI comparten la paleta de señal:
> **POR ASIGNAR rojo · RECIBIDO violeta · ASIGNADO azul · COMPLETADO verde ·
> ENTREGADO gris.**

- `ceco-ui.css`: tokens + clase `chip-porasignar` (rojo señal de acción).
- `ordenes-state.js` `getEstadoClass()`: POR ASIGNAR→rojo, RECIBIDO→violeta
  (chip-diagnostico), ASIGNADO→azul (chip-recibida), COMPLETADO/ENTREGADO sin
  cambio; estados legacy/extendidos → `chip-espera` neutral (antes azul).
- `ordenes-index.css`: dots y estados activos de los chips a la misma paleta.
- Cache bump `?v=cc6` en la bandeja (ceco-ui, ordenes-index, ordenes-state).

### QA targets
- Bandeja: color del chip activo = color de los badges que filtra.
- Orden con estado legacy (DIAGNÓSTICO/EN ESPERA): badge gris neutral.

## [Rediseño Command Center — F5: rail en panel admin y subpáginas de flujo] — 2026-07-14

> Driver: backlog del rediseño. Cobertura total del rail en páginas estándar
> autenticadas (46 páginas): panel admin completo (16), flujos de órdenes (11),
> cotizaciones (3, incl. nueva/editar con `<body data-modo>`), contratos (5),
> PoC (4), facturación (2), inventario (4) y perfil.

- Mismo patrón híbrido F2-F4 vía script con verificación de marcadores únicos
  (las páginas no uniformes se saltan y se aplican a mano).
- Excluidas a propósito: páginas de impresión, verificación pública, login,
  firma-correo y `firmar-entrega` (flujo de firma en tablet).
- Propiedad de seguridad: sin `.has-rail` el grid es 1 columna — si initRail
  no corre (JS viejo cacheado, error), la página queda exactamente como antes.
- `active` del rail por módulo; admin resalta "Panel admin"; perfil sin activo.

### QA targets
- Panel admin: rail completo con "Panel admin" activo; cada subpágina admin igual.
- Nueva cotización como vendedor: rail sin PoC, Cotizaciones activa, formulario intacto.
- Contraer el rail en una subpágina → persiste al volver a la bandeja.

## [Rediseño Command Center — rail colapsable (modo mini)] — 2026-07-14

> Feedback de uso: en módulos con tablas anchas el rail de 236px estorba.

- **Modo mini (64px, solo iconos)**: botón "« Contraer" sobre el pie del rail;
  la elección persiste por navegador en `localStorage` (`cc_rail_mini`) y
  aplica en todos los módulos. Tooltips (`title`) en los links; badge compacto
  arriba del icono; "»" para expandir.
- **Sin columna fantasma pre-auth**: el grid abre la columna del rail solo
  cuando `renderRail` monta (`.has-rail`) — antes había 236px vacíos mientras
  resolvía la autenticación.
- **Fix**: el monograma del rail no se veía desde F2 — el SVG `BRAND_MARK`
  comparte la clase `.topbar-brand` y la regla que oculta la marca del topbar
  viejo lo alcanzaba; ahora scoped a `.cc-work`.
- Cache bump `?v=cc5` (layout.js + ceco-rail.css) en las 10 páginas con rail.

### QA targets
- Contraer en órdenes → navegar a contratos: sigue contraído; expandir persiste.
- Modo mini: tooltips al pasar el mouse, módulo activo resaltado, badge visible.
- Pre-login/redirect: la página no muestra franja vacía a la izquierda.

## [Rediseño Command Center — F4: rail en todas las bandejas] — 2026-07-14

> Driver: `PLAN_REDISENO_COMMAND_CENTER.md` (F4). Cierra la cobertura del rail
> en las bandejas de módulos con el mismo patrón híbrido de F2/F3 (desktop-only,
> cero cambios de lógica por página).

- **`Layout.initRail(active)`** — bootstrapping compartido del rail: espera
  auth (los scripts de Firebase cargan con defer), resuelve nombre con cache
  de sesión y pinta el rail con el rol efectivo. Las páginas de órdenes (F2/F3)
  quedaron deduplicadas a una línea.
- **Rail aplicado a 8 bandejas**: cotizaciones, contratos, clientes,
  inventario (radios y piezas), Base PoC, facturación y registro de equipos
  (vendedores-batch). Por página: `ceco-rail.css` + `modulos.js` + wrapper
  `.cc-app` + `Layout.initRail('<modulo>')` en DOMContentLoaded.
- Verificado con mocks: rail de vendedor en cotizaciones (sin PoC) y de admin
  en contratos (todos los grupos + Panel admin); en ≤1024px cada página queda
  idéntica a antes.

### QA targets
- Cada bandeja en desktop: rail con el módulo activo resaltado y solo los
  módulos del rol; navegación entre módulos por el rail.
- Roles restringidos (p.ej. inventario) navegando a una bandeja ajena por URL:
  el rail no muestra el módulo, y la protección real sigue siendo rules +
  redirect de la página (sin cambios).

## [Rediseño Command Center — F3: detalle de orden con stepper + rail en "Ver como"] — 2026-07-14

> Driver: `PLAN_REDISENO_COMMAND_CENTER.md` (F3). Misma estrategia híbrida que F2.

- **`ordenes/editar-orden.html`** — rail Command Center (wrapper `.cc-app` +
  `ceco-rail.css`) y **stepper del ciclo de vida** bajo el encabezado: los 5
  estados canónicos con done/current según `estado_reparacion`; un estado
  legacy/extendido (DIAGNÓSTICO, EN ESPERA, …) deja el stepper oculto en vez
  de pintarlo mal. `window.OrdenStepper` definido inline (presentación pura).
- **`js/pages/editar-orden.js`** — hook de 1 línea: `OrdenStepper.update()` al
  pintar la orden. Nada más cambió en la lógica.
- **`css/ceco-rail.css`** — estilos `.os-flow*` del stepper (sin colisiones).
- **Rail respeta "Ver como"**: `renderRail` recibe `MODULOS.rolEfectivo(rol)`
  en la bandeja y el detalle (aplica si la URL lleva `?as=ROL` y el rol real
  es admin; solo visual, igual que en el home).

### QA targets
- Abrir una orden ASIGNADO: stepper con Recibido/Por asignar en verde y
  Asignado en azul; guardar cambios funciona igual.
- Abrir una orden con estado legacy (p.ej. DIAGNÓSTICO): sin stepper, página normal.
- `ordenes/index.html?as=tecnico` como admin: rail muestra solo Órdenes + PoC.

## [Rediseño Command Center — F2: bandeja de órdenes con rail y KPIs de señal] — 2026-07-14

> Driver: `PLAN_REDISENO_COMMAND_CENTER.md` (F2). Integración HÍBRIDA de mínimo
> riesgo: la página conserva ceco-ui.css/ordenes-index.css y toda su lógica
> (`ordenes-*.js` sin cambios); solo suma shell y cabecera de señales.

- **`css/ceco-rail.css`** — rail Command Center para páginas híbridas, sin
  colisiones con ceco-ui (solo define `.cc-app`, `.cc-work`, `.rail*`,
  `.os-kpi*`). Desktop-only: ≤1024px el rail y los KPIs se ocultan y la página
  queda exactamente como antes (la nav móvil propia — bottom nav + drawer —
  sigue intacta). La marca del topbar se oculta solo cuando el rail es visible.
- **`js/core/layout.js`** — `renderRail()` extraído de `renderShell` (que ahora
  delega): pinta solo el rail con los módulos del rol vía `MODULOS`; wirea el
  drawer móvil únicamente si la página trae `#ccRailToggle`.
- **`ordenes/index.html`** — wrapper `.cc-app` (rail + `.cc-work` con todo lo
  existente), fila de 4 KPIs de señal (Por asignar en rojo / Asignadas /
  Completadas / Entregadas) y script de rail al autenticar. Los KPIs no traen
  JS nuevo: el contenedor lleva `.estado-chips-bar` para que
  `actualizarResumen()` llene los `[data-count]`, y cada tile dispara el mismo
  handler delegado de los chips (`data-action="filtrar-estado-chip"`).
- Colores de chips de estado y badges de tabla se conservan tal cual (la
  unificación cromática con el sistema `sig--*` queda para una pasada de polish
  con feedback de uso).

### QA targets
- Desktop (>1024px): rail con módulos del rol (Órdenes activa), KPIs con los
  conteos del dataset cargado; clic en un KPI aplica el filtro de estado (los
  chips reflejan el activo); todo el flujo existente (asignar, entregar,
  intervención, presets, scan) intacto.
- Tablet/móvil (≤1024px): sin rail ni KPIs; página idéntica a antes del F2,
  con su chip bar y bottom nav.

## [Contratos — renovación sin equipo no pide seriales a inventario] — 2026-07-14

> Reporte de operaciones: en una renovación sin equipo, bodega recibía la
> "Solicitud de seriales" (confusión: no hay equipo físico que asignar) y, como
> nadie asignaba, el contrato quedaba trabado y ACTIVACIONES nunca recibía el
> correo del contrato aprobado (caso Silverking ALQ20260713-04).

- **`functions/src/triggers/contratos/onApproval.js`** —
  `onContratoAprobadoSolicitaSeriales`: si `accion === 'Renovación'` y
  `renovacion_sin_equipo`, se salta la solicitud a inventario (las líneas de
  equipos son renglones de alquiler, no entregas) y auto-completa la señal de
  seriales, igual que los contratos sin unidades. Con eso
  `onSerialesAsignadasSendPdf` envía de inmediato a activaciones el correo
  "Contrato APROBADO" con el banner de modalidad de renovación + PDF.
- **`js/pages/contratos-list.js`** — `serialesBtn`: renovación sin equipo ya no
  muestra el CTA ámbar "Seriales pendientes" (no aplica).
- **`functions/fix-renov-sin-equipo-atascados.js`** — one-off para destrabar
  contratos sin-equipo ya atascados en `seriales_estado: 'pendiente'`: escribe
  la señal `asignados` (dispara el correo a activaciones, idempotente) y limpia
  contadores de recordatorio. Dry-run por defecto; `--apply` / `--id=<docId>`.
- Sin cambios en el recordatorio diario a inventario: filtra por
  `seriales_estado == 'pendiente'`, que estos contratos ya no alcanzan.

### Deploy
- `firebase deploy --only functions:onContratoAprobadoSolicitaSeriales` + hosting.
- Tras el deploy: `node functions/fix-renov-sin-equipo-atascados.js --apply`
  para que a activaciones le llegue la renovación de Silverking.

## [Rediseño Command Center — F0 fundaciones + F1 home con señales por rol] — 2026-07-13

> Driver: `PLAN_REDISENO_COMMAND_CENTER.md` (F0+F1). Dirección aprobada sobre las
> maquetas de `Cecomunica Design System/rediseño pagina cecomunica command center/propuesta/`.
> Commits `3c2f801` (docs) + `0531689` (feat). DESPLEGADO (hosting) 2026-07-14.

- **`css/ceco-command.css`** — sistema del rediseño (tokens de marca + shell rail
  navy/workspace claro + señales `sig--*`, chips, KPIs con shimmer, stepper `flow`,
  launcher del home). Convive con `ceco-ui.css`; las páginas migran una a una.
  Inputs como `.cc-input` para no colisionar con `.input` del kit viejo.
- **`js/core/modulos.js`** — `window.MODULOS`: mapa rol→módulos extraído del home
  (fuente única para tarjetas, rail y señales) + `rolEfectivo()` ("Ver como").
  Se añade `gerente` al mapa (ausente del literal histórico del home).
- **`js/core/layout.js`** — nuevo `Layout.renderShell({active, rol, userName, title,
  back, actions})`: rail navy con grupos filtrados por `MODULOS` + topbar claro +
  drawer móvil + `setRailBadge()`. `renderTopbar` intacto (lo siguen usando las
  páginas no migradas).
- **`js/services/senalesService.js`** — conteos con agregados `count()` (compat
  ≥9.16; `aggregatesDisponibles()` degrada en silencio). Piso de permisos
  documentado contra firestore.rules (sin cambios de rules). Limitación v1
  aceptada: los conteos de órdenes incluyen soft-deleted (raros).
- **`js/pages/home-signals.js`** — fila de señales del home. Gating doble: lista
  por rol (`POR_ROL`) **y** gate de módulo (`MODULOS.puedeVer`) sobre el rol
  efectivo; una consulta que falle quita su tarjeta sin romper el home. Cache
  sessionStorage TTL 5 min por (uid, rol). Matriz: admin/gerente/jefe_taller
  S1·S3·S4·S6; recepción S1·S2·S4·S8 (sin cotizaciones); vendedor S7·S8·S1·S4;
  técnicos S5·S4P (solo lo suyo vía `tecnico_uid`); inventario S9; vista S1·S3·S4;
  contabilidad sin fila.
- **`index.html`** — home rediseñado en claro: franja navy compacta (saludo por
  hora + rol + fecha, botones perfil/admin/salir), señales, buscador con atajos
  visibles, módulos agrupados por área (Operación/Comercial/Almacén y
  finanzas/Personal, grupos vacíos se ocultan). Conserva: visibilidad por rol,
  skeletons, buscador, atajos O/P/I/C/V/Q/X/F, banner "Ver como" (ahora vía
  `MODULOS.rolEfectivo`). Nuevas tarjetas Mi Perfil (todos) y Panel de
  Administración (solo admin, oculto al impersonar).

### QA targets
- Login recepción: señales Por asignar / Mostrador / Completadas / Contratos por
  activar; sin tarjeta ni señal de cotizaciones/inventario/facturación.
- Login técnico: solo "Mis órdenes asignadas" y "Mis completadas" (conteos propios).
- Login contabilidad: sin fila de señales; solo Facturación + Personal.
- Admin con `?as=tecnico`: banner "modo visual", señales y tarjetas del técnico
  (los conteos "míos" del admin serán 0 — correcto, es su uid real).
- Segunda visita al home en la misma sesión: señales instantáneas (cache 5 min).

## [KPIs Junta — fase 4: snapshot PDF server-side + respaldos] — 2026-07-13

> Driver: `PLAN_KPI_REPORT.md` F4. DESPLEGADO (functions + storage + hosting).

- **Callable `kpiReportSnapshot`** (admin-only, 1GiB/120s): `generate` recibe el HTML ya renderizado de la página del reporte (única fuente de verdad del render), lo convierte a PDF con Puppeteer (carta, `preferCSSPageSize`) y lo archiva en `kpi_reports/{mes}/…pdf` estampando `pdf_path`/`pdf_generated_at`/`_by`; `url` firma una URL v4 de 10 min; `archiveSource` respalda el xlsx fuente en `kpi_reports_fuentes/` (valida magic PK + tamaño).
- **storage.rules**: `kpi_reports/**` y `kpi_reports_fuentes/**` con `read, write: if false` — los bytes solo se alcanzan por las URLs firmadas del callable (mismo criterio que los paths PII).
- **Flujo publicar**: al publicar un mes desde el archivo se navega a `kpi-reporte-print.html?mes=X&archivar=1`, que genera el snapshot automáticamente tras el render. La página del reporte gana botón "Archivar PDF" + indicador "PDF archivado el … · ver"; el archivo muestra botón PDF en las filas con snapshot. El snapshot de un mes en borrador conserva la marca de agua.
- **Respaldo del Excel fuente**: tras un import exitoso se sube el workbook original vía `archiveSource` (best-effort, no bloquea).
- **Exportar histórico**: botón en el archivo que genera `Historico KPIs Junta AAAA-MM-DD.xlsx` (formato plantilla re-importable + columnas estado/comentarios, que el import ignora).
- **Fix de datos vs reporte viejo**: el Excel era internamente inconsistente en activaciones brutas YTD 2025 (388 no cuadra con bajas 240 + netas +242); la serie mensual derivada (Mar-2025 = 94, consistente con la base de suscriptores 4016→4070) da 482, que es lo que muestra el módulo.
- Snapshot E2E validado localmente (Chrome local + Storage real): `kpi_reports/2026-06/…pdf` generado — 3 páginas, marca BORRADOR, gráficas y tipografía correctas.

## [Módulo Reporte KPIs Junta — archivo mensual + reporte ejecutivo] — 2026-07-13

> Driver: `PLAN_KPI_REPORT.md`. Convierte el reporte mensual a la junta (Excel a mano + rediseño HTML one-off) en un módulo del panel admin. Commit `5e791d5`. DESPLEGADO (rules + hosting) y backfilleado.

- **Colección `kpi_reports`** — un doc por mes (ID `YYYY-MM`) con métricas del Financial Report (recurrente Kenwood/Hytera, ventas, otros, ajustes, total, subs, brutas/bajas, churn) + `comentarios{ingresos,recurrente,suscriptores}` + `estado` borrador/publicado + `concilia`. Reglas: read/write solo admin (data financiera de junta — protección real, no solo UI).
- **`admin/kpi-reportes.html`** — archivo del módulo: lista de meses, importación del xlsx con preview/diff (nuevo/cambiado/igual; conserva comentarios y estado; idempotente), captura/edición manual con validación de conciliación en vivo, publicar/despublicar.
- **`admin/kpi-reporte-print.html`** — el reporte ejecutivo con el rediseño (`?mes=YYYY-MM`): port vanilla de las 4 gráficas SVG (sin React), YTD/comparativos vs año anterior calculados, marca de agua BORRADOR, descarga = imprimir a PDF (letter portrait). CSS autónomo como los demás print templates.
- **Dominio**: `kpiDerived.js` (YTD, variaciones, series 12m, ARPU, netas — puro) y `kpiImport.js` (parser del workbook, compartido frontend/backfill). Hallazgos de la fuente codificados: la fila que alimenta el total es "Otros" (no "Otros Ingresos", vacía); Mar-2025 sin brutas → derivada de netas+bajas; solo 2022+ es confiable.
- **Backfill ejecutado**: `functions/backfill-kpi-reports.js` (patrón `backfill-*.js`, ADC) — 54 meses 2022-01→2026-06, todos concilian, re-run = 0 cambios. Históricos `publicado`; 2026-06 `borrador` con los comentarios del rediseño (placeholders `[detallar…]` pendientes de gerencia).
- **Seguridad**: `public/brand/kpi report/` (xlsx confidencial) excluida del deploy de hosting (`firebase.json`) y de git (`.gitignore`); verificado 404 en producción.
- **Plantilla de carga** (follow-up mismo día): botón "Plantilla" en kpi-reportes descarga `Plantilla KPIs Junta.xlsx` (hoja KPIs: una fila por mes con headers claros y los últimos 2 meses archivados como ejemplo + hoja Instrucciones). `KpiImport` ahora auto-detecta formato: PLANTILLA (tabular) o Financial Report legacy. En la plantilla el total es opcional (se calcula de los componentes); mes acepta `AAAA-MM`, `jul-26` o celda fecha; pre-2022 se omite con aviso.

### QA targets
- Como admin: Panel → "Reporte KPIs Junta" → tabla con 54 meses; "Ver" en Junio 2026 → reporte con cifras del rediseño ($1,038,045 YTD, −1.0%, 3,957 subs) y marca BORRADOR; Imprimir → PDF carta.
- Editar Junio 2026 → completar placeholders de comentarios → Publicar → la marca desaparece.
- Re-importar el mismo xlsx → preview muestra "54 sin cambios", botón deshabilitado.
- Como no-admin: /admin/kpi-reportes.html redirige; lectura de `kpi_reports` denegada por rules.

## [Mejoras a "Cotizar desde orden" — feedback de taller (Solangel)] — 2026-07-06

> Driver: `PROMPT_FIX_COTIZAR_ORDEN_SOLANGEL.md` (correo de Solangel Ho Sang 2026-07-03, 6 hallazgos). Rama `feat/cotizar-orden-solangel`, un commit por tarea. NO desplegado — pendiente de revisión.

- **Tarea 4 — Autosave de cotización** (`5f9e68c`): borrador por usuario en `ordenes_de_servicio/{id}/borradores_cotizacion/{uid}` con debounce 600ms + flush en `pagehide`; al reabrir ofrece restaurar (borradores >7 días se descartan); se borra al generar. Nuevos métodos `get/set/deleteBorradorCotizacion` en `OrdenesService`.
- **Tarea 6 — Selección de materiales en la intervención** (`6b03403`): sección "Materiales / piezas" en el modal de trabajo técnico (`ordenes/index.html` + `ordenes-equipos.js`) con modal de búsqueda (`PiezaSearch`), qty, tipo cobro/garantía y precio editable; guarda en la subcolección `consumos` (esquema legacy), descuenta stock (`ajustarDelta`) y reactiva el escritor de `analytics_piezas_modelo` (`incrementarUsoAnalytics`, huérfano desde que se eliminó trabajar-orden en `b4cefac`). `cotizar-orden.js` precarga los consumos de cobro como líneas al abrir (skip si se restauró borrador).
- **Tarea 1 — Jefe de taller** (`8675dbb`): nueva clave `empresa/config.email_taller` (`tallerEmailTo()` en `mailRecipients.js`) sumada a los correos de orden COMPLETADA (`onComplete.js`) y nota de entrega (`confirmarEntrega`), configurable desde admin/config.html como user-picker ("Taller — Notificaciones"); `fotos-taller.js` permite eliminar a admin/jefe_taller/uploader; el menú ⋯ de la orden gana rama `jefe_taller` con "Imprimir / documentos" + notas técnicas.
- **Tarea 5 — Correos estructurados** (`c9087eb`): la nota de entrega adjunta los consumos por equipo (snapshot mínimo) y `emailRenderer` renderiza una sub-tabla "Repuestos / accesorios utilizados — modelo · serie" por radio; precio/tipo solo en correos internos (`data.interno` por destinatario). El correo de aprobación de cotización agrupa renglones por `it.spec` (contexto de equipo).
- **Tareas 2–3 — Catálogo** (`a2361c1`): nombres del drawer legibles en iPad (line-clamp 2 + `title`, panel ≤1024px); campo opcional `categoria` en `inventario_piezas` editable en piezas-tarifas; el drawer agrupa por categoría (colapsable, "Sin categoría" al final) con sección "Sugeridas para {modelo}" vía `getTopByModelo`.

### QA targets
- Cotizar una orden, llenar líneas, cerrar pestaña, reabrir → ofrece restaurar borrador; generar → el borrador desaparece.
- Como técnico: modal de intervención → "Seleccionar materiales" → registrar 2 piezas de cobro → abrir "Cotizar orden" → las 2 líneas aparecen precargadas con SKU/precio; `analytics_piezas_modelo.usos_cobro` incrementa.
- Como jefe_taller: configurar `empresa/config.email_taller`, completar una orden → recibe el correo; ve "Eliminar" en fotos de taller; menú ⋯ muestra "Imprimir / documentos".
- Nota de entrega: correo interno muestra tabla de repuestos con precio; el del cliente sin precio.
- Drawer de catálogo en iPad (≤1024px): nombres en máx. 2 líneas; sin búsqueda se ve "Sugeridas para {modelo}" + grupos por categoría.

## [Ordenes index improvements — batch 21: §3.7 ordenes-index.css cleanup] — 2026-05-19

> Driver: `ORDENES_INDEX_IMPROVEMENTS.md` §3.7 — the 4,362-line file was the maintenance hotspot. Cleanup ran in 7 ordered buckets with one commit per bucket so any regression bisects cleanly.

### Result
- `public/css/ordenes-index.css`: **4,362 → 3,315 lines (–1,047, –24%)**
- `public/css/ceco-ui.css`: 1,139 → 1,350 lines (+211 from the modal extraction in bucket 1)

### Per-bucket summary
| Bucket | Commit | Lines | Highlights |
|---|---|---:|---|
| 5 — formatting collapse | `ce20349` | –542 | 135 single-decl + 91 two-decl rules onto one line. |
| 2 — dead CSS sweep | `46ec4cb` | –184 | `.toast--*`, `.btn-wrap`, `.alert-modal-*`, `.resumen-chips`, `.card-contrato .t1/.t2/.estado`, duplicate `@keyframes fadeIn`. |
| 1 — modal extraction | `335d1b0` | –312 | `.notas-modal`, `.text-modal-*`, `.overflow-menu-*` promoted to `ceco-ui.css`. |
| 6 — mobile/desktop dedupe | `0b63a9a` | –3 | Standalone 5-line `@media` blocks merged into their siblings. |
| 3 — letter consolidation | `591ef89` | –6 | 4 dead-cascade duplicates removed; 22 letter-prefix labels stripped. |
| 4 — token fallback drop | `1a15a08` | 0 (–303 B) | 43 `var(--token, #hex)` → `var(--token)`. `px → --sp-*` deferred. |

### Bugs incidentally fixed
- **Toast visibility** — the deleted `.toast { opacity: 0 }` page-local rule was clobbering `ceco-ui.css`'s `.toast` animation final state. Toasts now use the canonical `.toast.ok` / `.toast.bad` styling.

### Decisions documented in §3.7
- Cross-cascade `@media` merge skipped (too risky for marginal gain).
- `px → --sp-*` migration deferred — 340+ values, no line payoff, easier in a focused pass.
- Letter-coded section headers stripped (`/* J) ... */` → `/* ... */`).
- All `var(--token, #hex)` defensive fallbacks dropped — tokens are reliable now.

### QA targets
- Open `/ordenes/` — cards view, table view, both should render identically to pre-cleanup
- Open *Notas técnicas* modal — same styling (extracted to `ceco-ui.css`)
- Trigger a toast (e.g. asignar técnico) — visible, slides in via `ceco-ui.css` animation
- Open the *Equipos / Copiar seriales* text modal — same styling
- Open overflow menus (row `⋯`, topbar) — both `.open` and `.show` toggle classes supported now

## [Ordenes index improvements — batch 20: UX redesign §4.2 + §4.3 + §4.4] — 2026-05-18

> Driver: Tier-4 UX overhaul from `ORDENES_INDEX_IMPROVEMENTS.md`. Three intertwined changes shipped together because they share selectors and styles — splitting would have meant double-touching the same CSS region. View toggle defaults to cards; users can revert to the legacy table via topbar (preference persisted in `localStorage`).

### Added — §4.2 Card-style row
- **Topbar view toggle** (`[grid][table]`) in [public/ordenes/index.html](public/ordenes/index.html). Action handlers `set-view-cards` / `set-view-table` in [public/js/pages/ordenes-events.js](public/js/pages/ordenes-events.js).
- **`getOrdersView()` + `setOrdersView(mode)`** in [public/js/pages/ordenes-ui.js](public/js/pages/ordenes-ui.js) — reads/writes `ordenes:view-mode` (values: `cards` (default) | `table`) in localStorage and toggles `body.orders-view--cards` / `body.orders-view--table`. An IIFE at script-load applies the saved preference before first paint.
- **CSS card layout** in [public/css/ordenes-index.css](public/css/ordenes-index.css) — gated by `@media (min-width: 769px)` so mobile keeps its own `#ordersCards` grid. The `<table>` markup is untouched; CSS flips each `tr[data-orden-row]` into a 3-col × 3-row grid: Row 1 = ID + Cliente + Estado pill, Row 2 = Tipo (muted, full-width), Row 3 = Técnico + Entrega (muted). Actions cell spans all 3 rows in col 3. Fecha creación hidden in cards (still visible in table). Expanded `tr.filaDetalle` becomes a panel flush under the active card via negative `margin-top`.

### Added — §4.3 Chip filter bar
- **`#estadoChipsBar`** in [public/ordenes/index.html](public/ordenes/index.html) — five chips (Todas + 4 estados) above the existing toolbar. Each chip shows a live count (`<span data-count="...">`). `role="tablist"` + `aria-selected` + ARIA tabs semantics. Mobile hides this bar (mobile already has `#mobileEstadoChips` in the drawer).
- **`filtrarPorChipEstado(el)` + `syncEstadoChipsFromSelect()`** in [public/js/pages/ordenes-filters.js](public/js/pages/ordenes-filters.js). The chip handler mirrors the chosen estado into the now-hidden `<select id="filtroEstado">` and delegates to `filtrarPorEstado` — keeps `getActiveFilters()`, URL serializer, and presets working unchanged. `_applyURLToFilters` now also syncs chip state on URL/preset apply and `popstate`.
- **Per-estado palette** on active chips matches the row `.estado-pill` palette (POR ASIGNAR critical-red, ASIGNADO warning-amber, COMPLETADO brand-blue, ENTREGADO online-green) so the active filter visually echoes the rows it surfaces.
- **`actualizarResumen` rewritten** in [public/js/pages/ordenes-render.js](public/js/pages/ordenes-render.js) — counts now come from the unfiltered `APP.state.orders` so chip counts reflect the dataset, not the current filter view. Filled into `[data-count="..."]` on the chip bar.

### Added — §4.4 Typography hierarchy
- **Desktop table tier system** in `ordenes-index.css` — `tbody td:nth-child(1)` (ID) and `(2)` (cliente) bold + `--fg-1` + 14 px; `(3)` técnico, `(4)` tipo, `(6)` fecha-creación, `(7)` fecha-entrega muted + `--fg-3` + 13 px. `thead th` uppercase-tracked + smaller. tabular-nums on the ID column and date columns.
- **Mobile card BEM extraction** in [public/js/pages/ordenes-render.js](public/js/pages/ordenes-render.js) — replaced 5+ inline `style=` attributes with `card-contrato__tier1` / `tier2` / `tier3` / `id` / `cliente` / `tipo` / `tecnico` classes. The mobile card now also surfaces the `estado-pill` (with dot) in the top-right of tier 1, matching the desktop card-view's pill placement.

### Changed
- Estado dropdown (`<select id="filtroEstado">`) is now visually hidden (`.filter-field--hidden`) but kept in the DOM as the canonical state holder.
- Mobile cards no longer use the ad-hoc `<span class="estado">` with inline-style background; they use the shared `.estado-pill` palette like the desktop rows.

### Files touched
- HTML: `public/ordenes/index.html` (chip bar + view toggle + filtroEstado hide hook)
- CSS: `public/css/ordenes-index.css` (~330 new lines; §4.2 + §4.3 + §4.4 blocks)
- JS: `public/js/pages/ordenes-render.js` (mobile card markup + actualizarResumen)
- JS: `public/js/pages/ordenes-filters.js` (chip handler + URL/popstate sync + limpiarFiltros chip reset)
- JS: `public/js/pages/ordenes-events.js` (3 new action handlers)
- JS: `public/js/pages/ordenes-ui.js` (`setOrdersView` + persistence + init)
- Docs: `ORDENES_INDEX_IMPROVEMENTS.md` — §4.2 + §4.3 + §4.4 marked shipped; status block updated.

### UX
- Default first-load view is **cards** — denser visual scan, three-tier rhythm per row. Power users (admin/recepción doing bulk triage) can switch to **table** via the topbar toggle and the preference persists.
- Chip bar makes estado the primary filter affordance — one click vs. open-dropdown-then-pick. Counts are visible at all times.

## [Ordenes index improvements — batch 19: server-side email render] — 2026-05-18

> Driver: `ORDENES_INDEX_IMPROVEMENTS.md` §3a.12 — single source of truth for entrega email branding/i18n; eliminates the duplicate inline 70-line template literal that lived in the frontend.

### Added
- **`buildBodyNotaEntrega({ orden, ordenId, opts })`** in [functions/src/domain/emailRenderer.js](functions/src/domain/emailRenderer.js). Renders the entrega email body server-side; two branches (normal delivery vs `noRecibido`) match the frontend behavior. Every interpolation goes through a new module-level `escapeHtml`. `fechaISO` from the caller is honored so the rendered date matches the moment the entrega was confirmed (not the moment the queue worker fires).
- **`renderByTemplate(data)` dispatcher** in the same file. `onMailQueued` consults it first; returns `null` for unknown templates so legacy `html` / `bodyContent` paths still work. `nota_entrega` is the first registered template. Adding a new template = add a `buildBody*` + a case in the switch.

### Changed
- [functions/src/triggers/mail/onMailQueued.js](functions/src/triggers/mail/onMailQueued.js) — render precedence is now `template` → `html` → `bodyContent`. Error message updated.
- [public/js/pages/ordenes-flujo.js](public/js/pages/ordenes-flujo.js) `confirmarEntrega` — enqueues `{ template: 'nota_entrega', data: { ordenId, orden, opts } }` instead of pre-built HTML. New private `_ordenEmailSnapshot(orden)` distills the order doc to the four fields the email needs (cliente_nombre, tecnico_asignado, tipo_de_servicio, filtered equipos) so `mail_queue` docs don't leak the whole order.
- Deleted the local `_buildEmailHtml` (~90 lines of template literals) — single source of truth lives server-side now.

### Docs
- [ARQUITECTURA_CECOMUNICA.md](ARQUITECTURA_CECOMUNICA.md) §6.4 documents the `template` → `html` → `bodyContent` precedence and the contract for adding new templates.
- [ORDENES_INDEX_IMPROVEMENTS.md](ORDENES_INDEX_IMPROVEMENTS.md) §3a.12 marked shipped; §3a entrega-flow status line updated.

### Security
- Server-side `escapeHtml` now owns all entrega-email escaping. The frontend was already escaping via `escapeHtml` from `ordenes-state.js`; moving to the CF removes the risk that a future caller bypasses the helper and ships raw user input into an email.

### Deploy
- `firebase deploy --only functions:onMailQueued` picks up the new renderer.
- Frontend ships immediately on hosting deploy; no migration needed (existing `mail_queue` docs in flight still render via the legacy `html` field).

## [Ordenes index improvements — batch 18: PII purge as manual callable + doc notes] — 2026-05-18

> Driver: stakeholder feedback after batch 17 — want to review what would be deleted before any first run, and prefer explicit triggering over a nightly cron until retention policy is formally documented for clients. Also closes the SVG decision in §3a.7 (not pursuing).

### Changed
- **`purgePIIRetention` is now a callable HTTPS function, not a scheduled cron.** [functions/src/triggers/scheduled/purgePIIRetention.js](functions/src/triggers/scheduled/purgePIIRetention.js) swapped the `onSchedule("every day 03:00", TZ=America/Panama)` wrapper for `onCall`. Inner purge logic is unchanged. Admin-only — checks `usuarios/{caller.uid}.rol === 'admin'`, otherwise throws `permission-denied`. Accepts `{ dryRun: true }` (returns `candidates` + a `sample[]` of up to 50 paths without deleting) and `{ retentionDays: <n> }` to override the 90-day default for one-off invocations. When purging for real, also stamps `identificacion_purged_by: <caller-uid>` on the order doc for audit attribution.
- Path remains under `triggers/scheduled/` to keep diff minimal; the file header explicitly documents both the callable wrapper and how to revert to a cron if needed. Trigger total recomputed as **2 HTTP + 1 callable + 9 Firestore triggers = 12 CFs**.

### Decisions
- **§3a.7 SVG signature — not pursuing.** Updated [ORDENES_INDEX_IMPROVEMENTS.md](ORDENES_INDEX_IMPROVEMENTS.md) §3a.7 with strikethrough + rationale: PNG capture with DPR scaling (§3a.5 shipped) is sufficient for current operational use. Re-evaluate only if entrega flow becomes legally critical.

### Docs
- [ARQUITECTURA_CECOMUNICA.md](ARQUITECTURA_CECOMUNICA.md) §5.5 retention table now flags purga as **manual**; new paragraph documents the invocation contract (`dryRun`, `retentionDays`, admin gate, `permission-denied` for non-admins).
- §6.1 file-tree comment for `scheduled/purgePIIRetention.js` annotated as "callable manual, no cron".
- §6.3 trigger row updated: trigger type now `onCall (callable HTTPS, admin-only)`, responsibility describes `dryRun`/`retentionDays`/`identificacion_purged_by` audit field.

### How to invoke
```js
// dry run (preview without deleting)
firebase.functions().httpsCallable('purgePIIRetention')({ dryRun: true })
// real purge with default 90-day retention
firebase.functions().httpsCallable('purgePIIRetention')({ dryRun: false })
// override retention for one-off (e.g. compliance request)
firebase.functions().httpsCallable('purgePIIRetention')({ dryRun: false, retentionDays: 30 })
```

### Deploy
- `firebase deploy --only functions:purgePIIRetention` — replaces the previously-deployed scheduled version. Cloud Scheduler will drop its registration for the renamed trigger type automatically; verify via `firebase functions:list`.

## [Ordenes index improvements — batch 17: presets + hover actions + PII retention] — 2026-05-18

> Driver: `ORDENES_INDEX_IMPROVEMENTS.md` §5.5 + §5.2 + §3a.3. §5.1 (bulk operations) marked out-of-scope per stakeholder feedback — orders are managed one at a time today.

### Added
- **Saved filter presets** (`ORDENES_INDEX_IMPROVEMENTS.md` §5.2). New `OrdenesPresets` API in [public/js/pages/ordenes-presets.js](public/js/pages/ordenes-presets.js) stores up to 20 named presets in `localStorage` (key `ordenes:filter-presets:v1`). Each preset captures the URL search string from §5.4, so save+load round-trips the full filter state including sort + soloMias. Markup adds a "Presets" dropdown to the filter toolbar; first item is "Guardar filtros actuales…" (prompts via `Modal.prompt`), followed by saved presets each with a load button and an inline × delete. Saving with an existing name updates that preset in-place. Wired four new data-action handlers in `ordenes-events.js` (`toggle-presets-menu`, `guardar-preset`, `cargar-preset`, `eliminar-preset`).
- **PII retention Cloud Function** (`ORDENES_INDEX_IMPROVEMENTS.md` §3a.3). New `purgePIIRetention` scheduled trigger in [functions/src/triggers/scheduled/purgePIIRetention.js](functions/src/triggers/scheduled/purgePIIRetention.js) runs daily at 03:00 America/Panama. Lists every object under `ordenes_identificacion/` + `entregas_identificacion/`; for any with `timeCreated > 90 days`, deletes the Storage object, parses the `ordenId` from the filename, and clears the order doc's `identificacion_url` while stamping `identificacion_purged_at: serverTimestamp()` + `identificacion_retention_days: 90` for audit. Signatures in `ordenes_firmas/` are deliberately not touched — legal-adjacent evidence of delivery. Registered in `functions/index.js`; total CF count 11 → 12 (2 HTTP + 10 triggers).

### Style
- **Hover-revealed quick actions** (`ORDENES_INDEX_IMPROVEMENTS.md` §5.5). `.acciones-wrap` inside `tr[data-orden-row]` now defaults to `opacity: 0.45` and jumps to `1` on `:hover`, `:focus-within`, or when the row is expanded (`.activo`). 120 ms transition. Touch devices (`@media (hover: none)`) keep full opacity since they have no hover state. Mobile cards layout is unaffected (different markup, no `.acciones-wrap` wrapper).

### Decisions
- **§5.1 bulk operations — not pursuing.** Updated [ORDENES_INDEX_IMPROVEMENTS.md](ORDENES_INDEX_IMPROVEMENTS.md) §5.1 to mark as out-of-scope. Operationally the team manages orders one at a time today; no current workflow benefits from bulk re-assign / print / export. Strikethrough preserved for context; re-evaluate if a sustained 10+/day batch flow appears.

### Docs
- [ARQUITECTURA_CECOMUNICA.md](ARQUITECTURA_CECOMUNICA.md) §5.5 (Storage table) extended with a retention column; §6.1 file tree adds the new `scheduled/` directory; §6.3 trigger table adds `purgePIIRetention` row.

### Deploy
- `firebase deploy --only functions:purgePIIRetention` — the scheduled trigger registers itself with Cloud Scheduler on first deploy. No backfill needed; runs nightly going forward.

## [Ordenes index improvements — batch 16: audit-log timeline] — 2026-05-18

> Driver: `ORDENES_INDEX_IMPROVEMENTS.md` §5.7 + the `os_logs` asymmetry noted in §3a.9.

### Added
- **Audit-log timeline** in the expanded row in [public/js/pages/ordenes-render.js](public/js/pages/ordenes-render.js). New `_buildTimelineHTML(ordenData)` helper derives entries from the `fecha_*` timestamps the lifecycle handlers already write (`fecha_creacion`, `fecha_asignacion`, `fecha_completado`, `fecha_entrega`, `fecha_eliminacion`), sorts ascending, and renders a vertical timeline. Each entry shows the action, formatted date (`Mar 18 14:32`), and "by" line where available (`tecnico_asignado` for ASIGNAR, `completado_por_email` for COMPLETAR, `entrega_por_email` for ENTREGAR). Section title "Línea de tiempo" appears between the resumen-operativo block and the equipos table.
- `formatFechaHora(ts)` in [public/js/pages/ordenes-state.js](public/js/pages/ordenes-state.js) — compact `DD Mmm HH:MM` formatter using `es-PA` locale. Falls back to date-only `formatFecha` when the timestamp can't be `.toDate()`'d (uncommitted serverTimestamp).
- `.timeline-orden` block styles in [public/css/ordenes-index.css](public/css/ordenes-index.css). Vertical connector line with per-state dot colors that mirror the `.estado-pill` palette (warning amber for asignado/no-recibido, brand blue for completado, online green for entregado, critical red for eliminado).

### Changed
- **`os_logs` now covers all three transitions** (`ORDENES_INDEX_IMPROVEMENTS.md` §3a.9 — was previously asymmetric, only ENTREGAR wrote). `OrdenesService.assignTechnician` and `completeOrder` in [public/js/services/ordenesService.js](public/js/services/ordenesService.js) now append `{ action: 'ASIGNAR'|'COMPLETAR', by: <uid> }` entries via `arrayUnion`.
- `completeOrder` additionally captures `completado_por_uid` and `completado_por_email` so the timeline can attribute the action — previously only the timestamp was recorded.
- Updated [ARQUITECTURA_CECOMUNICA.md](ARQUITECTURA_CECOMUNICA.md) §5.4 to reflect the new symmetric audit coverage.

### UX impact
- Staff can now answer "when did this orden last move?" without leaving the page — the timeline lives inline in every expanded row.
- Combined with §3.1 live updates, the timeline updates in real time as another user advances the orden through its states.

## [Ordenes index improvements — batch 15: onSnapshot live updates] — 2026-05-18

> Driver: `ORDENES_INDEX_IMPROVEMENTS.md` §3.1 — biggest Tier-3 UX win.

### Added
- **Live first-page updates via `onSnapshot`.** New `OrdenesService.subscribeFirstPage({ userRole, userId, limit, onUpdate, onError })` in [public/js/services/ordenesService.js](public/js/services/ordenesService.js) returns an unsubscribe function. Shares the role-filtered + `orderBy fecha_creacion desc` + `limit(pageLimit)` query construction with `loadOrders` via a new private `_buildOrdersQuery()` helper.
- New `_iniciarSnapshotInicial()` / `_detenerSnapshotInicial()` pair in [public/js/pages/ordenes-data.js](public/js/pages/ordenes-data.js). Listener merges live results with previously-paginated entries (live wins on `ordenId` collision, older paginated orders past the first-page cursor are preserved). Calls `aplicarFiltrosCombinados()` on every snapshot fire so active filters still apply. Auto-stops on `pagehide`.

### Changed
- `cargarOrdenesYEquipos(true)` now delegates to `_iniciarSnapshotInicial()` — same public signature, but the initial load is now a live subscription instead of a one-shot read. `cargarOrdenesYEquipos(false)` (pagination via "Cargar más") remains a one-shot read past the cursor.
- The `pageshow` handler in [public/js/pages/ordenes-index.js](public/js/pages/ordenes-index.js) re-establishes the subscription instead of forcing a manual reload — safer on Safari BFCache where the underlying connection may have dropped.
- `renderOrdersList` in [public/js/pages/ordenes-filters.js](public/js/pages/ordenes-filters.js) now snapshots the set of currently-expanded `tr.activo` ordenIds before clearing and re-expands them after re-render. Without this, every snapshot fire would collapse any row the user had open mid-task.

### Removed
- Four `setTimeout(() => { APP.state.orders = []; APP.state.lastVisible = null; cargarOrdenesYEquipos(true); }, 1000)` blocks in [public/js/pages/ordenes-flujo.js](public/js/pages/ordenes-flujo.js) (after `assignTechnician`, `completeOrder`, `deleteOrder`, `confirmarEntrega`). The 1 s pause was code-smell waiting for CF triggers to settle — onSnapshot picks up the Firestore write within milliseconds, no manual reload needed.

### UX impact
- Lifecycle actions (asignar, completar, eliminar, entregar) reflect in the UI within milliseconds instead of after a 1 s pause.
- Two staff members editing in different tabs now see each other's changes in real time.
- No more stale-state-after-CF window where the user could click again before the reload finished.

### Known limitation
- `filtrarPorEstado` runs a bespoke one-shot query (`OrdenesService.filterByStatus`, limit 200) that can return more rows than the live first page. When the snapshot subsequently fires, the re-render falls back to `APP.state.orders` (first-page-sized) filtered client-side by `filtroEstado`. Users on this path may see fewer rows than the original badge-filter result. Fix is to either (a) make `filtrarPorEstado` write into `APP.state.orders` or (b) drop the bespoke path and rely on the first-page subscription + client filtering. Deferred — uncommon path in practice.

### Cost note
- Per the doc: snapshot listeners cost 1 read + 1 per change. Idle sessions are cheaper than the previous polling pattern; active sessions are roughly comparable. Net effect: roughly neutral or favorable in steady state.

## [Ordenes index improvements — batch 14: URL state + entrega modal a11y + persistence check] — 2026-05-18

> Driver: `ORDENES_INDEX_IMPROVEMENTS.md` Tier 3. Closes §3.3, §3a.11, and §5.4.

### Added
- **URL filter state** (`ORDENES_INDEX_IMPROVEMENTS.md` §5.4). Filters now serialize to the URL via `history.replaceState` so refresh preserves them, copy-paste-link reproduces the view, and back/forward navigates filter history. Implementation in [public/js/pages/ordenes-filters.js](public/js/pages/ordenes-filters.js):
  - `_syncFiltersToURL()` encodes `#filtroOrden`, `#filtroCliente`, `#filtroSerial`, `#filtroTipo`, `#filtroEstado`, `#filtroTecnico`, `#toggleMisOrdenes`, plus `APP.state.sortField` and `sortAscending`. URL keys are full names (`orden`, `cliente`, `serial`, `tipo`, `estado`, `tecnico`, `mias`, `sort`, `asc`).
  - `_applyURLToFilters()` reads the params, populates the DOM inputs, mirrors to mobile drawer counterparts, and returns whether anything was applied.
  - Quick-search (`#filtroRapido`) intentionally NOT serialized — ephemeral by design.
  - `popstate` listener re-applies URL state then calls `aplicarFiltrosCombinados`.
- Hooked sync into `aplicarFiltrosCombinados`, `filtrarOrdenes`, `filtrarPorEstado`, `limpiarFiltros`, `cambiarOrden`, `cambiarDireccionOrden`. The page-load chain in [public/js/pages/ordenes-index.js](public/js/pages/ordenes-index.js) calls `_applyURLToFilters()` after the filter dropdowns are populated and before the initial data load, so sort + soloMias take effect on the first render.

### Refactor
- **Entrega modal now uses `Modal.open()`** (`ORDENES_INDEX_IMPROVEMENTS.md` §3a.11). `abrirModalEntrega` / `cerrarModalEntrega` in [public/js/pages/ordenes-flujo.js](public/js/pages/ordenes-flujo.js) switched from `APP.utils.show/hide` to `Modal.open('modalEntrega')` / `Modal.close('modalEntrega')`. The focus-trap and Escape-to-close from QW5 now apply to the entrega flow too. ARIA attrs were already in place from batch 11. Backdrop-click handler is still wired separately since `Modal.open` doesn't cover that.

### Verified
- **`enablePersistence` is wired correctly** (`ORDENES_INDEX_IMPROVEMENTS.md` §3.3). [public/js/firebase-init.js:20](public/js/firebase-init.js#L20) calls `firebase.firestore().enablePersistence({ synchronizeTabs: true })` with a `.catch()` that logs `err.code`. Safari ITP and multi-tab failures surface to the console rather than failing silently. No code change needed.

## [Ordenes index improvements — Tier 1 + Tier 2 roll-up] — 2026-05-18

Summary of the 13 atomic commits below that closed Tier 1 (P0 cost/blockers) and Tier 2 (QW quick wins) of `ORDENES_INDEX_IMPROVEMENTS.md`. Roll-up is informational — individual batch sections retain the per-commit detail.

### Tier 1 — P0 cost & deploy-blockers (4 commits)
| Commit | Item | Headline impact |
|---|---|---|
| `2700b61` `infra(storage)` | §3a.2 storage.rules | Deploy-blocker resolved; per-path allowlists for 6 Storage paths |
| `8d71a93` `perf(ordenes)` | §1.2 `cliente_nombre` denorm | ~720k reads/day eliminated from `cargarClientes` |
| `07cdae7` `perf(ordenes)` | §1.3 responsive single-layout | Halved DOM size on every render (mobile cards XOR desktop table) |
| `8b0ade6` `perf(ordenes)` | §1.1 `searchTokens` indexed search | Search cost O(collection) → O(matches); ~2.4M → ~12k reads/day |

### Tier 2 — Quick wins (5 commits, 16 QW items)
| Commit | QW items |
|---|---|
| `69d685a` (earlier session, 4-batch wrapper) | QW1 toasts, QW2 modals, QW3 prompt→Modal.prompt, QW6 `<th scope>`, QW7 `aria-live`, QW8 keyboard row toggle, QW12 console.log markers, QW13 auth fallback, QW16 `:focus-visible` (verified shipped in `b9ef6c8`) |
| `95c933a` `style(ordenes)` | QW10 estado-pill AA palette, QW15 empty-state UI |
| `76b9b00` `refactor(ordenes)` | QW9 entrega-modal CSS extraction (50 → 15 inline styles) |
| `51c7071` `perf+a11y(ordenes)` | QW4 row event delegation, QW5 modal focus trap |
| `a65ae7d` `feat(ordenes)` | QW11 skeleton-row loader |
| `d0ed77f` `feat(ordenes)` | QW14 IntersectionObserver auto-load |

### Deploy order for Tier 1
The cost-curve fixes are mostly safe to deploy in any order (the searchTokens fallback covers the migration window), but for cleanest activation:
1. `firebase deploy --only storage` — needed before next entrega in prod
2. `firebase deploy --only functions:onOrdenWriteSearchTokens`
3. `cd functions && node backfill-search-tokens.js --dry-run`, then without `--dry-run`
4. `firebase deploy --only hosting`

### Still open
- §3a.3 (PII retention CF), §3a.11 (entrega → `Modal.open`), §3a.12 (server-side email render).
- Tier 3: §3.1 (`onSnapshot` live updates), §3.2 (modular Firebase SDK), §3.3 (`enablePersistence` verify), §5.4 (URL filter state — 2 h, high leverage).
- Tier 4: §4.x card-style redesign, chip filter bar; §5.x bulk ops, saved filters, BarcodeDetector.

---

## [Ordenes index improvements — batch 13: intersection-observer auto-load] — 2026-05-18

> Driver: `ORDENES_INDEX_IMPROVEMENTS.md` QW14. Last item in the Tier-2 quick-win block.

### Added
- `#btnCargarMas` now triggers `cargarOrdenesYEquipos(false)` automatically when it scrolls within 200 px of the viewport (top or bottom). Implementation in [public/js/pages/ordenes-index.js](public/js/pages/ordenes-index.js) wraps the existing click handler with a single `triggerLoadMore()` function that gates on:
  - `_autoLoadInFlight` flag — prevents double-fires while a load is mid-flight (the `IntersectionObserver` can fire repeatedly during scroll)
  - `btnCargarMas.disabled` — respects the manual disable used when no more pages
  - `btnCargarMas.style.display === "none"` — respects the hide used after a filtered search returns < page-size results
- The button stays in the DOM as a manual fallback for environments without `IntersectionObserver` and for users who prefer explicit pagination. The IO is set up only when the API is available (it's universal in browsers from 2017+ but the guard is cheap).
- `rootMargin: "200px 0px 200px 0px"` so the prefetch starts a bit before the button is actually visible — keeps the load invisible during normal scrolling.

### Tier 2 closed
All seven Tier-2 quick wins now shipped: QW4, QW5, QW9, QW10, QW11, QW14, QW15 (plus §3.5 noted as already-resolved). Five commits in this Tier-2 run: `95c933a`, `76b9b00`, `51c7071`, `a65ae7d`, plus this one.

## [Ordenes index improvements — batch 12: skeleton loader] — 2026-05-18

> Driver: `ORDENES_INDEX_IMPROVEMENTS.md` QW11.

### Added
- `renderSkeletonRows(count)` in [public/js/pages/ordenes-render.js](public/js/pages/ordenes-render.js) writes content-shaped placeholder rows into both `#ordersTable` (8 `<tr>` with shimmering `<span class="skel">` cells) and `#ordersCards` (matching card divs). Replaces the spinner-only initial-load state. The real data load wipes `innerHTML` on both containers so no explicit "remove skeleton" step is needed.
- `.skel` + `.skeleton-row` / `.skeleton-card` styles in [public/css/ordenes-index.css](public/css/ordenes-index.css) — design-system-token-driven shimmer animation (`--border-subtle` → `--border-default`) at 1.4 s linear infinite. Respects `prefers-reduced-motion: reduce` by disabling the animation.
- Wired `renderSkeletonRows(8)` into the page-load chain in [public/js/pages/ordenes-index.js](public/js/pages/ordenes-index.js); dropped the now-unused `APP.utils.show("loader")` / `hide("loader")` calls. The `#loader` element in the HTML is still referenced by `filtrarPorEstado` so it stays for that path.

## [Ordenes index improvements — batch 11: event delegation + modal a11y] — 2026-05-18

> Driver: `ORDENES_INDEX_IMPROVEMENTS.md` QW4 + QW5.

### Performance
- `renderizarOrdenYEquipos` in [public/js/pages/ordenes-render.js](public/js/pages/ordenes-render.js) no longer registers per-row click + keydown listeners. With 50 orders that was 100 listeners; now there's a single delegated pair on `#ordersTable`. Rows carry `data-orden-row` as the selector marker; the handler resolves the orden via `data-orden-id` against `APP.state.orders` for the lazy-render of equipos. `_toggleOrdenRow(filaOrden)` extracted as a top-level function so the delegation IIFE can call it without re-creating per-row closures. ORDENES_INDEX_IMPROVEMENTS.md QW4.

### Accessibility
- `Modal.open` / `Modal.close` in [public/js/ui/modal.js](public/js/ui/modal.js) now implement a focus trap. On open: saves `document.activeElement`, focuses the first focusable inside the modal on the next frame; Tab/Shift+Tab wrap inside the modal so keyboard users can't tab out into the backdrop. On close: restores focus to the previously-focused element. Combined keydown handler also covers Escape (existing). ORDENES_INDEX_IMPROVEMENTS.md QW5.
- `#modalAsignar` and `#modalEntrega` in [public/ordenes/index.html](public/ordenes/index.html) now have `role="dialog" aria-modal="true" aria-labelledby="<titleId>"`, and their close `×` buttons carry `aria-label="Cerrar"`. Title elements got matching ids (`modalAsignarTitle`, `modalEntregaTitle`).
- `abrirModalAsignarTecnico` in [public/js/pages/ordenes-flujo.js](public/js/pages/ordenes-flujo.js) switched from `APP.utils.show(modal)` to `Modal.open("modalAsignar")` so the focus trap activates. `cerrarModalAsignar` mirrors with `Modal.close()`.

### Notes
- The entrega modal still uses `APP.utils.show()` for now — ORDENES_INDEX_IMPROVEMENTS.md §3a.11 calls out the migration to `Modal.open()` as a follow-up. ARIA attrs are in place so the migration is purely a JS swap when ready.

## [Ordenes index improvements — batch 10: entrega modal CSS extraction] — 2026-05-18

> Driver: `ORDENES_INDEX_IMPROVEMENTS.md` QW9 — biggest cluster of accreted inline styles.

### Refactor
- Extracted the entrega-modal inline-style cluster from [public/ordenes/index.html](public/ordenes/index.html) into a dedicated `.modal-entrega*` block in [public/css/ordenes-index.css](public/css/ordenes-index.css). 30+ inline `style="..."` attributes collapsed into ~15 BEM-style class names (`.modal-entrega__header`, `.modal-entrega__alert`, `.modal-entrega__cb-row`, `.modal-entrega__cb-input--warn|--brand`, `.modal-entrega__label--warn|--muted`, `.modal-entrega__warn-input`, `.modal-entrega__canvas`, `.modal-entrega__field--tight|--med`, etc.). Also introduces `.req` / `.req--warn` for the asterisk markers on required fields.
- HTML now uses `class="hidden"` for the initially-hidden blocks (`entregaNoRecibidoBloque`, `entregaSinIdBloque`) instead of `style="display:none;"`. The JS toggle handlers (`_toggleEntregaNoRecibido`, `_toggleEntregaSinId`) continue to use `style.display = 'block'|'none'` which inline-overrides the class for subsequent show/hide.
- Inline-style count in `ordenes/index.html` dropped from ~50 to 15. The remaining 15 are legitimate (column widths in `<col>`, JS-toggled `display:none`, minor `.toolbar` layout).

## [Ordenes index improvements — batch 9: estado palette + empty state] — 2026-05-18

> Driver: `ORDENES_INDEX_IMPROVEMENTS.md` Tier 2. Closes QW10, QW15, and confirms §3.5 already resolved.

### Style
- Repainted `.estado-pill` with the Cecomunica Design System AA-safe palette (`ORDENES_INDEX_IMPROVEMENTS.md` §4.5 / QW10). The four states now use verified WCAG-AA pairs at 13 px / semibold — POR ASIGNAR `#FAE3E3 / #8A1F1F`, ASIGNADO `#FAF1DB / #7A5510`, COMPLETADO `var(--brand-soft) / var(--brand-press)`, ENTREGADO `#E6F4ED / #0F6E47`. Pills now render as `[6px colored dot] LABEL`; the dot uses `var(--status-critical|warning|brand|status-online)` so a future token tweak propagates automatically. Pill markup in [public/js/pages/ordenes-render.js](public/js/pages/ordenes-render.js) updated to prepend `<span class="dot" aria-hidden="true"></span>`.
- Adopted `var(--radius-sm)` for the pill corner instead of the literal `4px`.

### Added
- `renderEmptyState(message, { icon, sublabel })` helper in [public/js/pages/ordenes-render.js](public/js/pages/ordenes-render.js) renders into both `#ordersTable` and `#ordersCards` so the empty state survives the responsive layout swap shipped in batch 7. The "Limpiar filtros" CTA is gated on `hasActiveFilters(getActiveFilters())` so it only appears when filters are non-default.
- `.empty-state` block styles in [public/css/ordenes-index.css](public/css/ordenes-index.css) using design-system tokens (`--sp-3/6/12`, `--fg-2/3/4`, `--border-subtle`). Includes an icon chip, headline, optional sublabel, and CTA slot.

### Refactor
- Replaced six inline `ordersTable.innerHTML = "<tr><td>...</td></tr>"` empty/error messages in [public/js/pages/ordenes-data.js](public/js/pages/ordenes-data.js) and [public/js/pages/ordenes-filters.js](public/js/pages/ordenes-filters.js) with `renderEmptyState()` calls. Mobile users now see the same message as desktop (previously the empty-state was rendered only into the hidden table).

### Notes
- `ORDENES_INDEX_IMPROVEMENTS.md` §3.5 (`EmpresaService` not loaded) was already fixed in commit `8a4de2b`; the dead-fallback branch in `cargarTiposDeServicioFiltros` is now a legitimate graceful-degradation path (returns hardcoded options when the `empresa/tipo_de_servicio` doc is missing or query fails) — kept intentionally.

## [Ordenes index improvements — batch 8: indexed search via searchTokens] — 2026-05-18

> Driver: `ORDENES_INDEX_IMPROVEMENTS.md` §1.1 — fourth and biggest Tier-1 item. Closes the remaining Firestore cost leak. Tier 1 is now complete.

### Added
- `functions/src/lib/searchTokens.js` — pure token computation. Builds the bag-of-tokens for an order from its ID + dash-separated parts, cliente_nombre words (≥ 2 chars), tecnico words, tipo_de_servicio words (≥ 3 chars), and each equipo serial plus its 4–8-char suffix tokens (for the common "last 4 digits" workflow). Normalization: lowercase → NFD → strip diacritics → non-alphanumerics to spaces → trim. Sorted output, capped at 200 tokens/doc.
- `functions/src/triggers/ordenes/onWriteSearchTokens.js` — `onDocumentWritten("ordenes_de_servicio/{id}")` trigger. Computes tokens from the after-state, compares against the doc's existing `searchTokens` for idempotence (skips no-op writes that would otherwise recurse forever), updates with `{ searchTokens: newTokens }`. Skips soft-deleted orders.
- `functions/backfill-search-tokens.js` — one-shot script to seed `searchTokens` on existing orders. Run with `--dry-run` to preview, no args to apply. Batches at 400 ops/commit. Idempotent (skips unchanged) so re-runs are safe.
- Registered the new trigger in [functions/index.js](functions/index.js).

### Changed
- `OrdenesService.searchOrders` in [public/js/services/ordenesService.js](public/js/services/ordenesService.js) rewritten with two paths:
  - **Primary:** `where('searchTokens', 'array-contains-any', queryTokens).limit(100)`. Capped at 10 query tokens (Firestore allows 30; conservative cap to bound read budget). Post-filter applies the same OR/AND semantics as the legacy scan, but matches against the doc's `searchTokens` set.
  - **Fallback:** legacy full-collection scan with substring `includes()` logic. Triggers on (a) indexed query throwing (`failed-precondition`, missing index) or (b) zero results — covers the transition window before backfill completes.
- Cost projection from the doc realized: 10k orders × 30 searches/day × 8 users ≈ 2.4M → ~12k reads/day once backfill is done. ~$45/mo → ~$0.20/mo for search alone.

### Docs
- [ARQUITECTURA_CECOMUNICA.md](ARQUITECTURA_CECOMUNICA.md) §5.6 documents the `searchTokens` schema, who writes/reads, normalization rules, and the cross-file sync requirement between the server lib and the frontend's embedded normalizer.
- §6.1 file-tree updated to include `onWriteSearchTokens.js` and `lib/searchTokens.js`.
- §6.3 trigger table adds the new function; total goes from 8 triggers to 9 (11 total CFs).

### Deploy order
1. Deploy CF: `firebase deploy --only functions:onOrdenWriteSearchTokens`. New orders get tokens automatically.
2. Run backfill from `functions/` directory: `node backfill-search-tokens.js --dry-run` to preview, then `node backfill-search-tokens.js` to apply.
3. Deploy frontend. Indexed query path activates; until backfill finishes, the zero-result fallback covers gaps so users see no regression.

### Tier 1 closed
With this batch, `ORDENES_INDEX_IMPROVEMENTS.md` Tier 1 is fully done: §1.1 (this), §1.2 (batch 6), §1.3 (batch 7), §3a.2 (batch 5).

## [Ordenes index improvements — batch 7: responsive single-layout] — 2026-05-18

> Driver: `ORDENES_INDEX_IMPROVEMENTS.md` §1.3 — third Tier-1 item. Stops shipping both layouts simultaneously.

### Performance
- `renderizarOrdenYEquipos` in [public/js/pages/ordenes-render.js](public/js/pages/ordenes-render.js) used to build **both** a desktop `<tr>` (+ `<tr>` detail row) and a `.card-contrato` for every order, with CSS hiding the inactive layout at the 768px breakpoint. At 50 orders that's 100 row-equivalents in the DOM, half invisible — noticeable on mid-range Android tablets and a waste of layout/paint budget on every render.
- Branched on `APP.utils.isMobileLayout()` (new helper in [public/js/pages/ordenes-state.js](public/js/pages/ordenes-state.js) mirroring the `@media (max-width: 768px)` rule in `ordenes-index.css:1188`). Desktop branch builds only the table rows; mobile branch builds only the cards. Common pre-computation (`estado`, `fotosTallerCount`) hoisted above the branch.
- Added a debounced (150 ms) `mql.addEventListener('change')` listener at the bottom of `ordenes-render.js` that re-renders via `aplicarFiltrosCombinados()` when the user crosses the breakpoint, so resize-driven layout swaps stay correct. Legacy `addListener` fallback included for older Safari.
- Updated five `lucideRefresh` call sites in [public/js/pages/ordenes-data.js](public/js/pages/ordenes-data.js) and [public/js/pages/ordenes-filters.js](public/js/pages/ordenes-filters.js) to scope into both `ordersTable` and `ordersCards`, since icons now appear in only one of the two depending on layout.

### Notes
- Empty-state message (`<tr><td>No se encontraron coincidencias</td></tr>`) is still only written into `ordersTable`, which is hidden on mobile. Mobile users currently see an empty cards area instead of the message — pre-existing bug, addressed by QW15 (empty-state UI) in a future pass.

## [Ordenes index improvements — batch 6: cliente_nombre denorm] — 2026-05-18

> Driver: `ORDENES_INDEX_IMPROVEMENTS.md` §1.2 — second Tier-1 item. Closes one of the two Firestore cost leaks.

### Refactor
- Stopped reading the entire `clientes` collection on every page load. Every order now resolves its display name from the denormalized `orden.cliente_nombre` field (written by `nueva-orden.js` since the field landed) with `orden.cliente` as a legacy fallback. At 3k clientes × 30 page loads/day × 8 staff ≈ 720k reads/day eliminated.
- Removed `cargarClientes()` from [public/js/pages/ordenes-data.js](public/js/pages/ordenes-data.js).
- Removed `await cargarClientes()` from the page-load chain in [public/js/pages/ordenes-index.js](public/js/pages/ordenes-index.js).
- Removed `APP.state.clientesMap` from [public/js/pages/ordenes-state.js](public/js/pages/ordenes-state.js).
- Simplified `nombreClienteDe(orden)` from a 3-tier lookup (`clientesMap[id] || orden.cliente_nombre || orden.cliente || "—"`) to `orden.cliente_nombre || orden.cliente || "—"`.
- Dropped the `clientesMap` parameter from `OrdenesService.searchOrders` and the two `ordenes-filters.js` call sites that passed it.

### Notes
- Trade-off: orders no longer reflect cliente-name renames retroactively. If a customer renames "Acme Inc" to "Acme Telecom", existing orders keep the old name. Acceptable for an audit-trail-friendly system; a CF that propagates name changes can be added later if needed.
- Other pages (cotizaciones, POC, contratos) still use `ClientesService.loadClientes` and their own `clientesMap` patterns — out of scope for this change.

## [Ordenes index improvements — batch 5: storage.rules] — 2026-05-18

> Driver: `ORDENES_INDEX_IMPROVEMENTS.md` §3a.2 — first Tier-1 deploy-blocker.

### Infrastructure
- Added [storage.rules](storage.rules) with per-path allowlists for the six Storage paths the app writes to: `ordenes_firmas/`, `ordenes_identificacion/`, `entregas_identificacion/` (legacy), `ordenes/{ordenId}/{equipoId}/`, `ordenes_taller_fotos/`, `contratos_firmados/`. All require an authenticated session; no public reads. Content-type checks and size caps per path. The three PII paths (signatures + ID photos) deny frontend `update` and `delete` — purges run server-side via admin SDK when a retention CF is added (§3a.3 still pending).
- Wired `storage.rules` into [firebase.json](firebase.json) so `firebase deploy --only storage` picks it up alongside the existing `firestore` block.

### Docs
- Documented Storage paths and rules in [ARQUITECTURA_CECOMUNICA.md](ARQUITECTURA_CECOMUNICA.md) §5.5 (table with content-type, size cap, and frontend-delete column per path).

## [Ordenes index improvements — batch 4] — 2026-05-15

> Driver: `ORDENES_INDEX_IMPROVEMENTS.md`. A11y polish (QW6–QW8) + role-based page size (§3.4). QW16 (`:focus-visible` global) was already shipped in commit `b9ef6c8`.

### Accessibility
- Added `scope="col"` to the eight orders-table `<th>` cells in [public/ordenes/index.html:161-168](public/ordenes/index.html#L161) (`ORDENES_INDEX_IMPROVEMENTS.md` QW6). Screen readers now associate each cell with its column header correctly.
- Wrapped `#resumenOrdenes` and `#mobileResumen` in [public/ordenes/index.html](public/ordenes/index.html) with `role="status" aria-live="polite" aria-atomic="true"` (`ORDENES_INDEX_IMPROVEMENTS.md` QW7). Filter changes that update the resumen counts ("12 órdenes — 4 por asignar") are now announced by screen readers without stealing focus.
- Made the order row a keyboard-operable disclosure widget (`ORDENES_INDEX_IMPROVEMENTS.md` QW8). [public/js/pages/ordenes-render.js](public/js/pages/ordenes-render.js) now sets `tabindex="0"`, `role="button"`, `aria-expanded`, and `aria-label="Detalles de la orden {id}"` on each `<tr>`, and registers a `keydown` listener that treats Enter and Space as a row-toggle (ignoring nested interactive elements). `aria-expanded` flips with the expand/collapse. Click handler refactored to share a `toggleExpand()` helper with the keyboard path.

### Performance / cost
- Page size for the orders list is now role-based (`ORDENES_INDEX_IMPROVEMENTS.md` §3.4). `CONFIG.PAGE_SIZE: 30` in [public/js/pages/ordenes-state.js](public/js/pages/ordenes-state.js) replaced with `PAGE_LIMIT_BY_ROLE` + `pageLimit(role)` helper, mirroring the `contratos-state.js` pattern. Limits: administrador/gerente/recepcion 50, jefe_taller 40, vendedor/inventario/vista 30, tecnico/tecnico_operativo 15. [public/js/pages/ordenes-data.js](public/js/pages/ordenes-data.js) now passes `CONFIG.pageLimit(APP.state.userRole)` instead of the hardcoded `50`. Técnicos (who see only their assigned orders) no longer pay for 50 reads to populate a list of 5; administrators continue to get the wide window they need for browsing.
- Same call site in `cargarOrdenesYEquipos` now prefers `APP.state.userId` over `firebase.auth().currentUser?.uid` (consistency with the same change in `esOrdenMia` from batch 3).

## [Ordenes index improvements — batch 3] — 2026-05-15

> Driver: `ORDENES_INDEX_IMPROVEMENTS.md`. Closes §3.6 sort bug, QW12, QW13.

### Fixed
- Repaired `cambiarOrden` and `mobileSyncSortField` — both read `document.getElementById("APP.state.sortField")` (string literal of the variable name) instead of the actual `<select id="campoOrdenamiento">` (`ORDENES_INDEX_IMPROVEMENTS.md` §3.6). Three call sites in [public/js/pages/ordenes-filters.js](public/js/pages/ordenes-filters.js) and [public/js/pages/ordenes-ui.js](public/js/pages/ordenes-ui.js) corrected. Desktop sort (top-of-page dropdown) and mobile-filters drawer sort now actually change `APP.state.sortField` and trigger a re-load. Bug was present since Phase 5f and earlier — silent fail because `cambiarOrden` threw `TypeError: Cannot read property 'value' of null` and the data-action delegate swallowed it.

### Refactor
- Dropped the defensive `firebase.auth().currentUser?.uid` fallback in `esOrdenMia` ([public/js/pages/ordenes-filters.js:82-86](public/js/pages/ordenes-filters.js#L82-L86)) — `APP.state.userId` is always set by the auth callback in `ordenes-index.js:55` before any filter runs, so the fallback was dead defensive code (`ORDENES_INDEX_IMPROVEMENTS.md` QW13).
- Removed the eight per-file `console.log('[ordenes-*.js] … ready')` markers retained at the end of each ordenes-page module (`ORDENES_INDEX_IMPROVEMENTS.md` QW12). Markers were originally added during the Phase 5f decomposition to verify load order; that order is now stable and the markers were noise in the production console. Removed from `ordenes-state.js`, `ordenes-data.js`, `ordenes-render.js`, `ordenes-filters.js`, `ordenes-flujo.js`, `ordenes-equipos.js`, `ordenes-notas.js`, `ordenes-ui.js`.

## [Ordenes index improvements — batch 2] — 2026-05-15

> Driver: `ORDENES_INDEX_IMPROVEMENTS.md`. Closes §3a.10, §3a.9, and quick wins QW1–QW3.

### Refactor
- Removed the page-local `mostrarToast()` from [public/js/pages/ordenes-ui.js](public/js/pages/ordenes-ui.js); the ordenes page now uses the shared `Toast.show()` from `public/js/ui/toast.js` exclusively (`ORDENES_INDEX_IMPROVEMENTS.md` QW1). All 40+ call sites across `ordenes-ui.js`, `ordenes-notas.js`, `ordenes-equipos.js`, `ordenes-events.js`, `ordenes-flujo.js` migrated. Legacy `'success'`/`'error'` types remapped to the shared API's `'ok'`/`'bad'` (the local `.toast--success` rule never existed in CSS, so previous `'success'` toasts rendered colorless — the migration also fixes that latent bug). Toast styling now matches the rest of the app (dark backgrounds per `ceco-ui.css`). The `.toast--*` CSS rules in `ordenes-index.css:512-550` are now dead; flagged for the next CSS cleanup pass.
- Removed `showAlertModal()` / `createAlertModal()` / `closeAlertModal()` and their module-level state from [public/js/pages/ordenes-ui.js](public/js/pages/ordenes-ui.js) (`ORDENES_INDEX_IMPROVEMENTS.md` QW2). All six call sites across `ordenes-equipos.js`, `ordenes-index.js`, `ordenes-notas.js`, `ordenes-flujo.js` migrated to `Toast.show(msg, 'bad'|'warn')` — every existing use was a notification ("Error al X", "Orden no encontrada", etc.), not a confirmation, so a toast is the right primitive. The `'close-alert-modal'` action handler in `ordenes-events.js:207` removed since the modal no longer exists. `showTextModal()` is intentionally retained: it's a specialized text-display modal with a Copy button and has no equivalent in the shared `Modal` API (would need a new `Modal.text()` method — deferred).
- Replaced the synchronous `window.prompt()` in `editarCampoEquipo` (number-of-serie / modelo / observaciones inline edit) with a new `Modal.prompt()` (`ORDENES_INDEX_IMPROVEMENTS.md` QW3). Added `Modal.prompt({ title, message, defaultValue, placeholder, confirmLabel, cancelLabel, multiline })` → `Promise<string|null>` to [public/js/ui/modal.js](public/js/ui/modal.js): Enter confirms on single-line inputs, Escape/backdrop/Cancel resolves null, multiline mode uses a `<textarea>` and lets Enter insert newlines. The observaciones field now uses multiline. Removes the unstyled native `prompt()` dialog (no validation, no mobile Cancel-as-Escape) flagged in §4.1.

### Fixed
- `entrega_ts` removed from order delivery writes (`ORDENES_INDEX_IMPROVEMENTS.md` §3a.10). Both [public/js/pages/ordenes-flujo.js](public/js/pages/ordenes-flujo.js) (custom modal flow) and [public/js/pages/firmar-entrega.js](public/js/pages/firmar-entrega.js) (legacy signature page) were writing both `entrega_ts` and `fecha_entrega` with `serverTimestamp()` — the former unused, the latter consumed by the orders-page "Mostrar fecha entrega" filter. The no-recibido branch previously skipped `fecha_entrega` entirely (despite still marking the order as `ENTREGADO AL CLIENTE`), so those orders were invisible to the date filter — now they get `fecha_entrega` too.

### Docs
- Documented `os_logs` array schema in [ARQUITECTURA_CECOMUNICA.md](ARQUITECTURA_CECOMUNICA.md) §5.4 (`ORDENES_INDEX_IMPROVEMENTS.md` §3a.9). Records who writes (frontend only, today only on `ENTREGAR`), who reads (nothing yet — reserved for the future timeline view in §5.7), wire format (`{ action, by }` — no timestamp because Firestore disallows `serverTimestamp()` inside `arrayUnion`), and the 1 MiB doc-size cap implication. Notes the asymmetry that other transitions (`ASIGNAR`, `COMPLETAR`) don't write to `os_logs`.

## [Ordenes index improvements — batch 1] — 2026-05-15

> Driver: `ORDENES_INDEX_IMPROVEMENTS.md`. Closes Week-0 token bridge cleanup, the §3a entrega-flow security items, and §1.4 lucide scoping.

### Security
- Fixed XSS in `_buildEmailHtml` in [public/js/pages/ordenes-flujo.js](public/js/pages/ordenes-flujo.js) (`ORDENES_INDEX_IMPROVEMENTS.md` §3a.4). The local `f()` helper now routes every user-controlled value (`receptorNombre`, `motivo`, `sinIdMotivo`, `personaInterna`, equipo names/models/serials/trabajo, `cliente_nombre`, `tecnico_asignado`, `tipo_de_servicio`) through `escapeHtml`. The `firmaUrl` is also escaped when interpolated into the `<img src>` attribute. Defends against a malicious receptor name producing an `<a href="phishing-url">` link rendered inside a legitimate-looking cecomunica.com email.

### Fixed
- Entrega signature canvas no longer renders blurry on retina screens (`ORDENES_INDEX_IMPROVEMENTS.md` §3a.5). `_resizeCanvas` in [public/js/pages/ordenes-flujo.js](public/js/pages/ordenes-flujo.js) now multiplies the canvas backing store by `devicePixelRatio` while keeping CSS size at 100% × 200 px, and uses `setTransform(dpr,0,0,dpr,0,0)` so repeated resize calls stay idempotent. `_clearCanvas` saves/restores the transform to clear the full backing store. The signature PNG uploaded to Storage is now 2×–3× the previous pixel density.
- ID-photo uploads are now compressed client-side before hitting Storage (`ORDENES_INDEX_IMPROVEMENTS.md` §3a.6). New `_prepareIdUpload(file)` in [public/js/pages/ordenes-flujo.js](public/js/pages/ordenes-flujo.js) resizes to ≤ 1280 px on the longest edge and re-encodes as JPEG q=0.85 via `OffscreenCanvas` (with `<canvas>` fallback for older Safari). Skipped for files < 200 KB or non-image MIME (PDF). Fails open: on any compression error, the original is uploaded. Cuts typical 4–6 MB phone-camera JPEGs down ~10–20×.

### Performance
- `lucide.createIcons()` no longer walks the whole document on every render of the orders page (`ORDENES_INDEX_IMPROVEMENTS.md` §1.4). New `APP.utils.lucideRefresh(scope)` helper in [public/js/pages/ordenes-state.js](public/js/pages/ordenes-state.js) takes a single element or an array of elements as the `nodes` scope. Scoped 12 call sites across `ordenes-data.js`, `ordenes-render.js`, `ordenes-filters.js`, `ordenes-flujo.js`, `ordenes-equipos.js`, `ordenes-ui.js` (table re-renders pass `[ordersTable, btnCargarMas]` or `[ordersTable, cardsWrap]`; expanded-row equipment table passes `filaDetalle`; button state updates pass the button itself; modal builds pass the modal root). The single bootstrap call in `ordenes/index.html` is left unscoped since it's a one-time page-load sweep.

### Style
- Back-compat tokens in [public/css/ceco-ui.css](public/css/ceco-ui.css) (`--text`, `--muted`, `--line`, `--ok`, `--warn`, `--bad`, `--chip`) converted from literal duplicates to true `var()` aliases of the design-system bridge tokens (`--fg-1`, `--fg-3`, `--border-default`, `--status-online/warning/critical`, `--brand-soft`). Closes the unfinished half of `ORDENES_INDEX_IMPROVEMENTS.md` §6 Week-0: every consumer of the flat names continues to resolve to the same color, but a future tweak to a design-system token now propagates automatically. Zero visual change.

## [Refactor — Phase 5f: ordenes-index.js decomposition] — 2026-05-14

### Restructured
- Split the 3,271-line monolithic `public/js/ordenes-index.js` into 10 single-responsibility files under `public/js/pages/`:
  - `ordenes-state.js` (227) — `APP`/`CONFIG`/utils + pure formatters (`formatFecha`, `normTxt`, `escapeHtml`, `nombreClienteDe`, `getEstadoClass`, `tipoChip`, `estadoCompacto`)
  - `ordenes-data.js` (166) — Firestore reads (`cargarClientes`, `cargarOrdenesYEquipos`, `ordenarOrdenes`, etc.)
  - `ordenes-render.js` (649) — row + equipo-table renderers, `botonesFlujo`, `botonesGestion`, `actualizarResumen`, `mostrarFeedbackEquipo`
  - `ordenes-filters.js` (433) — filter logic + UI bindings (`getActiveFilters`, `aplicarFiltrosCombinados`, `filtrarOrdenes`, `filtrarRapido`, `filtrarPorEstado`, `cambiarOrden`, `aplicarRestriccionesPorRol`, etc.)
  - `ordenes-flujo.js` (227) — order lifecycle (`abrirModalAsignarTecnico`, `completarOrden`, `entregarOrden`, `eliminarOrden`, `agregarEquipo`, `generar*NotaEntrega`, `copiarSeriales`)
  - `ordenes-equipos.js` (585) — equipment CRUD + trabajo modal (`editarCampoEquipo`, `eliminarEquipo`, `guardarAccesoriosLote`, `abrirTrabajoEquipoModal`, `setEquipoNoDisponible`, etc.)
  - `ordenes-notas.js` (155) — `gestionarNotasTecnicas` modal
  - `ordenes-ui.js` (438) — `mostrarToast`, mobile drawer helpers, menu togglers, text/alert modals
  - `ordenes-events.js` (353) — `initEventDelegation` IIFE + `ACTION_HANDLERS` map (~40 entries)
  - `ordenes-index.js` (109) — thin coordinator: DOM listeners, auth + initial load, keyboard shortcuts, `pageshow` reload
- Renamed `public/js/ordenes.state.js` → `public/js/pages/ordenes-state.js` and moved the coordinator from `public/js/ordenes-index.js` to `public/js/pages/ordenes-index.js`, matching the convention used by every other namespace split (contratos, trabajar-orden, nuevo-contrato).

### Fixed
- `obtenerIconoLapiz` is now a top-level function in `ordenes-render.js` instead of being declared inside the `DOMContentLoaded` callback. The original placement only worked because `renderEquiposTabla` happened to be reachable while the DOMContentLoaded closure was on the call stack; refactoring would have broken the lookup.

### Notes
- Pre-existing latent bugs preserved (out of scope for this refactor): `EmpresaService` is used in `cargarTiposDeServicioFiltros` but not loaded by `ordenes/index.html` (silently falls back to the hardcoded options list); `cambiarOrden` reads `document.getElementById("APP.state.sortField")` which can never resolve.
- Script load order in `public/ordenes/index.html`: state → data → render → filters → flujo → equipos → notas → ui → events → coordinator.
- Two `console.log` markers retained per-file (`[ordenes-state.js] State management initialized`, etc.) for load-order diagnostics.

## [Look & Feel — Phase 7: Unified topbar right-zone + Print page standardization] — 2026-05-13

### Added
- `public/css/print-base.css` — shared foundation for all `imprimir-*.html` pages: `.print-toolbar` (right-aligned, hidden on print), `.print-page` wrapper (white card on screen, flat on print), `.print-brand-header` (logo + company info + doc-type label), `.print-mono` utility class; canonical `@media print` block with `@page { size: letter; margin: 0.4in }`, `print-color-adjust`, and page-break rules
- Overflow menu component in `ceco-ui.css` (`.overflow-menu`, `.overflow-menu-dropdown`, `.overflow-menu-item`, `.overflow-menu-divider`) using `.open` toggle class

### Refactored (print pages)
- `ordenes/imprimir-orden.html` — replaced text-only brand header with logo + `.print-brand-header`; replaced `.toolbar` with `.print-toolbar`; removed inline `@media print` and body/wrapper CSS now covered by `print-base.css`
- `cotizaciones/imprimir-cotizacion.html` — replaced old `.topbar.no-print` (emoji buttons, `btn-top` class) with `.print-toolbar`; migrated buttons to `.btn.ghost` / `.btn.secondary` with Lucide icons; added Lucide CDN and `createIcons()` call; linked `print-base.css`
- `contratos/imprimir-contrato.html` — added missing `ceco-ui.css` link; added `print-base.css`; replaced bare `<button>` with `.print-toolbar.no-print`; removed three duplicate `@media print` blocks; added `@page { size: A4 }` override (contracts use A4); updated `.mono` class to use `var(--font-mono)` token

### Refactored (topbar — Phase 7a)
- `layout.js` — added `menu: []` parameter; `menuItemHtml()` generates `.overflow-menu-item` elements; overflow menu wrapper with IDs `__layout-menu-*`; `_wireMenuToggle()` click-outside close; exports `wireMenuToggle` for pages with custom topbars
- Unified three-zone right-side topbar (`[+ Primary CTA] [⋮ Más] [🏠 Menú principal] [🚪 Cerrar sesión]`) across all 9 main index pages: `index.html`, `ordenes/index.html`, `contratos/index.html`, `cotizaciones/index.html`, `clientes/index.html`, `POC/index.html`, `POC/vendedores-batch.html`, `inventario/index.html`, `inventario/piezas.html`

## [Look & Feel — Phase 6: Nav standardization, container width tiers] — 2026-05-13

### Added
- `ceco-ui.css`: `.app-wrap--narrow` (720 px), `.app-wrap--default` (1100 px), `.app-wrap--wide` (1400 px), `.app-wrap--full` (100%) modifier classes for content width tiers; `@media` breakpoints for `.app-wrap` padding at 1024 px and 760 px; `.table-wrap--compact` alias for `.table-wrap.compact`
- `layout.js`: `Layout.renderTopbarFor(mode, opts)` shortcut — four modes: `'index'`, `'edit'`, `'child'`, `'home'`; homeBtn and logoutBtn now render with Lucide icons; backBtn defaults to icon + "Volver" when caller omits `back.label`

### Refactored
- Container widths: replaced all inline `max-width` overrides with tier modifier classes across `cotizaciones/*`, `contratos/index.html`, `POC/index.html`, `clientes/index.html`, `inventario/*`
- Topbar migration — the following pages now use `Layout.renderTopbar()` replacing custom navbars or no nav at all:
  - `ordenes/config.html`, `ordenes/estado_reparacion.html`, `ordenes/tecnicos.html`, `ordenes/modelo-de-radio.html`, `ordenes/importar-exportar.html`
  - `ordenes/editar-orden.html`, `ordenes/nueva-orden.html`, `ordenes/agregar-equipo.html`, `ordenes/admin-equipos-cliente.html`
- `estado_reparacion.html`, `tecnicos.html`, `modelo-de-radio.html`, `importar-exportar.html`: migrated from old Arial-font layout to `ceco-ui.css` + proper auth + topbar
- `admin-equipos-cliente.js`: `btnVolver` ref now optional-chained (element removed from HTML)

## [Look & Feel — Phase 5: Iconography migration] — 2026-05-12

### Replaced
- Every emoji character across all HTML pages and dynamic JS template strings → `<i data-lucide="name">` elements
- Boolean data cells (`activo`, GPS) → plain text ("Sí"/"No") where icon use would be semantically incorrect
- Files updated: `ordenes/` (13 pages), `POC/` (7 pages), `inventario/` (5 pages), `clientes/index.html`, `contratos/` (5 pages), `cotizaciones/` (3 pages), `index.html`

### Updated JS
- `ordenes-index.js`, `agregar-equipo.js`, `clientes-index.js`, `contratos-list.js`, `cotizaciones-index.js`, `cotizar-orden.js`, `inventario-index.js`, `poc-edit.js`, `poc-list.js` — all dynamic DOM template strings updated to use `<i data-lucide>` + `lucide.createIcons()` call after each insertion

### Added
- Lucide CDN script tag to pages that were missing it; `lucide.createIcons()` added after every dynamic DOM insertion
- `ceco-ui.css`: SVG sizing and stroke-width normalization rules for Lucide icons so they render at a consistent 16 px inline

## [Look & Feel — Phase 4: Dialog & toast primitives] — 2026-05-12

### Extended
- `public/js/ui/modal.js` — added `Modal.confirm({ title, message, danger, confirmLabel, cancelLabel })` returning `Promise<boolean>`; supports click-outside, Escape, and Enter keyboard shortcuts

### Replaced across ~25 JS files
- All native `confirm()` calls → `await Modal.confirm()` (non-blocking, styled)
- All `alert()` calls → `Toast.show(msg, type)` or `TO.showToast(msg)` as appropriate
- Files updated: `ordenes-index.js`, `cotizar-orden.js`, `to-cotizacion.js`, `to-equipos.js`, `to-servicio.js`, `trabajar-orden.js`, `contratos-list.js`, `contratos-upload.js`, `contratos-imprimir.js`, `contratos-approval.js`, `contratos-equipos.js`, `cotizaciones-index.js`, `contratos-index.js`, `editar-contrato.js`, `editar-cotizacion.js`, `editar-orden.js`, `firmar-entrega.js`, `cargar-inventario.js`, `inventario-index.js`, `inventario-modelos.js`, `piezas.js`, `clientes-index.js`, `fotos-taller.js`, `importar-exportar.js`, `nueva-orden.js`, `poc-list.js`, `poc-bulk.js`, `poc-sim.js`, `poc-edit.js`, `poc-index.js`, `poc-list.js`, `vendedores-batch.js`, `nuevo-batch.js`

### Added `toast.js` + `modal.js` to pages that were missing them
- `ordenes/index.html`, `ordenes/fotos-taller.html`, `ordenes/firmar-entrega.html`, `ordenes/nueva-orden.html`, `ordenes/importar-exportar.html`, `contratos/editar-contrato.html`, `contratos/imprimir-contrato.html`, `inventario/cargar-inventario.html`, `POC/index.html`, `POC/nuevo-batch.html`

### Deferred
- `agregar-equipo.js`: 3 alerts tied to `prompt()` text-input flow — requires form modal (Phase 5+)
- `inventario-index.js:verHistorico`: `alert(resumen)` displays multi-line data report — needs proper dialog component (Phase 5+)

## [Look & Feel — Phase 3: Typography hierarchy] — 2026-05-12

### Style (`public/css/ceco-ui.css`)
- Added `--font-display`, `--font-body`, `--font-mono` CSS variables to `:root`
- `body { font-family }` now references `var(--font-body)` instead of a hardcoded string
- Applied Barlow (`var(--font-display)`) to `.topbar-title`, `.topbar h1`, `.sheet-title`, and `.app-card .meta .t` — the three main structural heading sites
- Updated `.mono` utility class to use `var(--font-mono)` (IBM Plex Mono) instead of `ui-monospace` fallback chain
- Added `cc-*` typography utility classes: `cc-display-xl/l/m`, `cc-h1`–`cc-h4`, `cc-body-l/body/body-s`, `cc-caption`, `cc-eyebrow`, `cc-mono` — matches design system token names; purely additive, for new components going forward

## [Look & Feel — Phase 2: Shared topbar component] — 2026-05-11

### Added
- `public/js/core/layout.js` — `Layout.renderTopbar({ title, actions, back, showHome, homeHref, showLogout })` factory; writes canonical topbar HTML into a `<div id="topbar-mount">` placeholder, loaded synchronously so it runs before page scripts

### Refactor
- Migrated 7 pages to use `Layout.renderTopbar()` (replaced hand-written topbar HTML):
  - `public/index.html`, `contratos/index.html`, `cotizaciones/index.html`, `cotizaciones/nueva-cotizacion.html`, `cotizaciones/editar-cotizacion.html`, `POC/index.html`, `clientes/index.html`
- Removed duplicate inline `.topbar {}` CSS blocks from 4 complex-topbar pages that still manage their own topbar HTML (`inventario/index.html`, `inventario/piezas.html`, `POC/vendedores-batch.html`; `ordenes/index.html` had none)
- All pages now inherit the canonical sticky topbar from `ceco-ui.css` — no page overrides the `.topbar` selector anymore

## [Look & Feel — Phase 1a: Token enforcement, priority pages] — 2026-05-11

### Style
- Replaced all hardcoded generic-blue values with Cecomunica design tokens across 15 HTML pages (contratos/, cotizaciones/, ordenes/, inventario/):
  - `#3b82f6 / #2563eb / #1d4ed8` → `var(--brand) / var(--brand-hover) / var(--brand-2)` (Cecomunica signal blue)
  - `#1e3a8a` → `var(--navy)`
  - `#64748b` → `var(--muted)` · `#e2e8f0` → `var(--line)` · `#0f172a` → `var(--text)`
  - `#f59e0b / #ef4444` → `var(--warn) / var(--bad)`
  - All `rgba(59, 130, 246, …)` focus rings → `rgba(0, 145, 215, …)` (brand blue hue)
- `ordenes/fotos-taller.html`: remapped entire local `:root { --ft-* }` block to reference global tokens, so the page inherits the correct brand palette automatically
- `inventario/index.html`: removed hardcoded fallback from `var(--warn, #f59e0b)` → `var(--warn)`
- Files touched: `contratos/nuevo-contrato.html` (24 hits), `nuevo-cliente.html` (10), `editar-contrato.html` (3), `contratos/index.html` (4), `cotizaciones/index.html` (2), `editar-cotizacion.html` (1), `nueva-cotizacion.html` (1), `imprimir-cotizacion.html` (2), `ordenes/fotos-taller.html` (8), `trabajar-orden.html` (2), `editar-orden.html` (2), `nueva-orden.html` (1), `progreso-tecnicos.html` (1), `inventario/index.html` (3), `piezas.html` (1)
- `POC/index.html`, `imprimir-equipos.html`, `nuevo-batch.html`, `vendedores-batch.html`: same token sweep applied
- `tools/` directory intentionally skipped (not in scope)
- **Phase 1 complete** — zero remaining generic-blue hardcodes outside `tools/`

### Added
- `REFACTOR_LOOK_FEEL.md` — seven-phase standardization plan
- `public/css/ceco-ui.css` aligned to Cecomunica Design System: brand blue `#0091D7`, Barlow + IBM Plex Sans fonts, naval-tint shadows, corporate radii (6/10/16 px), auth page navy gradient

## [Phase 6] — 2026-05-11

### Refactor
- Split `functions/index.js` (1 807 lines) into 12 focused modules under `functions/src/`:
  - **`lib/admin.js`** — firebase-admin singleton + `db` reference
  - **`lib/mail.js`** — `sendEmail()` wrapper over nodemailer + html-to-text
  - **`domain/emailRenderer.js`** — `buildEmailFromBase()`, `buildBodyOrdenCompletada()`
  - **`domain/pdfRenderer.js`** — `attachVerificationFromMirror()`, `buildContractHtmlForPdf()` (T&C text included)
  - **`domain/contractCache.js`** — `getISOWeekKey()`, `recalcularCacheContrato()`
  - **`http/sendMail.js`** — `sendMail` onRequest handler
  - **`http/sendContractPdf.js`** — `sendContractPdf` onRequest handler (Puppeteer/Chromium PDF)
  - **`triggers/contratos/onApproval.js`** — `onContratoActivado`, `onContratoActivadoSendPdf`
  - **`triggers/contratos/onAnnulment.js`** — `onContratoAnuladoNotify`
  - **`triggers/mail/onMailQueued.js`** — `onMailQueued`
  - **`triggers/ordenes/onComplete.js`** — `onOrdenCompletada`
  - **`triggers/ordenes/onWriteCacheSync.js`** — `onContratoOrdenWrite`, `onOrdenWriteSyncContratoCache`, `onOrdenHardDelete`
- `functions/index.js` rewritten as a 16-line thin re-exporter; `admin.initializeApp()` runs before any `require('./src/...')` to preserve singleton ordering
- All 10 Cloud Function export names unchanged (no trigger detachment on next deploy)
- Template paths adjusted from `__dirname/templates/` → `__dirname/../../templates/` to account for new module depth

## [Phase 4b] — 2026-05-11

### Refactor
- Completed migration of all remaining raw `db.collection()` calls from page scripts to the service layer (17 calls across 13 files + 1 in `ordenes-index.js`):
  - `to-pieza.js`: `piezaRef` transaction → `PiezasService.ajustarDelta()`; `_cargarMasCatalogo()` → `PiezasService.listCatalogPage()`
  - `fotos-taller.js`: order reads/writes → `OrdenesService.updateOrder()` / `.getOrder()`; user role read → `UsuariosService.getUsuario()`
  - `trabajar-orden.js`: equipos_meta write → `OrdenesService.setEquipoMeta()`
  - `progreso-tecnicos.js`: tecnico_stats reads → `UsuariosService.getTecnicoStats()`
  - `poc-state.js`: unique operadores fallback → `PocService.getUniqueOperadores()`
  - `contratos-state.js`: single + batch usuarios reads → `UsuariosService.getUsuario()` / `.getUsuariosByIds()`
  - `contratos-index.js` and `contratos-approval.js`: single usuarios reads → `UsuariosService.getUsuario()`
  - `nueva-orden.js`: order list for number generation → `OrdenesService.listAll()`; client name check → `ClientesService.existsByNorm()`
  - `nuevo-batch.js`: client name check → `ClientesService.existsByNorm()`
  - `nc-combo.js`: prefix search fallback → `ClientesService.searchByPrefix()`
  - `piezas.js`: batch auto-ID ref → `PiezasService.newDocRef()`
  - `importar-exportar.js`: Firestore UUID trick → `crypto.randomUUID()`
  - `ordenes-index.js`: empresa service-type list → `EmpresaService.getDoc()`
- New service methods added:
  - `OrdenesService.setEquipoMeta(ordenId, equipoId, data, opts)`
  - `PiezasService.listCatalogPage({ marca, lastDoc, pageSize })`
  - `PiezasService.newDocRef()`
  - `PocService.getUniqueOperadores(limit)`
  - `ClientesService.searchByPrefix(text, limit)`
  - `UsuariosService.getUsuariosByIds(ids)`
  - `UsuariosService.getTecnicoStats(uid, { periodo, periodoKey })`

## [Phase 5e] — 2026-05-08

### Refactor
- Split `contratos-index.js` into 5 focused namespace modules + thin coordinator:
  - `contratos-state.js` — `window.CS` shared state, `esc()`, `maxRows()`
  - `contratos-approval.js` — `window.ContratosAprobacion` (approve, commission, duplicate)
  - `contratos-upload.js` — `window.ContratosFirmado` (signed-PDF upload flow)
  - `contratos-equipos.js` — `window.ContratosEquipos` (equipment preview panel)
  - `contratos-list.js` — `window.ContratosLista` (table/card render, filter, sort, CRUD actions)
  - `contratos-index.js` rewritten as ~50-line auth coordinator
- Split `poc-index.js` into 5 namespace modules + thin coordinator:
  - `poc-state.js` — `window.PocState` (roles, model/operator lists, helpers)
  - `poc-list.js` — `window.PocList` (table render, search, filter, sort, export)
  - `poc-bulk.js` — `window.PocBulk` (mass inline edit with save/cancel)
  - `poc-edit.js` — `window.PocEdit` (side-drawer single-device edit)
  - `poc-sim.js` — `window.PocSim` (SIM bulk-update modal)
  - `poc-index.js` rewritten as ~46-line auth coordinator
- Split `trabajar-orden.js` into 5 namespace modules + thin coordinator:
  - `to-state.js` — `window.TO` shared state (orden data, user, inventory cache)
  - `to-cotizacion.js` — `window.TOCotizacion` (render totals, complete, unlock, export)
  - `to-servicio.js` — `window.TOServicio` (labor line modal)
  - `to-equipos.js` — `window.TOEquipos` (equipment accordion, consumo table, adjuntos)
  - `to-pieza.js` — `window.TOPieza` (part search + catalog modal, stock decrement)
  - `trabajar-orden.js` rewritten as ~89-line auth coordinator
- Split `nuevo-contrato.js` (1 075 lines) into 5 namespace modules + thin coordinator:
  - `nc-state.js` — `window.NC` shared state + `escapeHtml()`
  - `nc-form.js` — `window.NCForm` (badges, equipment table rows, totals, renewal UI)
  - `nc-combo.js` — `window.NCCombo` (client autocomplete, recents, keyboard nav)
  - `nc-preview.js` — `window.NCPreview` (draft preview modal, confirm flow)
  - `nc-guardar.js` — `window.NCGuardar` (data loading, prefill from duplicate, save + mail)
  - `nuevo-contrato.js` rewritten as ~32-line auth coordinator
- Refactored `vendedores-batch.js` (872 lines) into `window.VB` single namespace; merged dual `onAuthStateChanged` into one coordinator; all state variables moved from `window.*` globals into `VB.*`; updated 12 HTML inline handlers and all dynamic template-literal onclick strings to `VB.*`
- Removed local `Toast.show` duplicate from `vendedores-batch.js` (leftover from Phase 5c)

### Bug Fixes
- POC search `oninput` still called stale global `filtrarDispositivos()` — migrated to `PocList.filtrar()`
- POC bulk edit read `.expandir-btn` instead of `.expand-btn` — grupos were always truncated before saving, corrupting arrays with `"..."` entries
- `PocEdit.guardar()` had two bugs: (1) `addLog` failure inside the same try-block blocked the success toast and left the drawer open; fixed to fire-and-forget; (2) unrecognized `operador` value not injected into select options, causing it to save as `""`

## [Phase 5d] — 2026-05-07

### Refactor
- Created `public/js/domain/totales.js` — `ContractTotals.compute(subtotal, itbmsAplica)` and `ContractTotals.fromDoc(data)`; canonical contract totals replacing `resolverTotalesContrato()` in `contratos-index.js` and `recalcularTotalesContrato()` in `nuevo-contrato.js`
- Created `public/js/domain/scoring.js` — `PiezaSearch.search(piezas, query, opts)`; extracted pure parts-search/ranking logic from `trabajar-orden.js`; no DOM dependency
- Updated `contratos-index.js` and `nuevo-contrato.js` to use `ContractTotals`; updated `trabajar-orden.js` to use `PiezaSearch`
- Completed Phase 5c for missed files: wired `Toast.show()` and `Modal.open/close()` in files that had been skipped in the initial 5c pass

## [Phase 5c] — 2026-05-07

### Refactor
- Created `public/js/ui/toast.js` — `Toast.show(msg, type?, durationMs?)` and `Toast.persist(msg, type?)` → element; types `'ok' | 'bad' | 'warn' | ''`; auto-creates `.toast-wrap` container, re-uses `#toasts` if present
- Created `public/js/ui/modal.js` — `Modal.open(id, opts?)` / `Modal.close(id)`; handles `display:flex/none`, body scroll lock, and Escape-key cleanup
- Added `.toast.warn` CSS rule to `public/css/ceco-ui.css`
- Removed local toast/showToast implementations from 6 page scripts and replaced all call sites with `Toast.show()` / `Toast.persist()`:
  - `piezas.js` (21 calls), `inventario-modelos.js` (14 calls), `vendedores-batch.js` (11 calls), `nuevo-contrato.js` (7 calls, with type mapping `success→ok`, `error→bad`, `warning→warn`), `inventario-index.js` (3 calls), `nuevo-cliente.js` (1 call)
- Replaced inline open/close modal wrappers with `Modal.open()` / `Modal.close()` in: `cotizar-orden.js`, `nuevo-contrato.js`, `trabajar-orden.js` (modalPieza + modalServicio), `piezas.js` (overlay + overlayBatch)

## [Phase 5b] — 2026-05-06

### Refactor
- Added `FMT.normalize(s)` to `public/js/core/formatting.js` — canonical diacritic-stripping + lowercase normalizer for text search
- `contratos-index.js` — removed `getCurrentRole()` (2 call sites → `AUTH.getRole()`); removed local `fmt()` (5 call sites → `FMT.money()`)
- `nuevo-contrato.js` — removed `round2()`, `fmt()`, `norm()`, `ITBMS_PORCENTAJE` (14 call sites → `FMT.round2`, `FMT.money`, `FMT.normalize`, `FMT.ITBMS_RATE`)
- `vendedores-batch.js` — removed `normalizar()` (5 call sites → `FMT.normalize()`); added `core/formatting.js` + `core/auth.js` to `vendedores-batch.html`

## [Phase 5] — 2026-05-06

### Refactor
- Extracted inline `<script>` blocks from 5 large HTML pages into separate `public/js/pages/<name>.js` files, each referenced with `<script src defer>`
  - `contratos/index.html` (~1690 lines) → `contratos-index.js`
  - `contratos/nuevo-contrato.html` (~1161 lines) → `nuevo-contrato.js`
  - `POC/index.html` (~1600 lines across 3 blocks) → `poc-index.js`
  - `ordenes/trabajar-orden.html` (~1174 lines) → `trabajar-orden.js`
  - `POC/vendedores-batch.html` (~890 lines across 2 blocks) → `vendedores-batch.js`
  - `inventario/piezas.html` (~751 lines) → `piezas.js`

## [Phase 4c] — 2026-05-06

### Refactor
- Migrated `ordenes/admin-equipos-cliente.html` + `js/admin-equipos-cliente.js` — role check + clientes map + empresa tipo_de_servicio → `UsuariosService.getUsuario`, `ClientesService.listClientes`, `EmpresaService.getDoc`; paginated server-scan loop left inline
- Removed dead duplicate `getOrder` in `ordenesService.js` (second definition at line 459 had no `eliminado` filter and silently overrode the correct first definition)

### Infrastructure
- Added `analytics_piezas_modelo` composite index to `firestore.indexes.json` (`modelo_norm ASC, usos_cobro DESC`) — needed by the recommendations query in `trabajar-orden.html`

## [Phase 4b] — 2026-05-06

### Refactor
- Expanded `public/js/services/ordenesService.js` — added `getConsumos`, `getConsumo`, `addConsumo`, `updateConsumo`, `deleteConsumo`, `updateOrder`, `mergeOrder`, `setOrder`, `listAll`, `filterByStatuses`
- Expanded `public/js/services/piezasService.js` — added `getPieza(id)`
- Migrated `contratos/imprimir-contrato.html` — `usuarios` get for `creado_por_uid` and `aprobado_por_uid` → `UsuariosService.getUsuario`
- Migrated `contratos/editar-contrato.html` — `modelos` list → `ModelosService.getModelos`
- Migrated `contratos/nuevo-contrato.html` — `clientes` list/get/search + `modelos` list → `ClientesService.listClientes`, `getCliente`, `searchByToken`; `ModelosService.getModelos`; legacy `startAt/endAt` fallback left inline
- Migrated `contratos/nuevo-cliente.html` — `clientes` get/add/update → `ClientesService.getCliente`, `createCliente`, `updateCliente`; duplicate-check WHERE queries left inline
- Migrated `ordenes/estado_reparacion.html` — `empresa` doc read/write → `EmpresaService.getDoc`, `setDoc`
- Migrated `ordenes/tecnicos.html` — `empresa` doc read/write → `EmpresaService.getDoc`, `setDoc`
- Migrated `ordenes/modelo-de-radio.html` — role check + modelos CRUD → `UsuariosService.getUsuario`; `ModelosService.getModelos`, `getModelo`, `updateModelo`, `deleteModelo`
- Migrated `ordenes/imprimir-orden.html` — orden get + clientes get → `OrdenesService.getOrder`, `ClientesService.getCliente`
- Migrated `ordenes/reporte-pendientes.html` — `WHERE estado_reparacion IN [...]` → `OrdenesService.filterByStatuses`
- Migrated `ordenes/importar-exportar.html` — orden set + full collection export → `OrdenesService.setOrder`, `listAll`
- Migrated `ordenes/agregar-equipo.html` — modelos list + orden get/update + clientes get → `ModelosService`, `OrdenesService`, `ClientesService`
- Migrated `ordenes/firmar-entrega.html` — orden get/merge + usuarios get + clientes get → `OrdenesService.getOrder`, `mergeOrder`; `UsuariosService.getUsuario`; `ClientesService.getCliente`
- Migrated `ordenes/cotizar-orden-formal.html` — empresa docs + orden + clientes + consumos → `EmpresaService`, `OrdenesService`, `ClientesService`
- Migrated `ordenes/editar-orden.html` — role check + orden get/merge + clientes + vendedores + técnicos + empresa docs → all service calls; `getVendedores`, `getUsuariosByRol`, `EmpresaService.getDoc`
- Migrated `ordenes/progreso-tecnicos.html` — role check + `WHERE rol IN [...]` → `UsuariosService.getUsuario`, `getUsuariosByRol`; `tecnico_stats` subcollection left inline
- Migrated `ordenes/cotizar-orden.html` — orden + clientes + inventario + consumos CRUD → `OrdenesService`, `ClientesService`, `PiezasService`
- Migrated `ordenes/nueva-orden.html` — clientes list/get/add + vendedores + empresa tipo_de_servicio + orden set → `ClientesService`, `UsuariosService`, `EmpresaService`, `OrdenesService`; order-numbering get and duplicate-check WHERE left inline
- Migrated `ordenes/trabajar-orden.html` — role check + empresa parametros + orden get/merge + clientes get + inventario + consumos CRUD × 6 locations + completar/desbloquear cotización → all service calls; `onSnapshot` listener, `equipos_meta` subcollection, `analytics_piezas_modelo` transaction, paginated `!=` catalog query, and stock-decrement transactions left inline

## [Phase 4] — 2026-05-05

### Refactor
- Created `public/js/services/cotizacionesService.js` — `getCotizacion`, `addCotizacion`, `updateCotizacion`, `getCotizacionesPorFecha`, `contarPorFecha`, `listCotizaciones`
- Created `public/js/services/modelosService.js` — `getModelos`, `getModelo`, `addModelo`, `updateModelo`, `setActivo`, `deleteModelo`
- Created `public/js/services/inventarioService.js` — `getInventarioActual`, `getHistorialModelo`, `guardarInventario`
- Created `public/js/services/piezasService.js` — `getPiezas`, `addPieza`, `updatePieza`, `deletePieza`, `ajustarCantidad`, `ajustarDelta`, `importarPiezas`
- Created `public/js/services/pocService.js` — `getPocDevices`, `getPocDevice`, `addPocDevice`, `updatePocDevice`, `softDeletePocDevice`, `restorePocDevice`, `addLog`, `findByField`, `getRecent`
- Created `public/js/services/usuariosService.js` — `getUsuario`, `getUsuariosByRol`, `getVendedores`
- Created `public/js/services/empresaService.js` — `getOperadores`, `getDoc`, `setDoc`
- Expanded `public/js/services/clientesService.js` — added `updateCliente`, `deleteCliente`, `listClientes`, `searchByToken`, `batchUpdate`; fixed timestamp field names (`updatedAt`)
- Migrated `cotizaciones/index.html` — list + ID-generation + get/add/update → `CotizacionesService`
- Migrated `cotizaciones/imprimir-cotizacion.html` — get → `CotizacionesService.getCotizacion`
- Migrated `cotizaciones/nueva-cotizacion.html` — clients/modelos/users/ID-gen/add → all service calls
- Migrated `cotizaciones/editar-cotizacion.html` — same as nueva + update
- Migrated `inventario/index.html` — usuarios/modelos/inventario calls → service calls
- Migrated `inventario/modelos.html` — full CRUD → `ModelosService`
- Migrated `inventario/cargar-inventario.html` — `guardarSemana` rewrites to `InventarioService.guardarInventario`
- Migrated `inventario/piezas.html` — all CRUD → `PiezasService`; bulk import loop left inline (raw batch API)
- Migrated `inventario/vista-correo.html` — modelos + inventario reads → service calls
- Migrated `clientes/index.html` — role check, batchUpdate call sites, inline edit, vendor assign, delete → service calls; query builders left inline (return raw Firestore query objects)
- Migrated `clientes/editar.html` — get/vendedores/update/add → service calls
- Migrated `POC/editar-batch.html` — empresa doc read + search-by-field + update → `EmpresaService` / `PocService`
- Migrated `POC/importar-poc.html` — import loop `.add()` + export `.get()` → `PocService`
- Migrated `POC/nuevo-equipo.html` — empresa doc reads/writes + uniqueness checks + add → service calls
- Migrated `POC/imprimir-equipos.html` — clientes/modelos/poc_devices gets → service calls
- Migrated `POC/nuevo-batch.html` — empresa doc reads/writes + recent query + clients list + add → service calls
- Migrated `POC/vendedores-batch.html` — role check → `UsuariosService.getUsuario`; cache-first queries left inline
- Migrated `POC/index.html` — modelos map, clientes map, empresa/operadores, role check, drawer edit, SIM bulk update, export, delete/restore (×6 locations), duplicates scan, mass-edit save → service calls; complex `!=` compound queries left inline

## [Phase 3] — 2026-05-05

### Refactor
- Created `public/js/services/contratosService.js` — service layer for the `contratos` collection; all Firestore I/O for contracts goes through `ContratosService`; mirrors the pattern of `ordenesService.js`; exports `getContrato`, `getByContratoId`, `updateContrato`, `addContrato`, `contarPorTipoYFecha`, `listContratos`, `listContratosFallback`, `getContratosActivosPorCliente`, `getContratosActivosAprobados`, `getOrdenesDeContrato`, `getOrdenesDeContratoCompleto`, `linkOrden`, `unlinkOrden`
- Created `public/js/services/mailService.js` — service layer for the `mail_queue` collection; wraps `.add()` and automatically stamps `createdAt: serverTimestamp()`; callers no longer include `createdAt`
- Migrated `contratos/imprimir-contrato.html` — `db.collection("contratos").where(...)` → `ContratosService.getByContratoId()`
- Migrated `contratos/editar-contrato.html` — all get/update calls → `ContratosService.getContrato()` / `updateContrato()`; removed `contratoRef` intermediate variable
- Migrated `contratos/nuevo-contrato.html` — count query, `.add()`, and `mail_queue` → `ContratosService.contarPorTipoYFecha()`, `addContrato()`, `MailService.enqueue()`
- Migrated `ordenes/agregar-equipo.html` — subcollection set → `ContratosService.linkOrden({ merge: true })`
- Migrated `ordenes/nueva-orden.html` — client contracts query + forEach + get + `mail_queue` → `ContratosService.getContratosActivosPorCliente()`, `getContrato()`, `MailService.enqueue()`; rewrote snapshot shim to iterate array directly
- Migrated `ordenes/editar-orden.html` — dropdown query + subcollection link/unlink + get → service calls; same direct-array rewrite pattern
- Migrated `ordenes/trabajar-orden.html` — `mail_queue` → `MailService.enqueue()`
- Migrated `ordenes/firmar-entrega.html` — both `mail_queue` calls → `MailService.enqueue()`
- Migrated `contratos/index.html` — all 22+ Firestore callsites replaced: `borrarContrato`, `marcarParaComision`, `quitarMarcaComision`, `cargarContratos` (paginated list + JS-side fallback loop), `subirFirmado` (background validation), `handleFileFirmado` (get + update in upload callback), `fetchEquiposPreviewHTML` (subcollection + ordenes_de_servicio lookup), `abrirModalEquiposContrato`, `abrirPanelTrabajoContrato`, `backfillContratoEquipos` (subcollection + per-order lookup + subcollection set), `iniciarBackfillTodosContratos`

## [Phase 2] — 2026-05-05

### Refactor
- Created `public/js/core/roles.js` — canonical `ROLES` enum and `canRole(rol, accion)` predicate; single source of truth for all role names
- Created `public/js/core/formatting.js` — `FMT` global with `ITBMS_RATE`, `money()`, `round2()`, `date()`, `datetime()`, `calcITBMS()`
- Created `public/js/core/auth.js` — `AUTH` global with `is()`, `isAny()`, `getRole()`, `getUser()`, `requireAccess()`
- Migrated `contratos/index.html` to core modules: loads all three core scripts, replaced `function round2()` with `FMT.round2`, replaced `0.07` ITBMS fallback with `FMT.ITBMS_RATE`, replaced all `window.userRole ===` and role string literals with `AUTH.is()` and `ROLES.*`
- Migrated `ordenes/index.html` + `ordenes-index.js` to core modules: loads all three core scripts, removed `CONFIG.ROLES` from `ordenes.state.js` (superseded by `window.ROLES`), replaced all role string literals in `ordenes-index.js` with `ROLES.*`
- Migrated `clientes/index.html` to core modules: loads all three core scripts, replaced `'administrador'`, `'recepcion'`, `'vendedor'`, `'vista'` literals with `ROLES.*`; legacy `'admin'` and `'editor'` values left intact (undocumented roles live in Firestore)
- Migrated `POC/index.html` to core modules: loads all three core scripts, replaced all role literals with `ROLES.*`

## [Phase 1] — 2026-05-05

### Bug Fixes
- Fixed `onContratoOrdenWrite` using wrong trigger type (`onDocumentUpdated` → `onDocumentWritten`) — CREATE and DELETE branches were unreachable, causing `os_count` and `equipos_total` to never update when an order was first linked or deleted from a contract (root cause of phantom 📦 icon bug)
- Removed `syncContratoCacheFromOrden` from `nueva-orden.html` — duplicate frontend cache writer that raced with the Cloud Function doing the same write
- Ran `rebuild-all-contratos-cache.js` post-deploy to repair drift in 63 contracts / 67 orders accumulated before the fix
- Added `--dry-run` CLI flag to `rebuild-all-contratos-cache.js` (was previously a hardcoded constant)

### Security
- Tightened Firestore rules: extracted `touchesCFOwnedFields()` helper blocking frontend writes to `firma_*`, `os_*`, `equipos_total`, and `tiene_os` fields on contracts
- Added `contratos/{id}/ordenes/{ordenId}` read-only rule — cache subcollection is now exclusively writable by Cloud Functions via admin SDK

## [Phase 0] — 2026-05-05

### Security
- Deleted `firebase config firma secret.txt` and `api- sendgrid.txt` (plaintext credentials were untracked but on disk)
- Added `.gitignore` rules to permanently exclude secret files, credential files, and backup archives

### Infrastructure
- Initialized git repository and pushed to GitHub (private, `ayohros87/cecomunica-service-orders`)
- Added `pre-refactor-2026-05` tag as a clean rollback point
- Added `.gitattributes` to normalize all line endings to LF
- Added `firestore.rules` to version control (previously only existed in the live Firebase project)
- Added `firestore.indexes.json` to version control (pulled from live project via CLI)
- Wired `firestore` section in `firebase.json` so rules and indexes deploy from the repo via `firebase deploy`

### Cleanup
- Moved migration and dev-only pages out of the deployed hosting root into `public/tools/`:
  - `contratos/migrar-contratos.html`
  - `contratos/migrar-cliente-nombre-lower.html`
  - `ordenes/migrar-fechas.html`
  - `clientes/fix-deleted-clientes.html`
  - `before-after.html`
  - `demo-improvements.html`
- Added `tools/**` to `firebase.json` `hosting.ignore` so these pages are never deployed
- Deleted `public/verify/firebase-init.js` (byte-for-byte duplicate of `public/js/firebase-init.js`; `verify/index.html` already loaded the canonical path)

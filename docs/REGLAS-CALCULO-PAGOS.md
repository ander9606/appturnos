# Zaturno — Reglas de cálculo de pagos

Actualizado: 23 de septiembre de 2026

> Fuente de verdad del código: `backend/config/constants.js` y `backend/utils/laboralUtils.js`. Si cambias una regla, actualiza este documento y regenera `backend/documentos/reglas-calculo-pagos.pdf` con `node backend/scripts/generar-pdf-reglas.js` (las secciones 1 a 9 se publican; 10 y 11 son internas). El PDF es para quien administra la empresa, no para todo el equipo: se descarga autenticado desde `GET /api/empresas/reglas-pago` (solo `admin_empresa`), enlazado en Configuración → Mi plan (web) y Mi empresa (móvil).

## 1. Resumen: quién cobra y cómo

Zaturno paga por dos circuitos que no se mezclan: **nómina**, que liquida horas con recargos de ley por período, y **turnos**, que paga una tarifa fija por día del puesto. El circuito lo decide `trabajadores.tipo`.

| Tipo de trabajador | Circuito | Qué se paga | Cadencia |
| --- | --- | --- | --- |
| `nomina` | Nómina | Salario base (o tarifa hora) + recargos nocturno, extra y festivo | La de la empresa: mensual, quincenal o semanal |
| `turnos` | Turnos | Tarifa del puesto por turno completado + bono | Ciclo de la empresa (período de turnos eventuales, segmento `turnos`) |
| `ambos` | Turnos | Igual que `turnos` | Igual que `turnos` |
| `nomina` que toma un turno eventual | Turnos eventuales, segmento `nomina` | Tarifa del puesto + bono | Trimestral |

Dos datos de la empresa cambian el cálculo:

- **`tipo_contrato`**: `laboral` descuenta salud y pensión y paga auxilio de transporte; `prestacion_servicios` no descuenta nada (el independiente se autoliquida) y genera cuentas de cobro.
- **`tipo_liquidacion`**: `mensual`, `quincenal` o `semanal`; define los días de cada período de nómina.

Dos datos del trabajador cambian el cálculo en nómina:

- **`salario_base`** (mensual): cobra el sueldo completo prorrateado por días, más recargos. Si tiene los dos campos cargados, el salario manda.
- **`tarifa_hora`**: cobra solo las horas trabajadas, cada una con su multiplicador.

```mermaid
flowchart LR
  A[Marcaje entrada/salida] --> B[Registro diario<br/>horas clasificadas]
  B --> C[Período abierto]
  C --> D[Cierre: congela<br/>valor hora y salario]
  D --> E[Liquidación:<br/>bruto, descuentos, neto]
  F[Asignación de turno] --> G[Egreso: tarifa puesto<br/>+ bono]
  G --> H[Liquidación de turnos<br/>/ cuenta de cobro]
```

Arriba, el circuito de nómina; abajo, el de turnos. Las secciones 2 a 6 cubren nómina y la 7 cubre turnos.

## 2. Cómo se recogen las horas (nómina)

Cada día trabajado es un **registro diario** con hora de entrada y salida; al marcar la salida el sistema clasifica las horas y las guarda en ese registro. La liquidación solo suma lo que ya está guardado.

### Marcaje por el trabajador

1. **Entrada** (solo rol `trabajador_nomina`): la hora la pone el servidor (hora de Colombia), no el celular. Si no hay período abierto para hoy, se crea automáticamente según `tipo_liquidacion`. Un solo registro por trabajador y día.
2. **Salida**: exige entrada previa y período abierto. Puede cruzar medianoche (turno nocturno): el registro queda con la fecha de la **entrada** y la app, pasadas las 00:00, sigue ofreciendo "Marcar salida" de ese turno. Mientras el turno de ayer siga abierto (menos de 24 h), no se puede marcar una entrada nueva; si lleva más de 24 h abierto se considera una salida olvidada y el gestor la corrige. Aquí se calculan las horas (sección 3).
3. **Jornada continua**: al cerrar, el trabajador indica si NO tomó almuerzo. Si la jornada supera 6 h y sí lo tomó, se descuentan 60 min.

### Validación de ubicación (`tipo_marcacion`)

| Tipo | Regla al marcar entrada y salida |
| --- | --- |
| `libre` | Marca desde cualquier lugar. La app móvil exige enviar GPS; el backend no lo exige. |
| `fijo` | Debe estar dentro del radio (`radio_metros`) de su punto de marcaje asignado; sin punto asignado no puede marcar. |
| `zonal` | Debe estar dentro del radio de alguno de los puntos zonales activos; si la empresa no tiene puntos zonales, no bloquea. |

### Marcaje sospechoso

Si dos trabajadores marcan desde el **mismo dispositivo** y a **menos de 50 m** en una ventana de **5 minutos**, ambos registros quedan marcados como sospechosos y se avisa a los gestores. No bloquea el pago; el gestor lo revisa y descarta.

### Reingreso el mismo día

Después de marcar salida, el trabajador puede pedir reingreso con un motivo. Si el gestor lo aprueba, marca una nueva entrada y el registro pasa a tener varias sesiones. Las horas de cada sesión se suman al día y cuentan para el tope semanal (si la primera sesión agotó las 42 h, la segunda va a extra).

### Registros manuales y correcciones

- **Crear** un registro manual: `admin_empresa`, `jefe_nomina`, `nomina` o el propio trabajador. Solo en período abierto, dentro de sus fechas, nunca un día futuro, y la salida debe ser posterior a la entrada.
- **Corregir** horas: solo `admin_empresa` y `jefe_nomina`, en período abierto.
- **Corregir un día con reingreso** (varias sesiones): se corrigen las horas de cada sesión, enviando todas. No se pueden agregar ni quitar sesiones. Deben ir en orden, sin solaparse y dentro de 24 h desde la primera entrada. Si la última sesión quedó abierta (el trabajador no marcó la salida), también se le puede poner la salida para cerrarla. Al guardar se recalcula el día completo, sesión por sesión y en orden, igual que al marcar: lo que una sesión consume del tope semanal de ordinarias ya no queda para la siguiente. El descuento de almuerzo solo aplica a una sesión de más de 6 h y usa el indicador de jornada continua del registro, que se guarda una sola vez por día.
- Toda creación o corrección recalcula las horas con las mismas reglas del marcaje.
- **Tipo de día**: `ordinario`, `descanso`, `compensatorio`, `incapacidad`, `vacacion`, `licencia` o `ausencia`.

### Vacaciones

- Las registra el gestor (o las pide el trabajador y el gestor las aprueba) con fechas libres: pueden empezar a futuro, cruzar períodos y cambiar de año.
- Mientras duran, el trabajador **no puede marcar ingreso**. Si vuelve antes, el gestor las acorta ("Volvió hoy") o las anula.
- Al cerrar cada período, los días sin registro que caen en unas vacaciones aprobadas quedan como `vacacion` (no como `descanso`), así que no suman auxilio de transporte (ver §6, paso 4).
- La app muestra los **días hábiles** del rango (sin domingos ni festivos), los festivos que caen dentro y el día de regreso. El sábado cuenta o no según la jornada pactada (Concepto MinTrabajo 6510 de 2026): cada empresa elige en su configuración «Lunes a sábado» (la regla general) o «Lunes a viernes». Esto solo cambia el conteo de días hábiles, no lo que se paga.
- Si el gestor las registra con menos de **15 días** de anticipación, la app le recuerda que la ley pide avisarlas con ese margen (art. 187 CST). Es solo un aviso: si el trabajador las pidió, puede continuar.
- **Pago de los días de vacaciones** (solo contrato laboral; art. 192 CST): se pagan con el salario ordinario que el trabajador devengaba al salir a vacaciones y, si tiene una parte variable, con el promedio de lo devengado en el **año anterior** a la fecha en que empezaron (o en lo que lleve, si tiene menos de un año):
  - **Con salario fijo**: el salario de esos días ya va en el salario del período (no se descuenta). Se suma aparte el promedio del **recargo nocturno habitual** (horas nocturnas ordinarias × valor hora × 0,35) del último año, por cada día de vacaciones.
  - **Por tarifa por hora**: como no tiene salario fijo, se le paga el promedio diario de lo que ganó por horas el último año (ordinarias + nocturnas con su recargo) × los días de vacaciones del período.
  - Las extras y los dominicales/festivos ocasionales no entran en el promedio. El valor de cada hora es el congelado del período en que se trabajó (si está cerrado) y, si no, el actual.
  - Este pago suma al total devengado (y por eso a la base de salud y pensión) y aparece en el desglose como «Vacaciones · N días».
- En un período **abierto**, los días de vacaciones aprobadas que aún no tienen registro ya se descuentan del auxilio de transporte en la liquidación estimada (y el trabajador aparece aunque todo el período esté de vacaciones), así el estimado coincide con lo que dará al cerrar.

### Avisos automáticos

- **Horas extra**: si un trabajador con jornada abierta empieza a acumular horas extra, se le avisa a él y a los gestores una sola vez.
- **Recordatorio de ingreso**: si tiene horario fijo y no ha marcado a su hora esperada, se le recuerda una vez al día.

## 3. Clasificación de cada minuto

`calcularHoras()` recorre la jornada **minuto a minuto** y pone cada minuto en uno de cinco baldes; al final cada balde se redondea a la **media hora más cercana** (8,1 h → 8; 8,3 h → 8,5 h). El total es la suma de los baldes ya redondeados. Los minutos de almuerzo se saltan.

| Balde | Cuándo cae un minuto aquí | Campo del registro |
| --- | --- | --- |
| Festivo | El día es domingo o festivo y lleva recargo (ver domingo ocasional) | `horas_festivo` |
| Ordinaria diurna | Queda cupo de las 42 h semanales y es de día | `horas_ordinarias` |
| Ordinaria nocturna | Queda cupo de las 42 h semanales y es de noche | `horas_nocturnas` |
| Extra diurna | Ya se agotó el cupo semanal y es de día | `horas_extra_diurnas` |
| Extra nocturna | Ya se agotó el cupo semanal y es de noche | `horas_extra_nocturnas` |

El orden importa: si el día es festivo con recargo, **todos** sus minutos van a festivo, aunque sean de noche o superen el tope.

### Día o noche

| Fecha trabajada | Horario nocturno |
| --- | --- |
| Desde el 25-dic-2025 (Ley 2466, art. 10) | 19:00 a 06:00 |
| Antes | 21:00 a 06:00 |

La regla sale de la **fecha del registro**: un registro viejo se sigue clasificando con la regla de su época.

### Extra: el tope es semanal, no diario

- La semana va de **lunes a domingo** y el cupo ordinario es **42 h** (Ley 2101, desde el 15-jul-2026).
- Antes de clasificar, se suman las horas ordinarias y nocturnas ya registradas esa semana (lunes hasta ayer), más las horas del festivo acreditadas por un compensatorio tomado esa semana.
- Lo que falte para 42 h es ordinario; el resto del turno es extra. Un día de 12 h puede ser todo ordinario si la semana va corta.
- Las horas festivas no consumen el cupo de la semana.
- El cupo **no se reinicia al cambiar de período**: si un período cierra a mitad de semana, las horas de esa semana en el período anterior cuentan en el siguiente. Si ya se llegó a 42 h antes del corte, el primer día del período nuevo puede salir todo como extra.

### Almuerzo

Si la jornada supera **6 h** y el trabajador no marcó jornada continua, se descuentan **60 minutos**, tomados del final del bloque diurno para no quitar horas nocturnas. Si todo el turno es nocturno, no hay de dónde descontar y no se descuenta.

### Domingos y festivos

- **Festivos** reconocidos: domingos; fijos (1 ene, 1 may, 20 jul, 7 ago, 8 dic, 25 dic); los de Ley Emiliani trasladados al lunes (6 ene, 19 mar, 29 jun, 15 ago, 12 oct, 1 nov, 11 nov); y los de Semana Santa (jueves y viernes santo; Ascensión, Corpus Christi y Sagrado Corazón trasladados al lunes). Se calculan para cualquier año.
- **Ocasional** (≤2.º día festivo/domingo del mes, Art. 180 CST): **no** lleva recargo en dinero; sus horas se clasifican como un día normal (ordinarias, nocturnas o extra) y genera descanso compensatorio.
- **Habitual** (3.º en adelante, Art. 181 CST): todas sus horas van a festivo con recargo y genera descanso compensatorio.
- **Domingo y festivo entre semana cuentan para el MISMO umbral mensual** (decisión de producto — el CST solo nombra la distinción ocasional/habitual para domingos, pero acá se extiende a festivos entre semana): si el trabajador ya trabajó 2 domingos este mes, el siguiente festivo entre semana ya es su 3.º día festivo/domingo del mes y lleva recargo, aunque sea el primer festivo propiamente dicho. Al revés también: un domingo que llega después de 2 festivos entre semana ya trabajados ese mes es el 3.º y lleva recargo.
- Cada empresa elige cuándo se vuelve habitual (Configuración → Datos de la empresa):
  - **Ley (default):** desde el 3.er día festivo o domingo trabajado del mes calendario (domingo + festivo entre semana, contados juntos).
  - **2 meses:** habitual cuando el trabajador lleva 2 meses trabajando domingos **seguidos**. Cada domingo de esos 2 meses debe estar trabajado; un domingo libre reinicia la cuenta. Esta regla sigue siendo solo de domingos — un festivo entre semana bajo "2 meses" siempre lleva recargo, igual que antes, porque no hay una racha definida para festivos sueltos entre semana.
- Todo festivo o domingo trabajado genera descanso compensatorio, sea ocasional o habitual.

### Empresa que no suma recargos

Cada empresa elige en Configuración → Datos de la empresa si suma los recargos nocturno y festivo (por defecto, sí, como arriba). Si la empresa elige **no sumar**:

- No hay recargo nocturno ni festivo. Todas las horas cuentan como **diurnas**, sea de noche, festivo o no. Tampoco hay recargo dominical, así que la regla de domingo habitual no cambia el pago.
- Las horas cuentan como **ordinarias** hasta llegar a 42 h en la semana, incluidas las de festivos. Lo que pase de 42 h es **extra diurna** (×1,25), también si fue de noche o festivo.
- Se avisa al trabajador y a los gestores cuando empiezan las horas extra, igual que en las empresas que suman recargos.
- El descanso compensatorio por domingo o festivo se sigue generando (es un derecho aparte del recargo).
- El cambio aplica a los registros que se creen o corrijan desde ese momento; no recalcula registros existentes ni períodos cerrados.

## 4. Valor de la hora, salario y períodos

El valor de la hora ordinaria es **salario mensual ÷ 210** (jornada de 42 h: 42 ÷ 6 días × 30); si el trabajador no tiene salario mensual, es su `tarifa_hora`. Con el mínimo 2026 ($1.750.905), la hora vale $8.338.

```latex
\text{valor hora} = \frac{\text{salario base}}{210}
```

### Pago ordinario del período

| Tipo de trabajador | Pago ordinario |
| --- | --- |
| Salario mensual | Salario ÷ 30 × días comerciales del período, completo aunque haya trabajado menos horas. Las inasistencias se descuentan aparte (sección 6). |
| Tarifa hora | Horas ordinarias diurnas × tarifa. Las nocturnas, extras y festivas se pagan en sus propios conceptos. |

Los días se cuentan en **mes comercial de 30 días**, la convención de nómina en Colombia: toda quincena vale 15 días y todo mes 30, traiga el mes 28, 29 o 31 días; un período semanal vale 7. El auxilio de transporte se prorratea igual.

### Períodos de nómina

| Tipo (`tipo_liquidacion`) | Fechas |
| --- | --- |
| Mensual | Del 1 al último día del mes |
| Quincenal | Del 1 al 15, y del 16 al último día del mes |
| Semanal | Lunes a domingo |

```mermaid
stateDiagram-v2
  [*] --> abierto: primer marcaje o auto-creación
  abierto --> cerrado: cierre manual o vencido
  cerrado --> liquidado: liquidar (pagado)
```

- **Abierto**: se marcan, crean y corrigen registros.
- **Cerrado**: se congela el pago (ver abajo) y ya no se tocan registros. Un período vencido se cierra solo la próxima vez que se crea uno nuevo; si la empresa es de prestación de servicios, al cerrarse se generan las cuentas de cobro.
- **Liquidado**: marca que ya se pagó y avisa a los usuarios de nómina: «¡Tu nómina fue pagada!».

### Congelamiento al cerrar

Al cerrar, en una sola transacción, cada registro del período guarda:

- `valor_hora_snapshot`: salario ÷ 210 si tiene salario mensual; si no, su tarifa hora.
- `salario_base_snapshot`: el salario mensual vigente.

La liquidación de un período cerrado usa esos valores congelados, así un aumento de sueldo posterior no cambia lo ya pagado. Un período abierto usa el sueldo actual.

## 5. Recargos y fórmulas por concepto

Cada balde de horas se paga como **horas × valor hora × multiplicador**; el multiplicador depende del concepto, del tipo de trabajador y, en festivos, de la fecha.

```latex
\text{pago concepto} = \text{horas} \times \text{valor hora} \times \text{multiplicador}
```

| Concepto | Asalariado | Por tarifa hora | Por qué difieren |
| --- | --- | --- | --- |
| Ordinaria diurna | Incluida en el salario | × 1,00 | El salario ya la paga |
| Ordinaria nocturna | × 0,35 | × 1,35 | Al asalariado solo le falta el recargo del 35 %; al de tarifa, la hora + el recargo |
| Extra diurna | × 1,25 | × 1,25 | Fuera de la jornada: el salario no la cubre |
| Extra nocturna | × 1,75 | × 1,75 | Ídem |
| Dominical / festivo | Según fecha (tabla abajo) | Según fecha | Se paga completo encima del salario |

### Recargo dominical y festivo (Ley 2466, art. 14)

| Vigente desde | Multiplicador |
| --- | --- |
| 1-jul-2027 | × 2,00 |
| 1-jul-2026 (vigente hoy) | × 1,90 |
| 1-jul-2025 | × 1,80 |
| Antes | × 1,75 |

El multiplicador festivo se toma de la **fecha de fin del período** que se liquida. El que se aplicó viaja en la liquidación como `recargo_festivo`, igual que el nocturno en `recargo_nocturno`; las pantallas de web y móvil muestran esos valores en vez de un número fijo.

### Valores hora con el mínimo 2026

| Concepto | Asalariado | Por tarifa (hora $8.338) |
| --- | --- | --- |
| Ordinaria nocturna | $2.918 | $11.256 |
| Extra diurna | $10.422 | $10.422 |
| Extra nocturna | $14.591 | $14.591 |
| Festivo (sep-2026) | $15.842 | $15.842 |

```latex
\text{total bruto} = \text{pago ordinario} + \text{nocturno} + \text{extra diurno} + \text{extra nocturno} + \text{festivo}
```

## 6. Liquidación del período, paso a paso

La liquidación se calcula **al momento de consultarla**, con una línea por trabajador: suma sus registros del período, aplica recargos, descuentos de ley, descuentos manuales aceptados y auxilio de transporte.

```mermaid
flowchart TD
  A[Suma de horas del período] --> B[Total bruto<br/>ordinario + recargos]
  B --> C[− Salud 4 % y pensión 4 %<br/>+ fondo de solidaridad]
  C --> D[− Descuentos manuales<br/>aceptados]
  D --> E[+ Auxilio de transporte]
  E --> F[Neto a pagar]
```

1. **Total bruto** = pago ordinario (sección 4) + nocturno + extra diurno + extra nocturno + festivo (sección 5). Cada concepto se redondea a centavos (2 decimales).
2. **Descuentos de ley** (solo empresas con `tipo_contrato = laboral`), calculados sobre el total bruto:
    - Salud: 4 %.
    - Pensión: 4 % + Fondo de Solidaridad Pensional si el bruto es de 4 SMMLV o más.
    - ARL y caja de compensación no se descuentan: los paga el empleador.
3. **Descuentos manuales**: solo los que el trabajador **aceptó** (ver abajo).
4. **Auxilio de transporte** (solo `laboral`): $249.095 al mes, proporcional a los días comerciales del período (÷ 30 × días) **menos los días de ausencia, incapacidad, licencia o vacación** (no hubo desplazamiento al trabajo esos días), si el salario mensual equivalente (valor hora × 210) no supera 2 SMMLV ($3.501.810). No es base de descuentos.
5. **Neto** = bruto − descuentos de ley − descuentos manuales + auxilio.

### Fondo de Solidaridad Pensional

| Bruto del período (en SMMLV) | Aporte adicional a pensión |
| --- | --- |
| Menos de 4 | 0 % |
| 4 a menos de 16 | 1,0 % |
| 16 | 1,2 % |
| 17 | 1,4 % |
| 18 | 1,6 % |
| 19 | 1,8 % |
| 20 o más | 2,0 % |

### Descuentos manuales

- Tipos: `prestamo`, `inasistencia`, `dano_equipo`, `anticipo`, `otro`. Monto mayor a 0.
- El gestor lo registra en un período no liquidado; queda **pendiente** y se notifica al trabajador.
- El trabajador lo **acepta** o **rechaza** desde la app (solo él, una vez). Solo los aceptados restan del neto.
- Se puede eliminar mientras el período no esté liquidado.

### Quién ve qué

| Rol | Ve la liquidación |
| --- | --- |
| `admin_empresa`, `jefe_nomina`, `nomina` | Todas las líneas del período, con totales, y Excel con marcajes |
| `trabajador_nomina` | Solo su propia línea |

En la app, el trabajador también ve un **estimado diario** calculado en el celular a partir de sus registros. Es orientativo: el valor oficial es el de la liquidación.

## 7. Turnos: tarifa por día, bonos, contratos y cuentas de cobro

Un turno completado paga **la tarifa del día del puesto + el bono − los descuentos aceptados**, sin importar cuántas horas duró; los turnos no aplican recargos nocturnos, extras ni festivos.

```latex
\text{pago del turno} = \text{tarifa del puesto} + \text{bono} - \sum \text{descuentos aceptados}
```

### Cómo se recoge

1. El gestor publica una **oferta** con uno o varios **puestos**; cada puesto tiene su cargo y su `tarifa_dia`.
2. El trabajador se postula a un puesto y queda asignado.
3. **Ingreso**: marca con validación de ubicación del turno.
4. **Egreso**: marca, firma y el turno pasa a `completado`. Se guardan las horas trabajadas (desde el ingreso hasta la salida, recortadas a la hora de fin estimada) y se fija el pago = tarifa del puesto + bono.
5. **Cierre masivo** de la jornada por el gestor: los que están en curso pasan a completados (mismas reglas) y los confirmados que nunca llegaron quedan `no_presentado`, sin pago.

### Bonos

- Los asignan `admin_empresa` o `jefe_turnos`, por turno; monto de 0 o más, con motivo obligatorio si es mayor a 0.
- Se suman al pago de inmediato si el turno ya está completado.
- Si el contrato del turno ya estaba firmado, cambiar el bono **anula la firma** y el trabajador debe volver a firmar.

### Descuentos

- El gestor (`admin_empresa` o `jefe_turnos`) registra un descuento sobre un turno **completado**, con monto mayor a 0 y motivo obligatorio.
- El trabajador recibe una notificación y **acepta o rechaza** el descuento. Solo los **aceptados** restan del pago; mientras esté pendiente no descuenta nada.
- **Tope legal (CST art. 113):** la multa no puede superar la quinta parte del salario de un día. El sistema aplica el tope al **total de descuentos del turno** (pendientes + aceptados): `tope = tarifa del puesto ÷ 5`, redondeado hacia abajo. Un descuento que lo supera se rechaza, y el mensaje le explica al gestor la ley y cuánto le queda disponible.
- **Firma:** aceptar un descuento, o eliminar uno ya aceptado, **anula la firma** del contrato del turno si estaba firmado, igual que con el bono. El trabajador debe firmar otra vez, y mientras tanto ese turno no entra en la liquidación ni en la cuenta de cobro.
- El contrato solo lista los descuentos **aceptados**, porque son los que cambian el pago.
- No se pueden registrar, aceptar, rechazar ni eliminar descuentos de un turno cuya cuenta de cobro ya fue firmada.
- Los turnos eventuales de trabajadores de nómina no admiten descuentos aquí: se descuentan en nómina.

### Turno fallido (fuerza mayor)

- **Cuándo aplica:** solo si la tarea **no se realizó**. Si la labor sí se realizó, se paga **según el contrato**; no se da por fallida. El sistema no puede saber si la tarea se hizo: lo decide el gestor, y el modal se lo recuerda antes de confirmar.
- **Aviso al trabajador:** antes de postularse, en el detalle de la oferta, hay un aviso plegado detrás de un «!» (se despliega al tocarlo). Explica que si por fuerza mayor el turno se cancela después de que marcó su ingreso y la tarea no se realiza, recibe una compensación (mínimo la mitad de la tarifa de su puesto), y que si la labor sí se realiza se le paga según su contrato. Quien aún no había marcado ingreso queda cancelado sin compensación.
- **En el grupo de turnos:** un turno cancelado por fuerza mayor con trabajadores compensados no se muestra como «Cancelado» a secas (tachado): dice «Turno fallido · N compensados», porque tiene un costo.
- **En la cuenta de cobro:** la línea de un turno fallido dice «(turno fallido: compensación por fuerza mayor)»; si ya estaba cobrado y la compensación cambia el valor, la diferencia sale como «(ajuste por turno fallido)».
- **Cláusula en el contrato (oculta por ahora):** la cláusula UNDÉCIMA — FUERZA MAYOR está lista pero **apagada** hasta la revisión legal: los contratos no la llevan. Cuando se encienda (variable `CLAUSULA_FUERZA_MAYOR=1`), solo la llevarán los contratos que se creen desde entonces; los anteriores no cambian, estén o no firmados.
- `admin_empresa` o `jefe_turnos` pueden cancelar una oferta completa por fuerza mayor (corte de luz, emergencia, etc.) cuando ya hay alguien marcado como ingresado.
- Quien ya marcó ingreso (en curso) queda **fallido** en vez de cancelado, y recibe una **compensación** por su tiempo: por default, la tarifa completa de su puesto; el gestor puede digitar otro monto para esa persona puntual. Quien aún no había llegado queda cancelado, sin pago, como con cualquier otra cancelación.
- **Mínimo:** la compensación de cada persona no puede ser menor a la **mitad de la tarifa del puesto** (si la tarifa es $120.000, el mínimo es $60.000). El gestor puede subirla, no bajarla de ahí. Antes de confirmar, la app muestra a cada persona su pago anterior y la compensación nueva, y avisa que no se puede deshacer.
- No se genera contrato diario — no es un turno trabajado, es una compensación — pero sí entra a la liquidación y a la cuenta de cobro igual que un turno completado (no necesita la firma del contrato porque no existe).
- El trabajador recibe un aviso explicando el motivo y el monto de la compensación. Al abrirlo puede tocar **Aceptar** para dejar constancia de que se enteró; el gestor ve si ya lo hizo. Es solo un enterado: **el pago no espera** esa aceptación.
- También se puede dar por fallido un turno cuyos trabajadores **ya marcaron salida** (incluso con la oferta ya completada). Si la compensación es **igual o mayor** que lo que ya tenían, se aplica de una vez y **reemplaza** su pago: el valor anterior y el pago extra dejan de contar; el bono ya otorgado se conserva.
- **Si la compensación le baja el pago a quien ya trabajó, necesita su autorización.** No se aplica sola: queda como una **propuesta** y el trabajador recibe un aviso para **autorizarla** o **no autorizarla** con **un solo toque** en «Autorizo»; el consentimiento va escrito junto al botón («Al tocar «Autorizo» aceptas que tu pago por este turno pase de $A a $B») y el sistema guarda la constancia: lo que pagaba antes, la compensación autorizada y cuándo decidió. **Mientras no responda, el turno queda en el aire:** no suma ni resta en la liquidación, en la cuenta de cobro ni en los totales del trabajador (ni con su pago del contrato ni con la compensación), y no bloquea el resto de su cuenta; el gestor lo ve como «Pendiente de autorización». Si **autoriza**, el turno pasa a fallido con la compensación. Si **no autoriza**, se le paga **según su contrato** y el turno vuelve a contar. La app no cambia el pago por su cuenta. **Alertas al gestor:** si el trabajador **no autoriza**, los gestores de turnos reciben el aviso «Compensación no autorizada» de inmediato; si **no responde** en 48 horas, reciben una sola vez «Compensación sin respuesta» (el turno sigue en espera hasta que decida). Esto no aplica a quien seguía en curso (aún no tiene pago por horas).
- Si ese turno ya tenía contrato firmado, la firma del contrato se **anula** (el valor pactado ya no rige): el contrato queda guardado solo como registro, pero ya no se muestra, no se descarga ni se firma, y no sale en la lista de contratos del trabajador. El turno fallido igual cuenta en la liquidación sin necesitar firma.
- Si el turno ya estaba **cobrado en una cuenta de cobro firmada**: si la compensación es mayor, se genera una cuenta complementaria por la diferencia; si es **menor**, se genera una **cuenta de ajuste** con valor negativo por lo cobrado de más, que el trabajador revisa y firma. Con el período aún abierto no hace falta: la cuenta se genera al cierre con el valor nuevo.

### Contratos diarios

- Cada turno genera un contrato diario, laboral o de prestación de servicios según la empresa.
- La tarifa del día debe ser al menos el **salario mínimo diario**: SMMLV ÷ 30, redondeado hacia arriba ($58.364 en 2026).
- Tope de acumulación: con 40 contratos en 12 meses el sistema alerta; con **50** bloquea nuevos contratos para ese trabajador.
- El contrato lista los descuentos **aceptados** del turno. Los pendientes y rechazados no aparecen.

### Cuándo y cómo se paga

| Quién toma el turno | Liquidación | Cadencia |
| --- | --- | --- |
| Trabajador `turnos` o `ambos` | Turnos eventuales, segmento `turnos` | Ciclo de la empresa (mensual, quincenal o semanal) |
| Trabajador `nomina` | Turnos eventuales, segmento `nomina` | Trimestral |

La liquidación de turnos suma por trabajador los turnos **completados** (o **fallidos** por fuerza mayor, con su compensación) del período: horas y pago total. El trabajador de nómina solo ve su propia línea.

### Cuentas de cobro

- Al cerrarse un período de nómina, se genera una cuenta de cobro por trabajador de turnos con sus turnos completados en esas fechas (un turno fallido por fuerza mayor entra igual, sin necesitar firma — no tiene contrato).
- **Solo se genera si el trabajador firmó todos los contratos de sus turnos del período.** Si falta alguno, no se genera: se avisa al trabajador cuántos turnos le faltan por firmar y a los gestores qué trabajadores quedaron sin cuenta. Cuando firma el último, la cuenta se genera sola.
- Cada ítem muestra valor base, bono, descuentos aceptados y total neto; el número es `CC-{período}-{trabajador}`.
- Se notifica al trabajador para que la firme. Mientras no esté firmada, se refresca sola con los cambios del turno.
- **Una cuenta firmada no se modifica** (puede estar ya pagada). Si después un turno cambia (por ejemplo un bono, con lo que el trabajador vuelve a firmar el contrato) o se firma un turno tarde, se genera **otra cuenta complementaria** del mismo período (`CC-{período}-{trabajador}-2`, `-3`…) solo por el valor de la **diferencia**. Si la diferencia es negativa o cero no se genera cuenta.
- Los turnos no descuentan salud ni pensión: se tratan como prestación de servicios.

## 8. Descansos compensatorios

Cada domingo o festivo trabajado genera **un día de descanso compensatorio**, que el gestor debe ubicar dentro de los **28 días** siguientes. El descanso no se paga aparte: ese día ya se pagó en las horas festivas (o en las ordinarias, si fue ocasional).

| Clasificación | Cuándo | Recargo en dinero | Compensatorio |
| --- | --- | --- | --- |
| Ocasional (Art. 180 CST) | 1.º o 2.º día festivo o domingo trabajado del mes (domingo y festivo entre semana cuentan juntos) | No | Sí |
| Habitual (Art. 181 CST) | Del 3.º día festivo/domingo del mes en adelante — o festivo entre semana bajo la regla "2 meses" (siempre habitual) | Sí | Sí |

```mermaid
stateDiagram-v2
  [*] --> pendiente: se trabaja domingo o festivo
  pendiente --> asignado: gestor elige la fecha
  asignado --> asignado: reasignar
  asignado --> tomado: llega el día
```

- **Se crea** al guardar el registro del domingo o festivo, siempre `pendiente` y sin fecha; se avisa al trabajador y a los gestores.
- **Fecha válida**: entre el día siguiente y 28 días después; nunca domingo ni festivo; sin choque con otro registro o compensatorio del trabajador ese día.
- La asigna o reasigna `jefe_nomina` o `admin_empresa`. El día del descanso se avisa a los gestores.
- **Marcar un día a mano como «Compensatorio»** (al crear o corregir un registro) solo se puede si el trabajador tiene un descanso **pendiente**: el gestor elige cuál compensatorio se descuenta (solo se ofrecen los que se pueden tomar ese día, dentro de sus 28 días; el más antiguo viene preseleccionado) y queda asignado a esa fecha. Si no elige ninguno, el sistema toma el más antiguo que sirva. Si no tiene pendientes, se rechaza (para un descanso sin compensatorio, usar el tipo «Descanso»). Si luego ese día se cambia a otro tipo, el descanso vuelve a quedar pendiente y sin fecha.
- **Efecto en el tope semanal**: las horas del festivo original se acreditan a la semana en que se toma el compensatorio, así esa semana llega antes a las 42 h.
  - Aplica aunque el festivo se haya trabajado la semana pasada o en el período anterior: sus horas no cuentan en la semana en que se trabajaron y pasan a la semana del descanso (desde que está asignado).
  - Solo se acreditan las horas del festivo **habitual**. Las del **ocasional** ya contaron como horas normales en la semana en que se trabajaron, así que su compensatorio no acredita nada.
  - **Ejemplo**: domingo 15 nov, festivo habitual de 8 h. Semana del 16 al 22: lunes a miércoles 30 h y compensatorio el jueves 19. Esa semana lleva 30 + 8 = 38 h para el tope; si el viernes trabaja 6 h, 4 h son ordinarias y 2 h son extra, aunque en los registros de esa semana solo se vean 36 h. La pantalla de nómina lo muestra como «+8,0 h acreditadas por el compensatorio».

## 9. Ejemplo completo: quincena del 16 al 30 de septiembre de 2026

Un trabajador con salario mínimo recibe **$1.061.757,76** netos en esta quincena; uno por tarifa hora de $10.000 con las mismas horas recibe **$1.041.787,50**. Cifras calculadas con las funciones reales de la app (empresa con contrato laboral).

**Horas del período** (15 días): 66 h ordinarias diurnas, 10 h ordinarias nocturnas, 4 h extra diurnas y 8 h en un festivo con recargo. El asalariado tiene además un anticipo aceptado de $50.000.

| Concepto | Asalariado ($1.750.905/mes, hora $8.337,64) | Tarifa hora ($10.000) |
| --- | --- | --- |
| Pago ordinario | 1.750.905 ÷ 30 × 15 = $875.452,50 | 66 h × 10.000 = $660.000 |
| Nocturnas (10 h) | × 0,35 = $29.181,75 | × 1,35 = $135.000 |
| Extra diurnas (4 h) | × 1,25 = $41.688,21 | × 1,25 = $50.000 |
| Festivas (8 h) | × 1,90 = $126.732,17 | × 1,90 = $152.000 |
| **Total bruto** | **$1.073.054,63** | **$997.000** |
| Salud 4 % | −$42.922,19 | −$39.880 |
| Pensión 4 % | −$42.922,19 | −$39.880 |
| Anticipo aceptado | −$50.000 | — |
| Auxilio de transporte (15 días) | +$124.547,50 | +$124.547,50 |
| **Neto a pagar** | **$1.061.757,76** | **$1.041.787,50** |

Notas del ejemplo:

- El asalariado cobra sus 15 días de sueldo aunque solo registró 66 h diurnas: el salario no depende de las horas marcadas.
- Ninguno llega a 4 SMMLV, así que no hay aporte al Fondo de Solidaridad.
- Ambos reciben auxilio: el de tarifa hora tiene un mensual equivalente de 10.000 × 210 = $2.100.000, por debajo de 2 SMMLV.
- En este ejemplo nadie tuvo ausencia, incapacidad ni licencia, así que el auxilio toma los 15 días completos. Si el asalariado hubiera tenido, por ejemplo, 3 días de incapacidad, el auxilio se habría prorrateado solo a 12 días: $249.095 ÷ 30 × 12 = $99.638.

## 10. Constantes y dónde vive cada regla

La fuente de verdad es `backend/config/constants.js`; el resto de la app tiene copias que deben cambiarse juntas.

| Constante | Valor | Qué controla | Revisar |
| --- | --- | --- | --- |
| `SMMLV_VIGENCIAS` (base) + tabla `smmlv_vigencias` | 2026: 1.750.905 y 249.095 | Salario mínimo y auxilio de transporte por fecha: auxilio, fondo de solidaridad, mínimo diario | Cada enero: el super_admin agrega la vigencia en `/admin/smmlv` (no requiere despliegue) y se avisa por correo a los administradores de cada empresa |
| `SUBSIDIO_TRANSPORTE_TOPE_SMMLV` | 2 | Tope salarial para tener auxilio | Si cambia la ley |
| `HORAS_MES_NOMINA` | 210 | Divisor salario → valor hora | Si cambia la jornada |
| `JORNADA_SEMANAL_HORAS` | 42 | Cupo ordinario semanal | Si cambia la jornada |
| `HORA_INICIO_NOCTURNO_VIGENCIAS` | 19 desde 25-dic-2025; 21 antes | Inicio del horario nocturno | — |
| `HORA_FIN_NOCTURNO` | 6 | Fin del horario nocturno | — |
| `RECARGOS` | 1,25 / 1,75 / 0,35 | Extra diurna / extra nocturna / recargo nocturno | — |
| `RECARGO_FESTIVO_VIGENCIAS` | 1,75 → 1,80 → 1,90 → 2,00 | Dominical y festivo por fecha | — |
| `JORNADA_CONTINUA_UMBRAL_HORAS` / `DURACION_ALMUERZO_MIN` | 6 h / 60 min | Descuento de almuerzo | — |
| `DEDUCCION_SALUD` / `DEDUCCION_PENSION` | 4 % / 4 % | Descuentos de ley | — |
| `FONDO_SOLIDARIDAD_TRAMOS` | 1 % a 2 % desde 4 SMMLV | Aporte adicional a pensión | — |
| `COMPENSATORIO_PLAZO_DIAS` | 28 | Plazo para ubicar el compensatorio | — |
| `SALARIO_MINIMO_DIARIO_COP` | SMMLV ÷ 30 | Tarifa mínima de un turno | Automático |
| `CONTRATOS_ACUMULATIVOS_ALERTA` / `_LIMITE` | 40 / 50 | Contratos diarios por trabajador en 12 meses | — |

### Dónde está cada cálculo

| Regla | Archivo |
| --- | --- |
| Clasificación minuto a minuto, festivos, valor hora, recargos, días comerciales, descuentos de ley, auxilio | `backend/utils/laboralUtils.js` |
| Marcaje y geocerca | `backend/modules/nomina/registros/registros.marcaje.service.js` |
| Correcciones de registros | `backend/modules/nomina/registros/registros.gestion.service.js` |
| Reingresos | `backend/modules/nomina/registros/registros.reingreso.service.js` |
| Domingo/festivo ocasional o habitual (`clasificarDiaFestivo`) | `backend/modules/nomina/registros/registros.helpers.js` |
| Liquidación del período (bruto, descuentos, neto) | `backend/modules/nomina/liquidacion/liquidacion.service.js` |
| Cierre y congelamiento del valor hora | `backend/modules/nomina/periodos/periodos.model.js` (`cerrarConSnapshot`) |
| Descuentos manuales | `backend/modules/nomina/descuentos/` |
| Compensatorios | `backend/modules/nomina/compensatorios/` |
| Pago de turnos y bonos | `backend/modules/turnos/asignaciones/asignaciones.marcaje.model.js` |
| Turnos eventuales y cuentas de cobro | `backend/modules/turnos-eventual/`, `backend/modules/cuentas-cobro/` |
| Contratos diarios | `backend/modules/contratos/contratos.service.js` |

**Copias que deben mantenerse iguales:** `packages/api-client/src/laboral.ts` y `apps/web/src/shared/laboral.ts` (SMMLV, divisor, descuentos, recargo festivo) y `apps/mobile/features/nomina/trabajador/nominaTrabajadorUtils.ts` (estimado del trabajador).

## 11. Limitaciones conocidas y puntos a validar con el contador

Estas reglas hacen que el cálculo actual difiera de la práctica usual en Colombia o se simplifique.

| # | Limitación | Efecto | Impacto |
| --- | --- | --- | --- |
| 1 | ~~El salario se prorrateaba por días calendario~~ — corregido: mes comercial de 30 días | Quincena = 15 días y mes = 30, sin importar el calendario | Resuelto |
| 2 | El Fondo de Solidaridad compara el **bruto del período** con 4 SMMLV mensuales | En quincenas o semanas, alguien que gana más de 4 SMMLV al mes no aporta | Alto para salarios altos |
| 3 | ~~El auxilio de transporte se pagaba por días del período sin descontar ausencias~~ — corregido: se resta ausencia/incapacidad/licencia/vacación antes de prorratear | Ya no se paga auxilio en días sin desplazamiento al trabajo | Resuelto |
| 4 | Las horas en domingo o festivo con recargo van todas al balde festivo | La festiva nocturna no suma el 35 % nocturno y la extra festiva no se paga como extra | Medio |
| 5 | La hora festiva del asalariado se paga × 1,90 completa encima del sueldo | Validar si corresponde 1,90 o solo el recargo | Medio |
| 6 | Los descuentos manuales aceptados no tienen tope | El neto podría quedar muy bajo o negativo | Medio |
| 7 | El tope de 12 h extra por semana solo avisa al trabajador | Se pagan todas las extras aunque superen el tope legal | Bajo |
| 8 | El recargo festivo usa una sola tasa por período (la de su fecha de fin) | Un período que cruce un 1 de julio usa la tasa nueva para todo | Bajo |
| 9 | `SMMLV_COP` es un solo valor, no una tabla por año | Reliquidar un período de un año anterior usa el mínimo actual | Bajo |
| 10 | Para `tipo_marcacion = libre`, el GPS lo exige solo la app móvil | Una llamada directa a la API puede marcar sin ubicación | Bajo |
| 11 | Los turnos no pagan recargos nocturnos, festivos ni extra, y las horas se recortan a la hora de fin estimada | Válido para prestación de servicios; revisar si un turno se contrata como laboral | Según contrato |
| 12 | `salario_base` se paga 100 % íntegro en días de `incapacidad`, sin distinguir tramos (CST art. 227: días 1-2 al 66,67 % los paga el empleador; 3-90 al 66,67 % y 91-180 al 50 % los paga la EPS) ni registrar el recobro a la EPS | El trabajador recibe de más si la ley solo exige el 66,67 %; el recobro a la EPS no queda registrado en la app, se maneja aparte en contabilidad | Medio |

### Preguntas para el contador

- [x] ¿Pagamos por mes comercial de 30 días (cada quincena = 15 días)? Sí — implementado.
- [ ] ¿El Fondo de Solidaridad debe calcularse sobre el ingreso mensual del trabajador? Esto corrige el punto 2.
- [x] ¿El auxilio de transporte se descuenta por días no trabajados? Sí — implementado para ausencia/incapacidad/licencia/vacación (descanso queda fuera de esta decisión, a confirmar si también debe excluirse).
- [ ] ¿La hora dominical del asalariado se paga × 1,90 o solo el recargo del 90 %?
- [ ] ¿La festiva nocturna debe sumar el 35 % nocturno (× 2,25 hoy)?
- [ ] ¿Qué tope aplicamos a los descuentos manuales?
- [x] Tope de descuentos por turno (art. 113 CST, quinta parte de la tarifa del día): implementado como tope del total por turno (lectura conservadora). Pendiente de confirmar: la ley habla de cada multa, no del total; si el contador acepta la lectura por multa, se cambia una línea.
- [ ] ¿La incapacidad debe pagarse al 66,67 % (días 1-2 empleador, 3-90 EPS) en vez del 100 % del salario? Y si es así, ¿la app debe registrar el recobro a la EPS o eso sigue siendo un trámite externo de contabilidad? Esto corrige el punto 12.
- [ ] ¿Un descuento por daños a equipo puede hacerse sin orden judicial? El art. 149 lo lista entre los conceptos restringidos.
- [x] Regla "2 meses" para domingo habitual: confirmada por el contador como domingos seguidos trabajados durante 2 meses. Un domingo libre reinicia la cuenta.
- [ ] Domingo y festivo entre semana contando juntos para el umbral de 3.º del mes (regla "ley"): decisión de producto, no una lectura literal del Art. 180/181 CST (que solo nombra domingos) — pendiente de confirmar con el contador/abogado laboral si esta extensión a festivos es correcta.

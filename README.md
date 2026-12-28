# Puntos en pareja

Una cuponera digital para dos personas: reconocer gestos de la otra persona con puntos y canjearlos por recompensas acordadas entre ambos.

> Proyecto en etapa de definición y prototipo. No contiene datos reales ni credenciales, y no está desplegado.

## MVP propuesto

- Inicio: saldo personal, acceso para otorgar puntos a la otra persona y últimos movimientos.
- Actividades: catálogo compartido con valor de puntos editable.
- Cupones: catálogo compartido, costo configurable y canje con saldo suficiente.
- Historial: puntos otorgados, canjes pendientes y completados.

## Reglas

- Una pareja tiene como máximo dos miembros. Cada miembro solo puede otorgar puntos al otro.
- Los canjes descuentan el saldo una única vez; quien cumple la recompensa puede marcarla realizada.
- El historial conserva el valor aplicado en su momento, incluso si cambia el catálogo.
- En una versión real, autenticación privada, autorización del servidor y operaciones transaccionales. El repositorio público solo contiene código y ejemplos ficticios; los datos y secretos se mantienen fuera de él.

## Decisiones pendientes

- Estilo visual: comparar mockups antes de implementar la interfaz definitiva.
- Plataforma: React como PWA mobile-first; hosting y backend por decidir.
- Prototipo: datos de ejemplo locales, sin sincronización ni autenticación.

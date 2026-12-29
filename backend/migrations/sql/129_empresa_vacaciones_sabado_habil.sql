-- ¿El sábado cuenta como día hábil al contar los 15 días de vacaciones (art. 186 CST)?
-- Depende de la jornada pactada (Concepto MinTrabajo 6510 de 2026): de lunes a sábado → 1
-- (default, la regla general); de lunes a viernes → 0. Solo cambia el conteo que muestra la app,
-- no lo que se paga (las vacaciones se pagan por días calendario, como el salario).
ALTER TABLE empresas
  ADD COLUMN vacaciones_sabado_habil TINYINT(1) NOT NULL DEFAULT 1;

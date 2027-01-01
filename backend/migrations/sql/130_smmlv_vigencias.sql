-- ============================================================
-- 130 — SMMLV y auxilio de transporte por vigencia, editables por super_admin
--
-- Hasta ahora vivían solo en backend/config/constants.js (SMMLV_VIGENCIAS):
-- cada enero exigía tocar código y desplegar. Tabla de plataforma (sin
-- empresa_id). Las filas se AGREGAN, no se editan ni se borran: un período
-- viejo debe seguir liquidándose con los valores de su época. Las filas de
-- esta tabla se suman a las de constants.js (la base) y, si una `desde` coincide,
-- gana la de la tabla. `avisado_at` marca cuándo se mandó el correo a los
-- administradores de cada empresa (NULL = pendiente de avisar).
-- ============================================================

CREATE TABLE IF NOT EXISTS smmlv_vigencias (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  desde       DATE         NOT NULL,
  smmlv       INT UNSIGNED NOT NULL,
  auxilio     INT UNSIGNED NOT NULL,
  creado_por  INT          NULL,
  avisado_at  TIMESTAMP    NULL,
  created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_smmlv_desde (desde)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

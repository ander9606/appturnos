-- Disponibilidad semanal por PERSONA (usuario), no por ficha de empresa.
-- Motivo: un trabajador que se registró solo y aún no tiene empresa tiene su ficha con
-- empresa_id NULL, y disponibilidad_trabajador.empresa_id es NOT NULL → el PUT fallaba
-- con 500 (ER_BAD_NULL_ERROR). Además, la disponibilidad es de la persona: la misma
-- semana sirve para todas las empresas con las que trabaja.
-- dia_semana: 0=dom, 1=lun, 2=mar, 3=mié, 4=jue, 5=vie, 6=sáb.

CREATE TABLE IF NOT EXISTS disponibilidad_usuario (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  usuario_id      INT NOT NULL,
  dia_semana      TINYINT NOT NULL COMMENT '0=dom ... 6=sab',
  hora_inicio     TIME NOT NULL,
  hora_fin        TIME NOT NULL,
  activo          TINYINT(1) NOT NULL DEFAULT 1,
  created_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_disp_usuario (usuario_id, dia_semana),
  CONSTRAINT fk_disp_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Copia lo que ya había. Si una persona tenía slots en varias empresas para el mismo día,
-- ORDER BY d.id DESC + INSERT IGNORE se queda con el más reciente.
-- disponibilidad_trabajador queda sin uso; se borra en una migración posterior.
INSERT IGNORE INTO disponibilidad_usuario (usuario_id, dia_semana, hora_inicio, hora_fin, activo)
SELECT t.usuario_id, d.dia_semana, d.hora_inicio, d.hora_fin, d.activo
FROM disponibilidad_trabajador d
JOIN trabajadores t ON t.id = d.trabajador_id
WHERE t.usuario_id IS NOT NULL
ORDER BY d.id DESC;

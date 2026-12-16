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

-- Copia lo que ya había: el horario COMPLETO del último guardado de cada persona.
-- guardarDisponibilidad borraba y reinsertaba todo, así que el id más alto de la persona
-- marca su último guardado; nos quedamos con todos los días de ESA ficha (no se mezclan
-- días de una empresa con días de otra, que daría un horario que nunca existió).
-- Re-ejecutable: solo copia a personas que aún no tienen nada en la tabla nueva, así que
-- correrla otra vez no revive días que la persona ya quitó. Sin INSERT IGNORE: si una fila
-- falla, la migración falla con un error claro en vez de perderla en silencio.
-- disponibilidad_trabajador queda sin uso; se borra en una migración posterior.
INSERT INTO disponibilidad_usuario (usuario_id, dia_semana, hora_inicio, hora_fin, activo)
SELECT ult.usuario_id, d.dia_semana, d.hora_inicio, d.hora_fin, d.activo
FROM (
  SELECT t.usuario_id, MAX(d.id) AS ultimo_id
  FROM disponibilidad_trabajador d
  JOIN trabajadores t ON t.id = d.trabajador_id
  JOIN usuarios u ON u.id = t.usuario_id
  GROUP BY t.usuario_id
) ult
JOIN disponibilidad_trabajador ref ON ref.id = ult.ultimo_id
JOIN disponibilidad_trabajador d ON d.empresa_id = ref.empresa_id AND d.trabajador_id = ref.trabajador_id
WHERE NOT EXISTS (SELECT 1 FROM disponibilidad_usuario x WHERE x.usuario_id = ult.usuario_id);

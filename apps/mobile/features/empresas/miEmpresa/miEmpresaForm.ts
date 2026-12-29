import { z } from 'zod';

export const schema = z.object({
  nombre:               z.string().trim().min(1, 'Razón social requerida'),
  nit:                  z.string().trim().optional(),
  representante_nombre: z.string().trim().optional(),
  representante_cedula: z.string().trim().optional(),
  // Obligatoria: sin ciudad la empresa no sale cuando un trabajador filtra el directorio por ciudad.
  ciudad:               z.string().trim().min(2, 'La ciudad es requerida: así te encuentran los trabajadores'),
  actividad:            z.string().trim().optional(),
  descripcion:          z.string().trim().optional(),
  // Ya no se tipea a mano — se sube por cámara/galería (data URI) o queda como URL externa preexistente.
  logo_url:             z.string().optional().or(z.literal('')),
  acepta_postulaciones: z.boolean(),
  tipo_liquidacion:     z.enum(['mensual', 'quincenal', 'semanal']),
  tipo_contrato:        z.enum(['laboral', 'prestacion_servicios']),
  sumar_nocturnas_festivo: z.boolean(),
  regla_domingo_habitual:  z.enum(['ley', 'dos_meses']),
  vacaciones_sabado_habil: z.boolean(),
  usa_grupos_turno:     z.boolean(),
  // Cómo llama la empresa a un grupo ("Evento", "Obra"…). Vacío = "Grupo".
  etiqueta_grupo:       z.string().trim().max(40, 'Máximo 40 caracteres').optional(),
});

export type FormData = z.infer<typeof schema>;

import { z } from 'zod';
import { crearClienteSchema } from '../cliente/cliente.schema.js';

export const loginSchema = z.strictObject({
  email: crearClienteSchema.shape.email,
  contrasenia: z
    .string()
    .min(1, 'La contraseña es requerida')
    .refine(
      (valor) => new TextEncoder().encode(valor).length <= 72,
      {
        message:
          'La contraseña admite hasta 72 bytes UTF-8; algunos caracteres ocupan más de un byte',
      }
    ),
});

export const registerSchema = crearClienteSchema.pick({
  nombre: true,
  apellido: true,
  email: true,
  contrasenia: true,
  domicilio: true,
});

export const perfilSchema = crearClienteSchema.pick({ domicilio: true });

export type LoginInput = z.infer<typeof loginSchema>;
export type RegisterInput = z.infer<typeof registerSchema>;

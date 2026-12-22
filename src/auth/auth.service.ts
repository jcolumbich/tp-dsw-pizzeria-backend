import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { ClienteRepository } from '../cliente/cliente.repository.js';
import { crearCliente } from '../cliente/cliente.service.js';
import { HttpError } from '../shared/http-error.js';
import type { LoginInput, RegisterInput } from './auth.schema.js';

const clienteRepository = new ClienteRepository();

interface ResultadoLogin {
  token: string;
  usuario: {
    id: number;
    nombre: string;
    apellido: string;
    email: string;
    nivel_permisos: number;
  };
}

function generarToken(cliente: {
  id: number;
  nombre: string;
  apellido: string;
  email: string;
  nivel_permisos: number;
}): ResultadoLogin {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new HttpError(500, 'JWT_SECRET no está configurado en el servidor');

  const token = jwt.sign(
    { id: cliente.id, email: cliente.email, nivel_permisos: cliente.nivel_permisos },
    secret,
    { expiresIn: '2h' }
  );

  return {
    token,
    usuario: {
      id: cliente.id,
      nombre: cliente.nombre,
      apellido: cliente.apellido,
      email: cliente.email,
      nivel_permisos: cliente.nivel_permisos,
    },
  };
}

export async function login(datos: LoginInput): Promise<ResultadoLogin> {
  const cliente = await clienteRepository.findByEmail(datos.email);
  if (!cliente) throw new HttpError(401, 'Credenciales inválidas');

  const coincide = await bcrypt.compare(datos.contrasenia, cliente.contrasenia);
  if (!coincide) throw new HttpError(401, 'Credenciales inválidas');

  if (!cliente.estado) throw new HttpError(403, 'Este usuario está suspendido');

  return generarToken(cliente);
}

export async function register(datos: RegisterInput): Promise<ResultadoLogin> {
  // Quien se registra siempre es un cliente activo: no puede elegir sus permisos.
  const cliente = await crearCliente({ ...datos, nivel_permisos: 0, estado: true });
  return generarToken(cliente);
}

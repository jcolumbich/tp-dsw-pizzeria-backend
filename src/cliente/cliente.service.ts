import { filtroPersonaSchema, validarQuery } from '../shared/listado.js';
import bcrypt from 'bcryptjs';
import { Cliente } from './cliente.entity.js';
import { ClienteRepository } from './cliente.repository.js';
import { RepartidorRepository } from '../repartidor/repartidor.repository.js';
import { HttpError } from '../shared/http-error.js';
import type { ActualizarClienteInput, CrearClienteInput } from './cliente.schema.js';

const repository = new ClienteRepository();
const repartidorRepository = new RepartidorRepository();

export async function listarClientes(entrada: unknown) {
  const filtros = validarQuery(filtroPersonaSchema, entrada);
  return repository.findPagina(filtros);
}

export async function buscarCliente(id: number): Promise<Cliente> {
  const cliente = await repository.findOne(id);
  if (!cliente) throw new HttpError(404, 'Cliente no encontrado');
  return cliente;
}

export async function crearCliente(datos: CrearClienteInput): Promise<Cliente> {
  const clienteExistente = await repository.findByEmail(datos.email);
  const repartidorExistente = await repartidorRepository.findByEmail(datos.email);
  if (clienteExistente || repartidorExistente) {
    throw new HttpError(409, 'Ya existe un usuario registrado con ese email');
  }

  const cliente = new Cliente();
  cliente.nombre = datos.nombre;
  cliente.apellido = datos.apellido;
  cliente.email = datos.email;
  cliente.contrasenia = await bcrypt.hash(datos.contrasenia, 10);
  cliente.nivel_permisos = datos.nivel_permisos;
  cliente.estado = datos.estado;
  cliente.domicilio = datos.domicilio;

  return repository.add(cliente);
}

export async function actualizarCliente(
  id: number,
  datos: ActualizarClienteInput,
  administradorId: number
): Promise<Cliente> {
  if (id === administradorId && datos.estado === false) {
    throw new HttpError(409, 'No podés suspender tu propia cuenta');
  }

  const actual = await repository.findOne(id);
  if (!actual) throw new HttpError(404, 'Cliente no encontrado');

  const cambios: Partial<Cliente> = {};

  if (datos.nombre !== undefined) cambios.nombre = datos.nombre;
  if (datos.apellido !== undefined) cambios.apellido = datos.apellido;
  if (datos.domicilio !== undefined) cambios.domicilio = datos.domicilio;
  if (datos.estado !== undefined) cambios.estado = datos.estado;

  if (datos.email !== undefined) {
    const clienteExistente = await repository.findByEmail(datos.email);
    const repartidorExistente = await repartidorRepository.findByEmail(datos.email);
    if ((clienteExistente && clienteExistente.id !== id) || repartidorExistente) {
      throw new HttpError(409, 'Ya existe un usuario registrado con ese email');
    }
    cambios.email = datos.email;
  }

  if (datos.contrasenia !== undefined) {
    cambios.contrasenia = await bcrypt.hash(datos.contrasenia, 10);
  }

  const cliente = await repository.update(id, cambios);
  if (!cliente) throw new HttpError(404, 'Cliente no encontrado');
  return cliente;
}

export async function actualizarDomicilio(id: number, domicilio: string): Promise<Cliente> {
  return repository.transaccion(async (tx) => {
    const cliente = await tx.bloquearCliente(id);
    if (!cliente) throw new HttpError(404, 'Cliente no encontrado');
    if (domicilio === cliente.domicilio) return cliente;

    // La entrega usa el domicilio del cliente: no puede cambiar con un envío en curso.
    if (await tx.contarEntregasEnCurso(id) > 0) {
      throw new HttpError(409, 'Tenés un pedido con envío en curso. Podés cambiar el domicilio cuando termine');
    }

    cliente.domicilio = domicilio;
    await tx.guardar();
    return cliente;
  });
}

export async function eliminarCliente(id: number, administradorId: number): Promise<void> {
  if (id === administradorId) {
    throw new HttpError(409, 'No podés eliminar tu propia cuenta');
  }

  await repository.transaccion(async (tx) => {
    const cliente = await tx.bloquearCliente(id);
    if (!cliente) throw new HttpError(404, 'Cliente no encontrado');
    if (await tx.contarPedidos(id) > 0) {
      throw new HttpError(
        409,
        'El cliente tiene pedidos registrados. Podés marcarlo como inactivo para conservar el historial.'
      );
    }
    tx.eliminar(cliente);
    await tx.guardar();
  });
}

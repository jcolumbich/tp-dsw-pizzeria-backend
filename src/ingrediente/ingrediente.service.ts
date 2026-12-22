import { Ingrediente } from './ingrediente.entity.js';
import { IngredienteRepository } from './ingrediente.repository.js';
import { HttpError } from '../shared/http-error.js';
import type { ActualizarIngredienteInput, CrearIngredienteInput } from './ingrediente.schema.js';

const repository = new IngredienteRepository();

async function comprobarNombreDisponible(nombre: string, idActual?: number): Promise<void> {
  const existente = await repository.findByNombre(nombre);
  if (existente && existente.id !== idActual) {
    throw new HttpError(409, `Ya existe un ingrediente llamado "${existente.nombre}"`);
  }
}

export async function listarIngredientes(): Promise<Ingrediente[]> {
  return repository.findAll();
}

export async function buscarIngrediente(id: number): Promise<Ingrediente> {
  const ingrediente = await repository.findOne(id);
  if (!ingrediente) throw new HttpError(404, 'Ingrediente no encontrado');
  return ingrediente;
}

export async function crearIngrediente(datos: CrearIngredienteInput): Promise<Ingrediente> {
  await comprobarNombreDisponible(datos.nombre);

  const ingrediente = new Ingrediente();

  ingrediente.nombre = datos.nombre;
  ingrediente.stock = datos.stock;

  return repository.add(ingrediente);
}

export async function actualizarIngrediente(
  id: number,
  datos: ActualizarIngredienteInput
): Promise<Ingrediente> {
  const actual = await buscarIngrediente(id);
  if (datos.nombre !== undefined && datos.nombre !== actual.nombre) {
    await comprobarNombreDisponible(datos.nombre, id);
  }

  return repository.transaccion(async tx => {
    const ingrediente = await tx.bloquearIngrediente(id);
    if (!ingrediente) throw new HttpError(404, 'Ingrediente no encontrado');
    if (datos.stock !== undefined) {
      if (datos.stockAnterior !== ingrediente.stock) {
        throw new HttpError(409, 'Cambió el stock mientras editabas. Recargá y revisá el valor antes de guardar.');
      }
      ingrediente.stock = datos.stock;
    }
    if (datos.nombre !== undefined) ingrediente.nombre = datos.nombre;
    return ingrediente;
  });
}

export async function eliminarIngrediente(id: number): Promise<void> {
  await repository.transaccion(async (tx) => {
    const ingrediente = await tx.bloquearIngrediente(id);
    if (!ingrediente) throw new HttpError(404, 'Ingrediente no encontrado');

    if (await tx.contarRecetasVigentes(id) > 0) {
      throw new HttpError(409, 'No se puede eliminar el ingrediente porque forma parte de una receta.');
    }

    const pedidosActivos = await tx.buscarPedidosActivos();
    const consumido = pedidosActivos.some((pedido) =>
      pedido.consumoIngredientes?.some((consumo) => consumo.ingredienteId === id)
    );
    if (consumido) {
      throw new HttpError(
        409,
        'El ingrediente fue consumido por un pedido activo. Debe conservarse para poder reponer el stock si se cancela.'
      );
    }

    await tx.eliminarConRecetas(ingrediente);
  });
}

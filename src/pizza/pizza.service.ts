import { filtroPizzaSchema, validarQuery } from '../shared/listado.js';
import { randomUUID } from 'node:crypto';
import { Pizza } from './pizza.entity.js';
import { PizzaRepository } from './pizza.repository.js';
import { IngredientePizzaRepository } from '../ingrediente-pizza/ingrediente-pizza.repository.js';
import { estaAgotada } from './pizza.logic.js';
import { HttpError } from '../shared/http-error.js';
import type {
  CrearPizzaInput,
  ActualizarPizzaInput,
} from './pizza.schema.js';

const repository = new PizzaRepository();
const recetaRepository = new IngredientePizzaRepository();

async function marcarAgotadas(pizzas: Pizza[]): Promise<void> {
  if (pizzas.length === 0) return;
  const recetas = await recetaRepository.findByPizzas(pizzas.map((pizza) => pizza.id));
  for (const pizza of pizzas) {
    pizza.agotada = estaAgotada(recetas.filter((receta) => receta.pizza.id === pizza.id));
  }
}

async function comprobarNombreDisponible(nombre: string, idActual?: number): Promise<void> {
  const existente = await repository.findByNombre(nombre);
  if (existente && existente.id !== idActual) {
    throw new HttpError(409, `Ya existe una pizza llamada "${existente.nombre}"`);
  }
}

export async function listarPizzas(entrada: unknown) {
  const filtros = validarQuery(filtroPizzaSchema, entrada);
  const resultado = await repository.findPagina(filtros);
  await marcarAgotadas(resultado.data);
  return resultado;
}

export async function buscarPizza(id: number): Promise<Pizza> {
  const pizza = await repository.findOne(id);

  if (!pizza) {
    throw new HttpError(404, 'Pizza no encontrada');
  }

  await marcarAgotadas([pizza]);
  return pizza;
}

export async function crearPizza(
  datos: CrearPizzaInput,
  imagen?: Buffer
): Promise<Pizza> {
  await comprobarNombreDisponible(datos.nombre);

  const pizza = new Pizza();

  pizza.nombre = datos.nombre;
  pizza.descripcion = datos.descripcion;
  pizza.precio = datos.precio;
  pizza.vegetariana = datos.vegetariana;
  pizza.disponible = datos.disponible;

  if (imagen) {
    pizza.imagen = `/uploads/pizzas/${randomUUID()}.webp`;
    pizza.imagenContenido = imagen;
  }

  return repository.add(pizza);
}

export async function actualizarPizza(
  id: number,
  datos: ActualizarPizzaInput,
  imagen?: Buffer
): Promise<Pizza> {
  if (datos.nombre !== undefined) {
    const actual = await repository.findOne(id);
    if (actual && datos.nombre !== actual.nombre) {
      await comprobarNombreDisponible(datos.nombre, id);
    }
  }

  const cambios: Partial<Pizza> = { ...datos };

  if (imagen !== undefined) {
    cambios.imagen = `/uploads/pizzas/${randomUUID()}.webp`;
    cambios.imagenContenido = imagen;
  }

  const pizza = await repository.update(id, cambios);

  if (!pizza) {
    throw new HttpError(404, 'Pizza no encontrada');
  }

  return pizza;
}

export async function eliminarPizza(id: number): Promise<void> {
  const eliminada = await repository.delete(id);

  if (!eliminada) {
    throw new HttpError(404, 'Pizza no encontrada');
  }
}
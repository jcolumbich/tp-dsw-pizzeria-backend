import { EntityManager, LockMode } from '@mikro-orm/core';
import { orm } from '../shared/db/orm.js';
import { Ingrediente } from './ingrediente.entity.js';
import { IngredientePizza } from '../ingrediente-pizza/ingrediente-pizza.entity.js';
import { Pedido } from '../pedido/pedido.entity.js';

/** Lecturas y escrituras para eliminar un ingrediente. Las reglas las aplica el service. */
export class TransaccionIngrediente {
  constructor(private readonly em: EntityManager) {}

  bloquearIngrediente(id: number): Promise<Ingrediente | null> {
    return this.em.findOne(Ingrediente, { id }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true });
  }

  /** Recetas de pizzas vigentes: las de pizzas dadas de baja no cuentan. */
  contarRecetasVigentes(id: number): Promise<number> {
    return this.em.count(IngredientePizza, { ingrediente: id, pizza: { eliminada: false } });
  }

  buscarPedidosActivos() {
    return this.em.find(Pedido, { estado: { $nin: ['Cancelado', 'Entregado'] } }, {
      fields: ['id', 'consumoIngredientes'],
    });
  }

  async eliminarConRecetas(ingrediente: Ingrediente): Promise<void> {
    const recetas = await this.em.find(IngredientePizza, { ingrediente: ingrediente.id });
    recetas.forEach((receta) => this.em.remove(receta));
    this.em.remove(ingrediente);
    await this.em.flush();
  }
}

export class IngredienteRepository {
  transaccion<T>(accion: (tx: TransaccionIngrediente) => Promise<T>): Promise<T> {
    return orm.em.transactional((em) => accion(new TransaccionIngrediente(em)));
  }

  async findByNombre(nombre: string): Promise<Ingrediente | null> {
    return orm.em.findOne(Ingrediente, { nombre });
  }

  async findAll(): Promise<Ingrediente[]> {
    return orm.em.find(Ingrediente, {});
  }

  async findOne(id: number): Promise<Ingrediente | null> {
    return orm.em.findOne(Ingrediente, { id });
  }

  async add(item: Ingrediente): Promise<Ingrediente> {
    const ingrediente = orm.em.create(Ingrediente, item);
    await orm.em.persistAndFlush(ingrediente);
    return ingrediente;
  }

  async update(
    id: number,
    item: Partial<Ingrediente>
  ): Promise<Ingrediente | null> {
    const ingrediente = await orm.em.findOne(Ingrediente, { id });

    if (!ingrediente) return null;

    orm.em.assign(ingrediente, item);
    await orm.em.flush();

    return ingrediente;
  }
}

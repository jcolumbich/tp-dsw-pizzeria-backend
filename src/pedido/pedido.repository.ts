import type { FilterQuery, RequiredEntityData } from '@mikro-orm/core';
import type { FiltroPedido } from './pedido.schema.js';
import { respuestaPagina } from '../shared/listado.js';
import { LockMode, EntityManager, wrap } from '@mikro-orm/core';
import { Pago } from '../pago/pago.entity.js';
import { orm } from '../shared/db/orm.js';
import { Pedido } from './pedido.entity.js';
import { Pizza } from '../pizza/pizza.entity.js';
import { Cliente } from '../cliente/cliente.entity.js';
import { Envio } from '../envio/envio.entity.js';
import { Repartidor } from '../repartidor/repartidor.entity.js';
import { DetallePedido } from '../detalle-pedido/detalle-pedido.entity.js';
import { Ingrediente } from '../ingrediente/ingrediente.entity.js';
import { IngredientePizza } from '../ingrediente-pizza/ingrediente-pizza.entity.js';

const RELACIONES = ['detalles', 'detalles.pizza', 'cliente', 'repartidor', 'envio'] as const;
const BLOQUEO = { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true } as const;

/**
 * Lecturas y escrituras disponibles dentro de una transacción de pedidos.
 * Los métodos "bloquear..." dejan la fila tomada hasta que la transacción termina.
 * Acá no hay reglas de negocio: qué se puede hacer y qué no lo decide el service.
 */
export class TransaccionPedido {
  constructor(private readonly em: EntityManager) {}

  bloquearPedido(id: number): Promise<Pedido | null> {
    return this.em.findOne(Pedido, { id }, BLOQUEO);
  }

  bloquearCliente(id: number): Promise<Cliente | null> {
    return this.em.findOne(Cliente, { id }, BLOQUEO);
  }

  bloquearRepartidor(id: number): Promise<Repartidor | null> {
    return this.em.findOne(Repartidor, { id }, BLOQUEO);
  }

  bloquearIngredientes(ids: number[]): Promise<Ingrediente[]> {
    // Siempre en el mismo orden, para que dos pedidos simultáneos no se bloqueen entre sí.
    const ordenados = [...ids].sort((a, b) => a - b);
    return this.em.find(Ingrediente, { id: { $in: ordenados } }, { ...BLOQUEO, orderBy: { id: 'ASC' } });
  }

  buscarPorCheckout(checkoutId: string): Promise<Pedido | null> {
    return this.em.findOne(Pedido, { checkout_id: checkoutId }, { populate: RELACIONES, refresh: true });
  }

  buscarPizzas(ids: number[]): Promise<Pizza[]> {
    return this.em.find(Pizza, { id: { $in: ids }, eliminada: false }, { ...BLOQUEO, orderBy: { id: 'ASC' } });
  }

  buscarRecetas(pizzaIds: number[]): Promise<IngredientePizza[]> {
    return this.em.find(IngredientePizza, { pizza: { $in: pizzaIds } }, { populate: ['pizza', 'ingrediente'] });
  }

  buscarPago(pedidoId: number): Promise<Pago | null> {
    return this.em.findOne(Pago, { pedido: pedidoId }, { refresh: true });
  }

  buscarEnvio(pedidoId: number): Promise<Envio | null> {
    return this.em.findOne(Envio, { pedido: pedidoId }, { refresh: true });
  }

  crearPedido(datos: RequiredEntityData<Pedido>): Pedido {
    const pedido = this.em.create(Pedido, datos);
    this.em.persist(pedido);
    return pedido;
  }

  crearDetalle(datos: Omit<RequiredEntityData<DetallePedido>, 'subtotal'>): DetallePedido {
    const detalle = this.em.create(DetallePedido, datos as RequiredEntityData<DetallePedido>);
    this.em.persist(detalle);
    return detalle;
  }

  crearEnvio(datos: RequiredEntityData<Envio>): Envio {
    const envio = this.em.create(Envio, datos);
    this.em.persist(envio);
    return envio;
  }

  async cargarRelaciones(pedido: Pedido): Promise<void> {
    await this.em.populate(pedido, [...RELACIONES]);
  }

  buscarCompleto(id: number): Promise<Pedido | null> {
    return this.em.findOne(Pedido, { id }, { populate: RELACIONES });
  }

  async guardar(): Promise<void> {
    await this.em.flush();
  }
}

export class PedidoRepository {
  serializar(pedido: Pedido) { return wrap(pedido).toObject(); }

  /** Abre una transacción: si la acción lanza un error, no se guarda ningún cambio. */
  transaccion<T>(accion: (tx: TransaccionPedido) => Promise<T>): Promise<T> {
    return orm.em.transactional((em) => accion(new TransaccionPedido(em)));
  }

  async findPagina(filtros: FiltroPedido, clienteId?: number) {
    const where: FilterQuery<Pedido> = {};
    if (filtros.estado !== undefined) where.estado = filtros.estado;
    if (filtros.activos !== undefined) {
      where.estado = filtros.activos ? { $ne: 'Cancelado' } : 'Cancelado';
    }
    if (filtros.repartidorId !== undefined) where.repartidor = filtros.repartidorId;
    if (clienteId !== undefined) where.cliente = clienteId;
    const [data, total] = await orm.em.findAndCount(Pedido, where, {
      populate: RELACIONES,
      orderBy: { dia: 'DESC', id: 'DESC' },
      limit: filtros.limite,
      offset: (filtros.pagina - 1) * filtros.limite,
    });
    return respuestaPagina(data, total, filtros.pagina, filtros.limite);
  }

  async findOne(id: number): Promise<Pedido | null> {
    return orm.em.findOne(Pedido, { id }, { populate: RELACIONES });
  }
}

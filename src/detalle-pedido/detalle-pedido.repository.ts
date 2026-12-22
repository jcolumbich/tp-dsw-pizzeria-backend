import { orm } from '../shared/db/orm.js';
import { DetallePedido } from './detalle-pedido.entity.js';

export class DetallePedidoRepository {
  async findAll(): Promise<DetallePedido[]> {
    return orm.em.find(DetallePedido, {}, { populate: ['pizza', 'pedido'] });
  }

  async findOne(pedidoId: number, pizzaId: number): Promise<DetallePedido | null> {
    return orm.em.findOne(
      DetallePedido,
      { pedido: pedidoId, pizza: pizzaId },
      { populate: ['pizza', 'pedido'] }
    );
  }

  async findByPedido(pedidoId: number): Promise<DetallePedido[]> {
    return orm.em.find(DetallePedido, { pedido: pedidoId }, { populate: ['pizza'] });
  }
}

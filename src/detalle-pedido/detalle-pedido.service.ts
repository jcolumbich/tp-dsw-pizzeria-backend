import { DetallePedido } from './detalle-pedido.entity.js';
import { DetallePedidoRepository } from './detalle-pedido.repository.js';
import { PedidoRepository } from '../pedido/pedido.repository.js';
import { HttpError } from '../shared/http-error.js';

const repository = new DetallePedidoRepository();
const pedidoRepository = new PedidoRepository();

export async function listarDetalles(): Promise<DetallePedido[]> {
  return repository.findAll();
}

export async function buscarDetalle(
  pedidoId: number,
  pizzaId: number
): Promise<DetallePedido> {
  const detalle = await repository.findOne(pedidoId, pizzaId);

  if (!detalle) {
    throw new HttpError(404, 'Detalle de pedido no encontrado');
  }

  return detalle;
}

export async function listarPorPedido(
  pedidoId: number
): Promise<DetallePedido[]> {
  const pedido = await pedidoRepository.findOne(pedidoId);

  if (!pedido) {
    throw new HttpError(
      404,
      `No existe un pedido con id ${pedidoId}`
    );
  }

  return repository.findByPedido(pedidoId);
}

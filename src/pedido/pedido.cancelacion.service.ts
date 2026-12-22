import type { UsuarioToken } from '../auth/auth.middleware.js';
import type { Ingrediente } from '../ingrediente/ingrediente.entity.js';
import { estadoPago } from '../pago/pago.logic.js';
import { HttpError } from '../shared/http-error.js';
import { redondearStock } from '../shared/numero.schema.js';
import type { Pedido } from './pedido.entity.js';
import { PedidoRepository } from './pedido.repository.js';
import type { TransaccionPedido } from './pedido.repository.js';

const repository = new PedidoRepository();

// Margen para que llegue la confirmación de un pago hecho sobre el vencimiento.
const MARGEN_VENCIMIENTO_MS = 120_000;

function calcularReposicion(pedido: Pedido): Map<number, number> {
  const consumos = pedido.consumoIngredientes;
  if (!Array.isArray(consumos) || consumos.length === 0) {
    throw new HttpError(409, 'Este pedido anterior no tiene el consumo de ingredientes registrado. No se puede reponer su stock automáticamente: requiere una revisión manual.');
  }
  const cantidades = new Map<number, number>();
  for (const consumo of consumos) {
    if (!consumo || !Number.isSafeInteger(consumo.ingredienteId) || consumo.ingredienteId <= 0 ||
      !Number.isFinite(consumo.cantidad) || consumo.cantidad <= 0 || cantidades.has(consumo.ingredienteId)) {
      throw new HttpError(409, 'El consumo de ingredientes registrado no es válido. Revisá el pedido antes de cancelarlo.');
    }
    cantidades.set(consumo.ingredienteId, consumo.cantidad);
  }
  return cantidades;
}

/** Cancela un pedido ya bloqueado y repone su stock una sola vez. */
async function cancelarYReponer(tx: TransaccionPedido, pedido: Pedido): Promise<Pedido> {
  await tx.cargarRelaciones(pedido);
  if (pedido.estado === 'Cancelado') return pedido;
  if (pedido.estado === 'Entregado') {
    throw new HttpError(409, 'No se puede cancelar un pedido que ya fue entregado');
  }

  const cantidades = calcularReposicion(pedido);
  const ingredientes = await tx.bloquearIngredientes([...cantidades.keys()]);
  const ingredientesPorId = new Map<number, Ingrediente>(
    ingredientes.map((ingrediente) => [ingrediente.id, ingrediente])
  );
  for (const ingredienteId of cantidades.keys()) {
    if (!ingredientesPorId.has(ingredienteId)) {
      throw new HttpError(409, `No se puede reponer el ingrediente con id ${ingredienteId} porque ya no existe`);
    }
  }
  for (const [ingredienteId, cantidad] of cantidades) {
    const ingrediente = ingredientesPorId.get(ingredienteId)!;
    ingrediente.stock = redondearStock(ingrediente.stock + cantidad);
  }

  pedido.estado = 'Cancelado';
  // Conservamos el reparto histórico. El estado Cancelado impide entregar o acreditar propinas.
  await tx.guardar();
  return pedido;
}

/** Cancelación hecha por administración. */
export async function cancelarPedido(id: number): Promise<Pedido> {
  return repository.transaccion(async (tx) => {
    const pedido = await tx.bloquearPedido(id);
    if (!pedido) throw new HttpError(404, 'Pedido no encontrado');
    return cancelarYReponer(tx, pedido);
  });
}

/** Cancelación hecha por el cliente: solo su pedido, en efectivo y antes de que empiece la preparación. */
export async function cancelarPedidoPropio(id: number, usuario: UsuarioToken): Promise<Pedido> {
  return repository.transaccion(async (tx) => {
    const pedido = await tx.bloquearPedido(id);
    if (!pedido) throw new HttpError(404, 'Pedido no encontrado');
    if (pedido.cliente?.id !== usuario.id) {
      throw new HttpError(403, 'No tenés permiso para cancelar este pedido');
    }
    if (pedido.medio_pago !== 'efectivo') {
      throw new HttpError(409, 'Solo podés cancelar pedidos en efectivo. Comunicate con la pizzería');
    }
    if (pedido.estado !== 'Pendiente') {
      throw new HttpError(409, 'Solo podés cancelar un pedido que todavía está pendiente');
    }
    return cancelarYReponer(tx, pedido);
  });
}

/** Libera el stock de una compra con Mercado Pago que venció sin pagarse. */
export async function cancelarReservaVencida(id: number): Promise<void> {
  await repository.transaccion(async (tx) => {
    const pedido = await tx.bloquearPedido(id);
    if (!pedido || pedido.estado !== 'Esperando pago' || !pedido.vence_pago) return;
    if (pedido.vence_pago.getTime() + MARGEN_VENCIMIENTO_MS > Date.now()) return;
    const pago = await tx.buscarPago(id);
    if (!['sin_pagar', 'rechazado'].includes(estadoPago(pago?.movimientos))) return;
    await cancelarYReponer(tx, pedido);
  });
}

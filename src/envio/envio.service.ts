import { Envio } from './envio.entity.js';
import type { Pedido } from '../pedido/pedido.entity.js';
import { EnvioRepository } from './envio.repository.js';
import type { TransaccionEnvio } from './envio.repository.js';
import { asignarEnvio } from '../pedido/pedido.service.js';
import { HttpError } from '../shared/http-error.js';
import type { CrearEnvioInput, ActualizarEnvioInput } from './envio.schema.js';

const repository = new EnvioRepository();

export async function listarEnvios(): Promise<Envio[]> {
  return repository.findAll();
}

export async function buscarEnvio(id: number): Promise<Envio> {
  const envio = await repository.findOne(id);
  if (!envio) throw new HttpError(404, 'Envío no encontrado');
  return envio;
}

export async function crearEnvio(datos: CrearEnvioInput): Promise<Envio> {
  const pedido = await asignarEnvio(datos.pedido, datos.repartidorId, datos.costo, datos.monto_propina);
  return pedido.envio!;
}

/** Bloquea el pedido y su envío, y comprueba que todavía se puedan modificar. */
async function obtenerEnvioModificable(
  tx: TransaccionEnvio,
  id: number
): Promise<{ envio: Envio; pedido: Pedido }> {
  const referencia = await tx.buscarEnvio(id);
  if (!referencia) throw new HttpError(404, 'Envío no encontrado');

  const pedidoId = referencia.pedido.id;
  const pedido = await tx.bloquearPedido(pedidoId);
  if (!pedido) throw new HttpError(409, 'El envío no tiene un pedido válido');

  const envio = await tx.bloquearEnvio(id);
  if (!envio) throw new HttpError(404, 'Envío no encontrado');
  if (envio.pedido.id !== pedidoId) {
    throw new HttpError(409, 'El envío cambió de pedido. Volvé a consultar antes de modificarlo');
  }
  if (pedido.estado === 'Entregado' || pedido.estado === 'Cancelado') {
    throw new HttpError(409, 'No se puede modificar ni eliminar el envío de un pedido entregado o cancelado');
  }
  if (pedido.retiro || pedido.estado !== 'En camino' || !pedido.repartidor) {
    throw new HttpError(409, 'El envío debe pertenecer a un pedido a domicilio en camino con repartidor asignado');
  }

  envio.pedido = pedido;
  return { envio, pedido };
}

export async function actualizarEnvio(id: number, datos: ActualizarEnvioInput): Promise<Envio> {
  return repository.transaccion(async (tx) => {
    const { envio, pedido } = await obtenerEnvioModificable(tx, id);

    if (datos.repartidorId !== undefined) {
      const nuevo = await tx.bloquearRepartidor(datos.repartidorId);
      if (!nuevo?.estado) throw new HttpError(409, 'Elegí un repartidor activo');
      pedido.repartidor = nuevo;
    }
    const cambiaCosto = datos.costo !== undefined && datos.costo !== envio.costo;
    const cambiaPropina = datos.monto_propina !== undefined && datos.monto_propina !== envio.monto_propina;
    if (pedido.medio_pago && (cambiaCosto || cambiaPropina)) {
      throw new HttpError(409, 'El importe y la propina quedaron fijados al comprar');
    }

    if (datos.costo !== undefined) envio.costo = datos.costo;
    if (datos.monto_propina !== undefined) {
      envio.monto_propina = datos.monto_propina;
      pedido.monto_propina = datos.monto_propina;
    }
    await tx.guardar();
    await tx.cargarPedido(envio);
    return envio;
  });
}

export async function eliminarEnvio(id: number): Promise<void> {
  await repository.transaccion(async (tx) => {
    const { envio, pedido } = await obtenerEnvioModificable(tx, id);
    pedido.monto_propina = envio.monto_propina ?? pedido.monto_propina ?? 0;
    pedido.envio = undefined;
    pedido.repartidor = undefined;
    pedido.estado = 'En preparación';
    tx.eliminar(envio);
    await tx.guardar();
  });
}

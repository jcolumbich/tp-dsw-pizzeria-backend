import { validarQuery } from '../shared/listado.js';
import { filtroPedidoSchema } from './pedido.schema.js';
import type { ActualizarPedidoInput, CrearPedidoInput } from './pedido.schema.js';
import type { UsuarioToken } from '../auth/auth.middleware.js';
import { crearPreferencia } from '../pago/pago.service.js';
import { centavos, estadoPago } from '../pago/pago.logic.js';
import { Pedido } from './pedido.entity.js';
import type { Pizza } from '../pizza/pizza.entity.js';
import type { Ingrediente } from '../ingrediente/ingrediente.entity.js';
import type { IngredientePizza } from '../ingrediente-pizza/ingrediente-pizza.entity.js';
import { PedidoRepository } from './pedido.repository.js';
import type { TransaccionPedido } from './pedido.repository.js';
import { cancelarPedido } from './pedido.cancelacion.service.js';
import { tarifaEnvio } from './pedido.checkout.js';
import { calcularTotalPedido } from './pedido.logic.js';
import { HttpError } from '../shared/http-error.js';
import { redondearStock } from '../shared/numero.schema.js';

const repository = new PedidoRepository();

const MINUTOS_PARA_PAGAR = 30;

export async function listarPedidos(entrada: unknown, usuario: UsuarioToken) {
  const filtros = validarQuery(filtroPedidoSchema, entrada);
  const esCliente = usuario.nivel_permisos === 0;
  if (esCliente && filtros.repartidorId !== undefined) {
    throw new HttpError(403, 'Solo administración puede filtrar por repartidor');
  }
  return repository.findPagina(filtros, esCliente ? usuario.id : undefined);
}

export async function buscarPedido(id: number, usuario: UsuarioToken): Promise<Pedido> {
  const pedido = await repository.findOne(id);
  if (!pedido) throw new HttpError(404, 'Pedido no encontrado');
  if (usuario.nivel_permisos === 0 && pedido.cliente?.id !== usuario.id) {
    throw new HttpError(403, 'No tenés permiso para consultar este pedido');
  }
  return pedido;
}

// ---------------------------------------------------------------- Alta

export class CarritoModificado extends HttpError {
  constructor(mensaje: string, readonly cambios: {
    items?: { pizzaId: number; disponible: boolean; precio?: number; nombre?: string }[];
    ajustar?: number[];
    domicilio?: string;
    tarifa?: number;
  }) {
    super(409, mensaje);
  }
}

async function obtenerPizzasDisponibles(
  tx: TransaccionPedido,
  items: CrearPedidoInput['items']
): Promise<Map<number, Pizza>> {
  const pizzas = await tx.buscarPizzas(items.map((item) => item.pizzaId));
  const pizzasPorId = new Map<number, Pizza>(pizzas.map((pizza) => [pizza.id, pizza]));
  const cambios = items.flatMap(({ pizzaId, precioVisto }): NonNullable<CarritoModificado['cambios']['items']> => {
    const pizza = pizzasPorId.get(pizzaId);
    if (!pizza?.disponible) return [{ pizzaId, disponible: false }];
    return centavos(precioVisto) === centavos(pizza.precio) ? [] :
      [{ pizzaId, disponible: true, precio: pizza.precio, nombre: pizza.nombre }];
  });
  if (cambios.length) {
    throw new CarritoModificado('Cambió el precio o la disponibilidad. Revisá el carrito y confirmá nuevamente.', { items: cambios });
  }
  return pizzasPorId;
}

function calcularConsumo(
  items: CrearPedidoInput['items'],
  pizzasPorId: Map<number, Pizza>,
  recetas: IngredientePizza[]
): Map<number, number> {
  const consumo = new Map<number, number>();
  for (const item of items) {
    const receta = recetas.filter((ingredientePizza) => ingredientePizza.pizza.id === item.pizzaId);
    if (receta.length === 0) {
      throw new CarritoModificado(`La pizza "${pizzasPorId.get(item.pizzaId)!.nombre}" no tiene ingredientes cargados`,
        { items: [{ pizzaId: item.pizzaId, disponible: false }] });
    }
    for (const { ingrediente, cantidad } of receta) {
      const necesaria = redondearStock(cantidad * item.cantidad);
      consumo.set(ingrediente.id, redondearStock((consumo.get(ingrediente.id) ?? 0) + necesaria));
    }
  }
  return consumo;
}

async function descontarStock(tx: TransaccionPedido, consumo: Map<number, number>, recetas: IngredientePizza[]): Promise<void> {
  const ingredientes = await tx.bloquearIngredientes([...consumo.keys()]);
  const ingredientesPorId = new Map<number, Ingrediente>(
    ingredientes.map((ingrediente) => [ingrediente.id, ingrediente])
  );
  for (const [ingredienteId, necesaria] of consumo) {
    const ingrediente = ingredientesPorId.get(ingredienteId);
    if (!ingrediente) throw new HttpError(404, `No existe el ingrediente con id ${ingredienteId}`);
    if (ingrediente.stock < necesaria) {
      const ajustar = recetas.filter(r => r.ingrediente.id === ingredienteId).map(r => r.pizza.id);
      throw new CarritoModificado('Stock insuficiente. Reducí las cantidades marcadas o quitá alguna pizza.', { ajustar });
    }
  }
  for (const [ingredienteId, necesaria] of consumo) {
    const ingrediente = ingredientesPorId.get(ingredienteId)!;
    ingrediente.stock = redondearStock(ingrediente.stock - necesaria);
  }
}

export async function crearPedido(datos: CrearPedidoInput, clienteId: number): Promise<Pedido> {
  return repository.transaccion(async (tx) => {
    const cliente = await tx.bloquearCliente(clienteId);
    if (!cliente) throw new HttpError(404, `No existe un cliente con id ${clienteId}`);
    if (!cliente.estado) throw new HttpError(400, 'El cliente se encuentra dado de baja');

    // Reintentar la misma compra devuelve el pedido ya creado, sin duplicarlo.
    if (datos.checkout_id) {
      const anterior = await tx.buscarPorCheckout(datos.checkout_id);
      if (anterior) {
        if (anterior.cliente?.id !== clienteId) throw new HttpError(409, 'La compra ya existe');
        return anterior;
      }
    }

    const domicilio = datos.retiro ? null : cliente.domicilio?.trim();
    if (!datos.retiro && !domicilio) throw new HttpError(409, 'Registrá un domicilio antes de pedir un envío');
    if (domicilio && datos.domicilioVisto !== domicilio) {
      throw new CarritoModificado('Cambió tu domicilio. Verificá la dirección antes de confirmar.', { domicilio });
    }
    const costoEnvio = datos.retiro ? 0 : tarifaEnvio();
    if (datos.costo_envio !== undefined && centavos(datos.costo_envio) !== centavos(costoEnvio)) {
      throw new CarritoModificado('Cambió la tarifa de envío. Revisá el total antes de confirmar.', { tarifa: costoEnvio });
    }

    const pizzasPorId = await obtenerPizzasDisponibles(tx, datos.items);
    const recetas = await tx.buscarRecetas([...pizzasPorId.keys()]);
    const consumo = calcularConsumo(datos.items, pizzasPorId, recetas);
    await descontarStock(tx, consumo, recetas);

    const conMercadoPago = datos.medio_pago === 'mercadopago';
    const pedido = tx.crearPedido({
      retiro: datos.retiro,
      domicilio_entrega: domicilio,
      cliente,
      estado: conMercadoPago ? 'Esperando pago' : 'Pendiente',
      medio_pago: datos.medio_pago,
      costo_envio: costoEnvio,
      checkout_id: datos.checkout_id,
      vence_pago: conMercadoPago ? new Date(Date.now() + MINUTOS_PARA_PAGAR * 60_000) : undefined,
      dia: new Date(),
      total: calcularTotalPedido(datos.items.map((item) => ({
        cantidad: item.cantidad,
        precioUnitario: pizzasPorId.get(item.pizzaId)!.precio
      }))),
      monto_propina: datos.monto_propina,
      consumoIngredientes: [...consumo.entries()].map(([ingredienteId, cantidad]) => ({ ingredienteId, cantidad }))
    });
    for (const item of datos.items) {
      const pizza = pizzasPorId.get(item.pizzaId)!;
      tx.crearDetalle({ pedido, pizza, cantidad: item.cantidad, nombre_pizza: pizza.nombre, precio_unitario: pizza.precio });
    }
    await tx.guardar();

    const pedidoCompleto = await tx.buscarCompleto(pedido.id);
    if (!pedidoCompleto) throw new Error('No se pudo recuperar el pedido creado');
    return pedidoCompleto;
  });
}

export async function finalizarCompra(datos: CrearPedidoInput, usuario: UsuarioToken) {
  const pedido = await crearPedido(datos, usuario.id);
  let checkout: { url: string } | null = null;
  if (pedido.medio_pago === 'mercadopago' && pedido.estado === 'Esperando pago') {
    try { checkout = await crearPreferencia(pedido.id, usuario); }
    catch (error) {
      console.error(`No se pudo abrir el checkout del pedido ${pedido.id}:`, error instanceof Error ? error.message : 'Error');

      const motivo = error instanceof HttpError ? error.message : 'El proveedor no respondió correctamente; revisá la terminal del backend.';
      throw new HttpError(502, `No se pudo abrir Mercado Pago. ${motivo} Reintentá esta misma compra; no se duplicará el pedido.`);
    }
  }
  return { ...repository.serializar(pedido), checkoutUrl: checkout?.url };
}

// ---------------------------------------------------------------- Cambios de estado

async function exigirPagoAprobado(tx: TransaccionPedido, pedido: Pedido): Promise<void> {
  const pago = await tx.buscarPago(pedido.id);
  if ((pedido.medio_pago === 'mercadopago' || pago) && estadoPago(pago?.movimientos) !== 'aprobado') {
    throw new HttpError(409, 'El pago debe estar aprobado antes de preparar o entregar el pedido');
  }
}

export async function confirmarPedido(id: number): Promise<Pedido> {
  return repository.transaccion(async (tx) => {
    const pedido = await tx.bloquearPedido(id);
    if (!pedido) throw new HttpError(404, 'Pedido no encontrado');
    await exigirPagoAprobado(tx, pedido);
    if (pedido.estado !== 'Pendiente' && pedido.estado !== 'En preparación') {
      throw new HttpError(409, 'Solo se puede confirmar un pedido pendiente');
    }
    pedido.estado = 'En preparación';
    await tx.guardar();
    await tx.cargarRelaciones(pedido);
    return pedido;
  });
}

export async function asignarEnvio(
  pedidoId: number,
  repartidorId: number,
  costo: number,
  montoPropina?: number
): Promise<Pedido> {
  return repository.transaccion(async (tx) => {
    const pedido = await tx.bloquearPedido(pedidoId);
    if (!pedido) throw new HttpError(404, 'Pedido no encontrado');
    await exigirPagoAprobado(tx, pedido);
    if (pedido.costo_envio != null && centavos(costo) !== centavos(pedido.costo_envio)) {
      throw new HttpError(409, 'El costo del envío ya quedó fijado al comprar');
    }
    if (pedido.medio_pago && montoPropina !== undefined && centavos(montoPropina) !== centavos(pedido.monto_propina)) {
      throw new HttpError(409, 'La propina ya quedó fijada al comprar');
    }
    if (pedido.retiro) {
      throw new HttpError(400, 'No se puede asignar un envío a un pedido con retiro en el local');
    }
    if (await tx.buscarEnvio(pedidoId)) throw new HttpError(409, 'El pedido ya tiene un envío asignado');
    if (pedido.estado !== 'En preparación') {
      throw new HttpError(409, 'Confirmá el pedido antes de asignar el envío');
    }

    const repartidor = await tx.bloquearRepartidor(repartidorId);
    if (!repartidor) throw new HttpError(404, 'Repartidor no encontrado');
    if (!repartidor.estado) throw new HttpError(400, 'El repartidor seleccionado no está activo');

    const propina = montoPropina ?? pedido.monto_propina ?? 0;
    pedido.envio = tx.crearEnvio({ costo, monto_propina: propina, pedido });
    pedido.monto_propina = propina;
    pedido.repartidor = repartidor;
    pedido.estado = 'En camino';
    await tx.guardar();
    await tx.cargarRelaciones(pedido);
    return pedido;
  });
}

export async function marcarEntregado(id: number): Promise<Pedido> {
  return repository.transaccion(async (tx) => {
    const pedido = await tx.bloquearPedido(id);
    if (!pedido) throw new HttpError(404, 'Pedido no encontrado');
    await tx.cargarRelaciones(pedido);
    await exigirPagoAprobado(tx, pedido);
    if (pedido.estado === 'Entregado') return pedido;
    if (pedido.estado === 'Cancelado') throw new HttpError(409, 'No se puede entregar un pedido cancelado');
    if (pedido.estado !== (pedido.retiro ? 'En preparación' : 'En camino')) {
      throw new HttpError(409, pedido.retiro
        ? 'El pedido debe estar en preparación antes de confirmar el retiro'
        : 'El pedido debe estar en camino antes de confirmar la entrega');
    }

    if (!pedido.retiro) {
      if (!pedido.envio || !pedido.repartidor) {
        throw new HttpError(409, 'El pedido debe tener un envío y un repartidor asignados');
      }
      // La propina se acredita al entregar: un pedido entregado ya no se puede cancelar.
      const repartidor = await tx.bloquearRepartidor(pedido.repartidor.id);
      if (!repartidor) throw new HttpError(404, 'Repartidor no encontrado');
      repartidor.monto_propina_total =
        (centavos(repartidor.monto_propina_total) + centavos(pedido.monto_propina ?? 0)) / 100;
    }

    pedido.estado = 'Entregado';
    await tx.guardar();
    return pedido;
  });
}

export async function actualizarPedido(id: number, datos: ActualizarPedidoInput): Promise<Pedido> {
  switch (datos.estado) {
    case 'En preparación':
      return confirmarPedido(id);
    case 'Entregado':
      return marcarEntregado(id);
    case 'Cancelado':
      return cancelarPedido(id);
    case 'En camino':
      throw new HttpError(409, 'Para pasar un pedido a En camino tenés que asignar su envío');
    case 'Pendiente':
      throw new HttpError(409, 'Un pedido no puede volver a Pendiente');
  }
}

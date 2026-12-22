import 'reflect-metadata';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { LockMode } from '@mikro-orm/core';
import { Pedido } from './pedido.entity.js';


interface GestorPrueba {
  findOne(entidad: { name: string }, filtro: Record<string, unknown>, opciones?: unknown): Promise<object | null>;
  find(entidad: { name: string }, filtro: unknown, opciones?: unknown): Promise<object[]>;
  count(entidad: { name: string }, filtro: unknown): Promise<number>;
  create(entidad: { name: string }, datos: Record<string, unknown>): object;
  persist(entidad: object): void;
  flush(): Promise<void>;
  populate(entidad: object, relaciones: string[]): Promise<void>;
  remove(entidad: object): void;
  transactional(operacion: (gestor: GestorPrueba) => Promise<unknown>): Promise<unknown>;
  assign(entidad: object, datos: object): void;
}

const em: jest.Mocked<GestorPrueba> = {
  findOne: jest.fn<GestorPrueba['findOne']>(),
  find: jest.fn<GestorPrueba['find']>(),
  count: jest.fn<GestorPrueba['count']>(),
  create: jest.fn<GestorPrueba['create']>(),
  persist: jest.fn<GestorPrueba['persist']>(),
  flush: jest.fn<GestorPrueba['flush']>(),
  populate: jest.fn<GestorPrueba['populate']>(),
  remove: jest.fn<GestorPrueba['remove']>(),
  transactional: jest.fn<GestorPrueba['transactional']>(),
  assign: jest.fn<GestorPrueba['assign']>(),
};
jest.unstable_mockModule('../shared/db/orm.js', () => ({ orm: { em } }));
const { asignarEnvio, confirmarPedido, crearPedido } = await import('./pedido.service.js');
const { cancelarPedido, cancelarPedidoPropio, cancelarReservaVencida } = await import('./pedido.cancelacion.service.js');
const { PizzaRepository } = await import('../pizza/pizza.repository.js');
const { eliminarCliente } = await import('../cliente/cliente.service.js');
const { eliminarIngrediente } = await import('../ingrediente/ingrediente.service.js');
const { DetallePedido } = await import('../detalle-pedido/detalle-pedido.entity.js');

beforeEach(() => {
  jest.resetAllMocks();
  process.env.COSTO_ENVIO = '1500';
  em.transactional.mockImplementation(async (operacion) => operacion(em));
  em.flush.mockResolvedValue(undefined);
  em.populate.mockResolvedValue(undefined);
});

describe('pedidos y borrados con historial', () => {
  it('guarda el precio y consumo originales y descuenta stock fraccionario', async () => {
    const pizza = { id: 1, nombre: 'Prueba', precio: 0.1, disponible: true };
    const ingrediente = { id: 7, nombre: 'Queso', stock: 10 };
    const detalles: InstanceType<typeof DetallePedido>[] = [];
    let pedido: Pedido | null = null;
    em.findOne.mockImplementation(async (entidad) => entidad.name === 'Cliente'
      ? { id: 1, estado: true, domicilio: 'Casa' } : pedido);
    em.find.mockImplementation(async (entidad) => {
      if (entidad.name === 'Pizza') return [pizza];
      if (entidad.name === 'IngredientePizza') return [{ pizza, ingrediente, cantidad: 0.1 }];
      return [ingrediente];
    });
    em.create.mockImplementation((entidad, datos) => {
      if (entidad.name === 'Pedido') {
        pedido = Object.assign(new Pedido(), datos, { id: 2 });
        jest.spyOn(pedido.detalles, 'getItems').mockReturnValue(detalles);
        return pedido;
      }
      const detalle = Object.assign(new DetallePedido(), datos);
      detalles.push(detalle);
      return detalle;
    });
    const resultado = await crearPedido({
      retiro: false, domicilioVisto: 'Casa', medio_pago: 'efectivo', monto_propina: 0.5, items: [{ pizzaId: 1, precioVisto: pizza.precio, cantidad: 3 }]
    }, 1);
    expect(ingrediente.stock).toBe(9.7);
    expect(resultado.total).toBe(0.3);
    expect(resultado.consumoIngredientes).toEqual([{ ingredienteId: 7, cantidad: 0.3 }]);
    pizza.precio = 99;
    expect(detalles[0].precio_unitario).toBe(0.1);
    const detalle = Object.assign(new DetallePedido(), detalles[0]);
    expect(detalle.subtotal).toBe(0.3);
  });

  it.each(['Cancelado', 'Entregado', 'En camino'])('no confirma un pedido %s', async (estado) => {
    const pedido = { id: 1, estado };
    em.findOne.mockResolvedValue(pedido);
    await expect(confirmarPedido(1)).rejects.toMatchObject({ statusCode: 409 });
    expect(pedido.estado).toBe(estado);
    expect(em.flush).not.toHaveBeenCalled();
    expect(em.findOne.mock.calls[0][2]).toMatchObject({
      lockMode: LockMode.PESSIMISTIC_WRITE,
      refresh: true
    });
  });

  it('serializa cancelar y confirmar: no revive el pedido ni descuenta stock otra vez', async () => {
    const pedido = {
      id: 1,
      estado: 'Pendiente',
      consumoIngredientes: [{ ingredienteId: 7, cantidad: 0.3 }]
    };
    const ingrediente = { id: 7, stock: 9.7 };
    em.findOne.mockResolvedValue(pedido);
    em.find.mockResolvedValue([ingrediente]);
    let cola: Promise<unknown> = Promise.resolve();
    em.transactional.mockImplementation((operacion) => {
      const resultado = cola.then(() => operacion(em));
      cola = resultado.catch(() => undefined);
      return resultado;
    });
    const resultados = await Promise.allSettled([
      cancelarPedido(1),
      confirmarPedido(1)
    ]);
    expect(resultados[0].status).toBe('fulfilled');
    expect(resultados[1].status).toBe('rejected');
    expect(pedido.estado).toBe('Cancelado');
    expect(ingrediente.stock).toBe(10);
  });

  it('DELETE cancela y repone una sola vez, conservando pedido, detalles y envío', async () => {
    const pedido = {
      id: 1,
      estado: 'Pendiente',
      consumoIngredientes: [{ ingredienteId: 7, cantidad: 0.3 }],
      envio: { id: 8 }
    };
    const ingrediente = { id: 7, stock: 9.7 };
    em.findOne.mockResolvedValue(pedido);
    em.find.mockResolvedValue([ingrediente]);
    expect((await cancelarPedido(1)).id).toBe(1);
    expect((await cancelarPedido(1)).id).toBe(1);
    expect(pedido.estado).toBe('Cancelado');
    expect(ingrediente.stock).toBe(10);
    expect(pedido.envio).toEqual({ id: 8 });
    expect(em.remove).not.toHaveBeenCalled();
  });

  it('dar de baja una pizza conserva la receta y la referencia desde pedidos', async () => {
    const pizza = { id: 1, disponible: true, eliminada: false };
    em.findOne.mockResolvedValue(pizza);
    expect(await new PizzaRepository().delete(1)).toBe(true);
    expect(pizza).toMatchObject({ disponible: false, eliminada: true });
    expect(em.remove).not.toHaveBeenCalled();
    expect(em.find).not.toHaveBeenCalled();
  });

  it('impide borrar un cliente con pedidos', async () => {
    em.findOne.mockResolvedValue({ id: 1 });
    em.count.mockResolvedValue(1);
    await expect(eliminarCliente(1, 99)).rejects.toMatchObject({ statusCode: 409 });
    expect(em.remove).not.toHaveBeenCalled();
  });

  it('impide borrar un ingrediente de una receta', async () => {
    em.findOne.mockResolvedValue({ id: 7 });
    em.count.mockResolvedValue(1);
    await expect(eliminarIngrediente(7)).rejects.toMatchObject({ statusCode: 409 });
    expect(em.remove).not.toHaveBeenCalled();
  });

  it('protege ingredientes consumidos por pedidos activos aunque cambie la receta', async () => {
    em.findOne.mockResolvedValue({ id: 7 });
    em.count.mockResolvedValue(0);
    em.find.mockResolvedValue([{
      id: 1,
      consumoIngredientes: [{ ingredienteId: 7, cantidad: 0.3 }]
    }]);
    await expect(eliminarIngrediente(7)).rejects.toMatchObject({ statusCode: 409 });
    expect(em.remove).not.toHaveBeenCalled();
  });

  it('no inventa un subtotal para detalles anteriores sin precio histórico', () => {
    const detalle = Object.assign(new DetallePedido(), {
      cantidad: 2,
      pizza: { precio: 500 },
      precio_unitario: null
    });
    expect(detalle.subtotal).toBeNull();
  });
});
describe('reserva y confirmación según medio de pago', () => {
  it.each(['efectivo', 'mercadopago'] as const)('%s conserva el precio de envío y reserva stock una sola vez', async medio => {
    const pizza = { id: 1, nombre: 'Pizza', precio: 100, disponible: true };
    const ingrediente = { id: 7, stock: 10 };
    const detalles: InstanceType<typeof DetallePedido>[] = [];
    let pedido: Pedido | null = null;
    em.findOne.mockImplementation(async (entidad, filtro) => {
      if (entidad.name === 'Cliente') return { id: 1, estado: true, domicilio: 'Casa' };
      if (entidad.name === 'Pago') return null;
      if (filtro.checkout_id) return pedido ?? null;
      return pedido;
    });
    em.find.mockImplementation(async (entidad) => entidad.name === 'Pizza' ? [pizza]
      : entidad.name === 'IngredientePizza' ? [{ pizza, ingrediente, cantidad: 1 }] : [ingrediente]);
    em.create.mockImplementation((entidad, datos) => {
      if (entidad.name === 'Pedido') {
        pedido = Object.assign(new Pedido(), datos, { id: 4 });
        jest.spyOn(pedido.detalles, 'getItems').mockReturnValue(detalles);
        return pedido;
      }
      const detalle = Object.assign(new DetallePedido(), datos);
      detalles.push(detalle);
      return detalle;
    });
    const compra = {
      retiro: false, domicilioVisto: 'Casa', medio_pago: medio, monto_propina: 10, checkout_id: 'uuid', costo_envio: 1500,
      items: [{ pizzaId: 1, precioVisto: pizza.precio, cantidad: 2 }]
    };
    const primero = await crearPedido(compra, 1);
    const segundo = await crearPedido(compra, 1);
    expect(segundo).toBe(primero);
    expect(ingrediente.stock).toBe(8);
    expect(primero.costo_envio).toBe(1500);
    expect(primero.estado).toBe(medio === 'efectivo' ? 'Pendiente' : 'Esperando pago');
    if (medio === 'mercadopago') {
      await expect(confirmarPedido(4)).rejects.toMatchObject({ statusCode: 409 });
    } else {
      await confirmarPedido(4);
      expect(primero.estado).toBe('En preparación');
    }
  });
  it('una reserva vencida y sin pago se cancela y repone una sola vez', async () => {
    const pedido = { id: 4, estado: 'Esperando pago', vence_pago: new Date(0), consumoIngredientes: [{ ingredienteId: 7, cantidad: 2 }] };
    const ingrediente = { id: 7, stock: 8 };
    em.findOne.mockImplementation(async (entidad) => entidad.name === 'Pago' ? null : pedido);
    em.find.mockResolvedValue([ingrediente]);
    await cancelarReservaVencida(4);
    await cancelarReservaVencida(4);
    expect(pedido.estado).toBe('Cancelado');
    expect(ingrediente.stock).toBe(10);
  });
  it('no cancela una reserva con pago en procesamiento', async () => {
    const pedido = { id: 4, estado: 'Esperando pago', vence_pago: new Date(0) };
    em.findOne.mockImplementation(async (entidad) => entidad.name === 'Pago'
      ? { movimientos: { '100': { estado: 'pending', reembolsado: 0 } } } : pedido);
    await cancelarReservaVencida(4);
    expect(pedido.estado).toBe('Esperando pago');
    expect(em.find).not.toHaveBeenCalled();
  });
  it('impide cambiar el envío ya incluido en la compra', async () => {
    const pedido = { id: 4, medio_pago: 'efectivo', estado: 'En preparación', retiro: false, costo_envio: 1500 };
    em.findOne.mockImplementation(async (entidad) => entidad.name === 'Pago' ? null : pedido);
    await expect(asignarEnvio(4, 2, 2000)).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe('cancelación hecha por el cliente', () => {
  const usuario = { id: 1, email: 'cliente@example.com', nivel_permisos: 0 };
  const pedidoPropio = (cambios = {}) => ({
    id: 4, cliente: { id: 1 }, medio_pago: 'efectivo', estado: 'Pendiente',
    consumoIngredientes: [{ ingredienteId: 7, cantidad: 2 }], ...cambios
  });

  it('cancela su pedido pendiente en efectivo y repone el stock', async () => {
    const pedido = pedidoPropio();
    const ingrediente = { id: 7, stock: 8 };
    em.findOne.mockResolvedValue(pedido);
    em.find.mockResolvedValue([ingrediente]);
    await cancelarPedidoPropio(4, usuario);
    expect(pedido.estado).toBe('Cancelado');
    expect(ingrediente.stock).toBe(10);
  });

  it.each([
    ['de otro cliente', { cliente: { id: 2 } }, 403],
    ['pagado con Mercado Pago', { medio_pago: 'mercadopago' }, 409],
    ['en preparación', { estado: 'En preparación' }, 409],
  ])('rechaza un pedido %s sin tocar el stock', async (_caso, cambios, statusCode) => {
    const pedido = pedidoPropio(cambios);
    const estadoInicial = pedido.estado;
    em.findOne.mockResolvedValue(pedido);
    await expect(cancelarPedidoPropio(4, usuario)).rejects.toMatchObject({ statusCode });
    expect(pedido.estado).toBe(estadoInicial);
    expect(em.find).not.toHaveBeenCalled();
  });
});

it('un administrador no puede eliminar su propia cuenta', async () => {
  await expect(eliminarCliente(1, 1)).rejects.toMatchObject({ statusCode: 409 });
  expect(em.transactional).not.toHaveBeenCalled();
});

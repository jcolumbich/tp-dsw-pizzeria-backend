import 'reflect-metadata';
import { describe, it, expect, beforeAll, beforeEach, afterAll } from '@jest/globals';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { app } from '../app.js';
import { Cliente } from '../cliente/cliente.entity.js';
import { DetallePedido } from '../detalle-pedido/detalle-pedido.entity.js';
import { Envio } from '../envio/envio.entity.js';
import { Ingrediente } from '../ingrediente/ingrediente.entity.js';
import { IngredientePizza } from '../ingrediente-pizza/ingrediente-pizza.entity.js';
import { Pizza } from '../pizza/pizza.entity.js';
import { Repartidor } from '../repartidor/repartidor.entity.js';
import { Pedido } from './pedido.entity.js';
import { orm, syncSchema } from '../shared/db/orm.js';

const sufijo = randomUUID();
const clave = 'Clave-exclusiva-de-integracion-123';
const usuarios: Cliente[] = [];
let ingrediente: Ingrediente;
let pizza: Pizza;
let repartidor: Repartidor;
let admin: string;
let cliente: string;
let otroCliente: string;

type Metodo = 'get' | 'post' | 'put' | 'delete';
function llamar(token: string, metodo: Metodo, ruta: string, cuerpo?: object) {
  const pedido = request(app)[metodo](`/api${ruta}`).set('Authorization', `Bearer ${token}`);
  return cuerpo ? pedido.send(cuerpo) : pedido;
}
const comprar = (retiro: boolean, cantidad = 1, token = cliente) => llamar(token, 'post', '/pedidos', {
  retiro, medio_pago: 'efectivo', items: [{ pizzaId: pizza.id, precioVisto: pizza.precio, cantidad }],
  ...(retiro ? {} : { monto_propina: 200, domicilioVisto: 'Domicilio original' }),
});
const stockActual = async () => (await orm.em.fork().findOneOrFail(Ingrediente, ingrediente.id)).stock;

beforeAll(async () => {
  if (process.env.NODE_ENV !== 'test') throw new Error('Ejecutá este test con pnpm run test:integration');
  process.env.COSTO_ENVIO = '1500';
  await syncSchema();
  const em = orm.em.fork();
  const contrasenia = await bcrypt.hash(clave, 10);
  for (const [indice, nivel] of [1, 0, 0].entries()) {
    usuarios.push(em.create(Cliente, {
      nombre: 'Integracion', apellido: 'Pedidos', email: `pedidos-${indice}-${sufijo}@example.com`,
      contrasenia, nivel_permisos: nivel, estado: true, domicilio: 'Domicilio original',
    }));
  }
  ingrediente = em.create(Ingrediente, { nombre: `Queso-${sufijo}`, stock: 10 });
  pizza = em.create(Pizza, {
    nombre: `Pizza-${sufijo}`, precio: 1000, vegetariana: true, disponible: true, eliminada: false,
  });
  repartidor = em.create(Repartidor, {
    nombre: 'Reparto', apellido: 'Pedidos', email: `reparto-${sufijo}@example.com`, contrasenia,
    nivel_permisos: 0, estado: true, matricula: sufijo, monto_propina_total: 0,
  });
  await em.persistAndFlush([...usuarios, ingrediente, pizza, repartidor]);
  await em.persistAndFlush(em.create(IngredientePizza, { pizza, ingrediente, cantidad: 2 }));

  const tokens: string[] = [];
  for (const usuario of usuarios) {
    const respuesta = await request(app).post('/api/auth/login').send({ email: usuario.email, contrasenia: clave });
    expect(respuesta.status).toBe(200);
    tokens.push(respuesta.body.data.token);
  }
  [admin, cliente, otroCliente] = tokens;
});

afterAll(async () => {
  try {
    const em = orm.em.fork();
    const clientes = usuarios.map((usuario) => usuario.id).filter(Number.isInteger);
    const pedidos = (await em.find(Pedido, { cliente: { $in: clientes } })).map((pedido) => pedido.id);
    await em.nativeDelete(Envio, { pedido: { $in: pedidos } });
    await em.nativeDelete(DetallePedido, { pedido: { $in: pedidos } });
    await em.nativeDelete(Pedido, { id: { $in: pedidos } });
    if (pizza?.id) await em.nativeDelete(IngredientePizza, { pizza: pizza.id });
    await em.nativeDelete(Pizza, { nombre: { $like: `%${sufijo}` } });
    await em.nativeDelete(Ingrediente, { nombre: { $like: `%${sufijo}` } });
    await em.nativeDelete(Repartidor, { matricula: { $in: [sufijo, `alt-${sufijo}`] } });
    await em.nativeDelete(Cliente, { id: { $in: clientes } });
  } finally {
    await orm.close(true);
  }
});

describe('recorrido de un pedido con MySQL real', () => {
  it('delivery: descuenta stock, asigna envío, entrega y acredita la propina', async () => {
    const alta = await comprar(false, 2);
    expect(alta.status).toBe(201);
    expect(alta.body.data).toMatchObject({ estado: 'Pendiente', total: 2000, costo_envio: 1500 });
    expect(await stockActual()).toBe(6);
    const ruta = `/pedidos/${alta.body.data.id}`;

    expect((await llamar(admin, 'put', ruta, { estado: 'Entregado' })).status).toBe(409);
    expect((await llamar(admin, 'put', ruta, { estado: 'En preparación' })).status).toBe(200);
    const envio = await llamar(admin, 'post', `${ruta}/asignar-envio`, { repartidorId: repartidor.id, costo: 1500 });
    expect(envio.body.data.estado).toBe('En camino');

    const entrega = await llamar(admin, 'put', ruta, { estado: 'Entregado' });
    expect(entrega.body.data.estado).toBe('Entregado');
    expect((await orm.em.fork().findOneOrFail(Repartidor, repartidor.id)).monto_propina_total).toBe(200);
    expect((await llamar(admin, 'delete', ruta)).status).toBe(409);
  });

  it('dos compras simultáneas no venden más stock del que hay', async () => {
    await orm.em.fork().nativeUpdate(Ingrediente, { id: ingrediente.id }, { stock: 2 });
    const respuestas = await Promise.all([comprar(true), comprar(true, 1, otroCliente)]);
    expect(respuestas.map((respuesta) => respuesta.status).sort()).toEqual([201, 409]);
    expect(await stockActual()).toBe(0);

    const carta = await request(app).get(`/api/pizzas?busqueda=${sufijo}`);
    expect(carta.body.data[0]).toMatchObject({ id: pizza.id, agotada: true });
    await orm.em.fork().nativeUpdate(Ingrediente, { id: ingrediente.id }, { stock: 10 });
    const repuesta = await request(app).get(`/api/pizzas/${pizza.id}`);
    expect(repuesta.body.data.agotada).toBe(false);
  });

  it('el cliente ve y cancela solamente sus pedidos, y el stock vuelve una sola vez', async () => {
    const id = (await comprar(true)).body.data.id;
    expect(await stockActual()).toBe(8);
    expect((await llamar(otroCliente, 'get', `/pedidos/${id}`)).status).toBe(403);
    expect((await llamar(otroCliente, 'post', `/pedidos/${id}/cancelar`)).status).toBe(403);
    expect((await llamar(admin, 'post', `/pedidos/${id}/cancelar`)).status).toBe(403);
    expect((await llamar(cliente, 'post', `/pedidos/${id}/cancelar`)).body.data.estado).toBe('Cancelado');
    expect((await llamar(cliente, 'post', `/pedidos/${id}/cancelar`)).status).toBe(409);
    expect(await stockActual()).toBe(10);
  });
});

describe('reglas de cuentas y nombres con MySQL real', () => {
  it('el domicilio se cambia desde el perfil, salvo con un envío en curso', async () => {
    const cambio = await llamar(cliente, 'put', '/auth/perfil', { domicilio: 'Domicilio nuevo' });
    expect(cambio.status).toBe(200);
    expect(cambio.body.data.contrasenia).toBeUndefined();

    const id = (await llamar(cliente, 'post', '/pedidos', { retiro: false, domicilioVisto: 'Domicilio nuevo', items: [{ pizzaId: pizza.id, cantidad: 1, precioVisto: 1000 }] })).body.data.id;
    expect((await llamar(cliente, 'put', '/auth/perfil', { domicilio: 'Otro' })).status).toBe(409);
    expect((await llamar(cliente, 'post', `/pedidos/${id}/cancelar`)).status).toBe(200);
    expect((await llamar(cliente, 'put', '/auth/perfil', { domicilio: 'Otro' })).status).toBe(200);
    expect((await llamar(cliente, 'get', '/auth/perfil')).body.data.domicilio).toBe('Otro');
    expect((await llamar(cliente, 'put', '/auth/perfil', { domicilio: 'Otro', nivel_permisos: 1 })).status).toBe(400);
  });

  it('un administrador no puede suspender ni eliminar su propia cuenta', async () => {
    const ruta = `/clientes/${usuarios[0].id}`;
    expect((await llamar(admin, 'put', ruta, { estado: false })).status).toBe(409);
    expect((await llamar(admin, 'delete', ruta)).status).toBe(409);
    expect((await llamar(admin, 'put', ruta, { nombre: 'Editado' })).status).toBe(200);
  });

  it('rechaza nombres repetidos y permite guardar sin cambiar el nombre', async () => {
    const nuevaPizza = { nombre: pizza.nombre.toUpperCase(), precio: 1, vegetariana: true, disponible: true };
    expect((await llamar(admin, 'post', '/pizzas', nuevaPizza)).status).toBe(409);
    expect((await llamar(admin, 'post', '/ingredientes', { nombre: ingrediente.nombre, stock: 1 })).status).toBe(409);
    expect((await llamar(admin, 'put', `/pizzas/${pizza.id}`, { nombre: pizza.nombre, precio: 1100 })).status).toBe(200);
    expect((await llamar(admin, 'put', `/ingredientes/${ingrediente.id}`, { nombre: ingrediente.nombre, stock: 9, stockAnterior: await stockActual() })).status).toBe(200);
  });

  it('el registro exige la misma contraseña mínima que el resto del sistema', async () => {
    const respuesta = await request(app).post('/api/auth/register').send({
      nombre: 'Corta', apellido: 'Clave', email: `corta-${sufijo}@example.com`, contrasenia: '1234567', domicilio: 'Calle 1',
    });
    expect(respuesta.status).toBe(400);
  });
});

describe('protección de la compra', () => {
  beforeEach(async () => {
    await orm.em.fork().nativeUpdate(Pizza, { id: pizza.id }, { precio: pizza.precio });
  });
  it('un precio viejo o domicilio diferente no crea pedidos ni descuenta stock', async () => {
    const antes = await stockActual();
    const items = [{ pizzaId: pizza.id, cantidad: 1, precioVisto: 999 }];
    const precio = await llamar(cliente, 'post', '/pedidos', { retiro: true, items });
    expect(precio.status).toBe(409);
    expect(precio.body.cambios.items[0].precio).toBe(1000);
    items[0].precioVisto = 1000;
    const domicilio = await llamar(cliente, 'post', '/pedidos', { retiro: false, domicilioVisto: 'Viejo', items });
    expect(domicilio.status).toBe(409);
    expect(await stockActual()).toBe(antes);
  });

  it('desasigna, reasigna y conserva el historial después de cancelar', async () => {
    const em = orm.em.fork();
    const otro = em.create(Repartidor, {
      nombre: 'Otro', apellido: 'Reparto', email: `otro-${sufijo}@example.com`, contrasenia: repartidor.contrasenia,
      nivel_permisos: 0, estado: true, matricula: `alt-${sufijo}`, monto_propina_total: 0,
    });
    await em.persistAndFlush(otro);
    const alta = await comprar(false, 1, otroCliente);
    expect(alta.status).toBe(201);
    const ruta = `/pedidos/${alta.body.data.id}`;
    await llamar(admin, 'put', ruta, { estado: 'En preparación' });
    const asignar = () => llamar(admin, 'post', ruta + '/asignar-envio', { repartidorId: repartidor.id, costo: 1500 });
    const primero = await asignar();
    expect((await llamar(admin, 'delete', '/envios/' + primero.body.data.envio.id)).status).toBe(200);
    expect((await llamar(admin, 'get', ruta)).body.data.estado).toBe('En preparación');
    const segundo = await asignar();
    const envio = '/envios/' + segundo.body.data.envio.id;
    expect((await llamar(admin, 'put', envio, { repartidorId: otro.id })).status).toBe(200);
    expect((await llamar(admin, 'put', '/clientes/' + usuarios[2].id, { domicilio: 'Otra calle' })).status).toBe(200);
    await em.nativeUpdate(Pizza, { id: pizza.id }, { nombre: 'Otra-' + sufijo });
    expect((await llamar(admin, 'delete', ruta)).status).toBe(200);
    const detalle = (await llamar(admin, 'get', ruta)).body.data;
    expect(detalle).toMatchObject({ estado: 'Cancelado', domicilio_entrega: 'Domicilio original',
      repartidor: { id: otro.id }, envio: { costo: 1500 }, monto_propina: 200 });
    expect(detalle.detalles[0].nombre_pizza).toBe(pizza.nombre);
    expect((await llamar(admin, 'delete', envio)).status).toBe(409);
  });
});

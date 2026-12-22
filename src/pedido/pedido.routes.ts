import { Router } from 'express';
import { findAll, findOne, add, update, remove, asignarEnvio, cancelar, consultarTarifa } from './pedido.controller.js';
import { requiereNivel, requiereCliente } from '../auth/auth.middleware.js';
import { validarConSchema } from '../shared/validar-schema.js';
import { crearPedidoSchema, actualizarPedidoSchema, asignarEnvioSchema } from './pedido.schema.js';

export const pedidoRouter = Router();

pedidoRouter.get('/', findAll);
pedidoRouter.get('/tarifa-envio', consultarTarifa);
pedidoRouter.get('/:id', findOne);

pedidoRouter.post('/', requiereCliente, validarConSchema(crearPedidoSchema, 'pedidoInput'), add);
pedidoRouter.post('/:id/cancelar', requiereCliente, cancelar);

pedidoRouter.post('/:id/asignar-envio', requiereNivel(1), validarConSchema(asignarEnvioSchema, 'envioInput'), asignarEnvio);
pedidoRouter.put('/:id', requiereNivel(1), validarConSchema(actualizarPedidoSchema, 'pedidoInput'), update);
pedidoRouter.delete('/:id', requiereNivel(1), remove);
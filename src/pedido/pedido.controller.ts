import { tarifaEnvio } from './pedido.checkout.js';
import { Request, Response } from 'express';
import * as service from './pedido.service.js';
import { cancelarPedido, cancelarPedidoPropio } from './pedido.cancelacion.service.js';
import { handleError } from '../shared/handle-error.js';

export async function findAll(req: Request, res: Response) {
  try {
    if (!req.usuario) return res.status(401).json({ message: 'Usuario no autenticado' });
    const resultado = await service.listarPedidos(req.query, req.usuario);
    return res.status(200).json({ message: 'Pedidos recuperados', ...resultado });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function findOne(req: Request, res: Response) {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(400).json({ message: 'El ID provisto debe ser un número entero positivo válido' });
    }
    if (!req.usuario) return res.status(401).json({ message: 'Usuario no autenticado' });
    const pedido = await service.buscarPedido(id, req.usuario);
    return res.status(200).json({ data: pedido });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function add(req: Request, res: Response) {
  try {
    const nuevoPedido = await service.finalizarCompra(req.body.pedidoInput, req.usuario!);
    return res.status(201).json({ message: 'Pedido creado con éxito', data: nuevoPedido });
  } catch (error) {
    if (error instanceof service.CarritoModificado) {
      return res.status(409).json({ message: error.message, cambios: error.cambios });
    }
    return handleError(res, error);
  }
}

export async function update(req: Request, res: Response) {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(400).json({ message: 'El ID provisto debe ser un número entero positivo válido' });
    }
    const pedido = await service.actualizarPedido(id, req.body.pedidoInput);
    return res.status(200).json({ message: 'Pedido actualizado', data: pedido });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function remove(req: Request, res: Response) {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(400).json({ message: 'El ID provisto debe ser un número entero positivo válido' });
    }
    await cancelarPedido(id);
    return res.status(200).json({ message: 'Pedido cancelado. Se conserva su historial.' });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function cancelar(req: Request, res: Response) {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(400).json({ message: 'El ID provisto debe ser un número entero positivo válido' });
    }
    const pedido = await cancelarPedidoPropio(id, req.usuario!);
    return res.status(200).json({ message: 'Pedido cancelado', data: pedido });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function asignarEnvio(req: Request, res: Response) {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(400).json({ message: 'El ID del pedido debe ser un número entero positivo válido' });
    }
    const { repartidorId, costo } = req.body.envioInput;
    const pedido = await service.asignarEnvio(id, repartidorId, costo);
    return res.status(200).json({ message: 'Envío y repartidor asignados correctamente', data: pedido });
  } catch (error) {
    return handleError(res, error);
  }
}

export function consultarTarifa(_req: Request, res: Response) {
  try { return res.json({ data: { costo: tarifaEnvio() } }); }
  catch (error) { return handleError(res, error); }
}
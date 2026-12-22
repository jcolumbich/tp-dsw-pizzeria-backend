import { Request, Response } from 'express';
import * as service from './cliente.service.js';
import { handleError } from '../shared/handle-error.js';

export async function findAll(req: Request, res: Response) {
  try {
    const resultado = await service.listarClientes(req.query);
    return res.status(200).json({ message: 'Clientes recuperados', ...resultado });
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
    const cliente = await service.buscarCliente(id);
    return res.status(200).json({ data: cliente });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function add(req: Request, res: Response) {
  try {
    const nuevoCliente = await service.crearCliente(req.body.clienteInput);
    return res.status(201).json({ message: 'Cliente creado con éxito', data: nuevoCliente });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function update(req: Request, res: Response) {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(400).json({ message: 'El ID provisto debe ser un número entero positivo válido' });
    }
    const cliente = await service.actualizarCliente(id, req.body.clienteInput, req.usuario!.id);
    return res.status(200).json({ message: 'Cliente actualizado', data: cliente });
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
    await service.eliminarCliente(id, req.usuario!.id);
    return res.status(200).json({ message: 'Cliente eliminado exitosamente' });
  } catch (error) {
    return handleError(res, error);
  }
}
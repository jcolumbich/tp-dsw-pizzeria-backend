import { Request, Response } from 'express';
import * as service from './auth.service.js';
import { buscarCliente, actualizarDomicilio } from '../cliente/cliente.service.js';
import { handleError } from '../shared/handle-error.js';

export async function login(req: Request, res: Response) {
  try {
    const resultado = await service.login(req.body.loginInput);
    return res.status(200).json({ message: 'Login exitoso', data: resultado });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function register(req: Request, res: Response) {
  try {
    const resultado = await service.register(req.body.registerInput);
    return res.status(201).json({ message: 'Registro exitoso', data: resultado });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function obtenerPerfil(req: Request, res: Response) {
  try {
    const cliente = await buscarCliente(req.usuario!.id);
    return res.status(200).json({ data: cliente });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function actualizarPerfil(req: Request, res: Response) {
  try {
    const cliente = await actualizarDomicilio(req.usuario!.id, req.body.perfilInput.domicilio);
    return res.status(200).json({ message: 'Domicilio actualizado', data: cliente });
  } catch (error) {
    return handleError(res, error);
  }
}

import { Router } from 'express';
import { verificarToken } from '../auth/auth.middleware.js';
import { recibirWebhook, obtenerEstado, abrirPago, verificarRetorno } from './pago.controller.js';

export const pagoRouter = Router();

pagoRouter.post('/webhook', recibirWebhook);
pagoRouter.use(verificarToken);
pagoRouter.get('/pedido/:id', obtenerEstado);
pagoRouter.post('/pedido/:id/pagar', abrirPago);
pagoRouter.post('/pedido/:id/verificar', verificarRetorno);

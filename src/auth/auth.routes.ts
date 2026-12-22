import { Router } from 'express';
import { login, register, obtenerPerfil, actualizarPerfil } from './auth.controller.js';
import { verificarToken } from './auth.middleware.js';
import { validarConSchema } from '../shared/validar-schema.js';
import { loginSchema, registerSchema, perfilSchema } from './auth.schema.js';

export const authRouter = Router();

authRouter.post('/login', validarConSchema(loginSchema, 'loginInput'), login);
authRouter.post('/register', validarConSchema(registerSchema, 'registerInput'), register);
authRouter.get('/perfil', verificarToken, obtenerPerfil);
authRouter.put('/perfil', verificarToken, validarConSchema(perfilSchema, 'perfilInput'), actualizarPerfil);

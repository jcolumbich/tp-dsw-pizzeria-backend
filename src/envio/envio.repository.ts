import { EntityManager, LockMode } from '@mikro-orm/core';
import { orm } from '../shared/db/orm.js';
import { Envio } from './envio.entity.js';
import { Repartidor } from '../repartidor/repartidor.entity.js';
import { Pedido } from '../pedido/pedido.entity.js';

const BLOQUEO = { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true } as const;

/** Lecturas y escrituras dentro de una transacción de envíos. Las reglas las aplica el service. */
export class TransaccionEnvio {
  constructor(private readonly em: EntityManager) {}

  buscarEnvio(id: number): Promise<Envio | null> {
    return this.em.findOne(Envio, { id }, { refresh: true });
  }

  bloquearEnvio(id: number): Promise<Envio | null> {
    return this.em.findOne(Envio, { id }, BLOQUEO);
  }

  bloquearPedido(id: number): Promise<Pedido | null> {
    return this.em.findOne(Pedido, { id }, BLOQUEO);
  }

  bloquearRepartidor(id: number) {
    return this.em.findOne(Repartidor, { id }, BLOQUEO);
  }

  eliminar(envio: Envio): void {
    this.em.remove(envio);
  }

  async cargarPedido(envio: Envio): Promise<void> {
    await this.em.populate(envio, ['pedido']);
  }

  async guardar(): Promise<void> {
    await this.em.flush();
  }
}

export class EnvioRepository {
  transaccion<T>(accion: (tx: TransaccionEnvio) => Promise<T>): Promise<T> {
    return orm.em.transactional((em) => accion(new TransaccionEnvio(em)));
  }

  async findAll(): Promise<Envio[]> {
    return orm.em.find(Envio, {}, { populate: ['pedido'] });
  }

  async findOne(id: number): Promise<Envio | null> {
    return orm.em.findOne(Envio, { id }, { populate: ['pedido'] });
  }
}

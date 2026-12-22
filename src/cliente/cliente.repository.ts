import { respuestaPagina, patronBusqueda } from '../shared/listado.js';
import type { FiltroPersona, Pagina } from '../shared/listado.js';
import { EntityManager, LockMode } from '@mikro-orm/core';
import { orm } from '../shared/db/orm.js';
import { Cliente } from './cliente.entity.js';
import { Pedido } from '../pedido/pedido.entity.js';

/** Lecturas y escrituras dentro de una transacción de clientes. Las reglas las aplica el service. */
export class TransaccionCliente {
  constructor(private readonly em: EntityManager) {}

  bloquearCliente(id: number): Promise<Cliente | null> {
    return this.em.findOne(Cliente, { id }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true });
  }

  contarPedidos(clienteId: number): Promise<number> {
    return this.em.count(Pedido, { cliente: clienteId });
  }

  contarEntregasEnCurso(clienteId: number): Promise<number> {
    return this.em.count(Pedido, {
      cliente: clienteId,
      retiro: false,
      estado: { $nin: ['Cancelado', 'Entregado'] },
    });
  }

  eliminar(cliente: Cliente): void {
    this.em.remove(cliente);
  }

  async guardar(): Promise<void> {
    await this.em.flush();
  }
}

export class ClienteRepository {
  transaccion<T>(accion: (tx: TransaccionCliente) => Promise<T>): Promise<T> {
    return orm.em.transactional((em) => accion(new TransaccionCliente(em)));
  }

  async findPagina(filtros: FiltroPersona): Promise<Pagina<Cliente>> {
    const consulta = orm.em.createQueryBuilder(Cliente, 'e').select(['id', 'nombre', 'apellido', 'email', 'domicilio', 'estado', 'nivel_permisos']).where({});
    if (filtros.estado !== undefined) consulta.andWhere({ estado: filtros.estado });
    for (const palabra of filtros.busqueda.split(' ').filter(Boolean)) {
      consulta.andWhere("CONVERT(CONCAT_WS(' ', e.nombre, e.apellido, e.email, e.domicilio) USING utf8mb4) COLLATE utf8mb4_unicode_ci LIKE ? ESCAPE '!'", [patronBusqueda(palabra)]);
    }
    const [data, total] = await consulta
      .orderBy({ id: 'DESC' })
      .limit(filtros.limite).offset((filtros.pagina - 1) * filtros.limite)
      .getResultAndCount();
    return respuestaPagina(data, total, filtros.pagina, filtros.limite);
  }


  async findAll(): Promise<Cliente[]> {
    return orm.em.find(Cliente, {});
  }

  async findOne(id: number): Promise<Cliente | null> {
    return orm.em.findOne(Cliente, { id });
  }

  async findByEmail(email: string): Promise<Cliente | null> {
    return orm.em.findOne(Cliente, { email });
  }

  async add(item: Cliente): Promise<Cliente> {
    const cliente = orm.em.create(Cliente, item);
    await orm.em.persistAndFlush(cliente);
    return cliente;
  }

  async update(
    id: number,
    item: Partial<Cliente>
  ): Promise<Cliente | null> {
    const cliente = await orm.em.findOne(Cliente, { id });

    if (!cliente) return null;

    orm.em.assign(cliente, item);
    await orm.em.flush();

    return cliente;
  }
}

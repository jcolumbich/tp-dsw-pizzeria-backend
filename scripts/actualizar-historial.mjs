// Ejecutar desde la carpeta del backend después del build.
// Sólo agrega columnas opcionales. No se inventan datos históricos.
import 'reflect-metadata';
import 'dotenv/config';

async function actualizar() {
  if (!process.env.DB_URL || (process.env.NODE_ENV && process.env.NODE_ENV !== 'development')) {
    console.warn('Migración pendiente. Se requiere DB_URL de desarrollo local.');
    return;
  }
  const url = new URL(process.env.DB_URL);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.search || url.hash) {
    console.warn('Base remota o con opciones especiales. No se aplicaron cambios en MySQL.');
    return;
  }
  const { orm } = await import('../dist/shared/db/orm.js');
  try {
    const db = orm.em.getConnection();
    const campos = [['pedido', 'domicilio_entrega'], ['detalle_pedido', 'nombre_pizza']];
    const pendientes = [];
    for (const [tabla, columna] of campos) {
      const columnas = await db.execute(
        'SELECT COLUMN_NAME AS campo, DATA_TYPE AS tipo, CHARACTER_MAXIMUM_LENGTH AS largo, IS_NULLABLE AS nulo FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name=?',
        [tabla]
      );
      if (!columnas.length) throw new Error('Falta la tabla ' + tabla + '. Inicializá el esquema local con pnpm run db:update.');
      const actual = columnas.find(c => c.campo === columna);
      if (!actual) pendientes.push([tabla, columna]);
      else if (actual.tipo !== 'varchar' || Number(actual.largo) < 255 || actual.nulo !== 'YES') {
        throw new Error('Revisá la columna existente ' + tabla + '.' + columna);
      }
    }
    for (const [tabla, columna] of pendientes) {
      await db.execute('ALTER TABLE ' + tabla + ' ADD COLUMN ' + columna + ' VARCHAR(255) NULL');
      console.log('Columna agregada', tabla + '.' + columna);
    }
    console.log('Historial listo en la base local', url.pathname.slice(1));
  } finally {
    await orm.close(true);
  }
}
actualizar().catch(error => {
  console.error('No se completó la migración local.', error.message.replace(/mysql:\/\/[^\s]+/gi, '[conexión]'));
  process.exitCode = 1;
});

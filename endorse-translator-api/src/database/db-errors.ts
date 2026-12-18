import { QueryFailedError } from 'typeorm';

/** Código de PostgreSQL para violación de restricción única. */
const PG_UNIQUE_VIOLATION = '23505';

/**
 * Indica si el error es una violación de índice único, en los dos motores que usa
 * el servicio (PostgreSQL en producción, SQLite/sql.js en desarrollo y pruebas).
 * Sirve para atrapar solo ese error y relanzar cualquier otro.
 */
export function isDuplicateKeyError(error: unknown): boolean {
  if (!(error instanceof QueryFailedError)) return false;
  const driverError: unknown = error.driverError;
  const code = typeof driverError === 'object' && driverError !== null ? Reflect.get(driverError, 'code') : undefined;
  return code === PG_UNIQUE_VIOLATION || /UNIQUE constraint failed/i.test(error.message);
}

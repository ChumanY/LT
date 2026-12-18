import { QueryFailedError } from 'typeorm';
import { isDuplicateKeyError } from '../../src/database/db-errors';
import { FixedWindowRateLimiter } from '../../src/plugins/rate-limit.plugin';

describe('FixedWindowRateLimiter', () => {
  it('permite hasta el límite y luego indica cuántos segundos esperar', () => {
    let now = 0;
    const limiter = new FixedWindowRateLimiter(2, 60_000, () => now);

    expect(limiter.hit('ip')).toBeNull();
    expect(limiter.hit('ip')).toBeNull();
    now = 15_000;
    expect(limiter.hit('ip')).toBe(45);
  });

  it('reinicia el conteo cuando termina la ventana', () => {
    let now = 0;
    const limiter = new FixedWindowRateLimiter(1, 60_000, () => now);

    expect(limiter.hit('ip')).toBeNull();
    expect(limiter.hit('ip')).not.toBeNull();
    now = 60_000;
    expect(limiter.hit('ip')).toBeNull();
  });

  it('cuenta cada clave por separado', () => {
    const limiter = new FixedWindowRateLimiter(1, 60_000, () => 0);

    expect(limiter.hit('a')).toBeNull();
    expect(limiter.hit('b')).toBeNull();
    expect(limiter.hit('a')).not.toBeNull();
  });
});

describe('isDuplicateKeyError', () => {
  const queryError = (message: string, driverError: object) =>
    new QueryFailedError('INSERT ...', [], Object.assign(new Error(message), driverError));

  it('reconoce la violación de índice único de PostgreSQL (23505)', () => {
    expect(isDuplicateKeyError(queryError('duplicate key value', { code: '23505' }))).toBe(true);
  });

  it('reconoce la violación de índice único de SQLite', () => {
    expect(isDuplicateKeyError(queryError('UNIQUE constraint failed: endorsement_template.version', {}))).toBe(true);
  });

  it('no confunde otros errores de BD ni errores comunes', () => {
    expect(isDuplicateKeyError(queryError('relation does not exist', { code: '42P01' }))).toBe(false);
    expect(isDuplicateKeyError(new Error('UNIQUE constraint failed'))).toBe(false);
    expect(isDuplicateKeyError(null)).toBe(false);
  });
});

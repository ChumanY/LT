import Boom from '@hapi/boom';
import type { Plugin, Request, ResponseToolkit } from '@hapi/hapi';

declare module '@hapi/hapi' {
  interface PluginSpecificConfiguration {
    /** Activa el límite de intentos por IP en la ruta. */
    rateLimit?: boolean;
  }
}

const MAX_TRACKED_KEYS = 10_000;

interface Window {
  count: number;
  startedAt: number;
}

/**
 * Límite de intentos por ventana fija de tiempo, en memoria del proceso.
 *
 * Es una defensa básica contra la prueba masiva de secretos en el endpoint de
 * token. Con varias instancias el límite es por instancia; en producción la
 * protección principal es el rate limiting del WAF (Cloud Armor) delante del API.
 */
export class FixedWindowRateLimiter {
  private readonly windows = new Map<string, Window>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * Registra un intento para `key`.
   * @returns `null` si está permitido; si no, los segundos que faltan para que se libere.
   */
  hit(key: string): number | null {
    const now = this.now();
    const current = this.windows.get(key);

    if (!current || now - current.startedAt >= this.windowMs) {
      this.evictExpired(now);
      this.windows.set(key, { count: 1, startedAt: now });
      return null;
    }

    current.count += 1;
    if (current.count <= this.limit) return null;
    return Math.max(1, Math.ceil((current.startedAt + this.windowMs - now) / 1000));
  }

  private evictExpired(now: number): void {
    if (this.windows.size < MAX_TRACKED_KEYS) return;
    for (const [key, window] of this.windows) {
      if (now - window.startedAt >= this.windowMs) this.windows.delete(key);
    }
  }
}

/**
 * IP del cliente. Detrás de Cloud Run el proxy de Google agrega la IP real al final
 * de `X-Forwarded-For`; las entradas anteriores las puede escribir el propio
 * cliente, por eso se toma la última y no la primera.
 */
export function clientIp(request: Request): string {
  const forwarded = request.headers['x-forwarded-for'];
  const hops = typeof forwarded === 'string' ? forwarded.split(',').map((h) => h.trim()).filter(Boolean) : [];
  return hops.at(-1) ?? request.info.remoteAddress;
}

export interface RateLimitOptions {
  /** Intentos permitidos por ventana y por IP. */
  limit: number;
  windowMs: number;
}

/**
 * Aplica el límite a las rutas que declaran `options.plugins.rateLimit = true`.
 * Al superarlo responde 429 con `Retry-After`.
 */
export const rateLimitPlugin: Plugin<RateLimitOptions> = {
  name: 'rate-limit',
  register: (server, options) => {
    const limiter = new FixedWindowRateLimiter(options.limit, options.windowMs);

    server.ext('onPreAuth', (request: Request, h: ResponseToolkit) => {
      if (request.route.settings.plugins?.rateLimit !== true) return h.continue;

      const retryAfter = limiter.hit(`${request.route.path}|${clientIp(request)}`);
      if (retryAfter === null) return h.continue;

      const error = Boom.tooManyRequests('Demasiados intentos. Espere antes de reintentar.');
      (error.output.payload as Record<string, unknown>).code = 'TOO_MANY_REQUESTS';
      error.output.headers['Retry-After'] = String(retryAfter);
      throw error;
    });
  },
};

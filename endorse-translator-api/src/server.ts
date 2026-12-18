import Hapi, { Server } from '@hapi/hapi';
import Joi from 'joi';
import type { DataSource } from 'typeorm';
import type { AppConfig } from './config/env';
import { buildControllers } from './container';
import { authPlugin } from './plugins/auth.plugin';
import { errorPlugin } from './plugins/error.plugin';
import { rateLimitPlugin } from './plugins/rate-limit.plugin';
import { registerSwagger } from './plugins/swagger.plugin';
import type { TemplateRepository } from './repositories/template.repository';
import { healthRoutes } from './routes/health.routes';
import { v1Routes } from './routes/v1';

export interface CreateServerOptions {
  swagger?: boolean;
  templateRepository?: TemplateRepository;
}

export async function createServer(
  config: AppConfig,
  dataSource: DataSource,
  options: CreateServerOptions = {},
): Promise<Server> {
  const server = Hapi.server({
    host: config.host,
    port: config.port,
    // Los errores se registran como JSON estructurado en el plugin de errores;
    // se desactiva el log de depuración de Hapi para no duplicarlos.
    debug: false,
    routes: {
      cors: { origin: config.corsOrigins, credentials: false, exposedHeaders: ['X-Template-Id', 'X-Template-Version'] },
      security: { hsts: true, xframe: 'deny', noSniff: true, referrer: 'no-referrer' },
      validate: {
        // Devuelve los detalles de validación de Joi al cliente (400) en formato uniforme.
        failAction: async (_request, _h, err) => {
          const boom = err as unknown as { output: { payload: Record<string, unknown> }; details?: unknown[] };
          const joiDetails = (err as unknown as { details?: { message: string; path: unknown[] }[] }).details;
          boom.output.payload.code = 'INVALID_PAYLOAD';
          if (joiDetails) {
            boom.output.payload.details = joiDetails.map((d) => ({ message: d.message, path: d.path.join('.') }));
          }
          throw err;
        },
        options: { abortEarly: false },
      },
    },
  });

  server.validator(Joi);
  await server.register({ plugin: authPlugin, options: config.jwt });
  await server.register(errorPlugin);
  await server.register({
    plugin: rateLimitPlugin,
    options: { limit: config.authRateLimitPerMinute, windowMs: 60_000 },
  });
  if (options.swagger !== false) await registerSwagger(server);

  const controllers = buildControllers(config, dataSource, { templateRepository: options.templateRepository });
  server.route([...healthRoutes(dataSource), ...v1Routes(controllers)]);
  return server;
}

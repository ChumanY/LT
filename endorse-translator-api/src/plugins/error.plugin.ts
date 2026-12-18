import Boom from '@hapi/boom';
import type { Plugin, Request, ResponseToolkit } from '@hapi/hapi';
import {
  DomainError,
  EndorsementValidationError,
  InvalidCredentialsError,
  TemplateConfigurationError,
  TemplateNotFoundError,
  TemplateVersionConflictError,
} from '../entities/errors';
import { logError } from '../logger';

type BoomWithCode = Boom.Boom & { output: { payload: Record<string, unknown> } };

/** Traduce errores de dominio a respuestas HTTP con un formato uniforme { statusCode, error, message, code, details }. */
export function toBoom(error: DomainError): Boom.Boom {
  let boom: BoomWithCode;
  let details: unknown[] | undefined;

  if (error instanceof TemplateNotFoundError) {
    boom = Boom.notFound(error.message) as BoomWithCode;
    details = [{ producto: error.productCode, tipoEndoso: error.endorsementTypeCode }];
  } else if (error instanceof EndorsementValidationError) {
    boom = Boom.badData(error.message) as BoomWithCode;
    details = error.issues;
  } else if (error instanceof TemplateVersionConflictError) {
    boom = Boom.conflict(error.message) as BoomWithCode;
  } else if (error instanceof InvalidCredentialsError) {
    boom = Boom.unauthorized(error.message) as BoomWithCode;
  } else if (error instanceof TemplateConfigurationError) {
    // Al crear plantillas es un error del cliente; al traducir, de configuración (500).
    boom = Boom.badRequest(error.message) as BoomWithCode;
  } else {
    boom = Boom.badImplementation(error.message) as BoomWithCode;
  }

  boom.output.payload.code = error.code;
  if (details) boom.output.payload.details = details;
  return boom;
}

export const errorPlugin: Plugin<void> = {
  name: 'app-errors',
  register: (server) => {
    server.ext('onPreResponse', (request: Request, h: ResponseToolkit) => {
      const response = request.response;
      if (!Boom.isBoom(response)) return h.continue;

      // Hapi "boomifica" el error lanzado por el handler conservando la instancia original.
      const original: unknown = response;
      if (original instanceof DomainError) {
        const boom = toBoom(original);
        if (original instanceof TemplateConfigurationError && request.path.endsWith('/endorse/translate')) {
          const internal = Boom.badImplementation(original.message) as BoomWithCode;
          internal.output.payload.code = original.code;
          internal.output.payload.message = 'La plantilla configurada es inválida. Contacte al administrador.';
          logError('template_misconfigured', {
            message: original.message,
            code: original.code,
            method: request.method,
            path: request.path,
          });
          return internal;
        }
        return boom;
      }

      const payload = (response as BoomWithCode).output.payload;
      if (!payload.code) {
        payload.code = response.isServer ? 'INTERNAL_ERROR' : `HTTP_${response.output.statusCode}`;
      }
      if (response.isServer) {
        logError('unhandled_error', {
          message: response.message,
          name: response.name,
          stack: response.stack,
          method: request.method,
          path: request.path,
        });
      }
      return h.continue;
    });
  },
};

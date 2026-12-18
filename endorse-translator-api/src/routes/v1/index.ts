import type { ServerRoute } from '@hapi/hapi';
import type { AuthController } from '../../controllers/auth.controller';
import type { EndorsementController } from '../../controllers/endorsement.controller';
import type { TemplateController } from '../../controllers/template.controller';
import {
  coreEndorsementSchema,
  createTemplateSchema,
  errorSchema,
  flatEndorsementSchema,
  templateKeyParams,
  tokenRequestSchema,
  tokenResponseSchema,
} from './schemas';

export const API_V1_PREFIX = '/api/v1';

export interface V1Controllers {
  auth: AuthController;
  endorsement: EndorsementController;
  template: TemplateController;
}

const errorResponses = {
  400: { description: 'Payload inválido', schema: errorSchema },
  401: { description: 'Token ausente o inválido', schema: errorSchema },
  403: { description: 'Scope insuficiente', schema: errorSchema },
};

export function v1Routes(c: V1Controllers): ServerRoute[] {
  return [
    {
      method: 'POST',
      path: `${API_V1_PREFIX}/auth/token`,
      handler: c.auth.token,
      options: {
        auth: false,
        tags: ['api', 'auth'],
        description: 'Obtiene un JWT (client credentials)',
        notes: 'Limitado por IP (AUTH_RATE_LIMIT_PER_MINUTE, por defecto 10/min): al superarlo responde 429 con Retry-After.',
        validate: { payload: tokenRequestSchema },
        response: { status: { 200: tokenResponseSchema } },
        plugins: { rateLimit: true },
      },
    },
    {
      method: 'POST',
      path: `${API_V1_PREFIX}/endorse/translate`,
      handler: c.endorsement.translate,
      options: {
        auth: { scope: ['endorse:translate'] },
        tags: ['api', 'endorse'],
        description: 'Traduce un JSON plano de endoso al JSON estructurado del core',
        notes: 'La plantilla se resuelve por (producto, tipoEndoso). Headers X-Template-Id / X-Template-Version.',
        validate: { payload: flatEndorsementSchema },
        plugins: {
          'hapi-swagger': {
            responses: {
              200: { description: 'JSON listo para el core', schema: coreEndorsementSchema },
              ...errorResponses,
              404: { description: 'No hay plantilla para producto/tipo de endoso', schema: errorSchema },
              422: { description: 'Campos faltantes o con tipo inválido según la plantilla', schema: errorSchema },
            },
          },
        },
      },
    },
    {
      method: 'GET',
      path: `${API_V1_PREFIX}/templates`,
      handler: c.template.list,
      options: {
        auth: { scope: ['templates:read'] },
        tags: ['api', 'templates'],
        description: 'Lista las plantillas vigentes (producto / tipo de endoso)',
      },
    },
    {
      method: 'GET',
      path: `${API_V1_PREFIX}/templates/{productCode}/{endorsementTypeCode}`,
      handler: c.template.getActive,
      options: {
        auth: { scope: ['templates:read'] },
        tags: ['api', 'templates'],
        description: 'Detalle de la plantilla vigente y campos de entrada esperados',
        validate: { params: templateKeyParams },
      },
    },
    {
      method: 'POST',
      path: `${API_V1_PREFIX}/templates`,
      handler: c.template.create,
      options: {
        auth: { scope: ['templates:write'] },
        tags: ['api', 'templates'],
        description: 'Crea una nueva versión de plantilla (nuevo producto / tipo de endoso sin desplegar código)',
        notes: 'Responde 409 TEMPLATE_VERSION_CONFLICT si otra solicitud creó la misma versión al mismo tiempo.',
        validate: { payload: createTemplateSchema },
      },
    },
  ];
}

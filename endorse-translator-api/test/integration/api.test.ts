import type { Server } from '@hapi/hapi';
import type { DataSource } from 'typeorm';
import { loadConfig } from '../../src/config/env';
import { createDataSource, initializeDatabase } from '../../src/database/data-source';
import { createServer } from '../../src/server';
import { RUMBO_CAMBIO_FRECUENCIA } from '../../src/database/seeds/templates.seed';
import { TemplateMapper } from '../../src/mappers/template.mapper';
import { RUMBO_EXPECTED_OUTPUT, RUMBO_INPUT } from '../fixtures/rumbo-example';

interface ErrorBody {
  code: string;
  details: { path?: string; field?: string }[];
}

interface CoreBody {
  currency: { description: string };
  riskUnitEntities: { plansEntity: { description: string } }[];
  eventEntity: { dynamicData: { etiqueta: string }[] };
  eventAppliedEntities: unknown[];
}

interface TemplateBody {
  productCode: string;
  endorsementTypeCode: string;
  version: number;
}

/** Cuerpo de la respuesta con el tipo que el test espera. */
const bodyOf = <T>(res: { result?: unknown }): T => res.result as T;

/**
 * Prueba de integración: servidor Hapi real + BD SQLite en memoria creada con las
 * mismas migraciones y seed que producción.
 */
describe('API v1 (integración)', () => {
  let server: Server;
  let dataSource: DataSource;
  let token: string;

  const config = loadConfig({
    NODE_ENV: 'test',
    DB_TYPE: 'sqljs',
    TEMPLATE_CACHE_TTL_SECONDS: '0',
    AUTH_CLIENTS: JSON.stringify([
      { clientId: 'full', clientSecret: 'full-secret', scopes: ['endorse:translate', 'templates:read', 'templates:write'] },
      { clientId: 'reader', clientSecret: 'reader-secret', scopes: ['templates:read'] },
    ]),
  });

  const getToken = async (clientId: string, clientSecret: string) => {
    const res = await server.inject({ method: 'POST', url: '/api/v1/auth/token', payload: { clientId, clientSecret } });
    return (res.result as { accessToken: string }).accessToken;
  };

  const translate = (payload: object, bearer = token) =>
    server.inject({
      method: 'POST',
      url: '/api/v1/endorse/translate',
      payload,
      headers: { authorization: `Bearer ${bearer}` },
    });

  beforeAll(async () => {
    dataSource = await initializeDatabase(createDataSource(config.database));
    server = await createServer(config, dataSource, { swagger: false });
    await server.initialize();
    token = await getToken('full', 'full-secret');
  });

  afterAll(async () => {
    await server.stop();
    await dataSource.destroy();
  });

  it('GET /health responde UP', async () => {
    const res = await server.inject('/health');
    expect(res.statusCode).toBe(200);
    expect(res.result).toEqual({ status: 'UP', database: 'UP' });
  });

  describe('POST /api/v1/endorse/translate', () => {
    it('traduce el ejemplo del enunciado leyendo la plantilla desde la BD', async () => {
      const res = await translate(RUMBO_INPUT);
      expect(res.statusCode).toBe(200);
      expect(res.payload).toBe(JSON.stringify(RUMBO_EXPECTED_OUTPUT));
      expect(res.headers['x-template-version']).toBe('1');
    });

    it('usa otra plantilla para otro producto (distinto orden, etiquetas, defaults y eventos)', async () => {
      const res = await translate({
        policyNumber: '0859834',
        idEnvio: 10,
        frecuencia: 'Semestral',
        producto: 'VidaEntera',
        tipoEndoso: 'CambioFrecuencia',
        fechaSolicitud: '2025-08-27',
        fechaEfectiva: '2025-09-01',
      });
      expect(res.statusCode).toBe(200);
      const body = bodyOf<CoreBody>(res);
      expect(body.currency.description).toBe('Dólar Americano');
      expect(body.riskUnitEntities[0].plansEntity.description).toBe('PlanVidaEntera');
      expect(body.eventEntity.dynamicData.map((d) => d.etiqueta)).toEqual([
        'ProductosVida',
        'NumeroPolizaEndoso',
        'NombreUsuario',
        'TipoEndosoPol',
        'ResponsableAtencion',
        'EndosoModifPrima',
        'EndososSimplesSACVidaEntera',
        'FechaSolicitud',
        'FechaEfectiva',
      ]);
      expect(body.eventAppliedEntities).toHaveLength(3);
    });

    it('401 sin token', async () => {
      const res = await server.inject({ method: 'POST', url: '/api/v1/endorse/translate', payload: RUMBO_INPUT });
      expect(res.statusCode).toBe(401);
    });

    it('401 con token manipulado', async () => {
      const res = await translate(RUMBO_INPUT, `${token}x`);
      expect(res.statusCode).toBe(401);
    });

    it('403 si el token no tiene el scope endorse:translate', async () => {
      const res = await translate(RUMBO_INPUT, await getToken('reader', 'reader-secret'));
      expect(res.statusCode).toBe(403);
    });

    it('400 si faltan producto/tipoEndoso o el JSON no es plano', async () => {
      const res = await translate({ policyNumber: '1', nested: { a: 1 } });
      expect(res.statusCode).toBe(400);
      const body = bodyOf<ErrorBody>(res);
      expect(body.code).toBe('INVALID_PAYLOAD');
      expect(body.details.map((d) => d.path)).toEqual(expect.arrayContaining(['producto', 'tipoEndoso', 'nested']));
    });

    it('404 si no existe plantilla para producto/tipo', async () => {
      const res = await translate({ ...RUMBO_INPUT, tipoEndoso: 'CambioInexistente' });
      expect(res.statusCode).toBe(404);
      expect(bodyOf<ErrorBody>(res).code).toBe('TEMPLATE_NOT_FOUND');
    });

    it('422 con el detalle de campos faltantes según la plantilla', async () => {
      const { usuario: _u, fechaCliente: _f, ...input } = RUMBO_INPUT;
      const res = await translate(input);
      expect(res.statusCode).toBe(422);
      const body = bodyOf<ErrorBody>(res);
      expect(body.code).toBe('ENDORSEMENT_VALIDATION_FAILED');
      expect(body.details.map((d) => d.field)).toEqual(['usuario', 'fechaCliente']);
    });
  });

  describe('/api/v1/templates', () => {
    it('lista las plantillas vigentes', async () => {
      const res = await server.inject({ url: '/api/v1/templates', headers: { authorization: `Bearer ${token}` } });
      expect(res.statusCode).toBe(200);
      expect(bodyOf<TemplateBody[]>(res).map((t) => `${t.productCode}/${t.endorsementTypeCode}`)).toEqual([
        'Rumbo/CambioFrecuencia',
        'VidaEntera/CambioFrecuencia',
      ]);
    });

    it('alta de un NUEVO producto/tipo de endoso sin tocar código y uso inmediato', async () => {
      const create = await server.inject({
        method: 'POST',
        url: '/api/v1/templates',
        headers: { authorization: `Bearer ${token}` },
        payload: {
          productCode: 'Renta360',
          endorsementTypeCode: 'CambioMoneda',
          fields: [
            { position: 1, targetPath: 'policyNumber', sourceField: 'policyNumber', isRequired: true },
            { position: 2, targetPath: 'currency.description', sourceField: 'moneda', isRequired: true },
            { position: 3, targetPath: 'eventEntity.description', defaultValue: 'SolicitarEndoso' },
            { position: 4, targetPath: 'eventEntity.dynamicData', fieldKind: 'DYNAMIC_DATA' },
            { position: 5, targetPath: 'eventAppliedEntities', fieldKind: 'APPLIED_EVENTS' },
          ],
          dynamicData: [
            { position: 1, label: 'MonedaNueva', sourceField: 'moneda', isRequired: true },
            { position: 2, label: 'Canal', defaultValue: 'WEB' },
          ],
          appliedEvents: [{ orderEvent: 1, description: 'SolicitarEndoso' }],
        },
      });
      expect(create.statusCode).toBe(201);
      expect(bodyOf<TemplateBody>(create).version).toBe(1);

      const res = await translate({ producto: 'Renta360', tipoEndoso: 'CambioMoneda', policyNumber: '99', moneda: 'USD' });
      expect(res.statusCode).toBe(200);
      expect(res.result).toEqual({
        policyNumber: '99',
        currency: { description: 'USD' },
        eventEntity: {
          description: 'SolicitarEndoso',
          dynamicData: [
            { etiqueta: 'MonedaNueva', value: 'USD' },
            { etiqueta: 'Canal', value: 'WEB' },
          ],
        },
        eventAppliedEntities: [{ description: 'SolicitarEndoso', orderEvent: 1 }],
      });
    });

    it('versiona plantillas: una nueva versión reemplaza a la vigente', async () => {
      const v2 = {
        ...RUMBO_CAMBIO_FRECUENCIA,
        appliedEvents: [...RUMBO_CAMBIO_FRECUENCIA.appliedEvents, { orderEvent: 3, description: 'NotificarCliente' }],
      };
      const create = await server.inject({
        method: 'POST',
        url: '/api/v1/templates',
        headers: { authorization: `Bearer ${token}` },
        payload: v2,
      });
      expect(create.statusCode).toBe(201);
      expect(bodyOf<TemplateBody>(create).version).toBe(2);

      const res = await translate(RUMBO_INPUT);
      expect(res.headers['x-template-version']).toBe('2');
      expect(bodyOf<CoreBody>(res).eventAppliedEntities).toHaveLength(3);
    });

    it('409 si otra solicitud creó la misma versión al mismo tiempo (sin dejar datos a medias)', async () => {
      // Simula la intercalación: entre leer la versión máxima y guardar, otra
      // solicitud ya tomó ese número. Se fuerza el cálculo a una versión existente.
      const toModel = TemplateMapper.toModel;
      const spy = jest
        .spyOn(TemplateMapper, 'toModel')
        .mockImplementationOnce((command) => toModel.call(TemplateMapper, command, 2));

      const res = await server.inject({
        method: 'POST',
        url: '/api/v1/templates',
        headers: { authorization: `Bearer ${token}` },
        payload: RUMBO_CAMBIO_FRECUENCIA,
      });
      spy.mockRestore();

      expect(res.statusCode).toBe(409);
      expect(bodyOf<ErrorBody>(res).code).toBe('TEMPLATE_VERSION_CONFLICT');
      // La versión vigente sigue siendo la 2 y la traducción no cambia.
      const translated = await translate(RUMBO_INPUT);
      expect(translated.headers['x-template-version']).toBe('2');
      expect(bodyOf<CoreBody>(translated).eventAppliedEntities).toHaveLength(3);
    });

    it('rechaza plantillas mal formadas (400)', async () => {
      const res = await server.inject({
        method: 'POST',
        url: '/api/v1/templates',
        headers: { authorization: `Bearer ${token}` },
        payload: {
          productCode: 'X',
          endorsementTypeCode: 'Y',
          fields: [
            { position: 1, targetPath: 'a', defaultValue: '1' },
            { position: 2, targetPath: 'a.b', defaultValue: '2' },
          ],
        },
      });
      expect(res.statusCode).toBe(400);
      expect(bodyOf<ErrorBody>(res).code).toBe('TEMPLATE_MISCONFIGURED');
    });

    it('403 al crear sin scope templates:write', async () => {
      const res = await server.inject({
        method: 'POST',
        url: '/api/v1/templates',
        headers: { authorization: `Bearer ${await getToken('reader', 'reader-secret')}` },
        payload: RUMBO_CAMBIO_FRECUENCIA,
      });
      expect(res.statusCode).toBe(403);
    });
  });

  it('publica la documentación OpenAPI (/docs y /swagger.json) sin token', async () => {
    const withDocs = await createServer(config, dataSource);
    await withDocs.initialize();
    const json = await withDocs.inject('/swagger.json');
    expect(json.statusCode).toBe(200);
    const spec = json.result as { swagger: string; paths: Record<string, unknown> };
    expect(spec.swagger).toBe('2.0');
    expect(Object.keys(spec.paths)).toEqual(
      expect.arrayContaining(['/api/v1/endorse/translate', '/api/v1/templates', '/api/v1/auth/token']),
    );
    expect((await withDocs.inject('/docs')).statusCode).toBe(200);
    await withDocs.stop();
  });

  it('401 con credenciales inválidas en /auth/token', async () => {
    const res = await server.inject({
      method: 'POST',
      url: '/api/v1/auth/token',
      payload: { clientId: 'full', clientSecret: 'nope' },
    });
    expect(res.statusCode).toBe(401);
    expect(bodyOf<ErrorBody>(res).code).toBe('INVALID_CREDENTIALS');
  });

  it('429 al superar el límite de intentos por IP en /auth/token', async () => {
    const limited = await createServer({ ...config, authRateLimitPerMinute: 2 }, dataSource, { swagger: false });
    await limited.initialize();
    const attempt = (ip: string) =>
      limited.inject({
        method: 'POST',
        url: '/api/v1/auth/token',
        payload: { clientId: 'full', clientSecret: 'nope' },
        // El cliente puede escribir entradas falsas al inicio; cuenta la última (la del proxy).
        headers: { 'x-forwarded-for': `1.1.1.1, ${ip}` },
      });

    expect((await attempt('10.0.0.1')).statusCode).toBe(401);
    expect((await attempt('10.0.0.1')).statusCode).toBe(401);
    const blocked = await attempt('10.0.0.1');
    expect(blocked.statusCode).toBe(429);
    expect(bodyOf<ErrorBody>(blocked).code).toBe('TOO_MANY_REQUESTS');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    // Otra IP no se ve afectada.
    expect((await attempt('10.0.0.2')).statusCode).toBe(401);
    await limited.stop();
  });
});

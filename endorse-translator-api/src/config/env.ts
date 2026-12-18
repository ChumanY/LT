export type DatabaseType = 'postgres' | 'sqljs';

export interface AuthClient {
  clientId: string;
  clientSecret: string;
  scopes: string[];
}

export interface AppConfig {
  env: string;
  host: string;
  port: number;
  corsOrigins: string[];
  database: {
    type: DatabaseType;
    url?: string;
    ssl: boolean;
    logging: boolean;
  };
  jwt: {
    secret: string;
    issuer: string;
    audience: string;
    ttlSeconds: number;
  };
  authClients: AuthClient[];
  /** Intentos por minuto y por IP permitidos en POST /auth/token. */
  authRateLimitPerMinute: number;
  templateCacheTtlMs: number;
}

const DEV_JWT_SECRET = 'dev-only-secret-change-me-please-32chars!!';

const DEV_CLIENTS: AuthClient[] = [
  {
    clientId: 'evolution-frontend',
    clientSecret: 'evolution-frontend-secret',
    scopes: ['endorse:translate', 'templates:read', 'templates:write', 'routes:compute'],
  },
];

function parseClients(raw: string | undefined, isProduction: boolean): AuthClient[] {
  if (!raw) {
    if (isProduction) throw new Error('AUTH_CLIENTS is required in production');
    return DEV_CLIENTS;
  }
  const parsed = JSON.parse(raw) as AuthClient[];
  if (!Array.isArray(parsed) || parsed.some((c) => !c.clientId || !c.clientSecret)) {
    throw new Error('AUTH_CLIENTS must be a JSON array of {clientId, clientSecret, scopes}');
  }
  return parsed.map((c) => ({ ...c, scopes: c.scopes ?? [] }));
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = env.NODE_ENV ?? 'development';
  const isProduction = nodeEnv === 'production';

  const jwtSecret = env.JWT_SECRET ?? (isProduction ? '' : DEV_JWT_SECRET);
  if (jwtSecret.length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters long');
  }

  const dbType = (env.DB_TYPE ?? 'sqljs') as DatabaseType;
  if (!['postgres', 'sqljs'].includes(dbType)) {
    throw new Error(`Unsupported DB_TYPE "${dbType}"`);
  }
  if (dbType === 'postgres' && !env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required when DB_TYPE=postgres');
  }

  return {
    env: nodeEnv,
    host: env.HOST ?? '0.0.0.0',
    port: Number(env.PORT ?? 3000),
    corsOrigins: (env.CORS_ORIGINS ?? '*').split(',').map((o) => o.trim()),
    database: {
      type: dbType,
      url: env.DATABASE_URL,
      ssl: env.DB_SSL === 'true',
      logging: env.DB_LOGGING === 'true',
    },
    jwt: {
      secret: jwtSecret,
      issuer: env.JWT_ISSUER ?? 'interseguro-evolution-auth',
      audience: env.JWT_AUDIENCE ?? 'interseguro-evolution-apis',
      ttlSeconds: Number(env.JWT_TTL_SECONDS ?? 3600),
    },
    authClients: parseClients(env.AUTH_CLIENTS, isProduction),
    authRateLimitPerMinute: Number(env.AUTH_RATE_LIMIT_PER_MINUTE ?? 10),
    templateCacheTtlMs: Number(env.TEMPLATE_CACHE_TTL_SECONDS ?? 60) * 1000,
  };
}

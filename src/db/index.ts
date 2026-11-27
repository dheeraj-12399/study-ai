import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool, PoolConfig } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
  var _postgresConfigMeta: DatabaseConfigResolution | undefined;
}

export type DatabaseErrorCategory =
  | 'config_missing'
  | 'connection_refused'
  | 'connection_timeout'
  | 'dns_not_found'
  | 'ssl_error'
  | 'auth_failed'
  | 'database_not_found'
  | 'missing_table'
  | 'missing_column'
  | 'unique_violation'
  | 'connection_dropped'
  | 'unknown_db_error';

export interface ClassifiedDatabaseError {
  category: DatabaseErrorCategory;
  code: string;
  httpStatus: number;
  publicMessage: string;
  technicalDetail: string;
}

export interface DatabaseConfigResolution {
  configured: boolean;
  source: 'database_url' | 'sql_env' | 'none';
  sslEnabled: boolean;
  configIssue?: string;
  poolConfig?: PoolConfig;
}

function cleanEnvValue(val: string | undefined): string {
  if (!val) return '';
  const trimmed = val.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function isLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === 'localhost' || lower === '127.0.0.1' || lower === '::1';
}

function isTruthyEnvFlag(val: string): boolean {
  return ['true', '1', 'yes', 'require'].includes(val);
}

function isFalsyEnvFlag(val: string): boolean {
  return ['false', '0', 'no', 'disable'].includes(val);
}

function resolveSslForUrl(
  parsedUrl: URL,
  env: Record<string, string | undefined>
): { ssl: false | { rejectUnauthorized: boolean }; sanitizedUrl: string } {
  const sslModeParam = parsedUrl.searchParams.get('sslmode')?.toLowerCase();
  const dbSslEnv = cleanEnvValue(env.DB_SSL).toLowerCase();
  const pgSslModeEnv = cleanEnvValue(env.PGSSLMODE).toLowerCase();
  const rejectUnauthorized = cleanEnvValue(env.DB_SSL_REJECT_UNAUTHORIZED).toLowerCase() === 'true';

  const hostname = parsedUrl.hostname.toLowerCase();
  const explicitlyDisabled =
    isFalsyEnvFlag(dbSslEnv) || pgSslModeEnv === 'disable' || sslModeParam === 'disable';
  const explicitlyEnabled =
    isTruthyEnvFlag(dbSslEnv) ||
    ['require', 'verify-ca', 'verify-full', 'prefer', 'no-verify'].includes(pgSslModeEnv) ||
    ['require', 'verify-ca', 'verify-full', 'prefer', 'no-verify'].includes(sslModeParam || '');

  // Hosted Postgres providers (Render external, Supabase, Neon, RDS) have dotted hostnames and require TLS.
  const isRemoteDottedHost = Boolean(hostname) && !isLoopbackHost(hostname) && hostname.includes('.');
  const shouldUseSsl = !explicitlyDisabled && (explicitlyEnabled || isRemoteDottedHost);

  if (shouldUseSsl) {
    // Strip ?sslmode=... from connectionString so pg@8 does not override rejectUnauthorized: false.
    const sanitized = new URL(parsedUrl.toString());
    sanitized.searchParams.delete('sslmode');
    return {
      ssl: { rejectUnauthorized },
      sanitizedUrl: sanitized.toString(),
    };
  }

  return {
    ssl: false,
    sanitizedUrl: parsedUrl.toString(),
  };
}

export function resolveDatabaseConfig(
  env: Record<string, string | undefined> = process.env
): DatabaseConfigResolution {
  const rawUrl =
    cleanEnvValue(env.DATABASE_URL) ||
    cleanEnvValue(env.POSTGRES_URL) ||
    cleanEnvValue(env.INTERNAL_DATABASE_URL) ||
    cleanEnvValue(env.SUPABASE_DB_URL);

  const max = Number(cleanEnvValue(env.DB_POOL_MAX)) || 10;
  const connectionTimeoutMillis = Number(cleanEnvValue(env.DB_CONNECT_TIMEOUT_MS)) || 15_000;
  const idleTimeoutMillis = Number(cleanEnvValue(env.DB_IDLE_TIMEOUT_MS)) || 10_000;

  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      if (!parsed.protocol.startsWith('postgres')) {
        return {
          configured: false,
          source: 'none',
          sslEnabled: false,
          configIssue: 'DATABASE_URL must start with postgres:// or postgresql://.',
        };
      }
      const sqlPortEnv = cleanEnvValue(env.SQL_PORT);
      if (!parsed.port && sqlPortEnv && /^\d+$/.test(sqlPortEnv)) {
        parsed.port = sqlPortEnv;
      }
      const { ssl, sanitizedUrl } = resolveSslForUrl(parsed, env);
      return {
        configured: true,
        source: 'database_url',
        sslEnabled: Boolean(ssl),
        poolConfig: {
          connectionString: sanitizedUrl,
          ssl,
          max,
          idleTimeoutMillis,
          connectionTimeoutMillis,
          keepAlive: true,
          keepAliveInitialDelayMillis: 10_000,
        },
      };
    } catch {
      return {
        configured: false,
        source: 'none',
        sslEnabled: false,
        configIssue: 'DATABASE_URL is not a valid PostgreSQL connection URI.',
      };
    }
  }

  const host = cleanEnvValue(env.SQL_HOST);
  const user = cleanEnvValue(env.SQL_USER);
  const password = cleanEnvValue(env.SQL_PASSWORD);
  const database = cleanEnvValue(env.SQL_DB_NAME);
  const portRaw = cleanEnvValue(env.SQL_PORT);
  const port = portRaw ? Number(portRaw) || 5432 : 5432;

  if (host && user && database) {
    const dbSslEnv = cleanEnvValue(env.DB_SSL).toLowerCase();
    const pgSslModeEnv = cleanEnvValue(env.PGSSLMODE).toLowerCase();
    const rejectUnauthorized =
      cleanEnvValue(env.DB_SSL_REJECT_UNAUTHORIZED).toLowerCase() === 'true';
    const sslEnabled =
      dbSslEnv === 'true' ||
      ['require', 'verify-ca', 'verify-full'].includes(pgSslModeEnv);

    return {
      configured: true,
      source: 'sql_env',
      sslEnabled,
      poolConfig: {
        host,
        port,
        user,
        password,
        database,
        ssl: sslEnabled ? { rejectUnauthorized } : false,
        max,
        idleTimeoutMillis,
        connectionTimeoutMillis,
        keepAlive: true,
        keepAliveInitialDelayMillis: 10_000,
      },
    };
  }

  return {
    configured: false,
    source: 'none',
    sslEnabled: false,
    configIssue:
      'No database connection configured. Set DATABASE_URL (or SQL_HOST, SQL_USER, SQL_PASSWORD, SQL_DB_NAME).',
  };
}

function createUnconfiguredError(message: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = 'ERR_DB_CONFIG_MISSING';
  err.name = 'DatabaseConfigError';
  return err;
}

function createUnconfiguredPool(reason: string): Pool {
  const pool = new Pool({
    host: 'unconfigured.invalid',
    max: 1,
    connectionTimeoutMillis: 50,
  });

  const rejectConfig = () => Promise.reject(createUnconfiguredError(reason));
  // Prevent pg from trying to reach localhost or invalid DNS when DB env vars are missing.
  (pool as unknown as { query: () => Promise<never> }).query = rejectConfig;
  (pool as unknown as { connect: () => Promise<never> }).connect = rejectConfig;
  return pool;
}

function extractErrorChain(err: unknown): Array<{ code: string; message: string }> {
  const items: Array<{ code: string; message: string }> = [];
  const visited = new Set<unknown>();
  let curr: unknown = err;

  while (curr && !visited.has(curr) && items.length < 8) {
    visited.add(curr);
    if (typeof curr === 'object' && curr !== null) {
      const rec = curr as { code?: unknown; errno?: unknown; message?: unknown; cause?: unknown };
      const code =
        typeof rec.code === 'string'
          ? rec.code
          : typeof rec.errno === 'string'
            ? rec.errno
            : '';
      const message = typeof rec.message === 'string' ? rec.message : String(curr);
      items.push({ code, message });
      curr = rec.cause;
    } else {
      items.push({ code: '', message: String(curr) });
      break;
    }
  }
  return items;
}

function scrubDatabaseSecrets(text: string): string {
  return text
    .replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, 'postgresql://[REDACTED]')
    .replace(/password=[^\s'"]+/gi, 'password=[REDACTED]');
}

export function classifyDatabaseError(err: unknown): ClassifiedDatabaseError {
  const chain = extractErrorChain(err);
  const allCodes = chain.map((c) => c.code.toUpperCase()).filter(Boolean);
  const combinedMsg = scrubDatabaseSecrets(chain.map((c) => c.message).join(' | '));
  const lowerMsg = combinedMsg.toLowerCase();
  const primaryCode = allCodes[0] || '';

  if (allCodes.includes('ERR_DB_CONFIG_MISSING')) {
    return {
      category: 'config_missing',
      code: 'ERR_DB_CONFIG_MISSING',
      httpStatus: 503,
      publicMessage:
        'Database connection is not configured on the server. Set DATABASE_URL and redeploy.',
      technicalDetail: combinedMsg,
    };
  }

  if (
    allCodes.some((c) => ['42P01'].includes(c)) ||
    (lowerMsg.includes('relation') && lowerMsg.includes('does not exist'))
  ) {
    return {
      category: 'missing_table',
      code: primaryCode || '42P01',
      httpStatus: 500,
      publicMessage:
        'Database schema is incomplete (missing table). Run schema initialization or migrations.',
      technicalDetail: combinedMsg,
    };
  }

  if (
    allCodes.some((c) => ['42703'].includes(c)) ||
    (lowerMsg.includes('column') && lowerMsg.includes('does not exist'))
  ) {
    return {
      category: 'missing_column',
      code: primaryCode || '42703',
      httpStatus: 500,
      publicMessage:
        'Database schema is out of date (missing column). Run schema sync or migrations.',
      technicalDetail: combinedMsg,
    };
  }

  if (allCodes.includes('23505')) {
    return {
      category: 'unique_violation',
      code: '23505',
      httpStatus: 409,
      publicMessage: 'A conflicting student profile record already exists.',
      technicalDetail: combinedMsg,
    };
  }

  if (
    allCodes.some((c) =>
      ['SELF_SIGNED_CERT_IN_CHAIN', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'CERT_HAS_EXPIRED'].includes(c)
    ) ||
    lowerMsg.includes('no pg_hba.conf entry') ||
    lowerMsg.includes('does not support ssl') ||
    lowerMsg.includes('ssl/tls') ||
    lowerMsg.includes('ssl connection')
  ) {
    const serverNoSsl = lowerMsg.includes('does not support ssl');
    return {
      category: 'ssl_error',
      code: primaryCode || 'SSL_ERROR',
      httpStatus: 503,
      publicMessage: serverNoSsl
        ? 'PostgreSQL server rejected SSL (set DB_SSL=false for internal Render database URLs).'
        : 'Database SSL/TLS connection failed (set DB_SSL=true for external Render/Supabase URLs).',
      technicalDetail: combinedMsg,
    };
  }

  if (
    allCodes.some((c) => ['28P01', '28000'].includes(c)) ||
    lowerMsg.includes('password authentication failed')
  ) {
    return {
      category: 'auth_failed',
      code: primaryCode || '28P01',
      httpStatus: 503,
      publicMessage:
        'Database authentication failed. Check PostgreSQL username and password in environment variables.',
      technicalDetail: combinedMsg,
    };
  }

  if (allCodes.includes('3D000') || (lowerMsg.includes('database') && lowerMsg.includes('does not exist'))) {
    return {
      category: 'database_not_found',
      code: primaryCode || '3D000',
      httpStatus: 503,
      publicMessage: 'Target PostgreSQL database was not found on the server.',
      technicalDetail: combinedMsg,
    };
  }

  if (allCodes.some((c) => ['ENOTFOUND', 'EAI_AGAIN'].includes(c))) {
    return {
      category: 'dns_not_found',
      code: primaryCode,
      httpStatus: 503,
      publicMessage:
        'Database host could not be resolved. Verify the DATABASE_URL hostname.',
      technicalDetail: combinedMsg,
    };
  }

  if (allCodes.includes('ECONNREFUSED')) {
    return {
      category: 'connection_refused',
      code: 'ECONNREFUSED',
      httpStatus: 503,
      publicMessage:
        'Database connection refused. Confirm PostgreSQL is running and accepting connections.',
      technicalDetail: combinedMsg,
    };
  }

  if (
    allCodes.some((c) => ['ETIMEDOUT', 'ECONNABORTED'].includes(c)) ||
    lowerMsg.includes('timeout exceeded when trying to connect') ||
    lowerMsg.includes('connection terminated due to connection timeout')
  ) {
    return {
      category: 'connection_timeout',
      code: primaryCode || 'ETIMEDOUT',
      httpStatus: 503,
      publicMessage:
        'Database connection timed out. Please retry in a moment.',
      technicalDetail: combinedMsg,
    };
  }

  if (
    allCodes.some((c) => ['57P01', '57P02', '57P03', 'ECONNRESET', 'EPIPE'].includes(c)) ||
    lowerMsg.includes('connection terminated unexpectedly')
  ) {
    return {
      category: 'connection_dropped',
      code: primaryCode || 'CONNECTION_DROPPED',
      httpStatus: 503,
      publicMessage:
        'Database connection was interrupted. Please retry in a moment.',
      technicalDetail: combinedMsg,
    };
  }

  return {
    category: 'unknown_db_error',
    code: primaryCode || 'DB_ERROR',
    httpStatus: 503,
    publicMessage: 'Database temporarily unavailable. Please try again in a moment.',
    technicalDetail: combinedMsg,
  };
}

export const createPool = () => {
  if (!global._postgresPool) {
    const resolved = resolveDatabaseConfig(process.env);
    global._postgresConfigMeta = resolved;

    if (!resolved.configured || !resolved.poolConfig) {
      console.warn(
        `Database pool initialized without configuration (${resolved.configIssue || 'missing env'})`
      );
      global._postgresPool = createUnconfiguredPool(
        resolved.configIssue || 'Database connection is not configured.'
      );
    } else {
      let loggedInitialConnect = false;
      global._postgresPool = new Pool(resolved.poolConfig);
      global._postgresPool.on('connect', () => {
        if (!loggedInitialConnect) {
          loggedInitialConnect = true;
          console.log(
            `[db] PostgreSQL pool connected (source=${resolved.source}, ssl=${resolved.sslEnabled})`
          );
        }
      });
      global._postgresPool.on('error', (err: Error & { code?: string }) => {
        const classified = classifyDatabaseError(err);
        console.warn(
          `[db] Idle SQL pool client error (${classified.category}/${classified.code}): ${scrubDatabaseSecrets(err?.message || 'disconnect')}`
        );
      });
    }
  }
  return global._postgresPool;
};

const pool = createPool();

export const db = drizzle(pool, { schema });

export function getDatabasePool(): Pool {
  return createPool();
}

export function getDatabaseDiagnostics() {
  const meta = global._postgresConfigMeta || resolveDatabaseConfig(process.env);
  return {
    configured: meta.configured,
    source: meta.source,
    sslEnabled: meta.sslEnabled,
    poolActive: Boolean(global._postgresPool),
    ...(meta.configIssue ? { configIssue: meta.configIssue } : {}),
  };
}

export async function checkDatabaseHealthDetails(): Promise<{
  ok: boolean;
  latencyMs?: number;
  errorCategory?: DatabaseErrorCategory;
  errorCode?: string;
  publicMessage?: string;
}> {
  const started = Date.now();
  try {
    await getDatabasePool().query('SELECT 1');
    return {
      ok: true,
      latencyMs: Date.now() - started,
    };
  } catch (error) {
    const classified = classifyDatabaseError(error);
    console.warn(
      `Database health check failed [${classified.category}/${classified.code}]: ${classified.technicalDetail}`
    );
    return {
      ok: false,
      latencyMs: Date.now() - started,
      errorCategory: classified.category,
      errorCode: classified.code,
      publicMessage: classified.publicMessage,
    };
  }
}

export async function checkDatabaseHealth(): Promise<boolean> {
  const details = await checkDatabaseHealthDetails();
  return details.ok;
}

export async function closeDatabasePool(): Promise<void> {
  const activePool = global._postgresPool;
  if (!activePool) return;
  try {
    await activePool.end();
  } catch (error) {
    console.warn(
      'Error closing SQL pool:',
      error instanceof Error ? error.message : String(error)
    );
  } finally {
    global._postgresPool = undefined;
    global._postgresConfigMeta = undefined;
  }
}

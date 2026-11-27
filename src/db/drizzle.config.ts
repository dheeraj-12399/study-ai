import { defineConfig } from 'drizzle-kit';
import * as dotenv from 'dotenv';

dotenv.config();

const databaseUrl = (
  process.env.DATABASE_URL ||
  process.env.POSTGRES_URL ||
  process.env.INTERNAL_DATABASE_URL ||
  process.env.SUPABASE_DB_URL ||
  ''
).trim();

function buildDbCredentials() {
  if (databaseUrl) {
    return {
      url: databaseUrl,
    };
  }

  const sqlHost = process.env.SQL_HOST;
  const sqlDbName = process.env.SQL_DB_NAME;
  const user = process.env.SQL_ADMIN_USER || process.env.SQL_USER;
  const password = process.env.SQL_ADMIN_PASSWORD || process.env.SQL_PASSWORD;
  const port = process.env.SQL_PORT ? Number(process.env.SQL_PORT) : 5432;

  if (!sqlHost || !sqlDbName || !user) {
    throw new Error(
      'Database credentials missing: set DATABASE_URL or SQL_HOST, SQL_DB_NAME, SQL_ADMIN_USER, SQL_ADMIN_PASSWORD.'
    );
  }

  return {
    host: sqlHost,
    port,
    user,
    password: password || '',
    database: sqlDbName,
    ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false,
  };
}

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['public'],
  dbCredentials: buildDbCredentials(),
  verbose: true,
});

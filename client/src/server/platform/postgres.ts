import "server-only";
import { Readable } from "node:stream";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { Client, types, type QueryResultRow } from "pg";
import { to as copyTo } from "pg-copy-streams";

export interface Database {
  rows<T extends QueryResultRow = QueryResultRow>(sql: string, values?: unknown[]): Promise<T[]>;
  one<T extends QueryResultRow = QueryResultRow>(sql: string, values?: unknown[]): Promise<T | undefined>;
  transaction<T>(run: () => Promise<T>): Promise<T>;
  copy(sql: string): ReadableStream<Uint8Array>;
}

interface ForgeBindings {
  HYPERDRIVE?: { connectionString: string };
}

export async function withDatabase<T>(run: (db: Database) => Promise<T>): Promise<T> {
  const cloudflare = (globalThis as Record<symbol, unknown>)[Symbol.for("__cloudflare-context__")];
  const binding = cloudflare ? (getCloudflareContext().env as ForgeBindings).HYPERDRIVE : undefined;
  const connectionString = binding?.connectionString ?? process.env.FORGE_DATABASE_URL;
  if (!connectionString) throw new Error("Forge database connection is not configured");
  const client = new Client({
    connectionString,
    connectionTimeoutMillis: 5000,
    types: {
      // Preserve date-only gym days and exact PostgreSQL numeric values.
      getTypeParser: (oid) => oid === 1082 || oid === 20 || oid === 1700
        ? String
        : types.getTypeParser(oid),
    },
  });
  let streaming = false;

  const db: Database = {
    async rows(sql, values) {
      return (await client.query(sql, values)).rows;
    },
    async one(sql, values) {
      return (await client.query(sql, values)).rows[0];
    },
    async transaction(action) {
      await client.query("BEGIN");
      try {
        const result = await action();
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      }
    },
    copy(sql) {
      if (streaming) throw new Error("Only one export stream can use a database connection.");
      const stream = client.query(copyTo(sql));
      streaming = true;
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        void client.end().catch(() => {});
      };
      stream.once("end", close);
      stream.once("close", close);
      stream.once("error", close);
      return Readable.toWeb(stream) as ReadableStream<Uint8Array>;
    },
  };

  try {
    await client.connect();
    return await run(db);
  } finally {
    if (!streaming) await client.end().catch(() => undefined);
  }
}

export function sqlName(identifier: string): string {
  if (!/^[a-z][a-z0-9_]*$/.test(identifier)) throw new Error("Invalid internal SQL identifier");
  return `"${identifier}"`;
}

export async function insert(db: Database, table: string, values: Record<string, unknown>): Promise<void> {
  const columns = Object.keys(values).map(sqlName);
  const placeholders = columns.map((_, i) => `$${i + 1}`);
  await db.rows(`INSERT INTO forge.${sqlName(table)} (${columns.join(",")}) VALUES (${placeholders.join(",")})`, Object.values(values));
}

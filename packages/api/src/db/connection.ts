import initSqlJs, { type Database } from "sql.js";
import { readFileSync, existsSync } from "fs";
import { dirname, join, resolve } from "path";
import { fileURLToPath } from "url";
import { createRequire } from "module";

const __dirname = dirname(fileURLToPath(import.meta.url));
const _require = createRequire(import.meta.url);

export const DB_PATH = process.env.DB_PATH
  ? resolve(process.env.DB_PATH)
  : resolve(__dirname, "../../../../database.sqlite");

function locateWasm(filename: string): string {
  const mainPath = _require.resolve("sql.js");
  return join(dirname(mainPath), filename);
}

let _db: Database | null = null;

/** Return the cached database, loading it from disk on first call. */
export async function getDatabase(): Promise<Database> {
  if (_db) return _db;

  if (!existsSync(DB_PATH)) {
    throw new Error(
      `Database not found at ${DB_PATH}. Run the pipeline to generate it.`
    );
  }

  const SQL = await initSqlJs({ locateFile: locateWasm });
  const fileBuffer = readFileSync(DB_PATH);
  _db = new SQL.Database(fileBuffer);

  console.log(`Database loaded from ${DB_PATH}`);
  return _db;
}

/** Close the cached database (useful for graceful shutdown). */
export function closeDatabase(): void {
  _db?.close();
  _db = null;
}

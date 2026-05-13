import initSqlJs, { type Database } from "sql.js";
import { readFileSync, writeFileSync, existsSync } from "fs";
import { dirname, join, resolve } from "path";
import { fileURLToPath } from "url";
import { createRequire } from "module";

const __dirname = dirname(fileURLToPath(import.meta.url));
const _require = createRequire(import.meta.url);

export const DB_PATH = process.env.DB_PATH
  ? resolve(process.env.DB_PATH)
  : resolve(__dirname, "../../../../database.sqlite");

const SCHEMA_PATH = resolve(__dirname, "../../data/schema.sql");

function locateWasm(filename: string): string {
  // sql.js resolves to its dist/sql-wasm.js; WASM lives in the same dir
  const mainPath = _require.resolve("sql.js");
  return join(dirname(mainPath), filename);
}

async function initSQL() {
  return initSqlJs({ locateFile: locateWasm });
}

/** Create a brand-new empty database and apply the schema. */
export async function createDatabase(): Promise<Database> {
  const SQL = await initSQL();
  const db = new SQL.Database();
  const schema = readFileSync(SCHEMA_PATH, "utf8");
  db.run(schema);
  return db;
}

/** Load an existing database.sqlite from disk. */
export async function loadDatabase(): Promise<Database> {
  if (!existsSync(DB_PATH)) {
    throw new Error(`Database not found at ${DB_PATH}. Run the pipeline first.`);
  }
  const SQL = await initSQL();
  const fileBuffer = readFileSync(DB_PATH);
  return new SQL.Database(fileBuffer);
}

/** Persist an in-memory sql.js database to disk. */
export function saveDatabase(db: Database): void {
  const data = db.export();
  writeFileSync(DB_PATH, Buffer.from(data));
  console.log(`Database saved → ${DB_PATH}`);
}

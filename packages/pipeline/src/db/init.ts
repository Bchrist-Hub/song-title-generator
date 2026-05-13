/**
 * Migration script: creates a fresh database.sqlite from schema.sql.
 * Safe to re-run — all DDL uses IF NOT EXISTS.
 *
 * Usage: npx tsx packages/pipeline/src/db/init.ts
 */

import { createDatabase, saveDatabase, DB_PATH } from "./connection.js";
import { existsSync } from "fs";

const fresh = !existsSync(DB_PATH);

console.log(fresh ? "Creating new database…" : "Re-applying schema to existing database…");

const db = await createDatabase();

// Verify tables were created
const tables = db
  .exec("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
  .at(0)
  ?.values.map((r) => r[0]) ?? [];

console.log("Tables:", tables.join(", "));

const indexes = db
  .exec("SELECT name FROM sqlite_master WHERE type='index' ORDER BY name")
  .at(0)
  ?.values.map((r) => r[0]) ?? [];

console.log("Indexes:", indexes.join(", "));

saveDatabase(db);
db.close();

console.log("Done.");

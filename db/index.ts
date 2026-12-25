import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "./schema";

export function getD1() {
  if (!env.DB) {
    throw new Error(
      "Cloudflare D1 binding `DB` is unavailable. Check the `d1_databases` section in wrangler.jsonc."
    );
  }

  return env.DB;
}

export function getDb() {
  return drizzle(getD1(), { schema });
}

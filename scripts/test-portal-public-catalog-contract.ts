import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const functionSource = await readFile(
  new URL("../supabase/functions/portal-public-packages/index.ts", import.meta.url),
  "utf8",
);
const config = await readFile(new URL("../supabase/config.toml", import.meta.url), "utf8");

assert.match(functionSource, /"Access-Control-Allow-Origin": "\*"/);
assert.match(functionSource, /"Access-Control-Allow-Headers": "apikey, authorization, x-client-info, content-type"/);
assert.match(functionSource, /request\.method === "OPTIONS"[\s\S]{0,100}status: 204/);
assert.match(functionSource, /\.select\("slug,public_payload"\)/);
assert.match(functionSource, /No price matrix, supplier costs/);
assert.match(config, /\[functions\.portal-public-packages\][\s\S]*?verify_jwt = false/);

console.log("portal public catalog contract tests passed");

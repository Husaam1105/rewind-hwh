import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { repoRoot } from "../memory/postmortems";

/**
 * Load the repo-root .env once (Node's built-in loader). Real environment variables win.
 * A blank line such as `SEED_ON_BOOT=` means "not set", so defaults still apply.
 */
const file = join(repoRoot(), ".env");
if (existsSync(file)) {
  process.loadEnvFile(file);
  for (const name of Object.keys(parseEnv(readFileSync(file, "utf8")))) {
    if (process.env[name] === "") delete process.env[name];
  }
}

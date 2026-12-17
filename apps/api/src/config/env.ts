import { existsSync } from "node:fs";
import { join } from "node:path";
import { repoRoot } from "../memory/postmortems";

/** Load the repo-root .env once (Node's built-in loader). Real environment variables win. */
const file = join(repoRoot(), ".env");
if (existsSync(file)) process.loadEnvFile(file);

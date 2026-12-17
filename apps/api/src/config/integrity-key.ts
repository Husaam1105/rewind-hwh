const DEV_KEY = "rewind-dev-only-integrity-key";
let warned = false;

/**
 * Server-side key for memory integrity tags. Required in production; a fixed dev key is used
 * locally (with a warning) so the team can run the API before secrets are set up.
 */
export function integrityKey(): string {
  const key = process.env.REWIND_INTEGRITY_KEY;
  if (key && key.length >= 16) return key;
  if (process.env.NODE_ENV === "production") {
    throw new Error("REWIND_INTEGRITY_KEY must be set (at least 16 characters) in production");
  }
  if (!warned) {
    console.warn("REWIND_INTEGRITY_KEY not set: using the dev-only key. Never use this for the live demo.");
    warned = true;
  }
  return DEV_KEY;
}

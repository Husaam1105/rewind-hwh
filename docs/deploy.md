# Deploying REWIND

API on Railway (root `Dockerfile`), web on Vercel (`apps/web/vercel.json`). Deploy the API first: the web build needs its URL.

## 1. API on Railway

1. Create a project from the GitHub repo. Keep the service's root directory as the repo root, so Railway finds `Dockerfile`.
2. Add the variables below.
3. In the service settings: healthcheck path `/api/health`, exactly **one** replica, and app sleeping off. Incidents live in memory, so a second copy would not see them.
4. Generate a public domain for the service, for example `https://rewind-api.up.railway.app`.
5. Open `<railway-url>/api/health`. Expect `"ok": true` and `"auth": "on"`.

| Variable | Value |
|---|---|
| `REWIND_INTEGRITY_KEY` | **Required.** 16+ characters. Keep it the same between deploys once memories are in Hindsight, or their integrity check fails |
| `APPROVER_KEYS` | **Required.** `name:key,name:key`, one per person, 24+ characters each |
| `ALLOWED_ORIGIN` | The Vercel URL. Comma-separate to allow more than one |
| `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL_MAIN` | Groq |
| `MEMORY_BACKEND=hindsight`, `HINDSIGHT_BASE_URL`, `HINDSIGHT_API_KEY`, `HINDSIGHT_BANK_ID` | Hindsight |
| `BAND_ENGINEER_ID`, `BAND_COMMANDER_AGENT_ID`, `BAND_COMMANDER_API_KEY`, and the other agents | Band |

`NODE_ENV=production` is set in the image. Do not set `PORT`: Railway provides it. The API refuses to start without the two required secrets.

Generate a secret: `node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"`

## 2. Web on Vercel

1. Import the same repo and set **Root Directory** to `apps/web`. Keep "include files outside the root directory" on: the build needs `packages/contracts`.
2. Set the Node.js version to 22.x.
3. Add one variable: `NEXT_PUBLIC_API_URL=<railway-url>`, without `/api`. It is baked in at build time, so redeploy after changing it. Never put secret keys in Vercel.
4. Deploy, then set `ALLOWED_ORIGIN` on Railway to the Vercel URL.

Vercel preview URLs are blocked by the API unless you add them to `ALLOWED_ORIGIN`. Use the production URL for the demo.

## 3. Check it

1. Open the Vercel URL. The top bar shows the services and "Enter approver key".
2. Enter a key, start "Checkout 5xx spike after a deploy", approve it, and see it resolve.
3. With Hindsight on, seed its memory once: `curl -X POST <railway-url>/api/sim/seed -H "Authorization: Bearer <key>"`.

## Before judging

- Without Firestore, a redeploy or restart clears incidents, the audit log and each memory's success and failure counts. With Hindsight, the memories themselves and any quarantine survive. With Firestore, open incidents come back as "Retired" (read-only), because their simulation was in memory. Every push to `main` can trigger one, so stop pushing before judging.
- Do not run the local API with Band on while the deployed one is being demoed with the same Band agents.
- Keep a local copy running on the demo laptop as a backup.

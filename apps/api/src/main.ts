import "reflect-metadata";
import "./config/env";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { ApproverRegistry } from "./auth/approvers";
import { integrityKey } from "./config/integrity-key";

async function bootstrap(): Promise<void> {
  integrityKey(); // fail fast in production if the key is missing
  // Live incident streams stay open, so close them on shutdown instead of waiting for them.
  const app = await NestFactory.create(AppModule, { forceCloseConnections: true });
  app.enableShutdownHooks(["SIGTERM", "SIGINT"]);
  app.setGlobalPrefix("api");
  // Comma-separated; a trailing slash would never match the browser's Origin header.
  const origins = (process.env.ALLOWED_ORIGIN || "http://localhost:3000").split(",").map((o) => o.trim().replace(/\/+$/, ""));
  app.enableCors({ origin: origins, allowedHeaders: ["content-type", "authorization"] });
  const port = Number(process.env.PORT ?? 4000);
  // Without approver keys anyone who can reach the API can change things, so only this computer may.
  if (app.get(ApproverRegistry).enabled) await app.listen(port);
  else await app.listen(port, "127.0.0.1");
  console.log(`REWIND API listening on http://localhost:${port}/api`);
}

void bootstrap();

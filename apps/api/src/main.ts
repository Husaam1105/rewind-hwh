import "reflect-metadata";
import "./config/env";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { integrityKey } from "./config/integrity-key";

async function bootstrap(): Promise<void> {
  integrityKey(); // fail fast in production if the key is missing
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix("api");
  app.enableCors({ origin: process.env.ALLOWED_ORIGIN ?? "http://localhost:3000", allowedHeaders: ["content-type", "authorization"] });
  const port = Number(process.env.PORT ?? 4000);
  await app.listen(port);
  console.log(`REWIND API listening on http://localhost:${port}/api`);
}

void bootstrap();

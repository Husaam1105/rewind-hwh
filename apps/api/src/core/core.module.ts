import { Global, Logger, Module } from "@nestjs/common";
import { HindsightClient } from "@vectorize-io/hindsight-client";
import { LlmReasoner, openAiCompatible } from "../agents/llm.reasoner";
import { PolicyReasoner } from "../agents/policy.reasoner";
import type { Reasoner } from "../agents/types";
import { BandWarRoom, bandConfigFromEnv } from "../band/band.war-room";
import { LocalWarRoom, WAR_ROOM, type WarRoom } from "../band/war-room";
import { integrityKey } from "../config/integrity-key";
import { HindsightMemoryStore } from "../memory/hindsight.store";
import { InMemoryMemoryStore } from "../memory/in-memory.store";
import { MEMORY_PORT, type MemoryPort } from "../memory/memory.port";
import { MemoryService } from "../memory/memory.service";
import { InMemoryTrustLedger, TRUST_LEDGER, type TrustLedger } from "../memory/trust-ledger";
import { EventBus } from "./event-bus";
import { FirestoreStore, FirestoreTrustLedger, firestoreFromEnv } from "./firestore";
import { InMemoryStore, STORE, type Store } from "./repositories";

export const INTEGRITY_KEY = Symbol("INTEGRITY_KEY");
export const REASONER = Symbol("REASONER");
export const FIRESTORE = Symbol("FIRESTORE");

const log = new Logger("Core");

export function reasonerFromEnv(env: NodeJS.ProcessEnv = process.env): Reasoner {
  if (!env.LLM_API_KEY) {
    log.log("Diagnosis: deterministic policy (set LLM_API_KEY to use the LLM)");
    return new PolicyReasoner();
  }
  const baseUrl = env.LLM_BASE_URL ?? "https://api.groq.com/openai/v1";
  const model = env.LLM_MODEL_MAIN ?? "openai/gpt-oss-120b";
  log.log(`Diagnosis: ${model} via ${baseUrl}`);
  return new LlmReasoner(openAiCompatible(baseUrl, env.LLM_API_KEY), model);
}

export function memoryPortFromEnv(ledger: TrustLedger, bankId?: string, env: NodeJS.ProcessEnv = process.env): MemoryPort {
  if ((env.MEMORY_BACKEND ?? "memory") !== "hindsight") return new InMemoryMemoryStore(ledger);
  if (!env.HINDSIGHT_API_KEY || !env.HINDSIGHT_BASE_URL) {
    throw new Error("MEMORY_BACKEND=hindsight needs HINDSIGHT_BASE_URL and HINDSIGHT_API_KEY (from the Hindsight Cloud dashboard)");
  }
  const client = new HindsightClient({ baseUrl: env.HINDSIGHT_BASE_URL, apiKey: env.HINDSIGHT_API_KEY, userAgent: "rewind/0.1" });
  return new HindsightMemoryStore(client, ledger, { bankId: bankId ?? env.HINDSIGHT_BANK_ID ?? "rewind-dev" });
}

@Global()
@Module({
  providers: [
    { provide: INTEGRITY_KEY, useFactory: () => integrityKey() },
    { provide: FIRESTORE, useFactory: () => firestoreFromEnv() },
    {
      provide: STORE,
      useFactory: (db: ReturnType<typeof firestoreFromEnv>): Store => (db ? new FirestoreStore(db) : new InMemoryStore()),
      inject: [FIRESTORE],
    },
    {
      provide: TRUST_LEDGER,
      useFactory: (db: ReturnType<typeof firestoreFromEnv>): TrustLedger => (db ? new FirestoreTrustLedger(db) : new InMemoryTrustLedger()),
      inject: [FIRESTORE],
    },
    {
      provide: MEMORY_PORT,
      useFactory: (ledger: TrustLedger) => {
        const port = memoryPortFromEnv(ledger);
        log.log(`Memory backend: ${port.backend}`);
        return port;
      },
      inject: [TRUST_LEDGER],
    },
    {
      provide: MemoryService,
      useFactory: (port: MemoryPort, ledger: TrustLedger, key: string) => new MemoryService(port, ledger, { integrityKey: key, applyCorrections: true }),
      inject: [MEMORY_PORT, TRUST_LEDGER, INTEGRITY_KEY],
    },
    { provide: REASONER, useFactory: () => reasonerFromEnv() },
    {
      provide: WAR_ROOM,
      useFactory: (): WarRoom => {
        const cfg = (process.env.BAND_MODE ?? "auto") === "off" ? null : bandConfigFromEnv();
        log.log(cfg ? "War room: Band" : "War room: local timeline only (Band keys not set)");
        return cfg ? new BandWarRoom(cfg) : new LocalWarRoom();
      },
    },
    EventBus,
  ],
  exports: [INTEGRITY_KEY, STORE, TRUST_LEDGER, MEMORY_PORT, MemoryService, REASONER, WAR_ROOM, EventBus],
})
export class CoreModule {}

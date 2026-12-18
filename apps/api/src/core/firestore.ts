import { Logger } from "@nestjs/common";
import type { ExperimentRun, Incident, IncidentEvent } from "@rewind/contracts";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { toTrustEntry, type StoredTrust, type TrustEntry, type TrustLedger } from "../memory/trust-ledger";
import { sameVersion, StaleIncidentError, type Store } from "./repositories";

const log = new Logger("Firestore");

/**
 * Firestore is used when FIREBASE_PROJECT_ID is set. Credentials: FIRESTORE_EMULATOR_HOST for the
 * emulator, FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY for a service account, otherwise
 * Application Default Credentials. No memory text, secrets or raw logs are written here.
 */
export function firestoreFromEnv(env: NodeJS.ProcessEnv = process.env): Firestore | null {
  const projectId = env.FIREBASE_PROJECT_ID;
  if (!projectId) return null;
  const app =
    getApps()[0] ??
    initializeApp(
      env.FIREBASE_CLIENT_EMAIL && env.FIREBASE_PRIVATE_KEY && !env.FIRESTORE_EMULATOR_HOST
        ? { projectId, credential: cert({ projectId, clientEmail: env.FIREBASE_CLIENT_EMAIL, privateKey: env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, "\n") }) }
        : { projectId },
    );
  log.log(`Using Firestore project ${projectId}${env.FIRESTORE_EMULATOR_HOST ? " (emulator)" : ""}`);
  const db = getFirestore(app);
  db.settings({ ignoreUndefinedProperties: true });
  return db;
}

const strip = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export class FirestoreStore implements Store {
  readonly kind = "firestore" as const;
  constructor(private readonly db: Firestore) {}

  async saveIncident(i: Incident) {
    await this.db.collection("incidents").doc(i.incidentId).set(strip(i));
  }
  async updateIncident(from: Incident, next: Incident) {
    const ref = this.db.collection("incidents").doc(from.incidentId);
    await this.db.runTransaction(async (tx) => {
      const stored = (await tx.get(ref)).data() as Incident | undefined;
      if (!sameVersion(stored, from)) throw new StaleIncidentError(from.incidentId);
      tx.set(ref, strip(next));
    });
  }
  async getIncident(id: string) {
    const d = await this.db.collection("incidents").doc(id).get();
    return d.exists ? (d.data() as Incident) : undefined;
  }
  async listIncidents() {
    const q = await this.db.collection("incidents").orderBy("createdAt", "desc").limit(100).get();
    return q.docs.map((d) => d.data() as Incident);
  }
  async appendEvent(e: IncidentEvent) {
    await this.db.collection("incidentEvents").doc(e.eventId).set(strip(e));
  }
  async listEvents(incidentId: string) {
    const q = await this.db.collection("incidentEvents").where("incidentId", "==", incidentId).get();
    return q.docs.map((d) => d.data() as IncidentEvent).sort((a, b) => a.seq - b.seq);
  }
  async saveRun(r: ExperimentRun) {
    await this.db.collection("experimentRuns").doc(r.runId).set(strip(r));
  }
  async listRuns() {
    const q = await this.db.collection("experimentRuns").orderBy("startedAt", "desc").limit(200).get();
    return q.docs.map((d) => d.data() as ExperimentRun);
  }
  async getRun(id: string) {
    const d = await this.db.collection("experimentRuns").doc(id).get();
    return d.exists ? (d.data() as ExperimentRun) : undefined;
  }
  async audit(entry: { at: string; actor: string; action: string; target: string; detail?: string }) {
    await this.db.collection("auditLogs").add(strip(entry));
  }
}

/** Trust state by documentId (collection "memoryReferences"): counters, invalidation, quarantine. */
export class FirestoreTrustLedger implements TrustLedger {
  constructor(private readonly db: Firestore) {}
  private ref(id: string) {
    return this.db.collection("memoryReferences").doc(id);
  }
  async get(ids: string[]): Promise<Map<string, TrustEntry>> {
    const out = new Map<string, TrustEntry>();
    if (ids.length === 0) return out;
    const snaps = await this.db.getAll(...ids.map((id) => this.ref(id)));
    for (const s of snaps) out.set(s.id, toTrustEntry(s.data() as StoredTrust | undefined));
    return out;
  }
  async init(id: string, c: { successes: number; failures: number }) {
    await this.db.runTransaction(async (tx) => {
      const d = (await tx.get(this.ref(id))).data() as StoredTrust | undefined;
      if (d?.successes !== undefined || d?.failures !== undefined) return; // keep earned history
      tx.set(this.ref(id), { successes: c.successes, failures: c.failures }, { merge: true });
    });
  }
  async recordOutcome(id: string, outcome: "success" | "failure") {
    await this.db.runTransaction(async (tx) => {
      const s = await tx.get(this.ref(id));
      const d = (s.data() ?? {}) as Partial<TrustEntry>;
      tx.set(this.ref(id), { successes: (d.successes ?? 0) + (outcome === "success" ? 1 : 0), failures: (d.failures ?? 0) + (outcome === "failure" ? 1 : 0) }, { merge: true });
    });
  }
  async invalidate(id: string, reason: string) {
    await this.ref(id).set({ invalidated: true, invalidationReason: reason }, { merge: true });
  }
  async setQuarantined(id: string, quarantined: boolean) {
    await this.ref(id).set({ quarantined }, { merge: true });
  }
}

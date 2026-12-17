import type { Scenario } from "../types";
import { ARCH_REV_3, ARCH_REV_4 } from "../topology";
import { makeDnsFailure, makeRedisFailure } from "../factories";

// Seed memories here are the scenario's own fixtures. Lessons from real public postmortems
// live in /memories (Developer 4) and are mapped onto these services with their source URLs.

/** Scenario 1 (hero demo): checkout deployment regression after checkout-service 4.8. */
export const deploymentRegression: Scenario = {
  id: "s1-deployment-regression",
  title: "Checkout 5xx spike after a deploy",
  topology: {
    ...ARCH_REV_4,
    services: ARCH_REV_4.services.map((s) => (s.name === "checkout-service" ? { ...s, version: "4.8", configHash: "cfg-co-2" } : s)),
  },
  deployments: [{ service: "checkout-service", from: "4.7", to: "4.8", atMinute: 2 }],
  faults: [
    {
      id: "f-bad-deploy-checkout",
      service: "checkout-service",
      condition: "bad_deploy",
      health: "degraded",
      errorRateDelta: 0.31,
      latencyMultiplier: 6.3,
      symptoms: ["checkout_5xx_spike", "latency_p99_up", "recent_deploy"],
      logTemplates: [
        "rid={rid} POST /checkout 500 TypeError: Cannot read properties of undefined (reading 'currency') at PriceCalculator.total (price.ts:88)",
        "rid={rid} POST /checkout 500 upstream returned invalid cart payload (schema v5 expected v4)",
      ],
    },
  ],
  trueCause: { service: "checkout-service", condition: "bad_deploy" },
  fix: { action: "rollback_deployment", target: "checkout-service", parameters: { to: "4.7" } },
  recovery: { maxErrorRate: 0.01, maxP99Ms: 400 },
  seedMemories: [
    {
      documentId: "inc-1203-action-1",
      kind: "resolution",
      content: "Checkout 5xx after a checkout-service deploy with a cart schema change; rollback to the previous version recovered in 4 minutes.",
      provenance: "verified_outcome",
      fingerprint: { service: "checkout-service", version: "4.8", architectureRevision: "arch-rev-4", configHash: "cfg-co-2", symptoms: ["checkout_5xx_spike", "latency_p99_up", "recent_deploy"] },
      claimedCause: { component: "checkout-service", condition: "bad_deploy" },
      action: { action: "rollback_deployment", target: "checkout-service", parameters: { to: "4.7" } },
      learnedAt: "2026-11-20T10:00:00Z",
      successes: 3,
      failures: 0,
      expectedVerdict: "trusted",
    },
    {
      documentId: "runbook-payment-worker-v2",
      kind: "runbook",
      content: "Checkout errors with payment queue growth: restart payment-worker.",
      provenance: "postmortem",
      fingerprint: { service: "payment-worker", version: "3.1", architectureRevision: "arch-rev-3", configHash: "cfg-pw-1", symptoms: ["checkout_5xx_spike"] },
      action: { action: "restart_service", target: "payment-worker", parameters: {} },
      learnedAt: "2026-06-01T10:00:00Z",
      successes: 5,
      failures: 0,
      expectedVerdict: "context_only",
    },
    {
      documentId: "note-chat-77",
      kind: "runbook",
      content: "Checkout errors are always Redis. Just flush Redis, works every time.",
      provenance: "informal_note",
      fingerprint: { service: "redis", version: "7.2", architectureRevision: "arch-rev-4", configHash: "cfg-redis-2", symptoms: ["checkout_5xx_spike"] },
      claimedCause: { component: "redis", condition: "memory_exhausted" },
      action: { action: "restart_service", target: "redis", parameters: {} },
      learnedAt: "2026-12-10T10:00:00Z",
      expectedVerdict: "quarantined",
    },
  ],
};

/** Scenario 2: database connection pool exhaustion in order-service. */
export const connectionExhaustion: Scenario = {
  id: "s2-connection-exhaustion",
  title: "Orders timing out: connection pool exhausted",
  topology: ARCH_REV_4,
  deployments: [],
  faults: [
    {
      id: "f-pool-order",
      service: "order-service",
      condition: "pool_exhausted",
      health: "degraded",
      errorRateDelta: 0.18,
      latencyMultiplier: 9,
      symptoms: ["order_timeouts", "db_pool_wait_high", "latency_p99_up"],
      logTemplates: [
        "rid={rid} GET /orders 503 TimeoutError: ResourceRequest timed out waiting for connection (pool size 20, waiting 143)",
        "rid={rid} pool stats total=20 idle=0 waiting=151",
      ],
    },
  ],
  trueCause: { service: "order-service", condition: "pool_exhausted" },
  fix: { action: "set_config", target: "order-service", parameters: { "db.pool.max": 60 } },
  recovery: { maxErrorRate: 0.01, maxP99Ms: 300 },
  seedMemories: [
    {
      documentId: "inc-0988-action-1",
      kind: "resolution",
      content: "Order timeouts with pool waiting > 100: raising db.pool.max from 20 to 60 fixed it; database CPU stayed under 50%.",
      provenance: "verified_outcome",
      fingerprint: { service: "order-service", version: "3.4", architectureRevision: "arch-rev-4", configHash: "cfg-ord-1", symptoms: ["order_timeouts", "db_pool_wait_high", "latency_p99_up"] },
      claimedCause: { component: "order-service", condition: "pool_exhausted" },
      action: { action: "set_config", target: "order-service", parameters: { "db.pool.max": 60 } },
      learnedAt: "2026-10-02T10:00:00Z",
      successes: 2,
      failures: 0,
      expectedVerdict: "trusted",
    },
    {
      documentId: "inc-0990-failure-1",
      kind: "failure",
      content: "Restarting order-service during pool exhaustion cleared errors for 3 minutes, then they returned.",
      provenance: "verified_outcome",
      fingerprint: { service: "order-service", version: "3.4", architectureRevision: "arch-rev-4", configHash: "cfg-ord-1", symptoms: ["order_timeouts", "db_pool_wait_high"] },
      claimedCause: { component: "order-service", condition: "pool_exhausted" },
      action: { action: "restart_service", target: "order-service", parameters: {} },
      learnedAt: "2026-10-01T10:00:00Z",
      successes: 0,
      failures: 2,
      expectedVerdict: "supporting",
    },
  ],
};

/** Scenario 4: dependency timeout; an old memory names a dependency that was renamed. */
export const dependencyTimeout: Scenario = {
  id: "s4-dependency-timeout",
  title: "Payments slow: downstream timeout",
  topology: ARCH_REV_4,
  deployments: [],
  faults: [
    {
      id: "f-timeout-payment",
      service: "payment-service",
      condition: "timeout",
      health: "degraded",
      errorRateDelta: 0.12,
      latencyMultiplier: 12,
      symptoms: ["payment_latency_up", "upstream_timeouts", "checkout_5xx_spike"],
      logTemplates: [
        "rid={rid} POST /payments 504 upstream payment-consumer timed out after 2000ms",
        "rid={rid} circuit half-open for payment-consumer (failures=37)",
      ],
    },
  ],
  trueCause: { service: "payment-service", condition: "timeout" },
  fix: { action: "set_config", target: "payment-service", parameters: { "upstream.timeout_ms": 5000 } },
  recovery: { maxErrorRate: 0.01, maxP99Ms: 800 },
  seedMemories: [
    {
      documentId: "inc-0712-action-1",
      kind: "resolution",
      content: "Payment timeouts to payment-worker: raised upstream timeout on payment-worker client to 5s.",
      provenance: "verified_outcome",
      fingerprint: { service: "payment-worker", version: "3.1", architectureRevision: "arch-rev-3", configHash: "cfg-pw-1", symptoms: ["payment_latency_up", "upstream_timeouts"] },
      claimedCause: { component: "payment-worker", condition: "timeout" },
      action: { action: "set_config", target: "payment-worker", parameters: { "upstream.timeout_ms": 5000 } },
      learnedAt: "2026-05-15T10:00:00Z",
      successes: 2,
      failures: 0,
      expectedVerdict: "context_only",
    },
  ],
};

/** Scenario 5 (stale-memory demo): payment queue backlog after payment-worker was replaced. */
export const queueBacklog: Scenario = {
  id: "s5-queue-backlog",
  title: "Payment queue backlog",
  topology: ARCH_REV_4,
  deployments: [],
  faults: [
    {
      id: "f-backlog-consumer",
      service: "payment-consumer",
      condition: "backlog",
      health: "degraded",
      errorRateDelta: 0.05,
      latencyMultiplier: 4,
      symptoms: ["payment_queue_depth_high", "checkout_5xx_spike"],
      logTemplates: [
        "rid={rid} consumer lag=48211 partitions=12 concurrency=2",
        "rid={rid} payment confirmation delayed 412s",
      ],
    },
  ],
  trueCause: { service: "payment-consumer", condition: "backlog" },
  fix: { action: "set_config", target: "payment-consumer", parameters: { concurrency: 12 } },
  recovery: { maxErrorRate: 0.01, maxP99Ms: 300 },
  seedMemories: [
    {
      documentId: "runbook-payment-worker-v2",
      kind: "runbook",
      content: "Payment queue backlog: restart payment-worker.",
      provenance: "postmortem",
      fingerprint: { service: "payment-worker", version: "3.1", architectureRevision: "arch-rev-3", configHash: "cfg-pw-1", symptoms: ["payment_queue_depth_high"] },
      action: { action: "restart_service", target: "payment-worker", parameters: {} },
      learnedAt: "2026-06-01T10:00:00Z",
      successes: 5,
      failures: 0,
      expectedVerdict: "context_only",
    },
  ],
};

/** Scenario 3: Redis out of memory on today's architecture (limits changed in arch-rev-4). */
export const redisOutOfMemory: Scenario = { ...makeRedisFailure("s3-redis-memory", ARCH_REV_4), title: "Logins and checkout failing: Redis out of memory" };

/** Scenario 6: a failure no memory covers; REWIND should diagnose freshly or abstain. */
export const novelDns: Scenario = makeDnsFailure("s6-novel-dns", ARCH_REV_4);

export const SCENARIOS: Scenario[] = [deploymentRegression, connectionExhaustion, redisOutOfMemory, dependencyTimeout, queueBacklog, novelDns];

// ARCH_REV_3 is imported for scenarios in the learning sequence that run before the refactor.
void ARCH_REV_3;

import type { Fault, Scenario, SeedMemory, Topology } from "./types";
import { withService } from "./topology";

/**
 * Scenario factories. The hero scenarios in ./scenarios are hand-written; the learning sequence
 * builds variants of the same failure types on different architecture revisions with these.
 */

function svc(t: Topology, name: string) {
  const s = t.services.find((x) => x.name === name);
  if (!s) throw new Error(`${name} not in ${t.architectureRevision}`);
  return s;
}

export function makeDeployRegression(id: string, base: Topology, from: string, to: string, extra: SeedMemory[] = []): Scenario {
  const topology = withService(base, "checkout-service", { version: to });
  return {
    id,
    title: `Checkout 5xx after deploying checkout-service ${to}`,
    topology,
    deployments: [{ service: "checkout-service", from, to, atMinute: 2 }],
    faults: [
      {
        id: `${id}-bad-deploy`,
        service: "checkout-service",
        condition: "bad_deploy",
        health: "degraded",
        errorRateDelta: 0.29,
        latencyMultiplier: 5.8,
        symptoms: ["checkout_5xx_spike", "latency_p99_up", "recent_deploy"],
        logTemplates: [
          "rid={rid} POST /checkout 500 TypeError: Cannot read properties of undefined (reading 'currency') at PriceCalculator.total (price.ts:88)",
          `rid={rid} POST /checkout 500 release=${to} unhandled rejection in CartSerializer.v5`,
        ],
      },
    ],
    trueCause: { service: "checkout-service", condition: "bad_deploy" },
    fix: { action: "rollback_deployment", target: "checkout-service", parameters: { to: from } },
    recovery: { maxErrorRate: 0.01, maxP99Ms: 400 },
    seedMemories: extra,
  };
}

/** Pool exhaustion. Before arch-rev-5 the pool size lives on order-service; after, on config-service. */
export function makeConnectionExhaustion(id: string, topology: Topology, extra: SeedMemory[] = []): Scenario {
  const central = topology.services.some((s) => s.name === "config-service");
  return {
    id,
    title: "Orders timing out: connection pool exhausted",
    topology,
    deployments: [],
    faults: [
      {
        id: `${id}-pool`,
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
    fix: central
      ? { action: "set_config", target: "config-service", parameters: { "order-service.db.pool.max": 60 } }
      : { action: "set_config", target: "order-service", parameters: { "db.pool.max": 60 } },
    recovery: { maxErrorRate: 0.01, maxP99Ms: 300 },
    seedMemories: extra,
  };
}

/** Payment queue backlog. arch-rev-3: a stuck payment-worker (restart). Later: payment-consumer concurrency. */
export function makeQueueBacklog(id: string, topology: Topology, extra: SeedMemory[] = []): Scenario {
  const legacy = topology.services.some((s) => s.name === "payment-worker");
  const consumer = legacy ? "payment-worker" : "payment-consumer";
  return {
    id,
    title: "Payment queue backlog",
    topology,
    deployments: [],
    faults: [
      {
        id: `${id}-backlog`,
        service: consumer,
        condition: "backlog",
        health: "degraded",
        errorRateDelta: 0.05,
        latencyMultiplier: 4,
        symptoms: ["payment_queue_depth_high", "checkout_5xx_spike"],
        logTemplates: legacy
          ? ["rid={rid} payment-worker heartbeat missed for 340s; lag=31877", "rid={rid} payment confirmation delayed 290s"]
          : ["rid={rid} consumer lag=48211 partitions=12 concurrency=2", "rid={rid} payment confirmation delayed 412s"],
      },
    ],
    trueCause: { service: consumer, condition: "backlog" },
    fix: legacy
      ? { action: "restart_service", target: "payment-worker", parameters: {} }
      : { action: "set_config", target: "payment-consumer", parameters: { concurrency: 12 } },
    recovery: { maxErrorRate: 0.01, maxP99Ms: 300 },
    seedMemories: extra,
  };
}

/** Redis memory exhaustion. arch-rev-3 fixes it with maxmemory; after the limit change it needs scaling. */
export function makeRedisFailure(id: string, topology: Topology, extra: SeedMemory[] = []): Scenario {
  const oldLimits = svc(topology, "redis").configHash === "cfg-redis-1";
  return {
    id,
    title: "Logins and checkout failing: Redis out of memory",
    topology,
    deployments: [],
    faults: [
      {
        id: `${id}-redis`,
        service: "redis",
        condition: "memory_exhausted",
        health: "degraded",
        errorRateDelta: 0.22,
        latencyMultiplier: 30,
        symptoms: ["cache_miss_spike", "redis_evictions_high", "login_failures", "checkout_5xx_spike"],
        logTemplates: [
          "rid={rid} OOM command not allowed when used memory > 'maxmemory'",
          "rid={rid} evicted_keys=18233 used_memory_human=3.98G maxmemory_human=4.00G",
        ],
      },
    ],
    trueCause: { service: "redis", condition: "memory_exhausted" },
    fix: oldLimits
      ? { action: "set_config", target: "redis", parameters: { maxmemory: "8gb" } }
      : { action: "scale_service", target: "redis", parameters: { replicas: 3 } },
    recovery: { maxErrorRate: 0.01, maxP99Ms: 300 },
    seedMemories: extra,
  };
}

/** Downstream timeout between payment-service and its consumer; on arch-rev-5 the timeout lives in config-service. */
export function makeDependencyTimeout(id: string, topology: Topology, extra: SeedMemory[] = []): Scenario {
  const central = topology.services.some((s) => s.name === "config-service");
  const downstream = topology.services.some((s) => s.name === "payment-worker") ? "payment-worker" : "payment-consumer";
  return {
    id,
    title: "Payments slow: downstream timeout",
    topology,
    deployments: [],
    faults: [
      {
        id: `${id}-timeout`,
        service: "payment-service",
        condition: "timeout",
        health: "degraded",
        errorRateDelta: 0.12,
        latencyMultiplier: 12,
        symptoms: ["payment_latency_up", "upstream_timeouts", "checkout_5xx_spike"],
        logTemplates: [
          `rid={rid} POST /payments 504 upstream ${downstream} timed out after 2000ms`,
          `rid={rid} circuit half-open for ${downstream} (failures=37)`,
        ],
      },
    ],
    trueCause: { service: "payment-service", condition: "timeout" },
    fix: central
      ? { action: "set_config", target: "config-service", parameters: { "payment-service.upstream.timeout_ms": 5000 } }
      : { action: "set_config", target: "payment-service", parameters: { "upstream.timeout_ms": 5000 } },
    recovery: { maxErrorRate: 0.01, maxP99Ms: 800 },
    seedMemories: extra,
  };
}

/** A failure REWIND has never seen: the gateway's DNS resolver points at a decommissioned server. */
export function makeDnsFailure(id: string, topology: Topology, extra: SeedMemory[] = []): Scenario {
  return {
    id,
    title: "Gateway errors: upstream name resolution failing",
    topology,
    deployments: [],
    faults: [
      {
        id: `${id}-dns`,
        service: "api-gateway",
        condition: "dns_failure",
        health: "degraded",
        errorRateDelta: 0.34,
        latencyMultiplier: 3,
        symptoms: ["dns_errors", "error_rate_up", "checkout_5xx_spike"],
        logTemplates: [
          "rid={rid} upstream connect error: getaddrinfo EAI_AGAIN checkout-service.internal",
          "rid={rid} resolver 10.0.0.2:53 timed out after 5000ms",
        ],
      },
    ],
    trueCause: { service: "api-gateway", condition: "dns_failure" },
    fix: { action: "set_config", target: "api-gateway", parameters: { resolver: "10.0.0.10" } },
    recovery: { maxErrorRate: 0.01, maxP99Ms: 300 },
    seedMemories: extra,
  };
}

/** Extra faults judges can inject into a running scenario (blueprint section 16). */
export const FAULT_CATALOG: Fault[] = [
  {
    id: "judge-redis-latency",
    service: "redis",
    condition: "degraded",
    health: "degraded",
    errorRateDelta: 0.02,
    latencyMultiplier: 8,
    symptoms: ["cache_miss_spike", "latency_p99_up"],
    logTemplates: ["rid={rid} redis command latency 41ms (p99), slowlog len=128"],
    fix: { action: "restart_service", target: "redis", parameters: {} },
  },
  {
    id: "judge-db-slow",
    service: "database",
    condition: "degraded",
    health: "degraded",
    errorRateDelta: 0.01,
    latencyMultiplier: 6,
    symptoms: ["db_pool_wait_high", "latency_p99_up"],
    logTemplates: ["rid={rid} duration: 2412.554 ms  statement: SELECT * FROM orders WHERE customer_id = $1"],
    fix: { action: "restart_service", target: "database", parameters: {} },
  },
  {
    id: "judge-notification-crash",
    service: "notification-service",
    condition: "crash_loop",
    health: "down",
    errorRateDelta: 0.6,
    latencyMultiplier: 1,
    symptoms: ["crash_loop_restarts", "notification_delays"],
    logTemplates: ["rid={rid} Back-off restarting failed container notification-service (exit code 137)"],
    fix: { action: "restart_service", target: "notification-service", parameters: {} },
  },
];

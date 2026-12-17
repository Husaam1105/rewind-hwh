import type { ServiceSpec, Topology } from "./types";

/** arch-rev-3: before the payments refactor. payment-worker drains the payment queue. */
export const ARCH_REV_3: Topology = {
  architectureRevision: "arch-rev-3",
  services: [
    { name: "api-gateway", version: "2.1", configHash: "cfg-gw-1", dependsOn: ["auth-service", "checkout-service", "order-service"], baseLatencyMs: 40, baseErrorRate: 0.002 },
    { name: "auth-service", version: "5.0", configHash: "cfg-auth-1", dependsOn: ["database", "redis"], baseLatencyMs: 25, baseErrorRate: 0.001 },
    { name: "checkout-service", version: "4.7", configHash: "cfg-co-1", dependsOn: ["payment-service", "order-service", "redis"], baseLatencyMs: 120, baseErrorRate: 0.003 },
    { name: "payment-service", version: "2.3", configHash: "cfg-pay-1", dependsOn: ["database", "payment-worker"], baseLatencyMs: 90, baseErrorRate: 0.002 },
    { name: "payment-worker", version: "3.1", configHash: "cfg-pw-1", dependsOn: ["database"], baseLatencyMs: 60, baseErrorRate: 0.001 },
    { name: "order-service", version: "3.4", configHash: "cfg-ord-1", dependsOn: ["database"], baseLatencyMs: 70, baseErrorRate: 0.002 },
    { name: "notification-service", version: "1.9", configHash: "cfg-not-1", dependsOn: ["redis"], baseLatencyMs: 50, baseErrorRate: 0.004 },
    { name: "database", version: "16", configHash: "cfg-db-1", dependsOn: [], baseLatencyMs: 8, baseErrorRate: 0.0005 },
    { name: "redis", version: "7.2", configHash: "cfg-redis-1", dependsOn: [], baseLatencyMs: 2, baseErrorRate: 0.0002 },
  ],
};

/** arch-rev-4: payment-worker replaced by payment-consumer; Redis memory limit changed. */
export const ARCH_REV_4: Topology = {
  architectureRevision: "arch-rev-4",
  services: ARCH_REV_3.services
    .filter((s) => s.name !== "payment-worker")
    .map((s): ServiceSpec => {
      if (s.name === "payment-service") return { ...s, dependsOn: ["database", "payment-consumer"] };
      if (s.name === "redis") return { ...s, configHash: "cfg-redis-2" };
      return s;
    })
    .concat([
      { name: "payment-consumer", version: "1.0", configHash: "cfg-pc-1", dependsOn: ["database"], baseLatencyMs: 55, baseErrorRate: 0.001 },
    ]),
};

/**
 * arch-rev-5: timeouts and connection-pool settings move out of each service into config-service.
 * Services that read their settings from it get new config hashes; fixes become set_config on config-service.
 */
export const ARCH_REV_5: Topology = {
  architectureRevision: "arch-rev-5",
  services: ARCH_REV_4.services
    .map((s): ServiceSpec => {
      if (s.name === "payment-service" || s.name === "order-service" || s.name === "checkout-service") {
        return { ...s, configHash: s.configHash.replace(/-\d+$/, "-5"), dependsOn: [...s.dependsOn, "config-service"] };
      }
      return s;
    })
    .concat([
      { name: "config-service", version: "1.0", configHash: "cfg-cfg-1", dependsOn: ["database"], baseLatencyMs: 10, baseErrorRate: 0.0005 },
    ]),
};

/** Topology with one service's version (and optionally config) changed, e.g. after a deploy. */
export function withService(t: Topology, name: string, change: { version?: string; configHash?: string }): Topology {
  return {
    ...t,
    services: t.services.map((s) => (s.name === name ? { ...s, ...change } : s)),
  };
}

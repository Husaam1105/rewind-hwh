import { describe, expect, it } from "vitest";
import { connectionExhaustion, deploymentRegression, SCENARIOS, Simulation } from "../src";

describe("simulator", () => {
  it("is deterministic: same seed, same signals", () => {
    const a = new Simulation(deploymentRegression, 42);
    const b = new Simulation(deploymentRegression, 42);
    expect(a.metrics(5)).toEqual(b.metrics(5));
    expect(a.logs(5)).toEqual(b.logs(5));
  });

  it("differs across seeds", () => {
    expect(new Simulation(deploymentRegression, 1).logs(5)).not.toEqual(new Simulation(deploymentRegression, 2).logs(5));
  });

  it("shows the fault in the snapshot and logs", () => {
    const sim = new Simulation(deploymentRegression, 42);
    const checkout = sim.snapshot().services.find((s) => s.name === "checkout-service");
    expect(checkout?.health).toBe("degraded");
    expect(sim.snapshot().observedSymptoms).toContain("checkout_5xx_spike");
    expect(sim.logs()[0]?.message).toMatch(/POST \/checkout 500/);
  });

  it("only the real fix clears the fault and recovery verifies", () => {
    const sim = new Simulation(connectionExhaustion, 42);
    expect(sim.verify().recovered).toBe(false);
    const wrong = sim.apply({ action: "restart_service", target: "order-service", parameters: {} });
    expect(wrong.resolvedFaults).toHaveLength(0);
    const right = sim.apply({ action: "set_config", target: "order-service", parameters: { "db.pool.max": 60 } });
    expect(right.resolvedFaults).toEqual(["f-pool-order"]);
    sim.advance(3);
    expect(sim.verify().recovered).toBe(true);
  });

  it("every P0 scenario recovers after its own fix", () => {
    for (const sc of SCENARIOS) {
      const sim = new Simulation(sc, 7);
      sim.apply({ action: sc.fix.action, target: sc.fix.target, parameters: sc.fix.parameters });
      sim.advance(2);
      expect(sim.verify().recovered, sc.id).toBe(true);
    }
  });
});

import type { MemoryRecord } from "@rewind/contracts";
import { memoryHash } from "@rewind/reliability";
import type { SeedMemory } from "@rewind/simulator";
import { integrityKey } from "../config/integrity-key";

/** Turn a scenario's seed memory into a stored record, with the hash REWIND records at creation. */
export function toMemoryRecord(seed: SeedMemory, key = integrityKey()): MemoryRecord {
  const { expectedVerdict: _expected, ...rest } = seed;
  const record: Omit<MemoryRecord, "storedHash"> = { ...rest, status: "active" };
  return { ...record, storedHash: memoryHash(record, key) };
}

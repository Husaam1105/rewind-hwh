import { BadRequestException } from "@nestjs/common";
import type { z } from "zod";

/** Validate a request body at the boundary; reject with the first problems, never coerce silently. */
export function parseBody<S extends z.ZodTypeAny>(schema: S, body: unknown): z.infer<S> {
  const r = schema.safeParse(body ?? {});
  if (!r.success) {
    throw new BadRequestException(r.error.issues.slice(0, 5).map((i) => `${i.path.join(".") || "body"}: ${i.message}`));
  }
  return r.data;
}

import { Inject, Injectable } from "@nestjs/common";
import type { IncidentEvent } from "@rewind/contracts";
import { randomUUID } from "node:crypto";
import { Observable, Subject, filter } from "rxjs";
import { STORE, type Store } from "./repositories";

/** Append-only incident events: stored first (record of truth), then pushed to live SSE listeners. */
@Injectable()
export class EventBus {
  private readonly subject = new Subject<IncidentEvent>();
  private readonly seq = new Map<string, number>();

  constructor(@Inject(STORE) private readonly store: Store) {}

  async publish(e: Omit<IncidentEvent, "eventId" | "seq" | "at"> & { at?: string }): Promise<IncidentEvent> {
    let n = this.seq.get(e.incidentId);
    if (n === undefined) n = (await this.store.listEvents(e.incidentId)).length;
    this.seq.set(e.incidentId, n + 1);
    const event: IncidentEvent = { ...e, eventId: randomUUID(), seq: n, at: e.at ?? new Date().toISOString() };
    await this.store.appendEvent(event);
    this.subject.next(event);
    return event;
  }

  stream(incidentId: string): Observable<IncidentEvent> {
    return this.subject.asObservable().pipe(filter((e) => e.incidentId === incidentId));
  }

  all(): Observable<IncidentEvent> {
    return this.subject.asObservable();
  }
}

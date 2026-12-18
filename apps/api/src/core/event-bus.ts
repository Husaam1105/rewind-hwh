import { Inject, Injectable } from "@nestjs/common";
import type { IncidentEvent } from "@rewind/contracts";
import { randomUUID } from "node:crypto";
import { Observable, Subject, filter } from "rxjs";
import { STORE, type Store } from "./repositories";

type NewEvent = Omit<IncidentEvent, "eventId" | "seq" | "at"> & { at?: string };

/** Append-only incident events: stored first (record of truth), then pushed to live SSE listeners. */
@Injectable()
export class EventBus {
  private readonly subject = new Subject<IncidentEvent>();
  private readonly seq = new Map<string, number>();
  /** Last publish per incident: publishes run one at a time, so numbers are unique and in stored order. */
  private readonly tail = new Map<string, Promise<unknown>>();

  constructor(@Inject(STORE) private readonly store: Store) {}

  publish(e: NewEvent): Promise<IncidentEvent> {
    const run = (this.tail.get(e.incidentId) ?? Promise.resolve()).then(() => this.append(e));
    this.tail.set(e.incidentId, run.catch(() => undefined)); // one failed write must not block the next
    return run;
  }

  private async append(e: NewEvent): Promise<IncidentEvent> {
    const n = this.seq.get(e.incidentId) ?? ((await this.store.listEvents(e.incidentId)).at(-1)?.seq ?? -1) + 1;
    const event: IncidentEvent = { ...e, eventId: randomUUID(), seq: n, at: e.at ?? new Date().toISOString() };
    await this.store.appendEvent(event);
    this.seq.set(e.incidentId, n + 1);
    this.subject.next(event);
    return event;
  }

  stream(incidentId: string): Observable<IncidentEvent> {
    return this.subject.asObservable().pipe(filter((e) => e.incidentId === incidentId));
  }

  /** Past events, then live ones. Listens before reading the past, so nothing falls in between. */
  replay(incidentId: string): Observable<IncidentEvent> {
    return new Observable((out) => {
      const sent = new Set<string>();
      const send = (e: IncidentEvent) => {
        if (sent.has(e.eventId)) return;
        sent.add(e.eventId);
        out.next(e);
      };
      let waiting: IncidentEvent[] | null = [];
      const live = this.stream(incidentId).subscribe((e) => (waiting ? waiting.push(e) : send(e)));
      this.store.listEvents(incidentId).then(
        (past) => {
          past.forEach(send);
          waiting?.forEach(send);
          waiting = null;
        },
        (err) => out.error(err),
      );
      return () => live.unsubscribe();
    });
  }
}

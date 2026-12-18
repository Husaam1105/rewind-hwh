"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { get, type Health } from "../lib/api";
import { ApproverKey } from "./approver-key";

const LINKS = [
  { href: "/", label: "Incidents" },
  { href: "/memory", label: "Memory" },
  { href: "/learning", label: "Learning" },
  { href: "/simulator", label: "Simulator" },
];

function Chip({ label, value, live }: { label: string; value: string; live: boolean }) {
  return (
    <span title={live ? "connected" : "local fallback (add keys in .env)"} className="inline-flex items-center gap-1.5 rounded border border-zinc-800 px-2 py-0.5 text-[11px] text-zinc-400">
      <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${live ? "bg-emerald-400" : "bg-zinc-500"}`} />
      {label}: <span className="text-zinc-200">{value}</span>
    </span>
  );
}

export function Nav() {
  const path = usePathname();
  const [h, setH] = useState<Health | null>(null);
  const [down, setDown] = useState(false);
  useEffect(() => {
    const check = () =>
      get<Health>("/health").then(
        (health) => {
          setH(health);
          setDown(false);
        },
        () => setDown(true),
      );
    void check();
    const t = setInterval(() => void check(), 10_000);
    return () => clearInterval(t);
  }, []);
  return (
    <nav className="sticky top-0 z-10 border-b border-zinc-800 bg-zinc-950/90 backdrop-blur">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-6 py-3">
        <Link href="/" className="font-mono text-sm font-bold tracking-[0.3em] text-zinc-100">
          ⟲ REWIND
        </Link>
        <ul className="flex gap-1">
          {LINKS.map((l) => {
            const active = l.href === "/" ? path === "/" || path.startsWith("/incidents") : path.startsWith(l.href);
            return (
              <li key={l.href}>
                <Link href={l.href} className={`rounded-md px-3 py-1.5 text-sm ${active ? "bg-zinc-800 text-zinc-100" : "text-zinc-400 hover:text-zinc-100"}`}>
                  {l.label}
                </Link>
              </li>
            );
          })}
        </ul>
        <div className="ml-auto flex flex-wrap gap-2">
          {h && !down && (
            <>
              <Chip label="memory" value={h.memory} live={h.memory === "hindsight"} />
              <Chip label="war room" value={h.warRoom === "band" ? "Band" : "local"} live={h.warRoom === "band"} />
              <Chip label="diagnosis" value={h.diagnoser} live={h.diagnoser !== "policy"} />
              <Chip label="store" value={h.store} live={h.store === "firestore"} />
              <ApproverKey authOn={h.auth === "on"} />
            </>
          )}
        </div>
      </div>
      {down && (
        <p role="alert" className="border-t border-rose-900 bg-rose-950 px-6 py-2 text-center text-sm text-rose-200">
          Can&apos;t reach the REWIND API. What you see may be out of date, and changes won&apos;t go through. Retrying every 10 seconds.
        </p>
      )}
      {h?.auth === "off" && !down && (
        <p className="border-t border-amber-900 bg-amber-950 px-6 py-1.5 text-center text-xs text-amber-200">
          Local mode: no approver keys, so the API only accepts connections from this computer. Set APPROVER_KEYS before sharing a demo.
        </p>
      )}
    </nav>
  );
}

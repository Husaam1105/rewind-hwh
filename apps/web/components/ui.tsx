"use client";
import type { ReactNode } from "react";

export const VERDICT_STYLE: Record<string, string> = {
  trusted: "border-emerald-500/60 bg-emerald-500/10 text-emerald-300",
  supporting: "border-sky-500/60 bg-sky-500/10 text-sky-300",
  context_only: "border-amber-500/60 bg-amber-500/10 text-amber-300",
  quarantined: "border-rose-500/60 bg-rose-500/10 text-rose-300",
};
const VERDICT_ICON: Record<string, string> = { trusted: "✓", supporting: "◐", context_only: "○", quarantined: "⛔" };

export function VerdictBadge({ verdict }: { verdict: string }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium uppercase tracking-wide ${VERDICT_STYLE[verdict] ?? "border-zinc-600 text-zinc-300"}`}>
      <span aria-hidden>{VERDICT_ICON[verdict]}</span>
      {verdict.replace("_", " ")}
    </span>
  );
}

const STATUS_STYLE: Record<string, string> = {
  OPEN: "bg-zinc-700 text-zinc-100",
  INVESTIGATING: "bg-sky-600/30 text-sky-200",
  AWAITING_APPROVAL: "bg-amber-500/25 text-amber-200",
  REJECTED: "bg-zinc-700 text-zinc-200",
  EXECUTING: "bg-violet-600/30 text-violet-200",
  VERIFYING: "bg-violet-600/30 text-violet-200",
  RESOLVED: "bg-emerald-600/30 text-emerald-200",
  FAILED: "bg-rose-600/30 text-rose-200",
  ESCALATED: "bg-rose-600/30 text-rose-200",
  RETIRED: "bg-zinc-800 text-zinc-400",
};

export function StatusPill({ status }: { status: string }) {
  return <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold tracking-wide ${STATUS_STYLE[status] ?? "bg-zinc-700"}`}>{status.replace("_", " ")}</span>;
}

export function Card({ title, right, children, className = "" }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-lg border border-zinc-800 bg-zinc-900/60 ${className}`}>
      {title && (
        <header className="flex items-center justify-between gap-2 border-b border-zinc-800 px-4 py-2.5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">{title}</h2>
          {right}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function Button({
  children,
  onClick,
  variant = "default",
  disabled,
  type = "button",
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: "default" | "primary" | "danger" | "ghost";
  disabled?: boolean;
  type?: "button" | "submit";
}) {
  const v = {
    default: "border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-zinc-100",
    primary: "bg-emerald-600 hover:bg-emerald-500 text-white",
    danger: "bg-rose-700 hover:bg-rose-600 text-white",
    ghost: "text-zinc-300 hover:bg-zinc-800",
  }[variant];
  return (
    <button type={type} onClick={onClick} disabled={disabled} className={`rounded-md px-3 py-1.5 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${v}`}>
      {children}
    </button>
  );
}

export function ErrorNote({ error }: { error: string | null }) {
  if (!error) return null;
  return <p role="alert" className="rounded-md border border-rose-800 bg-rose-950/50 px-3 py-2 text-sm text-rose-200">{error}</p>;
}

export function Mono({ children }: { children: ReactNode }) {
  return <code className="rounded bg-zinc-800 px-1 py-0.5 font-mono text-[12px] text-zinc-200">{children}</code>;
}

export const fmtAction = (a?: { action: string; target?: string; parameters?: Record<string, unknown> }) =>
  !a
    ? "-"
    : `${a.action}${a.target ? ` → ${a.target}` : ""}${a.parameters && Object.keys(a.parameters).length ? ` (${Object.entries(a.parameters).map(([k, v]) => `${k}=${String(v)}`).join(", ")})` : ""}`;

export const timeOf = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

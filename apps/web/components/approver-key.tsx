"use client";
import { useEffect, useState } from "react";
import { API, AUTH_CHANGED, approverKey, get, setApproverKey } from "../lib/api";

/** Top-bar control: enter an approver key, see whose it is, sign out. */
export function ApproverKey({ authOn }: { authOn: boolean }) {
  const [name, setName] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const check = () => {
      if (!approverKey()) {
        setName(null);
        return;
      }
      get<{ name: string }>("/auth/whoami").then(
        (r) => setName(r.name),
        () => {
          setName(null);
          setApproverKey(null);
        },
      );
    };
    check();
    window.addEventListener(AUTH_CHANGED, check);
    return () => window.removeEventListener(AUTH_CHANGED, check);
  }, []);

  if (!authOn) {
    return (
      <span title="APPROVER_KEYS is not set on the API, so anyone can make changes" className="rounded border border-amber-800 px-2 py-0.5 text-[11px] text-amber-300">
        auth off (dev)
      </span>
    );
  }

  if (name && !editing) {
    return (
      <span className="inline-flex items-center gap-2 rounded border border-zinc-800 px-2 py-0.5 text-[11px] text-zinc-400">
        approver: <span className="text-zinc-200">{name}</span>
        <button type="button" onClick={() => setApproverKey(null)} className="text-zinc-500 underline hover:text-zinc-200">
          sign out
        </button>
      </span>
    );
  }

  if (!editing) {
    return (
      <button type="button" onClick={() => setEditing(true)} className="rounded border border-sky-700 px-2 py-0.5 text-[11px] text-sky-300 hover:bg-sky-950">
        Enter approver key
      </button>
    );
  }

  return (
    <form
      className="inline-flex items-center gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        const key = draft.trim();
        fetchWhoami(key).then(
          (n) => {
            setApproverKey(key);
            setName(n);
            setDraft("");
            setEditing(false);
          },
          () => setError("Key not recognised"),
        );
      }}
    >
      <label htmlFor="approver-key" className="sr-only">
        Approver key
      </label>
      <input
        id="approver-key"
        autoFocus
        type="password"
        autoComplete="off"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder="approver key"
        className="w-40 rounded border border-zinc-700 bg-zinc-950 px-2 py-0.5 text-[11px]"
      />
      <button type="submit" className="rounded border border-sky-700 px-2 py-0.5 text-[11px] text-sky-300">
        Use
      </button>
      <button type="button" onClick={() => setEditing(false)} className="px-1 text-[11px] text-zinc-500">
        Cancel
      </button>
      {error && <span role="alert" className="text-[11px] text-rose-300">{error}</span>}
    </form>
  );
}

async function fetchWhoami(key: string): Promise<string> {
  const res = await fetch(`${API}/api/auth/whoami`, { headers: { authorization: `Bearer ${key}` }, cache: "no-store" });
  if (!res.ok) throw new Error(String(res.status));
  return ((await res.json()) as { name: string }).name;
}

import { useCallback, useEffect, useMemo, useState } from "react";
import { useConnection } from "@solana/wallet-adapter-react";
import { BorshCoder, EventParser, BN } from "@coral-xyz/anchor";
import {
  PublicKey,
  type ConfirmedSignatureInfo,
} from "@solana/web3.js";
import { PROGRAM_ID, useReadonlyProgram } from "../program/program";
import { bytesToHex } from "../program/escrow";
import { Card, Pill } from "../components/Card";

const KNOWN_EVENTS = [
  "EscrowCreated",
  "EscrowShipped",
  "EscrowCompleted",
  "EscrowRefunded",
  "ConfigUpdated",
  "AdminTransferProposed",
  "AdminTransferAccepted",
  "AdminTransferCancelled",
] as const;
type EventName = (typeof KNOWN_EVENTS)[number];

const TONES: Record<EventName, "indigo" | "emerald" | "yellow" | "rose" | "zinc"> = {
  EscrowCreated: "indigo",
  EscrowShipped: "yellow",
  EscrowCompleted: "emerald",
  EscrowRefunded: "rose",
  ConfigUpdated: "zinc",
  AdminTransferProposed: "indigo",
  AdminTransferAccepted: "emerald",
  AdminTransferCancelled: "zinc",
};

type ParsedEvent = {
  name: string;
  data: Record<string, unknown>;
  signature: string;
  slot: number;
  blockTime: number | null;
  err: unknown;
};

const SIG_LIMIT = 100;

export function EventsHistory() {
  const { connection } = useConnection();
  const program = useReadonlyProgram();
  const [events, setEvents] = useState<ParsedEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<EventName | "all">("all");

  const parser = useMemo(
    () => new EventParser(PROGRAM_ID, new BorshCoder(program.idl)),
    [program]
  );

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const sigs: ConfirmedSignatureInfo[] = await connection
        .getSignaturesForAddress(PROGRAM_ID, { limit: SIG_LIMIT }, "confirmed");

      const txs = await Promise.all(
        sigs.map((s) =>
          connection.getTransaction(s.signature, {
            maxSupportedTransactionVersion: 0,
            commitment: "confirmed",
          })
        )
      );

      const collected: ParsedEvent[] = [];
      for (let i = 0; i < txs.length; i += 1) {
        const t = txs[i];
        const meta = t?.meta;
        if (!meta || !meta.logMessages) continue;
        try {
          for (const ev of parser.parseLogs(meta.logMessages)) {
            collected.push({
              name: ev.name,
              data: (ev.data as unknown) as Record<string, unknown>,
              signature: sigs[i].signature,
              slot: sigs[i].slot,
              blockTime: sigs[i].blockTime ?? null,
              err: sigs[i].err,
            });
          }
        } catch {
          // Skip txs whose logs we can't parse (e.g. CPI from older program version)
        }
      }
      setEvents(collected);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [connection, parser]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const visible = useMemo(
    () => (filter === "all" ? events : events.filter((e) => e.name === filter)),
    [events, filter]
  );

  return (
    <Card
      title={`Events (last ${SIG_LIMIT} signatures)`}
      action={
        <div className="flex items-center gap-2">
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value as EventName | "all")}
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs"
          >
            <option value="all">All</option>
            {KNOWN_EVENTS.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
          <button
            disabled={loading}
            onClick={refresh}
            className="rounded-lg border border-zinc-700 px-2.5 py-1 text-xs hover:border-zinc-500 disabled:opacity-50"
          >
            {loading ? "…" : "Refresh"}
          </button>
        </div>
      }
    >
      {error && (
        <p className="rounded-lg border border-rose-700/50 bg-rose-900/20 p-3 text-xs text-rose-300">
          {error}
        </p>
      )}
      {!error && visible.length === 0 && !loading && (
        <p className="text-sm text-zinc-500">
          No events yet for the current cluster.
        </p>
      )}
      <div className="space-y-2">
        {visible.map((ev, i) => (
          <EventRow key={`${ev.signature}-${i}`} ev={ev} />
        ))}
      </div>
    </Card>
  );
}

function EventRow({ ev }: { ev: ParsedEvent }) {
  const tone = (TONES as Record<string, "indigo" | "emerald" | "yellow" | "rose" | "zinc">)[ev.name] ?? "zinc";
  const ts = ev.blockTime ? new Date(ev.blockTime * 1000) : null;

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Pill tone={tone}>{ev.name}</Pill>
          {ev.err ? <Pill tone="rose">tx failed</Pill> : null}
        </div>
        <div className="text-zinc-500">
          {ts ? ts.toISOString().replace("T", " ").slice(0, 19) : "—"} · slot{" "}
          {ev.slot}
        </div>
      </div>
      <div className="mt-1 truncate font-mono text-[11px] text-zinc-500">
        sig: {ev.signature}
      </div>
      <div className="mt-2 grid gap-1 text-[11px] text-zinc-400 sm:grid-cols-2">
        {Object.entries(ev.data).map(([k, v]) => (
          <div key={k}>
            <span className="text-zinc-500">{k}</span>:{" "}
            <span className="font-mono text-zinc-200">{formatEventValue(v)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function formatEventValue(v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (v instanceof PublicKey) return v.toBase58();
  if (v instanceof BN) return v.toString();
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number" || typeof v === "bigint") return v.toString();
  if (typeof v === "string") return v;
  if (Array.isArray(v)) {
    if (v.length > 0 && typeof v[0] === "number") {
      return bytesToHex(new Uint8Array(v as number[])).slice(0, 16) + "…";
    }
    return JSON.stringify(v);
  }
  if (typeof v === "object") {
    return JSON.stringify(v, (_k, val) => {
      if (val instanceof PublicKey) return val.toBase58();
      if (val instanceof BN) return val.toString();
      return val;
    });
  }
  return String(v);
}

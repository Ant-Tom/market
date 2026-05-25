import { useCallback, useEffect, useMemo, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import toast from "react-hot-toast";
import { useAnchorProgram, useReadonlyProgram } from "../program/program";
import {
  bytesToHex,
  cancelBeforeShip,
  claimTimeout,
  confirmReceived,
  fetchAllEscrows,
  fetchConfig,
  markShipped,
  sha256,
  statusLabel,
  type EscrowAccount,
  type EscrowStatus,
} from "../program/escrow";
import { Card, Pill } from "../components/Card";

type Row = { pubkey: PublicKey; account: EscrowAccount };

type StatusKey = "Pending" | "Shipped" | "Completed" | "Refunded" | "Cancelled";
type RoleFilter = "any" | "buyer" | "seller";
type SortKey = "created_desc" | "created_asc" | "amount_desc" | "amount_asc";

const ALL_STATUSES: StatusKey[] = [
  "Pending",
  "Shipped",
  "Completed",
  "Refunded",
  "Cancelled",
];

const STATUS_TONE: Record<StatusKey, "yellow" | "indigo" | "emerald" | "rose" | "zinc"> = {
  Pending: "yellow",
  Shipped: "indigo",
  Completed: "emerald",
  Refunded: "rose",
  Cancelled: "zinc",
};

const PAGE_SIZE = 20;

export function EscrowList() {
  const ro = useReadonlyProgram();
  const program = useAnchorProgram();
  const { publicKey } = useWallet();

  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(false);
  const [paymentMint, setPaymentMint] = useState<PublicKey | null>(null);
  const [treasury, setTreasury] = useState<PublicKey | null>(null);

  // Filter state
  const [scope, setScope] = useState<"mine" | "all">("mine");
  const [statuses, setStatuses] = useState<Set<StatusKey>>(
    new Set(ALL_STATUSES)
  );
  const [role, setRole] = useState<RoleFilter>("any");
  const [search, setSearch] = useState("");
  const [counterpartyFilter, setCounterpartyFilter] = useState("");
  const [sort, setSort] = useState<SortKey>("created_desc");
  const [page, setPage] = useState(0);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [all, cfg] = await Promise.all([fetchAllEscrows(ro), fetchConfig(ro)]);
      setRows(all);
      if (cfg) {
        setPaymentMint(cfg.data.paymentMint);
        setTreasury(cfg.data.treasury);
      }
    } finally {
      setLoading(false);
    }
  }, [ro]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Reset page when filters change.
  useEffect(() => {
    setPage(0);
  }, [scope, statuses, role, search, counterpartyFilter, sort]);

  const filtered = useMemo(() => {
    let out = rows;

    if (scope === "mine" && publicKey) {
      out = out.filter(
        (r) =>
          r.account.buyer.equals(publicKey) ||
          r.account.seller.equals(publicKey)
      );
    }

    if (role !== "any" && publicKey) {
      out = out.filter((r) =>
        role === "buyer"
          ? r.account.buyer.equals(publicKey)
          : r.account.seller.equals(publicKey)
      );
    }

    out = out.filter((r) =>
      statuses.has(statusLabel(r.account.status as EscrowStatus) as StatusKey)
    );

    if (counterpartyFilter.trim()) {
      try {
        const cp = new PublicKey(counterpartyFilter.trim());
        out = out.filter(
          (r) => r.account.buyer.equals(cp) || r.account.seller.equals(cp)
        );
      } catch {
        // invalid pubkey — ignore
      }
    }

    if (search.trim()) {
      const needle = search.trim().toLowerCase();
      out = out.filter((r) => {
        const idHex = bytesToHex(new Uint8Array(r.account.listingId));
        return (
          idHex.includes(needle) ||
          r.pubkey.toBase58().toLowerCase().includes(needle) ||
          r.account.buyer.toBase58().toLowerCase().includes(needle) ||
          r.account.seller.toBase58().toLowerCase().includes(needle)
        );
      });
    }

    const sorter: Record<SortKey, (a: Row, b: Row) => number> = {
      created_desc: (a, b) =>
        b.account.createdAt.toNumber() - a.account.createdAt.toNumber(),
      created_asc: (a, b) =>
        a.account.createdAt.toNumber() - b.account.createdAt.toNumber(),
      amount_desc: (a, b) =>
        b.account.amount.cmp(a.account.amount),
      amount_asc: (a, b) =>
        a.account.amount.cmp(b.account.amount),
    };
    out = [...out].sort(sorter[sort]);

    return out;
  }, [rows, scope, statuses, role, counterpartyFilter, search, sort, publicKey]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paged = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  return (
    <Card
      title={`Escrows (${filtered.length})`}
      action={
        <div className="flex items-center gap-2">
          <div className="flex overflow-hidden rounded-lg border border-zinc-700 text-xs">
            <button
              onClick={() => setScope("mine")}
              className={`px-3 py-1 ${scope === "mine" ? "bg-indigo-600 text-white" : "bg-transparent text-zinc-400"}`}
            >
              Mine
            </button>
            <button
              onClick={() => setScope("all")}
              className={`px-3 py-1 ${scope === "all" ? "bg-indigo-600 text-white" : "bg-transparent text-zinc-400"}`}
            >
              All
            </button>
          </div>
          <button
            onClick={refresh}
            className="rounded-lg border border-zinc-700 px-2.5 py-1 text-xs hover:border-zinc-500"
          >
            Refresh
          </button>
        </div>
      }
    >
      <Filters
        statuses={statuses}
        setStatuses={setStatuses}
        role={role}
        setRole={setRole}
        sort={sort}
        setSort={setSort}
        search={search}
        setSearch={setSearch}
        counterparty={counterpartyFilter}
        setCounterparty={setCounterpartyFilter}
      />

      {loading ? (
        <p className="text-sm text-zinc-500">Loading…</p>
      ) : paged.length === 0 ? (
        <p className="text-sm text-zinc-500">
          No escrows match the current filter.
        </p>
      ) : (
        <div className="space-y-3">
          {paged.map((row) => (
            <EscrowRow
              key={row.pubkey.toBase58()}
              row={row}
              walletPk={publicKey}
              paymentMint={paymentMint}
              treasury={treasury}
              onChange={refresh}
              canSign={!!program}
            />
          ))}
        </div>
      )}

      {pageCount > 1 && (
        <div className="mt-4 flex items-center justify-between text-xs text-zinc-400">
          <button
            disabled={page === 0}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            className="rounded-lg border border-zinc-700 px-3 py-1 hover:border-zinc-500 disabled:opacity-30"
          >
            ← Prev
          </button>
          <span>
            Page {page + 1} / {pageCount}
          </span>
          <button
            disabled={page >= pageCount - 1}
            onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
            className="rounded-lg border border-zinc-700 px-3 py-1 hover:border-zinc-500 disabled:opacity-30"
          >
            Next →
          </button>
        </div>
      )}
    </Card>
  );
}

function Filters({
  statuses,
  setStatuses,
  role,
  setRole,
  sort,
  setSort,
  search,
  setSearch,
  counterparty,
  setCounterparty,
}: {
  statuses: Set<StatusKey>;
  setStatuses: (s: Set<StatusKey>) => void;
  role: RoleFilter;
  setRole: (r: RoleFilter) => void;
  sort: SortKey;
  setSort: (s: SortKey) => void;
  search: string;
  setSearch: (s: string) => void;
  counterparty: string;
  setCounterparty: (s: string) => void;
}) {
  const toggle = (st: StatusKey) => {
    const next = new Set(statuses);
    if (next.has(st)) next.delete(st);
    else next.add(st);
    if (next.size === 0) return; // never empty
    setStatuses(next);
  };

  return (
    <div className="mb-4 grid gap-3 border-b border-zinc-800 pb-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] uppercase tracking-wider text-zinc-500">
          Status:
        </span>
        {ALL_STATUSES.map((s) => (
          <button
            key={s}
            onClick={() => toggle(s)}
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition ${
              statuses.has(s)
                ? "bg-indigo-600 text-white"
                : "bg-zinc-800 text-zinc-500 hover:text-zinc-300"
            }`}
          >
            {s}
          </button>
        ))}
        <button
          onClick={() => setStatuses(new Set(ALL_STATUSES))}
          className="ml-2 text-[11px] text-zinc-500 underline hover:text-zinc-300"
        >
          all
        </button>
      </div>

      <div className="grid gap-2 sm:grid-cols-4">
        <label className="flex flex-col gap-1 text-xs">
          Role
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as RoleFilter)}
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-2 text-xs"
          >
            <option value="any">any (buyer or seller)</option>
            <option value="buyer">buyer only</option>
            <option value="seller">seller only</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs">
          Sort
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as SortKey)}
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-2 text-xs"
          >
            <option value="created_desc">newest first</option>
            <option value="created_asc">oldest first</option>
            <option value="amount_desc">amount ↓</option>
            <option value="amount_asc">amount ↑</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs">
          Counterparty pubkey
          <input
            value={counterparty}
            onChange={(e) => setCounterparty(e.target.value)}
            placeholder="filter by other party"
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-2 font-mono text-xs"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          Search (escrow / pubkey / listing-id)
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="substring"
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-2 text-xs"
          />
        </label>
      </div>
    </div>
  );
}

function EscrowRow({
  row,
  walletPk,
  paymentMint,
  treasury,
  onChange,
  canSign,
}: {
  row: Row;
  walletPk: PublicKey | null;
  paymentMint: PublicKey | null;
  treasury: PublicKey | null;
  onChange: () => void;
  canSign: boolean;
}) {
  const program = useAnchorProgram();
  const [busy, setBusy] = useState(false);
  const e = row.account;
  const status = e.status as EscrowStatus;
  const label = statusLabel(status) as StatusKey;
  const isBuyer = walletPk?.equals(e.buyer) ?? false;
  const isSeller = walletPk?.equals(e.seller) ?? false;
  const now = Math.floor(Date.now() / 1000);
  const timedOut = now >= e.timeoutAt.toNumber();
  const listingId = new Uint8Array(e.listingId);

  const guard = async (name: string, fn: () => Promise<string>) => {
    if (!program) return;
    setBusy(true);
    const id = toast.loading(`${name}…`);
    try {
      const sig = await fn();
      toast.success(`${name}: ${sig.slice(0, 8)}…`, { id });
      onChange();
    } catch (err) {
      toast.error((err as Error).message, { id });
    } finally {
      setBusy(false);
    }
  };

  const doShip = async () => {
    if (!program) return;
    const trackInput = window.prompt("Real tracking number (will be sha256-ed)");
    if (!trackInput) return;
    const hash = await sha256(trackInput);
    guard("mark_shipped", () =>
      markShipped(program, row.pubkey, e.seller, hash)
    );
  };

  const doConfirm = () =>
    program &&
    paymentMint &&
    treasury &&
    guard("confirm_received", () =>
      confirmReceived(
        program,
        e.buyer,
        e.seller,
        treasury,
        paymentMint,
        listingId
      )
    );

  const doTimeout = () =>
    program &&
    paymentMint &&
    guard("claim_timeout", () =>
      claimTimeout(program, e.buyer, e.seller, paymentMint, listingId)
    );

  const doCancel = () =>
    program &&
    paymentMint &&
    walletPk &&
    guard("cancel_before_ship", () =>
      cancelBeforeShip(
        program,
        walletPk,
        e.buyer,
        e.seller,
        paymentMint,
        listingId
      )
    );

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Pill tone={STATUS_TONE[label]}>{label}</Pill>
            {isBuyer && <Pill tone="indigo">You: buyer</Pill>}
            {isSeller && <Pill tone="indigo">You: seller</Pill>}
            {timedOut && !["Completed", "Refunded", "Cancelled"].includes(label) && (
              <Pill tone="rose">Timeout expired</Pill>
            )}
          </div>
          <div className="font-mono text-xs text-zinc-500">
            {row.pubkey.toBase58()}
          </div>
        </div>
        <div className="text-right text-xs text-zinc-400">
          <div>
            Amount{" "}
            <span className="font-mono text-zinc-100">
              {e.amount.toString()}
            </span>{" "}
            (+fee {e.feeAmount.toString()})
          </div>
          <div>
            Listing{" "}
            <span className="font-mono text-zinc-500">
              {bytesToHex(listingId).slice(0, 12)}…
            </span>
          </div>
          <div>
            Timeout @{" "}
            <span className="font-mono">
              {new Date(e.timeoutAt.toNumber() * 1000).toISOString().slice(0, 16)}
            </span>
          </div>
        </div>
      </div>

      <div className="mt-3 grid gap-1 text-xs text-zinc-400 sm:grid-cols-2">
        <div>
          buyer:{" "}
          <span className="font-mono text-zinc-300">
            {e.buyer.toBase58()}
          </span>
        </div>
        <div>
          seller:{" "}
          <span className="font-mono text-zinc-300">
            {e.seller.toBase58()}
          </span>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        {canSign && isSeller && label === "Pending" && (
          <ActionBtn busy={busy} onClick={doShip}>
            Mark shipped
          </ActionBtn>
        )}
        {canSign && isBuyer && label === "Shipped" && (
          <ActionBtn busy={busy} onClick={doConfirm} variant="emerald">
            Confirm received
          </ActionBtn>
        )}
        {canSign && isBuyer && timedOut && (label === "Pending" || label === "Shipped") && (
          <ActionBtn busy={busy} onClick={doTimeout} variant="rose">
            Claim timeout (refund)
          </ActionBtn>
        )}
        {canSign && label === "Pending" && (isBuyer || isSeller) && (
          <ActionBtn busy={busy} onClick={doCancel} variant="zinc">
            Cancel before ship
          </ActionBtn>
        )}
      </div>
      {label === "Pending" && isSeller && (
        <p className="mt-2 text-[11px] text-zinc-500">
          Note: as the seller, cancel requires the buyer to co-sign the same tx
          (two signatures). The current UI only signs with your wallet, so this
          will fail unless the buyer is the wallet too.
        </p>
      )}
    </div>
  );
}

function ActionBtn({
  children,
  onClick,
  busy,
  variant = "indigo",
}: {
  children: React.ReactNode;
  onClick: () => void;
  busy: boolean;
  variant?: "indigo" | "emerald" | "rose" | "zinc";
}) {
  const c: Record<string, string> = {
    indigo: "bg-indigo-600 hover:bg-indigo-500",
    emerald: "bg-emerald-600 hover:bg-emerald-500",
    rose: "bg-rose-600 hover:bg-rose-500",
    zinc: "bg-zinc-700 hover:bg-zinc-600",
  };
  return (
    <button
      onClick={onClick}
      disabled={busy}
      className={`rounded-lg px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50 ${c[variant]}`}
    >
      {busy ? "…" : children}
    </button>
  );
}

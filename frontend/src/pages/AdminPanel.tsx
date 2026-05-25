import { useCallback, useEffect, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import {
  getAssociatedTokenAddressSync,
  getAccount,
  TokenAccountNotFoundError,
} from "@solana/spl-token";
import toast from "react-hot-toast";
import { useAnchorProgram, useReadonlyProgram } from "../program/program";
import {
  acceptAdmin,
  cancelAdminTransfer,
  fetchConfig,
  proposeAdmin,
  updateConfig,
  type ConfigAccount,
} from "../program/escrow";
import { Card, Field, Pill } from "../components/Card";

export function AdminPanel() {
  const { publicKey } = useWallet();
  const ro = useReadonlyProgram();
  const [config, setConfig] = useState<{
    pda: PublicKey;
    data: ConfigAccount;
  } | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    setConfig(await fetchConfig(ro));
    setLoading(false);
  }, [ro]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  if (loading) {
    return <Card title="Admin">Loading…</Card>;
  }
  if (!config) {
    return (
      <Card title="Admin">
        <p className="text-sm text-zinc-400">
          Config is not initialized yet. Initialize it from the top panel first.
        </p>
      </Card>
    );
  }
  if (!publicKey) return null;

  const isAdmin = publicKey.equals(config.data.admin);
  const isPending = publicKey.equals(config.data.pendingAdmin);

  if (!isAdmin && !isPending) {
    return (
      <Card title="Admin">
        <p className="text-sm text-zinc-400">
          Your wallet is not the marketplace admin or pending admin. Switch
          wallets to make changes.
        </p>
        <div className="mt-3 text-xs text-zinc-500">
          Current admin:{" "}
          <span className="font-mono">
            {config.data.admin.toBase58()}
          </span>
        </div>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <TreasuryCard config={config.data} onChange={refresh} />
      {isAdmin && <UpdateConfigCard config={config.data} onChange={refresh} />}
      <AdminTransferCard
        config={config.data}
        isAdmin={isAdmin}
        isPending={isPending}
        onChange={refresh}
      />
    </div>
  );
}

function TreasuryCard({
  config,
}: {
  config: ConfigAccount;
  onChange: () => void;
}) {
  const { connection } = useConnection();
  const [balance, setBalance] = useState<string | null>(null);
  const [ata, setAta] = useState<PublicKey | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    (async () => {
      const a = getAssociatedTokenAddressSync(
        config.paymentMint,
        config.treasury,
        true
      );
      setAta(a);
      try {
        const info = await getAccount(connection, a);
        setBalance(info.amount.toString());
        setMissing(false);
      } catch (e) {
        if (e instanceof TokenAccountNotFoundError) setMissing(true);
        setBalance(null);
      }
    })();
  }, [connection, config.paymentMint, config.treasury]);

  return (
    <Card title="Treasury">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Treasury wallet" value={config.treasury.toBase58()} mono />
        <Field
          label="Treasury ATA (fees flow here)"
          value={ata?.toBase58() ?? "—"}
          mono
        />
        <Field
          label="Current ATA balance (base units)"
          value={
            missing
              ? "ATA not yet created (auto-created on first confirm_received)"
              : balance ?? "—"
          }
          mono
        />
        <Field
          label="Lifetime fees (program accounting)"
          value={config.totalFeesCollected.toString()}
          mono
        />
      </div>
      <p className="mt-3 text-xs text-zinc-500">
        Fees are routed directly to the treasury's associated token account on
        every <code className="font-mono">confirm_received</code> call. There is
        no separate <code className="font-mono">withdraw_fees</code> instruction
        — the treasury wallet simply owns the ATA and can spend the balance with
        any standard SPL token transfer.
      </p>
    </Card>
  );
}

function UpdateConfigCard({
  config,
  onChange,
}: {
  config: ConfigAccount;
  onChange: () => void;
}) {
  const program = useAnchorProgram();
  const { publicKey } = useWallet();
  const [feeBps, setFeeBps] = useState<string>(String(config.feeBps));
  const [timeout, setTimeout] = useState<string>(
    String(config.timeoutSeconds.toString())
  );
  const [treasury, setTreasury] = useState<string>(config.treasury.toBase58());
  const [paused, setPaused] = useState(config.paused);
  const [busy, setBusy] = useState(false);

  const dirty =
    Number(feeBps) !== config.feeBps ||
    timeout !== config.timeoutSeconds.toString() ||
    treasury.trim() !== config.treasury.toBase58() ||
    paused !== config.paused;

  const submit = async (only?: "pause-toggle") => {
    if (!program || !publicKey) return;
    setBusy(true);
    try {
      const fields = only === "pause-toggle"
        ? { paused: !config.paused }
        : {
            feeBps: Number(feeBps) !== config.feeBps ? Number(feeBps) : null,
            timeoutSeconds:
              timeout !== config.timeoutSeconds.toString() ? Number(timeout) : null,
            treasury:
              treasury.trim() !== config.treasury.toBase58()
                ? new PublicKey(treasury.trim())
                : null,
            paused: paused !== config.paused ? paused : null,
          };
      const sig = await updateConfig(program, publicKey, fields);
      toast.success(`update_config: ${sig.slice(0, 8)}…`);
      onChange();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      title="Update config"
      action={
        <div className="flex items-center gap-2">
          {config.paused ? (
            <Pill tone="rose">Paused</Pill>
          ) : (
            <Pill tone="emerald">Active</Pill>
          )}
          <button
            disabled={busy}
            onClick={() => submit("pause-toggle")}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-50 ${
              config.paused
                ? "bg-emerald-600 hover:bg-emerald-500"
                : "bg-rose-600 hover:bg-rose-500"
            }`}
          >
            {config.paused ? "Unpause marketplace" : "Pause marketplace"}
          </button>
        </div>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-xs">
          Fee (bps, 0–1500)
          <input
            type="number"
            min={0}
            max={1500}
            value={feeBps}
            onChange={(e) => setFeeBps(e.target.value)}
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          Timeout (seconds, 86400–5184000)
          <input
            type="number"
            min={86_400}
            max={5_184_000}
            value={timeout}
            onChange={(e) => setTimeout(e.target.value)}
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs sm:col-span-2">
          Treasury pubkey
          <input
            value={treasury}
            onChange={(e) => setTreasury(e.target.value)}
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 font-mono text-xs"
          />
        </label>
        <label className="flex items-center gap-2 text-xs">
          <input
            type="checkbox"
            checked={paused}
            onChange={(e) => setPaused(e.target.checked)}
            className="accent-indigo-500"
          />
          Paused
        </label>
        <div className="sm:col-span-2">
          <button
            disabled={!dirty || busy}
            onClick={() => submit()}
            className="w-full rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold hover:bg-indigo-500 disabled:opacity-50"
          >
            {busy ? "Submitting…" : dirty ? "Submit changes" : "No changes"}
          </button>
        </div>
      </div>
    </Card>
  );
}

function AdminTransferCard({
  config,
  isAdmin,
  isPending,
  onChange,
}: {
  config: ConfigAccount;
  isAdmin: boolean;
  isPending: boolean;
  onChange: () => void;
}) {
  const program = useAnchorProgram();
  const { publicKey } = useWallet();
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);

  const hasPending = !config.pendingAdmin.equals(PublicKey.default);

  const run = async (label: string, fn: () => Promise<string>) => {
    setBusy(true);
    try {
      const sig = await fn();
      toast.success(`${label}: ${sig.slice(0, 8)}…`);
      onChange();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Admin transfer (two-step)">
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Current admin" value={config.admin.toBase58()} mono />
          <Field
            label="Pending admin"
            value={
              hasPending ? config.pendingAdmin.toBase58() : "— (no proposal)"
            }
            mono
          />
        </div>

        {isAdmin && !hasPending && (
          <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
            <input
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              placeholder="new admin pubkey"
              className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 font-mono text-xs"
            />
            <button
              disabled={!target || busy || !publicKey}
              onClick={() =>
                run("propose_admin", () =>
                  proposeAdmin(program!, publicKey!, new PublicKey(target.trim()))
                )
              }
              className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold hover:bg-indigo-500 disabled:opacity-50"
            >
              Propose
            </button>
          </div>
        )}

        {isAdmin && hasPending && (
          <div className="flex gap-2">
            <button
              disabled={busy}
              onClick={() =>
                run("cancel_admin_transfer", () =>
                  cancelAdminTransfer(program!, publicKey!)
                )
              }
              className="rounded-lg bg-zinc-700 px-4 py-2 text-xs font-semibold hover:bg-zinc-600 disabled:opacity-50"
            >
              Cancel pending transfer
            </button>
          </div>
        )}

        {isPending && (
          <div className="flex gap-2">
            <button
              disabled={busy}
              onClick={() =>
                run("accept_admin", () => acceptAdmin(program!, publicKey!))
              }
              className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold hover:bg-emerald-500 disabled:opacity-50"
            >
              Accept admin role
            </button>
          </div>
        )}

        <p className="text-xs text-zinc-500">
          Two-step transfer: the current admin proposes a new pubkey, then that
          pubkey must sign an <code className="font-mono">accept_admin</code> tx
          with its own wallet. The proposer can cancel at any time before the
          target accepts. The zero-pubkey and self-proposal are rejected
          on-chain.
        </p>
      </div>
    </Card>
  );
}

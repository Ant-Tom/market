import { useCallback, useEffect, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import toast from "react-hot-toast";
import { useAnchorProgram, useReadonlyProgram } from "../program/program";
import {
  fetchConfig,
  initializeConfig,
  type ConfigAccount,
} from "../program/escrow";
import { Card, Field, Pill } from "../components/Card";

export function ConfigPanel() {
  const ro = useReadonlyProgram();
  const program = useAnchorProgram();
  const { publicKey } = useWallet();

  const [config, setConfig] = useState<{
    pda: PublicKey;
    data: ConfigAccount;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [showInit, setShowInit] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    const c = await fetchConfig(ro);
    setConfig(c);
    setLoading(false);
  }, [ro]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  if (loading) {
    return (
      <Card title="Marketplace config">
        <p className="text-sm text-zinc-500">Loading…</p>
      </Card>
    );
  }

  if (!config) {
    return (
      <Card
        title="Marketplace config"
        action={
          program ? (
            <button
              onClick={() => setShowInit((v) => !v)}
              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold hover:bg-indigo-500"
            >
              {showInit ? "Hide" : "Initialize"}
            </button>
          ) : null
        }
      >
        <p className="text-sm text-zinc-400">
          Config PDA not initialized yet. Connect a wallet and run{" "}
          <code className="rounded bg-zinc-800 px-1 py-0.5 font-mono text-xs">
            initialize_config
          </code>{" "}
          to bootstrap the marketplace.
        </p>
        {showInit && program && publicKey ? (
          <InitForm
            admin={publicKey}
            onDone={() => {
              setShowInit(false);
              refresh();
            }}
          />
        ) : null}
      </Card>
    );
  }

  const fmtTimeout = (sec: number) => {
    const d = Math.round(sec / 86400);
    return `${d}d (${sec.toLocaleString()}s)`;
  };

  return (
    <Card
      title="Marketplace config"
      action={
        <div className="flex items-center gap-2">
          {config.data.paused ? (
            <Pill tone="rose">Paused</Pill>
          ) : (
            <Pill tone="emerald">Active</Pill>
          )}
          <button
            onClick={refresh}
            className="rounded-lg border border-zinc-700 px-2.5 py-1 text-xs hover:border-zinc-500"
          >
            Refresh
          </button>
        </div>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Admin"
          value={config.data.admin.toBase58()}
          mono
        />
        <Field
          label="Pending admin"
          value={
            config.data.pendingAdmin.equals(PublicKey.default)
              ? "—"
              : config.data.pendingAdmin.toBase58()
          }
          mono
        />
        <Field
          label="Treasury"
          value={config.data.treasury.toBase58()}
          mono
        />
        <Field
          label="Payment mint"
          value={config.data.paymentMint.toBase58()}
          mono
        />
        <Field
          label="Fee"
          value={`${(config.data.feeBps / 100).toFixed(2)}% (${config.data.feeBps} bps)`}
        />
        <Field
          label="Timeout"
          value={fmtTimeout(config.data.timeoutSeconds.toNumber())}
        />
        <Field
          label="Total escrows"
          value={config.data.totalEscrows.toString()}
        />
        <Field
          label="Total volume / fees"
          value={`${config.data.totalVolume.toString()} / ${config.data.totalFeesCollected.toString()}`}
          mono
        />
      </div>
    </Card>
  );
}

function InitForm({
  admin,
  onDone,
}: {
  admin: PublicKey;
  onDone: () => void;
}) {
  const program = useAnchorProgram()!;
  const [mint, setMint] = useState(
    "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" // devnet USDC
  );
  const [feeBps, setFeeBps] = useState(800);
  const [timeout, setTimeout] = useState(60 * 60 * 24 * 14);
  const [treasury, setTreasury] = useState("");
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    try {
      const mintPk = new PublicKey(mint.trim());
      const treasuryPk = treasury.trim() ? new PublicKey(treasury.trim()) : null;
      const sig = await initializeConfig(
        program,
        admin,
        mintPk,
        feeBps,
        timeout,
        treasuryPk
      );
      toast.success(`Initialized: ${sig.slice(0, 8)}…`);
      onDone();
    } catch (e: unknown) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-4 grid gap-3 rounded-xl border border-zinc-800 bg-zinc-950/60 p-4 sm:grid-cols-2">
      <label className="flex flex-col gap-1 text-xs">
        Payment mint (SPL)
        <input
          value={mint}
          onChange={(e) => setMint(e.target.value)}
          className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 font-mono text-xs"
        />
      </label>
      <label className="flex flex-col gap-1 text-xs">
        Treasury (optional, default = admin)
        <input
          value={treasury}
          placeholder="leave blank for admin"
          onChange={(e) => setTreasury(e.target.value)}
          className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 font-mono text-xs"
        />
      </label>
      <label className="flex flex-col gap-1 text-xs">
        Fee (bps, max 1500)
        <input
          type="number"
          min={0}
          max={1500}
          value={feeBps}
          onChange={(e) => setFeeBps(Number(e.target.value))}
          className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2"
        />
      </label>
      <label className="flex flex-col gap-1 text-xs">
        Timeout (seconds, 1d–60d)
        <input
          type="number"
          min={86_400}
          max={5_184_000}
          value={timeout}
          onChange={(e) => setTimeout(Number(e.target.value))}
          className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2"
        />
      </label>
      <div className="sm:col-span-2">
        <button
          onClick={run}
          disabled={busy}
          className="w-full rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold hover:bg-indigo-500 disabled:opacity-50"
        >
          {busy ? "Initializing…" : "Submit initialize_config"}
        </button>
      </div>
    </div>
  );
}

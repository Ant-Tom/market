import { useEffect, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { BN } from "@coral-xyz/anchor";
import toast from "react-hot-toast";
import { useAnchorProgram, useReadonlyProgram } from "../program/program";
import {
  createEscrow,
  fetchConfig,
  sha256,
  type ConfigAccount,
} from "../program/escrow";
import { Card } from "../components/Card";

const DEFAULT_DECIMALS = 6; // USDC

export function CreateEscrowForm() {
  const program = useAnchorProgram();
  const ro = useReadonlyProgram();
  const { publicKey } = useWallet();

  const [config, setConfig] = useState<{
    pda: PublicKey;
    data: ConfigAccount;
  } | null>(null);

  const [seller, setSeller] = useState("");
  const [listingLabel, setListingLabel] = useState("");
  const [amount, setAmount] = useState("10");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetchConfig(ro).then(setConfig);
  }, [ro]);

  if (!config || !publicKey) return null;

  const submit = async () => {
    if (!program) return;
    setBusy(true);
    try {
      const sellerPk = new PublicKey(seller.trim());
      if (sellerPk.equals(publicKey)) {
        throw new Error("Buyer and seller must differ");
      }
      const listingId = await sha256(
        listingLabel.trim() || `${publicKey.toBase58()}-${Date.now()}`
      );
      const base = new BN(
        Math.round(Number(amount) * Math.pow(10, DEFAULT_DECIMALS))
      );
      if (base.lten(0)) throw new Error("Amount must be > 0");

      const res = await createEscrow(
        program,
        publicKey,
        sellerPk,
        config.data.paymentMint,
        listingId,
        base
      );
      toast.success(
        `Escrow created: ${res.escrow.toBase58().slice(0, 8)}… (tx ${res.signature.slice(0, 8)}…)`
      );
      setSeller("");
      setListingLabel("");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Create escrow (as buyer)">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-xs sm:col-span-2">
          Seller pubkey
          <input
            value={seller}
            onChange={(e) => setSeller(e.target.value)}
            placeholder="So1lAna1111…"
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 font-mono text-xs"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          Listing label (off-chain, hashed)
          <input
            value={listingLabel}
            onChange={(e) => setListingLabel(e.target.value)}
            placeholder="iphone-15-pro-001"
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          Amount (in token units, decimals={DEFAULT_DECIMALS})
          <input
            type="number"
            value={amount}
            min={0}
            step="0.01"
            onChange={(e) => setAmount(e.target.value)}
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs"
          />
        </label>
        <p className="text-xs text-zinc-500 sm:col-span-2">
          You will lock <strong>{amount || 0}</strong> + fee (
          {((config.data.feeBps / 100) * Number(amount || 0)).toFixed(4)})
          in the vault. Vault PDA is closed and refunded on confirm / cancel /
          timeout.
        </p>
        <div className="sm:col-span-2">
          <button
            disabled={busy || !seller}
            onClick={submit}
            className="w-full rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold hover:bg-indigo-500 disabled:opacity-50"
          >
            {busy ? "Submitting…" : "Create escrow"}
          </button>
        </div>
      </div>
    </Card>
  );
}

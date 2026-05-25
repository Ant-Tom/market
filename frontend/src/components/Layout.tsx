import { useConnection } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import type { ReactNode } from "react";
import {
  setActiveCluster,
  useClusterStore,
  type Cluster,
} from "../wallet/clusterStore";
import { PROGRAM_ID } from "../program/program";

export function Layout({ children }: { children: ReactNode }) {
  const cluster = useClusterStore((s) => s.cluster);
  const { connection } = useConnection();

  return (
    <div className="min-h-screen">
      <header className="border-b border-zinc-800 bg-zinc-950/80 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div>
            <div className="flex items-baseline gap-3">
              <span className="text-xl font-bold tracking-tight">
                Ghost<span className="text-indigo-400">Market</span>
              </span>
              <span className="rounded-md bg-zinc-800 px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                escrow v1.1
              </span>
            </div>
            <div className="mt-1 flex items-center gap-2 text-[11px] text-zinc-500">
              <span className="font-mono">{PROGRAM_ID.toBase58()}</span>
              <span>·</span>
              <span className="font-mono">{connection.rpcEndpoint}</span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <ClusterSelector cluster={cluster} />
            <WalletMultiButton />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-8">{children}</main>

      <footer className="mx-auto max-w-6xl px-6 pb-10 pt-4 text-center text-xs text-zinc-600">
        P2P USDC escrow on Solana · {cluster}
      </footer>
    </div>
  );
}

function ClusterSelector({ cluster }: { cluster: Cluster }) {
  return (
    <select
      value={cluster}
      onChange={(e) => {
        setActiveCluster(e.target.value as Cluster);
        // Force a hard refresh so wallet adapter rewires the connection.
        window.location.reload();
      }}
      className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-2 text-xs"
    >
      <option value="localnet">localnet</option>
      <option value="devnet">devnet</option>
      <option value="mainnet-beta">mainnet</option>
    </select>
  );
}

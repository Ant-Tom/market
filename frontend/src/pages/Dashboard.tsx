import { useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { ConfigPanel } from "./ConfigPanel";
import { CreateEscrowForm } from "./CreateEscrowForm";
import { EscrowList } from "./EscrowList";
import { AdminPanel } from "./AdminPanel";
import { EventsHistory } from "./EventsHistory";

type Tab = "trades" | "admin" | "events";

export function Dashboard() {
  const { connected } = useWallet();
  const [tab, setTab] = useState<Tab>("trades");

  if (!connected) {
    return (
      <div className="space-y-8">
        <ConfigPanel />
        <div className="rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/30 p-12 text-center text-sm text-zinc-400">
          <p className="text-lg font-semibold text-zinc-100">
            Connect a wallet to continue
          </p>
          <p className="mt-2">
            Initialize the marketplace, create escrows, or manage your existing
            trades.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <ConfigPanel />

      <nav className="flex gap-1 overflow-x-auto rounded-2xl border border-zinc-800 bg-zinc-900/40 p-1">
        <TabBtn current={tab} value="trades" onClick={setTab}>
          Trades
        </TabBtn>
        <TabBtn current={tab} value="admin" onClick={setTab}>
          Admin
        </TabBtn>
        <TabBtn current={tab} value="events" onClick={setTab}>
          Events
        </TabBtn>
      </nav>

      {tab === "trades" && (
        <div className="space-y-6">
          <CreateEscrowForm />
          <EscrowList />
        </div>
      )}
      {tab === "admin" && <AdminPanel />}
      {tab === "events" && <EventsHistory />}
    </div>
  );
}

function TabBtn({
  current,
  value,
  onClick,
  children,
}: {
  current: Tab;
  value: Tab;
  onClick: (v: Tab) => void;
  children: React.ReactNode;
}) {
  const active = current === value;
  return (
    <button
      onClick={() => onClick(value)}
      className={`flex-1 rounded-xl px-4 py-2 text-sm font-semibold transition ${
        active
          ? "bg-indigo-600 text-white"
          : "text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200"
      }`}
    >
      {children}
    </button>
  );
}

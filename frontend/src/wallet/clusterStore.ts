import { useSyncExternalStore } from "react";

export type Cluster = "localnet" | "devnet" | "mainnet-beta";

const CLUSTER_STORAGE_KEY = "ghostmarket:cluster";

let currentCluster: Cluster = (typeof localStorage !== "undefined" &&
  (localStorage.getItem(CLUSTER_STORAGE_KEY) as Cluster | null)) || "localnet";

const listeners = new Set<() => void>();

function setCluster(next: Cluster) {
  currentCluster = next;
  if (typeof localStorage !== "undefined") {
    localStorage.setItem(CLUSTER_STORAGE_KEY, next);
  }
  for (const fn of listeners) fn();
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function getSnapshot() {
  return currentCluster;
}

export function useClusterStore<T>(selector: (s: { cluster: Cluster }) => T) {
  return useSyncExternalStore(
    subscribe,
    () => selector({ cluster: getSnapshot() }),
    () => selector({ cluster: "localnet" })
  );
}

export function setActiveCluster(next: Cluster) {
  setCluster(next);
}

export function clusterEndpoint(c: Cluster): string {
  switch (c) {
    case "localnet":
      return "http://127.0.0.1:8899";
    case "devnet":
      return "https://api.devnet.solana.com";
    case "mainnet-beta":
      return "https://api.mainnet-beta.solana.com";
  }
}

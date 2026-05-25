import { useMemo } from "react";
import { AnchorProvider, Program, setProvider } from "@coral-xyz/anchor";
import type { Wallet } from "@coral-xyz/anchor";
import {
  useAnchorWallet,
  useConnection,
} from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import idlJson from "../idl/ghostmarket_escrow.json";
import type { GhostmarketEscrow } from "../idl/ghostmarket_escrow";

export const PROGRAM_ID = new PublicKey(
  (idlJson as { address: string }).address
);

const enc = new TextEncoder();
export const CONFIG_SEED = enc.encode("config");
export const ESCROW_SEED = enc.encode("escrow");
export const VAULT_SEED = enc.encode("vault");

export function configPda(): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([CONFIG_SEED], PROGRAM_ID);
}

export function escrowPda(
  buyer: PublicKey,
  seller: PublicKey,
  listingId: Uint8Array
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [ESCROW_SEED, buyer.toBuffer(), seller.toBuffer(), listingId],
    PROGRAM_ID
  );
}

export function vaultPda(escrow: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [VAULT_SEED, escrow.toBuffer()],
    PROGRAM_ID
  );
}

export function useAnchorProgram(): Program<GhostmarketEscrow> | null {
  const { connection } = useConnection();
  const wallet = useAnchorWallet();

  return useMemo(() => {
    if (!wallet) return null;
    const provider = new AnchorProvider(connection, wallet as Wallet, {
      commitment: "confirmed",
    });
    setProvider(provider);
    return new Program<GhostmarketEscrow>(
      idlJson as unknown as GhostmarketEscrow,
      provider
    );
  }, [connection, wallet]);
}

export function useReadonlyProgram(): Program<GhostmarketEscrow> {
  const { connection } = useConnection();

  return useMemo(() => {
    const dummy = {
      publicKey: PublicKey.default,
      signTransaction: async () => {
        throw new Error("readonly");
      },
      signAllTransactions: async () => {
        throw new Error("readonly");
      },
    };
    const provider = new AnchorProvider(connection, dummy as unknown as Wallet, {
      commitment: "confirmed",
    });
    return new Program<GhostmarketEscrow>(
      idlJson as unknown as GhostmarketEscrow,
      provider
    );
  }, [connection]);
}

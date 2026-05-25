import { Program, BN } from "@coral-xyz/anchor";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { PublicKey, SystemProgram } from "@solana/web3.js";
import type { GhostmarketEscrow } from "../idl/ghostmarket_escrow";
import { configPda, escrowPda, vaultPda } from "./program";

export const TX_DEFAULT_COMMITMENT = "confirmed";

export type EscrowStatus =
  | { pending: Record<string, never> }
  | { shipped: Record<string, never> }
  | { completed: Record<string, never> }
  | { refunded: Record<string, never> }
  | { cancelled: Record<string, never> };

export function statusLabel(s: EscrowStatus): string {
  if ("pending" in s) return "Pending";
  if ("shipped" in s) return "Shipped";
  if ("completed" in s) return "Completed";
  if ("refunded" in s) return "Refunded";
  return "Cancelled";
}

export function statusColor(s: EscrowStatus): string {
  if ("pending" in s) return "bg-yellow-500/15 text-yellow-300";
  if ("shipped" in s) return "bg-blue-500/15 text-blue-300";
  if ("completed" in s) return "bg-emerald-500/15 text-emerald-300";
  if ("refunded" in s) return "bg-orange-500/15 text-orange-300";
  return "bg-zinc-500/15 text-zinc-300";
}

export async function sha256(s: string): Promise<Uint8Array> {
  const data = new TextEncoder().encode(s);
  const hash = await window.crypto.subtle.digest("SHA-256", data);
  return new Uint8Array(hash);
}

export function bytesToHex(b: Uint8Array): string {
  return Array.from(b)
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");
}

export type ConfigAccount = Awaited<
  ReturnType<Program<GhostmarketEscrow>["account"]["config"]["fetch"]>
>;
export type EscrowAccount = Awaited<
  ReturnType<Program<GhostmarketEscrow>["account"]["escrow"]["fetch"]>
>;

export async function fetchConfig(
  program: Program<GhostmarketEscrow>
): Promise<{ pda: PublicKey; data: ConfigAccount } | null> {
  const [pda] = configPda();
  try {
    const data = await program.account.config.fetch(pda);
    return { pda, data };
  } catch {
    return null;
  }
}

export async function fetchAllEscrows(
  program: Program<GhostmarketEscrow>
): Promise<{ pubkey: PublicKey; account: EscrowAccount }[]> {
  const items = await program.account.escrow.all();
  return items.map((it) => ({ pubkey: it.publicKey, account: it.account }));
}

export async function updateConfig(
  program: Program<GhostmarketEscrow>,
  admin: PublicKey,
  fields: {
    feeBps?: number | null;
    timeoutSeconds?: number | null;
    treasury?: PublicKey | null;
    paused?: boolean | null;
  }
): Promise<string> {
  const [config] = configPda();
  return program.methods
    .updateConfig(
      fields.feeBps == null ? null : fields.feeBps,
      fields.timeoutSeconds == null ? null : new BN(fields.timeoutSeconds),
      fields.treasury ?? null,
      fields.paused == null ? null : fields.paused
    )
    .accountsStrict({ config, admin })
    .rpc({ commitment: TX_DEFAULT_COMMITMENT });
}

export async function proposeAdmin(
  program: Program<GhostmarketEscrow>,
  admin: PublicKey,
  newAdmin: PublicKey
): Promise<string> {
  const [config] = configPda();
  return program.methods
    .proposeAdmin(newAdmin)
    .accountsStrict({ config, admin })
    .rpc({ commitment: TX_DEFAULT_COMMITMENT });
}

export async function acceptAdmin(
  program: Program<GhostmarketEscrow>,
  newAdmin: PublicKey
): Promise<string> {
  const [config] = configPda();
  return program.methods
    .acceptAdmin()
    .accountsStrict({ config, newAdmin })
    .rpc({ commitment: TX_DEFAULT_COMMITMENT });
}

export async function cancelAdminTransfer(
  program: Program<GhostmarketEscrow>,
  admin: PublicKey
): Promise<string> {
  const [config] = configPda();
  return program.methods
    .cancelAdminTransfer()
    .accountsStrict({ config, admin })
    .rpc({ commitment: TX_DEFAULT_COMMITMENT });
}

export async function initializeConfig(
  program: Program<GhostmarketEscrow>,
  admin: PublicKey,
  paymentMint: PublicKey,
  feeBps: number,
  timeoutSeconds: number,
  treasury: PublicKey | null
): Promise<string> {
  const [config] = configPda();
  return program.methods
    .initializeConfig(feeBps, new BN(timeoutSeconds), treasury)
    .accountsStrict({
      config,
      paymentMint,
      admin,
      systemProgram: SystemProgram.programId,
    })
    .rpc({ commitment: TX_DEFAULT_COMMITMENT });
}

export async function createEscrow(
  program: Program<GhostmarketEscrow>,
  buyer: PublicKey,
  seller: PublicKey,
  paymentMint: PublicKey,
  listingId: Uint8Array,
  amountBaseUnits: BN
): Promise<{ signature: string; escrow: PublicKey; vault: PublicKey }> {
  const [config] = configPda();
  const [escrow] = escrowPda(buyer, seller, listingId);
  const [vault] = vaultPda(escrow);
  const buyerAta = getAssociatedTokenAddressSync(paymentMint, buyer);

  const signature = await program.methods
    .createEscrow(Array.from(listingId), amountBaseUnits)
    .accountsStrict({
      config,
      escrow,
      vault,
      paymentMint,
      buyerTokenAccount: buyerAta,
      buyer,
      seller,
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .rpc({ commitment: TX_DEFAULT_COMMITMENT });

  return { signature, escrow, vault };
}

export async function markShipped(
  program: Program<GhostmarketEscrow>,
  escrow: PublicKey,
  seller: PublicKey,
  trackingHash: Uint8Array
): Promise<string> {
  return program.methods
    .markShipped(Array.from(trackingHash))
    .accountsStrict({ escrow, seller })
    .rpc({ commitment: TX_DEFAULT_COMMITMENT });
}

export async function confirmReceived(
  program: Program<GhostmarketEscrow>,
  buyer: PublicKey,
  seller: PublicKey,
  treasury: PublicKey,
  paymentMint: PublicKey,
  listingId: Uint8Array
): Promise<string> {
  const [config] = configPda();
  const [escrow] = escrowPda(buyer, seller, listingId);
  const [vault] = vaultPda(escrow);

  return program.methods
    .confirmReceived()
    .accountsStrict({
      config,
      escrow,
      vault,
      paymentMint,
      sellerTokenAccount: getAssociatedTokenAddressSync(paymentMint, seller),
      sellerPubkey: seller,
      treasuryTokenAccount: getAssociatedTokenAddressSync(paymentMint, treasury),
      treasuryPubkey: treasury,
      buyer,
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .rpc({ commitment: TX_DEFAULT_COMMITMENT });
}

export async function claimTimeout(
  program: Program<GhostmarketEscrow>,
  buyer: PublicKey,
  seller: PublicKey,
  paymentMint: PublicKey,
  listingId: Uint8Array
): Promise<string> {
  const [config] = configPda();
  const [escrow] = escrowPda(buyer, seller, listingId);
  const [vault] = vaultPda(escrow);

  return program.methods
    .claimTimeout()
    .accountsStrict({
      config,
      escrow,
      vault,
      paymentMint,
      buyerTokenAccount: getAssociatedTokenAddressSync(paymentMint, buyer),
      buyer,
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .rpc({ commitment: TX_DEFAULT_COMMITMENT });
}

export async function cancelBeforeShip(
  program: Program<GhostmarketEscrow>,
  signer: PublicKey,
  buyer: PublicKey,
  seller: PublicKey,
  paymentMint: PublicKey,
  listingId: Uint8Array
): Promise<string> {
  const [config] = configPda();
  const [escrow] = escrowPda(buyer, seller, listingId);
  const [vault] = vaultPda(escrow);

  return program.methods
    .cancelBeforeShip()
    .accountsStrict({
      config,
      escrow,
      vault,
      paymentMint,
      buyerTokenAccount: getAssociatedTokenAddressSync(paymentMint, buyer),
      buyer,
      buyerSignerPayer: buyer,
      signer,
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .rpc({ commitment: TX_DEFAULT_COMMITMENT });
}

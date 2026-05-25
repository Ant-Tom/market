import * as anchor from "@coral-xyz/anchor";
import { Program, BN } from "@coral-xyz/anchor";
import {
  PublicKey,
  Keypair,
  SystemProgram,
  LAMPORTS_PER_SOL,
} from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  createMint,
  createAssociatedTokenAccount,
  mintTo,
  getAssociatedTokenAddress,
  getAccount,
  transfer,
} from "@solana/spl-token";
import { GhostmarketEscrow } from "../target/types/ghostmarket_escrow";
import { expect } from "chai";
import { createHash } from "crypto";

const CONFIG_SEED = Buffer.from("config");
const ESCROW_SEED = Buffer.from("escrow");
const VAULT_SEED = Buffer.from("vault");

const FEE_BPS = 800;
const TIMEOUT_SECONDS = 60 * 60 * 24 * 14;
const USDC_DECIMALS = 6;

describe("ghostmarket-escrow", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const program = anchor.workspace.GhostmarketEscrow as Program<GhostmarketEscrow>;
  const connection = provider.connection;

  let admin: Keypair;
  let treasury: Keypair;
  let usdcMint: PublicKey;
  let configPda: PublicKey;

  const fundSol = async (kp: Keypair, sol = 5) => {
    const sig = await connection.requestAirdrop(kp.publicKey, sol * LAMPORTS_PER_SOL);
    await connection.confirmTransaction(sig, "confirmed");
  };

  const mkUser = async (mint: PublicKey, mintAmount = 0): Promise<{
    kp: Keypair;
    ata: PublicKey;
  }> => {
    const kp = Keypair.generate();
    await fundSol(kp);
    const ata = await createAssociatedTokenAccount(
      connection,
      kp,
      mint,
      kp.publicKey
    );
    if (mintAmount > 0) {
      await mintTo(connection, admin, mint, ata, admin, mintAmount);
    }
    return { kp, ata };
  };

  const escrowPda = (buyer: PublicKey, seller: PublicKey, listingId: Buffer) =>
    PublicKey.findProgramAddressSync(
      [ESCROW_SEED, buyer.toBuffer(), seller.toBuffer(), listingId],
      program.programId
    )[0];

  const vaultPda = (escrow: PublicKey) =>
    PublicKey.findProgramAddressSync(
      [VAULT_SEED, escrow.toBuffer()],
      program.programId
    )[0];

  const listingHash = (s: string): Buffer =>
    createHash("sha256").update(s).digest();

  before(async () => {
    admin = Keypair.generate();
    treasury = Keypair.generate();
    await fundSol(admin, 20);
    await fundSol(treasury, 1);

    usdcMint = await createMint(
      connection,
      admin,
      admin.publicKey,
      null,
      USDC_DECIMALS
    );

    [configPda] = PublicKey.findProgramAddressSync([CONFIG_SEED], program.programId);
  });

  it("initializes config", async () => {
    await program.methods
      .initializeConfig(FEE_BPS, new BN(TIMEOUT_SECONDS), treasury.publicKey)
      .accountsStrict({
        config: configPda,
        paymentMint: usdcMint,
        admin: admin.publicKey,
        systemProgram: SystemProgram.programId,
      })
      .signers([admin])
      .rpc();

    const cfg = await program.account.config.fetch(configPda);
    expect(cfg.feeBps).to.equal(FEE_BPS);
    expect(cfg.timeoutSeconds.toNumber()).to.equal(TIMEOUT_SECONDS);
    expect(cfg.admin.toBase58()).to.equal(admin.publicKey.toBase58());
    expect(cfg.pendingAdmin.toBase58()).to.equal(PublicKey.default.toBase58());
    expect(cfg.treasury.toBase58()).to.equal(treasury.publicKey.toBase58());
    expect(cfg.paymentMint.toBase58()).to.equal(usdcMint.toBase58());
    expect(cfg.paused).to.be.false;
  });

  it("happy path: buyer pays → seller ships → buyer confirms → seller paid, fee to treasury", async () => {
    const buyer = await mkUser(usdcMint, 1_000_000_000);
    const seller = await mkUser(usdcMint);
    const listingId = listingHash("iphone-15-pro-max-256gb-001");
    const amount = new BN(100_000_000);

    const escrow = escrowPda(buyer.kp.publicKey, seller.kp.publicKey, listingId);
    const vault = vaultPda(escrow);

    await program.methods
      .createEscrow([...listingId], amount)
      .accountsStrict({
        config: configPda,
        escrow,
        vault,
        paymentMint: usdcMint,
        buyerTokenAccount: buyer.ata,
        buyer: buyer.kp.publicKey,
        seller: seller.kp.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([buyer.kp])
      .rpc();

    const e1 = await program.account.escrow.fetch(escrow);
    expect(e1.amount.toNumber()).to.equal(amount.toNumber());
    expect(e1.feeAmount.toNumber()).to.equal((amount.toNumber() * FEE_BPS) / 10_000);
    expect(JSON.stringify(e1.status)).to.equal('{"pending":{}}');

    const vaultBal = (await getAccount(connection, vault)).amount;
    expect(Number(vaultBal)).to.equal(amount.toNumber() + e1.feeAmount.toNumber());

    const trackingHash = createHash("sha256").update("CDEK1234567890").digest();
    await program.methods
      .markShipped([...trackingHash])
      .accountsStrict({ escrow, seller: seller.kp.publicKey })
      .signers([seller.kp])
      .rpc();

    const e2 = await program.account.escrow.fetch(escrow);
    expect(JSON.stringify(e2.status)).to.equal('{"shipped":{}}');

    const treasuryAta = await getAssociatedTokenAddress(usdcMint, treasury.publicKey);

    await program.methods
      .confirmReceived()
      .accountsStrict({
        config: configPda,
        escrow,
        vault,
        paymentMint: usdcMint,
        sellerTokenAccount: seller.ata,
        sellerPubkey: seller.kp.publicKey,
        treasuryTokenAccount: treasuryAta,
        treasuryPubkey: treasury.publicKey,
        buyer: buyer.kp.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([buyer.kp])
      .rpc();

    const sellerBal = (await getAccount(connection, seller.ata)).amount;
    expect(Number(sellerBal)).to.equal(amount.toNumber());

    const treasuryBal = (await getAccount(connection, treasuryAta)).amount;
    expect(Number(treasuryBal)).to.equal((amount.toNumber() * FEE_BPS) / 10_000);

    const escrowAfter = await connection.getAccountInfo(escrow);
    expect(escrowAfter).to.be.null;
    const vaultAfter = await connection.getAccountInfo(vault);
    expect(vaultAfter).to.be.null;
  });

  it("rejects self-purchase (buyer == seller)", async () => {
    const u = await mkUser(usdcMint, 1_000_000_000);
    const listingId = listingHash("self-purchase-test");
    const escrow = escrowPda(u.kp.publicKey, u.kp.publicKey, listingId);
    const vault = vaultPda(escrow);

    try {
      await program.methods
        .createEscrow([...listingId], new BN(50_000_000))
        .accountsStrict({
          config: configPda,
          escrow,
          vault,
          paymentMint: usdcMint,
          buyerTokenAccount: u.ata,
          buyer: u.kp.publicKey,
          seller: u.kp.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([u.kp])
        .rpc();
      expect.fail("should reject self-purchase");
    } catch (e: any) {
      expect(e.error.errorCode.code).to.equal("SelfPurchase");
    }
  });

  it("rejects mark_shipped from non-seller", async () => {
    const buyer = await mkUser(usdcMint, 1_000_000_000);
    const seller = await mkUser(usdcMint);
    const attacker = await mkUser(usdcMint);
    const listingId = listingHash("non-seller-ship-test");
    const escrow = escrowPda(buyer.kp.publicKey, seller.kp.publicKey, listingId);
    const vault = vaultPda(escrow);

    await program.methods
      .createEscrow([...listingId], new BN(50_000_000))
      .accountsStrict({
        config: configPda,
        escrow,
        vault,
        paymentMint: usdcMint,
        buyerTokenAccount: buyer.ata,
        buyer: buyer.kp.publicKey,
        seller: seller.kp.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([buyer.kp])
      .rpc();

    try {
      await program.methods
        .markShipped([...listingHash("fake-track")])
        .accountsStrict({ escrow, seller: attacker.kp.publicKey })
        .signers([attacker.kp])
        .rpc();
      expect.fail("attacker should not mark shipped");
    } catch (e: any) {
      expect(["NotSeller", "ConstraintHasOne", "ConstraintSeeds"]).to.include(
        e.error.errorCode.code
      );
    }
  });

  it("rejects confirm_received from non-buyer", async () => {
    const buyer = await mkUser(usdcMint, 1_000_000_000);
    const seller = await mkUser(usdcMint);
    const attacker = await mkUser(usdcMint, 1_000_000_000);
    const listingId = listingHash("non-buyer-confirm-test");
    const escrow = escrowPda(buyer.kp.publicKey, seller.kp.publicKey, listingId);
    const vault = vaultPda(escrow);

    await program.methods
      .createEscrow([...listingId], new BN(50_000_000))
      .accountsStrict({
        config: configPda,
        escrow,
        vault,
        paymentMint: usdcMint,
        buyerTokenAccount: buyer.ata,
        buyer: buyer.kp.publicKey,
        seller: seller.kp.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([buyer.kp])
      .rpc();

    const treasuryAta = await getAssociatedTokenAddress(usdcMint, treasury.publicKey);

    try {
      await program.methods
        .confirmReceived()
        .accountsStrict({
          config: configPda,
          escrow,
          vault,
          paymentMint: usdcMint,
          sellerTokenAccount: seller.ata,
          sellerPubkey: seller.kp.publicKey,
          treasuryTokenAccount: treasuryAta,
          treasuryPubkey: treasury.publicKey,
          buyer: attacker.kp.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([attacker.kp])
        .rpc();
      expect.fail("attacker should not confirm");
    } catch (e: any) {
      expect(["NotBuyer", "ConstraintHasOne"]).to.include(e.error.errorCode.code);
    }
  });

  it("buyer can cancel before ship and get full refund", async () => {
    const buyer = await mkUser(usdcMint, 1_000_000_000);
    const seller = await mkUser(usdcMint);
    const listingId = listingHash("cancel-before-ship-test");
    const amount = new BN(80_000_000);
    const fee = (amount.toNumber() * FEE_BPS) / 10_000;

    const escrow = escrowPda(buyer.kp.publicKey, seller.kp.publicKey, listingId);
    const vault = vaultPda(escrow);

    await program.methods
      .createEscrow([...listingId], amount)
      .accountsStrict({
        config: configPda,
        escrow,
        vault,
        paymentMint: usdcMint,
        buyerTokenAccount: buyer.ata,
        buyer: buyer.kp.publicKey,
        seller: seller.kp.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([buyer.kp])
      .rpc();

    const before = Number((await getAccount(connection, buyer.ata)).amount);

    await program.methods
      .cancelBeforeShip()
      .accountsStrict({
        config: configPda,
        escrow,
        vault,
        paymentMint: usdcMint,
        buyerTokenAccount: buyer.ata,
        buyer: buyer.kp.publicKey,
        buyerSignerPayer: buyer.kp.publicKey,
        signer: buyer.kp.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([buyer.kp])
      .rpc();

    const after = Number((await getAccount(connection, buyer.ata)).amount);
    expect(after - before).to.equal(amount.toNumber() + fee);

    const escrowAcc = await connection.getAccountInfo(escrow);
    expect(escrowAcc).to.be.null;
  });

  it("cannot cancel after seller ships", async () => {
    const buyer = await mkUser(usdcMint, 1_000_000_000);
    const seller = await mkUser(usdcMint);
    const listingId = listingHash("cancel-after-ship-test");

    const escrow = escrowPda(buyer.kp.publicKey, seller.kp.publicKey, listingId);
    const vault = vaultPda(escrow);

    await program.methods
      .createEscrow([...listingId], new BN(60_000_000))
      .accountsStrict({
        config: configPda,
        escrow,
        vault,
        paymentMint: usdcMint,
        buyerTokenAccount: buyer.ata,
        buyer: buyer.kp.publicKey,
        seller: seller.kp.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([buyer.kp])
      .rpc();

    await program.methods
      .markShipped([...listingHash("track-shipped")])
      .accountsStrict({ escrow, seller: seller.kp.publicKey })
      .signers([seller.kp])
      .rpc();

    try {
      await program.methods
        .cancelBeforeShip()
        .accountsStrict({
          config: configPda,
          escrow,
          vault,
          paymentMint: usdcMint,
          buyerTokenAccount: buyer.ata,
          buyer: buyer.kp.publicKey,
          buyerSignerPayer: buyer.kp.publicKey,
          signer: buyer.kp.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([buyer.kp])
        .rpc();
      expect.fail("should not cancel after ship");
    } catch (e: any) {
      expect(e.error.errorCode.code).to.equal("AlreadyShipped");
    }
  });

  it("admin can pause and unpause", async () => {
    await program.methods
      .updateConfig(null, null, null, true)
      .accountsStrict({ config: configPda, admin: admin.publicKey })
      .signers([admin])
      .rpc();

    let cfg = await program.account.config.fetch(configPda);
    expect(cfg.paused).to.be.true;

    const buyer = await mkUser(usdcMint, 1_000_000_000);
    const seller = await mkUser(usdcMint);
    const listingId = listingHash("paused-test");
    const escrow = escrowPda(buyer.kp.publicKey, seller.kp.publicKey, listingId);
    const vault = vaultPda(escrow);

    try {
      await program.methods
        .createEscrow([...listingId], new BN(10_000_000))
        .accountsStrict({
          config: configPda,
          escrow,
          vault,
          paymentMint: usdcMint,
          buyerTokenAccount: buyer.ata,
          buyer: buyer.kp.publicKey,
          seller: seller.kp.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([buyer.kp])
        .rpc();
      expect.fail("should reject when paused");
    } catch (e: any) {
      expect(e.error.errorCode.code).to.equal("Paused");
    }

    await program.methods
      .updateConfig(null, null, null, false)
      .accountsStrict({ config: configPda, admin: admin.publicKey })
      .signers([admin])
      .rpc();

    cfg = await program.account.config.fetch(configPda);
    expect(cfg.paused).to.be.false;
  });

  it("non-admin cannot update config", async () => {
    const stranger = Keypair.generate();
    await fundSol(stranger);

    try {
      await program.methods
        .updateConfig(500, null, null, null)
        .accountsStrict({ config: configPda, admin: stranger.publicKey })
        .signers([stranger])
        .rpc();
      expect.fail("non-admin must be rejected");
    } catch (e: any) {
      expect(["NotAdmin", "ConstraintHasOne"]).to.include(e.error.errorCode.code);
    }
  });

  it("rejects confirm_received before mark_shipped (M2)", async () => {
    const buyer = await mkUser(usdcMint, 1_000_000_000);
    const seller = await mkUser(usdcMint);
    const listingId = listingHash("confirm-before-ship-test");
    const escrow = escrowPda(buyer.kp.publicKey, seller.kp.publicKey, listingId);
    const vault = vaultPda(escrow);

    await program.methods
      .createEscrow([...listingId], new BN(40_000_000))
      .accountsStrict({
        config: configPda,
        escrow,
        vault,
        paymentMint: usdcMint,
        buyerTokenAccount: buyer.ata,
        buyer: buyer.kp.publicKey,
        seller: seller.kp.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([buyer.kp])
      .rpc();

    const treasuryAta = await getAssociatedTokenAddress(usdcMint, treasury.publicKey);

    try {
      await program.methods
        .confirmReceived()
        .accountsStrict({
          config: configPda,
          escrow,
          vault,
          paymentMint: usdcMint,
          sellerTokenAccount: seller.ata,
          sellerPubkey: seller.kp.publicKey,
          treasuryTokenAccount: treasuryAta,
          treasuryPubkey: treasury.publicKey,
          buyer: buyer.kp.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([buyer.kp])
        .rpc();
      expect.fail("confirm without shipped must be rejected");
    } catch (e: any) {
      expect(e.error.errorCode.code).to.equal("InvalidEscrowState");
    }
  });

  describe("vault dust griefing (C1)", () => {
    it("cancel still works when attacker funds the vault with dust", async () => {
      const buyer = await mkUser(usdcMint, 1_000_000_000);
      const seller = await mkUser(usdcMint);
      const attacker = await mkUser(usdcMint, 1_000_000);
      const listingId = listingHash("dust-cancel-test");
      const amount = new BN(50_000_000);
      const fee = (amount.toNumber() * FEE_BPS) / 10_000;

      const escrow = escrowPda(buyer.kp.publicKey, seller.kp.publicKey, listingId);
      const vault = vaultPda(escrow);

      await program.methods
        .createEscrow([...listingId], amount)
        .accountsStrict({
          config: configPda,
          escrow,
          vault,
          paymentMint: usdcMint,
          buyerTokenAccount: buyer.ata,
          buyer: buyer.kp.publicKey,
          seller: seller.kp.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([buyer.kp])
        .rpc();

      // Attacker tries to brick the vault by sending 7 dust units.
      await transfer(connection, attacker.kp, attacker.ata, vault, attacker.kp, 7);

      const dustyBalance = Number((await getAccount(connection, vault)).amount);
      expect(dustyBalance).to.equal(amount.toNumber() + fee + 7);

      const buyerBefore = Number((await getAccount(connection, buyer.ata)).amount);

      // cancel_before_ship should sweep the whole balance (including dust) to
      // buyer and successfully close the vault.
      await program.methods
        .cancelBeforeShip()
        .accountsStrict({
          config: configPda,
          escrow,
          vault,
          paymentMint: usdcMint,
          buyerTokenAccount: buyer.ata,
          buyer: buyer.kp.publicKey,
          buyerSignerPayer: buyer.kp.publicKey,
          signer: buyer.kp.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([buyer.kp])
        .rpc();

      const buyerAfter = Number((await getAccount(connection, buyer.ata)).amount);
      expect(buyerAfter - buyerBefore).to.equal(amount.toNumber() + fee + 7);

      const vaultAfter = await connection.getAccountInfo(vault);
      expect(vaultAfter).to.be.null;
    });

    it("confirm still works with dust; excess flows to treasury", async () => {
      const buyer = await mkUser(usdcMint, 1_000_000_000);
      const seller = await mkUser(usdcMint);
      const attacker = await mkUser(usdcMint, 1_000_000);
      const listingId = listingHash("dust-confirm-test");
      const amount = new BN(70_000_000);
      const fee = (amount.toNumber() * FEE_BPS) / 10_000;

      const escrow = escrowPda(buyer.kp.publicKey, seller.kp.publicKey, listingId);
      const vault = vaultPda(escrow);

      await program.methods
        .createEscrow([...listingId], amount)
        .accountsStrict({
          config: configPda,
          escrow,
          vault,
          paymentMint: usdcMint,
          buyerTokenAccount: buyer.ata,
          buyer: buyer.kp.publicKey,
          seller: seller.kp.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([buyer.kp])
        .rpc();

      await program.methods
        .markShipped([...listingHash("dust-track")])
        .accountsStrict({ escrow, seller: seller.kp.publicKey })
        .signers([seller.kp])
        .rpc();

      const dust = 13;
      await transfer(connection, attacker.kp, attacker.ata, vault, attacker.kp, dust);

      const treasuryAta = await getAssociatedTokenAddress(usdcMint, treasury.publicKey);
      const treasuryBefore = Number((await getAccount(connection, treasuryAta)).amount);

      await program.methods
        .confirmReceived()
        .accountsStrict({
          config: configPda,
          escrow,
          vault,
          paymentMint: usdcMint,
          sellerTokenAccount: seller.ata,
          sellerPubkey: seller.kp.publicKey,
          treasuryTokenAccount: treasuryAta,
          treasuryPubkey: treasury.publicKey,
          buyer: buyer.kp.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([buyer.kp])
        .rpc();

      const sellerBal = Number((await getAccount(connection, seller.ata)).amount);
      expect(sellerBal).to.equal(amount.toNumber());

      const treasuryAfter = Number((await getAccount(connection, treasuryAta)).amount);
      expect(treasuryAfter - treasuryBefore).to.equal(fee + dust);

      const vaultAfter = await connection.getAccountInfo(vault);
      expect(vaultAfter).to.be.null;
    });
  });

  describe("admin transfer (H1)", () => {
    let newAdmin: Keypair;

    beforeEach(async () => {
      newAdmin = Keypair.generate();
      await fundSol(newAdmin, 2);
    });

    it("non-admin cannot propose", async () => {
      const stranger = Keypair.generate();
      await fundSol(stranger);

      try {
        await program.methods
          .proposeAdmin(newAdmin.publicKey)
          .accountsStrict({ config: configPda, admin: stranger.publicKey })
          .signers([stranger])
          .rpc();
        expect.fail("stranger must not propose admin");
      } catch (e: any) {
        expect(["NotAdmin", "ConstraintHasOne"]).to.include(e.error.errorCode.code);
      }
    });

    it("rejects self-proposal and zero pubkey", async () => {
      for (const candidate of [admin.publicKey, PublicKey.default]) {
        try {
          await program.methods
            .proposeAdmin(candidate)
            .accountsStrict({ config: configPda, admin: admin.publicKey })
            .signers([admin])
            .rpc();
          expect.fail(`should reject ${candidate.toBase58()}`);
        } catch (e: any) {
          expect(e.error.errorCode.code).to.equal("InvalidPendingAdmin");
        }
      }
    });

    it("non-proposed cannot accept", async () => {
      await program.methods
        .proposeAdmin(newAdmin.publicKey)
        .accountsStrict({ config: configPda, admin: admin.publicKey })
        .signers([admin])
        .rpc();

      const stranger = Keypair.generate();
      await fundSol(stranger);

      try {
        await program.methods
          .acceptAdmin()
          .accountsStrict({ config: configPda, newAdmin: stranger.publicKey })
          .signers([stranger])
          .rpc();
        expect.fail("stranger must not accept admin");
      } catch (e: any) {
        expect(e.error.errorCode.code).to.equal("NotPendingAdmin");
      }
    });

    it("cannot accept when there is no pending transfer", async () => {
      // Cancel any active proposal first so we hit the NoPendingAdmin branch.
      const cfg = await program.account.config.fetch(configPda);
      if (cfg.pendingAdmin.toBase58() !== PublicKey.default.toBase58()) {
        await program.methods
          .cancelAdminTransfer()
          .accountsStrict({ config: configPda, admin: admin.publicKey })
          .signers([admin])
          .rpc();
      }

      try {
        await program.methods
          .acceptAdmin()
          .accountsStrict({ config: configPda, newAdmin: newAdmin.publicKey })
          .signers([newAdmin])
          .rpc();
        expect.fail("should reject when no pending admin");
      } catch (e: any) {
        expect(e.error.errorCode.code).to.equal("NoPendingAdmin");
      }
    });

    it("happy path: propose → accept rotates admin and clears pending", async () => {
      await program.methods
        .proposeAdmin(newAdmin.publicKey)
        .accountsStrict({ config: configPda, admin: admin.publicKey })
        .signers([admin])
        .rpc();

      const mid = await program.account.config.fetch(configPda);
      expect(mid.pendingAdmin.toBase58()).to.equal(newAdmin.publicKey.toBase58());
      expect(mid.admin.toBase58()).to.equal(admin.publicKey.toBase58());

      await program.methods
        .acceptAdmin()
        .accountsStrict({ config: configPda, newAdmin: newAdmin.publicKey })
        .signers([newAdmin])
        .rpc();

      const after = await program.account.config.fetch(configPda);
      expect(after.admin.toBase58()).to.equal(newAdmin.publicKey.toBase58());
      expect(after.pendingAdmin.toBase58()).to.equal(PublicKey.default.toBase58());

      // Rotate it back so the rest of the suite keeps using the original admin.
      await program.methods
        .proposeAdmin(admin.publicKey)
        .accountsStrict({ config: configPda, admin: newAdmin.publicKey })
        .signers([newAdmin])
        .rpc();
      await program.methods
        .acceptAdmin()
        .accountsStrict({ config: configPda, newAdmin: admin.publicKey })
        .signers([admin])
        .rpc();
    });

    it("admin can cancel a pending transfer", async () => {
      await program.methods
        .proposeAdmin(newAdmin.publicKey)
        .accountsStrict({ config: configPda, admin: admin.publicKey })
        .signers([admin])
        .rpc();

      await program.methods
        .cancelAdminTransfer()
        .accountsStrict({ config: configPda, admin: admin.publicKey })
        .signers([admin])
        .rpc();

      const cfg = await program.account.config.fetch(configPda);
      expect(cfg.pendingAdmin.toBase58()).to.equal(PublicKey.default.toBase58());

      try {
        await program.methods
          .acceptAdmin()
          .accountsStrict({ config: configPda, newAdmin: newAdmin.publicKey })
          .signers([newAdmin])
          .rpc();
        expect.fail("accept must fail after cancel");
      } catch (e: any) {
        expect(e.error.errorCode.code).to.equal("NoPendingAdmin");
      }
    });
  });

  it("rejects treasury = zero pubkey on update", async () => {
    try {
      await program.methods
        .updateConfig(null, null, PublicKey.default, null)
        .accountsStrict({ config: configPda, admin: admin.publicKey })
        .signers([admin])
        .rpc();
      expect.fail("zero treasury must be rejected");
    } catch (e: any) {
      expect(e.error.errorCode.code).to.equal("InvalidTreasury");
    }
  });
});

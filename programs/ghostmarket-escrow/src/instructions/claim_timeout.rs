use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{transfer_checked, close_account, CloseAccount, Mint, Token, TokenAccount, TransferChecked},
};

use crate::constants::*;
use crate::errors::EscrowError;
use crate::state::*;

#[derive(Accounts)]
pub struct ClaimTimeout<'info> {
    #[account(
        seeds = [CONFIG_SEED],
        bump = config.bump,
    )]
    pub config: Box<Account<'info, Config>>,

    #[account(
        mut,
        seeds = [
            ESCROW_SEED,
            escrow.buyer.as_ref(),
            escrow.seller.as_ref(),
            &escrow.listing_id,
        ],
        bump = escrow.bump,
        has_one = buyer @ EscrowError::NotBuyer,
        close = buyer,
    )]
    pub escrow: Box<Account<'info, Escrow>>,

    #[account(
        mut,
        seeds = [VAULT_SEED, escrow.key().as_ref()],
        bump = escrow.vault_bump,
    )]
    pub vault: Box<Account<'info, TokenAccount>>,

    #[account(
        address = config.payment_mint @ EscrowError::InvalidMint
    )]
    pub payment_mint: Box<Account<'info, Mint>>,

    #[account(
        init_if_needed,
        payer = buyer,
        associated_token::mint = payment_mint,
        associated_token::authority = buyer,
    )]
    pub buyer_token_account: Box<Account<'info, TokenAccount>>,

    #[account(mut)]
    pub buyer: Signer<'info>,

    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

pub(crate) fn handler(ctx: Context<ClaimTimeout>) -> Result<()> {
    let escrow = &mut ctx.accounts.escrow;

    require!(
        !escrow.status.is_final(),
        EscrowError::EscrowFinalized
    );

    let now = Clock::get()?.unix_timestamp;
    require!(now >= escrow.timeout_at, EscrowError::TimeoutNotReached);

    let expected_refund = escrow
        .amount
        .checked_add(escrow.fee_amount)
        .ok_or(EscrowError::MathOverflow)?;

    // Refund the entire vault balance (defends against vault-dust griefing:
    // any extra tokens sent to the vault PDA also flow back to buyer, so
    // close_account never fails because of leftover dust).
    let vault_balance = ctx.accounts.vault.amount;
    require!(vault_balance >= expected_refund, EscrowError::InvalidEscrowState);

    let decimals = ctx.accounts.payment_mint.decimals;
    let escrow_key = escrow.key();
    let buyer_key = escrow.buyer;

    let signer_seeds: &[&[&[u8]]] = &[&[
        ESCROW_SEED,
        escrow.buyer.as_ref(),
        escrow.seller.as_ref(),
        &escrow.listing_id,
        &[escrow.bump],
    ]];

    transfer_checked(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            TransferChecked {
                from: ctx.accounts.vault.to_account_info(),
                mint: ctx.accounts.payment_mint.to_account_info(),
                to: ctx.accounts.buyer_token_account.to_account_info(),
                authority: escrow.to_account_info(),
            },
            signer_seeds,
        ),
        vault_balance,
        decimals,
    )?;

    close_account(CpiContext::new_with_signer(
        ctx.accounts.token_program.to_account_info(),
        CloseAccount {
            account: ctx.accounts.vault.to_account_info(),
            destination: ctx.accounts.buyer.to_account_info(),
            authority: escrow.to_account_info(),
        },
        signer_seeds,
    ))?;

    escrow.status = EscrowStatus::Refunded;
    escrow.finalized_at = now;

    emit!(EscrowRefunded {
        escrow: escrow_key,
        buyer: buyer_key,
        initiator: buyer_key,
        amount: vault_balance,
        reason: RefundReason::Timeout,
    });

    msg!(
        "Escrow {} refunded by timeout | amount: {} (expected {})",
        escrow_key,
        vault_balance,
        expected_refund
    );
    Ok(())
}

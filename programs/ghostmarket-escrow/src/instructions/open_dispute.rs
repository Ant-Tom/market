use anchor_lang::prelude::*;

use crate::constants::*;
use crate::errors::EscrowError;
use crate::state::*;

#[derive(Accounts)]
pub struct OpenDispute<'info> {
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
    )]
    pub escrow: Account<'info, Escrow>,

    pub buyer: Signer<'info>,
}

pub fn handler(ctx: Context<OpenDispute>) -> Result<()> {
    let escrow = &mut ctx.accounts.escrow;

    require!(
        escrow.status == EscrowStatus::Shipped,
        EscrowError::InvalidEscrowState
    );

    // Диспут открывается только в окне подтверждения — иначе покупатель мог бы
    // бесконечно блокировать выплату продавцу через claim_shipped.
    let now = Clock::get()?.unix_timestamp;
    require!(now < escrow.timeout_at, EscrowError::DisputeWindowExpired);

    escrow.status = EscrowStatus::Disputed;

    emit!(DisputeOpened {
        escrow: escrow.key(),
        buyer: escrow.buyer,
        seller: escrow.seller,
        opened_at: now,
    });

    msg!("Escrow {} disputed by buyer at {}", escrow.key(), now);
    Ok(())
}

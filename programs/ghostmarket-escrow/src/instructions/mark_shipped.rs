use anchor_lang::prelude::*;

use crate::constants::*;
use crate::errors::EscrowError;
use crate::state::*;

#[derive(Accounts)]
pub struct MarkShipped<'info> {
    #[account(
        seeds = [CONFIG_SEED],
        bump = config.bump,
    )]
    pub config: Account<'info, Config>,

    #[account(
        mut,
        seeds = [
            ESCROW_SEED,
            escrow.buyer.as_ref(),
            escrow.seller.as_ref(),
            &escrow.listing_id,
        ],
        bump = escrow.bump,
        has_one = seller @ EscrowError::NotSeller,
    )]
    pub escrow: Account<'info, Escrow>,

    pub seller: Signer<'info>,
}

pub fn handler(
    ctx: Context<MarkShipped>,
    tracking_hash: [u8; 32],
) -> Result<()> {
    let escrow = &mut ctx.accounts.escrow;

    require!(
        escrow.status == EscrowStatus::Pending,
        EscrowError::InvalidEscrowState
    );

    let now = Clock::get()?.unix_timestamp;
    require!(now < escrow.timeout_at, EscrowError::ShippingWindowExpired);

    // После отгрузки таймаут становится окном подтверждения для покупателя:
    // по его истечении продавец может забрать оплату через claim_shipped.
    let confirm_deadline = now
        .checked_add(ctx.accounts.config.timeout_seconds)
        .ok_or(EscrowError::MathOverflow)?;

    escrow.tracking_hash = tracking_hash;
    escrow.status = EscrowStatus::Shipped;
    escrow.shipped_at = now;
    escrow.timeout_at = confirm_deadline;

    emit!(EscrowShipped {
        escrow: escrow.key(),
        tracking_hash,
        shipped_at: now,
    });

    msg!("Escrow {} marked shipped at {}", escrow.key(), now);
    Ok(())
}

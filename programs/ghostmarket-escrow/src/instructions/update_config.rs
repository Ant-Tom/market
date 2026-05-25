use anchor_lang::prelude::*;

use crate::constants::*;
use crate::errors::EscrowError;
use crate::state::*;

#[derive(Accounts)]
pub struct UpdateConfig<'info> {
    #[account(
        mut,
        seeds = [CONFIG_SEED],
        bump = config.bump,
        has_one = admin @ EscrowError::NotAdmin
    )]
    pub config: Account<'info, Config>,

    pub admin: Signer<'info>,
}

pub(crate) fn handler(
    ctx: Context<UpdateConfig>,
    fee_bps: Option<u16>,
    timeout_seconds: Option<i64>,
    treasury: Option<Pubkey>,
    paused: Option<bool>,
) -> Result<()> {
    let config = &mut ctx.accounts.config;

    let fee_bps_changed = fee_bps.is_some();
    let timeout_changed = timeout_seconds.is_some();
    let treasury_changed = treasury.is_some();
    let paused_changed = paused.is_some();

    if let Some(bps) = fee_bps {
        require!(bps <= MAX_FEE_BPS, EscrowError::FeeTooHigh);
        config.fee_bps = bps;
    }

    if let Some(t) = timeout_seconds {
        require!(
            (MIN_TIMEOUT..=MAX_TIMEOUT).contains(&t),
            EscrowError::InvalidTimeout
        );
        config.timeout_seconds = t;
    }

    if let Some(t) = treasury {
        // The zero pubkey is unsignable; fees routed there would be lost.
        require!(t != Pubkey::default(), EscrowError::InvalidTreasury);
        config.treasury = t;
    }

    if let Some(p) = paused {
        config.paused = p;
    }

    emit!(ConfigUpdated {
        admin: config.admin,
        fee_bps: config.fee_bps,
        timeout_seconds: config.timeout_seconds,
        treasury: config.treasury,
        paused: config.paused,
        fee_bps_changed,
        timeout_changed,
        treasury_changed,
        paused_changed,
    });

    Ok(())
}

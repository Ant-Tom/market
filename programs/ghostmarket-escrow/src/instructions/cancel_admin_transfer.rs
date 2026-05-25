use anchor_lang::prelude::*;

use crate::constants::*;
use crate::errors::EscrowError;
use crate::state::*;

#[derive(Accounts)]
pub struct CancelAdminTransfer<'info> {
    #[account(
        mut,
        seeds = [CONFIG_SEED],
        bump = config.bump,
        has_one = admin @ EscrowError::NotAdmin,
    )]
    pub config: Account<'info, Config>,

    pub admin: Signer<'info>,
}

pub(crate) fn handler(ctx: Context<CancelAdminTransfer>) -> Result<()> {
    let config = &mut ctx.accounts.config;
    require!(
        config.pending_admin != Pubkey::default(),
        EscrowError::NoPendingAdmin
    );

    let cancelled = config.pending_admin;
    config.pending_admin = Pubkey::default();

    emit!(AdminTransferCancelled {
        current_admin: config.admin,
        cancelled_pending_admin: cancelled,
    });

    msg!(
        "Admin transfer cancelled | admin: {} | was-pending: {}",
        config.admin,
        cancelled
    );
    Ok(())
}

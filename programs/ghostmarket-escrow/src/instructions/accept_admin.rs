use anchor_lang::prelude::*;

use crate::constants::*;
use crate::errors::EscrowError;
use crate::state::*;

#[derive(Accounts)]
pub struct AcceptAdmin<'info> {
    #[account(
        mut,
        seeds = [CONFIG_SEED],
        bump = config.bump,
    )]
    pub config: Account<'info, Config>,

    pub new_admin: Signer<'info>,
}

pub(crate) fn handler(ctx: Context<AcceptAdmin>) -> Result<()> {
    let config = &mut ctx.accounts.config;

    // Reject if there is no pending transfer.
    require!(
        config.pending_admin != Pubkey::default(),
        EscrowError::NoPendingAdmin
    );

    // Only the proposed admin can accept.
    require!(
        ctx.accounts.new_admin.key() == config.pending_admin,
        EscrowError::NotPendingAdmin
    );

    let old_admin = config.admin;
    config.admin = config.pending_admin;
    config.pending_admin = Pubkey::default();

    emit!(AdminTransferAccepted {
        old_admin,
        new_admin: config.admin,
    });

    msg!("Admin transferred | from: {} | to: {}", old_admin, config.admin);
    Ok(())
}

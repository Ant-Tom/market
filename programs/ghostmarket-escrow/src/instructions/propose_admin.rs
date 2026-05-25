use anchor_lang::prelude::*;

use crate::constants::*;
use crate::errors::EscrowError;
use crate::state::*;

#[derive(Accounts)]
pub struct ProposeAdmin<'info> {
    #[account(
        mut,
        seeds = [CONFIG_SEED],
        bump = config.bump,
        has_one = admin @ EscrowError::NotAdmin,
    )]
    pub config: Account<'info, Config>,

    pub admin: Signer<'info>,
}

pub(crate) fn handler(ctx: Context<ProposeAdmin>, new_admin: Pubkey) -> Result<()> {
    // Pubkey::default() means "cancel the pending transfer".
    let config = &mut ctx.accounts.config;
    config.pending_admin = new_admin;

    emit!(AdminTransferProposed {
        current_admin: config.admin,
        pending_admin: new_admin,
    });

    msg!(
        "Admin transfer proposed | from: {} | to: {}",
        config.admin,
        new_admin
    );
    Ok(())
}

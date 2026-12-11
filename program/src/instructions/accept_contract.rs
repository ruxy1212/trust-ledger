use anchor_lang::prelude::*;
use crate::state::Contract;
use crate::errors::CapstoneError;

#[derive(Accounts)]
pub struct AcceptContract<'info> {
    #[account(mut)]
    pub contract: Account<'info, Contract>,
    pub freelancer: Signer<'info>,
}

/// Claims an unassigned invite-link contract (`freelancer == Pubkey::default()`).
pub fn handler(ctx: Context<AcceptContract>) -> Result<()> {
    let contract = &mut ctx.accounts.contract;
    require!(
        contract.freelancer == Pubkey::default(),
        CapstoneError::ContractAlreadyAccepted
    );
    require!(
        ctx.accounts.freelancer.key() != contract.client,
        CapstoneError::SelfContractNotAllowed
    );

    contract.freelancer = ctx.accounts.freelancer.key();
    Ok(())
}

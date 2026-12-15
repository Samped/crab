use anchor_lang::prelude::*;
use anchor_lang::system_program;
use anchor_lang::AccountDeserialize;
use anchor_lang::AccountSerialize;
use std::io::Cursor;

declare_id!("DV7c5f5QPeTUVw78BzGsXoC84rDKgjVb7gMDaKCEznjq");

/// Desk vault with on-chain enforcement:
/// - per-pull / per-day / outstanding caps
/// - halt_entries (no new risk) vs full pause
/// - agent_return to settle outstanding after trades
#[program]
pub mod crab_vault {
    use super::*;

    pub fn initialize(
        ctx: Context<Initialize>,
        max_lamports_per_pull: u64,
        max_lamports_per_day: u64,
        max_outstanding_lamports: u64,
        max_pulls_per_day: u32,
    ) -> Result<()> {
        require!(max_lamports_per_pull > 0, VaultError::InvalidCap);
        require!(max_lamports_per_day > 0, VaultError::InvalidCap);
        require!(max_outstanding_lamports > 0, VaultError::InvalidCap);
        require!(max_pulls_per_day > 0, VaultError::InvalidCap);

        let day = unix_day()?;
        let vault = &mut ctx.accounts.vault;
        vault.owner = ctx.accounts.owner.key();
        vault.agent_authority = ctx.accounts.agent_authority.key();
        vault.bump = ctx.bumps.vault;
        vault.max_lamports_per_pull = max_lamports_per_pull;
        vault.total_deposited = 0;
        vault.total_withdrawn = 0;
        vault.paused = false;
        vault.max_lamports_per_day = max_lamports_per_day;
        vault.max_outstanding_lamports = max_outstanding_lamports;
        vault.day_spent_lamports = 0;
        vault.day_index = day;
        vault.outstanding_lamports = 0;
        vault.halt_entries = false;
        vault.max_pulls_per_day = max_pulls_per_day;
        vault.pull_count_today = 0;
        vault.reserved = [0u8; 32];
        Ok(())
    }

    /// Expand v1 vault PDA to v2 size and set enforcement defaults.
    pub fn migrate_v2(
        ctx: Context<MigrateV2>,
        max_lamports_per_day: u64,
        max_outstanding_lamports: u64,
        max_pulls_per_day: u32,
    ) -> Result<()> {
        require!(max_lamports_per_day > 0, VaultError::InvalidCap);
        require!(max_outstanding_lamports > 0, VaultError::InvalidCap);
        require!(max_pulls_per_day > 0, VaultError::InvalidCap);

        let vault_ai = ctx.accounts.vault.to_account_info();
        require_keys_eq!(*vault_ai.owner, crate::ID);

        let rent = Rent::get()?;
        let need = rent.minimum_balance(Vault::LEN);
        let have = vault_ai.lamports();
        if have < need {
            system_program::transfer(
                CpiContext::new(
                    ctx.accounts.system_program.to_account_info(),
                    system_program::Transfer {
                        from: ctx.accounts.owner.to_account_info(),
                        to: vault_ai.clone(),
                    },
                ),
                need - have,
            )?;
        }

        if vault_ai.data_len() < Vault::LEN {
            vault_ai.realloc(Vault::LEN, true)?;
        }

        let mut data = vault_ai.try_borrow_mut_data()?;
        let mut vault = Vault::try_deserialize(&mut &data[..])?;
        require_keys_eq!(vault.owner, ctx.accounts.owner.key());

        let day = unix_day()?;
        if vault.max_lamports_per_day == 0 {
            vault.max_lamports_per_day = max_lamports_per_day;
        }
        if vault.max_outstanding_lamports == 0 {
            vault.max_outstanding_lamports = max_outstanding_lamports;
        }
        if vault.max_pulls_per_day == 0 {
            vault.max_pulls_per_day = max_pulls_per_day;
        }
        if vault.day_index == 0 {
            vault.day_index = day;
            vault.day_spent_lamports = 0;
            vault.pull_count_today = 0;
        }
        vault.reserved = [0u8; 32];

        let mut cursor = Cursor::new(&mut data[..]);
        vault.try_serialize(&mut cursor)?;
        Ok(())
    }

    pub fn set_agent(ctx: Context<OwnerOnly>, agent: Pubkey) -> Result<()> {
        ctx.accounts.vault.agent_authority = agent;
        Ok(())
    }

    pub fn set_cap(ctx: Context<OwnerOnly>, max_lamports_per_pull: u64) -> Result<()> {
        require!(max_lamports_per_pull > 0, VaultError::InvalidCap);
        ctx.accounts.vault.max_lamports_per_pull = max_lamports_per_pull;
        Ok(())
    }

    pub fn set_limits(
        ctx: Context<OwnerOnly>,
        max_lamports_per_pull: u64,
        max_lamports_per_day: u64,
        max_outstanding_lamports: u64,
        max_pulls_per_day: u32,
    ) -> Result<()> {
        require!(max_lamports_per_pull > 0, VaultError::InvalidCap);
        require!(max_lamports_per_day > 0, VaultError::InvalidCap);
        require!(max_outstanding_lamports > 0, VaultError::InvalidCap);
        require!(max_pulls_per_day > 0, VaultError::InvalidCap);
        let vault = &mut ctx.accounts.vault;
        vault.max_lamports_per_pull = max_lamports_per_pull;
        vault.max_lamports_per_day = max_lamports_per_day;
        vault.max_outstanding_lamports = max_outstanding_lamports;
        vault.max_pulls_per_day = max_pulls_per_day;
        Ok(())
    }

    pub fn set_paused(ctx: Context<OwnerOnly>, paused: bool) -> Result<()> {
        ctx.accounts.vault.paused = paused;
        Ok(())
    }

    /// Soft kill: block new agent_pull; returns + owner withdraw still work.
    pub fn set_halt_entries(ctx: Context<OwnerOnly>, halt: bool) -> Result<()> {
        ctx.accounts.vault.halt_entries = halt;
        Ok(())
    }

    pub fn deposit(ctx: Context<Deposit>, lamports: u64) -> Result<()> {
        require!(lamports > 0, VaultError::InvalidAmount);
        require!(!ctx.accounts.vault.paused, VaultError::Paused);

        let cpi = CpiContext::new(
            ctx.accounts.system_program.to_account_info(),
            system_program::Transfer {
                from: ctx.accounts.payer.to_account_info(),
                to: ctx.accounts.vault.to_account_info(),
            },
        );
        system_program::transfer(cpi, lamports)?;
        ctx.accounts.vault.total_deposited = ctx
            .accounts
            .vault
            .total_deposited
            .checked_add(lamports)
            .ok_or(VaultError::MathOverflow)?;
        Ok(())
    }

    pub fn withdraw(ctx: Context<Withdraw>, lamports: u64) -> Result<()> {
        require!(lamports > 0, VaultError::InvalidAmount);
        let vault_info = ctx.accounts.vault.to_account_info();
        let bal = vault_info.lamports();
        let rent = Rent::get()?.minimum_balance(Vault::LEN);
        require!(bal > rent, VaultError::InsufficientFunds);
        let spendable = bal.saturating_sub(rent);
        require!(lamports <= spendable, VaultError::ExceedsRentExempt);

        **vault_info.try_borrow_mut_lamports()? -= lamports;
        **ctx
            .accounts
            .owner
            .to_account_info()
            .try_borrow_mut_lamports()? += lamports;

        ctx.accounts.vault.total_withdrawn = ctx
            .accounts
            .vault
            .total_withdrawn
            .checked_add(lamports)
            .ok_or(VaultError::MathOverflow)?;
        Ok(())
    }

    pub fn agent_pull(ctx: Context<AgentPull>, lamports: u64) -> Result<()> {
        require!(!ctx.accounts.vault.paused, VaultError::Paused);
        require!(!ctx.accounts.vault.halt_entries, VaultError::EntriesHalted);
        require!(lamports > 0, VaultError::InvalidAmount);
        require!(
            lamports <= ctx.accounts.vault.max_lamports_per_pull,
            VaultError::OverCap
        );

        let day = unix_day()?;
        let (next_day, next_out, next_count, reset_day) = {
            let v = &ctx.accounts.vault;
            let mut day_spent = v.day_spent_lamports;
            let mut pull_count = v.pull_count_today;
            let mut reset = false;
            if v.day_index != day {
                day_spent = 0;
                pull_count = 0;
                reset = true;
            }
            require!(pull_count < v.max_pulls_per_day, VaultError::DailyPullCount);
            let next_day = day_spent
                .checked_add(lamports)
                .ok_or(VaultError::MathOverflow)?;
            require!(next_day <= v.max_lamports_per_day, VaultError::DailyCap);
            let next_out = v
                .outstanding_lamports
                .checked_add(lamports)
                .ok_or(VaultError::MathOverflow)?;
            require!(
                next_out <= v.max_outstanding_lamports,
                VaultError::OutstandingCap
            );
            let next_count = pull_count
                .checked_add(1)
                .ok_or(VaultError::MathOverflow)?;
            (next_day, next_out, next_count, reset)
        };

        let vault_info = ctx.accounts.vault.to_account_info();
        let bal = vault_info.lamports();
        let rent = Rent::get()?.minimum_balance(Vault::LEN);
        require!(bal > rent, VaultError::InsufficientFunds);
        let spendable = bal.saturating_sub(rent);
        require!(lamports <= spendable, VaultError::ExceedsRentExempt);

        **vault_info.try_borrow_mut_lamports()? -= lamports;
        **ctx
            .accounts
            .agent_wallet
            .to_account_info()
            .try_borrow_mut_lamports()? += lamports;

        let vault = &mut ctx.accounts.vault;
        if reset_day {
            vault.day_index = day;
        }
        vault.day_spent_lamports = next_day;
        vault.outstanding_lamports = next_out;
        vault.pull_count_today = next_count;
        Ok(())
    }

    /// Return SOL from session wallet → vault; frees outstanding capacity.
    pub fn agent_return(ctx: Context<AgentReturn>, lamports: u64) -> Result<()> {
        require!(lamports > 0, VaultError::InvalidAmount);

        let cpi = CpiContext::new(
            ctx.accounts.system_program.to_account_info(),
            system_program::Transfer {
                from: ctx.accounts.agent_wallet.to_account_info(),
                to: ctx.accounts.vault.to_account_info(),
            },
        );
        system_program::transfer(cpi, lamports)?;

        let vault = &mut ctx.accounts.vault;
        vault.outstanding_lamports = vault.outstanding_lamports.saturating_sub(lamports);
        Ok(())
    }
}

fn unix_day() -> Result<u32> {
    let ts = Clock::get()?.unix_timestamp;
    require!(ts >= 0, VaultError::MathOverflow);
    Ok((ts as u64 / 86_400) as u32)
}

#[account]
pub struct Vault {
    pub owner: Pubkey,
    pub agent_authority: Pubkey,
    pub bump: u8,
    pub max_lamports_per_pull: u64,
    pub total_deposited: u64,
    pub total_withdrawn: u64,
    pub paused: bool,
    // v2 — appended so v1 layout stays a prefix
    pub max_lamports_per_day: u64,
    pub max_outstanding_lamports: u64,
    pub day_spent_lamports: u64,
    pub day_index: u32,
    pub outstanding_lamports: u64,
    pub halt_entries: bool,
    pub max_pulls_per_day: u32,
    pub pull_count_today: u32,
    pub reserved: [u8; 32],
}

impl Vault {
    pub const LEN: usize = 8
        + 32
        + 32
        + 1
        + 8
        + 8
        + 8
        + 1
        + 8
        + 8
        + 8
        + 4
        + 8
        + 1
        + 4
        + 4
        + 32;
}

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    /// CHECK: stored as agent signer pubkey
    pub agent_authority: UncheckedAccount<'info>,
    #[account(
        init,
        payer = owner,
        space = Vault::LEN,
        seeds = [b"vault", owner.key().as_ref()],
        bump
    )]
    pub vault: Account<'info, Vault>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct MigrateV2<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    /// CHECK: resized + rewritten in handler (v1→v2)
    #[account(
        mut,
        seeds = [b"vault", owner.key().as_ref()],
        bump
    )]
    pub vault: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct OwnerOnly<'info> {
    pub owner: Signer<'info>,
    #[account(
        mut,
        seeds = [b"vault", owner.key().as_ref()],
        bump = vault.bump,
        has_one = owner
    )]
    pub vault: Account<'info, Vault>,
}

#[derive(Accounts)]
pub struct Deposit<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(
        mut,
        seeds = [b"vault", vault.owner.as_ref()],
        bump = vault.bump
    )]
    pub vault: Account<'info, Vault>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Withdraw<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(
        mut,
        seeds = [b"vault", owner.key().as_ref()],
        bump = vault.bump,
        has_one = owner
    )]
    pub vault: Account<'info, Vault>,
}

#[derive(Accounts)]
pub struct AgentPull<'info> {
    pub agent_authority: Signer<'info>,
    /// CHECK: receives SOL for swaps
    #[account(mut)]
    pub agent_wallet: UncheckedAccount<'info>,
    #[account(
        mut,
        seeds = [b"vault", vault.owner.as_ref()],
        bump = vault.bump,
        has_one = agent_authority
    )]
    pub vault: Account<'info, Vault>,
}

#[derive(Accounts)]
pub struct AgentReturn<'info> {
    pub agent_authority: Signer<'info>,
    #[account(mut)]
    pub agent_wallet: Signer<'info>,
    #[account(
        mut,
        seeds = [b"vault", vault.owner.as_ref()],
        bump = vault.bump,
        has_one = agent_authority
    )]
    pub vault: Account<'info, Vault>,
    pub system_program: Program<'info, System>,
}

#[error_code]
pub enum VaultError {
    #[msg("Invalid amount")]
    InvalidAmount,
    #[msg("Invalid pull cap")]
    InvalidCap,
    #[msg("Vault paused")]
    Paused,
    #[msg("Entries halted — agent_pull blocked")]
    EntriesHalted,
    #[msg("Insufficient vault funds")]
    InsufficientFunds,
    #[msg("Pull exceeds max_lamports_per_pull")]
    OverCap,
    #[msg("Daily spend cap exceeded")]
    DailyCap,
    #[msg("Daily pull count exceeded")]
    DailyPullCount,
    #[msg("Outstanding (unreturned) pull cap exceeded")]
    OutstandingCap,
    #[msg("Math overflow")]
    MathOverflow,
    #[msg("Would leave vault below rent-exempt minimum")]
    ExceedsRentExempt,
}

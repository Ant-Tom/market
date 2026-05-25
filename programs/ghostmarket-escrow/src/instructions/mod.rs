pub mod accept_admin;
pub mod cancel_admin_transfer;
pub mod cancel_before_ship;
pub mod claim_timeout;
pub mod confirm_received;
pub mod create_escrow;
pub mod initialize_config;
pub mod mark_shipped;
pub mod propose_admin;
pub mod update_config;

// Glob re-exports are required: the #[program] macro looks for the
// Anchor-generated __client_accounts_* modules at the crate root, and each
// instruction file marks its `handler` as `pub(crate)` so the previous
// "ambiguous glob re-export" warning is gone.
pub use accept_admin::*;
pub use cancel_admin_transfer::*;
pub use cancel_before_ship::*;
pub use claim_timeout::*;
pub use confirm_received::*;
pub use create_escrow::*;
pub use initialize_config::*;
pub use mark_shipped::*;
pub use propose_admin::*;
pub use update_config::*;

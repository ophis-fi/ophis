//! On-chain CoW Protocol settlement program.

pub mod pda;
mod processor;

pub use pda::ID;
use pinocchio::entrypoint;
pub use processor::process_instruction;

entrypoint!(process_instruction);

solana_security_txt::security_txt! {
    name: "Ophis Solana Settlement",
    project_url: "https://ophis.fi",
    contacts: "mailto:clement@aleph.cloud",
    policy: "https://github.com/ophis-fi/ophis/blob/main/SECURITY.md",
    source_code: "https://github.com/ophis-fi/ophis"
}

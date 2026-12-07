pub mod handler;
pub mod ports;
mod service;
#[cfg(test)]
mod tests;
mod verified;
pub use handler::{CacheHandler, Selection};
pub use ports::*;
pub use service::{CacheService, CacheSettings, cosine, feature_text, now, terms};
pub use verified::V2CacheHandler;

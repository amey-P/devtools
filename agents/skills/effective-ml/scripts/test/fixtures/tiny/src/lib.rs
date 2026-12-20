//! Fixture for the effective-ml tests: each item below triggers one detector, except `Ticker`, which is clean.
#![allow(dead_code)]

use std::fmt;
use std::str::FromStr;

/// S4: an alias, not a type. Held by `Order` and `Ohlc`.
pub type Money = f64;

/// S4: a second alias to f64, held by two structs with different meanings (a quote's bid, a book level's price).
pub type Px = f64;

/// Holds a `Px` as its bid.
pub struct Quote {
    pub bid: Px,
}

/// Holds a `Px` as a book level's price.
pub struct Level {
    pub px: Px,
    pub qty: u64,
}

/// Clean: private field, checked parse, Display and FromStr both present.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct Ticker(String);

impl FromStr for Ticker {
    type Err = String;
    fn from_str(s: &str) -> Result<Self, String> {
        if s.is_empty() { Err("empty".into()) } else { Ok(Ticker(s.to_owned())) }
    }
}

impl fmt::Display for Ticker {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result { f.write_str(&self.0) }
}

/// S1: `limit` is Some only when `is_limit` is set.
pub struct Order {
    pub is_limit: bool,
    pub limit: Option<Money>,
}

/// S1: the doc states a rule that names both fields.
/// Invariant: `fill` is `Some` only when `filled` is true.
pub struct Fill {
    /// Must agree with `fill`: set exactly when a price was recorded.
    pub filled: bool,
    pub fill: Option<Money>,
}

/// Order kind. One spelling in three places (Display, FromStr, `as_str`), listed once in `ALL`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind { Limit, Market, Stop }

impl Kind {
    pub const ALL: [Kind; 3] = [Kind::Limit, Kind::Market, Kind::Stop];

    pub fn as_str(&self) -> &'static str {
        match self {
            Kind::Limit => "limit",
            Kind::Market => "market",
            Kind::Stop => "stop",
        }
    }
}

impl fmt::Display for Kind {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result { f.write_str(self.as_str()) }
}

impl FromStr for Kind {
    type Err = String;
    fn from_str(s: &str) -> Result<Self, String> {
        Kind::ALL.into_iter().find(|k| k.as_str() == s).ok_or_else(|| s.to_owned())
    }
}

/// S3: a wildcard arm on the local enum `Kind`, whose return type is the local `Side`.
pub fn side_for(kind: Kind) -> Side {
    match kind {
        Kind::Limit => Side::Buy,
        _ => Side::Sell,
    }
}

/// S4 + S2: two order shapes whose field names nearly coincide; the same concept is spelled twice.
pub struct OrderRequest {
    pub symbol: String,
    pub side: Side,
    pub qty: u64,
    pub price: f64,
    pub tag: String,
}

/// Acknowledgement of an order: the same four fields as `OrderRequest`, without the tag.
pub struct OrderAck {
    pub symbol: String,
    pub side: Side,
    pub qty: u64,
    pub price: f64,
}

/// Forward-compatible: venues are added over time, so the enum is `#[non_exhaustive]`.
#[non_exhaustive]
pub enum Venue { Nse, Bse }

/// S1 + S6: the doc states an invariant (`low <= high`) but every field is pub and `new` checks nothing.
pub struct Ohlc {
    pub low: Money,
    pub high: Money,
}

impl Ohlc {
    pub fn new(low: Money, high: Money) -> Self { Ohlc { low, high } }
}

/// S6: built by Default + assigning pub fields.
#[derive(Default)]
pub struct Stats {
    pub mean: f64,
    pub count: u64,
}

/// I2: Display without FromStr.
pub struct Label(String);

impl fmt::Display for Label {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result { f.write_str(&self.0) }
}

/// B5: the canonical token, claimed to round-trip; no property test exists.
pub enum Side { Buy, Sell }

impl Side {
    /// S3: a wildcard arm on a crate-local enum.
    pub fn is_buy(&self) -> bool {
        match self {
            Side::Buy => true,
            _ => false,
        }
    }
}

/// I6: takes raw text where the crate has `Ticker`.
pub fn lookup(ticker: &str) -> Option<Ticker> { ticker.parse().ok() }

/// S5: an `as` cast that truncates; clippy's cast lints flag it.
pub fn narrow(x: u64) -> u32 { x as u32 }

/// B1: a panic in library code.
pub fn first(xs: &[i32]) -> i32 { *xs.first().unwrap() }

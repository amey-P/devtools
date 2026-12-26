//! Types with composition edges and impl blocks in more than one module.
#![allow(dead_code)]

mod ticker_impl;

pub type Money = f64;
pub type Price = Money;

#[derive(Debug, Clone)]
pub struct Ticker(String);

impl Ticker {
    pub fn new(name: String) -> Self { Self(name) }
}

pub trait Label {
    fn label(&self) -> &str;
}

pub struct Order {
    pub limit: Option<Price>,
    pub ticker: Ticker,
}

pub enum Message {
    Place(Order),
    Cancel { ticker: Ticker },
}

mod hé { pub struct Accent; pub struct Following; }

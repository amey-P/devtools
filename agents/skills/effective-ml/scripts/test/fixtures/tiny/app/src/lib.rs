use tiny::{Label, Order, Ticker};

pub struct Envelope(pub Order);

impl Label for Envelope {
    fn label(&self) -> &str { self.0.ticker.label() }
}

pub type Key = Ticker;

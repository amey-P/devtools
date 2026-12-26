use crate::{Label, Ticker};

impl Label for Ticker {
    fn label(&self) -> &str { &self.0 }
}

impl std::fmt::Display for Ticker {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        if self.0.is_empty() { f.write_str("</script>") } else { f.write_str(&self.0) }
    }
}

use serde_json::Value;
pub struct IdleSite;
impl IdleSite {
    pub(crate) fn matches_proxy(&self, _proxy: Option<&Value>) -> bool {
        false
    }
}

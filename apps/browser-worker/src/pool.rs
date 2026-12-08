use crate::{App, Session, start_session};
use anyhow::{Result, bail};
use oas_domain::worker::{SlotBinding, SlotGrant};
use serde_json::{Value, json};
use std::{
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
    time::Duration,
};
use tokio::sync::{Mutex, OwnedMutexGuard};
use tokio::time::Instant;
const REFRESH: Duration = Duration::from_secs(600);
fn site_priority(has_search: bool, has_cached: bool, matches_cached: bool, reusable: bool) -> u8 {
    if reusable && has_cached && matches_cached {
        0
    } else if !has_search && !has_cached {
        1
    } else {
        2
    }
}
pub struct Slot {
    pub session: Option<Session>,
    pub site: Option<crate::site_worker::IdleSite>,
    proxy: Option<Value>,
    pub engine: Option<String>,
    pub dirty: bool,
    pub binding: SlotBinding,
    pub google_failure: Option<String>,
    next_refresh: Instant,
    warm_failed: bool,
    warm: bool,
    count: Arc<AtomicUsize>,
}
impl Slot {
    pub fn site_finished(&mut self, site: Option<crate::site_worker::IdleSite>) {
        self.site = site;
        self.next_refresh = Instant::now() + Duration::from_secs(60);
    }
    fn matches(&self, proxy: Option<&Value>) -> bool {
        match (self.proxy.as_ref(), proxy) {
            (None, None) => true,
            (Some(a), Some(b)) => a["id"] == b["id"] && a["version"] == b["version"],
            _ => false,
        }
    }
    fn set_warm(&mut self, warm: bool) {
        if self.warm != warm {
            if warm {
                self.count.fetch_add(1, Ordering::Relaxed);
            } else {
                self.count.fetch_sub(1, Ordering::Relaxed);
            }
            self.warm = warm;
        }
    }
    pub fn searched(&mut self, engine: &str) {
        if !self.warm {
            self.next_refresh = Instant::now() + REFRESH;
        }
        self.set_warm(true);
        self.engine = Some(engine.into());
    }
    pub fn warmed(&mut self, engine: &str) {
        self.searched(engine);
        self.next_refresh = Instant::now() + REFRESH;
    }
    pub fn defer_warm(&mut self) {
        self.warm_failed = true;
    }
    pub async fn discard(&mut self) -> Result<()> {
        self.set_warm(false);
        if let Some(mut session) = self.session.take() {
            let _ = session.egress.set_active(false).await;
            session.browser.close_context().await?;
        }
        self.engine = None;
        self.google_failure = None;
        self.dirty = false;
        self.next_refresh = Instant::now()
            + if self.warm_failed {
                Duration::from_secs(15)
            } else {
                Duration::ZERO
            };
        self.warm_failed = false;
        Ok(())
    }
    async fn establish(
        &mut self,
        app: &App,
        proxy: Option<&Value>,
        grant: Option<&SlotGrant>,
    ) -> Result<()> {
        self.site = None;
        let scope = grant
            .map(|g| g.binding.project_id.as_str())
            .unwrap_or("diagnostic");
        if self.dirty
            || !self.matches(proxy)
            || self.binding.project_id != scope
            || self
                .session
                .as_ref()
                .is_some_and(|s| !s.browser.connected())
        {
            self.discard().await?;
        }
        if self.session.is_none() {
            self.proxy = proxy.cloned();
            self.session = Some(start_session(app, self.proxy.clone()).await?);
            let session = self.session.as_ref().unwrap();
            session
                .browser
                .initialize_context(session.egress.port)
                .await?;
        }
        if let Some(grant) = grant {
            self.binding = grant.binding.clone();
        } else {
            self.binding.generation += 1;
            self.binding.pool_id = None;
            self.binding.project_id = scope.into();
            self.binding.proxy_id = proxy.and_then(|p| p["id"].as_str()).map(str::to_owned);
            self.binding.proxy_version = proxy.and_then(|p| p["version"].as_i64());
        }
        if let Err(error) = self.session.as_ref().unwrap().resume().await {
            self.discard().await?;
            return Err(error);
        }
        Ok(())
    }
}

type Retirements =
    Arc<std::sync::Mutex<std::collections::HashMap<String, tokio::sync::watch::Receiver<bool>>>>;
pub struct Reservation {
    page: Option<OwnedMutexGuard<Slot>>,
    job: String,
    retiring: Retirements,
    complete: tokio::sync::watch::Sender<bool>,
    armed: bool,
}
impl std::ops::Deref for Reservation {
    type Target = Slot;
    fn deref(&self) -> &Slot {
        self.page.as_ref().unwrap()
    }
}
impl std::ops::DerefMut for Reservation {
    fn deref_mut(&mut self) -> &mut Slot {
        self.page.as_mut().unwrap()
    }
}
impl Reservation {
    fn new(page: OwnedMutexGuard<Slot>, job: &str, retiring: Retirements) -> Self {
        let (complete, receiver) = tokio::sync::watch::channel(false);
        retiring.lock().unwrap().insert(job.into(), receiver);
        Self {
            page: Some(page),
            job: job.into(),
            retiring,
            complete,
            armed: true,
        }
    }
    pub fn released(&mut self) {
        self.armed = false;
        self.complete.send_replace(true);
        self.retiring.lock().unwrap().remove(&self.job);
    }
}
impl Drop for Reservation {
    fn drop(&mut self) {
        if self.armed
            && let Some(mut page) = self.page.take()
        {
            let complete = self.complete.clone();
            let retiring = self.retiring.clone();
            let job = self.job.clone();
            tokio::spawn(async move {
                let _ = page.discard().await;
                complete.send_replace(true);
                retiring.lock().unwrap().remove(&job);
            });
        }
    }
}

pub struct Pages {
    slots: Vec<Arc<Mutex<Slot>>>,
    retiring: Retirements,
    warm: Arc<AtomicUsize>,
    refreshed: AtomicUsize,
    cursor: AtomicUsize,
    bindings: std::sync::Mutex<Vec<SlotBinding>>,
}
impl Pages {
    pub fn new(n: usize) -> Self {
        let warm = Arc::new(AtomicUsize::new(0));
        let bindings = (0..n)
            .map(|id| SlotBinding {
                id,
                ..Default::default()
            })
            .collect::<Vec<_>>();
        let slots = bindings
            .iter()
            .map(|binding| {
                Arc::new(Mutex::new(Slot {
                    session: None,
                    site: None,
                    proxy: None,
                    engine: None,
                    dirty: false,
                    binding: binding.clone(),
                    google_failure: None,
                    next_refresh: Instant::now(),
                    warm_failed: false,
                    warm: false,
                    count: warm.clone(),
                }))
            })
            .collect();
        Self {
            slots,
            retiring: Default::default(),
            warm,
            refreshed: AtomicUsize::new(0),
            cursor: AtomicUsize::new(0),
            bindings: std::sync::Mutex::new(bindings),
        }
    }
    pub fn snapshots(&self) -> Vec<Value> {
        let bindings = self.bindings.lock().unwrap();
        self.slots
            .iter()
            .enumerate()
            .map(|(i, slot)| {
                let (mut value, due) = if let Ok(s) = slot.try_lock() {
                    (json!(s.binding), Instant::now() >= s.next_refresh)
                } else {
                    (json!(bindings[i]), false)
                };
                value["refresh_due"] = json!(due);
                value
            })
            .collect()
    }
    pub fn remember(&self, slot: &Slot) {
        self.bindings.lock().unwrap()[slot.binding.id] = slot.binding.clone();
    }
    pub fn warm_count(&self) -> usize {
        self.warm.load(Ordering::Relaxed)
    }
    pub fn refresh_count(&self) -> usize {
        self.refreshed.load(Ordering::Relaxed)
    }
    pub fn refreshed(&self) {
        self.refreshed.fetch_add(1, Ordering::Relaxed);
    }
    pub fn site_warm_count(&self) -> usize {
        self.slots
            .iter()
            .filter(|s| s.try_lock().is_ok_and(|s| s.site.is_some()))
            .count()
    }
    pub async fn reserve_site_grant(
        &self,
        proxy: Option<&Value>,
        reusable: bool,
        grant: Option<&SlotGrant>,
    ) -> Result<OwnedMutexGuard<Slot>> {
        loop {
            for priority in 0..=2 {
                for slot in &self.slots {
                    if let Ok(mut guard) = slot.clone().try_lock_owned() {
                        if grant.is_some_and(|g| g.binding.id != guard.binding.id) {
                            continue;
                        }
                        if let Some(g) = grant
                            && g.expected_generation != guard.binding.generation
                        {
                            bail!("STALE_SLOT");
                        }
                        let cached = guard.site.as_ref();
                        if site_priority(
                            guard.session.is_some(),
                            cached.is_some(),
                            cached.is_some_and(|s| s.matches_proxy(proxy)),
                            reusable,
                        ) != priority
                        {
                            continue;
                        }
                        let site = guard.site.take();
                        guard.discard().await?;
                        guard.site = site;
                        if let Some(g) = grant {
                            guard.binding = g.binding.clone();
                        }
                        self.remember(&guard);
                        return Ok(guard);
                    }
                }
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    }
    pub async fn wait_retired(&self, job: &str) -> Result<()> {
        let receiver = self.retiring.lock().unwrap().get(job).cloned();
        if let Some(mut receiver) = receiver {
            tokio::time::timeout(Duration::from_secs(4), async move {
                while !*receiver.borrow_and_update() {
                    receiver.changed().await?;
                }
                Ok::<_, tokio::sync::watch::error::RecvError>(())
            })
            .await??;
        }
        Ok(())
    }
    pub async fn acquire(
        &self,
        app: &App,
        proxy: Option<&Value>,
        _engine: Option<&str>,
        grant: Option<&SlotGrant>,
        job_id: &str,
    ) -> Result<Reservation> {
        let start = self.cursor.fetch_add(1, Ordering::Relaxed);
        loop {
            let mut best = None;
            let mut rank = 10;
            for i in 0..self.slots.len() {
                let Ok(slot) = self.slots[start.wrapping_add(i) % self.slots.len()]
                    .clone()
                    .try_lock_owned()
                else {
                    continue;
                };
                if let Some(g) = grant {
                    if g.binding.id != slot.binding.id {
                        continue;
                    }
                    if g.expected_generation != slot.binding.generation {
                        bail!("STALE_SLOT");
                    }
                }
                let score = if slot.matches(proxy) && slot.session.is_some() {
                    0
                } else if slot.session.is_none() {
                    1
                } else {
                    2
                };
                if score < rank {
                    best = Some(slot);
                    rank = score;
                }
                if score == 0 {
                    break;
                }
            }
            if let Some(slot) = best {
                let mut slot = Reservation::new(slot, job_id, self.retiring.clone());
                slot.establish(app, proxy, grant).await?;
                self.remember(&slot);
                return Ok(slot);
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    }
}
// Maintenance only validates local state. All actual navigation is admitted by
// the API scheduler as a low-priority job with proxy and slot permits.
pub async fn maintain(app: App) {
    loop {
        tokio::time::sleep(Duration::from_secs(2)).await;
        for slot in &app.pages.slots {
            if let Ok(mut slot) = slot.try_lock() {
                if slot
                    .session
                    .as_ref()
                    .is_some_and(|s| !s.browser.connected())
                {
                    let _ = slot.discard().await;
                }
                app.pages.remember(&slot);
            }
        }
        if app.role == oas_domain::worker::WorkerRole::Shared {
            let _ = app.host.start().await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn cancelled_opening_holds_its_slot_until_retirement_is_confirmed() {
        let pages = Pages::new(1);
        let page = pages.slots[0].clone().lock_owned().await;
        let opening = Reservation::new(page, "cancelled-opening", pages.retiring.clone());
        assert!(pages.slots[0].try_lock().is_err());
        drop(opening);
        pages.wait_retired("cancelled-opening").await.unwrap();
        assert!(pages.slots[0].try_lock().is_ok());
        assert!(pages.retiring.lock().unwrap().is_empty());
    }

    #[test]
    fn a_matching_idle_site_is_chosen_before_an_earlier_empty_slot() {
        let slots = [(false, false, false), (false, true, true)];
        let choose = |reusable| {
            (0..=2)
                .find_map(|priority| {
                    slots.iter().position(|&(search, cached, matches)| {
                        site_priority(search, cached, matches, reusable) == priority
                    })
                })
                .unwrap()
        };
        assert_eq!(
            choose(true),
            1,
            "reuse the matching process instead of a cold start in slot zero"
        );
        assert_eq!(
            choose(false),
            0,
            "manual and account profiles must use their own fresh process"
        );
        assert_eq!(
            site_priority(false, true, false, true),
            2,
            "a different egress cannot reuse the cached process"
        );
    }

    #[tokio::test(start_paused = true)]
    async fn search_use_preserves_the_ten_minute_home_refresh_deadline() {
        let pages = Pages::new(1);
        let mut slot = pages.slots[0].lock().await;
        let start = Instant::now();
        slot.searched("google");
        assert_eq!(slot.next_refresh, start + Duration::from_secs(600));
        tokio::time::advance(Duration::from_secs(599)).await;
        slot.searched("google");
        assert!(Instant::now() < slot.next_refresh);
        assert!(pages.slots[0].try_lock().is_err());
        drop(slot);
        tokio::time::advance(Duration::from_secs(1)).await;
        assert_eq!(
            pages.slots[0].try_lock().unwrap().next_refresh,
            Instant::now()
        );
    }
}

use crate::{App, Session, authorized, search, start_session};
use anyhow::Result;
use axum::{
    Json,
    extract::State,
    http::{HeaderMap, StatusCode},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
    time::Duration,
};
use tokio::sync::{Mutex, OwnedMutexGuard, RwLock};
use tokio::time::Instant;
use tokio_util::sync::CancellationToken;

const REFRESH: Duration = Duration::from_secs(600);
const RETRY: Duration = Duration::from_secs(15);

fn site_priority(has_search: bool, has_cached: bool, matches_cached: bool, reusable: bool) -> u8 {
    if reusable && has_cached && matches_cached {
        0
    } else if !has_search && !has_cached {
        1
    } else {
        2
    }
}

#[derive(Clone, Deserialize, Serialize)]
pub struct Route {
    proxy: Option<Value>,
    engine: String,
}

pub struct Slot {
    pub session: Option<Session>,
    pub site: Option<crate::site_worker::IdleSite>,
    proxy: Option<Value>,
    pub engine: Option<String>,
    pub dirty: bool,
    generation: usize,
    planned_engine: Option<String>,
    pub google_failure: Option<String>,
    next_refresh: Instant,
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
    pub fn discard(&mut self) {
        self.set_warm(false);
        self.session = None;
        self.engine = None;
        self.google_failure = None;
        self.dirty = false;
        self.next_refresh = Instant::now();
    }
    async fn establish(&mut self, app: &App, proxy: Option<&Value>) -> Result<()> {
        self.site = None;
        if self.dirty || !self.matches(proxy) {
            self.discard();
        }
        if self.session.is_none() {
            self.proxy = proxy.cloned();
            self.session = Some(start_session(app, self.proxy.clone()).await?);
        }
        Ok(())
    }
}
pub struct Pages {
    slots: Vec<Arc<Mutex<Slot>>>,
    routes: RwLock<(usize, Vec<Route>)>,
    warm: Arc<AtomicUsize>,
    refreshed: AtomicUsize,
    cursor: AtomicUsize,
    warming: Vec<std::sync::Mutex<Option<CancellationToken>>>,
}
impl Pages {
    fn cancel_warming(&self) {
        for warming in &self.warming {
            if let Some(cancel) = warming.lock().unwrap().as_ref() {
                cancel.cancel();
            }
        }
    }
    pub async fn reserve_site(
        &self,
        proxy: Option<&Value>,
        reusable: bool,
    ) -> Result<OwnedMutexGuard<Slot>> {
        self.cancel_warming();
        loop {
            for priority in 0..=2 {
                for slot in &self.slots {
                    if let Ok(mut guard) = slot.clone().try_lock_owned() {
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
                        guard.discard();
                        guard.site = site;
                        // A foreground site profile must not trigger a cycle of
                        // warming and immediately destroying a search profile.
                        guard.next_refresh = Instant::now() + RETRY;
                        return Ok(guard);
                    }
                }
            }
            self.cancel_warming();
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    }
    pub fn new(n: usize) -> Self {
        let warm = Arc::new(AtomicUsize::new(0));
        let slots = (0..n)
            .map(|_| {
                Arc::new(Mutex::new(Slot {
                    session: None,
                    site: None,
                    proxy: None,
                    engine: None,
                    planned_engine: None,
                    google_failure: None,
                    dirty: false,
                    generation: 0,
                    next_refresh: Instant::now(),
                    warm: false,
                    count: warm.clone(),
                }))
            })
            .collect();
        Self {
            slots,
            routes: Default::default(),
            warm,
            refreshed: Default::default(),
            cursor: Default::default(),
            warming: (0..n).map(|_| std::sync::Mutex::new(None)).collect(),
        }
    }
    pub fn warm_count(&self) -> usize {
        self.warm.load(Ordering::Relaxed)
    }
    pub fn refresh_count(&self) -> usize {
        self.refreshed.load(Ordering::Relaxed)
    }
    pub fn site_warm_count(&self) -> usize {
        self.slots
            .iter()
            .filter(|slot| slot.try_lock().is_ok_and(|s| s.site.is_some()))
            .count()
    }
    pub async fn acquire(
        &self,
        app: &App,
        proxy: Option<&Value>,
        engine: Option<&str>,
    ) -> Result<OwnedMutexGuard<Slot>> {
        self.cancel_warming();
        let start = self.cursor.fetch_add(1, Ordering::Relaxed);
        loop {
            let mut best = None;
            let mut best_rank = 10;
            for i in 0..self.slots.len() {
                let Ok(slot) = self.slots[start.wrapping_add(i) % self.slots.len()]
                    .clone()
                    .try_lock_owned()
                else {
                    continue;
                };
                let rank = if slot.matches(proxy) && slot.session.is_some() {
                    usize::from(engine.is_some() && engine != slot.engine.as_deref())
                } else if slot.session.is_none() {
                    2
                } else {
                    3
                };
                if rank < best_rank {
                    best = Some(slot);
                    best_rank = rank;
                }
                if rank == 0 {
                    break;
                }
            }
            if let Some(mut slot) = best {
                slot.establish(app, proxy).await?;
                slot.generation = self.routes.read().await.0;
                return Ok(slot);
            }
            self.cancel_warming();
            tokio::time::sleep(Duration::from_millis(30)).await;
        }
    }
}
pub async fn configure(
    State(app): State<App>,
    headers: HeaderMap,
    Json(routes): Json<Vec<Route>>,
) -> std::result::Result<Json<Value>, StatusCode> {
    if !authorized(&headers, &app.key) {
        return Err(StatusCode::UNAUTHORIZED);
    }
    if routes
        .iter()
        .any(|r| !matches!(r.engine.as_str(), "google" | "baidu"))
    {
        return Err(StatusCode::BAD_REQUEST);
    }
    let mut config = app.pages.routes.write().await;
    let same = config.1.len() == routes.len()
        && config.1.iter().zip(&routes).all(|(a, b)| {
            a.engine == b.engine
                && a.proxy.as_ref().map(|p| (&p["id"], &p["version"]))
                    == b.proxy.as_ref().map(|p| (&p["id"], &p["version"]))
        });
    if !same {
        config.0 = config.0.wrapping_add(1);
        config.1 = routes;
        app.pages.cancel_warming();
    }

    Ok(Json(json!({"configured":true})))
}
pub async fn maintain(app: App) {
    let mut tasks = tokio::task::JoinSet::new();
    let preparing = Arc::new(tokio::sync::Semaphore::new(2));
    for i in 0..app.pages.slots.len() {
        let app = app.clone();
        let preparing = preparing.clone();
        tasks.spawn(async move {
            tokio::time::sleep(Duration::from_millis(i as u64 * 170)).await;
            let mut tick = tokio::time::interval(Duration::from_millis(500));
            tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            loop {
                tick.tick().await;
                if app.slots.available_permits() < app.pages.slots.len() {
                    continue;
                }
                let (generation, routes) = app.pages.routes.read().await.clone();
                let Ok(mut slot) = app.pages.slots[i].try_lock() else {
                    continue;
                };
                if slot.session.is_none()
                    && slot.generation == generation
                    && Instant::now() < slot.next_refresh
                {
                    continue;
                }
                if routes.is_empty() {
                    if slot.proxy.is_some() {
                        slot.discard();
                        slot.proxy = None;
                    }
                    continue;
                }
                // Preserve healthy pages between leases. Redistribute idle slots when the
                // configured exits change, or rebind on demand if all matching slots are busy.
                let desired = &routes[i % routes.len()];
                let route = if slot.generation == generation && slot.session.is_some() {
                    routes
                        .iter()
                        .find(|r| slot.matches(r.proxy.as_ref()))
                        .unwrap_or(desired)
                } else {
                    desired
                };
                slot.generation = generation;
                if slot.matches(route.proxy.as_ref())
                    && slot.planned_engine.as_deref() == Some(&route.engine)
                    && Instant::now() < slot.next_refresh
                {
                    continue;
                }
                let Ok(_prepare) = preparing.try_acquire() else {
                    continue;
                };
                if slot.dirty {
                    slot.discard();
                }
                let was_warm = slot.warm;
                let cancel = CancellationToken::new();
                *app.pages.warming[i].lock().unwrap() = Some(cancel.clone());
                if app.slots.available_permits() < app.pages.slots.len() {
                    cancel.cancel();
                }
                let prepare = async {
                    slot.establish(&app, route.proxy.as_ref()).await?;
                    let session = slot.session.as_ref().unwrap();
                    let opened = search::home(&app, session, &route.engine).await;
                    if let Err(ref e) = opened
                        && route.engine == "google"
                        && e.to_string() != "policy"
                    {
                        let reason = if e.to_string() == "ENDPOINT_RISK_CONTROL" {
                            "ENDPOINT_RISK_CONTROL"
                        } else {
                            "SEARCH_ENGINE_UNAVAILABLE"
                        };
                        search::home(&app, session, "baidu").await?;
                        return Ok::<_, anyhow::Error>((
                            "baidu".to_owned(),
                            Some(reason.to_owned()),
                        ));
                    } else {
                        opened?;
                    }
                    Ok((route.engine.clone(), None))
                };
                let outcome = tokio::select! {
                    biased;
                    _ = cancel.cancelled() => None,
                    outcome = tokio::time::timeout(Duration::from_secs(20), prepare) => Some(outcome),
                };
                *app.pages.warming[i].lock().unwrap() = None;
                match outcome {
                    Some(Ok(Ok((engine, failure)))) => {
                        slot.set_warm(true);
                        slot.engine = Some(engine);
                        slot.google_failure = failure;
                        if was_warm {
                            app.pages.refreshed.fetch_add(1, Ordering::Relaxed);
                        }
                        slot.next_refresh = Instant::now() + REFRESH;
                    }
                    _ => {
                        slot.discard();
                        slot.next_refresh = Instant::now() + RETRY;
                    }
                }
                slot.planned_engine = Some(route.engine.clone());
            }
        });
    }
    while tasks.join_next().await.is_some() {}
}

#[cfg(test)]
mod tests {
    use super::*;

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

    #[tokio::test]
    async fn a_foreground_site_preempts_an_incomplete_homepage_warmup() {
        let pages = Pages::new(1);
        let cancel = CancellationToken::new();
        *pages.warming[0].lock().unwrap() = Some(cancel.clone());
        let slot = pages.slots[0].clone().lock_owned().await;
        let waiting = cancel.clone();
        let background = tokio::spawn(async move {
            waiting.cancelled().await;
            drop(slot);
        });
        let foreground =
            tokio::time::timeout(Duration::from_secs(1), pages.reserve_site(None, true))
                .await
                .expect("foreground waited behind background work")
                .unwrap();
        assert!(cancel.is_cancelled());
        background.await.unwrap();
        drop(foreground);
        assert!(pages.slots[0].try_lock().is_ok());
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

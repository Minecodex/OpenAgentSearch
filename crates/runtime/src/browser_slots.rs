use super::*;
use oas_domain::worker::{SlotBinding, SlotGrant, WorkerRole};

fn slot_key(node: &WorkerNode, id: usize) -> String {
    format!("slot:{}:{}:{id}", node.uid, node.boot_id)
}
struct Exit {
    proxy: Option<Value>,
    probe: Option<Value>,
    weight: f64,
}
impl Scheduler {
    pub fn reconcile_worker(&self, node: &WorkerNode) {
        let mut s = self.state.lock().unwrap();
        for binding in &node.bindings {
            let key = slot_key(node, binding.id);
            if s.bindings
                .get(&key)
                .is_none_or(|old| old.generation <= binding.generation)
            {
                s.bindings.insert(key, binding.clone());
            }
        }
    }
    pub fn confirm_slot(&self, node: &WorkerNode) {
        if let Some(grant) = &node.grant {
            self.state
                .lock()
                .unwrap()
                .bindings
                .insert(slot_key(node, grant.binding.id), grant.binding.clone());
        }
    }
    pub fn interactive(
        &self,
        snapshot: &Snapshot,
        background: bool,
    ) -> Result<(WorkerNode, Option<Value>, Option<Value>, Lease)> {
        self.allocate_slot(
            snapshot,
            false,
            &HashSet::new(),
            background,
            WorkerRole::Interactive,
        )
    }
    pub(super) fn allocate_slot(
        &self,
        snapshot: &Snapshot,
        search: bool,
        excluded: &HashSet<String>,
        background: bool,
        role: WorkerRole,
    ) -> Result<(WorkerNode, Option<Value>, Option<Value>, Lease)> {
        self.allocate_target(snapshot, search, excluded, background, role, None)
    }
    pub fn warm_slot(
        &self,
        snapshot: &Snapshot,
        node: &WorkerNode,
        binding: &SlotBinding,
    ) -> Result<(WorkerNode, Option<Value>, Option<Value>, Lease)> {
        self.allocate_target(
            snapshot,
            true,
            &HashSet::new(),
            true,
            WorkerRole::Shared,
            Some((node, binding)),
        )
    }
    #[allow(clippy::too_many_arguments)]
    fn allocate_target(
        &self,
        snapshot: &Snapshot,
        search: bool,
        excluded: &HashSet<String>,
        background: bool,
        role: WorkerRole,
        target: Option<(&WorkerNode, &SlotBinding)>,
    ) -> Result<(WorkerNode, Option<Value>, Option<Value>, Lease)> {
        let mut s = self.state.lock().unwrap();
        let nodes = s
            .workers
            .iter()
            .filter(|n| n.role == role && !s.recovering.contains_key(&n.uid))
            .cloned()
            .collect::<Vec<_>>();
        if nodes.is_empty() {
            let mut error = Error::unavailable();
            error.details = Box::new(json!({"reason":"no_ready_workers","role":role}));
            return Err(error);
        }
        let limit = std::env::var("OAS_BROWSER_MAX_JOBS")
            .ok()
            .and_then(|v| v.parse::<usize>().ok())
            .unwrap_or(6)
            .max(1);
        if s.active.get("browser:all").copied().unwrap_or(0) >= limit {
            return Err(capacity());
        }
        if background {
            let total = s
                .workers
                .iter()
                .filter(|n| !s.recovering.contains_key(&n.uid))
                .map(|n| n.slots)
                .sum::<usize>()
                .min(limit);
            if s.foreground_browser_waiters > 0
                || s.active.get("cache:browser").copied().unwrap_or(0)
                    >= s.cache_limit.max(1).min(total.saturating_sub(1))
            {
                return Err(capacity());
            }
        }
        let pool = snapshot.project.browser_proxy_pool_id.clone();
        let members = pool
            .as_ref()
            .map(|id| {
                snapshot
                    .pools
                    .iter()
                    .find(|p| p["id"] == *id)
                    .and_then(|p| p["members"].as_array())
                    .ok_or_else(proxy_error)
            })
            .transpose()?;
        let mut exits = Vec::new();
        if pool.is_none() {
            let probe = snapshot.probes.get("default_network");
            if !search || probe.is_some_and(|p| p["reachable"].is_boolean()) {
                exits.push(Exit {
                    proxy: None,
                    probe: probe.cloned(),
                    weight: 1.0,
                });
            }
        }
        for proxy in &snapshot.proxies {
            let Some(id) = proxy["id"].as_str() else {
                continue;
            };
            let member = members.and_then(|m| m.iter().find(|m| m["proxy_id"] == id));
            if members.is_some() && member.is_none()
                || excluded.contains(id)
                || proxy["enabled"] != true
                || !proxy::eligible(&mut s, proxy, self.clock.millis())
            {
                continue;
            }
            let probe = snapshot.probes.get(id);
            if search && !probe.is_some_and(|p| p["reachable"].is_boolean()) {
                continue;
            }
            exits.push(Exit {
                proxy: Some(proxy.clone()),
                probe: probe.cloned(),
                weight: member
                    .and_then(|m| m["weight"].as_f64())
                    .unwrap_or(1.0)
                    .max(1.0),
            });
        }
        if exits.is_empty() {
            return Err(if pool.is_some() {
                proxy_error()
            } else {
                Error::unavailable()
            });
        }
        let cursor = format!("proxy-pool:{}", pool.as_deref().unwrap_or("automatic"));
        if let Some(last) = s.cursors.get(&cursor)
            && let Some(index) = exits.iter().position(|e| {
                e.proxy
                    .as_ref()
                    .and_then(|p| p["id"].as_str())
                    .unwrap_or("default_network")
                    == last
            })
        {
            let len = exits.len();
            exits.rotate_left((index + 1) % len);
        }
        let mut choices = Vec::new();
        for node in nodes {
            for id in 0..node.slots {
                if target.is_some_and(|(wanted, binding)| {
                    wanted.uid != node.uid || wanted.boot_id != node.boot_id || binding.id != id
                }) {
                    continue;
                }
                let key = slot_key(&node, id);
                if s.active.get(&key).copied().unwrap_or(0) > 0 {
                    continue;
                }
                let binding = s
                    .bindings
                    .get(&key)
                    .cloned()
                    .or_else(|| node.bindings.iter().find(|b| b.id == id).cloned())
                    .unwrap_or(SlotBinding {
                        id,
                        ..Default::default()
                    });
                if target.is_some_and(|(_, wanted)| wanted.generation != binding.generation) {
                    continue;
                }
                let existing = if binding.generation > 0 && binding.pool_id == pool {
                    exits.iter().position(|e| {
                        e.proxy.as_ref().and_then(|p| p["id"].as_str())
                            == binding.proxy_id.as_deref()
                            && e.proxy.as_ref().and_then(|p| p["version"].as_i64())
                                == binding.proxy_version
                    })
                } else {
                    None
                };
                for (index, exit) in exits.iter().enumerate() {
                    if existing.is_some_and(|old| old != index) {
                        continue;
                    }
                    let proxy_id = exit.proxy.as_ref().and_then(|p| p["id"].as_str());
                    let concurrency = exit
                        .proxy
                        .as_ref()
                        .and_then(|p| p["max_concurrency"].as_u64())
                        .unwrap_or(limit as u64)
                        .max(1) as usize;
                    let active = proxy_id
                        .and_then(|id| s.active.get(&format!("proxy:{id}")))
                        .copied()
                        .unwrap_or(0);
                    if active >= concurrency {
                        continue;
                    }
                    let bound = s
                        .bindings
                        .values()
                        .filter(|b| b.proxy_id.as_deref() == proxy_id && b.generation > 0)
                        .count();
                    let rank = if existing.is_some() && binding.project_id == snapshot.project.id {
                        0
                    } else if binding.generation == 0 {
                        1
                    } else if existing.is_some() && binding.project_id.is_empty() {
                        2
                    } else if existing.is_some() {
                        3
                    } else if binding.pool_id == pool {
                        4
                    } else {
                        5
                    };
                    let score = (bound + active + 1) as f64 / (concurrency as f64 * exit.weight);
                    let load = s
                        .active
                        .get(&format!("worker:{}", node.uid))
                        .copied()
                        .unwrap_or(0);
                    choices.push((
                        rank,
                        score,
                        load,
                        node.clone(),
                        binding.clone(),
                        index,
                        key.clone(),
                    ));
                }
            }
        }
        choices.sort_by(|a, b| {
            a.0.cmp(&b.0)
                .then_with(|| {
                    if a.0 >= 3 {
                        a.4.last_used_ms.cmp(&b.4.last_used_ms)
                    } else {
                        std::cmp::Ordering::Equal
                    }
                })
                .then(a.1.total_cmp(&b.1))
                .then(a.2.cmp(&b.2))
        });
        let (_, _, _, mut node, old, index, key) =
            choices.into_iter().next().ok_or_else(capacity)?;
        let exit = &exits[index];
        s.cursors.insert(
            cursor,
            exit.proxy
                .as_ref()
                .and_then(|p| p["id"].as_str())
                .unwrap_or("default_network")
                .to_owned(),
        );
        let binding = SlotBinding {
            id: old.id,
            generation: old.generation + 1,
            pool_id: pool,
            proxy_id: exit
                .proxy
                .as_ref()
                .and_then(|p| p["id"].as_str())
                .map(str::to_owned),
            proxy_version: exit.proxy.as_ref().and_then(|p| p["version"].as_i64()),
            project_id: snapshot.project.id.clone(),
            refresh_due: false,
            last_used_ms: if target.is_some() {
                old.last_used_ms
            } else {
                self.clock.millis()
            },
        };
        node.grant = Some(SlotGrant {
            binding,
            expected_generation: old.generation,
        });
        // Transport references carry only this allocation, never other projects'
        // live slot inventories.
        node.bindings.clear();
        let mut keys = vec![key, format!("worker:{}", node.uid), "browser:all".into()];
        if background {
            keys.push("cache:browser".into());
        }
        if let Some(id) = exit.proxy.as_ref().and_then(|p| p["id"].as_str()) {
            keys.push(format!("proxy:{id}"));
        }
        for key in &keys {
            take(&mut s, key);
        }
        Ok((
            node,
            exit.proxy.clone(),
            exit.probe.clone(),
            Lease {
                clock: self.clock.clone(),
                state: self.state.clone(),
                keys,
                rate: None,
                background_rate: None,
                rotation: None,
                recovery_node: None,
            },
        ))
    }
}

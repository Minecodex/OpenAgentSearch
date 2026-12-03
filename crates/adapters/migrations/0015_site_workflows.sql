ALTER TABLE site_tasks DROP CONSTRAINT site_tasks_kind_check;
ALTER TABLE site_tasks ADD CONSTRAINT site_tasks_kind_check CHECK(kind IN ('analysis','login','trial','repair'));
-- A semantic example is not an executable workflow. Existing entries must pass
-- a learned-workflow replay before they can be admitted to business traffic.
UPDATE site_resources SET body=jsonb_set(body,'{_flow}',
 '{"state":"unverified","generation":1,"recipes":[]}'),updated_at=now()
WHERE kind='pages' AND NOT archived;
CREATE UNIQUE INDEX site_repair_one_active_page ON site_tasks((body->>'page_id'))
 WHERE kind='repair' AND state IN ('pending','running');

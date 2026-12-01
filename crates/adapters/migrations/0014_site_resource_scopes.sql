ALTER TABLE site_resources ALTER COLUMN project_id DROP NOT NULL;
ALTER TABLE site_tasks ALTER COLUMN project_id DROP NOT NULL;
ALTER TABLE site_sessions ALTER COLUMN project_id DROP NOT NULL;
ALTER TABLE site_sessions ADD COLUMN lease_project_id uuid REFERENCES resources(id);
UPDATE site_sessions SET lease_project_id=project_id WHERE lease_id IS NOT NULL;
-- Every account has one immutable owner, so this pair also covers public sessions.
CREATE UNIQUE INDEX site_session_account_origin ON site_sessions(account_id,origin);
-- The previous URL index used the spelling of category_id and did not
-- distinguish accounts. Remove it before canonicalizing an existing binding.
DROP INDEX site_page_url;
UPDATE site_resources
SET body = body || jsonb_build_object('project_id',project_id,'scope','project')
    || CASE WHEN kind='pages' AND pg_input_is_valid(body->>'category_id','uuid')
            THEN jsonb_build_object('category_id',(body->>'category_id')::uuid) ELSE '{}'::jsonb END
    || CASE WHEN kind='pages' AND pg_input_is_valid(body->>'account_id','uuid')
            THEN jsonb_build_object('account_id',(body->>'account_id')::uuid) ELSE '{}'::jsonb END;
DROP INDEX site_category_name;
CREATE UNIQUE INDEX site_category_name ON site_resources(project_id,lower(body->>'name')) NULLS NOT DISTINCT
    WHERE NOT archived AND kind='categories';
DO $$
BEGIN
    CREATE UNIQUE INDEX site_page_url ON site_resources(project_id,(body->>'category_id'),(body->>'url'),(body->>'account_id')) NULLS NOT DISTINCT
        WHERE NOT archived AND kind='pages';
EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION USING ERRCODE = '23505',
        MESSAGE = 'Duplicate active pages after canonical site page references were applied.',
        HINT = 'Review pages in the same project with the same category, URL and account; resolve their bindings before retrying the migration.';
END $$;
INSERT INTO settings(name,version,body) VALUES ('site-settings',1,'{"model_endpoint_id":null}');

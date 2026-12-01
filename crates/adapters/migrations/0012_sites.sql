CREATE TABLE site_resources (
 id uuid PRIMARY KEY,
 project_id uuid NOT NULL REFERENCES resources(id),
 kind text NOT NULL CHECK(kind IN ('categories','pages','accounts')),
 version bigint NOT NULL DEFAULT 1,
 body jsonb NOT NULL,
 secret bytea,
 archived boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(project_id,id)
);
CREATE INDEX site_resource_project ON site_resources(project_id,kind,created_at,id) WHERE NOT archived;
CREATE UNIQUE INDEX site_category_name ON site_resources(project_id,lower(body->>'name')) WHERE NOT archived AND kind='categories';
CREATE UNIQUE INDEX site_page_url ON site_resources(project_id,(body->>'category_id'),(body->>'url')) WHERE NOT archived AND kind='pages';
CREATE TABLE site_sessions (
 id uuid PRIMARY KEY,
 project_id uuid NOT NULL REFERENCES resources(id),
 origin text NOT NULL,
 account_id uuid NOT NULL REFERENCES site_resources(id),
 account_version bigint NOT NULL,
 generation bigint NOT NULL DEFAULT 1,
 state text NOT NULL DEFAULT 'unauthenticated' CHECK(state IN ('unauthenticated','authenticated','expired')),
 profile bytea,
 identity jsonb NOT NULL DEFAULT '{}',
 verified_at timestamptz,
 lease_id uuid,
 lease_until timestamptz,
 UNIQUE(project_id,origin,account_id)
);
CREATE TABLE site_tasks (
 id uuid PRIMARY KEY,
 project_id uuid NOT NULL REFERENCES resources(id),
 kind text NOT NULL CHECK(kind IN ('analysis','login','trial')),
 administrator text NOT NULL,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','running','waiting_user','complete','error','expired','cancelled')),
 body jsonb NOT NULL,
 result jsonb,
 error jsonb,
 confirmed jsonb,
 expires_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX site_task_project ON site_tasks(project_id,created_at,id);
CREATE TABLE geo_releases (
 version text PRIMARY KEY, source text NOT NULL, digest text NOT NULL,
 imported_at timestamptz NOT NULL DEFAULT now(), active boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX geo_active ON geo_releases(active) WHERE active;
CREATE TABLE geo_places (
 version text NOT NULL REFERENCES geo_releases(version) ON DELETE CASCADE,
 id text NOT NULL,
 name text NOT NULL,
 names text[] NOT NULL,
 country text NOT NULL,
 admin1 text NOT NULL DEFAULT '',
 admin2 text NOT NULL DEFAULT '',
 admin3 text NOT NULL DEFAULT '',
 admin4 text NOT NULL DEFAULT '',
 latitude double precision,
 longitude double precision,
 PRIMARY KEY(version,id)
);
CREATE INDEX geo_place_names ON geo_places USING gin(names);
CREATE INDEX geo_place_country ON geo_places(version,country);

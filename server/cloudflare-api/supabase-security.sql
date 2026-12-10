-- Run as the migration owner on the dedicated Supabase staging DB with Data API disabled.
-- Pass worker_role and history_cache_role with psql -v after provisioning their grants.
BEGIN;

SET LOCAL lock_timeout = '3s';
SELECT set_config('spaceless.worker_role', :'worker_role', true),
       set_config('spaceless.history_cache_role', :'history_cache_role', true);

DO $$
DECLARE
    worker regrole := current_setting('spaceless.worker_role')::regrole;
    cache regrole := current_setting('spaceless.history_cache_role')::regrole;
BEGIN
    IF worker = cache
       OR NOT has_table_privilege(worker, 'public.channel_room_access', 'SELECT')
       OR NOT has_column_privilege(cache, 'public.messages', 'content', 'SELECT')
       OR EXISTS (
           SELECT 1
           FROM pg_roles
           WHERE rolname IN ('anon', 'authenticated', 'service_role', 'authenticator')
             AND (pg_has_role(oid, worker, 'MEMBER') OR pg_has_role(oid, cache, 'MEMBER'))
       ) THEN
        RAISE EXCEPTION 'Expected distinct backend roles with SpaceLess grants and no Data API members';
    END IF;
END
$$;

REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
    REVOKE ALL PRIVILEGES ON TABLES FROM PUBLIC, anon, authenticated, service_role;

DO $$
DECLARE
    worker regrole := current_setting('spaceless.worker_role')::regrole;
    cache regrole := current_setting('spaceless.history_cache_role')::regrole;
    relation record;
BEGIN
    FOR relation IN
        SELECT c.oid, c.oid::regclass AS name, c.relkind,
               (SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum)
                FROM pg_attribute a
                WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
                  AND a.attacl IS NOT NULL) AS granted_columns
        FROM pg_class c
        WHERE c.relnamespace = 'public'::regnamespace
          AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
        ORDER BY c.oid
    LOOP
        IF relation.granted_columns IS NOT NULL THEN
            EXECUTE format(
                'REVOKE ALL PRIVILEGES (%s) ON TABLE %s FROM PUBLIC, anon, authenticated, service_role',
                relation.granted_columns, relation.name
            );
        END IF;

        IF relation.relkind = 'v' THEN
            EXECUTE format('ALTER VIEW %s SET (security_invoker = true)', relation.name);
        ELSIF relation.relkind IN ('r', 'p') THEN
            EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', relation.name);

            EXECUTE format('DROP POLICY IF EXISTS spaceless_worker_access ON %s', relation.name);
            IF has_any_column_privilege(worker, relation.oid, 'SELECT, INSERT, UPDATE')
               OR has_table_privilege(worker, relation.oid, 'DELETE') THEN
                EXECUTE format(
                    'CREATE POLICY spaceless_worker_access ON %s TO %s USING (true) WITH CHECK (true)',
                    relation.name, worker
                );
            END IF;

            EXECUTE format('DROP POLICY IF EXISTS spaceless_history_cache_read ON %s', relation.name);
            IF has_any_column_privilege(cache, relation.oid, 'SELECT') THEN
                EXECUTE format(
                    'CREATE POLICY spaceless_history_cache_read ON %s FOR SELECT TO %s USING (true)',
                    relation.name, cache
                );
            END IF;
        END IF;
    END LOOP;
END
$$;

-- Supabase's workaround for PostgREST retrying an absent schema when Data API is disabled.
CREATE SCHEMA IF NOT EXISTS pgrst_no_exposed_schemas;
REVOKE ALL ON SCHEMA pgrst_no_exposed_schemas FROM PUBLIC, anon, authenticated, service_role, authenticator;
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_depend
        WHERE refclassid = 'pg_namespace'::regclass
          AND refobjid = 'pgrst_no_exposed_schemas'::regnamespace
    ) THEN
        RAISE EXCEPTION 'PostgREST placeholder schema must be empty';
    END IF;
END
$$;
ALTER ROLE authenticator SET pgrst.db_schemas = 'pgrst_no_exposed_schemas';
NOTIFY pgrst;

COMMIT;

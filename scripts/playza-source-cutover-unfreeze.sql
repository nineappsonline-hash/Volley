-- Use only before any native production writes OR after exact reconciliation;
-- never automatically revert a site with new D1 wallet or booking mutations.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $$
DECLARE x record;
BEGIN
 FOR x IN SELECT n.nspname AS schemaname,c.relname AS tablename,t.tgname
          FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid
          JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
          WHERE t.tgname IN ('playza_cloudflare_cutover_guard_20261231','playza_cloudflare_cutover_storage_update_20261231')
 LOOP
  EXECUTE format('DROP TRIGGER %I ON %I.%I',x.tgname,x.schemaname,x.tablename);
 END LOOP;
END;
$$;
DROP FUNCTION IF EXISTS public.playza_cloudflare_cutover_guard_20261231();
COMMIT;

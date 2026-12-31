-- Execute ONLY in the explicitly approved maintenance window, on the verified
-- legacy Playza source. No data deleted. Atomic acquisition; if any table cannot
-- be guarded, the entire transaction must roll back. Keep the old source
-- read-only following successful cutover so cached clients cannot split writes.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='45s';
CREATE FUNCTION public.playza_cloudflare_cutover_guard_20261231() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  -- Storage read tracking is not a change to the underlying object.
  IF TG_TABLE_SCHEMA='storage' AND TG_TABLE_NAME='objects' AND TG_OP='UPDATE'
     AND (to_jsonb(NEW)-'last_accessed_at')=(to_jsonb(OLD)-'last_accessed_at') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Playza is being moved to Cloudflare; legacy writes are disabled'
    USING ERRCODE='55000';
END;
$$;
DO $$
DECLARE x record;
BEGIN
 FOR x IN SELECT schemaname,tablename FROM pg_catalog.pg_tables WHERE schemaname='public'
          UNION ALL SELECT 'auth','users' UNION ALL SELECT 'auth','identities'
          UNION ALL SELECT 'storage','buckets'
 LOOP
  EXECUTE format('CREATE TRIGGER playza_cloudflare_cutover_guard_20261231 BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON %I.%I FOR EACH STATEMENT EXECUTE FUNCTION public.playza_cloudflare_cutover_guard_20261231()',x.schemaname,x.tablename);
 END LOOP;
 CREATE TRIGGER playza_cloudflare_cutover_guard_20261231 BEFORE INSERT OR DELETE OR TRUNCATE ON storage.objects FOR EACH STATEMENT EXECUTE FUNCTION public.playza_cloudflare_cutover_guard_20261231();
 CREATE TRIGGER playza_cloudflare_cutover_storage_update_20261231 BEFORE UPDATE ON storage.objects FOR EACH ROW EXECUTE FUNCTION public.playza_cloudflare_cutover_guard_20261231();
END;
$$;
COMMIT;

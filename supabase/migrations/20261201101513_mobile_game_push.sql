-- Native tokens are server-readable only. Identity is derived from auth.uid().
CREATE TABLE public.mobile_push_tokens (
  token text PRIMARY KEY CHECK (length(token) BETWEEN 20 AND 4096),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  platform text NOT NULL CHECK (platform IN ('android', 'ios')),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mobile_push_tokens_user ON public.mobile_push_tokens(user_id);
ALTER TABLE public.mobile_push_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mobile_push_tokens FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.mobile_push_tokens TO service_role;

CREATE FUNCTION public.upsert_mobile_push_token(p_token text, p_platform text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR public.is_account_blocked() THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.mobile_push_tokens(token, user_id, platform)
  VALUES (p_token, auth.uid(), p_platform)
  ON CONFLICT (token) DO UPDATE
    SET user_id = EXCLUDED.user_id, platform = EXCLUDED.platform, updated_at = now();
END;
$$;
CREATE FUNCTION public.remove_mobile_push_token(p_token text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  DELETE FROM public.mobile_push_tokens WHERE token = p_token AND user_id = auth.uid();
$$;
REVOKE ALL ON FUNCTION public.upsert_mobile_push_token(text,text), public.remove_mobile_push_token(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_mobile_push_token(text,text), public.remove_mobile_push_token(text) TO authenticated;

-- Enrich the existing game announcements without changing publication/payment
-- approval, sport-following, block lists or notification preference rules.
-- A notification trigger also works with later versions of the creation RPC.
CREATE FUNCTION public.enrich_game_alert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE g public.friendly_games%ROWTYPE; v_place text;
BEGIN
  IF NEW.type <> 'game_alert' OR NEW.link !~* '^/games/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN NEW; END IF;
  SELECT * INTO g FROM public.friendly_games WHERE id = substring(NEW.link FROM 8)::uuid;
  IF NOT FOUND THEN RETURN NEW; END IF;
  SELECT name INTO v_place FROM public.venues WHERE id = g.playground_id;
  NEW.title := 'New ' || g.sport || ' game · لعبة جديدة';
  NEW.body := concat_ws(' · ', g.title,
    to_char(g.game_date, 'DD/MM/YYYY') || ' ' || to_char(g.start_time, 'HH24:MI') || ' (Cairo)',
    nullif(v_place, ''), nullif(g.area, ''), nullif(g.location, ''));
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.enrich_game_alert() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER enrich_game_alert BEFORE INSERT ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.enrich_game_alert();

-- Configure both Vault secrets on the SAME project before enabling dispatch:
-- mobile_push_function_url = https://<project-ref>.supabase.co/functions/v1/notify-mobile
-- mobile_push_webhook_secret = the function's MOBILE_PUSH_WEBHOOK_SECRET.
-- No old project URL or public API key is used as authorization.
CREATE FUNCTION public.notify_mobile_push_forward() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_url text; v_secret text;
BEGIN
  IF NOT public.push_allowed(NEW.recipient_id) OR NOT EXISTS (
    SELECT 1 FROM public.mobile_push_tokens WHERE user_id = NEW.recipient_id
  ) THEN RETURN NEW; END IF;
  SELECT decrypted_secret INTO v_url FROM vault.decrypted_secrets WHERE name = 'mobile_push_function_url' LIMIT 1;
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'mobile_push_webhook_secret' LIMIT 1;
  IF v_url IS NULL OR v_secret IS NULL THEN RETURN NEW; END IF;
  PERFORM net.http_post(
    url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-playza-webhook-secret', v_secret),
    body := jsonb_build_object('notification_id', NEW.id),
    timeout_milliseconds := 5000
  );
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.notify_mobile_push_forward() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER notify_mobile_push_on_insert AFTER INSERT ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.notify_mobile_push_forward();
NOTIFY pgrst, 'reload schema';

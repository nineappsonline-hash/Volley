-- Last-four alerts reach all eligible accounts, regardless of sport follows.
CREATE OR REPLACE FUNCTION public.send_last_four_game_alerts() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE g public.friendly_games%ROWTYPE; sent integer; total integer := 0;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtextextended('playza-last-four-game-alerts',0)) THEN
    RETURN 0;
  END IF;
  FOR g IN
    SELECT fg.* FROM public.friendly_games fg
    WHERE fg.is_public AND fg.creation_payment_approved
      AND fg.status IN ('open','full')
      AND (fg.game_date + fg.start_time) AT TIME ZONE 'Africa/Cairo' > now()
      AND fg.max_players - (SELECT count(*) FROM public.friendly_game_participants part
        WHERE part.game_id=fg.id AND NOT part.is_waitlisted) = 4
    FOR UPDATE OF fg SKIP LOCKED
  LOOP
    WITH recipients AS (
      SELECT p.id FROM public.profiles p
      WHERE p.id <> g.creator_id AND p.is_active AND p.notify_game_alerts
        AND NOT EXISTS (SELECT 1 FROM public.friendly_game_participants part
          WHERE part.game_id=g.id AND part.member_id=p.id)
        AND NOT EXISTS (SELECT 1 FROM public.blocks b
          WHERE (b.blocker_id=p.id AND b.blocked_id=g.creator_id)
             OR (b.blocker_id=g.creator_id AND b.blocked_id=p.id))
        AND NOT EXISTS (SELECT 1 FROM public.game_last_four_alert_recipients a
          WHERE a.game_id=g.id AND a.recipient_id=p.id)
      ORDER BY p.id LIMIT 1000
    ), claimed AS (
      INSERT INTO public.game_last_four_alert_recipients(game_id,recipient_id)
      SELECT g.id,id FROM recipients ON CONFLICT DO NOTHING RETURNING recipient_id
    )
    INSERT INTO public.notifications(recipient_id,type,title,body,link)
    SELECT recipient_id,'game_alert','فاضل ٤ أماكن بس! 🔥',
      'لعبة «' || g.title || '» فاضل فيها ٤ أماكن بس. الحق احجز مكانك!'
        || ' · ' || to_char(g.game_date,'DD/MM/YYYY') || ' '
        || to_char(g.start_time,'HH24:MI') || ' بتوقيت القاهرة',
      '/games/' || g.id::text FROM claimed;
    GET DIAGNOSTICS sent = ROW_COUNT;
    total := total + sent;
  END LOOP;
  RETURN total;
END;
$$;
REVOKE ALL ON FUNCTION public.send_last_four_game_alerts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.send_last_four_game_alerts() TO service_role;

NOTIFY pgrst, 'reload schema';

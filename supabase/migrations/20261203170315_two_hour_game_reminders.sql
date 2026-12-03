-- Two-hour game reminders; existing academy reminders remain unchanged.
CREATE OR REPLACE FUNCTION public.send_upcoming_reminders()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count INTEGER := 0;
  v_kickoff TIMESTAMPTZ;
  v_session_start TIMESTAMPTZ;
  v_game RECORD;
  v_session RECORD;
BEGIN
  -- Serialize scheduled/manual runs so a participant cannot be reminded twice.
  IF NOT pg_try_advisory_xact_lock(hashtextextended('playza-upcoming-reminders', 0)) THEN
    RETURN 0;
  END IF;
  -- 1) Community games: remind opted-in account holders two hours ahead.
  FOR v_game IN
    SELECT g.id AS game_id,
           g.game_date,
           g.start_time,
           g.sport,
           g.title,
           g.location,
           p.member_id,
           p.id AS participant_id
    FROM public.friendly_games g
    JOIN public.friendly_game_participants p ON p.game_id = g.id
    WHERE g.status IN ('open', 'full')
      AND p.member_id IS NOT NULL
      AND p.is_waitlisted = FALSE
      AND p.kickoff_remind_opt_in = TRUE
      AND p.kickoff_reminded_at IS NULL
      AND g.game_date >= (NOW() AT TIME ZONE 'Africa/Cairo')::date
  LOOP
    -- The stored date+time are Cairo wall-clock values; interpret them as
    -- Africa/Cairo so comparisons are correct regardless of the DB timezone.
    v_kickoff := (v_game.game_date || ' ' || v_game.start_time)::timestamp
                 AT TIME ZONE 'Africa/Cairo';

    -- Check every minute: normally send 119-120 minutes before kickoff.
    -- Allow a 15-minute catch-up window after scheduler downtime.
    IF v_kickoff > NOW() + interval '2 hours' THEN
      CONTINUE;
    END IF;
    IF v_kickoff <= NOW() + interval '105 minutes' THEN
      CONTINUE;
    END IF;

    INSERT INTO public.notifications (recipient_id, type, title, body, link)
    VALUES (
      v_game.member_id,
      'game_alert',
      'Game starts in 2 hours · الماتش بعد ساعتين',
      concat_ws(' ', 'Your game', '“' || v_game.title || '”', 'starts in about 2 hours' || coalesce(' at ' || v_game.location, ''))
    , '/games/' || v_game.game_id::text)
    ON CONFLICT DO NOTHING;

    UPDATE public.friendly_game_participants
       SET kickoff_reminded_at = NOW()
     WHERE id = v_game.participant_id;

    v_count := v_count + 1;
  END LOOP;

  -- 2) Academy sessions: remind members 3 hours before their booking.
  FOR v_session IN
    SELECT s.id     AS session_id,
           s.academy_id,
           s.date,
           s."time",
           s.location,
           b.member_id,
           b.id     AS booking_id
    FROM public.training_sessions s
    JOIN public.session_bookings b ON b.session_id = s.id
    WHERE s.status <> 'canceled'
      AND b.status IN ('pending', 'confirmed')
      AND b.session_reminded_at IS NULL
      AND s.date >= (NOW() AT TIME ZONE 'Africa/Cairo')::date
  LOOP
    v_session_start := (v_session.date || ' ' || v_session."time")::timestamp
                       AT TIME ZONE 'Africa/Cairo';

    IF v_session_start > NOW() + interval '6 hours' THEN
      CONTINUE;
    END IF;
    IF v_session_start <= NOW() + interval '1 hour' THEN
      CONTINUE;
    END IF;

    INSERT INTO public.notifications (recipient_id, type, title, body, link)
    VALUES (
      v_session.member_id,
      'game_alert',
      'Training session reminder',
      concat_ws(' ',
        'Your training session starts soon'
        , coalesce('at ' || v_session.location, '')
      ),
      '/schedule'
    )
    ON CONFLICT DO NOTHING;

    UPDATE public.session_bookings
       SET session_reminded_at = NOW()
     WHERE id = v_session.booking_id;

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

GRANT EXECUTE ON FUNCTION public.send_upcoming_reminders() TO service_role;

REVOKE ALL ON FUNCTION public.send_upcoming_reminders() FROM PUBLIC, anon, authenticated;

-- Keep the existing new-game enrichment, but preserve kickoff reminder wording.
CREATE OR REPLACE FUNCTION public.enrich_game_alert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE g public.friendly_games%ROWTYPE; v_place text;
BEGIN
  IF NEW.title = 'Game starts in 2 hours · الماتش بعد ساعتين' THEN RETURN NEW; END IF;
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

-- Reuse the existing job name: cron.schedule updates it rather than duplicating it.
SELECT cron.schedule('playza-upcoming-reminders', '* * * * *',
  'SELECT public.send_upcoming_reminders()');
NOTIFY pgrst, 'reload schema';

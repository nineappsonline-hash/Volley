-- Staging only. Preserve original snapshots for comparison and rollback.
-- Run once after public snapshot import; never import snapshots into live views.
ALTER TABLE "blocked_members" RENAME TO "_playza_snapshot_blocked_members";
CREATE VIEW "blocked_members" AS SELECT b.id,
    b.blocker_id,
    p.id AS blocked_id,
    p.name AS blocked_name,
    b.created_at
   FROM (blocks b
     LEFT JOIN profiles p ON ((p.id = b.blocked_id)));

ALTER TABLE "community_leaderboard" RENAME TO "_playza_snapshot_community_leaderboard";
CREATE VIEW "community_leaderboard" AS WITH played AS (
         SELECT p.member_id,
            (count(*)) AS games_played
           FROM (friendly_game_participants p
             JOIN friendly_games g ON ((g.id = p.game_id)))
          WHERE (g.status = 'completed')
          GROUP BY p.member_id
        ), attend AS (
         SELECT a.member_id,
            (count(*)) AS sessions_attended
           FROM (attendance a
             JOIN training_sessions s ON ((s.id = a.session_id)))
          WHERE (s.status = 'completed')
          GROUP BY a.member_id
        )
 SELECT pr.id AS member_id,
    pr.name,
    pr.username,
    pr.avatar_id,
    COALESCE(played.games_played, 0) AS games_played,
    COALESCE(attend.sessions_attended, 0) AS sessions_attended,
    ((COALESCE(played.games_played, 0) * 2) + COALESCE(attend.sessions_attended, 0)) AS points
   FROM ((profiles pr
     LEFT JOIN played ON ((played.member_id = pr.id)))
     LEFT JOIN attend ON ((attend.member_id = pr.id)))
  WHERE ((pr.name IS NOT NULL) AND (pr.community_visible = true))
  ORDER BY ((COALESCE(played.games_played, 0) * 2) + COALESCE(attend.sessions_attended, 0)) DESC;

ALTER TABLE "game_account_participants" RENAME TO "_playza_snapshot_game_account_participants";
CREATE VIEW "game_account_participants" AS SELECT id,
    game_id,
    member_id,
    role,
    joined_at,
    is_waitlisted,
    share_amount,
    pay_method,
    pay_receipt_url,
    pay_status,
    kickoff_reminded_at,
    player_name,
    kickoff_remind_opt_in,
    sponsor_participant_id
   FROM friendly_game_participants
  WHERE (member_id IS NOT NULL);

ALTER TABLE "community_members" RENAME TO "_playza_snapshot_community_members";
CREATE VIEW "community_members" AS SELECT p.id,
    p.name,
    p.username,
    COALESCE(NULLIF(trim(COALESCE(p.nickname, '')), ''), NULLIF(trim(COALESCE(p.name, '')), ''), 'Member') AS display_name,
    p.avatar_url,
    p.avatar_id,
    p.bio,
    p.academy_id,
    a.name AS academy_name,
    COALESCE(a.area, a.governorate) AS area,
    p.skill_level,
    p."position",
    p.availability_days,
    p.interested_sports,
    p.lat,
    p.lng
   FROM (profiles p
     LEFT JOIN academies a ON ((a.id = p.academy_id)))
  WHERE ((p.community_visible = true) AND (p.name IS NOT NULL));

-- Ranking must be calculated using en-US collation in Workers, not SQLite BINARY.
CREATE VIEW sport_leaderboard_scores AS SELECT pr.id AS member_id,
    pr.name,
    pr.username,
    pr.avatar_id,
    played.sport,
    played.games_played,
    (played.games_played * 2) AS points
   FROM (( SELECT p.member_id,
            g.sport,
            (count(*)) AS games_played
           FROM (friendly_game_participants p
             JOIN friendly_games g ON ((g.id = p.game_id)))
          WHERE ((g.status = 'completed') AND (g.sport IS NOT NULL) AND (trim(g.sport) <> ''))
          GROUP BY p.member_id, g.sport) played
     JOIN profiles pr ON ((pr.id = played.member_id)))
  WHERE ((pr.name IS NOT NULL) AND (pr.community_visible = true))
  ORDER BY played.sport, played.games_played DESC;

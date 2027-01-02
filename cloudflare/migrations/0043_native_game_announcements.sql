-- Prospective, transaction-scoped announcements only; no backfill or sends.
CREATE TABLE IF NOT EXISTS playza_native_announcement_occurrences(kind TEXT NOT NULL,subject_id TEXT NOT NULL,game_id TEXT,created_at TEXT NOT NULL,PRIMARY KEY(kind,subject_id));
CREATE TABLE IF NOT EXISTS playza_native_announcement_notices(notification_id TEXT PRIMARY KEY,kind TEXT NOT NULL,subject_id TEXT NOT NULL,recipient_id TEXT NOT NULL,UNIQUE(kind,subject_id,recipient_id));
CREATE TRIGGER IF NOT EXISTS native_announce_game_published_insert
AFTER INSERT ON friendly_games
WHEN (NEW.is_public=1 AND NEW.creation_payment_approved=1 AND NEW.status IN ('open','full') AND lower(NEW.sport) IN ('volleyball','beach volleyball','basketball','tennis','padel') AND NEW.game_date>=date('now','+2 hours'))  AND NOT EXISTS(SELECT 1 FROM playza_native_announcement_occurrences x WHERE x.kind='game_published' AND x.subject_id=NEW.id)
BEGIN
 INSERT INTO playza_native_announcement_occurrences(kind,subject_id,game_id,created_at) VALUES('game_published',NEW.id,NEW.id,strftime('%Y-%m-%dT%H:%M:%fZ','now'));
 INSERT OR IGNORE INTO playza_native_announcement_notices(notification_id,kind,subject_id,recipient_id)
 SELECT lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-a'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6))),'game_published',NEW.id,p.id FROM profiles p JOIN _playza_auth_users u ON u.id=p.id WHERE p.is_active=1 AND json_extract(u.record_json,'$.deleted_at') IS NULL AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0 AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now')) AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=p.id AND b.blocked_id=NEW.creator_id) OR (b.blocked_id=p.id AND b.blocker_id=NEW.creator_id));
 INSERT INTO notifications(id,recipient_id,type,title,body,link,is_read,created_at)
 SELECT n.notification_id,n.recipient_id,'game_published','ماتش جديد / New game',substr(coalesce(NEW.title,'Playza')||' · '||coalesce(NEW.sport,'')||' · '||coalesce(NEW.game_date,''),1,400),'/games/'||NEW.id,0,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM playza_native_announcement_notices n WHERE n.kind='game_published' AND n.subject_id=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS native_announce_game_published_update
AFTER UPDATE ON friendly_games
WHEN (NEW.is_public=1 AND NEW.creation_payment_approved=1 AND NEW.status IN ('open','full') AND lower(NEW.sport) IN ('volleyball','beach volleyball','basketball','tennis','padel') AND NEW.game_date>=date('now','+2 hours')) AND NOT coalesce((OLD.is_public=1 AND OLD.creation_payment_approved=1 AND OLD.status IN ('open','full') AND lower(OLD.sport) IN ('volleyball','beach volleyball','basketball','tennis','padel') AND OLD.game_date>=date('now','+2 hours')),0) AND NOT EXISTS(SELECT 1 FROM playza_native_announcement_occurrences x WHERE x.kind='game_published' AND x.subject_id=NEW.id)
BEGIN
 INSERT INTO playza_native_announcement_occurrences(kind,subject_id,game_id,created_at) VALUES('game_published',NEW.id,NEW.id,strftime('%Y-%m-%dT%H:%M:%fZ','now'));
 INSERT OR IGNORE INTO playza_native_announcement_notices(notification_id,kind,subject_id,recipient_id)
 SELECT lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-a'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6))),'game_published',NEW.id,p.id FROM profiles p JOIN _playza_auth_users u ON u.id=p.id WHERE p.is_active=1 AND json_extract(u.record_json,'$.deleted_at') IS NULL AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0 AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now')) AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=p.id AND b.blocked_id=NEW.creator_id) OR (b.blocked_id=p.id AND b.blocker_id=NEW.creator_id));
 INSERT INTO notifications(id,recipient_id,type,title,body,link,is_read,created_at)
 SELECT n.notification_id,n.recipient_id,'game_published','ماتش جديد / New game',substr(coalesce(NEW.title,'Playza')||' · '||coalesce(NEW.sport,'')||' · '||coalesce(NEW.game_date,''),1,400),'/games/'||NEW.id,0,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM playza_native_announcement_notices n WHERE n.kind='game_published' AND n.subject_id=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS native_announce_game_player_joined_insert
AFTER INSERT ON friendly_game_participants
WHEN (NEW.is_waitlisted=0 AND NEW.pay_status='approved' AND NEW.role='player' AND NEW.member_id IS NOT NULL AND NEW.sponsor_participant_id IS NULL AND EXISTS(SELECT 1 FROM friendly_games g WHERE g.id=NEW.game_id AND g.creation_payment_approved=1 AND g.status IN ('open','full') AND g.game_date>=date('now','+2 hours')))  AND NOT EXISTS(SELECT 1 FROM playza_native_announcement_occurrences x WHERE x.kind='game_player_joined' AND x.subject_id=NEW.id)
BEGIN
 INSERT INTO playza_native_announcement_occurrences(kind,subject_id,game_id,created_at) VALUES('game_player_joined',NEW.id,NEW.game_id,strftime('%Y-%m-%dT%H:%M:%fZ','now'));
 INSERT OR IGNORE INTO playza_native_announcement_notices(notification_id,kind,subject_id,recipient_id)
 SELECT lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-a'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6))),'game_player_joined',NEW.id,p.id FROM profiles p JOIN _playza_auth_users u ON u.id=p.id WHERE p.is_active=1 AND json_extract(u.record_json,'$.deleted_at') IS NULL AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0 AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now')) AND p.id<>NEW.member_id AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=p.id AND b.blocked_id=NEW.member_id) OR (b.blocked_id=p.id AND b.blocker_id=NEW.member_id)) AND EXISTS(SELECT 1 FROM friendly_game_participants m WHERE m.game_id=NEW.game_id AND m.member_id=p.id AND m.is_waitlisted=0 AND (m.pay_status='approved' OR (m.role='organizer' AND m.member_id='0f83e860-d46d-459b-ae66-5801c38fbc96' AND m.sponsor_participant_id IS NULL AND m.is_waitlisted=0 AND m.pay_status IN ('unpaid','pending') AND EXISTS(
 SELECT 1 FROM friendly_games tg JOIN _playza_auth_users tu ON tu.id=tg.creator_id
 WHERE tg.id=m.game_id AND tg.creator_id=m.member_id AND tg.creation_payment_approved=1 AND tg.status<>'cancelled'
 AND lower(json_extract(tu.record_json,'$.email'))='zaitandfilter@gmail.com' AND json_extract(tu.record_json,'$.email_confirmed_at') IS NOT NULL
 AND json_extract(tu.record_json,'$.deleted_at') IS NULL AND coalesce(json_extract(tu.record_json,'$.is_anonymous'),0)=0
 AND (json_extract(tu.record_json,'$.banned_until') IS NULL OR julianday(json_extract(tu.record_json,'$.banned_until'))<=julianday('now'))))));
 INSERT INTO notifications(id,recipient_id,type,title,body,link,is_read,created_at)
 SELECT n.notification_id,n.recipient_id,'game_player_joined','لاعب جديد انضم / New player joined',substr(coalesce((SELECT title FROM friendly_games WHERE id=NEW.game_id),'Playza'),1,400),'/games/'||NEW.game_id,0,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM playza_native_announcement_notices n WHERE n.kind='game_player_joined' AND n.subject_id=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS native_announce_game_player_joined_update
AFTER UPDATE ON friendly_game_participants
WHEN (NEW.is_waitlisted=0 AND NEW.pay_status='approved' AND NEW.role='player' AND NEW.member_id IS NOT NULL AND NEW.sponsor_participant_id IS NULL AND EXISTS(SELECT 1 FROM friendly_games g WHERE g.id=NEW.game_id AND g.creation_payment_approved=1 AND g.status IN ('open','full') AND g.game_date>=date('now','+2 hours'))) AND NOT coalesce((OLD.is_waitlisted=0 AND OLD.pay_status='approved' AND OLD.role='player' AND OLD.member_id IS NOT NULL AND OLD.sponsor_participant_id IS NULL),0) AND NOT EXISTS(SELECT 1 FROM playza_native_announcement_occurrences x WHERE x.kind='game_player_joined' AND x.subject_id=NEW.id)
BEGIN
 INSERT INTO playza_native_announcement_occurrences(kind,subject_id,game_id,created_at) VALUES('game_player_joined',NEW.id,NEW.game_id,strftime('%Y-%m-%dT%H:%M:%fZ','now'));
 INSERT OR IGNORE INTO playza_native_announcement_notices(notification_id,kind,subject_id,recipient_id)
 SELECT lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-a'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6))),'game_player_joined',NEW.id,p.id FROM profiles p JOIN _playza_auth_users u ON u.id=p.id WHERE p.is_active=1 AND json_extract(u.record_json,'$.deleted_at') IS NULL AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0 AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now')) AND p.id<>NEW.member_id AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=p.id AND b.blocked_id=NEW.member_id) OR (b.blocked_id=p.id AND b.blocker_id=NEW.member_id)) AND EXISTS(SELECT 1 FROM friendly_game_participants m WHERE m.game_id=NEW.game_id AND m.member_id=p.id AND m.is_waitlisted=0 AND (m.pay_status='approved' OR (m.role='organizer' AND m.member_id='0f83e860-d46d-459b-ae66-5801c38fbc96' AND m.sponsor_participant_id IS NULL AND m.is_waitlisted=0 AND m.pay_status IN ('unpaid','pending') AND EXISTS(
 SELECT 1 FROM friendly_games tg JOIN _playza_auth_users tu ON tu.id=tg.creator_id
 WHERE tg.id=m.game_id AND tg.creator_id=m.member_id AND tg.creation_payment_approved=1 AND tg.status<>'cancelled'
 AND lower(json_extract(tu.record_json,'$.email'))='zaitandfilter@gmail.com' AND json_extract(tu.record_json,'$.email_confirmed_at') IS NOT NULL
 AND json_extract(tu.record_json,'$.deleted_at') IS NULL AND coalesce(json_extract(tu.record_json,'$.is_anonymous'),0)=0
 AND (json_extract(tu.record_json,'$.banned_until') IS NULL OR julianday(json_extract(tu.record_json,'$.banned_until'))<=julianday('now'))))));
 INSERT INTO notifications(id,recipient_id,type,title,body,link,is_read,created_at)
 SELECT n.notification_id,n.recipient_id,'game_player_joined','لاعب جديد انضم / New player joined',substr(coalesce((SELECT title FROM friendly_games WHERE id=NEW.game_id),'Playza'),1,400),'/games/'||NEW.game_id,0,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM playza_native_announcement_notices n WHERE n.kind='game_player_joined' AND n.subject_id=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS native_announce_tournament_published_insert
AFTER INSERT ON tournaments
WHEN (NEW.status IN ('upcoming','in_progress') AND (NEW.academy_id IS NULL OR EXISTS(SELECT 1 FROM academies a WHERE a.id=NEW.academy_id AND a.is_public=1)) AND EXISTS(SELECT 1 FROM sports s WHERE s.id=NEW.sport_id AND lower(s.name) IN ('volleyball','beach volleyball','basketball','tennis','padel')) AND (NEW.status='in_progress' OR NEW.start_date>=date('now','+2 hours')))  AND NOT EXISTS(SELECT 1 FROM playza_native_announcement_occurrences x WHERE x.kind='tournament_published' AND x.subject_id=NEW.id)
BEGIN
 INSERT INTO playza_native_announcement_occurrences(kind,subject_id,game_id,created_at) VALUES('tournament_published',NEW.id,NULL,strftime('%Y-%m-%dT%H:%M:%fZ','now'));
 INSERT OR IGNORE INTO playza_native_announcement_notices(notification_id,kind,subject_id,recipient_id)
 SELECT lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-a'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6))),'tournament_published',NEW.id,p.id FROM profiles p JOIN _playza_auth_users u ON u.id=p.id WHERE p.is_active=1 AND json_extract(u.record_json,'$.deleted_at') IS NULL AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0 AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now'));
 INSERT INTO notifications(id,recipient_id,type,title,body,link,is_read,created_at)
 SELECT n.notification_id,n.recipient_id,'tournament_published','بطولة جديدة / New tournament',substr(coalesce(NEW.name,'Playza'),1,400),'/tournaments',0,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM playza_native_announcement_notices n WHERE n.kind='tournament_published' AND n.subject_id=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS native_announce_tournament_published_update
AFTER UPDATE ON tournaments
WHEN (NEW.status IN ('upcoming','in_progress') AND (NEW.academy_id IS NULL OR EXISTS(SELECT 1 FROM academies a WHERE a.id=NEW.academy_id AND a.is_public=1)) AND EXISTS(SELECT 1 FROM sports s WHERE s.id=NEW.sport_id AND lower(s.name) IN ('volleyball','beach volleyball','basketball','tennis','padel')) AND (NEW.status='in_progress' OR NEW.start_date>=date('now','+2 hours'))) AND NOT coalesce((OLD.status IN ('upcoming','in_progress') AND (OLD.academy_id IS NULL OR EXISTS(SELECT 1 FROM academies a WHERE a.id=OLD.academy_id AND a.is_public=1)) AND EXISTS(SELECT 1 FROM sports s WHERE s.id=OLD.sport_id AND lower(s.name) IN ('volleyball','beach volleyball','basketball','tennis','padel')) AND (OLD.status='in_progress' OR OLD.start_date>=date('now','+2 hours'))),0) AND NOT EXISTS(SELECT 1 FROM playza_native_announcement_occurrences x WHERE x.kind='tournament_published' AND x.subject_id=NEW.id)
BEGIN
 INSERT INTO playza_native_announcement_occurrences(kind,subject_id,game_id,created_at) VALUES('tournament_published',NEW.id,NULL,strftime('%Y-%m-%dT%H:%M:%fZ','now'));
 INSERT OR IGNORE INTO playza_native_announcement_notices(notification_id,kind,subject_id,recipient_id)
 SELECT lower(hex(randomblob(4))||'-'||hex(randomblob(2))||'-4'||substr(hex(randomblob(2)),2)||'-a'||substr(hex(randomblob(2)),2)||'-'||hex(randomblob(6))),'tournament_published',NEW.id,p.id FROM profiles p JOIN _playza_auth_users u ON u.id=p.id WHERE p.is_active=1 AND json_extract(u.record_json,'$.deleted_at') IS NULL AND coalesce(json_extract(u.record_json,'$.is_anonymous'),0)=0 AND (json_extract(u.record_json,'$.banned_until') IS NULL OR julianday(json_extract(u.record_json,'$.banned_until'))<=julianday('now'));
 INSERT INTO notifications(id,recipient_id,type,title,body,link,is_read,created_at)
 SELECT n.notification_id,n.recipient_id,'tournament_published','بطولة جديدة / New tournament',substr(coalesce(NEW.name,'Playza'),1,400),'/tournaments',0,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM playza_native_announcement_notices n WHERE n.kind='tournament_published' AND n.subject_id=NEW.id;
END;

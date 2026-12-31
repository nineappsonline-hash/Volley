-- Preview-only; deploy only after verified Playza D1 cutover and reconciliation.
CREATE TABLE IF NOT EXISTS playza_wallet_entries (
  event_key TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES _playza_auth_users(id),
  participant_id TEXT NOT NULL,
  game_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('booking_debit','refund_credit')),
  delta_piastres INTEGER NOT NULL CHECK(typeof(delta_piastres)='integer' AND delta_piastres<>0 AND abs(delta_piastres)<=1000000000),
  created_at TEXT NOT NULL,
  CHECK((kind='booking_debit' AND delta_piastres<0) OR (kind='refund_credit' AND delta_piastres>0)),
  UNIQUE(participant_id,kind)
);
CREATE INDEX IF NOT EXISTS wallet_entry_user ON playza_wallet_entries(user_id,created_at);
CREATE TRIGGER IF NOT EXISTS wallet_nonnegative BEFORE INSERT ON playza_wallet_entries
BEGIN
  SELECT RAISE(ABORT,'INSUFFICIENT_WALLET') WHERE
    COALESCE((SELECT SUM(delta_piastres) FROM playza_wallet_entries WHERE user_id=NEW.user_id),0)+NEW.delta_piastres<0;
END;
CREATE TRIGGER IF NOT EXISTS wallet_entry_no_update BEFORE UPDATE ON playza_wallet_entries
BEGIN SELECT RAISE(ABORT,'WALLET_LEDGER_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS wallet_entry_no_delete BEFORE DELETE ON playza_wallet_entries
BEGIN SELECT RAISE(ABORT,'WALLET_LEDGER_IMMUTABLE'); END;
CREATE TABLE IF NOT EXISTS playza_wallet_refunds (
  participant_id TEXT PRIMARY KEY NOT NULL,
  game_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES _playza_auth_users(id),
  admin_id TEXT NOT NULL REFERENCES _playza_auth_users(id),
  total_piastres INTEGER NOT NULL CHECK(typeof(total_piastres)='integer' AND total_piastres>0 AND total_piastres<=1000000000),
  wallet_piastres INTEGER NOT NULL CHECK(typeof(wallet_piastres)='integer' AND wallet_piastres>=0),
  external_piastres INTEGER NOT NULL CHECK(typeof(external_piastres)='integer' AND external_piastres>=0),
  original_method TEXT NOT NULL CHECK(original_method IN ('instapay','e_wallet','wallet')),
  original_payment_reference TEXT,
  source_receipt_reference TEXT,
  participant_snapshot TEXT NOT NULL CHECK(json_valid(participant_snapshot)),
  transfer_reference TEXT,
  resolution TEXT NOT NULL CHECK(resolution IN ('wallet','external')),
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL,
  CHECK(total_piastres=wallet_piastres+external_piastres),
  CHECK((resolution='wallet' AND wallet_piastres=total_piastres AND external_piastres=0 AND transfer_reference IS NULL) OR
    (resolution='external' AND wallet_piastres=0 AND external_piastres=total_piastres AND transfer_reference IS NOT NULL AND length(trim(transfer_reference))>0 AND original_method<>'wallet')),
  CHECK((original_method='wallet' AND original_payment_reference IS NULL AND source_receipt_reference IS NULL) OR
    (original_method<>'wallet' AND original_payment_reference IS NOT NULL AND length(trim(original_payment_reference))>0 AND source_receipt_reference IS NOT NULL AND length(trim(source_receipt_reference))>0))
);
CREATE UNIQUE INDEX IF NOT EXISTS wallet_refund_original_payment ON playza_wallet_refunds(lower(original_payment_reference)) WHERE original_payment_reference IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS wallet_refund_transfer ON playza_wallet_refunds(lower(transfer_reference)) WHERE transfer_reference IS NOT NULL;
CREATE INDEX IF NOT EXISTS wallet_refunds_user ON playza_wallet_refunds(user_id,created_at);
CREATE TRIGGER IF NOT EXISTS wallet_refund_no_update BEFORE UPDATE ON playza_wallet_refunds
BEGIN SELECT RAISE(ABORT,'WALLET_REFUND_IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS wallet_refund_no_delete BEFORE DELETE ON playza_wallet_refunds
BEGIN SELECT RAISE(ABORT,'WALLET_REFUND_IMMUTABLE'); END;
CREATE TABLE IF NOT EXISTS playza_wallet_cancellation_requests (
  participant_id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES _playza_auth_users(id),
  game_id TEXT NOT NULL,
  requested_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS playza_wallet_refund_promotions (
  refund_participant_id TEXT NOT NULL REFERENCES playza_wallet_refunds(participant_id),
  promoted_participant_id TEXT NOT NULL,
  PRIMARY KEY(refund_participant_id,promoted_participant_id)
);

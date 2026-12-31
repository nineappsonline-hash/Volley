-- The current structural snapshot already has a primary key. Ensure preview
-- snapshots also enforce the same idempotency key and efficient scoped reads.
CREATE UNIQUE INDEX IF NOT EXISTS playza_native_chat_message_id ON friendly_game_messages(id);
CREATE INDEX IF NOT EXISTS playza_native_chat_game_history ON friendly_game_messages(game_id,created_at DESC,id DESC);

-- Structural snapshot schema; business constraints/defaults/RLS are tracked separately.
-- Includes snapshot tables for seven Postgres views. 0002 replaces four with live views and adds a live score view.
CREATE TABLE "academies" (
  "id" TEXT,
  "name" TEXT,
  "invite_code" TEXT,
  "slug" TEXT,
  "description" TEXT,
  "is_public" INTEGER,
  "calendar_token" TEXT,
  "is_trial" INTEGER,
  "trial_ends_at" TEXT,
  "trial_extended_at" TEXT,
  "created_at" TEXT,
  "address" TEXT,
  "governorate" TEXT,
  "area" TEXT,
  "cover_url" TEXT,
  "country" TEXT,
  "session_booking_enabled" INTEGER,
  "platform_fee_percent" REAL,
  "lat" REAL,
  "lng" REAL,
  "plan" TEXT,
  "logo_url" TEXT,
  "monthly_sessions" INTEGER,
  "monthly_price" REAL,
  "tryout_price" REAL
);
CREATE TABLE "academy_audit_log" (
  "id" INTEGER,
  "academy_id" TEXT,
  "actor_id" TEXT,
  "action" TEXT,
  "entity_id" TEXT,
  "details" TEXT,
  "created_at" TEXT
);
CREATE TABLE "academy_booking_checkins" (
  "booking_id" TEXT,
  "session_date" TEXT,
  "starts_at" TEXT,
  "is_present" INTEGER,
  "marked_by" TEXT,
  "marked_at" TEXT
);
CREATE TABLE "academy_branches" (
  "id" TEXT,
  "academy_id" TEXT,
  "name" TEXT,
  "address" TEXT,
  "country" TEXT,
  "governorate" TEXT,
  "area" TEXT,
  "phone" TEXT,
  "is_main" INTEGER,
  "created_at" TEXT
);
CREATE TABLE "academy_follows" (
  "id" TEXT,
  "member_id" TEXT,
  "academy_id" TEXT,
  "created_at" TEXT
);
CREATE TABLE "academy_import_batches" (
  "id" TEXT,
  "academy_id" TEXT,
  "actor_id" TEXT,
  "result" TEXT,
  "created_at" TEXT
);
CREATE TABLE "academy_leads" (
  "id" TEXT,
  "academy_id" TEXT,
  "trial_request_id" TEXT,
  "name" TEXT,
  "email" TEXT,
  "phone" TEXT,
  "stage" TEXT,
  "member_id" TEXT,
  "branch_id" TEXT,
  "trial_date" TEXT,
  "followup_date" TEXT,
  "notes" TEXT,
  "updated_at" TEXT,
  "created_at" TEXT
);
CREATE TABLE "academy_member_details" (
  "member_id" TEXT,
  "academy_id" TEXT,
  "contact_email" TEXT,
  "emergency_name" TEXT,
  "emergency_phone" TEXT,
  "consent_status" TEXT,
  "consent_note" TEXT,
  "consent_recorded_at" TEXT,
  "updated_by" TEXT,
  "updated_at" TEXT
);
CREATE TABLE "academy_member_ledger" (
  "id" TEXT,
  "academy_id" TEXT,
  "member_id" TEXT,
  "booking_id" TEXT,
  "payment_id" TEXT,
  "branch_id" TEXT,
  "kind" TEXT,
  "amount" REAL,
  "sessions" INTEGER,
  "reason" TEXT,
  "actor_id" TEXT,
  "request_id" TEXT,
  "created_at" TEXT
);
CREATE TABLE "academy_outreach" (
  "id" TEXT,
  "academy_id" TEXT,
  "member_id" TEXT,
  "actor_id" TEXT,
  "request_id" TEXT,
  "notification_id" TEXT,
  "channel" TEXT,
  "status" TEXT,
  "created_at" TEXT
);
CREATE TABLE "academy_photos" (
  "id" TEXT,
  "academy_id" TEXT,
  "photo_url" TEXT,
  "caption" TEXT,
  "uploaded_by" TEXT,
  "created_at" TEXT
);
CREATE TABLE "academy_ratings" (
  "id" TEXT,
  "academy_id" TEXT,
  "member_id" TEXT,
  "rating" INTEGER,
  "comment" TEXT,
  "created_at" TEXT,
  "updated_at" TEXT
);
CREATE TABLE "academy_staff" (
  "academy_id" TEXT,
  "profile_id" TEXT,
  "role" TEXT,
  "active" INTEGER,
  "created_at" TEXT
);
CREATE TABLE "academy_training_booking_sessions" (
  "booking_id" TEXT,
  "program_id" TEXT,
  "session_date" TEXT,
  "starts_at" TEXT,
  "ends_at" TEXT,
  "court_number" INTEGER
);
CREATE TABLE "academy_training_bookings" (
  "id" TEXT,
  "program_id" TEXT,
  "member_id" TEXT,
  "kind" TEXT,
  "registered_on" TEXT,
  "expires_on" TEXT,
  "amount" REAL,
  "details" TEXT,
  "status" TEXT,
  "hold_until" TEXT,
  "pay_method" TEXT,
  "receipt_path" TEXT,
  "review_note" TEXT,
  "reviewed_by" TEXT,
  "reviewed_at" TEXT,
  "created_at" TEXT
);
CREATE TABLE "academy_training_programs" (
  "id" TEXT,
  "academy_id" TEXT,
  "sport_id" TEXT,
  "venue_id" TEXT,
  "name" TEXT,
  "monthly_sessions" INTEGER,
  "monthly_price" REAL,
  "trial_price" REAL,
  "capacity" INTEGER,
  "schedule" TEXT,
  "active" INTEGER,
  "created_at" TEXT,
  "min_age" INTEGER,
  "max_age" INTEGER,
  "gender" TEXT,
  "media" TEXT,
  "branch_id" TEXT
);
CREATE TABLE "academy_venues" (
  "academy_id" TEXT,
  "venue_id" TEXT,
  "created_at" TEXT
);
CREATE TABLE "activity_feed" (
  "id" TEXT,
  "academy_id" TEXT,
  "member_id" TEXT,
  "activity_type" TEXT,
  "description" TEXT,
  "metadata" TEXT,
  "created_at" TEXT
);
CREATE TABLE "announcements" (
  "id" TEXT,
  "academy_id" TEXT,
  "title" TEXT,
  "body" TEXT,
  "created_by" TEXT,
  "created_at" TEXT
);
CREATE TABLE "app_settings" (
  "key" TEXT,
  "value" TEXT,
  "updated_at" TEXT
);
CREATE TABLE "attendance" (
  "id" TEXT,
  "session_id" TEXT,
  "member_id" TEXT,
  "is_present" INTEGER,
  "marked_at" TEXT
);
CREATE TABLE "beach_game_sessions" (
  "id" TEXT,
  "token_hash" TEXT,
  "started_at" TEXT,
  "finished_at" TEXT,
  "player_points" INTEGER,
  "cpu_points" INTEGER
);
CREATE TABLE "beach_game_totals" (
  "singleton" INTEGER,
  "total_games" INTEGER,
  "player_wins" INTEGER,
  "cpu_wins" INTEGER,
  "draws" INTEGER,
  "starting_totals_applied" INTEGER
);
CREATE TABLE "blocked_members" (
  "id" TEXT,
  "blocker_id" TEXT,
  "blocked_id" TEXT,
  "blocked_name" TEXT,
  "created_at" TEXT
);
CREATE TABLE "blocks" (
  "id" TEXT,
  "blocker_id" TEXT,
  "blocked_id" TEXT,
  "created_at" TEXT
);
CREATE TABLE "coach_availability" (
  "id" TEXT,
  "academy_id" TEXT,
  "coach_id" TEXT,
  "weekday" INTEGER,
  "start_time" TEXT,
  "end_time" TEXT,
  "created_at" TEXT
);
CREATE TABLE "coach_contracts" (
  "id" TEXT,
  "academy_id" TEXT,
  "coach_id" TEXT,
  "effective_from" TEXT,
  "effective_to" TEXT,
  "base_salary" REAL,
  "currency" TEXT,
  "auto_renew" INTEGER,
  "notes" TEXT,
  "created_by" TEXT,
  "created_at" TEXT,
  "updated_at" TEXT
);
CREATE TABLE "coaches" (
  "id" TEXT,
  "academy_id" TEXT,
  "name" TEXT,
  "phone" TEXT,
  "specialty" TEXT,
  "monthly_salary" REAL,
  "is_active" INTEGER,
  "created_at" TEXT,
  "profile_id" TEXT
);
CREATE TABLE "community_leaderboard" (
  "member_id" TEXT,
  "name" TEXT,
  "username" TEXT,
  "avatar_id" TEXT,
  "games_played" INTEGER,
  "sessions_attended" INTEGER,
  "points" INTEGER
);
CREATE TABLE "community_members" (
  "id" TEXT,
  "name" TEXT,
  "username" TEXT,
  "display_name" TEXT,
  "avatar_url" TEXT,
  "avatar_id" TEXT,
  "bio" TEXT,
  "academy_id" TEXT,
  "academy_name" TEXT,
  "area" TEXT,
  "skill_level" TEXT,
  "position" TEXT,
  "availability_days" TEXT,
  "interested_sports" TEXT,
  "lat" REAL,
  "lng" REAL
);
CREATE TABLE "compensation_rules" (
  "id" TEXT,
  "academy_id" TEXT,
  "name_en" TEXT,
  "name_ar" TEXT,
  "basis" TEXT,
  "value_type" TEXT,
  "value" REAL,
  "min_attendance_pct" REAL,
  "components" TEXT,
  "effective_from" TEXT,
  "effective_to" TEXT,
  "is_active" INTEGER,
  "notes" TEXT,
  "created_by" TEXT,
  "created_at" TEXT,
  "updated_at" TEXT
);
CREATE TABLE "confirmed_payment_emails" (
  "id" TEXT,
  "source" TEXT,
  "member_id" TEXT,
  "amount" REAL,
  "item" TEXT,
  "method" TEXT,
  "created_at" TEXT,
  "sent_at" TEXT
);
CREATE TABLE "contact_messages" (
  "id" TEXT,
  "name" TEXT,
  "phone" TEXT,
  "email" TEXT,
  "message" TEXT,
  "is_read" INTEGER,
  "created_at" TEXT
);
CREATE TABLE "court_owner_payouts" (
  "id" TEXT,
  "game_id" TEXT,
  "venue_id" TEXT,
  "owner_id" TEXT,
  "rental_amount" REAL,
  "due_date" TEXT,
  "paid_at" TEXT,
  "paid_by" TEXT,
  "payment_reference" TEXT,
  "created_at" TEXT
);
CREATE TABLE "expenses" (
  "id" TEXT,
  "academy_id" TEXT,
  "description" TEXT,
  "amount" REAL,
  "category" TEXT,
  "expense_date" TEXT,
  "created_at" TEXT
);
CREATE TABLE "friendly_game_leagues" (
  "game_id" TEXT,
  "teams" TEXT,
  "matches" TEXT,
  "revision" INTEGER,
  "updated_at" TEXT
);
CREATE TABLE "friendly_game_messages" (
  "id" TEXT,
  "game_id" TEXT,
  "sender_id" TEXT,
  "sender_name" TEXT,
  "body" TEXT,
  "created_at" TEXT,
  "sender_username" TEXT,
  "image_url" TEXT,
  "is_pinned" INTEGER
);
CREATE TABLE "friendly_game_participants" (
  "id" TEXT,
  "game_id" TEXT,
  "member_id" TEXT,
  "role" TEXT,
  "joined_at" TEXT,
  "is_waitlisted" INTEGER,
  "share_amount" REAL,
  "pay_method" TEXT,
  "pay_receipt_url" TEXT,
  "pay_status" TEXT,
  "kickoff_reminded_at" TEXT,
  "player_name" TEXT,
  "kickoff_remind_opt_in" INTEGER,
  "sponsor_participant_id" TEXT
);
CREATE TABLE "friendly_game_rent_payments" (
  "id" TEXT,
  "game_id" TEXT,
  "member_id" TEXT,
  "amount" REAL,
  "pay_method" TEXT,
  "pay_receipt_url" TEXT,
  "pay_status" TEXT,
  "created_at" TEXT
);
CREATE TABLE "friendly_games" (
  "id" TEXT,
  "creator_id" TEXT,
  "creator_name" TEXT,
  "sport" TEXT,
  "title" TEXT,
  "description" TEXT,
  "area" TEXT,
  "location" TEXT,
  "game_date" TEXT,
  "start_time" TEXT,
  "max_players" INTEGER,
  "skill_level" TEXT,
  "is_public" INTEGER,
  "status" TEXT,
  "created_at" TEXT,
  "lat" REAL,
  "lng" REAL,
  "recurrence" TEXT,
  "source_game_id" TEXT,
  "result_a" INTEGER,
  "result_b" INTEGER,
  "completed_by" TEXT,
  "completed_at" TEXT,
  "playground_id" TEXT,
  "invite_code" TEXT,
  "gender" TEXT,
  "min_age" INTEGER,
  "max_age" INTEGER,
  "min_players" INTEGER,
  "duration_hours" REAL,
  "playground_hourly_rate" REAL,
  "share_price" REAL,
  "creator_username" TEXT,
  "creator_nickname" TEXT,
  "host_pays" INTEGER,
  "host_total" REAL,
  "court_number" INTEGER,
  "booking_total" REAL,
  "owner_rental_total" REAL,
  "pricing_version" INTEGER,
  "creation_payment_approved" INTEGER
);
CREATE TABLE "game_account_participants" (
  "id" TEXT,
  "game_id" TEXT,
  "member_id" TEXT,
  "role" TEXT,
  "joined_at" TEXT,
  "is_waitlisted" INTEGER,
  "share_amount" REAL,
  "pay_method" TEXT,
  "pay_receipt_url" TEXT,
  "pay_status" TEXT,
  "kickoff_reminded_at" TEXT,
  "player_name" TEXT,
  "kickoff_remind_opt_in" INTEGER,
  "sponsor_participant_id" TEXT
);
CREATE TABLE "game_payment_email_queue" (
  "id" TEXT,
  "game_id" TEXT,
  "member_id" TEXT,
  "payment_kind" TEXT,
  "amount" REAL,
  "method" TEXT,
  "created_at" TEXT,
  "sent_at" TEXT
);
CREATE TABLE "game_recruitment_alerts" (
  "game_id" TEXT,
  "sent_at" TEXT
);
CREATE TABLE "game_waitlist_refund_records" (
  "id" TEXT,
  "participant_id" TEXT,
  "game_id" TEXT,
  "member_id" TEXT,
  "player_name" TEXT,
  "amount" REAL,
  "pay_status" TEXT,
  "pay_method" TEXT,
  "receipt_url" TEXT,
  "reason" TEXT,
  "created_at" TEXT
);
CREATE TABLE "kashier_orders" (
  "id" TEXT,
  "user_id" TEXT,
  "kind" TEXT,
  "target_id" TEXT,
  "request_key" TEXT,
  "details" TEXT,
  "amount" REAL,
  "currency" TEXT,
  "mode" TEXT,
  "status" TEXT,
  "session_id" TEXT,
  "session_url" TEXT,
  "transaction_id" TEXT,
  "expires_at" TEXT,
  "paid_at" TEXT,
  "created_at" TEXT
);
CREATE TABLE "member_badges" (
  "id" TEXT,
  "member_id" TEXT,
  "badge_type" TEXT,
  "badge_name" TEXT,
  "description" TEXT,
  "icon" TEXT,
  "earned_at" TEXT
);
CREATE TABLE "member_roster" (
  "id" TEXT,
  "name" TEXT
);
CREATE TABLE "member_session_costs" (
  "month" INTEGER,
  "year" INTEGER,
  "cost_per_session" REAL
);
CREATE TABLE "membership_plans" (
  "id" TEXT,
  "academy_id" TEXT,
  "name" TEXT,
  "sessions_count" INTEGER,
  "price" REAL,
  "is_active" INTEGER,
  "created_at" TEXT
);
CREATE TABLE "monthly_costs" (
  "id" TEXT,
  "month" INTEGER,
  "year" INTEGER,
  "court_rental" REAL,
  "sessions_per_month" INTEGER,
  "cost_per_session" REAL,
  "created_at" TEXT,
  "updated_at" TEXT,
  "coach_fee" REAL,
  "coach_fee_basis" TEXT,
  "academy_id" TEXT
);
CREATE TABLE "notification_preferences" (
  "user_id" TEXT,
  "games" INTEGER,
  "training" INTEGER,
  "payments" INTEGER,
  "push_enabled" INTEGER,
  "quiet_start" INTEGER,
  "quiet_end" INTEGER,
  "timezone" TEXT
);
CREATE TABLE "notifications" (
  "id" TEXT,
  "recipient_id" TEXT,
  "type" TEXT,
  "title" TEXT,
  "body" TEXT,
  "link" TEXT,
  "is_read" INTEGER,
  "created_at" TEXT
);
CREATE TABLE "payments" (
  "id" TEXT,
  "member_id" TEXT,
  "amount" REAL,
  "payment_date" TEXT,
  "subscription_sessions" INTEGER,
  "notes" TEXT,
  "created_at" TEXT,
  "membership_type" TEXT,
  "academy_id" TEXT,
  "plan_id" TEXT,
  "method" TEXT,
  "branch_id" TEXT
);
CREATE TABLE "payroll_disputes" (
  "id" TEXT,
  "entry_id" TEXT,
  "coach_id" TEXT,
  "reason" TEXT,
  "status" TEXT,
  "resolution" TEXT,
  "resolved_by" TEXT,
  "created_at" TEXT,
  "resolved_at" TEXT
);
CREATE TABLE "payroll_entries" (
  "id" TEXT,
  "period_id" TEXT,
  "coach_id" TEXT,
  "contract_snapshot" TEXT,
  "breakdown" TEXT,
  "gross_amount" REAL,
  "deduction_amount" REAL,
  "net_amount" REAL,
  "currency" TEXT,
  "adjustment_kind" TEXT,
  "adjustment_amount" REAL,
  "adjustment_reason" TEXT,
  "status" TEXT,
  "approver" TEXT,
  "approved_at" TEXT,
  "payment_method" TEXT,
  "payment_reference" TEXT,
  "paid_at" TEXT,
  "paid_by" TEXT,
  "correction_of" TEXT,
  "error_message" TEXT,
  "created_at" TEXT,
  "updated_at" TEXT
);
CREATE TABLE "payroll_periods" (
  "id" TEXT,
  "academy_id" TEXT,
  "name" TEXT,
  "period_type" TEXT,
  "start_date" TEXT,
  "end_date" TEXT,
  "status" TEXT,
  "created_by" TEXT,
  "finalized_at" TEXT,
  "finalized_by" TEXT,
  "locked_at" TEXT,
  "locked_by" TEXT,
  "notes" TEXT,
  "created_at" TEXT,
  "updated_at" TEXT
);
CREATE TABLE "plan_subscriptions" (
  "id" TEXT,
  "user_id" TEXT,
  "academy_id" TEXT,
  "kind" TEXT,
  "plan" TEXT,
  "billing_cycle" TEXT,
  "amount" REAL,
  "method" TEXT,
  "receipt_url" TEXT,
  "receipt_status" TEXT,
  "reviewed_by" TEXT,
  "reviewed_at" TEXT,
  "created_at" TEXT
);
CREATE TABLE "player_evaluations" (
  "id" TEXT,
  "academy_id" TEXT,
  "member_id" TEXT,
  "evaluated_by" TEXT,
  "evaluation_date" TEXT,
  "technique" INTEGER,
  "tactics" INTEGER,
  "fitness" INTEGER,
  "attitude" INTEGER,
  "notes" TEXT,
  "created_at" TEXT
);
CREATE TABLE "playground_owners" (
  "id" TEXT,
  "profile_id" TEXT,
  "status" TEXT,
  "business_name" TEXT,
  "phone" TEXT,
  "country" TEXT,
  "governorate" TEXT,
  "area" TEXT,
  "review_note" TEXT,
  "approved_by" TEXT,
  "approved_at" TEXT,
  "created_at" TEXT
);
CREATE TABLE "playground_ratings" (
  "id" TEXT,
  "venue_id" TEXT,
  "member_id" TEXT,
  "rating" INTEGER,
  "comment" TEXT,
  "created_at" TEXT,
  "updated_at" TEXT
);
CREATE TABLE "profiles" (
  "id" TEXT,
  "email" TEXT,
  "role" TEXT,
  "name" TEXT,
  "phone" TEXT,
  "join_date" TEXT,
  "subscription_sessions" INTEGER,
  "sessions_attended" INTEGER,
  "created_at" TEXT,
  "membership_type" TEXT,
  "is_active" INTEGER,
  "academy_id" TEXT,
  "last_reminded_at" TEXT,
  "checkin_code" TEXT,
  "member_plan" TEXT,
  "premium_expires_at" TEXT,
  "country" TEXT,
  "community_visible" INTEGER,
  "bio" TEXT,
  "lat" REAL,
  "lng" REAL,
  "skill_level" TEXT,
  "position" TEXT,
  "availability_days" TEXT,
  "interested_sports" TEXT,
  "notify_game_alerts" INTEGER,
  "gender" TEXT,
  "birth_date" TEXT,
  "guardian_id" TEXT,
  "avatar_url" TEXT,
  "username" TEXT,
  "nickname" TEXT,
  "avatar_id" TEXT,
  "is_parent" INTEGER,
  "branch_id" TEXT,
  "training_frozen_until" TEXT,
  "training_frozen_from" TEXT,
  "avatar_is_custom" INTEGER
);
CREATE TABLE "push_subscriptions" (
  "id" TEXT,
  "user_id" TEXT,
  "endpoint" TEXT,
  "p256dh" TEXT,
  "auth" TEXT,
  "user_agent" TEXT,
  "created_at" TEXT
);
CREATE TABLE "recurring_schedules" (
  "id" TEXT,
  "academy_id" TEXT,
  "name" TEXT,
  "weekday" INTEGER,
  "time" TEXT,
  "sport_id" TEXT,
  "venue_id" TEXT,
  "coach_id" TEXT,
  "age_group" TEXT,
  "skill_level" TEXT,
  "start_date" TEXT,
  "end_date" TEXT,
  "is_active" INTEGER,
  "created_at" TEXT,
  "duration_minutes" INTEGER
);
CREATE TABLE "renewal_requests" (
  "id" TEXT,
  "member_id" TEXT,
  "academy_id" TEXT,
  "requested_by" TEXT,
  "plan_id" TEXT,
  "plan_name" TEXT,
  "sessions" INTEGER,
  "amount" REAL,
  "status" TEXT,
  "payment_id" TEXT,
  "created_at" TEXT,
  "resolved_at" TEXT
);
CREATE TABLE "reports" (
  "id" TEXT,
  "reporter_id" TEXT,
  "target_type" TEXT,
  "target_id" TEXT,
  "reason" TEXT,
  "status" TEXT,
  "created_at" TEXT
);
CREATE TABLE "schedule_templates" (
  "id" TEXT,
  "academy_id" TEXT,
  "name" TEXT,
  "weekday" INTEGER,
  "time" TEXT,
  "sport_id" TEXT,
  "venue_id" TEXT,
  "coach_id" TEXT,
  "age_group" TEXT,
  "skill_level" TEXT,
  "created_at" TEXT
);
CREATE TABLE "scout_notes" (
  "id" TEXT,
  "scout_id" TEXT,
  "player_id" TEXT,
  "created_at" TEXT
);
CREATE TABLE "session_bookings" (
  "id" TEXT,
  "session_id" TEXT,
  "member_id" TEXT,
  "academy_id" TEXT,
  "session_price" REAL,
  "platform_fee" REAL,
  "member_payment" REAL,
  "status" TEXT,
  "booked_at" TEXT,
  "checked_in_at" TEXT,
  "notes" TEXT,
  "session_reminded_at" TEXT
);
CREATE TABLE "session_calculations" (
  "id" TEXT,
  "session_id" TEXT,
  "total_revenue" REAL,
  "cost_per_session" REAL,
  "profit_loss" REAL,
  "calculated_at" TEXT
);
CREATE TABLE "session_guests" (
  "id" TEXT,
  "session_id" TEXT,
  "name" TEXT,
  "amount_paid" REAL,
  "created_at" TEXT
);
CREATE TABLE "session_photos" (
  "id" TEXT,
  "session_id" TEXT,
  "announcement_id" TEXT,
  "photo_url" TEXT,
  "caption" TEXT,
  "uploaded_by" TEXT,
  "created_at" TEXT
);
CREATE TABLE "session_ratings" (
  "id" TEXT,
  "session_id" TEXT,
  "member_id" TEXT,
  "rating" INTEGER,
  "comment" TEXT,
  "created_at" TEXT
);
CREATE TABLE "session_waitlist" (
  "id" TEXT,
  "session_id" TEXT,
  "member_id" TEXT,
  "position" INTEGER,
  "status" TEXT,
  "created_at" TEXT
);
CREATE TABLE "shop_orders" (
  "id" TEXT,
  "member_id" TEXT,
  "variant_id" TEXT,
  "product_name" TEXT,
  "color" TEXT,
  "size" TEXT,
  "quantity" INTEGER,
  "unit_price" REAL,
  "delivery_fee" REAL,
  "total" REAL,
  "fulfillment" TEXT,
  "customer_name" TEXT,
  "phone" TEXT,
  "address" TEXT,
  "status" TEXT,
  "pay_method" TEXT,
  "receipt_url" TEXT,
  "hold_until" TEXT,
  "created_at" TEXT,
  "reviewed_at" TEXT,
  "request_id" TEXT,
  "product_image" TEXT,
  "guest_hash" TEXT,
  "guest_rate_key" TEXT
);
CREATE TABLE "shop_products" (
  "id" TEXT,
  "name" TEXT,
  "name_ar" TEXT,
  "description" TEXT,
  "description_ar" TEXT,
  "price" REAL,
  "size_chart" TEXT,
  "published" INTEGER,
  "created_at" TEXT,
  "deleted_at" TEXT,
  "gender" TEXT
);
CREATE TABLE "shop_variants" (
  "id" TEXT,
  "product_id" TEXT,
  "color" TEXT,
  "color_ar" TEXT,
  "color_hex" TEXT,
  "size" TEXT,
  "images" TEXT,
  "stock" INTEGER,
  "active" INTEGER
);
CREATE TABLE "sport_leaderboard" (
  "member_id" TEXT,
  "name" TEXT,
  "username" TEXT,
  "avatar_id" TEXT,
  "sport" TEXT,
  "games_played" INTEGER,
  "points" INTEGER,
  "rank" INTEGER
);
CREATE TABLE "sport_settings" (
  "sport" TEXT,
  "min_players" INTEGER,
  "updated_at" TEXT
);
CREATE TABLE "sports" (
  "id" TEXT,
  "academy_id" TEXT,
  "name" TEXT,
  "created_at" TEXT
);
CREATE TABLE "support_audit_log" (
  "id" TEXT,
  "ticket_id" TEXT,
  "actor_id" TEXT,
  "action" TEXT,
  "field" TEXT,
  "previous" TEXT,
  "current" TEXT,
  "created_at" TEXT
);
CREATE TABLE "support_categories" (
  "id" TEXT,
  "academy_id" TEXT,
  "name_en" TEXT,
  "name_ar" TEXT,
  "description" TEXT,
  "default_priority" TEXT,
  "sla_hours" REAL,
  "is_active" INTEGER,
  "sort_order" INTEGER,
  "created_at" TEXT,
  "updated_at" TEXT
);
CREATE TABLE "support_routing_prefs" (
  "academy_id" TEXT,
  "auto_assign" INTEGER,
  "notify_new_ticket" INTEGER,
  "notify_status_changes" INTEGER,
  "ticket_suffix" TEXT,
  "created_at" TEXT,
  "updated_at" TEXT
);
CREATE TABLE "support_surveys" (
  "id" TEXT,
  "ticket_id" TEXT,
  "submitted_by" TEXT,
  "rating" INTEGER,
  "nps" INTEGER,
  "feedback" TEXT,
  "created_at" TEXT
);
CREATE TABLE "support_ticket_counters" (
  "academy_id" TEXT,
  "year" INTEGER,
  "seq" INTEGER,
  "created_at" TEXT
);
CREATE TABLE "support_ticket_messages" (
  "id" TEXT,
  "ticket_id" TEXT,
  "author_id" TEXT,
  "body" TEXT,
  "is_internal" INTEGER,
  "is_system" INTEGER,
  "created_at" TEXT
);
CREATE TABLE "support_ticket_pauses" (
  "id" TEXT,
  "ticket_id" TEXT,
  "reason" TEXT,
  "started_at" TEXT,
  "ended_at" TEXT,
  "requested_by" TEXT
);
CREATE TABLE "support_tickets" (
  "id" TEXT,
  "academy_id" TEXT,
  "number" TEXT,
  "category_id" TEXT,
  "branch_id" TEXT,
  "team_id" TEXT,
  "subject" TEXT,
  "description" TEXT,
  "priority" TEXT,
  "status" TEXT,
  "source" TEXT,
  "submitter_id" TEXT,
  "assignee_id" TEXT,
  "sla_due_at" TEXT,
  "first_response_at" TEXT,
  "paused_at" TEXT,
  "paused_reason" TEXT,
  "escalated_at" TEXT,
  "escalated_from_id" TEXT,
  "resolved_at" TEXT,
  "resolved_by" TEXT,
  "resolution_summary" TEXT,
  "satisfaction_rating" INTEGER,
  "satisfaction_comment" TEXT,
  "created_at" TEXT,
  "updated_at" TEXT
);
CREATE TABLE "team_members" (
  "id" TEXT,
  "team_id" TEXT,
  "member_id" TEXT,
  "created_at" TEXT
);
CREATE TABLE "teams" (
  "id" TEXT,
  "academy_id" TEXT,
  "name" TEXT,
  "sport_id" TEXT,
  "coach_id" TEXT,
  "age_group" TEXT,
  "skill_level" TEXT,
  "description" TEXT,
  "created_at" TEXT,
  "gender" TEXT,
  "min_age" INTEGER,
  "max_age" INTEGER,
  "venue_id" TEXT
);
CREATE TABLE "tournament_matches" (
  "id" TEXT,
  "tournament_id" TEXT,
  "round_name" TEXT,
  "team_a_id" TEXT,
  "team_b_id" TEXT,
  "score_a" INTEGER,
  "score_b" INTEGER,
  "match_date" TEXT,
  "match_time" TEXT,
  "venue_id" TEXT,
  "status" TEXT,
  "notes" TEXT,
  "created_at" TEXT,
  "goals_a" INTEGER,
  "goals_b" INTEGER,
  "prev_match_a_id" TEXT,
  "prev_match_b_id" TEXT,
  "slot" INTEGER
);
CREATE TABLE "tournament_participants" (
  "id" TEXT,
  "tournament_id" TEXT,
  "member_id" TEXT,
  "added_at" TEXT
);
CREATE TABLE "tournament_team_members" (
  "id" TEXT,
  "team_id" TEXT,
  "participant_id" TEXT,
  "created_at" TEXT
);
CREATE TABLE "tournament_teams" (
  "id" TEXT,
  "tournament_id" TEXT,
  "name" TEXT,
  "created_at" TEXT
);
CREATE TABLE "tournaments" (
  "id" TEXT,
  "academy_id" TEXT,
  "name" TEXT,
  "description" TEXT,
  "sport_id" TEXT,
  "start_date" TEXT,
  "end_date" TEXT,
  "status" TEXT,
  "created_at" TEXT,
  "format" TEXT,
  "prize" TEXT,
  "start_time" TEXT,
  "end_time" TEXT,
  "participant_fee" REAL,
  "max_participants" INTEGER,
  "venue_id" TEXT
);
CREATE TABLE "training_goals" (
  "id" TEXT,
  "member_id" TEXT,
  "title" TEXT,
  "notes" TEXT,
  "target_date" TEXT,
  "progress" INTEGER,
  "created_by" TEXT,
  "updated_at" TEXT
);
CREATE TABLE "training_ratings" (
  "program_id" TEXT,
  "member_id" TEXT,
  "rating" INTEGER
);
CREATE TABLE "training_sessions" (
  "id" TEXT,
  "date" TEXT,
  "time" TEXT,
  "location" TEXT,
  "notes" TEXT,
  "is_completed" INTEGER,
  "created_at" TEXT,
  "status" TEXT,
  "academy_id" TEXT,
  "sport_id" TEXT,
  "venue_id" TEXT,
  "coach_id" TEXT,
  "age_group" TEXT,
  "skill_level" TEXT,
  "session_price" REAL,
  "recurring_schedule_id" TEXT,
  "recurring_occurrence_date" TEXT,
  "duration_minutes" INTEGER,
  "court_number" INTEGER,
  "branch_id" TEXT
);
CREATE TABLE "trial_requests" (
  "id" TEXT,
  "academy_id" TEXT,
  "name" TEXT,
  "email" TEXT,
  "phone" TEXT,
  "sport_id" TEXT,
  "preferred_date" TEXT,
  "status" TEXT,
  "created_at" TEXT
);
CREATE TABLE "venue_rentals" (
  "id" TEXT,
  "academy_id" TEXT,
  "venue_id" TEXT,
  "customer_name" TEXT,
  "customer_phone" TEXT,
  "customer_email" TEXT,
  "price" REAL,
  "rental_date" TEXT,
  "start_time" TEXT,
  "is_paid" INTEGER,
  "payment_method" TEXT,
  "notes" TEXT,
  "created_at" TEXT,
  "hours" REAL,
  "court_number" INTEGER
);
CREATE TABLE "venues" (
  "id" TEXT,
  "academy_id" TEXT,
  "name" TEXT,
  "address" TEXT,
  "capacity" INTEGER,
  "created_at" TEXT,
  "sport_id" TEXT,
  "school_name" TEXT,
  "rental_cost" REAL,
  "rental_hours" REAL,
  "lat" REAL,
  "lng" REAL,
  "country" TEXT,
  "governorate" TEXT,
  "area" TEXT,
  "contact_person" TEXT,
  "contact_phone" TEXT,
  "unavailable_slots" TEXT,
  "court_count" INTEGER,
  "location_link" TEXT,
  "working_hours" TEXT,
  "photos" TEXT,
  "cover_url" TEXT,
  "approval_status" TEXT,
  "owner_profile_id" TEXT,
  "blocked_dates" TEXT,
  "court_availability" TEXT,
  "review_missing_fields" TEXT,
  "review_note" TEXT
);


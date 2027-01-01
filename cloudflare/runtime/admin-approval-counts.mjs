import {ApiError,isPlatformAdmin} from './security.mjs';
import * as ownerRentals from './owner-rentals.mjs';

// Counts correspond to outstanding review rows, not history, unpaid bookings,
// guest seats, or the amount of money awaiting review. Payout SQL follows the
// same guard as ownerPayouts; the old predicate keeps an additive migration
// rollout safe while the refund-request status column is not yet installed.
const legacyPayoutSQL=`g.status<>'cancelled' AND g.booking_total>0 AND g.owner_rental_total=p.rental_amount AND p.rental_amount>0 AND g.playground_id=p.venue_id AND g.game_date=p.due_date AND EXISTS(SELECT 1 FROM playza_native_game_creation_requests req WHERE req.game_id=g.id)
 AND coalesce((SELECT sum(min(max(coalesce(x.share_amount,0),0),CASE WHEN g.host_pays=1 THEN g.host_total ELSE g.share_price END)) FROM friendly_game_participants x WHERE x.game_id=g.id AND x.pay_status='approved' AND x.is_waitlisted=0 AND (g.host_pays=0 OR x.role='organizer')),0)+coalesce((SELECT sum(r.amount) FROM friendly_game_rent_payments r WHERE r.game_id=g.id AND r.pay_status='approved'),0)>=g.booking_total
 AND NOT EXISTS(SELECT 1 FROM playza_wallet_cancellation_requests c WHERE c.game_id=g.id AND NOT EXISTS(SELECT 1 FROM playza_wallet_refunds r WHERE r.participant_id=c.participant_id))
 AND NOT EXISTS(SELECT 1 FROM playza_wallet_external_claims c WHERE c.game_id=g.id AND NOT EXISTS(SELECT 1 FROM playza_wallet_refunds r WHERE r.participant_id=c.participant_id))
 AND NOT EXISTS(SELECT 1 FROM kashier_orders c WHERE c.mode='live' AND c.status IN('pending','processing','review_required') AND (c.target_id=g.id OR json_extract(CASE WHEN json_valid(c.details) THEN c.details ELSE '{}' END,'$.game_id')=g.id))`;
const cairoToday=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const pendingRefund=(modern,alias='c')=>modern?`${alias}.status IN ('pending','approved') AND `:'';
const payoutSQL=modern=>modern
 ?(ownerRentals.ownerPayoutPayableSQL??legacyPayoutSQL.replace('c.game_id=g.id AND NOT EXISTS','c.game_id=g.id AND c.status IN (\'pending\',\'approved\') AND NOT EXISTS'))
 :legacyPayoutSQL;

export function approvalCountsSQL(modern){
 return `SELECT
  (
    (SELECT count(*) FROM friendly_game_participants p JOIN friendly_games g ON g.id=p.game_id
      WHERE p.member_id IS NOT NULL AND p.sponsor_participant_id IS NULL AND p.pay_status='pending' AND p.pay_method IN('instapay','e_wallet'))
   +(SELECT count(*) FROM friendly_game_rent_payments r JOIN friendly_games g ON g.id=r.game_id WHERE r.pay_status='pending')
  ) AS payments,
  (SELECT count(*) FROM plan_subscriptions WHERE receipt_status='pending') AS subscriptions,
  (SELECT count(*) FROM venues WHERE approval_status='pending') AS venues,
  (SELECT count(*) FROM playground_owners o JOIN profiles u ON u.id=o.profile_id WHERE o.status='pending') AS owners,
  (SELECT count(*) FROM playza_native_academy_registrations r JOIN academies a ON a.id=r.academy_id JOIN profiles u ON u.id=r.founder_id WHERE r.status='pending') AS academies,
  (SELECT count(*) FROM academy_training_bookings WHERE status='submitted') AS training,
  (SELECT count(*) FROM shop_orders WHERE status IN('pending_review','review_required')) AS shop,
  (SELECT count(*) FROM reports WHERE status='open') AS reports,
  (SELECT count(*) FROM playza_wallet_cancellation_requests c WHERE ${pendingRefund(modern)}NOT EXISTS(SELECT 1 FROM playza_wallet_refunds f WHERE f.participant_id=c.participant_id)) AS refunds,
  (SELECT count(*) FROM court_owner_payouts p JOIN venues v ON v.id=p.venue_id JOIN friendly_games g ON g.id=p.game_id JOIN profiles o ON o.id=p.owner_id
    WHERE p.paid_at IS NULL AND p.due_date<=? AND ${payoutSQL(modern)}) AS payouts`;
}

export async function adminApprovalCounts(db,s){
 if(!s||!isPlatformAdmin(s.account))throw new ApiError(403,'ADMIN_REQUIRED');
 // The schema check is only a rollout compatibility guard; both paths use
 // one aggregate D1 statement returning counts and no private records.
 const {results:columns}=await db.prepare("PRAGMA table_info(playza_wallet_cancellation_requests)").all();
 if(!columns?.length)throw new ApiError(503,'APPROVAL_COUNTS_UNAVAILABLE');
 const modern=columns.some(c=>c.name==='status');
 const counts=await db.prepare(approvalCountsSQL(modern)).bind(cairoToday()).first();
 if(!counts||Object.values(counts).some(n=>!Number.isSafeInteger(n)||n<0))throw new ApiError(503,'APPROVAL_COUNTS_UNAVAILABLE');
 return {counts:{...counts}};
}

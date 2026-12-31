/** Own-player history only. The authenticated session determines the user ID.
 * In particular, never accept a member ID from a client query parameter.
 * The route does not expose roster-wide payment records or academy finances.
 */
export async function accountHistory(db,session) {
 const userId=session.account.id;
 const today=new Date().toISOString().slice(0,10);
 const [payments,attendance,bookings,upcoming]=await db.batch([
  db.prepare('SELECT id,member_id,amount,payment_date,subscription_sessions,notes,created_at,membership_type,academy_id,plan_id,method,branch_id FROM payments WHERE member_id=? ORDER BY payment_date DESC,id DESC LIMIT 200').bind(userId),
  db.prepare('SELECT a.id,a.session_id,a.member_id,a.is_present,a.marked_at FROM attendance a WHERE a.member_id=? ORDER BY a.marked_at DESC,a.id DESC LIMIT 200').bind(userId),
  db.prepare('SELECT id,session_id,member_id,academy_id,session_price,platform_fee,member_payment,status,booked_at,checked_in_at,notes,session_reminded_at FROM session_bookings WHERE member_id=? ORDER BY booked_at DESC,id DESC LIMIT 200').bind(userId),
  db.prepare("SELECT s.id,s.date,s.time,s.location,s.notes,s.is_completed,s.created_at,s.status,s.academy_id,s.sport_id,s.venue_id,s.coach_id,s.age_group,s.skill_level,s.session_price,s.recurring_schedule_id,s.recurring_occurrence_date,s.duration_minutes,s.court_number,s.branch_id FROM training_sessions s JOIN profiles p ON p.academy_id=s.academy_id WHERE p.id=? AND p.academy_id IS NOT NULL AND s.date>=? AND COALESCE(s.status,'')<>'canceled' ORDER BY s.date,s.time,s.id LIMIT 30").bind(userId,today),
 ]);
 return {
  payments:payments.results.map(p=>({...p,amount:Number(p.amount??0),subscription_sessions:Number(p.subscription_sessions??0)})),
  attendance:attendance.results.map(a=>({...a,is_present:!!a.is_present})),
  bookings:bookings.results.map(b=>({...b,session_price:Number(b.session_price??0),platform_fee:Number(b.platform_fee??0),member_payment:Number(b.member_payment??0)})),
  upcomingSessions:upcoming.results.map(s=>({...s,is_completed:!!s.is_completed,session_price:s.session_price===null?null:Number(s.session_price)}))
 };
}

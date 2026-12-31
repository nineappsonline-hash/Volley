import { ApiError } from './security.mjs';
import {accountRole} from './account.mjs';

// Port of public.super_admin_stats(). Admin authorization comes from the
// verified archived account and cannot be supplied through a request body.
export async function adminStats(db,session){
 if(accountRole(session.account)!=='super_admin')throw new ApiError(403,'ADMIN_REQUIRED');
 const queries=[
  "SELECT (SELECT count(*) FROM profiles) total,(SELECT count(*) FROM profiles WHERE role='member') members,(SELECT count(*) FROM profiles WHERE role='admin') admins",
  "SELECT substr(created_at,1,7) month,count(*) count FROM profiles GROUP BY 1 ORDER BY 1",
  "SELECT (SELECT count(*) FROM friendly_games) total,(SELECT count(DISTINCT p.game_id) FROM friendly_game_participants p JOIN friendly_games g ON g.id=p.game_id WHERE p.pay_status='approved' AND g.status='accepted') approved",
  "SELECT substr(created_at,1,7) month,count(*) count FROM friendly_games GROUP BY 1 ORDER BY 1",
  "SELECT sport,count(*) count FROM friendly_games GROUP BY sport ORDER BY count DESC,sport",
  "SELECT status,count(*) count FROM friendly_games GROUP BY status ORDER BY status",
  "SELECT (SELECT count(*) FROM academies) total,(SELECT count(*) FROM academies WHERE is_trial=1) trials,(SELECT count(*) FROM academies WHERE is_trial=0) paid,(SELECT count(*) FROM academies WHERE plan='starter') starter,(SELECT count(*) FROM academies WHERE plan='plus') plus,(SELECT count(*) FROM academies WHERE plan='elite') elite",
  "SELECT substr(created_at,1,7) month,count(*) count FROM academies GROUP BY 1 ORDER BY 1",
  "SELECT (SELECT coalesce(sum(platform_fee),0) FROM session_bookings WHERE status<>'cancelled') session_total,(SELECT count(*) FROM session_bookings WHERE status<>'cancelled') session_count,(SELECT count(*) FROM friendly_game_participants p JOIN friendly_games g ON g.id=p.game_id WHERE p.pay_status='approved' AND g.status='accepted') game_count,(SELECT coalesce(sum(amount),0) FROM payments) payments_total,(SELECT count(*) FROM payments) payments_count",
  "SELECT substr(booked_at,1,7) month,coalesce(sum(platform_fee),0) total,count(*) count FROM session_bookings WHERE status<>'cancelled' GROUP BY 1 ORDER BY 1",
  "SELECT substr(g.created_at,1,7) month,count(*) count FROM friendly_game_participants p JOIN friendly_games g ON g.id=p.game_id WHERE p.pay_status='approved' AND g.status='accepted' GROUP BY 1 ORDER BY 1",
  "SELECT substr(payment_date,1,7) month,coalesce(sum(amount),0) total,count(*) count FROM payments GROUP BY 1 ORDER BY 1"
 ];
 const r=await db.batch(queries.map(sql=>db.prepare(sql)));
 const first=i=>r[i].results[0]??{},all=i=>r[i].results;
 const m=first(0),g=first(2),ac=first(6),fees=first(8);
 return {stats:{
  members:{total:m.total,members:m.members,admins:m.admins,by_month:all(1)},
  games:{total:g.total,approved:g.approved,by_month:all(3),by_sport:all(4),by_status:all(5)},
  academies:{total:ac.total,trials:ac.trials,paid:ac.paid,by_plan:{starter:ac.starter,plus:ac.plus,elite:ac.elite},by_month:all(7)},
  fees:{session_total:Number(fees.session_total),session_count:fees.session_count,session_by_month:all(9),
    game_count:fees.game_count,game_by_month:all(10),payments_total:Number(fees.payments_total),
    payments_count:fees.payments_count,payments_by_month:all(11)}
 }};
}

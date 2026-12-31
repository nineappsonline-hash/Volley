// Authenticated tournament discovery and own participation history.
// The actor comes exclusively from the verified runtime session. Discovery
// only needs schedule/card data; roster and match data are own-history scoped.
export async function accountMyTournaments(db,session){
 const uid=session.account.id;
 const rows=await db.prepare(`SELECT p.id participant_id,t.*,
   CASE WHEN s.id IS NULL THEN NULL ELSE json_object('id',s.id,'name',s.name) END sport_json,
   (SELECT count(*) FROM tournament_participants x WHERE x.tournament_id=t.id) participant_count,
   (SELECT json_group_array(json_object('id',m.id,'tournament_id',m.tournament_id,'round_name',m.round_name,'team_a_id',m.team_a_id,'team_b_id',m.team_b_id,
    'score_a',m.score_a,'score_b',m.score_b,'goals_a',m.goals_a,'goals_b',m.goals_b,'prev_match_a_id',m.prev_match_a_id,'prev_match_b_id',m.prev_match_b_id,'slot',m.slot,
    'match_date',m.match_date,'match_time',m.match_time,'venue_id',m.venue_id,'status',m.status,'notes',m.notes,'created_at',m.created_at))
    FROM tournament_matches m WHERE m.tournament_id=t.id) matches_json,
   (SELECT json_group_array(json_object('id',tt.id,'name',tt.name,'created_at',tt.created_at,
    'members',json((SELECT json_group_array(json_object('id',tm.id,'participant_id',tm.participant_id))
      FROM tournament_team_members tm JOIN tournament_participants tp ON tp.id=tm.participant_id AND tp.tournament_id=t.id
      WHERE tm.team_id=tt.id)))) FROM tournament_teams tt WHERE tt.tournament_id=t.id) teams_json
   FROM tournament_participants p JOIN tournaments t ON t.id=p.tournament_id LEFT JOIN sports s ON s.id=t.sport_id
   WHERE p.member_id=? ORDER BY p.added_at DESC,p.id DESC`).bind(uid).all();
 return {entries:rows.results.map(({participant_id,sport_json,matches_json,teams_json,...row})=>{
  const tournament={...row,sport:sport_json?JSON.parse(sport_json):null,tournament_matches:JSON.parse(matches_json??'[]'),teams:JSON.parse(teams_json??'[]')};
  const team=tournament.teams.find(t=>t.members.some(m=>m.participant_id===participant_id));
  return {participant_id,tournament,myTeam:team?{id:team.id,name:team.name,tournament_id:tournament.id,created_at:team.created_at}:null};
 })};
}
export async function accountUpcomingTournaments(db){
 // Authenticated users could discover tournaments under the prior read policy;
 // keep card fields only and do not include participants, contacts or match notes.
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const rows=await db.prepare(`SELECT t.*,CASE WHEN s.id IS NULL THEN NULL ELSE json_object('id',s.id,'name',s.name) END sport_json,
 CASE WHEN a.id IS NULL THEN NULL ELSE json_object('id',a.id,'name',a.name,'slug',a.slug) END academy_json,
 (SELECT count(*) FROM tournament_participants p WHERE p.tournament_id=t.id) participant_count
 FROM tournaments t LEFT JOIN sports s ON s.id=t.sport_id LEFT JOIN academies a ON a.id=t.academy_id
 WHERE t.status='in_progress' OR (t.status='upcoming' AND t.start_date>=?)
 ORDER BY t.start_date DESC,t.id DESC`).bind(today).all();
 return {tournaments:rows.results.map(({sport_json,academy_json,...row})=>({...row,sport:sport_json?JSON.parse(sport_json):null,academy:academy_json?JSON.parse(academy_json):null,tournament_matches:[]}))};
}

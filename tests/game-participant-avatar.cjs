const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const read = p => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
const transpile = source => ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020 } }).outputText;
const load = (source, mocks = {}) => {
  const exports = {};
  new Function("exports", "require", transpile(source))(exports, id => mocks[id] ?? require(id));
  return exports;
};
const helpers = load(read("src/lib/games/participant-avatars.ts"));
const player = {id:"participant-id",member_id:"account-id",player_name:"Player",is_waitlisted:false};
const guest = {id:"guest-id",member_id:null,player_name:"Guest",is_waitlisted:false};
let current = {id:player.member_id, avatar_id:"char-02", avatar_url:null};
const selects = [];
const profileReader = {
  from(table) {
    assert.ok(["profiles", "community_members"].includes(table));
    return { select(fields) {
      assert.equal(fields,"id, avatar_url, avatar_id");
      return this;
    }, async in(column, ids) {
      assert.equal(column,"id");
      selects.push({ table, ids });
      return { data: ids.includes(current.id) ? [current] : [], error:null };
    }};
  }
};
const pubSource = read("src/lib/public-games.ts");
const decl = (source, name) => {
  const ast = ts.createSourceFile("test.ts", source, ts.ScriptTarget.Latest, true);
  return ast.statements.find(node=>ts.isFunctionDeclaration(node) && node.name?.text===name).getText(ast);
};
const querySource = read("src/lib/queries.ts");
let lastQuery;
const queryKeys = {myGameParticipants:["my-game-participants"], friendlyGames:["friendly-games"], communityMembers:["community-members"]};
const supabase = () => ({
  auth:{ getUser:async()=>({data:{user:{id:player.member_id}}}) },
  rpc:async()=>({data:null,error:null}),
  from(table) {
    if(table==="blocks") return {select(){return this;},async eq(){return {data:[],error:null};}};
    if(table==="friendly_games") return {select(){return this;},neq(){return this;},gte(){return this;},order(){return this;},async limit(){return {data:[{id:"game",creator_id:"organizer",participants:[{...player,pay_status:"approved"},{...guest,pay_status:"approved"},{id:"hidden-pending",member_id:"pending-account",player_name:"Pending",is_waitlisted:false,pay_status:"pending"}]}],error:null};}};
    if (table !== "friendly_game_participants") return profileReader.from(table);
    return {
      select(columns) {
        assert.match(columns,/member_id/);
        return this;
      }, eq(){return this;}, async order(){return {data:[player,guest],error:null};}
    };
  }
});
let noStore = 0;
const publicGameId = "00000000-0000-0000-0000-000000000001";
const pubDb = {from(table){
  if(table==="profiles") return profileReader.from(table);
  let filters={}; return {
    select(columns){if(table==="friendly_game_participants") assert.match(columns,/member_id/);return this;},
    eq(key,value){filters[key]=value;return this;},
    async maybeSingle(){assert.equal(filters.is_public,true);assert.equal(filters.creation_payment_approved,true);return {data:filters.id===publicGameId?{id:publicGameId}:null,error:null};},
    order(){return this;},
    async limit(){assert.equal(filters.pay_status,"approved");assert.equal(filters.is_waitlisted,false);return {data:[player,guest],error:null};}
  };
}};
const publicApi={};
new Function("exports","getAdmin","noStore","loadParticipantAvatars","publicParticipant","applicationPreviewEnabled",transpile(decl(pubSource,"getPublicGameParticipantNames")))(publicApi,()=>pubDb,()=>noStore++,helpers.loadParticipantAvatars,helpers.publicParticipant,()=>false);
const rosterApi={};
for (const hook of ["useUpcomingGameParticipants","useFriendlyGames"]) new Function("exports","useQuery","queryKeys","supabase","loadParticipantAvatars","avatarForParticipant","useCloudflareApplication",transpile(decl(querySource,hook)))(rosterApi, options=>(lastQuery=options),queryKeys,supabase,helpers.loadParticipantAvatars,helpers.avatarForParticipant,()=>false);
const component = load(read("src/components/games/game-participant-names.tsx"), {
  "@/lib/queries": {useUpcomingGameParticipants:()=>({data:[]})},
  "@/lib/supabase/client": {createClient:()=>({})},
  "@/lib/cloudflare/application-client": {useCloudflareApplication:()=>false},
  "@/lib/i18n": {useI18n:()=>({lang:"en"})},
  "@/components/shared/query-state": {QueryState:({children})=>children},
  "@/lib/utils": {cn:(...x)=>x.filter(Boolean).join(" ")},
  "./player-skill-ratings": {SkillRatingBadge:({rating})=>rating?React.createElement("span",{"data-skill-level":rating.level,"data-skill-count":rating.count}):null},
  "./game-participant-names.module.css": {default:new Proxy({},{get:(_,key)=>String(key)})},
  "@/components/shared/profile-avatar": {ProfileAvatar:({name,url,avatarId})=>React.createElement("span",{"data-name":name,"data-avatar-url":url??"","data-avatar-id":avatarId??""})},
});
(async()=>{
  let roster=await publicApi.getPublicGameParticipantNames(publicGameId);
  assert.deepEqual(roster,[{id:player.id,player_name:"Player",is_waitlisted:false,avatar_url:null,avatar_id:"char-02"},{id:guest.id,player_name:"Guest",is_waitlisted:false,avatar_url:null,avatar_id:null}]);
  assert.ok(!("member_id" in roster[0]));
  let markup=renderToStaticMarkup(React.createElement(component.GameParticipantNames,{participants:roster,defaultOpen:true,premium:true}));
  assert.match(markup,/data-name="Player" data-avatar-url="" data-avatar-id="char-02"/);
  const ratedMarkup=renderToStaticMarkup(React.createElement(component.GameParticipantNames,{participants:[{...roster[0],skill_rating:{level:4,count:2}},roster[1]],defaultOpen:true,premium:true}));
  assert.match(ratedMarkup,/data-skill-level="4" data-skill-count="2"/);
  current={...current,avatar_id:"char-09",avatar_url:"account-id/replacement.jpg"};
  roster=await publicApi.getPublicGameParticipantNames(publicGameId);
  markup=renderToStaticMarkup(React.createElement(component.GameParticipantNames,{participants:roster,defaultOpen:true,premium:true}));
  assert.match(markup,/data-name="Player" data-avatar-url="account-id\/replacement.jpg" data-avatar-id="char-09"/);
  assert.match(markup,/data-name="Guest" data-avatar-url="" data-avatar-id=""/);
  assert.deepEqual(await publicApi.getPublicGameParticipantNames("00000000-0000-0000-0000-000000000002"),[]);
  assert.equal(noStore,3);
  assert.deepEqual(selects.map(s=>s.ids),[[player.member_id],[player.member_id]]);
  rosterApi.useUpcomingGameParticipants(publicGameId,player.member_id);
  assert.equal(lastQuery.refetchOnMount,"always");
  assert.equal(lastQuery.refetchOnWindowFocus,"always");
  assert.equal(lastQuery.refetchInterval,15000);
  assert.equal((await lastQuery.queryFn())[0].avatar_url,"account-id/replacement.jpg");
  current={...current,avatar_id:"char-15",avatar_url:null};
  assert.equal((await lastQuery.queryFn())[0].avatar_id,"char-15");
  assert.equal((await lastQuery.queryFn())[1].avatar_url,null);
  rosterApi.useFriendlyGames();
  assert.equal(lastQuery.refetchOnMount,"always");
  let listed=await lastQuery.queryFn();
  assert.equal(listed[0].participants_count,2);
  assert.equal(listed[0].participants[0].avatar_id,"char-15");
  assert.equal(listed[0].participants[1].avatar_url,null);
  assert.equal(listed[0].participants[2].avatar_url,null);
  assert.ok(selects.every(s=>!s.ids.includes("pending-account")));
  current={...current,avatar_id:"char-20"};
  listed=await lastQuery.queryFn();
  assert.equal(listed[0].participants[0].avatar_id,"char-20");
  const update=decl(querySource,"useUpdateOwnProfile");
  assert.match(update,/invalidateQueries\(\{ queryKey: queryKeys\.friendlyGames \}\)/);
  assert.match(update,/invalidateQueries\(\{ queryKey: queryKeys\.myGameParticipants \}\)/);
  const profile=read("src/components/profile/profile-client.tsx");
  assert.match(profile,/avatar_url: path, avatar_is_custom: true \}\);\s*router\.refresh\(\);/);
  assert.match(profile,/avatar_id: avatarDraft, avatar_url: null, avatar_is_custom: true \}\);\s*router\.refresh\(\);/);
  console.log("PASS: current uploaded/preset avatars propagate to public and signed-in match rosters, guest fallback, private-game exclusion, minimal payload, refetch and cache invalidation, rendered avatar props");
})().catch(error=>{console.error(error);process.exitCode=1;});

const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname,'../src/lib/public-games.ts'),'utf8');
const ast = ts.createSourceFile('public-games.ts',source,ts.ScriptTarget.Latest,true);
const fn = ast.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === 'getGameByInviteCode');
const js = ts.transpileModule(fn.getText(ast),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
const helper = {};
new Function('exports', ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib/games/participant-avatars.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText)(helper);
let requestedCode;
let selected;
let excluded;
let noStoreCalls = 0;
const sample = {id:'game',title:'Game',status:'open',participants:[{id:'a',member_id:'account-a',player_name:'Alice',is_waitlisted:false,pay_status:'approved'},{id:'b',member_id:'account-b',player_name:'Bob',is_waitlisted:true,pay_status:'pending'},{id:'c',member_id:'account-c',player_name:'Cathy',is_waitlisted:true,pay_status:'approved'},{id:'g',member_id:null,player_name:'Guest',is_waitlisted:false,pay_status:'approved'}],playground:null};
let avatar = { id:'account-a',avatar_url:null,avatar_id:'char-02' };
const api = {};
new Function('exports','noStore','getAdmin','loadParticipantAvatars','publicParticipant','applicationPreviewEnabled',js)(api,() => noStoreCalls++,() => ({from:(table) => table === 'profiles' ? ({ select(columns) { assert.equal(columns, 'id, avatar_url, avatar_id'); return this; }, async in(column, keys) { assert.equal(column, 'id'); assert.deepEqual(keys,['account-a']); return {data:[avatar],error:null}; } }) : ({
  select(columns){selected=columns;return this;},eq(key,value){if(key==='creation_payment_approved'){assert.equal(value,true);return this;}assert.equal(key,'invite_code');requestedCode=value;return this;},
  neq(key,value){excluded=[key,value];return this;},limit(){return this;},
  async single(){return requestedCode==='VALID' ? {data:sample,error:null} : {data:null,error:new Error('missing')};}
})}),helper.loadParticipantAvatars,helper.publicParticipant,()=>false);
(async () => {
  const game = await api.getGameByInviteCode(' valid ');
  assert.deepEqual(game.participants,[{id:'a',player_name:'Alice',is_waitlisted:false,avatar_url:null,avatar_id:'char-02'},{id:'g',player_name:'Guest',is_waitlisted:false,avatar_url:null,avatar_id:null}]);
  assert.equal(game.joined,2);
  avatar={ id:'account-a',avatar_url:'account-a/new-photo.jpg',avatar_id:'char-04' };
  assert.equal((await api.getGameByInviteCode('valid')).participants[0].avatar_url,'account-a/new-photo.jpg');
  assert.deepEqual(excluded,['status','cancelled']);
  assert.match(selected,/friendly_game_participants\(id, player_name, is_waitlisted,pay_status,member_id\)/);
  assert.doesNotMatch(selected,/pay_receipt|email/);
  assert.ok(!('member_id' in game.participants[0]));
  assert.equal(await api.getGameByInviteCode('invalid'),null);
  assert.equal(noStoreCalls,3);
  console.log('PASS: invite-scoped participant names, waitlist counts, invalid codes, minimal fields, and uncached reads');
})().catch(error => {console.error(error);process.exitCode=1;});

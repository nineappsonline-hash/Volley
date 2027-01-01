import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import bcrypt from 'bcryptjs';

export class TestD1 {
  constructor() {
    this.sqlite=new DatabaseSync(':memory:');
    for(const path of [process.env.PLAYZA_TEST_SCHEMA==='current'?'snapshot-current-schema-20261231.sql':'snapshot-schema.sql','migrations/0001_private_archive.sql','migrations/0003_runtime.sql','migrations/0004_google_sessions.sql','migrations/0006_google_recovery.sql','migrations/0007_registration.sql','migrations/0008_password_recovery.sql','migrations/0009_wallet_refunds.sql','migrations/0010_manual_match_payments.sql','migrations/0040_native_academy_registration.sql','migrations/0041_native_refund_requests.sql','migrations/0042_native_player_skill_ratings.sql'])this.sqlite.exec(readFileSync(new URL('../../cloudflare/'+path,import.meta.url),'utf8'));
  }
  withSession(){return this;}
  prepare(sql){return new Statement(this,sql);}
  async batch(statements){
    this.sqlite.exec('BEGIN');
    try{const results=statements.map(statement=>statement.execute());this.sqlite.exec('COMMIT');return results;}
    catch(error){this.sqlite.exec('ROLLBACK');throw error;}
  }
  close(){this.sqlite.close();}
}
class Statement {
  constructor(db,sql,values=[]){this.db=db;this.sql=sql;this.values=values;}
  bind(...values){return new Statement(this.db,this.sql,values);}
  execute(){
    const stmt=this.db.sqlite.prepare(this.sql);
    if(stmt.columns().length){const rows=stmt.all(...this.values);return {results:rows,success:true,meta:{changes:Number(this.db.sqlite.prepare('SELECT changes() n').get().n)}};}
    const result=stmt.run(...this.values);return {results:[],success:true,meta:{changes:Number(result.changes)}};
  }
  async all(){return this.execute();}
  async first(){return this.execute().results[0]??null;}
  async run(){return this.execute();}
}
export class TestR2 {
  objects=new Map();
  async put(key,bytes,metadata){this.objects.set(key,{bytes:new Uint8Array(bytes),metadata});}
  async get(key){const object=this.objects.get(key);return object?{body:object.bytes}:null;}
  async head(key){const obj=this.objects.get(key);return obj?{size:obj.bytes.length,...obj.metadata}:null;}
  async delete(key){this.objects.delete(key);}
}
export const TEST_KEY='a'.repeat(64);
export const PASSWORD='Validation-account-42!';
export const PASSWORD_HASH=bcrypt.hashSync(PASSWORD,4);
export async function seedAccount(db,overrides={}){
  const id=overrides.id??crypto.randomUUID();
  const account={id,email:id+'@example.test',encrypted_password:PASSWORD_HASH,email_confirmed_at:'2026-01-01T00:00:00Z',banned_until:null,deleted_at:null,is_anonymous:false,raw_app_meta_data:{provider:'email'},raw_user_meta_data:{},...overrides};
  await db.prepare('INSERT INTO _playza_auth_users(id,record_json) VALUES (?,?)').bind(id,JSON.stringify(account)).run();
  await db.prepare(`INSERT INTO profiles(id,email,name,nickname,gender,birth_date,is_active) VALUES (?,?,'Validation player',NULL,'male','2000-01-01',0)`).bind(id,account.email).run();
  return account;
}
export async function seedGame(db,overrides={}){
  const game={id:crypto.randomUUID(),creator_id:crypto.randomUUID(),title:'Validation game',sport:'volleyball',game_date:'2099-06-01',start_time:'20:00:00',status:'open',max_players:2,is_public:1,invite_code:'PRIVATE42',gender:'mixed',min_age:null,max_age:null,share_price:100,host_pays:1,creation_payment_approved:1,...overrides};
  const keys=Object.keys(game);await db.prepare(`INSERT INTO friendly_games(${keys.join(',')}) VALUES (${keys.map(()=>'?').join(',')})`).bind(...keys.map(k=>game[k])).run();
  return game;
}

// Synthetic backfill fixture: no real receipt or user data. The checksum is
// calculated from unique fixture bytes, not invented in production.
export async function seedReceiptProvenance(db,key,userId,participantId,digest){
 const bytes=new TextEncoder().encode('synthetic receipt '+key);
 const sha=digest??Buffer.from(await crypto.subtle.digest('SHA-256',bytes)).toString('hex');
 await db.batch([
   db.prepare('INSERT INTO playza_runtime_uploads(object_key,owner_id,content_type,byte_length,created_at) VALUES(?,?,?,?,?)').bind(key,userId,'image/jpeg',bytes.length,new Date().toISOString()),
   db.prepare('INSERT INTO playza_runtime_receipt_hashes(object_key,owner_id,sha256) VALUES(?,?,?)').bind(key,userId,sha),
   db.prepare('INSERT INTO playza_runtime_receipt_claims(object_key,participant_id,user_id) VALUES(?,?,?)').bind(key,participantId,userId)
 ]);
 return sha;
}

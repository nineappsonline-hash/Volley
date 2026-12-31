import {ApiError,boundedBytes,readJson,sha256,uuid} from './security.mjs';
const MAX_IMAGE=5*1024*1024;
const permission=`EXISTS(SELECT 1 FROM friendly_games g WHERE g.id=? AND g.status<>'cancelled' AND g.creation_payment_approved=1 AND
(g.creator_id=? OR EXISTS(SELECT 1 FROM friendly_game_participants p WHERE p.game_id=g.id AND p.member_id=? AND p.pay_status='approved' AND p.is_waitlisted=0)))`;
const blocked=`NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=? AND b.blocked_id=m.sender_id) OR (b.blocked_id=? AND b.blocker_id=m.sender_id))`;
const photoKey=(game,owner,id,digest)=>'private-chat/'+game+'/'+owner+'/'+id+'/'+digest;
function imageType(bytes){
 if(bytes.length>=3&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return 'image/jpeg';
 if(bytes.length>=8&&[137,80,78,71,13,10,26,10].every((x,i)=>bytes[i]===x))return 'image/png';
 if(bytes.length>=12&&Buffer.from(bytes.subarray(0,4)).toString()==='RIFF'&&Buffer.from(bytes.subarray(8,12)).toString()==='WEBP')return 'image/webp';
 throw new ApiError(415,'IMAGE_REQUIRED');
}
async function requireGame(db,game,owner){
 if(!uuid(game)||!(await db.prepare('SELECT 1 ok WHERE '+permission).bind(game,owner,owner).first()))throw new ApiError(404,'NOT_FOUND');
}
function validPhoto(row){
 const digest=typeof row.image_url==='string'&&row.image_url.match(/^private-chat\/[0-9a-f-]+\/[0-9a-f-]+\/[0-9a-f-]+\/([0-9a-f]{64})$/i)?.[1];
 return digest&&uuid(row.game_id)&&uuid(row.sender_id)&&uuid(row.id)&&row.image_url===photoKey(row.game_id,row.sender_id,row.id,digest)?digest:null;
}
async function send(db,bucket,owner,input,photo=null){
 const {gameId,id}=input;
 if(!uuid(id)||typeof input.body!=='string'||[...input.body].length>2000)throw new ApiError(400,'INVALID_MESSAGE');
 const body=input.body.trim()||null;if(!body&&!photo)throw new ApiError(400,'INVALID_MESSAGE');
 await requireGame(db,gameId,owner);
 const key=photo?photoKey(gameId,owner,id,await sha256(photo.bytes)):null;
 const existing=()=>db.prepare('SELECT game_id,sender_id,body,image_url FROM friendly_game_messages WHERE id=?').bind(id).first();
 const replay=row=>row&&row.game_id===gameId&&row.sender_id===owner&&row.body===body&&row.image_url===key;
 const prior=await existing();if(prior){if(replay(prior))return {id};throw new ApiError(409,'MESSAGE_ID_USED');}
 if(photo){
  if(!bucket)throw new ApiError(503,'CHAT_STORAGE_UNAVAILABLE');
  await bucket.put(key,photo.bytes,{httpMetadata:{contentType:photo.type,cacheControl:'private, no-store'},customMetadata:{ownerId:owner}});
 }
 const result=await db.prepare(`INSERT INTO friendly_game_messages(id,game_id,sender_id,sender_name,sender_username,body,image_url,is_pinned,created_at)
 SELECT ?,?,?,COALESCE(NULLIF(TRIM(p.nickname),''),p.name,'Member'),p.username,?,?,0,? FROM profiles p
 WHERE p.id=? AND ${permission} ON CONFLICT(id) DO NOTHING`).bind(id,gameId,owner,body,key,new Date().toISOString(),owner,gameId,owner,owner).run();
 if(result.meta.changes===1||replay(await existing()))return {id};
 throw new ApiError(409,'MESSAGE_NOT_SENT');
}
export async function gameChat(db,bucket,session,request){
 const owner=session.account.id;let input;
 if(request.method==='PUT'){
  const type=request.headers.get('content-type')??'';
  if(!type.startsWith('multipart/form-data;'))throw new ApiError(415,'FORM_REQUIRED');
  const bytes=await boundedBytes(request,MAX_IMAGE+16384);
  let form;try{form=await new Response(bytes,{headers:{'content-type':type}}).formData()}catch{throw new ApiError(400,'INVALID_FORM')}
  const file=form.get('image');
  if(!file||typeof file==='string'||file.size>MAX_IMAGE)throw new ApiError(413,'IMAGE_TOO_LARGE');
  const image=new Uint8Array(await file.arrayBuffer()),mime=imageType(image);
  if(file.type!==mime)throw new ApiError(415,'IMAGE_REQUIRED');
  return send(db,bucket,owner,{gameId:form.get('gameId'),id:form.get('id'),body:form.get('body')},{bytes:image,type:mime});
 }
 input=await readJson(request);
 if(input.action==='send')return send(db,bucket,owner,input);
 if(input.action==='list'){
  await requireGame(db,input.gameId,owner);
  const limit=input.limit;if(!Number.isInteger(limit)||limit<1||limit>960)throw new ApiError(400,'INVALID_LIMIT');
  const rows=(await db.prepare(`SELECT m.id,m.game_id,m.sender_id,m.sender_name,m.sender_username,m.body,m.image_url,m.is_pinned,m.created_at FROM friendly_game_messages m WHERE m.game_id=? AND ${permission} AND ${blocked} ORDER BY m.created_at DESC,m.id DESC LIMIT ?`).bind(input.gameId,input.gameId,owner,owner,owner,owner,limit).all()).results;
  return {rows:rows.reverse().map(row=>({...row,is_pinned:row.is_pinned===1,image_url:validPhoto(row)?'/api/cloudflare/game-chat?gameId='+row.game_id+'&id='+row.id:null}))};
 }
 if(input.action==='pin'){
  await requireGame(db,input.gameId,owner);if(!uuid(input.id)||typeof input.pinned!=='boolean')throw new ApiError(400,'INVALID_MESSAGE');
  const result=await db.prepare(`UPDATE friendly_game_messages SET is_pinned=? WHERE id=? AND game_id=? AND EXISTS(SELECT 1 FROM friendly_games WHERE id=? AND creator_id=? AND status<>'cancelled')`).bind(input.pinned?1:0,input.id,input.gameId,input.gameId,owner).run();
  if(result.meta.changes!==1)throw new ApiError(404,'NOT_FOUND');return {id:input.id};
 }
 if(input.action==='photo'){
  await requireGame(db,input.gameId,owner);if(!uuid(input.id)||!bucket)throw new ApiError(404,'NOT_FOUND');
  const row=await db.prepare(`SELECT m.* FROM friendly_game_messages m WHERE m.id=? AND m.game_id=? AND ${permission} AND ${blocked}`).bind(input.id,input.gameId,input.gameId,owner,owner,owner,owner).first();
  if(!row||!validPhoto(row))throw new ApiError(404,'NOT_FOUND');
  const object=await bucket.get(row.image_url);if(!object)throw new ApiError(404,'NOT_FOUND');
  const bytes=await boundedBytes(new Response(object.body),MAX_IMAGE);
  if(await sha256(bytes)!==validPhoto(row))throw new ApiError(404,'NOT_FOUND');
  return new Response(bytes,{headers:{'content-type':imageType(bytes),'cache-control':'private, no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'",'referrer-policy':'no-referrer'}});
 }
 throw new ApiError(400,'INVALID_ACTION');
}

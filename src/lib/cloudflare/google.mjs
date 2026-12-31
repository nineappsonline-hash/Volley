import { OAuth2Client,CodeChallengeMethod } from 'google-auth-library';
import { createLocalJWKSet,jwtVerify } from 'jose';
import { createHmac,randomBytes,timingSafeEqual,createHash } from 'node:crypto';

export const GOOGLE_STATE_COOKIE='__Host-playza-google-state';
export function googleConfig(origin,env=process.env) {
  const clientId=env.PLAYZA_RUNTIME_GOOGLE_CLIENT_ID,clientSecret=env.PLAYZA_RUNTIME_GOOGLE_CLIENT_SECRET,stateSecret=env.PLAYZA_RUNTIME_SERVICE_KEY;
  if(!clientId?.endsWith('.apps.googleusercontent.com')||!clientSecret||!stateSecret||stateSecret.length<32)throw new Error('GOOGLE_NOT_CONFIGURED');
  if(new URL(origin).protocol!=='https:')throw new Error('HTTPS_REQUIRED');
  return {clientId,clientSecret,stateSecret,redirectURI:new URL('/api/cloudflare/google/callback',origin).toString()};
}
export function signGoogleState(payload,secret) {
  const encoded=Buffer.from(JSON.stringify(payload)).toString('base64url');
  return encoded+'.'+createHmac('sha256',secret).update('playza-google-state:'+encoded).digest('base64url');
}
export function readGoogleState(cookie,state,secret) {
  if(typeof cookie!=='string'||cookie.length>4096||typeof state!=='string'||state.length>200)return null;
  const parts=cookie.split('.');if(parts.length!==2)return null;
  const expected=createHmac('sha256',secret).update('playza-google-state:'+parts[0]).digest(),received=Buffer.from(parts[1],'base64url');
  if(received.length!==expected.length||!timingSafeEqual(received,expected))return null;
  try{
    const value=JSON.parse(Buffer.from(parts[0],'base64url').toString());
    const a=createHash('sha256').update(String(value.state)).digest(),b=createHash('sha256').update(state).digest();
    if(!timingSafeEqual(a,b)||!Number.isFinite(value.expiresAt)||value.expiresAt<=Date.now()||value.expiresAt>Date.now()+600000||typeof value.verifier!=='string'||typeof value.nonce!=='string')return null;
    return value;
  }catch{return null;}
}
export async function googleAuthorization(config,{next}={}) {
  const client=new OAuth2Client(config.clientId,config.clientSecret,config.redirectURI);
  const {codeVerifier,codeChallenge}=await client.generateCodeVerifierAsync();
  const payload={state:randomBytes(32).toString('base64url'),nonce:randomBytes(32).toString('base64url'),verifier:codeVerifier,expiresAt:Date.now()+600000,...(typeof next==='string'?{next}:{})};
  const url=client.generateAuthUrl({scope:['openid','email','profile'],state:payload.state,nonce:payload.nonce,code_challenge:codeChallenge,code_challenge_method:CodeChallengeMethod.S256,prompt:'select_account'});
  return {url,cookie:signGoogleState(payload,config.stateSecret)};
}
export async function verifiedGoogleIdentity(idToken,clientId,nonce,fetcher=globalThis.fetch) {
  // Google's published JWKS, fetched using Worker-native HTTPS rather than the
  // SDK's Node-specific certificate retrieval. JOSE verifies the signature and
  // standard claims using WebCrypto; no unverified decode or tokeninfo fallback.
  let keys;
  try {
    const response=await fetcher('https://www.googleapis.com/oauth2/v3/certs',{method:'GET',headers:{accept:'application/json'},redirect:'error',cache:'no-store'});
    if(!response.ok)throw new Error();
    keys=await response.json();
    if(!Array.isArray(keys?.keys)||keys.keys.length===0||keys.keys.length>32)throw new Error();
  }catch{throw new Error('GOOGLE_ID_TOKEN_KEYS_UNAVAILABLE');}
  const {payload:claims}=await jwtVerify(idToken,createLocalJWKSet(keys),{
    algorithms:['RS256'],issuer:['https://accounts.google.com','accounts.google.com'],audience:clientId,
    requiredClaims:['iss','aud','exp','iat','sub'],clockTolerance:60,maxTokenAge:'1h'
  });
  if(!claims||!['https://accounts.google.com','accounts.google.com'].includes(claims.iss)||claims.aud!==clientId||(claims.azp!==undefined&&claims.azp!==clientId)||claims.email_verified!==true||
    typeof claims.email!=='string'||claims.email.length>254||typeof claims.sub!=='string'||!claims.sub||claims.sub.length>255||typeof claims.nonce!=='string')throw new Error('INVALID_GOOGLE_IDENTITY');
  if(!timingSafeEqual(createHash('sha256').update(claims.nonce).digest(),createHash('sha256').update(nonce).digest()))throw new Error('INVALID_GOOGLE_NONCE');
  return {subject:claims.sub,email:claims.email,emailVerified:true,...(typeof claims.name==='string'?{name:claims.name.slice(0,100)}:{})};
}
export async function exchangeGoogleCode(code,state,config,{fetcher=globalThis.fetch,identityFetcher=fetcher}={}) {
  // Workers use the native Fetch API for the standard Google token exchange.
  // Do not follow redirects that could forward the client secret or auth code.
  const params=new URLSearchParams({grant_type:'authorization_code',code,client_id:config.clientId,client_secret:config.clientSecret,redirect_uri:config.redirectURI,code_verifier:state.verifier});
  let response, tokens;
  try{
    response=await fetcher('https://oauth2.googleapis.com/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded','accept':'application/json'},body:params.toString(),redirect:'error',cache:'no-store'});
    tokens=await response.json();
  }catch{throw new Error('GOOGLE_TOKEN_EXCHANGE_FAILED');}
  if(!response.ok){
    // Never return or log Google's raw error, request, code, or tokens.
    const provider=tokens?.error;
    const categories={invalid_client:'GOOGLE_TOKEN_INVALID_CLIENT',invalid_grant:'GOOGLE_TOKEN_INVALID_GRANT',unauthorized_client:'GOOGLE_TOKEN_UNAUTHORIZED_CLIENT',redirect_uri_mismatch:'GOOGLE_TOKEN_REDIRECT_MISMATCH',invalid_request:'GOOGLE_TOKEN_INVALID_REQUEST'};
    const category=typeof provider==='string'&&Object.hasOwn(categories,provider)?categories[provider]:'GOOGLE_TOKEN_EXCHANGE_FAILED';
    throw new Error(category);
  }
  if(typeof tokens?.id_token!=='string'||!tokens.id_token||tokens.id_token.length>16384)throw new Error('GOOGLE_ID_TOKEN_MISSING');
  try{return await verifiedGoogleIdentity(tokens.id_token,config.clientId,state.nonce,identityFetcher);}
  catch(error){
    if(error?.message==='GOOGLE_ID_TOKEN_KEYS_UNAVAILABLE')throw new Error('GOOGLE_ID_TOKEN_KEYS_UNAVAILABLE');
    if(error?.message==='INVALID_GOOGLE_NONCE')throw new Error('GOOGLE_ID_TOKEN_NONCE_INVALID');
    if(error?.message==='INVALID_GOOGLE_IDENTITY')throw new Error('GOOGLE_ID_TOKEN_CLAIMS_INVALID');
    throw new Error('GOOGLE_ID_TOKEN_VERIFY_FAILED');
  }
}

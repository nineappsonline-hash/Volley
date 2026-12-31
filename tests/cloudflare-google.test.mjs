import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync,sign } from 'node:crypto';
import { exchangeGoogleCode,googleAuthorization,readGoogleState,signGoogleState,verifiedGoogleIdentity } from '../src/lib/cloudflare/google.mjs';
import { googleSession } from '../cloudflare/runtime/auth.mjs';
import { requireSession } from '../cloudflare/runtime/security.mjs';
import { TestD1,seedAccount } from './helpers/runtime-db.mjs';

const clientId='validation.apps.googleusercontent.com',nonce='validation-nonce';
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
function token(overrides={}){
  const header=Buffer.from(JSON.stringify({alg:'RS256',kid:'validation-key'})).toString('base64url');
  const claims={iss:'https://accounts.google.com',aud:clientId,sub:'1234567890',email:'qa@example.test',email_verified:true,nonce,iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+300,...overrides};
  const payload=Buffer.from(JSON.stringify(claims)).toString('base64url'),input=header+'.'+payload;
  return input+'.'+sign('RSA-SHA256',Buffer.from(input),privateKey).toString('base64url');
}
function verifier(){return async(url,options)=>{
  assert.equal(url,'https://www.googleapis.com/oauth2/v3/certs');assert.equal(options.method,'GET');assert.equal(options.redirect,'error');
  return Response.json({keys:[{...publicKey.export({format:'jwk'}),kid:'validation-key',alg:'RS256',use:'sig'}]});
};}
test('Worker-native JOSE checks signatures, audience, issuer and expiry; nonce and verified email are also required',async()=>{
  const good=await verifiedGoogleIdentity(token(),clientId,nonce,verifier());assert.equal(good.subject,'1234567890');
  for(const invalid of [token({aud:'other-client'}),token({iss:'https://attacker.invalid'}),token({exp:Math.floor(Date.now()/1000)-3600}),token({email_verified:false}),token({nonce:'other-nonce'}),token({azp:'wrong-client'}),token({iat:Math.floor(Date.now()/1000)+1800})])
    await assert.rejects(verifiedGoogleIdentity(invalid,clientId,nonce,verifier()));
  const parts=token().split('.');const changed=JSON.parse(Buffer.from(parts[1],'base64url').toString());changed.email='forged@example.test';parts[1]=Buffer.from(JSON.stringify(changed)).toString('base64url');
  await assert.rejects(verifiedGoogleIdentity(parts.join('.'),clientId,nonce,verifier()));
});
test('Google authorization uses PKCE and signed expiring state without putting client secrets in the URL',async()=>{
  const secret='state-signing-key-for-validation-only';
  const auth=await googleAuthorization({clientId,clientSecret:'validation-client-secret',redirectURI:'https://preview.example.test/api/cloudflare/google/callback',stateSecret:secret});
  const url=new URL(auth.url),state=url.searchParams.get('state'),stored=readGoogleState(auth.cookie,state,secret);
  assert.ok(stored);assert.deepEqual(url.searchParams.get('scope').split(' ').sort(),['email','openid','profile']);assert.equal(url.searchParams.get('code_challenge_method'),'S256');assert.equal(url.searchParams.get('nonce'),stored.nonce);assert.equal(url.searchParams.has('client_secret'),false);assert.equal(url.toString().includes(stored.verifier),false);
  assert.equal(readGoogleState(auth.cookie,'wrong-state',secret),null);
  assert.equal(readGoogleState(auth.cookie+'x',state,secret),null);
  assert.equal(readGoogleState(signGoogleState({...stored,expiresAt:Date.now()-1},secret),state,secret),null);
});
test('migrated Google subject keeps the same user ID and never merges accounts using email alone',async()=>{
  const db=new TestD1();try{
    const account=await seedAccount(db),identity={id:crypto.randomUUID(),provider:'google',provider_id:'google-subject-1',identity_data:{sub:'google-subject-1',email:account.email},user_id:account.id};
    await db.prepare('INSERT INTO _playza_auth_identities(id,user_id,record_json) VALUES (?,?,?)').bind(identity.id,account.id,JSON.stringify(identity)).run();
    const login=await googleSession(db,{subject:'google-subject-1',email:account.email,emailVerified:true});assert.equal(login.user.id,account.id);assert.equal(login.user.app_metadata.provider,'google');
    const session=await requireSession(db,login.token);assert.equal(session.provider,'google');
    await assert.rejects(googleSession(db,{subject:'unlinked-subject',email:account.email,emailVerified:true}),/GOOGLE_ACCOUNT_LINK_REQUIRED/);
    await assert.rejects(googleSession(db,{subject:'google-subject-1',email:'different@example.test',emailVerified:true}),/GOOGLE_EMAIL_CHANGED/);
    await assert.rejects(googleSession(db,{subject:'google-subject-1',email:account.email,emailVerified:false}),/INVALID_GOOGLE_IDENTITY/);
    assert.equal((await db.prepare('SELECT count(*) n FROM _playza_auth_users').first()).n,1);
    assert.equal((await db.prepare('SELECT count(*) n FROM _playza_auth_identities').first()).n,1);
  }finally{db.close();}
});

test('native fetch exchanges the code with PKCE and verifies the signed ID token',async()=>{
  const config={clientId,clientSecret:'validation-client-secret',redirectURI:'https://preview.example.test/api/cloudflare/migrated-google/callback'};
  const state={verifier:'validation-code-verifier',nonce};
  const fetcher=async(url,options)=>{
    assert.equal(url,'https://oauth2.googleapis.com/token');assert.equal(options.method,'POST');assert.equal(options.redirect,'error');
    assert.equal(options.headers['content-type'],'application/x-www-form-urlencoded');
    const body=new URLSearchParams(options.body);
    assert.equal(body.get('grant_type'),'authorization_code');assert.equal(body.get('code'),'validation-code');
    assert.equal(body.get('client_id'),clientId);assert.equal(body.get('client_secret'),config.clientSecret);
    assert.equal(body.get('redirect_uri'),config.redirectURI);assert.equal(body.get('code_verifier'),state.verifier);
    return Response.json({id_token:token(),access_token:'unused-test-token'});
  };
  const result=await exchangeGoogleCode('validation-code',state,config,{fetcher,identityFetcher:verifier()});
  assert.equal(result.subject,'1234567890');
  await assert.rejects(exchangeGoogleCode('validation-code',state,config,{fetcher,identityFetcher:async()=>Response.json({}, {status:503})}),{message:'GOOGLE_ID_TOKEN_KEYS_UNAVAILABLE'});
  for(const [response,expected] of [
    [Response.json({access_token:'test'}),'GOOGLE_ID_TOKEN_MISSING'],
    [Response.json({error:'invalid_client',error_description:'test-sensitive-detail'},{status:401}),'GOOGLE_TOKEN_INVALID_CLIENT'],
    [Response.json({id_token:token({nonce:'wrong-nonce'})}),'GOOGLE_ID_TOKEN_NONCE_INVALID'],
    [Response.json({id_token:token({aud:'wrong-audience'})}),'GOOGLE_ID_TOKEN_VERIFY_FAILED'],
  ]){
    await assert.rejects(exchangeGoogleCode('validation-code',state,config,{fetcher:async()=>response,identityFetcher:verifier()}),{message:expected});
  }
});

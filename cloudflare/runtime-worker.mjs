import { ApiError, json, readJson, requireSession, secretMatches } from './runtime/security.mjs';
import { passwordAccount, issueSession, sessionDetails, revokeSession, googleSession } from './runtime/auth.mjs';
import { bookGame, listGames } from './runtime/games.mjs';
import { prepareCheckout, settlePayment, expireHolds } from './runtime/payments.mjs';
import { uploadReceipt, downloadReceipt } from './runtime/uploads.mjs';

export default {
  async fetch(request,env) {
    const url=new URL(request.url);
    if(url.pathname==='/health'&&request.method==='GET') {
      const ready=await env.PLAYZA_DB.prepare('SELECT 1 AS ok').first();
      return json({service:'playza-runtime-validation',ready:ready?.ok===1,productionReady:false});
    }
    if(!await secretMatches(request.headers.get('x-playza-service-key'),env.RUNTIME_SERVICE_KEY))return json({error:'NOT_FOUND'},404);
    const db=env.PLAYZA_DB.withSession('first-primary');
    try {
      if(url.pathname==='/internal/auth/password-account'&&request.method==='POST')return json(await passwordAccount(db,await readJson(request)));
      if(url.pathname==='/internal/auth/session'&&request.method==='POST')return json(await issueSession(db,await readJson(request)));
      if(url.pathname==='/internal/auth/google-session'&&request.method==='POST')return json(await googleSession(db,await readJson(request)));
      if(url.pathname==='/internal/payments/settle'&&request.method==='POST')return json(await settlePayment(db,await readJson(request)));
      if(url.pathname==='/internal/payments/expire'&&request.method==='POST'){await expireHolds(db);return json({ok:true});}
      const session=await requireSession(db,request.headers.get('x-playza-session'));
      if(url.pathname==='/session'&&request.method==='GET')return json(await sessionDetails(db,session));
      if(url.pathname==='/logout'&&request.method==='POST')return json(await revokeSession(db,session));
      if(url.pathname==='/games'&&request.method==='GET')return json(await listGames(db));
      if(url.pathname==='/games/join'&&request.method==='POST')return json(await bookGame(db,session.account,await readJson(request)));
      if(url.pathname==='/checkout'&&request.method==='POST')return json(await prepareCheckout(db,session.account,await readJson(request)));
      if(url.pathname==='/uploads/receipt'&&request.method==='PUT')return json(await uploadReceipt(db,env.PLAYZA_FILES,session.account,request),201);
      if(url.pathname==='/uploads/receipt'&&request.method==='GET')return await downloadReceipt(db,env.PLAYZA_FILES,session.account,url.searchParams.get('key'));
      return json({error:'NOT_FOUND'},404);
    } catch(error) {
      if(error instanceof ApiError)return json({error:error.code},error.status);
      // Never log exception messages: database errors can include credentials or SQL values.
      console.error(JSON.stringify({event:'runtime_error',path:url.pathname}));
      return json({error:'SERVICE_UNAVAILABLE'},503);
    }
  },
};

import { ApiError, json, readJson, requireSession, secretMatches } from './runtime/security.mjs';
import { passwordAccount, issueSession, sessionDetails, revokeSession } from './runtime/auth.mjs';

import { accountGames } from './runtime/account-games.mjs';
import { completeAccountProfile,accountContext } from './runtime/account.mjs';
import { migratedGoogleSession } from './runtime/google-recovery.mjs';

// Only authentication is enabled against the migrated snapshot. There are no
// booking, payment, upload, signup, or profile mutation routes on this service.
export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (!await secretMatches(request.headers.get('x-playza-service-key'), env.RUNTIME_SERVICE_KEY)) return json({error:'NOT_FOUND'},404);
    const db = env.PLAYZA_DB.withSession('first-primary');
    try {
      if (path==='/internal/auth/password-account' && request.method==='POST') return json(await passwordAccount(db,await readJson(request)));
      if (path==='/internal/auth/session' && request.method==='POST') return json(await issueSession(db,await readJson(request)));
      if (path==='/internal/auth/google-session' && request.method==='POST') return json(await migratedGoogleSession(db,await readJson(request),env.GOOGLE_RECOVERY_USER_ID));
      if (!['GET /session','POST /logout','POST /account/complete','GET /account/context','GET /account/games'].includes(request.method+' '+path)) return json({error:'NOT_FOUND'},404);
      const session=await requireSession(db,request.headers.get('x-playza-session'));
      if (path==='/account/games') return json(await accountGames(db,session));
      if (path==='/account/complete') return json(await completeAccountProfile(db,session,await readJson(request)));
      if (path==='/account/context') return json(await accountContext(db,session));
      if (path==='/session') return json(await sessionDetails(db,session));
      return json(await revokeSession(db,session));
    } catch(error) {
      return error instanceof ApiError ? json({error:error.code},error.status) : json({error:'SERVICE_UNAVAILABLE'},503);
    }
  },
};

import {platformSubscriptions,uploadPlatformSubscriptionReceipt} from './runtime/platform-subscriptions.mjs';
import {platformRecords} from './runtime/platform-records.mjs';
import {adminManagement,contactMessage} from './runtime/admin-management.mjs';
import {dispatchTransactionEmails} from './runtime/transaction-email.mjs';
import {sendNativePasswordReset} from './runtime/native-email.mjs';
import {dispatchPush,queueBroadcast} from './runtime/push-dispatch.mjs';
import {generateReminders} from './runtime/reminders.mjs';
import {pushRegistration} from './runtime/push-registration.mjs';
import {registerAcademy} from './runtime/academy-registration.mjs';
import {registerOwner} from './runtime/owner-registration.mjs';
import {venueManager} from './runtime/venue-manager.mjs';
import {draftVenuePhoto,uploadVenuePhoto} from './runtime/venue-media.mjs';
import {academyAssetAction,uploadAcademyAsset} from './runtime/academy-media.mjs';
import {readVerifiedRawMedia,presentAcademyGallery} from './runtime/public-media.mjs';
import {matchSettings} from './runtime/match-settings.mjs';
import {ownerRentals,ownerPayouts} from './runtime/owner-rentals.mjs';
import {uploadShopPhoto,readNativeShopPhoto} from './runtime/shop-media.mjs';
import {adminShopPhoto} from './runtime/shop-admin.mjs';
import {shopOrders,submitShopReceipt,readShopReceipt} from './runtime/shop-orders.mjs';
import {uploadTrainingMedia,readTrainingMedia} from './runtime/training-media.mjs';
import {academyMember} from './runtime/academy-member.mjs';
import {communityModeration} from './runtime/moderation.mjs';
import {gameChat} from './runtime/game-chat.mjs';
import { ApiError, json, readJson, requireSession, secretMatches } from './runtime/security.mjs';
import { passwordAccount, issueSession, sessionDetails, revokeSession } from './runtime/auth.mjs';

import { updateAccountProfile,usernameAvailability,accountNotifications,readAccountNotifications,accountAcademy,accountGameAlerts } from './runtime/account-settings.mjs';
import { academyViewQuery } from './academy-view-query.mjs';
import {publicDetails,shopCatalog} from './runtime/public-details.mjs';
import {communityMembers,readCommunityAvatar} from './runtime/community.mjs';
import { publicCatalog } from './runtime/public-catalog.mjs';
import { requestPasswordReset,confirmPasswordReset } from './runtime/password-recovery.mjs';
import { registerMember } from './runtime/registration.mjs';
import { prepareCheckout,settlePayment } from './runtime/payments.mjs';
import { accountFreeLeave } from './runtime/account-free-leave.mjs';
import { accountFreeBooking } from './runtime/account-free-booking.mjs';
import { nativeCreateGame,nativeCourtQuote } from './runtime/organizer.mjs';
import { nativeRentQuote,nativePayRent,nativeMatchBook,nativePayExistingShare,nativeReviewList,nativeReviewPayment,nativeMemberLeave,nativeAdminRemove,nativeCancelGame,nativeAdminAdd,nativeAdminGames } from './runtime/manual-match-payments.mjs';
import { uploadReceipt,downloadReceipt } from './runtime/uploads.mjs';
import { walletAccount,bookWithWallet,requestCancellation,adminRefundCandidates,claimExternalRefund,resolveRefund,playerRefundRequests,adminRefundRequests,manageRefundRequest,uploadRefundProof,readRefundProof } from './runtime/wallet.mjs';
import { adminOrders } from './runtime/admin-orders.mjs';
import { adminStats } from './runtime/admin-stats.mjs';
import { accountVenues } from './runtime/account-venues.mjs';
import {accountFamily} from './runtime/account-family.mjs';
import {accountEvaluations} from './runtime/account-evaluations.mjs';
import {requestAccountDeletion} from './runtime/account-deletion-request.mjs';
import { tournamentAdmin } from './runtime/tournament-admin.mjs';
import { accountMyTournaments,accountUpcomingTournaments } from './runtime/account-tournaments.mjs';
import { accountMyGames } from './runtime/account-my-games.mjs';
import { accountGames } from './runtime/account-games.mjs';
import { accountHistory } from './runtime/account-history.mjs';
import { completeAccountProfile,accountContext } from './runtime/account.mjs';
import { migratedGoogleSession } from './runtime/google-recovery.mjs';
import {publicGamesQuery} from './runtime/public-games.mjs';
import {playerSkillRatings,adminPlayerSkillRatings} from './runtime/player-skill-ratings.mjs';
import {accountGameRoster} from './runtime/game-rosters.mjs';
import {uploadOwnAvatar,readOwnAvatar,readRosterAvatar} from './runtime/avatars.mjs';
import {readPublicMedia} from './runtime/public-media.mjs';

// The deployed push cron ticks every minute. Other periodic jobs retain 5-minute cadence.
export const fiveMinuteCronTick=event=>Number.isFinite(event?.scheduledTime)&&Math.floor(event.scheduledTime/60000)%5===0;

// Scoped account API. Booking, payment, upload and signup routes are not exposed.
export default {
  async scheduled(event,env,ctx){
   if(env.PLAYZA_NATIVE_CRON_ENABLED!=='true')return;
   ctx.waitUntil((async()=>{
    const db=env.PLAYZA_DB.withSession('first-primary'),cadence=fiveMinuteCronTick(event);
    // Failure in one periodic task must not suppress unrelated work.
    if(cadence)try{await generateReminders(db)}catch{console.error('REMINDER_CRON_FAILED')}
    try{await dispatchPush(db,env)}catch{console.error('PUSH_CRON_FAILED')}
    if(cadence)try{await dispatchTransactionEmails(db,env)}catch{console.error('TRANSACTION_EMAIL_CRON_FAILED')}
   })());
  },
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (!await secretMatches(request.headers.get('x-playza-service-key'), env.RUNTIME_SERVICE_KEY)) return json({error:'NOT_FOUND'},404);
    const db = env.PLAYZA_DB.withSession('first-primary');
    try {
      if(path==='/internal/reminders'&&request.method==='POST'){if(env.PLAYZA_NATIVE_CRON_ENABLED!=='true'&&env.PLAYZA_REMINDER_QA_ENABLED!=='true')throw new ApiError(404,'NOT_FOUND');return json(await generateReminders(db));}
      if(path==='/public/contact'&&request.method==='POST')return json(await contactMessage(db,await readJson(request)));
      if(path==='/public/shop-photo'&&request.method==='POST'){const input=await readJson(request);return await readNativeShopPhoto(db,env.PLAYZA_FILES,input.id);}
      if(path==='/guest/shop'&&request.method==='POST'){const result=await shopOrders(db,env.PLAYZA_FILES,null,await readJson(request));return result instanceof Response?result:json(result);}
      if(path==='/guest/shop-receipt'&&request.method==='PUT')return json(await submitShopReceipt(db,env.PLAYZA_FILES,null,request));
      if(path==='/public/training-media'&&request.method==='POST')return await readTrainingMedia(db,env.PLAYZA_FILES,await readJson(request));
      if(path==='/public/academy-gallery'&&request.method==='POST'){const input=await readJson(request);const a=await db.prepare('SELECT id FROM academies WHERE id=? AND is_public=1').bind(input.academyId??'').first();if(!a)throw new ApiError(404,'NOT_FOUND');const {results}=await db.prepare('SELECT id,academy_id,photo_url,caption,created_at FROM academy_photos WHERE academy_id=? ORDER BY created_at,id LIMIT 100').bind(a.id).all();return json({rows:(await Promise.all(results.map(p=>presentAcademyGallery(p,db,env.PLAYZA_FILES)))).filter(p=>p.photo_url)});}
      if(path==='/public/venue-draft-photo'&&request.method==='PUT')return json(await uploadVenuePhoto(db,env.PLAYZA_FILES,request),201);
      if(path==='/public/venue-draft-photo'&&request.method==='POST')return await draftVenuePhoto(db,env.PLAYZA_FILES,await readJson(request));
      if(path==='/public/username'&&request.method==='POST'){const input=await readJson(request),name=input.username,ip=input.ipHash;if(typeof name!=='string'||!/^[a-z0-9_]{3,20}$/.test(name)||typeof ip!=='string'||!/^[0-9a-f]{64}$/.test(ip))throw new ApiError(400,'INVALID_USERNAME');const window=Math.floor(Date.now()/900000),r=await db.prepare('INSERT INTO playza_runtime_login_limits(bucket_key,bucket_start,attempts) VALUES(?,?,1) ON CONFLICT(bucket_key,bucket_start) DO UPDATE SET attempts=attempts+1 RETURNING attempts').bind('username:'+ip,window).first();if(r.attempts>60)throw new ApiError(429,'TOO_MANY_ATTEMPTS');const taken=await db.prepare('SELECT 1 FROM profiles WHERE lower(username)=? LIMIT 1').bind(name).first();return json({taken:!!taken});}
      if(path==='/public/venue-pool'&&request.method==='GET'){const {results}=await db.prepare("SELECT v.id,v.name,v.address,v.country,v.governorate,v.area,v.capacity,v.school_name,v.rental_hours,v.rental_cost,s.name sport_name FROM venues v LEFT JOIN sports s ON s.id=v.sport_id WHERE v.owner_profile_id IS NULL AND v.academy_id IS NULL AND v.approval_status='approved' ORDER BY v.name,v.id LIMIT 500").all();return json({venues:results});}
      if(path==='/public/details'&&request.method==='POST')return json(await publicDetails(db,env.PLAYZA_FILES,await readJson(request)));
      if(path==='/catalog/shop'&&request.method==='GET')return json(await shopCatalog(db,env.PLAYZA_FILES));
      if(path==='/public/games'&&request.method==='POST')return json(await publicGamesQuery(db,await readJson(request),env.RUNTIME_SERVICE_KEY,env.PLAYZA_FILES,env.PLAYZA_PLAYER_RATINGS_ENABLED==='true'));
      if(path==='/public/media'&&request.method==='POST')return await readPublicMedia(db,env.PLAYZA_FILES,await readJson(request));
      if(path==='/public/roster-avatar'&&request.method==='POST')return await readRosterAvatar(db,env.PLAYZA_FILES,env.RUNTIME_SERVICE_KEY,await readJson(request));
      if (path.startsWith('/catalog/') && request.method==='GET') return json(await publicCatalog(db,path.slice('/catalog/'.length),env.PLAYZA_FILES,env.RUNTIME_SERVICE_KEY));
      if (path==='/internal/payments/settle' && request.method==='POST') return json(await settlePayment(db,await readJson(request)));
      if (path==='/internal/auth/reset-send' && request.method==='POST') return json(await sendNativePasswordReset(db,env,await readJson(request)));
      if (path==='/internal/auth/reset-request' && request.method==='POST') return json(await requestPasswordReset(db,await readJson(request)));
      if (path==='/internal/auth/reset-confirm' && request.method==='POST') return json(await confirmPasswordReset(db,await readJson(request)));
      if (path==='/internal/auth/register' && request.method==='POST'){const input=await readJson(request,256*1024);return json(input.ownerMode===true&&input.academyMode===true?(()=>{throw new ApiError(400,'INVALID_SIGNUP')})():input.ownerMode===true?await registerOwner(db,env.PLAYZA_FILES,input):input.academyMode===true?await registerAcademy(db,env.PLAYZA_FILES,input):await registerMember(db,input));}
      if (path==='/internal/auth/password-account' && request.method==='POST') return json(await passwordAccount(db,await readJson(request)));
      if (path==='/internal/auth/session' && request.method==='POST') return json(await issueSession(db,await readJson(request)));
      if (path==='/internal/auth/google-session' && request.method==='POST') return json(await migratedGoogleSession(db,await readJson(request),env.GOOGLE_RECOVERY_USER_ID,env.PLAYZA_NATIVE_GOOGLE_SIGNUP_ENABLED==='true'));
      const nativeRoute=['POST /account/match-create','POST /account/match-quote','POST /account/match-rent-quote','POST /account/match-rent','POST /account/match-book','POST /account/match-pay','POST /account/match-leave','PUT /account/match-receipt','GET /account/match-receipt','GET /account/match-review','POST /account/match-review','GET /account/match-admin','POST /account/match-admin-remove','POST /account/match-admin-add','POST /account/match-cancel','POST /account/match-settings'].includes(request.method+' '+path);
      if(nativeRoute&&env.PLAYZA_NATIVE_MATCH_ENABLED==='true'&&env.PLAYZA_WALLET_PREVIEW_ENABLED==='true'){
       const session=await requireSession(db,request.headers.get('x-playza-session'));
       if(path==='/account/match-create')return json(await nativeCreateGame(db,session,await readJson(request)));
       if(path==='/account/match-quote')return json(await nativeCourtQuote(db,await readJson(request)));
       if(path==='/account/match-rent-quote')return json(await nativeRentQuote(db,session,await readJson(request)));
       if(path==='/account/match-rent')return json(await nativePayRent(db,env.PLAYZA_FILES,session,await readJson(request)));
       if(path==='/account/match-book'){const input=await readJson(request);if(input.paymentMethod==='wallet'&&env.PLAYZA_WALLET_PREVIEW_ENABLED!=='true')throw new ApiError(404,'NOT_FOUND');return json(await nativeMatchBook(db,env.PLAYZA_FILES,session,input));}
       if(path==='/account/match-pay')return json(await nativePayExistingShare(db,env.PLAYZA_FILES,session,await readJson(request)));
       if(path==='/account/match-leave')return json(await nativeMemberLeave(db,session,await readJson(request)));
       if(path==='/account/match-receipt'){
        if(!env.PLAYZA_FILES)throw new ApiError(503,'RECEIPT_STORAGE_UNAVAILABLE');
        if(request.method==='PUT')return json(await uploadReceipt(db,env.PLAYZA_FILES,session.account,request),201);
        return await downloadReceipt(db,env.PLAYZA_FILES,session.account,new URL(request.url).searchParams.get('key'));
       }
       if(path==='/account/match-review')return json(request.method==='GET'?await nativeReviewList(db,env.PLAYZA_FILES,session):await nativeReviewPayment(db,env.PLAYZA_FILES,session,await readJson(request)));
       if(path==='/account/match-admin')return json(await nativeAdminGames(db,session));
       if(path==='/account/match-admin-remove')return json(await nativeAdminRemove(db,session,await readJson(request)));
       if(path==='/account/match-admin-add')return json(await nativeAdminAdd(db,session,await readJson(request)));
       if(path==='/account/match-settings')return json(await matchSettings(db,session,await readJson(request)));
       if(path==='/account/match-cancel')return json(await nativeCancelGame(db,session,await readJson(request)));
      }
      const walletRoute=['GET /account/wallet','POST /account/wallet-book','POST /account/wallet-cancel-request','GET /account/wallet-refunds','POST /account/wallet-refund-claim','POST /account/wallet-refund','GET /account/refund-requests','GET /account/admin-refund-requests','POST /account/admin-refund-requests','PUT /account/refund-proof','GET /account/refund-proof'].includes(request.method+' '+path);
      if(walletRoute&&env.PLAYZA_WALLET_PREVIEW_ENABLED==='true') {
        const session=await requireSession(db,request.headers.get('x-playza-session'));
        if(path==='/account/wallet')return json(await walletAccount(db,session));
        if(path==='/account/wallet-book')return json(await bookWithWallet(db,session,await readJson(request)));
        if(path==='/account/wallet-cancel-request')return json(await requestCancellation(db,session,await readJson(request)));
        if(path==='/account/wallet-refunds')return json(await adminRefundCandidates(db,session));
        if(path==='/account/wallet-refund-claim')return json(await claimExternalRefund(db,session,await readJson(request)));
        if(path==='/account/wallet-refund')return json(await resolveRefund(db,session,await readJson(request)));
        if(path==='/account/refund-requests')return json(await playerRefundRequests(db,session));
        if(path==='/account/admin-refund-requests')return json(request.method==='GET'?await adminRefundRequests(db,session):await manageRefundRequest(db,session,await readJson(request)));
        if(path==='/account/refund-proof'){const query=new URL(request.url).searchParams,id=query.get('participantId');return request.method==='PUT'?json(await uploadRefundProof(db,env.PLAYZA_FILES,session,id,request),201):await readRefundProof(db,env.PLAYZA_FILES,session,id,query.get('download')==='1');}
      }
      if(path==='/account/game-chat'&&['POST','PUT'].includes(request.method)&&env.PLAYZA_NATIVE_MATCH_ENABLED==='true'){
        const session=await requireSession(db,request.headers.get('x-playza-session'));
        const result=await gameChat(db,env.PLAYZA_FILES,session,request);
        return result instanceof Response?result:json(result);
      }
      if(path==='/account/tournaments-admin'&&request.method==='POST'){const session=await requireSession(db,request.headers.get('x-playza-session'));return json(await tournamentAdmin(db,session,await readJson(request)));}
      if(path==='/account/platform-subscriptions'&&['POST','PUT'].includes(request.method)){const session=await requireSession(db,request.headers.get('x-playza-session'));if(request.method==='PUT')return json(await uploadPlatformSubscriptionReceipt(db,env.PLAYZA_FILES,session,request),201);const result=await platformSubscriptions(db,env.PLAYZA_FILES,session,await readJson(request));return result instanceof Response?result:json(result);}
      if(path==='/account/owner-rentals'&&request.method==='POST'){const session=await requireSession(db,request.headers.get('x-playza-session'));return json(await ownerRentals(db,session,await readJson(request)));}
      if(path==='/account/owner-payouts'&&request.method==='POST'){const session=await requireSession(db,request.headers.get('x-playza-session'));return json(await ownerPayouts(db,session,await readJson(request)));}
      if(path==='/account/venue-manager'&&request.method==='POST'){const session=await requireSession(db,request.headers.get('x-playza-session'));const r=await venueManager(db,env.PLAYZA_FILES,session,await readJson(request),readVerifiedRawMedia);return r instanceof Response?r:json(r);}
      if(path==='/account/academy-media'&&['POST','PUT'].includes(request.method)){const session=await requireSession(db,request.headers.get('x-playza-session'));if(request.method==='PUT')return json(await uploadAcademyAsset(db,env.PLAYZA_FILES,session,request),201);const r=await academyAssetAction(db,env.PLAYZA_FILES,session,await readJson(request),readVerifiedRawMedia);return r instanceof Response?r:json(r);}
      if(path==='/account/shop-photo'&&['POST','PUT'].includes(request.method)){const session=await requireSession(db,request.headers.get('x-playza-session'));return request.method==='PUT'?json(await uploadShopPhoto(db,env.PLAYZA_FILES,session,request),201):await adminShopPhoto(db,env.PLAYZA_FILES,session,await readJson(request));}
      if(path==='/account/shop'&&request.method==='POST'){const session=await requireSession(db,request.headers.get('x-playza-session'));const input=await readJson(request);if(input.action==='receipt')return await readShopReceipt(db,env.PLAYZA_FILES,session,input);const result=await shopOrders(db,env.PLAYZA_FILES,session,input);return result instanceof Response?result:json(result);}
      if(path==='/account/shop-receipt'&&request.method==='PUT'){const session=await requireSession(db,request.headers.get('x-playza-session'));return json(await submitShopReceipt(db,env.PLAYZA_FILES,session,request));}
      if(path==='/account/training-media'&&['POST','PUT'].includes(request.method)){const session=await requireSession(db,request.headers.get('x-playza-session'));return request.method==='PUT'?json(await uploadTrainingMedia(db,env.PLAYZA_FILES,session,request),201):await readTrainingMedia(db,env.PLAYZA_FILES,await readJson(request),session);}
      if(path==='/account/player-skill-ratings'&&request.method==='POST'){if(env.PLAYZA_PLAYER_RATINGS_ENABLED!=='true')return json({error:'PLAYER_RATINGS_DISABLED'},404);const session=await requireSession(db,request.headers.get('x-playza-session'));return json(await playerSkillRatings(db,env.PLAYZA_FILES,session,await readJson(request)));}
      if(path==='/account/admin-player-skill-ratings'&&request.method==='POST'){const session=await requireSession(db,request.headers.get('x-playza-session'));return json(await adminPlayerSkillRatings(db,session,await readJson(request)));}
      if (!['POST /account/platform-records','POST /account/admin-management','POST /account/push-broadcast','POST /account/push-registration','POST /account/academy-member','POST /account/moderation','GET /account/community','POST /account/community-avatar','POST /account/roster','POST /account/avatar-read','PUT /account/avatar','GET /session','POST /logout','POST /account/complete','GET /account/context','GET /account/games','GET /account/my-games','GET /account/my-tournaments','POST /account/family','POST /account/evaluations','POST /account/deletion-request','GET /account/upcoming-tournaments','PATCH /account/profile','POST /account/username','POST /account/notifications','POST /account/notifications-read','GET /account/game-alerts','PATCH /account/game-alerts','GET /account/academy','GET /account/member-roster','GET /account/member-session-costs','GET /account/history','GET /account/venues','GET /account/admin-stats','GET /account/admin-orders','POST /account/games/join','POST /account/games/leave','POST /account/checkout'].includes(request.method+' '+path)) return json({error:'NOT_FOUND'},404);
      const session=await requireSession(db,request.headers.get('x-playza-session'));
      if(path==='/account/platform-records'){const r=await platformRecords(db,env.PLAYZA_FILES,session,await readJson(request));return r instanceof Response?r:json(r);}
      if(path==='/account/admin-management')return json(await adminManagement(db,env.PLAYZA_FILES,session,await readJson(request,256*1024)));
      if(path==='/account/push-broadcast')return json(await queueBroadcast(db,session,await readJson(request),env));
      if(path==='/account/push-registration')return json(await pushRegistration(db,session,await readJson(request),env));
      if(path==='/account/academy-member'){const result=await academyMember(db,env.PLAYZA_FILES,session,await readJson(request,512*1024));return result instanceof Response?result:json(result);}
      if(path==='/account/moderation')return json(await communityModeration(db,session,await readJson(request)));
      if(path==='/account/community')return json(await communityMembers(db,session));
      if(path==='/account/community-avatar')return await readCommunityAvatar(db,env.PLAYZA_FILES,session,await readJson(request));
      if(path==='/account/roster')return json(await accountGameRoster(db,session,await readJson(request),env.RUNTIME_SERVICE_KEY,env.PLAYZA_PLAYER_RATINGS_ENABLED==='true'));
      if(path==='/account/avatar-read')return await readOwnAvatar(db,env.PLAYZA_FILES,session,await readJson(request));
      if(path==='/account/avatar')return json(await uploadOwnAvatar(db,env.PLAYZA_FILES,session,request),201);
      if (path==='/account/game-alerts') return json(await accountGameAlerts(db,session,request.method==='GET'?null:await readJson(request)));
      if (path==='/account/profile') return json(await updateAccountProfile(db,session,await readJson(request)));
      if (path==='/account/username') return json(await usernameAvailability(db,session,await readJson(request)));
      if (path==='/account/notifications') return json(await accountNotifications(db,session,await readJson(request)));
      if (path==='/account/notifications-read') return json(await readAccountNotifications(db,session,await readJson(request)));
      if (path==='/account/member-roster'||path==='/account/member-session-costs') {
        const view=path.endsWith('member-roster')?'member_roster':'member_session_costs';
        const {sql,params}=academyViewQuery(view,session.account.id);
        const result=await db.prepare(sql+(view==='member_roster'?' ORDER BY name,id':' ORDER BY year DESC,month DESC')).bind(...params).all();
        return json({rows:result.results});
      }
      if (path==='/account/academy') return json(await accountAcademy(db,session));
      if (path==='/account/checkout') {if(env.PLAYZA_NATIVE_MATCH_ENABLED==='true')throw new ApiError(501,'CARD_CHECKOUT_DISABLED');return json(await prepareCheckout(db,session.account,await readJson(request)));}
      if (path==='/account/games/leave') return json(env.PLAYZA_NATIVE_MATCH_ENABLED==='true'?await nativeMemberLeave(db,session,await readJson(request)):await accountFreeLeave(db,session,await readJson(request)));
      if (path==='/account/games/join') return json(await accountFreeBooking(db,session,await readJson(request)));
      if (path==='/account/admin-orders') return json(await adminOrders(db,session));
      if (path==='/account/admin-stats') return json(await adminStats(db,session));
      if (path==='/account/venues') return json(await accountVenues(db,session,env.PLAYZA_FILES));
      if (path==='/account/history') return json(await accountHistory(db,session));
      if(path==='/account/family')return json(await accountFamily(db,session,await readJson(request)));
      if(path==='/account/evaluations')return json(await accountEvaluations(db,session,await readJson(request)));
      if(path==='/account/deletion-request')return json(await requestAccountDeletion(db,session,await readJson(request)));
      if (path==='/account/my-tournaments') return json(await accountMyTournaments(db,session));
      if (path==='/account/upcoming-tournaments') return json(await accountUpcomingTournaments(db));
      if (path==='/account/my-games') return json(await accountMyGames(db,session));
      if (path==='/account/games') return json(await accountGames(db,session,env.RUNTIME_SERVICE_KEY,env.PLAYZA_FILES));
      if (path==='/account/complete') return json(await completeAccountProfile(db,session,await readJson(request)));
      if (path==='/account/context') return json(await accountContext(db,session));
      if (path==='/session') return json(await sessionDetails(db,session));
      return json(await revokeSession(db,session));
    } catch(error) {
      return error instanceof ApiError ? json({error:error.code},error.status) : json({error:'SERVICE_UNAVAILABLE'},503);
    }
  },
};

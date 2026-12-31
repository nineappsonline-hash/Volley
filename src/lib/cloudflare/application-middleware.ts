import { NextRequest,NextResponse } from 'next/server';
import { isGuestBrowsePath } from '@/lib/guest-access';
import { authDestination } from '@/lib/auth-redirect';
import { isPlatformAdmin } from '@/lib/platform-admin';
const COOKIE='__Host-playza-auth-preview';
const protectedPaths=['/dashboard','/parent','/academy-bookings','/following','/insights','/coach-ai','/leaderboard','/scouting','/onboarding','/checkout','/analytics','/academy','/complete-profile','/members','/schedule','/attendance','/costs','/reports','/profile','/teams','/coaches','/settings','/receipts','/playgrounds','/rentals','/admin','/upgrade','/events','/marketplace','/community'];
export async function updateApplicationSession(request:NextRequest){
 const path=request.nextUrl.pathname,token=request.cookies.get(COOKIE)?.value;
 const headers=new Headers(request.headers);headers.set('x-playza-path',path+request.nextUrl.search);
 const next=()=>NextResponse.next({request:{headers}});
 // API authorization is enforced by its route; OAuth cookies must not be
 // confused with the application's session, and callbacks must stay reachable.
 if(path.startsWith('/api/')||path.startsWith('/auth/'))return next();
 // Vinext can stream a missing dynamic route with a 200 status. Check the
 // exact published identifier before rendering this narrow public family.
 const publicRecord=path.match(/^\/(p|a)\/([^/]+)\/?$/);
 if(publicRecord&&(request.method==='GET'||request.method==='HEAD')){
  try{
   const q=new URL('/api/cloudflare/public-route-check',request.url);q.searchParams.set('kind',publicRecord[1]==='p'?'court':'academy');q.searchParams.set('id',decodeURIComponent(publicRecord[2]));
   const r=await fetch(q,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)});
   if(r.status===404)return new NextResponse(request.method==='HEAD'?null:'<!doctype html><html lang="en"><head><meta name="robots" content="noindex"><title>Not found | Playza</title></head><body style="font-family:system-ui;padding:3rem"><h1>Page not found · الصفحة غير موجودة</h1><p><a href="/">Playza</a> · <a href="/games">Games</a> · <a href="/book-courts">Courts</a></p></body></html>',{status:404,headers:{'content-type':'text/html; charset=utf-8','x-robots-tag':'noindex','cache-control':'private, no-store'}});
   if(!r.ok)throw new Error('PUBLIC_LOOKUP_UNAVAILABLE');
  }catch{return new NextResponse('Service temporarily unavailable',{status:503,headers:{'cache-control':'no-store'}});}
 }
 
 let session:any=null;
 if(token){
  try{
   // Keep the Worker credential and D1 gateway in Node route handlers. This
   // same-origin route is excluded above, so session verification cannot loop.
   const response=await fetch(new URL('/api/cloudflare/migrated-auth',request.url),{headers:{cookie:request.headers.get('cookie')??''},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)});
   if(response.ok)session=await response.json();
   else if(![401,403].includes(response.status))throw new Error();
  }catch(error){console.error(JSON.stringify({event:'application_auth_unavailable',kind:error instanceof Error?error.name:'unknown'}));return NextResponse.json({error:'AUTH_SERVICE_UNAVAILABLE'},{status:503,headers:{'cache-control':'no-store'}});}
 }
 const redirect=(pathname:string,query:Record<string,string>={})=>{const url=request.nextUrl.clone();url.pathname=pathname;url.search='';for(const [k,v]of Object.entries(query))url.searchParams.set(k,v);return NextResponse.redirect(url);};
 let response:NextResponse;
 if(!session&&protectedPaths.some(p=>path===p||path.startsWith(p+'/'))&&!isGuestBrowsePath(path))response=redirect('/login',{redirectedFrom:path+request.nextUrl.search});
 else if(session&&(path==='/admin'||path.startsWith('/admin/'))&&!isPlatformAdmin(session.user))response=redirect('/dashboard');
 else if(session&&(path==='/login'||path==='/signup'))response=redirect('/auth/continue',{next:authDestination(request.nextUrl.searchParams.get('redirectedFrom'))});
 else response=next();
 response.headers.set('cache-control','private, no-store');
 if(session)response.cookies.set(COOKIE,token!,{httpOnly:true,secure:true,sameSite:'lax',path:'/',maxAge:400*86400});
 else if(token)response.cookies.set(COOKIE,'',{httpOnly:true,secure:true,sameSite:'lax',path:'/',maxAge:0});
 return response;
}

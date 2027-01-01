'use client';
import { createContext,useContext,type ReactNode } from 'react';
const Context=createContext(false);
export function ApplicationBackendProvider({enabled,children}:{enabled:boolean;children:ReactNode}){return <Context.Provider value={enabled}>{children}</Context.Provider>;}
export function useCloudflareApplication(){return useContext(Context);}
// Successful mutations only; POST-based reads and failed reviews do not
// invalidate review badges. No request bodies or private data leave this client.
function changesApprovalCounts(path:string,options:RequestInit){
 if(options.method?.toUpperCase()!=="POST")return false;
 const target=path.split("?")[0];
 if(["/api/cloudflare/account/match-review","/api/cloudflare/account/match-book","/api/cloudflare/account/match-pay","/api/cloudflare/account/match-rent","/api/cloudflare/account/wallet-cancel-request","/api/cloudflare/account/wallet-refund-claim","/api/cloudflare/account/wallet-refund","/api/cloudflare/account/admin-refund-requests","/api/cloudflare/account/match-cancel"].includes(target))return true;
 if(typeof options.body!=="string")return false;
 let action:unknown;try{action=JSON.parse(options.body)?.action;}catch{return false;}
 if(typeof action!=="string")return false;
 const actions:Record<string,string[]>={
  "/api/cloudflare/account/admin-management":["review-academy-registration","create-academy"],
  "/api/cloudflare/venue-manager":["review-owner","review-venue","save","correction","delete"],
  "/api/cloudflare/subscriptions":["review","purchase"],
  "/api/cloudflare/account/academy-member":["training-payment"],
  "/api/cloudflare/shop":["review"],
  "/api/cloudflare/account/moderation":["file","resolve"],
  "/api/cloudflare/account/owner-payouts":["record-payout"],
 };
 return actions[target]?.includes(action)??false;
}
export async function applicationRequest<T>(path:string,options:RequestInit={}):Promise<T>{
 const response=await fetch(path,{...options,credentials:'same-origin',cache:'no-store'});
 const result=await response.json();if(!response.ok)throw Object.assign(new Error(result.error==='USERNAME_TAKEN'?'Username already exists':result.error??'APPLICATION_UNAVAILABLE'),{code:result.error,status:response.status});if(typeof window!=="undefined"&&changesApprovalCounts(path,options))window.dispatchEvent(new Event("playza:approval-counts-changed"));return result;
}

export async function uploadAcademyAsset(academyId:string,slot:"cover"|"logo"|"photo",file:File,caption=""){
 const form=new FormData();form.set("academyId",academyId);form.set("slot",slot);form.set("requestId",crypto.randomUUID());form.set("caption",caption);form.set("file",file);
 return applicationRequest<{id:string;url:string}>("/api/cloudflare/academy-media",{method:"PUT",body:form});
}

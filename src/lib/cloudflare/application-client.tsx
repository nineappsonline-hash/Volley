'use client';
import { createContext,useContext,type ReactNode } from 'react';
const Context=createContext(false);
export function ApplicationBackendProvider({enabled,children}:{enabled:boolean;children:ReactNode}){return <Context.Provider value={enabled}>{children}</Context.Provider>;}
export function useCloudflareApplication(){return useContext(Context);}
export async function applicationRequest<T>(path:string,options:RequestInit={}):Promise<T>{
 const response=await fetch(path,{...options,credentials:'same-origin',cache:'no-store'});
 const result=await response.json();if(!response.ok)throw Object.assign(new Error(result.error==='USERNAME_TAKEN'?'Username already exists':result.error??'APPLICATION_UNAVAILABLE'),{code:result.error,status:response.status});return result;
}

export async function uploadAcademyAsset(academyId:string,slot:"cover"|"logo"|"photo",file:File,caption=""){
 const form=new FormData();form.set("academyId",academyId);form.set("slot",slot);form.set("requestId",crypto.randomUUID());form.set("caption",caption);form.set("file",file);
 return applicationRequest<{id:string;url:string}>("/api/cloudflare/academy-media",{method:"PUT",body:form});
}

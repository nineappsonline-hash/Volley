'use client';
import {useState} from 'react';
import {useSearchParams} from 'next/navigation';
export default function CloudflarePasswordReset(){
 const params=useSearchParams(),[password,setPassword]=useState(''),[state,setState]=useState(''),[busy,setBusy]=useState(false);
 async function submit(event:React.FormEvent){event.preventDefault();setBusy(true);try{
  const response=await fetch('/api/cloudflare/password-reset/confirm',{method:'POST',credentials:'same-origin',
    headers:{'content-type':'application/json'},body:JSON.stringify({token:params.get('token'),password})});
  setState(response.ok?'Password updated. Sign in again.':'The link has expired or the request could not be completed.');
 }catch{setState('Password reset is currently unavailable.');}finally{setBusy(false);}}
 return <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-5 p-6">
 <h1 className="text-2xl font-bold">Reset Playza password</h1>
 <form className="flex flex-col gap-4" onSubmit={submit}>
 <label htmlFor="new-password">New password</label>
 <input id="new-password" className="rounded-lg border p-3" type="password" minLength={8} maxLength={72} autoComplete="new-password" required value={password} onChange={event=>setPassword(event.target.value)}/>
 <button className="rounded-lg bg-primary p-3 text-primary-foreground" disabled={busy}>Change password</button>
 </form><p role="status">{state}</p></main>;
}

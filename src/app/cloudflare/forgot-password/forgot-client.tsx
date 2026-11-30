'use client';
import {useState} from 'react';
export default function ForgotPasswordForm(){
 const [email,setEmail]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 async function submit(event:React.FormEvent){event.preventDefault();setBusy(true);try{
  const response=await fetch('/api/cloudflare/password-reset',{method:'POST',credentials:'same-origin',
   headers:{'content-type':'application/json'},body:JSON.stringify({email})});
  const body=await response.json();
  if(response.ok)setMessage('If the account exists, a password-reset link will be emailed.');
  else setMessage(body.error==='EMAIL_NOT_CONFIGURED'?'Email recovery is not configured yet. Please contact support.':'Password recovery is unavailable. Please try again.');
 }catch{setMessage('Password recovery is temporarily unavailable.');}finally{setBusy(false);}}
 return <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-5 p-6">
 <h1 className="text-2xl font-bold">Reset Playza password</h1>
 <form className="flex flex-col gap-4" onSubmit={submit}>
 <label htmlFor="email">Account email</label>
 <input id="email" className="rounded-lg border p-3" type="email" autoComplete="email" required value={email} onChange={event=>setEmail(event.target.value)}/>
 <button className="rounded-lg bg-primary p-3 text-primary-foreground" disabled={busy}>Send reset link</button>
 </form><p role="status">{message}</p></main>;
}

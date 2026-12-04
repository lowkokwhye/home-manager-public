import { useState, type FormEvent } from "react";

export default function FirstTimeSetup({onComplete}: {onComplete: (email: string) => void}) {
 const [error,setError]=useState(""),[working,setWorking]=useState(false);
 async function submit(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  const data=new FormData(event.currentTarget);
  if(data.get("password")!==data.get("confirm")){setError("Passwords do not match");return;}
  const email=String(data.get("email")||"");
  setWorking(true);setError("");
  try {
   const response=await fetch("/api/setup",{method:"POST",credentials:"same-origin",
    headers:{"Content-Type":"application/json","X-Setup-Token":String(data.get("token")||"").trim()},
    body:JSON.stringify({email,name:data.get("name"),household:data.get("household"),password:data.get("password")})});
   if(!response.ok){const result=await response.json().catch(()=>({}));throw new Error(result.error||"Could not create the household");}
   event.currentTarget?.reset();
   onComplete(email);
  } catch (e) {setError(e instanceof Error ? e.message : "Setup failed");}
  finally {setWorking(false);}
 }
 return <main className="login-page"><div className="login-wrap"><section className="login-card">
  <span className="eyebrow">HOME MANAGER</span><h1>Create your household</h1>
  <p>Use the one-time setup token configured by the person who deployed this instance.</p>
  <form onSubmit={submit}>
   <label htmlFor="setup-token">Setup token</label><input id="setup-token" name="token" type="password" autoComplete="off" required minLength={64} maxLength={64}/>
   <label htmlFor="setup-name">Your name</label><input id="setup-name" name="name" autoComplete="name" required maxLength={120}/>
   <label htmlFor="setup-household">Household name</label><input id="setup-household" name="household" required maxLength={120}/>
   <label htmlFor="setup-email">Email</label><input id="setup-email" name="email" type="email" autoComplete="username" required maxLength={254}/>
   <label htmlFor="setup-password">Password (8+ characters, upper and lower case, and a digit)</label><input id="setup-password" name="password" type="password" autoComplete="new-password" required minLength={8} maxLength={1024}/>
   <label htmlFor="setup-confirm">Confirm password</label><input id="setup-confirm" name="confirm" type="password" autoComplete="new-password" required minLength={8} maxLength={1024}/>
   {error&&<div className="error" role="alert">{error}</div>}
   <button className="submit" disabled={working} type="submit">{working?"Creating…":"Create household"}</button>
  </form>
 </section></div></main>;
}

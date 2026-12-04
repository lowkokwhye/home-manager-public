import {useEffect,useState} from 'react';
type BirthdayMember={id:number;display_name:string;date_of_birth:string|null};
type Notice={id:number;subject:string;content:string;author_name:string;pinned_at:string|null};
type Event={event_key:string;title:string;start_at:string;end_at:string;all_day:number;source_id:number;source_name:string;color:string};
const zone='Asia/Singapore';
const dayKey=(d:Date)=>new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(d);
const instant=(s:string)=>new Date(/[zZ]$|[+-]\d\d:\d\d$/.test(s)?s:s.replace(' ','T')+'Z');
const time=(s:string)=>new Intl.DateTimeFormat('en-SG',{timeZone:zone,hour:'numeric',minute:'2-digit'}).format(instant(s));
export default function Dashboard({householdId,name,userId,onNavigate}:{householdId:number;name:string;userId:number;onNavigate:(tab:string,date?:string)=>void}){
 const [birthdays,setBirthdays]=useState<BirthdayMember[]>([]);
 const [notices,setNotices]=useState<Notice[]>([]),[events,setEvents]=useState<Event[]>([]),[errors,setErrors]=useState<string[]>([]),[loading,setLoading]=useState(true);
 const today=dayKey(new Date());
 const dateLabel=new Intl.DateTimeFormat('en-SG',{timeZone:zone,weekday:'long',day:'numeric',month:'long',year:'numeric'}).format(new Date());
 const hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:zone,hour:'2-digit',hourCycle:'h23'}).format(new Date()));
 const greeting=hour<12?'Good morning':hour<18?'Good afternoon':'Good evening';
 useEffect(()=>{let live=true;setLoading(true);setErrors([]);
  const start=today+'T00:00:00+08:00',end=new Date(Date.parse(start)+86400000).toISOString();
  async function get(url:string){const r=await fetch(url,{credentials:'same-origin',cache:'no-store'});const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||'Unable to load');return d}
  Promise.allSettled([get('/api/announcements/'+householdId),get('/api/calendar/'+householdId+'/events?start='+encodeURIComponent(start)+'&end='+encodeURIComponent(end)),get('/api/households/'+householdId+'/members')]).then(results=>{
   if(!live)return;
   const failures:string[]=[];
   if(results[0].status==='fulfilled')setNotices(results[0].value.announcements.slice(0,3));else failures.push('Announcements could not be loaded');
   if(results[1].status==='fulfilled')setEvents(results[1].value.events.filter((e:Event)=>dayKey(instant(e.start_at))<=today&&dayKey(new Date(instant(e.end_at).getTime()-1))>=today).sort((a:Event,b:Event)=>Number(b.all_day)-Number(a.all_day)||instant(a.start_at).getTime()-instant(b.start_at).getTime()));else failures.push('Calendar events could not be loaded');
   if(results[2].status==='fulfilled')setBirthdays(results[2].value.members.filter((m:BirthdayMember)=>m.date_of_birth));else failures.push('Birthdays could not be loaded');
   setErrors(failures);setLoading(false);
  });return()=>{live=false};
 },[householdId,today]);
 const monthDay=today.slice(5);
 const todayBirthdays=birthdays.filter(m=>m.date_of_birth?.slice(5)===monthDay);
 return <div className="home-dashboard">
  <section className="dashboard-welcome"><span className="eyebrow">{dateLabel}</span><h2>{greeting}, {name}</h2><p>Here's what's happening at home today.</p></section>
  {todayBirthdays.length>0&&<section className="birthday-celebrations" aria-label="Today's birthdays">{todayBirthdays.map(m=><div key={m.id} className="birthday-greeting"><h3>{m.id===userId?'🎂 Happy Birthday!':"🎉 Today is "+m.display_name+"'s Birthday!"}</h3><p>{m.id===userId?'Wishing you a wonderful day!':'Send them your best wishes!'}</p></div>)}</section>}
  {errors.map(e=><p key={e} className="error" role="alert">{e}</p>)}
  <div className="dashboard-columns">
   <section className="dashboard-section"><div className="dashboard-section-heading"><h2>Announcements</h2><button onClick={()=>onNavigate('Announcements')}>View all →</button></div>
    {loading?<p>Loading announcements…</p>:notices.length?notices.map(n=><button key={n.id} className="dashboard-notice" onClick={()=>onNavigate('Announcements')}><span>{n.pinned_at?'📌 Pinned · ':''}{n.author_name}</span><strong>{n.subject}</strong><small>{n.content.length>160?n.content.slice(0,160)+'…':n.content}</small></button>):<p>No announcements yet.</p>}
   </section>
   <section className="dashboard-section"><div className="dashboard-section-heading"><h2>Today's calendar</h2><button onClick={()=>onNavigate('Calendar',today)}>Open calendar →</button></div>
    {loading?<p>Loading calendar…</p>:events.length?events.map(e=><button key={e.source_id+'|'+e.event_key} className="dashboard-event" onClick={()=>onNavigate('Calendar',today)} style={{borderLeftColor:e.color}}><strong>{e.title}</strong><small>{e.all_day?'All day':time(e.start_at)+' – '+time(e.end_at)} · {e.source_name}</small></button>):<p>No events scheduled for today.</p>}
   </section>
  </div>
  <section className="dashboard-section"><h2>Quick access</h2><div className="dashboard-quick-access">
   <button onClick={()=>onNavigate('Shopping')}><span>🛒</span><strong>Shopping List</strong></button>
   <button onClick={()=>onNavigate('Calendar',today)}><span>📅</span><strong>Calendar</strong></button>
   <button onClick={()=>onNavigate('Announcements')}><span>📣</span><strong>Announcements</strong></button>
   <button onClick={()=>onNavigate("Contacts")}><span>📇</span><strong>Important Contacts</strong></button>
   <button onClick={()=>onNavigate("Household")}><span>👨‍👩‍👧‍👦</span><strong>Household</strong></button>
   <button onClick={()=>onNavigate("How-To Guides")}><span>📖</span><strong>How-To Guides</strong></button>
  </div></section>
 </div>;
}

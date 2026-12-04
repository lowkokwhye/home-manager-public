import {useEffect,useRef,useState} from 'react';
type Source={id:number;name:string;color:string;enabled?:number};
type Event={event_key:string;title:string;start_at:string;end_at:string;all_day:number;source_id:number;source_name:string;color:string};
type Mode='Day'|'Week'|'Month';
const zone='Asia/Singapore',dayMs=86400000;
const dateKey=(d:Date)=>new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(d);
const add=(d:string,n:number)=>new Date(Date.parse(d+'T00:00:00Z')+n*dayMs).toISOString().slice(0,10);
const monday=(d:string)=>add(d,-((new Date(d+'T00:00:00Z').getUTCDay()+6)%7));
const fmt=(d:string,opts:Intl.DateTimeFormatOptions)=>new Intl.DateTimeFormat('en-SG',{timeZone:'UTC',...opts}).format(new Date(d+'T12:00:00Z'));
const instant=(d:string)=>new Date(/[zZ]$|[+-]\d\d:\d\d$/.test(d)?d:d.replace(' ','T')+'Z');
const clock=(d:string)=>new Intl.DateTimeFormat('en-SG',{timeZone:zone,hour:'numeric',minute:'2-digit'}).format(instant(d));
const mins=(d:string)=>{const p=new Intl.DateTimeFormat('en-GB',{timeZone:zone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(instant(d));return Number(p.find(x=>x.type==='hour')?.value)*60+Number(p.find(x=>x.type==='minute')?.value)};
const occurs=(e:Event,d:string)=>dateKey(instant(e.start_at))<=d&&dateKey(new Date(Math.max(0,instant(e.end_at).getTime()-1)))>=d;
const displayTime=(e:Event)=>e.all_day?'All day':clock(e.start_at)+' – '+clock(e.end_at);
const eventId=(e:Event)=>e.source_id+'|'+e.event_key;
function Popup({event,close}:{event:Event;close:()=>void}){
 const ref=useRef<HTMLButtonElement>(null);
 useEffect(()=>{ref.current?.focus();const onKey=(e:KeyboardEvent)=>{if(e.key==='Escape')close()};window.addEventListener('keydown',onKey);return()=>window.removeEventListener('keydown',onKey)},[close]);
 const from=dateKey(instant(event.start_at)),to=dateKey(new Date(Math.max(0,instant(event.end_at).getTime()-1)));
 return <div className="calendar-overlay" onMouseDown={e=>{if(e.target===e.currentTarget)close()}}><section className="calendar-popup" role="dialog" aria-modal="true" aria-label="Event details"><button ref={ref} className="calendar-popup-close" onClick={close} aria-label="Close event">×</button><h3><span className="calendar-dot" style={{background:event.color}}/> {event.title}</h3><p>{fmt(from,{weekday:'long',day:'numeric',month:'long',year:'numeric'})}{to!==from?' – '+fmt(to,{weekday:'long',day:'numeric',month:'long',year:'numeric'}):''}</p><p>{displayTime(event)}</p><small>{event.source_name} · Read-only</small></section></div>;
}
function TimeGrid({days,events,onEvent}:{days:string[];events:Event[];onEvent:(e:Event)=>void}){
 const scroll=useRef<HTMLDivElement>(null);
 useEffect(()=>{if(scroll.current)scroll.current.scrollTop=7*56},[days.length]);
 const allDay=events.filter(e=>e.all_day&&days.some(d=>occurs(e,d)));
 return <div className={"calendar-time-wrapper "+(days.length===1?"calendar-time-single":"")}><div className="calendar-time-header"><span className="calendar-time-label">All day</span>{days.map(d=><div key={d}><strong>{fmt(d,{weekday:'short',day:'numeric'})}</strong>{allDay.filter(e=>occurs(e,d)).map(e=><button key={eventId(e)} className="calendar-all-day-event" style={{borderLeftColor:e.color}} onClick={()=>onEvent(e)}>{e.title}</button>)}</div>)}</div><div className="calendar-time-scroll" ref={scroll}><div className="calendar-time-body"><div className="calendar-hours">{Array.from({length:24},(_,i)=><span key={i} style={{top:i*56}}>{String(i).padStart(2,'0')}:00</span>)}</div>{days.map(d=>{const blocks=events.filter(e=>!e.all_day&&occurs(e,d)).map(e=>{const start=dateKey(instant(e.start_at))<d?0:mins(e.start_at);const end=dateKey(instant(e.end_at))>d?1440:mins(e.end_at);return {event:e,start,end:Math.max(start+15,end)}}).sort((a,b)=>a.start-b.start||a.end-b.end);const lanes:{end:number}[]=[];const placed=blocks.map(b=>{let lane=lanes.findIndex(x=>x.end<=b.start);if(lane<0){lane=lanes.length;lanes.push({end:b.end})}else lanes[lane].end=b.end;return {...b,lane}});return <div className="calendar-time-column" key={d}>{placed.map(b=><button key={eventId(b.event)} className="calendar-time-event" style={{top:b.start/60*56,height:Math.max(20,(b.end-b.start)/60*56-2),left:(b.lane/lanes.length*100)+'%',width:(100/lanes.length)+'%',background:b.event.color}} onClick={()=>onEvent(b.event)} title={b.event.title}><strong>{b.event.title}</strong><small>{clock(b.event.start_at)}</small></button>)}</div>})}</div></div></div>;
}
export default function CalendarView({householdId,initialDate}:{householdId:number;initialDate?:string}){
 const today=dateKey(new Date());
 const [mode,setMode]=useState<Mode>(initialDate?'Day':'Month'),[selected,setSelected]=useState(initialDate||today),[sources,setSources]=useState<Source[]>([]),[events,setEvents]=useState<Event[]>([]),[hidden,setHidden]=useState<number[]>([]),[error,setError]=useState(''),[loading,setLoading]=useState(false),[popup,setPopup]=useState<Event|null>(null);
 const [year,month]=selected.split('-').map(Number);
 const firstMonth=new Date(Date.UTC(year,month-1,1)).toISOString().slice(0,10);
 const lastMonth=add(new Date(Date.UTC(year,month,1)).toISOString().slice(0,10),-1);
 const first=mode==='Month'?monday(firstMonth):mode==='Week'?monday(selected):selected;
 const last=mode==='Month'?add(monday(lastMonth),6):mode==='Week'?add(first,6):selected;
 const days=Array.from({length:Math.round((Date.parse(last)-Date.parse(first))/dayMs)+1},(_,i)=>add(first,i));
 useEffect(()=>{let live=true;const base='/api/calendar/'+householdId;setLoading(true);
  const start=add(first,-1)+'T00:00:00Z',end=add(last,2)+'T00:00:00Z';
  Promise.all([fetch(base+'/sources',{cache:'no-store'}),fetch(base+'/events?start='+encodeURIComponent(start)+'&end='+encodeURIComponent(end),{cache:'no-store'})]).then(async([a,b])=>{const s=await a.json(),e=await b.json();if(!a.ok||!b.ok)throw Error(s.error||e.error||'Unable to load calendar');return{s,e}}).then(({s,e})=>{if(live){setSources(s.sources.filter((x:Source)=>x.enabled===undefined||x.enabled));setEvents(e.events);setError('')}}).catch(e=>{if(live)setError(e.message)}).finally(()=>{if(live)setLoading(false)});return()=>{live=false};
 },[householdId,first,last]);
 const visible=events.filter(e=>!hidden.includes(e.source_id));
 const forDay=(d:string)=>visible.filter(e=>occurs(e,d)).sort((a,b)=>Number(b.all_day)-Number(a.all_day)||instant(a.start_at).getTime()-instant(b.start_at).getTime());
 function navigate(n:number){if(mode==='Month')setSelected(new Date(Date.UTC(year,month-1+n,Math.min(Number(selected.slice(8)),28))).toISOString().slice(0,10));else setSelected(add(selected,n*(mode==='Week'?7:1)))}
 const agenda=forDay(selected);
 return <div className="calendar-view"><div className="calendar-toolbar"><div className="calendar-date-nav"><button onClick={()=>navigate(-1)} aria-label="Previous period">‹</button><strong>{mode==='Month'?fmt(firstMonth,{month:'long',year:'numeric'}):mode==='Week'?fmt(first,{day:'numeric',month:'short'})+' – '+fmt(last,{day:'numeric',month:'short',year:'numeric'}):fmt(selected,{weekday:'long',day:'numeric',month:'long'})}</strong><button onClick={()=>navigate(1)} aria-label="Next period">›</button><button onClick={()=>setSelected(dateKey(new Date()))}>Today</button></div><div className="calendar-modes">{(['Day','Week','Month'] as Mode[]).map(m=><button key={m} className={mode===m?'active':''} aria-pressed={mode===m} onClick={()=>setMode(m)}>{m}</button>)}</div></div>
 <div className="calendar-filters" aria-label="Calendar filters">{sources.map(s=><button key={s.id} className={hidden.includes(s.id)?'muted':''} aria-pressed={!hidden.includes(s.id)} onClick={()=>setHidden(h=>h.includes(s.id)?h.filter(x=>x!==s.id):[...h,s.id])}><span className="calendar-dot" style={{background:s.color}}/>{s.name}{!hidden.includes(s.id)?' ✓':''}</button>)}</div>
 {error&&<p className="error" role="alert">{error}</p>}{loading&&<p role="status">Loading events…</p>}{!loading&&!error&&!sources.length&&<p>No calendars configured yet.</p>}
 {mode==='Month'&&<div className="calendar-grid"><div className="calendar-weekdays">{['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(d=><span key={d}>{d}</span>)}</div><div className="calendar-days">{days.map(d=>{const es=forDay(d);const unique=[...new Set(es.map(e=>e.source_id))].slice(0,3);return <button key={d} className={'calendar-day '+(d===selected?'chosen ':'')+(d===today?'today ':'')+(d.slice(0,7)!==firstMonth.slice(0,7)?'outside':'')} onClick={()=>setSelected(d)} aria-label={fmt(d,{weekday:'long',day:'numeric',month:'long'})+', '+es.length+' events'}><span>{Number(d.slice(8))}</span><span className="calendar-dots">{unique.map(id=><span key={id} className="calendar-dot" style={{background:sources.find(s=>s.id===id)?.color}}/>)}</span><span className="calendar-desktop-events">{es.slice(0,3).map(e=><span key={eventId(e)} style={{borderLeftColor:e.color}}>{e.title}</span>)}{es.length>3&&<small>+{es.length-3} more</small>}</span></button>})}</div></div>}
 {mode==='Week'&&<div className="calendar-mobile-week"><div className="calendar-weekdays">{['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(d=><span key={d}>{d}</span>)}</div><div className="calendar-days">{days.map(d=><button key={d} className={'calendar-day '+(d===selected?'chosen ':'')+(d===today?'today':'')} onClick={()=>setSelected(d)}><span>{Number(d.slice(8))}</span><span className="calendar-dots">{[...new Set(forDay(d).map(e=>e.source_id))].slice(0,3).map(id=><span key={id} className="calendar-dot" style={{background:sources.find(s=>s.id===id)?.color}}/>)}</span></button>)}</div></div>}
 {mode!=='Month'&&<div className="calendar-desktop-time"><TimeGrid days={mode==='Week'?days:[selected]} events={visible} onEvent={setPopup}/></div>}
 <section className={'calendar-agenda '+(mode==='Month'?'':'calendar-mobile-agenda')}><h3>{fmt(selected,{weekday:'long',day:'numeric',month:'long',year:'numeric'})}</h3>{agenda.length?agenda.map(e=><button key={eventId(e)} className="calendar-agenda-item" style={{borderLeftColor:e.color}} onClick={()=>setPopup(e)}><strong>{e.title}</strong><small>{displayTime(e)} · {e.source_name}</small></button>):<p>No events for this day.</p>}</section>{popup&&<Popup event={popup} close={()=>setPopup(null)}/>}</div>;
}

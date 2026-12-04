import {useEffect,useState,type FormEvent} from 'react';
type Contact={id:number;name:string;relationship:string;mobile_phone:string|null;home_office_phone:string|null;email:string|null};
type Member=Contact&{role:string};
const empty={name:'',relationship:'',mobile_phone:'',home_office_phone:'',email:''};
function Icon({kind}:{kind:'call'|'whatsapp'|'email'}){
 if(kind==='call')return <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M22 16.92v3a2 2 0 0 1-2.18 2A19.79 19.79 0 0 1 3.09 5.18 2 2 0 0 1 5.08 3h3a2 2 0 0 1 2 1.72c.12.96.35 1.91.69 2.81a2 2 0 0 1-.45 2.11L9.05 10.9a16 16 0 0 0 4.05 4.05l1.26-1.27a2 2 0 0 1 2.11-.45c.9.34 1.85.57 2.81.69A2 2 0 0 1 22 16.92Z"/></svg>;
 if(kind==='email')return <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 7L2 7"/></svg>;
 return <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20.5 11.5a8.5 8.5 0 0 1-12.4 7.5L3 20l1.1-5.1A8.5 8.5 0 1 1 20.5 11.5Z"/><path d="M8.4 8.3c.3-.4.7-.3 1 0l1.2 1.5-.6 1c.7 1.4 1.7 2.4 3.1 3.1l1-.6 1.5 1.2c.3.3.4.7 0 1-1.3 1.3-3.6.4-5.5-1.5s-2.8-4.2-1.7-5.7Z"/></svg>;
}
function phoneHref(phone:string){return 'tel:'+phone.replace(/[^+0-9]/g,'')}
function waHref(phone:string){return 'https://wa.me/'+phone.replace(/\D/g,'')}
function ContactCard({contact,admin,onEdit,onDelete}:{contact:Contact;admin:boolean;onEdit?:()=>void;onDelete?:()=>void}){
 const mobile=contact.mobile_phone?.trim(),home=contact.home_office_phone?.trim(),email=contact.email?.trim();
 return <article className="contact-card"><h3>{contact.name}</h3><p className="contact-relationship">{contact.relationship}</p>
 {mobile&&<div className="contact-detail"><span>{mobile}</span><div className="contact-links"><a href={phoneHref(mobile)} aria-label={'Call '+contact.name+' mobile'} title="Call"><Icon kind="call"/></a><a href={waHref(mobile)} target="_blank" rel="noopener noreferrer" aria-label={'WhatsApp '+contact.name} title="WhatsApp"><Icon kind="whatsapp"/></a></div></div>}
 {home&&<div className="contact-detail"><span>{home}</span><div className="contact-links"><a href={phoneHref(home)} aria-label={'Call '+contact.name+' home or office'} title="Call"><Icon kind="call"/></a></div></div>}
 {email&&<div className="contact-detail"><span>{email}</span><div className="contact-links"><a href={'mailto:'+email} aria-label={'Email '+contact.name} title="Email"><Icon kind="email"/></a></div></div>}
 {admin&&onEdit&&<div className="contact-manage"><button type="button" className="secondary-button" onClick={onEdit}>Edit</button>{onDelete&&<button type="button" className="secondary-button" onClick={onDelete}>Delete</button>}</div>}
 </article>;
}
export default function ImportantContacts({householdId,role}:{householdId:number;role:string}){
 const [members,setMembers]=useState<Member[]>([]),[contacts,setContacts]=useState<Contact[]>([]);
 const [error,setError]=useState(''),[busy,setBusy]=useState(false),[editing,setEditing]=useState<number|null>(null),[showForm,setShowForm]=useState(false);
 const [form,setForm]=useState({...empty});
 async function load(){const r=await fetch('/api/contacts/'+householdId,{credentials:'same-origin',cache:'no-store'});if(!r.ok)throw Error('Unable to load contacts');const d=await r.json();setMembers(d.members);setContacts(d.contacts)}
 useEffect(()=>{let active=true;fetch('/api/contacts/'+householdId,{credentials:'same-origin',cache:'no-store'}).then(r=>{if(!r.ok)throw Error('Unable to load contacts');return r.json()}).then(d=>{if(active){setMembers(d.members);setContacts(d.contacts)}}).catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[householdId]);
 function edit(c:Contact){setEditing(c.id);setForm({name:c.name,relationship:c.relationship,mobile_phone:c.mobile_phone||'',home_office_phone:c.home_office_phone||'',email:c.email||''});setShowForm(true);setError('')}
 async function save(e:FormEvent){e.preventDefault();setBusy(true);setError('');try{const r=await fetch('/api/contacts/'+householdId+(editing!==null?'/'+editing:''),{method:editing!==null?'PUT':'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(form)});if(!r.ok){const d=await r.json().catch(()=>({}));throw Error(d.error||'Unable to save contact')}await load();setShowForm(false);setEditing(null);setForm({...empty})}catch(e){setError(e instanceof Error?e.message:'Save failed')}finally{setBusy(false)}}
 async function remove(c:Contact){if(!window.confirm('Delete '+c.name+'?'))return;setBusy(true);setError('');try{const r=await fetch('/api/contacts/'+householdId+'/'+c.id,{method:'DELETE',credentials:'same-origin'});if(!r.ok)throw Error('Unable to delete contact');await load()}catch(e){setError(e instanceof Error?e.message:'Delete failed')}finally{setBusy(false)}}
 return <div className="important-contacts">{error&&<p className="error" role="alert">{error}</p>}
 <div className="contacts-heading"><h2>Household members</h2><p>Members appear first. Contact email comes from their account.</p></div>
 <div className="contacts-grid">{members.map(m=><ContactCard key={'m'+m.id} contact={m} admin={false}/>)}</div>
 <div className="contacts-heading"><h2>Other important contacts</h2>{role==='admin'&&<button className="submit" type="button" onClick={()=>{setEditing(null);setForm({...empty});setShowForm(true);setError('')}}>Add contact</button>}</div>
 {showForm&&role==='admin'&&<form className="contact-form" onSubmit={save}><h3>{editing===null?'Add contact':'Edit contact'}</h3>
 {([['name','Name *'],['relationship','Relationship *'],['mobile_phone','Mobile phone'],['home_office_phone','Home / Office phone'],['email','Email address']] as const).map(([field,label])=><label key={field}>{label}<input type={field==='email'?'email':field.includes('phone')?'tel':'text'} required={field==='name'||field==='relationship'} maxLength={field==='email'?254:field.includes('phone')?40:120} value={form[field]} onChange={e=>setForm(p=>({...p,[field]:e.target.value}))}/></label>)}
 <div className="contact-manage"><button type="submit" className="submit" disabled={busy}>{busy?'Saving…':'Save contact'}</button><button type="button" className="secondary-button" onClick={()=>setShowForm(false)}>Cancel</button></div></form>}
 <div className="contacts-grid">{contacts.map(c=><ContactCard key={'c'+c.id} contact={c} admin={role==='admin'} onEdit={()=>edit(c)} onDelete={()=>remove(c)}/>)}</div>
 {!contacts.length&&<p className="contact-empty">No other important contacts yet.</p>}
 </div>;
}

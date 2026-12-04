import {useEffect,useState,type FormEvent,type ChangeEvent} from 'react';
type Notice={id:number;subject:string;content:string;author_id:number;author_name:string;created_at:string;pinned_at:string|null};
export default function Announcements({householdId,role,userId}:{householdId:number;role:string;userId:number}){
 const [items,setItems]=useState<Notice[]>([]),[subject,setSubject]=useState(''),[content,setContent]=useState(''),[editing,setEditing]=useState<number|null>(null),[error,setError]=useState(''),[deleted,setDeleted]=useState<Notice[]>([]),[showDeleted,setShowDeleted]=useState(false);
 const base='/api/announcements/'+householdId;
 async function api(path:string,method='GET',body?:object){const r=await fetch(path,{method,credentials:'same-origin',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||'Request failed');return d}
 async function load(){setItems((await api(base)).announcements)}
 useEffect(()=>{void load().catch(e=>setError(e.message))},[base]);
 async function act(fn:()=>Promise<unknown>){setError('');try{await fn();await load();if(showDeleted)setDeleted((await api(base+'/recently-deleted')).announcements)}catch(e){setError(e instanceof Error?e.message:'Request failed')}}
 function clear(){setEditing(null);setSubject('');setContent('')}
 function save(e:FormEvent){e.preventDefault();void act(async()=>{await api(editing===null?base:base+'/'+editing,editing===null?'POST':'PATCH',{subject,content});clear()})}
 return <div className="announcements">
  {error&&<p className="error" role="alert">{error}</p>}
  {role==='admin'&&<form className="member-form announcement-compose" onSubmit={save}><h3>{editing===null?'New announcement':'Edit announcement'}</h3><label>Subject (120 characters)</label><input required maxLength={120} value={subject} onChange={e=>setSubject(e.target.value)}/><label>Content (5,000 characters)</label><textarea required maxLength={5000} rows={5} value={content} onChange={e=>setContent(e.target.value)}/><div className="announcement-actions"><button className="submit" type="submit">{editing===null?'Publish':'Save changes'}</button>{editing!==null&&<button type="button" onClick={clear}>Cancel</button>}</div></form>}
  {role==='admin'&&<button className="secondary-button" onClick={()=>void act(async()=>{setShowDeleted(!showDeleted);if(!showDeleted)setDeleted((await api(base+'/recently-deleted')).announcements)})}>{showDeleted?'Hide recently deleted':'Recently deleted'}</button>}
  {showDeleted&&<section><h3>Recently deleted</h3>{deleted.map(n=><article key={n.id} className="announcement-card"><strong>{n.subject}</strong> <button onClick={()=>void act(()=>api(base+'/'+n.id+'/restore','POST'))}>Restore</button></article>)}</section>}
  {items.length===0&&<p>No announcements yet.</p>}
  {items.map(n=><article className="announcement-card" key={n.id}>
   <div className="announcement-meta">{n.pinned_at?'📌 Pinned · ':''}{n.author_name} · {new Date(n.created_at).toLocaleString()}</div>
   <h3>{n.subject}</h3><p className="announcement-body">{n.content}</p>
   <div className="announcement-actions">
    {role==='admin'&&<button onClick={()=>void act(()=>api(base+'/'+n.id+'/pin',n.pinned_at?'DELETE':'POST'))}>{n.pinned_at?'Unpin':'Pin'}</button>}
    {role==='admin'&&n.author_id===userId&&<button onClick={()=>{setEditing(n.id);setSubject(n.subject);setContent(n.content);window.scrollTo({top:0,behavior:'smooth'})}}>Edit</button>}
    {role==='admin'&&<button onClick={()=>{if(window.confirm('Move this announcement to Recently Deleted?'))void act(()=>api(base+'/'+n.id,'DELETE'))}}>Delete</button>}
   </div>
   <NoticeAttachments base={base+'/'+n.id} canEdit={role==='admin'&&n.author_id===userId}/><NoticeInteractions base={base+'/'+n.id} userId={userId} isAdmin={role==='admin'}/>
  </article>)}
 </div>;
}
type Comment={id:number;content:string;author_name:string;author_id:number;created_at:string;updated_at:string};
const reactionTypes=[{id:'like',icon:'👍',label:'Like'},{id:'love',icon:'❤️',label:'Love'},{id:'haha',icon:'😂',label:'Haha'},{id:'wow',icon:'😮',label:'Wow'},{id:'sad',icon:'😢',label:'Sad'},{id:'angry',icon:'😠',label:'Angry'}];
function NoticeInteractions({base,userId,isAdmin}:{base:string;userId:number;isAdmin:boolean}){
 const [comments,setComments]=useState<Comment[]>([]),[message,setMessage]=useState(''),[mine,setMine]=useState<string|null>(null),[counts,setCounts]=useState<Record<string,number>>({}),[editId,setEditId]=useState<number|null>(null),[editText,setEditText]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function call(url:string,method='GET',body?:object){
  const r=await fetch(url,{method,credentials:'same-origin',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
  if(!r.ok){const d=await r.json().catch(()=>({}));throw Error(d.error||'Request failed')}
  return r.status===204?{}:r.json();
 }
 async function refresh(){const [c,r]=await Promise.all([call(base+'/comments'),call(base+'/reactions')]);setComments(c.comments);setCounts(r.counts);setMine(r.mine)}
 useEffect(()=>{let live=true;Promise.all([call(base+'/comments'),call(base+'/reactions')]).then(([c,r])=>{if(live){setComments(c.comments);setCounts(r.counts);setMine(r.mine)}}).catch(e=>{if(live)setError(e.message)});return()=>{live=false}},[base]);
 async function act(action:()=>Promise<unknown>){setBusy(true);setError('');try{await action();await refresh()}catch(e){setError(e instanceof Error?e.message:'Request failed')}finally{setBusy(false)}}
 function updateReaction(id:string){void act(()=>call(base+'/reaction',mine===id?'DELETE':'PUT',mine===id?undefined:{reaction:id}))}
 function submitComment(e:FormEvent){e.preventDefault();void act(async()=>{await call(base+'/comments','POST',{content:message});setMessage('')})}
 function saveEdit(e:FormEvent){e.preventDefault();void act(async()=>{await call(base+'/comments/'+editId,'PATCH',{content:editText});setEditId(null);setEditText('')})}
 return <div className="announcement-interactions">
  <div className="announcement-reactions" aria-label="Reactions">{reactionTypes.map(r=><button type="button" key={r.id} disabled={busy} aria-label={r.label} aria-pressed={mine===r.id} title={r.label} onClick={()=>updateReaction(r.id)}><span>{r.icon}</span><small>{counts[r.id]||0}</small></button>)}</div>
  <div className="announcement-comments"><h4>Comments ({comments.length})</h4>{comments.map(comment=><div className="announcement-comment" key={comment.id}>
   <div><strong>{comment.author_name}</strong>{new Date(comment.updated_at).getTime()>new Date(comment.created_at).getTime()+1000&&<small> · Edited</small>}</div>
   {editId===comment.id?<form onSubmit={saveEdit}><input aria-label="Edit comment" required maxLength={1000} value={editText} onChange={e=>setEditText(e.target.value)}/><button disabled={busy}>Save</button><button type="button" onClick={()=>setEditId(null)}>Cancel</button></form>:<p>{comment.content}</p>}
   <div className="announcement-comment-actions">{comment.author_id===userId&&<button disabled={busy} onClick={()=>{setEditId(comment.id);setEditText(comment.content)}}>Edit</button>}{(comment.author_id===userId||isAdmin)&&<button disabled={busy} onClick={()=>{if(window.confirm('Delete this comment?'))void act(()=>call(base+'/comments/'+comment.id,'DELETE'))}}>Delete</button>}</div>
  </div>)}</div>
  <form onSubmit={submitComment}><input aria-label="Write a comment" placeholder="Write a comment…" maxLength={1000} required value={message} onChange={e=>setMessage(e.target.value)}/><button type="submit" disabled={busy}>Comment</button></form>
  {error&&<p className="error" role="alert">{error}</p>}
 </div>;
}

type Attachment={id:number;original_name:string;mime_type:string;byte_size:number;is_image:number};
function NoticeAttachments({base,canEdit}:{base:string;canEdit:boolean}){
 const [items,setItems]=useState<Attachment[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 async function refresh(){const r=await fetch(base+'/attachments',{credentials:'same-origin'});if(!r.ok)throw Error('Unable to load attachments');setItems((await r.json()).attachments)}
 useEffect(()=>{void refresh().catch(e=>setError(e.message))},[base]);
 async function upload(e:ChangeEvent<HTMLInputElement>){
  const files=Array.from(e.target.files||[]);e.target.value='';setError('');
  if(files.length+items.length>5){setError('Maximum five attachments');return}
  if(files.some(f=>f.size>10*1024*1024)||files.reduce((s,f)=>s+f.size,items.reduce((s,a)=>s+a.byte_size,0))>30*1024*1024){setError('File size limit exceeded');return}
  setBusy(true);
  try{
   for(const file of files){
    const r=await fetch(base+'/attachments',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/octet-stream','X-File-Name':encodeURIComponent(file.name)},body:file});
    if(!r.ok){const d=await r.json().catch(()=>({}));throw Error(d.error||'Upload failed')}
   }
   await refresh();
  }catch(e){setError(e instanceof Error?e.message:'Upload failed');await refresh().catch(()=>{})}finally{setBusy(false)}
 }
 async function remove(id:number){if(!window.confirm('Remove this attachment?'))return;const r=await fetch(base+'/attachments/'+id,{method:'DELETE',credentials:'same-origin'});if(!r.ok){setError('Unable to remove attachment');return}await refresh()}
 return <div className="announcement-attachments">
  {items.filter(a=>a.is_image).length>0&&<div className="announcement-gallery">{items.filter(a=>a.is_image).map(a=><a key={a.id} href={base+'/attachments/'+a.id} target="_blank" rel="noreferrer"><img src={base+'/attachments/'+a.id} alt={a.original_name} loading="lazy"/></a>)}</div>}
  {items.filter(a=>!a.is_image).map(a=><div className="announcement-file" key={a.id}><a href={base+'/attachments/'+a.id}>📎 {a.original_name}</a> <small>({(a.byte_size/1024/1024).toFixed(1)} MB)</small>{canEdit&&<button onClick={()=>void remove(a.id)}>Remove</button>}</div>)}
  {canEdit&&items.length<5&&<label className="announcement-upload">Attach files or pictures <input type="file" multiple disabled={busy} accept=".pdf,.docx,.xlsx,.pptx,.txt,.jpg,.jpeg,.png,.webp,.gif" onChange={e=>void upload(e)}/></label>}
  {canEdit&&items.filter(a=>a.is_image).map(a=><button key={a.id} onClick={()=>void remove(a.id)}>Remove {a.original_name}</button>)}
  {error&&<p className="error" role="alert">{error}</p>}
 </div>;
}

import {useCallback,useEffect,useState,type FormEvent} from 'react';
type Grocery={id:number;catalog_id:number;item_name:string;quantity:string;notes:string|null;is_bought:number;bought_on:string|null;last_purchased_on:string|null};
type Catalog={id:number;item_name:string;last_purchased_on:string|null;is_common:number;default_quantity:string|null};
const displayDate=(date:string|null)=>date?new Date(date.slice(0,10)+'T12:00:00').toLocaleDateString('en-SG',{day:'numeric',month:'short',year:'numeric'}):'Never';
export default function ShoppingList({householdId}:{householdId:number}){
 const base='/api/shopping/'+householdId;
 const [items,setItems]=useState<Grocery[]>([]),[catalog,setCatalog]=useState<Catalog[]>([]);
 const [view,setView]=useState<'list'|'common'>('list'),[name,setName]=useState(''),[quantity,setQuantity]=useState(''),[notes,setNotes]=useState('');
 const [commonName,setCommonName]=useState(''),[commonQty,setCommonQty]=useState('');
 const [editing,setEditing]=useState<number|null>(null),[editQty,setEditQty]=useState(''),[editNotes,setEditNotes]=useState('');
 const [commonEditing,setCommonEditing]=useState<number|null>(null),[commonEditName,setCommonEditName]=useState(''),[commonEditQty,setCommonEditQty]=useState('');
 const [duplicate,setDuplicate]=useState<{id:number;name:string;quantity:string;notes:string}|null>(null);
 const [error,setError]=useState(''),[busy,setBusy]=useState(false),[showSuggestions,setShowSuggestions]=useState(false);
 const load=useCallback(async()=>{
  const [a,b]=await Promise.all([fetch(base+'/items',{cache:'no-store'}),fetch(base+'/catalog',{cache:'no-store'})]);
  if(!a.ok||!b.ok)throw Error('Unable to load shopping list');
  const [list,options]=await Promise.all([a.json(),b.json()]);setItems(list.items);setCatalog(options.items);
 },[base]);
 useEffect(()=>{let active=true;load().catch(e=>{if(active)setError(e.message)});
  const serverless=import.meta.env.VITE_HM_SERVERLESS==='1';
  const events=serverless?null:new EventSource(base+'/events');
  if(events){
   events.addEventListener('changed',()=>{if(active)load().catch(e=>setError(e.message))});
   events.onerror=()=>{if(active)setError('Live connection interrupted. Reconnecting automatically.')};
   events.onopen=()=>{if(active)setError('')};
  }
  const timer=serverless?window.setInterval(()=>{if(active&&document.visibilityState==='visible')load().catch(()=>{})},10_000):undefined;
  const onVisible=()=>{if(document.visibilityState==='visible')load().catch(()=>{})};
  document.addEventListener('visibilitychange',onVisible);
  return()=>{active=false;events?.close();window.clearInterval(timer);document.removeEventListener('visibilitychange',onVisible)}
 },[base,load]);
 async function request(path:string,method:string,body?:object){
  const response=await fetch(base+path,{method,headers:body?{'Content-Type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined});
  if(!response.ok){const detail=await response.json().catch(()=>({}));const e=Error(detail.error||'Request failed') as Error & {detail?:any;status?:number};e.detail=detail;e.status=response.status;throw e}
  return response.status===204?null:response.json();
 }
 async function action(task:()=>Promise<unknown>){setBusy(true);setError('');try{await task();await load()}catch(e){setError(e instanceof Error?e.message:'Unable to save changes')}finally{setBusy(false)}}
 async function addItem(itemName:string,qty:string,note:string=''){
  if(!itemName.trim())return;
  setBusy(true);setError('');setDuplicate(null);
  try{
   await request('/items','POST',{item_name:itemName.trim(),quantity:qty.trim()||'1',notes:note.trim()||null});
   setName('');setQuantity('');setNotes('');setShowSuggestions(false);await load();
  }catch(e){
   const err=e as Error & {status?:number;detail?:{existing_id?:number;existing_quantity?:string}};
   if(err.status===409&&err.detail?.existing_id)setDuplicate({id:err.detail.existing_id,name:itemName,quantity:qty.trim()||'1',notes:note});
   else setError(err.message);
  }finally{setBusy(false)}
 }
 function chooseSuggestion(c:Catalog){setName(c.item_name);setQuantity(c.default_quantity||'1');setShowSuggestions(false)}
 const suggestions=name.trim()?catalog.filter(c=>c.item_name.toLowerCase().includes(name.trim().toLowerCase())).slice(0,6):[];
 const completed=items.filter(i=>i.is_bought).length;
 return <div className="shopping">
  <div className="shopping-tabs"><button className={view==='list'?'selected':''} onClick={()=>setView('list')}>Shopping List</button><button className={view==='common'?'selected':''} onClick={()=>setView('common')}>Common Items</button></div>
  {error&&<p className="error" role="alert">{error}</p>}
  {view==='list'?<>
   <div className="shopping-heading"><div><h3>Grocery list</h3><small>{completed} of {items.length} bought · Shared with your household</small></div>{completed>0&&<button className="secondary-button" disabled={busy} onClick={()=>{if(window.confirm('Clear all bought items? Purchase dates will be saved.'))void action(()=>request('/clear-bought','POST'))}}>Clear bought</button>}</div>
   <div className="shopping-progress"><div style={{width:items.length?completed/items.length*100+'%':'0%'}}/></div>
   <form className="shopping-add" onSubmit={e=>{e.preventDefault();void addItem(name,quantity,notes)}}>
    <label htmlFor="shopping-name">Add grocery</label>
    <input id="shopping-name" placeholder="e.g. Milk" maxLength={160} required autoComplete="off" value={name} onChange={e=>{setName(e.target.value);setShowSuggestions(true)}} onFocus={()=>setShowSuggestions(true)}/>
    {showSuggestions&&suggestions.length>0&&<div className="shopping-suggestions" aria-label="Previous groceries">{suggestions.map(c=><button type="button" key={c.id} onClick={()=>chooseSuggestion(c)}>{c.item_name}<small>{c.last_purchased_on?'Last bought '+displayDate(c.last_purchased_on):'Common item'}</small></button>)}</div>}
    <div className="shopping-add-row"><input aria-label="Quantity" placeholder="Quantity, e.g. 2 cartons" maxLength={80} value={quantity} onChange={e=>setQuantity(e.target.value)}/><button className="submit" disabled={busy}>+ Add</button></div>
    <input aria-label="Optional notes" placeholder="Notes (optional)" maxLength={500} value={notes} onChange={e=>setNotes(e.target.value)}/>
   </form>
   {duplicate&&<div className="shopping-duplicate" role="alert"><strong>{duplicate.name} is already on the list.</strong><p>Update its quantity to {duplicate.quantity} instead?</p><div className="shopping-actions"><button className="submit" disabled={busy} onClick={()=>void action(async()=>{await request('/items/'+duplicate.id,'PATCH',{quantity:duplicate.quantity,notes:duplicate.notes||null});setDuplicate(null);setName('');setQuantity('');setNotes('')})}>Update existing</button><button className="secondary-button" onClick={()=>setDuplicate(null)}>Cancel</button></div></div>}
   {catalog.some(c=>c.is_common)&&<div className="shopping-quick"><strong>Quick add</strong><div className="shopping-chips">{catalog.filter(c=>c.is_common).map(c=><button type="button" key={c.id} disabled={busy} onClick={()=>void addItem(c.item_name,c.default_quantity||'1')}>+ {c.item_name}</button>)}</div></div>}
   <div className="shopping-items">{items.length===0?<p className="shopping-empty">Your shopping list is empty. Add your first grocery above.</p>:items.map(item=><div className={'shopping-item'+(item.is_bought?' bought':'')} key={item.id}>
    <input className="shopping-check" type="checkbox" aria-label={'Bought '+item.item_name} checked={!!item.is_bought} disabled={busy} onChange={e=>void action(()=>request('/items/'+item.id,'PATCH',{is_bought:e.target.checked}))}/>
    <div className="shopping-item-body"><strong>{item.item_name}</strong><small>{item.quantity} · {item.is_bought?'Bought '+displayDate(item.bought_on):'Last bought '+displayDate(item.last_purchased_on)}</small>{item.notes&&<small>{item.notes}</small>}
    {editing===item.id&&<form className="shopping-edit" onSubmit={e=>{e.preventDefault();void action(async()=>{await request('/items/'+item.id,'PATCH',{quantity:editQty,notes:editNotes});setEditing(null)})}}><input aria-label="Edit quantity" maxLength={80} required value={editQty} onChange={e=>setEditQty(e.target.value)}/><input aria-label="Edit notes" maxLength={500} value={editNotes} onChange={e=>setEditNotes(e.target.value)}/><div className="shopping-actions"><button className="submit" disabled={busy}>Save</button><button className="secondary-button" type="button" onClick={()=>setEditing(null)}>Cancel</button></div></form>}
    </div><div className="shopping-item-actions"><button aria-label={'Edit '+item.item_name} onClick={()=>{setEditing(item.id);setEditQty(item.quantity);setEditNotes(item.notes||'')}}>Edit</button><button aria-label={'Remove '+item.item_name} disabled={busy} onClick={()=>void action(()=>request('/items/'+item.id,'DELETE'))}>×</button></div>
   </div>)}</div>
  </>:<>
   <div className="shopping-heading"><div><h3>Common Items</h3><small>Everyone in your household can manage these shortcuts.</small></div></div>
   <form className="shopping-add" onSubmit={e=>{e.preventDefault();void action(async()=>{await request('/common','POST',{item_name:commonName,default_quantity:commonQty||null});setCommonName('');setCommonQty('')})}}>
    <label htmlFor="common-name">New common item</label><input id="common-name" required maxLength={160} placeholder="e.g. Eggs" value={commonName} onChange={e=>setCommonName(e.target.value)}/>
    <div className="shopping-add-row"><input aria-label="Default quantity" maxLength={80} placeholder="Default quantity (optional)" value={commonQty} onChange={e=>setCommonQty(e.target.value)}/><button className="submit" disabled={busy}>Save item</button></div>
   </form>
   <div className="shopping-items">{catalog.filter(c=>c.is_common).map(c=><div className="shopping-item" key={c.id}><div className="shopping-item-body"><strong>{c.item_name}</strong><small>Default: {c.default_quantity||'1'} · Last bought {displayDate(c.last_purchased_on)}</small>
    {commonEditing===c.id&&<form className="shopping-edit" onSubmit={e=>{e.preventDefault();void action(async()=>{await request('/common/'+c.id,'PATCH',{item_name:commonEditName,default_quantity:commonEditQty||null});setCommonEditing(null)})}}><input aria-label="Edit common item name" required maxLength={160} value={commonEditName} onChange={e=>setCommonEditName(e.target.value)}/><input aria-label="Edit default quantity" maxLength={80} value={commonEditQty} onChange={e=>setCommonEditQty(e.target.value)}/><div className="shopping-actions"><button className="submit" disabled={busy}>Save</button><button className="secondary-button" type="button" onClick={()=>setCommonEditing(null)}>Cancel</button></div></form>}
    </div><div className="shopping-item-actions"><button onClick={()=>{setCommonEditing(c.id);setCommonEditName(c.item_name);setCommonEditQty(c.default_quantity||'')}}>Edit</button><button disabled={busy} aria-label={'Remove common item '+c.item_name} onClick={()=>void action(()=>request('/common/'+c.id,'DELETE'))}>×</button></div></div>)}</div>
  </>}
 </div>;
}

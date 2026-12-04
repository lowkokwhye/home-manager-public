import {useEffect,useRef,useState} from 'react';
type Item={id:number;subject:string;created_at:string};
export default function AnnouncementAlerts({householdId,onOpen}:{householdId:number;onOpen:()=>void}){
 const [unread,setUnread]=useState(0),[enabled,setEnabled]=useState(false),[error,setError]=useState('');
 const lastSeen=useRef<number|null>(null);
 const key='home-manager-announcement-seen-'+householdId;
 useEffect(()=>{
  let active=true;
  lastSeen.current=null;
  const stored=localStorage.getItem(key);
  if(stored!==null)lastSeen.current=Number(stored);
  setEnabled(localStorage.getItem('home-manager-announcement-alerts')==='yes');
  async function check(){
   try{
    const r=await fetch('/api/announcements/'+householdId,{credentials:'same-origin',cache:'no-store'});
    if(!r.ok)return;
    const items:Item[]=(await r.json()).announcements;
    const latest=items.reduce((max,n)=>Math.max(max,n.id),0);
    if(!active)return;
    if(lastSeen.current===null){lastSeen.current=latest;localStorage.setItem(key,String(latest));return}
    const unseen=items.filter(n=>n.id>lastSeen.current!);
    setUnread(unseen.length);
    if(unseen.length>0&&localStorage.getItem('home-manager-announcement-alerts')==='yes'&&'Notification' in window&&Notification.permission==='granted'){
     const first=unseen[0];
     new Notification('New household announcement',{body:first.subject,tag:'home-manager-announcement-'+first.id});
    }
    if(unseen.length>0){lastSeen.current=latest;localStorage.setItem(key,String(latest))}
   }catch{/* Transient network errors should not interrupt the app. */}
  }
  void check();const timer=window.setInterval(()=>void check(),60000);
  return()=>{active=false;window.clearInterval(timer)}
 },[householdId,key]);
 async function toggle(){
  setError('');
  if(enabled){localStorage.setItem('home-manager-announcement-alerts','no');setEnabled(false);return}
  if(!('Notification' in window)){setError('This browser does not support notifications.');return}
  const permission=await Notification.requestPermission();
  if(permission!=='granted'){setError('Notifications were not enabled in this browser.');return}
  localStorage.setItem('home-manager-announcement-alerts','yes');setEnabled(true);
 }
 return <div className="announcement-alert-bar"><button type="button" onClick={()=>{setUnread(0);onOpen()}}>🔔 Announcements{unread>0?' ('+unread+' new)':''}</button><button type="button" onClick={()=>void toggle()}>{enabled?'Disable alerts':'Enable alerts'}</button>{error&&<small role="status">{error}</small>}</div>;
}

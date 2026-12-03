import {useCallback,useEffect,useMemo,useState} from 'react';
import {Check,Copy,MessageCircle,RefreshCw,RotateCcw,TriangleAlert,Undo2} from 'lucide-react';
import {supabase} from '../supabase.js';
import {DAILY_CAUTION,LIMITS,checkTemplate,defaultTemplates,localDay,parseLines,renderMessage,whatsappLink} from './whatsapp-followup.mjs';
import './whatsapp-followup.css';

// Kept in this browser only: the admin's own convenience, never needed by anyone else.
const KEYS={templates:'mv-wa-templates',sender:'mv-wa-sender',list:'mv-wa-list',language:'mv-wa-language',localLog:'mv-wa-local-log'};
const read=(key,fallback)=>{try{const value=localStorage.getItem(key);return value===null?fallback:JSON.parse(value);}catch{return fallback;}};
const write=(key,value)=>{try{localStorage.setItem(key,JSON.stringify(value));}catch{}};
const LANGUAGES=[['en','English'],['ms','BM'],['zh','中文']];
const missingTable=error=>['42P01','PGRST205'].includes(error?.code)||/whatsapp_followups.*(does not exist|schema cache)|Could not find the table/i.test(error?.message||'');
const when=value=>{const date=new Date(value);return Number.isFinite(date.getTime())?date.toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'}):'';};
const KIND_LABEL={mobile:'Mobile',international:'Outside Malaysia',landline:'Landline',voip:'Internet line',toll_free:'1-300 / 1-800',invalid:'Not a phone number',missing:'No number',no_name:'No name',duplicate:'Duplicate'};

export default function WhatsappFollowup({notify}){
  const [language,setLanguage]=useState(()=>{const saved=read(KEYS.language,'en');return defaultTemplates[saved]?saved:'en';});
  const [templates,setTemplates]=useState(()=>({...defaultTemplates,...read(KEYS.templates,{})}));
  const [sender,setSender]=useState(()=>read(KEYS.sender,'Vincent Teo'));
  const [list,setList]=useState(()=>read(KEYS.list,''));
  const [history,setHistory]=useState([]),[storage,setStorage]=useState('loading'),[loadProblem,setLoadProblem]=useState('');
  const [confirmed,setConfirmed]=useState({}),[opened,setOpened]=useState({}),[busy,setBusy]=useState(''),[sentNow,setSentNow]=useState({});
  useEffect(()=>write(KEYS.language,language),[language]);
  useEffect(()=>write(KEYS.templates,templates),[templates]);
  useEffect(()=>write(KEYS.sender,sender),[sender]);
  useEffect(()=>write(KEYS.list,list),[list]);

  // History decides "already messaged" and the daily count. The database copy is shared by the
  // team; if the table is not there yet, sends are remembered in this browser instead.
  const load=useCallback(async()=>{
    setStorage('loading');setLoadProblem('');
    const local=read(KEYS.localLog,[]).map(item=>({...item,local:true}));
    try{
      const {data,error}=await supabase.from('whatsapp_followups').select('id,business_name,phone,language,sent_at').order('sent_at',{ascending:false}).limit(2000);
      if(error){if(missingTable(error)){setHistory(local);setStorage('local');return;}throw error;}
      setHistory([...(data||[]),...local]);setStorage('database');
    }catch(error){setHistory(local);setLoadProblem(error.message||'Connection error.');setStorage('failed');}
  },[]);
  useEffect(()=>{load();},[load]);

  const template=templates[language]??'';
  const templateProblem=checkTemplate(template);
  const senderProblem=!sender.trim()?'Add your name. The message introduces you by name.':sender.length>LIMITS.sender?`Keep your name within ${LIMITS.sender} characters.`:'';
  const {rows,skipped}=useMemo(()=>parseLines(list),[list]);
  const lastSent=useMemo(()=>{const map=new Map();for(const item of history){const previous=map.get(item.phone);if(!previous||previous.sent_at<item.sent_at)map.set(item.phone,item);}return map;},[history]);
  const today=localDay(Date.now()),sentToday=history.filter(item=>localDay(item.sent_at)===today).length;
  const blocked=Boolean(templateProblem||senderProblem);
  const ready=rows.filter(row=>row.ok&&!lastSent.has(row.digits)).length;
  const attention=rows.filter(row=>!row.ok||lastSent.has(row.digits)).length;
  const message=row=>renderMessage(template,{business:row.name,sender});
  const sample=rows.find(row=>row.ok)||{name:'Key2Win Tuition Centre'};

  const markSent=async row=>{
    setBusy(row.digits);
    const entry={business_name:row.name,phone:row.digits,language,sent_at:new Date().toISOString()};
    const keepLocally=()=>{const saved={...entry,id:`local-${crypto.randomUUID()}`};write(KEYS.localLog,[saved,...read(KEYS.localLog,[])].slice(0,2000));setHistory(current=>[{...saved,local:true},...current]);setSentNow(current=>({...current,[row.digits]:{...saved,local:true}}));};
    try{
      if(storage!=='database'){keepLocally();notify(`${row.name} marked as sent on this device.`);return;}
      const {data:{session}}=await supabase.auth.getSession();
      if(!session?.user?.id)throw new Error('Your sign-in has expired. Sign in again.');
      const {data,error}=await supabase.from('whatsapp_followups').insert({business_name:entry.business_name,phone:entry.phone,language,sent_by:session.user.id}).select('id,business_name,phone,language,sent_at').single();
      if(error)throw error;
      setHistory(current=>[data,...current]);setSentNow(current=>({...current,[row.digits]:data}));notify(`${row.name} marked as sent.`);
    }catch(error){
      // Never lose the record: keep it in this browser and say so.
      keepLocally();notify(`Saved on this device only, because the database refused it: ${error.message||'connection error'}.`,'error');
    }finally{setBusy('');}
  };
  const undo=async row=>{
    const item=sentNow[row.digits];if(!item)return;
    setBusy(row.digits);
    try{
      if(item.local)write(KEYS.localLog,read(KEYS.localLog,[]).filter(saved=>saved.id!==item.id));
      else{const {error}=await supabase.from('whatsapp_followups').delete().eq('id',item.id);if(error)throw error;}
      setHistory(current=>current.filter(saved=>saved.id!==item.id));setSentNow(current=>{const next={...current};delete next[row.digits];return next;});
      notify(`${row.name} is no longer marked as sent.`);
    }catch(error){notify(`Could not undo: ${error.message||'connection error'}. Please try again.`,'error');}
    finally{setBusy('');}
  };
  const copy=async(text,label)=>{try{await navigator.clipboard.writeText(text);notify(`${label} copied.`);}catch{notify('Copying is blocked in this browser. Select the text and copy it by hand.','error');}};

  return <section className="wa-followup">
    <div className="entity-toolbar"><div><span aria-live="polite">{rows.length?`${ready} ready · ${attention} need attention`:'WhatsApp follow-ups'}</span><small>Fills in your message for each business and opens WhatsApp. You press Send in WhatsApp.</small></div>
      <div className="entity-toolbar-actions"><span className={`wa-today ${sentToday>=DAILY_CAUTION?'is-high':''}`}>{sentToday} sent today</span><button type="button" className="button button-light" onClick={load} disabled={storage==='loading'}><RefreshCw size={15}/> Refresh</button></div></div>

    {storage==='local'&&<div className="enquiry-db-error" role="status"><b>Sends are remembered on this device only.</b><span>Run <code>20261203_whatsapp_followups.sql</code> in Supabase so the whole team shares one list and nobody messages a business twice.</span></div>}
    {storage==='failed'&&<div className="enquiry-db-error" role="alert"><b>Your sending history could not be loaded.</b><span>{loadProblem} You can still send. Sends are kept on this device until the connection is back.</span><button type="button" className="button button-light" onClick={load}>Retry</button></div>}
    {sentToday>=DAILY_CAUTION&&<div className="wa-caution" role="alert"><TriangleAlert size={18} aria-hidden="true"/><span><b>You have sent {sentToday} today.</b> WhatsApp often restricts numbers that message many strangers in one day, especially new numbers. Continue tomorrow.</span></div>}

    <div className="wa-layout">
      <div className="wa-panel">
        <h2>1. Your message</h2>
        <div className="wa-languages" role="group" aria-label="Message language">{LANGUAGES.map(([code,label])=><button key={code} type="button" aria-pressed={language===code} onClick={()=>setLanguage(code)}>{label}</button>)}</div>
        <label className="wa-field">Your name<input value={sender} maxLength={LIMITS.sender} onChange={event=>setSender(event.target.value)} aria-invalid={Boolean(senderProblem)} aria-describedby={senderProblem?'wa-sender-error':undefined}/>{senderProblem&&<span className="field-error" id="wa-sender-error" role="alert">{senderProblem}</span>}</label>
        <label className="wa-field">Message<textarea rows="12" value={template} maxLength={LIMITS.template+200} onChange={event=>setTemplates(current=>({...current,[language]:event.target.value}))} aria-invalid={Boolean(templateProblem)} aria-describedby={`wa-template-help${templateProblem?' wa-template-error':''}`}/><small id="wa-template-help"><code>{'{{business}}'}</code> becomes each business name and <code>{'{{sender}}'}</code> your name. <code>*text*</code> shows in bold in WhatsApp. {template.length} of {LIMITS.template} characters.</small>{templateProblem&&<span className="field-error" id="wa-template-error" role="alert">{templateProblem}</span>}</label>
        {template!==defaultTemplates[language]&&<button type="button" className="wa-reset" onClick={()=>setTemplates(current=>({...current,[language]:defaultTemplates[language]}))}><RotateCcw size={14}/> Restore the original message</button>}
        <div className="wa-preview" aria-label="Preview"><span>Preview for {sample.name}</span><p>{renderMessage(template,{business:sample.name,sender})}</p></div>
      </div>

      <div className="wa-panel">
        <h2>2. Businesses</h2>
        <label className="wa-field">One business per line<textarea rows="8" value={list} onChange={event=>setList(event.target.value)} placeholder={'Key2Win Tuition Centre <012-345 6789>\nKim’s Florist <012-319 7772>'} spellCheck="false" aria-describedby="wa-list-help"/><small id="wa-list-help">Write the name, then the mobile number: <code>Business name &lt;012-345 6789&gt;</code>. A comma or a space before the number also works. Up to {LIMITS.lines} lines.</small></label>
        {skipped>0&&<p className="field-error" role="alert">{skipped} line{skipped===1?' was':'s were'} left out. Send up to {LIMITS.lines} at a time.</p>}
        {!rows.length&&<p className="wa-empty">Paste businesses above. Each one gets its own WhatsApp button here.</p>}
        <ul className="wa-list">{rows.map(row=>{
          const previous=lastSent.get(row.digits),justSent=sentNow[row.digits],again=previous&&!justSent;
          const allowed=!blocked&&(row.ok||(row.warn&&confirmed[`w${row.line}`]))&&(!again||confirmed[`a${row.line}`]);
          const href=allowed?whatsappLink(row.digits,message(row)):'';
          const problem=row.ok?'':row.message;
          return <li key={row.line} className={`wa-row ${justSent?'is-sent':''} ${row.ok&&!again?'':'needs-attention'}`}>
            <div className="wa-row-head"><span className="wa-row-title"><b>{row.name||'(no name)'}</b><span>{row.display||row.phone||'No number'}</span></span><span className={`wa-chip chip-${justSent?'sent':row.ok?(again?'again':'ready'):row.warn?'warn':'error'}`}>{justSent?'Sent':row.ok?(again?'Messaged before':KIND_LABEL[row.kind]):KIND_LABEL[row.kind]||'Check'}</span></div>
            {problem&&<p className={`wa-alert ${row.warn?'is-warn':'is-error'}`} role="alert"><TriangleAlert size={16} aria-hidden="true"/><span>Line {row.line}: {problem}</span></p>}
            {row.ok&&row.message&&<p className="wa-note">{row.message}</p>}
            {row.warn&&!justSent&&<label className="wa-confirm"><input type="checkbox" checked={Boolean(confirmed[`w${row.line}`])} onChange={event=>setConfirmed(current=>({...current,[`w${row.line}`]:event.target.checked}))}/> I checked: this number uses WhatsApp</label>}
            {again&&<p className="wa-alert is-warn" role="status"><TriangleAlert size={16} aria-hidden="true"/><span>Already messaged on {when(previous.sent_at)}{previous.local?' (this device)':''}. Wait for a reply before messaging again.</span></p>}
            {again&&<label className="wa-confirm"><input type="checkbox" checked={Boolean(confirmed[`a${row.line}`])} onChange={event=>setConfirmed(current=>({...current,[`a${row.line}`]:event.target.checked}))}/> Message again anyway</label>}
            {row.digits&&!justSent&&<div className="wa-actions">
              {href?<a className="button button-dark wa-open" href={href} target="_blank" rel="noopener noreferrer" onClick={()=>setOpened(current=>({...current,[row.digits]:true}))}><MessageCircle size={16}/> Open WhatsApp</a>:<button type="button" className="button button-dark wa-open" disabled title={blocked?'Fix the message first':'Resolve the alert first'}><MessageCircle size={16}/> Open WhatsApp</button>}
              {href&&<button type="button" className="button button-light" onClick={()=>copy(message(row),'Message')}><Copy size={15}/> Copy message</button>}
              {opened[row.digits]&&<button type="button" className="button button-light wa-mark" disabled={busy===row.digits} onClick={()=>markSent(row)}><Check size={15}/> {busy===row.digits?'Saving…':'I sent it'}</button>}
            </div>}
            {opened[row.digits]&&!justSent&&<p className="wa-note">WhatsApp did not open? Copy the message, then start a chat with {row.display} yourself.</p>}
            {justSent&&<div className="wa-actions"><span className="wa-done"><Check size={15}/> Marked as sent{justSent.local?' on this device':''}</span><button type="button" className="wa-undo" disabled={busy===row.digits} onClick={()=>undo(row)}><Undo2 size={14}/> Undo</button></div>}
          </li>;})}</ul>
      </div>
    </div>
  </section>;
}

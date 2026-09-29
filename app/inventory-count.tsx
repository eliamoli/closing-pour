'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import type {Product} from '@/lib/contracts';
import type {CountSession,CountState,CountTask} from '@/lib/counts';
import type {LiveInventory} from '@/lib/live-inventory';

type Props={
 area:string;products:Product[];manager:boolean;busy:boolean;hasCapture:boolean;activeTaskId?:string;
 refreshVersion:number;savedTaskId:string;
 request:(path:string,options?:RequestInit)=>Promise<unknown>;
 onWeigh:(task:CountTask|null,session:CountSession)=>void;
 onState:(state:CountState)=>void;onBusy:(busy:boolean)=>void;
};
const taskName=(task:CountTask,products:Product[])=>{const p=products.find(p=>p.id===task.product_id)??task.product_snapshot;return p.name+(p.size_ml===null?' · size unknown':` · ${p.size_ml} mL`);};
export default function InventoryCount({area,products,manager,busy,hasCapture,activeTaskId,refreshVersion,savedTaskId,request,onWeigh,onState,onBusy}:Props){
 const [state,setState]=useState<CountState|null>(null),[stock,setStock]=useState<LiveInventory|null>(null),[working,setWorking]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[expected,setExpected]=useState<string[]>([]),[search,setSearch]=useState(''),[editingTask,setEditingTask]=useState<CountTask|null>(null),[exceptionAction,setExceptionAction]=useState<'skip'|'review'>('skip'),[reason,setReason]=useState(''),[finishReview,setFinishReview]=useState(false),[exceptionsConfirmed,setExceptionsConfirmed]=useState(false);
 const savedHandled=useRef(''),stateRef=useRef<CountState|null>(null),callbacks=useRef({onWeigh,onState,onBusy}),lock=useRef(false),generation=useRef(0),mounted=useRef(false),readSequence=useRef(0);
 callbacks.current={onWeigh,onState,onBusy};
 const current=(scope:number)=>mounted.current&&generation.current===scope;
 const accept=useCallback((next:CountState)=>{stateRef.current=next;setState(next);setExpected(next.expected_product_ids);callbacks.current.onState(next);return next;},[]);
 const load=useCallback(async(sessionId?:string):Promise<CountState|null>=>{
  const scope=generation.current,sequence=++readSequence.current;
  const next=await request('/api/counts?area='+area+(sessionId?'&session_id='+sessionId:'')) as CountState;
  if(!mounted.current||generation.current!==scope||readSequence.current!==sequence)return null;
  return accept(next);
 },[area,request,accept]);
 useEffect(()=>{
  const scope=++generation.current,sequence=++readSequence.current;mounted.current=true;setState(null);setStock(null);setError('');
  Promise.all([request('/api/counts?area='+area),request('/api/inventory/live?area='+area)]).then(([s,i])=>{
   if(!mounted.current||generation.current!==scope)return;
   setStock(i as LiveInventory);if(readSequence.current===sequence)accept(s as CountState);
  }).catch(e=>{if(mounted.current&&generation.current===scope)setError((e as Error).message);});
  return()=>{mounted.current=false;generation.current++;readSequence.current++;};
 },[area,request,accept]);
 useEffect(()=>{if(!refreshVersion)return;const scope=generation.current;void load().catch(e=>{if(current(scope))setError(e.message);});},[refreshVersion,load]);
 useEffect(()=>{
  if(!savedTaskId||savedHandled.current===savedTaskId)return;
  const scope=generation.current;let cancelled=false;savedHandled.current=savedTaskId;
  void load().then(next=>{
   if(cancelled||!current(scope)||!next?.session)return;
   const pending=next.tasks.find(t=>t.status==='pending')??null;
   callbacks.current.onWeigh(pending,next.session);setNotice(pending?'Measurement saved. Next bottle is ready.':'All bottles have been addressed. Review the summary before finishing.');
  }).catch(e=>{if(!cancelled&&current(scope)){savedHandled.current='';setError('Measurement saved. '+e.message+' Use Refresh count to continue.');}});
  return()=>{cancelled=true;};
 },[savedTaskId,load]);
 const session=state?.session,active=session?.status==='active',tasks=state?.tasks??[],pending=tasks.filter(t=>t.status==='pending'),completed=tasks.filter(t=>t.status==='completed'),skipped=tasks.filter(t=>t.status==='skipped'),needsReview=tasks.filter(t=>t.status==='needs_review'),exceptions=tasks.filter(t=>t.status==='skipped'||t.status==='needs_review');
 const openProducts=new Set(stock?.bottles.map(b=>b.product_id)??[]),plannedCount=(stock?.bottles.length??0)+expected.filter(id=>!openProducts.has(id)).length;
 async function refreshCount(){const scope=generation.current;try{
  const [next,inventory]=await Promise.all([load(),request('/api/inventory/live?area='+area)]);
  if(!current(scope)||!next)return;setStock(inventory as LiveInventory);setError('');
  if(next.session&&activeTaskId&&next.tasks.some(t=>t.id===activeTaskId&&t.status!=='pending'))callbacks.current.onWeigh(next.tasks.find(t=>t.status==='pending')??null,next.session);
 }catch(e){if(current(scope))setError((e as Error).message);}}
 async function start(){
  if(lock.current||!mounted.current||plannedCount===0)return;
  const scope=generation.current;lock.current=true;readSequence.current++;setWorking(true);callbacks.current.onBusy(true);setError('');setNotice('');
  try{
   // POST only adds expectations. Persist the complete edited selection first so
   // an unchecked product cannot silently reappear in the new count snapshot.
   const savedExpected=stateRef.current?.expected_product_ids??[];
   if(manager&&JSON.stringify([...expected].sort())!==JSON.stringify([...savedExpected].sort())){
    await request('/api/counts',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({request_id:crypto.randomUUID(),bar_area_id:area,action:'expectations',product_ids:expected})});
    if(!current(scope))return;
   }
   const response=await request('/api/counts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({request_id:crypto.randomUUID(),bar_area_id:area})}) as CountState;
   if(!current(scope))return;readSequence.current++;const next=accept(response);setFinishReview(false);setExceptionsConfirmed(false);
   if(next.session)callbacks.current.onWeigh(next.tasks.find(t=>t.status==='pending')??null,next.session);
  }catch(e){if(current(scope))setError((e as Error).message);}finally{if(current(scope)){lock.current=false;setWorking(false);callbacks.current.onBusy(false);}}
 }
 async function update(action:'skip'|'review'|'reset'|'finish',task?:CountTask){
  const selectedSession=stateRef.current?.session;if(!selectedSession||lock.current||!mounted.current)return;
  const scope=generation.current;lock.current=true;readSequence.current++;setWorking(true);callbacks.current.onBusy(true);setError('');
  try{
   const response=await request('/api/counts',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({request_id:crypto.randomUUID(),bar_area_id:area,session_id:selectedSession.id,revision:selectedSession.revision,action,...(task?{task_id:task.id,reason:action==='reset'?'Returning to measurement':reason}:{exception_task_ids:exceptions.map(t=>t.id)})})}) as CountState;
   if(!current(scope))return;readSequence.current++;const next=accept(response);setEditingTask(null);setReason('');setFinishReview(false);setExceptionsConfirmed(false);
   if(next.session){if(action==='finish'){callbacks.current.onWeigh(null,next.session);setNotice('Inventory Count finished. Saved measurements and all exceptions remain in the record.');}else if(action==='reset'){callbacks.current.onWeigh(next.tasks.find(t=>t.id===task?.id)??null,next.session);}else if(task&&task.id===activeTaskId){callbacks.current.onWeigh(next.tasks.find(t=>t.status==='pending')??null,next.session);}}
  }catch(e){if(current(scope)){
   setError((e as Error).message);
   try{const next=await load(selectedSession.id);if(current(scope)&&next?.session){
    if(next.session.status!=='active'){setEditingTask(null);callbacks.current.onWeigh(null,next.session);}
    else if(task&&task.id===activeTaskId&&next.tasks.some(t=>t.id===task.id&&t.status!=='pending')){setEditingTask(null);callbacks.current.onWeigh(next.tasks.find(t=>t.status==='pending')??null,next.session);}
   }}catch{}
  }}finally{if(current(scope)){lock.current=false;setWorking(false);callbacks.current.onBusy(false);}}
 }
 async function saveExpected(){
  if(lock.current||!mounted.current)return;const scope=generation.current;lock.current=true;readSequence.current++;setWorking(true);callbacks.current.onBusy(true);setError('');
  try{const response=await request('/api/counts',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({request_id:crypto.randomUUID(),bar_area_id:area,action:'expectations',product_ids:expected})}) as CountState;
   if(current(scope)){readSequence.current++;accept(response);setNotice('Expected products saved for future counts.');}
  }catch(e){if(current(scope))setError((e as Error).message);}finally{if(current(scope)){lock.current=false;setWorking(false);callbacks.current.onBusy(false);}}
 }
 async function prepareAnother(){const scope=generation.current;setNotice('');try{const [next,inventory]=await Promise.all([load(),request('/api/inventory/live?area='+area)]);if(current(scope)&&next){setStock(inventory as LiveInventory);setFinishReview(false);setExceptionsConfirmed(false);}}catch(e){if(current(scope))setError((e as Error).message);}}
 return <section className="guided-count" aria-label="Guided Inventory Count"><div className="section-heading"><div><h2>{active?'Count in progress':session?'Count summary':'Start Inventory Count'}</h2></div>{state&&<button className="text-button" disabled={busy||working} onClick={()=>void refreshCount()}>Refresh count</button>}</div>
 {error&&<p className="notice error" role="alert">{error}<button className="text-button" disabled={busy||working} onClick={()=>void refreshCount()}>Retry</button></p>}{notice&&<p role="status" className="fine-print">{notice}</p>}
 {!state&&!error&&<p role="status">Loading saved count…</p>}
 {!session&&state&&<><p>Work through each open bottle in this bar area. Saved progress is restored when you reopen the app.</p><p><strong>{stock?plannedCount:'…'} bottles to check</strong>{stock&&<> · {openProducts.size} products with recorded open bottles</>}</p>{plannedCount===0&&stock&&<p className="fine-print">No open bottles are recorded yet. Weigh a known product below to add it to the baseline{manager?', or choose expected products before starting':''}.</p>}<button className="primary" disabled={busy||working||hasCapture||!stock||plannedCount===0} onClick={()=>void start()}>Start Inventory Count</button></>}
 {session&&<><div className="count-progress" role="status"><span><b>{completed.length}</b> completed</span><span><b>{pending.length}</b> remaining</span><span><b>{skipped.length}</b> skipped</span><span><b>{needsReview.length}</b> need review</span></div><p className="fine-print">{activeTaskId&&tasks.some(t=>t.id===activeTaskId)&&<>Current bottle {tasks.findIndex(t=>t.id===activeTaskId)+1} / {tasks.length} · </>}Started {new Date(session.started_at).toLocaleString()} · {new Set(tasks.map(t=>t.product_id)).size} products · {tasks.length} bottles</p>{active&&<div className="button-row"><button className="primary" disabled={busy||working||hasCapture||!pending.length} onClick={()=>{setFinishReview(false);callbacks.current.onWeigh(pending[0],session);}}>Resume next bottle</button><button className="secondary" disabled={busy||working||hasCapture} onClick={()=>{setFinishReview(true);setExceptionsConfirmed(false);}}>Review & finish count</button></div>}
 <details className="count-checklist" open={finishReview}><summary>{finishReview?'Completion review':'Bottle checklist'} · {tasks.length} bottles</summary>{tasks.map((task,index)=><article key={task.id} className={'count-task '+(task.id===activeTaskId?'current':'')}><div><strong>{index+1}. {taskName(task,products)}</strong><small>{task.open_bottle_id?'Open bottle '+task.open_bottle_id.slice(0,6):'Expected open bottle'} · {task.status.replaceAll('_',' ')}</small>{task.reason&&<p>{task.reason}</p>}</div>{active&&task.status!=='completed'&&<div className="count-task-actions">{task.status==='pending'?<><button className="secondary" disabled={busy||working||hasCapture} onClick={()=>callbacks.current.onWeigh(task,session)}>Weigh bottle</button><button className="text-button" disabled={busy||working} onClick={()=>{setEditingTask(task);setExceptionAction('skip');setReason('');}}>Skip</button><button className="text-button" disabled={busy||working} onClick={()=>{setEditingTask(task);setExceptionAction('review');setReason('');}}>Needs review</button></>:<button className="secondary" disabled={busy||working||hasCapture} onClick={()=>void update('reset',task)}>Return to count</button>}</div>}</article>)}</details>
 {activeTaskId&&active&&!editingTask&&tasks.some(t=>t.id===activeTaskId&&t.status==='pending')&&<div className="button-row count-exception-shortcuts"><button className="text-button" disabled={busy||working} onClick={()=>{setEditingTask(tasks.find(t=>t.id===activeTaskId)!);setExceptionAction('skip');setReason('');}}>Skip current bottle</button><button className="text-button" disabled={busy||working} onClick={()=>{setEditingTask(tasks.find(t=>t.id===activeTaskId)!);setExceptionAction('review');setReason('');}}>Flag current bottle for review</button></div>}
 {editingTask&&<fieldset className="count-exception"><legend>{exceptionAction==='skip'?'Skip bottle':'Needs manager review'}</legend><p>{taskName(editingTask,products)}</p><label>Reason (required)<textarea value={reason} minLength={3} maxLength={500} onChange={e=>setReason(e.target.value)}/></label><div className="button-row"><button className="secondary" disabled={working} onClick={()=>setEditingTask(null)}>Cancel</button><button className="primary" disabled={busy||working||reason.trim().length<3} onClick={()=>void update(exceptionAction,editingTask)}>Save reason & continue</button></div></fieldset>}
 {finishReview&&active&&<section className="count-finish"><h3>Before you finish</h3><p>{completed.length} completed · {skipped.length} skipped · {needsReview.length} need review.</p>{pending.length>0?<p role="alert">{pending.length} bottles remain. Weigh each one, or record a skip / review reason before finishing.</p>:<><p>Every bottle has been addressed. Review the checklist above, including all exceptions.</p>{exceptions.length>0&&<><ul>{exceptions.map(t=><li key={t.id}><strong>{taskName(t,products)}</strong> — {t.status==='skipped'?'Skipped':'Needs review'}: {t.reason}</li>)}</ul><label className="checkbox-label"><input type="checkbox" checked={exceptionsConfirmed} onChange={e=>setExceptionsConfirmed(e.target.checked)}/>I reviewed every skipped bottle and review item listed above.</label></>}<button className="primary" disabled={busy||working||hasCapture||(exceptions.length>0&&!exceptionsConfirmed)} onClick={()=>void update('finish')}>Finish Inventory Count{exceptions.length?' with exceptions':''}</button></>}</section>}
 {!active&&<button className="secondary" disabled={busy||working} onClick={()=>void prepareAnother()}>Prepare another count</button>}</>}
 {manager&&state&&!active&&<details className="expected-products"><summary>Expected open-bottle products</summary><p className="fine-print">Recorded open bottles are included automatically. Choose products that should be checked even when no open bottle is recorded. This list applies to future counts in this bar area.</p><label>Find expected product<input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Product or brand"/></label><div className="expected-product-list">{products.filter(p=>(p.name+' '+(p.brand??'')).toLowerCase().includes(search.toLowerCase())).map(p=><label className="checkbox-label" key={p.id}><input type="checkbox" checked={expected.includes(p.id)} disabled={busy||working} onChange={e=>setExpected(ids=>e.target.checked?[...ids,p.id]:ids.filter(id=>id!==p.id))}/>{p.name} · {p.size_ml??'unknown'} mL</label>)}</div><button className="secondary" disabled={busy||working} onClick={()=>void saveExpected()}>Save expected products</button></details>}
 </section>;
}

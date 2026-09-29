'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import {browserClient} from '@/lib/browser-auth';
import InventoryManager from './inventory-manager';
import InventoryCount from './inventory-count';
import type {CountState,CountSession,CountTask} from '@/lib/counts';
import BottleReview, {type BottleChoice} from './bottle-review';
import {ouncesFromGrams,gramsFromOunces,confirmedGrams} from '@/lib/weights';
import { captureCameraPhoto,setCameraTorch,type TorchResult } from '@/lib/camera';
import {productLevel,weightLevel,type Product,type VisionResult} from '@/lib/contracts';

type Area = { id: string; name: string; organization_id: string; location_id: string; locations: { name: string } };
type Membership = { organization_id: string; role: string };
type Reading = { attempt_id: string; result: VisionResult | null; gross_weight_g: number | null; level: string; error?: string; elapsed_ms?: number };
type Measurement = { id: string; product_id: string; bar_area_id: string; gross_weight_g: number; measured_at: string; reason: string; products: { brand: string; name: string; size_ml: number }; bar_areas: { name: string } };
type Config = { auth: boolean; storage: boolean; vision: boolean };
type CaptureMode='idle'|'known'|'unknown'|'guided';
type CaptureContext={productId:string;bottleId?:string;countTaskId?:string;countSessionId?:string};

function Icon({ name, size = 22 }: { name: 'camera' | 'list' | 'clock' | 'plus' | 'check' | 'close'; size?: number }) {
  const paths = { camera: <><path d="M4 7h4l2-3h4l2 3h4v13H4z"/><circle cx="12" cy="13" r="4"/></>, list: <><path d="M8 5h13M8 12h13M8 19h13M3 5h.01M3 12h.01M3 19h.01"/></>, clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>, plus: <path d="M12 4v16M4 12h16"/>, check: <path d="m4 12 5 5L20 6"/>, close: <path d="m6 6 12 12M18 6 6 18"/> };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

export default function Page() {
  const [config, setConfig] = useState<Config | null>(null);
  const [client, setClient] = useState<SupabaseClient | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const [authReady,setAuthReady]=useState(false);
  const [tab, setTab] = useState<'count' | 'catalog' | 'history'>('count');
  const [products, setProducts] = useState<Product[]>([]);
  const [inactiveProducts,setInactiveProducts]=useState<Product[]>([]);
  const [areas, setAreas] = useState<Area[]>([]);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [areaId, setAreaId] = useState('');
  const [history, setHistory] = useState<Measurement[]>([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [preview, setPreview] = useState('');
  const [reading, setReading] = useState<Reading | null>(null);
  const [selectedProduct, setSelectedProduct] = useState('');
  const [weight, setWeight] = useState('');
  const [captureMode,setCaptureMode]=useState<CaptureMode>('idle');
  const [captureContext,setCaptureContext]=useState<CaptureContext|null>(null);
  const [countRefresh,setCountRefresh]=useState(0),[savedTaskId,setSavedTaskId]=useState('');
  const [torch,setTorch]=useState<TorchResult>({supported:false,enabled:false,message:''}),[torchBusy,setTorchBusy]=useState(false);
  const countSession=useRef<CountSession|null>(null),torchPreference=useRef(false),captureGroup=useRef<string|null>(null),retakeIndex=useRef(0);
  const [bottleChoice,setBottleChoice]=useState<BottleChoice>({bottle_id:null,mode:'',version:0,additional:0,ready:false});
  const [worksheetDirty,setWorksheetDirty]=useState(false);
  const [reason, setReason] = useState('');
  const [grossConfirmed, setGrossConfirmed] = useState(false);
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const [photoUrl, setPhotoUrl] = useState('');
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const cameraStarting = useRef(false),captureGeneration=useRef(0),pageActive=useRef(false);
  const pending = useRef<{ photo: Blob; id: string; capturedAt: string } | null>(null);
  const lock = useRef(false);
  const photoDialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    pageActive.current=true;
    fetch('/api/status').then(r => r.json()).then(setConfig).catch(() => setError('Setup status could not be loaded. Refresh to retry.'));
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (url && key) {
      const instance = browserClient(url, key);
      setClient(instance);
      instance.auth.getSession().then(({ data }) => setSignedIn(!!data.session)).catch(()=>setError('Session could not be restored. Sign in again.')).finally(()=>setAuthReady(true));
      const { data } = instance.auth.onAuthStateChange((_event, session) => setSignedIn(!!session));
      return () => {pageActive.current=false;captureGeneration.current++;data.subscription.unsubscribe();stream.current?.getTracks().forEach(t=>t.stop());};
    }
  }, []);
  const api = useCallback(async (path: string, options: RequestInit = {}) => {
    const { data } = await client!.auth.getSession();
    if (!data.session) throw new Error('Sign in to continue.');
    const headers = new Headers(options.headers);
    headers.set('Authorization', `Bearer ${data.session.access_token}`);
    const response = await fetch(path, { ...options, headers });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? 'Request failed. Please retry.');
    return result;
  }, [client]);
  const refresh = useCallback(async () => {
    const [catalog, recent] = await Promise.all([api('/api/catalog'), api('/api/measurements')]);
    setProducts(catalog.products); setInactiveProducts(catalog.inactive_products??[]); setAreas(catalog.areas); setMemberships(catalog.memberships); setHistory(recent);
    let preferred='';try{preferred=localStorage.getItem('closing-pour.last-area')??'';}catch{/* Browser storage can be unavailable. */}
    setAreaId(current => catalog.areas.some((a: Area) => a.id === current) ? current : catalog.areas.some((a:Area)=>a.id===preferred)?preferred:catalog.areas[0]?.id ?? '');
  }, [api]);
  useEffect(() => { if (signedIn) refresh().catch(e => setError(e.message)); }, [signedIn, refresh]);
  useEffect(()=>{if(areaId)try{localStorage.setItem('closing-pour.last-area',areaId);}catch{/* Count progress remains stored on the server. */}},[areaId]);
  useEffect(() => { return () => { if (preview) URL.revokeObjectURL(preview); }; }, [preview]);
  function stopCamera() { stream.current?.getTracks().forEach(t => t.stop()); stream.current = null; setCameraOn(false); setCameraReady(false);setTorch(t=>({...t,enabled:false})); }
  useEffect(() => {
    if (!signedIn) {
      captureGeneration.current++;setBusy(false);setTorchBusy(false);cameraStarting.current=false;lock.current=false;
      stopCamera(); pending.current = null; setPreview(''); setReading(null);
      setProducts([]); setInactiveProducts([]); setHistory([]); setAreas([]); setMemberships([]); setAreaId(''); setPhotoUrl('');setCaptureContext(null);setCaptureMode('idle');countSession.current=null;torchPreference.current=false;
    }
  }, [signedIn]);
  useEffect(() => { if (tab !== 'count') stopCamera(); }, [tab]);
  useEffect(() => { window.scrollTo({ top: 0 }); }, [tab]);
  useEffect(() => {
    if (photoUrl) photoDialog.current?.showModal();
    else photoDialog.current?.close();
  }, [photoUrl]);
  useEffect(() => {
    const hide = () => { if (document.hidden) stopCamera(); };
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, []);

  const area = areas.find(a => a.id === areaId);
  const catalog = products.filter(p => p.organization_id === area?.organization_id);
  const isManager = memberships.some(m => m.organization_id === area?.organization_id && ['owner', 'manager'].includes(m.role));
  const filtered = catalog.filter(p => `${p.brand} ${p.name} ${p.category} ${p.size_ml} ${p.barcode ?? ''}`.toLowerCase().includes(search.toLowerCase()));
  const knownProduct=captureMode!=='unknown'?catalog.find(p=>p.id===captureContext?.productId):undefined;
  const identityLevel=knownProduct?'high':reading?.result?productLevel(reading.result):'low';
  const scaleLevel=reading?.result?weightLevel(reading.result):'low';
  const needsReason = !!reading && (identityLevel==='low'||scaleLevel==='low'||selectedProduct!==(knownProduct?.id??reading.result?.product_id)||Math.abs(confirmedGrams(weight,reading.gross_weight_g)-Number(reading.gross_weight_g))>.001);
  const ready = !!(signedIn && config?.vision && config?.storage && area && catalog.length && (captureMode==='unknown'?catalog.length<=250:knownProduct));
  const onCountState=useCallback((state:CountState)=>{countSession.current=state.session;},[]);
  function beginCapture(mode:CaptureMode,context:CaptureContext|null=null,session?:CountSession){
    captureGeneration.current++;setTorchBusy(false);cameraStarting.current=false;
    const keepCamera=mode==='guided'&&captureMode==='guided'&&captureContext?.countSessionId===session?.id;
    if(!keepCamera)stopCamera();
    pending.current=null;setPreview('');setReading(null);setSelectedProduct(context?.productId??'');setWeight('');setReason('');setGrossConfirmed(false);setError('');setSearch('');setSavedTaskId('');
    setCaptureMode(mode);setCaptureContext(context);captureGroup.current=crypto.randomUUID();retakeIndex.current=0;
    torchPreference.current=session?.torch_enabled??false;
  }
  function weighCountTask(task:CountTask|null,session:CountSession){
    countSession.current=session;
    if(!task){beginCapture('idle');return;}
    beginCapture('guided',{productId:task.product_id,bottleId:task.open_bottle_id??undefined,countTaskId:task.id,countSessionId:session.id},session);
  }
  async function toggleTorch(){
    const track=stream.current?.getVideoTracks()[0];if(torchBusy||!track)return;const scope=captureGeneration.current;setTorchBusy(true);
    try{const next=await setCameraTorch(track,!torch.enabled);if(!pageActive.current||captureGeneration.current!==scope||stream.current?.getVideoTracks()[0]!==track)return;setTorch(next);torchPreference.current=next.enabled;
      const session=countSession.current;if(captureContext?.countSessionId===session?.id&&session?.status==='active'){
        try{const state=await api('/api/counts',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({request_id:crypto.randomUUID(),bar_area_id:areaId,session_id:session.id,revision:session.revision,action:'torch',enabled:next.enabled})}) as CountState;if(!pageActive.current||captureGeneration.current!==scope)return;countSession.current=state.session;setCountRefresh(n=>n+1);}catch{if(!pageActive.current||captureGeneration.current!==scope)return;setTorch(t=>({...t,message:t.message+' · Preference could not be saved; count progress is unchanged.'}));setCountRefresh(n=>n+1);}
      }
    }finally{if(pageActive.current&&captureGeneration.current===scope)setTorchBusy(false);}
  }

  async function signIn(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError('');
    const form = new FormData(event.currentTarget);
    try {
      const { error } = await client!.auth.signInWithPassword({ email: String(form.get('email')), password: String(form.get('password')) });
      if (error) throw error;
    } catch (e) { setError(e instanceof Error ? e.message : 'Sign in failed.'); }
    finally { setBusy(false); }
  }
  async function openCamera() {
    if (cameraStarting.current) return;
    const scope=captureGeneration.current;
    cameraStarting.current = true; setBusy(true); setError(''); setMessage(''); setCameraReady(false);
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera needs HTTPS and browser camera support. Open the app on a supported phone browser.');
      stream.current?.getTracks().forEach(t => t.stop());
      const media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false });
      if(!pageActive.current||captureGeneration.current!==scope){media.getTracks().forEach(t=>t.stop());return;}
      if(document.hidden){media.getTracks().forEach(t=>t.stop());throw new Error('Return to the app to open the camera.');}
      stream.current = media; setCameraOn(true);
      if (video.current) { video.current.srcObject = media; await video.current.play(); }
      const track=media.getVideoTracks()[0];const result=await setCameraTorch(track,torchPreference.current);if(pageActive.current&&captureGeneration.current===scope&&stream.current===media)setTorch(result);
    } catch (e) {if(pageActive.current&&captureGeneration.current===scope){stopCamera();setError(e instanceof Error?`Camera unavailable: ${e.message}`:'Allow camera access and retry.');}}
    finally {if(pageActive.current&&captureGeneration.current===scope){cameraStarting.current=false;setBusy(false);}}
  }
  async function analyze() {
    if (!pending.current) return;
    const scope=captureGeneration.current;
    setBusy(true); setError('');
    try {
      const form = new FormData();
      form.set('photo', pending.current.photo, 'capture.jpg'); form.set('request_id', pending.current.id);
      if(knownProduct)form.set('known_product_id',knownProduct.id);
      if(captureContext?.countTaskId)form.set('count_task_id',captureContext.countTaskId);
      captureGroup.current??=crypto.randomUUID();form.set('capture_group_id',captureGroup.current);form.set('retake_index',String(retakeIndex.current));
      form.set('captured_at', pending.current.capturedAt); form.set('bar_area_id', areaId);
      const result: Reading = await api('/api/analyze', { method: 'POST', body: form });
      if(!pageActive.current||captureGeneration.current!==scope)return;
      setReading(result); setSelectedProduct(knownProduct?.id??result.result?.product_id??'');
      setWeight(result.gross_weight_g === null ? '' : ouncesFromGrams(result.gross_weight_g));
      setGrossConfirmed(false); setReason('');
    } catch (e) {if(pageActive.current&&captureGeneration.current===scope)setError(e instanceof Error?e.message:'Photo not analyzed. Retry.');}
    finally {if(pageActive.current&&captureGeneration.current===scope)setBusy(false);}
  }
  async function capture() {
    if (lock.current || !video.current?.videoWidth) return;
    const scope=captureGeneration.current;
    lock.current = true; setBusy(true); setMessage('');
    try {
      const photo = await captureCameraPhoto(video.current);
      if(!pageActive.current||captureGeneration.current!==scope)return;
      pending.current = { photo, id: crypto.randomUUID(), capturedAt: new Date().toISOString() };
      setPreview(URL.createObjectURL(photo)); await analyze();
    } catch (e) {if(pageActive.current&&captureGeneration.current===scope){setError(e instanceof Error?e.message:'Capture failed.');setBusy(false);}}
    finally {if(pageActive.current&&captureGeneration.current===scope)lock.current=false;}
  }
  function resetPhoto(retake=true) {if(retake)retakeIndex.current++;pending.current = null;setPreview('');setReading(null);setWeight('');setError('');setReason('');setGrossConfirmed(false);setBottleChoice({bottle_id:null,mode:'',version:0,additional:0,ready:false}); }
  async function save() {
    if (lock.current || !reading) return;
    lock.current = true; setBusy(true); setError('');
    try {
      await api('/api/measurements', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ attempt_id: reading.attempt_id, product_id: selectedProduct, gross_weight_g: confirmedGrams(weight, reading.gross_weight_g), reason, gross_confirmed: grossConfirmed, bottle_id:bottleChoice.bottle_id, mode:bottleChoice.mode, version:bottleChoice.version,additional:bottleChoice.additional,...(captureContext?.countTaskId?{count_task_id:captureContext.countTaskId}:{}) }) });
      const savedName = catalog.find(p => p.id === selectedProduct)?.name ?? 'Bottle';
      resetPhoto(false);captureGroup.current=crypto.randomUUID();retakeIndex.current=0;setMessage(`${savedName} saved.`);
      if(captureContext?.countTaskId)setSavedTaskId(captureContext.countTaskId);
      try { await refresh(); } catch { setError('Measurement saved, but history could not refresh. Open History to retry.'); }
    } catch (e) { setError(e instanceof Error ? e.message : 'Not saved. Retry.'); }
    finally { setBusy(false); lock.current = false; }
  }
  async function addProduct(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError('');
    const form = new FormData(event.currentTarget);
    try {
      await api('/api/catalog', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ organization_id: area?.organization_id, brand: form.get('brand')||null, name: form.get('name'), category: form.get('category')||null, size_ml: form.get('size_ml')?Number(form.get('size_ml')):null, barcode: form.get('barcode') || null, tare_weight_g: form.get('tare') ? gramsFromOunces(Number(form.get('tare'))) : null }) });
      setAdding(false); setMessage('Product added to your catalog.'); await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Product not saved.'); }
    finally { setBusy(false); }
  }

  return <div className="app-shell">
    <aside className="sidebar">
      <a className="brand" href="/" aria-label="Closing Pour home"><span className="brand-mark">CP<span>—</span></span><span>Closing<br/><strong>Pour</strong></span></a>
      <div className="workspace-label">BAR OPERATIONS</div>
      <nav aria-label="Main navigation">{([
        ['count', 'camera', 'Inventory Count'], ['catalog', 'list', 'Inventory & catalog'], ['history', 'clock', 'Measurements']
      ] as const).map(([key, icon, label]) => <button key={key} className={tab === key ? 'nav-item active' : 'nav-item'} onClick={() => { if (!busy && !preview) { if(worksheetDirty&&key!==tab&&!window.confirm('Leave the unsaved inventory worksheet?'))return;setWorksheetDirty(false);setTab(key);if(key!=='count'){captureGeneration.current++;setTorchBusy(false);setCaptureMode('idle');setCaptureContext(null);setSavedTaskId('');} setError(''); setMessage(''); setSearch(''); } }} disabled={busy || !!preview}><Icon name={icon}/><span>{label}</span></button>)}{memberships.some(m=>m.role==='owner') && !preview && !busy && <a className="nav-item" href="/validation" style={{textDecoration:'none'}}>Validation Lab</a>}</nav>
      <div className="sidebar-bottom"><span className="pilot-label">P0 · MEASUREMENT PILOT</span><p>One bottle.<br/>One scale.<br/>One clear photo.</p><small>Real readings. Always reviewed.</small></div>
    </aside>
    <main>
      <header className="topbar"><span className="breadcrumb">WORKSPACE <span>/</span> {tab === 'count' ? 'Inventory Count' : tab === 'catalog' ? 'Inventory & catalog' : 'Measurements'}</span><div className="account"><span className="badge">Pilot</span>{signedIn && <button className="text-button" disabled={busy || !!preview} onClick={async () => { if(worksheetDirty&&!window.confirm('Sign out and discard the unsaved worksheet?'))return;setWorksheetDirty(false);stopCamera(); await client?.auth.signOut(); setProducts([]); setHistory([]); setAreas([]); setMemberships([]); setAreaId(''); setPhotoUrl(''); }}>Sign out</button>}</div></header>
      <div className="content">
        <div className="page-heading"><div><p className="eyebrow">{tab === 'count' ? 'COUNT WITH CONFIDENCE' : tab === 'catalog' ? 'YOUR KNOWN PRODUCTS' : 'THE ORIGINAL RECORD'}</p><h1>{tab === 'count' ? 'Inventory Count' : tab === 'catalog' ? 'Inventory & catalog' : 'Measurements'}</h1><p className="subtitle">{tab === 'count' ? 'Weigh. Photo. Confirm. Next bottle.' : tab === 'catalog' ? 'Match bottles against the products your bar actually carries.' : 'Every saved reading, linked to its source photograph.'}</p></div>{signedIn && areas.length > 0 && <label className="area-select">Bar area<select value={areaId} disabled={busy || !!preview} onChange={e => {if(worksheetDirty&&!window.confirm('Change area and discard the unsaved worksheet?'))return;setWorksheetDirty(false);captureGeneration.current++;setTorchBusy(false);stopCamera();setAreaId(e.target.value);setCaptureContext(null);setCaptureMode('idle');setSavedTaskId('');setCountRefresh(0);torchPreference.current=false;countSession.current=null;}}>{areas.map(a => <option key={a.id} value={a.id}>{a.locations?.name} · {a.name}</option>)}</select></label>}</div>
        {error && <div className="notice error" role="alert">{error}</div>}
        {message && <div className="notice success" role="status"><Icon name="check"/>{message}</div>}
        {!config && <div className="notice" role="status">Checking setup…</div>}
        {config && (!config.auth || !config.storage || !config.vision) && <section className="setup-panel"><div><p className="eyebrow">BEFORE THE FIRST REAL COUNT</p><h2>Connect your pilot workspace</h2><p>The photo workflow is built for live services. Complete setup to start measuring your bottles.</p></div><ul className="setup-list"><li><span className={config.auth ? 'done' : ''}>{config.auth ? '✓' : '1'}</span><div><strong>Account & product database</strong><small>{config.auth ? 'Credentials configured' : 'Configure Supabase and apply the database migration'}</small></div></li><li><span className={config.storage ? 'done' : ''}>{config.storage ? '✓' : '2'}</span><div><strong>Private photo storage</strong><small>{config.storage ? 'Server credential configured' : 'Configure the server storage credential'}</small></div></li><li><span className={config.vision ? 'done' : ''}>{config.vision ? '✓' : '3'}</span><div><strong>Bottle & scale recognition</strong><small>{config.vision ? 'Provider credentials configured' : 'Configure a vision API key and model'}</small></div></li></ul><p className="fine-print">Configuration checks do not verify connectivity. Setup instructions are in the project README.</p></section>}
        {config?.auth && !authReady && <p role="status">Restoring your session…</p>}{config?.auth && authReady && !signedIn && <section className="login-panel"><div><p className="eyebrow">WELCOME BACK</p><h2>Sign in to your bar</h2><p>Use the account provisioned for your pilot.</p></div><form onSubmit={signIn}><label>Email<input type="email" name="email" autoComplete="username" required/></label><label>Password<input type="password" name="password" autoComplete="current-password" required/></label><button className="primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button></form></section>}
        {signedIn && !areas.length && <div className="notice">Your account has no assigned bar area. An owner must provision your organization membership and bar area before you can count.</div>}
        {tab === 'count' && <>
          {signedIn&&area&&<InventoryCount key={area.id} area={area.id} products={catalog} manager={isManager} busy={busy||torchBusy} hasCapture={!!preview} activeTaskId={captureContext?.countTaskId} refreshVersion={countRefresh} savedTaskId={savedTaskId} request={api} onState={onCountState} onWeigh={weighCountTask} onBusy={setBusy}/>}
          {signedIn&&area&&<div className="single-measurement-actions"><p>Or take a single measurement:</p><div className="button-row"><button className="secondary" disabled={busy||!!preview} onClick={()=>beginCapture('known')}>Weigh a known product</button><button className="secondary" disabled={busy||!!preview} onClick={()=>beginCapture('unknown')}>Identify an unknown bottle</button></div></div>}
          {captureMode!=='idle'&&<div className="count-grid"><section className="capture-card" aria-label="Bottle measurement">
            <div className="section-heading"><div><span className="step">01</span><h2>{knownProduct?'Read the scale':'Bottle + scale'}</h2></div><span className="small-label">{captureMode==='guided'?'GUIDED COUNT':'SINGLE MEASUREMENT'}</span></div>
            {knownProduct&&<div className="known-product"><strong>{knownProduct.name}</strong><span>{knownProduct.brand?knownProduct.brand+' · ':''}{knownProduct.size_ml===null?'Size not recorded':knownProduct.size_ml+' mL'}</span><small>Product selected · label recognition is not required</small></div>}
            {captureMode==='known'&&!preview&&<div className="capture-product-picker"><label>Find a known product<input disabled={busy||cameraOn} value={search} onChange={e=>setSearch(e.target.value)} placeholder="Product, brand or size"/></label><label>Product to weigh<select value={captureContext?.productId??''} disabled={busy||cameraOn} onChange={e=>beginCapture('known',e.target.value?{productId:e.target.value}:null)}><option value="">Choose the product</option>{catalog.filter(p=>filtered.includes(p)||p.id===captureContext?.productId).map(p=><option key={p.id} value={p.id}>{p.name} · {p.size_ml??'unknown'} mL</option>)}</select></label></div>}
            {captureMode==='unknown'&&catalog.length>250&&<p className="notice">This catalog needs a narrower selection. Choose “Weigh a known product” above before opening the camera.</p>}
            <div className={`viewfinder ${cameraOn || preview ? 'live' : ''}`}>
              <video ref={video} playsInline muted autoPlay onLoadedData={() => setCameraReady(true)} className={cameraOn && !preview ? 'camera-video' : 'camera-video hidden'}/>
              {preview ? <img src={preview} alt="Captured bottle and scale for confirmation" className="capture-preview"/> : <div className={cameraOn ? 'camera-guide' : 'camera-empty'}>{!cameraOn && <><span className="camera-symbol"><Icon name="camera" size={42}/></span><h3>Ready when you are</h3><p>{knownProduct?'Make the scale digits and unit clear. Keep the bottle in view for the record.':'Keep a recognizable label and the scale display in the same frame.'}</p></>}<div className="frame-corners" aria-hidden="true"><i/><i/><i/><i/></div>{cameraOn&&<span className="framing-hint">{knownProduct?'Scale display + bottle in view':'Product label + scale display'}</span>}</div>}
              {cameraOn&&!preview&&<button className="torch-toggle" aria-pressed={torch.enabled} disabled={busy||torchBusy||!torch.supported} onClick={()=>void toggleTorch()}>{torchBusy?'Changing torch…':torch.supported?'Torch '+(torch.enabled?'ON':'OFF'):'Torch unavailable'}</button>}
              {busy&&preview&&<div className="processing" role="status"><span className="spinner"/>{reading?'Saving measurement…':knownProduct?'Reading the scale…':'Reading label and scale…'}</div>}
            </div>
            {cameraOn&&!preview&&torch.message&&<p className="torch-status fine-print" role="status">{torch.message}</p>}
            {!reading&&<div className="capture-footer"><p><strong>Before weighing:</strong> empty scale reads 0 oz. Place one bottle on it. Do not press tare with the bottle on the scale.</p>{!preview?cameraOn?<div className="button-row"><button className="secondary" disabled={busy||torchBusy} onClick={stopCamera}>Close camera</button><button className="primary" disabled={busy||torchBusy||!cameraReady} onClick={capture}><Icon name="camera"/>Take photo</button></div>:<button className="primary full" disabled={!ready||busy} onClick={openCamera}><Icon name="camera"/>Open camera</button>:<div className="button-row"><button className="secondary" disabled={busy} onClick={()=>resetPhoto()}>Retake</button><button className="primary" disabled={busy} onClick={analyze}>Retry reading</button></div>}{!ready&&<small className="disabled-hint">{!signedIn?'Sign in to use the camera.':!catalog.length?'Add a product before measuring.':captureMode!=='unknown'&&!knownProduct?'Choose the product to weigh.':captureMode==='unknown'&&catalog.length>250?'Choose a known product for this catalog.':'Finish workspace setup to begin.'}</small>}</div>}
            {reading&&<div className="review"><div className="section-heading"><h2>Confirm measurement</h2><span className="badge">{knownProduct?'Selected product':identityLevel==='high'?'Strong product suggestion':identityLevel==='medium'?'Check product suggestion':'Choose product'}</span></div>
              {reading.error&&<p className="review-warning">{reading.error}</p>}
              {reading.result?.inference_errors?.product&&!knownProduct&&<p className="review-warning">Product: {reading.result.inference_errors.product}</p>}
              {reading.result?.inference_errors?.scale&&<p className="review-warning">Scale: {reading.result.inference_errors.scale}</p>}
              {!!reading.result?.issues.length&&<p className="fine-print">Photo notes: {reading.result.issues.map(i=>i.replaceAll('_',' ')).join(', ')}.</p>}
              {!knownProduct&&<>{!!reading.result?.ranked_candidates?.length&&<section className="product-suggestions"><h3>Possible catalog matches</h3><p className="fine-print">Suggestion confidence helps you review the match; it is not measured accuracy.</p>{reading.result.ranked_candidates.map(candidate=>{const p=catalog.find(p=>p.id===candidate.product_id);return p?<button type="button" className={'candidate-choice '+(selectedProduct===p.id?'selected':'')} key={p.id} onClick={()=>setSelectedProduct(p.id)} aria-pressed={selectedProduct===p.id}><strong>{p.name} · {p.size_ml??'unknown'} mL</strong><span>{Math.round(candidate.confidence*100)}% suggestion confidence</span><small>{candidate.evidence}</small></button>:null;})}</section>}{!reading.result?.ranked_candidates?.length&&reading.result?.candidate_product_ids?.length?<section className="product-suggestions"><h3>Possible catalog matches</h3>{reading.result.candidate_product_ids.map(id=>{const p=catalog.find(p=>p.id===id);return p?<button type="button" className="candidate-choice" key={id} onClick={()=>setSelectedProduct(id)}>{p.name} · {p.size_ml??'unknown'} mL</button>:null;})}</section>:null}{!reading.result?.product_id&&!reading.result?.ranked_candidates?.length&&!reading.result?.candidate_product_ids?.length&&<p className="fine-print">No catalog match found from this photo. Choose the product below; any readable weight is retained.</p>}<label>Find product<input placeholder="Brand, name or bottle size" value={search} onChange={e=>setSearch(e.target.value)}/></label><label>Product & bottle size<select value={selectedProduct} onChange={e=>setSelectedProduct(e.target.value)}><option value="">Choose the exact bottle</option>{catalog.filter(p=>filtered.includes(p)||p.id===selectedProduct).map(p=><option key={p.id} value={p.id}>{p.name} · {p.size_ml??'unknown'} mL</option>)}</select></label></>}
              <label>Gross scale weight (mass oz)<input type="number" inputMode="decimal" min="0.001" max="1763.698" step="0.001" value={weight} onChange={e=>setWeight(e.target.value)}/></label><p className="fine-print">{scaleLevel==='low'?'Check or enter every digit and the unit on the scale.':'Check the scale digits before saving.'} Mass ounces (oz) measure weight, not liquid volume. Gram and kilogram readings are converted automatically.{reading.result?.raw_scale_text&&<> Raw scale text: <strong>{reading.result.raw_scale_text}</strong>.</>}</p>
              {selectedProduct&&<BottleReview key={selectedProduct+':'+(captureContext?.bottleId??'')} area={areaId} product={selectedProduct} gross={confirmedGrams(weight,reading.gross_weight_g)} request={api} onChange={setBottleChoice} pinnedBottleId={captureContext?.bottleId}/>}
              {needsReason&&<label>Reason for correction / manual confirmation<input value={reason} minLength={3} maxLength={500} onChange={e=>setReason(e.target.value)} placeholder="E.g. scale digits readable to me; glare in photo" required/></label>}<label className="checkbox-label"><input type="checkbox" checked={grossConfirmed} onChange={e=>setGrossConfirmed(e.target.checked)}/><span>I checked the selected product and gross scale weight. The empty scale read zero before weighing.</span></label><div className="button-row"><button className="secondary" onClick={()=>resetPhoto()} disabled={busy}>Retake</button><button className="primary" onClick={save} disabled={busy||!bottleChoice.ready||!selectedProduct||!Number.isFinite(Number(weight))||Number(weight)<=0||confirmedGrams(weight,reading.gross_weight_g)>50000||!grossConfirmed||(needsReason&&reason.trim().length<3)}>{captureMode==='guided'?'Save & next bottle':'Save measurement'} <Icon name="check"/></button></div><p className="fine-print">Saved photo attempts and corrections remain available for field review.</p>
            </div>}
          </section><aside className="count-side"><section className="guide-card"><p className="eyebrow">A CLEAR SCALE READING</p><h2>{knownProduct?'The product is already known.':'Label and scale.'}</h2><ol><li><span>1</span><div><strong>Scale display</strong><p>Keep all digits and the unit sharp. Use mass oz, not fl oz.</p></div></li><li><span>2</span><div><strong>{knownProduct?'Bottle in view':'Recognizable label'}</strong><p>{knownProduct?'Keep the bottle visible for the photo record. Label recognition is not required.':'Show the recognizable label. Bottle size comes from your selected catalog product.'}</p></div></li></ol><div className="guide-note">Glare or a hidden digit?<br/><strong>Retake or correct the reading before saving.</strong></div></section><section className="recent-card"><div className="section-heading"><h2>Recent readings</h2><span className="count-number">{history.filter(h=>h.bar_area_id===areaId).length}</span></div>{history.filter(h=>h.bar_area_id===areaId).slice(0,3).map(h=><div className="recent-item" key={h.id}><div><strong>{h.products.name}</strong><small>{h.products.size_ml} mL · {new Date(h.measured_at).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}</small></div><b>{ouncesFromGrams(Number(h.gross_weight_g))} <small>oz</small></b></div>)}{!history.some(h=>h.bar_area_id===areaId)&&<div className="empty-recent"><Icon name="clock" size={28}/><p>No saved readings yet.</p></div>}</section><p className="scope-note">Confirmed readings update open bottles. Liquid volume remains unknown unless reliable bottle calibration is available.</p></aside></div>}
        </>}
        {tab === 'catalog' && <section className="catalog-panel"><div className="toolbar"><h2>Inventory & catalog</h2>{isManager&&<button className="primary" disabled={busy} onClick={() => setAdding(!adding)}><Icon name={adding ? 'close' : 'plus'}/>{adding ? 'Cancel' : 'Add product'}</button>}</div>{isManager&&adding && <form className="product-form" onSubmit={addProduct}><h2>Add a known product</h2><div className="form-grid"><label>Brand (optional)<input name="brand" maxLength={100}/></label><label>Product name<input name="name" required maxLength={160}/></label><label>Category (optional)<input name="category" maxLength={60} placeholder="Vodka, gin, whiskey…"/></label><label>Bottle size (mL, optional)<input name="size_ml" type="number" inputMode="numeric" min="1" max="20000" step="1"/></label><label>Barcode (optional)<input name="barcode" inputMode="numeric" pattern="[0-9]{8}|[0-9]{12}|[0-9]{13}|[0-9]{14}"/></label><label>Empty bottle tare (oz, optional)<input name="tare" type="number" inputMode="decimal" min="0" max="352.739" step="0.001"/></label></div><p className="fine-print">Only product name is required. Liquid volume is available only when a reliable bottle calibration is recorded.</p><button className="primary" disabled={busy}>Save product</button></form>}{area && <InventoryManager manager={isManager} key={area.id} organization={area.organization_id} area={area.id} areas={areas} products={catalog} inactiveProducts={inactiveProducts.filter(p=>p.organization_id===area.organization_id)} request={api} refresh={refresh} onBusy={setBusy} onDirty={setWorksheetDirty} onCount={(productId:string,bottleId?:string)=>{if(worksheetDirty&&!window.confirm('Leave the unsaved inventory draft?'))return;setWorksheetDirty(false);beginCapture('known',{productId,bottleId});setTab('count');}}/>}</section>}
        {tab === 'history' && <section className="history-panel"><div className="toolbar"><h2>Saved measurements</h2><button className="secondary" disabled={!signedIn || busy} onClick={() => refresh().catch(e => setError(e.message))}>Refresh</button></div><p className="fine-print">Latest 100 accessible readings. Staff see their own entries. Weight is gross mass, not liquor volume.</p>{history.filter(h => h.bar_area_id === areaId).map(h => <article className="history-row" key={h.id}><div><strong>{h.products.brand} {h.products.name}</strong><small>{h.products.size_ml} mL · {h.bar_areas.name} · {new Date(h.measured_at).toLocaleString()}</small>{h.reason && <p>{h.reason}</p>}</div><b>{ouncesFromGrams(Number(h.gross_weight_g))} oz</b><button className="secondary" onClick={async () => { try { const data = await api(`/api/photos/${h.id}`); setPhotoUrl(data.url); } catch (e) { setError(e instanceof Error ? e.message : 'Photo unavailable.'); } }}>Source photo</button></article>)}{!history.some(h => h.bar_area_id === areaId) && <div className="empty-state"><Icon name="clock" size={36}/><h2>No measurements saved</h2><p>Confirmed readings and their photographs will appear here.</p></div>}</section>}
        <footer className="page-footer"><span>CLOSING POUR</span><span>Use the phone and scale you already own.</span></footer>
      </div>
    </main>
    <dialog ref={photoDialog} className="native-photo-dialog" aria-label="Source photograph" onCancel={() => setPhotoUrl('')}><section className="photo-modal"><button className="secondary" autoFocus onClick={() => setPhotoUrl('')}>Close photo <Icon name="close"/></button>{photoUrl && <img src={photoUrl} alt="Original measurement source photograph" onError={() => { setPhotoUrl(''); setError('Photo link expired or unavailable. Open it again to retry.'); }}/>}</section></dialog>
  </div>;
}

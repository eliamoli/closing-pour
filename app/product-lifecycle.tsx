'use client';

import {useEffect,useRef,useState} from 'react';
import type {Product} from '@/lib/contracts';

export type ProductLifecycleAction='archive'|'restore'|'delete';
export type ProductLifecycleChange={product_id:string;action:ProductLifecycleAction;reason:string;confirmation?:string};

const actionLabels:Record<ProductLifecycleAction,string>={archive:'Archive product',restore:'Restore product',delete:'Move product to Trash'};

export default function ProductLifecycle({product,action,busy,onConfirm,onCancel}:{product:Product;action:ProductLifecycleAction;busy:boolean;onConfirm:(change:ProductLifecycleChange)=>Promise<void>;onCancel:()=>void}){
 const [reason,setReason]=useState(''),[confirmation,setConfirmation]=useState(''),[error,setError]=useState('');
 const submitting=useRef(false);
 const mounted=useRef(true);useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 const canConfirm=reason.trim().length>=3&&(action!=='delete'||confirmation===product.name);
 async function submit(event:React.FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(busy||submitting.current||!canConfirm)return;
  submitting.current=true;setError('');
  try{await onConfirm({product_id:product.id,action,reason:reason.trim(),...(action==='delete'?{confirmation}:{})});}
  catch(cause){if(mounted.current)setError((cause as Error).message||'The product could not be updated. Please try again.');}
  finally{submitting.current=false;}
 }
 return <form className="product-lifecycle" onSubmit={event=>void submit(event)} aria-label={actionLabels[action]}>
  <h3>{actionLabels[action]}</h3>
  <p className="product-lifecycle-identity"><strong>{product.name}</strong><span>{product.brand??'Brand not set'} · {product.size_ml===null?'Size not set':`${product.size_ml} mL`}</span></p>
  <p>{action==='archive'?'Archived products leave the active catalog and can be restored at any time.':action==='delete'?'This product will move to Trash. This is recoverable; it does not permanently erase the product.':'This product will return to the active catalog with the same product identity.'} Its measurements, imports and inventory history are retained.</p>
  {action!=='restore'&&<p className="fine-print">This does not change stock. Archive and delete are blocked while the product has sealed stock, an open bottle or an active inventory count in any bar area. Resolve those records before trying again.</p>}
  {error&&<p className="notice error" role="alert">{error}</p>}
  <fieldset disabled={busy}>
   <label>Reason for {action==='delete'?'deleting':action==='archive'?'archiving':'restoring'}<textarea value={reason} onChange={event=>setReason(event.target.value)} maxLength={500} required placeholder="Explain why this product is changing"/></label>
   {action==='delete'&&<label>Type the exact product name to confirm<strong className="product-lifecycle-confirm-name">{product.name}</strong><input value={confirmation} onChange={event=>setConfirmation(event.target.value)} autoComplete="off" spellCheck={false} required placeholder="Enter the name shown above"/></label>}
   <div className="button-row"><button type="submit" className={action==='delete'?'secondary product-lifecycle-danger':'primary'} disabled={!canConfirm}>{busy?'Saving…':actionLabels[action]}</button><button type="button" className="secondary" onClick={onCancel}>Cancel</button></div>
  </fieldset>
 </form>;
}

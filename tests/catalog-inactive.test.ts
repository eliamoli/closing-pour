import test from 'node:test';
import assert from 'node:assert/strict';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {Product} from '../lib/contracts';
import {allProducts,consolidateCatalog} from '../lib/catalog-server';
import {importLifecycleIssue,matchProduct,type DocumentLine} from '../lib/documents';
import {prepareLine,refreshImportDocument,refreshImportLifecycle,rowIssues,validRows,type ReviewLine} from '../lib/import-review';

const org='11111111-1111-4111-8111-111111111111',id='22222222-2222-4222-8222-222222222222',other='33333333-3333-4333-8333-333333333333',old='44444444-4444-4444-8444-444444444444';
const product=(extra:Partial<Product>={}):Product=>({id,organization_id:org,name:'Cointreau',brand:'Cointreau',category:'Liqueur',size_ml:750,barcode:'012345678905',tare_weight_g:null,...extra});
const line=(extra:Partial<DocumentLine>={}):DocumentLine=>({description:'Cointreau',name:'Cointreau',brand:null,category:null,size_ml:750,barcode:null,supplier_sku:null,cases:null,units_per_case:null,individual_quantity:null,quantity:11,quantity_basis:'direct',quantity_present:true,unit_cost:null,line_total:null,...extra});
const timestamp='2026-09-23T15:00:00.000Z';

test('Active catalog excludes archived, deleted and redirected listings; history retains inactive canonical identities',()=>{
 const products=[product(),product({id:other,name:'Archived',archived_at:timestamp}),product({id:old,name:'Deleted',deleted_at:timestamp})];
 assert.deepEqual(consolidateCatalog(products,[]).map(p=>p.id),[id]);
 assert.equal(consolidateCatalog(products,[],{includeInactive:true}).length,3);
 const aliases=consolidateCatalog([product({archived_at:timestamp}),product({id:old,name:'Historical name',deleted_at:timestamp})],[{source_id:old,target_id:id}],{includeInactive:true});
 assert.equal(aliases.length,1);assert.equal(aliases[0].aliases?.[0].id,old);
 assert.equal(consolidateCatalog([product({archived_at:timestamp}),product({id:old})],[{source_id:old,target_id:id}]).length,0);
 const active=consolidateCatalog([product(),product({id:old,name:'Historical name',deleted_at:timestamp})],[{source_id:old,target_id:id}]);
 assert.equal(matchProduct(line({source_product_id:old}),active,null).product_id,id);
});

test('allProducts includes inactive identities only when requested and keeps organization filtering',async()=>{
 const rows=[product(),product({id:other,name:'Archived',archived_at:timestamp}),product({id:old,organization_id:other,name:'Another organization'})];
 const db={from(table:string){let selected=table==='products'?rows:[];let start=0,end=499;const query={select(){return query;},order(){return query;},range(a:number,b:number){start=a;end=b;return query;},eq(key:string,value:string){selected=selected.filter(row=>row[key as keyof Product]===value);return query;},then(resolve:(value:unknown)=>unknown,reject:(error:unknown)=>unknown){return Promise.resolve({data:selected.slice(start,end+1),error:null}).then(resolve,reject);}};return query;}} as unknown as SupabaseClient;
 assert.deepEqual((await allProducts(db,org)).map(p=>p.id),[id]);
 assert.deepEqual(new Set((await allProducts(db,org,{includeInactive:true})).map(p=>p.id)),new Set([id,other]));
});

test('Archived and deleted matches require restoration across name, ID, barcode and supplier SKU imports',()=>{
 for(const lifecycle of [{archived_at:timestamp},{deleted_at:timestamp}]){
  const inactive=product(lifecycle);const aliases=[{supplier:'Vendor',supplier_sku:'COINT-750',product_id:id}];
  for(const source of [line(),line({source_product_id:id,name:'Supplier label'}),line({barcode:'0012345678905',name:'Supplier label'}),line({supplier_sku:'COINT-750',name:'Supplier label'})]){
   const match=matchProduct(source,[inactive],'Vendor',aliases);
   assert.equal(match.product_id,id);assert.equal(match.confidence,'review');assert.match(match.blocked_reason??'',/Restore it in Inventory/);
   const row=prepareLine({...source,match},0);assert.equal(row.create_product,false);assert.equal(row.quantity,11);
   assert.equal(validRows([row]).length,0);assert.match(rowIssues(row).join(' '),/Restore it in Inventory/);
   assert.equal(validRows([{...row,product_id:id,create_product:false}]).length,0);
   assert.equal(validRows([{...row,product_id:null,create_product:true,separate_product:true}]).length,0);
   assert.deepEqual(rowIssues({...row,skip:true}),[]);
   for(const mode of ['catalog','count','delivery'])assert.equal(validRows([row],false,mode).length,0);
  }
 }
});

test('Lifecycle commit guard catches stale selected IDs and conflicting inactive identifiers without changing valid variants',()=>{
 const inactive=product({archived_at:timestamp});const active=product({id:other,name:'Other product',barcode:'012345678912'});const products=[inactive,active];
 assert.match(importLifecycleIssue({...line({name:active.name}),product_id:id},products,null)??'',/archived/);
 assert.match(importLifecycleIssue({...line({name:active.name,source_product_id:id}),product_id:other},products,null)??'',/archived/);
 assert.match(importLifecycleIssue({...line({name:active.name,barcode:inactive.barcode}),product_id:other},products,null)??'',/archived/);
 assert.match(importLifecycleIssue({...line({name:active.name,supplier_sku:'OLD'}),product_id:other},products,'Vendor',[{supplier:'Vendor',supplier_sku:'OLD',product_id:id}])??'',/archived/);
 assert.equal(importLifecycleIssue(line({size_ml:1140}),products,null),null);
 assert.equal(matchProduct(line({size_ml:1140}),products,null).confidence,'new');
 assert.equal(importLifecycleIssue(line({name:active.name,barcode:active.barcode}),products,null),null);
 const unknown=matchProduct(line({source_product_id:old}),products,null);assert.equal(unknown.confidence,'review');assert.equal(unknown.product_id,null);
});

test('Historical redirect IDs and supplier matches lead to the inactive retained product, never a new listing',()=>{
 const products=consolidateCatalog([product({archived_at:timestamp}),product({id:old,name:'Old label'})],[{source_id:old,target_id:id}],{includeInactive:true});
 for(const source of [line({source_product_id:old,name:'Old label'}),line({supplier_sku:'OLD',name:'Old label'})]){
  const aliases=[{supplier:'Vendor',supplier_sku:'OLD',product_id:old}];const match=matchProduct(source,products,'Vendor',aliases);
  assert.equal(match.product_id,id);assert.equal(match.confidence,'review');assert.match(importLifecycleIssue(source,products,'Vendor',aliases)??'',/archived/);
 }
});

test('Reopening a stale import draft blocks inactive rows and preserves edits, quantities, skips and source errors',()=>{
 const source=line({quantity:15});const original=prepareLine({...source,match:matchProduct(source,[product()],null)},0,7);
 const edited={...original,quantity:0,skip:true,selected:false,source_errors:{size_ml:'Check the bottle size'},server_error:'Original validation error'};
 const body={supplier:'Vendor',lines:[edited],warnings:['Original warning']};
 const refreshed=refreshImportDocument(body,[product({deleted_at:timestamp})]) as typeof body;
 assert.equal(refreshed.lines[0].quantity,0);assert.equal(refreshed.lines[0].quantity_present,true);assert.equal(refreshed.lines[0].version,7);
 assert.equal(refreshed.lines[0].skip,true);assert.equal(refreshed.lines[0].selected,false);assert.deepEqual(refreshed.lines[0].source_errors,edited.source_errors);assert.equal(refreshed.lines[0].server_error,edited.server_error);
 assert.match(refreshed.lines[0].match?.blocked_reason??'',/deleted/);
 assert.equal(body.lines[0].match?.blocked_reason,undefined);assert.deepEqual(refreshed.warnings,body.warnings);
 const restored=refreshImportLifecycle(refreshed.lines[0],[product()],null) as ReviewLine;
 assert.equal(restored.match?.blocked_reason,undefined);assert.equal(restored.match?.confidence,'exact');assert.equal(restored.quantity,0);
 assert.deepEqual(refreshImportDocument({draft:null},[product()]),{draft:null});
 assert.equal(refreshImportLifecycle(null,[product()],null),null);
 assert.doesNotThrow(()=>refreshImportLifecycle({...original,name:123,brand:{},barcode:[],source_product_id:99},[product({archived_at:timestamp})],null));
});

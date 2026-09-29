import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {parseInventoryTemplate} from '../lib/inventory-template';
import {prepareLine, reviewSummary, rowIssues, validRows} from '../lib/import-review';
import {defaultImportMode, inventoryLinePayload, matchProduct, reviewedLine} from '../lib/documents';
import type {Product} from '../lib/contracts';

const org='11111111-1111-4111-8111-111111111111';
const owner='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const staff='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
type Receipt={row_key:string;product_id?:string;already_imported?:boolean};
type Result={products:number;created:number;matched:number;bottles:number;receipts:Receipt[];errors:{row_key:string;error:string}[]};
type Balance={sealed_bottles:number|null;version:number};

test('Physical inventory re-import reconciles existing SKUs through the parsed review and ledger boundary',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create schema auth;create schema storage;create table auth.users(id uuid primary key);
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
 for(const path of ['supabase/migrations/0001_p0.sql','supabase/inventory-setup.sql','supabase/live-inventory.sql','supabase/live-documents.sql','supabase/import-usability.sql','supabase/import-reconciliation.sql'])await db.exec(await readFile(path,'utf8'));
 await db.exec(`insert into auth.users values('${owner}'),('${staff}');
 insert into organizations(id,name) values('${org}','Reimport fixture bar');
 insert into memberships values('${org}','${owner}','owner'),('${org}','${staff}','staff');
 insert into locations(id,organization_id,name) values('${org}','${org}','Main');
 insert into bar_areas(id,organization_id,location_id,name) values('${org}','${org}','${org}','Main');
 set role authenticated;select set_config('request.jwt.claim.sub','${owner}',false);`);
 const base={mode:'count',supplier:null,invoice_number:null,invoice_date:null,duplicate_reason:'',update_costs:false};
 async function doc(sha=randomUUID().replaceAll('-','').repeat(2),kind='inventory'){
  const id=randomUUID();await db.exec('reset role');
  await db.query("insert into inventory_documents(id,organization_id,user_id,kind,filename,storage_path,mime_type,byte_size,sha256) values($1,$2,$3,$4,'fixture.csv',$1::uuid::text,'text/csv',20,$5)",[id,org,owner,kind,sha]);
  await db.exec('set role authenticated');return id;
 }
 async function seed(name:string,size:number|null,quantity:number|null,metadata:{brand?:string;category?:string;barcode?:string}={}){
  const id=randomUUID();await db.exec('reset role');
  await db.query('insert into products(id,organization_id,name,size_ml,brand,category,barcode) values($1,$2,$3,$4,$5,$6,$7)',[id,org,name,size,metadata.brand??null,metadata.category??null,metadata.barcode??null]);
  await db.query('insert into inventory_balances(organization_id,bar_area_id,product_id,sealed_bottles) values($1,$1,$2,$3)',[org,id,quantity]);
  await db.exec('set role authenticated');return id;
 }
 async function balance(id:string){return (await db.query<Balance>('select sealed_bottles,version from inventory_balances where bar_area_id=$1 and product_id=$2',[org,id])).rows[0];}
 async function countProducts(){return (await db.query<{n:number}>('select count(*)::integer n from products')).rows[0].n;}
 async function events(id:string){return (await db.query<{event_type:string;sealed_delta:number|null;sealed_after:number|null;source:Record<string,unknown>}>('select event_type,sealed_delta,sealed_after,source from inventory_events where product_id=$1 order by created_at,id',[id])).rows;}
 async function review(csv:string){
  const parsed=parseInventoryTemplate(csv)!;assert.ok(parsed,'CSV must use the deterministic parser');
  const products=(await db.query<Product>('select id,organization_id,name,brand,category,size_ml,barcode,tare_weight_g from products')).rows;
  const lines=await Promise.all(parsed.lines.map(async(line,i)=>{
   const match=matchProduct(line,products,parsed.supplier);
   return prepareLine({...line,match},i,match.product_id?(await balance(match.product_id))?.version??0:0);
  }));
  const mode=defaultImportMode('inventory',parsed.lines);
  return {lines,mode,payloads:()=>lines.map(line=>inventoryLinePayload(reviewedLine.parse(Object.fromEntries(Object.keys(reviewedLine.shape).map(key=>[key,line[key as keyof typeof line]]))),mode))};
 }
 async function confirm(id:string,lines:unknown[],body:Record<string,unknown>={},request=randomUUID()){
  return (await db.query<{r:Result}>('select confirm_inventory_document($1,$2,$3,$4::jsonb) r',[request,org,id,JSON.stringify({...base,...body,lines})])).rows[0].r;
 }

 await t.test('Cointreau keeps its product ID and metadata, receives 11 sealed bottles, and records the correction',async()=>{
  const id=await seed('Cointreau',750,0,{brand:'Cointreau',category:'Orange Liqueur',barcode:'012345678905'});
  const before=await countProducts();
  const prepared=await review('Product,Bottle Size,Sealed Bottles,Brand,Category,Barcode,Units per Package\nCointreau,750 mL,11,,,,1');
  assert.equal(prepared.mode,'count');assert.equal(prepared.lines[0].product_id,id);assert.equal(prepared.lines[0].create_product,false);
  assert.equal(reviewSummary(prepared.lines).matched,1);assert.equal(reviewSummary(prepared.lines).newProducts,0);
  const attemptedDuplicate={...prepared.lines[0],product_id:null,create_product:true};
  assert.match(rowIssues(attemptedDuplicate).join(' '),/existing product matches/);assert.equal(validRows([attemptedDuplicate]).length,0);
  assert.equal(reviewSummary([attemptedDuplicate]).likelyDuplicates,1);
  const result=await confirm(await doc(),prepared.payloads());
  assert.equal(result.products,1,JSON.stringify(result.errors));assert.equal(result.created,0);assert.equal(result.matched,1);assert.equal(result.receipts[0].product_id,id);
  assert.equal((await balance(id)).sealed_bottles,11);assert.equal(await countProducts(),before);
  assert.deepEqual((await db.query('select brand,category,barcode,size_ml from products where id=$1',[id])).rows[0],{brand:'Cointreau',category:'Orange Liqueur',barcode:'012345678905',size_ml:750});
  const audit=await events(id);assert.equal(audit.length,1);assert.equal(audit[0].event_type,'PHYSICAL_RECONCILIATION');assert.equal(audit[0].sealed_delta,11);assert.equal(audit[0].sealed_after,11);
  assert.equal(audit[0].source.previous_sealed,0);assert.equal(audit[0].source.imported_sealed,11);assert.equal(audit[0].source.operation,'set_current_inventory');
 });

 await t.test('Compadre 750 mL and 1.14 L remain two existing SKUs with independent counts',async()=>{
  const small=await seed('Compadre Vodka',750,0);const large=await seed('Compadre Vodka',1140,0);const before=await countProducts();
  const prepared=await review('Product,Bottle Size,Sealed Bottles\nCompadre Vodka,750 mL,7\nCOMPADRE   VODKA,1.14 L,3');
  assert.deepEqual(prepared.lines.map(l=>l.product_id),[small,large]);assert.deepEqual(prepared.lines.map(l=>l.create_product),[false,false]);
  const result=await confirm(await doc(),prepared.payloads());assert.equal(result.products,2,JSON.stringify(result.errors));assert.equal(result.created,0);
  assert.equal((await balance(small)).sealed_bottles,7);assert.equal((await balance(large)).sealed_bottles,3);assert.equal(await countProducts(),before);
  const wrongSize={...prepared.payloads()[0],version:(await balance(small)).version,size_ml:1140};
  const rejected=await confirm(await doc(),[wrongSize]);assert.equal(rejected.products,0);assert.match(rejected.errors[0].error,/Bottle sizes differ/);assert.equal((await balance(small)).sealed_bottles,7);
 });

 await t.test('Physical baseline replaces four with nine, and optimistic locking prevents stale overwrites',async()=>{
  const id=await seed('Baseline Gin',750,4);const prepared=await review('Product,Bottle Size,Sealed Bottles\nBaseline Gin,750,9');
  const result=await confirm(await doc(),prepared.payloads());assert.equal(result.products,1,JSON.stringify(result.errors));assert.equal((await balance(id)).sealed_bottles,9);
  const audit=await events(id);assert.equal(audit[0].sealed_delta,5);assert.equal(audit[0].source.previous_sealed,4);assert.equal(audit[0].source.imported_sealed,9);
  const stale=await confirm(await doc(),[{...prepared.payloads()[0],quantity:12}]);assert.equal(stale.products,0);assert.match(stale.errors[0].error,/Inventory changed since review/);
  assert.equal((await balance(id)).sealed_bottles,9);assert.equal((await events(id)).length,1);
 });

 await t.test('Re-uploading a catalog-only file can set physical counts, with request and row replay protection',async()=>{
  const hash='a'.repeat(64);const prepared=await review('Product,Bottle Size,Sealed Bottles\nReuploaded Rum,750,8');
  const first=await confirm(await doc(hash),prepared.payloads(),{mode:'catalog'});assert.equal(first.created,1);const id=first.receipts[0].product_id!;assert.equal((await balance(id)).sealed_bottles,0);
  const before=await countProducts();const secondReview=await review('Product,Bottle Size,Sealed Bottles\nReuploaded Rum,750,8');const secondDoc=await doc(hash);const request=randomUUID();
  const second=await confirm(secondDoc,secondReview.payloads(),{},request);assert.equal(second.products,1,JSON.stringify(second.errors));assert.equal(second.created,0);assert.equal(second.receipts[0].product_id,id);
  assert.equal((await balance(id)).sealed_bottles,8);assert.equal(await countProducts(),before);const eventCount=(await events(id)).length;
  assert.deepEqual(await confirm(secondDoc,secondReview.payloads(),{},request),second);assert.equal((await events(id)).length,eventCount);
  const rowReplay=await confirm(secondDoc,secondReview.payloads());assert.equal(rowReplay.products,0);assert.equal(rowReplay.receipts[0].already_imported,true);assert.equal((await events(id)).length,eventCount);
  await assert.rejects(confirm(secondDoc,[{...secondReview.payloads()[0],quantity:10}],{},request),/Request already used/);
  const latest=await review('Product,Bottle Size,Sealed Bottles\nReuploaded Rum,750,8');const repeatFile=await confirm(await doc(hash),latest.payloads());
  assert.equal(repeatFile.products,1,JSON.stringify(repeatFile.errors));assert.equal(repeatFile.created,0);assert.equal(await countProducts(),before);assert.equal((await balance(id)).sealed_bottles,8);
  const delivery=await confirm(await doc(hash,'invoice'),(await review('Product,Bottle Size,Quantity\nReuploaded Rum,750,8')).payloads(),{mode:'delivery'});
  assert.equal(delivery.products,0);assert.match(delivery.errors[0].error,/Likely duplicate document/);assert.equal((await balance(id)).sealed_bottles,8);
 });

 await t.test('Absent and blank quantities preserve existing counts, initialize new stock to zero, and differ from explicit zero',async()=>{
  const id=await seed('Blank Safe Whiskey',750,6);const initial=await balance(id);
  for(const csv of ['Product,Bottle Size\nBlank Safe Whiskey,750','Product,Bottle Size,Sealed Bottles\nBlank Safe Whiskey,750,']){
   const prepared=await review(csv);assert.equal(prepared.lines[0].quantity_present,false);
   const result=await confirm(await doc(),prepared.payloads());assert.equal(result.products,1,JSON.stringify(result.errors));assert.deepEqual(await balance(id),initial);assert.equal((await events(id)).length,0);
  }
  const newReview=await review('Product,Bottle Size\nNew Without Count,750');const added=await confirm(await doc(),newReview.payloads());
  assert.equal(added.created,1,JSON.stringify(added.errors));assert.equal((await balance(added.receipts[0].product_id!)).sealed_bottles,0);
  const explicit=await review('Product,Bottle Size,Sealed Bottles\nBlank Safe Whiskey,750,0');assert.equal(explicit.lines[0].quantity_present,true);
  const zero=await confirm(await doc(),explicit.payloads());assert.equal(zero.products,1,JSON.stringify(zero.errors));assert.equal((await balance(id)).sealed_bottles,0);
  assert.equal((await events(id))[0].source.previous_sealed,6);assert.equal((await events(id))[0].source.imported_sealed,0);
 });

 await t.test('Negative, fractional, and nonnumeric values are held in review and rejected by the ledger',async()=>{
  const id=await seed('Invalid Count Tequila',750,5);
  for(const value of ['-1','1.5','not a count']){
   const prepared=await review('Product,Bottle Size,Sealed Bottles\nInvalid Count Tequila,750,'+value);
   assert.ok(rowIssues(prepared.lines[0]).length>0);assert.equal(validRows(prepared.lines).length,0);
   const raw={...prepared.lines[0],quantity:value};const result=await confirm(await doc(),[raw]);
   assert.equal(result.products,0,value);assert.equal(result.errors.length,1,value);assert.equal((await balance(id)).sealed_bottles,5);assert.equal((await events(id)).length,0);
  }
 });

 await t.test('A known SKU cannot be duplicated even with an explicit create-separate payload',async()=>{
  const id=await seed('Duplicate Guard Brandy',750,2,{barcode:'098765432109'});const before=await countProducts();
  const prepared=await review('Product,Bottle Size,Sealed Bottles\nDUPLICATE-GUARD BRANDY,750,3');
  const duplicate={...prepared.payloads()[0],product_id:null,create_product:true,separate_product:true};
  const blocked=await confirm(await doc(),[duplicate]);assert.equal(blocked.products,0);assert.match(blocked.errors[0].error,/duplicate cannot be created/);
  const barcodeDuplicate=await confirm(await doc(),[{...duplicate,name:'Other Name',barcode:'098765432109'}]);assert.equal(barcodeDuplicate.products,0);assert.match(barcodeDuplicate.errors[0].error,/duplicate cannot be created/);
  assert.equal(await countProducts(),before);assert.equal((await balance(id)).sealed_bottles,2);
 });

 await t.test('Staff and anonymous users cannot reconcile inventory',async()=>{
  const document=await doc();const prepared=await review('Product,Bottle Size,Sealed Bottles\nUnauthorized Spirit,750,5');const before=await countProducts();
  await db.exec(`select set_config('request.jwt.claim.sub','${staff}',false)`);await assert.rejects(confirm(document,prepared.payloads()),/access denied/);
  assert.equal(await countProducts(),before);await db.exec('reset role;set role anon');await assert.rejects(confirm(document,prepared.payloads()),/permission denied/);
 });
});

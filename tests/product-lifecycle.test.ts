import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {matchProduct} from '../lib/documents';
import {parseInventoryTemplate} from '../lib/inventory-template';
import type {Product} from '../lib/contracts';

const org='11111111-1111-4111-8111-111111111111',otherOrg='22222222-2222-4222-8222-222222222222';
const owner='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',manager='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',staff='cccccccc-cccc-4ccc-8ccc-cccccccccccc',outsider='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const area2='33333333-3333-4333-8333-333333333333';
type LifecycleProduct=Product&{archived_at:string|null;deleted_at:string|null};

test('Product Archive and Trash protect stock, permissions, historical identity, and stale import paths',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create schema storage;
 create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
 for(const file of ['supabase/migrations/0001_p0.sql','supabase/inventory-setup.sql','supabase/live-inventory.sql','supabase/live-documents.sql','supabase/import-usability.sql','supabase/import-reconciliation.sql','supabase/field-measurement.sql','supabase/count-sessions.sql','supabase/bottle-profiles.sql','supabase/catalog-consolidation.sql','supabase/product-lifecycle.sql'])await db.exec(await readFile(file,'utf8'));
 await db.exec(`insert into auth.users values('${owner}'),('${manager}'),('${staff}'),('${outsider}');
 insert into organizations(id,name) values('${org}','Lifecycle fixture'),('${otherOrg}','Other tenant');
 insert into memberships values('${org}','${owner}','owner'),('${org}','${manager}','manager'),('${org}','${staff}','staff'),('${otherOrg}','${outsider}','owner');
 insert into locations(id,organization_id,name) values('${org}','${org}','Main'),('${otherOrg}','${otherOrg}','Other');
 insert into bar_areas(id,organization_id,location_id,name) values('${org}','${org}','${org}','Main'),('${area2}','${org}','${org}','Upstairs'),('${otherOrg}','${otherOrg}','${otherOrg}','Other');`);
 async function as(user:string){await db.exec(`reset role;set role authenticated;select set_config('request.jwt.claim.sub','${user}',false);`);}
 async function seed(name:string,size:number|null=750,quantity:number|null=0){
  const id=randomUUID();await db.exec('reset role');await db.query('insert into products(id,organization_id,brand,name,category,size_ml) values($1,$2,$3,$4,$5,$6)',[id,org,'Fixture Brand',name,'Gin',size]);
  await db.query('insert into inventory_balances(organization_id,bar_area_id,product_id,sealed_bottles) values($1,$1,$2,$3)',[org,id,quantity]);await as(owner);return id;
 }
 async function product(id:string){return (await db.query<LifecycleProduct>('select * from products where id=$1',[id])).rows[0];}
 async function action(id:string,kind:string,reason='Verified catalog lifecycle change',confirmation:string|null=null){return (await db.query<{result:LifecycleProduct}>('select change_product_lifecycle($1,$2,$3,$4) result',[id,kind,reason,confirmation])).rows[0].result;}
 async function audits(id:string){return (await db.query<{action:string;previous_value:unknown;new_value:{removed_count_expectations:unknown[]}}>('select action,previous_value,new_value from audit_logs where entity_id=$1 and action like $2 order by id',[id,'lifecycle_%'])).rows;}
 async function attempt(pid:string){const id=randomUUID();await db.exec('reset role');await db.query("insert into vision_attempts(id,organization_id,bar_area_id,user_id,request_id,photo_hash,photo_path,captured_at,status,photo_ready) values($1,$2,$2,$3,$1,$4,$1::uuid::text,clock_timestamp(),'failed',true)",[id,org,owner,randomUUID().replaceAll('-','').repeat(2)]);await as(owner);return id;}

 await t.test('Only same-tenant management may change lifecycle; direct column writes and hard delete are denied',async()=>{
  const id=await seed('Permission Gin');
  await as(staff);await assert.rejects(action(id,'archive'),/Management product access/);
  await as(outsider);await assert.rejects(action(id,'archive'),/Management product access/);assert.equal((await db.query('select id from products where id=$1',[id])).rows.length,0);
  await db.exec('reset role;set role anon');await assert.rejects(action(id,'archive'),/permission denied/);
  await as(owner);await assert.rejects(db.query('update products set archived_at=clock_timestamp() where id=$1',[id]),/permission denied/);
  await assert.rejects(db.exec("insert into inventory_private.product_lifecycle_writes values(txid_current(),gen_random_uuid(),auth.uid(),clock_timestamp(),null)"),/permission denied/);
  await db.exec('reset role');await assert.rejects(db.query('update products set deleted_at=clock_timestamp(),archived_at=clock_timestamp() where id=$1',[id]),/lifecycle action/);
  await assert.rejects(db.query('delete from products where id=$1',[id]),/permanently deleted/);
  await assert.rejects(db.query('insert into products(organization_id,brand,name,category,size_ml,archived_at) values($1,$2,$3,$4,750,clock_timestamp())',[org,'Fixture Brand','Hidden at birth','Gin']),/lifecycle action/);
  await as(manager);assert.ok((await action(id,'archive')).archived_at);assert.equal((await action(id,'restore')).archived_at,null);
 });

 await t.test('Stock checks include every area and reject stale confirmations after stock changes',async()=>{
  const id=await seed('Other Area Gin');await db.exec('reset role');
  await db.query('insert into inventory_balances(organization_id,bar_area_id,product_id,sealed_bottles) values($1,$2,$3,2)',[org,area2,id]);await as(owner);
  for(const kind of ['archive','delete'])await assert.rejects(action(id,kind,'Outdated empty-stock screen','Other Area Gin'),/sealed stock/);
  await db.exec('reset role');await db.query('update inventory_balances set sealed_bottles=null where product_id=$1',[id]);
  const bottle=randomUUID();await db.query('insert into open_bottles(id,organization_id,bar_area_id,product_id) values($1,$2,$3,$4)',[bottle,org,area2,id]);await as(owner);
  await assert.rejects(action(id,'delete','No sealed bottles but one open','Other Area Gin'),/open bottle/);
  await db.exec('reset role');await db.query("update open_bottles set status='finished',finished_at=clock_timestamp() where id=$1",[bottle]);await as(owner);
  assert.ok((await action(id,'archive')).archived_at);assert.equal((await audits(id)).length,1);
 });

 await t.test('Active count membership blocks lifecycle even for skipped tasks; finished count history is retained',async()=>{
  const id=await seed('Counted Gin');const sid=(await db.query<{id:string}>('select start_inventory_count($1,$2,$3::uuid[]) id',[randomUUID(),org,[id]])).rows[0].id;
  await assert.rejects(action(id,'archive'),/active count/);
  const task=(await db.query<{id:string}>('select id from inventory_count_tasks where session_id=$1 and product_id=$2',[sid,id])).rows[0].id;
  await db.query("select inventory_count_action($1,$2,$3,'skip',$4::jsonb)",[randomUUID(),org,sid,JSON.stringify({task_id:task,revision:0,reason:'Product not stocked here'})]);
  await assert.rejects(action(id,'delete','Count still needs review','Counted Gin'),/active count/);
  await db.query("select inventory_count_action($1,$2,$3,'finish',$4::jsonb)",[randomUUID(),org,sid,JSON.stringify({revision:1,exception_task_ids:[task]})]);
  const history=(await db.query('select * from inventory_count_tasks where id=$1',[task])).rows;
  await action(id,'archive');assert.deepEqual((await db.query('select * from inventory_count_tasks where id=$1',[task])).rows,history);
 });

 await t.test('Archive removes only future expectations and preserves measurements, events, stock, and finished bottles',async()=>{
  const id=await seed('Historical Gin');const aid=await attempt(id),mid=randomUUID();await db.exec('reset role');
  await db.query('insert into measurements(id,organization_id,bar_area_id,user_id,attempt_id,product_id,gross_weight_g,reason,gross_confirmed) values($1,$2,$2,$3,$4,$5,450,$6,true)',[mid,org,owner,aid,id,'Historical fixture reading']);
  await db.query("insert into open_bottles(organization_id,bar_area_id,product_id,status,finished_at,measurement_id) values($1,$1,$2,'finished',clock_timestamp(),$3)",[org,id,mid]);
  await db.query("insert into inventory_events(organization_id,location_id,bar_area_id,product_id,event_type,sealed_after,user_id,reason,measurement_id) values($1,$1,$1,$2,'FULL_BOTTLE_COUNT',0,$3,'Historical fixture count',$4)",[org,id,owner,mid]);
  await db.query('insert into inventory_count_expectations(organization_id,bar_area_id,product_id,updated_by) values($1,$1,$2,$3),($1,$4,$2,$3)',[org,id,owner,area2]);
  const history:Record<string,unknown>={};for(const table of ['measurements','open_bottles','inventory_events','inventory_balances'])history[table]=(await db.query(`select * from ${table} where product_id=$1`,[id])).rows;
  await as(owner);const archived=await action(id,'archive');assert.ok(archived.archived_at);assert.equal(archived.deleted_at,null);
  for(const table of Object.keys(history))assert.deepEqual((await db.query(`select * from ${table} where product_id=$1`,[id])).rows,history[table]);
  assert.equal((await db.query('select * from inventory_count_expectations where product_id=$1',[id])).rows.length,0);
  const audit=await audits(id);assert.equal(audit.length,1);assert.equal(audit[0].new_value.removed_count_expectations.length,2);
  assert.deepEqual(await action(id,'archive'),archived);assert.equal((await audits(id)).length,1);
  const restored=await action(id,'restore');assert.equal(restored.id,id);assert.equal(restored.archived_at,null);assert.equal(restored.deleted_at,null);
  assert.equal((await db.query('select * from inventory_count_expectations where product_id=$1',[id])).rows.length,0);
  await action(id,'restore');assert.equal((await audits(id)).length,2);
  assert.equal(matchProduct(parseInventoryTemplate('Product,Brand,Bottle Size\nHistorical Gin,Fixture Brand,750')!.lines[0],[restored],null).product_id,id);
 });

 await t.test('Trash requires the current exact name, is recoverable, and handles repeat and stale-state actions safely',async()=>{
  const id=await seed('Trash Gin');
  await assert.rejects(action(id,'delete','Wrong name typed','trash gin'),/current product name/);
  await assert.rejects(action(id,'delete','', 'Trash Gin'),/Explain/);
  await assert.rejects(action(id,'destroy'),/Choose archive/);
  const archived=await action(id,'archive');const trashed=await action(id,'delete','Remove from active range','Trash Gin');
  assert.equal(trashed.archived_at,archived.archived_at);assert.ok(trashed.deleted_at);assert.equal((await product(id)).id,id);
  assert.deepEqual(await action(id,'delete','Retry same approved action','Trash Gin'),trashed);assert.equal((await audits(id)).length,2);
  await assert.rejects(action(id,'archive'),/already in Trash/);
  const restored=await action(id,'restore');assert.equal(restored.archived_at,null);assert.equal(restored.deleted_at,null);
  await db.query('select edit_catalog_product($1,$2::jsonb)',[id,JSON.stringify({name:'Renamed Gin',brand:'Fixture Brand',category:'Gin',size_ml:750,barcode:null,tare_weight_g:null})]);
  await assert.rejects(action(id,'delete','Stale prior confirmation','Trash Gin'),/current product name/);
  assert.equal((await product(id)).deleted_at,null);
 });

 await t.test('Inactive products reject inventory, measurement, calibration, count, identity, and stale document writes',async()=>{
  const id=await seed('Inactive Gin');const aid=await attempt(id),profile=randomUUID();await db.exec('reset role');
  await db.query(`insert into bottle_profiles(id,packaging_key,version,brand,name,size_ml,packaging_description,empty_tare_weight_g,full_gross_weight_g,nominal_volume_ml,source,source_reference,confidence,tolerance_g,sample_count,status,calibrated_at,verified_at,verified_by) values($1,'lifecycle-fixture-glass',1,'Fixture Brand','Inactive Gin',750,'Exact fixture glass and original cap',100,700,750,'centrally_verified','Synthetic unit-test calibration',.95,2,3,'approved',clock_timestamp(),clock_timestamp(),'Fixture verifier')`,[profile]);await as(owner);
  await db.query('select link_bottle_profile($1,$2,$3,$4)',[id,profile,'Exact fixture glass and original cap','Fixture packaging verified']);
  await db.query('select record_bottle_calibration_sample($1,$2,100,$3,$4,$5)',[id,'empty_bottle','Exact fixture glass and original cap','Synthetic fixture source','fixture']);
  const profileHistory=(await db.query('select * from product_bottle_profiles where product_id=$1',[id])).rows;
  const sampleHistory=(await db.query('select * from bottle_calibration_samples where product_id=$1',[id])).rows;
  await action(id,'archive');
  await assert.rejects(db.query("select inventory_action($1,$2,$3,'count',$4::jsonb)",[randomUUID(),org,id,JSON.stringify({version:0,quantity:1,reason:'Stale browser count'})]),/archived or in Trash/);
  await assert.rejects(db.query('select edit_catalog_product($1,$2::jsonb)',[id,JSON.stringify({name:'Inactive edit',brand:'Fixture Brand',category:'Gin',size_ml:750})]),/archived or in Trash/);
  await assert.rejects(db.query('select start_inventory_count($1,$2,$3::uuid[])',[randomUUID(),org,[id]]),/archived or in Trash/);
  await assert.rejects(db.query('select record_bottle_calibration_sample($1,$2,100,$3,$4,$5)',[id,'empty_bottle','Exact fixture glass and cap','Synthetic fixture source','fixture']),/archived or in Trash/);
  await assert.rejects(db.query('select link_bottle_profile($1,$2,$3,$4)',[id,profile,'Exact fixture glass and original cap','Stale packaging link']),/archived or in Trash/);
  await assert.rejects(db.query('select link_bottle_profile($1,null,null,$2)',[id,'Stale packaging unlink']),/archived or in Trash/);
  await db.exec('reset role');
  await assert.rejects(db.query('update bottle_calibration_samples set gross_weight_g=101 where product_id=$1',[id]),/archived or in Trash/);
  assert.deepEqual((await db.query('select * from product_bottle_profiles where product_id=$1',[id])).rows,profileHistory);
  assert.deepEqual((await db.query('select * from bottle_calibration_samples where product_id=$1',[id])).rows,sampleHistory);
  const writes:[string,unknown[]][]=[
   ['insert into open_bottles(organization_id,bar_area_id,product_id) values($1,$1,$2)',[org,id]],
   ['insert into measurements(organization_id,bar_area_id,user_id,attempt_id,product_id,gross_weight_g,reason,gross_confirmed) values($1,$1,$2,$3,$4,500,$5,true)',[org,owner,aid,id,'Historical photo stale save']],
   ['insert into product_calibrations(organization_id,product_id,tare_weight_g) values($1,$2,100)',[org,id]],
   ['insert into product_costs(organization_id,product_id,unit_cost) values($1,$2,15)',[org,id]],
   ['insert into supplier_product_matches values($1,$2,$3,$4)',[org,'fixture-supplier','inactive',id]],
   ["insert into vision_attempts(organization_id,bar_area_id,user_id,request_id,photo_hash,photo_path,captured_at,expected_product_id,recognition_mode) values($1,$1,$2,$3,$4,'fixture-known',clock_timestamp(),$5,'known')",[org,owner,randomUUID(),'b'.repeat(64),id]],
   ['insert into inventory_observations(organization_id,bar_area_id,product_id,user_id,sealed_bottles) values($1,$1,$2,$3,0)',[org,id,owner]],
  ];for(const [sql,args] of writes)await assert.rejects(db.query(sql,args),/archived or in Trash/);
  await as(owner);
  await assert.rejects(db.query('select save_inventory_setup($1,$1,$2,$3::jsonb)',[org,randomUUID(),JSON.stringify([{name:'Inactive Gin',brand:'Fixture Brand',category:'Gin',size_ml:750}])]),/archived, deleted, or consolidated/);
  const document=randomUUID();await db.exec('reset role');await db.query("insert into inventory_documents(id,organization_id,user_id,kind,filename,storage_path,mime_type,byte_size,sha256) values($1,$2,$3,'inventory','fixture.csv',$1::uuid::text,'text/csv',20,$4)",[document,org,owner,'c'.repeat(64)]);await as(owner);
  const review={mode:'catalog',update_costs:false,lines:[{row_key:'1',product_id:id,name:'Inactive Gin',brand:'Fixture Brand',size_ml:750,quantity:0,quantity_present:false,version:0}]};
  const rejected=(await db.query<{r:{products:number;errors:{error:string}[]}}>('select confirm_inventory_document($1,$2,$3,$4::jsonb) r',[randomUUID(),org,document,JSON.stringify(review)])).rows[0].r;
  assert.equal(rejected.products,0);assert.match(rejected.errors[0].error,/archived or in Trash/);
  assert.equal((await db.query('select * from document_import_rows where document_id=$1',[document])).rows.length,0);
  await action(id,'restore');
  const imported=(await db.query<{r:{products:number;created:number}}>('select confirm_inventory_document($1,$2,$3,$4::jsonb) r',[randomUUID(),org,document,JSON.stringify(review)])).rows[0].r;
  assert.equal(imported.products,1);assert.equal(imported.created,0);assert.equal((await db.query<{product_id:string}>('select product_id from document_import_rows where document_id=$1',[document])).rows[0].product_id,id);
 });

 await t.test('Normalized inactive duplicates are blocked, including unknown sizes, without blocking other bottle sizes',async()=>{
  const id=await seed('Hidden-Size Gin',null);await action(id,'delete','Out of range catalog entry','Hidden-Size Gin');
  await assert.rejects(db.query('insert into products(organization_id,name,brand,category,size_ml) values($1,$2,$3,$4,null)',[org,'HIDDEN SIZE GIN','fixture-brand','Gin']),/already exists in Archived or Trash/);
  await db.query('insert into products(organization_id,name,brand,category,size_ml) values($1,$2,$3,$4,750)',[org,'HIDDEN SIZE GIN','fixture-brand','Gin']);
  const original=await action(id,'restore');assert.equal(original.id,id);assert.equal(original.size_ml,null);
 });

 await t.test('Consolidated sources cannot change lifecycle, while canonical targets retain aliases across Archive and Restore',async()=>{
  const source=await seed('Old Identity Gin'),target=await seed('Canonical Identity Gin');await db.exec('reset role');
  await db.query('insert into product_redirects(source_id,target_id,organization_id,reason) values($1,$2,$3,$4)',[source,target,org,'Fixture verified identity consolidation']);await as(owner);
  await assert.rejects(action(source,'archive'),/consolidated/);await assert.rejects(action(source,'restore'),/consolidated/);
  await action(target,'archive');assert.equal((await db.query('select * from product_redirects where source_id=$1',[source])).rows.length,1);
  const other=await seed('Second Source Gin');await db.exec('reset role');await assert.rejects(db.query('insert into product_redirects(source_id,target_id,organization_id,reason) values($1,$2,$3,$4)',[other,target,org,'Attempt to consolidate into hidden target']),/archived or in Trash/);
  await as(owner);await action(target,'restore');assert.equal((await db.query<{target_id:string}>('select target_id from product_redirects where source_id=$1',[source])).rows[0].target_id,target);
 });

 await t.test('Pre-existing normalized duplicates can each be archived, trashed, and restored without rewriting identities',async()=>{
  const first=await seed('Legacy-Duplicate Gin'),second=await seed('LEGACY DUPLICATE GIN');
  await action(first,'archive');await action(second,'archive');
  await action(first,'delete','Preserve legacy row in Trash','Legacy-Duplicate Gin');
  await action(second,'delete','Preserve second legacy row in Trash','LEGACY DUPLICATE GIN');
  assert.equal((await action(first,'restore')).id,first);assert.equal((await action(second,'restore')).id,second);
  assert.equal((await product(first)).archived_at,null);assert.equal((await product(second)).archived_at,null);
  assert.equal((await audits(first)).length,3);assert.equal((await audits(second)).length,3);
 });

 await t.test('The production rollback probe verifies the full migration chain without leaving fixture mutations',async()=>{
  await db.exec('reset role');
  const before=(await db.query('select * from products order by id')).rows;
  const probe=(await readFile('supabase/maintenance/production-lifecycle-check.sql','utf8')).replaceAll('4b412951-0b15-4e1f-8e16-bab0197e225e',org).replaceAll('b6c79ca8-877c-4139-ba01-f2397c5bf73f',owner);
  await db.exec(probe);assert.deepEqual((await db.query('select * from products order by id')).rows,before);
 });
});

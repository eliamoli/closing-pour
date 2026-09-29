import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';

const org='4b412951-0b15-4e1f-8e16-bab0197e225e',area='ec475b42-502b-4437-9219-6a1ddd16df97',owner='b6c79ca8-877c-4139-ba01-f2397c5bf73f';
const target='47ee2f0d-917b-41c7-bb50-e98123d09a75',small='cef8f175-c311-428a-9361-dd4c1896b3fa',unknown='44dc4552-7a69-41d8-a6ca-82e07da09802',stampede='ce992d36-e7c2-40b0-a8fd-a051fe84df11';
const otherOrg='22222222-2222-4222-8222-222222222222',outsider='33333333-3333-4333-8333-333333333333',staff='44444444-4444-4444-8444-444444444444';

test('Consolidation sets the physical two bottles once, preserves history, and guards retired identities',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create schema storage;
 create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
 for(const file of ['supabase/migrations/0001_p0.sql','supabase/inventory-setup.sql','supabase/live-inventory.sql','supabase/import-usability.sql','supabase/import-reconciliation.sql','supabase/field-measurement.sql','supabase/count-sessions.sql','supabase/bottle-profiles.sql','supabase/catalog-consolidation.sql'])await db.exec(await readFile(file,'utf8'));
 await db.exec(`insert into auth.users values('${owner}'),('${outsider}'),('${staff}');insert into organizations(id,name) values('${org}','Palios fixture'),('${otherOrg}','Other bar');
 insert into memberships values('${org}','${owner}','owner'),('${org}','${staff}','staff'),('${otherOrg}','${outsider}','owner');
 insert into locations(id,organization_id,name) values('${org}','${org}','Main'),('${otherOrg}','${otherOrg}','Other');
 insert into bar_areas(id,organization_id,location_id,name) values('${area}','${org}','${org}','Main'),('${otherOrg}','${otherOrg}','${otherOrg}','Other');
 insert into products(id,organization_id,brand,name,category,size_ml) values('${target}','${org}','Two Rivers','Cockscomb London Dry Gin','Gin',750),('${small}','${org}','Two Rivers','London Dry Gin','Gin',750),('${unknown}','${org}','Two Rivers','London Dry Gin','Gin',null),('${stampede}','${org}','Eau Claire','Stampede Rye','Whiskey',750);
 insert into inventory_balances(organization_id,bar_area_id,product_id,sealed_bottles) values('${org}','${area}','${target}',null),('${org}','${area}','${small}',2),('${org}','${area}','${unknown}',2);
 insert into supplier_product_matches values('${org}','supplier','london-old','${small}');
 select set_config('request.jwt.claim.sub','${owner}',false);`);
 const profile=randomUUID();
 await db.query(`insert into bottle_profiles(id,packaging_key,version,brand,name,size_ml,packaging_description,empty_tare_weight_g,full_gross_weight_g,nominal_volume_ml,source,source_reference,confidence,tolerance_g,sample_count,status,calibrated_at,verified_at,verified_by) values($1,'fixture-consolidation-glass',1,'Two Rivers','London Dry Gin',750,'Fixture exact glass and screw closure',100,700,750,'centrally_verified','Synthetic unit-test reference',.95,2,3,'approved',clock_timestamp(),clock_timestamp(),'Fixture verifier')`,[profile]);
 await db.query('select link_bottle_profile($1,$2,$3,$4)',[small,profile,'Fixture exact bottle with original cap','Fixture pre-consolidation reference']);
 const oldSample=(await db.query<{id:string}>('select record_bottle_calibration_sample($1,$2,$3,$4,$5,$6) id',[small,'empty_bottle',100,'Fixture exact bottle with original cap','Synthetic reference','fixture-batch'])).rows[0].id;
 const oldLink=(await db.query('select * from product_bottle_profiles where product_id=$1',[small])).rows;
 const oldSamples=(await db.query('select * from bottle_calibration_samples where id=$1',[oldSample])).rows;
 let lastMeasurement='';const previousEvents:string[]=[];
 for(const pid of [small,unknown])for(let i=0;i<2;i++){
  const event=randomUUID();previousEvents.push(event);await db.query("insert into inventory_events(id,organization_id,location_id,bar_area_id,product_id,event_type,sealed_after,user_id,reason) values($1,$2,$2,$3,$4,'FULL_BOTTLE_COUNT',2,$5,'Original preserved history')",[event,org,area,pid,owner]);
 }
 for(let i=0;i<2;i++){
  const attempt=randomUUID();lastMeasurement=randomUUID();await db.query("insert into vision_attempts(id,organization_id,bar_area_id,user_id,request_id,photo_hash,photo_path,captured_at,status,photo_ready,result) values($1,$2,$3,$4,$5,$6,$1::uuid::text,clock_timestamp(),'ready',true,$7::jsonb)",[attempt,org,area,owner,randomUUID(),String(i).repeat(64),JSON.stringify({product_id:target,size_ml:750,displayed_weight:600-i*10,unit:'g',product_confidence:1,weight_confidence:1,candidate_product_ids:[],issues:[]})]);
  await db.query("insert into measurements(id,organization_id,bar_area_id,user_id,attempt_id,product_id,gross_weight_g,gross_confirmed) values($1,$2,$3,$4,$5,$6,$7,true)",[lastMeasurement,org,area,owner,attempt,target,600-i*10]);
 }
 await db.query("insert into open_bottles(organization_id,bar_area_id,product_id,quantity_basis,gross_weight_g,measurement_id) values($1,$2,$3,'SCALE_MEASUREMENT',590,$4)",[org,area,target,lastMeasurement]);
 const correction=await readFile('supabase/maintenance/catalog-field-corrections.sql','utf8');const history=(await db.query('select * from measurements order by id')).rows;const eventHistory=(await db.query('select * from inventory_events order by id')).rows;const bottles=(await db.query('select * from open_bottles order by id')).rows;
 const redirects=()=>db.query<{source_id:string;target_id:string}>('select source_id,target_id from product_redirects order by source_id');
 async function as(user:string){await db.exec(`reset role;set role authenticated;select set_config('request.jwt.claim.sub','${user}',false);`);}

 await t.test('Nonzero stock cannot be retired before explicit physical reconciliation',async()=>{
  await assert.rejects(db.query('insert into product_redirects(source_id,target_id,organization_id,reason) values($1,$2,$3,$4)',[small,target,org,'Authorized test identity correction']),/stock to zero/);
  assert.equal((await redirects()).rows.length,0);
 });

 await t.test('A changed physical baseline aborts the whole guarded correction',async()=>{
  await db.query('update inventory_balances set sealed_bottles=3 where product_id=$1',[small]);
  await assert.rejects(db.exec(correction),/Source sealed stock changed/);await db.exec('rollback');
  assert.equal((await redirects()).rows.length,0);assert.equal((await db.query<{brand:string}>('select brand from products where id=$1',[stampede])).rows[0].brand,'Eau Claire');
  await db.query('update inventory_balances set sealed_bottles=2 where product_id=$1',[small]);
 });

 await t.test('The approved correction keeps every product and historical record and sets two active sealed bottles',async()=>{
  await db.exec(correction);
  const rows=(await redirects()).rows;assert.equal(rows.length,2);assert.ok(rows.every(r=>r.target_id===target));
  assert.equal((await db.query('select * from products')).rows.length,4);assert.deepEqual((await db.query('select * from measurements order by id')).rows,history);assert.deepEqual((await db.query('select * from open_bottles order by id')).rows,bottles);
  assert.deepEqual((await db.query('select * from inventory_events where id=any($1::uuid[]) order by id',[previousEvents])).rows,eventHistory);
  const balances=(await db.query<{product_id:string;sealed_bottles:number}>('select product_id,sealed_bottles from inventory_balances')).rows;
  assert.equal(balances.find(b=>b.product_id===target)?.sealed_bottles,2);assert.equal(balances.find(b=>b.product_id===small)?.sealed_bottles,0);assert.equal(balances.find(b=>b.product_id===unknown)?.sealed_bottles,0);assert.equal(balances.reduce((n,b)=>n+b.sealed_bottles,0),2);
  assert.equal((await db.query<{product_id:string}>('select product_id from supplier_product_matches')).rows[0].product_id,target);
  assert.equal((await db.query("select * from audit_logs where entity_type='product_redirects' and action='consolidate'")).rows.length,2);
  assert.equal((await db.query("select * from audit_logs where action='consolidate_aliases'")).rows.length,1);
  const before=(await db.query('select * from inventory_events order by id')).rows;await db.exec(correction);assert.deepEqual((await db.query('select * from inventory_events order by id')).rows,before);
 });

 await t.test('Retired IDs reject inventory, measurement, expected-product, photo, and catalog writes',async()=>{
  await as(owner);
  await assert.rejects(db.query("select inventory_action($1,$2,$3,'count',$4::jsonb)",[randomUUID(),area,small,JSON.stringify({version:1,quantity:2,reason:'Old browser trying to update'})]),/consolidated/);
  await assert.rejects(db.query('select edit_catalog_product($1,$2::jsonb)',[small,JSON.stringify({name:'Edited old entry',brand:'Two Rivers',category:'Gin',size_ml:750,barcode:null,tare_weight_g:null})]),/consolidated/);
  await assert.rejects(db.query("select inventory_count_action($1,$2,null,'expectations',$3::jsonb)",[randomUUID(),area,JSON.stringify({product_ids:[small]})]),/consolidated/);
  await assert.rejects(db.query('select start_inventory_count($1,$2,$3::uuid[])',[randomUUID(),area,[unknown]]),/consolidated/);
  await db.exec('reset role');
  const photo=randomUUID();await db.query("insert into vision_attempts(id,organization_id,bar_area_id,user_id,request_id,photo_hash,photo_path,captured_at,status,photo_ready) values($1,$2,$3,$4,$5,$6,$1::uuid::text,clock_timestamp(),'failed',true)",[photo,org,area,owner,randomUUID(),'f'.repeat(64)]);
  await assert.rejects(db.query('insert into measurements(organization_id,bar_area_id,user_id,attempt_id,product_id,gross_weight_g,reason,gross_confirmed) values($1,$2,$3,$4,$5,500,$6,true)',[org,area,owner,photo,small,'Manual old SKU']),/consolidated/);
  await assert.rejects(db.query("insert into open_bottles(organization_id,bar_area_id,product_id) values($1,$2,$3)",[org,area,small]),/consolidated/);
  await assert.rejects(db.query("insert into vision_attempts(organization_id,bar_area_id,user_id,request_id,photo_hash,photo_path,captured_at,expected_product_id,recognition_mode) values($1,$2,$3,$4,$5,'retired-photo',clock_timestamp(),$6,'known')",[org,area,owner,randomUUID(),'e'.repeat(64),small]),/consolidated/);
  const sid=(await db.query<{id:string}>('select start_inventory_count($1,$2,$3::uuid[]) id',[randomUUID(),area,[]])).rows[0].id;
  await assert.rejects(db.query('insert into inventory_count_tasks(organization_id,session_id,product_id,position,product_snapshot) values($1,$2,$3,99,$4::jsonb)',[org,sid,small,'{}']),/consolidated/);
 });

 await t.test('Retired profile links and sample provenance cannot be changed while canonical calibration remains usable',async()=>{
  await as(owner);
  await assert.rejects(db.query('select link_bottle_profile($1,$2,$3,$4)',[small,profile,'Fixture exact glass and closure','Stale browser trying to relink']),/consolidated/);
  await assert.rejects(db.query('select link_bottle_profile($1,null,null,$2)',[small,'Stale browser trying to unlink']),/consolidated/);
  await assert.rejects(db.query('select record_bottle_calibration_sample($1,$2,$3,$4,$5,$6)',[small,'empty_bottle',101,'Fixture exact glass and closure','Stale browser reference','fixture']),/consolidated/);
  await db.exec('reset role');
  await assert.rejects(db.query('insert into product_bottle_profiles(organization_id,product_id,profile_id,product_snapshot,packaging_confirmation,verified_by) values($1,$2,$3,$4::jsonb,$5,$6)',[org,unknown,profile,'{}','Fixture exact glass and closure',owner]),/consolidated/);
  await assert.rejects(db.query('update product_bottle_profiles set product_id=$1 where product_id=$2',[target,small]),/consolidated/);
  await assert.rejects(db.query('update bottle_calibration_samples set product_id=$1,gross_weight_g=101 where id=$2',[target,oldSample]),/consolidated/);
  assert.deepEqual((await db.query('select * from product_bottle_profiles where product_id=$1',[small])).rows,oldLink);
  assert.deepEqual((await db.query('select * from bottle_calibration_samples where id=$1',[oldSample])).rows,oldSamples);
  await as(owner);
  await db.query('select link_bottle_profile($1,$2,$3,$4)',[target,profile,'Fixture canonical glass and closure','Manager verified current packaging']);
  await db.query('select record_bottle_calibration_sample($1,$2,$3,$4,$5,$6)',[target,'empty_bottle',100,'Fixture canonical glass and closure','Canonical fixture reference','fixture']);
  assert.equal((await db.query('select * from product_bottle_profiles where product_id=$1',[target])).rows.length,1);
  assert.equal((await db.query('select * from bottle_calibration_samples where product_id=$1',[target])).rows.length,1);
  await db.query('select link_bottle_profile($1,null,null,$2)',[target,'Current packaging link removed']);
  assert.equal((await db.query('select * from product_bottle_profiles where product_id=$1',[target])).rows.length,0);
 });

 await t.test('Redirects remain tenant isolated, manager insertion is denied, and links cannot chain or mutate',async()=>{
  await as(staff);assert.equal((await redirects()).rows.length,2);await assert.rejects(db.query('insert into product_redirects(source_id,target_id,organization_id,reason) values($1,$2,$3,$4)',[stampede,target,org,'Unauthorized client consolidation']),/permission denied/);
  await as(outsider);assert.equal((await redirects()).rows.length,0);await as(owner);await assert.rejects(db.query('delete from product_redirects where source_id=$1',[small]),/permission denied/);
  await db.exec('reset role');await assert.rejects(db.query('update product_redirects set reason=$1 where source_id=$2',['Attempted historical rewrite',small]),/immutable/);
  await assert.rejects(db.query('delete from product_redirects where source_id=$1',[small]),/immutable/);
  await assert.rejects(db.query('insert into product_redirects(source_id,target_id,organization_id,reason) values($1,$2,$3,$4)',[target,stampede,org,'Attempt to chain an existing canonical identity']),/chains and cycles/);
  await assert.rejects(db.query('insert into product_redirects(source_id,target_id,organization_id,reason) values($1,$2,$3,$4)',[stampede,small,org,'Attempt to target a retired identity']),/chains and cycles/);
  await assert.rejects(db.query('insert into product_redirects(source_id,target_id,organization_id,reason) values($1,$2,$3,$4)',[stampede,target,otherOrg,'Wrong organization identity links']),/acting owner|Unknown source/);
  await db.exec('set role anon');await assert.rejects(redirects(),/permission denied/);
 });
});

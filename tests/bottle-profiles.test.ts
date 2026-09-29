import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {randomUUID} from 'node:crypto';import {PGlite} from '@electric-sql/pglite';
import {inventoryEstimate,type OpenBottle} from '../lib/live-inventory';import {calibrationLabel,type CalibrationSnapshot} from '../lib/calibration';
const org='11111111-1111-4111-8111-111111111111',otherOrg='22222222-2222-4222-8222-222222222222',owner='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',staff='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',outsider='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
test('Shared bottle profiles require approved exact packaging and retain immutable measurement provenance',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create schema storage;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
 for(const path of ['supabase/migrations/0001_p0.sql','supabase/inventory-setup.sql','supabase/live-inventory.sql','supabase/import-usability.sql','supabase/field-measurement.sql','supabase/count-sessions.sql','supabase/bottle-profiles.sql'])await db.exec(await readFile(path,'utf8'));
 const product=randomUUID(),localProduct=randomUUID(),unknownProduct=randomUUID(),otherProduct=randomUUID(),profile=randomUUID(),draft=randomUUID();
 await db.exec(`insert into auth.users values('${owner}'),('${staff}'),('${outsider}');insert into organizations(id,name) values('${org}','Profile test'),('${otherOrg}','Other');insert into memberships values('${org}','${owner}','owner'),('${org}','${staff}','staff'),('${otherOrg}','${outsider}','owner');insert into locations(id,organization_id,name) values('${org}','${org}','Main'),('${otherOrg}','${otherOrg}','Other');insert into bar_areas(id,organization_id,location_id,name) values('${org}','${org}','${org}','Main'),('${otherOrg}','${otherOrg}','${otherOrg}','Other');insert into products(id,organization_id,brand,name,category,size_ml,barcode) values('${product}','${org}','Profile Brand','Fixture Gin','Gin',750,'012345678905'),('${localProduct}','${org}','Local Brand','Local Gin','Gin',750,null),('${unknownProduct}','${org}','Unknown Brand','Uncalibrated Gin','Gin',750,null),('${otherProduct}','${otherOrg}','Other Brand','Other Gin','Gin',750,null);insert into inventory_balances(organization_id,bar_area_id,product_id,sealed_bottles) select organization_id,organization_id,id,5 from products;`);
 async function as(user:string){await db.exec(`reset role;set role authenticated;select set_config('request.jwt.claim.sub','${user}',false);`);}
 async function publish(id:string,status='approved',values:{confidence?:number;size?:number;barcode?:string|null;version?:number}={}){
  await db.exec('reset role');await db.query(`insert into bottle_profiles(id,packaging_key,version,brand,name,size_ml,barcode,packaging_description,empty_tare_weight_g,full_gross_weight_g,nominal_volume_ml,source,source_reference,confidence,tolerance_g,sample_count,status,calibrated_at,verified_at,verified_by) values($1,'fixture-exact-glass', $2,'Profile Brand','Fixture Gin',$3::integer,$4,'Exact fixture glass with screw closure',100,700,$3::integer,'centrally_verified','Synthetic unit-test calibration only',$5,2,3,$6,clock_timestamp(),clock_timestamp(),'Test verifier')`,[id,values.version??1,values.size??750,values.barcode===undefined?'012345678905':values.barcode,values.confidence??.95,status]);await as(owner);
 }
 async function link(pid:string=product,id:string|null=profile){return db.query('select link_bottle_profile($1,$2,$3,$4)',[pid,id,'Verified exact glass, closure, market and batch','Synthetic packaging check']);}
 async function state(pid:string){return (await db.query<{version:number}>('select version from inventory_balances where product_id=$1',[pid])).rows[0];}
 async function attempt(pid:string,gross:number,user=owner){const id=randomUUID();await db.exec('reset role');await db.query(`insert into vision_attempts(id,organization_id,bar_area_id,user_id,request_id,photo_hash,photo_path,captured_at,status,photo_ready,result,expected_product_id,recognition_mode) values($1,$2,$2,$3,$1,$4,'fixture/private',clock_timestamp(),'ready',true,$5::jsonb,$6,'known')`,[id,org,user,randomUUID().replaceAll('-','').repeat(2),JSON.stringify({product_id:pid,size_ml:750,displayed_weight:gross,unit:'g',product_confidence:1,weight_confidence:1,candidate_product_ids:[],issues:[],scale_issues:[]}),pid]);await as(user);return id;}
 async function measure(pid:string,gross:number,bottle:string|null=null){const id=await attempt(pid,gross);return (await db.query<{id:string}>('select save_live_measurement($1,$2,$3,$4,true,$5,$6,$7,0) id',[id,pid,gross,'Fixture confirmed gross',bottle,bottle?'existing':'initial',(await state(pid)).version])).rows[0].id;}
 async function bottle(pid:string){return (await db.query<OpenBottle>('select * from open_bottles where product_id=$1 order by opened_at desc limit 1',[pid])).rows[0];}
 await publish(profile);await publish(draft,'draft',{version:2});
 let saved:string;let sharedBottle:OpenBottle;
 await t.test('Global approved profiles are read-only; client users cannot publish, link cross-tenant or invoke private helpers',async()=>{
  await as(owner);assert.equal((await db.query('select id from bottle_profiles')).rows.length,1);
  await db.exec('reset role');await assert.rejects(db.exec(`delete from bottle_profiles where id='${profile}'`),/immutable/);await as(owner);
  await assert.rejects(db.exec(`update bottle_profiles set confidence=1 where id='${profile}'`),/permission denied/);
  await assert.rejects(link(otherProduct),/Management product access/);
  await assert.rejects(link(product,draft),/approved/);
  await assert.rejects(db.query('select inventory_private.measurement_calibration($1,$2,400)',[org,product]),/permission denied/);
  await as(staff);await assert.rejects(link(),/Management product access/);
  await db.exec('reset role;set role anon');await assert.rejects(db.exec('select * from bottle_profiles'),/permission denied/);await assert.rejects(link(),/permission denied/);await as(owner);
 });
 await t.test('Draft/unlinked calibration never invents volume; gross-only measurement stays usable',async()=>{
  const id=await measure(unknownProduct,600);const b=await bottle(unknownProduct);assert.equal(b.volume_ml,null);assert.equal(Number(b.gross_weight_g),600);assert.equal(b.calibration_snapshot?.basis,'uncalibrated');assert.equal(b.calibration_snapshot?.confidence,null);assert.match(calibrationLabel(b.calibration_snapshot),/unavailable/);assert.equal((await db.query('select id from measurements where id=$1',[id])).rows.length,1);
 });
 await t.test('Approved exact packaging yields approximate volume and matching measurement/open-bottle/event snapshots',async()=>{
  await link();saved=await measure(product,400);sharedBottle=await bottle(product);assert.equal(Number(sharedBottle.volume_ml),375);assert.equal(Number(sharedBottle.nominal_volume_ml),750);assert.equal(sharedBottle.calibration_snapshot?.basis,'shared_profile');assert.equal(sharedBottle.calibration_snapshot?.profile_id,profile);assert.equal(sharedBottle.calibration_snapshot?.profile_version,1);assert.equal(sharedBottle.calibration_snapshot?.approximate,true);assert.equal(sharedBottle.calibration_snapshot?.tolerance_g,2);
  const m=(await db.query<{calibration_snapshot:CalibrationSnapshot;nominal_volume_ml:number}>('select calibration_snapshot,nominal_volume_ml from measurements where id=$1',[saved])).rows[0];assert.deepEqual(m.calibration_snapshot,sharedBottle.calibration_snapshot);
  const event=(await db.query<{calibration_snapshot:CalibrationSnapshot}>('select calibration_snapshot from inventory_events where measurement_id=$1 and event_type=$2',[saved,'OPEN_BOTTLE_MEASUREMENT'])).rows[0];assert.deepEqual(event.calibration_snapshot,m.calibration_snapshot);
  const audit=(await db.query<{new_value:{calibration_snapshot:CalibrationSnapshot}}>('select new_value from audit_logs where entity_type=$1 and entity_id=$2',['measurements',saved])).rows[0];assert.deepEqual(audit.new_value.calibration_snapshot,m.calibration_snapshot);
 });
 await t.test('Size and profile changes never rewrite a saved measurement; changed packaging needs a fresh explicit link',async()=>{
  await db.exec('reset role');await assert.rejects(db.exec(`update bottle_profiles set empty_tare_weight_g=120 where id='${profile}'`),/immutable/);await db.exec(`update products set size_ml=1140 where id='${product}'`);await as(owner);
  const previous=(await db.query<{calibration_snapshot:CalibrationSnapshot}>('select calibration_snapshot from measurements where id=$1',[saved])).rows[0].calibration_snapshot;assert.equal(previous.nominal_volume_ml,750);assert.equal(previous.volume_ml,375);
  assert.equal(inventoryEstimate(5,[sharedBottle],1140,null).open,.5);await assert.rejects(link(),/exact bottle size/);
  await measure(product,350,sharedBottle.id);const b=await bottle(product);assert.equal(b.volume_ml,null);assert.equal(b.calibration_snapshot?.basis,'uncalibrated');
  await db.exec('reset role');await db.exec(`update products set size_ml=750 where id='${product}'`);await as(owner);
 });
 await t.test('Local calibration remains approximate with unknown confidence and keeps original calibration history',async()=>{
  await db.query('select inventory_action($1,$2,$3,$4,$5::jsonb)',[randomUUID(),org,localProduct,'calibrate',JSON.stringify({version:(await state(localProduct)).version,tare_weight_g:100,full_liquid_weight_g:600,reason:'Synthetic local calibration'})]);
  const id=await measure(localProduct,400),b=await bottle(localProduct);assert.equal(Number(b.volume_ml),375);assert.equal(b.calibration_snapshot?.basis,'local_calibration');assert.equal(b.calibration_snapshot?.confidence,null);assert.equal(b.calibration_snapshot?.tolerance_g,null);assert.ok(b.calibration_snapshot?.local_version);
  await db.query('select inventory_action($1,$2,$3,$4,$5::jsonb)',[randomUUID(),org,localProduct,'calibrate',JSON.stringify({version:(await state(localProduct)).version,tare_weight_g:120,full_liquid_weight_g:600,reason:'New verified local reference'})]);
  const old=(await db.query<{calibration_snapshot:CalibrationSnapshot}>('select calibration_snapshot from measurements where id=$1',[id])).rows[0].calibration_snapshot;assert.equal(old.tare_weight_g,100);assert.equal(old.volume_ml,375);
 });
 await t.test('Staff guided-count saves use the same snapshot transaction; later adjustments preserve measurement history',async()=>{
  await link();await as(staff);const session=(await db.query<{id:string}>('select start_inventory_count($1,$2,$3::uuid[]) id',[randomUUID(),org,[]])).rows[0].id;
  const task=(await db.query<{id:string;open_bottle_id:string}>('select id,open_bottle_id from inventory_count_tasks where session_id=$1 and open_bottle_id=$2',[session,sharedBottle.id])).rows[0];
  const aid=await attempt(product,300,staff);const mid=(await db.query<{id:string}>('select save_count_measurement($1,$2,$3,300,$4,true,$5,$6,$7,0) id',[task.id,aid,product,'',task.open_bottle_id,'existing',(await state(product)).version])).rows[0].id;
  assert.equal((await db.query<{status:string}>('select status from inventory_count_tasks where id=$1',[task.id])).rows[0].status,'completed');
  assert.equal((await db.query<{calibration_snapshot:CalibrationSnapshot}>('select calibration_snapshot from measurements where id=$1',[mid])).rows[0].calibration_snapshot.volume_ml,250);
  await as(owner);await db.query('select inventory_action($1,$2,$3,$4,$5::jsonb)',[randomUUID(),org,product,'WASTE',JSON.stringify({version:(await state(product)).version,bottle_id:sharedBottle.id,grams:50,reason:'Synthetic measured spill'})]);
  const b=(await db.query<OpenBottle>('select * from open_bottles where id=$1',[sharedBottle.id])).rows[0];assert.equal(b.volume_ml,null);assert.equal(b.calibration_snapshot?.status,'adjusted_gross_only');assert.equal(b.calibration_snapshot?.volume_ml,null);
  assert.equal((await db.query<{calibration_snapshot:CalibrationSnapshot}>('select calibration_snapshot from measurements where id=$1',[mid])).rows[0].calibration_snapshot.volume_ml,250);
 });
 await t.test('Shared profile out-of-range gross is retained without invented liquid volume, and retired profiles stop applying',async()=>{
  await link();await measure(product,800);let b=await bottle(product);assert.equal(Number(b.gross_weight_g),800);assert.equal(b.volume_ml,null);assert.equal(b.calibration_snapshot?.status,'out_of_range');
  await db.exec('reset role');await db.exec(`update bottle_profiles set status='retired' where id='${profile}'`);await as(owner);assert.equal((await db.query('select id from bottle_profiles where id=$1',[profile])).rows.length,0);
  await measure(product,700,b.id);b=await bottle(product);assert.equal(b.volume_ml,null);assert.equal(b.calibration_snapshot?.basis,'uncalibrated');
 });
 await t.test('Calibration samples are tenant-private, manager-created, and never auto-publish profiles',async()=>{
  const args=[localProduct,'empty_bottle',100,'Exact fixture bottle with original cap','Scale model and physical sample record','batch-fixture'];
  await as(staff);await assert.rejects(db.query('select record_bottle_calibration_sample($1,$2,$3,$4,$5,$6)',args),/Management/);await as(owner);
  await db.query('select record_bottle_calibration_sample($1,$2,$3,$4,$5,$6)',args);const samples=(await db.query<{verification_status:string}>('select * from bottle_calibration_samples')).rows;assert.equal(samples.length,1);assert.equal(samples[0].verification_status,'pending');
  await as(staff);assert.equal((await db.query('select * from bottle_calibration_samples')).rows.length,0);await as(outsider);assert.equal((await db.query('select * from product_bottle_profiles')).rows.length,0);assert.equal((await db.query('select * from bottle_calibration_samples')).rows.length,0);await assert.rejects(link(),/Management/);await as(owner);
 });
 await t.test('Approval requires non-invented calibration, confidence, tolerance and verification evidence',async()=>{
  await db.exec('reset role');await assert.rejects(db.query(`insert into bottle_profiles(packaging_key,version,brand,name,size_ml,packaging_description,source,source_reference,status) values('incomplete',1,'Brand','Gin',750,'Test packaging details','centrally_verified','Unit test incomplete','approved')`),/check constraint/);await as(owner);
  await assert.rejects(publish(randomUUID(),'approved',{version:9,confidence:.89}),/check constraint/);await as(owner);
 });
});
test('Bottle equivalents use saved nominal volume and do not reinterpret migrated missing snapshots',()=>{
 const b:OpenBottle={id:org,product_id:org,status:'open',gross_weight_g:400,tare_weight_g:100,liquid_weight_g:300,volume_ml:375,nominal_volume_ml:750,visual_fraction:null,measured_at:null,opened_at:''};
 assert.equal(inventoryEstimate(4,[b],1140,10).total,4.5);assert.equal(inventoryEstimate(4,[{...b,nominal_volume_ml:null}],1140,10).total,null);assert.equal(inventoryEstimate(4,[{...b,volume_ml:null,visual_fraction:.25}],1140,10).total,4.25);
});

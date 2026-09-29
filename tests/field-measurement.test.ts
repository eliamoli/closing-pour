import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {toGrams,type Product,type VisionResult} from '../lib/contracts';
import {confirmedGrams,ouncesFromGrams} from '../lib/weights';
import {evaluateTrial,renderDetailedReport,summarize,type LabSession,type Trial} from '../lib/validation';
import {VISION_PROMPT_VERSION} from '../lib/vision';

const org='11111111-1111-4111-8111-111111111111',otherOrg='22222222-2222-4222-8222-222222222222';
const staff='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',peer='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',manager='cccccccc-cccc-4ccc-8ccc-cccccccccccc',outside='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const product='44444444-4444-4444-8444-444444444444',second='55555555-5555-4555-8555-555555555555',external='66666666-6666-4666-8666-666666666666';
const reading=(overrides:Partial<VisionResult>={}):VisionResult=>({product_id:product,size_ml:null,displayed_weight:35.025,unit:'oz',product_confidence:1,weight_confidence:.99,candidate_product_ids:[],issues:[],recognition_mode:'known',product_status:'not_required',scale_status:'ready',product_issues:[],scale_issues:[],raw_scale_text:'35.025 oz',detected_text:[],ranked_candidates:[],prompt_version:VISION_PROMPT_VERSION,...overrides});

test('Historical feedback backfill preserves original measurements and raw corrections without duplicates',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create schema storage;
 create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
 for(const file of ['supabase/migrations/0001_p0.sql','supabase/inventory-setup.sql','supabase/live-inventory.sql','supabase/import-usability.sql'])await db.exec(await readFile(file,'utf8'));
 await db.exec(`insert into auth.users values('${staff}');insert into organizations(id,name) values('${org}','Historical bar');insert into memberships values('${org}','${staff}','owner');
 insert into locations(id,organization_id,name) values('${org}','${org}','Main');insert into bar_areas(id,organization_id,location_id,name) values('${org}','${org}','${org}','Main');
 insert into products(id,organization_id,name,size_ml) values('${product}','${org}','Original product',750),('${second}','${org}','Corrected product',750);`);
 const raw={product_id:product,size_ml:750,displayed_weight:35.025,unit:'oz',product_confidence:.9,weight_confidence:.9,candidate_product_ids:[],issues:[]};
 const records=[];
 for(const [index,pid,gross,reason] of [[0,product,992.942,''],[1,second,900,'Corrected product and scale'],[2,second,500,'Provider failed; checked both manually']] as const){
  const attempt=randomUUID(),measurement=randomUUID(),timestamp=`2026-09-21T10:0${index}:00.000Z`;
  await db.query("insert into vision_attempts(id,organization_id,bar_area_id,user_id,request_id,photo_hash,photo_path,captured_at,status,photo_ready,result) values($1,$2,$2,$3,$4,$5,$1::uuid::text,$6,$7,true,$8::jsonb)",[attempt,org,staff,randomUUID(),String(index).repeat(64),timestamp,index===2?'failed':'ready',index===2?null:JSON.stringify(raw)]);
  await db.query('insert into measurements(id,organization_id,bar_area_id,user_id,attempt_id,product_id,gross_weight_g,reason,gross_confirmed,measured_at) values($1,$2,$2,$3,$4,$5,$6,$7,true,$8)',[measurement,org,staff,attempt,pid,gross,reason,timestamp]);
  records.push({attempt,measurement,timestamp,reason,pid,index});
 }
 const before=(await db.query('select * from measurements order by id')).rows;
 const migration=await readFile('supabase/field-measurement.sql','utf8');await db.exec(migration);
 assert.deepEqual((await db.query('select * from measurements order by id')).rows,before);
 for(const record of records){
  const f=(await db.query<{measurement_id:string;user_id:string;expected_product_id:string|null;confirmed_product_id:string;product_corrected:boolean;weight_corrected:boolean;raw_result:unknown;reason:string;created_at:Date}>('select * from recognition_feedback where attempt_id=$1',[record.attempt])).rows[0];
  assert.equal(f.measurement_id,record.measurement);assert.equal(f.user_id,staff);assert.equal(f.expected_product_id,null);assert.equal(f.confirmed_product_id,record.pid);
  assert.equal(f.product_corrected,record.index!==0);assert.equal(f.weight_corrected,record.index!==0);assert.deepEqual(f.raw_result,record.index===2?null:raw);assert.equal(f.reason,record.reason);assert.equal(new Date(f.created_at).toISOString(),record.timestamp);
 }
 const backfill=migration.split('-- BEGIN HISTORICAL FEEDBACK BACKFILL')[1].split('-- END HISTORICAL FEEDBACK BACKFILL')[0];await db.exec(backfill);
 assert.equal((await db.query('select * from recognition_feedback')).rows.length,3);
 const nextAttempt=randomUUID();await db.query("insert into vision_attempts(id,organization_id,bar_area_id,user_id,request_id,photo_hash,photo_path,captured_at,status,photo_ready,result) values($1,$2,$2,$3,$4,$5,$1::uuid::text,clock_timestamp(),'ready',true,$6::jsonb)",[nextAttempt,org,staff,randomUUID(),'f'.repeat(64),JSON.stringify(raw)]);
 await db.exec(`set role authenticated;select set_config('request.jwt.claim.sub','${staff}',false);`);
  await db.query("select save_live_measurement($1,$2,992.942,'',true,null,'initial',0,0)",[nextAttempt,product]);
  assert.equal((await db.query('select * from recognition_feedback')).rows.length,4);assert.equal((await db.query('select * from measurements')).rows.length,4);
  assert.deepEqual((await db.query('select * from measurements where attempt_id<>$1 order by id',[nextAttempt])).rows,before);
  await db.exec('reset role');await db.exec(await readFile('supabase/count-sessions.sql','utf8'));
  const liveProbe=(await readFile('supabase/maintenance/production-field-check.sql','utf8')).replaceAll('4b412951-0b15-4e1f-8e16-bab0197e225e',org).replaceAll('b6c79ca8-877c-4139-ba01-f2397c5bf73f',staff);
  await db.exec(liveProbe);assert.equal((await db.query('select * from inventory_count_sessions')).rows.length,0);
  assert.equal((await db.query('select * from recognition_feedback')).rows.length,4);assert.equal((await db.query('select * from measurements')).rows.length,4);
});

test('Field measurements retain independent inference evidence, immutable feedback, and mass precision under tenant permissions',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create schema auth;create schema storage;create table auth.users(id uuid primary key);
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
 for(const file of ['supabase/migrations/0001_p0.sql','supabase/inventory-setup.sql','supabase/live-inventory.sql','supabase/import-usability.sql','supabase/field-measurement.sql'])await db.exec(await readFile(file,'utf8'));
 await db.exec(`insert into auth.users values('${staff}'),('${peer}'),('${manager}'),('${outside}');
 insert into organizations(id,name) values('${org}','Field bar'),('${otherOrg}','Other bar');
 insert into memberships values('${org}','${staff}','staff'),('${org}','${peer}','staff'),('${org}','${manager}','manager'),('${otherOrg}','${outside}','owner');
 insert into locations(id,organization_id,name) values('${org}','${org}','Main'),('${otherOrg}','${otherOrg}','Other');
 insert into bar_areas(id,organization_id,location_id,name) values('${org}','${org}','${org}','Main'),('${otherOrg}','${otherOrg}','${otherOrg}','Other');
 insert into products(id,organization_id,brand,name,category,size_ml) values('${product}','${org}','Skrewball','Peanut Butter Whiskey','Whiskey',null),('${second}','${org}','1800','Tequila','Tequila',750),('${external}','${otherOrg}','External','Gin','Gin',750);
 set role authenticated;select set_config('request.jwt.claim.sub','${staff}',false);`);
 async function as(user:string){await db.exec(`reset role;set role authenticated;select set_config('request.jwt.claim.sub','${user}',false);`);}
 async function photo(result:VisionResult|null,options:{expected?:string|null;known?:boolean;actor?:string;organization?:string;status?:string;ready?:boolean;retake?:number;group?:string}={}){
  const id=randomUUID();await db.exec('reset role');try{await db.query(`insert into vision_attempts(id,organization_id,bar_area_id,user_id,request_id,photo_hash,photo_path,captured_at,status,photo_ready,result,expected_product_id,recognition_mode,capture_group_id,retake_index,elapsed_ms,error) values($1,$2,$2,$3,$4,$5,$1::uuid::text,clock_timestamp(),$6,$7,$8::jsonb,$9,$10,$11,$12,1400,$13)`,[id,options.organization??org,options.actor??staff,randomUUID(),randomUUID().replaceAll('-','').repeat(2),options.status??'ready',options.ready??true,result?JSON.stringify(result):null,options.expected??null,options.known?'known':'unknown',options.group??randomUUID(),options.retake??0,options.status==='failed'?'One inference task failed':null]);}finally{await db.exec('set role authenticated');}return id;
 }
 async function save(attempt:string,pid=product,gross=toGrams(35.025,'oz')!,reason=''){
  const version=(await db.query<{version:number}>('select version from inventory_balances where bar_area_id=$1 and product_id=$2',[org,pid])).rows[0]?.version??0;
  return (await db.query<{id:string}>('select save_live_measurement($1,$2,$3,$4,true,null,$5,$6,0) id',[attempt,pid,gross,reason,'initial',version])).rows[0].id;
 }
 async function feedback(attempt:string){return (await db.query<{id:string;measurement_id:string;expected_product_id:string|null;confirmed_product_id:string;product_corrected:boolean;weight_corrected:boolean;raw_result:VisionResult;reason:string}>('select * from recognition_feedback where attempt_id=$1',[attempt])).rows[0];}
 let knownAttempt:string,knownMeasurement:string;

 await t.test('Known product accepts precise mass without label or printed size, while raw reading remains separate from volume',async()=>{
  const raw=reading();knownAttempt=await photo(raw,{expected:product,known:true});
  const grams=toGrams(35.025,'oz')!;assert.equal(grams,992.942);assert.equal(ouncesFromGrams(grams),'35.025');assert.equal(confirmedGrams('35.025',grams),grams);
  knownMeasurement=await save(knownAttempt);assert.ok(knownMeasurement);
  const measurement=(await db.query<{gross_weight_g:string}>('select gross_weight_g from measurements where id=$1',[knownMeasurement])).rows[0];assert.equal(Number(measurement.gross_weight_g),992.942);
  const bottle=(await db.query<{gross_weight_g:string;volume_ml:string|null;liquid_weight_g:string|null}>('select gross_weight_g,volume_ml,liquid_weight_g from open_bottles where measurement_id=$1',[knownMeasurement])).rows[0];
  assert.equal(Number(bottle.gross_weight_g),992.942);assert.equal(bottle.volume_ml,null);assert.equal(bottle.liquid_weight_g,null);
  const evidence=(await db.query<{result:VisionResult}>('select result from vision_attempts where id=$1',[knownAttempt])).rows[0].result;
  assert.equal(evidence.displayed_weight,35.025);assert.equal(evidence.raw_scale_text,'35.025 oz');assert.equal(evidence.unit,'oz');assert.equal(evidence.product_status,'not_required');
 });

 await t.test('Known-product identity is enforced and cannot be changed by a manual reason or replay',async()=>{
  const attempt=await photo(reading(),{expected:product,known:true});await assert.rejects(save(attempt,second,992.942,'Change bottle'),/preselected product/);
  await assert.rejects(save(knownAttempt!,second,992.942,'Change bottle'),/already saved with a different reading/);
  assert.equal(await save(knownAttempt!),knownMeasurement!);assert.equal((await db.query('select * from measurements')).rows.length,1);
 });

 await t.test('Failed product recognition retains valid scale evidence and creates an explicit manual-correction record',async()=>{
  const raw=reading({product_id:null,product_confidence:0,recognition_mode:'unknown',product_status:'failed',product_issues:['unknown_product'],issues:['unknown_product'],inference_errors:{product:'Product provider timed out'},detected_text:['SKREW'],ranked_candidates:[{product_id:product,confidence:.62,evidence:'Partial label'}]});
  const attempt=await photo(raw,{status:'failed',retake:3});await assert.rejects(save(attempt),/reason is required/);
  const mid=await save(attempt,product,992.942,'Confirmed Skrewball from its known shelf position');await as(manager);
  const f=await feedback(attempt);assert.equal(f.measurement_id,mid);assert.equal(f.product_corrected,true);assert.equal(f.weight_corrected,false);assert.equal(f.confirmed_product_id,product);
  assert.deepEqual(f.raw_result,raw);assert.match(f.reason,/Confirmed Skrewball/);
  const original=(await db.query<{status:string;retake_index:number}>('select status,retake_index from vision_attempts where id=$1',[attempt])).rows[0];assert.equal(original.status,'failed');assert.equal(original.retake_index,3);
  await as(staff);
 });

 await t.test('Failed scale recognition retains the product and records a manually corrected mass',async()=>{
  const raw=reading({recognition_mode:'unknown',product_status:'ready',scale_status:'failed',displayed_weight:null,unit:'unknown',weight_confidence:0,scale_issues:['display_obscured'],issues:['display_obscured'],inference_errors:{scale:'Scale response invalid'},raw_scale_text:null,raw_scale_response:'Malformed provider payload'});
  const attempt=await photo(raw,{status:'failed'});await assert.rejects(save(attempt),/reason is required/);
  await save(attempt,product,800,'I checked the scale manually');await as(manager);const f=await feedback(attempt);
  assert.equal(f.product_corrected,false);assert.equal(f.weight_corrected,true);assert.equal(f.raw_result.product_id,product);assert.equal(f.raw_result.raw_scale_response,'Malformed provider payload');await as(staff);
 });

 await t.test('Feedback cannot be overwritten, staff see only their own history, and managers see all attempts including unsaved failures',async()=>{
  const unsaved=await photo(null,{status:'failed'});await photo(reading(),{actor:peer,expected:product,known:true});
  assert.equal((await db.query('select * from recognition_feedback')).rows.length,0);
  await as(manager);assert.ok(await feedback(knownAttempt!));assert.ok((await db.query('select * from vision_attempts where id=$1',[unsaved])).rows.length===1);
  const known=await feedback(knownAttempt!);assert.equal(known.product_corrected,false);assert.equal(known.weight_corrected,false);assert.equal(known.expected_product_id,product);
  await db.exec('reset role');await assert.rejects(db.query('update recognition_feedback set reason=$1 where id=$2',['overwrite',known.id]),/append only/);await assert.rejects(db.query('delete from recognition_feedback where id=$1',[known.id]),/append only/);
  await as(peer);assert.equal((await db.query('select * from measurements')).rows.length,0);assert.equal((await db.query('select * from inventory_events')).rows.length,0);assert.equal((await db.query('select * from recognition_feedback')).rows.length,0);
  await assert.rejects(save(knownAttempt!),/Unauthorized attempt/);await as(staff);
 });

 await t.test('Cross-tenant products, photographs, direct client mutations, and anonymous saves are blocked',async()=>{
  const attempt=await photo(reading({recognition_mode:'unknown'}));await assert.rejects(save(attempt,external,992.942,'Wrong organization'),/foreign key|Unknown product/);
  await assert.rejects(photo(reading(),{expected:external,known:true}),/foreign key/);
  const another=await photo(reading({product_id:external}),{organization:otherOrg,actor:outside,expected:external,known:true});
  await assert.rejects(save(another,product),/Unauthorized attempt/);await as(outside);
  assert.equal((await db.query('select * from recognition_feedback')).rows.length,0);assert.equal((await db.query('select * from vision_attempts where organization_id=$1',[org])).rows.length,0);
  await as(manager);await assert.rejects(db.query('insert into recognition_feedback(organization_id) values($1)',[org]),/permission denied/);
  await db.exec('reset role;set role anon');await assert.rejects(save(knownAttempt!),/permission denied/);await assert.rejects(db.query('select * from recognition_feedback'),/permission denied/);
 });
});

test('Validation reports label actual prompt versions, preserve legacy evidence, and count partial inference failures',()=>{
 const p:Product={id:product,organization_id:org,name:'Skrewball',brand:'Skrewball',size_ml:750,category:'Whiskey',barcode:null,tare_weight_g:null};
 const session:LabSession={id:org,organization_id:org,name:'Report fixture',candidates:[p],tolerance_g:2,high_threshold:.98,medium_threshold:.8,latency_target_ms:5000,block_dark:true,created_at:'2026-09-22T12:00:00Z'};
 const trial:Trial={id:org,session_id:org,organization_id:org,user_id:staff,status:'ready',expected_product_id:product,expected_product:p,expected_weight_g:992.942,expected_display_weight:35.025,expected_unit:'oz',conditions:['normal_bar'],glass:'clear_glass',shape:'round',scale_model:'Fixture',scale_visible:true,notes:'',device:'fixture',orientation:'portrait',result:reading({size_ml:750}),failure_reasons:[],provider_error:null,model:'fixture-model',prompt_version:'stale-database-default',photo_path:'fixture.jpg',photo_hash:'a'.repeat(64),quality:null,created_at:session.created_at,captured_at:session.created_at,server_timings:{ai_ms:1500},review:null,reviewed_at:null,completion:null};
 const legacy={...trial,id:second,result:reading({size_ml:750,prompt_version:undefined}),prompt_version:'bottle-scale-v2-ranked'};
 const failed={...trial,id:external,status:'failed' as const,result:reading({product_id:null,product_status:'failed',product_confidence:0,recognition_mode:'unknown',issues:['unknown_product'],product_issues:['unknown_product']}),failure_reasons:['PROVIDER_FAILURE'],provider_error:'Product task failed'};
 const pending={...trial,id:staff,status:'pending' as const,result:null,prompt_version:'future-not-run',server_timings:{}};
 const report=renderDetailedReport(session,[trial,legacy,failed,pending]);assert.match(report,/Prompt versions: bottle-scale-v3-independent, bottle-scale-v2-ranked/);assert.doesNotMatch(report,/stale-database-default|future-not-run/);
 assert.equal(evaluateTrial(failed,session).weightPass,true);assert.ok(evaluateTrial(failed,session).reasons.includes('PROVIDER_FAILURE'));
 const summary=summarize(session,[trial,failed]);assert.equal(summary.completed,2);assert.equal(summary.weight_read_success.passed,2);assert.equal(summary.failure_rate.passed,1);
 assert.match(renderDetailedReport(session,[pending]),/Prompt versions: No provider runs/);
});

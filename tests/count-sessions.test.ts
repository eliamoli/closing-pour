import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {countActionInput,countProgress,startCountInput,type CountSession,type CountTask} from '../lib/counts';

const org='11111111-1111-4111-8111-111111111111',area=org,otherArea='22222222-2222-4222-8222-222222222222';
const owner='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',staff='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',otherStaff='cccccccc-cccc-4ccc-8ccc-cccccccccccc',manager='dddddddd-dddd-4ddd-8ddd-dddddddddddd',outside='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

test('Count action contracts require reasons, valid revisions, and an explicit exception acknowledgement',()=>{
 const base={request_id:randomUUID(),bar_area_id:area,session_id:randomUUID(),revision:1};
 assert.ok(!countActionInput.safeParse({...base,action:'skip',task_id:randomUUID(),reason:''}).success);
 assert.ok(!countActionInput.safeParse({...base,action:'finish'}).success);
 assert.ok(countActionInput.safeParse({...base,action:'finish',exception_task_ids:[]}).success);
 assert.ok(!countActionInput.safeParse({...base,revision:-1,action:'torch',enabled:true}).success);
 assert.ok(!startCountInput.safeParse({request_id:randomUUID(),bar_area_id:area,product_ids:[org,org]}).success);
});

test('Count session database progress, atomic measurement saves, finish review, resume, and access isolation',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create schema auth;create schema storage;create table auth.users(id uuid primary key);
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
 for(const path of ['supabase/migrations/0001_p0.sql','supabase/inventory-setup.sql','supabase/live-inventory.sql','supabase/import-usability.sql','supabase/field-measurement.sql','supabase/count-sessions.sql'])await db.exec(await readFile(path,'utf8'));
 const product=randomUUID(),expectedProduct=randomUUID(),sealedOnly=randomUUID(),bottleA=randomUUID(),bottleB=randomUUID();
 await db.exec(`insert into auth.users values('${owner}'),('${staff}'),('${otherStaff}'),('${manager}'),('${outside}');
 insert into organizations(id,name) values('${org}','Count test bar');
 insert into memberships values('${org}','${owner}','owner'),('${org}','${staff}','staff'),('${org}','${otherStaff}','staff'),('${org}','${manager}','manager');
 insert into locations(id,organization_id,name) values('${org}','${org}','Main');
 insert into bar_areas(id,organization_id,location_id,name) values('${area}','${org}','${org}','Front'),('${otherArea}','${org}','${org}','Back');
 insert into products(id,organization_id,name,brand,category,size_ml) values('${product}','${org}','Two Open Bottles','Brand','Gin',750),('${expectedProduct}','${org}','Expected Whiskey','Brand','Whiskey',750),('${sealedOnly}','${org}','Sealed Only','Brand','Vodka',750);
 insert into inventory_balances(organization_id,bar_area_id,product_id,sealed_bottles) values('${org}','${area}','${product}',5),('${org}','${area}','${expectedProduct}',3),('${org}','${area}','${sealedOnly}',20);
 insert into open_bottles(id,organization_id,bar_area_id,product_id,quantity_basis,gross_weight_g) values('${bottleA}','${org}','${area}','${product}','SCALE_MEASUREMENT',700),('${bottleB}','${org}','${area}','${product}','SCALE_MEASUREMENT',800);
 set role authenticated;select set_config('request.jwt.claim.sub','${owner}',false);`);
 async function as(user:string){await db.exec(`reset role;set role authenticated;select set_config('request.jwt.claim.sub','${user}',false);`);}
 async function start(products:string[]=[],req=randomUUID(),at=area){return (await db.query<{id:string}>('select start_inventory_count($1,$2,$3::uuid[]) id',[req,at,products])).rows[0].id;}
 async function session(id:string){return (await db.query<CountSession>('select * from inventory_count_sessions where id=$1',[id])).rows[0];}
 async function tasks(id:string){return (await db.query<CountTask>('select * from inventory_count_tasks where session_id=$1 order by position',[id])).rows;}
 async function action(id:string|null,kind:string,data:unknown,req=randomUUID(),at=area){return (await db.query<{id:string|null}>('select inventory_count_action($1,$2,$3,$4,$5::jsonb) id',[req,at,id,kind,JSON.stringify(data)])).rows[0].id;}
 async function balance(pid:string=product){return (await db.query<{version:number;sealed_bottles:number}>('select version,sealed_bottles from inventory_balances where bar_area_id=$1 and product_id=$2',[area,pid])).rows[0];}
 async function attempt(pid:string,user=staff,at=area,weight=650){
  const id=randomUUID();await db.exec('reset role');try{await db.query(`insert into vision_attempts(id,organization_id,bar_area_id,user_id,request_id,photo_hash,photo_path,captured_at,status,photo_ready,result) values($1,$2,$3,$4,$5,$6,$1::uuid::text,clock_timestamp(),'ready',true,$7::jsonb)`,[id,org,at,user,randomUUID(),randomUUID().replaceAll('-','').repeat(2),JSON.stringify({product_id:pid,size_ml:750,displayed_weight:weight,unit:'g',product_confidence:1,weight_confidence:1,candidate_product_ids:[],issues:[]})]);}finally{await db.exec('set role authenticated');}return id;
 }
 async function save(task:CountTask,attemptId:string,weight:number,bottle:string|null=task.open_bottle_id,mode='existing',version?:number,pid=task.product_id){return (await db.query<{id:string}>('select save_count_measurement($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) id',[task.id,attemptId,pid,weight,'',true,bottle,mode,version??(await balance(pid)).version,0])).rows[0].id;}
 let count:string;let initialTasks:CountTask[];

 await t.test('Manager expectations persist while staff starts a separate task for each open bottle',async()=>{
  await action(null,'expectations',{product_ids:[expectedProduct]});await as(staff);
  await assert.rejects(start([expectedProduct]),/Management must configure/);
  count=await start();initialTasks=await tasks(count);
  assert.equal(initialTasks.length,3);assert.equal(initialTasks.filter(t=>t.product_id===product).length,2);
  assert.deepEqual(initialTasks.filter(t=>t.product_id===product).map(t=>t.open_bottle_id).sort(),[bottleA,bottleB].sort());
  assert.equal(initialTasks.find(t=>t.product_id===expectedProduct)?.open_bottle_id,null);assert.ok(!initialTasks.some(t=>t.product_id===sealedOnly));
  assert.deepEqual(countProgress(initialTasks),{total:3,completed:0,remaining:3,skipped:0,needsReview:0});assert.equal((await session(count)).torch_enabled,false);
 });

 await t.test('Repeated starts resume one active session and protect reused request IDs',async()=>{
  const req=randomUUID();assert.equal(await start([],req),count!);assert.equal(await start([],req),count!);assert.equal(await start(),count!);
  assert.equal((await db.query('select * from inventory_count_sessions')).rows.length,1);
  await assert.rejects(start([],req,otherArea),/Request already used/);
 });

 await t.test('Staff cannot access another staff count; managers can read but cannot mutate it',async()=>{
  await as(otherStaff);assert.equal((await tasks(count!)).length,0);assert.equal(await session(count!),undefined);
  await assert.rejects(action(count!,'torch',{revision:0,enabled:true}),/Only the person/);
  await assert.rejects(action(null,'expectations',{product_ids:[]}),/Management must configure/);
  const theirs=await start();assert.notEqual(theirs,count);await as(manager);assert.equal((await tasks(count!)).length,3);
  await assert.rejects(action(count!,'torch',{revision:0,enabled:true}),/Only the person/);
  await as(outside);await assert.rejects(start(),/access denied/);assert.equal((await tasks(count!)).length,0);
  await as(staff);
 });

 await t.test('Torch persists and finish blocks remaining tasks and stale revisions',async()=>{
  const req=randomUUID();const data={revision:0,enabled:true};await action(count!,'torch',data,req);assert.equal((await session(count!)).torch_enabled,true);assert.equal((await session(count!)).revision,1);
  await action(count!,'torch',data,req);assert.equal((await session(count!)).revision,1);
  await assert.rejects(action(count!,'finish',{revision:0,exception_task_ids:[]}),/progress changed/);
  await assert.rejects(action(count!,'finish',{revision:1,exception_task_ids:[]}),/every remaining/);
 });

 await t.test('Invalid photos, SKU, bottle, and stale inventory fail without completing a task',async()=>{
  const task=initialTasks!.find(t=>t.open_bottle_id===bottleA)!;const photo=await attempt(product);
  await assert.rejects(save(task,photo,650,bottleB),/assigned to this count task/);
  await assert.rejects(save(task,photo,650,bottleA,'existing',0,expectedProduct),/different product/);
  await assert.rejects(save(task,await attempt(product,staff,otherArea),650),/correct bar area/);
  await assert.rejects(save(task,await attempt(product,otherStaff),650),/correct bar area/);
  const wrongContext=await attempt(product);await db.exec('reset role');await db.query('update vision_attempts set count_task_id=$2 where id=$1',[wrongContext,initialTasks!.find(t=>t.open_bottle_id===bottleB)!.id]);await db.exec('set role authenticated');
  await assert.rejects(save(task,wrongContext,650),/different count task/);
  await db.exec('reset role');await db.query('update vision_attempts set count_task_id=$2,expected_product_id=$3 where id=$1',[wrongContext,task.id,expectedProduct]);await db.exec('set role authenticated');
  await assert.rejects(save(task,wrongContext,650),/expected a different product/);
  await assert.rejects(save(task,photo,650,bottleA,'existing',99),/Inventory changed/);
  assert.equal((await tasks(count!)).find(t=>t.id===task.id)?.status,'pending');assert.equal((await session(count!)).revision,1);
  assert.equal((await db.query('select * from measurements')).rows.length,0);
 });

 await t.test('Measurement save and task completion are atomic, replay-safe, and survive reload',async()=>{
  const task=initialTasks!.find(t=>t.open_bottle_id===bottleA)!;const photo=await attempt(product);const mid=await save(task,photo,650);
  const done=(await tasks(count!)).find(t=>t.id===task.id)!;assert.equal(done.status,'completed');assert.equal(done.measurement_id,mid);assert.equal(done.attempt_id,photo);
  assert.equal((await session(count!)).revision,2);assert.equal((await balance()).sealed_bottles,5);
  assert.equal(await save(task,photo,650,bottleA,'existing',0),mid);assert.equal((await session(count!)).revision,2);
  await assert.rejects(save(task,photo,640),/already saved with a different reading/);
  await assert.rejects(save(task,await attempt(product),650),/already has a saved measurement/);
  await assert.rejects(action(count!,'reset',{revision:2,task_id:task.id}),/cannot be reset/);
  assert.equal(await start(),count!);assert.equal((await tasks(count!)).find(t=>t.id===task.id)?.measurement_id,mid);
 });

 await t.test('Skipped and review tasks require reasons, can be resumed, and must be acknowledged exactly at finish',async()=>{
  const taskB=initialTasks!.find(t=>t.open_bottle_id===bottleB)!;const expected=initialTasks!.find(t=>t.product_id===expectedProduct)!;
  await assert.rejects(action(count!,'skip',{revision:2,task_id:taskB.id,reason:''}),/Provide a reason/);
  await action(count!,'skip',{revision:2,task_id:taskB.id,reason:'Bottle not found'});
  const photo=await attempt(product,staff,area,750);await assert.rejects(save(taskB,photo,750),/Resume this skipped/);
  await action(count!,'reset',{revision:3,task_id:taskB.id});assert.equal((await tasks(count!)).find(t=>t.id===taskB.id)?.status,'pending');
  await action(count!,'skip',{revision:4,task_id:taskB.id,reason:'Bottle still not found'});
  await action(count!,'review',{revision:5,task_id:expected.id,reason:'Label does not match expected product'});
  assert.deepEqual(countProgress(await tasks(count!)),{total:3,completed:1,remaining:0,skipped:1,needsReview:1});
  await assert.rejects(action(count!,'finish',{revision:6,exception_task_ids:[]}),/acknowledge/);
  await assert.rejects(action(count!,'finish',{revision:6,exception_task_ids:[taskB.id]}),/acknowledge/);
  await assert.rejects(action(count!,'finish',{revision:6,exception_task_ids:[taskB.id,taskB.id,expected.id]}),/acknowledge/);
  const req=randomUUID(),data={revision:6,exception_task_ids:[expected.id,taskB.id]};await action(count!,'finish',data,req);await action(count!,'finish',data,req);
  const finished=await session(count!);assert.equal(finished.status,'completed_with_exceptions');assert.equal(finished.revision,7);assert.ok(finished.finished_at);
  assert.equal((await tasks(count!)).find(t=>t.id===taskB.id)?.reason,'Bottle still not found');
  await assert.rejects(action(count!,'reset',{revision:7,task_id:taskB.id}),/already finished/);
  await as(owner);assert.ok((await db.query("select * from audit_logs where entity_type='inventory_count_tasks' and action='update'")).rows.length>=5);
 });

 await t.test('Manager start seeds future expected products and measurement rollover remains tied to the assigned bottle',async()=>{
  const own=await start([sealedOnly]);const ts=await tasks(own);assert.equal(ts.length,4);assert.ok(ts.some(t=>t.product_id===sealedOnly&&t.open_bottle_id===null));
  const task=ts.find(t=>t.open_bottle_id===bottleB)!;const photo=await attempt(product,owner,area,1000);const version=(await balance()).version;
  const mid=await save(task,photo,1000,bottleB,'rollover',version);assert.ok(mid);assert.equal((await balance()).sealed_bottles,4);
  assert.equal((await db.query<{status:string}>('select status from open_bottles where id=$1',[bottleB])).rows[0].status,'finished');
  assert.equal(await save(task,photo,1000,bottleB,'rollover',version),mid);assert.equal((await balance()).sealed_bottles,4);
  await as(otherStaff);await assert.rejects(save(task,photo,1000,bottleB,'rollover',version),/Only the person/);
  await as(owner);
 });

 await t.test('An empty area cannot produce a misleading completed count; direct writes and anonymous RPCs are denied',async()=>{
  await assert.rejects(start([],randomUUID(),otherArea),/No open bottles or expected/);
  await assert.rejects(db.query('update inventory_count_tasks set status=$1 where session_id=$2',['pending',count]),/permission denied/);
  await assert.rejects(db.query('delete from inventory_count_sessions where id=$1',[count]),/permission denied/);
 });

 await t.test('A fully measured expected-product count completes without exceptions and preserves the saved result on retry',async()=>{
  await action(null,'expectations',{product_ids:[expectedProduct]},randomUUID(),otherArea);const single=await start([],randomUUID(),otherArea);const task=(await tasks(single))[0];
  const photo=await attempt(expectedProduct,owner,otherArea,600);await db.exec('reset role');await db.query("update vision_attempts set count_task_id=$2,expected_product_id=$3,recognition_mode='known' where id=$1",[photo,task.id,expectedProduct]);await db.exec('set role authenticated');
  const mid=await save(task,photo,600,null,'initial',0);assert.equal((await session(single)).revision,1);
  await action(single,'finish',{revision:1,exception_task_ids:[]},randomUUID(),otherArea);assert.equal((await session(single)).status,'completed');
  assert.equal(await save(task,photo,600,null,'initial',0),mid);assert.equal((await session(single)).revision,2);
  await db.exec('reset role;set role anon');await assert.rejects(start(),/permission denied/);
  for(const table of ['inventory_count_sessions','inventory_count_tasks','inventory_count_expectations'])await assert.rejects(db.query('select * from '+table),/permission denied/);
 });
});

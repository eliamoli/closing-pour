import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
test('Validation Lab SQL isolates owners, locks truth, audits reviews and never inserts operational measurements',async t=>{
  const db=new PGlite();t.after(()=>db.close());
  await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
    create schema auth;create schema storage;create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
  await db.exec(await readFile('supabase/migrations/0001_p0.sql','utf8'));await db.exec(await readFile('supabase/migrations/0002_validation_lab.sql','utf8'));
  const org='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
  const owner='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',manager='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',outsider='cccccccc-cccc-4ccc-8ccc-cccccccccccc',staff='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  await db.exec(`insert into auth.users values('${owner}'),('${manager}'),('${outsider}'),('${staff}');
    insert into organizations values('${org}','A'),('${other}','B');
    insert into memberships values('${org}','${owner}','owner'),('${org}','${manager}','manager'),('${other}','${outsider}','owner'),('${org}','${staff}','staff');
    insert into products(id,organization_id,brand,name,category,size_ml) values('${org}','${org}','Test','Test','Vodka',750);
    insert into validation_sessions(id,organization_id,user_id,name,candidates) values('${org}','${org}','${owner}','Fixture','[{"id":"${org}"}]');
    insert into validation_trials(id,organization_id,session_id,user_id,request_id,expected_product_id,expected_product,expected_display_weight,expected_unit,expected_weight_g,conditions,glass,shape,scale_model,scale_visible,orientation,status)
    values('${org}','${org}','${org}','${owner}','${org}','${org}','{}',812,'g',812,array['normal_bar'],'clear_glass','round','test',true,'portrait','ready');`);
  const review={product_correct:true,weight_correct:true,correction_required:false,failure_reasons:[],notes:'Fixture',timings:{preparation_ms:10,camera_to_upload_ms:20,upload_ms:10,capture_to_confirmation_ms:500,confirmation_ms:1000}};
  async function asUser(id:string){await db.exec(`reset role;set role authenticated;select set_config('request.jwt.claim.sub','${id}',false);`);}
  for(const id of [manager,staff,outsider]){
    await asUser(id);assert.equal((await db.query('select * from validation_sessions')).rows.length,0);assert.equal((await db.query('select * from validation_trials')).rows.length,0);
    assert.equal((await db.query("select * from audit_logs where entity_type in ('validation_sessions','validation_trials')")).rows.length,0);
    await assert.rejects(db.query('select review_validation_trial($1,$2)',[org,JSON.stringify(review)]));
  }
  await asUser(owner);assert.equal((await db.query('select * from validation_trials')).rows.length,1);
  await assert.rejects(db.exec("update validation_trials set expected_weight_g=1"));
  await assert.rejects(db.exec('delete from validation_trials'));
  await assert.rejects(db.exec("update validation_sessions set tolerance_g=99"));
  await assert.rejects(db.query('select review_validation_trial($1,$2)',[org,JSON.stringify({...review,timings:{...review.timings,ai_ms:0}})]));
  await assert.rejects(db.query('select review_validation_trial($1,$2)',[org,JSON.stringify({...review,timings:{...review.timings,confirmation_ms:-1}})]));
  await assert.rejects(db.query('select review_validation_trial($1,$2)',[org,JSON.stringify({...review,failure_reasons:['MADE_UP']})]));
  await db.query('select review_validation_trial($1,$2)',[org,JSON.stringify(review)]);
  await db.query('select review_validation_trial($1,$2)',[org,JSON.stringify(review)]);
  await assert.rejects(db.query('select review_validation_trial($1,$2)',[org,JSON.stringify({...review,product_correct:false})]));
  await db.query('select complete_validation_timing($1,$2)',[org,JSON.stringify({workflow_ms:1600,save_ms:90})]);
  await db.query('select complete_validation_timing($1,$2)',[org,JSON.stringify({workflow_ms:1600,save_ms:90})]);
  assert.equal((await db.query("select * from audit_logs where entity_type='validation_trials'")).rows.length,3);
  assert.equal((await db.query('select * from measurements')).rows.length,0);
  await db.exec('reset role');
  await assert.rejects(db.exec('update validation_trials set expected_weight_g=1'));
  await assert.rejects(db.exec("update validation_trials set result='{}'"));
  await assert.rejects(db.exec(`insert into validation_trials(organization_id,session_id,user_id,request_id,expected_product_id,expected_product,expected_display_weight,expected_unit,expected_weight_g,conditions,glass,shape,scale_model,scale_visible,orientation)
    values('${other}','${org}','${outsider}',gen_random_uuid(),'${org}','{}',10,'g',10,array['normal_bar'],'clear_glass','round','test',true,'portrait')`));
  assert.equal((await db.query<{public:boolean}>("select public from storage.buckets where id='validation-photos'")).rows[0].public,false);
  await db.exec(`delete from memberships where organization_id='${org}' and user_id='${owner}'`);await asUser(owner);
  assert.equal((await db.query('select * from validation_trials')).rows.length,0);
  await assert.rejects(db.query('select complete_validation_timing($1,$2)',[org,JSON.stringify({workflow_ms:1600,save_ms:90})]));
});

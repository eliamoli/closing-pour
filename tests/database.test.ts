import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// Real embedded PostgreSQL engine; Auth identity and Storage schema are test fixtures.
// This does not replace a hosted Supabase JWT / Storage integration test.
test('P0 migration enforces tenancy, roles, append-only audit and idempotency', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create schema storage;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to authenticated;
    grant execute on function auth.uid() to authenticated;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
  `);
  await db.exec(await readFile('supabase/migrations/0001_p0.sql', 'utf8'));
  const A = '11111111-1111-4111-8111-111111111111';
  const B = '22222222-2222-4222-8222-222222222222';
  const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const staff = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const outsider = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const productA = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const productB = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const attempt = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
  await db.exec(`
    insert into auth.users values('${owner}'),('${staff}'),('${outsider}');
    insert into organizations(id,name) values('${A}','A'),('${B}','B');
    insert into memberships values('${A}','${owner}','owner'),('${A}','${staff}','staff'),('${B}','${outsider}','owner');
    insert into locations(id,organization_id,name) values('${A}','${A}','A location'),('${B}','${B}','B location');
    insert into bar_areas(id,organization_id,location_id,name) values('${A}','${A}','${A}','A bar'),('${B}','${B}','${B}','B bar');
    insert into products(id,organization_id,brand,name,category,size_ml) values('${productA}','${A}','Test','Vodka','Vodka',750),('${productB}','${B}','Other','Gin','Gin',1000);
    insert into vision_attempts(id,organization_id,bar_area_id,user_id,request_id,photo_hash,photo_path,captured_at,status,photo_ready,result)
    values('${attempt}','${A}','${A}','${staff}','${attempt}',repeat('a',64),'${A}/source.jpg',now(),'ready',true,
    '{"product_id":"${productA}","size_ml":750,"displayed_weight":812,"unit":"g","product_confidence":0.99,"weight_confidence":0.99,"candidate_product_ids":[],"issues":[]}');
  `);
  async function asUser(user: string) { await db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub','${user}',false);`); }
  await asUser(staff);
  const products = await db.query<{ id: string }>('select id from products');
  assert.deepEqual(products.rows.map(r => r.id), [productA]);
  assert.equal((await db.query('select * from bar_areas')).rows.length, 1);
  assert.equal((await db.query('select * from audit_logs')).rows.length, 0);
  await assert.rejects(db.exec(`insert into products(organization_id,brand,name,category,size_ml) values('${A}','Staff','No','Vodka',750)`));
  await assert.rejects(db.exec(`update memberships set role='owner'`));
  await assert.rejects(db.exec(`insert into measurements(organization_id,bar_area_id,user_id,attempt_id,product_id,gross_weight_g,gross_confirmed) values('${A}','${A}','${staff}','${attempt}','${productA}',812,true)`));
  await assert.rejects(db.exec(`select save_measurement('${attempt}','${productB}',812,'',true)`));
  await assert.rejects(db.exec(`select save_measurement('${attempt}','${productA}',812,'',false)`));
  await assert.rejects(db.exec(`select save_measurement('${attempt}','${productA}',900,'',true)`));
  await assert.rejects(db.exec(`select save_measurement('${attempt}','${productA}','NaN','manual',true)`));
  const first = await db.query<{ id: string }>(`select save_measurement('${attempt}','${productA}',812,'',true) as id`);
  const retry = await db.query<{ id: string }>(`select save_measurement('${attempt}','${productA}',812,'',true) as id`);
  assert.equal(first.rows[0].id, retry.rows[0].id);
  await assert.rejects(db.exec(`select save_measurement('${attempt}','${productA}',900,'changed retry',true)`));
  assert.equal((await db.query('select * from measurements')).rows.length, 1);
  await assert.rejects(db.exec('update measurements set gross_weight_g=10'));
  await assert.rejects(db.exec('delete from measurements'));
  await asUser(outsider);
  assert.equal((await db.query('select * from measurements')).rows.length, 0);
  assert.equal((await db.query('select * from vision_attempts')).rows.length, 0);
  await assert.rejects(db.exec(`select save_measurement('${attempt}','${productB}',812,'override',true)`));
  await asUser(owner);
  assert.equal((await db.query("select * from audit_logs where entity_type='measurements'")).rows.length, 1);
  const audit = await db.query<{ actor_id: string }>("select actor_id from audit_logs where entity_type='measurements'");
  assert.equal(audit.rows[0].actor_id, staff);
  await assert.rejects(db.exec('delete from audit_logs'));
  await db.exec(`insert into products(organization_id,brand,name,category,size_ml) values('${A}','Manager','Allowed','Vodka',750)`);
  await assert.rejects(db.exec(`insert into products(organization_id,brand,name,category,size_ml) values('${B}','Manager','Cross tenant','Vodka',750)`));
  await db.exec('reset role');
  await db.exec(`delete from memberships where organization_id='${A}' and user_id='${staff}'`);
  await asUser(staff);
  assert.equal((await db.query('select * from products')).rows.length, 0);
  await assert.rejects(db.exec(`select save_measurement('${attempt}','${productA}',812,'',true)`));
  await db.exec('reset role');
  await assert.rejects(db.exec(`insert into bar_areas(organization_id,location_id,name) values('${A}','${B}','Cross tenant')`));
  await assert.rejects(db.exec(`insert into vision_attempts(organization_id,bar_area_id,user_id,request_id,photo_hash,photo_path,captured_at) values('${A}','${B}','${owner}',gen_random_uuid(),repeat('b',64),'bad',now())`));
  assert.equal((await db.query<{ public: boolean }>('select public from storage.buckets')).rows[0].public, false);
});

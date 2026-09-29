import {z} from 'zod';
import type {SupabaseClient} from '@supabase/supabase-js';
import {authenticated,ApiError,failure} from '@/lib/server';
import {countActionInput,startCountInput,type CountState} from '@/lib/counts';

async function state(db:SupabaseClient,userId:string,area:string,sessionId?:string|null):Promise<CountState>{
 const access=await db.from('bar_areas').select('id').eq('id',area).maybeSingle();
 if(access.error||!access.data)throw new ApiError(403,'Count area access denied.');
 let query=db.from('inventory_count_sessions').select('*').eq('bar_area_id',area);
 if(sessionId)query=query.eq('id',sessionId);else query=query.eq('started_by',userId).eq('status','active');
 const session=await query.maybeSingle();if(session.error)throw new ApiError(503,'Inventory Count could not be loaded.');
 if(sessionId&&!session.data)throw new ApiError(404,'Inventory Count not found.');
 const expected=await db.from('inventory_count_expectations').select('product_id').eq('bar_area_id',area).order('product_id');
 if(expected.error)throw new ApiError(503,'Expected products could not be loaded.');
 const tasks=[];
 if(session.data)for(let start=0;;start+=500){
  const page=await db.from('inventory_count_tasks').select('*').eq('session_id',session.data.id).order('position').range(start,start+499);
  if(page.error)throw new ApiError(503,'Count progress could not be loaded.');tasks.push(...page.data);if(page.data.length<500)break;
 }
 return {session:session.data,tasks,expected_product_ids:expected.data.map(row=>row.product_id)};
}
const response=(data:CountState)=>Response.json(data,{headers:{'Cache-Control':'no-store'}});
async function body(request:Request){const text=await request.text();if(text.length>250000)throw new ApiError(413,'Count request is too large.');try{return JSON.parse(text);}catch{throw new ApiError(400,'Invalid count request.');}}
export async function GET(request:Request){try{
 const {db,user}=await authenticated(request);const url=new URL(request.url);const area=z.uuid().parse(url.searchParams.get('area'));const session=url.searchParams.get('session_id');if(session)z.uuid().parse(session);
 return response(await state(db,user.id,area,session));
}catch(e){return failure(e);}}
export async function POST(request:Request){try{
 const {db,user}=await authenticated(request);const input=startCountInput.parse(await body(request));
 const {data,error}=await db.rpc('start_inventory_count',{p_request:input.request_id,p_area:input.bar_area_id,p_products:input.product_ids??[]});
 if(error)throw new ApiError(400,error.message);return response(await state(db,user.id,input.bar_area_id,data));
}catch(e){return failure(e);}}
export async function PATCH(request:Request){try{
 const {db,user}=await authenticated(request);const input=countActionInput.parse(await body(request));const {request_id,bar_area_id,action,...data}=input;
 const session='session_id' in input?input.session_id:null;
 const {data:sessionId,error}=await db.rpc('inventory_count_action',{p_request:request_id,p_area:bar_area_id,p_session:session,p_action:action,p_data:data});
 if(error)throw new ApiError(400,error.message);return response(await state(db,user.id,bar_area_id,sessionId));
}catch(e){return failure(e);}}

import {z} from 'zod';
import {authenticated,admin,ApiError,failure} from '@/lib/server';
export async function GET(request:Request){try{
 const {db}=await authenticated(request);const url=new URL(request.url);const org=z.uuid().parse(url.searchParams.get('organization'));
 const membership=await db.from('memberships').select('role').eq('organization_id',org).single();
 if(!['owner','manager'].includes(membership.data?.role??''))throw new ApiError(403,'Management access required.');
 const id=url.searchParams.get('id');
 if(id){const {data}=await db.from('vision_attempts').select('photo_path,photo_ready').eq('organization_id',org).eq('id',z.uuid().parse(id)).single();if(!data?.photo_ready)throw new ApiError(404,'Source photo unavailable.');const signed=await admin().storage.from('measurement-photos').createSignedUrl(data.photo_path,60);if(signed.error)throw new ApiError(503,'Photo unavailable.');return Response.json({url:signed.data.signedUrl},{headers:{'Cache-Control':'no-store'}});}
 let q=db.from('vision_attempts').select('id,bar_area_id,user_id,received_at,captured_at,status,photo_ready,result,error,model,elapsed_ms,expected_product_id,recognition_mode,capture_group_id,retake_index,count_task_id').eq('organization_id',org).order('received_at',{ascending:false}).order('id',{ascending:false}).limit(100);
 const before=url.searchParams.get('before'),beforeId=url.searchParams.get('before_id');
 if(before&&beforeId){const time=z.iso.datetime({offset:true}).parse(before),key=z.uuid().parse(beforeId);q=q.or(`received_at.lt.${time},and(received_at.eq.${time},id.lt.${key})`);}
 const {data:attempts,error}=await q;if(error)throw new ApiError(503,'Field attempts unavailable.');
 const ids=attempts.map(a=>a.id);const saved=ids.length?await db.from('measurements').select('id,attempt_id,product_id,gross_weight_g,reason,measured_at').in('attempt_id',ids):{data:[],error:null};if(saved.error)throw new ApiError(503,'Saved results unavailable.');
 return Response.json({attempts:attempts.map(a=>({...a,measurement:saved.data?.find(m=>m.attempt_id===a.id)??null})),has_more:attempts.length===100},{headers:{'Cache-Control':'no-store'}});
}catch(e){return failure(e);}}

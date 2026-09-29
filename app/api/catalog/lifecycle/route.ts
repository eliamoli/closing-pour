import {authenticated,ApiError,failure,jsonBody} from '@/lib/server';
import {productLifecycleInput} from '@/lib/product-lifecycle';

export async function POST(request:Request){try{
 const {db}=await authenticated(request);
 const input=productLifecycleInput.parse(await jsonBody(request));
 const {data,error}=await db.rpc('change_product_lifecycle',{
  p_product:input.product_id,p_action:input.action,p_reason:input.reason,p_confirmation:input.confirmation??null
 });
 if(error)throw new ApiError(error.code==='42501'?403:409,error.message);
 return Response.json(data,{headers:{'Cache-Control':'no-store'}});
}catch(e){return failure(e);}}

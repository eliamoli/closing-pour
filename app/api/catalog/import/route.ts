import {formatProductFields} from '@/lib/product-display';
import {authenticated,ApiError,failure} from '@/lib/server';
import {setupInput} from '@/lib/inventory-setup';
export async function POST(request:Request){try{
 const {db}=await authenticated(request);const reader=request.body?.getReader();if(!reader)throw new ApiError(400,'Worksheet is required.');const chunks:Uint8Array[]=[];let n=0;
 while(true){const {value,done}=await reader.read();if(done)break;n+=value.length;if(n>1024*1024){await reader.cancel();throw new ApiError(413,'Save up to 500 rows at a time.');}chunks.push(value);}
 let json:unknown;try{json=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw new ApiError(400,'Invalid worksheet.');}
 const input=setupInput.parse(json);
 const {data,error}=await db.rpc('save_inventory_setup',{p_org:input.organization_id,p_area:input.bar_area_id,p_request:input.request_id,p_rows:input.rows.map(formatProductFields)});
 if(error)throw new ApiError(400,error.code==='23505'?'A product or barcode conflicts with the catalog. No rows were saved.':error.message);
 return Response.json(data);
}catch(e){return failure(e);}}

import { sessionInput } from '@/lib/validation';
import { owner } from '@/lib/lab-server';
import { admin,ApiError,authenticated,failure,jsonBody } from '@/lib/server';
import {allProducts} from '@/lib/catalog-server';
export async function GET(request:Request) {
  try {
    const {db}=await authenticated(request);
    const {data,error}=await db.from('validation_sessions').select('*').order('created_at',{ascending:false}).limit(100);
    if(error) throw new ApiError(503,'Apply the Validation Lab database migration before creating a session.');
    return Response.json(data);
  } catch(e){return failure(e);}
}
export async function POST(request:Request) {
  try {
    const input=sessionInput.parse(await jsonBody(request)); const {db,user}=await owner(request,input.organization_id);
    const products=(await allProducts(db,input.organization_id)).filter(p=>input.product_ids.includes(p.id));
    if(products.length!==input.product_ids.length) throw new ApiError(400,'All candidate products must be active products in this organization.');
    const {product_ids,...settings}=input;
    const {data,error:writeError}=await admin().from('validation_sessions').insert({...settings,user_id:user.id,candidates:products.sort((a,b)=>a.id.localeCompare(b.id))}).select().single();
    if(writeError) throw new ApiError(503,'Validation session could not be saved.');
    return Response.json(data,{status:201});
  }catch(e){return failure(e);}
}

import { trialInput } from '@/lib/validation';
import { ownedSession } from '@/lib/lab-server';
import { toGrams } from '@/lib/contracts';
import { admin,ApiError,failure,jsonBody } from '@/lib/server';
import {VISION_PROMPT_VERSION} from '@/lib/vision';
export async function POST(request:Request) {
  try {
    const input=trialInput.parse(await jsonBody(request)); const {session,user,db}=await ownedSession(request,input.session_id);
    const expected=session.candidates.find(p=>p.id===input.expected_product_id);
    if(!expected) throw new ApiError(400,'Choose a product in this session’s frozen candidate catalog.');
    const grams=toGrams(input.expected_display_weight,input.expected_unit);
    if(grams===null||grams<=0) throw new ApiError(400,'Ground-truth mass must be positive and at most 50,000 g.');
    const {data:previous}=await db.from('validation_trials').select('*').eq('organization_id',session.organization_id).eq('request_id',input.request_id).maybeSingle();
    if(previous) return Response.json(previous);
    const {session_id,...fields}=input;
    const {data,error}=await admin().from('validation_trials').insert({...fields,session_id,organization_id:session.organization_id,user_id:user.id,expected_product:expected,expected_weight_g:grams,prompt_version:VISION_PROMPT_VERSION}).select().single();
    if(error) throw new ApiError(error.code==='P0001'?429:503,error.code==='P0001'?'Trial limit reached. Wait before starting another.':'Could not register trial. Retry with the same ground truth.');
    return Response.json(data,{status:201});
  }catch(e){return failure(e);}
}

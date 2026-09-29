import { reviewInput,completionInput } from '@/lib/validation';
import { ownedTrial } from '@/lib/lab-server';
import { ApiError,failure,jsonBody } from '@/lib/server';
export async function POST(request:Request) {
  try {
    const {trial_id,...review}=reviewInput.parse(await jsonBody(request)); const {db}=await ownedTrial(request,trial_id);
    const {data,error}=await db.rpc('review_validation_trial',{p_trial:trial_id,p_review:review});
    if(error) throw new ApiError(409,'Review could not be recorded. It may already exist or the trial is still processing.');
    return Response.json({id:data});
  }catch(e){return failure(e);}
}
export async function PATCH(request:Request) {
  try {
    const {trial_id,...completion}=completionInput.parse(await jsonBody(request)); const {db}=await ownedTrial(request,trial_id);
    const {data,error}=await db.rpc('complete_validation_timing',{p_trial:trial_id,p_completion:completion});
    if(error) throw new ApiError(409,'Final timing could not be recorded. Retry the same timing payload.');
    return Response.json({id:data});
  }catch(e){return failure(e);}
}

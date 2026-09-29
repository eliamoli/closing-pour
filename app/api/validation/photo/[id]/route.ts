import { ownedTrial } from '@/lib/lab-server';
import { admin,ApiError,failure } from '@/lib/server';
export async function GET(request:Request,context:{params:Promise<{id:string}>}) {
  try {
    const {trial}=await ownedTrial(request,(await context.params).id);
    if(!trial.photo_path) throw new ApiError(404,'No source photo was received for this trial.');
    const {data,error}=await admin().storage.from('validation-photos').createSignedUrl(trial.photo_path,60);
    if(error) throw new ApiError(503,'Photo link could not be created.');
    return Response.json({url:data.signedUrl});
  }catch(e){return failure(e);}
}

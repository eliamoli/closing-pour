import { createHash } from 'node:crypto';
import { z } from 'zod';
import { ownedTrial } from '@/lib/lab-server';
import { admin,ApiError,configuration,failure,jsonBody } from '@/lib/server';
import { photoForm } from '@/lib/bounded-form';
import { validateImage } from '@/lib/uploads';
import { inspectPhoto } from '@/lib/photo-quality';
import { OpenAIVisionService,VISION_PROMPT_VERSION } from '@/lib/vision';
export const runtime='nodejs';export const maxDuration=60;
export async function POST(request:Request,context:{params:Promise<{id:string}>}) {
  const started=performance.now();
  try {
    const {trial,session,user}=await ownedTrial(request,(await context.params).id);
    if(trial.status==='ready'||trial.status==='failed')return Response.json(trial);
    if(trial.user_id!==user.id)throw new ApiError(403,'Only the tester who registered this trial can capture it.');
    if(trial.status==='processing')throw new ApiError(409,'Trial is processing. Retrieve its result instead of sending another photo.');
    if(!configuration().vision||!configuration().storage)throw new ApiError(503,'Configure vision and private storage before testing.');
    const service=admin();
    const {data:claimed,error:claimError}=await service.from('validation_trials').update({status:'processing',processing_at:new Date().toISOString()}).eq('id',trial.id).eq('status','pending').select('id').maybeSingle();
    if(claimError||!claimed)throw new ApiError(409,'This trial was already claimed. Retrieve the result.');
    let photoPath:string|null=null;let hash:string|null=null;let quality:Record<string,unknown>|null=null;
    let capturedAt:string|null=null;let ai:number|null=null,storage:number|null=null,read:number|null=null;let result=null;let providerError:string|null=null;const failures:string[]=[];
    let phase:'upload'|'quality'|'provider'='upload';
    try {
      const form=await photoForm(request);read=performance.now()-started;
      capturedAt=z.iso.datetime().parse(form.get('captured_at'));
      const file=form.get('photo');if(!(file instanceof File))throw new ApiError(400,'Photo is required.');
      const image=await validateImage(file);hash=createHash('sha256').update(image.original).digest('hex');
      const storageStart=performance.now();const path=`${session.organization_id}/${trial.id}.${image.extension}`;
      const {error}=await service.storage.from('validation-photos').upload(path,image.original,{contentType:image.contentType,upsert:false});
      storage=performance.now()-storageStart;if(error)throw new ApiError(503,'Original photo could not be stored.');photoPath=path;
      const {error:sourceError}=await service.from('validation_trials').update({photo_path:path,photo_hash:hash,captured_at:capturedAt}).eq('id',trial.id).eq('status','processing');
      if(sourceError)throw new ApiError(503,'Photo metadata could not be stored.');
      phase='quality';quality=await inspectPhoto(image.normalized);
      if(quality.extremely_dark&&session.block_dark){failures.push('BAD_LIGHTING');providerError='Nearly black image rejected before AI; original retained.';}
      else {
        phase='provider';const aiStart=performance.now();
        try{const inference=await new OpenAIVisionService().analyze(image.normalized,session.candidates,{evaluation:true});result=inference.result;
          if(result.product_status==='failed'||result.scale_status==='failed'){failures.push('PROVIDER_FAILURE');providerError=Object.values(result.inference_errors??{}).join(' ')||'An independent inference task failed; other evidence was retained.';}
        }
        finally{ai=performance.now()-aiStart;}
      }
    }catch(error){
      failures.push(phase==='provider'?'PROVIDER_FAILURE':phase==='upload'&&!(error instanceof ApiError&&error.status<500)?'NETWORK_FAILURE':'OTHER');
      providerError=phase==='provider'?'Vision provider failed, timed out, refused, or returned an invalid response.':error instanceof ApiError?error.message:'Image could not be processed.';
    }
    const elapsed=performance.now()-started;
    const {data,error}=await service.from('validation_trials').update({status:failures.length?'failed':'ready',photo_path:photoPath,photo_hash:hash,quality,result,captured_at:capturedAt,
      model:process.env.OPENAI_VISION_MODEL,prompt_version:result?.prompt_version??VISION_PROMPT_VERSION,provider_error:providerError,failure_reasons:failures,completed_at:new Date().toISOString(),
      server_timings:{request_read_ms:read,storage_ms:storage,ai_ms:ai,server_other_ms:Math.max(0,elapsed-(ai??0)-(storage??0)),server_total_ms:elapsed}
    }).eq('id',trial.id).eq('status','processing').select().maybeSingle();
    if(error||!data)throw new ApiError(503,'Trial finalization failed. Retrieve the trial; do not assume it was recorded.');
    return Response.json(data);
  }catch(e){return failure(e);}
}
// Explicitly close a failed upload or abandoned test. Never silently overwrite a completed inference.
export async function PATCH(request:Request,context:{params:Promise<{id:string}>}) {
  try {
    const {trial,user}=await ownedTrial(request,(await context.params).id);
    const input=z.object({reason:z.enum(['NETWORK_FAILURE','OTHER']),notes:z.string().trim().min(3).max(500)}).strict().parse(await jsonBody(request));
    if(trial.status==='ready'||trial.status==='failed')return Response.json(trial);
    if(trial.user_id!==user.id)throw new ApiError(403,'Only the registering tester can close this interrupted trial.');
    const cutoff=new Date(Date.now()-120000).toISOString();
    const {data,error}=await admin().from('validation_trials').update({status:'failed',failure_reasons:[input.reason],provider_error:input.notes,completed_at:new Date().toISOString()})
      .eq('id',trial.id).or(`status.eq.pending,and(status.eq.processing,processing_at.lt.${cutoff})`).select().maybeSingle();
    if(error||!data)throw new ApiError(409,'The server may still be processing. Retrieve the result or wait two minutes before marking interrupted.');
    return Response.json(data);
  }catch(e){return failure(e);}
}

import { z } from 'zod';
import { authenticated,ApiError } from './server';
import { LabSession,Trial } from './validation';

export async function owner(request:Request, organizationId:string) {
  z.uuid().parse(organizationId);
  const auth=await authenticated(request);
  const {data,error}=await auth.db.from('memberships').select('role').eq('organization_id',organizationId).eq('user_id',auth.user.id).single();
  if(error||data?.role!=='owner') throw new ApiError(403,'Validation Lab is available to organization owners only.');
  return auth;
}
export async function ownedSession(request:Request,id:string) {
  z.uuid().parse(id); const auth=await authenticated(request);
  const {data,error}=await auth.db.from('validation_sessions').select('*').eq('id',id).single();
  if(error||!data) throw new ApiError(404,'Validation session not found or owner access is missing.');
  return {...auth,session:data as LabSession};
}
export async function ownedTrial(request:Request,id:string) {
  z.uuid().parse(id); const auth=await authenticated(request);
  const {data,error}=await auth.db.from('validation_trials').select('*').eq('id',id).single();
  if(error||!data) throw new ApiError(404,'Validation trial not found or owner access is missing.');
  const {data:session,error:sessionError}=await auth.db.from('validation_sessions').select('*').eq('id',data.session_id).single();
  if(sessionError||!session) throw new ApiError(404,'Validation session not found.');
  return {...auth,trial:data as Trial,session:session as LabSession};
}
export async function allTrials(request:Request,id:string) {
  const auth=await ownedSession(request,id); const trials:Trial[]=[];
  for(let from=0;from<10000;from+=1000) {
    const {data,error}=await auth.db.from('validation_trials').select('*').eq('session_id',id).order('created_at').order('id').range(from,from+999);
    if(error) throw new ApiError(503,'Validation trials could not be read.');
    trials.push(...data as Trial[]); if(data.length<1000) return {...auth,trials};
  }
  throw new ApiError(422,'This session is too large to summarize safely. Split future testing into smaller sessions; do not use a truncated report.');
}

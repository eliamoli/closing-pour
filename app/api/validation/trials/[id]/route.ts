import { ownedTrial } from '@/lib/lab-server';
import { failure } from '@/lib/server';
export async function GET(request:Request,context:{params:Promise<{id:string}>}) {
  try {const {trial}=await ownedTrial(request,(await context.params).id);return Response.json(trial);}catch(e){return failure(e);}
}

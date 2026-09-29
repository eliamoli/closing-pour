import { allTrials } from '@/lib/lab-server';
import { renderDetailedReport,summarize } from '@/lib/validation';
import { failure } from '@/lib/server';
export async function GET(request:Request) {
  try {
    const url=new URL(request.url); const {session,trials}=await allTrials(request,url.searchParams.get('session_id')??'');
    if(url.searchParams.get('format')==='markdown') return new Response(renderDetailedReport(session,trials),{headers:{'Content-Type':'text/markdown; charset=utf-8','Content-Disposition':'attachment; filename="validation-report.md"','Cache-Control':'no-store'}});
    return Response.json({session,summary:summarize(session,trials),trials:trials.slice(-100).reverse(),history_limit:100});
  }catch(e){return failure(e);}
}

import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { authenticated, admin, ApiError, configuration, failure } from '@/lib/server';
import { validateImage, MAX_IMAGE_BYTES } from '@/lib/uploads';
import { OpenAIVisionService } from '@/lib/vision';
import { confidenceLevel, Product, toGrams } from '@/lib/contracts';
import {allProducts} from '@/lib/catalog-server';
export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const { db, user } = await authenticated(request);
    if (!configuration().vision) throw new ApiError(503, 'Vision is not configured. Add the server API key and model; no simulated reading is available.');
    if (Number(request.headers.get('content-length')) > MAX_IMAGE_BYTES + 16384) throw new ApiError(413, 'Photo must be smaller than 4 MB.');
    // Enforce the limit on streamed/chunked bodies as well as Content-Length.
    if (!request.body) throw new ApiError(400, 'A photo is required.');
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = []; let total = 0;
    while (true) {
      const { value, done } = await reader.read(); if (done) break;
      total += value.length;
      if (total > MAX_IMAGE_BYTES + 16384) { await reader.cancel(); throw new ApiError(413, 'Photo must be smaller than 4 MB.'); }
      chunks.push(value);
    }
    let form: FormData;
    try { form = await new Response(Buffer.concat(chunks), { headers: { 'content-type': request.headers.get('content-type') ?? '' } }).formData(); }
    catch { throw new ApiError(400, 'Invalid photo upload.'); }
    const areaId = z.uuid().parse(form.get('bar_area_id'));
    const requestId = z.uuid().parse(form.get('request_id'));
    const capturedAt = z.iso.datetime().parse(form.get('captured_at'));
    const knownValue=form.get('known_product_id')||form.get('candidate_product_id');
    const knownId=knownValue?z.uuid().parse(knownValue):null;
    const taskId=form.get('count_task_id')?z.uuid().parse(form.get('count_task_id')):null;
    const groupId=form.get('capture_group_id')?z.uuid().parse(form.get('capture_group_id')):requestId;
    const retakeIndex=z.coerce.number().int().min(0).max(1000).parse(form.get('retake_index')??0);
    const { data: area } = await db.from('bar_areas').select('id,organization_id').eq('id', areaId).single();
    if (!area) throw new ApiError(403, 'You do not have access to this bar area.');
    if(taskId){
      const {data:task}=await db.from('inventory_count_tasks').select('id,product_id,session_id,status').eq('id',taskId).single();
      const {data:session}=task?await db.from('inventory_count_sessions').select('id,bar_area_id,started_by,status').eq('id',task.session_id).single():{data:null};
      if(!task||!session||session.started_by!==user.id||session.bar_area_id!==areaId||session.status!=='active'||task.status!=='pending'||task.product_id!==knownId)throw new ApiError(409,'This count item is not available. Resume your count and choose its next bottle.');
    }
    const { data: previous } = await db.from('vision_attempts').select('*').eq('organization_id', area.organization_id).eq('request_id', requestId).eq('user_id', user.id).maybeSingle();
    if (previous) {
      if(previous.bar_area_id!==areaId||previous.expected_product_id!==knownId||previous.count_task_id!==taskId)throw new ApiError(409,'This photo request belongs to another measurement. Take a new photo.');
      if (previous.status === 'pending') throw new ApiError(409, 'This photo is still processing. Retry shortly.');
      if (!previous.photo_ready) throw new ApiError(503, 'Original photo was not stored. Retake the photo.');
      return Response.json({ attempt_id: previous.id, result: previous.result, error: previous.error, level: previous.result ? confidenceLevel(previous.result) : 'low', gross_weight_g: previous.result ? toGrams(previous.result.displayed_weight, previous.result.unit) : null });
    }
    const file = form.get('photo');
    if (!(file instanceof File)) throw new ApiError(400, 'A photograph is required.');
    const image = await validateImage(file);
    let products=(await allProducts(db,area.organization_id)).filter(p=>!knownId||p.id===knownId);
    if(knownId&&!products.length)throw new ApiError(403,'The selected product does not belong to this bar.');
    if(!knownId){
      const assigned=new Set<string>(),local=new Set<string>();
      for(let start=0;;start+=500){const rows=await db.from('inventory_balances').select('product_id,bar_area_id').eq('organization_id',area.organization_id).order('product_id').order('bar_area_id').range(start,start+499);if(rows.error)throw new ApiError(503,'Area inventory could not be loaded.');for(const row of rows.data){assigned.add(row.product_id);if(row.bar_area_id===areaId)local.add(row.product_id);}if(rows.data.length<500)break;}
      // A newly cataloged bottle is still a valid candidate before its first count.
      if(local.size)products=products.filter(p=>local.has(p.id)||!assigned.has(p.id));
    }
    if (!products.length) throw new ApiError(400, 'Add products to this organization before taking a measurement.');
    if (products.length > 250) throw new ApiError(400, 'For catalogs over 250 products, select a bottle before taking its photo.');
    const service = admin();
    const id = randomUUID();
    const photoPath = `${area.organization_id}/${id}.${image.extension}`;
    const { error: reserveError } = await service.from('vision_attempts').insert({
      id, organization_id: area.organization_id, bar_area_id: area.id, user_id: user.id, request_id: requestId,
      photo_hash: createHash('sha256').update(image.original).digest('hex'), photo_path: photoPath, captured_at: capturedAt,
      expected_product_id:knownId,recognition_mode:knownId?'known':'unknown',count_task_id:taskId,capture_group_id:groupId,retake_index:retakeIndex
    });
    if (reserveError) throw new ApiError(reserveError.code === '23505' ? 409 : 429, reserveError.code === '23505' ? 'This image or request was already received. Check history before retaking.' : 'Photo limit reached or request unavailable. Wait one minute and retry.');
    const { error: uploadError } = await service.storage.from('measurement-photos').upload(photoPath, image.original, { contentType: image.contentType, upsert: false });
    if (uploadError) {
      await service.from('vision_attempts').update({ status: 'failed', error: 'Source upload failed' }).eq('id', id);
      throw new ApiError(503, 'Photo could not be stored. No measurement was saved. Retake and retry.');
    }
    const { error: readyError } = await service.from('vision_attempts').update({ photo_ready: true }).eq('id', id);
    if (readyError) throw new ApiError(503, 'Photo status could not be recorded. No measurement was saved.');
    try {
      const feedback=knownId?[]:(await service.from('recognition_feedback').select('confirmed_product_id,raw_result').eq('organization_id',area.organization_id).eq('product_corrected',true).order('created_at',{ascending:false}).limit(200)).data??[];
      const inference = await new OpenAIVisionService().analyze(image.normalized, products as Product[],{knownProductId:knownId??undefined,feedback:feedback.map(f=>({product_id:f.confirmed_product_id,detected_text:Array.isArray(f.raw_result?.detected_text)?f.raw_result.detected_text:[]}))});
      const failed=inference.result.scale_status==='failed'&&(knownId||inference.result.product_status==='failed');
      const { error } = await service.from('vision_attempts').update({ ...inference, status: failed?'failed':'ready',error:failed?'One or more readings need manual review.':null }).eq('id', id);
      if (error) throw new Error('The reading could not be stored.');
      return Response.json({ attempt_id: id, result: inference.result, gross_weight_g: toGrams(inference.result.displayed_weight, inference.result.unit), level: confidenceLevel(inference.result), elapsed_ms: inference.elapsed_ms });
    } catch {
      const message = 'The photo could not be read reliably. Retake it, or enter the product and scale weight with a reason.';
      const { error } = await service.from('vision_attempts').update({ status: 'failed', error: message }).eq('id', id);
      if (error) throw new ApiError(503, 'Reading status could not be stored. Retake the photo.');
      return Response.json({ attempt_id: id, result: null, gross_weight_g: null, level: 'low', error: message });
    }
  } catch (e) { return failure(e); }
}

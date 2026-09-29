import { authenticated, ApiError, failure, jsonBody } from '@/lib/server';
import {z} from 'zod';
import { saveInput } from '@/lib/contracts';
export async function GET(request: Request) {
  try {
    const { db } = await authenticated(request);
    const { data, error } = await db.from('measurements').select('id,product_id,bar_area_id,gross_weight_g,measured_at,reason,products(brand,name,size_ml),bar_areas(name)').order('measured_at', { ascending: false }).limit(100);
    if (error) throw new ApiError(503, 'Measurement history could not be loaded.');
    return Response.json(data);
  } catch (e) { return failure(e); }
}
export async function POST(request: Request) {
  try {
    const { db } = await authenticated(request);
    const input = saveInput.extend({count_task_id:z.uuid().nullable().optional(),bottle_id:z.uuid().nullable(),mode:z.enum(['initial','existing','opened','rollover']),version:z.number().int().nonnegative(),additional:z.number().int().min(0).max(100)}).parse(await jsonBody(request));
    const { data, error } = await db.rpc(input.count_task_id?'save_count_measurement':'save_live_measurement', { ...(input.count_task_id?{p_task:input.count_task_id}:{}),p_attempt: input.attempt_id, p_product: input.product_id, p_gross: input.gross_weight_g, p_reason: input.reason, p_gross_confirmed: input.gross_confirmed, p_bottle:input.bottle_id,p_mode:input.mode,p_version:input.version,p_extra:input.additional });
    if (error) throw new ApiError(400, error.message);
    return Response.json({ id: data });
  } catch (e) { return failure(e); }
}

import { authenticated, admin, ApiError, failure } from '@/lib/server';
import { z } from 'zod';
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { db } = await authenticated(request);
    const id = z.uuid().parse((await context.params).id);
    const { data: measurement } = await db.from('measurements').select('attempt_id').eq('id', id).single();
    if (!measurement) throw new ApiError(404, 'Photo not found.');
    const { data: attempt } = await db.from('vision_attempts').select('photo_path').eq('id', measurement.attempt_id).single();
    if (!attempt) throw new ApiError(404, 'Photo not found.');
    const { data, error } = await admin().storage.from('measurement-photos').createSignedUrl(attempt.photo_path, 60);
    if (error) throw new ApiError(503, 'Photo could not be loaded.');
    return Response.json({ url: data.signedUrl });
  } catch (e) { return failure(e); }
}

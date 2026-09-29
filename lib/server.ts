import { createClient } from '@supabase/supabase-js';
import { ZodError } from 'zod';

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export function configuration() {
  return {
    auth: !!(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
    storage: !!process.env.SUPABASE_SERVICE_ROLE_KEY,
    vision: !!(process.env.OPENAI_API_KEY && process.env.OPENAI_VISION_MODEL)
  };
}
export async function authenticated(request: Request) {
  if (!configuration().auth) throw new ApiError(503, 'Supabase is not configured. Follow README setup.');
  const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1];
  if (!token) throw new ApiError(401, 'Sign in to continue.');
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) throw new ApiError(401, 'Your session expired. Sign in again.');
  return { db, user: data.user };
}
export function admin() {
  if (!configuration().storage) throw new ApiError(503, 'Server storage credential is not configured.');
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
}
export async function jsonBody(request: Request) {
  const body = await request.text();
  if (body.length > 10000) throw new ApiError(413, 'Request is too large.');
  try { return JSON.parse(body); } catch { throw new ApiError(400, 'Invalid JSON.'); }
}
export function failure(error: unknown) {
  if (error instanceof ApiError) return Response.json({ error: error.message }, { status: error.status });
  if (error instanceof ZodError) return Response.json({ error: 'Check the fields and try again.', details: error.issues.map(i => `${i.path.join('.')}: ${i.message}`) }, { status: 400 });
  console.error('Request failed', error instanceof Error ? error.name : 'unknown');
  return Response.json({ error: 'The request could not be completed. Nothing was silently saved. Please retry.' }, { status: 500 });
}

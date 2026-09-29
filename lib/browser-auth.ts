import {createClient,type SupabaseClient} from '@supabase/supabase-js';
// Let the SDK own persistent storage, refresh rotation and logout cleanup.
export const browserAuthOptions={persistSession:true,autoRefreshToken:true,detectSessionInUrl:true};
let client:SupabaseClient|undefined;
export function browserClient(url:string,key:string){return client??=createClient(url,key,{auth:browserAuthOptions});}

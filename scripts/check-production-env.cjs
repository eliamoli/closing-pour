// Do not print values. NEXT_PUBLIC variables are embedded into browser bundles by Next.js.
if(process.env.VERCEL_ENV!=='production')process.exit(0);
const required=['NEXT_PUBLIC_SUPABASE_URL','NEXT_PUBLIC_SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY','OPENAI_API_KEY','OPENAI_VISION_MODEL'];
const missing=required.filter(name=>!process.env[name]?.trim());
if(missing.length){console.error('Missing production variables: '+missing.join(', '));process.exit(1);}
try{const url=new URL(process.env.NEXT_PUBLIC_SUPABASE_URL);if(url.protocol!=='https:')throw new Error();}catch{console.error('NEXT_PUBLIC_SUPABASE_URL must be an HTTPS project URL.');process.exit(1);}
const publicKey=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
let safePublicKey=publicKey.startsWith('sb_publishable_');
if(!safePublicKey){try{safePublicKey=JSON.parse(Buffer.from(publicKey.split('.')[1],'base64url').toString()).role==='anon';}catch{}}
if(!safePublicKey||publicKey===process.env.SUPABASE_SERVICE_ROLE_KEY){console.error('The browser key must be a Supabase publishable key or legacy anon key, never an elevated key.');process.exit(1);}
const exposed=Object.keys(process.env).filter(name=>name.startsWith('NEXT_PUBLIC_')&&/OPENAI|SERVICE_ROLE|SECRET|PRIVATE/i.test(name));
if(exposed.length){console.error('Remove secret-bearing public environment variable names: '+exposed.join(', '));process.exit(1);}
console.log('Production environment shape validated. Live access must still be tested.');

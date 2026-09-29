import { z } from 'zod';
import { Product, toGrams, VisionResult } from './contracts';

export const FAILURE_REASONS = ['PRODUCT_NOT_RECOGNIZED','WRONG_PRODUCT','WRONG_SIZE','SCALE_NOT_VISIBLE','WEIGHT_NOT_READ','WRONG_WEIGHT','LOW_CONFIDENCE','BLURRED_IMAGE','GLARE','BAD_LIGHTING','NETWORK_FAILURE','PROVIDER_FAILURE','OTHER'] as const;
export const CONDITIONS = ['bright_room','normal_bar','very_dark_bar','direct_glare','backlighting','label_obscured','scale_angled','slight_blur','bottle_covers_scale','similar_variants','size_variants','same_brand'] as const;
export const GLASS_TYPES = ['clear_glass','dark_glass','opaque'] as const;
export const SHAPES = ['round','square','tall_narrow','short_wide','other'] as const;
const ms = z.number().finite().min(0).max(86400000);
export const sessionInput = z.object({
  organization_id: z.uuid(), name: z.string().trim().min(1).max(100),
  product_ids: z.array(z.uuid()).min(1).max(80).refine(a => new Set(a).size === a.length, 'Remove duplicate products'),
  tolerance_g: z.number().finite().min(0).max(100).default(2),
  high_threshold: z.number().min(.8).max(1).default(.98),
  medium_threshold: z.number().min(0).max(1).default(.8),
  latency_target_ms: z.number().int().min(1000).max(30000).default(5000),
  block_dark: z.boolean().default(true)
}).strict().refine(s => s.medium_threshold <= s.high_threshold, 'Medium threshold must not exceed high threshold');
export const trialInput = z.object({
  session_id: z.uuid(), request_id: z.uuid(), expected_product_id: z.uuid(),
  expected_display_weight: z.number().finite().positive().max(50000), expected_unit: z.enum(['g','kg','oz']),
  conditions: z.array(z.enum(CONDITIONS)).min(1).max(12),
  glass: z.enum(GLASS_TYPES), shape: z.enum(SHAPES), scale_model: z.string().trim().min(1).max(120),
  scale_visible: z.boolean(), notes: z.string().trim().max(1000),
  device: z.string().max(500), orientation: z.enum(['portrait','landscape'])
}).strict();
export const reviewInput = z.object({
  trial_id: z.uuid(), product_correct: z.boolean(), weight_correct: z.boolean(),
  correction_required: z.boolean(), failure_reasons: z.array(z.enum(FAILURE_REASONS)).max(13),
  notes: z.string().trim().max(1000),
  timings: z.object({ preparation_ms: ms.nullable(), camera_to_upload_ms: ms.nullable(), upload_ms: ms.nullable(), capture_to_confirmation_ms: ms.nullable(), confirmation_ms: ms.nullable() }).strict()
}).strict();
export const completionInput = z.object({trial_id:z.uuid(), workflow_ms:ms, save_ms:ms}).strict();
export type LabSession = { id:string; organization_id:string; name:string; candidates:Product[]; tolerance_g:number; high_threshold:number; medium_threshold:number; latency_target_ms:number; block_dark:boolean; created_at:string };
export type Trial = {
  id:string; session_id:string; organization_id:string; user_id:string; status:'pending'|'processing'|'ready'|'failed';
  expected_product_id:string; expected_product:Product; expected_weight_g:number; expected_display_weight:number; expected_unit:'g'|'kg'|'oz';
  conditions:string[]; glass:string; shape:string; scale_model:string; scale_visible:boolean; notes:string; device:string; orientation:string;
  result:VisionResult|null; failure_reasons:string[]; provider_error:string|null; model:string|null; prompt_version:string;
  photo_path:string|null; photo_hash:string|null; quality:Record<string,unknown>|null; created_at:string; captured_at:string|null;
  server_timings:Record<string,number|null>; review:{product_correct:boolean;weight_correct:boolean;correction_required:boolean;failure_reasons:string[];notes:string;timings: z.infer<typeof reviewInput>['timings']}|null;
  reviewed_at:string|null; completion:{workflow_ms:number;save_ms:number}|null;
};
export function confidencePolicy(result:VisionResult|null, session:Pick<LabSession,'high_threshold'|'medium_threshold'>) {
  if (!result?.product_id || !result.size_ml || toGrams(result.displayed_weight,result.unit) === null || result.issues.length) return 'manual';
  const score=Math.min(result.product_confidence,result.weight_confidence);
  return score>=session.high_threshold?'looks_good_candidate':score>=session.medium_threshold?'confirmation':'manual';
}
export function evaluateTrial(trial:Trial, session:LabSession) {
  const r=trial.result;
  const predicted=session.candidates.find(p=>p.id===r?.product_id);
  // Exact SKU requires the ID AND independently extracted size. An unknown size is not a successful exact match.
  const exact=!!r && r.product_id===trial.expected_product_id && r.size_ml===trial.expected_product.size_ml;
  const candidates=r?[...new Set([r.product_id,...r.candidate_product_ids].filter((id):id is string=>!!id))].slice(0,3):[];
  const top3=candidates.includes(trial.expected_product_id);
  const grams=r?toGrams(r.displayed_weight,r.unit):null;
  const error=grams===null?null:Math.abs(grams-Number(trial.expected_weight_g));
  const weightPass=error!==null && error<=session.tolerance_g + 1e-9;
  const wrongSize=!!predicted && (predicted.brand??'').toLowerCase()===(trial.expected_product.brand??'').toLowerCase() &&
    (predicted.size_ml!==trial.expected_product.size_ml || (r?.size_ml!=null && r.size_ml!==trial.expected_product.size_ml));
  const reasons=new Set<string>([...trial.failure_reasons,...(trial.review?.failure_reasons??[])]);
  if(trial.status!=='pending' && trial.status!=='processing') {
    if(!r?.product_id) reasons.add('PRODUCT_NOT_RECOGNIZED'); else if(!exact) reasons.add(wrongSize?'WRONG_SIZE':'WRONG_PRODUCT');
    if(grams===null) reasons.add('WEIGHT_NOT_READ'); else if(!weightPass) reasons.add('WRONG_WEIGHT');
    if(r && confidencePolicy(r,session)==='manual') reasons.add('LOW_CONFIDENCE');
    for(const [issue,reason] of Object.entries({blur:'BLURRED_IMAGE',glare:'GLARE',dark:'BAD_LIGHTING',display_obscured:'SCALE_NOT_VISIBLE'})) if(r?.issues.includes(issue as VisionResult['issues'][number])) reasons.add(reason);
  }
  return {exact,top3,grams,absolute_error_g:error,percentage_error:error===null?null:error/Number(trial.expected_weight_g)*100,weightPass,wrongSize,reasons:[...reasons],policy:confidencePolicy(r,session),
    judgment_disagreement:!!trial.review && (trial.review.product_correct!==exact || trial.review.weight_correct!==weightPass)};
}
export function percentile(values:number[], q:number):number|null {
  if(!values.length) return null;
  const a=[...values].sort((x,y)=>x-y); const p=(a.length-1)*q;
  return a[Math.floor(p)]+(a[Math.ceil(p)]-a[Math.floor(p)])*(p%1);
}
const rate=(n:number,d:number)=>({passed:n,total:d,percent:d?n/d*100:null});
export function summarize(session:LabSession,trials:Trial[]) {
  const rows=trials.map(t=>({t,e:evaluateTrial(t,session)}));
  const completed=rows.filter(({t})=>t.status==='ready'||t.status==='failed');
  const normal=completed.filter(({t})=>t.conditions.every(c=>['bright_room','normal_bar','similar_variants','size_variants','same_brand'].includes(c)));
  const visible=completed.filter(({t})=>t.scale_visible);
  const readable=completed.filter(({e})=>e.grams!==null);
  const reviewed=completed.filter(({t})=>!!t.review);
  const high=completed.filter(({e})=>e.policy==='looks_good_candidate');
  const times=(key:string)=>completed.flatMap(({t})=>{
    const values={...t.server_timings,...t.review?.timings,...t.completion};
    const value=(values as Record<string,number|undefined>)[key]; return typeof value==='number'?[value]:[];
  });
  const latency=Object.fromEntries(['preparation_ms','camera_to_upload_ms','upload_ms','request_read_ms','storage_ms','ai_ms','server_other_ms','server_total_ms','capture_to_confirmation_ms','confirmation_ms','save_ms','workflow_ms'].map(key=>{const values=times(key);return[key,{n:values.length,median:percentile(values,.5),p95:percentile(values,.95)}];}));
  const group=(key:(t:Trial)=>string[])=>{
    const groups=new Map<string,typeof completed>();
    for(const row of completed) for(const k of key(row.t)) groups.set(k,[...(groups.get(k)??[]),row]);
    return [...groups].map(([name,r])=>({name,tests:r.length,exact_sku:rate(r.filter(x=>x.e.exact).length,r.length),weight_accuracy:rate(r.filter(x=>x.e.weightPass).length,r.length)})).sort((a,b)=>(a.exact_sku.percent??0)-(b.exact_sku.percent??0));
  };
  const coverage=session.candidates.map(p=>({id:p.id,name:`${p.brand} ${p.name} ${p.size_ml} mL`,captures:completed.filter(({t})=>t.expected_product_id===p.id).length,
    unique_photos:new Set(completed.filter(({t})=>t.expected_product_id===p.id&&t.photo_path&&t.photo_hash).map(({t})=>t.photo_hash)).size}));
  const photoRows=completed.filter(({t})=>t.photo_path&&t.photo_hash);
  const uniquePhotos=new Set(photoRows.map(({t})=>t.photo_hash)).size;
  return {
    registered:trials.length,completed:completed.length,pending:rows.length-completed.length,reviewed:reviewed.length,
    exact_sku:rate(completed.filter(x=>x.e.exact).length,completed.length), normal_exact_sku:rate(normal.filter(x=>x.e.exact).length,normal.length),
    top3:rate(completed.filter(x=>x.e.top3).length,completed.length),
    weight_read_success:rate(visible.filter(x=>x.e.grams!==null).length,visible.length),
    weight_accuracy:rate(readable.filter(x=>x.e.weightPass).length,readable.length),
    median_weight_error_g:percentile(readable.map(x=>x.e.absolute_error_g!),.5),
    manual_correction:rate(reviewed.filter(x=>x.t.review!.correction_required).length,reviewed.length),
    failure_rate:rate(completed.filter(x=>x.t.status==='failed'||!x.e.exact||!x.e.weightPass||x.t.review?.product_correct===false||x.t.review?.weight_correct===false||x.e.reasons.includes('NETWORK_FAILURE')).length,completed.length),
    wrong_size:completed.filter(x=>x.e.wrongSize).length,judgment_disagreements:completed.filter(x=>x.e.judgment_disagreement).length,
    high_confidence_joint_accuracy:rate(high.filter(x=>x.e.exact&&x.e.weightPass).length,high.length),
    latency,products:group(t=>[`${t.expected_product.brand} ${t.expected_product.name} ${t.expected_product.size_ml} mL`]),
    categories:group(t=>[t.expected_product.category??'Uncategorized']),shapes:group(t=>[t.shape]),glass:group(t=>[t.glass]),lighting:group(t=>t.conditions),
    scales:group(t=>[t.scale_model]),orientations:group(t=>[t.orientation]),
    failures:FAILURE_REASONS.map(reason=>({reason,count:completed.filter(x=>x.e.reasons.includes(reason)).length})),
    coverage,unique_photos:uniquePhotos,duplicate_photos:photoRows.length-uniquePhotos,
    minimum_dataset_ready:coverage.filter(c=>c.unique_photos>=5).length>=20 && uniquePhotos>=100,
    auto_save_enabled:false,decision:'HUMAN_REVIEW_REQUIRED'
  };
}
export function renderReport(session:LabSession,trials:Trial[]) {
  const s=summarize(session,trials); const fmt=(r:ReturnType<typeof rate>)=>r.percent===null?'Not measured':`${r.percent.toFixed(1)}% (${r.passed}/${r.total})`;
  const clean=(value:string)=>value.replace(/[\r\n|]/g,' ');
  return `# Measurement validation report\n\nSession: ${clean(session.name)}\nGenerated: ${new Date().toISOString()}\n\n**Decision: human review required. Auto-save remains disabled. Inventory reconciliation is not authorized by this report.**\n\nRegistered: ${s.registered}; completed: ${s.completed}; pending: ${s.pending}; reviewed: ${s.reviewed}.\nMinimum 20 products × 5 captures: ${s.minimum_dataset_ready?'collected; review still required':'NOT MET'}.\nTolerance: ±${session.tolerance_g} g. Full-cycle median target: ${session.latency_target_ms} ms.\n\n| Metric | Result | Initial target |\n|---|---|---|\n| Exact SKU, normal conditions | ${fmt(s.normal_exact_sku)} | ≥95% |\n| Exact SKU, all conditions | ${fmt(s.exact_sku)} | Report all failures |\n| Top-3 candidate coverage | ${fmt(s.top3)} | Diagnostic |\n| Weight-read success, visible display | ${fmt(s.weight_read_success)} | ≥98% |\n| Weight within tolerance, readable captures | ${fmt(s.weight_accuracy)} | ≥98% |\n| Manual correction, reviewed captures | ${fmt(s.manual_correction)} | Owner to assess |\n| Failure rate, completed captures | ${fmt(s.failure_rate)} | Report all failures |\n| High-confidence joint correctness | ${fmt(s.high_confidence_joint_accuracy)} | Not permission to auto-save |\n\nMedian absolute weight error: ${s.median_weight_error_g===null?'Not measured':s.median_weight_error_g.toFixed(3)+' g'}.\nBrand matched but size wrong: ${s.wrong_size}. Reviewer/computed disagreements: ${s.judgment_disagreements}.\n\n## Latency\n\n| Stage | Samples | Median ms | p95 ms |\n|---|---|---|---|\n${Object.entries(s.latency).map(([k,v])=>`| ${k} | ${v.n} | ${v.median?.toFixed(0)??'—'} | ${v.p95?.toFixed(0)??'—'} |`).join('\n')}\n\nUpload is browser-reported upload completion, not a synchronized one-way network measurement. Server total includes AI and storage; server-other excludes those components. End-to-end confirmation includes encoding, request, response and rendering. Full workflow includes positioning, confirmation and save. Missing timings remain missing, never zero.\n\n## Worst-performing products\n\n| Product | Captures | Exact SKU | Weight pass, all captures |\n|---|---|---|---|\n${s.products.map(p=>`| ${clean(p.name)} | ${p.tests} | ${fmt(p.exact_sku)} | ${fmt(p.weight_accuracy)} |`).join('\n')||'| No real captures | 0 | — | — |'}\n\n## Failure categories\n\n${s.failures.map(f=>`- ${f.reason}: ${f.count}`).join('\n')}\n\n## Interpretation and next investigation\n\nMetrics include provider failures and quality-rejected captures. Pending tests and missing reviews are reported separately; finish or investigate them before interpreting rates. Exact SKU requires both product ID and extracted bottle size. Top-3 combines top-1 then distinct ranked alternatives. Tester judgments do not overwrite ground-truth metrics. Confidence is not calibrated.\n\nReview poor results by condition, category, shape, glass, scale and orientation in the Lab. Inspect source photos: blur/occlusion suggests framing, glare/darkness suggests lighting; correct label with wrong size suggests variants/candidates; clear images with wrong digits suggest prompt/provider; high upload or AI latency identifies the corresponding bottleneck. These are hypotheses, not automatic causal findings.\n\n${s.completed===0?'No real-world data has been collected. Accuracy and speed are unproven.':'Do not proceed until the owner reviews representative coverage, all failures, manual correction burden, latency completeness and held-out results.'}\n`;
}

export function renderDetailedReport(session:LabSession,trials:Trial[]) {
  const s=summarize(session,trials);const clean=(v:string)=>v.replace(/[\r\n|]/g,' ');
  const groups=[['Category',s.categories],['Bottle shape',s.shapes],['Glass type',s.glass],['Lighting / condition',s.lighting],['Scale model',s.scales],['Orientation',s.orientations]] as const;
  const breakdowns=groups.map(([title,rows])=>`## By ${title.toLowerCase()}\n\n| Group | Captures | Exact SKU | Weight pass / all |\n|---|---|---|---|\n${rows.map(r=>`| ${clean(r.name)} | ${r.tests} | ${r.exact_sku.percent?.toFixed(1)??'—'}% | ${r.weight_accuracy.percent?.toFixed(1)??'—'}% |`).join('\n')||'| No real results | 0 | — | — |'}`).join('\n\n');
  const providerRuns=trials.filter(t=>t.result!==null||typeof t.server_timings.ai_ms==='number');
  const models=[...new Set(providerRuns.map(t=>t.model).filter(Boolean))].map(v=>clean(v!)).join(', ')||'No provider runs';
  const prompts=[...new Set(providerRuns.map(t=>t.result?.prompt_version||t.prompt_version).filter(Boolean))].map(clean).join(', ')||'No provider runs';
  return renderReport(session,trials)+`\n## Coverage and measurement limits\n\nUnique stored photos: ${s.unique_photos}. Reused photo files: ${s.duplicate_photos}.\nModels: ${models}. Prompt versions: ${prompts}. Candidate catalog: ${session.candidates.length} products, frozen before ground-truth entry.\n\nThe minimum collection gate counts distinct stored photo hashes per product; exact duplicates do not satisfy it. Rates above retain duplicate trials for transparency, so inspect reuse before interpreting performance. The server-total timer stops before the final database write; browser response timing includes that write. The full lab workflow includes review annotations and should not be treated as an identical production counting task.\n\n| Product | Completed trials | Unique photos / 5 |\n|---|---|---|\n${s.coverage.map(c=>`| ${clean(c.name)} | ${c.captures} | ${c.unique_photos} |`).join('\n')}\n\n${breakdowns}\n`;
}

import { z } from 'zod';

export const productInput = z.object({
  organization_id: z.uuid(), brand: z.string().trim().min(1).max(100).nullable(),
  name: z.string().trim().min(1).max(160), category: z.string().trim().min(1).max(60).nullable(),
  size_ml: z.number().int().positive().max(20000).nullable(),
  barcode: z.string().regex(/^(\d{8}|\d{12}|\d{13}|\d{14})$/).nullable(),
  tare_weight_g: z.number().min(0).max(10000).nullable()
}).strict();
export type ProductAlias=Pick<z.infer<typeof productInput>,'name'|'brand'|'size_ml'|'barcode'>&{id:string};
export type Product = z.infer<typeof productInput> & { id: string; aliases?:ProductAlias[]; archived_at?:string|null; deleted_at?:string|null };

export const visionIssueSchema=z.enum(['blur','glare','dark','label_obscured','display_obscured','size_uncertain','tare_indicator','multiple_bottles','unstable','unknown_product','unknown_unit']);
export const rankedCandidateSchema=z.object({product_id:z.uuid(),confidence:z.number().min(0).max(1),evidence:z.string().max(500)}).strict();
export const visionSchema = z.object({
  product_id: z.uuid().nullable(), size_ml: z.number().positive().max(20000).nullable(),
  displayed_weight: z.number().nonnegative().max(50000).nullable(),
  unit: z.enum(['g', 'kg', 'oz', 'unknown']),
  product_confidence: z.number().min(0).max(1), weight_confidence: z.number().min(0).max(1),
  candidate_product_ids: z.array(z.uuid()).max(5),
  issues: z.array(visionIssueSchema).max(12),
  detected_text:z.array(z.string().max(200)).max(50).optional(),
  ranked_candidates:z.array(rankedCandidateSchema).max(5).optional(),
  raw_scale_text:z.string().max(200).nullable().optional(),
  recognition_mode:z.enum(['known','unknown']).optional(),
  product_status:z.enum(['ready','failed','not_required']).optional(),
  scale_status:z.enum(['ready','failed','not_required']).optional(),
  product_issues:z.array(visionIssueSchema).max(12).optional(),
  scale_issues:z.array(visionIssueSchema).max(12).optional(),
  inference_errors:z.object({product:z.string().max(500).optional(),scale:z.string().max(500).optional()}).strict().optional(),
  raw_product_response:z.string().max(20000).nullable().optional(),
  raw_scale_response:z.string().max(20000).nullable().optional(),
  prompt_version:z.string().max(100).optional()
}).strict();
export type VisionResult = z.infer<typeof visionSchema>;
export const visionJsonSchema = z.toJSONSchema(visionSchema);

export function validateVision(value: unknown, products: Pick<Product, 'id' | 'size_ml'>[]) {
  const result = visionSchema.parse(value);
  const ids = new Set(products.map(p => p.id));
  if ([result.product_id, ...result.candidate_product_ids,...(result.ranked_candidates??[]).map(c=>c.product_id)].some(id => id !== null && !ids.has(id))) {
    throw new Error('Vision returned a product outside the authorized catalog. Retake or choose manually.');
  }
  const product = products.find(p => p.id === result.product_id);
  if (product && product.size_ml !== null && result.size_ml !== null && product.size_ml !== result.size_ml) {
    throw new Error('Bottle size conflicts with the suggested product. Confirm the correct catalog size.');
  }
  if(product?.size_ml===null&&!result.issues.includes('size_uncertain'))result.issues.push('size_uncertain');
  return result;
}
export function toGrams(value: number | null, unit: VisionResult['unit']): number | null {
  if (value === null || !Number.isFinite(value) || value < 0 || unit === 'unknown') return null;
  const grams = value * ({ g: 1, kg: 1000, oz: 28.349523125 }[unit]);
  return grams <= 50000 ? Math.round(grams * 1000) / 1000 : null;
}
export type ReadingLevel='high'|'medium'|'low';
const levelFor=(score:number):ReadingLevel=>score>=.98?'high':score>=.8?'medium':'low';
const productIssueSet=new Set(['blur','glare','dark','label_obscured','size_uncertain','multiple_bottles','unknown_product']);
const scaleIssueSet=new Set(['blur','glare','dark','display_obscured','tare_indicator','multiple_bottles','unstable','unknown_unit']);
export function productLevel(result:VisionResult):ReadingLevel{
 if(!result.product_id||result.product_status==='failed')return 'low';
 if(result.recognition_mode==='known')return 'high';
 if(!result.recognition_mode&&!result.size_ml)return 'low';
 const issues=result.product_issues??result.issues.filter(issue=>productIssueSet.has(issue));
 return issues.length?'low':levelFor(result.product_confidence);
}
export function weightLevel(result:VisionResult):ReadingLevel{
 if(result.scale_status==='failed'||toGrams(result.displayed_weight,result.unit)===null)return 'low';
 const issues=result.scale_issues??result.issues.filter(issue=>scaleIssueSet.has(issue));
 return issues.length?'low':levelFor(result.weight_confidence);
}
export function confidenceLevel(result: VisionResult): ReadingLevel {
 const product=productLevel(result),weight=weightLevel(result);
 return product==='low'||weight==='low'?'low':product==='medium'||weight==='medium'?'medium':'high';
}
export const saveInput = z.object({
  attempt_id: z.uuid(), product_id: z.uuid(), gross_weight_g: z.number().positive().max(50000),
  reason: z.string().trim().max(500), gross_confirmed: z.literal(true)
}).strict();

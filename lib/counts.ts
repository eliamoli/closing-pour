import {z} from 'zod';

export type CountSession={id:string;organization_id:string;bar_area_id:string;started_by:string;status:'active'|'completed'|'completed_with_exceptions';revision:number;torch_enabled:boolean;started_at:string;updated_at:string;finished_at:string|null};
export type CountTask={id:string;organization_id:string;session_id:string;product_id:string;open_bottle_id:string|null;position:number;status:'pending'|'completed'|'skipped'|'needs_review';reason:string;measurement_id:string|null;attempt_id:string|null;product_snapshot:{name:string;brand:string|null;size_ml:number|null};completed_at:string|null};
export type CountState={session:CountSession|null;tasks:CountTask[];expected_product_ids:string[]};
const products=z.array(z.uuid()).max(500).refine(v=>new Set(v).size===v.length,'Choose each product once.');
export const startCountInput=z.object({request_id:z.uuid(),bar_area_id:z.uuid(),product_ids:products.optional()}).strict();
const sessionFields={request_id:z.uuid(),bar_area_id:z.uuid(),session_id:z.uuid(),revision:z.number().int().nonnegative()};
export const countActionInput=z.discriminatedUnion('action',[
 z.object({...sessionFields,action:z.literal('skip'),task_id:z.uuid(),reason:z.string().trim().min(3).max(500)}).strict(),
 z.object({...sessionFields,action:z.literal('review'),task_id:z.uuid(),reason:z.string().trim().min(3).max(500)}).strict(),
 z.object({...sessionFields,action:z.literal('reset'),task_id:z.uuid(),reason:z.string().trim().max(500).optional()}).strict(),
 z.object({...sessionFields,action:z.literal('finish'),exception_task_ids:z.array(z.uuid()).max(5000).refine(v=>new Set(v).size===v.length,'Acknowledge each exception once.')}).strict(),
 z.object({...sessionFields,action:z.literal('torch'),enabled:z.boolean()}).strict(),
 z.object({request_id:z.uuid(),bar_area_id:z.uuid(),action:z.literal('expectations'),product_ids:products}).strict()
]);
export function countProgress(tasks:CountTask[]){return {total:tasks.length,completed:tasks.filter(t=>t.status==='completed').length,remaining:tasks.filter(t=>t.status==='pending').length,skipped:tasks.filter(t=>t.status==='skipped').length,needsReview:tasks.filter(t=>t.status==='needs_review').length};}

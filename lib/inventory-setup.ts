import {z} from 'zod';
import {productInput} from './contracts';
export const quantityFields=['sealed_bottles','quarter_bottles','half_bottles','three_quarter_bottles'] as const;
const count=z.number().int().min(0).max(100000).nullable();
export const setupRow=productInput.omit({organization_id:true}).extend({sealed_bottles:count,quarter_bottles:count,half_bottles:count,three_quarter_bottles:count,expected_observation_id:z.uuid().nullable()}).strict();
export const setupInput=z.object({organization_id:z.uuid(),bar_area_id:z.uuid(),request_id:z.uuid(),rows:z.array(setupRow).min(1).max(500)}).strict();
export type SetupRow=z.infer<typeof setupRow>;
export type Stock={id:string;product_id:string;bar_area_id:string;sealed_bottles:number|null;quarter_bottles:number|null;half_bottles:number|null;three_quarter_bottles:number|null;created_at:string};
export function bottleEstimate(s:Pick<Stock,typeof quantityFields[number]>){return (s.sealed_bottles??0)+(s.quarter_bottles??0)*.25+(s.half_bottles??0)*.5+(s.three_quarter_bottles??0)*.75;}

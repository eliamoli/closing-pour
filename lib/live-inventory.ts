import {z} from 'zod';
import type {CalibrationSnapshot} from './calibration';
export type Balance={product_id:string;bar_area_id:string;sealed_bottles:number|null;version:number;last_count_at:string|null;last_measured_at:string|null;last_delivery_at:string|null;last_adjustment_at:string|null};
export type OpenBottle={id:string;product_id:string;status:'open'|'finished';quantity_basis?:string;gross_weight_g:number|null;tare_weight_g:number|null;liquid_weight_g:number|null;volume_ml:number|null;visual_fraction:number|null;measured_at:string|null;opened_at:string;nominal_volume_ml?:number|null;calibration_snapshot?:CalibrationSnapshot|null};
export type InventoryEvent={id:string;product_id:string;event_type:string;sealed_delta:number|null;sealed_after:number|null;open_bottle_id:string|null;gross_weight_g:number|null;weight_reduction_g:number|null;reason:string;notes:string;created_at:string;document_id:string|null;measurement_id:string|null;user_id:string;nominal_volume_ml?:number|null;calibration_snapshot?:CalibrationSnapshot|null};
export type LiveInventory={balances:Balance[];bottles:OpenBottle[];costs:{product_id:string;unit_cost:number}[];events:InventoryEvent[]};
export const actionInput=z.object({request_id:z.uuid(),bar_area_id:z.uuid(),product_id:z.uuid(),action:z.enum(['count','visual','consumed','review','finish','calibrate','WASTE','BREAKAGE','MANUAL_ADJUSTMENT','SUPPLIER_RETURN','TRANSFER_OUT','PHYSICAL_RECONCILIATION']),data:z.object({version:z.number().int().nonnegative(),reason:z.string().trim().min(3).max(500),notes:z.string().max(1000).optional(),quantity:z.number().int().min(-100000).max(100000).optional(),fraction:z.number().optional(),bottle_id:z.uuid().optional(),finish:z.boolean().optional(),grams:z.number().positive().max(50000).optional(),destination:z.uuid().optional(),tare_weight_g:z.number().min(0).max(10000).optional(),full_liquid_weight_g:z.number().positive().max(50000).nullable().optional()}).strict()}).strict();
export function inventoryEstimate(sealed:number|null,bottles:OpenBottle[],size:number|null,cost:number|null){
 // Explicit null means a migrated historical reading has no trustworthy nominal-volume snapshot.
 const nominal=(b:OpenBottle)=>b.nominal_volume_ml===undefined?size:b.nominal_volume_ml;
 const fractions=bottles.map(b=>{const volume=nominal(b);return b.volume_ml!==null&&volume!==null&&volume>0?Number(b.volume_ml)/volume:b.visual_fraction;});
 const open=fractions.every(f=>f!==null)?fractions.reduce<number>((sum,f)=>sum+Number(f),0):null;
 const total=sealed!==null&&open!==null?sealed+open:null;return {open,total,value:total!==null&&cost!==null?total*cost:null};
}

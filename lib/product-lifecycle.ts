import {z} from 'zod';

export const productLifecycleInput=z.object({
 product_id:z.uuid(),
 action:z.enum(['archive','restore','delete']),
 reason:z.string().trim().min(3,'Enter a reason with at least 3 characters.').max(500),
 confirmation:z.string().trim().max(160).optional()
}).strict().superRefine((value,ctx)=>{
 if(value.action==='delete'&&!value.confirmation)ctx.addIssue({code:'custom',path:['confirmation'],message:'Type the product name to confirm deletion.'});
});

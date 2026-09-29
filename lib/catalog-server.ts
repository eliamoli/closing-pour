import type {SupabaseClient} from '@supabase/supabase-js';
import type {Product} from './contracts';
export type CatalogOptions={includeInactive?:boolean};
export async function allProducts(db:SupabaseClient,organization?:string,options:CatalogOptions={}):Promise<Product[]>{
 const products:Product[]=[];
 for(let start=0;;start+=500){let q=db.from('products').select('*').order('id').range(start,start+499);if(organization)q=q.eq('organization_id',organization);const {data,error}=await q;if(error)throw new Error('Catalog could not be loaded.');products.push(...data);if(data.length<500)break;}
 const redirects:{source_id:string;target_id:string}[]=[];
 for(let start=0;;start+=500){let q=db.from('product_redirects').select('source_id,target_id').order('source_id').range(start,start+499);if(organization)q=q.eq('organization_id',organization);const {data,error}=await q;if(error)throw new Error('Catalog consolidation could not be loaded.');redirects.push(...data);if(data.length<500)break;}
 return consolidateCatalog(products,redirects,options);
}
export function consolidateCatalog(products:Product[],redirects:{source_id:string;target_id:string}[],options:CatalogOptions={}):Product[]{
 const retired=new Set(redirects.map(r=>r.source_id));
 return products.filter(p=>!retired.has(p.id)&&(options.includeInactive||(!p.archived_at&&!p.deleted_at))).map(p=>({...p,aliases:redirects.filter(r=>r.target_id===p.id).flatMap(r=>{const old=products.find(x=>x.id===r.source_id&&x.organization_id===p.organization_id);return old?[{id:old.id,name:old.name,brand:old.brand,size_ml:old.size_ml,barcode:old.barcode}]:[];})})).sort((a,b)=>(a.brand??'').localeCompare(b.brand??'')||a.name.localeCompare(b.name));
}

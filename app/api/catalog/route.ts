import {allProducts} from '@/lib/catalog-server';
import { authenticated, ApiError, failure, jsonBody } from '@/lib/server';
import { productInput } from '@/lib/contracts';
import {formatProductFields} from '@/lib/product-display';
export async function GET(request: Request) {
  try {
    const { db } = await authenticated(request);
    const [products, areas, memberships] = await Promise.all([
      allProducts(db,undefined,{includeInactive:true}),
      db.from('bar_areas').select('id,name,organization_id,location_id,locations(name)').order('name'),
      db.from('memberships').select('organization_id,role')
    ]);
    if (areas.error || memberships.error) throw new ApiError(503, 'Database is not ready. Apply the P0 migration and provision membership.');
    const managed=new Set(memberships.data.filter(m=>['owner','manager'].includes(m.role)).map(m=>m.organization_id));
    return Response.json({ products:products.filter(p=>!p.archived_at&&!p.deleted_at), inactive_products:products.filter(p=>(p.archived_at||p.deleted_at)&&managed.has(p.organization_id)), areas: areas.data, memberships: memberships.data },{headers:{'Cache-Control':'no-store'}});
  } catch (e) { return failure(e); }
}
export async function POST(request: Request) {
  try {
    const { db } = await authenticated(request);
    const input = formatProductFields(productInput.parse(await jsonBody(request)));
    const { data, error } = await db.from('products').insert(input).select().single();
    if (error) throw new ApiError(['23505','P0001'].includes(error.code) ? 409 : 403, error.code === '23505' ? 'That barcode or product already exists. Check Archived and Trash before adding it again.' : error.code==='P0001'?error.message:'Only an owner or manager can add products to this organization.');
    return Response.json(data, { status: 201 });
  } catch (e) { return failure(e); }
}

export async function PATCH(request:Request){try{const {db}=await authenticated(request);const raw=await jsonBody(request) as {id:string};const {id,...fields}=raw;const input=formatProductFields(productInput.parse(fields));const {data,error}=await db.rpc('edit_catalog_product',{p_id:id,p_data:input});if(error)throw new ApiError(400,error.code==='23505'?'Product or barcode already exists.':error.message);return Response.json(data);}catch(e){return failure(e);}}

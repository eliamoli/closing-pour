import test from 'node:test';
import assert from 'node:assert/strict';
import {consolidateCatalog} from '../lib/catalog-server';
import {matchProduct,type DocumentLine} from '../lib/documents';
import type {Product} from '../lib/contracts';
const org='11111111-1111-4111-8111-111111111111',target='22222222-2222-4222-8222-222222222222',old='33333333-3333-4333-8333-333333333333',unknown='44444444-4444-4444-8444-444444444444';
const product:Product={id:target,organization_id:org,name:'Cockscomb London Dry Gin',brand:'Two Rivers',category:'Gin',size_ml:750,barcode:null,tare_weight_g:null};
const catalog=consolidateCatalog([product,{...product,id:old,name:'London Dry Gin',barcode:'012345678905'},{...product,id:unknown,name:'London Dry Gin',size_ml:null}],[{source_id:old,target_id:target},{source_id:unknown,target_id:target}]);
const line:DocumentLine={description:'London Dry Gin',name:'London Dry Gin',brand:'Two Rivers',category:null,size_ml:750,barcode:null,supplier_sku:null,cases:null,units_per_case:null,individual_quantity:null,quantity:2,unit_cost:null,line_total:null};
test('Consolidated catalog preserves old identities as aliases while presenting one current SKU',()=>{
 assert.equal(catalog.length,1);assert.equal(catalog[0].id,target);assert.deepEqual(catalog[0].aliases?.map(a=>a.id),[old,unknown]);
 assert.equal(matchProduct(line,catalog,null).product_id,target);
 assert.equal(matchProduct({...line,size_ml:null},catalog,null).product_id,target);
});
test('Re-uploading retired ID, barcode or supplier match resolves to the retained product',()=>{
 for(const source of [{...line,source_product_id:old},{...line,source_product_id:unknown,size_ml:null},{...line,barcode:'012345678905'},{...line,supplier_sku:'GIN750'}]){
  const result=matchProduct(source,catalog,'Supplier',[{supplier:'Supplier',supplier_sku:'GIN750',product_id:old}]);
  assert.equal(result.product_id,target);assert.equal(result.confidence,'exact');assert.deepEqual(result.candidate_ids,[target]);
 }
});
test('Historical aliases do not bypass size conflicts or ambiguity',()=>{
 assert.equal(matchProduct({...line,source_product_id:old,size_ml:1140},catalog,null).confidence,'review');
 const another={...product,id:'55555555-5555-4555-8555-555555555555',name:'London Dry Gin'};
 const result=matchProduct(line,[...catalog,another],null);assert.equal(result.confidence,'review');assert.equal(result.product_id,null);
});
test('A verified historical barcode remains usable when the retained SKU has another barcode',()=>{
 const updated=catalog.map(p=>({...p,barcode:'012345678912'}));
 const result=matchProduct({...line,barcode:'012345678905'},updated,null);
 assert.equal(result.product_id,target);assert.equal(result.confidence,'exact');
 assert.equal(matchProduct({...line,barcode:'999999999999'},updated,null).confidence,'review');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import type {Product} from '../lib/contracts';
import {matchProduct,normalize,reviewedLine,type DocumentLine} from '../lib/documents';
import {parseInventoryTemplate} from '../lib/inventory-template';
import {parseDocumentFile} from '../lib/document-file';
import {prepareLine} from '../lib/import-review';

const org='11111111-1111-4111-8111-111111111111';
const id='22222222-2222-4222-8222-222222222222';
const otherId='33333333-3333-4333-8333-333333333333';
const product=(values:Partial<Product>={}):Product=>({id,organization_id:org,name:'Cointreau',brand:'Cointreau',category:'Orange Liqueur',size_ml:750,barcode:'012345678905',tare_weight_g:null,...values});
const line=(values:Partial<DocumentLine>={}):DocumentLine=>({description:'Cointreau',name:'Cointreau',brand:null,category:null,size_ml:750,barcode:null,supplier_sku:null,cases:null,units_per_case:null,individual_quantity:null,quantity:11,unit_cost:null,line_total:null,...values});

test('Re-uploaded name and bottle size select the existing ID with blank metadata',()=>{
 const existing=product();const source=line();const match=matchProduct(source,[existing],null);
 assert.equal(match.confidence,'exact');assert.equal(match.product_id,id);
 const prepared=prepareLine({...source,match},0);assert.equal(prepared.create_product,false);assert.equal(prepared.product_id,id);assert.equal(prepared.quantity,11);
 assert.equal(existing.barcode,'012345678905');assert.equal(existing.category,'Orange Liqueur');
});

test('Different Compadre bottle sizes remain separate existing SKUs after CSV unit normalization',()=>{
 const products=[product({name:'Compadre Vodka',brand:'Compadre',size_ml:750}),product({id:otherId,name:'Compadre Vodka',brand:'Compadre',size_ml:1140})];
 const source=parseInventoryTemplate('Product,Bottle Size,Sealed Bottles\nCompadre Vodka,750 ML,7\nCompadre Vodka,1.14 L,3')!;
 assert.deepEqual(source.lines.map(l=>l.size_ml),[750,1140]);
 assert.deepEqual(source.lines.map(l=>matchProduct(l,products,null).product_id),[id,otherId]);
 assert.ok(source.lines.every(l=>matchProduct(l,products,null).confidence==='exact'));
 assert.equal(matchProduct(line({name:'Compadre Vodka',size_ml:null}),products,null).confidence,'review');
 assert.equal(matchProduct(line({name:'Compadre Vodka',size_ml:1000}),products,null).product_id,null);
});

test('Matching priority honors internal IDs, barcode/UPC and supplier-scoped SKU',()=>{
 const products=[product(),product({id:otherId,name:'Other',brand:'Other',barcode:'012345678912'})];
 assert.equal(matchProduct(line({name:'Alternate label',source_product_id:id}),products,null).reason,'Matched internal product ID');
 assert.equal(matchProduct(line({name:'Alternate label',barcode:'0012345678905'}),products,null).reason,'Matched barcode / UPC');
 const aliases=[{supplier:'Vendor One',supplier_sku:'COINT-750',product_id:id},{supplier:'Vendor Two',supplier_sku:'COINT-750',product_id:otherId}];
 assert.equal(matchProduct(line({name:'Supplier label',supplier_sku:'COINT-750'}),products,'Vendor One',aliases).product_id,id);
 assert.equal(matchProduct(line({supplier_sku:'COINT-750'}),products,null,aliases).confidence,'review');
 const conflict=matchProduct(line({source_product_id:id,barcode:products[1].barcode}),products,null);
 assert.equal(conflict.confidence,'review');assert.equal(conflict.product_id,null);assert.equal(conflict.candidate_ids.length,2);
 assert.equal(matchProduct(line({source_product_id:org}),products,null).confidence,'review');
 assert.equal(matchProduct(line({source_product_id:id,size_ml:1140}),products,null).confidence,'review');
 assert.equal(matchProduct(line({barcode:'999999999999'}),products,null).confidence,'review');
});

test('Safe name normalization handles punctuation, accents, whitespace and common abbreviations',()=>{
 const variants=[['Maker’s Mark',"  MAKER'S   MARK. "],['St. Germain','Saint Germain'],['Mt. Gay','Mount Gay'],['Einblick No. 1 Riesling','Einblick Number 1 Riesling'],['Oyster Bay Sauv. Blanc','Oyster Bay Sauvignon Blanc'],['Cab Sauv','Cabernet Sauvignon'],['Chard.','Chardonnay'],['Honoró Vera','Honoro Vera']];
 for(const [existing,imported] of variants){assert.equal(normalize(existing),normalize(imported));assert.equal(matchProduct(line({name:imported}),[product({name:existing,brand:null})],null).confidence,'exact');}
 assert.notEqual(normalize('JD'),normalize('Jack Daniels'));
 assert.equal(matchProduct(line({name:'Handmade Vodka',brand:'Titos'}),[product({name:"Tito’s Handmade Vodka",brand:"Tito's"})],null).confidence,'exact');
});

test('Ambiguous names, incomplete sizes and conflicting brands always require review',()=>{
 const existing=product();
 for(const products of [[existing,{...existing,id:otherId}],[{...existing,size_ml:null}],[{...existing,brand:'Different brand'}]]){
  const match=matchProduct(line({brand:'Cointreau'}),products,null);assert.equal(match.confidence,'review');assert.equal(prepareLine({...line(),match},0).create_product,false);
 }
 assert.equal(matchProduct(line({size_ml:null}),[existing],null).confidence,'exact');
 assert.equal(matchProduct(line({size_ml:null}),[product({size_ml:null})],null).confidence,'review');
 assert.equal(matchProduct(line({name:'Entirely New Product'}),[existing],null).confidence,'new');
});

test('Internal product ID aliases stay separate from reviewed selection and preserve quantity presence',async()=>{
 for(const header of ['product_id','Product ID','Internal Product ID','Existing Product ID','Source Product ID']){
  const parsed=parseInventoryTemplate(`Product,${header},Sealed Bottles\nCointreau,${id},0`)!;
  assert.equal(parsed.lines[0].source_product_id,id);assert.equal(parsed.lines[0].quantity_present,true);
  const match=matchProduct(parsed.lines[0],[product()],null);const row=prepareLine({...parsed.lines[0],match},0);
  assert.equal(reviewedLine.parse(Object.fromEntries(Object.keys(reviewedLine.shape).map(k=>[k,row[k as keyof typeof row]]))).source_product_id,id);
 }
 for(const source of ['Product\nCointreau','Product,Sealed Bottles\nCointreau,']){const l=parseInventoryTemplate(source)!.lines[0];assert.equal(l.quantity,0);assert.equal(l.quantity_present,false);}
 assert.equal(parseInventoryTemplate('Product,Cases,Units per Case\nCointreau,2,12')!.lines[0].quantity_present,true);
 const book=new ExcelJS.Workbook();book.addWorksheet('Inventory').addRows([['Product','Internal Product ID','Bottle Size','Sealed Bottles'],['Cointreau',id,'750 ML',11]]);
 const file=await parseDocumentFile(Buffer.from(await book.xlsx.writeBuffer()),'inventory.xlsx');assert.equal(file.inventory?.lines[0].source_product_id,id);
});

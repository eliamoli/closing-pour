import {parseCsv} from './catalog-import';
import type {DocumentLine,ExtractedDocument} from './documents';
export const headerKey=(s:string)=>s.trim().toLowerCase().replace(/[^a-z0-9]/g,'');
const aliases:Record<string,string[]>={
 name:['name','product','product name','item','item name','wine','wine name'],brand:['brand','producer'],category:['category','type'],description:['description','product description'],
 size_ml:['size_ml','bottle size','bottle size ml','size ml','size'],barcode:['barcode','upc','ean'],supplier_sku:['supplier_sku','sku','supplier sku'],source_product_id:['product_id','product id','internal product id','existing product id','source product id'],
 quantity:['sealed bottles','full bottles','full bottle count','sealed bottle count','bottle count','on hand','on-hand','quantity','qty','units','total units'],
 open_bottles:['open bottles','open bottle count','opened bottles','partial bottles'],
 package_units:['units per package','bottles per package','package size'],
 cases:['cases','number of cases','case count'],units_per_case:['units_per_case','units per case','bottles per case'],individual_quantity:['individual_quantity','loose units','loose individual units','loose bottles'],
 unit_cost:['unit_cost','unit cost','cost per bottle'],line_total:['line_total','line total']};
const mapping=new Map(Object.entries(aliases).flatMap(([key,names])=>names.map(n=>[headerKey(n),key])));
/** Recognized source headers are mapped deterministically, never interpreted by AI. */
export function parseInventoryRows(cells:string[][]):ExtractedDocument|null{
 const headerIndex=cells.findIndex(row=>row.some(h=>mapping.get(headerKey(h))==='name'));
 if(headerIndex<0)return null;
 const headers=cells[headerIndex],keys=headers.map(h=>mapping.get(headerKey(h)));const warnings:string[]=[];
 const unknown=headers.filter((_,i)=>!keys[i]&&headers[i].trim());if(unknown.length)warnings.push('Additional columns retained in the original document: '+unknown.join(', '));
 const data=cells.slice(headerIndex+1).filter(r=>r.some(v=>v.trim()));if(!data.length)data.push(headers.map(()=>''));
 const lines=data.map(row=>{
 const source_errors:Record<string,string>={};if(row.length>headers.length)source_errors.description='More values than column headers. Check this row against the original.';
 const indexes=(key:string)=>keys.flatMap((k,i)=>k===key?[i]:[]);
 const text=(key:string)=>{const ids=indexes(key);return ids.length?(row[ids[0]]??'').trim():'';};
 const numeric=(key:string,raw=text(key)):number|null=>{if(!raw)return null;const value=Number(raw.replace(/^(\d{1,3})(,\d{3})+(\.\d+)?$/,s=>s.replaceAll(',','')));if(!Number.isFinite(value)){source_errors[key]=(headers[indexes(key)[0]]||key)+': '+raw+' is not a number';return null;}if(['quantity','open_bottles','package_units','cases','units_per_case','individual_quantity'].includes(key)&&(!Number.isInteger(value)||value<0)){source_errors[key]=(headers[indexes(key)[0]]||key)+': enter a nonnegative whole number';}return value;};
 const directColumns=indexes('quantity');const specific=directColumns.filter(i=>['sealedbottles','fullbottles','fullbottlecount','sealedbottlecount','bottlecount','onhand'].includes(headerKey(headers[i])));const candidates=specific.length?specific:directColumns;
 const direct=candidates.find(i=>(row[i]??'').trim()!=='')??candidates[0];const rawQuantity=direct===undefined?'':(row[direct]??'').trim();
 const quantity=numeric('quantity',rawQuantity);if(candidates.length>1&&candidates.filter(i=>(row[i]??'').trim()!=='').some(i=>Number((row[i]??'').replaceAll(',',''))!==quantity))source_errors.quantity='Conflicting inventory quantity columns. Confirm the sealed count.';
 const cases=numeric('cases'),units_per_case=numeric('units_per_case'),individual_quantity=numeric('individual_quantity');
 const basis=rawQuantity!==''||specific.length?'direct':cases!==null?'cases':direct!==undefined?'direct':'missing';
 let size=numeric('size_ml',text('size_ml').replace(/\s*m[lL]$/i,''));if(/^[\d.]+\s*[lL]$/.test(text('size_ml'))){delete source_errors.size_ml;size=Number(text('size_ml').replace(/[lL]/g,'').trim())*1000;}
 const line:DocumentLine={description:text('description')||[text('brand'),text('name')].filter(Boolean).join(' '),brand:text('brand')||null,name:text('name')||null,category:text('category')||null,size_ml:size,barcode:text('barcode')||null,supplier_sku:text('supplier_sku')||null,source_product_id:text('source_product_id').toLowerCase()||null,cases,units_per_case,individual_quantity,quantity:quantity??0,quantity_basis:basis,quantity_column:direct===undefined?null:headers[direct],quantity_present:rawQuantity!==''||(basis==='cases'&&cases!==null),open_bottles:numeric('open_bottles'),package_units:numeric('package_units'),unit_cost:numeric('unit_cost'),line_total:numeric('line_total'),source_errors};return line;
 });
 if(lines.length>500)throw Error('Use 1 to 500 product rows.');return {supplier:null,invoice_number:null,invoice_date:null,warnings,lines};
}
export function parseInventoryTemplate(text:string){return parseInventoryRows(parseCsv(text,text.split(/\r?\n/)[0].includes('\t')?'\t':','));}

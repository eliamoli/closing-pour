import {productInput} from './contracts';
import {documentLine,quantityFor,importLifecycleIssue,matchProduct,type DocumentLine,type SupplierProductAlias} from './documents';
import type {Product} from './contracts';
export type ReviewLine=DocumentLine&{row_key:string;product_id:string|null;create_product:boolean;separate_product?:boolean;version:number;start_at_zero:boolean;selected:boolean;skip:boolean;server_error?:string;match?:{product_id:string|null;confidence:string;reason?:string;candidate_ids?:string[];blocked_reason?:string}};
export function prepareLine(l:DocumentLine&{row_key?:string;match?:ReviewLine['match']},index:number,version=0):ReviewLine{
 const exact=l.match?.confidence==='exact';const uncertain=l.match?.confidence==='review';
 return {...l,row_key:l.row_key??String(index),name:l.name||l.description||null,product_id:exact?l.match?.product_id??null:null,create_product:!exact&&!uncertain,selected:true,skip:false,start_at_zero:false,version,quantity:quantityFor(l)};
}
export function rowIssues(l:ReviewLine,mode='count'){
 if(l.skip)return [];
 const issues=Object.values(l.source_errors??{});
 if(l.match?.blocked_reason)issues.push(l.match.blocked_reason);
 const parsed=documentLine.safeParse(Object.fromEntries(Object.keys(documentLine.shape).map(k=>[k,l[k as keyof DocumentLine]])));
 if(!parsed.success)issues.push(...parsed.error.issues.map(e=>e.path.join('.')+': '+e.message));
 if(!l.product_id&&!l.create_product)issues.push('Possible existing product: use an existing product, create separate, or skip.');
 if(l.create_product&&l.match?.confidence==='exact')issues.push('An existing product matches this row. Update the existing product or skip this row.');
 if(!l.product_id){const p=productInput.omit({organization_id:true}).safeParse({name:l.name,brand:l.brand,category:l.category,size_ml:l.size_ml,barcode:l.barcode,tare_weight_g:null});if(!p.success)issues.push(...p.error.issues.map(e=>e.path.join('.')+': '+e.message));}
 if(!l.product_id&&!l.name?.trim())issues.push('Product name is required.');
 if((mode==='delivery'||l.quantity_basis!=='direct')&&l.cases!==null&&(l.units_per_case===null||l.units_per_case<1))issues.push('Enter units per case (at least 1).');

 if(quantityFor(l,mode)>100000)issues.push('Total units cannot exceed 100000.');
 if(l.server_error)issues.push(l.server_error);
 return [...new Set(issues)];
}
export function validRows(lines:ReviewLine[],selectedOnly=false,mode='count'){return lines.filter(l=>!l.skip&&(!selectedOnly||l.selected)&&rowIssues(l,mode).length===0);}
export function reviewSummary(lines:ReviewLine[],mode='count'){const valid=validRows(lines,false,mode);return {rows:lines.length,newProducts:valid.filter(l=>!l.product_id).length,matched:lines.filter(l=>!l.skip&&!!l.product_id).length,likelyDuplicates:lines.filter(l=>!l.skip&&l.create_product&&l.match?.confidence==='exact').length,needsReview:lines.filter(l=>!l.skip&&rowIssues(l,mode).length>0).length,skipped:lines.filter(l=>l.skip).length,units:valid.reduce((n,l)=>n+quantityFor(l,mode),0)};}

/** Keep unfinished edits and quantities intact while refreshing only lifecycle eligibility. */
export function refreshImportLifecycle(value:unknown,products:Product[],supplier:string|null,aliases:SupplierProductAlias[]=[]):unknown{
 if(!value||typeof value!=='object'||Array.isArray(value))return value;
 const row=value as Record<string,unknown>;
 const text=(key:string)=>typeof row[key]==='string'?row[key] as string:null;
 const identity:DocumentLine&{product_id?:string|null}={description:text('description')??'',name:text('name'),brand:text('brand'),category:text('category'),size_ml:typeof row.size_ml==='number'&&Number.isFinite(row.size_ml)?row.size_ml:null,barcode:text('barcode'),source_product_id:text('source_product_id'),supplier_sku:text('supplier_sku'),product_id:text('product_id'),cases:null,units_per_case:null,individual_quantity:null,quantity:null,unit_cost:null,line_total:null};
 const previous=row.match&&typeof row.match==='object'&&!Array.isArray(row.match)?row.match as Record<string,unknown>:null;
 const blocked=importLifecycleIssue(identity,products,supplier,aliases);
 if(blocked)return {...row,match:{...matchProduct(identity,products,supplier,aliases),confidence:'review',reason:blocked,blocked_reason:blocked}};
 if(previous?.blocked_reason)return {...row,match:matchProduct(identity,products,supplier,aliases)};
 return row;
}

export function refreshImportDocument(value:unknown,products:Product[],aliases:SupplierProductAlias[]=[]):unknown{
 if(!value||typeof value!=='object'||Array.isArray(value))return value;
 const doc=value as Record<string,unknown>;
 if(!Array.isArray(doc.lines))return doc;
 return {...doc,lines:doc.lines.map(line=>refreshImportLifecycle(line,products,typeof doc.supplier==='string'?doc.supplier:null,aliases))};
}

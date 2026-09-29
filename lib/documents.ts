import {z} from 'zod';
import type {Product} from './contracts';
const nullableText=z.string().max(500).nullable();const count=z.number().int().min(0).max(100000).nullable();
export const documentLine=z.object({description:z.string().max(500),brand:nullableText,name:nullableText,category:nullableText,size_ml:z.number().int().positive().max(20000).nullable(),barcode:nullableText,supplier_sku:nullableText,cases:count,units_per_case:count,individual_quantity:count,quantity:count,unit_cost:z.number().min(0).max(100000).nullable(),line_total:z.number().min(0).max(10000000).nullable()}).strict();
export const extractedDocument=z.object({supplier:nullableText,invoice_number:nullableText,invoice_date:z.string().nullable(),warnings:z.array(z.string()).max(50),lines:z.array(documentLine).min(1).max(500)}).strict();
export const quantityMetadata={quantity_basis:z.enum(['direct','cases','missing']).optional(),quantity_column:z.string().max(200).nullable().optional(),quantity_present:z.boolean().optional(),source_product_id:z.string().max(100).nullable().optional(),open_bottles:count.optional(),package_units:count.optional()};
export type DocumentLine=z.infer<typeof documentLine>&z.infer<ReturnType<typeof metadataSchema>>&{source_errors?:Record<string,string>};
function metadataSchema(){return z.object(quantityMetadata);}
export type ExtractedDocument=Omit<z.infer<typeof extractedDocument>,'lines'>&{lines:DocumentLine[]};
export const reviewedLine=documentLine.extend({...quantityMetadata,row_key:z.string().min(1).max(80),product_id:z.uuid().nullable(),create_product:z.boolean(),separate_product:z.boolean().default(false),version:z.number().int().nonnegative(),start_at_zero:z.boolean()});
export const reviewInput=z.object({request_id:z.uuid(),bar_area_id:z.uuid(),document_id:z.uuid(),review:z.object({mode:z.enum(['catalog','count','delivery']),supplier:nullableText,invoice_number:nullableText,invoice_date:z.iso.date().nullable(),duplicate_reason:z.string().max(500),update_costs:z.boolean(),lines:z.array(z.unknown()).min(1).max(500)}).strict()}).strict();
// Expand only conventional words, never ambiguous initials or guessed brand aliases.
const abbreviations:Record<string,string>={st:'saint',mt:'mount',no:'number',co:'company',bros:'brothers',cab:'cabernet',sauv:'sauvignon',chard:'chardonnay'};
const normalizedWords=(s:string|null)=>(s??'').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/['’‘`]/g,'').replace(/[^a-z0-9]+/g,' ').trim().split(/\s+/).filter(Boolean).map(word=>abbreviations[word]??word);
export const normalize=(s:string|null)=>normalizedWords(s).join('');
type Quantities=Pick<DocumentLine,'cases'|'units_per_case'|'individual_quantity'|'quantity'|'quantity_basis'>;
export function usesCaseMath(line:Quantities,mode='count'){return line.cases!==null&&line.units_per_case!==null&&(mode==='delivery'||line.quantity_basis!=='direct');}
export function quantityFor(line:Quantities,mode='count'){return usesCaseMath(line,mode)?line.cases!*line.units_per_case!+(line.individual_quantity??0):line.quantity??0;}
/** Convert reviewed semantics into the existing ledger RPC contract, on the server too. */
export function inventoryLinePayload<T extends Quantities>(line:T,mode:string):T{
 const direct=mode!=='delivery'&&line.quantity_basis==='direct';
 return {...line,quantity:quantityFor(line,mode),...(direct?{cases:null,units_per_case:null,individual_quantity:null}:line.cases===null?{units_per_case:null}:{})};
}
export function defaultImportMode(kind:string,lines:DocumentLine[]){return kind==='invoice'?'delivery':lines.some(l=>l.quantity_basis==='direct'||l.quantity_basis==='cases'||(l.quantity_basis===undefined&&l.quantity!==null))?'count':'catalog';}
export type ProductMatch={product_id:string|null;confidence:'exact'|'review'|'new';reason:string;candidate_ids:string[];blocked_reason?:string};
export type SupplierProductAlias={supplier:string;supplier_sku:string;product_id:string};
export const inactiveImportReason=(p:Product)=>p.deleted_at?'This product is deleted. Restore it in Inventory before importing.':p.archived_at?'This product is archived. Restore it in Inventory before importing.':null;
const identifier=(s:string|null|undefined)=>(s??'').trim().toLowerCase();
const barcodeKey=(s:string|null)=>{const digits=(s??'').replace(/[\s-]/g,'');return /^\d{8,14}$/.test(digits)?digits.padStart(14,'0'):digits;};
const skuKey=(s:string|null)=>(s??'').trim().toLowerCase().replace(/\s+/g,'');
const knownSizeConflict=(line:DocumentLine,p:Product)=>line.size_ml!==null&&p.size_ml!==null&&line.size_ml!==p.size_ml;
function nameKeys(name:string|null,brand:string|null){
 const key=normalize(name),brandKey=normalize(brand);const keys=new Set(key?[key]:[]);
 if(key&&brandKey){if(key.startsWith(brandKey)&&key.length>brandKey.length)keys.add(key.slice(brandKey.length));else if(!key.startsWith(brandKey))keys.add(brandKey+key);}
 return keys;
}
export function matchProduct(line:DocumentLine,products:Product[],supplier:string|null,aliases:SupplierProductAlias[]=[]):ProductMatch{
 const result=(confidence:ProductMatch['confidence'],reason:string,candidates:Product[],selected:Product|null=null):ProductMatch=>{
  const inactive=selected&&inactiveImportReason(selected)?selected:candidates.length&&candidates.every(p=>inactiveImportReason(p))?candidates[0]:null;
  const blocked=inactive?inactiveImportReason(inactive):null;
  return {product_id:selected?.id??null,confidence:blocked?'review':confidence,reason:blocked??reason,candidate_ids:[...new Set(candidates.map(p=>p.id))],...(blocked?{blocked_reason:blocked}:{})};
 };
 const exact=(p:Product,reason:string)=>result('exact',reason,[p],p);
 const identities=(p:Product)=>[p,...(p.aliases??[])];
 const candidateConflict=(p:Product)=>Boolean(line.barcode?.trim()&&identities(p).some(a=>a.barcode)&&!identities(p).some(a=>a.barcode&&barcodeKey(a.barcode)===barcodeKey(line.barcode)));
 const sourceId=identifier(line.source_product_id);const byId=sourceId?products.filter(p=>identities(p).some(a=>identifier(a.id)===sourceId)):[];
 const byBarcode=line.barcode?.trim()?products.filter(p=>identities(p).some(a=>a.barcode&&barcodeKey(a.barcode)===barcodeKey(line.barcode))):[];
 const aliasIds=new Set(line.supplier_sku?.trim()?aliases.filter(a=>(!supplier?.trim()||normalize(a.supplier)===normalize(supplier))&&skuKey(a.supplier_sku)===skuKey(line.supplier_sku)).map(a=>a.product_id):[]);
 const bySku=products.filter(p=>identities(p).some(a=>aliasIds.has(a.id)));const strongGroups=[byId,byBarcode,bySku];const strongProducts=products.filter(p=>strongGroups.some(group=>group.some(candidate=>candidate.id===p.id)));
 if(sourceId&&!byId.length)return result('review','The supplied product ID is not in this catalog. Select the intended product.',strongProducts);
 if(strongGroups.some(group=>group.length>1)||strongProducts.length>1)return result('review','The supplied identifiers point to multiple products. Select the intended product.',strongProducts);
 if(strongProducts.length){
  const p=strongProducts[0];
  if(knownSizeConflict(line,p))return result('review','The identifier matches a different bottle size. Check the source row.',[p]);
  if(candidateConflict(p))return result('review','The imported barcode conflicts with the existing product barcode.',[p]);
  return exact(p,byId.length?'Matched internal product ID':byBarcode.length?'Matched barcode / UPC':'Matched supplier SKU');
 }
 const targetNames=nameKeys(line.name||line.description,line.brand);
 const sameName=(p:Product)=>identities(p).some(a=>[...nameKeys(a.name,a.brand)].some(key=>targetNames.has(key)));
 const names=products.filter(sameName);
 const brandCompatible=(p:Product)=>!line.brand?.trim()||!p.brand?.trim()||normalize(line.brand)===normalize(p.brand);
 const compatible=names.filter(p=>!knownSizeConflict(line,p)&&brandCompatible(p));
 if(line.size_ml!==null){
  const sized=compatible.filter(p=>p.size_ml===line.size_ml);
  const branded=line.brand?.trim()?sized.filter(p=>normalize(p.brand)===normalize(line.brand)):[];
  const candidates=branded.length?branded:sized;
  if(candidates.length>1)return result('review','Multiple existing products have this name and bottle size.',candidates);
  if(candidates.length===1){const p=candidates[0];return candidateConflict(p)?result('review','The name matches but the imported barcode conflicts with the existing barcode.',[p]):exact(p,branded.length?'Matched brand, product name and bottle size':'Matched product name and bottle size');}
  if(compatible.length)return result('review','An existing product has no bottle size. Confirm which SKU this row belongs to.',compatible);
 }else if(compatible.length){
  // Do not resolve a missing size by choosing between variants, even when one brand matches.
  if(compatible.length>1)return result('review','The bottle size is missing and multiple products match this name.',compatible);
  const p=compatible[0];if(p.size_ml===null||candidateConflict(p))return result('review',p.size_ml===null?'Confirm this product: both bottle sizes are missing.':'The name matches but the imported barcode conflicts with the existing barcode.',[p]);
  return exact(p,'Matched an unambiguous product name');
 }
 const conflictingBrand=names.filter(p=>!knownSizeConflict(line,p));
 if(conflictingBrand.length)return result('review','The product name matches but its brand differs. Confirm the intended product.',conflictingBrand);
 const words=new Set(normalizedWords(`${line.brand??''} ${line.name??''} ${line.description}`).filter(w=>w.length>2));
 const ranked=products.filter(p=>!knownSizeConflict(line,p)).map(p=>({p,score:[...new Set(normalizedWords(`${p.brand??''} ${p.name}`))].filter(w=>w.length>2&&words.has(w)).length})).filter(({score})=>score>=2).sort((a,b)=>b.score-a.score);
 if(ranked.length){const top=ranked[0],unique=top.score>(ranked[1]?.score??0);return result('review','A similar existing product needs confirmation.',ranked.map(({p})=>p),unique?top.p:null);}
 return result('new',names.length?'This bottle size is a separate SKU. Review before creating it.':'No existing product match found.',[]);
}

/** Re-evaluate lifecycle from current catalog data, never trust a saved review's old match. */
export function importLifecycleIssue(line:DocumentLine&{product_id?:string|null},products:Product[],supplier:string|null,aliases:SupplierProductAlias[]=[]):string|null{
 const identities=(p:Product)=>[p,...(p.aliases??[])];
 const inactive=products.filter(p=>inactiveImportReason(p));
 const explicit=inactive.find(p=>identities(p).some(a=>[line.product_id,line.source_product_id].some(id=>id&&identifier(id)===identifier(a.id))||Boolean(line.barcode?.trim()&&a.barcode&&barcodeKey(a.barcode)===barcodeKey(line.barcode))));
 if(explicit)return inactiveImportReason(explicit);
 const skuMatches=line.supplier_sku?.trim()?aliases.filter(a=>(!supplier?.trim()||normalize(a.supplier)===normalize(supplier))&&skuKey(a.supplier_sku)===skuKey(line.supplier_sku)):[];
 const bySku=inactive.find(p=>identities(p).some(a=>skuMatches.some(alias=>alias.product_id===a.id)));
 if(bySku)return inactiveImportReason(bySku);
 return matchProduct(line,products,supplier,aliases).blocked_reason??null;
}

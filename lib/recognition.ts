import type {Product,VisionResult} from './contracts';

export type RankedCandidate=NonNullable<VisionResult['ranked_candidates']>[number];
export type RecognitionFeedback={product_id:string;detected_text:string[];confirmations?:number};
const common=new Set(['tequila','vodka','rum','gin','whiskey','whisky','liqueur','liquor','spirit','spirits','blanco','reposado','anejo','silver','reserve','proof','percent','bottle','original','750','700','1000','1140','1500','1750','millilitres','milliliters']);
const tokens=(text:string)=>text.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[’'`]/g,'').match(/[a-z0-9]+/g)??[];
const useful=(token:string)=>token.length>=4&&token.length<=40&&!common.has(token)&&(!/^\d+$/.test(token)||token.length>=4);
const distinctive=(text:string)=>[...new Set(tokens(text).filter(useful))];
const normalized=(text:string)=>tokens(text).join(' ');
function editDistance(a:string,b:string){
 let previous=Array.from({length:b.length+1},(_,i)=>i);
 for(let i=0;i<a.length;i++){const next=[i+1];for(let j=0;j<b.length;j++)next.push(Math.min(next[j]+1,previous[j+1]+1,previous[j]+Number(a[i]!==b[j])));previous=next;}
 return previous[b.length];
}
function tokenMatch(visible:string,catalog:string){
 if(visible===catalog)return /^\d{4,}$/.test(visible) ? .92 : .82;
 if(/\d/.test(visible)||/\d/.test(catalog))return 0;
 if(visible.length>=4&&catalog.startsWith(visible))return .68+Math.min(.1,visible.length/catalog.length*.1);
 if(Math.min(visible.length,catalog.length)>=5&&Math.abs(visible.length-catalog.length)<=2){const distance=editDistance(visible,catalog);if(distance<=1||(Math.min(visible.length,catalog.length)>=8&&distance<=2))return .7;}
 return 0;
}
/** Suggestions are evidence scores, not calibrated probabilities. Never introduces a non-catalog ID. */
export function rankCatalogCandidates(detectedText:string[],products:Product[],proposed:RankedCandidate[]=[],feedback:RecognitionFeedback[]=[],observedSize:number|null=null):RankedCandidate[]{
 const authorized=new Map(products.map(p=>[p.id,p]));const ranked=new Map<string,RankedCandidate>();
 for(const candidate of proposed){if(!authorized.has(candidate.product_id)||!Number.isFinite(candidate.confidence))continue;const value={...candidate,confidence:Math.max(0,Math.min(1,candidate.confidence)),evidence:candidate.evidence.slice(0,500)};if((ranked.get(candidate.product_id)?.confidence??-1)<value.confidence)ranked.set(candidate.product_id,value);}
 const visible=distinctive(detectedText.join(' ')).slice(0,80);
 for(const product of products){
  const words=distinctive(`${product.brand??''} ${product.name}`).slice(0,32);const matches=words.map(word=>({word,score:Math.max(0,...visible.map(value=>tokenMatch(value,word)))})).filter(m=>m.score>0);
  if(!matches.length)continue;
  let confidence=Math.min(.95,Math.max(...matches.map(m=>m.score))+Math.min(.1,(matches.length-1)*.05));
  let evidence=`Visible label text matches ${matches.map(m=>m.word).slice(0,4).join(', ')}${matches.some(m=>m.score<.8)?' (partial / similar text)':''}.`;
  if(observedSize!==null&&product.size_ml!==null){if(product.size_ml===observedSize)confidence=Math.min(.96,confidence+.025);else{confidence=Math.min(confidence,.65);evidence+=' Visible size differs; confirm the bottle size.';}}
  // A prior correction is only useful when this image independently has matching label evidence.
  const correction=feedback.filter(f=>f.product_id===product.id&&f.detected_text.some(text=>distinctive(text).some(word=>visible.includes(word))));
  if(correction.length){const count=correction.reduce((sum,f)=>sum+Math.max(1,Math.min(100,Number(f.confirmations)||1)),0);confidence=Math.min(.96,confidence+Math.min(.06,count*.015));evidence+=' Supported by prior confirmed label corrections.';}
  const previous=ranked.get(product.id);if(!previous||confidence>previous.confidence)ranked.set(product.id,{product_id:product.id,confidence:Number(confidence.toFixed(3)),evidence});
 }
 // Preserve model proposals but do not silently endorse a different photographed size.
 for(const candidate of ranked.values()){const product=authorized.get(candidate.product_id)!;if(observedSize!==null&&product.size_ml!==null&&observedSize!==product.size_ml){candidate.confidence=Math.min(candidate.confidence,.65);if(!candidate.evidence.includes('Visible size differs'))candidate.evidence=(candidate.evidence+' Visible size differs; confirm the bottle size.').slice(0,500);}}
 return [...ranked.values()].sort((a,b)=>b.confidence-a.confidence||a.product_id.localeCompare(b.product_id)).slice(0,5);
}
/** A visible brand alone cannot choose one size from otherwise-identical SKUs. */
export function selectCatalogCandidate(candidates:RankedCandidate[],products:Product[],observedSize:number|null):RankedCandidate|null{
 const top=candidates[0];if(!top||top.confidence<.8||top.confidence-(candidates[1]?.confidence??0)<.12)return null;
 const product=products.find(p=>p.id===top.product_id);if(!product)return null;
 if(observedSize!==null&&product.size_ml!==null&&product.size_ml!==observedSize)return null;
 const sameName=(p:Product)=>normalized(`${p.brand??''} ${p.name}`)===normalized(`${product.brand??''} ${product.name}`)||normalized(p.name)===normalized(product.name);
 if(observedSize===null&&products.some(p=>p.id!==product.id&&sameName(p)&&p.size_ml!==product.size_ml))return null;
 return top;
}

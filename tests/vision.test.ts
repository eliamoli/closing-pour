import test,{type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {OpenAIVisionService} from '../lib/vision';
import {confidenceLevel,productLevel,weightLevel,toGrams,type Product} from '../lib/contracts';
import {ouncesFromGrams} from '../lib/weights';
const id='11111111-1111-4111-8111-111111111111';
const other='22222222-2222-4222-8222-222222222222';
const product:Product={id,organization_id:id,brand:'Skrewball',name:'Peanut Butter Whiskey',category:'Whiskey',size_ml:750,barcode:null,tare_weight_g:null};
const productReading={product_id:id,size_ml:null,product_confidence:.99,detected_text:['Skrewball'],ranked_candidates:[{product_id:id,confidence:.99,evidence:'Recognizable Skrewball label and bottle.'}],issues:[]};
const scaleReading={displayed_weight:35.025,unit:'oz',weight_confidence:.99,raw_scale_text:'35.025 oz',issues:[]};
const response=(value:unknown)=>Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(value)}]}]});
const task=(init?:RequestInit)=>JSON.parse(String(init?.body)).text.format.name==='scale_mass_v3'?'scale':'product';
const image=Buffer.from('fixture-not-a-real-bar-photo');
function environment(t:TestContext){
 const original=globalThis.fetch;const key=process.env.OPENAI_API_KEY,model=process.env.OPENAI_VISION_MODEL;
 process.env.OPENAI_API_KEY='unit-test-only';process.env.OPENAI_VISION_MODEL='test-model';
 t.after(()=>{globalThis.fetch=original;if(key===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=key;if(model===undefined)delete process.env.OPENAI_VISION_MODEL;else process.env.OPENAI_VISION_MODEL=model;});
}
test('Generic recognition runs independent strict product and scale requests concurrently',async t=>{
 environment(t);const pending=new Map<string,(response:Response)=>void>();
 globalThis.fetch=async(_url,init)=>{const request=JSON.parse(String(init?.body));assert.equal(request.store,false);assert.equal(request.text.format.strict,true);assert.equal(request.text.format.schema.additionalProperties,false);assert.deepEqual([...request.text.format.schema.required].sort(),Object.keys(request.text.format.schema.properties).sort());assert.equal(request.input[0].content[1].type,'input_image');return new Promise<Response>(resolve=>pending.set(task(init),resolve));};
 const running=new OpenAIVisionService().analyze(image,[product]);assert.equal(pending.size,2);
 pending.get('product')!(response(productReading));pending.get('scale')!(response(scaleReading));
 const {result}=await running;assert.equal(result.product_id,id);assert.equal(result.size_ml,750);assert.equal(result.displayed_weight,35.025);assert.equal(result.raw_scale_text,'35.025 oz');assert.equal(ouncesFromGrams(toGrams(result.displayed_weight,result.unit)!),'35.025');assert.equal(result.recognition_mode,'unknown');assert.equal(confidenceLevel(result),'high');
});
test('Known SKU bypasses product recognition and keeps catalog identity even without size or readable scale',async t=>{
 environment(t);let calls=0;
 globalThis.fetch=async(_url,init)=>{calls++;assert.equal(task(init),'scale');assert.ok(!String(init?.body).includes(product.name));return response(scaleReading);};
 const service=new OpenAIVisionService();let result=(await service.analyze(image,[{...product,size_ml:null}],{knownProductId:id})).result;
 assert.equal(calls,1);assert.equal(result.product_id,id);assert.equal(result.size_ml,null);assert.equal(result.product_status,'not_required');assert.equal(result.recognition_mode,'known');assert.equal(result.raw_product_response,null);assert.equal(confidenceLevel(result),'high');
 globalThis.fetch=async()=>new Response('',{status:503});result=(await service.analyze(image,[product],{knownProductId:id})).result;
 assert.equal(result.product_id,id);assert.equal(productLevel(result),'high');assert.equal(result.scale_status,'failed');assert.equal(result.displayed_weight,null);assert.match(result.inference_errors?.scale??'',/503/);
 await assert.rejects(service.analyze(image,[product],{knownProductId:other}),/outside the authorized catalog/);
});
test('Product failure preserves usable scale; scale failure preserves product suggestions',async t=>{
 environment(t);const service=new OpenAIVisionService();
 globalThis.fetch=async(_url,init)=>task(init)==='product'?new Response('',{status:429}):response(scaleReading);
 let result=(await service.analyze(image,[product])).result;assert.equal(result.product_status,'failed');assert.equal(result.scale_status,'ready');assert.equal(result.displayed_weight,35.025);assert.equal(weightLevel(result),'high');assert.match(result.inference_errors?.product??'',/429/);
 globalThis.fetch=async(_url,init)=>task(init)==='scale'?new Response('',{status:503}):response(productReading);
 result=(await service.analyze(image,[product])).result;assert.equal(result.product_id,id);assert.equal(result.product_status,'ready');assert.equal(result.scale_status,'failed');assert.equal(productLevel(result),'high');assert.equal(result.ranked_candidates?.[0].product_id,id);assert.ok(result.raw_product_response?.includes('Skrewball'));
});
test('Unauthorized model IDs and wrong size cannot discard weight or become selected products',async t=>{
 environment(t);const service=new OpenAIVisionService();
 const foreign={...productReading,product_id:other,detected_text:[],size_ml:1000,ranked_candidates:[{product_id:other,confidence:.99,evidence:'Wrong ID fixture'}]};
 globalThis.fetch=async(_url,init)=>response(task(init)==='product'?foreign:scaleReading);
 let result=(await service.analyze(image,[product])).result;assert.equal(result.product_id,null);assert.deepEqual(result.ranked_candidates,[]);assert.equal(result.displayed_weight,35.025);assert.ok(result.raw_product_response?.includes(other));assert.match(result.inference_errors?.product??'',/outside this catalog/);
 result=(await service.analyze(image,[product],{evaluation:true})).result;assert.equal(result.product_id,other);assert.equal(result.size_ml,1000);
 globalThis.fetch=async(_url,init)=>response(task(init)==='product'?{...productReading,size_ml:1000}:scaleReading);
 result=(await service.analyze(image,[product])).result;assert.equal(result.product_id,null);assert.equal(result.ranked_candidates?.[0].product_id,id);assert.equal(result.displayed_weight,35.025);assert.equal(weightLevel(result),'high');
});
test('Detected partial label text recovers catalog suggestions and leaves size variants for confirmation',async t=>{
 environment(t);const service=new OpenAIVisionService();let detected=['1800'];
 globalThis.fetch=async(_url,init)=>response(task(init)==='product'?{...productReading,product_id:null,product_confidence:0,detected_text:detected,ranked_candidates:[],issues:['unknown_product','size_uncertain']}:scaleReading);
 const tequila={...product,brand:'1800',name:'1800 Tequila'};let result=(await service.analyze(image,[tequila])).result;
 assert.equal(result.product_id,id);assert.equal(result.size_ml,750);assert.equal(result.ranked_candidates?.[0].product_id,id);assert.ok(!result.product_issues?.includes('unknown_product'));
 detected=['SKREW...'];result=(await service.analyze(image,[product])).result;assert.equal(result.ranked_candidates?.[0].product_id,id);assert.equal(result.product_id,null);assert.equal(result.displayed_weight,35.025);
 detected=['Skrewball'];result=(await service.analyze(image,[product,{...product,id:other,size_ml:1140}])).result;assert.equal(result.product_id,null);assert.equal(result.ranked_candidates?.length,2);
});
test('Mass ounces remain distinct from fluid ounces and decimal mismatches require review',async t=>{
 environment(t);const service=new OpenAIVisionService();let scale={...scaleReading,raw_scale_text:'35.025 fl oz'};
 globalThis.fetch=async()=>response(scale);let result=(await service.analyze(image,[product],{knownProductId:id})).result;
 assert.equal(result.unit,'unknown');assert.equal(toGrams(result.displayed_weight,result.unit),null);assert.equal(result.raw_scale_text,'35.025 fl oz');assert.equal(result.product_id,id);
 scale={...scaleReading,displayed_weight:35.25};result=(await service.analyze(image,[product],{knownProductId:id})).result;assert.equal(result.raw_scale_text,'35.025 oz');assert.equal(weightLevel(result),'low');assert.match(result.inference_errors?.scale??'',/decimal point/);
 scale={...scaleReading,raw_scale_text:'35.025 kg'};result=(await service.analyze(image,[product],{knownProductId:id})).result;assert.equal(result.unit,'unknown');
});
test('Malformed, incomplete, refusal and network failures retain per-task evidence without throwing away the attempt',async t=>{
 environment(t);const service=new OpenAIVisionService();
 for(const body of [{status:'incomplete',output:[{content:[{type:'output_text',text:'{"partial":true}'}]}]},{status:'completed',output:[{content:[{type:'refusal'}]}]},{status:'completed',output:[{content:[{type:'output_text',text:'{bad'}]}]}]){
  globalThis.fetch=async()=>Response.json(body);const result=(await service.analyze(image,[product])).result;assert.equal(result.product_status,'failed');assert.equal(result.scale_status,'failed');assert.ok(result.inference_errors?.product);assert.ok(result.inference_errors?.scale);if(body.output[0].content[0].type==='output_text')assert.ok(result.raw_product_response);
 }
 globalThis.fetch=async()=>{throw new DOMException('Timeout','TimeoutError');};const result=(await service.analyze(image,[product])).result;assert.match(result.inference_errors?.product??'',/timed out/);assert.match(result.inference_errors?.scale??'',/timed out/);
});
test('Product and scale confidence use separate issue sets',async t=>{
 environment(t);globalThis.fetch=async(_url,init)=>response(task(init)==='product'?{...productReading,issues:['glare']}:scaleReading);
 let result=(await new OpenAIVisionService().analyze(image,[product])).result;assert.equal(productLevel(result),'low');assert.equal(weightLevel(result),'high');
 globalThis.fetch=async(_url,init)=>response(task(init)==='product'?productReading:{...scaleReading,issues:['glare']});
 result=(await new OpenAIVisionService().analyze(image,[product])).result;assert.equal(productLevel(result),'high');assert.equal(weightLevel(result),'low');
 globalThis.fetch=async(_url,init)=>response(task(init)==='product'?{...productReading,issues:['display_obscured']}:{...scaleReading,issues:['unknown_product']});
 result=(await new OpenAIVisionService().analyze(image,[product])).result;assert.equal(productLevel(result),'high');assert.equal(weightLevel(result),'high');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { confidencePolicy,evaluateTrial,summarize,percentile,sessionInput,trialInput,reviewInput,renderReport,LabSession,Trial } from '../lib/validation';
import { Product } from '../lib/contracts';
import { inspectPhoto } from '../lib/photo-quality';
import sharp from 'sharp';
const id='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const product:Product={id,organization_id:id,brand:'Test Brand',name:'Vodka',size_ml:750,category:'Vodka',barcode:null,tare_weight_g:null};
const large={...product,id:other,size_ml:1000};
const session:LabSession={id,organization_id:id,name:'Unit test fixture — not real captures',candidates:[product,large],tolerance_g:2,high_threshold:.98,medium_threshold:.8,latency_target_ms:5000,block_dark:true,created_at:'2026-09-20T12:00:00Z'};
function trial(overrides:Partial<Trial>={}):Trial {
  return {id,session_id:id,organization_id:id,user_id:id,status:'ready',expected_product_id:id,expected_product:product,expected_weight_g:812,expected_display_weight:812,expected_unit:'g',conditions:['normal_bar'],glass:'clear_glass',shape:'round',scale_model:'Test scale',scale_visible:true,notes:'',device:'test',orientation:'portrait',result:{product_id:id,size_ml:750,displayed_weight:812,unit:'g',product_confidence:.99,weight_confidence:.99,candidate_product_ids:[],issues:[]},failure_reasons:[],provider_error:null,model:'fixture',prompt_version:'v2',photo_path:'test.jpg',photo_hash:'a'.repeat(64),quality:null,created_at:'2026-09-20T12:00:00Z',captured_at:null,server_timings:{ai_ms:1000},review:null,reviewed_at:null,completion:null,...overrides};
}
test('weight scoring includes the tolerance boundary and handles kg / mass ounces',()=>{
  const t=trial();t.result!.displayed_weight=814;assert.equal(evaluateTrial(t,session).weightPass,true);
  t.result!.displayed_weight=814.01;assert.equal(evaluateTrial(t,session).weightPass,false);
  t.result!.unit='kg';t.result!.displayed_weight=.812;assert.equal(evaluateTrial(t,session).absolute_error_g,0);
  t.result!.unit='oz';t.result!.displayed_weight=812/28.349523125;assert.equal(evaluateTrial(t,session).weightPass,true);
  t.result!.unit='unknown';assert.equal(evaluateTrial(t,session).grams,null);
});
test('exact SKU distinguishes wrong size and preserves top-3 diagnostics',()=>{
  const t=trial();t.result!.product_id=other;t.result!.size_ml=1000;t.result!.candidate_product_ids=[other,id,id];
  const e=evaluateTrial(t,session);assert.equal(e.exact,false);assert.equal(e.wrongSize,true);assert.equal(e.top3,true);assert.ok(e.reasons.includes('WRONG_SIZE'));
  t.result!.product_id=id;t.result!.size_ml=null;assert.equal(evaluateTrial(t,session).exact,false);
});
test('failures stay in denominators; unreadable and hidden-display denominators are explicit',()=>{
  const s=summarize(session,[trial(),trial({status:'failed',result:null,failure_reasons:['PROVIDER_FAILURE']}),trial({status:'pending',result:null}),trial({scale_visible:false,conditions:['very_dark_bar']})]);
  assert.equal(s.registered,4);assert.equal(s.completed,3);assert.equal(s.pending,1);
  assert.equal(s.exact_sku.total,3);assert.equal(s.exact_sku.passed,2);
  assert.equal(s.weight_read_success.total,2);assert.equal(s.weight_read_success.passed,1);
  assert.equal(s.weight_accuracy.total,2);assert.equal(s.normal_exact_sku.total,2);
  assert.equal(s.failure_rate.passed,1);assert.equal(s.manual_correction.percent,null);
});
test('percentiles interpolate; missing timings never turn into zero-duration captures',()=>{
  assert.equal(percentile([], .5),null);assert.equal(percentile([100,200,300,400],.5),250);assert.equal(percentile([100,200,300,400],.95),385);
  const s=summarize(session,[trial(),trial({server_timings:{ai_ms:null}})]);
  assert.equal(s.latency.ai_ms.n,1);assert.equal(s.latency.ai_ms.median,1000);assert.equal(s.latency.workflow_ms.n,0);
});
test('confidence policy offers only proposed handling, never enables auto-save',()=>{
  assert.equal(confidencePolicy(trial().result,session),'looks_good_candidate');
  const t=trial();t.result!.weight_confidence=.9;assert.equal(confidencePolicy(t.result,session),'confirmation');
  t.result!.issues=['glare'];assert.equal(confidencePolicy(t.result,session),'manual');
  assert.equal(summarize(session,[trial()]).auto_save_enabled,false);
});
test('reviewer assertions cannot replace ground-truth scores',()=>{
  const t=trial({review:{product_correct:false,weight_correct:true,correction_required:true,failure_reasons:['OTHER'],notes:'Fixture',timings:{preparation_ms:null,camera_to_upload_ms:null,upload_ms:null,capture_to_confirmation_ms:null,confirmation_ms:null}}});
  const s=summarize(session,[t]);assert.equal(s.exact_sku.percent,100);assert.equal(s.judgment_disagreements,1);assert.equal(s.manual_correction.percent,100);assert.equal(s.failure_rate.percent,100);
});
test('reusing the same source cannot satisfy the real-photo dataset gate',()=>{
  const repeated=Array.from({length:100},()=>trial());const s=summarize(session,repeated);
  assert.equal(s.unique_photos,1);assert.equal(s.duplicate_photos,99);assert.equal(s.minimum_dataset_ready,false);
});
test('at least 20 products with five unique photographs can meet collection minimum but never auto-approve',()=>{
  const products=Array.from({length:20},(_,i)=>({...product,id:`product-${i}`,name:`Fixture ${i}`}));
  const samples=products.flatMap(p=>Array.from({length:5},(_,j)=>trial({expected_product_id:p.id,expected_product:p,photo_hash:`${p.id}-${j}`})));
  const s=summarize({...session,candidates:products},samples);assert.equal(s.minimum_dataset_ready,true);assert.equal(s.decision,'HUMAN_REVIEW_REQUIRED');assert.equal(s.auto_save_enabled,false);
});
test('input schemas reject bad units, impossible thresholds and untrusted timing overrides',()=>{
  assert.equal(sessionInput.safeParse({organization_id:id,name:'test',product_ids:[id],tolerance_g:2,medium_threshold:.99,high_threshold:.9}).success,false);
  assert.equal(trialInput.safeParse({expected_unit:'fl oz'}).success,false);
  const review={trial_id:id,product_correct:true,weight_correct:true,correction_required:false,failure_reasons:[],notes:'',timings:{preparation_ms:null,camera_to_upload_ms:null,upload_ms:null,capture_to_confirmation_ms:null,confirmation_ms:null}};
  assert.equal(reviewInput.safeParse(review).success,true);
  assert.equal(reviewInput.safeParse({...review,timings:{...review.timings,ai_ms:0}}).success,false);
});
test('empty report honestly states missing evidence',()=>{
  const report=renderReport(session,[]);assert.match(report,/No real-world data has been collected/);assert.match(report,/NOT MET/);assert.match(report,/Auto-save remains disabled/);assert.doesNotMatch(report,/100\.0%/);
});
test('cheap quality gate blocks only nearly black images; low detail is advisory',async()=>{
  const black=await sharp({create:{width:600,height:400,channels:3,background:'black'}}).jpeg().toBuffer();
  const plain=await sharp({create:{width:600,height:400,channels:3,background:'#777777'}}).jpeg().toBuffer();
  assert.equal((await inspectPhoto(black)).extremely_dark,true);
  const q=await inspectPhoto(plain);assert.equal(q.extremely_dark,false);assert.equal(q.low_detail_warning,true);assert.equal(q.scale_visibility,'not_assessed');
});

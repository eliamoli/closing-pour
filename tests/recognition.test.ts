import test from 'node:test';import assert from 'node:assert/strict';
import type {Product} from '../lib/contracts';
import {rankCatalogCandidates,selectCatalogCandidate} from '../lib/recognition';
const id='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222',third='33333333-3333-4333-8333-333333333333';
const product=(values:Partial<Product>):Product=>({id,organization_id:id,brand:null,name:'Unknown',category:null,size_ml:750,barcode:null,tare_weight_g:null,...values});
test('Numeric brands and partial/misspelled distinctive label words produce catalog suggestions',()=>{
 const tequila=product({name:'1800 Tequila'}),skrew=product({id:other,name:'Skrewball Peanut Butter Whiskey'});
 assert.equal(rankCatalogCandidates(['1800'],[skrew,tequila])[0].product_id,id);
 for(const text of ['SKREW...','Screwball','skrewball'])assert.equal(rankCatalogCandidates([text],[tequila,skrew])[0].product_id,other);
 assert.deepEqual(rankCatalogCandidates(['TEQUILA','750 mL','40%'],[tequila,skrew]),[]);
 assert.deepEqual(rankCatalogCandidates(['unrelated label'],[tequila,skrew]),[]);
});
test('Shared brand evidence retains distinct products and size variants without silently choosing',()=>{
 const products=[product({name:'Cockscomb London Dry Gin',brand:'Two Rivers'}),product({id:other,name:'Cockscomb Hibiscus Gin',brand:'Two Rivers'}),product({id:third,name:'Cockscomb London Dry Gin',brand:'Two Rivers',size_ml:1140})];
 const candidates=rankCatalogCandidates(['Cockscomb'],products);assert.equal(candidates.length,3);assert.equal(selectCatalogCandidate(candidates,products,null),null);
 const proposed=[{product_id:id,confidence:.999,evidence:'Same bottle family'}];assert.equal(selectCatalogCandidate(rankCatalogCandidates([],products,proposed),products,null),null);
 assert.equal(selectCatalogCandidate(rankCatalogCandidates([],products,proposed,[],750),products,750)?.product_id,id);
});
test('Only authorized IDs rank and a visible conflicting size is held for confirmation',()=>{
 const products=[product({name:'Skrewball'})];
 assert.deepEqual(rankCatalogCandidates([],products,[{product_id:other,confidence:1,evidence:'Foreign catalog'}]),[]);
 const candidates=rankCatalogCandidates(['Skrewball'],products,[{product_id:id,confidence:.999,evidence:'Bottle silhouette'}],[],1140);
 assert.ok(candidates[0].confidence<.8);assert.equal(selectCatalogCandidate(candidates,products,1140),null);
});
test('Prior corrections help only when current label evidence independently supports the authorized product',()=>{
 const products=[product({name:'Skrewball Peanut Butter Whiskey'})];const feedback=[{product_id:id,detected_text:['Skrewball'],confirmations:3}];
 const original=rankCatalogCandidates(['Skrewball'],products)[0];const improved=rankCatalogCandidates(['Skrewball'],products,[],feedback)[0];assert.ok(improved.confidence>original.confidence);assert.match(improved.evidence,/prior confirmed label/);
 assert.deepEqual(rankCatalogCandidates(['unrelated'],products,[],feedback),[]);
 assert.equal(rankCatalogCandidates(['Skrewball'],products,[],[{product_id:other,detected_text:['Skrewball'],confirmations:100}])[0].confidence,original.confidence);
});

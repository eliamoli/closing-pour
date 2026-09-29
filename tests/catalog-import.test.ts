import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCsv} from '../lib/catalog-import';
import {confirmedGrams,gramsFromOunces,ouncesFromGrams} from '../lib/weights';
import {setupRow,bottleEstimate} from '../lib/inventory-setup';
const org='11111111-1111-4111-8111-111111111111';
const header='brand,name,category,size_ml,barcode,tare_weight_oz\n';
const row='Brand,Spirit,Vodka,750,001234567890,10';
test('CSV handles BOM, quoted commas, escaped quotes, CRLF and multiline cells',()=>{
 assert.deepEqual(parseCsv('\uFEFFbrand,name\r\n"A, B","A ""quote""\nline"\r\n'),[['brand','name'],['A, B','A "quote"\nline']]);
 assert.throws(()=>parseCsv('a\n"broken'));assert.throws(()=>parseCsv('a\n"x"junk'));
});
test('Ounce confirmation preserves original precision, converts edits and shows legacy grams',()=>{
 for(const grams of [0.001,1000,50000,283.495])assert.equal(confirmedGrams(ouncesFromGrams(grams),grams),grams);
 assert.equal(gramsFromOunces(1),28.35);assert.equal(confirmedGrams('10',1000),283.495);assert.equal(ouncesFromGrams(283.49523125),'10');
});

test('Inventory distinguishes blank from zero and counts partial bottles',()=>{const r={brand:'B',name:'N',category:'Gin',size_ml:750,barcode:null,tare_weight_g:null,sealed_bottles:2,quarter_bottles:1,half_bottles:1,three_quarter_bottles:0,expected_observation_id:null};assert.equal(bottleEstimate(r),2.75);assert.equal(setupRow.parse({...r,sealed_bottles:null}).sealed_bottles,null);assert.equal(setupRow.parse({...r,sealed_bottles:0}).sealed_bottles,0);assert.equal(setupRow.safeParse({...r,sealed_bottles:0.5}).success,false);assert.deepEqual(parseCsv('brand\tname\nA, B\tSpirit','\t'),[['brand','name'],['A, B','Spirit']]);});

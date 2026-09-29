import test from 'node:test';
import assert from 'node:assert/strict';
import {displayText,formatProductFields} from '../lib/product-display';

test('Product display formatting cleans ordinary input while preserving names, accents, apostrophes, and numbers',()=>{
 const examples:Record<string,string>={
  '  cockscomb   hibiscus gin  ':'Cockscomb Hibiscus Gin',
  'cockscomb london dry gin':'Cockscomb London Dry Gin',
  'TWO RIVERS':'Two Rivers',
  '1800 TEQUILA':'1800 Tequila',
  'JÄGERMEISTER':'Jägermeister',
  "l'ostal":"L'Ostal",
  'st-germain':'St-Germain',
  'mcguinness':'McGuinness',
  'iichiko':'iichiko',
  'McGuinness crème de cacao':'McGuinness Crème De Cacao',
  "jack daniel's rye":"Jack Daniel's Rye"
 };
 for(const [source,expected] of Object.entries(examples))assert.equal(displayText(source),expected,source);
 assert.equal(displayText('skyy',['SKYY']),'SKYY');assert.equal(displayText('eau CLAIRE',['Eau Claire']),'Eau Claire');
 assert.equal(displayText(null),null);assert.equal(displayText(undefined),null);assert.equal(displayText('  '),null);
});

test('Formatting is idempotent and changes only product display fields',()=>{
 const source={id:'existing-product',organization_id:'existing-organization',name:'cockscomb hibiscus gin',brand:'two rivers',category:'GIN',size_ml:750,barcode:'012345678905',tare_weight_g:420,quantity:11};
 const formatted=formatProductFields(source);
 assert.deepEqual(formatted,{...source,name:'Cockscomb Hibiscus Gin',brand:'Two Rivers',category:'Gin'});
 assert.equal(source.name,'cockscomb hibiscus gin');assert.deepEqual(formatProductFields(formatted),formatted);
 assert.deepEqual(formatProductFields({name:'1800 tequila',brand:null,category:null}),{name:'1800 Tequila',brand:null,category:null});
});

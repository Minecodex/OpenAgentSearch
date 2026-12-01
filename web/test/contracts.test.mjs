import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {assertBundledReferences} from '../scripts/openapi-refs.mjs';

test('every bundled business and management API reference resolves for the UI and generated SDK',()=>{
 for(const group of ['business','management'])assertBundledReferences(JSON.parse(readFileSync(new URL('../src/generated/'+group+'.openapi.json',import.meta.url),'utf8')));
});

test('reference validation rejects missing or unbundled declarations and handles escaped component names',()=>{
 assert.throws(()=>assertBundledReferences({x:{$ref:'#/components/schemas/Missing'}}),/Missing/);
 assert.throws(()=>assertBundledReferences({x:{$ref:'elsewhere.yaml#/Thing'}}),/elsewhere/);
 assert.doesNotThrow(()=>assertBundledReferences({components:{schemas:{'A/B~C':{type:'string'}}},x:{$ref:'#/components/schemas/A~1B~0C'}}));
});

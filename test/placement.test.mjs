import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fetchPlacement} from '../lib/placement.mjs';
const options={storeId:'0165',productId:'3959',key:'test',now:1700000000000};
test('placement preserves leading zeroes, uses the displayed shelf parts and handles missing location',async()=>{
 const get=shelf=>fetchPlacement({...options,fetchImpl:async()=>Response.json({storeId:'0165',productId:'3959',shelf})});
 assert.deepEqual(await get('09-11-02'),{storeId:'0165',productId:'3959',section:'09',shelf:'11',fetchedAt:(await get('09-11-02')).fetchedAt});
 for(const shelf of [null,'','-','09','<script>-03']) { const value=await get(shelf);assert.equal(value.section,null);assert.equal(value.shelf,null); }
});
test('placement rejects a different store/product and upstream failures',async()=>{
 for(const payload of [{storeId:'0166',productId:'3959'},{storeId:'0165',productId:'other'}]) {
   await assert.rejects(fetchPlacement({...options,fetchImpl:async()=>Response.json(payload)}),/annan butik eller produkt/);
 }
 await assert.rejects(fetchPlacement({...options,fetchImpl:async()=>new Response('',{status:503})}),/kunde inte hämtas/);
 await assert.rejects(fetchPlacement({...options,productId:'../x'}),/Ogiltig/);
});

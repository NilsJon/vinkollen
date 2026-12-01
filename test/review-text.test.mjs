import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fetchReviewText} from '../lib/review-text.mjs';
const path='/sv/vinlocus/provning/exakt-vin-2024';
test('review text is taken only from the exact selected review, not a similar name',async()=>{
 const result=await fetchReviewText({path,query:'Vin',fetchImpl:async()=>Response.json({total:2,result:[{wineBottleUrl:'/sv/vinlocus/provning/annat',wineBottleRateText:'Fel recension'},{wineBottleUrl:path,wineBottleName:'Vin 2024',wineBottleRateText:'  Rätt recension.  '}]})});
 assert.equal(result.text,'Rätt recension.');assert.equal(result.url,'https://www.munskankarna.se'+path);
});
test('missing text and missing exact review never fall back to another vintage',async()=>{
 await assert.rejects(fetchReviewText({path,query:'Vin',fetchImpl:async()=>Response.json({total:1,result:[{wineBottleUrl:'/sv/vinlocus/annan-argang',wineBottleRateText:'Fel årgång'}]})}),/hittades inte/);
 await assert.rejects(fetchReviewText({path,query:'Vin',fetchImpl:async()=>Response.json({total:1,result:[{wineBottleUrl:path,wineBottleRateText:null}]})}),/saknas/);
});
test('review lookup is bounded and rejects arbitrary source paths',async()=>{
 let calls=0;
 await assert.rejects(fetchReviewText({path,query:'Vin',fetchImpl:async()=>{calls++;return Response.json({total:10000,result:Array.from({length:50},()=>({wineBottleUrl:'/sv/vinlocus/other'}))});}}),/hittades inte/);
 assert.equal(calls,10);
 await assert.rejects(fetchReviewText({path:'https://other.example',query:'Vin'}),/saknas/);
});

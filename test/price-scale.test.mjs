import {test} from 'node:test';
import assert from 'node:assert/strict';
import {priceToPosition,positionToPrice} from '../public/wine-list.js';
test('large price ranges reserve their first half for 0–500 kr',()=>{
 for(const ceiling of [1100,2800,5000,10000]) {
 assert.equal(priceToPosition(250,ceiling),.25);assert.equal(positionToPrice(.5,ceiling),500);
 assert.equal(priceToPosition(ceiling,ceiling),1);assert.equal(positionToPrice(1,ceiling),ceiling);
 for(let price=0;price<=ceiling;price++) assert.equal(positionToPrice(priceToPosition(price,ceiling),ceiling),price);
 }
});
test('small ranges remain linear and out-of-range positions clamp to endpoints',()=>{
 for(const ceiling of [100,500,1000]) assert.equal(positionToPrice(.25,ceiling),ceiling/4);
 assert.equal(positionToPrice(-1,5000),0);assert.equal(positionToPrice(2,5000),5000);
 assert.equal(priceToPosition(-10,5000),0);assert.equal(priceToPosition(6000,5000),1);
});

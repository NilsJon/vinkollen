import {test} from 'node:test';
import assert from 'node:assert/strict';
import {grapeOptions,selectWines,visibleValueRating} from '../public/wine-list.js';
const wine=(id,code,fields={})=>({id,name:`Vin ${id}`,price:120,category:'Rött vin',organic:true,
 rating:{points:14,sameVintage:true,value:code===null?null:{code,label:code===0?'Ej prisvärt':'Källans etikett'}},...fields});

test('ambiguous cached zero assessments are hidden without hiding quality scores',()=>{
 const cached=wine(1,0);
 assert.equal(visibleValueRating(cached.rating),null);
 assert.equal(selectWines([cached],{rated:true}).length,1);
 assert.equal(cached.rating.points,14);
 assert.equal(cached.rating.value.code,0); // Keep the cached source intact.
 for(const value of [null,undefined,{value:{code:4}},{value:{code:'3'}}])assert.equal(visibleValueRating(value),null);
 for(const code of [1,2,3])assert.equal(visibleValueRating(wine(1,code).rating).code,code);
});
test('value filtering uses exact categories over the full store before display slicing',()=>{
 const wines=[...Array.from({length:45},(_,i)=>wine(i,1)),wine(100,3),wine(101,2),wine(102,0),wine(103,null),{id:104,name:'Utan betyg',price:100}];
 assert.deepEqual(selectWines(wines,{value:'3'}).map(w=>w.id),[100]);
 assert.deepEqual(selectWines(wines,{value:'2'}).map(w=>w.id),[101]);
 assert.equal(selectWines(wines,{value:'1'}).length,45);
 assert.equal(selectWines(wines).length,wines.length);
 assert.equal(selectWines(wines,{value:'0'}).length,0);
});
test('value filter combines with price, category, vintage, organic and search',()=>{
 const wines=[wine(1,3,{name:'Sökvin'}),wine(2,3,{price:200,name:'Sökvin'}),wine(3,3,{category:'Vitt vin',name:'Sökvin'}),wine(4,3,{organic:false,name:'Sökvin'}),wine(5,3,{name:'Annat'}),wine(6,3,{name:'Sökvin',rating:{points:19,sameVintage:false,value:{code:3}}})];
 assert.deepEqual(selectWines(wines,{value:'3',priceMax:150,category:'red',organic:true,sameVintage:true,query:'sökvin'}).map(w=>w.id),[1]);
});

test('price interval includes both boundaries and works across the full list',()=>{
 const wines=[wine(1,3,{price:99}),wine(2,3,{price:100}),wine(3,3,{price:150}),wine(4,3,{price:200}),wine(5,3,{price:201})];
 assert.deepEqual(selectWines(wines,{priceMin:100,priceMax:200,sort:'price-asc'}).map(w=>w.id),[2,3,4]);
 assert.deepEqual(selectWines(wines,{priceMin:150,priceMax:150}).map(w=>w.id),[3]);
 assert.equal(selectWines(wines,{priceMin:201,priceMax:100}).length,0);
 assert.equal(selectWines(wines).length,5);
 assert.deepEqual(selectWines(wines,{priceMax:100}).map(w=>w.id),[1,2]);
});

test('75cl size filter excludes highly rated small formats before sorting and display slicing',()=>{
 const wines=[wine(1,3,{volume:187,price:150,rating:{points:20}}),wine(2,3,{volume:750,price:249,rating:{points:16}}),wine(3,3,{volume:1500,price:250}),wine(4,3,{volume:375,price:100}),wine(5,3,{volume:750,price:251}),wine(6,3,{volume:null})];
 assert.deepEqual(selectWines(wines,{size:'750',priceMax:250}).map(w=>w.id),[2]);
 assert.deepEqual(selectWines(wines,{size:'750-plus',priceMax:250,sort:'price-asc'}).map(w=>w.id),[2,3]);
 assert.deepEqual(selectWines(wines,{size:'small',sort:'price-asc'}).map(w=>w.id),[4,1]);
 assert.equal(selectWines(wines).length,6);
});

test('grape options and matches follow the cards, even for blends beyond the first page',()=>{
 const wines=[
  ...Array.from({length:45},(_,i)=>wine(i,3,{grapes:['Riesling']})),
  wine(100,3,{grapes:['Syrah','Grenache'],rating:{sameVintage:true,grapes:['Mourvèdre']}}),
  wine(101,3,{rating:{sameVintage:true,grapes:['syrah']},price:180}),
  wine(102,3,{rating:{sameVintage:false,grapes:['Barbera']}}),
  wine(103,3),
 ];
 assert.deepEqual(grapeOptions(wines),[['grenache','Grenache'],['riesling','Riesling'],['syrah','Syrah']]);
 assert.deepEqual(selectWines(wines,{grape:'Syrah',priceMax:150}).map(w=>w.id),[100]);
 assert.deepEqual(selectWines(wines,{grape:'grenache'}).map(w=>w.id),[100]);
 assert.deepEqual(selectWines(wines,{grape:'syrah'}).map(w=>w.id),[100,101]);
 assert.equal(selectWines(wines,{grape:'mourvèdre'}).length,0);
 assert.equal(selectWines(wines,{grape:'barbera'}).length,0);
 assert.equal(selectWines(wines).length,wines.length);
});

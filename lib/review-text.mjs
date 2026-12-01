// Fetch only the exact, already-matched review when the reader opens a card.
// Calls are bounded; partial/name-only matches never supply another review's text.
export async function fetchReviewText({path,query,fetchImpl=fetch}) {
  if(typeof path!=='string'||!path.startsWith('/sv/vinlocus/')||path.includes('..')||!query) throw new Error('Recensionens källreferens saknas.');
  for(let offset=0;offset<500;offset+=50) {
    const response=await fetchImpl('https://www.munskankarna.se/umbraco/surface/winesearch/listwinebottles/',{
      method:'POST',signal:AbortSignal.timeout(20000),headers:{'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8','X-Requested-With':'XMLHttpRequest'},
      body:new URLSearchParams({query,pageIndex:String(offset),pageSize:'50',isAdvancedSearch:'true',pointsMin:'0',priceMin:'0',isTypical:'false',canBeStored:'false'})});
    if(!response.ok) throw new Error('Vinlocus kunde inte nås just nu.');
    const data=await response.json();
    if(!Array.isArray(data.result)||!Number.isInteger(data.total)) throw new Error('Vinlocus gav ett oväntat svar.');
    const review=data.result.find(r=>r.wineBottleUrl===path);
    if(review) {
      const text=typeof review.wineBottleRateText==='string'?review.wineBottleRateText.trim():'';
      if(!text) throw new Error('Recensionstext saknas för den här bedömningen.');
      return {text:text.slice(0,12000),name:review.wineBottleName,url:'https://www.munskankarna.se'+path,fetchedAt:new Date().toISOString()};
    }
    if(!data.result.length||offset+data.result.length>=data.total)break;
  }
  throw new Error('Den matchade recensionen hittades inte. Läs den hos Vinlocus.');
}

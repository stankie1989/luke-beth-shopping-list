(() => {
 const ukDate=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/London",year:"numeric",month:"2-digit",day:"2-digit"});
 const ukToday=(now=new Date())=>{
  const parts=Object.fromEntries(ukDate.formatToParts(now).map(({type,value})=>[type,value]));
  return [parts.year,parts.month,parts.day].join("-");
 };
 const civilToday=()=>new Date(ukToday()+"T12:00:00");
 const key=value=>String(value??"").normalize("NFC").trim().replace(/\s+/g," ").toLowerCase();
 const fractions={"½":"1/2","¼":"1/4","¾":"3/4","⅓":"1/3","⅔":"2/3","⅛":"1/8","⅜":"3/8","⅝":"5/8","⅞":"7/8"};
 const numberPattern=String.raw`(?:\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?|\.\d+)`;
 const units=String.raw`(?:kg|mg|g|ml|cl|dl|l|tbsp|tsp|tablespoons?|teaspoons?|cups?|litres?|grams?|kilograms?|millilitres?|ounces?|oz|pounds?|lb|cloves?|pinch(?:es)?|packs?|tins?)`;
 const normalizeFractions=value=>String(value??"").replace(/[½¼¾⅓⅔⅛⅜⅝⅞]/g,char=>" "+fractions[char]).trim();
 function measure(value){
  const match=normalizeFractions(value).match(new RegExp("^("+numberPattern+")\\s*("+units+")?$","i"));
  if(!match)return null;
  const parts=match[1].split(/\s+/);
  const amount=parts.reduce((sum,part)=>{
   const [numerator,denominator="1"]=part.split("/");
   return sum+Number(numerator)/Number(denominator);
  },0);
  return Number.isFinite(amount)&&amount>0?{amount,unit:match[2]||""}:null;
 }
 function uniqueIngredients(items){
  const seen=new Set();
  return items.filter(item=>{
   const id=JSON.stringify([key(item.name),key(item.quantity)]);
   if(!key(item.name)||seen.has(id))return false;
   seen.add(id);
   return true;
  });
 }
 function parseIngredients(raw){
  return uniqueIngredients(raw.split(/\r?\n/).map(line=>line.trim().replace(/^[•·]\s*/u,"")).filter(Boolean).map(line=>{
   const explicit=line.match(/^(.+?)\s+[x×]\s+(.+)$/i);
   if(/^\d+(?:\.\d+)?\s*[x×]\s*\d/i.test(line))return {name:line,quantity:""};
   if(explicit)return {name:explicit[1].trim(),quantity:explicit[2].trim()};
   const prefix=normalizeFractions(line).match(new RegExp("^("+numberPattern+")(?:\\s*("+units+"))?\\s+(.+)$","i"));
   if(prefix&&measure(prefix[1]+(prefix[2]||""))&&!/^(?:[-–—/]|to\b)/i.test(prefix[3])){
    return {name:prefix[3].replace(/^of\s+/i,""),quantity:[prefix[1],prefix[2]].filter(Boolean).join(" ")};
   }
   return {name:line,quantity:""};
  }));
 }
 function scaledQuantity(value,from,to){
  const parsed=measure(value);
  if(!parsed||!Number.isInteger(from)||!Number.isInteger(to)||from<1||to<1||from===to)return value;
  const scaled=parsed.amount*to/from;
  if(!Number.isFinite(scaled)||scaled<0.001||scaled>10000)return value;
  return [Number(scaled.toFixed(3)),parsed.unit].filter(Boolean).join(" ");
 }
 function shoppingIngredients(items,from,to){
  const result=new Map();
  for(const item of uniqueIngredients(items)){
   const quantity=scaledQuantity(String(item.quantity??""),from,to);
   const parsed=measure(quantity);
   const count=parsed&&!parsed.unit&&Number.isInteger(parsed.amount)&&parsed.amount<=10000;
   const name=(quantity&&!count?item.name+" ("+quantity+")":item.name).trim();
   const id=key(name);
   if(!result.has(id)||result.get(id).quantity<(count?parsed.amount:1)){
    result.set(id,{name,quantity:count?parsed.amount:1});
   }
  }
  return [...result.values()];
 }
 function safeURL(value){
  try{
   const url=new URL(value);
   return ["https:","http:"].includes(url.protocol)&&!url.username&&!url.password?url.href:null;
  }catch{return null;}
 }
 function sourceName(url){
  const host=new URL(url).hostname.toLowerCase().replace(/^www\./,"");
  if(["bbcgoodfood.com","goodfood.com"].includes(host))return "BBC Good Food";
  if(["slimmingworld.co.uk","slimmingworld.com"].includes(host))return "Slimming World";
  return host;
 }
 function importRecipe(source,raw,manualTitle,manualServings){
  const url=safeURL(source);
  if(!url)throw new Error("Enter a valid original recipe link.");
  if(!raw.trim()||raw.length>50000)throw new Error("Paste up to 50,000 characters of recipe data or ingredients.");
  let recipe=null;
  if(/^[\s]*[{\[]/.test(raw)){
   const queue=[JSON.parse(raw)];
   while(queue.length){
    const value=queue.shift();
    if(Array.isArray(value)){queue.push(...value);continue;}
    if(!value||typeof value!=="object")continue;
    if([value["@type"]].flat().some(type=>typeof type==="string"&&/(?:^|\/)Recipe$/.test(type))){recipe=value;break;}
    if(value["@graph"])queue.push(value["@graph"]);
   }
   if(!recipe)throw new Error("No Recipe data was found. You can paste the ingredient lines instead.");
  }
  const servingsText=String(manualServings||[recipe?.recipeYield].flat().find(value=>value!=null)||"");
  const servingsMatch=servingsText.trim().match(/^(?:serves\s+)?(\d{1,2})(?:\s+(?:servings?|people|portions?))?$/i);
  const servings=servingsMatch&&Number(servingsMatch[1])>0?Number(servingsMatch[1]):null;
  const text=recipe?recipe.recipeIngredient:raw.split(/\r?\n/);
  if(!Array.isArray(text))throw new Error("Recipe ingredients were missing.");
  const ingredients=parseIngredients(text.filter(value=>typeof value==="string").join("\n"));
  const name=String(manualTitle||recipe?.name||"").trim().slice(0,90);
  if(!name||!ingredients.length||ingredients.length>100)throw new Error("Enter a recipe name and between 1 and 100 ingredient lines.");
  const steps=[];
  const flatten=value=>{
   for(const step of [value].flat()){
    if(typeof step==="string")steps.push(step);
    else if(typeof step?.text==="string")steps.push(step.text);
    else if(step?.itemListElement)flatten(step.itemListElement);
   }
  };
  flatten(recipe?.recipeInstructions);
  const photo=[recipe?.image].flat().map(value=>typeof value==="string"?value:value?.url||value?.contentUrl).find(Boolean);
  let image=null;
  if(photo)try{const candidate=new URL(photo,url);if(candidate.protocol==="https:"&&!candidate.username&&!candidate.password)image=candidate.href;}catch{}
  return {name,ingredients,servings,url,image,source:sourceName(url),instructions:steps.join("\n").slice(0,10000),steps};
 }
 function orderMessages(a,b){
  const left=String(a.created_at),right=String(b.created_at);
  const ms=new Date(left)-new Date(right);
  // Preserve fractional precision when two Postgres timestamps fall in the same millisecond.
  const fraction=value=>(value.match(/\.(\d+)/)?.[1]||"").padEnd(9,"0");
  const time=ms||fraction(left).localeCompare(fraction(right));
  if(time)return time;
  const x=String(a.id),y=String(b.id);
  if(/^\d+$/.test(x)&&/^\d+$/.test(y))return x.length-y.length||x.localeCompare(y);
  return x.localeCompare(y);
 }
 const mergeMessages=(previous,incoming)=>[...new Map([...previous,...incoming].map(row=>[String(row.id),row])).values()].sort(orderMessages);
 function orderedStoreCategories(order,categories){
  return [...new Set([...(order||[]).filter(name=>categories.includes(name)),...categories])];
 }
 globalThis.shoppingCore={ukToday,civilToday,key,measure,parseIngredients,uniqueIngredients,scaledQuantity,shoppingIngredients,safeURL,importRecipe,mergeMessages,orderedStoreCategories};
})();

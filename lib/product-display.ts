const styles:Record<string,string>={'jägermeister':'Jägermeister',"l'ostal":"L'Ostal",'st-germain':'St-Germain','mcguinness':'McGuinness','iichiko':'iichiko'};
/** Format unstyled input; retain deliberate mixed capitalization and known brand spelling. */
export function displayText(value:string|null|undefined,known:string[]=[]):string|null{
 if(value==null)return null;const clean=value.trim().replace(/\s+/g,' ');if(!clean)return null;
 const preferred=known.find(x=>x.trim().toLocaleLowerCase()===clean.toLocaleLowerCase());
 if(preferred)return preferred;
 return clean.split(/(\s+|[-–])/u).map(word=>{
  const special=styles[word.toLocaleLowerCase()];if(special)return special;
  if(word!==word.toLocaleLowerCase()&&word!==word.toLocaleUpperCase())return word;
  const lower=word.toLocaleLowerCase();
  return lower.replace(/^\p{L}/u,m=>m.toLocaleUpperCase()).replace(/^(\p{L}['’])(\p{L})/u,(_m,prefix,letter)=>prefix+letter.toLocaleUpperCase());
 }).join('');
}
export function formatProductFields<T extends {name:string|null;brand:string|null;category:string|null}>(value:T):T{
 return {...value,name:displayText(value.name),brand:displayText(value.brand),category:displayText(value.category)};
}

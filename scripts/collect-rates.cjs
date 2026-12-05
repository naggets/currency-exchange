// Research collector: public pages only, no Telegram login or bot messages.
const fs=require('node:fs/promises');
const path=require('node:path');
const sharp=require('sharp');
const {createWorker}=require('tesseract.js');
const {parseBakai}=require('./bakai-source.cjs');
const {POSTANSKA_FEED,parsePostanska}=require('./postanska-source.cjs');
const {lookup}=require('./rate-sources.js');
const VISA_URL='https://www.kylc.com/huilv/i-visa/usd/rsd.html';
const CURSO_URL='https://t.me/s/CursoUz';
async function read(url,binary=false){
 for(let attempt=0;attempt<3;attempt++){
  try{
   const r=await fetch(url,{signal:AbortSignal.timeout(25000)});
   if(!r.ok)throw Error(`HTTP ${r.status}: ${new URL(url).hostname}`);
   return binary?Buffer.from(await r.arrayBuffer()):await r.text();
  }catch(error){if(attempt===2)throw error;await new Promise(resolve=>setTimeout(resolve,1000*(attempt+1)));}
 }
}
function parseVisa(html,fetchedAt,currency='RSD'){
 if(!/^[A-Z]{3}$/.test(currency)||!/<title>VISA美元卡的/.test(html)||!html.includes('>USD -')||!html.includes(`>${currency} -`))throw Error('Unexpected Visa pair');
 const rate=Number(html.match(/class="card-brand-current-rate">([\d.]+)</)?.[1]);
 const date=html.match(/class="card-brand-rate-date">\((\d+)月(\d+)日\)/);
 if(!Number.isFinite(rate)||rate<=0||!date)throw Error('Missing Visa quote/date');
 const now=new Date(fetchedAt); let year=now.getUTCFullYear();
 let sourceDate=`${year}-${date[1].padStart(2,'0')}-${date[2].padStart(2,'0')}`;
 if(!Number.isFinite(Date.parse(sourceDate)))throw Error('Invalid Visa quote date');
 if(Date.parse(sourceDate)>now.getTime()+86400000)sourceDate=`${--year}-${date[1].padStart(2,'0')}-${date[2].padStart(2,'0')}`;
 if(now.getTime()-Date.parse(sourceDate)>3*86400000)throw Error('Visa mirror quote is stale');
 return {source:'visa',from:'USD',to:currency,rate:1/rate,available:true,fetchedAt,sourceDate,
  sourceUrl:`https://www.kylc.com/huilv/i-visa/usd/${currency.toLowerCase()}.html`,publisher:'Kylc (сторонняя копия Visa)',rawUsdPerUnit:rate,precisionDecimals:8,
  note:`Доступный расход в ${currency} для карты USD. Исходная котировка: расход ${currency} → списание USD. Копия округлена до 8 знаков; банковская комиссия не включена.`};
}
async function collectVisa(fetchedAt){
 const seed=await read(VISA_URL);
 const currencies=[...new Set(['rsd',...Array.from(seed.matchAll(/\/huilv\/i-visa\/usd\/([a-z]{3})\.html/g),m=>m[1])])];
 const quotes=[],failed=[],errors={};let next=0;
 async function run(){while(next<currencies.length){const currency=currencies[next++];try{
  const html=currency==='rsd'?seed:await read(`https://www.kylc.com/huilv/i-visa/usd/${currency}.html`);
  quotes.push(parseVisa(html,fetchedAt,currency.toUpperCase()));
 }catch(e){failed.push(currency.toUpperCase());errors[currency.toUpperCase()]=e.message;}
 await new Promise(resolve=>setTimeout(resolve,150));}}
 await Promise.all([run(),run()]);
 if(!quotes.length)throw Error('No fresh Visa quotes');
 return {quotes,failed};
}
function latestAlbum(html,now){
 const posts=[...html.matchAll(/data-post="CursoUz\/(\d+)"/g)];
 if(!posts.length)throw Error('No public album');
 const candidates=[];
 for(let i=0;i<posts.length;i++){
  const album=html.slice(posts[i].index,posts[i+1]?.index??html.length);
  const sourceUpdatedAt=album.match(/datetime="([^"]+)"/)?.[1];
  const age=Date.parse(now)-Date.parse(sourceUpdatedAt);
  if(!Number.isFinite(age)||age< -300000||age>36*3600000)continue;
  const images=[...album.matchAll(/background-image:url\('([^']+)'\)/g)].map(m=>m[1]).filter(u=>u.startsWith('https://cdn'));
  if(images.length===9)candidates.push({postId:posts[i][1],sourceUpdatedAt,images});
 }
 candidates.sort((a,b)=>Date.parse(b.sourceUpdatedAt)-Date.parse(a.sourceUpdatedAt)||Number(b.postId)-Number(a.postId));
 if(!candidates.length)throw Error('Public album is missing or stale, or table layout changed: expected 9 images');
 return candidates[0];
}
function tableRows(pixels,width,height,channels){
 const rows=[];let start=null;
 for(let y=240;y<height;y++){
  let white=0,total=0;
  for(let x=18;x<width-18;x++){const p=(y*width+x)*channels;if(pixels[p]>220&&pixels[p+1]>220&&pixels[p+2]>220)white++;total++;}
  const inside=white/total>0.30;
  if(inside&&start===null)start=y;
  if((!inside||y===height-1)&&start!==null){const end=inside?y+1:y;if(end-start>=18)rows.push({top:start,height:end-start});start=null;}
 }
 return rows;
}
async function collectCurso(html,fetchedAt){
 const album=latestAlbum(html,fetchedAt);
 const downloads=await Promise.allSettled(album.images.map(url=>read(url,true)));
 const images=downloads.map(result=>result.status==='fulfilled'?result.value:null);
 const worker=await createWorker('eng+rus',1,{cachePath:path.join(__dirname,'../.cache/ocr')});
 const candidates={unired:[],multi:[]}; const evidence=[];
 try{
  for(let i=0;i<images.length;i++){
   if(!images[i])continue;
   const meta=await sharp(images[i]).metadata();
   if(meta.width!==400||meta.height<400)throw Error('Unexpected image dimensions');
   const header=await sharp(images[i]).extract({left:0,top:0,width:400,height:115}).resize({width:1600}).png().toBuffer();
   await worker.setParameters({tessedit_pageseg_mode:'6'});
   const {data:heading}=await worker.recognize(header);
   const pair=/RUB/.test(heading.text)&&/KGS/.test(heading.text)?'KGS':/RUB/.test(heading.text)&&/USD/.test(heading.text)?'USD':null;
   if(!pair)continue;
   const printedDate=heading.text.match(/(\d{2})\.(\d{2})\.(\d{4})/);
   if(!printedDate||`${printedDate[3]}-${printedDate[2]}-${printedDate[1]}`!==album.sourceUpdatedAt.slice(0,10))throw Error('Image date does not match publication date');
   await worker.setParameters({tessedit_pageseg_mode:'7'});
   const rows=[];
   const {data:pixels,info}=await sharp(images[i]).removeAlpha().raw().toBuffer({resolveWithObject:true});
   for(const band of tableRows(pixels,info.width,info.height,info.channels)){
    const recognize=async(left,width)=>{
     const buffer=await sharp(images[i]).extract({left,top:band.top+5,width,height:band.height-10}).resize({width:width*4}).extend({top:20,bottom:20,left:20,right:20,background:'white'}).png().toBuffer();
     return (await worker.recognize(buffer)).data;
    };
    const data=await recognize(20,360);
    const text=data.text.trim();rows.push({text,confidence:data.confidence,...band});
    if(pair==='USD'){
     // A wrapped label changes every subsequent row position. Read the detected
     // band and validate the plain Unired label separately from its numeric cell.
     const name=await recognize(20,290);
     if(name.text.trim()==='Unired'&&name.confidence>=75){
      const value=await recognize(315,50);
      const number=value.text.trim();
      if(value.confidence>=75&&/^\d+\.\d{2}$/.test(number))candidates.unired.push(Number(number));
     }
    }
    const multi=pair==='KGS'&&text.match(/^Мультитрансфер\s*\(Элкарт\)\s+(\d+\.\d{2})\s/);
    if(multi&&data.confidence>=80)candidates.multi.push(Number(multi[1]));
   }
   evidence.push({image:i+1,pair,header:heading.text.trim(),rows});
  }
 }finally{await worker.terminate();}

 return cursoQuotes(album,candidates,fetchedAt);
}
function cursoQuotes(album,candidates,fetchedAt){
 const quotes=[],failed={};
 for(const source of ['unired','multi']){
  const values=candidates[source];
  if(!values.length||!values.every(v=>Number.isFinite(v)&&v===values[0]&&v>0)){failed[source]=`Missing or conflicting ${source} OCR values`;continue;}
  quotes.push({source,from:'RUB',to:source==='unired'?'USD':'KGS',rate:source==='unired'?1/values[0]:values[0],available:true,fetchedAt,
   sourceUpdatedAt:album.sourceUpdatedAt,sourceUrl:`https://t.me/s/CursoUz/${album.postId}`,publisher:'Curso (публичная утренняя таблица)',
   note:source==='unired'?`Строка Unired: ${values[0]} RUB за USD. Не строка Unired (UniversalBank).`:'Строка Мультитрансфер (Элкарт). Совпадение с МТС ELQR подтверждено пользователем 04.10.2026: 1,03 KGS/RUB, без комиссии.'});
 }
 return {quotes,failed};
}
function retainPrevious(feed,previous){
 if(previous?.schemaVersion!==1)return feed;
 const key=q=>[q.source,q.from,q.to].join(':');
 const current=new Set(feed.quotes.map(key)),history=new Map();
 for(const quote of [...(previous.lastKnownQuotes||[]),...(previous.quotes||[])]){
  const age=Date.parse(feed.generatedAt)-Date.parse(quote.fetchedAt);
  if(!['visa','bakai','unired','multi','postanska'].includes(quote.source)||quote.available!==true||!Number.isFinite(quote.rate)||quote.rate<=0||!Number.isFinite(age)||age<0||age>7*86400000||current.has(key(quote)))continue;
  if(!history.has(key(quote))||Date.parse(history.get(key(quote)).fetchedAt)<Date.parse(quote.fetchedAt))history.set(key(quote),quote);
 }
 feed.lastKnownQuotes=[];
 for(const original of history.values()){
  const quote={...original,retained:true};
  if(lookup({schemaVersion:1,quotes:[quote]},quote.source,quote.from,quote.to,Date.parse(feed.generatedAt)).quote){
   feed.quotes.push(quote);
   const status=feed.providers[quote.source]||{};
   feed.providers[quote.source]={...status,status:'degraded',message:(status.message||'Обновление не удалось')+' · используется последний успешный курс с исходной датой.'};
  }else feed.lastKnownQuotes.push(quote);
 }
 return feed;
}
async function collect(){
 const feed={schemaVersion:1,generatedAt:new Date().toISOString(),providers:{},quotes:[]};
 let previous;
 try{previous=JSON.parse(await read('https://naggets.github.io/currency-exchange/data/rates.json'));}catch{try{previous=JSON.parse(await fs.readFile(path.join(__dirname,'../data/rates.json'),'utf8'));}catch{}}
 const outcomes=await Promise.allSettled([
  collectVisa(feed.generatedAt),
  read('https://bakai.kg/ru/').then(html=>parseBakai(html,feed.generatedAt)),
  read(CURSO_URL).then(html=>collectCurso(html,feed.generatedAt)),
  read(POSTANSKA_FEED).then(JSON.parse).then(data=>{
   const quotes=parsePostanska(data,feed.generatedAt);
   if(quotes.some(q=>!lookup({schemaVersion:1,quotes},q.source,q.from,q.to,Date.parse(feed.generatedAt)).quote)){
    throw Error('Poštanska: опубликованный курсовой список устарел или содержит неверную дату.');
   }
   return quotes;
  })
 ]);
 for(let i=0;i<outcomes.length;i++){
  const sources=[['visa'],['bakai'],['unired','multi'],['postanska']][i];const result=outcomes[i];
  if(i===3&&result.status==='fulfilled'){
   feed.quotes.push(...result.value);
   feed.providers.postanska={status:'ok',message:'Poštanska: официальный безналичный курс покупки'};
   continue;
  }
  if(result.status==='fulfilled'){
   feed.quotes.push(...(i===1?result.value:result.value.quotes));
   for(const source of sources)feed.providers[source]=i===2&&result.value.failed[source]?{status:'unavailable',message:result.value.failed[source]}:{status:'ok',message:source==='visa'?`Visa через Kylc: ${result.value.quotes.length} валют (8 знаков)`:source==='bakai'?'Официальный Бакай':'Публичная утренняя таблица Curso'};
   if(i===0){feed.providers.visa.unavailableCurrencies=result.value.failed;feed.providers.visa.errors=result.value.errors;}
  }else for(const source of sources)feed.providers[source]={status:'unavailable',message:result.reason.message};
 }
 retainPrevious(feed,previous);
 await fs.mkdir(path.join(__dirname,'../data'),{recursive:true});
 await fs.writeFile(path.join(__dirname,'../data/rates.json'),JSON.stringify(feed,null,2)+'\n');
 console.log(JSON.stringify({generatedAt:feed.generatedAt,providers:feed.providers,quoteCount:feed.quotes.length,jpy:feed.quotes.find(q=>q.to==='JPY')}));
 if(feed.quotes.length===0)process.exitCode=1;
}
if(require.main===module)fs.mkdir(path.join(__dirname,'../.cache/ocr'),{recursive:true}).then(()=>collect()).catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={parseVisa,latestAlbum,parseBakai,cursoQuotes,tableRows,retainPrevious};

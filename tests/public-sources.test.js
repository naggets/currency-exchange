const test=require('node:test');
const assert=require('node:assert/strict');
const {parseVisa,latestAlbum,cursoQuotes}=require('../scripts/collect-rates.cjs');
const {lookup}=require('../scripts/rate-sources');
const {parsePostanska}=require('../scripts/postanska-source.cjs');
const {convert}=require('../scripts/conversion');

test('Poštanska uses the non-cash buy column for both RSD pairs and rejects stale lists',()=>{
 const now='2026-12-05T10:00:00Z';
 const rows=[
  {Oznaka_valute:'USD',Vreme:'04.12.2026.',Klkup_kurs:105.5479,Srednji_kurs:108.8123,Prodajni_kurs:112.0767},
  {Oznaka_valute:'EUR',Vreme:'04.12.2026.',Klkup_kurs:115.2949,Minimalni_prodajni_kurs:117.1773}
 ];
 const payload={Kursna_lista:{Valuta:rows}};
 const feed={schemaVersion:1,quotes:parsePostanska(payload,now)};
 assert.equal(lookup(feed,'postanska','EUR','RSD',Date.parse(now)).quote.rate,115.2949);
 assert.equal(lookup(feed,'postanska','USD','RSD',Date.parse(now)).quote.rate,105.5479);
 const toEuro=lookup(feed,'postanska','RSD','EUR',Date.parse(now)).quote;
 assert.equal(toEuro.rate,1/115.2949);
 assert.equal(toEuro.sourceDate,'2026-12-04');
 const amounts=convert(1275,0,[1/85,105.5479,toEuro.rate]);
 assert.equal(amounts[2].toFixed(2),'1583.22');
 assert.equal(amounts[3].toFixed(2),'13.73');
 const old='2026-12-10T10:00:00Z';
 assert.ok(lookup({schemaVersion:1,quotes:parsePostanska(payload,old)},'postanska','EUR','RSD',Date.parse(old)).error);
 rows[1].Vreme='03.12.2026.';
 assert.throws(()=>parsePostanska(payload,now),/даты котировок/);
});
const visa='<title>VISA美元卡的塞尔维亚第纳尔汇率</title><a>USD - 美元卡</a><a>RSD - 塞尔维亚第纳尔</a><b class="card-brand-current-rate">0.00958957</b><span class="card-brand-rate-date">(10月04日)</span>';
test('Visa mirror validates the pair, date and original spending direction',()=>{
 const q=parseVisa(visa,'2026-10-04T10:00:00Z');
 assert.equal(q.from,'USD');assert.equal(q.to,'RSD');
 assert.equal(q.rawUsdPerUnit,0.00958957);
 assert.ok(Math.abs(q.rate/1.015-102.738915)<0.00004);
 assert.throws(()=>parseVisa(visa.replace('VISA美元卡的塞尔维亚第纳尔汇率','Wrong pair'),'2026-10-04T10:00:00Z'));
 assert.throws(()=>parseVisa(visa,'2026-10-10T10:00:00Z'),/stale/);
});
test('Visa supports JPY and rejects a mismatched spending currency',()=>{
 const html=visa.replaceAll('RSD','JPY').replace('0.00958957','0.00637104');
 const q=parseVisa(html,'2026-10-04T10:00:00Z','JPY');
 assert.equal(q.to,'JPY');assert.equal(q.rate,1/0.00637104);
 assert.throws(()=>parseVisa(html,'2026-10-04T10:00:00Z','RSD'),/pair/);
});
test('Downloading an old Curso publication never makes its quote fresh',()=>{
 const now=Date.parse('2026-10-04T10:00:00Z');
 const q={source:'multi',from:'RUB',to:'KGS',rate:1.03,available:true,fetchedAt:new Date(now).toISOString(),sourceUpdatedAt:'2026-10-04T05:00:00Z'};
 const feed={schemaVersion:1,quotes:[q]};
 assert.equal(lookup(feed,'multi','RUB','KGS',now).quote,q);
 q.sourceUpdatedAt='2026-10-02T05:00:00Z';
 assert.ok(lookup(feed,'multi','RUB','KGS',now).error);
});
test('Public album refuses old publications and changed image layout',()=>{
 const album='data-post="CursoUz/7076" '+Array.from({length:9},(_,i)=>`style="background-image:url('https://cdn4.telesco.pe/file/${i}.jpg')"`).join(' ')+' datetime="2026-10-04T05:02:36+00:00"';
 assert.equal(latestAlbum(album,'2026-10-04T10:00:00Z').images.length,9);
 assert.throws(()=>latestAlbum(album,'2026-10-07T10:00:00Z'),/stale/);
 assert.throws(()=>latestAlbum(album.replaceAll('https://cdn','https://unexpected'),'2026-10-04T10:00:00Z'),/layout/);
});

const cursoPost=(id,date,count=9)=>`data-post="CursoUz/${id}" `+Array.from({length:count},(_,i)=>`style="background-image:url('https://cdn4.telesco.pe/file/${id}-${i}.jpg')"`).join(' ')+` datetime="${date}"`;
test('Curso publishes ELQR independently when Unired is missing or conflicting',()=>{
 const album={postId:'7177',sourceUpdatedAt:'2026-10-15T05:03:03Z'};
 for(const unired of [[],[86.91,85.91],[NaN],[Infinity]]){
  const result=cursoQuotes(album,{unired,multi:[1.02]},'2026-10-15T10:00:00Z');
  assert.equal(result.quotes.length,1);assert.equal(result.quotes[0].source,'multi');
  assert.equal(result.quotes[0].rate,1.02);assert.ok(result.failed.unired);assert.equal(result.failed.multi,undefined);
 }
 const result=cursoQuotes(album,{unired:[86.91,86.91],multi:[]},'2026-10-15T10:00:00Z');
 assert.equal(result.quotes[0].rate,1/86.91);assert.ok(result.failed.multi);
});
test('Curso finds the table before text and image advertisements without mixing posts',()=>{
 const html=cursoPost(10,'2026-10-04T05:00:00Z')+cursoPost(11,'2026-10-04T08:00:00Z',1)+cursoPost(12,'2026-10-04T09:00:00Z',0);
 const album=latestAlbum(html,'2026-10-04T10:00:00Z');
 assert.equal(album.postId,'10');
 assert.equal(album.sourceUpdatedAt,'2026-10-04T05:00:00Z');
 assert.ok(album.images.every(url=>url.includes('/10-')));
});
test('Curso selects the newest table and never refreshes an old table using an advertisement date',()=>{
 const now='2026-10-04T10:00:00Z';
 assert.equal(latestAlbum(cursoPost(10,'2026-10-04T05:00:00Z')+cursoPost(11,'2026-10-04T07:00:00Z'),now).postId,'11');
 assert.throws(()=>latestAlbum(cursoPost(10,'2026-10-01T05:00:00Z')+cursoPost(11,'2026-10-04T09:00:00Z',1),now),/stale/);
 assert.throws(()=>latestAlbum(cursoPost(10,'2026-10-04T05:00:00Z',8)+cursoPost(11,'2026-10-04T09:00:00Z',1),now),/layout/);
});

const {tableRows}=require('../scripts/collect-rates.cjs');
test('Curso detects variable-height rows after wrapped labels',()=>{
 const width=400,height=430,channels=3,pixels=Buffer.alloc(width*height*channels,80);
 const bands=[{top:244,height:50},{top:302,height:32},{top:342,height:32}];
 for(const band of bands)for(let y=band.top;y<band.top+band.height;y++)for(let x=10;x<390;x++)for(let c=0;c<channels;c++)pixels[(y*width+x)*channels+c]=255;
 assert.deepEqual(tableRows(pixels,width,height,channels),bands);
});
test('Visa tolerates delayed collection with warning but keeps quote-date and download limits',()=>{
 const now=Date.parse('2026-11-15T12:00:00Z');
 const quote={source:'visa',from:'USD',to:'JPY',rate:150,available:true,fetchedAt:'2026-11-15T02:00:00Z',sourceDate:'2026-11-14'};
 const feed={schemaVersion:1,quotes:[quote]};
 assert.equal(lookup(feed,'visa','USD','JPY',now).quote,quote);
 assert.match(lookup(feed,'visa','USD','JPY',now).warning,/задерживается/);
 quote.fetchedAt='2026-11-14T11:00:00Z';assert.ok(lookup(feed,'visa','USD','JPY',now).error);
 quote.fetchedAt='2026-11-15T11:00:00Z';quote.sourceDate='2026-11-11';assert.ok(lookup(feed,'visa','USD','JPY',now).error);
 delete quote.sourceDate;assert.ok(lookup(feed,'visa','USD','JPY',now).error);
});

const {retainPrevious}=require('../scripts/collect-rates.cjs');
test('Failed updates retain a valid last quote without resetting its timestamps',()=>{
 const quote={source:'unired',from:'RUB',to:'USD',rate:1/84.9,available:true,fetchedAt:'2026-11-18T09:00:00Z',sourceUpdatedAt:'2026-11-18T05:00:00Z'};
 const feed={schemaVersion:1,generatedAt:'2026-11-19T06:00:00Z',providers:{unired:{status:'unavailable',message:'OCR failed'}},quotes:[]};
 retainPrevious(feed,{schemaVersion:1,quotes:[quote]});
 assert.equal(feed.quotes[0].fetchedAt,quote.fetchedAt);assert.equal(feed.quotes[0].sourceUpdatedAt,quote.sourceUpdatedAt);
 assert.equal(feed.providers.unired.status,'degraded');
 assert.match(lookup(feed,'unired','RUB','USD',Date.parse(feed.generatedAt)).warning,/ранее/);
 const next={schemaVersion:1,generatedAt:'2026-11-20T06:00:00Z',providers:{},quotes:[]};
 retainPrevious(next,feed);assert.equal(next.quotes.length,0);assert.equal(next.lastKnownQuotes.length,1);
 const result=lookup(next,'unired','RUB','USD',Date.parse(next.generatedAt));assert.ok(result.error);assert.equal(result.previousQuote.rate,quote.rate);assert.equal(result.quote,undefined);
});
test('Fresh quotes replace saved ones and retained history expires',()=>{
 const quote={source:'visa',from:'USD',to:'JPY',rate:150,available:true,fetchedAt:'2026-11-18T09:00:00Z',sourceDate:'2026-11-18'};
 const fresh={...quote,rate:151,fetchedAt:'2026-11-19T06:00:00Z'};
 const feed={schemaVersion:1,generatedAt:fresh.fetchedAt,providers:{visa:{status:'ok'}},quotes:[fresh]};
 retainPrevious(feed,{schemaVersion:1,quotes:[quote]});assert.deepEqual(feed.quotes,[fresh]);assert.equal(feed.providers.visa.status,'ok');
 const old={schemaVersion:1,generatedAt:'2026-11-27T06:00:00Z',providers:{},quotes:[]};retainPrevious(old,{schemaVersion:1,quotes:[quote]});assert.equal(old.quotes.length,0);assert.equal(old.lastKnownQuotes.length,0);
});

import { chromium } from 'playwright';
import http from 'node:http';
import assert from 'node:assert/strict';
import { cpSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { resolve, join } from 'node:path';
const root=resolve(import.meta.dirname,'../..'), dist=join(root,'dist-e2e');
rmSync(dist,{recursive:true,force:true});cpSync(join(root,'dist'),dist,{recursive:true});
const manifest=JSON.parse(readFileSync(join(dist,'manifest.json')));manifest.host_permissions=['<all_urls>'];writeFileSync(join(dist,'manifest.json'),JSON.stringify(manifest));
const server=http.createServer((req,res)=>{try{res.setHeader('Content-Type','text/html');res.end(readFileSync(join(root,'tests/fixtures',new URL(req.url,'http://test').pathname)));}catch{res.writeHead(404);res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let context;
try{
  context=await chromium.launchPersistentContext('',{headless:false,viewport:null,args:['--headless=new','--window-size=1280,900',`--disable-extensions-except=${dist}`,`--load-extension=${dist}`,'--disable-background-timer-throttling']});
  let [sw]=context.serviceWorkers();if(!sw)sw=await context.waitForEvent('serviceworker');
  sw.on('console',m=>{if(m.type()==='error')console.log('SW:',m.text());});
  const id=new URL(sw.url()).host;
  await new Promise(r=>setTimeout(r,700));
  for(const page of context.pages())if(page.url().includes('/welcome/'))await page.close();
  const relay=await context.newPage();await relay.goto(`chrome-extension://${id}/options/options.html`);
  async function capture(url, settings={}){
    await sw.evaluate(settings=>chrome.storage.local.set({settings}),settings);
    const page=await context.newPage();await page.goto(url);await page.waitForTimeout(url.includes('youtube.com') ? 6000 : 300);
    if(url.includes('youtube.com')) {
      const reject=page.getByRole('button',{name:'Reject all',exact:true});
      if(await reject.count()){await reject.first().click();await page.waitForTimeout(4000);}
      await page.evaluate(()=>document.querySelectorAll('video').forEach(v=>v.pause())); console.log('Live target:',page.url(),await page.title()); }
    url=page.url();
    const tabId=await sw.evaluate(async url=>(await chrome.tabs.query({})).find(t=>t.url===url).id,url);
    await sw.evaluate(id=>chrome.tabs.update(id,{active:true}),tabId);
    const next=context.waitForEvent('page',{timeout:90000});
    const started=Date.now();
    await relay.evaluate(tabId=>chrome.runtime.sendMessage({type:'CAPTURE_START',tabId,mode:'full'}),tabId);
    const preview=await next;
    await preview.waitForFunction(()=>document.getElementById('image')?.naturalHeight>0,null,{timeout:30000});
    return {page,preview,started};
  }
  async function coverage(preview){return preview.evaluate(()=>{
    const image=document.getElementById('image'),canvas=document.createElement('canvas');canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);
    const pixels=ctx.getImageData(10,0,1,canvas.height).data;let bad=0,transparent=0;
    for(let y=0;y<canvas.height;y++){if(pixels[y*4]!==24||pixels[y*4+1]!==64+y%127||pixels[y*4+2]!==96)bad++;if(pixels[y*4+3]!==255)transparent++;}
    return {w:canvas.width,h:canvas.height,bad,transparent,truncated:!document.getElementById('metaWarn').hidden};
  });}
  const base=`http://127.0.0.1:${server.address().port}`;
  if(!process.env.GFP_TEST_YOUTUBE_ONLY){
  const {page,preview,started}=await capture(`${base}/growing.html`);
  const measured=await coverage(preview);console.log('Delayed page:',measured);
  assert.equal(measured.h,5033);assert.equal(measured.bad,0);assert.equal(measured.transparent,0);assert.equal(measured.truncated,false);
  assert.equal(await page.evaluate(()=>scrollY),0);
  console.log('✓ Three delayed growth batches: every row continuous, exact colours, no transparent/white gaps');

  const capturedAt=await preview.evaluate(async()=>{
    const id=new URLSearchParams(location.search).get('id');
    const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('getfullpage');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
    return new Promise(resolve=>{const tx=db.transaction('results','readwrite'),store=tx.objectStore('results'),r=store.get(id);let original;r.onsuccess=()=>{const row=r.result;original=row.meta.capturedAt;row.meta.capturedAt='2001-02-03T12:34:56Z';store.put(row);};tx.oncomplete=()=>{db.close();resolve(original);};});
  });
  assert.ok(Date.parse(capturedAt)>=started-1000&&Date.parse(capturedAt)<started+3000);
  await preview.reload();await preview.waitForFunction(()=>document.getElementById('image')?.naturalHeight>0);
  await preview.click('#btnAnnotate');
  await preview.selectOption('#timestampPosition','top');
  assert.match(await preview.locator('#timestampTop').innerText(),/2001/);
  const top=await preview.locator('#timestampTop').boundingBox(),img=await preview.locator('#image').boundingBox();assert.ok(Math.abs(top.y+top.height-img.y)<1);
  assert.equal(await preview.locator('#canvasWrap canvas').evaluate(c=>c.height),5033);
  async function exportPNG(){
    const [download]=await Promise.all([preview.waitForEvent('download'),preview.click('#btnPng')]);
    const bytes=readFileSync(await download.path());
    return preview.evaluate(async data=>{
      const i=new Image();i.src=`data:image/png;base64,${data}`;await i.decode();const c=document.createElement('canvas');c.width=i.naturalWidth;c.height=i.naturalHeight;const ctx=c.getContext('2d');ctx.drawImage(i,0,0);
      const pixel=y=>[...ctx.getImageData(10,y,1,1).data];
      return {w:c.width,h:c.height,top:pixel(0),at60:pixel(60),bottom:pixel(c.height-1),beforeBand:pixel(c.height-61)};
    },bytes.toString('base64'));
  }
  let exported=await exportPNG();assert.equal(exported.h,5093);assert.deepEqual(exported.top,[241,245,249,255]);assert.deepEqual(exported.at60,[24,64,96,255]);
  await preview.selectOption('#timestampPosition','bottom');
  exported=await exportPNG();assert.equal(exported.h,5093);assert.deepEqual(exported.top,[24,64,96,255]);assert.deepEqual(exported.bottom,[241,245,249,255]);
  await preview.screenshot({path:'/private/tmp/getfullpage-timestamp.png'});
  await preview.selectOption('#timestampPosition','none');assert.equal((await exportPNG()).h,5033);
  console.log('✓ Timestamp uses capture time; top/bottom exports add 60px, preserve pixels, switch without stacking, and remove cleanly');

  const limited=await capture(`${base}/growing.html?forever`,{maxSlices:5});
  const limit=await coverage(limited.preview);console.log('Limited page:',limit);
  assert.equal(limit.bad,0);assert.equal(limit.transparent,0);assert.equal(limit.truncated,true);
  assert.ok(limit.h<await limited.page.evaluate(()=>document.documentElement.scrollHeight));
  console.log('✓ Infinite growth stops at slice cap with no blank tail');

  }
  if(process.env.GFP_TEST_YOUTUBE){
    const live=await capture('https://www.youtube.com/watch?v=YQGqLDVNqGw&list=RDzeA3uZ6eJng&index=12',{maxSlices:12});
    const info=await live.preview.evaluate(()=>{
      const i=document.getElementById('image'),c=document.createElement('canvas');c.width=i.naturalWidth;c.height=i.naturalHeight;
      const ctx=c.getContext('2d');ctx.drawImage(i,0,0);const data=ctx.getImageData(10,0,1,c.height).data;
      let transparentRows=0;for(let y=0;y<c.height;y++)if(data[y*4+3]!==255)transparentRows++;
      return {height:c.height,width:c.width,transparentRows};
    });
    assert.equal(info.transparentRows,0);
    console.log('YouTube capture:',info);await live.preview.screenshot({path:'/private/tmp/getfullpage-youtube.png'});
    await live.preview.locator('#stage').evaluate(e=>e.scrollTop=e.scrollHeight/2);
    await live.preview.screenshot({path:'/private/tmp/getfullpage-youtube-middle.png'});
  }
}finally{if(context)await context.close();server.close();}

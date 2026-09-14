/** Real Chromium tests. Test-only host grants replace the toolbar's activeTab gesture. */
import { chromium } from 'playwright';
import http from 'node:http';
import assert from 'node:assert/strict';
import { cpSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { resolve, join } from 'node:path';
const root = resolve(import.meta.dirname, '../..');
const dir = join(root, 'dist-e2e');
const server = http.createServer((req, res) => {
  try { res.setHeader('Content-Type', 'text/html'); res.end(readFileSync(join(root, 'tests/fixtures', new URL(req.url, 'http://test').pathname))); }
  catch { res.writeHead(404); res.end(); }
});
await new Promise(r => server.listen(0, r));
const port = server.address().port;
async function launch(hosts) {
  rmSync(dir, {recursive:true,force:true}); cpSync(join(root,'dist'),dir,{recursive:true});
  const manifest = JSON.parse(readFileSync(join(dir,'manifest.json')));
  assert.deepEqual(manifest.permissions, ['activeTab','scripting','storage','offscreen']);
  assert.equal(manifest.host_permissions, undefined);
  manifest.host_permissions = hosts;
  writeFileSync(join(dir,'manifest.json'), JSON.stringify(manifest));
  return chromium.launchPersistentContext('', { headless: false, viewport: null, args:['--headless=new','--window-size=1280,900',`--disable-extensions-except=${dir}`,`--load-extension=${dir}`,'--no-first-run','--disable-background-timer-throttling'] });
}
async function ready(context) {
  let [sw] = context.serviceWorkers(); if (!sw) sw = await context.waitForEvent('serviceworker');
  sw.on('console', m => { if (m.type()==='error') console.log('SW:', m.text()); });
  const id = new URL(sw.url()).host;
  // Wait for the actual first-install event, then close the welcome tab.
  await new Promise(r=>setTimeout(r,700));
  for (const p of context.pages()) if (p.url().includes('/welcome/')) await p.close();
  const relay = await context.newPage(); await relay.goto(`chrome-extension://${id}/options/options.html`);
  return {sw,id,relay};
}
async function trigger(context, state, page, mode='full') {
  const tabId = await state.sw.evaluate(async url => (await chrome.tabs.query({})).find(t=>t.url===url).id, page.url());
  await state.sw.evaluate(id => chrome.tabs.update(id,{active:true}), tabId);
  const next = context.waitForEvent('page', {timeout:60000});
  await state.relay.evaluate(({tabId,mode})=>chrome.runtime.sendMessage({type:'CAPTURE_START',tabId,mode}), {tabId,mode});
  return next;
}
let context;
try {
  // Detection with only the parent origin granted: inaccessible foreign content
  // must open the explanation, with an exact site request, before any capture.
  context = await launch(['http://127.0.0.1/*']);
  let state = await ready(context);
  let page = await context.newPage(); await page.goto(`http://127.0.0.1:${port}/iframe.html?cross`);
  let dialog = await trigger(context,state,page);
  await dialog.waitForURL('**/permissions/permissions.html?*');
  await dialog.waitForFunction(()=>!document.getElementById('allow').disabled);
  assert.match(await dialog.locator('#sites').innerText(), /http:\/\/localhost/);
  console.log('✓ Foreign iframe detected; requests only localhost, with no install-time host grant');
  await context.close();

  context = await launch(['<all_urls>']); state = await ready(context);
  const variants = process.env.GFP_TEST_CANCEL_ONLY ? [] : ['', '?srcdoc','?nested','?cross'];
  for (const variant of variants) {
    page = await context.newPage(); await page.goto(`http://127.0.0.1:${port}/iframe.html${variant}`);
    await page.waitForTimeout(250);
    // Pick the deepest document with our actual scroll height.
    let target;
    for (const f of page.frames()) if (await f.evaluate(()=>document.body?.scrollHeight===2491)) target=f;
    assert.ok(target, 'fixture content found');
    await target.evaluate(()=>scrollTo(0,123));
    const preview = await trigger(context,state,page);
    await preview.waitForURL('**/preview/preview.html?*');
    await preview.waitForFunction(()=>{const i=document.getElementById('image');return i?.complete&&i.naturalHeight>0},null,{timeout:30000});
    const sample = await preview.evaluate(()=>{
      const i=document.getElementById('image');const c=document.createElement('canvas');c.width=i.naturalWidth;c.height=i.naturalHeight;const ctx=c.getContext('2d');ctx.drawImage(i,0,0);
      const pixel=y=>[...ctx.getImageData(10,y,1,1).data].slice(0,3);
      return {w:i.naturalWidth,h:i.naturalHeight,top:pixel(10),bottom:pixel(i.naturalHeight-10),mid:pixel(1300)};
    });
    console.log(variant||'about:blank',sample);
    assert.equal(sample.w,900);assert.equal(sample.h,2491);assert.deepEqual(sample.top,[0,160,60]);assert.deepEqual(sample.bottom,[20,60,220]);assert.deepEqual(sample.mid,[255,255,255]);
    assert.equal(await target.evaluate(()=>scrollY),123);
    assert.equal(await target.locator('#getfullpage-freeze-style').count(),0);
    assert.equal(await page.locator('#hostOverlay').evaluate(el=>getComputedStyle(el).visibility), 'visible');
    console.log(`✓ ${variant||'about:blank'}: exact cropped dimensions, top/middle/bottom pixels, original scroll restored`);
    await preview.close(); await page.close();
  }
  page = await context.newPage(); await page.goto(`http://127.0.0.1:${port}/iframe.html?cross`);
  const cancelFrame = page.frames().find(f => f.url().includes('iframe-content'));
  await cancelFrame.evaluate(() => scrollTo(0, 321));
  const originalHostStyle = await page.locator('#hostOverlay').getAttribute('style');
  const cancelTabId = await state.sw.evaluate(async url => (await chrome.tabs.query({})).find(t=>t.url===url).id, page.url());
  await state.sw.evaluate(id=>chrome.tabs.update(id,{active:true}),cancelTabId);
  await state.relay.evaluate(tabId => new Promise(resolve => {
    const listener = message => {
      if (message.type === 'CAPTURE_PROGRESS' && message.progress.current === 1) {
        chrome.runtime.onMessage.removeListener(listener);
        chrome.runtime.sendMessage({ type: 'CAPTURE_CANCEL' }).then(resolve);
      }
    };
    chrome.runtime.onMessage.addListener(listener);
    chrome.runtime.sendMessage({ type: 'CAPTURE_START', tabId, mode: 'full' });
  }), cancelTabId);
  await cancelFrame.waitForFunction(()=>scrollY===321&&!document.getElementById('getfullpage-freeze-style'));
  assert.equal(await page.locator('#hostOverlay').getAttribute('style'),originalHostStyle);
  await page.waitForTimeout(250);
  console.log('✓ Cancellation restores iframe scroll, content styles, and host overlays');
  await page.close();
  page = await context.newPage(); await page.goto(`http://127.0.0.1:${port}/iframe-content.html`);
  await page.evaluate(()=>scrollTo(0,1100));
  const preview=await trigger(context,state,page,'viewport');
  await preview.waitForFunction(()=>document.getElementById('image')?.naturalHeight>0,null,{timeout:30000});
  assert.equal(await page.evaluate(()=>scrollY),1100);
  const area=await preview.evaluate(()=>{const i=document.getElementById('image');const c=document.createElement('canvas');c.width=i.naturalWidth;c.height=i.naturalHeight;const ctx=c.getContext('2d');ctx.drawImage(i,0,0);return {h:i.naturalHeight,p:[...ctx.getImageData(10,10,1,1).data].slice(0,3)}});
  assert.deepEqual(area.p,[255,255,255]);assert.ok(area.h<1000);
  console.log('✓ Visible area captures current scroll position');
  const welcome=await context.newPage(); await welcome.goto(`chrome-extension://${state.id}/welcome/welcome.html`);
  await welcome.screenshot({path:'/private/tmp/getfullpage-welcome.png',fullPage:true});
  await welcome.setViewportSize({width:390,height:844});
  assert.equal(await welcome.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  console.log('✓ Welcome page renders at desktop and mobile widths');
  if(process.env.GFP_TEST_STRIPO){
    page=await context.newPage();await page.goto('https://viewstripo.email/template/26ebf9f4-bdcb-4e57-ad14-81d4a534192b?hideHeader=true&tab=html&contentTheme=light');await page.waitForTimeout(3000);
    const expected=await page.frames()[1].evaluate(()=>document.documentElement.scrollHeight);
    const preview=await trigger(context,state,page);
    await preview.waitForFunction(()=>document.getElementById('image')?.naturalHeight>0,null,{timeout:30000});
    const size=await preview.locator('#image').evaluate(i=>({w:i.naturalWidth,h:i.naturalHeight}));
    console.log('Stripo live result:',size,'expected height:',expected);assert.equal(size.h,expected);
    await preview.screenshot({path:'/private/tmp/getfullpage-stripo.png',fullPage:true});
  }
} finally { if(context) await context.close(); server.close(); }

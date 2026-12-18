// Optional Playwright QA: node web/test/phone-shell-check.mjs
// Set CM_BROWSER=webkit to repeat on WebKit. No production traffic or real game data.
import assert from 'node:assert/strict';
import { chromium, webkit, devices } from 'playwright';
import { startDemoSite } from './demo-site.mjs';
const site = await startDemoSite({withLibrary:false});
const backend = process.env.CM_BROWSER === 'webkit' ? webkit : chromium;
const browser = await backend.launch(process.env.CM_CHROME_CHANNEL ? {channel:process.env.CM_CHROME_CHANNEL} : {});
try {
  for (const [name, opts] of [['portrait',{...devices['iPhone 15 Pro'],defaultBrowserType:undefined}],['landscape',{...devices['iPhone 15 Pro landscape'],defaultBrowserType:undefined}],['desktop',{viewport:{width:1200,height:800}}]]) {
    const p = await browser.newPage(opts);
    const faults=[];
    p.on('pageerror',e=>faults.push(e.message));
    await p.goto(site.BASE);
    await p.locator('#go').click({timeout:15000});
    if (await p.locator('#consent-no').isVisible()) await p.locator('#consent-no').click();
    await p.waitForFunction(()=>document.querySelector('#overlay').style.display==='none', null, {timeout:20000});
    assert.equal(await p.locator('#phone-nav').isVisible(), name !== 'desktop');
    if(name==='desktop'){console.log('PASS desktop dock hidden'); await p.close(); continue;}
    const skip = p.getByText('Skip the tour', {exact:true});
    if (await skip.isVisible()) await skip.tap();
    assert.equal(await p.locator('#settings-open').isVisible(),false);
    await p.locator('#phone-more').tap({timeout:5000});
    await p.locator('#phone-menu[open]').waitFor();
    await p.locator('#phone-menu').getByRole('button',{name:'Settings',exact:true}).tap();
    await p.locator('#account[open]').waitFor();
    await p.locator('#account-close').tap();
    await p.locator('#phone-saves').tap();
    await p.locator('#saves[open]').waitFor();
    await p.locator('#saves-close').tap();
    await p.locator('#phone-tactics').tap();
    await p.locator('#tactics-touch').waitFor();
    await p.waitForFunction(() => {
      const c = document.querySelector('#canvas').getBoundingClientRect();
      const d = document.querySelector('#tactics-touch').getBoundingClientRect();
      return c.width > 0 && (c.right <= d.left + 1 || c.bottom <= d.top + 1);
    });
    const b = await p.locator('#placement-move').boundingBox();
    const dock = await p.locator('#tactics-touch').boundingBox();
    const c = await p.locator('#canvas').boundingBox();
    assert.ok(b.width>=44&&b.height>=44, JSON.stringify({name,b}));
    assert.ok(c.x+c.width<=dock.x+1 || c.y+c.height<=dock.y+1, JSON.stringify({name,c,dock}));
    const a={x:Math.round(c.x+c.width*.4),y:Math.round(c.y+c.height*.4)}, z={x:Math.round(c.x+c.width*.62),y:Math.round(c.y+c.height*.66)};
    await p.evaluate(()=>{window.q=[];for (const t of ['mousedown','mouseup','mousemove']) document.querySelector('#canvas').addEventListener(t,e=>window.q.push([t,e.clientX,e.clientY,e.button,e.buttons]));});
    for (const [id,key] of [['move',0],['run',2]]) {
      await p.locator('#placement-'+id).tap();
      await p.touchscreen.tap(a.x,a.y);
      await p.locator('#placement-marker').waitFor();
      assert.equal(await p.evaluate(()=>window.q.filter(e=>e[0]==='mousedown').length),0);
      await p.touchscreen.tap(z.x,z.y);
      await p.waitForFunction(()=>window.q.some(e=>e[0]==='mouseup'));
      const f=await p.evaluate(()=>{let r=window.q; window.q=[];return r;});
      assert.ok(f.some(e=>e[0]==='mousedown'&&e[1]===a.x&&e[3]===key),JSON.stringify(f));
      assert.ok(f.some(e=>e[0]==='mouseup'&&e[1]===z.x&&e[3]===key),JSON.stringify(f));
    }
    await p.locator('#placement-move').tap();
    await p.touchscreen.tap(a.x,a.y);
    await p.locator('#placement-cancel').tap();
    assert.equal(await p.locator('#placement-marker').isVisible(),false);
    assert.equal(await p.evaluate(()=>window.q.some(e=>e[0]==='mousedown')),false);
    if (process.env.CM_SCREENSHOTS) await p.screenshot({path:`${process.env.CM_SCREENSHOTS}/phone-${name}.png`});
    assert.deepEqual(faults,[]);
    console.log('PASS', name,'44px controls, bottom/side navigation, menu, settings, saves, tactics, gestures and cancel');
    await p.close();
  }
} finally { await browser.close(); await site.close(); }

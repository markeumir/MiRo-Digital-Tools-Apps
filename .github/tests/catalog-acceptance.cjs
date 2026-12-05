'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {chromium}=require('playwright');
const baseline='0fa0879c444f3416cd35930240353318829e0ce2';
const host='http://127.0.0.1:8765';
let count=0;
function check(name,condition){assert.ok(condition,name);count++;console.log('PASS '+name)}
function tree(ref){return new Map(execFileSync('git',['ls-tree','-r',ref],{encoding:'utf8'}).trim().split('\n').map(l=>{let [m,p]=l.split('\t');return[p,m.split(' ')[2]]}))}
const old=tree(baseline), now=tree('HEAD');
for(const [path,sha] of old)if(path!=='site-index.html')check('baseline preserved '+path,now.get(path)===sha);
const docs=['miro-mytrip','miro-gta6-special-edition'];
const launches=['https://mytrip.markeumir.xyz/','https://gta6.markeumir.xyz/'];
const names=['MiRo MyTrip','MiRo GTA 6 Special Edition'];
const widths=[320,390,768,1024,1536];
async function visibleCards(p){return p.locator('#appGrid .card').evaluateAll(cards=>cards.filter(c=>getComputedStyle(c).display!=='none').map(c=>c.querySelector('h3').textContent))}
async function localTests(browser){
 for(const w of widths){
  const c=await browser.newContext({viewport:{width:w,height:w<768?844:960},reducedMotion:'reduce'});
  const p=await c.newPage();let errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  // Existing external assets are not required for local interaction tests; no traffic to third-party hosts.
  await p.route('**/*',r=>{let u=r.request().url();return u.startsWith(host)||u.startsWith('data:')?r.continue():r.abort()});
  await p.goto(host+'/',{waitUntil:'domcontentloaded'});
  await p.waitForURL('**/site-index.html');
  await p.waitForFunction(()=>document.querySelectorAll('#appGrid .card').length===13);
  check(w+' catalogue total and ordering',JSON.stringify((await visibleCards(p)).slice(0,2))===JSON.stringify(names)&&(await visibleCards(p)).length===13);
  check(w+' no catalogue horizontal overflow',await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  await p.locator('[data-filter=web]').click();
  let web=await visibleCards(p);
  check(w+' exact web filter',web.length===3&&names.every(n=>web.includes(n))&&web.some(n=>n.includes('BINGO')));
  await p.locator('#searchInput').fill('mytrip');
  check(w+' search within web filter',JSON.stringify(await visibleCards(p))===JSON.stringify([names[0]]));
  await p.locator('#searchInput').fill('no-match-catalogue-test-xyz');
  check(w+' empty search state',(await visibleCards(p)).length===0&&await p.locator('#noResults').isVisible());
  await p.locator('#searchInput').fill('');
  await p.locator('[data-filter=offplay]').click();
  check(w+' no web-only apps in Off-Play',!(await visibleCards(p)).some(n=>web.includes(n)));
  await p.locator('[data-filter=all]').click();
  check(w+' all restored',(await visibleCards(p)).length===13);
  await p.locator('#themeBtn').click();
  check(w+' light theme',await p.locator('html').getAttribute('data-theme')==='light');
  await p.reload({waitUntil:'domcontentloaded'});
  check(w+' persisted theme',await p.locator('html').getAttribute('data-theme')==='light');
  await p.locator('#themeBtn').click();
  check(w+' dark theme',await p.locator('html').getAttribute('data-theme')!=='light');
  for(let i=0;i<2;i++){
   const card=p.locator('#appGrid .card').nth(i);
   check(w+' '+names[i]+' launch href',await card.locator('a.btn.ext').first().getAttribute('href')===launches[i]);
   const shot=card.locator('[data-shot]');
   await shot.scrollIntoViewIfNeeded();
   await shot.evaluate(el=>el.decode());
   check(w+' '+names[i]+' screenshot asset',await shot.evaluate(el=>el.complete&&el.naturalWidth>0));
   check(w+' '+names[i]+' screenshot caption',(await card.innerText()).includes('isolated offline preview'));
   if(w===390){
    await shot.click();
    check(names[i]+' lightbox open',await p.locator('#lightbox.show').count()===1);
    await p.keyboard.press('Escape');
    check(names[i]+' lightbox close',await p.locator('#lightbox.show').count()===0);
   }
   const links=await card.locator('.links a').evaluateAll(a=>a.map(x=>[x.getAttribute('href'),x.getAttribute('rel')]));
   check(w+' '+names[i]+' all four docs',links.length===4&&links.every(x=>x[1]==='noopener')&&links.some(x=>x[0]==='privacy/'+docs[i]+'.html#delete-data')&&links.some(x=>x[0]==='guides/'+docs[i]+'.html#user-guide'));
   for(const [path,id] of [['privacy/'+docs[i]+'.html','delete-data'],['guides/'+docs[i]+'.html','user-guide']]){
    const q=await c.newPage();
    await q.route('**/*',r=>r.request().url().startsWith(host)?r.continue():r.abort());
    let res=await q.goto(host+'/'+path+'#'+id,{waitUntil:'domcontentloaded'});
    check(w+' '+path+' HTTP and anchor',res.status()===200&&await q.locator('#'+id).count()===1);
    check(w+' '+path+' no overflow',await q.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
    check(w+' '+path+' back navigation',await q.locator('nav a').getAttribute('href')==='../site-index.html');
    await q.close()
   }
  }
  if(w===390){
    let shot=p.locator('#appGrid .card:nth-child(n+3) [data-shot]').first();
    await shot.scrollIntoViewIfNeeded();
    await shot.click();
    check('legacy screenshot lightbox open',await p.locator('#lightbox.show').count()===1);
    await p.keyboard.press('Escape');
    check('legacy screenshot lightbox close',await p.locator('#lightbox.show').count()===0);
  }
  check(w+' no catalogue runtime errors',errors.length===0);
  await c.close();
 }
}
async function publicTests(browser){
 const failures=[];
 for(let i=0;i<2;i++){
  const c=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'});
  const p=await c.newPage();
  try {
  let res=await p.goto(launches[i],{waitUntil:'domcontentloaded',timeout:30000});
  console.log('PUBLIC_RESPONSE '+names[i]+' '+(res?res.status():'none')+' '+p.url());
  check(names[i]+' public HTTPS response',res&&res.ok()&&p.url().startsWith('https://'));
  if(i===0){
   check('MyTrip exact public build',await p.locator('meta[name="mytrip-build"]').getAttribute('content')==='1.1.3-rc1');
   await p.getByText('Create trip',{exact:true}).first().waitFor({state:'visible',timeout:30000});
   if(await p.locator('button[data-storage=warn]').isVisible()){await p.locator('button[data-storage=warn]').click();await p.locator('button[data-storage=decline]').click()}
   check('MyTrip actual initial dashboard',await p.getByText('Create trip',{exact:true}).first().isVisible());
   for(const lang of ['en','de','fil','ja','ko']){
     let q=await c.request.get(launches[i]+'mytrip-help-'+lang+'.html',{timeout:20000});
     check('MyTrip public guide '+lang,q.ok()&&/text\/html/i.test(q.headers()['content-type']||''));
   }
  }else{
   await p.locator('#moduleMenu').waitFor({state:'visible',timeout:30000});
   check('GTA v1.9 title and module menu',/v1\.9/i.test(await p.title())&&await p.locator('#moduleMenu').isVisible());
   check('GTA initial dashboard',await p.locator('#activeModuleLabel').textContent()==='Dashboard')
  }
  }catch(e){failures.push(names[i]+': '+e.message);console.error('PUBLIC_FAIL '+names[i]+' '+e.message)}finally{await c.close()}
 }
 if(failures.length)throw Error(failures.join('; '));
}
(async()=>{let b=await chromium.launch({headless:true});try{await localTests(b);console.log('LOCAL_BROWSER_PASS '+count);await publicTests(b);console.log('TOTAL_PASS '+count)}finally{await b.close()}})().catch(e=>{console.error('ACCEPTANCE_FAIL '+e.message);process.exit(1)});

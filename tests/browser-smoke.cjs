/* Synthetic-only browser smoke test; no user backup, no remote sync. */
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const root=process.cwd();
const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css','.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png','.svg':'image/svg+xml'};
const server=http.createServer((req,res)=>{
  const pathname=new URL(req.url,'http://127.0.0.1').pathname;
  const file=path.resolve(root,'.'+(pathname==='/'?'/index.html':pathname));
  if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);res.end();return}
  res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);
});
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({headless:true});
 try{
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2,locale:'it-IT',timezoneId:'Europe/Rome',reducedMotion:'reduce',serviceWorkers:'block'});
  await context.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():route.abort());
  const page=await context.newPage(),errors=[];
  await page.clock.setFixedTime(new Date('2027-01-15T12:00:00+01:00'));
  page.on('pageerror',err=>{errors.push(err.message);console.error('Browser error:',err.message)});
  page.on('dialog',d=>d.accept());
  const wait=()=>page.waitForSelector('#boot.hide',{state:'attached'});
  await page.goto(origin);await wait();
  await page.evaluate(async()=>{
    const now=new Date(),date=FinanceEngine.iso(now),cycle=FinanceEngine.cycleStart([{key:'salaryDay',value:10}],now);
    const month=cycle.slice(0,7);
    const weddingDate=FinanceEngine.iso(new Date(now.getFullYear()+1,now.getMonth(),15,12));
    await FinanceDB.importAll({version:1,stores:{
      accounts:[{id:1,name:'Test Banca',kind:'Conto corrente',balance:1000,order:1},{id:2,name:'Contanti',kind:'Contanti',balance:100,order:2}],
      budgets:[{id:1,name:'Benzina',targetBudget:100,spent:0}],
      commitments:[{id:1,name:'Servizio test',amount:20,dueDate:date,accountId:1,active:true,recurring:true,cadence:'Mensile'}],
      expectedIncomes:[],goals:[],liabilities:[],movements:[],
      settings:[{key:'primaryAccountId',value:1},{key:'salaryDay',value:10},{key:'salaryNet',value:900},{key:'activeBudgetCycle',value:cycle}],
      weddingProjects:[{id:'wedding-main',date:weddingDate,safetyBuffer:0,suppliers:[{id:'supplier',name:'Fornitore test',status:'agreed',grossTotal:40,installments:[{id:'advance',label:'Acconto',gross:40,plannedMy:20,paidByMe:0,due:date}]}],forecast:{incomes:{[month]:900},monthlyBase:100,reservePerMonth:0}}]
    }});
  });
  await page.reload();await wait();
  await page.locator('#spendValue').waitFor();
  assert.equal(await page.locator('#spendValue').textContent(),await page.evaluate(()=>new Intl.NumberFormat('it-IT',{style:'currency',currency:'EUR',useGrouping:'always',maximumFractionDigits:2}).format(1060)));
  assert.equal(await page.locator('.tabbar .tab').count(),4);
  const balance=()=>page.evaluate(async()=>Number((await FinanceDB.get('accounts',1)).balance));
  const cash=()=>page.evaluate(async()=>Number((await FinanceDB.get('accounts',2)).balance));
  const ledger=()=>page.evaluate(async()=>await FinanceDB.getAll('movements'));
  // Actual home actions, prefilled payment, and linked reversal.
  await page.locator('#homeActivityList [data-pay-commitment="1"]').click();
  await page.locator('#payForm button[type=submit]').click();
  await page.waitForFunction(async()=>Number((await FinanceDB.get('accounts',1)).balance)===980);
  await page.waitForSelector('#sheet[aria-hidden=true]',{state:'attached'});
  await page.locator('.tabbar [data-view=movements]').click();
  await page.locator('#movementList [data-movement]').first().click();
  await page.locator('#undoLinkedPayment').click();
  await page.waitForFunction(async()=>Number((await FinanceDB.get('accounts',1)).balance)===1000);
  await page.waitForSelector('#sheet[aria-hidden=true]',{state:'attached'});
  assert.equal((await ledger()).length,0);
  // Phrase, confirmation, immediate undo.
  await page.locator('.tabbar [data-view=today]').click();
  await page.locator('.home-quick-actions [data-quick-mode=expense]').click();
  await page.locator('#quickPhrase').fill('20 euro di benzina in contanti');
  await page.locator('#quickPhraseFill').click();
  assert.equal(await page.locator('#mvAmount').inputValue(),'20');
  assert.equal(await page.locator('#mvAccount').inputValue(),'2');
  await page.locator('#movementForm .primary-button').click();
  await page.waitForFunction(async()=>Number((await FinanceDB.get('accounts',2)).balance)===80);
  await page.locator('.toast-undo').click();
  await page.waitForFunction(async()=>Number((await FinanceDB.get('accounts',2)).balance)===100);
  assert.equal((await ledger()).length,0);
  // No change to financial reserve when snoozing.
  // Database commits precede asynchronous UI refresh; wait for its settled value.
  await page.waitForFunction(()=>document.querySelector('#spendValue').textContent===new Intl.NumberFormat('it-IT',{style:'currency',currency:'EUR',useGrouping:'always',maximumFractionDigits:2}).format(1060));
  const before=await page.locator('#spendValue').textContent();
  await page.locator('#homeActivityList [data-snooze-activity^="commitment:1:"]').click();
  await page.waitForFunction(()=>!document.querySelector('#homeActivityList [data-pay-commitment="1"]'));
  assert.equal(await page.locator('#spendValue').textContent(),before);
  // Wedding remains reachable and has correct selected main navigation.
  await page.locator('.tabbar [data-view=goals]').click();
  await page.locator('#goalWeddingShortcut').click();
  await page.locator('#weddingRoot .wedding-tabbar').waitFor();
  assert.equal(await page.locator('.tabbar [aria-current=page]').getAttribute('data-view'),'goals');
  await page.locator('#view-wedding [data-view=goals]').click();
  await page.locator('.tabbar [data-view=plan]').click();
  await page.locator('[data-open-salary-forecast]').click();
  await page.keyboard.press('Tab');await page.keyboard.press('Escape');
  await page.waitForSelector('#sheet[aria-hidden=true]',{state:'attached'});
  // Apply a private incremental file and verify no movements or account changes.
  const p={kind:'finanze-incremental-update',version:1,patchId:'browser-fixture',operations:[{type:'salary',month:'2090-01',expected:null,amount:1100}]};
  await page.locator('#incrementalFileInput').setInputFiles({name:'synthetic.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(p))});
  await page.locator('#incrementalApply').click();
  await page.waitForFunction(async()=>((await FinanceDB.get('settings','salaryForecastByMonth'))?.value||{})['2090-01']===1100);
  await page.waitForSelector('#sheet[aria-hidden=true]',{state:'attached'});
  assert.equal(await balance(),1000);assert.equal(await cash(),100);assert.equal((await ledger()).length,0);
  // Permanent navigation labels remain visible even in the compact scroll state.
  await page.evaluate(()=>document.querySelector('.tabbar').classList.add('compact'));
  assert.ok(await page.locator('.tabbar .tab span').evaluateAll(nodes=>nodes.every(n=>getComputedStyle(n).opacity==='1'&&n.getBoundingClientRect().height>0)));
  await page.evaluate(()=>document.querySelector('.tabbar').classList.remove('compact'));
  // Compact screens: each principal view must fit viewport horizontally.
  await page.setViewportSize({width:320,height:680});
  for(const name of ['today','movements','plan','goals']){
    await page.locator('.tabbar [data-view='+name+']').click();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'horizontal overflow '+name);
  }
  assert.deepEqual(errors,[],'uncaught browser errors');
  console.log('Mobile Chromium smoke: navigation, payment/undo, phrase entry, snooze, incremental import and keyboard OK');
 }finally{await browser.close();server.close()}
})().catch(err=>{console.error(err);server.close();process.exitCode=1});

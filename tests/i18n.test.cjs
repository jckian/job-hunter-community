const {test}=require('node:test'),assert=require('node:assert/strict');
const I=require('../i18n.js'),C=require('../core.js'),S=require('../scanner.js');
const after=(lang,fn)=>{const was=I.getLang();I.setLang(lang);try{return fn();}finally{I.setLang(was);}};

test('both languages carry exactly the same keys, with the same kind of value',()=>{
  const en=Object.keys(I.TABLE.en),zh=Object.keys(I.TABLE.zh);
  assert.deepEqual(en.filter(k=>!zh.includes(k)),[],'keys missing from zh');
  assert.deepEqual(zh.filter(k=>!en.includes(k)),[],'keys missing from en');
  for(const key of en){
    const a=I.TABLE.en[key],b=I.TABLE.zh[key];
    assert.equal(typeof a,typeof b,key+' is a different kind of value in each language');
    if(Array.isArray(a)){assert.ok(Array.isArray(b),key+' must be an array in both');assert.equal(a.length,b.length,key+' must be the same length');}
    if(typeof a==='function')assert.equal(a.length,b.length,key+' must take the same arguments');
    else if(typeof a==='string')assert.ok(a.length&&b.length,key+' must not be blank');
  }
});

test('a Chinese browser opens in Chinese, everyone else in English, and a stored choice wins',()=>{
  assert.equal(I.detect(undefined,'zh-TW'),'zh');
  assert.equal(I.detect(undefined,'ZH'),'zh');
  assert.equal(I.detect(undefined,'en-US'),'en');
  assert.equal(I.detect(undefined,undefined),'en');
  assert.equal(I.detect('zh','en-US'),'zh');
  assert.equal(I.detect('en','zh-TW'),'en');
  assert.equal(I.detect('klingon','zh-TW'),'zh','an unknown stored value is ignored');
  assert.equal(I.setLang('klingon'),'en','an unknown language falls back to English');
});

test('switching language changes labels but never the stored status keys',()=>{
  assert.deepEqual(I.STATUS_KEYS,['discovered','saved','applied','screening','interview','interview2','offer','rejected','withdrawn']);
  assert.equal(after('en',()=>C.statusLabel('offer')),'Offer');
  assert.notEqual(after('zh',()=>C.statusLabel('offer')),after('en',()=>C.statusLabel('offer')));
  const job={id:'1',company:'Acme',title:'Designer',status:'offer',appliedDate:'2026-01-02'};
  assert.equal(after('zh',()=>C.validateJob(job)).status,'offer','a record keeps the key, not the label');
  assert.deepEqual(after('zh',()=>C.validateJob(job)),after('en',()=>C.validateJob(job)));
});

test('validation and export text follow the current language',()=>{
  const message=lang=>after(lang,()=>{try{C.validateJob({id:'1'});}catch(e){return e.message;}});
  assert.equal(message('en'),I.TABLE.en.cx_job_fields);
  assert.equal(message('zh'),I.TABLE.zh.cx_job_fields);
  const head=lang=>after(lang,()=>C.csv([]).replace('﻿','').split('\r\n')[0]);
  assert.ok(head('en').startsWith('"Company"'));
  assert.notEqual(head('zh'),head('en'));
  assert.ok(after('en',()=>C.markdown(C.emptyPreferences())).startsWith('# Job preferences'));
});

test('filtering a job gives the same answer in either language',()=>{
  const source=S.sources({...C.emptyPreferences(),roles:'Software Engineer',scanCatalog:'custom',scanSources:'https://jobs.ashbyhq.com/example'}).list[0];
  const job=lang=>after(lang,()=>S.normalize({jobs:[{id:'1',title:'Software Engineer',location:'Taipei',workplaceType:'Remote',jobUrl:'https://jobs.ashbyhq.com/example/1',descriptionPlain:'Build with JavaScript'}]},source,'2026-01-01T00:00:00.000Z')[0]);
  const cases=[{},{locations:'Tokyo'},{workMode:'onsite'},{exclude:'Software'},{roles:'Chef'},{keywords:'JavaScript',roles:''}];
  for(const patch of cases){
    const prefs={...C.emptyPreferences(),roles:'Software Engineer',...patch};
    const en=after('en',()=>S.assess(job('en'),prefs)),zh=after('zh',()=>S.assess(job('zh'),prefs));
    assert.equal(en.eligible,zh.eligible,'eligibility differs for '+JSON.stringify(patch));
    assert.equal(en.score,zh.score,'score differs for '+JSON.stringify(patch));
    assert.equal(en.reasons.length,zh.reasons.length,'reason count differs for '+JSON.stringify(patch));
  }
});

test('a public source names itself in the current language and can be re-read by key',()=>{
  const list=lang=>after(lang,()=>S.sources({...C.emptyPreferences(),roles:'Designer'}).list);
  const pick=rows=>rows.find(s=>s.key==='remoteok:remote').label;
  assert.equal(pick(list('en')),I.TABLE.en.src_remoteok);
  assert.equal(pick(list('zh')),I.TABLE.zh.src_remoteok);
  assert.equal(after('zh',()=>S.labelFor('remoteok:remote')),I.TABLE.zh.src_remoteok);
  assert.equal(S.labelFor('greenhouse:stripe'),'Stripe','a company board keeps its own name');
  assert.equal(S.labelFor('greenhouse:not-a-default'),'','an unknown key has no built-in name');
});

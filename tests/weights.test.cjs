const {test}=require('node:test');
const assert=require('node:assert/strict');
const C=require('../core.js');
const S=require('../scanner.js');
const I=require('../i18n.js');
const job=(patch={})=>({id:'test-job',company:'Example Company',title:'Product Designer',url:'https://example.com/jobs/1',location:'Taipei',workMode:'hybrid',status:'discovered',appliedDate:'',followupDate:'',salary:'',description:'Figma and user research',notes:'',createdAt:C.now(),updatedAt:C.now(),source:'',sourceId:'',fetchedAt:'',postedAt:'',salaryMinimum:'',salaryMaximum:'',salaryCurrency:'',history:[],...patch});
const prefs=(patch={})=>({...C.emptyPreferences(),roles:'Designer',locations:'Tokyo',keywords:'Figma',workMode:'hybrid',...patch});
const weights=patch=>({...C.emptyWeights(),...patch});

test('default weights score every criterion equally, as before',()=>{
  assert.deepEqual(C.emptyWeights(),{roles:1,locations:1,keywords:1,workMode:1,companies:1,seniority:1});
  assert.equal(C.match(job(),prefs()).score,75,'one of four criteria misses');
  assert.equal(C.match(job(),prefs({locations:'Taipei'})).score,100);
  assert.equal(C.match(job(),C.emptyPreferences()).score,null,'nothing set, nothing to score');
});

test('a weight changes what a job scores, and 0 drops the criterion out of the score',()=>{
  assert.equal(C.match(job(),prefs({weights:weights({locations:3})})).score,50,'the missed criterion now counts three times');
  assert.equal(C.match(job(),prefs({weights:weights({roles:5})})).score,88,'the matched criterion now counts five times');
  assert.equal(C.match(job(),prefs({weights:weights({locations:0})})).score,100,'location is no longer scored');
  const ignored=C.match(job(),prefs({weights:weights({roles:0,locations:0,keywords:0,workMode:0})}));
  assert.equal(ignored.score,null,'with every weight at 0 there is no score at all');
  assert.ok(ignored.criteria.length,'the criteria are still reported, just unweighted');
  assert.equal(C.match(job(),prefs({exclude:'Product Designer',weights:weights({roles:5})})).score,0,'a deal breaker still wins');
});

test('the scoring criteria name themselves and carry their weight for display',()=>{
  const m=C.match(job(),prefs({companies:'Example',seniority:'Junior',weights:weights({locations:0,seniority:4})}));
  const byKey=Object.fromEntries(m.criteria.map(c=>[c.key,c]));
  assert.deepEqual(Object.keys(byKey).sort(),['companies','keywords','locations','roles','seniority','workMode']);
  assert.equal(byKey.roles.label,I.TABLE[I.getLang()].cr_title);
  assert.equal(byKey.seniority.weight,4);
  assert.equal(byKey.locations.weight,0);
  assert.equal(byKey.companies.ok,true);
  assert.equal(byKey.seniority.ok,false,'the title is not a junior role');
});

test('weights and the recommendation floor survive save, export and import',()=>{
  const p=C.validatePreferences({...prefs(),scoreMin:'70',weights:weights({keywords:5,workMode:0})});
  assert.deepEqual(p.weights,{roles:1,locations:1,keywords:5,workMode:0,companies:1,seniority:1});
  assert.equal(p.scoreMin,'70');
  assert.deepEqual(C.readPreferenceDocument(JSON.parse(JSON.stringify(C.preferenceDocument(p)))),p);
  const state={...C.emptyState(),preferences:p};
  assert.deepEqual(C.validateState(JSON.parse(JSON.stringify(state))),state);
  assert.match(C.markdown(p),/5/,'the readable export lists the weights');
  assert.ok(C.markdown(p).includes(I.TABLE[I.getLang()].md_weights));
});

test('a preference file written before weights existed still loads, with every weight at 1',()=>{
  const old={displayName:'',roles:'Designer',locations:'',workMode:'any',companies:'',seniority:'',salaryMin:'',currency:'',keywords:'',exclude:'',authorization:'',notes:'',scanSchedule:'auto',scanCatalog:'default',scanSources:''};
  const loaded=C.validatePreferences(old);
  assert.deepEqual(loaded.weights,C.emptyWeights());
  assert.equal(loaded.scoreMin,'');
  assert.equal(C.scoreFloor(loaded),0);
});

test('an out-of-range weight or floor is refused instead of silently ignored',()=>{
  for (const bad of [{roles:'6'},{roles:'-1'},{roles:'1.5'},{roles:'many'}]) assert.throws(()=>C.validatePreferences({...prefs(),weights:bad}),/0/);
  assert.throws(()=>C.validatePreferences({...prefs(),weights:'3'}));
  assert.throws(()=>C.validatePreferences({...prefs(),weights:[1,2]}));
  assert.throws(()=>C.validatePreferences({...prefs(),scoreMin:'101'}));
  assert.throws(()=>C.validatePreferences({...prefs(),scoreMin:'-5'}));
  assert.equal(C.validatePreferences({...prefs(),weights:{roles:'0'}}).weights.roles,0);
  assert.equal(C.validatePreferences({...prefs(),weights:{roles:3}}).weights.roles,3,'a number is accepted too');
});

test('the floor hides what scores below it and never hides what cannot be scored',()=>{
  const p=prefs({scoreMin:'80'});
  assert.equal(C.scoreFloor(p),80);
  assert.equal(C.recommended(75,p),false);
  assert.equal(C.recommended(80,p),true);
  assert.equal(C.recommended(null,p),true,'no score, no judgement');
  assert.equal(C.recommended(0,prefs()),true,'no floor set, nothing is hidden');
  assert.equal(C.scoreFloor({scoreMin:''}),0);
});

test('a scanned job is weighted the same way, and weights never change eligibility',()=>{
  const source=S.sources({...C.emptyPreferences(),roles:'Software Engineer',scanCatalog:'custom',scanSources:'https://jobs.ashbyhq.com/example'}).list[0];
  const scanned=S.normalize({jobs:[{id:'1',title:'Software Engineer',location:'Taipei',workplaceType:'Remote',jobUrl:'https://jobs.ashbyhq.com/example/1',descriptionPlain:'Build with JavaScript'}]},source,'2026-01-01T00:00:00.000Z')[0];
  const base={...C.emptyPreferences(),roles:'Software Engineer',keywords:'JavaScript',companies:'Stripe'};
  assert.equal(S.assess(scanned,base).score,67,'two of three criteria match');
  assert.equal(S.assess(scanned,{...base,weights:weights({companies:0})}).score,100,'the company preference is no longer scored');
  assert.equal(S.assess(scanned,{...base,weights:weights({companies:4})}).score,33);
  for (const w of [weights(),weights({companies:0}),weights({roles:5})]) {
    const m=S.assess(scanned,{...base,weights:w});
    assert.equal(m.eligible,true,'a weight must never decide whether a job qualifies');
    assert.equal(m.reasons.length,0);
  }
  const rejected=S.assess(scanned,{...base,locations:'Berlin',weights:weights({locations:0})});
  assert.equal(rejected.eligible,false,'an unweighted location still filters, because it is a requirement');
});

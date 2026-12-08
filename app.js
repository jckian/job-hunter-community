'use strict';
const C = JobCore, I = JobI18N;
// `tx`, not `t`: `t` is already a local in renderHeat.
const tx = (key, ...args) => I.t(key, ...args);
const $ = id => document.getElementById(id);
// A distinct key for every deployment path; never reads an older app's storage.
const storageKey = C.KEY + location.pathname.replace(/index\.html$/,'');
const themeKey = storageKey + ':theme', langKey = storageKey + ':lang';
let state=C.emptyState(), canWrite=true, preferenceHandle=null, fileAuthorized=false, fileBusy=false, importKind='';
let lastStoredRaw=null;
const esc = value => String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function notify(message) { $('message').textContent=message; $('message').hidden=false; clearTimeout(notify.timer); notify.timer=setTimeout(()=>$('message').hidden=true,6500); }
let warningState=null;
function warning(key, ...args) { warningState=key?[key,...args]:null; $('persistentWarning').textContent=key?tx(key,...args):''; $('persistentWarning').hidden=!key; }
try {
  const raw=localStorage.getItem(storageKey); lastStoredRaw=raw;
  if (raw) state=C.validateState(JSON.parse(raw));
  const probe=storageKey+':probe'; localStorage.setItem(probe,'1'); localStorage.removeItem(probe);
} catch (e) { canWrite=false; warning('warn_no_storage', e.message); }
function save(next) {
  try {
    if (!canWrite) throw new Error(tx('err_unsafe_write'));
    if (localStorage.getItem(storageKey)!==lastStoredRaw) throw new Error(tx('err_other_tab'));
    const valid=C.validateState(next), raw=JSON.stringify(valid);
    const preferencesChanged=JSON.stringify(valid.preferences)!==JSON.stringify(state.preferences)||valid.preferencesUpdatedAt!==state.preferencesUpdatedAt;
    localStorage.setItem(storageKey,raw); lastStoredRaw=raw; state=valid;
    if(preferencesChanged)Promise.resolve().then(()=>window.preferenceChanged?.());
    return true;
  } catch (e) { warning('warn_not_saved', e.message); notify(tx('msg_save_failed',e.message)); return false; }
}
window.addEventListener('storage',e=>{ if (e.key===storageKey) warning('warn_other_tab'); });
function displayTime(s) { const d=new Date(s); return Number.isFinite(d.getTime())?d.toLocaleString(tx('locale'),{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}):tx('time_unsaved'); }
function setTheme(theme) { document.documentElement.dataset.theme=theme; $('tLight').classList.toggle('on',theme==='light'); $('tDark').classList.toggle('on',theme==='dark'); try {localStorage.setItem(themeKey,theme);}catch{} }
let savedTheme; try {savedTheme=localStorage.getItem(themeKey);}catch{}
setTheme(savedTheme || (matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'));
$('tLight').onclick=()=>setTheme('light'); $('tDark').onclick=()=>setTheme('dark');
function switchTab(id) {
  if (!['find','save','log','stats','preferences','backup'].includes(id)) id='find';
  document.querySelectorAll('.view').forEach(el=>el.hidden=el.id!==id);
  document.querySelectorAll('nav button').forEach(el=>{el.classList.toggle('active',el.dataset.tab===id); if(el.dataset.tab===id)el.setAttribute('aria-current','page');else el.removeAttribute('aria-current');});
  if (location.hash!=='#'+id) history.replaceState(null,'','#'+id);
}
document.querySelectorAll('[data-tab]').forEach(el=>el.onclick=()=>switchTab(el.dataset.tab));
window.addEventListener('hashchange',()=>switchTab(location.hash.slice(1)));
// The form reads and writes weights as w_<key>; the stored shape stays an object.
function formPreferences(form) {
  const flat=Object.fromEntries(new FormData(form));
  return C.validatePreferences({...flat,weights:Object.fromEntries(C.WEIGHT_KEYS.map(key=>[key,flat['w_'+key]]))});
}
function populatePreferences() {
  for (const key of C.PREF_FIELDS) $('preferenceForm').elements.namedItem(key).value=state.preferences[key];
  const weights=C.validateWeights(state.preferences.weights);
  for (const key of C.WEIGHT_KEYS) $('preferenceForm').elements.namedItem('w_'+key).value=weights[key];
  $('preferenceSaved').textContent=state.preferencesUpdatedAt?tx('pf_saved_at',displayTime(state.preferencesUpdatedAt)):tx('pf_saved_never');
}
let ranked=true,logFilter='all';
// The label is a key, looked up when the row is drawn, so a language switch reaches it.
const logFilters={all:['log_all',()=>true],waiting:['log_waiting',j=>['applied','screening'].includes(j.status)],interview:['log_interview',j=>['interview','interview2'].includes(j.status)],offer:['log_offer',j=>j.status==='offer'],rejected:['log_rejected',j=>j.status==='rejected'],withdrawn:['log_withdrawn',j=>j.status==='withdrawn']};
function render() {
  const p=state.preferences,applied=state.jobs.filter(j=>j.appliedDate),saved=state.jobs.filter(j=>j.status==='saved');
  $('chipSave').textContent=saved.length||'';$('chipApps').textContent=applied.length?'('+applied.length+')':'';
  const role=C.tokens(p.roles)[0]||C.tokens(p.keywords)[0]||'',place=C.tokens(p.locations)[0]||'';
  const keyword=[role,p.workMode==='remote'?'remote':''].filter(Boolean).join(' '),q=[keyword,place].filter(Boolean).join(' ');
  const searches=[
    ['Glassdoor','https://www.glassdoor.com/Job/jobs.htm?'+new URLSearchParams({'sc.keyword':q})],
    ['Indeed','https://www.indeed.com/jobs?'+new URLSearchParams({q:keyword,l:place})],
    ['LinkedIn','https://www.linkedin.com/jobs/search/?'+new URLSearchParams({keywords:role,location:place,...(p.workMode==='remote'?{f_WT:'2'}:{})})],
    ['Google','https://www.google.com/search?'+new URLSearchParams({q:q?q+' jobs':'jobs'})]
  ];
  $('searchLinks').innerHTML=`<span class="small">${esc(tx('find_search_other'))}</span>`+searches.map(([name,url])=>`<a class="link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${name} ↗</a>`).join('')+`<span class="external-search-help small">${esc(tx('find_search_help'))}</span>`+(q?'':`<button class="link" id="setPreferenceLink">${esc(tx('find_set_pref'))}</button>`);
  if($('setPreferenceLink'))$('setPreferenceLink').onclick=()=>switchTab('preferences');
  $('saveHint').textContent=tx('save_hint',saved.length);
  $('saveRows').innerHTML=saved.map(jobRow).join('')||`<div class="empty"><b>${esc(tx('save_empty_t'))}</b><br>${esc(tx('save_empty_p'))}</div>`;
  $('backupStatus').textContent=state.lastBackupAt?tx('bk_status',displayTime(state.lastBackupAt)):tx('bk_status_never');
  renderJobs();renderLog();renderStats();renderHeat(applied.map(j=>({...j,applied_date:j.appliedDate})));
}
function assess(j) { return j.source?JobScanner.assess(j,state.preferences):C.match(j,state.preferences); }
function scoreTip(m) {
  if (m.excluded.length) return tx('row_excluded_tip',m.excluded.join(tx('list_sep')));
  const lines=(m.criteria||[]).filter(c=>c.weight).map(c=>tx('row_criterion',c.label,c.ok?'✓':'✗',c.weight));
  return [tx('row_score_tip'),...lines].join('\n');
}
function jobRow(j) {
  const m=assess(j),url=C.safeUrl(j.url);
  return `<div class="row jobrow"><div class="score" title="${esc(scoreTip(m))}">${m.score??'–'}</div><div class="sub">${esc(j.company)}</div><div class="big">${url?`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(j.title)}</a>`:esc(j.title)}</div><div class="tags">${esc(j.location||'—')}</div><div class="tags">${esc(C.statusLabel(j.status))}${j.source?`<small class="job-source">${esc(tx('row_source',j.source))}</small>`:''}</div><div class="rowbtns"><button class="act" data-edit="${esc(j.id)}">${esc(tx('row_edit'))}</button>${j.status==='discovered'?`<button class="act" data-move="${esc(j.id)}" data-status="saved">${esc(tx('row_to_apply'))}</button>`:''}${j.status==='saved'?`<button class="act" data-move="${esc(j.id)}" data-status="applied">${esc(tx('row_applied'))}</button><button class="x" data-move="${esc(j.id)}" data-status="discovered" title="${esc(tx('row_unsave_tip'))}">✕</button>`:''}</div></div>`;
}
function renderJobs() {
  const q=$('jobSearch').value.trim().toLocaleLowerCase(),floor=C.scoreFloor(state.preferences),scores=new Map();
  const jobs=[];let below=0;
  for (const j of state.jobs) {
    if (![j.company,j.title,j.location,j.notes].join(' ').toLocaleLowerCase().includes(q)) continue;
    const m=assess(j);scores.set(j.id,m.score??-1);
    // A scan result has to earn its place: it must still match, and clear the score you set.
    if (j.source && j.status==='discovered') {
      if (!JobScanner.assess(j,state.preferences).eligible) continue;
      if (!C.recommended(m.score,state.preferences)) { below++; continue; }
    }
    jobs.push(j);
  }
  jobs.sort((a,b)=>ranked?scores.get(b.id)-scores.get(a.id):b.updatedAt.localeCompare(a.updatedAt));
  $('rankJobs').textContent=tx(ranked?'find_rank_on':'find_rank_off');
  $('findCount').textContent=tx('find_count',jobs.length)+(below?tx('find_below',below,floor):'');
  $('jobRows').innerHTML=jobs.map(jobRow).join('')||`<div class="empty"><b>${esc(tx('find_empty_t'))}</b><br>${esc(tx('find_empty_p'))}</div>`;
}
function renderLog() {
  const applied=state.jobs.filter(j=>j.appliedDate),q=$('logSearch').value.toLocaleLowerCase();
  $('funnel').innerHTML=Object.entries(logFilters).map(([key,[label,test]])=>`<button class="stat f-${key}${logFilter===key?' on':''}" data-filter="${key}"><div class="n">${applied.filter(test).length}</div><div class="k">${esc(tx(label))}</div></button>`).join('');
  const jobs=applied.filter(logFilters[logFilter][1]).filter(j=>[j.company,j.title,j.notes].join(' ').toLocaleLowerCase().includes(q)).sort((a,b)=>b.appliedDate.localeCompare(a.appliedDate));
  $('appScope').textContent=tx('log_scope',tx(logFilter==='all'?'log_mine':logFilters[logFilter][0]),jobs.length);
  $('appRows').innerHTML=jobs.map(j=>`<div class="row approw"><div><input type="date" class="dateinput" aria-label="${esc(tx('log_date_al',j.company))}" data-date="${esc(j.id)}" value="${j.appliedDate}"></div><div class="sub">${esc(j.company)}</div><div class="big">${C.safeUrl(j.url)?`<a href="${esc(C.safeUrl(j.url))}" target="_blank" rel="noopener noreferrer">${esc(j.title)}</a>`:esc(j.title)}${j.followupDate?`<small class="followup">${esc(tx('log_followup',j.followupDate))}</small>`:''}</div><div class="tags">${esc(j.location||'—')}</div><div><select aria-label="${esc(tx('log_status_al',j.company))}" class="st-${j.status}" data-progress="${esc(j.id)}">${I.STATUS_KEYS.filter(key=>!['discovered','saved'].includes(key)).map(key=>`<option value="${key}" ${j.status===key?'selected':''}>${esc(C.statusLabel(key))}</option>`).join('')}</select></div><div class="acts"><button class="act" data-edit="${esc(j.id)}">${esc(tx('row_edit'))}</button></div></div>`).join('')||`<div class="empty"><b>${esc(tx('log_empty'))}</b></div>`;
}
function updateJob(id,change) {
  try{const job=state.jobs.find(j=>j.id===id);if(!job)return;const updated=change(job);if(save({...state,jobs:state.jobs.map(j=>j.id===id?updated:j)})){render();notify(tx('msg_updated'));}else render();}catch(e){notify(e.message);render();}
}
document.addEventListener('click',e=>{const move=e.target.closest('[data-move]'),filter=e.target.closest('[data-filter]');if(move)updateJob(move.dataset.move,j=>C.transition(j,move.dataset.status));if(filter){logFilter=logFilter===filter.dataset.filter?'all':filter.dataset.filter;renderLog();}});
document.addEventListener('change',e=>{if(e.target.dataset.progress)updateJob(e.target.dataset.progress,j=>C.transition(j,e.target.value));if(e.target.dataset.date)updateJob(e.target.dataset.date,j=>C.validateJob({...j,appliedDate:e.target.value,updatedAt:C.now()}));});
function renderStats() {
  const jobs=state.jobs.filter(j=>j.appliedDate),s=C.statistics(jobs);
  const totals=[[tx('stats_total'),s.applied,''],[tx('stats_responded'),s.responded,s.response_rate+'%'],[tx('stats_interview'),s.interview,s.interview_rate+'%'],[tx('stats_i2'),s.interview2,''],[tx('stats_offer'),s.offer,s.offer_rate+'%']];
  $('statTotals').innerHTML=totals.map(([k,n,sub])=>`<div class="stat flat"><div class="n">${n}</div><div class="k">${k} ${sub}</div></div>`).join('');
  const nodes=[{key:'total',label:tx('sk_total'),n:jobs.length,col:0}],links=[];
  const mapping={offer:'offer',interview2:'i2',interview:'i1',screening:'screening',applied:'waiting',rejected:'rej_resume',withdrawn:'silent'};
  for(const [status,label] of [['offer',tx('log_offer')],['interview2',tx('st_interview2')],['interview',tx('st_interview')],['screening',tx('st_screening')],['applied',tx('sk_waiting')],['rejected',tx('sk_rejected')],['withdrawn',tx('st_withdrawn')]]){
    const n=jobs.filter(j=>j.status===status).length;if(n){const key=mapping[status];nodes.push({key,label,n,col:1});links.push({source:'total',target:key,n});}
  }
  renderSankey({nodes,links});
  $('rates').innerHTML=jobs.length?[['title',tx('rate_title')],['company',tx('rate_company')],['location',tx('rate_location')]].map(([field,label])=>{
    const groups=new Map();for(const j of jobs){const key=j[field]||tx('rate_unstated');if(!groups.has(key))groups.set(key,[]);groups.get(key).push(j);}
    return `<div class="listhead"><b>${esc(label)}</b><span class="u-meta">${esc(tx('rate_formula'))}</span></div><div class="sheet"><div class="row head raterow"><div>${esc(label)}</div><div>${esc(tx('rate_applied'))}</div><div>${esc(tx('rate_replied'))}</div><div>${esc(tx('rate_interview'))}</div><div>${esc(tx('rate_rate'))}</div></div>${[...groups].sort((a,b)=>b[1].length-a[1].length).map(([key,rows])=>{const x=C.statistics(rows);return `<div class="row raterow${rows.length<8?' thin':''}"><div class="big">${esc(key)}</div><div>${x.applied}</div><div>${x.responded}</div><div>${x.interview}</div><div class="barwrap"><span class="bar wide"><i style="width:${x.interview_rate}%"></i></span>${x.interview_rate}%</div></div>`;}).join('')}</div>`;
  }).join(''):`<div class="empty">${esc(tx('rate_empty'))}</div>`;
  $('reads').innerHTML=`<li>${tx('reads_1',s.applied,s.responded,s.interview,s.offer)}</li><li>${esc(tx('reads_2'))}</li>`;
}

document.addEventListener('click',e=>{const button=e.target.closest('[data-edit]');if(button)editJob(button.dataset.edit);});
$('jobSearch').oninput=renderJobs; $('logSearch').oninput=renderLog; $('rankJobs').onclick=()=>{ranked=!ranked;renderJobs();};
function editJob(id='',initialStatus='discovered') {
  const job=state.jobs.find(j=>j.id===id),form=$('jobForm'); form.reset();
  for(const key of C.JOB_FIELDS) if(form.elements.namedItem(key)) form.elements.namedItem(key).value=job?.[key] || (key==='status'?initialStatus:key==='workMode'?'unknown':'');
  $('jobDialogTitle').dataset.i18n=job?'dlg_edit':'dlg_new';
  $('jobDialogTitle').textContent=tx($('jobDialogTitle').dataset.i18n);$('deleteJob').hidden=!job;
  $('jobHistory').innerHTML=job?.history.length?`<details><summary>${esc(tx('dlg_history'))}</summary><ul>`+job.history.map(h=>`<li>${esc(displayTime(h.at))} · ${esc(C.statusLabel(h.status))}</li>`).join('')+'</ul></details>':'';
  $('jobDialog').showModal();
}
$('addJob').onclick=()=>editJob();
$('addSaved').onclick=()=>editJob('','saved');
$('addApplied').onclick=()=>{editJob('','applied');$('jobForm').elements.appliedDate.value=C.today();};
$('saveUrlButton').onclick=()=>{const url=$('saveUrl').value.trim();if(!C.safeUrl(url)){notify(tx('msg_bad_url'));return;}editJob('','saved');$('jobForm').elements.url.value=url;};
$('saveUrl').onkeydown=e=>{if(e.key==='Enter')$('saveUrlButton').click();};
$('closeJob').onclick=()=>$('jobDialog').close();
$('jobStatus').onchange=()=>{const el=$('jobForm').elements.appliedDate;if(!el.value && !['discovered','saved','withdrawn'].includes($('jobStatus').value))el.value=C.today();};
$('jobForm').onsubmit=e=>{
  e.preventDefault();
  try{
    const data=Object.fromEntries(new FormData(e.target)),old=state.jobs.find(j=>j.id===data.id),time=C.now();
    if(['discovered','saved'].includes(data.status)) data.appliedDate='';
    if(!data.company.trim()||!data.title.trim())throw new Error(tx('err_required_fields'));
    const url=C.safeUrl(data.url); if(data.url&&!url)throw new Error(tx('err_bad_url'));
    const duplicate=state.jobs.find(j=>j.id!==data.id&&((url&&j.url===url)||(!url&&j.company.toLocaleLowerCase()===data.company.trim().toLocaleLowerCase()&&j.title.toLocaleLowerCase()===data.title.trim().toLocaleLowerCase())));
    if(duplicate&&!confirm(tx('ask_duplicate')))return;
    const history=[...(old?.history||[])]; if(!old||old.status!==data.status)history.push({status:data.status,at:time});
    const id=old?.id||(crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+Math.random().toString(36).slice(2));
    const job=C.validateJob({...old,...data,url,id,createdAt:old?.createdAt||time,updatedAt:time,history});
    if(save({...state,jobs:[...state.jobs.filter(j=>j.id!==id),job]})){ $('jobDialog').close();render();notify(tx('msg_saved_record')); }
  }catch(error){notify(error.message);}
};
$('deleteJob').onclick=()=>{const id=$('jobForm').elements.id.value;if(confirm(tx('ask_delete'))&&save({...state,jobs:state.jobs.filter(j=>j.id!==id)})){$('jobDialog').close();render();notify(tx('msg_deleted'));}};

function download(name,content,type='application/json') {
  const url=URL.createObjectURL(new Blob([content],{type:type+';charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);
}
function downloadPreferences() {download('preference.json',JSON.stringify(C.preferenceDocument(state.preferences),null,2));notify(tx('msg_pref_downloaded'));}
$('downloadPreference').onclick=downloadPreferences;
$('downloadPreferenceMd').onclick=()=>download('preference.md',C.markdown(state.preferences),'text/markdown');
$('exportCsv').onclick=()=>download('job-records-'+C.today()+'.csv',C.csv(state.jobs),'text/csv');
function exportBackup() {const next={...state,lastBackupAt:C.now()};download('job-hunter-backup-'+C.today()+'.json',JSON.stringify({...next,type:'job-hunter-backup'},null,2));if(canWrite)save(next);render();notify(tx('msg_backup_downloaded'));}
$('exportBackup').onclick=exportBackup;
function openImport(kind){importKind=kind;$('fileInput').value='';$('fileInput').click();}
$('importPreference').onclick=()=>openImport('preferences');$('importBackup').onclick=()=>openImport('backup');
$('fileInput').onchange=async e=>{
  const file=e.target.files[0];if(!file)return;
  try{
    if(file.size>20*1024*1024)throw new Error(tx('err_too_big'));
    const value=JSON.parse(await file.text());
    if(importKind==='preferences'){
      const p=C.readPreferenceDocument(value);
      if(!confirm(tx('ask_import_pref')))return;
      if(save({...state,preferences:p,preferencesUpdatedAt:C.now()})){populatePreferences();render();await syncPreferenceFile();notify(tx('msg_pref_imported'));}
    }else{
      if(value.type!=='job-hunter-backup')throw new Error(tx('err_not_backup'));
      const next=C.validateState(value);
      if(!confirm(tx('ask_restore',next.jobs.length)))return;
      if(save(next)){populatePreferences();render();await syncPreferenceFile();notify(tx('msg_backup_restored'));}
    }
  }catch(error){notify(tx('msg_import_failed',error.message));}
};

// Persist only the file handle in IndexedDB. The browser controls file permission.
function handleDb(action,value) {return new Promise((resolve,reject)=>{
  const request=indexedDB.open('job-hunter-community-files',1);
  request.onupgradeneeded=()=>request.result.createObjectStore('handles');
  request.onerror=()=>reject(request.error);
  request.onsuccess=()=>{const db=request.result,tx=db.transaction('handles',action==='get'?'readonly':'readwrite'),store=tx.objectStore('handles');const req=action==='get'?store.get(storageKey):action==='delete'?store.delete(storageKey):store.put(value,storageKey);tx.oncomplete=()=>{db.close();resolve(req.result);};tx.onerror=()=>{db.close();reject(tx.error);};};
});}
let fileState=['file_none'];
function fileMessage(key, ...args) {fileState=[key,...args];$('fileStatus').textContent=tx(key,...args);$('resumePreference').hidden=!preferenceHandle||fileAuthorized;$('unlinkPreference').hidden=!preferenceHandle;}
async function syncPreferenceFile() {
  if(!preferenceHandle){fileMessage('file_none');return;}
  if(fileBusy){fileMessage('file_busy');return;}
  fileBusy=true;
  try{
    const result=await C.writePreferences(preferenceHandle,state.preferences);
    if(!result.written){fileAuthorized=false;fileMessage('file_not_written');return;}
    fileAuthorized=true;fileMessage('file_written',preferenceHandle.name,displayTime(C.now()));
  }catch(error){fileAuthorized=false;fileMessage('file_write_failed',error.message);}
  finally{fileBusy=false;}
}
$('preferenceForm').onsubmit=async e=>{
  e.preventDefault();const submit=e.target.querySelector('[type=submit]');submit.disabled=true;
  try{const p=formPreferences(e.target);if(save({...state,preferences:p,preferencesUpdatedAt:C.now()})){populatePreferences();render();await syncPreferenceFile();notify(tx('msg_pref_saved'));}}
  catch(error){notify(error.message);}finally{submit.disabled=false;}
};
$('linkPreference').onclick=async()=>{
  if(!window.showSaveFilePicker){notify(tx('msg_no_file_api'));return;}
  try{
    const handle=await showSaveFilePicker({suggestedName:'preference.json',types:[{description:tx('file_picker_desc'),accept:{'application/json':['.json']}}]});
    const file=await handle.getFile();
    if(file.size>0){
      let existing;try{if(file.size>1024*1024)throw new Error(tx('err_file_too_big'));existing=C.readPreferenceDocument(JSON.parse(await file.text()));}catch{notify(tx('msg_not_our_file'));return;}
      if(!confirm(tx('ask_link_existing')))return;
      if(!save({...state,preferences:existing,preferencesUpdatedAt:C.now()}))return;
      populatePreferences();render();
    }
    preferenceHandle=handle;fileAuthorized=true;
    try{await handleDb('put',handle);}catch{notify(tx('msg_handle_not_kept'));}
    await syncPreferenceFile();
  }catch(error){if(error.name!=='AbortError')notify(tx('msg_link_failed',error.message));}
};
$('resumePreference').onclick=async()=>{try{if(await preferenceHandle.requestPermission({mode:'readwrite'})==='granted'){fileAuthorized=true;await syncPreferenceFile();}else fileMessage('file_no_permission');}catch(error){fileMessage('file_permission_failed',error.message);}};
$('unlinkPreference').onclick=async()=>{preferenceHandle=null;fileAuthorized=false;try{await handleDb('delete');}catch{}fileMessage('file_unlinked');};
$('resetData').onclick=async()=>{
  if(!confirm(tx('ask_reset')))return;
  if(prompt(tx('ask_reset_prompt'))!=='CLEAR')return;
  if(save(C.emptyState())){preferenceHandle=null;fileAuthorized=false;try{await handleDb('delete');}catch{}populatePreferences();render();fileMessage('file_reset');notify(tx('msg_cleared'));}
};
const SK = { W: 1000, H: 420, NODE: 13, GAP: 16, RIGHT: 132 };
function renderSankey(sk) {
  const nodes = sk.nodes || [], links = sk.links || [];
  const total = (nodes.find(n => n.key === "total") || {}).n || 0;
  if (!total) {
    $("sankey").innerHTML = `<div class="empty"><b>${esc(tx('sk_empty_t'))}</b><br>${esc(tx('sk_empty_p'))}</div>`;
    $("sankeyNote").textContent = "";
    return;
  }
  const maxCol = Math.max(...nodes.map(n => n.col));
  const colX = c => maxCol ? c * (SK.W - SK.RIGHT - SK.NODE) / maxCol : 0;
  // 比例尺要先扣掉「節點最多的那一欄」要用掉的間距,不然那一欄會高過畫布
  const widest = Math.max(...Array.from({ length: maxCol + 1 },
    (_, c) => nodes.filter(n => n.col === c).length));
  const scale = (SK.H - SK.GAP * Math.max(0, widest - 1)) / total;
  const box = {};                                  // key -> {x, y, h, n}
  for (let c = 0; c <= maxCol; c++) {
    const col = nodes.filter(n => n.col === c);
    const hs = col.map(n => Math.max(3, n.n * scale));
    let y = 0;                                     // 頂對齊 → Offer 在最上面
    col.forEach((n, i) => {
      box[n.key] = { x: colX(c), y, h: hs[i], n: n.n, label: n.label, col: c };
      y += hs[i] + SK.GAP;
    });
  }
  // 來源／目標端的縱向配額,照節點順序發,緞帶才不會互相交叉
  const used = {};
  const take = (key, side, h) => {
    const k = key + side;
    const at = (used[k] = (used[k] || 0) + h) - h;
    return box[key].y + at;
  };
  const order = nodes.map(n => n.key);
  const sorted = [...links].sort((a, b) =>
    order.indexOf(a.source) - order.indexOf(b.source) ||
    order.indexOf(a.target) - order.indexOf(b.target));
  const ribbons = sorted.map(l => {
    const h = Math.max(2, l.n * scale);
    const x0 = box[l.source].x + SK.NODE, x1 = box[l.target].x;
    const ya = take(l.source, "-out", h), yb = take(l.target, "-in", h);
    const cx = (x0 + x1) / 2;
    const up = ["i1", "i2", "offer"].includes(l.target);
    const r = v => v.toFixed(1);
    return `<path class="fl ${up ? "up" : "out"}" style="fill:var(--sk-${l.target}, var(--faint))"
      d="M${r(x0)},${r(ya)} C${r(cx)},${r(ya)} ${r(cx)},${r(yb)} ${r(x1)},${r(yb)}
         L${r(x1)},${r(yb + h)} C${r(cx)},${r(yb + h)} ${r(cx)},${r(ya + h)} ${r(x0)},${r(ya + h)} Z"
      ><title>${esc(tx('sk_link_tip',box[l.source].label,box[l.target].label,l.n))}</title></path>`;
  }).join("");
  const drawn = nodes.map(n => {
    const b = box[n.key];
    return `<rect class="nd" style="fill:var(--sk-${n.key}, var(--fg))" x="${b.x}" y="${b.y.toFixed(1)}"
                  width="${SK.NODE}" height="${b.h.toFixed(1)}"></rect>
      <text x="${b.x + SK.NODE + 8}" y="${(b.y + b.h / 2).toFixed(1)}" dominant-baseline="middle"
        >${esc(n.label)} <tspan class="n">${n.n}・${Math.round(100 * n.n / total)}%</tspan></text>`;
  }).join("");
  $("sankey").innerHTML =
    `<svg viewBox="0 -14 ${SK.W} ${SK.H + 28}" role="img"
          aria-label="${esc(tx('sk_aria',total))}">${ribbons}${drawn}</svg>`;
  $("sankeyNote").textContent = tx('sk_note');
}


const HEAT_MID = 5, HEAT_CAP = 10;
const heatShade = n => n <= HEAT_MID
  ? ["on", (n - 1) / (HEAT_MID - 1)]
  : ["on2", (Math.min(n, HEAT_CAP) - HEAT_MID) / (HEAT_CAP - HEAT_MID)];
let heatCap = "";
function renderHeat(apps) {
  const per = {};
  for (const a of apps) if (a.applied_date) per[a.applied_date] = (per[a.applied_date] || 0) + 1;
  const shift = (base, days) => { const d = new Date(base); d.setDate(d.getDate() + days); return d; };
  const key = d => d.toLocaleDateString("sv");
  const now = new Date(); now.setHours(12, 0, 0, 0);            // noon keeps day steps DST-safe
  const from = new Date(now); from.setMonth(now.getMonth() - 2);
  if (from.getDate() !== now.getDate()) from.setDate(0);          // e.g. Apr 30 -> Feb 28, not Mar 2
  const start = shift(from, -from.getDay());                      // the Sunday on/before `from`
  const weeks = Math.ceil((Math.round((now - start) / 864e5) + 1) / 7);
  let html = "", total = 0, lastMonth = -1;
  for (let w = 0; w < weeks; w++) {
    const sun = shift(start, w * 7), m = sun.getMonth();
    // label the column where a month starts; skip a first-column label that would collide
    html += `<span class="hm">${m !== lastMonth && (w > 0 || sun.getDate() <= 21) ? `${tx('heat_months')[m]}` : ""}</span>`;
    lastMonth = m;
    for (let i = 0; i < 7; i++) {
      const d = shift(sun, i);
      if (d > now || d < from) { html += `<i class="hc out"></i>`; continue; }
      const k = key(d), n = per[k] || 0;
      total += n;
      const [tone, t] = n ? heatShade(n) : ["", 0];
      html += `<i class="hc${tone ? " " + tone : ""}${k === key(now) ? " today" : ""}"`
            + `${tone ? ` style="--t:${t.toFixed(3)}"` : ""} data-k="${k}" data-n="${n}"></i>`;
    }
  }
  let week = 0;
  for (let i = 0; i <= now.getDay(); i++) week += per[key(shift(now, -i))] || 0;
  // like GitHub, a streak isn't broken until today ends without an application
  let streak = 0;
  for (let d = per[key(now)] ? now : shift(now, -1); per[key(d)]; d = shift(d, -1)) streak++;

  $("heatGrid").innerHTML = html;
  $("heatSum").textContent = tx('heat_sum',total);
  heatCap = tx('heat_cap',week,streak);
  $("heatCap").textContent = heatCap;
}
function toggleHeat(min = !$("heat").classList.contains("min")) {
  $("heat").classList.toggle("min", min);
  $("heatMin").textContent = min ? "+" : "–";
  $("heatMin").title = tx(min ? 'heat_expand' : 'heat_collapse');
  try {localStorage.setItem(storageKey+":heat-min", min ? "1" : "");}catch{}
}
try { toggleHeat(localStorage.getItem(storageKey+":heat-min") === "1"); } catch {}
$("heatGrid").addEventListener("mouseover", e => {
  const c = e.target.closest(".hc[data-k]");
  if (!c) return;
  const [y, mo, d] = c.dataset.k.split("-").map(Number);
  $("heatCap").textContent = tx('heat_cell', tx('heat_months')[mo - 1], d,
    tx('heat_dows')[new Date(y, mo - 1, d).getDay()], +c.dataset.n);
});
$("heatGrid").addEventListener("mouseleave", () => { $("heatCap").textContent = heatCap; });


// ── Language ─────────────────────────────────────────────────────────────────
// Stored choice first, then the browser: a Chinese browser opens in Chinese and every
// other one in English. Static text carries a data-i18n* attribute; everything drawn by
// render() reads the table directly, so one applyLang() refreshes the whole page.
let storedLang; try { storedLang = localStorage.getItem(langKey) || undefined; } catch {}
I.setLang(I.detect(storedLang, navigator.language));
function setFirstText(el, text) {
  const node = [...el.childNodes].find(n => n.nodeType === 3);
  if (node) node.nodeValue = text; else el.insertBefore(document.createTextNode(text), el.firstChild);
}
function applyLang(next) {
  if (next) { I.setLang(next); try {localStorage.setItem(langKey, I.getLang());} catch {} }
  document.documentElement.lang = I.getLang() === 'zh' ? 'zh-Hant' : 'en';
  document.title = tx('page_title');
  const description = document.querySelector('meta[name=description]');
  if (description) description.content = tx('meta_desc');
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = tx(el.dataset.i18n);
  for (const el of document.querySelectorAll('[data-i18n-html]')) el.innerHTML = tx(el.dataset.i18nHtml);
  for (const el of document.querySelectorAll('[data-i18n-first]')) setFirstText(el, tx(el.dataset.i18nFirst));
  for (const el of document.querySelectorAll('[data-ph]')) el.placeholder = tx(el.dataset.ph);
  for (const el of document.querySelectorAll('[data-al]')) el.setAttribute('aria-label', tx(el.dataset.al));
  for (const el of document.querySelectorAll('[data-ti]')) el.title = tx(el.dataset.ti);
  for (const el of document.querySelectorAll('[data-lang]')) el.classList.toggle('on', el.dataset.lang === I.getLang());
  const chosen = $('jobStatus').value;                       // keep the open dialog's choice
  $('jobStatus').replaceChildren(...I.STATUS_KEYS.map(key => new Option(C.statusLabel(key), key)));
  if (chosen) $('jobStatus').value = chosen;
  toggleHeat($('heat').classList.contains('min'));
  if (warningState) warning(...warningState);
  fileMessage(...fileState);
  populatePreferences(); render(); window.showScanReport?.();
}
document.querySelectorAll('[data-lang]').forEach(el => el.onclick = () => applyLang(el.dataset.lang));
applyLang();switchTab(location.hash.slice(1));
fileMessage(window.showSaveFilePicker?'file_can_create':'file_unsupported');
handleDb('get').then(async handle=>{if(handle){preferenceHandle=handle;fileAuthorized=await handle.queryPermission({mode:'readwrite'})==='granted';fileMessage(fileAuthorized?'file_linked':'file_remembered',handle.name);}}).catch(()=>{});

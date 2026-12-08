'use strict';
const S=JobScanner,feedCache=S.createCache(window.indexedDB);
const scanKey=storageKey+':scan';
let scanRunning=false,scanController=null,pendingPreferenceScan=false,lastScan=null;
try{lastScan=JSON.parse(localStorage.getItem(scanKey)||'null');}catch{}
function scanSignature(){return JSON.stringify([2,state.preferences]);}
function writeScanReport(report){lastScan=report;try{localStorage.setItem(scanKey,JSON.stringify(report));}catch{}showScanReport();}
// A report stores numbers and source keys, never finished sentences, so the summary can be
// read back in whichever language the page is in now.
function scanMessage(report){
  if(report.kind==='failed')return tx('scan_all_failed');
  if(report.kind==='done')return tx('scan_report',
    displayTime(new Date(report.at).toISOString()),report.ok,report.total,
    report.cached?tx('scan_cached_note'):'',report.added,report.refreshed,
    report.overflow?tx('scan_limited',report.overflow):'');
  return report.message||'';
}
function showScanReport(){
  if(!lastScan){$('scanStatus').textContent=tx('scan_idle');return;}
  $('scanStatus').textContent=scanMessage(lastScan);
  const rows=(lastScan.reports||[]).map(r=>{
    const label=S.labelFor(r.key)||r.label||r.key;
    return '<li>'+esc(r.ok
      ?tx('scan_row_ok',label,tx(r.cached?'scan_row_cached':'scan_row_read'),r.count,r.matched,displayTime(new Date(r.fetchedAt).toISOString()))
      :tx('scan_row_fail',label,r.error))+'</li>';
  });
  // Re-read from the current preferences: the wording follows the language, and a source
  // the user has since corrected stops being complained about.
  const errors=S.sources(state.preferences).errors;
  $('scanDetails').innerHTML=rows.join('')+errors.map(e=>`<li>${esc(e)}</li>`).join('');
  $('scanResultDetails').hidden=!(rows.length||errors.length);
}
function configuredForScan(){return C.tokens(state.preferences.roles).length||C.tokens(state.preferences.keywords).length;}
async function executeScan(){
  if(scanRunning)return;
  if(!configuredForScan()){notify(tx('scan_need_pref'));switchTab('preferences');return;}
  if(!canWrite){notify(tx('scan_no_storage'));return;}
  scanRunning=true;scanController=new AbortController();const signature=scanSignature(),preferences={...state.preferences};
  $('scanBtn').disabled=true;$('scanBtn').textContent=tx('scan_running');$('cancelScan').hidden=false;$('scanStatus').textContent=tx('scan_started');
  try{
    const result=await S.scan(preferences,{cache:feedCache,signal:scanController.signal,onProgress:message=>$('scanStatus').textContent=message});
    if(signature!==scanSignature())throw Error(tx('scan_pref_changed'));
    const successes=result.reports.filter(r=>r.ok).length;
    if(!successes){writeScanReport({kind:'failed',at:Date.now(),signature,reports:result.reports});return;}
    const merged=S.merge(state.jobs,result.jobs,preferences);
    if(!save({...state,jobs:merged.jobs}))throw Error(tx('scan_not_saved'));
    render();
    writeScanReport({kind:'done',at:Date.now(),signature,reports:result.reports,
      ok:successes,total:result.reports.length,added:merged.added,refreshed:merged.refreshed,
      overflow:merged.overflow,cached:result.reports.filter(r=>r.ok).every(r=>r.cached)});
    notify(merged.added?tx('scan_done',merged.added):tx('scan_done_none'));
  }catch(error){$('scanStatus').textContent=error.message;notify(error.message);}
  finally{scanRunning=false;scanController=null;$('scanBtn').disabled=false;$('scanBtn').textContent=tx('top_scan');$('cancelScan').hidden=true;if(pendingPreferenceScan){pendingPreferenceScan=false;setTimeout(()=>automaticScan(true),0);}}
}
async function startScan(){
  // One scan across tabs on this origin. Requests never carry preferences or private notes.
  if(navigator.locks){await navigator.locks.request('job-hunter-public-scan',{ifAvailable:true},async lock=>{if(!lock){notify(tx('scan_busy'));return;}await executeScan();});}
  else await executeScan();
}
function automaticScan(force=false){
  if(state.preferences.scanSchedule!=='auto'||!configuredForScan()||document.hidden||!canWrite)return;
  if(force||!lastScan||lastScan.signature!==scanSignature()||Date.now()-lastScan.at>=S.INTERVAL)return startScan().catch(e=>notify(e.message));
}
window.preferenceChanged=()=>{
  if(!state.preferencesUpdatedAt&&!state.jobs.length){lastScan=null;try{localStorage.removeItem(scanKey);}catch{}showScanReport();}
  if(scanRunning){pendingPreferenceScan=true;scanController?.abort();return;}
  renderJobs();return automaticScan(true);
};
$('scanBtn').onclick=()=>startScan().catch(e=>notify(e.message));
$('cancelScan').onclick=()=>{pendingPreferenceScan=false;scanController?.abort();};
document.addEventListener('visibilitychange',()=>automaticScan());
window.addEventListener('storage',e=>{if(e.key===scanKey){try{lastScan=JSON.parse(e.newValue);showScanReport();}catch{}}});
setInterval(()=>automaticScan(),60000);
window.showScanReport=showScanReport;   // applyLang() in app.js redraws the report through this
showScanReport();setTimeout(()=>automaticScan(),1200);

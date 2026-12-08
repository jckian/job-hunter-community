(function (root, factory) {
  const i18n = typeof module === 'object' && module.exports ? require('./i18n.js') : root.JobI18N;
  const api = factory(i18n);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JobCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (I) {
  'use strict';
  // `tx`, not `t`: `t` is already a term/token parameter all through this file.
  const tx = (key, ...args) => I.t(key, ...args);
  const VERSION = 1;
  // A record stores the key; only its label changes with the language.
  const STATUS_KEYS = I.STATUS_KEYS;
  const statusLabel = I.statusLabel;
  const KEY = 'job-hunter-community:v1:';
  const PREF_FIELDS = ['displayName','roles','locations','workMode','companies','seniority','salaryMin','currency','keywords','exclude','authorization','notes','scanSchedule','scanCatalog','scanSources'];
  const JOB_FIELDS = ['id','company','title','url','location','workMode','status','appliedDate','followupDate','salary','description','notes','createdAt','updatedAt','source','sourceId','fetchedAt','postedAt','salaryMinimum','salaryMaximum','salaryCurrency'];
  const modes = ['any','remote','hybrid','onsite'];
  const text = (v,max=30000) => typeof v === 'string' ? v.slice(0,max) : '';
  const tokens = v => text(v).split(/[,，、\n;]/u).map(x=>x.trim()).filter(Boolean);
  const lower = s => String(s || '').normalize('NFKC').toLocaleLowerCase();
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
  function validDate(value) {
    if (!value) return '';
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error(tx('cx_date_format'));
    const d = new Date(value+'T12:00:00Z');
    if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0,10)!==value) throw new Error(tx('cx_date_invalid'));
    return value;
  }
  const now = () => new Date().toISOString();
  function safeUrl(value) {
    if (!value) return '';
    try { const u = new URL(value); return ['http:','https:'].includes(u.protocol) && !u.username && !u.password ? u.href : ''; } catch { return ''; }
  }
  function emptyPreferences() {
    return Object.fromEntries(PREF_FIELDS.map(k=>[k,k==='workMode'?'any':k==='scanSchedule'?'auto':k==='scanCatalog'?'default':'']));
  }
  function validatePreferences(p) {
    if (!p || typeof p !== 'object' || Array.isArray(p)) throw new Error(tx('cx_pref_shape'));
    const out = emptyPreferences();
    for (const key of PREF_FIELDS) {
      if (p[key]!==undefined && typeof p[key]!=='string' && !(key==='salaryMin' && typeof p[key]==='number')) throw new Error(tx('cx_pref_field', key));
      out[key] = p[key]===undefined ? out[key] : String(p[key]).trim().slice(0,8000);
    }
    if (!modes.includes(out.workMode)) throw new Error(tx('cx_mode'));
    if (!['auto','manual'].includes(out.scanSchedule) || !['default','custom'].includes(out.scanCatalog)) throw new Error(tx('cx_scan_setting'));
    if (out.salaryMin && (!/^\d+$/.test(out.salaryMin) || Number(out.salaryMin)>1e9)) throw new Error(tx('cx_salary'));
    return out;
  }
  function emptyState() { return {schemaVersion:VERSION,preferences:emptyPreferences(),preferencesUpdatedAt:'',jobs:[],lastBackupAt:''}; }
  function validateJob(j) {
    if (!j || typeof j!=='object' || Array.isArray(j)) throw new Error(tx('cx_job_shape'));
    const out = {};
    for (const key of JOB_FIELDS) out[key] = text(j[key]).trim();
    if (!out.id || out.id.length>150 || !out.company || !out.title || !STATUS_KEYS.includes(out.status)) throw new Error(tx('cx_job_fields'));
    if (out.url && !safeUrl(out.url)) throw new Error(tx('cx_job_url'));
    if (!['unknown','remote','hybrid','onsite'].includes(out.workMode)) out.workMode='unknown';
    out.appliedDate=validDate(out.appliedDate); out.followupDate=validDate(out.followupDate);
    if (['applied','screening','interview','interview2','offer','rejected'].includes(out.status) && !out.appliedDate) throw new Error(tx('cx_applied_date'));
    out.createdAt = Number.isFinite(Date.parse(out.createdAt)) ? out.createdAt : now();
    out.updatedAt = Number.isFinite(Date.parse(out.updatedAt)) ? out.updatedAt : out.createdAt;
    if (j.history!==undefined && !Array.isArray(j.history)) throw new Error(tx('cx_history'));
    out.history = (j.history || []).slice(-1000).map(h=> {
      if (!h || !STATUS_KEYS.includes(h.status) || typeof h.at!=='string' || !Number.isFinite(Date.parse(h.at))) throw new Error(tx('cx_history'));
      return {status:h.status,at:h.at};
    });
    return out;
  }
  function validateState(value) {
    if (!value || value.schemaVersion!==VERSION || !Array.isArray(value.jobs) || value.jobs.length>10000) throw new Error(tx('cx_backup'));
    const jobs=value.jobs.map(validateJob);
    if (new Set(jobs.map(j=>j.id)).size!==jobs.length) throw new Error(tx('cx_dup_id'));
    return {schemaVersion:VERSION,preferences:validatePreferences(value.preferences),preferencesUpdatedAt:text(value.preferencesUpdatedAt,100),jobs,lastBackupAt:text(value.lastBackupAt,100)};
  }
  function preferenceDocument(p) { return {type:'job-hunter-preferences',schemaVersion:VERSION,updatedAt:now(),preferences:validatePreferences(p)}; }
  function readPreferenceDocument(value) {
    if (value?.type!=='job-hunter-preferences' || value.schemaVersion!==VERSION) throw new Error(tx('cx_pref_doc'));
    return validatePreferences(value.preferences);
  }
  function match(job,p) {
    const hay=lower([job.title,job.company,job.location,job.description].join(' '));
    const excluded=tokens(p.exclude).filter(t=>hay.includes(lower(t)));
    const criteria=[];
    for (const [label, terms, value] of [[tx('cr_title'),tokens(p.roles),job.title],[tx('cr_location'),tokens(p.locations),job.location],[tx('cr_skills'),tokens(p.keywords),hay]]) {
      if (terms.length) criteria.push({label,matched:terms.filter(t=>lower(value).includes(lower(t))),terms});
    }
    if (p.workMode!=='any') criteria.push({label:tx('cr_mode'),matched:job.workMode===p.workMode?[p.workMode]:[],terms:[p.workMode]});
    const matched=criteria.filter(c=>c.matched.length>0).length;
    return {score:excluded.length?0:criteria.length?Math.round(matched/criteria.length*100):null,excluded,criteria};
  }
  function csv(jobs) {
    const cell = v => { let s=String(v??''); if (/^[\s]*[=+@-]/.test(s) || /^[\t\r\n]/.test(s)) s="'"+s; return '"'+s.replace(/"/g,'""')+'"'; };
    const rows=[tx('csv_head'),...jobs.map(j=>[j.company,j.title,j.location,j.url,statusLabel(j.status),j.appliedDate,j.followupDate,j.salary,j.notes])];
    return '\ufeff'+rows.map(r=>r.map(cell).join(',')).join('\r\n');
  }
  function markdown(p) {
    const labels=tx('md_labels');
    return '# '+tx('md_title')+'\n\n'+PREF_FIELDS.map((k,i)=>`## ${labels[i]}\n\n${p[k] || tx('md_unset')}\n`).join('\n');
  }
  async function writePreferences(handle, preferences) {
    if (await handle.queryPermission({mode:'readwrite'})!=='granted') return {written:false,reason:'permission'};
    const content=JSON.stringify(preferenceDocument(preferences),null,2);
    const stream=await handle.createWritable();
    try { await stream.write(content); await stream.close(); }
    catch(error) { try { await stream.abort(); } catch {} throw error; }
    return {written:true};
  }
  function transition(job,status) {
    const at=now();
    return validateJob({...job,status,updatedAt:at,appliedDate:['discovered','saved'].includes(status)?'':job.appliedDate||today(),history:job.status===status?job.history:[...job.history,{status,at}]});
  }
  function statistics(jobs) {
    const applied=jobs.filter(j=>j.appliedDate);
    const reached=(j,states)=>states.includes(j.status)||(j.history||[]).some(h=>states.includes(h.status));
    const interview=applied.filter(j=>reached(j,['interview','interview2','offer'])).length;
    const responded=applied.filter(j=>reached(j,['screening','interview','interview2','offer','rejected'])).length;
    const offer=applied.filter(j=>reached(j,['offer'])).length;
    const rate=n=>applied.length?Math.round(100*n/applied.length):0;
    return {applied:applied.length,responded,interview,interview2:applied.filter(j=>reached(j,['interview2','offer'])).length,offer,response_rate:rate(responded),interview_rate:rate(interview),offer_rate:rate(offer)};
  }
  return {VERSION,STATUS_KEYS,statusLabel,KEY,PREF_FIELDS,JOB_FIELDS,tokens,today,now,safeUrl,emptyPreferences,emptyState,validatePreferences,validateJob,validateState,preferenceDocument,readPreferenceDocument,match,csv,markdown,writePreferences,transition,statistics};
});

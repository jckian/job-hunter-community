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
  const PREF_FIELDS = ['displayName','roles','locations','workMode','companies','seniority','salaryMin','currency','keywords','exclude','authorization','notes','scanSchedule','scanCatalog','scanSources','scoreMin'];
  // Every visitor sets their own weights. 0 drops a criterion out of the score entirely.
  const WEIGHT_KEYS = ['roles','locations','keywords','workMode','companies','seniority'];
  const WEIGHT_LABELS = {roles:'cr_title',locations:'cr_location',keywords:'cr_skills',workMode:'cr_mode',companies:'cr_company',seniority:'cr_seniority'};
  const WEIGHT_MAX = 5, WEIGHT_DEFAULT = 1;
  const JOB_FIELDS = ['id','company','title','url','location','workMode','status','appliedDate','followupDate','salary','description','notes','createdAt','updatedAt','source','sourceId','fetchedAt','postedAt','salaryMinimum','salaryMaximum','salaryCurrency'];
  const modes = ['any','remote','hybrid','onsite'];
  // Expected salary is entered in one currency, so a figure can be compared with a posting.
  const CURRENCY = 'USD';
  // Company and title guessed from a pasted URL. A browser cannot read the posting itself
  // (no CORS), so this only fills the form in; the person corrects whatever is wrong.
  const AGGREGATORS = ['indeed.com','glassdoor.com','ziprecruiter.com','monster.com','dice.com','talent.com','jobleads.com','simplyhired.com','jora.com','104.com.tw','1111.com.tw','518.com.tw','yourator.co','cakeresume.com','seek.com.au','reed.co.uk'];
  const BOARD_HOSTS = ['boards.greenhouse.io','job-boards.greenhouse.io','boards.eu.greenhouse.io','jobs.ashbyhq.com','jobs.lever.co','apply.workable.com','jobs.smartrecruiters.com','careers.smartrecruiters.com','jobs.jobvite.com','apply.indeed.com','jobs.gusto.com','jobs.breezy.hr'];
  const HOST_NOISE = ['careers','career','jobs','job','boards','board','apply','www','recruiting','recruit','talent','hire','hiring','my','join','work'];
  const NOT_A_TITLE = ['job','jobs','viewjob','apply','careers','career','search','index','details','detail','position','positions','openings','opening','listing','external','en us','en'];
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
  const emptyWeights = () => Object.fromEntries(WEIGHT_KEYS.map(k=>[k,WEIGHT_DEFAULT]));
  const weightLabel = key => tx(WEIGHT_LABELS[key]);
  function validateWeights(w) {
    if (w===undefined || w===null) return emptyWeights();
    if (typeof w!=='object' || Array.isArray(w)) throw new Error(tx('cx_weights'));
    const out = emptyWeights();
    for (const key of WEIGHT_KEYS) {
      const given = w[key];
      if (given===undefined || given===null || given==='') continue;
      const value = String(typeof given==='number' ? given : String(given).trim());
      if (!/^\d+$/.test(value) || Number(value)>WEIGHT_MAX) throw new Error(tx('cx_weight', weightLabel(key), WEIGHT_MAX));
      out[key] = Number(value);
    }
    return out;
  }
  // A criterion with no weight is not scored at all, so it cannot drag the percentage down.
  function scoreCriteria(criteria) {
    let total=0, got=0;
    for (const c of criteria) { if (!c.weight) continue; total+=c.weight; if (c.ok) got+=c.weight; }
    return total ? Math.round(got/total*100) : null;
  }
  const scoreFloor = p => { const n=Number(p?.scoreMin||0); return Number.isFinite(n) && n>0 ? Math.min(100,Math.round(n)) : 0; };
  // No weighted criterion means no score; a threshold never hides a job it cannot judge.
  const recommended = (score, p) => score===null || score===undefined || score>=scoreFloor(p);
  const spaced = s => String(s||'').replace(/[-_+]+/g,' ').replace(/\s+/g,' ').trim();
  const capitalised = s => spaced(s).split(' ').filter(Boolean).map(w=>w[0].toUpperCase()+w.slice(1)).join(' ');
  // A posting slug normally ends in an id; what is left has to look like words.
  function titleFromSlug(value) {
    const t = spaced(value)
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,' ')
      .replace(/(^|\s)(jr|req|r|id|gh)?\s?\d{3,}(\s|$)/gi,' ')
      .replace(/\s+/g,' ').trim();
    return /[a-z]{3}/i.test(t) && !NOT_A_TITLE.includes(t.toLowerCase()) ? capitalised(t) : '';
  }
  function fromUrl(value) {
    const out = {company:'',title:''}, safe = safeUrl(value);
    if (!safe) return out;
    let u; try { u = new URL(safe); } catch { return out; }
    const host = u.hostname.replace(/^www\./,'').toLowerCase();
    const parts = u.pathname.split('/').filter(Boolean).map(x=>{ try { return decodeURIComponent(x); } catch { return x; } });
    const last = parts[parts.length-1] || '';
    if (host==='linkedin.com' || host.endsWith('.linkedin.com')) {
      const slug = spaced(parts[parts.indexOf('view')+1] || last), cut = slug.toLowerCase().lastIndexOf(' at ');
      if (cut>0) { out.title=titleFromSlug(slug.slice(0,cut)); out.company=titleFromSlug(slug.slice(cut+4)); }
      return out;                                 // never name an aggregator as the employer
    }
    if (AGGREGATORS.some(d=>host===d||host.endsWith('.'+d))) return out;
    const workday = /^([a-z0-9-]+)\.(wd\d+|myworkday)/.exec(host);
    if (BOARD_HOSTS.includes(host)) { out.company=capitalised(parts[0]||''); out.title=titleFromSlug(last); }
    else if (workday) { out.company=capitalised(workday[1]); out.title=titleFromSlug(last); }
    else {
      const labels=host.split('.');
      out.company=capitalised(labels.filter(x=>!HOST_NOISE.includes(x))[0] || labels[0] || '');
      out.title=titleFromSlug(last);
    }
    if (out.title && out.company && out.title.toLowerCase()===out.company.toLowerCase()) out.title='';
    return out;
  }
  function emptyPreferences() {
    return {...Object.fromEntries(PREF_FIELDS.map(k=>[k,k==='workMode'?'any':k==='scanSchedule'?'auto':k==='scanCatalog'?'default':k==='currency'?CURRENCY:''])),weights:emptyWeights()};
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
    if (out.scoreMin && (!/^\d+$/.test(out.scoreMin) || Number(out.scoreMin)>100)) throw new Error(tx('cx_score_min'));
    out.weights = validateWeights(p.weights);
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
    const weights=validateWeights(p.weights);
    const criteria=[];
    const add=(key,terms,matched)=>{ if (terms.length) criteria.push({key,label:weightLabel(key),weight:weights[key],matched,terms,ok:matched.length>0}); };
    for (const [key, terms, value] of [['roles',tokens(p.roles),job.title],['locations',tokens(p.locations),job.location],['keywords',tokens(p.keywords),hay],['companies',tokens(p.companies),hay]]) {
      add(key,terms,terms.filter(t=>lower(value).includes(lower(t))));
    }
    const seniority=/^(any)$/i.test(String(p.seniority||'').trim())?[]:tokens(p.seniority);
    add('seniority',seniority,seniority.filter(t=>lower(job.title).includes(lower(t))));
    if (p.workMode!=='any') add('workMode',[p.workMode],job.workMode===p.workMode?[p.workMode]:[]);
    return {score:excluded.length?0:scoreCriteria(criteria),excluded,criteria};
  }
  function csv(jobs) {
    const cell = v => { let s=String(v??''); if (/^[\s]*[=+@-]/.test(s) || /^[\t\r\n]/.test(s)) s="'"+s; return '"'+s.replace(/"/g,'""')+'"'; };
    const rows=[tx('csv_head'),...jobs.map(j=>[j.company,j.title,j.location,j.url,statusLabel(j.status),j.appliedDate,j.followupDate,j.salary,j.notes])];
    return '\ufeff'+rows.map(r=>r.map(cell).join(',')).join('\r\n');
  }
  function markdown(p) {
    const labels=tx('md_labels'), weights=validateWeights(p.weights);
    const body=PREF_FIELDS.map((k,i)=>`## ${labels[i]}\n\n${p[k] || tx('md_unset')}\n`).join('\n');
    return '# '+tx('md_title')+'\n\n'+body+'\n## '+tx('md_weights')+'\n\n'+WEIGHT_KEYS.map(k=>`- ${weightLabel(k)}: ${weights[k]}`).join('\n')+'\n';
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
  return {VERSION,STATUS_KEYS,statusLabel,KEY,PREF_FIELDS,JOB_FIELDS,WEIGHT_KEYS,WEIGHT_MAX,WEIGHT_DEFAULT,emptyWeights,validateWeights,weightLabel,scoreCriteria,scoreFloor,recommended,CURRENCY,fromUrl,tokens,today,now,safeUrl,emptyPreferences,emptyState,validatePreferences,validateJob,validateState,preferenceDocument,readPreferenceDocument,match,csv,markdown,writePreferences,transition,statistics};
});

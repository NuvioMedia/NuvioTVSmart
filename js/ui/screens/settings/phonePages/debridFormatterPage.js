// Ported from Android DebridFormatterWebPage.kt: the same page, served by the TV's local service.
/* eslint-disable */
import { AUTO_DIRECTION_SCRIPT, h, js, jq, jsq } from "./phonePageHelpers.js";

export function buildDebridFormatterPage({ t, dirAttrs, extra = {} }) {
  const L = {
    appName: t("app_name")
  };
  return `<!DOCTYPE html>
<html ${dirAttrs}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, user-scalable=no">
<title>${L.appName} - ${h(t("web_debrid_title"))}</title>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800;900&display=swap" rel="stylesheet">
<style>
  * {
    margin: 0;
    padding: 0;
    box-sizing: border-box;
    -webkit-tap-highlight-color: transparent;
  }
  *:focus, *:active { outline: none !important; }
  body {
    font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    background: #000;
    color: #fff;
    min-height: 100vh;
    line-height: 1.5;
  }
  .page {
    max-width: 600px;
    margin: 0 auto;
    padding: 0 1.5rem 6rem;
  }
  .header {
    text-align: center;
    padding: 3rem 0 2.5rem;
    border-bottom: 1px solid rgba(255, 255, 255, 0.05);
    margin-bottom: 2.5rem;
  }
  .header-logo {
    height: 40px;
    width: auto;
    margin-bottom: 0.5rem;
    filter: brightness(0) invert(1);
    opacity: 0.9;
  }
  .header p {
    font-size: 0.875rem;
    font-weight: 300;
    color: rgba(255, 255, 255, 0.4);
    letter-spacing: 0.02em;
  }
  .intro {
    margin-bottom: 2.5rem;
  }
  .intro-title {
    font-size: 1rem;
    font-weight: 700;
    letter-spacing: -0.01em;
    margin-bottom: 0.35rem;
  }
  .intro-copy {
    color: rgba(255, 255, 255, 0.42);
    font-size: 0.875rem;
    font-weight: 300;
  }
  .tabs {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.5rem;
    margin-bottom: 2rem;
  }
  .tab {
    border: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 999px;
    background: transparent;
    color: rgba(255, 255, 255, 0.58);
    font-family: inherit;
    font-size: 0.875rem;
    font-weight: 600;
    padding: 0.85rem 1rem;
    cursor: pointer;
    transition: all 0.25s ease;
  }
  .tab.active {
    background: #fff;
    border-color: #fff;
    color: #000;
  }
  .panel {
    display: none;
  }
  .panel.active {
    display: block;
  }
  .section-label {
    font-size: 0.75rem;
    font-weight: 500;
    color: rgba(255, 255, 255, 0.3);
    letter-spacing: 0.1em;
    text-transform: uppercase;
    margin-bottom: 1rem;
  }
  .chips {
    display: flex;
    gap: 0.5rem;
    flex-wrap: wrap;
    margin-bottom: 2.5rem;
  }
  .chip {
    border: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 100px;
    padding: 0.45rem 0.7rem;
    color: rgba(255, 255, 255, 0.55);
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.72rem;
  }
  .field {
    margin-bottom: 1.5rem;
  }
  .field label {
    display: block;
    font-size: 0.75rem;
    font-weight: 500;
    color: rgba(255, 255, 255, 0.3);
    letter-spacing: 0.1em;
    text-transform: uppercase;
    margin-bottom: 0.75rem;
  }
  textarea {
    width: 100%;
    min-height: 150px;
    resize: vertical;
    background: transparent;
    border: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 16px;
    padding: 0.9rem 1rem;
    color: #fff;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.82rem;
    line-height: 1.5;
    transition: border-color 0.3s ease;
  }
  textarea:focus {
    border-color: rgba(255, 255, 255, 0.4);
  }
  input, select {
    width: 100%;
    background: transparent;
    border: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 12px;
    padding: 0.75rem 0.85rem;
    color: #fff;
    font-family: inherit;
    font-size: 0.875rem;
  }
  select option {
    color: #000;
  }
  #descriptionTemplate {
    min-height: 280px;
  }
  .subcopy {
    color: rgba(255, 255, 255, 0.42);
    font-size: 0.875rem;
    font-weight: 300;
    margin: -0.35rem 0 1.5rem;
  }
  .mini-btn {
    flex: 0 0 auto;
    padding: 0.5rem 0.8rem;
    font-size: 0.78rem;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.75rem;
    margin-bottom: 1.5rem;
  }
  .checks {
    display: grid;
    gap: 0.5rem;
    margin-bottom: 1.5rem;
  }
  .checks-title {
    color: rgba(255, 255, 255, 0.65);
    font-size: 0.82rem;
    font-weight: 600;
    margin-bottom: 0.2rem;
  }
  .check-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 0.45rem;
  }
  .check {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    border: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 999px;
    padding: 0.45rem 0.65rem;
    color: rgba(255, 255, 255, 0.68);
    font-size: 0.78rem;
  }
  .check input {
    width: auto;
    accent-color: #fff;
  }
  .actions {
    display: flex;
    gap: 0.75rem;
    margin-top: 2rem;
  }
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    flex: 1;
    background: transparent;
    border: 1px solid rgba(255, 255, 255, 0.2);
    border-radius: 100px;
    padding: 0.875rem 1.5rem;
    color: #fff;
    font-family: inherit;
    font-size: 0.875rem;
    font-weight: 500;
    cursor: pointer;
    transition: all 0.3s ease;
    white-space: nowrap;
    -webkit-tap-highlight-color: transparent;
  }
  .btn:hover {
    background: #fff;
    color: #000;
    border-color: #fff;
  }
  .btn:active { transform: scale(0.97); }
  .status {
    color: rgba(135, 239, 172, 0.95);
    font-size: 0.875rem;
    font-weight: 300;
    min-height: 24px;
    margin-top: 1rem;
    text-align: center;
  }
  .status.error {
    color: rgba(207, 102, 121, 0.9);
  }
  @media (max-width: 480px) {
    .page { padding: 0 1rem 5rem; }
    .header { padding: 2rem 0 2rem; }
    .header-logo { height: 32px; }
    .grid { grid-template-columns: 1fr; }
    .actions { flex-direction: column; }
    .tabs { grid-template-columns: 1fr; }
    .tab { padding: 0.75rem 0.6rem; }
  }
</style>
</head>
<body>
<div class="page">
  <div class="header">
    <img src="/logo.png" alt="NuvioTV" class="header-logo">
    <p>${h(t("web_debrid_title"))}</p>
  </div>

  <div class="intro">
    <div class="intro-title">${h(t("web_debrid_intro_title"))}</div>
    <div class="intro-copy">${h(t("web_debrid_intro_copy"))}</div>
  </div>

  <div class="tabs">
    <button class="tab active" type="button" data-tab="formatter">${h(t("web_debrid_tab_formatter"))}</button>
    <button class="tab" type="button" data-tab="rules">${h(t("web_debrid_tab_rules"))}</button>
  </div>

  <div class="panel active" id="panel-formatter">
    <div class="section-label">${h(t("web_debrid_template_fields"))}</div>
    <div class="chips">
      <span class="chip">{stream.resolution}</span>
      <span class="chip">{stream.quality}</span>
      <span class="chip">{stream.visualTags::join(' | ')}</span>
      <span class="chip">{stream.audioTags::join(' | ')}</span>
      <span class="chip">{stream.rseMatched::join(' | ')}</span>
      <span class="chip">{stream.size::bytes}</span>
      <span class="chip">{stream.bitrate}</span>
      <span class="chip">{stream.age}</span>
      <span class="chip">{stream.tier}</span>
      <span class="chip">{stream.languageEmojis::join(' ')}</span>
      <span class="chip">{service.cached::istrue["Ready"||"Not Ready"]}</span>
    </div>

    <div class="field">
      <label for="nameTemplate">${h(t("web_debrid_name_template"))}</label>
      <textarea id="nameTemplate" spellcheck="false"></textarea>
    </div>

    <div class="field">
      <label for="descriptionTemplate">${h(t("web_debrid_description_template"))}</label>
      <textarea id="descriptionTemplate" spellcheck="false"></textarea>
    </div>
  </div>

  <div class="panel" id="panel-rules">
    <div class="section-label">${h(t("web_debrid_stream_rules"))}</div>
    <div class="grid">
      <div class="field">
        <label for="maxResults">${h(t("debrid_stream_max_results_title"))}</label>
        <input id="maxResults" type="number" min="0" max="100" inputmode="numeric">
      </div>
      <div class="field">
        <label for="maxPerResolution">${h(t("web_debrid_per_resolution"))}</label>
        <input id="maxPerResolution" type="number" min="0" max="100" inputmode="numeric">
      </div>
      <div class="field">
        <label for="maxPerQuality">${h(t("web_debrid_per_quality"))}</label>
        <input id="maxPerQuality" type="number" min="0" max="100" inputmode="numeric">
      </div>
      <div class="field">
        <label for="sizeMinGb">${h(t("web_debrid_min_size_gb"))}</label>
        <input id="sizeMinGb" type="number" min="0" max="100" inputmode="numeric">
      </div>
      <div class="field">
        <label for="sizeMaxGb">${h(t("web_debrid_max_size_gb"))}</label>
        <input id="sizeMaxGb" type="number" min="0" max="100" inputmode="numeric">
      </div>
      <div class="field">
        <label for="sortPreset">${h(t("library_filter_sort"))}</label>
        <select id="sortPreset">
          <option value="original">${h(t("debrid_stream_sort_original"))}</option>
          <option value="bestQuality">${h(t("debrid_stream_sort_best_quality"))}</option>
          <option value="largest">${h(t("debrid_stream_sort_largest"))}</option>
          <option value="smallest">${h(t("debrid_stream_sort_smallest"))}</option>
          <option value="audio">${h(t("debrid_stream_sort_best_audio"))}</option>
          <option value="language">${h(t("debrid_stream_sort_language"))}</option>
        </select>
      </div>
    </div>

    <div id="streamRules"></div>

    <div class="grid">
      <div class="field">
        <label for="requiredReleaseGroups">${h(t("debrid_stream_release_groups_required"))}</label>
        <textarea id="requiredReleaseGroups" spellcheck="false"></textarea>
      </div>
      <div class="field">
        <label for="excludedReleaseGroups">${h(t("debrid_stream_release_groups_excluded"))}</label>
        <textarea id="excludedReleaseGroups" spellcheck="false"></textarea>
      </div>
    </div>
  </div>

  <div class="actions">
    <button class="btn" id="detailed">${h(t("web_debrid_preset_detailed"))}</button>
    <button class="btn" id="defaults">${h(t("web_debrid_restore_default"))}</button>
    <button class="btn" id="save">${h(t("web_debrid_save_settings"))}</button>
  </div>
  <div class="status" id="status"></div>
</div>
<script>
let defaults = null;
let presets = {};
const nameBox = document.getElementById('nameTemplate');
const descBox = document.getElementById('descriptionTemplate');
const statusBox = document.getElementById('status');
const streamRules = document.getElementById('streamRules');
document.querySelectorAll('.tab').forEach(tab=>{
  tab.addEventListener('click',()=>{
    const target=tab.dataset.tab;
    document.querySelectorAll('.tab').forEach(item=>item.classList.toggle('active',item===tab));
    document.querySelectorAll('.panel').forEach(panel=>panel.classList.toggle('active',panel.id==='panel-'+target));
  });
});
const options = {
  resolutions: [['P2160','2160p'],['P1440','1440p'],['P1080','1080p'],['P720','720p'],['P576','576p'],['P480','480p'],['P360','360p'],['UNKNOWN','Unknown']],
  qualities: [['BLURAY_REMUX','BluRay REMUX'],['BLURAY','BluRay'],['WEB_DL','WEB-DL'],['WEBRIP','WEBRip'],['HDRIP','HDRip'],['HD_RIP','HC HD-Rip'],['DVDRIP','DVDRip'],['HDTV','HDTV'],['CAM','CAM'],['TS','TS'],['TC','TC'],['SCR','SCR'],['UNKNOWN','Unknown']],
  visualTags: [['HDR_DV','HDR+DV'],['DV_ONLY','DV Only'],['HDR_ONLY','HDR Only'],['HDR10_PLUS','HDR10+'],['HDR10','HDR10'],['DV','DV'],['HDR','HDR'],['HLG','HLG'],['TEN_BIT','10bit'],['THREE_D','3D'],['IMAX','IMAX'],['AI','AI'],['SDR','SDR'],['H_OU','H-OU'],['H_SBS','H-SBS'],['UNKNOWN','Unknown']],
  audioTags: [['ATMOS','Atmos'],['DD_PLUS','DD+'],['DD','DD'],['DTS_X','DTS:X'],['DTS_HD_MA','DTS-HD MA'],['DTS_HD','DTS-HD'],['DTS_ES','DTS-ES'],['DTS','DTS'],['TRUEHD','TrueHD'],['OPUS','OPUS'],['FLAC','FLAC'],['AAC','AAC'],['UNKNOWN','Unknown']],
  audioChannels: [['CH_7_1','7.1'],['CH_6_1','6.1'],['CH_5_1','5.1'],['CH_2_0','2.0'],['UNKNOWN','Unknown']],
  encodes: [['AV1','AV1'],['HEVC','HEVC'],['AVC','AVC'],['XVID','XviD'],['DIVX','DivX'],['UNKNOWN','Unknown']],
  languages: [['EN','English'],['HI','Hindi'],['IT','Italian'],['ES','Spanish'],['FR','French'],['DE','German'],['PT','Portuguese'],['JA','Japanese'],['KO','Korean'],['ZH','Chinese'],['HE','Hebrew'],['MULTI','Multi'],['UNKNOWN','Unknown']]
};
const groups = [
  ['preferredResolutions','${js(t("debrid_stream_resolutions_preferred"))}','resolutions'],
  ['requiredResolutions','${js(t("debrid_stream_resolutions_required"))}','resolutions'],
  ['excludedResolutions','${js(t("debrid_stream_resolutions_excluded"))}','resolutions'],
  ['preferredQualities','${js(t("debrid_stream_qualities_preferred"))}','qualities'],
  ['requiredQualities','${js(t("debrid_stream_qualities_required"))}','qualities'],
  ['excludedQualities','${js(t("debrid_stream_qualities_excluded"))}','qualities'],
  ['preferredVisualTags','${js(t("debrid_stream_visual_tags_preferred"))}','visualTags'],
  ['requiredVisualTags','${js(t("debrid_stream_visual_tags_required"))}','visualTags'],
  ['excludedVisualTags','${js(t("debrid_stream_visual_tags_excluded"))}','visualTags'],
  ['preferredAudioTags','${js(t("debrid_stream_audio_tags_preferred"))}','audioTags'],
  ['requiredAudioTags','${js(t("debrid_stream_audio_tags_required"))}','audioTags'],
  ['excludedAudioTags','${js(t("debrid_stream_audio_tags_excluded"))}','audioTags'],
  ['preferredAudioChannels','${js(t("debrid_stream_channels_preferred"))}','audioChannels'],
  ['requiredAudioChannels','${js(t("debrid_stream_channels_required"))}','audioChannels'],
  ['excludedAudioChannels','${js(t("debrid_stream_channels_excluded"))}','audioChannels'],
  ['preferredEncodes','${js(t("debrid_stream_encodes_preferred"))}','encodes'],
  ['requiredEncodes','${js(t("debrid_stream_encodes_required"))}','encodes'],
  ['excludedEncodes','${js(t("debrid_stream_encodes_excluded"))}','encodes'],
  ['preferredLanguages','${js(t("debrid_stream_languages_preferred"))}','languages'],
  ['requiredLanguages','${js(t("debrid_stream_languages_required"))}','languages'],
  ['excludedLanguages','${js(t("debrid_stream_languages_excluded"))}','languages']
];
function sortCriteriaForPreset(value){
  if(value==='bestQuality')return[{key:'RESOLUTION',direction:'DESC'},{key:'QUALITY',direction:'DESC'},{key:'VISUAL_TAG',direction:'DESC'},{key:'AUDIO_TAG',direction:'DESC'},{key:'AUDIO_CHANNEL',direction:'DESC'},{key:'ENCODE',direction:'DESC'},{key:'SIZE',direction:'DESC'}];
  if(value==='largest')return[{key:'SIZE',direction:'DESC'}];
  if(value==='smallest')return[{key:'SIZE',direction:'ASC'}];
  if(value==='audio')return[{key:'AUDIO_TAG',direction:'DESC'},{key:'AUDIO_CHANNEL',direction:'DESC'},{key:'RESOLUTION',direction:'DESC'},{key:'QUALITY',direction:'DESC'},{key:'SIZE',direction:'DESC'}];
  if(value==='language')return[{key:'LANGUAGE',direction:'DESC'},{key:'RESOLUTION',direction:'DESC'},{key:'QUALITY',direction:'DESC'},{key:'SIZE',direction:'DESC'}];
  return[];
}
function presetForSortCriteria(criteria){
  const keys=(criteria||[]).map(c=>c.key+':'+c.direction).join('|');
  if(keys==='')return'original';
  if(keys==='RESOLUTION:DESC|QUALITY:DESC|VISUAL_TAG:DESC|AUDIO_TAG:DESC|AUDIO_CHANNEL:DESC|ENCODE:DESC|SIZE:DESC')return'bestQuality';
  if(keys==='SIZE:DESC')return'largest';
  if(keys==='SIZE:ASC')return'smallest';
  if(keys.startsWith('AUDIO_TAG:DESC|AUDIO_CHANNEL:DESC'))return'audio';
  if(keys.startsWith('LANGUAGE:DESC'))return'language';
  return'original';
}
function renderRules(){
  streamRules.innerHTML=groups.map(([id,title,source])=>'<div class="checks"><div class="checks-title">'+title+'</div><div class="check-grid">'+options[source].map(([value,label])=>'<label class="check"><input type="checkbox" data-group="'+id+'" value="'+value+'"><span>'+label+'</span></label>').join('')+'</div></div>').join('');
}
function setChecks(id, values){
  const set=new Set(values||[]);
  document.querySelectorAll('[data-group="'+id+'"]').forEach(input=>{input.checked=set.has(input.value);});
}
function getChecks(id){
  return Array.from(document.querySelectorAll('[data-group="'+id+'"]:checked')).map(input=>input.value);
}
function lines(id){
  return document.getElementById(id).value.split('\\\\n').map(v=>v.trim()).filter(Boolean);
}
function numberValue(id){
  return Math.max(0, parseInt(document.getElementById(id).value||'0',10)||0);
}
function collectPreferences(){
  const prefs={
    maxResults:numberValue('maxResults'),
    maxPerResolution:numberValue('maxPerResolution'),
    maxPerQuality:numberValue('maxPerQuality'),
    sizeMinGb:numberValue('sizeMinGb'),
    sizeMaxGb:numberValue('sizeMaxGb'),
    sortCriteria:sortCriteriaForPreset(document.getElementById('sortPreset').value),
    requiredReleaseGroups:lines('requiredReleaseGroups'),
    excludedReleaseGroups:lines('excludedReleaseGroups')
  };
  groups.forEach(([id])=>{prefs[id]=getChecks(id);});
  return prefs;
}
function applyPreferences(prefs){
  const p=prefs||{};
  ['maxResults','maxPerResolution','maxPerQuality','sizeMinGb','sizeMaxGb'].forEach(id=>{document.getElementById(id).value=p[id]||0;});
  document.getElementById('sortPreset').value=presetForSortCriteria(p.sortCriteria);
  groups.forEach(([id])=>setChecks(id,p[id]));
  document.getElementById('requiredReleaseGroups').value=(p.requiredReleaseGroups||[]).join('\\\\n');
  document.getElementById('excludedReleaseGroups').value=(p.excludedReleaseGroups||[]).join('\\\\n');
}
function escapeHtml(value){
  return String(value||'').replace(/[&<>"']/g, ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}
async function load(){
  const res = await fetch('/api/settings');
  const body = await res.json();
  defaults = body.defaults;
  nameBox.value = body.settings.nameTemplate ?? defaults.nameTemplate;
  descBox.value = body.settings.descriptionTemplate ?? defaults.descriptionTemplate;
  applyPreferences(body.settings.streamPreferences || defaults.streamPreferences);
  presets = body.presets || {};
}
async function save(){
  statusBox.textContent = '${js(t("web_status_saving"))}';
  statusBox.className = 'status';
  const res = await fetch('/api/settings',{
    method:'POST',
    headers:{'Content-Type':'application/json; charset=utf-8'},
    body:JSON.stringify({nameTemplate:nameBox.value,descriptionTemplate:descBox.value,streamPreferences:collectPreferences()})
  });
  if(res.ok){
    statusBox.textContent = '${js(t("web_status_saved_streams"))}';
  }else{
    const body = await res.json().catch(()=>({error:'${js(t("web_status_could_not_save"))}'}));
    statusBox.textContent = body.error || '${js(t("web_status_could_not_save"))}';
    statusBox.className = 'status error';
  }
}
document.getElementById('save').addEventListener('click',save);
document.getElementById('defaults').addEventListener('click',()=>{
  if(!defaults)return;
  nameBox.value = defaults.nameTemplate;
  descBox.value = defaults.descriptionTemplate;
  applyPreferences(defaults.streamPreferences);
});
document.getElementById('detailed').addEventListener('click',()=>{
  if(!presets.detailed)return;
  nameBox.value = presets.detailed.nameTemplate;
  descBox.value = presets.detailed.descriptionTemplate;
});
renderRules();
load().catch(()=>{statusBox.textContent='${js(t("web_debrid_status_load_error"))}';statusBox.className='status error';});
</script>
${AUTO_DIRECTION_SCRIPT}
</body>
</html>`;
}

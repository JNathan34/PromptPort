// Desktop-site mode expands the layout viewport. Use that viewport, not touch
// capability, so a phone can intentionally choose the desktop workspace.
const compactView=matchMedia('(max-width:740px)');
function setPhoneLayout(){document.documentElement.classList.toggle('compact-layout',compactView.matches);}
setPhoneLayout();
compactView.addEventListener('change',setPhoneLayout);
const root=document.querySelector('#app');
let timer;
const tabs=['overview','access','integration','security'];
function setPage(){
 const hash=location.hash.slice(1);
 const page=tabs.includes(hash)?hash:'overview';
 document.body.dataset.page=page;
 for(const a of document.querySelectorAll('.rail nav a')){
  if(a.getAttribute('href')==='#'+page)a.setAttribute('aria-current','page');
  else a.removeAttribute('aria-current');
 }
}
window.addEventListener('hashchange',setPage);
setPage();
const get=id=>document.getElementById(id);
function el(tag,t){const n=document.createElement(tag);if(t)n.textContent=t;return n;}
async function api(path,method='GET',data){
 const r=await fetch('/admin/'+path,{method,credentials:'same-origin',...(data?{body:JSON.stringify(data),headers:{'Content-Type':'application/json'}}:{})});
 const x=await r.json();if(!r.ok)throw Error(x.error?.message||'Please try again.');return x;
}
const output=(id,value)=>{get(id).textContent=value;};
function act(id,f){get(id).addEventListener('click',async e=>{const b=e.currentTarget;b.disabled=true;output('notice','');try{await f();}catch(e){output('notice',e.message);}finally{b.disabled=false;}});}
function submit(id,f){get(id).addEventListener('submit',async e=>{e.preventDefault();const form=e.currentTarget,b=form.querySelector('button');b.disabled=true;output('notice','');try{await f(Object.fromEntries(new FormData(form)));}catch(e){output('notice',e.message);}finally{b.disabled=false;}});}
// Try standard clipboard access, then the selection-based copy command for
// browsers that omit it on HTTP LAN pages. Never report success if blocked.
async function copyText(value){
 if(!document.hasFocus())return false;
 if(navigator.clipboard?.writeText){
  try{await navigator.clipboard.writeText(value);return true;}catch{}
 }
 const field=el('textarea');field.value=value;field.readOnly=true;field.className='copy-buffer';
 const previous=document.activeElement;
 document.body.append(field);
 try{field.focus({preventScroll:true});field.select();field.setSelectionRange(0,value.length);return document.execCommand('copy');}
 catch{return false;}
 finally{field.remove();if(previous instanceof HTMLElement)previous.focus({preventScroll:true});}
}
function startAutomaticCodeCopy(request){
 if(!navigator.clipboard?.write||typeof ClipboardItem!=='function')return Promise.resolve(false);
 const blob=request.then(({code})=>new Blob([code],{type:'text/plain'}));
 blob.catch(()=>{});
 // Start the write in the original button activation; the text arrives later.
 try{return navigator.clipboard.write([new ClipboardItem({'text/plain':blob})]).then(()=>true,()=>false);}
 catch{return Promise.resolve(false);}
}
function qrcode(parent,data){const im=el('img');im.className='qr';im.alt='Sign-in QR code';im.src=data;parent.append(im);}
async function draw(){
 clearTimeout(timer);const state=await api('state');
 const rail=get('rail');
 rail.hidden=!state.logged;document.body.classList.toggle('has-nav',state.logged);
 if(!state.logged){
  const setup=!state.configured;
  const brand='<div class="brand"><img src="/icon.svg" width="26" height="26" alt=""><strong>PromptPort</strong></div>';
  if(setup&&!state.localSetup){root.innerHTML='<section class="auth">'+brand+'<h1>Set up locally</h1><p>Open PromptPort at your server’s local IP and port to create your admin account. Then you can sign in here.</p></section>';return;}
  root.innerHTML=`<section class="auth">${brand}<h1>${setup?'Create your admin account':'Sign in'}</h1><p>${setup?'This is the account you’ll use to manage PromptPort.':'Sign in to your PromptPort dashboard.'}</p><form id="account"><label for="name">Username</label><input id="name" name="name" required autocomplete="username" autocapitalize="none"><label for="password">Password</label><input id="password" name="password" type="password" required autocomplete="${setup?'new-password':'current-password'}" ${setup?'minlength="8"':''}>${setup?'<p>Use at least 8 characters.</p>':'<label for="code">Authenticator code (if enabled)</label><input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6">' }<button>${setup?'Create account':'Sign in'}</button></form><p id="notice" class="error" role="status"></p></section>`;
  submit('account',async values=>{await api(setup?'setup':'login','POST',values);await draw();});return;
 }
 root.innerHTML=`<div class="shell workspace">
  <p id="notice" class="error" role="status"></p>
  <div id="overview" class="view">
   <section class="hero"><h1>Overview</h1><p>Your ChatGPT connection and gateway activity.</p></section>
   <div class="overview-grid">
    <section class="panel card" id="account-link"><div class="card-row"><h2>ChatGPT</h2><span id="status" class="tag">Checking…</span></div>
     <p id="provider-help">Connect the account whose Codex allowance you want to use.</p>
     <div class="buttonrow"><button id="connect">Connect ChatGPT</button><button id="test" class="sub gone">Send test prompt</button><button id="disconnect" class="sub gone">Disconnect</button></div>
     <p class="micro gone" id="test-help">A test sends one short prompt using your default model.</p>
     <div id="device"></div>
    </section>
    <section class="panel card" id="usage"><div class="card-row"><h2>Codex usage</h2><button id="refreshUsage" class="sub compact-btn">Refresh</button></div><div id="usage-body"><p>Checking usage…</p></div></section>
   </div>
   <dl class="stats"><div><dt>Active keys</dt><dd id="activeKeys">–</dd></div><div><dt>Chats today <span>(UTC)</span></dt><dd id="callsToday">–</dd></div><div><dt>Total chats</dt><dd id="lifetimeCalls">–</dd></div><div><dt>Tokens today <span>(UTC)</span></dt><dd id="tokensToday">–</dd></div></dl>
   <p class="micro">Activity counts are for PromptPort only. A ~ marks totals that include estimates.</p>
  </div>
  <div id="access" class="view">
   <section class="hero heading-row"><div><h1>API keys</h1><p>Use a different key for each app. Revoke a key to cut off that app.</p></div><button id="open-key">Create key</button></section>
   <div class="table-panel">
    <div class="table-tools"><label class="sr-only" for="key-filter">Filter keys by status</label><select id="key-filter"><option value="active">Active</option><option value="all">All keys</option><option value="revoked">Revoked</option></select></div>
    <table aria-label="PromptPort API keys"><thead><tr><th scope="col">Name</th><th scope="col">Permission</th><th scope="col">Last used</th><th scope="col">Chats</th><th scope="col">Tokens</th><th scope="col">Status</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody id="keys"></tbody></table>
    <div id="keys-empty" class="table-empty" hidden></div>
   </div>
   <dialog id="key-dialog" aria-labelledby="key-dialog-title"><div class="card-row"><h2 id="key-dialog-title">Create an API key</h2><button id="close-key" class="quiet compact-btn">Close</button></div>
    <form id="newKey">
     <label for="keyname">Name</label><input name="name" id="keyname" placeholder="e.g. Obsidian" required maxlength="64">
     <fieldset class="permission-field"><legend>Permissions</legend><div class="permission-tabs">
      <label><input type="radio" name="permissionMode" value="all" checked><span>All</span></label>
      <label><input type="radio" name="permissionMode" value="restricted"><span>Restricted</span></label>
      <label><input type="radio" name="permissionMode" value="read_only"><span>Read only</span></label>
     </div></fieldset>
     <p id="permission-hint" class="micro">List models and send chat completions.</p>
     <div id="restricted-endpoints" class="endpoint-perms" hidden>
      <div><label for="perm-models">Models <code>GET /v1/models</code></label><select id="perm-models" name="models"><option value="none">None</option><option value="read">Read</option></select></div>
      <div><label for="perm-chat">Chat completions <code>POST /v1/chat/completions</code></label><select id="perm-chat" name="chatCompletions"><option value="none">None</option><option value="write">Write</option></select></div>
     </div>
     <button id="key-save">Create key</button>
    </form>
    <div id="newSecret"></div><p id="key-error" class="error" role="status"></p>
   </dialog>
   <dialog id="key-usage-dialog" aria-labelledby="key-usage-title">
    <div class="card-row"><h2 id="key-usage-title">Key usage</h2><button id="close-usage" class="quiet compact-btn">Close</button></div>
    <div class="usage-tools"><label for="usage-range">Period</label><select id="usage-range"><option value="7">Last 7 days</option><option value="30" selected>Last 30 days</option></select><button class="sub compact-btn" id="export-usage" disabled>Download CSV</button></div>
    <div id="key-usage-body" role="status"></div>
   </dialog>
  </div>
  <div id="integration" class="view">
   <section class="hero"><h1>Connect an app</h1><p>Use these settings in any client that accepts a custom OpenAI-compatible base URL.</p></section>
   <div class="overview-grid"><section class="panel card"><h2>Connection details</h2>
    <div class="config"><div><strong>Provider</strong><span>OpenAI-compatible</span></div><div><strong id="base-label">Base URL</strong><code id="base"></code><button class="sub compact-btn" id="copyBase">Copy URL</button></div><div id="alternate-base" hidden><strong id="alternate-label"></strong><code id="alternate-url"></code><button class="sub compact-btn" id="copyAlternate">Copy URL</button></div><div><strong>API key</strong><span>Generate one in <a href="#access">API keys</a>.</span></div></div><button class="sub" id="copy-setup">Copy connection details</button>
   </section><section class="panel card"><h2>What works</h2><p>Text chat, streaming responses and model discovery. No image input, embeddings, tool calls, or structured output.</p>
   <p>Open WebUI is one example. Other apps must let you change the base URL and support Chat Completions. An app that only accepts an OpenAI key without a custom URL can’t use PromptPort.</p><details><summary>Local or remote access?</summary><p>On your home network, use your own server’s LAN address. No domain or Cloudflare account is needed. For access away from home, use an HTTPS address you control with a tunnel or reverse proxy, or connect through a private VPN.</p><p id="remote-state"></p><p><a href="https://github.com/JNathan34/PromptPort/blob/main/docs/install.md#optional-remote-access" target="_blank" rel="noopener noreferrer">Remote access setup guide</a></p></details><details><summary>Example: Open WebUI</summary><p>Go to Admin Panel → Settings → Connections. Add an OpenAI connection with the Base URL and your PromptPort key. Choose one of the models it lists. If it asks for a model ID, copy one from the picker below.</p></details></section></div>
   <section class="panel card" id="models"><div class="card-row"><h2>OpenAI models</h2><button id="refreshModels" class="sub compact-btn">Refresh list</button></div>
    <p id="model-list-state" role="status">Checking the Codex model list…</p>
    <div class="model-controls">
     <div><label for="model-picker">Choose a model</label><select id="model-picker"><option value="promptport-codex">Automatic (promptport-codex)</option></select></div>
     <div><label for="effort-picker">Thinking effort</label><select id="effort-picker" aria-describedby="effort-help" disabled><option value="">Model default</option></select></div>
    </div><p id="effort-help" class="micro">Choices depend on the model.</p>
    <div class="kv"><code id="model-id">promptport-codex</code><button class="sub compact-btn" id="copyModel">Copy model ID</button><button class="sub compact-btn" id="saveModel">Set as default</button><button class="sub compact-btn" id="testModel" hidden>Test model</button></div>
    <p id="model-default" class="micro"></p><p id="model-result" role="status"></p>
    <details><summary>Example API request</summary><p class="micro">Send this JSON to <code class="inline-code">POST /v1/chat/completions</code>. Some apps let you set <code class="inline-code">reasoning_effort</code> as a custom parameter. When the request uses <code class="inline-code">promptport-codex</code>, it follows the saved model.</p><pre><code id="example-json"></code></pre><button class="sub compact-btn" id="copyExample">Copy JSON</button></details>
   </section>
  </div>
  <div id="security" class="view">
   <section class="hero"><h1>Settings</h1><p>Manage your dashboard appearance and sign-in.</p></section>
   <section class="panel card appearance"><h2>Appearance</h2><p>Choose a theme for this browser.</p><label for="theme-picker">Theme</label><select id="theme-picker"><option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option></select></section>
   <section class="panel card"><h2>Two-step verification</h2><p id="mfaState"></p><button id="mfa" class="sub">Set up authenticator</button><div id="totp"></div></section>
  </div>
 </div>`;
 setPage();
 const baseOnThisPage=state.base||state.localBase||state.remoteBase;
 const alternateBase=state.localSetup?state.remoteBase:state.localBase;
 output('base',baseOnThisPage);
 output('base-label',state.localSetup?'Local base URL':'Base URL');
 if(alternateBase&&alternateBase!==baseOnThisPage){get('alternate-base').hidden=false;output('alternate-label',state.localSetup?'Remote base URL':'Local base URL');output('alternate-url',alternateBase);}
 output('remote-state',state.remoteBase?'A remote address is configured for this installation. Use the URL that your client can reach.':'A remote address hasn’t been set up here. The local URL is ready to use on your home network.');
 output('mfaState',state.totp?'Authenticator enabled.':'Add a six-digit code from your authenticator app when you sign in.');
 get('mfa').hidden=state.totp;
 const automatic='promptport-codex';
 const picker=get('model-picker'),effort=get('effort-picker'),theme=get('theme-picker');
 theme.value=window.promptportTheme.get();
 theme.onchange=()=>window.promptportTheme.set(theme.value);
 let catalog={models:[],defaultModel:automatic,defaultEffort:null},loadedModels=false,modelLoad=0;
 const effortName=id=>id==='xhigh'?'Extra high':id.replace(/[-_]/g,' ').replace(/^./,c=>c.toUpperCase());
 function selectedRow(){
  const id=picker.value;
  return catalog.models.find(x=>id===automatic?x.isDefault:x.id===id);
 }
 function showEfforts(preferred=''){
  const model=selectedRow(),levels=model?.efforts||[];
  const fallback=el('option',model?.defaultEffort?'Model default ('+effortName(model.defaultEffort)+')':'Model default');fallback.value='';
  effort.replaceChildren(fallback,...levels.map(x=>{const o=el('option',effortName(x.id));o.value=x.id;return o;}));
  effort.disabled=!levels.length;
  effort.value=levels.some(x=>x.id===preferred)?preferred:'';
 }
 function example(){
  return JSON.stringify({model:picker.value,...(effort.value?{reasoning_effort:effort.value}:{}),messages:[{role:'user',content:'Hello!'}]},null,2);
 }
 function showSelectedModel(){
  output('model-id',picker.value);output('model-result','');get('copyModel').textContent='Copy model ID';get('copy-setup').textContent='Copy connection details';
  get('saveModel').hidden=!loadedModels||(picker.value===catalog.defaultModel&&effort.value===(catalog.defaultEffort||''));
  const levels=selectedRow()?.efforts||[];
  const level=levels.find(x=>x.id===effort.value);
  output('effort-help',level?.description||(!levels.length?'No selectable thinking levels reported for this model.':'Higher effort can take longer and use more of your allowance.'));
  output('example-json',example());get('copyExample').textContent='Copy JSON';
  get('testModel').hidden=!catalog.connected||catalog.unavailable;
  const selected=catalog.models.find(x=>x.id===catalog.defaultModel);
  const label=selected?.name||(catalog.defaultModel===automatic?'Codex automatic':catalog.defaultModel+' (not listed)');
  output('model-default',!loadedModels?'':'Saved default: '+label+' · '+(catalog.defaultEffort?effortName(catalog.defaultEffort):'Model default')+'. Applies to apps using promptport-codex unless they send an override.');
 }
 async function models(refresh=false){
  const request=++modelLoad;
  output('model-list-state','Checking the Codex model list…');
  try{
   const next=await api('provider/models'+(refresh?'?refresh=1':''));
   if(request!==modelLoad)return;
   const previouslySelected=loadedModels?picker.value:next.defaultModel;
   const previousEffort=loadedModels?effort.value:next.defaultEffort;
   loadedModels=true;catalog=next;
   const fallback=el('option','Automatic (Codex picks)');fallback.value=automatic;
   picker.replaceChildren(fallback,...next.models.map(m=>{const o=el('option',m.name+(m.isDefault?' (Codex default)':''));o.value=m.id;return o;}));
   picker.value=[...picker.options].some(x=>x.value===previouslySelected)?previouslySelected:automatic;
   output('model-list-state',next.unavailable?'Couldn’t load models. Try refreshing the list.':!next.connected?'Connect ChatGPT in Overview to see more models.':!next.models.length?'Codex didn’t return additional text models.':'Pick a model here or in your connected app. Use Test model to check access for your account.');
   showEfforts(previousEffort);showSelectedModel();
  }catch(e){if(request===modelLoad)output('model-list-state','Couldn’t load models. Try refreshing the list.');}
 }
 picker.addEventListener('change',()=>{showEfforts(picker.value===catalog.defaultModel?catalog.defaultEffort:'');showSelectedModel();});
 effort.addEventListener('change',showSelectedModel);
 const status=async()=>{
  const p=await api('provider');
  get('status').dataset.connected=String(p.connected);output('status',p.connected?'Connected':p.unavailable?'Unavailable':'Not connected');
  for(const id of ['disconnect','test','test-help'])get(id).classList.toggle('gone',!p.connected);
  get('connect').classList.toggle('gone',p.connected);
  output('provider-help',p.connected?'PromptPort is ready to ask Codex for replies.':'Connect the account whose Codex allowance you want to use.');
  return p.connected;
 };
 async function stats(){
  const x=await api('overview');for(const name of ['activeKeys','callsToday','lifetimeCalls'])output(name,x[name]??'–');output('tokensToday',showTokens(x.tokensToday));
 }
 const formatNumber=new Intl.NumberFormat();
 const number=n=>formatNumber.format(n||0);
 const inputTokens=t=>(t?.reportedInput||0)+(t?.estimatedInput||0);
 const outputTokens=t=>(t?.reportedOutput||0)+(t?.estimatedOutput||0);
 const showTokens=t=>t&&(t.reportedTurns||t.estimatedTurns)?(t.estimatedTurns?'~':'')+number(inputTokens(t)+outputTokens(t)):'–';
 const fmtDate=value=>new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(new Date(value));
 function windowName(w){
  const n=w.durationMins;
  if(!n)return w.kind==='primary'?'Primary window':'Secondary window';
  if(n%10080===0)return n===10080?'Weekly window':n/10080+'-week window';
  if(n%1440===0)return n/1440+'-day window';
  if(n%60===0)return n/60+'-hour window';
  return n+'-minute window';
 }
 async function usage(){
  const box=get('usage-body');box.replaceChildren(el('p','Checking usage…'));
  const info=await api('provider/usage');box.replaceChildren();
  if(info.unavailable){box.append(el('p','OpenAI usage is temporarily unavailable. Try refreshing in a minute.'));return;}
  if(!info.connected){box.append(el('p','Connect ChatGPT to see your Codex allowance.'));return;}
  if(!info.available){box.append(el('p','OpenAI didn’t return allowance figures for this connection.'));return;}
  for(const w of info.windows){
   const block=el('div'),title=el('strong',windowName(w)),amount=el('span',w.remaining+'% remaining'),head=el('div');
   block.className='usage-window';head.className='row';head.append(title,amount);
   const bar=el('progress');bar.max=100;bar.value=w.remaining;bar.setAttribute('aria-label',windowName(w)+' remaining');block.append(head,bar);
   if(w.resetsAt)block.append(el('small','Resets '+fmtDate(w.resetsAt*1000)));
   box.append(block);
  }
  const stamp=el('p','Reported by OpenAI for Codex, not API credits. Updated '+fmtDate(info.checkedAt)+'.');stamp.className='micro';box.append(stamp);
 }
 let usageKey=null,usageExport=null;
 const usageDialog=get('key-usage-dialog'),usageRange=get('usage-range'),usageBody=get('key-usage-body'),exportButton=get('export-usage');
 get('close-usage').onclick=()=>usageDialog.close();
 usageDialog.addEventListener('close',()=>{usageKey=null;usageExport=null;usageBody.replaceChildren();});
 async function loadKeyUsage(key){
  const days=usageRange.value;usageBody.replaceChildren(el('p','Loading token usage…'));exportButton.disabled=true;usageExport=null;
  try{
   const data=await api('keys/'+encodeURIComponent(key.id)+'/usage?days='+days);
   if(usageKey!==key||usageRange.value!==days||!usageDialog.open)return;
   usageBody.replaceChildren();
   if(!data.rows.length){usageBody.append(el('p','No token usage in this period. Tracking starts with the new usage release, so older chats won’t have totals.'));return;}
   usageExport=data;exportButton.disabled=false;
   const t=data.totals,stats=el('dl');stats.className='usage-stats';
   for(const [label,value] of [['Input',number(inputTokens(t))],['Output',number(outputTokens(t))],['Total',showTokens(t)]]){
    const part=el('div');part.append(el('dt',label),el('dd',value));stats.append(part);
   }
   usageBody.append(stats,el('p',number(t.reportedInput+t.reportedOutput)+' reported by Codex · '+number(t.estimatedInput+t.estimatedOutput)+' estimated from text'));
   const foot=el('p','Reported input includes cached input; reported output includes reasoning. Estimates don’t include hidden instructions or reasoning. Days use UTC.');foot.className='micro';usageBody.append(foot);
   const daysTable=el('table');daysTable.className='usage-days';daysTable.setAttribute('aria-label','Daily token activity (UTC)');
   const th=el('thead'),hr=el('tr'),tb=el('tbody');
   for(const name of ['UTC day','Input','Output','Total']){const h=el('th',name);h.scope='col';hr.append(h);}th.append(hr);
   for(const row of data.rows){const tr=el('tr');for(const value of [row.day,number(inputTokens(row)),number(outputTokens(row)),showTokens(row)])tr.append(el('td',value));tb.append(tr);}
   daysTable.append(th,tb);usageBody.append(daysTable);
  }catch(e){if(usageKey===key&&usageRange.value===days)usageBody.replaceChildren(el('p',e.message));}
 }
 usageRange.onchange=()=>{if(usageKey)void loadKeyUsage(usageKey);};
 exportButton.onclick=()=>{
  if(!usageExport)return;
  const header='date_utc,reported_input,reported_output,estimated_input,estimated_output,cached_input_subset,reasoning_output_subset,reported_turns,estimated_turns';
  const rows=usageExport.rows.map(x=>[x.day,x.reportedInput,x.reportedOutput,x.estimatedInput,x.estimatedOutput,x.cachedInput,x.reasoningOutput,x.reportedTurns,x.estimatedTurns].join(','));
  const url=URL.createObjectURL(new Blob([[header,...rows].join('\n')+'\n'],{type:'text/csv;charset=utf-8'}));
  const link=el('a');link.href=url;link.download='promptport-token-usage.csv';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
 };
 const getPermissions=k=>k.permissions||{mode:k.scope==='models'?'read_only':'all',models:'read',chatCompletions:k.scope==='models'?'none':'write'};
 const permissionLabels={all:'All',restricted:'Restricted',read_only:'Read only'};
 function permissionDetail(p){return [p.models==='read'?'Models':null,p.chatCompletions==='write'?'Chat completions':null].filter(Boolean).join(' · ');}
 let loadedKeys=[];
 function table(){
  const target=get('keys'),filter=get('key-filter').value;
  target.replaceChildren();const rows=loadedKeys.filter(x=>filter==='all'||(filter==='revoked'?!!x.revoked:!x.revoked));
  const empty=get('keys-empty');empty.hidden=rows.length>0;empty.textContent=filter==='active'?'No active keys. Create one to connect an app.':'No keys match this filter.';
  const cell=(v,label)=>{const td=el('td');td.dataset.label=label;td.append(el('span',v));return td;};
  for(const k of rows){
   const tr=el('tr'),name=el('th',k.name),statusCell=cell(k.revoked?'Revoked':'Active','Status');
   name.scope='row';statusCell.className=k.revoked?'key-revoked':'key-active';
   const p=getPermissions(k), permission=cell(permissionLabels[p.mode]||'Restricted','Permissions');
   if(p.mode==='restricted'){const detail=el('small',permissionDetail(p));detail.className='permission-detail';permission.querySelector('span').append(detail);}
   const action=el('td'), usageLink=el('button','Usage');action.className='key-actions';usageLink.className='sub compact-btn';
   usageLink.setAttribute('aria-label','View usage for '+k.name);
   usageLink.onclick=()=>{usageKey=k;usageRange.value='30';output('key-usage-title',k.name+' · token usage');usageDialog.showModal();void loadKeyUsage(k);};
   action.append(usageLink);
   if(!k.revoked){
    const edit=el('button','Edit');edit.className='sub compact-btn';edit.setAttribute('aria-label','Edit permissions for '+k.name);
    edit.onclick=()=>openKey(k);action.append(edit);
    const b=el('button','Revoke');b.className='sub compact-btn';b.setAttribute('aria-label','Revoke '+k.name);
    b.onclick=async()=>{if(!confirm('Revoke “'+k.name+'”? Apps using it will stop working.'))return;b.disabled=true;try{await api('keys/'+k.id,'DELETE');await Promise.all([list(),stats()]);}catch(e){output('notice',e.message);b.disabled=false;}};
    action.append(b);
   }
   tr.append(name,permission,cell(k.lastUsed?fmtDate(k.lastUsed):'Never','Last used'),cell(String(k.requests??0),'Chats'),cell(showTokens(k.tokens),'Tokens'),statusCell,action);target.append(tr);
  }
 }
 async function list(){loadedKeys=await api('keys');table();}
 get('key-filter').onchange=table;
 const dialog=get('key-dialog'),form=get('newKey'),newSecret=get('newSecret');
 let editing=null;
 const mode=()=>form.querySelector('input[name="permissionMode"]:checked').value;
 function updatePermissions(){
  const selected=mode(),custom=selected==='restricted';
  get('restricted-endpoints').hidden=!custom;
  get('perm-models').disabled=!custom;get('perm-chat').disabled=!custom;
  output('permission-hint',custom?'Choose which endpoints this key can use. Chat-only keys may need the model ID entered manually.':selected==='read_only'?'List models only. This key can’t send a message.':'List models and send chat completions.');
 }
 form.querySelectorAll('input[name="permissionMode"]').forEach(r=>r.addEventListener('change',updatePermissions));
 function openKey(key=null){
  editing=key;newSecret.replaceChildren();output('key-error','');form.reset();form.hidden=false;get('keyname').readOnly=!!key;
  if(key){const p=getPermissions(key);get('keyname').value=key.name;const radio=[...form.querySelectorAll('input[name="permissionMode"]')].find(x=>x.value===p.mode);if(radio)radio.checked=true;get('perm-models').value=p.models;get('perm-chat').value=p.chatCompletions;}
  updatePermissions();output('key-dialog-title',key?'Edit API key permissions':'Create an API key');output('key-save',key?'Save permissions':'Create key');dialog.showModal();(key?form.querySelector('input[name="permissionMode"]:checked'):get('keyname')).focus();
 }
 get('open-key').onclick=()=>openKey();
 get('close-key').onclick=()=>{newSecret.replaceChildren();dialog.close();};
 dialog.addEventListener('cancel',()=>newSecret.replaceChildren());
 dialog.addEventListener('close',()=>{editing=null;newSecret.replaceChildren();form.reset();});
 form.onsubmit=async e=>{
  e.preventDefault();const b=form.querySelector('button');b.disabled=true;output('key-error','');
  try{
   const permissions={mode:mode(),models:get('perm-models').value,chatCompletions:get('perm-chat').value};
   if(permissions.mode==='restricted'&&permissions.models==='none'&&permissions.chatCompletions==='none'){output('key-error','Allow at least one endpoint.');return;}
   if(editing){await api('keys/'+editing.id,'PATCH',{permissions});dialog.close();await list();return;}
   const d=await api('keys','POST',{name:get('keyname').value,permissions});form.hidden=true;output('key-dialog-title','Copy your new key');
   const display=el('code',d.token),copy=el('button','Copy key');copy.className='sub';
   newSecret.replaceChildren(el('p','You won’t be able to see this key after closing this window.'),display,copy);
   copy.onclick=async()=>{if(await copyText(d.token))copy.textContent='Copied';else output('key-error','Select the key and copy it manually.');};
   await Promise.all([list(),stats()]);
  }catch(e){output('key-error',e.message);}finally{b.disabled=false;}
 };
 get('logout').onclick=async()=>{try{await api('logout','POST');await draw();}catch(e){output('notice',e.message);}};
 act('copyBase',async()=>{if(await copyText(baseOnThisPage))get('copyBase').textContent='Copied';else output('notice','Select the URL and copy it manually.');});
 act('copyAlternate',async()=>{if(alternateBase&&await copyText(alternateBase))get('copyAlternate').textContent='Copied';else output('notice','Select the URL and copy it manually.');});
 act('copyModel',async()=>{if(await copyText(picker.value))get('copyModel').textContent='Copied';else output('notice','Select the model name and copy it manually.');});
 act('copy-setup',async()=>{const ok=await copyText('Base URL: '+baseOnThisPage+'\nModel: '+picker.value+(effort.value?'\nThinking effort: '+effort.value:'')+'\nAPI Key: <your PromptPort app key>');if(ok)get('copy-setup').textContent='Copied';else output('notice','Your browser blocked copying. Copy each field manually.');});
 act('copyExample',async()=>{if(await copyText(example()))get('copyExample').textContent='Copied';else output('model-result','Select the JSON to copy it manually.');});
 act('refreshModels',()=>models(true));
 act('saveModel',async()=>{
  const model=picker.value;
  try{
   const updated=await api('provider/models','PUT',{model,reasoning_effort:effort.value||null});
   catalog.defaultModel=updated.defaultModel;catalog.defaultEffort=updated.defaultEffort;
   if(picker.value===automatic)showEfforts(updated.defaultEffort);
   showSelectedModel();output('model-result','Default saved.');
  }catch(e){output('model-result',e.message);}
 });
 act('testModel',async()=>{
  const model=picker.value,level=effort.value;
  output('model-result','Waiting for a reply from Codex…');
  try{
   const result=await api('provider/test','POST',{model,reasoning_effort:level||null,useSavedDefault:false});
   const label=catalog.models.find(x=>x.id===result.model)?.name||result.model;
   const tokens=result.tokens;
   if(picker.value===model&&effort.value===level)output('model-result',label+' returned a reply.'+(result.effort?' '+effortName(result.effort)+' effort.':'')+(Number.isFinite(result.durationMs)?' '+(result.durationMs/1000).toFixed(1)+' s.':'')+(tokens?' '+(tokens.source==='estimated'?'About ':'')+number(tokens.input+tokens.output)+' tokens.':''));
   void usage().catch(()=>{});
  }catch(e){if(picker.value===model&&effort.value===level)output('model-result',e.message);}
 });
 act('refreshUsage',usage);
 act('test',async()=>{const n=get('device');n.replaceChildren(el('p','Waiting for a reply from Codex…'));try{await api('provider/test','POST');n.replaceChildren(el('p','Test passed. Codex returned a reply.'));await usage();}catch(e){n.replaceChildren();throw e;}});
 act('connect',async()=>{
  clearTimeout(timer);
  const request=api('provider/connect','POST'),automatic=startAutomaticCodeCopy(request);
  const d=await request,n=get('device'),hint=el('p','1. Copy this code.');hint.setAttribute('role','status');n.replaceChildren(hint);
  const code=el('code',d.code),copy=el('button','Copy code');copy.type='button';copy.className='sub';code.setAttribute('aria-label','OpenAI device code');
  const copied=()=>{if(!code.isConnected)return;hint.textContent='1. Code copied. Paste it on the OpenAI page.';copy.textContent='Copy again';};
  copy.onclick=async()=>{if(await copyText(d.code)){copied();return;}const range=document.createRange();range.selectNodeContents(code);const sel=window.getSelection();sel.removeAllRanges();sel.addRange(range);hint.textContent='1. Your browser blocked copying. Press and hold the code to copy it.';};
  const row=el('div');row.className='kv';row.append(code,copy);n.append(row,el('p','2. Open OpenAI, choose your sign-in method, and enter the code.'));
  const a=el('a','Open OpenAI sign-in');a.className='btn';a.href=d.url;a.target='_blank';a.rel='noopener noreferrer';n.append(a);
  const details=el('details');details.append(el('summary','Scan on another device'));qrcode(details,d.qr);n.append(details);
  void automatic.then(async ok=>{if(!code.isConnected)return;if(ok||await copyText(d.code))copied();}).catch(()=>{});
  const expires=Date.now()+14*60000;const poll=async()=>{try{if(await status()){n.replaceChildren(el('p','ChatGPT connected.'));await Promise.allSettled([usage(),models(true)]);return;}if(Date.now()<expires)timer=setTimeout(poll,3000);else n.replaceChildren(el('p','This sign-in attempt expired. Select Connect ChatGPT for a new code.'));}catch(e){output('notice',e.message);}};timer=setTimeout(poll,3000);
 });
 act('disconnect',async()=>{if(!confirm('Disconnect this ChatGPT account?'))return;clearTimeout(timer);await api('provider/disconnect','POST');get('device').replaceChildren();loadedModels=false;await Promise.all([status(),usage(),models()]);});
 act('mfa',async()=>{const d=await api('2fa/start','POST'),n=get('totp');n.replaceChildren();qrcode(n,d.qr);n.append(el('p','Scan with your authenticator app, or enter the setup key:'),el('code',d.manual));const f=el('form');f.id='mfaConfirm';f.innerHTML='<label for="mfaCode">Current code</label><input name="code" id="mfaCode" required inputmode="numeric" maxlength="6" autocomplete="one-time-code"><button>Enable authenticator</button>';n.append(f);submit('mfaConfirm',async v=>{await api('2fa/confirm','POST',v);await draw();});});
 await Promise.allSettled([models(),status().catch(e=>{output('status','Unavailable');output('notice',e.message);}),list().catch(e=>output('notice',e.message)),stats(),usage().catch(()=>{get('usage-body').replaceChildren(el('p','Usage is unavailable right now.'));})]);
}
draw().catch(e=>{root.textContent=e.message;});

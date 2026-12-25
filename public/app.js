// Desktop-site mode expands the layout viewport. Use that viewport, not touch
// capability, so a phone can intentionally choose the desktop workspace.
const compactView=matchMedia('(max-width:740px)');
function setPhoneLayout(){document.documentElement.classList.toggle('compact-layout',compactView.matches);}
setPhoneLayout();
compactView.addEventListener('change',setPhoneLayout);
const root=document.querySelector('#app');
let timer;
const tabs=['overview','access','security'];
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
   <section class="hero" id="overview"><h1>Overview</h1><p>Manage your ChatGPT connection and API keys.</p></section>
   <p id="notice" class="error" role="status"></p>
   <div class="workspace-grid">
    <div class="primary">
     <section class="card panel" id="account-link"><div class="card-row"><h2>ChatGPT</h2><span id="status" class="tag">Checking…</span></div><p>Connect your ChatGPT account to use it with PromptPort.</p><div class="buttonrow"><button id="connect">Connect ChatGPT</button><button id="disconnect" class="sub gone">Disconnect</button></div><div id="device"></div></section>
     <section class="card panel" id="access"><h2>API keys</h2><p>Make a separate key for each app. Keys are shown once.</p><form id="newKey" class="keys-form"><div><label for="keyname">Name</label><input name="name" id="keyname" placeholder="Open WebUI" required maxlength="64"></div><div><label for="scope">Permission</label><select id="scope" name="scope"><option value="chat">Chat and models</option><option value="models">Models only</option></select></div><button>Create key</button></form><div id="newSecret"></div><ul id="keys"></ul></section>
    </div>
    <div class="secondary">
     <section class="card panel" id="integration"><h2>Open WebUI</h2><ol class="instructions"><li>Add an OpenAI connection in <strong>Admin Panel → Settings → Connections</strong>.</li><li>Paste the URL below and a PromptPort key.</li><li>Select <strong>promptport-codex</strong>.</li></ol><div class="kv"><code id="base"></code><button class="sub" id="copyBase">Copy URL</button></div></section>
     <section class="card panel" id="security"><h2>Two-step verification</h2><p id="mfaState"></p><button id="mfa" class="sub">Set up authenticator</button><div id="totp"></div></section>
    </div>
   </div></div>`;
 setPage();
 output('base',state.base);output('mfaState',state.totp?'Authenticator enabled.':'Optional: use a six-digit code that refreshes every 30 seconds.');
 get('mfa').hidden=state.totp;
 const status=async()=>{const p=await api('provider');get('status').dataset.connected=String(p.connected);output('status',p.connected?'Connected':p.unavailable?'Runner unavailable':'Not connected');get('disconnect').classList.toggle('gone',!p.connected);get('connect').classList.toggle('gone',p.connected);return p.connected;};
 const list=async()=>{const ks=await api('keys');const target=get('keys');target.replaceChildren();for(const k of ks.filter(x=>!x.revoked)){const li=el('li');li.className='row';li.append(el('span',k.name+' · '+k.scope));const b=el('button','Revoke');b.className='sub';b.addEventListener('click',async()=>{if(!confirm('Revoke this app key?'))return;try{await api('keys/'+k.id,'DELETE');await list();}catch(e){output('notice',e.message);}});li.append(b);target.append(li);}};
 get('logout').onclick=async()=>{try{await api('logout','POST');await draw();}catch(e){output('notice',e.message);}};
 act('copyBase',async()=>{if(!navigator.clipboard){output('notice','Select the URL and copy it manually.');return;}await navigator.clipboard.writeText(state.base);get('copyBase').textContent='Copied';});
 act('connect',async()=>{clearTimeout(timer);
 const request=api('provider/connect','POST');const automatic=startAutomaticCodeCopy(request);
 const d=await request,n=get('device');const hint=el('p','1. Copy this code.');hint.setAttribute('role','status');n.replaceChildren(hint);
 const code=el('code',d.code),copy=el('button','Copy code');copy.type='button';copy.className='sub';code.setAttribute('aria-label','OpenAI device code');
 const copied=()=>{if(!code.isConnected)return;hint.textContent='1. Code copied. Paste it on the OpenAI page.';copy.textContent='Copy again';};
 copy.onclick=async()=>{if(await copyText(d.code)){copied();return;}const range=document.createRange();range.selectNodeContents(code);const sel=window.getSelection();sel.removeAllRanges();sel.addRange(range);hint.textContent='1. Your browser blocked copying. Press and hold the code to copy it.';};
 const row=el('div');row.className='kv';row.append(code,copy);n.append(row,el('p','2. Open OpenAI, choose Continue with Google, then enter the code.'));
 const a=el('a','Open OpenAI sign-in');a.className='btn';a.href=d.url;a.target='_blank';a.rel='noopener noreferrer';n.append(a,el('p','If OpenAI asks you to enable device-code sign-in, follow its prompt and try again.'));const details=el('details');details.append(el('summary','Scan instead on another device'));qrcode(details,d.qr);n.append(details);
 void automatic.then(async ok=>{if(!code.isConnected)return;if(ok||await copyText(d.code))copied();}).catch(()=>{});
  const expires=Date.now()+12*60000;const poll=async()=>{try{if(await status()){n.replaceChildren(el('p','ChatGPT connected.'));return;}if(Date.now()<expires)timer=setTimeout(poll,3000);else n.append(el('p','If the code has expired, start again.'));}catch(e){output('notice',e.message);}};timer=setTimeout(poll,3000);
 });
 act('disconnect',async()=>{if(!confirm('Disconnect this ChatGPT account?'))return;await api('provider/disconnect','POST');get('device').replaceChildren();await status();});
 submit('newKey',async value=>{const d=await api('keys','POST',value),n=get('newSecret'),b=el('button','Copy key');b.className='sub';n.replaceChildren(el('p','Copy this now. It won’t be shown again.'),el('code',d.token),b);b.onclick=async()=>{try{await navigator.clipboard.writeText(d.token);b.textContent='Copied';}catch{output('notice','Select the key and copy it manually.');}};await list();});
 act('mfa',async()=>{const d=await api('2fa/start','POST'),n=get('totp');n.replaceChildren();qrcode(n,d.qr);n.append(el('p','Scan with an authenticator app, or enter the setup key:'),el('code',d.manual));const f=el('form');f.id='mfaConfirm';f.innerHTML='<label for="mfaCode">Current code</label><input name="code" id="mfaCode" required inputmode="numeric" maxlength="6" autocomplete="one-time-code"><button>Enable authenticator</button>';n.append(f);submit('mfaConfirm',async v=>{await api('2fa/confirm','POST',v);await draw();});});
 await Promise.all([status(),list()]);
}
draw().catch(e=>{root.textContent=e.message;});

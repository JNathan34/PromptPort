const root=document.querySelector('#app');
let timer;
const get=id=>document.getElementById(id);
function el(tag,t){const n=document.createElement(tag);if(t)n.textContent=t;return n;}
async function api(path,method='GET',data){
 const r=await fetch('/admin/'+path,{method,credentials:'same-origin',...(data?{body:JSON.stringify(data),headers:{'Content-Type':'application/json'}}:{})});
 const x=await r.json();if(!r.ok)throw Error(x.error?.message||'Please try again.');return x;
}
const output=(id,value)=>{get(id).textContent=value;};
function act(id,f){get(id).addEventListener('click',async e=>{const b=e.currentTarget;b.disabled=true;output('notice','');try{await f();}catch(e){output('notice',e.message);}finally{b.disabled=false;}});}
function submit(id,f){get(id).addEventListener('submit',async e=>{e.preventDefault();const form=e.currentTarget,b=form.querySelector('button');b.disabled=true;output('notice','');try{await f(Object.fromEntries(new FormData(form)));}catch(e){output('notice',e.message);}finally{b.disabled=false;}});}
function qrcode(parent,data){const im=el('img');im.className='qr';im.alt='Sign-in QR code';im.src=data;parent.append(im);}
async function draw(){
 clearTimeout(timer);const state=await api('state');
 if(!state.logged){
  const setup=!state.configured;
  const accessSetup=setup&&state.setupMode==='access';
  if(!setup&&location.pathname==='/setup'){location.replace('/');return;}
  if(accessSetup&&location.pathname!=='/setup'){
   root.innerHTML='<section class="card auth"><div class="eyebrow">FIRST RUN</div><h1>Set up PromptPort</h1><p>Verify your email, then pick a username and password. No terminal needed.</p><a class="btn" href="/setup">Start setup</a></section>';
   return;
  }
  root.innerHTML=`<section class="card auth"><div class="eyebrow">${setup?'FIRST RUN':'ADMIN ACCESS'}</div><h1>${setup?'Set up PromptPort':'Welcome back'}</h1><p>${setup?'Create the one admin account for this installation.':'Sign in to manage your provider and app keys.'}</p><form id="account">${setup&&!accessSetup?'<label for="token">Installation token</label><input id="token" name="token" required autocomplete="off">':''}<label for="name">Username</label><input id="name" name="name" required autocomplete="username"><label for="password">Password</label><input id="password" name="password" type="password" required autocomplete="${setup?'new-password':'current-password'}" ${setup?'minlength="14"':''}>${setup?'':'<label for="code">Authenticator code (if enabled)</label><input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6">' }<button>${setup?'Create admin':'Sign in'}</button></form><p id="notice" class="error" role="status"></p></section>`;
  submit('account',async values=>{if(accessSetup){
 const r=await fetch('/setup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(values)});
 const x=await r.json();if(!r.ok)throw Error(x.error?.message||'Verify your email again.');location.replace('/');return;
 }await api(setup?'setup':'login','POST',values);await draw();});return;
 }
 root.innerHTML=`<section class="hero"><div class="row"><span class="eyebrow">CONTROL ROOM</span><button id="logout" class="sub">Sign out</button></div><h1>Your gateway</h1><p>Connect your own ChatGPT account, then create a separate key for each app.</p></section><p id="notice" class="error" role="status"></p><div class="grid"><section class="card"><div class="row"><h2>ChatGPT connection</h2><span id="status" class="tag">Checking…</span></div><p>Choose Continue with Google on the official OpenAI sign-in page if that’s how you access ChatGPT.</p><div class="buttonrow"><button id="connect">Connect ChatGPT</button><button id="disconnect" class="sub gone">Disconnect</button></div><div id="device"></div></section><section class="card"><h2>Connect Open WebUI</h2><p>Add an OpenAI connection in Admin Panel → Settings → Connections. Paste this base URL and a PromptPort key.</p><code id="base"></code><p>Model: <strong>promptport-codex</strong>. Text and streaming only.</p></section></div><div class="grid"><section class="card"><h2>App keys</h2><p>Each key is shown once. Revoke it whenever you need to.</p><form id="newKey"><label for="keyname">Name</label><input name="name" id="keyname" placeholder="Open WebUI" required maxlength="64"><label for="scope">Permission</label><select id="scope" name="scope"><option value="chat">List models and send chat</option><option value="models">List models only</option></select><button>Create key</button></form><div id="newSecret"></div><ul id="keys"></ul></section><section class="card"><h2>Admin security</h2><p id="mfaState"></p><button id="mfa" class="sub">Set up authenticator</button><div id="totp"></div></section></div>`;
 output('base',state.base);output('mfaState',state.totp?'Authenticator enabled.':'Optional: use a six-digit code that refreshes every 30 seconds.');
 get('mfa').hidden=state.totp;
 const status=async()=>{const p=await api('provider');output('status',p.connected?'Connected':p.unavailable?'Runner unavailable':'Not connected');get('disconnect').classList.toggle('gone',!p.connected);get('connect').classList.toggle('gone',p.connected);return p.connected;};
 const list=async()=>{const ks=await api('keys');const target=get('keys');target.replaceChildren();for(const k of ks.filter(x=>!x.revoked)){const li=el('li');li.className='row';li.append(el('span',k.name+' · '+k.scope));const b=el('button','Revoke');b.className='sub';b.addEventListener('click',async()=>{if(!confirm('Revoke this app key?'))return;try{await api('keys/'+k.id,'DELETE');await list();}catch(e){output('notice',e.message);}});li.append(b);target.append(li);}};
 act('logout',async()=>{await api('logout','POST');await draw();});
 act('connect',async()=>{clearTimeout(timer);const d=await api('provider/connect','POST'),n=get('device');n.replaceChildren(el('p','Open the official sign-in page and enter this code:'),el('code',d.code));const a=el('a','Open OpenAI sign-in');a.className='btn';a.href=d.url;a.target='_blank';a.rel='noopener noreferrer';n.append(a);qrcode(n,d.qr);
  const expires=Date.now()+12*60000;const poll=async()=>{try{if(await status()){n.replaceChildren(el('p','ChatGPT connected.'));return;}if(Date.now()<expires)timer=setTimeout(poll,3000);else n.append(el('p','If the code has expired, start again.'));}catch(e){output('notice',e.message);}};timer=setTimeout(poll,3000);
 });
 act('disconnect',async()=>{if(!confirm('Disconnect this ChatGPT account?'))return;await api('provider/disconnect','POST');get('device').replaceChildren();await status();});
 submit('newKey',async value=>{const d=await api('keys','POST',value),n=get('newSecret'),b=el('button','Copy key');b.className='sub';n.replaceChildren(el('p','Copy this now. It won’t be shown again.'),el('code',d.token),b);b.onclick=async()=>{try{await navigator.clipboard.writeText(d.token);b.textContent='Copied';}catch{output('notice','Select the key and copy it manually.');}};await list();});
 act('mfa',async()=>{const d=await api('2fa/start','POST'),n=get('totp');n.replaceChildren();qrcode(n,d.qr);n.append(el('p','Scan with an authenticator app, or enter the setup key:'),el('code',d.manual));const f=el('form');f.id='mfaConfirm';f.innerHTML='<label for="mfaCode">Current code</label><input name="code" id="mfaCode" required inputmode="numeric" maxlength="6" autocomplete="one-time-code"><button>Enable authenticator</button>';n.append(f);submit('mfaConfirm',async v=>{await api('2fa/confirm','POST',v);await draw();});});
 await Promise.all([status(),list()]);
}
draw().catch(e=>{root.textContent=e.message;});

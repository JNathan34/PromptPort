import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:net';
import {TOTP,Secret} from 'otpauth';
import {once} from 'node:events';
test('setup, app keys, account connection, chat/SSE, scope, revocation and 2FA',async()=>{
 const tmp=await mkdtemp(join(tmpdir(),'pp-test-'));
 const fake=join(tmp,'mock-codex');await writeFile(fake,`#!/usr/bin/env node
const rl=require('node:readline').createInterface({input:process.stdin});
const line=m=>console.log(JSON.stringify(m));
rl.on('line',text=>{const m=JSON.parse(text);if(m.id===undefined)return;
const result={'account/read':{account:{type:'chatgpt'}},'account/login/start':{type:'chatgptDeviceCode',loginId:'fixture',verificationUrl:'https://auth.openai.com/codex/device',userCode:'TEST-ONLY'},'thread/start':{thread:{id:'t'}},'turn/start':{turn:{id:'r'}}}[m.method]||{};
line({id:m.id,result});if(m.method==='turn/start'){
line({method:'item/agentMessage/delta',params:{threadId:'t',delta:'PONG'}});
line({method:'turn/completed',params:{threadId:'t',turn:{status:'completed'}}});
}});
`,{mode:0o700});
 const probe=createServer();probe.listen(0,'127.0.0.1');await once(probe,'listening');const port=probe.address().port;await new Promise(r=>probe.close(r));const origin='http://127.0.0.1:'+port;
 const p=spawn(process.execPath,['server.mjs'],{env:{...process.env,PP_DATA:tmp,PORT:port,PP_ORIGIN:origin,CODEX_BIN:fake}});let cookie;
 const call=(path,method='GET',data,token)=>fetch(origin+path,{method,headers:{origin,...(cookie?{cookie}:{}),...(token?{authorization:'Bearer '+token}:{}),...(data?{'content-type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{})});
 try{
  for(let i=0;;i++){try{assert.equal((await call('/healthz')).status,200);break;}catch(e){if(i===40)throw e;await new Promise(r=>setTimeout(r,50));}}
  const token=(await readFile(join(tmp,'setup-token'),'utf8')).trim();
  const base={token,name:'jacob',password:'fixture-passphrase-only'};
  assert.equal((await call('/admin/setup','POST',{...base,token:'wrong'})).status,403);
  const setup=await call('/admin/setup','POST',base);assert.equal(setup.status,200);cookie=setup.headers.get('set-cookie').split(';')[0];
  assert.equal((await call('/admin/setup','POST',base)).status,409);
  assert.match(await (await call('/')).text(),/PromptPort/);
  assert.equal((await (await call('/admin/provider/connect','POST')).json()).code,'TEST-ONLY');
  const chat=await (await call('/admin/keys','POST',{name:'Open WebUI',scope:'chat'})).json();
  const model=await (await call('/admin/keys','POST',{name:'Read-only',scope:'models'})).json();
  assert.equal((await call('/v1/models')).status,401);
  assert.equal((await (await call('/v1/models','GET',null,chat.token)).json()).data[0].id,'promptport-codex');
  const req={model:'promptport-codex',messages:[{role:'user',content:'Ping'}]};
  assert.equal((await call('/v1/chat/completions','POST',req,model.token)).status,403);
  assert.equal((await (await call('/v1/chat/completions','POST',req,chat.token)).json()).choices[0].message.content,'PONG');
  const s=await call('/v1/chat/completions','POST',{...req,stream:true},chat.token);
  assert.match(s.headers.get('content-type'),/event-stream/);const stream=await s.text();assert.match(stream,/"content":"PONG"/);assert.match(stream,/data: \[DONE\]/);
  assert.equal((await call('/admin/keys/'+chat.id,'DELETE')).status,200);
  assert.equal((await call('/v1/models','GET',null,chat.token)).status,401);
  const otp=await (await call('/admin/2fa/start','POST')).json();assert.match(otp.qr,/^data:image\/png/);
  const code=new TOTP({secret:Secret.fromBase32(otp.manual)}).generate({timestamp:Date.now()-30000});
  assert.equal((await call('/admin/2fa/confirm','POST',{code})).status,200);
  await call('/admin/logout','POST');cookie=null;
  assert.equal((await call('/admin/login','POST',base)).status,401);
  const fresh=new TOTP({secret:Secret.fromBase32(otp.manual)}).generate();
  assert.equal((await call('/admin/login','POST',{...base,code:fresh})).status,200);
 }finally{p.kill();await once(p,'exit');await rm(tmp,{recursive:true,force:true});}
});

test('Access bootstrap denies missing or forged assertions and disables token setup',async()=>{
 const tmp=await mkdtemp(join(tmpdir(),'pp-access-'));
 const probe=createServer();probe.listen(0,'127.0.0.1');await once(probe,'listening');const port=probe.address().port;await new Promise(r=>probe.close(r));
 const origin='https://promptport.example.com';
 const p=spawn(process.execPath,['server.mjs'],{env:{...process.env,PP_DATA:tmp,PORT:port,PP_ORIGIN:origin,PP_SETUP_EMAIL:'owner@example.com',PP_ACCESS_ISSUER:'https://promptport-test.cloudflareaccess.com',PP_ACCESS_AUDIENCE:'test-audience'}});
 const call=(path,opt)=>fetch('http://127.0.0.1:'+port+path,opt);
 try{
  for(let i=0;;i++){try{assert.equal((await call('/healthz')).status,200);break;}catch(e){if(i===40)throw e;await new Promise(r=>setTimeout(r,50));}}
  assert.equal((await (await call('/admin/state')).json()).setupMode,'access');
  const opts={method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({name:'notowner',password:'fixture-passphrase-only'})};
  assert.equal((await call('/setup',opts)).status,403);
  assert.equal((await call('/setup',{...opts,headers:{...opts.headers,'cf-access-jwt-assertion':'not-a-valid-token'}})).status,403);
  assert.notEqual((await call('/admin/setup',opts)).status,200);
  assert.equal((await (await call('/admin/state')).json()).configured,false);
 }finally{p.kill();await once(p,'exit');await rm(tmp,{recursive:true,force:true});}
});

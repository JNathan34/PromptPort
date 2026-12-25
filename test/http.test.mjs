import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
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
let turns=0,selected,connected=true;
const first={data:[{model:'fixture-sol',displayName:'Fixture Sol',isDefault:true,inputModalities:['text']},{model:'fixture-hidden',hidden:true},{model:'fixture-image',inputModalities:['image']}],nextCursor:'page-two'};
const second={data:[{model:'fixture-luna',displayName:'Fixture Luna',inputModalities:['text']},{model:'fixture-sol'},{model:'promptport-codex'},{model:'bad model'}],nextCursor:null};
rl.on('line',text=>{const m=JSON.parse(text);if(m.id===undefined)return;
if(m.method==='thread/start')selected=m.params.model;
if(m.method==='account/logout')connected=false;
const result={'model/list':m.params.cursor==='page-two'?second:first,'account/read':{account:connected?{type:'chatgpt',planType:'plus'}:null},'account/rateLimits/read':{rateLimitsByLimitId:{codex:{primary:{usedPercent:40,windowDurationMins:300,resetsAt:2000000000},secondary:{usedPercent:15,windowDurationMins:10080,resetsAt:2000500000}}}},'account/login/start':{type:'chatgptDeviceCode',loginId:'fixture',verificationUrl:'https://auth.openai.com/codex/device',userCode:'TEST-ONLY'},'thread/start':{thread:{id:'t'}},'turn/start':{turn:{id:'r'}}}[m.method]||{};
line({id:m.id,result});if(m.method==='turn/start'){
line({method:'item/agentMessage/delta',params:{threadId:'t',delta:selected?'MODEL '+selected:'PONG'}});
turns++;
if(turns<=3)for(const input of [10,240])line({method:'thread/tokenUsage/updated',params:{threadId:'t',turnId:'r',tokenUsage:{total:{inputTokens:input,outputTokens:20,cachedInputTokens:5,reasoningOutputTokens:3}}}});
line({method:'turn/completed',params:{threadId:'t',turn:{status:'completed'}}});
}});
`,{mode:0o700});
 const probe=createServer();probe.listen(0,'127.0.0.1');await once(probe,'listening');const port=probe.address().port;await new Promise(r=>probe.close(r));const origin='http://127.0.0.1:'+port;
 const p=spawn(process.execPath,['server.mjs'],{env:{...process.env,PP_DATA:tmp,PORT:0,PP_LOCAL_PORT:port,PP_ORIGIN:'',CODEX_BIN:fake}});let cookie;
 const call=(path,method='GET',data,token)=>fetch(origin+path,{method,headers:{origin,...(cookie?{cookie}:{}),...(token?{authorization:'Bearer '+token}:{}),...(data?{'content-type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{})});
 try{
  for(let i=0;;i++){try{assert.equal((await call('/healthz')).status,200);break;}catch(e){if(i===40)throw e;await new Promise(r=>setTimeout(r,50));}}
  const base={name:'jacob',password:'fixture8'};
  assert.equal((await call('/admin/setup','POST',{...base,password:'1234567'})).status,400);
  const setup=await call('/admin/setup','POST',base);assert.equal(setup.status,200);cookie=setup.headers.get('set-cookie').split(';')[0];
  assert.equal((await call('/admin/setup','POST',base)).status,409);
  const localOnly=await (await call('/admin/state')).json();
  assert.equal(localOnly.localBase,origin+'/v1');assert.equal(localOnly.remoteBase,null);
  assert.match(await (await call('/')).text(),/PromptPort/);
  assert.equal((await (await call('/admin/provider/connect','POST')).json()).code,'TEST-ONLY');
  const usage=await (await call('/admin/provider/usage')).json();
  assert.deepEqual(usage.windows.map(x=>x.remaining),[60,85]);
  assert.equal(usage.windows[0].durationMins,300);
  assert.equal((await call('/admin/provider/test','POST')).status,200);
  const chat=await (await call('/admin/keys','POST',{name:'Open WebUI',scope:'chat'})).json();
  const model=await (await call('/admin/keys','POST',{name:'Read-only',scope:'models'})).json();
  assert.equal((await call('/v1/models')).status,401);
  assert.equal((await (await call('/v1/models','GET',null,chat.token)).json()).data[0].id,'promptport-codex');
  const req={model:'promptport-codex',messages:[{role:'user',content:'Ping'}]};
  assert.equal((await call('/v1/chat/completions','POST',req,model.token)).status,403);
  const plain=await (await call('/v1/chat/completions','POST',req,chat.token)).json();
  assert.equal(plain.choices[0].message.content,'PONG');
  assert.deepEqual(plain.usage,{prompt_tokens:240,completion_tokens:20,total_tokens:260,prompt_tokens_details:{cached_tokens:5},completion_tokens_details:{reasoning_tokens:3}});
  const s=await call('/v1/chat/completions','POST',{...req,stream:true,stream_options:{include_usage:true}},chat.token);
  assert.match(s.headers.get('content-type'),/event-stream/);const stream=await s.text();assert.match(stream,/"content":"PONG"/);assert.match(stream,/data: \[DONE\]/);
  assert.match(stream,/"total_tokens":260/);
  const fallback=await (await call('/v1/chat/completions','POST',req,chat.token)).json();
  assert.equal(fallback.choices[0].message.content,'PONG');assert.equal(fallback.usage,undefined);
  const stats=await (await call('/admin/overview')).json();
  assert.equal(stats.activeKeys,2);assert.equal(stats.callsToday,3);assert.equal(stats.lifetimeCalls,3);
  assert.equal(stats.tokensToday.reportedInput,480);assert.equal(stats.tokensToday.reportedOutput,40);
  assert.equal(stats.tokensToday.reportedTurns,2);assert.equal(stats.tokensToday.estimatedTurns,1);
  assert.ok(stats.tokensToday.estimatedInput>0);assert.ok(stats.tokensToday.estimatedOutput>0);
  const history=await (await call('/admin/keys/'+chat.id+'/usage?days=7')).json();
  assert.equal(history.range,7);assert.equal(history.rows.length,1);assert.equal(history.totals.cachedInput,10);assert.equal(history.totals.reasoningOutput,6);
  assert.equal((await fetch(origin+'/admin/keys/'+chat.id+'/usage')).status,401);
  const listing=await (await call('/admin/keys')).json();
  const used=listing.find(x=>x.id===chat.id);
  assert.equal(used.requests,3);assert.equal(used.tokens.estimatedTurns,1);assert.ok(used.lastUsed);assert.equal(used.digest,undefined);
  assert.equal(listing.find(x=>x.id===chat.id).permissions.mode,'all');
  assert.equal(listing.find(x=>x.id===model.id).permissions.mode,'read_only');
  assert.equal((await call('/admin/keys','POST',{name:'Empty',permissions:{mode:'restricted',models:'none',chatCompletions:'none'}})).status,400);
  const custom=await (await call('/admin/keys','POST',{name:'Chat only',permissions:{mode:'restricted',models:'none',chatCompletions:'write'}})).json();
  assert.equal((await call('/v1/models','GET',null,custom.token)).status,403);
  assert.equal((await call('/v1/chat/completions','POST',req,custom.token)).status,200);
  const edit=await (await call('/admin/keys/'+custom.id,'PATCH',{permissions:{mode:'restricted',models:'read',chatCompletions:'none'}})).json();
  assert.deepEqual(edit.permissions,{mode:'restricted',models:'read',chatCompletions:'none'});
  assert.equal((await call('/v1/models','GET',null,custom.token)).status,200);
  assert.equal((await call('/v1/chat/completions','POST',req,custom.token)).status,403);
  assert.equal((await call('/admin/keys/'+model.id,'PATCH',{permissions:{mode:'all'}})).status,200);
  assert.equal((await call('/v1/chat/completions','POST',req,model.token)).status,200);
  assert.equal((await call('/admin/keys/'+chat.id,'DELETE')).status,200);
  assert.equal((await call('/v1/models','GET',null,chat.token)).status,401);
  const catalog=await (await call('/admin/provider/models?refresh=1')).json();
  assert.deepEqual(catalog.models.map(x=>x.id),['fixture-sol','fixture-luna']);
  assert.equal(catalog.models[0].name,'Fixture Sol');assert.equal(catalog.defaultModel,'promptport-codex');
  assert.deepEqual((await (await call('/v1/models','GET',null,model.token)).json()).data.map(x=>x.id),['promptport-codex','fixture-sol','fixture-luna']);
  assert.equal((await fetch(origin+'/admin/provider/models')).status,401);
  assert.equal((await call('/admin/provider/models','PUT',{model:'fixture-hidden'})).status,400);
  assert.equal((await call('/v1/chat/completions','POST',{...req,model:'unlisted',stream:true},model.token)).status,400);
  const explicit=await (await call('/v1/chat/completions','POST',{...req,model:'fixture-luna'},model.token)).json();
  assert.equal(explicit.choices[0].message.content,'MODEL fixture-luna');assert.equal(explicit.model,'fixture-luna');
  const save=await (await call('/admin/provider/models','PUT',{model:'fixture-sol'})).json();assert.equal(save.defaultModel,'fixture-sol');
  const aliased=await call('/v1/chat/completions','POST',{...req,stream:true},model.token);
  assert.match(await aliased.text(),/MODEL fixture-sol/);
  const verify=await (await call('/admin/provider/test','POST',{model:'fixture-luna'})).json();assert.equal(verify.model,'fixture-luna');
  assert.equal((await call('/admin/provider/disconnect','POST')).status,200);
  const closed=await (await call('/admin/provider/models')).json();assert.equal(closed.connected,false);assert.equal(closed.defaultModel,'promptport-codex');
  assert.deepEqual((await (await call('/v1/models','GET',null,model.token)).json()).data.map(x=>x.id),['promptport-codex']);
  const otp=await (await call('/admin/2fa/start','POST')).json();assert.match(otp.qr,/^data:image\/png/);
  const code=new TOTP({secret:Secret.fromBase32(otp.manual)}).generate({timestamp:Date.now()-30000});
  assert.equal((await call('/admin/2fa/confirm','POST',{code})).status,200);
  await call('/admin/logout','POST');cookie=null;
  assert.equal((await call('/admin/login','POST',base)).status,401);
  const fresh=new TOTP({secret:Secret.fromBase32(otp.manual)}).generate();
  assert.equal((await call('/admin/login','POST',{...base,code:fresh})).status,200);
 }finally{p.kill();await once(p,'exit');await rm(tmp,{recursive:true,force:true});}
});

test('remote setup is closed before and after local admin creation',async()=>{
 const tmp=await mkdtemp(join(tmpdir(),'pp-listeners-'));
 async function port(){const p=createServer();p.listen(0,'127.0.0.1');await once(p,'listening');const n=p.address().port;await new Promise(r=>p.close(r));return n;}
 const local=await port(), remote=await port();const publicOrigin='https://promptport.example.com';
 const child=spawn(process.execPath,['server.mjs'],{env:{...process.env,PP_DATA:tmp,PORT:remote,PP_LOCAL_PORT:local,PP_ORIGIN:publicOrigin,PP_LAN_ORIGIN:'http://127.0.0.1:'+local}});
 const form={name:'owner',password:'local-fixture-only-123'};
 const localOrigin='http://127.0.0.1:'+local;
 function post(port,path,origin,host){return fetch('http://127.0.0.1:'+port+path,{method:'POST',headers:{origin,'content-type':'application/json',...(host?{host}:{})},body:JSON.stringify(form)});}
 try{
  for(let i=0;;i++){try{assert.equal((await fetch(localOrigin+'/healthz')).status,200);break;}catch(e){if(i===40)throw e;await new Promise(r=>setTimeout(r,50));}}
  const remoteBase='http://127.0.0.1:'+remote;
  const state=async base=>(await fetch(base+'/admin/state')).json();
  assert.equal((await state(remoteBase)).localSetup,false);assert.equal((await state(remoteBase)).localBase,undefined);
  assert.equal((await state(localOrigin)).localSetup,true);
  assert.equal((await post(remote,'/admin/setup',publicOrigin)).status,403);
  assert.equal((await post(local,'/admin/setup','https://attacker.example')).status,403);
  assert.equal((await post(local,'/admin/setup',localOrigin)).status,200);
  assert.equal((await state(remoteBase)).configured,true);
  assert.equal((await post(local,'/admin/setup',localOrigin)).status,409);
  const signed=await post(remote,'/admin/login',publicOrigin);assert.equal(signed.status,200);assert.match(signed.headers.get('set-cookie'),/__Host-promptport.*Secure/);
  const settings=await (await fetch(remoteBase+'/admin/state',{headers:{cookie:signed.headers.get('set-cookie').split(';')[0]}})).json();
  assert.equal(settings.base,publicOrigin+'/v1');
  assert.equal(settings.localBase,localOrigin+'/v1');
  assert.equal(settings.remoteBase,publicOrigin+'/v1');
 }finally{child.kill();await once(child,'exit');await rm(tmp,{recursive:true,force:true});}
});

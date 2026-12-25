import http from 'node:http';
import {randomBytes,randomUUID,createHash,scryptSync,timingSafeEqual} from 'node:crypto';
import {readFileSync,mkdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {Secret,TOTP} from 'otpauth';
import QR from 'qrcode';
import {isIP} from 'node:net';
import {runner} from './runner.mjs';
import {standardUsage} from './token-usage.mjs';
import {keyPermissions,parseKeyPermissions} from './key-permissions.mjs';
process.umask(0o077);
const data=resolve(process.env.PP_DATA||'./data');mkdirSync(data,{recursive:true,mode:0o700});
const db=new DatabaseSync(join(data,'promptport.db'));db.exec(`
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS admin(id INTEGER PRIMARY KEY CHECK(id=1), name TEXT, hash TEXT, salt TEXT, totp TEXT, laststep INTEGER DEFAULT -1);
CREATE TABLE IF NOT EXISTS sessions(digest TEXT PRIMARY KEY, expires INTEGER, pending TEXT);
CREATE TABLE IF NOT EXISTS keys(id TEXT PRIMARY KEY, digest TEXT UNIQUE, name TEXT, scope TEXT, created INTEGER, revoked INTEGER,last_used INTEGER,requests INTEGER NOT NULL DEFAULT 0,permission_mode TEXT);
CREATE TABLE IF NOT EXISTS day_counts(day TEXT PRIMARY KEY, completed INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS key_token_days(
 key_id TEXT NOT NULL, day TEXT NOT NULL,
 reported_input INTEGER NOT NULL DEFAULT 0,reported_output INTEGER NOT NULL DEFAULT 0,
 estimated_input INTEGER NOT NULL DEFAULT 0,estimated_output INTEGER NOT NULL DEFAULT 0,
 cached_input INTEGER NOT NULL DEFAULT 0, reasoning_output INTEGER NOT NULL DEFAULT 0,
 reported_turns INTEGER NOT NULL DEFAULT 0, estimated_turns INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(key_id,day)
);
`);
const keyColumns=new Set(db.prepare('PRAGMA table_info(keys)').all().map(x=>x.name));
if(!keyColumns.has('last_used'))db.exec('ALTER TABLE keys ADD COLUMN last_used INTEGER');
if(!keyColumns.has('requests'))db.exec('ALTER TABLE keys ADD COLUMN requests INTEGER NOT NULL DEFAULT 0');
if(!keyColumns.has('permission_mode'))db.exec('ALTER TABLE keys ADD COLUMN permission_mode TEXT');
const today=()=>new Date().toISOString().slice(0,10);
function recordUsage(id,t,day){
 if(!t)return;
 const native=t.source==='reported';
 db.prepare(`INSERT INTO key_token_days(key_id,day,reported_input,reported_output,estimated_input,estimated_output,cached_input,reasoning_output,reported_turns,estimated_turns)
  VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(key_id,day) DO UPDATE SET
  reported_input=reported_input+excluded.reported_input,reported_output=reported_output+excluded.reported_output,
  estimated_input=estimated_input+excluded.estimated_input,estimated_output=estimated_output+excluded.estimated_output,
  cached_input=cached_input+excluded.cached_input,reasoning_output=reasoning_output+excluded.reasoning_output,
  reported_turns=reported_turns+excluded.reported_turns,estimated_turns=estimated_turns+excluded.estimated_turns`)
  .run(id,day,native?t.input:0,native?t.output:0,native?0:t.input,native?0:t.output,t.cached,t.reasoning,native?1:0,native?0:1);
}
const tokenTotals=`coalesce(sum(reported_input),0) AS reportedInput,coalesce(sum(reported_output),0) AS reportedOutput,
 coalesce(sum(estimated_input),0) AS estimatedInput,coalesce(sum(estimated_output),0) AS estimatedOutput,
 coalesce(sum(cached_input),0) AS cachedInput,coalesce(sum(reasoning_output),0) AS reasoningOutput,
 coalesce(sum(reported_turns),0) AS reportedTurns,coalesce(sum(estimated_turns),0) AS estimatedTurns`;

const run=runner(data);
const autoModel='promptport-codex';
const defaults=()=>{
 const rows=db.prepare("SELECT key,value FROM settings WHERE key IN ('default_model','default_effort')").all();
 const config=Object.fromEntries(rows.map(x=>[x.key,x.value]));
 return {defaultModel:config.default_model||autoModel,defaultEffort:config.default_effort||null};
};
function saveDefaults(model,effort){
 db.prepare("INSERT INTO settings(key,value) VALUES('default_model',?),('default_effort',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(model,effort||'');
}
async function modelCatalog(refresh=false){
 try{return await run.models(refresh);}catch{return {connected:null,unavailable:true,models:[]};}
}
async function selectProfile(requested,requestedEffort,inherit=true){
 if(typeof requested!=='string'||!requested)throw fail(400,'Select a model from the PromptPort model list.');
 if(requestedEffort!==undefined&&requestedEffort!==null&&(typeof requestedEffort!=='string'||!/^[a-z][a-z0-9_-]{0,31}$/.test(requestedEffort)))throw fail(400,'Choose a supported thinking effort.');
 const saved=defaults();
 const useSaved=inherit&&requested===autoModel;
 const id=useSaved?saved.defaultModel:requested;
 const effort=requestedEffort===undefined?(useSaved?saved.defaultEffort:null):requestedEffort;
 if(id===autoModel&&!effort)return {model:undefined,effort:undefined};
 const catalog=await modelCatalog();
 if(catalog.unavailable)throw fail(503,'The Codex model list is temporarily unavailable.');
 if(!catalog.connected)throw fail(503,'Connect ChatGPT from the PromptPort dashboard.');
 const row=catalog.models.find(x=>id===autoModel?x.isDefault:x.id===id);
 if(!row)throw fail(400,useSaved?'The saved default or Codex recommendation is no longer listed. Choose a new default under Connect.':'That model is not listed by Codex. Refresh the model list and choose again.');
 if(effort&&!row.efforts.some(x=>x.id===effort))throw fail(400,'That thinking effort is not listed for the selected model.');
 return {model:row.id,effort:effort||undefined};
}
const publicOrigin=process.env.PP_ORIGIN ? new URL(process.env.PP_ORIGIN) : null;
const pinnedLocal=process.env.PP_LAN_ORIGIN ? new URL(process.env.PP_LAN_ORIGIN) : null;
for(const [u,proto] of [[publicOrigin,'https:'],[pinnedLocal,'http:']]){
 if(u&&(u.protocol!==proto||u.pathname!=='/'||u.search||u.hash||u.username||u.password))throw Error('Invalid dashboard origin.');
}
function localAddress(host){
 const h=String(host||'').replace(/^\[|\]$/g,'').replace(/^::ffff:/i,'').toLowerCase();
 if(h==='localhost'||h==='::1')return true;
 if(isIP(h)===6)return /^f[cd][0-9a-f]{2}:/.test(h);
 if(isIP(h)!==4)return false;
 const [a,b]=h.split('.').map(Number);return a===10||a===127||(a===172&&b>=16&&b<=31)||(a===192&&b===168);
}
function localOrigin(req){
 if(!localAddress(req.socket.remoteAddress)||!req.headers.host||!/^[-a-z0-9.:[\]]+$/i.test(req.headers.host))return null;
 let u;try{u=new URL('http://'+req.headers.host);}catch{return null;}
 if(!localAddress(u.hostname)||pinnedLocal&&u.origin!==pinnedLocal.origin)return null;
 return u;
}
const publicCookie='__Host-promptport', localCookie='promptport_local';
const add=()=>randomBytes(32).toString('base64url'), hash=v=>createHash('sha256').update(v).digest('hex');
const sam=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const password=(pass,salt)=>scryptSync(pass,salt,64).toString('hex');
const admin=()=>db.prepare('SELECT * FROM admin WHERE id=1').get();
const fail=(status,message)=>Object.assign(Error(message),{status});
const csrf=req=>{if(req.headers.origin!==req.ppOrigin?.origin||req.headers['sec-fetch-site']==='cross-site')throw fail(403,'Open the configured PromptPort URL and try again.');};
const expire=()=>Date.now()+8*60*60*1000;
function sid(req){const match=(req.headers.cookie||'').match(new RegExp('(?:^|; )'+req.ppCookie+'=([A-Za-z0-9_-]{43})(?:;|$)'));return match&&hash(req.ppCookie+':'+match[1]);}
function session(req){const id=sid(req);const s=id&&db.prepare('SELECT * FROM sessions WHERE digest=? AND expires>?').get(id,Date.now());if(!s)throw fail(401,'Sign in first.');return {...s,id};}
function issue(req,res){const token=add();db.prepare('DELETE FROM sessions WHERE expires<=?').run(Date.now());db.prepare('INSERT INTO sessions VALUES (?,?,NULL)').run(hash(req.ppCookie+':'+token),expire());res.setHeader('Set-Cookie',req.ppCookie+'='+token+'; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800'+(req.ppSecure?'; Secure':''));}
const limits=new Map();
function rate(key,max,ms=60000){const now=Date.now();if(limits.size>2000)for(const [k,v] of limits)if(v.until<=now)limits.delete(k);if(limits.size>3000&&!limits.has(key))throw fail(429,'Try again shortly.');const v=limits.get(key);if(!v||v.until<=now)limits.set(key,{count:1,until:now+ms});else if(v.count>=max)throw fail(429,'Try again shortly.');else v.count++;}
const send=(res,value,code=200)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));};
async function body(req){
 if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))throw fail(415,'JSON required.');
 let bytes=0;const chunks=[];for await(const c of req){bytes+=c.length;if(bytes>262144)throw fail(413,'Request too large.');chunks.push(c);}
 let v;try{v=JSON.parse(Buffer.concat(chunks));}catch{throw fail(400,'Invalid JSON.');}if(!v||Array.isArray(v)||typeof v!=='object')throw fail(400,'JSON object required.');return v;
}
const otp=(secret,name)=>new TOTP({issuer:'PromptPort',label:name,algorithm:'SHA1',digits:6,period:30,secret:Secret.fromBase32(secret)});
function step(secret,name,value){if(typeof value!=='string'||!/^\d{6}$/.test(value))return null;const now=Date.now();const hit=otp(secret,name).validate({token:value,timestamp:now,window:1});return hit===null?null:Math.floor(now/30000)+hit;}
const assets=new Map([['/',['index.html','text/html']],['/app.js',['app.js','application/javascript']],['/theme.js',['theme.js','application/javascript']],['/styles.css',['styles.css','text/css']],['/icon.svg',['icon.svg','image/svg+xml']]]);
let busy=false;
function listener(isLAN){return http.createServer(async(req,res)=>{
 req.ppOrigin=isLAN?localOrigin(req):publicOrigin; req.ppCookie=isLAN?localCookie:publicCookie; req.ppSecure=!isLAN;
 if(req.method==='GET'&&req.url==='/healthz')return send(res,{ok:true});
 if(!req.ppOrigin){res.writeHead(403);return res.end('Use the configured dashboard address.');}
 res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');
 res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
 if(req.ppSecure)res.setHeader('Strict-Transport-Security','max-age=31536000');
 const path=(req.url||'').split('?')[0],m=req.method;
 try{
  if(m==='GET'&&assets.has(path)){const [file,mime]=assets.get(path);res.writeHead(200,{'Content-Type':mime+'; charset=utf-8'});return res.end(readFileSync(new URL('./public/'+file,import.meta.url)));}
  if(m==='GET'&&path==='/healthz')return send(res,{ok:true});
  if(m==='GET'&&path==='/admin/state'){let logged=false;try{session(req);logged=true;}catch{}const local=isLAN?req.ppOrigin:pinnedLocal;return send(res,{configured:!!admin(),localSetup:isLAN,logged,totp:logged&&!!admin()?.totp,
   ...(logged?{base:req.ppOrigin.origin+'/v1',localBase:local?local.origin+'/v1':null,remoteBase:publicOrigin?publicOrigin.origin+'/v1':null}:{})
  });}
  if(m==='POST'&&path==='/admin/setup'){
   if(!isLAN)throw fail(403,'Create the first admin from the local network.');
   csrf(req);rate('setup',8);const b=await body(req);if(admin())throw fail(409,'Setup already completed.');
   if(typeof b.name!=='string'||!/^[a-zA-Z0-9_.-]{3,32}$/.test(b.name)||typeof b.password!=='string'||b.password.length<8||b.password.length>128)throw fail(400,'Use 3–32 username characters and a 8–128 character password.');
   const salt=add();db.prepare('INSERT INTO admin(id,name,hash,salt) VALUES (1,?,?,?)').run(b.name,password(b.password,salt),salt);issue(req,res);return send(res,{ok:true});
  }
  if(m==='POST'&&path==='/admin/login'){
   csrf(req);rate('login',8);const b=await body(req),a=admin();
   if(!a||typeof b.password!=='string'||b.password.length>128||!sam(a.hash,password(b.password,a.salt))||!sam(a.name,b.name))throw fail(401,'Check your username and password.');
   if(a.totp){const n=step(a.totp,a.name,b.code);if(n===null||n<=a.laststep)throw fail(401,'Enter a fresh authenticator code.');db.prepare('UPDATE admin SET laststep=? WHERE id=1').run(n);}
   issue(req,res);return send(res,{ok:true});
  }
  if(path.startsWith('/admin/')){
   const s=session(req);if(m!=='GET'){csrf(req);rate('admin:'+s.id,30);}
   if(m==='POST'&&path==='/admin/logout'){db.prepare('DELETE FROM sessions WHERE digest=?').run(s.id);res.setHeader('Set-Cookie',req.ppCookie+'=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0'+(req.ppSecure?'; Secure':''));return send(res,{ok:true});}
   if(m==='POST'&&path==='/admin/2fa/start'){
    const a=admin();if(a.totp)throw fail(409,'Authenticator already enabled.');
    const secret=new Secret({size:20}).base32;db.prepare('UPDATE sessions SET pending=? WHERE digest=?').run(JSON.stringify({secret,expires:Date.now()+600000}),s.id);
    return send(res,{qr:await QR.toDataURL(otp(secret,a.name).toString()),manual:secret});
   }
   if(m==='POST'&&path==='/admin/2fa/confirm'){
    const a=admin(),d=JSON.parse(s.pending||'null');const b=await body(req);
    if(a.totp||!d||d.expires<Date.now())throw fail(409,'Start authenticator setup again.');
    const n=step(d.secret,a.name,b.code);if(n===null)throw fail(400,'That code does not match.');
    db.prepare('UPDATE admin SET totp=?,laststep=? WHERE id=1').run(d.secret,n);db.prepare('DELETE FROM sessions WHERE digest<>?').run(s.id);db.prepare('UPDATE sessions SET pending=NULL WHERE digest=?').run(s.id);return send(res,{ok:true});
   }
   if(m==='GET'&&path==='/admin/overview'){
    return send(res,{
     activeKeys:db.prepare('SELECT count(*) AS n FROM keys WHERE revoked IS NULL').get().n,
     callsToday:db.prepare('SELECT completed FROM day_counts WHERE day=?').get(today())?.completed||0,
     lifetimeCalls:db.prepare('SELECT coalesce(sum(requests),0) AS n FROM keys').get().n,
     tokensToday:db.prepare('SELECT '+tokenTotals+' FROM key_token_days WHERE day=?').get(today()),
    });
   }
   if(m==='GET'&&path==='/admin/provider/usage'){
    rate('usage:'+s.id,15);
    try{return send(res,await run.usage());}catch{return send(res,{available:false,windows:[],unavailable:true});}
   }
   if(m==='GET'&&path==='/admin/provider/models'){
    rate('model-picker:'+s.id,20);
    const refresh=new URL(req.url,'http://localhost').searchParams.get('refresh')==='1';
    return send(res,{...await modelCatalog(refresh),...defaults()});
   }
   if(m==='PUT'&&path==='/admin/provider/models'){
    rate('model-default:'+s.id,12);
    const {model,reasoning_effort}=await body(req);
    await selectProfile(model,reasoning_effort,false);
    saveDefaults(model,reasoning_effort);
    return send(res,defaults());
   }
   if(m==='POST'&&path==='/admin/provider/test'){
    rate('provider-test:'+s.id,6);
    if(busy)throw fail(429,'PromptPort is finishing another chat. Try again shortly.');
    busy=true;const ac=new AbortController();res.once('close',()=>{if(!res.writableEnded)ac.abort();});
    try{
     if(!(await run.status()).connected)throw fail(409,'Connect ChatGPT before testing.');
     const requested=req.headers['content-type']?await body(req):{};
     const selected=await selectProfile(requested.model??autoModel,requested.reasoning_effort,requested.useSavedDefault!==false);
     const started=performance.now();
     const result=await run.complete([{role:'user',content:'Reply with READY and nothing else.'}],()=>{},ac.signal,selected.model,selected.effort);
     return send(res,{ok:true,model:selected.model||autoModel,effort:selected.effort||null,durationMs:Math.round(performance.now()-started),tokens:{source:result.usage.source,input:result.usage.input,output:result.usage.output}});
    }catch(e){throw e.status?e:fail(502,'Codex did not return a test reply. Check the connection or usage and retry.');}
    finally{busy=false;}
   }
   if(m==='GET'&&path==='/admin/provider'){try{return send(res,await run.status());}catch{return send(res,{connected:false,unavailable:true});}}
   if(m==='POST'&&path==='/admin/provider/connect'){
    rate('device',4,300000);try{const d=await run.begin();return send(res,{...d,qr:await QR.toDataURL(d.url)});}catch{throw fail(503,'PromptPort could not get a sign-in code from OpenAI. Your account has not been checked yet. Try again in a moment.');}
   }
   if(m==='POST'&&path==='/admin/provider/disconnect'){await run.logout();db.prepare("DELETE FROM settings WHERE key IN ('default_model','default_effort')").run();return send(res,{ok:true});}
   if(m==='GET'&&path==='/admin/keys'){
    const ks=db.prepare('SELECT id,name,scope,created,revoked,last_used AS lastUsed,requests,permission_mode AS permissionMode FROM keys ORDER BY (revoked IS NOT NULL),created DESC LIMIT 200').all();
    const totals=db.prepare('SELECT key_id,'+tokenTotals+' FROM key_token_days GROUP BY key_id').all();
    const byId=new Map(totals.map(({key_id,...tokens})=>[key_id,tokens]));
    return send(res,ks.map(({permissionMode,...k})=>({...k,permissions:keyPermissions(k.scope,permissionMode),tokens:byId.get(k.id)||null})));
   }
   const keyDetail=/^\/admin\/keys\/([0-9a-f-]{36})\/usage$/.exec(path);
   if(m==='GET'&&keyDetail){
    const id=keyDetail[1];const key=db.prepare('SELECT id,name,scope,created,revoked FROM keys WHERE id=?').get(id);
    if(!key)throw fail(404,'Key not found.');
    const range=new URL(req.url,'http://localhost').searchParams.get('days')==='7'?7:30;
    const first=new Date(Date.now()-(range-1)*86400000).toISOString().slice(0,10);
    const rows=db.prepare('SELECT day,'+tokenTotals+' FROM key_token_days WHERE key_id=? AND day>=? GROUP BY day ORDER BY day DESC').all(id,first);
    const totals=db.prepare('SELECT '+tokenTotals+' FROM key_token_days WHERE key_id=? AND day>=?').get(id,first);
    return send(res,{key,range,first,through:today(),rows,totals});
   }
   if(m==='POST'&&path==='/admin/keys'){
    const b=await body(req), perms=parseKeyPermissions(b);
    if(typeof b.name!=='string'||b.name.trim().length<1||b.name.length>64)throw fail(400,'Enter a key name up to 64 characters.');
    if(!perms)throw fail(400,'Choose a permission preset and allow at least one endpoint.');
    if(db.prepare('SELECT count(*) AS n FROM keys WHERE revoked IS NULL').get().n>=50)throw fail(409,'Revoke an existing key first.');
    const id=randomUUID(),token='pp_'+add();
    db.prepare('INSERT INTO keys (id,digest,name,scope,created,revoked,permission_mode) VALUES (?,?,?,?,?,NULL,?)').run(id,hash(token),b.name.trim(),perms.scope,Date.now(),perms.mode);
    return send(res,{id,token},201);
   }
   if(m==='PATCH'&&/^\/admin\/keys\/[0-9a-f-]{36}$/.test(path)){
    const id=path.split('/').pop(), b=await body(req), perms=parseKeyPermissions(b);
    if(!perms)throw fail(400,'Choose a permission preset and allow at least one endpoint.');
    const result=db.prepare('UPDATE keys SET scope=?,permission_mode=? WHERE id=? AND revoked IS NULL').run(perms.scope,perms.mode,id);
    if(!result.changes)throw fail(404,'Active API key not found.');
    return send(res,{ok:true,permissions:keyPermissions(perms.scope,perms.mode)});
   }
   if(m==='DELETE'&&/^\/admin\/keys\/[0-9a-f-]{36}$/.test(path)){db.prepare('UPDATE keys SET revoked=? WHERE id=? AND revoked IS NULL').run(Date.now(),path.split('/').pop());return send(res,{ok:true});}
  }
  if(path==='/v1/models'||path==='/v1/chat/completions'){
   const match=/^Bearer (pp_[A-Za-z0-9_-]{43})$/.exec(req.headers.authorization||'');
   const k=match&&db.prepare('SELECT id,scope FROM keys WHERE digest=? AND revoked IS NULL').get(hash(match[1]));
   if(!k)throw fail(401,'Invalid or revoked PromptPort key.');
   rate('key:'+k.id,30);
   if(m==='GET'&&path==='/v1/models'){
    if(keyPermissions(k.scope).models!=='read')throw fail(403,'This key can’t list models.');
    const {models}=await modelCatalog();
    db.prepare('UPDATE keys SET last_used=? WHERE id=?').run(Date.now(),k.id);
    return send(res,{object:'list',data:[{id:autoModel,object:'model',created:0,owned_by:'promptport'},...models.map(x=>({id:x.id,object:'model',created:0,owned_by:'openai'}))]});
   }
   if(m==='POST'&&path==='/v1/chat/completions'){
    if(keyPermissions(k.scope).chatCompletions!=='write')throw fail(403,'This key can’t send chat completions.');
    const b=await body(req);
    if(b.tools?.length||b.functions?.length||(b.n!==undefined&&b.n!==1))throw fail(400,'Use one text-only response and no tools.');
    const parts=x=>typeof x==='string'?x:Array.isArray(x)&&x.every(p=>p?.type==='text'&&typeof p.text==='string')?x.map(p=>p.text).join('\n'):null;
    if(!Array.isArray(b.messages)||!b.messages.length||b.messages.length>100||b.messages.some(x=>!x||!['user','assistant','system','developer'].includes(x.role)||parts(x.content)===null))throw fail(400,'Send between 1 and 100 text-only messages.');
    const msgs=b.messages.map(x=>({role:x.role,content:parts(x.content)}));if(JSON.stringify(msgs).length>80000)throw fail(413,'Conversation is too long.');
    if(busy)throw fail(429,'PromptPort is finishing another request.');
    busy=true;const ac=new AbortController();res.once('close',()=>{if(!res.writableEnded)ac.abort();});
    const base={id:'chatcmpl-'+randomUUID(),created:Math.floor(Date.now()/1000),model:b.model};
    const sse=(v)=>{if(!res.destroyed)res.write('data: '+(typeof v==='string'?v:JSON.stringify(v))+'\n\n');};
    const chunk=(delta,finish_reason=null)=>sse({...base,object:'chat.completion.chunk',choices:[{index:0,delta,finish_reason}]});
    let recorded=false;
    try{
     const connected=await run.status().catch(()=>({connected:false}));if(!connected.connected)throw fail(503,'Connect ChatGPT from the PromptPort dashboard.');
     const selected=await selectProfile(b.model,b.reasoning_effort);
     if(b.stream===true){res.writeHead(200,{'Content-Type':'text/event-stream','X-Accel-Buffering':'no'});res.flushHeaders();chunk({role:'assistant'});}
     const result=await run.complete(msgs,delta=>{if(b.stream===true)chunk({content:delta});},ac.signal,selected.model,selected.effort);
     const day=today();db.exec('BEGIN');
     try{
      db.prepare('UPDATE keys SET last_used=?,requests=requests+1 WHERE id=?').run(Date.now(),k.id);
      db.prepare('INSERT INTO day_counts(day,completed) VALUES (?,1) ON CONFLICT(day) DO UPDATE SET completed=completed+1').run(day);
      recordUsage(k.id,result.usage,day);db.exec('COMMIT');recorded=true;
     }catch(e){db.exec('ROLLBACK');throw e;}
     const usage=result.usage.source==='reported'?standardUsage(result.usage):null;
     if(b.stream===true){
      chunk({},'stop');
      if(usage&&b.stream_options?.include_usage===true)sse({...base,object:'chat.completion.chunk',choices:[],usage});
      sse('[DONE]');return res.end();
     }
     return send(res,{...base,object:'chat.completion',choices:[{index:0,message:{role:'assistant',content:result.text},finish_reason:'stop'}],...(usage?{usage}:{})});
    }catch(e){if(!recorded&&e.usage?.source==='reported')recordUsage(k.id,e.usage,today());if(res.headersSent){sse({error:{message:'Codex could not complete the request.',type:'upstream_error'}});sse('[DONE]');return res.end();}throw e.status?e:fail(502,'Codex could not complete the request.');}
    finally{busy=false;}
   }
  }
  throw fail(404,'Not found.');
 }catch(e){if(!res.headersSent&&!res.destroyed)send(res,{error:{message:e.status?e.message:'Operation failed.',type:e.status?'request_error':'server_error'}},e.status||500);else if(!res.writableEnded)res.end();}
});}
const bind=process.env.PP_BIND||'127.0.0.1';
const publicPort=Number(process.env.PORT||8787), localPort=Number(process.env.PP_LOCAL_PORT||8788);
if(publicPort===localPort)throw Error('Use distinct public and local ports.');
const servers=[listener(true),...(publicOrigin?[listener(false)]:[])];
for(const [i,server] of servers.entries()){
 server.requestTimeout=20000;server.headersTimeout=10000;server.maxConnections=80;
 server.listen(i===0?localPort:publicPort,bind,()=>console.log(i===0?'PromptPort local access ready.':'PromptPort remote access ready.'));
}
for(const event of ['SIGINT','SIGTERM'])process.on(event,()=>{run.close();for(const server of servers)server.close();});

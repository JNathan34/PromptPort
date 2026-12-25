import http from 'node:http';
import {randomBytes,randomUUID,createHash,scryptSync,timingSafeEqual} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {Secret,TOTP} from 'otpauth';
import QR from 'qrcode';
import {createRemoteJWKSet,jwtVerify} from 'jose';
import {runner} from './runner.mjs';
process.umask(0o077);
const data=resolve(process.env.PP_DATA||'./data');mkdirSync(data,{recursive:true,mode:0o700});
const db=new DatabaseSync(join(data,'promptport.db'));db.exec(`
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS admin(id INTEGER PRIMARY KEY CHECK(id=1), name TEXT, hash TEXT, salt TEXT, totp TEXT, laststep INTEGER DEFAULT -1);
CREATE TABLE IF NOT EXISTS sessions(digest TEXT PRIMARY KEY, expires INTEGER, pending TEXT);
CREATE TABLE IF NOT EXISTS keys(id TEXT PRIMARY KEY, digest TEXT UNIQUE, name TEXT, scope TEXT, created INTEGER, revoked INTEGER);
`);
const run=runner(data), origin=new URL(process.env.PP_ORIGIN||'http://localhost:8787');
if(!['https:','http:'].includes(origin.protocol)||origin.pathname!=='/'||origin.search||origin.hash)throw Error('Set PP_ORIGIN to one HTTP(S) origin.');
const accessEmail=process.env.PP_SETUP_EMAIL?.trim().toLowerCase();
const accessIssuer=process.env.PP_ACCESS_ISSUER?.trim();
const accessAudience=process.env.PP_ACCESS_AUDIENCE?.trim();
const accessMode=Boolean(accessEmail||accessIssuer||accessAudience);
if(accessMode&&(!accessEmail||!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(accessIssuer||'')||!accessAudience||origin.protocol!=='https:'))throw Error('All Cloudflare Access bootstrap settings and HTTPS are required.');
const accessKeys=accessMode?createRemoteJWKSet(new URL(accessIssuer+'/cdn-cgi/access/certs')):null;
async function approvedSetup(req){
 const jwt=req.headers['cf-access-jwt-assertion'];
 if(typeof jwt!=='string'||jwt.length>8192)return false;
 try{
  const {payload}=await jwtVerify(jwt,accessKeys,{issuer:accessIssuer,audience:accessAudience,algorithms:['RS256'],requiredClaims:['exp','iat','email']});
  return typeof payload.email==='string'&&payload.email.toLowerCase()===accessEmail;
 }catch{return false;}
}
const secure=origin.protocol==='https:', cookie=secure?'__Host-promptport':'promptport';
const add=()=>randomBytes(32).toString('base64url'), hash=v=>createHash('sha256').update(v).digest('hex');
const sam=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const password=(pass,salt)=>scryptSync(pass,salt,64).toString('hex');
const admin=()=>db.prepare('SELECT * FROM admin WHERE id=1').get();
const fail=(status,message)=>Object.assign(Error(message),{status});
const csrf=req=>{if(req.headers.origin!==origin.origin||req.headers['sec-fetch-site']==='cross-site')throw fail(403,'Open the configured PromptPort URL and try again.');};
const expire=()=>Date.now()+8*60*60*1000;
function sid(req){const match=(req.headers.cookie||'').match(new RegExp('(?:^|; )'+cookie+'=([A-Za-z0-9_-]{43})(?:;|$)'));return match&&hash(match[1]);}
function session(req){const id=sid(req);const s=id&&db.prepare('SELECT * FROM sessions WHERE digest=? AND expires>?').get(id,Date.now());if(!s)throw fail(401,'Sign in first.');return {...s,id};}
function issue(res){const token=add();db.prepare('DELETE FROM sessions WHERE expires<=?').run(Date.now());db.prepare('INSERT INTO sessions VALUES (?,?,NULL)').run(hash(token),expire());res.setHeader('Set-Cookie',cookie+'='+token+'; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800'+(secure?'; Secure':''));}
const bootfile=join(data,'setup-token');let boot;
if(!admin()&&!accessMode){try{boot=readFileSync(bootfile,'utf8').trim();}catch{boot=add();writeFileSync(bootfile,boot+'\n',{flag:'wx',mode:0o600});}console.log('First-time setup token is in the private data volume: setup-token');}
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
const assets=new Map([['/',['index.html','text/html']],['/setup',['index.html','text/html']],['/app.js',['app.js','application/javascript']],['/styles.css',['styles.css','text/css']],['/icon.svg',['icon.svg','image/svg+xml']]]);
let busy=false;
const server=http.createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');
 res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
 if(secure)res.setHeader('Strict-Transport-Security','max-age=31536000');
 const path=(req.url||'').split('?')[0],m=req.method;
 try{
  if(m==='GET'&&assets.has(path)){const [file,mime]=assets.get(path);res.writeHead(200,{'Content-Type':mime+'; charset=utf-8'});return res.end(readFileSync(new URL('./public/'+file,import.meta.url)));}
  if(m==='GET'&&path==='/healthz')return send(res,{ok:true});
  if(m==='GET'&&path==='/admin/state'){let logged=false;try{session(req);logged=true;}catch{}return send(res,{configured:!!admin(),setupMode:accessMode?'access':'token',logged,totp:logged&&!!admin()?.totp,base:origin.origin+'/v1'});}
  if(m==='POST'&&((path==='/setup'&&accessMode)||(path==='/admin/setup'&&!accessMode))){
   csrf(req);rate('setup',8);const b=await body(req);if(admin())throw fail(409,'Setup already completed.');
   if(accessMode){if(!await approvedSetup(req))throw fail(403,'Verify your email with Cloudflare Access first.');if(admin())throw fail(409,'Setup already completed.');}
   else if(!boot||!sam(b.token,boot))throw fail(403,'Invalid installation token.');
   if(typeof b.name!=='string'||!/^[a-zA-Z0-9_.-]{3,32}$/.test(b.name)||typeof b.password!=='string'||b.password.length<14||b.password.length>128)throw fail(400,'Use 3–32 username characters and a 14–128 character password.');
   const salt=add();db.prepare('INSERT INTO admin(id,name,hash,salt) VALUES (1,?,?,?)').run(b.name,password(b.password,salt),salt);boot=null;try{writeFileSync(bootfile,'',{mode:0o600});}catch{}issue(res);return send(res,{ok:true});
  }
  if(m==='POST'&&path==='/admin/login'){
   csrf(req);rate('login',8);const b=await body(req),a=admin();
   if(!a||typeof b.password!=='string'||b.password.length>128||!sam(a.hash,password(b.password,a.salt))||!sam(a.name,b.name))throw fail(401,'Check your username and password.');
   if(a.totp){const n=step(a.totp,a.name,b.code);if(n===null||n<=a.laststep)throw fail(401,'Enter a fresh authenticator code.');db.prepare('UPDATE admin SET laststep=? WHERE id=1').run(n);}
   issue(res);return send(res,{ok:true});
  }
  if(path.startsWith('/admin/')){
   const s=session(req);if(m!=='GET'){csrf(req);rate('admin:'+s.id,30);}
   if(m==='POST'&&path==='/admin/logout'){db.prepare('DELETE FROM sessions WHERE digest=?').run(s.id);res.setHeader('Set-Cookie',cookie+'=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0'+(secure?'; Secure':''));return send(res,{ok:true});}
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
   if(m==='GET'&&path==='/admin/provider'){try{return send(res,await run.status());}catch{return send(res,{connected:false,unavailable:true});}}
   if(m==='POST'&&path==='/admin/provider/connect'){
    rate('device',4,300000);try{const d=await run.begin();return send(res,{...d,qr:await QR.toDataURL(d.url)});}catch{throw fail(503,'Device sign-in unavailable. Enable device code authorization in ChatGPT security settings and ensure the Codex runner is installed.');}
   }
   if(m==='POST'&&path==='/admin/provider/disconnect'){await run.logout();return send(res,{ok:true});}
   if(m==='GET'&&path==='/admin/keys')return send(res,db.prepare('SELECT id,name,scope,created,revoked FROM keys ORDER BY created DESC LIMIT 200').all());
   if(m==='POST'&&path==='/admin/keys'){
    const b=await body(req);if(typeof b.name!=='string'||b.name.trim().length<1||b.name.length>64||!['chat','models'].includes(b.scope))throw fail(400,'Set a name and valid permission.');
    if(db.prepare('SELECT count(*) AS n FROM keys WHERE revoked IS NULL').get().n>=50)throw fail(409,'Revoke an existing key first.');
    const id=randomUUID(),token='pp_'+add();db.prepare('INSERT INTO keys VALUES (?,?,?,?,?,NULL)').run(id,hash(token),b.name.trim(),b.scope,Date.now());return send(res,{id,token},201);
   }
   if(m==='DELETE'&&/^\/admin\/keys\/[0-9a-f-]{36}$/.test(path)){db.prepare('UPDATE keys SET revoked=? WHERE id=? AND revoked IS NULL').run(Date.now(),path.split('/').pop());return send(res,{ok:true});}
  }
  if(path==='/v1/models'||path==='/v1/chat/completions'){
   const match=/^Bearer (pp_[A-Za-z0-9_-]{43})$/.exec(req.headers.authorization||'');
   const k=match&&db.prepare('SELECT id,scope FROM keys WHERE digest=? AND revoked IS NULL').get(hash(match[1]));
   if(!k)throw fail(401,'Invalid or revoked PromptPort key.');
   rate('key:'+k.id,30);
   const model='promptport-codex';
   if(m==='GET'&&path==='/v1/models')return send(res,{object:'list',data:[{id:model,object:'model',created:0,owned_by:'promptport'}]});
   if(m==='POST'&&path==='/v1/chat/completions'){
    if(k.scope!=='chat')throw fail(403,'This key cannot run prompts.');
    const b=await body(req);
    if(b.model!==model||b.tools?.length||b.functions?.length||(b.n!==undefined&&b.n!==1))throw fail(400,'Use promptport-codex with one text-only response and no tools.');
    const parts=x=>typeof x==='string'?x:Array.isArray(x)&&x.every(p=>p?.type==='text'&&typeof p.text==='string')?x.map(p=>p.text).join('\n'):null;
    if(!Array.isArray(b.messages)||!b.messages.length||b.messages.length>100||b.messages.some(x=>!x||!['user','assistant','system','developer'].includes(x.role)||parts(x.content)===null))throw fail(400,'Send between 1 and 100 text-only messages.');
    const msgs=b.messages.map(x=>({role:x.role,content:parts(x.content)}));if(JSON.stringify(msgs).length>80000)throw fail(413,'Conversation is too long.');
    if(busy)throw fail(429,'PromptPort is finishing another request.');
    busy=true;const ac=new AbortController();res.once('close',()=>{if(!res.writableEnded)ac.abort();});
    const base={id:'chatcmpl-'+randomUUID(),created:Math.floor(Date.now()/1000),model};
    const sse=(v)=>{if(!res.destroyed)res.write('data: '+(typeof v==='string'?v:JSON.stringify(v))+'\n\n');};
    const chunk=(delta,finish_reason=null)=>sse({...base,object:'chat.completion.chunk',choices:[{index:0,delta,finish_reason}]});
    try{
     const connected=await run.status().catch(()=>({connected:false}));if(!connected.connected)throw fail(503,'Connect ChatGPT from the PromptPort dashboard.');
     if(b.stream===true){res.writeHead(200,{'Content-Type':'text/event-stream','X-Accel-Buffering':'no'});res.flushHeaders();chunk({role:'assistant'});}
     const result=await run.complete(msgs,delta=>{if(b.stream===true)chunk({content:delta});},ac.signal);
     if(b.stream===true){chunk({},'stop');sse('[DONE]');return res.end();}
     return send(res,{...base,object:'chat.completion',choices:[{index:0,message:{role:'assistant',content:result},finish_reason:'stop'}]});
    }catch(e){if(res.headersSent){sse({error:{message:'Codex could not complete the request.',type:'upstream_error'}});sse('[DONE]');return res.end();}throw e.status?e:fail(502,'Codex could not complete the request.');}
    finally{busy=false;}
   }
  }
  throw fail(404,'Not found.');
 }catch(e){if(!res.headersSent&&!res.destroyed)send(res,{error:{message:e.status?e.message:'Operation failed.',type:e.status?'request_error':'server_error'}},e.status||500);else if(!res.writableEnded)res.end();}
});
server.requestTimeout=20000;server.headersTimeout=10000;server.maxConnections=80;
server.listen(Number(process.env.PORT||8787),process.env.PP_BIND||'127.0.0.1',()=>console.log('PromptPort is listening.'));
for(const event of ['SIGINT','SIGTERM'])process.on(event,()=>{run.close();server.close();});

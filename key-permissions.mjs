// Modes describe the UI preset. The legacy scope column remains the source
// of allowed actions, so upgrading never grants existing keys more access.
export function keyPermissions(scope,mode){
 const models=scope==='chat'||scope==='models';
 const chat=scope==='chat'||scope==='chat_only';
 return {mode:mode==='restricted'?'restricted':scope==='chat'?'all':scope==='models'?'read_only':'restricted',models:models?'read':'none',chatCompletions:chat?'write':'none'};
}
export function parseKeyPermissions(payload){
 const p=payload?.permissions;
 if(p===undefined&&['chat','models'].includes(payload?.scope)){
  const scope=payload.scope;return {scope,mode:scope==='chat'?'all':'read_only'};
 }
 if(!p||Array.isArray(p)||typeof p!=='object')return null;
 if(p.mode==='all')return {scope:'chat',mode:'all'};
 if(p.mode==='read_only')return {scope:'models',mode:'read_only'};
 if(p.mode!=='restricted'||!['none','read'].includes(p.models)||!['none','write'].includes(p.chatCompletions))return null;
 const models=p.models==='read',chat=p.chatCompletions==='write';
 return models||chat?{scope:models?(chat?'chat':'models'):'chat_only',mode:'restricted'}:null;
}

import {app,powerMonitor}from'electron';import{spawn}from'node:child_process';import{fileURLToPath}from'node:url';
let saver=false;export const systemPowerSaver=()=>saver;
export function observeSystemState(notify:(kind:'display'|'saver'|'network',enabled:boolean)=>void,
 onChatGPT: (foreground: boolean, idleSeconds: number) => void){
 const callback=(kind:'display'|'saver'|'network',enabled:boolean)=>{if(kind==='saver')saver=enabled;notify(kind,enabled);};
 powerMonitor.on('suspend',()=>callback('display',false));powerMonitor.on('resume',()=>callback('display',true));powerMonitor.on('lock-screen',()=>callback('display',false));powerMonitor.on('unlock-screen',()=>callback('display',true));
 if(process.platform!=='win32')return;
 const bundled=fileURLToPath(new URL('./power-monitor.ps1',import.meta.url)),script=app.isPackaged?bundled.replace(/\.asar([\\/])/i,'.asar.unpacked$1'):bundled;
 const child=spawn('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,'-ParentProcessId',String(process.pid)],{windowsHide:true,stdio:['pipe','pipe','pipe']});
 let pending = '';
 let requestedAt: number | undefined;
 child.stdin.on('error', () => { requestedAt = undefined; });
 child.stdout.on('data', chunk => {
  const lines = (pending + chunk.toString()).split(/\r?\n/);
  pending = lines.pop() ?? '';
  for (const line of lines) {
   const match = /^(display|saver|network|chatgpt):(on|off)$/.exec(line.trim());
   if (!match) continue;
   const enabled = match[2] === 'on';
   if (match[1] === 'chatgpt') {
    if (requestedAt !== undefined && Date.now() - requestedAt < 2_000) onChatGPT(enabled, powerMonitor.getSystemIdleTime());
    requestedAt = undefined;
   } else callback(match[1] as 'display'|'saver'|'network', enabled);
  }
 });
 child.on('error',error=>console.error('Power event bridge:',error));child.stderr.on('data',chunk=>console.error('Power event bridge:',chunk.toString().slice(0,1000)));app.once('will-quit',()=>child.kill());
 return () => {
  if (!child.stdin.writable || (requestedAt !== undefined && Date.now() - requestedAt < 2_000)) return;
  requestedAt = Date.now();
  child.stdin.write('chatgpt\n');
 };
}

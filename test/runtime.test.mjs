import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { StreamRedactor, executeCommand, buildProcessEnv } from '../dist/runtime.js';
import { validateAndroidBadging, validateAndroidCertificate, validateHarmonyMetadata } from '../dist/validation.js';

function temporary(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'pack-runtime-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return root;}
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));

test('stream redaction preserves UTF-8 and masks secrets across arbitrary chunk boundaries',()=>{
 const secrets=['p@ss.word[$]','中文密码abc','short'];
 const input='前缀 🙂 p@ss.word[$] middle 中文密码abc end short 尾巴';
 for(let width=1;width<=input.length;width++){
  const stream=new StreamRedactor(secrets);let output='';
  for(let i=0;i<input.length;i+=width)output+=stream.push(input.slice(i,i+width));
  output+=stream.push('',true);
  assert.equal(output,'前缀 🙂 [REDACTED] middle [REDACTED] end [REDACTED] 尾巴');
 }
});
test('command output reaches progress and the durable log before exit; heartbeat remains active during silence',async t=>{
 const root=temporary(t),log=path.join(root,'live.log'),secret='fixture-progress-secret';
 const script=path.join(root,'compiler.cjs');
 fs.writeFileSync(script,`process.stdout.write('live-stage-output with enough safe text to flush the buffer\\n');process.stdout.write(process.env.TEST_SECRET.slice(0,9));setTimeout(()=>process.stdout.write(process.env.TEST_SECRET.slice(9)+'\\n'),70);setTimeout(()=>{console.error('stderr-output');process.exit(0)},260);`);
 let finished=false,sawLive=false,sawHeartbeat=false;const messages=[],commands=[];
 const output=await executeCommand(root,process.execPath,[script],{env:{TEST_SECRET:secret},stage:'测试编译'}, {logFile:log,heartbeatMs:40,timeoutMs:2000,progress:text=>{
  messages.push(text);if(text.includes('live-stage-output')){assert.equal(finished,false);assert.match(fs.readFileSync(log,'utf8'),/live-stage-output/);sawLive=true;}
  if(text.includes('无新输出'))sawHeartbeat=true;
 },commandChanged:command=>commands.push({...command})},[secret]);
 finished=true;
 assert.ok(sawLive);assert.ok(sawHeartbeat);assert.match(output,/stderr-output/);assert.match(output,/\[REDACTED\]/);
 for(const text of [output,fs.readFileSync(log,'utf8'),messages.join('\n')])assert.ok(!text.includes(secret));
 assert.equal(commands.at(-1).status,'success');assert.ok(commands.at(-1).elapsedMs>=200);
});
test('silent command timeout terminates its process group and records the timeout',async t=>{
 const root=temporary(t),script=path.join(root,'parent.cjs'),pidFile=path.join(root,'descendant.pid');
 fs.writeFileSync(script,`const {spawn}=require('child_process');const fs=require('fs');const child=spawn(process.execPath,['-e',"process.on('SIGTERM',()=>{});setInterval(()=>{},1000)"],{stdio:'ignore'});fs.writeFileSync(${JSON.stringify(pidFile)},String(child.pid));setInterval(()=>{},1000);`);
 const records=[];
 t.after(()=>{if(fs.existsSync(pidFile)){try{process.kill(Number(fs.readFileSync(pidFile)),'SIGKILL');}catch{}}});
 await assert.rejects(()=>executeCommand(root,process.execPath,[script],{timeoutMs:250,heartbeatMs:30},{logFile:path.join(root,'timeout.log'),commandChanged:c=>records.push({...c})},[]),/超时/);
 assert.equal(records.at(-1).status,'timeout');
 const pid=Number(fs.readFileSync(pidFile));let alive=true;
 for(let i=0;i<50&&alive;i++){try{process.kill(pid,0);await delay(20);}catch{alive=false;}}
 // A reparented zombie may still have a PID until the OS reaps it; it must not be running.
 if(alive){const info=spawnSync('ps',['-o','stat=','-p',String(pid)],{encoding:'utf8'});assert.match(info.stdout,/Z/);}
 assert.match(fs.readFileSync(path.join(root,'timeout.log'),'utf8'),/timeout/);
});
test('aborting a live command saves output and records cancellation',async t=>{
 const root=temporary(t),controller=new AbortController(),records=[];
 const promise=executeCommand(root,process.execPath,['-e',"console.log('before-cancel');setInterval(()=>{},1000)"],{timeoutMs:3000,heartbeatMs:30},{signal:controller.signal,logFile:path.join(root,'cancel.log'),progress:text=>{if(text.includes('before-cancel'))controller.abort(new Error('test interrupt'));},commandChanged:c=>records.push({...c})},[]);
 await assert.rejects(()=>promise,/构建已取消/);assert.equal(records.at(-1).status,'cancelled');assert.match(fs.readFileSync(path.join(root,'cancel.log'),'utf8'),/before-cancel/);
});
test('artifact validation rejects wrong versionName and debug production metadata',()=>{
 const target={applicationId:'com.company.app',appName:'Test App',versionCode:101,versionName:'1.0.1'};
 const badging="package: name='com.company.app' versionCode='101' versionName='1.0.1'\napplication-label:'Test App'\n";
 validateAndroidBadging(badging,target);
 assert.throws(()=>validateAndroidBadging(badging.replace("versionName='1.0.1'","versionName='1.0.0'"),target),/版本名/);
 const metadata={app:{bundleName:target.applicationId,versionCode:101,versionName:'1.0.1',debug:false}};
 validateHarmonyMetadata(metadata,target,'release');
 assert.throws(()=>validateHarmonyMetadata({app:{...metadata.app,debug:true}},target,'release'),/debug 标记/);
 assert.throws(()=>validateHarmonyMetadata({app:{...metadata.app,versionName:'1.0.0'}},target,'release'),/版本/);
});

test('APK signer must match the selected certificate and cannot include unexpected signers',()=>{
 const digest='ab'.repeat(32),other='cd'.repeat(32);
 const output=`Signer #1 certificate SHA-256 digest: ${digest}`;
 validateAndroidCertificate(output,digest.match(/../g).join(':').toUpperCase());
 assert.throws(()=>validateAndroidCertificate(output,other),/keystore/);
 assert.throws(()=>validateAndroidCertificate(output+`\nSigner #2 certificate SHA-256 digest: ${other}`,digest),/keystore/);
 assert.throws(()=>validateAndroidCertificate('',digest),/keystore/);
});

test('build child processes remove IDE auto-attach and inspect waits while preserving memory and custom preloads',async t=>{
 const root=temporary(t),debuggerPath=path.join(root,'folder with spaces/ms-vscode.js-debug/src/bootloader.js'),marker=path.join(root,'debugger-loaded');
 fs.mkdirSync(path.dirname(debuggerPath),{recursive:true});fs.writeFileSync(debuggerPath,`require('fs').writeFileSync(${JSON.stringify(marker)},'bad');`);
 const custom=path.join(root,'custom preload.cjs');fs.writeFileSync(custom,"global.packCustomPreload=true;");
 const options=`--require "${debuggerPath}" --require "${custom}" --max-old-space-size=768 --inspect-brk=0 --inspect-publish-uid=http`;
 const output=await executeCommand(root,process.execPath,['-e',"console.log(JSON.stringify({custom:global.packCustomPreload,options:process.env.NODE_OPTIONS,debugger:process.env.VSCODE_INSPECTOR_OPTIONS,ipc:process.env.NODE_INSPECTOR_IPC}))"],{env:{NODE_OPTIONS:options,VSCODE_INSPECTOR_OPTIONS:'fixture-auto-attach',NODE_INSPECTOR_IPC:'fixture-ipc'},timeoutMs:2000},undefined,[]);
 const data=JSON.parse(output);assert.equal(data.custom,true);assert.match(data.options,/max-old-space-size=768/);assert.ok(!data.options.includes('inspect'));assert.equal(data.debugger,undefined);assert.equal(data.ipc,undefined);assert.equal(fs.existsSync(marker),false);
 const inherited={NODE_OPTIONS:`--require="${debuggerPath}" --max-old-space-size=2048`,VSCODE_INSPECTOR_OPTIONS:'on',ANDROID_STORE_PASSWORD:'preserved-secret'};
 const clean=buildProcessEnv(inherited);assert.equal(clean.NODE_OPTIONS,'--max-old-space-size=2048');assert.equal(clean.ANDROID_STORE_PASSWORD,'preserved-secret');assert.ok(inherited.VSCODE_INSPECTOR_OPTIONS);
});

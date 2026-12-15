import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {stopBuild} from '../dist/stop.js';
const cli=new URL('../dist/cli.js',import.meta.url).pathname;
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function rootFor(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'uni-stop-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return root;}
function lock(root,pid,extra={}){fs.mkdirSync(path.join(root,'.pack'),{recursive:true});fs.writeFileSync(path.join(root,'.pack/build.lock'),JSON.stringify({pid,startedAt:new Date().toISOString(),...extra}));}
function childFor(t,root,code,asCli=false){
 const file=path.join(root,asCli?'node_modules/.bin/uni-pack':'unrelated.cjs');fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,code);
 const child=spawn(process.execPath,[file,...(asCli?['build']:[])],{cwd:root,stdio:['ignore','pipe','pipe']});
 child.stdout.resume();let stderr='';child.stderr.on('data',chunk=>stderr+=chunk);
 child.done=new Promise(resolve=>child.once('close',(code,signal)=>resolve({code,signal})));
 t.after(()=>{if(child.exitCode===null)try{child.kill('SIGKILL');}catch{}});return child;
}
async function waitFor(predicate){for(let i=0;i<200;i++){if(predicate())return;await delay(20);}throw new Error('child did not become ready');}
function active(pid){try{process.kill(pid,0);return true;}catch{return false;}}

test('stop is idempotent without config and clears dead-owner locks',async t=>{
 const root=rootFor(t);assert.equal((await stopBuild(root)).status,'idle');
 lock(root,2147483647);fs.writeFileSync(path.join(root,'.pack/stop.lock'),JSON.stringify({pid:2147483647}));assert.equal((await stopBuild(root)).status,'cleared');
 assert.equal(fs.existsSync(path.join(root,'.pack/build.lock')),false);assert.equal((await stopBuild(root)).status,'idle');
 assert.equal(fs.existsSync(path.join(root,'.pack/stop.lock')),false);
});
test('stop never signals an unrelated live process and never deletes an unverified lock',async t=>{
 const root=rootFor(t),child=childFor(t,root,'setInterval(()=>{},1000);');lock(root,child.pid);
 await assert.rejects(()=>stopBuild(root),/无法确认为当前项目/);assert.ok(active(child.pid));assert.ok(fs.existsSync(path.join(root,'.pack/build.lock')));
});
test('PID reuse clears the stale lock without signalling its new owner',async t=>{
 const root=rootFor(t),child=childFor(t,root,'setInterval(()=>{},1000);');lock(root,child.pid,{startedAt:'2000-01-01T00:00:00.000Z'});
 assert.equal((await stopBuild(root)).status,'cleared');assert.ok(active(child.pid));assert.equal(fs.existsSync(path.join(root,'.pack/build.lock')),false);
});
test('same relative CLI command in another project cannot be stopped',async t=>{
 const root=rootFor(t),other=rootFor(t),child=childFor(t,other,'setInterval(()=>{},1000);',true);lock(root,child.pid);
 await assert.rejects(()=>stopBuild(root),/无法确认为当前项目/);assert.ok(active(child.pid));assert.ok(fs.existsSync(path.join(root,'.pack/build.lock')));
});
function webProject(root){
 fs.mkdirSync(path.join(root,'packaging'),{recursive:true});
 fs.writeFileSync(path.join(root,'manifest.json'),JSON.stringify({name:'Stop Test',versionName:'1.0.0',versionCode:'100'}));
 fs.writeFileSync(path.join(root,'packaging/pack.config.json'),JSON.stringify({schemaVersion:1,project:'stop-test',framework:'uni-app',compilerVersion:'stop-compiler',outputDir:'unpackage/release',platforms:{web:{enabled:true,channels:{default:{enabled:true}}}},environments:{dev:{},prod:{}}}));
 const dependency=path.join(root,'node_modules/@dcloudio/vite-plugin-uni');fs.mkdirSync(path.join(dependency,'bin'),{recursive:true});
 fs.writeFileSync(path.join(dependency,'package.json'),JSON.stringify({version:'stop-compiler'}));
 fs.writeFileSync(path.join(dependency,'bin/uni.js'),"console.log('compiler-started '+process.pid);setInterval(()=>{},1000);");
}
test('CLI stop handles running and Ctrl+Z-paused builds, descendants and broken config',async t=>{
 for(const paused of [false,true])await t.test(paused?'paused':'running',async t=>{
  const root=rootFor(t);webProject(root);
  const child=spawn(process.execPath,[cli,'build','--project',root,'--platform','web','--env','dev','--json'],{cwd:root,stdio:['ignore','pipe','pipe']});
  let stderr='';child.stderr.on('data',chunk=>stderr+=chunk);child.stdout.resume();
  const done=new Promise(resolve=>child.once('close',(code,signal)=>resolve({code,signal})));
  t.after(()=>{if(child.exitCode===null)try{child.kill('SIGKILL');}catch{}});
  await waitFor(()=>/compiler-started (\d+)/.test(stderr));
  const compiler=Number(stderr.match(/compiler-started (\d+)/)[1]);
  t.after(()=>{try{process.kill(compiler,'SIGKILL');}catch{}});
  if(paused){child.kill('SIGSTOP');process.kill(compiler,'SIGSTOP');}
  fs.writeFileSync(path.join(root,'packaging/pack.config.json'),'invalid config');
  const stop=spawn(process.execPath,[cli,'stop','--project',root,'--json'],{cwd:root,stdio:['ignore','pipe','pipe']});
  let output='',error='';stop.stdout.on('data',chunk=>output+=chunk);stop.stderr.on('data',chunk=>error+=chunk);
  const stopped=await new Promise(resolve=>stop.once('close',code=>resolve(code)));
  assert.equal(stopped,0,error);assert.equal(JSON.parse(output).status,'stopped');
  const ended=await done;assert.equal(ended.code,143,stderr);
  assert.equal(fs.existsSync(path.join(root,'.pack/build.lock')),false);assert.equal(fs.existsSync(path.join(root,'.pack/stop.lock')),false);
  const reports=fs.readdirSync(path.join(root,'.pack/reports')).filter(name=>name.endsWith('.json')).map(name=>JSON.parse(fs.readFileSync(path.join(root,'.pack/reports',name))));
  assert.equal(reports.at(-1).status,'cancelled');
 });
});
test('unresponsive verified builds are force-stopped after the grace period',async t=>{
 const root=rootFor(t),ready=path.join(root,'ready');
 const child=childFor(t,root,`require('fs').writeFileSync(${JSON.stringify(ready)},'ready');process.on('SIGTERM',()=>{});setInterval(()=>{},1000);`,true);
 await waitFor(()=>fs.existsSync(ready));lock(root,child.pid);
 const result=await stopBuild(root);assert.equal(result.status,'stopped');assert.equal(result.forced,true);await child.done;
 assert.equal(fs.existsSync(path.join(root,'.pack/build.lock')),false);
});
test('stopping does not delete a lock which was replaced during termination',async t=>{
 const root=rootFor(t),ready=path.join(root,'ready'),file=path.join(root,'.pack/build.lock');
 const changed=JSON.stringify({pid:2147483647,startedAt:new Date().toISOString(),replacement:true});
 const child=childFor(t,root,`const fs=require('fs');process.on('SIGTERM',()=>{fs.writeFileSync(${JSON.stringify(file)},${JSON.stringify(changed)});process.exit(0);});fs.writeFileSync(${JSON.stringify(ready)},'ready');setInterval(()=>{},1000);`,true);
 await waitFor(()=>fs.existsSync(ready));lock(root,child.pid);
 await assert.rejects(()=>stopBuild(root),/锁已被更新/);assert.equal(fs.readFileSync(file,'utf8'),changed);await child.done;
});

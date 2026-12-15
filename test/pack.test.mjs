import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { load,select,resolveTarget,writeJSON,validate,outputDirectory,hash,redact,buildTimestamp,artifactStem,localPath,secret,run } from '../dist/core.js';
import { makeWorkspace } from '../dist/workspace.js';
import { doctor } from '../dist/preflight.js';
import { tools } from '../dist/toolchain.js';
import { build } from '../dist/build.js';

function fixture(t) {
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'pack-test-'));
 const unzip=process.env.UNIPACK_UNZIP;process.env.UNIPACK_UNZIP='/usr/bin/unzip';t.after(()=>{if(unzip===undefined)delete process.env.UNIPACK_UNZIP;else process.env.UNIPACK_UNZIP=unzip;});
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const config={schemaVersion:1,project:'test-app',framework:'uni-app',compilerVersion:'test-compiler',outputDir:'unpackage/release',appName:'测试应用',applicationId:'com.company.app',dcloudAppid:'__UNI__TEST',versionName:'1.2.3',versionCode:123,
 platforms:{android:{enabled:true,channels:{xiaomi:{enabled:true,label:'小米'},yyb:{enabled:true,label:'应用宝'}}},web:{enabled:true,channels:{default:{enabled:true}}}},
 environments:{dev:{signing:'demo',vars:{API_URL:'https://dev.example'}},prod:{signing:'release',vars:{API_URL:'https://prod.example'}}}};
 writeJSON(path.join(root,'manifest.json'),{name:'原应用',appid:'__UNI__TEST',versionName:'1.0.0',versionCode:'100',custom:{keep:true}});
 fs.writeFileSync(path.join(root,'main.ts'),'// 业务代码');
 writeJSON(path.join(root,'packaging/pack.config.json'),config);
 writeJSON(path.join(root,'node_modules/@dcloudio/vite-plugin-uni/package.json'),{version:'test-compiler'});
 const cli=path.join(root,'node_modules/@dcloudio/vite-plugin-uni/bin/uni.js');fs.mkdirSync(path.dirname(cli),{recursive:true});
 fs.writeFileSync(cli,`const fs=require('fs');if(process.env.UNI_PACK_FAIL==='true'){console.error('compilation failed');process.exit(1)};fs.mkdirSync(process.env.UNI_OUTPUT_DIR,{recursive:true});fs.writeFileSync(process.env.UNI_OUTPUT_DIR+'/index.html','<html>'+process.env.UNI_PACK_API_URL+'</html>');`);
 return {root,config,ctx:load(root)};
}
test('single platform/channel/environment and Android identity defaults',t=>{
 const {ctx}=fixture(t);const list=select(ctx,{platform:'android',channel:'yyb',env:'dev'});
 assert.equal(list.length,1);assert.equal(list[0].applicationId,'com.company.app');assert.equal(list[0].appName,'测试应用');assert.equal(list[0].vars.API_URL,'https://dev.example');
 assert.equal(select(ctx,{platform:'android',env:'dev'}).length,2);assert.equal(select(ctx,{all:true,env:'dev'}).length,3);
});
test('machine toolchain paths come exclusively from environment variables',t=>{
 const {ctx}=fixture(t);
 const keys=['UNIPACK_TOOLS_DIR','UNIPACK_CACHE_HOME','UNIPACK_GRADLE_USER_HOME','UNIPACK_ANDROID_SDK_ROOT','ANDROID_SDK_ROOT','UNIPACK_GRADLE_HOME','UNIPACK_HBUILDER_CLI','UNIPACK_ANDROID_VAPOR_SDK','UNIPACK_DEVECO_HOME','UNIPACK_ANDROID_USER_HOME'];
 const previous=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
 t.after(()=>{for(const k of keys){if(previous[k]===undefined)delete process.env[k];else process.env[k]=previous[k];}});
 Object.assign(process.env,{UNIPACK_TOOLS_DIR:'/machine/tools/sdk',UNIPACK_CACHE_HOME:'/machine/cache',UNIPACK_GRADLE_USER_HOME:'/machine/cache/gradle',UNIPACK_ANDROID_SDK_ROOT:'/machine/android-sdk',ANDROID_SDK_ROOT:'/machine/android-sdk-standard',UNIPACK_GRADLE_HOME:'/machine/gradle',UNIPACK_HBUILDER_CLI:'/machine/hbuilder/cli',UNIPACK_ANDROID_VAPOR_SDK:'/machine/vapor/5.39',UNIPACK_DEVECO_HOME:'/machine/deveco/Contents',UNIPACK_ANDROID_USER_HOME:'/machine/android-user'});
 const resolved=tools(ctx);
 assert.equal(resolved.hbuilder,'/machine/hbuilder/cli');
 assert.equal(resolved.androidSdk,'/machine/android-sdk');
 assert.equal(resolved.dcloudAndroidSdk,'/machine/vapor/5.39');
 assert.equal(resolved.gradle,'/machine/gradle/bin/gradle');
 assert.equal(resolved.gradleCache,'/machine/cache/gradle');
 assert.equal(resolved.androidUserHome,'/machine/android-user');
 assert.equal(resolved.deveco,'/machine/deveco/Contents');
});
test('toolchain has no implicit workstation defaults and derives SDK paths from environment roots',t=>{
 const {ctx}=fixture(t), previous={...process.env};
 t.after(()=>{for(const k of Object.keys(process.env))if(!(k in previous))delete process.env[k];Object.assign(process.env,previous);});
 for(const k of Object.keys(process.env))if(k.startsWith('UNIPACK_')||['ANDROID_SDK_ROOT','ANDROID_HOME','JAVA_HOME','GRADLE_HOME','GRADLE_USER_HOME','ANDROID_USER_HOME','HBUILDERV_EXTENSIONS_HOME'].includes(k))delete process.env[k];
 assert.ok(Object.values(tools(ctx)).every(v=>v===''));
 process.env.UNIPACK_TOOLS_DIR='/shared/sdk';process.env.UNIPACK_CACHE_HOME='/shared/cache';ctx.config.compilerVersion='5.39.2026120809';
 const paths=tools(ctx);assert.equal(paths.androidSdk,'/shared/sdk/android-sdk');assert.equal(paths.gradle,'/shared/sdk/gradle/bin/gradle');assert.equal(paths.dcloudAndroidSdk,'/shared/sdk/uni-app-x/android/5.39.2026120809');assert.equal(paths.gradleCache,'/shared/cache/gradle');
 process.env.UNIPACK_TOOLS_DIR='relative';assert.throws(()=>tools(ctx),/绝对路径/);
});
test('UNIPACK path references resolve in portable project configuration',t=>{
 const {ctx}=fixture(t), key='UNIPACK_IOS_NATIVE_PROJECT', previous=process.env[key];
 process.env[key]='/shared/uniappx/ios/5.39/native';
 t.after(()=>{if(previous===undefined)delete process.env[key];else process.env[key]=previous;});
 assert.equal(localPath(ctx,'${UNIPACK_IOS_NATIVE_PROJECT}/Demo.xcodeproj'),'/shared/uniappx/ios/5.39/native/Demo.xcodeproj');
 delete process.env[key];
 assert.throws(()=>localPath(ctx,'${UNIPACK_IOS_NATIVE_PROJECT}/Demo.xcodeproj'),/环境变量未设置/);
});
test('root configs are rejected instead of silently selecting a fallback',t=>{
 const {root,ctx}=fixture(t);writeJSON(path.join(root,'pack.config.json'),ctx.config);
 assert.throws(()=>load(root),/迁移到 packaging/);
 fs.unlinkSync(path.join(root,'packaging/pack.config.json'));assert.throws(()=>load(root),/迁移到 packaging/);
});
test('packaging isolates config, signing secrets and project-relative certificate paths',t=>{
 const {root}=fixture(t),directory=path.join(root,'packaging');fs.mkdirSync(path.join(directory,'cert'),{recursive:true});
 const env='UNI_PACK_CENTRAL_SECRET_FIXTURE';delete process.env[env];t.after(()=>delete process.env[env]);
 fs.writeFileSync(path.join(directory,'pack.signing.env'),env+'="central-secret"\n');
 fs.writeFileSync(path.join(directory,'cert/export-without-extension'),'private-material');
 writeJSON(path.join(directory,'pack.local.json'),{signing:{custom:{type:'android',storeFile:'packaging/cert/key.keystore',storePasswordEnv:env}}});
 const ctx=load(root);assert.equal(ctx.local.signing.custom.storeFile,'packaging/cert/key.keystore');assert.equal(secret(ctx,env),'central-secret');assert.equal(process.env[env],undefined);
 const work=fs.mkdtempSync(path.join(os.tmpdir(),'pack-central-'));t.after(()=>fs.rmSync(work,{recursive:true,force:true}));
 makeWorkspace(ctx,select(ctx,{platform:'web',env:'dev'})[0],work);assert.equal(fs.existsSync(path.join(work,'source/packaging')),false);
 process.env[env]='shell-secret';assert.equal(secret(ctx,env),'shell-secret');
});
test('CLI init creates portable config together and preserves business files',t=>{
 const {root}=fixture(t);fs.unlinkSync(path.join(root,'packaging/pack.config.json'));
 const manifest=hash(path.join(root,'manifest.json'));
 const args=['dist/cli.js','init','--project',root,'--json'];const options={cwd:new URL('..',import.meta.url),encoding:'utf8'};
 const result=spawnSync(process.execPath,args,options);assert.equal(result.status,0,result.stderr);
 assert.equal(JSON.parse(result.stdout).created,path.join(fs.realpathSync(root),'packaging/pack.config.json'));
 assert.ok(fs.existsSync(path.join(root,'packaging/pack.local.example.json')));
 for(const name of ['README.md','cert','pack.signing.env.example'])assert.ok(fs.existsSync(path.join(root,'packaging',name)));
 assert.equal(fs.existsSync(path.join(root,'tools/uni-pack/pack.config.json')),false);
 assert.match(fs.readFileSync(path.join(root,'.gitignore'),'utf8'),/\/packaging\/cert\//);
 assert.equal(hash(path.join(root,'manifest.json')),manifest);const imported=load(root);for(const key of ['appName','applicationId','dcloudAppid','versionName','versionCode'])assert.equal(Object.hasOwn(imported.config,key),false);assert.equal(resolveTarget(imported,'web','default','dev').appName,'原应用');assert.deepEqual(Object.keys(imported.config.platforms),['android','web']);assert.equal(imported.config.environments.dev.signing,undefined);assert.equal(imported.config.platforms.android.environments.dev.signing,'demo');
 const again=spawnSync(process.execPath,args,options);assert.equal(again.status,1);assert.match(again.stderr,/拒绝覆盖/);
});
test('app batch selects Android and Harmony channels in one environment without Web',t=>{
 const {ctx}=fixture(t);ctx.config.platforms.harmony={enabled:true,channels:{appgallery:{enabled:true}}};
 for(const env of ['dev','prod']) {
  const targets=select(ctx,{platform:'android,harmony',env});
  assert.deepEqual(targets.map(t=>[t.platform,t.channel,t.env]),[['android','xiaomi',env],['android','yyb',env],['harmony','appgallery',env]]);
 }
 for(const platform of ['android,','android,android',',harmony'])assert.throws(()=>select(ctx,{platform,env:'dev'}),/不能为空或重复/);
 assert.throws(()=>select(ctx,{platform:'android,harmony',channel:'xiaomi',env:'dev'}),/单个平台/);
 assert.throws(()=>select(ctx,{all:true,platform:'android,harmony',env:'dev'}),/互斥/);
 ctx.config.platforms.harmony.enabled=false;assert.throws(()=>select(ctx,{platform:'android,harmony',env:'prod'}),/平台未启用: harmony/);
});
test('mandatory environment, exclusivity, unknown and disabled targets',t=>{
 const {ctx}=fixture(t);
 for(const args of [{platform:'web'},{channel:'xiaomi',env:'dev'},{all:true,platform:'web',env:'dev'},{platform:'missing',env:'dev'},{platform:'android',channel:'missing',env:'dev'}])assert.throws(()=>select(ctx,args));
 ctx.config.platforms.web.enabled=false;assert.throws(()=>select(ctx,{platform:'web',env:'dev'}),/未启用/);
});
test('environment wins, vars deep merge, shared channel identity is allowed',t=>{
 const {ctx}=fixture(t);ctx.config.vars={SHARED:1};ctx.config.platforms.android.channels.xiaomi.applicationId='com.company.special';
 assert.equal(resolveTarget(ctx,'android','xiaomi','dev').applicationId,'com.company.special');
 ctx.config.environments.dev.applicationId='com.company.test';
 assert.equal(resolveTarget(ctx,'android','xiaomi','dev').applicationId,'com.company.test');
 assert.equal(resolveTarget(ctx,'android','xiaomi','dev').vars.SHARED,1);
 assert.deepEqual(select(ctx,{platform:'android',env:'dev'}).map(t=>t.applicationId),['com.company.test','com.company.test']);
});
test('unsupported uni-app-x mini programs and production demo identities rejected',t=>{
 const {ctx}=fixture(t);ctx.config.framework='uni-app-x';ctx.config.platforms['mp-alipay']={enabled:true,appid:'123',channels:{alipay:{enabled:true}}};
 assert.throws(()=>select(ctx,{platform:'mp-alipay',env:'dev'}),/未开放/);
 ctx.config.platforms.android.applicationId='com.example.demo';assert.throws(()=>select(ctx,{platform:'android',env:'prod'}),/示例/);
});
test('schema rejects typos, traversal versions and secret runtime variables',t=>{
 const {config}=fixture(t);
 assert.throws(()=>validate({...config,unexpected:true}));
 assert.throws(()=>validate({...config,versionName:'../../escape'}));
 assert.throws(()=>validate({...config,vars:{API_SECRET:'bad'}}),/秘密/);
});
test('workspace overlays configuration without rewriting original files or carrying stale output',t=>{
 const {ctx,root}=fixture(t);const before=hash(path.join(root,'manifest.json'));
 fs.mkdirSync(path.join(root,'unpackage/old'),{recursive:true});fs.writeFileSync(path.join(root,'unpackage/old/stale.apk'),'old');
 const work=fs.mkdtempSync(path.join(os.tmpdir(),'pack-work-'));t.after(()=>fs.rmSync(work,{recursive:true,force:true}));makeWorkspace(ctx,select(ctx,{platform:'web',env:'dev'})[0],work);
 assert.equal(hash(path.join(root,'manifest.json')),before);
 assert.equal(JSON.parse(fs.readFileSync(path.join(work,'source/manifest.json'))).custom.keep,true);
 assert.equal(fs.existsSync(path.join(work,'source/unpackage')),false);
 assert.match(fs.readFileSync(path.join(work,'source/config/uni-pack-env.ts'),'utf8'),/https:\/\/dev.example/);
});
test('symlink output paths cannot escape workspace',t=>{
 const {ctx,root}=fixture(t);fs.mkdirSync(path.join(root,'unpackage'),{recursive:true});fs.symlinkSync(os.tmpdir(),path.join(root,'unpackage/release'));
 assert.throws(()=>outputDirectory(ctx,select(ctx,{platform:'web',env:'dev'})[0]),/符号链接/);
});
test('real child process build publishes verified output and refuses unrequested overwrite',async t=>{
 const {ctx,root}=fixture(t);const targets=select(ctx,{platform:'web',env:'dev'});
 const before=hash(path.join(root,'manifest.json'));await build(ctx,targets);
 const dest=outputDirectory(ctx,targets[0]);const report=JSON.parse(fs.readFileSync(path.join(dest,'build-report.json')));
 assert.equal(report.status,'success');assert.equal(report.artifacts[0].kind,'directory');
 const file=report.artifacts[0].files[0];assert.equal(file.sha256,hash(path.join(dest,file.path)));
 assert.equal(hash(path.join(root,'manifest.json')),before);
 await assert.rejects(()=>build(ctx,targets),/产物已存在/);
 await build(ctx,targets,{overwrite:true});
 assert.equal(fs.existsSync(path.join(root,'.pack/build.lock')),false);
});
test('failed compilation cannot publish or destroy previous artifacts',async t=>{
 const {ctx}=fixture(t);const targets=select(ctx,{platform:'web',env:'dev'});await build(ctx,targets);
 const reportFile=path.join(outputDirectory(ctx,targets[0]),'build-report.json');const previous=hash(reportFile);
 targets[0].vars.FAIL=true;await assert.rejects(()=>build(ctx,targets,{overwrite:true}),/compilation failed/);
 assert.equal(hash(reportFile),previous);
});
test('batch preflight stops all targets before first build',async t=>{
 const {ctx}=fixture(t);const web=select(ctx,{platform:'web',env:'dev'})[0],android=select(ctx,{platform:'android',env:'dev'})[0];
 await assert.rejects(()=>build(ctx,[web,android]));assert.equal(fs.existsSync(outputDirectory(ctx,web)),false);
});
test('unknown keys and direct local passwords are rejected',t=>{
 const {root}=fixture(t);writeJSON(path.join(root,'packaging/pack.local.json'),{signing:{release:{type:'android',storePassword:'dont-save'}}});
 assert.throws(()=>load(root),/环境变量/);
});
test('configured signing secrets are redacted from logs',t=>{
 const {ctx}=fixture(t);process.env.PACK_TEST_PASSWORD='complex-test-secret';t.after(()=>delete process.env.PACK_TEST_PASSWORD);
 ctx.local.signing={s:{type:'android',storePasswordEnv:'PACK_TEST_PASSWORD'}};assert.equal(redact(ctx,'x complex-test-secret y'),'x [REDACTED] y');
});
test('CLI rejects omitted env and emits machine-readable errors',t=>{
 const {root}=fixture(t);const result=spawnSync(process.execPath,['dist/cli.js','build','--project',root,'--platform','web','--json'],{cwd:new URL('..',import.meta.url),encoding:'utf8'});
 assert.equal(result.status,1);assert.match(JSON.parse(result.stderr).error,/env/);
});
test('reserved environment module does not overwrite business content',t=>{
 const {ctx,root}=fixture(t);fs.mkdirSync(path.join(root,'config'));fs.writeFileSync(path.join(root,'config/uni-pack-env.ts'),'business');
 const work=fs.mkdtempSync(path.join(os.tmpdir(),'pack-work-'));t.after(()=>fs.rmSync(work,{recursive:true,force:true}));
 assert.throws(()=>makeWorkspace(ctx,select(ctx,{platform:'web',env:'dev'})[0],work),/拒绝覆盖业务文件/);
 assert.equal(fs.readFileSync(path.join(root,'config/uni-pack-env.ts'),'utf8'),'business');
});
test('src-based projects preserve root Vite config and stage source manifest',t=>{
 const {ctx,root}=fixture(t);fs.mkdirSync(path.join(root,'src'));fs.renameSync(path.join(root,'manifest.json'),path.join(root,'src/manifest.json'));
 fs.writeFileSync(path.join(root,'vite.config.ts'),'export default {}');ctx.config.sourceDir='src';
 const work=fs.mkdtempSync(path.join(os.tmpdir(),'pack-work-'));t.after(()=>fs.rmSync(work,{recursive:true,force:true}));
 makeWorkspace(ctx,select(ctx,{platform:'web',env:'dev'})[0],work);
 assert.ok(fs.existsSync(path.join(work,'source/vite.config.ts')));assert.ok(fs.existsSync(path.join(work,'source/src/config/uni-pack-env.ts')));
 assert.equal(JSON.parse(fs.readFileSync(path.join(work,'source/src/manifest.json'))).name,'测试应用');
});
test('explicit overwrite never removes unmanaged directories',async t=>{
 const {ctx}=fixture(t),targets=select(ctx,{platform:'web',env:'dev'});const dir=outputDirectory(ctx,targets[0]);fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'keep.txt'),'keep');
 await assert.rejects(()=>build(ctx,targets,{overwrite:true}),/非 uni-pack 管理/);assert.equal(fs.readFileSync(path.join(dir,'keep.txt'),'utf8'),'keep');
});
test('source manifest symlinks are copied without mutating their destination',t=>{
 const {ctx,root}=fixture(t),original=path.join(root,'real-manifest.json');fs.renameSync(path.join(root,'manifest.json'),original);fs.symlinkSync(original,path.join(root,'manifest.json'));
 const before=hash(original),work=fs.mkdtempSync(path.join(os.tmpdir(),'pack-work-'));t.after(()=>fs.rmSync(work,{recursive:true,force:true}));
 makeWorkspace(ctx,select(ctx,{platform:'web',env:'dev'})[0],work);assert.equal(hash(original),before);assert.equal(fs.lstatSync(path.join(work,'source/manifest.json')).isSymbolicLink(),false);
});
test('unknown tool path keys fail instead of silently using a default',t=>{
 const {root}=fixture(t);writeJSON(path.join(root,'packaging/pack.local.json'),{tools:{androidSDK:'wrong-case'}});assert.throws(()=>load(root),/工具.*环境变量/);
});
test('HDC empty-success responses do not count as an installed application',async t=>{
 const {ctx,root}=fixture(t);const {install}=await import('../dist/install.js');
 const hdc=path.join(root,'deveco/sdk/default/openharmony/toolchains/hdc');fs.mkdirSync(path.dirname(hdc),{recursive:true});fs.writeFileSync(hdc,'#!/bin/sh\nprintf "[Empty]\\n"\n',{mode:0o755});
 const previous=process.env.UNIPACK_DEVECO_HOME;process.env.UNIPACK_DEVECO_HOME=path.join(root,'deveco');t.after(()=>{if(previous===undefined)delete process.env.UNIPACK_DEVECO_HOME;else process.env.UNIPACK_DEVECO_HOME=previous;});const artifact=path.join(root,'demo.hap');fs.writeFileSync(artifact,'fixture');
 await assert.rejects(()=>install(ctx,artifact,'127.0.0.1:5555'),/设备未连接/);
});

function useProjectIdentity(ctx, root) {
 for (const key of ['appName','applicationId','dcloudAppid','versionName','versionCode']) delete ctx.config[key];
 const manifest={name:'项目名称',appid:'__UNI__PROJECT',versionName:'2.3.4',versionCode:'234',
   'app-android':{distribute:{packagename:'com.project.android'}},
   'app-ios':{distribute:{appid:'com.project.ios'}},
   'app-harmony':{distribute:{bundleName:'com.project.harmony'}},
   'mp-weixin':{appid:'wxproject123'}};
 writeJSON(path.join(root,'manifest.json'),manifest);return manifest;
}
test('omitted pack identity inherits the live project manifest without suffixes',t=>{
 const {ctx,root}=fixture(t);const manifest=useProjectIdentity(ctx,root);validate(ctx.config);
 let target=resolveTarget(ctx,'android','xiaomi','dev');
 assert.equal(target.appName,'项目名称');assert.equal(target.applicationId,'com.project.android');
 assert.equal(target.dcloudAppid,'__UNI__PROJECT');assert.equal(target.versionName,'2.3.4');assert.equal(target.versionCode,234);
 const all=select(ctx,{platform:'android',env:'dev'});assert.equal(all.length,2);assert.equal(all[0].applicationId,all[1].applicationId);assert.notEqual(outputDirectory(ctx,all[0]),outputDirectory(ctx,all[1]));
 manifest.name='修改后的项目名称';manifest.versionCode='235';writeJSON(path.join(root,'manifest.json'),manifest);
 target=resolveTarget(ctx,'android','xiaomi','dev');assert.equal(target.appName,manifest.name);assert.equal(target.versionCode,235);
});
test('explicit pack fields override project one field at a time at every layer',t=>{
 const {ctx,root}=fixture(t);useProjectIdentity(ctx,root);
 ctx.config.appName='打包公共名称';ctx.config.platforms.android.appName='平台名称';
 ctx.config.platforms.android.channels.xiaomi.applicationId='com.pack.xiaomi';
 ctx.config.platforms.android.channels.xiaomi.appName='渠道名称';ctx.config.environments.dev.versionCode=999;
 let target=resolveTarget(ctx,'android','xiaomi','dev');
 assert.equal(target.appName,'渠道名称');assert.equal(target.applicationId,'com.pack.xiaomi');assert.equal(target.versionName,'2.3.4');assert.equal(target.versionCode,999);
 ctx.config.environments.dev.appName='环境名称';target=resolveTarget(ctx,'android','xiaomi','dev');assert.equal(target.appName,'环境名称');
 delete ctx.config.environments.dev.appName;delete ctx.config.platforms.android.channels.xiaomi.appName;assert.equal(resolveTarget(ctx,'android','xiaomi','dev').appName,'平台名称');
 delete ctx.config.platforms.android.appName;assert.equal(resolveTarget(ctx,'android','xiaomi','dev').appName,'打包公共名称');
});
test('iOS, Harmony and mini program identifiers each fall back to their project node',t=>{
 const {ctx,root}=fixture(t);useProjectIdentity(ctx,root);
 for(const [platform,channel] of [['ios','appstore'],['harmony','appgallery'],['mp-weixin','weixin']])ctx.config.platforms[platform]={enabled:true,channels:{[channel]:{enabled:true}}};
 assert.equal(resolveTarget(ctx,'ios','appstore','dev').applicationId,'com.project.ios');
 assert.equal(resolveTarget(ctx,'harmony','appgallery','dev').applicationId,'com.project.harmony');
 const mini=resolveTarget(ctx,'mp-weixin','weixin','dev');assert.equal(mini.appid,'wxproject123');assert.equal(mini.dcloudAppid,'__UNI__PROJECT');
});
test('traditional app-plus platform declarations are inherited',t=>{
 const {ctx,root}=fixture(t);const manifest=useProjectIdentity(ctx,root);delete manifest['app-android'];delete manifest['app-ios'];
 manifest['app-plus']={distribute:{android:{packagename:'com.legacy.android'},ios:{appid:'com.legacy.ios'}}};writeJSON(path.join(root,'manifest.json'),manifest);
 ctx.config.platforms.ios={enabled:true,channels:{appstore:{enabled:true}}};
 assert.equal(resolveTarget(ctx,'android','xiaomi','dev').applicationId,'com.legacy.android');assert.equal(resolveTarget(ctx,'ios','appstore','dev').applicationId,'com.legacy.ios');
});
test('manifest extension overrides also participate in project fallback',t=>{
 const {ctx,root}=fixture(t);useProjectIdentity(ctx,root);
 ctx.config.platforms.android.manifest={name:'扩展名称','app-android':{distribute:{packagename:'com.extension.android'}}};
 const target=resolveTarget(ctx,'android','xiaomi','dev');assert.equal(target.appName,'扩展名称');assert.equal(target.applicationId,'com.extension.android');
});
test('missing or invalid effective fields fail rather than inventing example defaults',t=>{
 const {ctx,root}=fixture(t);const manifest=useProjectIdentity(ctx,root);delete manifest['app-android'];writeJSON(path.join(root,'manifest.json'),manifest);
 assert.throws(()=>resolveTarget(ctx,'android','xiaomi','dev'),/有效应用标识/);
 ctx.config.platforms.android.applicationId='com.explicit.android';manifest.versionCode='not-a-number';writeJSON(path.join(root,'manifest.json'),manifest);
 assert.throws(()=>resolveTarget(ctx,'android','xiaomi','dev'),/versionCode/);
 ctx.config.environments.dev.versionCode=456;assert.equal(resolveTarget(ctx,'android','xiaomi','dev').versionCode,456);
 ctx.config.platforms.android.appName='';assert.throws(()=>resolveTarget(ctx,'android','xiaomi','dev'),/应用名称/);
});

test('resolved project fallback and explicit overrides are injected only into staged manifests',t=>{
 const {ctx,root}=fixture(t);useProjectIdentity(ctx,root);
 ctx.config.platforms.android.channels.xiaomi.applicationId='com.pack.staged';ctx.config.platforms.android.channels.xiaomi.appName='暂存覆盖名称';
 const original=hash(path.join(root,'manifest.json')),work=fs.mkdtempSync(path.join(os.tmpdir(),'pack-inherit-'));t.after(()=>fs.rmSync(work,{recursive:true,force:true}));
 makeWorkspace(ctx,resolveTarget(ctx,'android','xiaomi','dev'),work);
 const manifest=JSON.parse(fs.readFileSync(path.join(work,'source/manifest.json')));
 assert.equal(manifest.name,'暂存覆盖名称');assert.equal(manifest['app-android'].distribute.packagename,'com.pack.staged');assert.equal(manifest.versionCode,'234');assert.equal(manifest.appid,'__UNI__PROJECT');assert.equal(hash(path.join(root,'manifest.json')),original);
});

test('Harmony platform dev override selects debug signing without changing Android or prod',t=>{
 const {ctx,root}=fixture(t);useProjectIdentity(ctx,root);
 ctx.config.environments.dev.signing='demo';ctx.config.environments.prod={vars:{}};
 ctx.config.platforms.android.signing='androidRelease';
 ctx.config.platforms.harmony={enabled:true,signing:'harmonyRelease',environments:{dev:{signing:'harmonyDebug',vars:{DEBUG_UI:true}}},channels:{appgallery:{enabled:true}}};
 validate(ctx.config);
 assert.equal(resolveTarget(ctx,'harmony','appgallery','dev').signing,'harmonyDebug');
 assert.equal(resolveTarget(ctx,'harmony','appgallery','dev').vars.DEBUG_UI,true);
 assert.equal(resolveTarget(ctx,'harmony','appgallery','prod').signing,'harmonyRelease');
 assert.equal(resolveTarget(ctx,'android','xiaomi','dev').signing,'demo');
 assert.equal(resolveTarget(ctx,'android','xiaomi','prod').signing,'androidRelease');
 ctx.config.platforms.harmony.environments.staging={};assert.throws(()=>validate(ctx.config));
});
test('platform environment public vars cannot carry passwords',t=>{
 const {config}=fixture(t);config.platforms.web.environments={dev:{vars:{API_SECRET:'bad'}}};assert.throws(()=>validate(config),/秘密/);
});
test('debug and release Profiles cannot be swapped and debug requires a registered device',async()=>{
 const {validateHarmonyProfile,harmonyBuildPlan}=await import('../dist/signing/harmony.js');
 const debug={type:'debug','bundle-info':{'bundle-name':'com.test.app'},'debug-info':{'device-ids':['test-device']}};
 const release={type:'release','bundle-info':{'bundle-name':'com.test.app'}};
 const dev={env:'dev',applicationId:'com.test.app'},prod={...dev,env:'prod'};
 const info=validateHarmonyProfile(debug,dev);assert.equal(info.type,'debug');assert.equal(info.deviceCount,1);
 assert.throws(()=>validateHarmonyProfile(release,dev),/调试 Profile/);assert.throws(()=>validateHarmonyProfile(debug,prod),/发布 Profile/);
 assert.throws(()=>validateHarmonyProfile({...debug,'debug-info':{'device-ids':[]}},dev),/UDID/);
 assert.throws(()=>validateHarmonyProfile(debug,{...dev,applicationId:'com.other.app'}),/包名/);
 const plan=harmonyBuildPlan(dev,info);assert.equal(plan.buildMode,'debug');assert.ok(plan.args.includes('assembleHap'));assert.ok(!plan.args.includes('assembleApp'));
 const published=harmonyBuildPlan(prod,validateHarmonyProfile(release,prod));assert.equal(published.buildMode,'release');assert.ok(published.args.includes('assembleApp'));
});
test('explicit missing Harmony debug signing cannot silently fall back to an unsigned simulator package',t=>{
 const {ctx,root}=fixture(t);useProjectIdentity(ctx,root);delete ctx.config.environments.dev.signing;ctx.config.platforms.harmony={enabled:true,signing:'harmonyDebug',channels:{appgallery:{enabled:true}}};
 const target=resolveTarget(ctx,'harmony','appgallery','dev');
 const previous={hbuilder:process.env.UNIPACK_HBUILDER_CLI,deveco:process.env.UNIPACK_DEVECO_HOME};process.env.UNIPACK_HBUILDER_CLI=path.join(root,'fake-cli');process.env.UNIPACK_DEVECO_HOME=path.join(root,'fake-deveco');t.after(()=>{for(const [k,v] of Object.entries({UNIPACK_HBUILDER_CLI:previous.hbuilder,UNIPACK_DEVECO_HOME:previous.deveco}))if(v===undefined)delete process.env[k];else process.env[k]=v;});
 for(const file of [process.env.UNIPACK_HBUILDER_CLI,...['tools/node/bin/node','tools/hvigor/bin/hvigorw.js','sdk/default/openharmony/toolchains/hdc','jbr/Contents/Home/bin/java','sdk/default/openharmony/toolchains/lib/hap-sign-tool.jar'].map(f=>path.join(process.env.UNIPACK_DEVECO_HOME,f))]){fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,'fixture');}
 assert.throws(()=>doctor(ctx,target),/缺少本机签名配置: harmonyDebug/);
});
test('local signing environment is loaded but excluded from the staged source',t=>{
 const {root}=fixture(t),key='UNI_PACK_LOCAL_SECRET_FIXTURE';t.after(()=>delete process.env[key]);delete process.env[key];
 writeJSON(path.join(root,'packaging/pack.local.json'),{signing:{release:{type:'android',storePasswordEnv:key}}});
 fs.writeFileSync(path.join(root,'packaging/pack.signing.env'),key+'="fixture-only-password"\n');
 const ctx=load(root);assert.equal(secret(ctx,key),'fixture-only-password');assert.equal(process.env[key],undefined);
 const work=fs.mkdtempSync(path.join(os.tmpdir(),'pack-secret-work-'));t.after(()=>fs.rmSync(work,{recursive:true,force:true}));
 makeWorkspace(ctx,select(ctx,{platform:'web',env:'dev'})[0],work);assert.equal(fs.existsSync(path.join(work,'source/pack.signing.env')),false);
});

test('SDK signing keeps passwords out of argv and cleans argument files even after failure',async t=>{
 const {ctx,root}=fixture(t);const {signHarmonyArchive}=await import('../dist/signing/harmony.js');
 const env='UNI_PACK_SIGNER_TEST_PASSWORD',password='fixture-signer-password';process.env[env]=password;t.after(()=>delete process.env[env]);
 ctx.local.signing={harmonyDebug:{type:'harmony',storeFile:'test.p12',alias:'dev',certificate:'test.cer',profile:'test.p7b',storePasswordEnv:env,keyPasswordEnv:env}};
 const target={...select(ctx,{platform:'web',env:'dev'})[0],platform:'harmony',signing:'harmonyDebug'};
 const java=path.join(root,'fake-java.cjs');fs.writeFileSync(java,`#!/usr/bin/env node\nconst fs=require('fs');const a=process.argv.slice(2);if(a.length!==1||!a[0].startsWith('@')||a.some(v=>v.includes('fixture-signer-password')))process.exit(21);const data=fs.readFileSync(a[0].slice(1),'utf8');if(!data.includes('fixture-signer-password'))process.exit(22);console.log('fixture-signer-password');process.exit(9);\n`,{mode:0o755});
 const input=path.join(root,'entry-unsigned.hap');fs.writeFileSync(input,'fixture');
 await assert.rejects(()=>signHarmonyArchive(ctx,target,root,input,java,'signer.jar'),error=>error.message.includes('[REDACTED]')&&!error.message.includes(password));
 assert.equal(fs.existsSync(path.join(root,'entry-signed.hap.args')),false);
});

test('only dev/prod are accepted by config, platform overrides and target selection',t=>{
 const {ctx,config,root}=fixture(t);
 assert.deepEqual(Object.keys(config.environments),['dev','prod']);
 assert.throws(()=>select(ctx,{platform:'web',env:'test'}),/dev\|prod/);
 assert.throws(()=>validate({...config,environments:{...config.environments,test:{}}}));
 config.platforms.web.environments={test:{}};assert.throws(()=>validate(config));delete config.platforms.web.environments;
 const r=spawnSync(process.execPath,['dist/cli.js','build','--project',root,'--platform','web','--env','test','--dry-run','--json'],{cwd:new URL('..',import.meta.url),encoding:'utf8'});
 assert.equal(r.status,1);assert.match(JSON.parse(r.stderr).error,/dev\|prod/);
});
test('artifact names use effective app name and fixed Shanghai timestamp in the requested order',t=>{
 const {ctx}=fixture(t),target=select(ctx,{platform:'android',channel:'xiaomi',env:'dev'})[0];
 target.appName='DNDCAlpha小米渠道';const timestamp=buildTimestamp(new Date('2026-12-09T04:34:56.789Z'));
 assert.equal(timestamp,'20261209123456789');
 assert.equal(artifactStem(target,timestamp),'DNDCAlpha小米渠道-android-xiaomi-dev-1.2.3-20261209123456789');
 assert.equal(buildTimestamp(new Date('2026-12-08T16:00:00.007Z')),'20261209000000007');
 target.appName='我的/应用:名称';const name=artifactStem(target,timestamp);assert.equal(path.basename(name),name);assert.ok(name.startsWith('我的_应用_名称-'));
 assert.throws(()=>buildTimestamp(new Date('invalid')));assert.throws(()=>artifactStem(target,'2026/12/09'));
});
test('batch publication uses one timestamp for all channels and records the renamed artifacts',async t=>{
 const {ctx}=fixture(t);ctx.config.platforms.web.channels.second={enabled:true};const targets=select(ctx,{platform:'web',env:'dev'});
 const batch=await build(ctx,targets);assert.match(batch.buildTime,/^\d{17}$/);assert.equal(batch.timeZone,'Asia/Shanghai');
 for(const target of targets){const report=JSON.parse(fs.readFileSync(path.join(outputDirectory(ctx,target),'build-report.json'),'utf8'));assert.equal(report.buildTime,batch.buildTime);const artifact=report.artifacts[0];assert.equal(artifact.name,artifactStem(target,batch.buildTime));assert.ok(fs.existsSync(path.join(outputDirectory(ctx,target),artifact.name,'index.html')));}
});

const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
test('CLI interruption saves live logs, releases lock and retains previous output',async t=>{
 for(const signal of ['SIGINT','SIGTERM'])await t.test(signal,async t=>{
  const {ctx,root}=fixture(t),target=select(ctx,{platform:'web',env:'dev'})[0];
  await build(ctx,[target]);const previous=path.join(outputDirectory(ctx,target),'build-report.json'),before=hash(previous);
  const compiler=path.join(root,'node_modules/@dcloudio/vite-plugin-uni/bin/uni.js');
  fs.writeFileSync(compiler,"console.log('compiler-waiting');setInterval(()=>{},1000);");
  const cli=new URL('../dist/cli.js',import.meta.url);
  const child=spawn(process.execPath,[cli.pathname,'build','--project',root,'--platform','web','--env','dev','--overwrite','--heartbeat','1','--json'],{stdio:['ignore','pipe','pipe']});
  let stderr='';child.stderr.on('data',c=>stderr+=c);child.stdout.resume();
  const exit=new Promise(resolve=>child.once('close',(code,signal)=>resolve({code,signal})));
  t.after(()=>{if(child.exitCode===null)child.kill('SIGKILL');});
  for(let i=0;i<200&&!stderr.includes('compiler-waiting');i++)await delay(20);
  assert.match(stderr,/compiler-waiting/);child.kill(signal);
  const ended=await exit;assert.equal(ended.code,signal==='SIGINT'?130:143);
  assert.equal(fs.existsSync(path.join(root,'.pack/build.lock')),false);assert.equal(hash(previous),before);
  const reports=fs.readdirSync(path.join(root,'.pack/reports')).map(name=>JSON.parse(fs.readFileSync(path.join(root,'.pack/reports',name))));
  const cancelled=reports.find(r=>r.status==='cancelled');assert.ok(cancelled);
  const command=cancelled.targets[0].commands.at(-1);assert.equal(command.status,'cancelled');
  assert.equal(fs.existsSync(command.cwd),false);
  assert.match(fs.readFileSync(cancelled.targets[0].logFile,'utf8'),/compiler-waiting/);
 });
});
test('quiet JSON builds preserve machine-readable output and source/command provenance',t=>{
 const {root}=fixture(t);
 const result=spawnSync(process.execPath,['dist/cli.js','build','--project',root,'--platform','web','--env','dev','--quiet','--json'],{cwd:new URL('..',import.meta.url),encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);assert.equal(result.stderr,'');const report=JSON.parse(result.stdout);
 assert.equal(report.status,'success');assert.equal(report.provenance.host.node,process.version);
 assert.match(report.targets[0].stagedSourceSHA256,/^[a-f0-9]{64}$/);assert.equal(report.targets[0].commands[0].status,'success');
 assert.ok(fs.existsSync(report.targets[0].logFile));assert.ok(fs.existsSync(report.reportFile));
});
test('live and stale locks identify owners and are never silently removed',async t=>{
 const {ctx,root}=fixture(t);const lock=path.join(root,'.pack/build.lock');fs.mkdirSync(path.dirname(lock),{recursive:true});
 writeJSON(lock,{pid:process.pid,startedAt:'fixture'});
 await assert.rejects(()=>build(ctx,select(ctx,{platform:'web',env:'dev'})),/正在运行.*PID/);assert.ok(fs.existsSync(lock));
 writeJSON(lock,{pid:2147483647,startedAt:'fixture'});
 await assert.rejects(()=>build(ctx,select(ctx,{platform:'web',env:'dev'})),/已退出进程/);assert.ok(fs.existsSync(lock));
});

test('cancelling during source preparation never starts compilation or replaces old output',async t=>{
 const {ctx,root}=fixture(t),target=select(ctx,{platform:'web',env:'dev'})[0];await build(ctx,[target]);
 const previous=path.join(outputDirectory(ctx,target),'build-report.json'),before=hash(previous),controller=new AbortController();
 await assert.rejects(()=>build(ctx,[target],{overwrite:true,signal:controller.signal},message=>{if(message.includes('计算暂存源码摘要'))controller.abort(new Error('cancel preparation'));}),/cancel preparation|aborted/i);
 assert.equal(hash(previous),before);assert.equal(fs.existsSync(path.join(root,'.pack/build.lock')),false);
 const reports=fs.readdirSync(path.join(root,'.pack/reports')).map(name=>JSON.parse(fs.readFileSync(path.join(root,'.pack/reports',name))));
 const cancelled=reports.find(r=>r.status==='cancelled');assert.ok(cancelled);assert.equal(cancelled.targets[0].commands.length,0);assert.equal(fs.existsSync(cancelled.targets[0].workspace),false);
});

test('new builds are blocked while a stop operation owns the project guard',async t=>{
 const {ctx,root}=fixture(t);writeJSON(path.join(root,'.pack/stop.lock'),{pid:process.pid});
 await assert.rejects(()=>build(ctx,select(ctx,{platform:'web',env:'dev'})),/正在停止构建/);
 assert.equal(fs.existsSync(path.join(root,'.pack/build.lock')),false);
});

test('packaging and configuration files cannot redirect outside their boundary',t=>{
 const {root}=fixture(t),other=fs.mkdtempSync(path.join(os.tmpdir(),'pack-external-'));
 t.after(()=>fs.rmSync(other,{recursive:true,force:true}));
 fs.renameSync(path.join(root,'packaging'),path.join(other,'saved'));
 fs.symlinkSync(path.join(other,'saved'),path.join(root,'packaging'));
 assert.throws(()=>load(root),/符号链接/);
 fs.unlinkSync(path.join(root,'packaging'));fs.mkdirSync(path.join(root,'packaging'));
 fs.symlinkSync(path.join(other,'saved/pack.config.json'),path.join(root,'packaging/pack.config.json'));
 assert.throws(()=>load(root),/符号链接越界/);
});
test('source and output paths stay project-relative and avoid reserved directories and external symlinks',t=>{
 const {root,config}=fixture(t),file=path.join(root,'packaging/pack.config.json');
 for(const outputDir of ['../outside',root,'packaging/output','.git/output','node_modules/output','.pack/output']){
  writeJSON(file,{...config,outputDir});assert.throws(()=>load(root),/路径越界|相对路径|保留目录/);
 }
 const outside=fs.mkdtempSync(path.join(os.tmpdir(),'pack-outside-'));t.after(()=>fs.rmSync(outside,{recursive:true,force:true}));
 fs.symlinkSync(outside,path.join(root,'redirect'));writeJSON(file,{...config,outputDir:'redirect/new-output'});assert.throws(()=>load(root),/符号链接越界/);
 for(const sourceDir of ['../outside',root,'packaging']){writeJSON(file,{...config,sourceDir});assert.throws(()=>load(root),/路径越界|相对路径|保留目录/);}
});
test('local signing config rejects tools, misspellings, unknown types and invalid password references',t=>{
 const {root}=fixture(t),file=path.join(root,'packaging/pack.local.json');
 for(const local of [{tools:{}},{unknown:{}},{signing:{s:{type:'android',storefile:'key'}}},{signing:{s:{type:'unknown'}}},{signing:{s:{type:'android',storePasswordEnv:'not a variable'}}},{signing:{s:{type:'android',storePasswordEnv:'UNIPACK_JAVA_HOME'}}}]){
  writeJSON(file,local);assert.throws(()=>load(root));
 }
});
test('password files cannot inject machine configuration or unrelated variables',t=>{
 const {root}=fixture(t),file=path.join(root,'packaging/pack.signing.env');
 for(const content of ['UNIPACK_TOOLS_DIR=/tmp/injected','NODE_OPTIONS=--inspect','UNDECLARED_PASSWORD=value']){
  fs.writeFileSync(file,content);assert.throws(()=>load(root),/只允许声明 signing 引用/);
 }
});
test('project secrets stay isolated and are passed to children and redacted',async t=>{
 const first=fixture(t),second=fixture(t),key='UNI_PACK_ISOLATED_PASSWORD';delete process.env[key];t.after(()=>delete process.env[key]);
 for(const [f,password] of [[first,'first-private-value'],[second,'second-private-value']]){
  writeJSON(path.join(f.root,'packaging/pack.local.json'),{signing:{s:{type:'android',storePasswordEnv:key}}});
  fs.writeFileSync(path.join(f.root,'packaging/pack.signing.env'),key+'='+password);
 }
 const a=load(first.root),b=load(second.root);
 assert.equal(secret(a,key),'first-private-value');assert.equal(secret(b,key),'second-private-value');assert.equal(process.env[key],undefined);
 assert.equal((await run(a,process.execPath,['-e',`console.log(process.env.${key})`])).trim(),'[REDACTED]');
 assert.equal(redact(a,'first-private-value'),'[REDACTED]');
});
test('reserved target identity variables cannot be overridden in public vars',t=>{
 const {config}=fixture(t);for(const key of ['ENV','PLATFORM','CHANNEL'])assert.throws(()=>validate({...config,vars:{[key]:'spoofed'}}),/构建标识/);
});
test('missing platform tool environment fails before any command is spawned',async t=>{
 const {ctx,root}=fixture(t),previous=process.env.UNIPACK_DEVECO_HOME;delete process.env.UNIPACK_DEVECO_HOME;
 t.after(()=>{if(previous!==undefined)process.env.UNIPACK_DEVECO_HOME=previous;});
 const artifact=path.join(root,'debug.hap');fs.writeFileSync(artifact,'fixture');const {install}=await import('../dist/install.js');
 await assert.rejects(()=>install(ctx,artifact,'test-device'),/UNIPACK_DEVECO_HOME/);
});
test('Python installers and CLI derive the same shared SDK paths without workstation defaults',t=>{
 const {ctx}=fixture(t);ctx.config.compilerVersion='5.39.2026120809';
 const env={...process.env};for(const k of Object.keys(env))if(k.startsWith('UNIPACK_')||['ANDROID_SDK_ROOT','ANDROID_HOME','GRADLE_HOME'].includes(k))delete env[k];
 env.UNIPACK_TOOLS_DIR='/shared/sdk';env.UNIPACK_DCLOUD_ANDROID_SDK='/shared/sdk/arbitrary-location';
 const code="import json; from tool_paths import ANDROID_SDK, GRADLE_HOME, DCLOUD_SDK; print(json.dumps([str(ANDROID_SDK),str(GRADLE_HOME),str(DCLOUD_SDK)]))";
 const result=spawnSync('/usr/bin/python3',['-c',code],{env,cwd:new URL('../scripts/',import.meta.url),encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);assert.deepEqual(JSON.parse(result.stdout),['/shared/sdk/android-sdk','/shared/sdk/gradle','/shared/sdk/arbitrary-location']);
 const empty={...env};delete empty.UNIPACK_TOOLS_DIR;delete empty.UNIPACK_CACHE_HOME;delete empty.UNIPACK_DCLOUD_ANDROID_SDK;
 const missing=spawnSync('/usr/bin/python3',['setup_android.py'],{env:empty,cwd:new URL('../scripts/',import.meta.url),encoding:'utf8'});assert.notEqual(missing.status,0);assert.match(missing.stderr,/Missing toolchain environment variable/);
});
test('explicit source and output directories cannot overlap, including aliases',t=>{
 const {root,config}=fixture(t),file=path.join(root,'packaging/pack.config.json');
 for(const [sourceDir,outputDir] of [['src','src'],['src','src/output'],['src/app','src']]){
  writeJSON(file,{...config,sourceDir,outputDir});assert.throws(()=>load(root),/不能重叠/);
 }
 writeJSON(file,{...config,sourceDir:'./'});assert.doesNotThrow(()=>load(root));
 fs.symlinkSync(path.join(root,'packaging'),path.join(root,'alias'));
 writeJSON(file,{...config,outputDir:'alias/new-output'});assert.throws(()=>load(root),/保留目录/);
});

test('a Web build ignores invalid environment variables for unrelated platforms',async t=>{
 const {ctx}=fixture(t),keys=['UNIPACK_DEVECO_HOME','UNIPACK_ANDROID_SDK_ROOT','UNIPACK_TOOLS_DIR','UNIPACK_XCODEBUILD'];
 const previous=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
 t.after(()=>{for(const [key,value] of Object.entries(previous))if(value===undefined)delete process.env[key];else process.env[key]=value;});
 for(const key of keys)process.env[key]='invalid-relative-path';
 const result=await build(ctx,select(ctx,{platform:'web',env:'dev'}));assert.equal(result.status,'success');
 assert.equal(result.provenance.toolchain.paths.deveco,'');assert.equal(result.provenance.toolchain.paths.androidSdk,'');
 assert.throws(()=>tools(ctx,['android']),/绝对路径/);
});
test('init refuses dangling configuration links without creating files outside packaging',t=>{
 const {root}=fixture(t),target=path.join(root,'external-config.json');fs.unlinkSync(path.join(root,'packaging/pack.config.json'));
 fs.symlinkSync(target,path.join(root,'packaging/pack.config.json'));
 const result=spawnSync(process.execPath,['dist/cli.js','init','--project',root,'--json'],{cwd:new URL('..',import.meta.url),encoding:'utf8'});
 assert.notEqual(result.status,0);assert.match(result.stderr,/符号链接/);assert.equal(fs.existsSync(target),false);
});
test('unused Harmony keyAlias is rejected in favor of the canonical alias field',t=>{
 const {root}=fixture(t);writeJSON(path.join(root,'packaging/pack.local.json'),{signing:{s:{type:'harmony',alias:'actual',keyAlias:'ignored'}}});
 assert.throws(()=>load(root),/本机签名配置无效/);
});
test('platform-specific configuration cannot be silently ignored or escape the iOS native project',t=>{
 const {config}=fixture(t);
 const inherited=structuredClone(config);inherited.platforms.constructor={enabled:true,channels:{default:{enabled:true}}};assert.throws(()=>validate(inherited),/未知平台/);
 for(const [platform,key] of [['web','nativeProject'],['android','scheme'],['harmony','simulator'],['mp-weixin','workspace']]){
  const candidate=structuredClone(config);candidate.platforms[platform]={enabled:true,channels:{default:{enabled:true}},[key]:key==='simulator'?true:'native'};
  assert.throws(()=>validate(candidate),/多余配置/);
 }
 for(const override of [{project:'App.xcodeproj',workspace:'App.xcworkspace'},{project:'../App.xcodeproj'},{resourceDirectory:'/outside'},{workspace:''}]){
  const candidate=structuredClone(config);candidate.platforms.ios={enabled:true,channels:{appstore:{enabled:true}},...override};
  assert.throws(()=>validate(candidate),/只能配置一个|相对子路径/);
 }
});

test('generated signing examples accept Android password names while reserving Android toolchain variables',t=>{
 const {root}=fixture(t),directory=path.join(root,'packaging');
 fs.copyFileSync(new URL('../templates/packaging/pack.local.example.json',import.meta.url),path.join(directory,'pack.local.json'));
 fs.copyFileSync(new URL('../templates/packaging/pack.signing.env.example',import.meta.url),path.join(directory,'pack.signing.env'));
 const ctx=load(root);assert.equal(ctx.local.signing.release.storePasswordEnv,'ANDROID_STORE_PASSWORD');assert.equal(ctx.local.signing.release.keyPasswordEnv,'ANDROID_KEY_PASSWORD');
 for(const name of ['ANDROID_HOME','ANDROID_SDK_ROOT','ANDROID_USER_HOME']){
  writeJSON(path.join(directory,'pack.local.json'),{signing:{release:{type:'android',storePasswordEnv:name}}});
  assert.throws(()=>load(root),/工具链或进程变量名/);
 }
});

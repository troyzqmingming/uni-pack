import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { load, resolveTarget, writeJSON } from '../dist/core.js';
import { iosNativePlan, ensureIOSNative } from '../dist/ios-project.js';
import { iosSimulator, iosSDK, moduleSources, sdkLibraries, maxVersion } from '../dist/ios-sdk.js';
import { projectFiles } from '../dist/ios-pbx.js';
import { build } from '../dist/build.js';
import { tools } from '../dist/toolchain.js';
import { iosRuntimeDependencies } from '../dist/validation.js';
import { validateIOSProfile } from '../dist/signing/ios.js';
import { doctor } from '../dist/preflight.js';

function fixture(t,name='business') {
 const parent=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ios-tool-test-'))),root=path.join(parent,name),sdk=path.join(parent,'sdk');
 t.after(()=>fs.rmSync(parent,{recursive:true,force:true}));fs.mkdirSync(root);
 const env={...process.env};t.after(()=>{for(const k of Object.keys(process.env))if(!(k in env))delete process.env[k];Object.assign(process.env,env)});
 Object.assign(process.env,{UNIPACK_DCLOUD_IOS_SDK:sdk,UNIPACK_XCODEBUILD:path.join(parent,'xcode'),UNIPACK_XCRUN:'/usr/bin/true',UNIPACK_PLUTIL:'/usr/bin/plutil',UNIPACK_UNZIP:'/usr/bin/unzip',UNIPACK_HBUILDER_CLI:path.join(parent,'hbuilder'),UNIPACK_HBUILDER_EXTENSIONS_HOME:path.join(parent,'extensions')});
 fs.mkdirSync(path.join(parent,'extensions/dcloud.hbuilderx-uniapp-sdk-8.12.123'),{recursive:true});
 writeJSON(path.join(root,'manifest.json'),{name:'Independent',appid:'__UNI__INDEPENDENT',versionName:'1.2.3',versionCode:'123','uni-app-x':{vapor:true},'app-ios':{distribute:{appid:'com.independent.app'}}});
 writeJSON(path.join(root,'packaging/pack.config.json'),{schemaVersion:1,project:'label-not-directory',framework:'uni-app-x',compilerVersion:'8.12.123',outputDir:'unpackage/release',platforms:{ios:{enabled:true,channels:{appstore:{enabled:true}}}},environments:{dev:{},prod:{}}});
 for(const f of ['uni-form-index.swift','uni-form-UniInputView.swift','UTSOC.mm','UTSOC.h']){const dest=path.join(sdk,'SDK/ExtApiSrc',f);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,'// source');}
 const macho=Buffer.alloc(32);macho.writeUInt32BE(0xcffaedfe);macho.writeUInt32LE(6,12);
 for(const name of ['DCloudUniappRuntime','DCloudUTSFoundation','DCloudUniExtComponent','SDWebImage']) {
  const xc=path.join(sdk,'SDK/libs',name+'.xcframework');writeJSON(path.join(xc,'Info.plist'),{AvailableLibraries:[{SupportedPlatform:'ios',SupportedPlatformVariant:'simulator',SupportedArchitectures:[process.arch==='arm64'?'arm64':'x86_64'],LibraryIdentifier:'sim',LibraryPath:name+'.framework'},{SupportedPlatform:'ios',SupportedArchitectures:['arm64'],LibraryIdentifier:'device',LibraryPath:name+'.framework'}]});
  for(const slice of ['sim','device']) {const f=path.join(xc,slice,name+'.framework');writeJSON(path.join(f,'Info.plist'),{MinimumOSVersion:'15.1'});fs.writeFileSync(path.join(f,name),macho);}
 }
 const executable=(file,text)=>fs.writeFileSync(file,'#!'+process.execPath+'\n'+text,{mode:0o755});
 executable(process.env.UNIPACK_HBUILDER_CLI,`const fs=require('fs'),p=require('path'),a=process.argv.slice(2);if(a[0]==='publish'){const source=a[a.indexOf('--project')+1],m=JSON.parse(fs.readFileSync(p.join(source,'manifest.json'))),r=p.join(source,'unpackage/resources/app-ios',m.appid,'www');fs.mkdirSync(r,{recursive:true});fs.writeFileSync(p.join(r,'manifest.json'),JSON.stringify(m));fs.writeFileSync(p.join(r,'app-service.js'),'fresh');console.log('export success')}`);
 executable(process.env.UNIPACK_XCODEBUILD,`const fs=require('fs'),p=require('path'),a=process.argv.slice(2),v=k=>a[a.indexOf(k)+1];const d=v('-derivedDataPath'),framework=v('-scheme')==='DCloudUTSExtAPI',dest=p.join(d,'Build/Products/Release-iphonesimulator',framework?'DCloudUTSExtAPI.framework':'UniPack.app');fs.mkdirSync(dest,{recursive:true});if(!framework){const s=k=>a.find(x=>x.startsWith(k+'=')).split('=').slice(1).join('=');fs.writeFileSync(p.join(dest,'Info.plist'),JSON.stringify({CFBundleIdentifier:s('PRODUCT_BUNDLE_IDENTIFIER'),CFBundleVersion:s('CURRENT_PROJECT_VERSION'),CFBundleShortVersionString:s('MARKETING_VERSION'),CFBundleDisplayName:s('UNIPACK_APP_NAME'),'uniapp-x':{appid:s('UNIPACK_DCLOUD_APP_ID')}}));fs.cpSync(p.join(process.cwd(),'App/uni-app-x'),p.join(dest,'uni-app-x'),{recursive:true});}`);
 const ctx=load(root),target=resolveTarget(ctx,'ios','appstore','dev');return {ctx,target,root,parent,sdk};
}
test('iOS defaults to simulator only in dev',()=>{assert.equal(iosSimulator({env:'dev',platformConfig:{}}),true);assert.equal(iosSimulator({env:'prod',platformConfig:{simulator:true}}),false);assert.equal(iosSimulator({env:'dev',platformConfig:{simulator:false}}),false)});
test('SDK is configured by environment with platform-isolated discovery',t=>{const {ctx,sdk,target}=fixture(t);assert.equal(iosSDK(ctx,target),sdk);delete process.env.UNIPACK_DCLOUD_IOS_SDK;process.env.UNIPACK_UNI_APP_X_SDK_ROOT='/portable/sdk';assert.equal(tools(ctx,['ios']).dcloudIosSdk,'/portable/sdk/ios/8.12.123');process.env.UNIPACK_DCLOUD_IOS_SDK='relative';assert.throws(()=>iosSDK(ctx,target),/绝对路径/)});
test('automatic generation is capability-gated, never inferred from SDK directory name',t=>{const {ctx,target,root}=fixture(t);const m=JSON.parse(fs.readFileSync(path.join(root,'manifest.json')));m['uni-app-x'].vapor=false;writeJSON(path.join(root,'manifest.json'),m);assert.throws(()=>iosSDK(ctx,target),/蒸汽模式/)});
test('sibling derives from business directory and read-only planning does not generate',t=>{const {ctx,target,root}=fixture(t,'different-project');const p=iosNativePlan(ctx,target);assert.equal(p.directory,root+'-ios');assert.equal(p.action,'generate');assert.equal(fs.existsSync(p.directory),false)});
test('generation is reusable and preserves user files while protecting managed files',t=>{const {ctx,target}=fixture(t);const p=ensureIOSNative(ctx,target);fs.writeFileSync(path.join(p.directory,'Custom.swift'),'user');assert.equal(ensureIOSNative(ctx,target).action,'reuse');assert.equal(fs.readFileSync(path.join(p.directory,'Custom.swift'),'utf8'),'user');fs.appendFileSync(path.join(p.directory,'App/SceneDelegate.swift'),'// modified');assert.throws(()=>ensureIOSNative(ctx,target),/已被修改/);assert.equal(fs.readFileSync(path.join(p.directory,'Custom.swift'),'utf8'),'user')});
test('generation locks, cancellation and symlinks fail without partial project',t=>{const {ctx,target,root,parent}=fixture(t);fs.writeFileSync(root+'-ios.uni-pack.lock','locked');assert.throws(()=>ensureIOSNative(ctx,target),/生成锁/);fs.unlinkSync(root+'-ios.uni-pack.lock');ctx.runtime={signal:AbortSignal.abort()};assert.throws(()=>ensureIOSNative(ctx,target));assert.equal(fs.existsSync(root+'-ios'),false);assert.equal(fs.existsSync(root+'-ios.uni-pack.lock'),false);fs.symlinkSync(parent,root+'-ios');assert.throws(()=>iosNativePlan(ctx,target),/符号链接/)});
test('existing project is discovered and reused without requiring SDK or rewriting native source',t=>{const {ctx,target,root}=fixture(t);target.platformConfig.nativeProject=root+'-ios';const dir=root+'-ios';fs.mkdirSync(path.join(dir,'Host.xcodeproj/xcshareddata/xcschemes'),{recursive:true});fs.writeFileSync(path.join(dir,'Host.xcodeproj/xcshareddata/xcschemes/Host.xcscheme'),'shared');fs.mkdirSync(path.join(dir,'Host/uni-app-x/apps'),{recursive:true});delete process.env.UNIPACK_DCLOUD_IOS_SDK;const p=ensureIOSNative(ctx,target);assert.equal(p.managed,false);assert.equal(p.scheme,'Host');assert.equal(p.resourceDirectory,'Host/uni-app-x/apps');fs.mkdirSync(path.join(dir,'Other.xcodeproj'));assert.throws(()=>iosNativePlan(ctx,target),/多个/)});
test('module and UTS plugin omissions fail before native compilation',t=>{const {sdk,parent}=fixture(t);assert.throws(()=>moduleSources(sdk,{'app-ios':{distribute:{modules:{'uni-unrecognized':{}}}}},parent),/尚不支持/);fs.mkdirSync(path.join(parent,'uni_modules/plugin'),{recursive:true});assert.throws(()=>moduleSources(sdk,{},parent),/UTS 插件/);assert.ok(moduleSources(sdk,{},'/not-existing').includes('uni-form-index.swift'))});
test('SDK slices enforce platform architecture and derive minimum OS',t=>{const {ctx,sdk}=fixture(t);assert.equal(sdkLibraries(ctx,sdk,[],true)[0].minimum,'15.1');const file=path.join(sdk,'SDK/libs/DCloudUniappRuntime.xcframework/Info.plist');writeJSON(file,{AvailableLibraries:[]});assert.throws(()=>sdkLibraries(ctx,sdk,[],true),/切片/);assert.equal(maxVersion(['15.2','15.10','9.0']),'15.10')});
test('production fails clearly before generating a native project when signing is absent',t=>{const {ctx,root}=fixture(t);process.env.UNIPACK_CODESIGN='/usr/bin/true';const target=resolveTarget(ctx,'ios','appstore','prod');assert.throws(()=>doctor(ctx,target),/缺少本机签名/);assert.equal(fs.existsSync(root+'-ios'),false)});
test('project generator quotes arbitrary values without embedding business paths',()=>{const p=projectFiles({sources:['App/Name with space.swift'],resources:[],libraries:[],settings:{UNIPACK_APP_NAME:'name"; injected = YES;'}});assert.ok(p['UniPack.xcodeproj/project.pbxproj'].includes('name\\"; injected = YES;'));assert.ok(Object.keys(p).some(k=>k.endsWith('.xcscheme')))});
test('frameworks use portable install names and runtime validation rejects host-only paths',()=>{
 const files=projectFiles({framework:true,sources:[],resources:[],libraries:[]});assert.match(files['DCloudUTSExtAPI.xcodeproj/project.pbxproj'],/DYLIB_INSTALL_NAME_BASE.*@rpath/);
 assert.throws(()=>iosRuntimeDependencies('Binary:\n\t/Library/Frameworks/DCloudUTSExtAPI.framework/DCloudUTSExtAPI (compatibility version 1.0.0, current version 1.0.0)'),/非可移植/);
 assert.deepEqual(iosRuntimeDependencies('Binary:\n\t@rpath/DCloudUTSExtAPI.framework/DCloudUTSExtAPI (compatibility version 1.0.0, current version 1.0.0)'),['DCloudUTSExtAPI.framework/DCloudUTSExtAPI']);
});
test('iOS profile validation rejects expired, wrong-team, wrong-app and wrong-purpose materials',()=>{
 const p={ExpirationDate:'2099-01-01',TeamIdentifier:['TEAM'],ApplicationIdentifierPrefix:['TEAM'],Entitlements:{'application-identifier':'TEAM.com.app'}};
 const t={applicationId:'com.app'};assert.throws(()=>validateIOSProfile({...p,ExpirationDate:'2000-01-01'},t,{teamId:'TEAM'},''),/过期/);
 assert.throws(()=>validateIOSProfile(p,t,{teamId:'OTHER'},''),/Team ID/);assert.throws(()=>validateIOSProfile(p,{applicationId:'com.other'},{teamId:'TEAM'},''),/Bundle ID/);
 assert.throws(()=>validateIOSProfile({...p,ProvisionedDevices:['UDID']},t,{teamId:'TEAM'},''),/App Store/);assert.throws(()=>validateIOSProfile(p,t,{teamId:'TEAM',exportMethod:'ad-hoc'},''),/Ad Hoc/);assert.throws(()=>validateIOSProfile(p,t,{teamId:'TEAM'},''),/私钥/);
});
test('iOS profiles accept only an unexpired bound certificate with a local private-key identity',t=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'ios-profile-'));t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
 const cert=path.join(temp,'test.pem');const result=spawnSync('/usr/bin/openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=uni-pack-test','-keyout',path.join(temp,'test.key'),'-out',cert]);assert.equal(result.status,0);
 const x509=new X509Certificate(fs.readFileSync(cert));const p={ExpirationDate:'2099-01-01',TeamIdentifier:['TEAM'],ApplicationIdentifierPrefix:['TEAM'],Entitlements:{'application-identifier':'TEAM.com.app'},DeveloperCertificates:[x509.raw.toString('base64')]};const identity=x509.fingerprint.replace(/:/g,'');
 assert.doesNotThrow(()=>validateIOSProfile(p,{applicationId:'com.app'},{teamId:'TEAM'},identity));
 assert.doesNotThrow(()=>validateIOSProfile({...p,Entitlements:{'application-identifier':'TEAM.com.*'}},{applicationId:'com.app'},{teamId:'TEAM'},identity));
 assert.throws(()=>validateIOSProfile(p,{applicationId:'com.app'},{teamId:'TEAM'},'OTHER'),/私钥/);
});
test('independent business builds generate isolated siblings and reuse immutable bases',async t=>{
 const a=fixture(t,'first-business');await build(a.ctx,[a.target]);const before=fs.readFileSync(path.join(a.root+'-ios','.uni-pack-ios.json'),'utf8');await build(a.ctx,[a.target],{overwrite:true});assert.equal(fs.readFileSync(path.join(a.root+'-ios','.uni-pack-ios.json'),'utf8'),before);assert.equal(fs.readdirSync(path.join(a.root+'-ios','App/uni-app-x/apps')).length,0);
 const b=fixture(t,'second-business');await build(b.ctx,[b.target]);assert.notEqual(a.root+'-ios',b.root+'-ios');assert.ok(fs.existsSync(a.root+'-ios'));assert.ok(fs.existsSync(b.root+'-ios'));assert.equal(JSON.parse(fs.readFileSync(path.join(b.root,'manifest.json'))).appid,'__UNI__INDEPENDENT');
});

test('preview, video and runtime components integrate without dropping modules',t=>{
 const {sdk,parent}=fixture(t);const source=path.join(sdk,'SDK/ExtApiSrc');
 fs.writeFileSync(path.join(source,'uni-previewImage-index.swift'),'import DCloudUniappRuntime');
 fs.writeFileSync(path.join(source,'uni-video-index.swift'),'// video API');
 fs.writeFileSync(path.join(source,'uni-video-Player.swift'),'// video player');
 const modules=Object.fromEntries(['uni-previewImage','uni-video','uni-list-view','uni-rich-text','uni-swiper'].map(name=>[name,{}]));
 const selected=moduleSources(sdk,{modules},parent);
 for(const name of ['uni-previewImage-index.swift','uni-video-index.swift','uni-video-Player.swift'])assert.ok(selected.includes(name));
 fs.unlinkSync(path.join(source,'uni-previewImage-index.swift'));assert.throws(()=>moduleSources(sdk,{modules},parent),/缺少模块源码/);
 assert.throws(()=>moduleSources(sdk,{modules:{'uni-unknown-module':{}}},parent),/尚不支持/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {androidNativePlan,prepareAndroidNative,addAndroidNetworkModule,androidBuildTools,checkAndroidGradle} from '../dist/android-sdk.js';

function fixture(t, {api=34,java=17,gradle='8.10.2',compiler='6.12.20400101',module='runtime-sample'}={}) {
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'unipack-sdk-')),sdk=path.join(base,'any-sdk-directory'),root=path.join(sdk,'xvnativeproject');
 t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const old={...process.env};for(const key of Object.keys(process.env))if(key.startsWith('UNIPACK_')||['GRADLE_HOME','JAVA_HOME','ANDROID_HOME','ANDROID_SDK_ROOT'].includes(key))delete process.env[key];
 t.after(()=>{for(const key of Object.keys(process.env))if(!(key in old))delete process.env[key];Object.assign(process.env,old);});
 process.env.UNIPACK_DCLOUD_ANDROID_SDK=sdk;process.env.UNIPACK_ANDROID_SDK_ROOT=path.join(base,'android-sdk');
 const write=(file,value)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,value);};
 write(path.join(root,'build.gradle'),`buildscript { dependencies { classpath files('../plugins/uts-next-7.jar') } }\nplugins { id 'com.android.application' version '12.0.0' apply false }\n`);
 write(path.join(root,'settings.gradle'),"pluginManagement { repositories { google() } }\ninclude ':old-demo'\ninclude ':runtime-sample'\n");
 write(path.join(root,'gradle/libs.versions.toml'),'[versions]\nnewApi="'+api+'"\n');
 write(path.join(root,'gradle/wrapper/gradle-wrapper.properties'),'distributionUrl=https\\://example.test/gradle-'+gradle+'-bin.zip\n');
 write(path.join(root,'gradle/gradle-daemon-jvm.properties'),'toolchainVersion=99');
 write(path.join(root,module,'build.gradle'),`plugins { id 'com.android.application' }\nandroid { compileSdk ${api}\ncompileOptions { sourceCompatibility JavaVersion.VERSION_${java} } }\ndependencies {\n implementation project(':sample-native-plugin')\n implementation fileTree(dir: '../../SDK/libs', include: ['app-runtime-next.aar','new-core.aar'])\n implementation 'example:library:9.8.7'\n}\n`);
 write(path.join(root,module,'src/main/AndroidManifest.xml'),'<manifest><application android:name="io.dcloud.next.Boot" android:theme="@style/NewTheme"><activity android:name="io.dcloud.next.Main" android:theme="@style/NewActivity" /></application></manifest>');
 write(path.join(root,module,'src/main/res/values/strings.xml'),'<resources><string name="app_name">SDK Demo</string></resources>');
 write(path.join(root,module,'src/main/java/Demo.java'),'DEMO CODE');write(path.join(root,module,'src/main/assets/demo.txt'),'DEMO ASSET');
 write(path.join(sdk,'plugins/uts-next-7.jar'),'plugin');for(const name of ['app-runtime-next.aar','new-core.aar','optional-advertising.aar'])write(path.join(sdk,'SDK/libs',name),name);
 const ctx={root:base,config:{framework:'uni-app-x',compilerVersion:compiler},local:{}},target={platform:'android',platformConfig:{}};
 return {base,sdk,root,module,ctx,target,write};
}

test('native adaptation follows SDK metadata across compiler, API, Java, Gradle and entry-class changes',async t=>{
 for(const options of [{api:34,java:17,gradle:'8.10.2'},{api:39,java:25,gradle:'12.1.0',compiler:'9.88.20991201',module:'future-demo'}])await t.test(String(options.api),async t=>{
  const f=fixture(t,options),dest=path.join(f.base,'prepared'),before=fs.readFileSync(path.join(f.root,f.module,'build.gradle'),'utf8');
  const p=await prepareAndroidNative(f.ctx,f.target,dest);assert.equal(p.compileSdk,options.api);assert.equal(p.javaVersion,options.java);assert.equal(p.gradleVersion,options.gradle);
  const app=fs.readFileSync(path.join(dest,'app/build.gradle'),'utf8');assert.ok(app.includes('example:library:9.8.7'));assert.ok(app.includes('new-core.aar'));assert.ok(!app.includes('optional-advertising'));assert.ok(!app.includes('project('));assert.ok(app.includes(path.join(f.sdk,'SDK/libs')));
  assert.ok(fs.readFileSync(path.join(dest,'build.gradle'),'utf8').includes(path.join(f.sdk,'plugins/uts-next-7.jar')));
  const manifest=fs.readFileSync(path.join(dest,'app/src/main/AndroidManifest.xml'),'utf8');assert.ok(manifest.includes('io.dcloud.next.Main'));assert.ok(manifest.includes('@style/NewActivity'));assert.ok(!manifest.includes('__UNIPACK_'));
  assert.equal(fs.existsSync(path.join(dest,'app/src/main/java')),false);assert.equal(fs.existsSync(path.join(dest,'app/src/main/assets')),false);assert.equal(fs.existsSync(path.join(dest,'gradle/gradle-daemon-jvm.properties')),false);
  assert.equal(fs.readFileSync(path.join(f.root,f.module,'build.gradle'),'utf8'),before);assert.ok(!fs.readFileSync(path.join(dest,'app/src/main/res/values/strings.xml'),'utf8').includes('SDK Demo'));
 });
});
test('adaptation refuses broad AAR wildcards, missing files and ambiguous runtime samples',t=>{
 const f=fixture(t),file=path.join(f.root,f.module,'build.gradle'),original=fs.readFileSync(file,'utf8');
 fs.writeFileSync(file,original.replace("'new-core.aar'","'*.aar'"));assert.throws(()=>androidNativePlan(f.ctx,f.target),/独立运行时示例/);
 fs.writeFileSync(file,original.replace(':sample-native-plugin',':runtime-core'));assert.throws(()=>androidNativePlan(f.ctx,f.target),/无法自动剔除的原生模块/);
 fs.writeFileSync(file,original);fs.rmSync(path.join(f.sdk,'SDK/libs/new-core.aar'));assert.throws(()=>androidNativePlan(f.ctx,f.target),/运行时文件/);
 f.write(path.join(f.sdk,'SDK/libs/new-core.aar'),'core');const wrapper=path.join(f.root,'gradle/wrapper/gradle-wrapper.properties');fs.rmSync(wrapper);assert.throws(()=>androidNativePlan(f.ctx,f.target),/Gradle wrapper/);f.write(wrapper,'distributionUrl=https://example.test/gradle-8.10.2-bin.zip');fs.cpSync(path.join(f.root,f.module),path.join(f.root,'second-app'),{recursive:true});assert.throws(()=>androidNativePlan(f.ctx,f.target),/实际找到 2 个/);
});
test('compileSdk aliases and modern release DSL are read from the SDK instead of tool constants',t=>{
 const f=fixture(t),file=path.join(f.root,f.module,'build.gradle'),original=fs.readFileSync(file,'utf8');
 for(const expression of ['compileSdk = libs.versions.newApi.get().toInteger()','compileSdk { version = release(34) }']){
  fs.writeFileSync(file,original.replace('compileSdk 34',expression));assert.equal(androidNativePlan(f.ctx,f.target).compileSdk,34);
 }
});
test('Android verification tools use installed versions or the explicit environment selection',t=>{
 const f=fixture(t),root=process.env.UNIPACK_ANDROID_SDK_ROOT;
 for(const version of ['34.0.0','39.0.1'])for(const tool of ['apksigner','aapt2'])f.write(path.join(root,'build-tools',version,tool),'tool');
 assert.equal(androidBuildTools(f.ctx),path.join(root,'build-tools/39.0.1'));process.env.UNIPACK_ANDROID_BUILD_TOOLS_VERSION='34.0.0';assert.equal(androidBuildTools(f.ctx),path.join(root,'build-tools/34.0.0'));
 process.env.UNIPACK_ANDROID_BUILD_TOOLS_VERSION='../escape';assert.throws(()=>androidBuildTools(f.ctx),/稳定版本号/);
});
test('SDK-declared Gradle version is compared with the configured executable',t=>{
 const f=fixture(t),gradle=path.join(f.base,'gradle');f.write(gradle,'#!/bin/sh\nprintf "Gradle 8.10.2\\n"\n');fs.chmodSync(gradle,0o755);process.env.UNIPACK_GRADLE_BIN=gradle;
 const plan=androidNativePlan(f.ctx,f.target);assert.doesNotThrow(()=>checkAndroidGradle(f.ctx,plan));assert.throws(()=>checkAndroidGradle(f.ctx,{...plan,gradleVersion:'12.1.0'}),/要求 Gradle 12.1.0/);
});
test('generic SDK installer accepts new archive root names and retains templates and version catalogs',t=>{
 const f=fixture(t),archive=path.join(f.base,'sdk-next.zip'),out=path.join(f.base,'installed');
 const code="import zipfile; z=zipfile.ZipFile(r'"+archive+"','w'); [(z.writestr('future-sdk/'+n,'data')) for n in ['SDK/libs/runtime.aar','plugins/plugin.jar','xvnativeproject/gradle/libs.versions.toml']]; z.close()";
 assert.equal(spawnSync('/usr/bin/python3',['-c',code]).status,0);
 const r=spawnSync('/usr/bin/python3',['install_uniappx_sdk.py'],{cwd:new URL('../scripts/',import.meta.url),env:{...process.env,UNIPACK_DCLOUD_ANDROID_ARCHIVE:archive,UNIPACK_DCLOUD_ANDROID_SDK:out},encoding:'utf8'});assert.equal(r.status,0,r.stderr);assert.ok(fs.existsSync(path.join(out,'xvnativeproject/gradle/libs.versions.toml')));
});

test('offline network integration follows compiled modules and fails when its SDK library is missing',async t=>{
 const f=fixture(t),dest=path.join(f.base,'prepared'),resource=path.join(f.base,'resource');
 await prepareAndroidNative(f.ctx,f.target,dest);
 const file=path.join(dest,'app/build.gradle'),original=fs.readFileSync(file,'utf8');
 const manifest=path.join(resource,'www/manifest.json');
 f.write(manifest,JSON.stringify({app:{distribute:{modules:{}}}}));
 addAndroidNetworkModule(f.ctx,f.target,dest,resource);assert.equal(fs.readFileSync(file,'utf8'),original);
 f.write(manifest,JSON.stringify({app:{distribute:{modules:{'uni-network':{}}}}}));
 assert.throws(()=>addAndroidNetworkModule(f.ctx,f.target,dest,resource),/uni-network/);
 const aar=path.join(f.sdk,'SDK/libs/uni-network-release.aar');f.write(aar,'network');
 addAndroidNetworkModule(f.ctx,f.target,dest,resource);
 const script=fs.readFileSync(file,'utf8');assert.ok(script.includes(aar));assert.ok(script.includes('com.squareup.okhttp3:okhttp:3.12.12'));
 assert.ok(!script.includes('optional-advertising'));
 assert.equal(fs.readFileSync(path.join(f.root,f.module,'build.gradle'),'utf8').includes('uni-network-release.aar'),false);
});

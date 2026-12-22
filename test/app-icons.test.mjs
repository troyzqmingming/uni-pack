import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {applyAndroidIcons,applyIOSIcon} from '../dist/app-icons.js';
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'uni-icons-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const source=path.join(root,'source'),native=path.join(root,'native');fs.mkdirSync(source);fs.mkdirSync(path.join(native,'app/src/main'),{recursive:true});
 const write=(file,text)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,text)};
 const image=(name,size)=>{const bytes=Buffer.alloc(24);Buffer.from('89504e470d0a1a0a','hex').copy(bytes);bytes.writeUInt32BE(size,16);bytes.writeUInt32BE(size,20);write(path.join(source,name),bytes);return bytes};
 write(path.join(native,'app/src/main/AndroidManifest.xml'),'<manifest><application android:icon="@mipmap/old" android:roundIcon="@mipmap/old_round" android:label="name" /></manifest>');
 return {root,source,native,write,image,ctx:{root:source},t:{platformConfig:{}}};
}
test('Android consumes manifest density icons and replaces both default launcher references',t=>{
 const f=fixture(t),icons={};for(const [density,size] of Object.entries({hdpi:72,xhdpi:96,xxhdpi:144,xxxhdpi:192})){icons[density]=density+'.png';f.image(icons[density],size)}
 f.write(path.join(f.source,'manifest.json'),JSON.stringify({'app-android':{distribute:{icons}}}));
 assert.equal(applyAndroidIcons(f.ctx,f.t,f.source,f.native),true);
 const xml=fs.readFileSync(path.join(f.native,'app/src/main/AndroidManifest.xml'),'utf8');assert.ok(xml.includes('android:label="name"'));assert.ok(!xml.includes('@mipmap/old'));assert.equal((xml.match(/android:icon=/g)||[]).length,1);
 for(const density of Object.keys(icons))assert.deepEqual(fs.readFileSync(path.join(f.native,'app/src/main/res/mipmap-'+density+'/uni_pack_icon.png')),fs.readFileSync(path.join(f.source,icons[density])));
});
test('iOS builds a populated universal AppIcon catalog from the manifest',t=>{
 const f=fixture(t),bytes=f.image('ios.png',1024);f.write(path.join(f.source,'manifest.json'),JSON.stringify({'app-ios':{distribute:{icons:{appstore:'ios.png'}}}}));
 assert.equal(applyIOSIcon(f.ctx,f.t,f.source,f.native),true);
 const catalog=path.join(f.native,'App/Assets.xcassets/AppIcon.appiconset');const contents=JSON.parse(fs.readFileSync(path.join(catalog,'Contents.json')));assert.equal(contents.images[0].filename,'AppIcon.png');assert.deepEqual(fs.readFileSync(path.join(catalog,'AppIcon.png')),bytes);
});
test('icon integration rejects missing, invalid-size and escaping resources before changing launcher references',t=>{
 const f=fixture(t);f.image('wrong.png',96);
 for(const name of ['missing.png','wrong.png','../outside.png']){
  f.write(path.join(f.source,'manifest.json'),JSON.stringify({'app-android':{distribute:{icons:{hdpi:name}}}}));assert.throws(()=>applyAndroidIcons(f.ctx,f.t,f.source,f.native));
 }
 assert.ok(fs.readFileSync(path.join(f.native,'app/src/main/AndroidManifest.xml'),'utf8').includes('@mipmap/old'));
});

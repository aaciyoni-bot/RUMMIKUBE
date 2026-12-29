import { access, cp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const mobile=fileURLToPath(new URL('.',import.meta.url)), platform=process.argv[2];
if (!['android','ios'].includes(platform)) throw new Error('Select android or ios');
process.chdir(mobile);
const pkg=JSON.parse(await readFile('package.json','utf8'));
const marker=(await readFile('../version.txt','utf8')).trim();
if(!/^v[1-9]\d*$/.test(marker))throw new Error('Invalid build number');
const buildNumber=marker.slice(1);
const cli=join(mobile,'node_modules/@capacitor/cli/bin/capacitor');
const generated=await access(platform).then(()=>true,()=>false);
execFileSync(process.execPath,[cli,generated?'sync':'add',platform],{stdio:'inherit'});

const icon='../store/ios/AppIcon.appiconset/rummikube-1024.png', color='#05070f';
async function replace(file,pattern,value){
  const current=await readFile(file,'utf8');
  if (!pattern.test(current))throw new Error('Unexpected platform template: '+file);
  await writeFile(file,current.replace(pattern,value));
}
async function splash(file){
  const {width,height}=await sharp(file).metadata();
  const size=Math.round(Math.min(width,height)*.25);
  const logo=await sharp(icon).resize(size,size).png().toBuffer();
  await sharp({create:{width,height,channels:3,background:color}}).composite([{input:logo}]).png().toFile(file);
}
if(platform==='ios'){
  const app='ios/App/App', project='ios/App/App.xcodeproj/project.pbxproj';
  await replace(project,/CURRENT_PROJECT_VERSION = \d+;/g,'CURRENT_PROJECT_VERSION = '+buildNumber+';');
  await replace(project,/MARKETING_VERSION = [\d.]+;/g,'MARKETING_VERSION = '+pkg.version+';');
  await rm(app+'/Assets.xcassets/AppIcon.appiconset',{recursive:true,force:true});
  await cp('../store/ios/AppIcon.appiconset',app+'/Assets.xcassets/AppIcon.appiconset',{recursive:true});
  const dir=app+'/Assets.xcassets/Splash.imageset';
  for(const name of await readdir(dir))if(name.endsWith('.png'))await splash(join(dir,name));
}else{
  const app='android/app', res=app+'/src/main/res';
  // The launcher resumes Google Play's immediate-update flow if Android restarted the activity.
  const gradle=app+'/build.gradle';
  const buildConfig=await readFile(gradle,'utf8');
  if (!buildConfig.includes('com.google.android.play:app-update:')) {
    await writeFile(gradle,buildConfig.replace('dependencies {','dependencies {\n    implementation "com.google.android.play:app-update:2.1.0"'));
  }
  if (!(await readFile(gradle,'utf8')).includes('androidx.credentials:credentials:')) {
    await replace(gradle,/dependencies \{/, 'dependencies {\n    implementation "androidx.credentials:credentials:1.5.0"\n    implementation "androidx.credentials:credentials-play-services-auth:1.5.0"\n    implementation "com.google.android.libraries.identity.googleid:googleid:1.1.1"');
  }
  await cp('RackGoogle.java',app+'/src/main/java/com/orizis/rummikube/RackGoogle.java');
  await cp('MainActivity.java',app+'/src/main/java/com/orizis/rummikube/MainActivity.java');
  await replace(app+'/build.gradle',/versionCode \d+/,'versionCode '+buildNumber);
  await replace(app+'/build.gradle',/versionName "[\d.]+"/,'versionName "'+pkg.version+'"');
  await replace(res+'/values/ic_launcher_background.xml',/#[0-9a-fA-F]{6}/,color);
  for(const dir of await readdir(res)){
    const path=join(res,dir);
    for(const name of await readdir(path)){
      const file=join(path,name);
      if(name==='splash.png')await splash(file);
      if(!/^ic_launcher(?:_round|_foreground)?\.png$/.test(name))continue;
      const {width,height}=await sharp(file).metadata();
      if(name==='ic_launcher_foreground.png'){
        const size=Math.round(width*.64);
        const foreground=await sharp(icon).resize(size,size).png().toBuffer();
        await sharp({create:{width,height,channels:4,background:{r:0,g:0,b:0,alpha:0}}}).composite([{input:foreground}]).png().toFile(file);
      }else{
        await sharp(icon).resize(width,height).png().toFile(file);
      }
    }
  }
}
console.log('Prepared '+platform+' '+pkg.version+' ('+buildNumber+')');

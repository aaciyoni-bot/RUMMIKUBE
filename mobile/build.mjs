import { readFile, writeFile, cp, mkdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { build, transform } from 'esbuild';
import postcss from 'postcss';
import tailwind from 'tailwindcss';

const root=fileURLToPath(new URL('../',import.meta.url));
const mobile=join(root,'mobile'), out=join(mobile,'www'), vendor=join(out,'vendor');
const modules=join(mobile,'node_modules');
await rm(out,{recursive:true,force:true});
await mkdir(vendor,{recursive:true});
for(const name of ['assets','backoffice.css','privacy.html','version.txt','manifest.json','icon-192.png','icon-512.png','icon-maskable-192.png','icon-maskable-512.png']){
  await cp(join(root,name),join(out,name),{recursive:true});
}
await build({entryPoints:[join(mobile,'native.mjs')],bundle:true,minify:true,format:'iife',target:'es2020',outfile:join(vendor,'native.js')});
const vendorFiles={
  'react.js':'react/umd/react.production.min.js',
  'react-dom.js':'react-dom/umd/react-dom.production.min.js',
  'tone.js':'tone/build/Tone.js',
  'Tone-LICENSE.txt':'tone/build/Tone.js.LICENSE.txt',
  'fa.css':'@fortawesome/fontawesome-free/css/all.min.css'
};
for(const [name,path] of Object.entries(vendorFiles))await cp(join(modules,path),join(vendor,name));
await cp(join(modules,'@fortawesome/fontawesome-free/webfonts'),join(out,'webfonts'),{recursive:true});
let fonts='';
for(const family of ['heebo','rubik']){
  const fontRoot=join(modules,'@fontsource-variable',family);
  fonts+=(await readFile(join(fontRoot,'wght.css'),'utf8')).replaceAll(family[0].toUpperCase()+family.slice(1)+' Variable',family[0].toUpperCase()+family.slice(1));
  await cp(join(fontRoot,'files'),join(vendor,'files'),{recursive:true});
}
await writeFile(join(vendor,'fonts.css'),fonts);
const source=await readFile(join(root,'index.html'),'utf8');
const theme=source.match(/tailwind\.config\s*=\s*(\{[\s\S]*?\})\s*<\/script>/)?.[1];
if(!theme)throw new Error('Missing game theme');
// The palette is the static object literal maintained in the game source.
const config=Function('return ('+theme+')')();
const css=await postcss([tailwind({...config,content:[{raw:source,extension:'html'}]})]).process('@tailwind base; @tailwind components; @tailwind utilities;',{from:undefined});
await writeFile(join(vendor,'game.css'),css.css);

for(const page of ['index','backoffice']){
  let html=page==='index'?source:await readFile(join(root,'backoffice.html'),'utf8');
  html=html.replace(/<link[^>]+https:\/\/fonts\.(?:googleapis|gstatic)\.com[^>]*>/g,'')
    .replace(/https:\/\/cdnjs.cloudflare.com\/ajax\/libs\/font-awesome\/[^"]+\/css\/all.min.css/g,'vendor/fa.css')
    .replace('https://unpkg.com/react@18/umd/react.production.min.js','vendor/react.js')
    .replace('https://unpkg.com/react-dom@18/umd/react-dom.production.min.js','vendor/react-dom.js')
    .replace('https://cdnjs.cloudflare.com/ajax/libs/tone/14.8.49/Tone.js','vendor/tone.js')
    .replace(/<script src="https:\/\/unpkg.com\/@babel\/standalone\/babel.min.js"><\/script>/,'')
    .replace(/<script src="https:\/\/cdn.tailwindcss.com"><\/script>\s*<script>[\s\S]*?<\/script>/,'<link rel="stylesheet" href="vendor/game.css">')
    .replace('</head>','<link rel="stylesheet" href="vendor/fonts.css"></head>')
    .replace(/^\s*else if\(!window\.Babel\).*$/m,'');
  // Store builds use the installed binary's resources and the first-party login.
  if(page==='index'){
    html=html.replace('<head>','<head><script src="vendor/native.js"></script>');
  }
  const module=html.match(/<script type="module">([\s\S]*?)<\/script>/);
  const jsx=html.match(/<script type="text\/babel">([\s\S]*?)<\/script>/);
  if(!module || !jsx)throw new Error('Missing application source in '+page);
  const imports=module[1].replace(/https:\/\/www\.gstatic\.com\/firebasejs\/10\.12\.2\/firebase-([a-z]+)\.js/g,'firebase/$1');
  await build({stdin:{contents:imports,resolveDir:mobile,sourcefile:page+'-firebase.js'},bundle:true,minify:true,format:'esm',target:'es2022',outfile:join(vendor,page+'-firebase.js')});
  let ui=jsx[1];
  if(page==='index'){
    // Embedded Google web popups are unsupported. Direct users to the game's own account flow.
    const marker='<button type="button" className="rk-btn rk-cyan" onClick={onGoogle}';
    const start=ui.indexOf(marker),end=ui.indexOf('{onCode &&',start);
    if(start<0 || end<0)throw new Error('Sign-in UI changed');
    ui=ui.slice(0,start)+ui.slice(end);
  }
  const result=await transform(ui,{loader:'jsx',minify:true,target:'es2020',legalComments:'inline'});
  await writeFile(join(vendor,page+'-app.js'),result.code);
  html=html.replace(module[0],()=>'<script type="module" src="vendor/'+page+'-firebase.js"></script>')
    .replace(jsx[0],()=>'<script defer src="vendor/'+page+'-app.js"></script>');
  if(/<script[^>]+src="https?:/.test(html))throw new Error('Remote executable script in '+page);
  await writeFile(join(out,page+'.html'),html);
}
console.log('Packaged game, rack, account flow, assets and Firebase client from '+(await readFile(join(out,'version.txt'),'utf8')).trim());

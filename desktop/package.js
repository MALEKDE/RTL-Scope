// Build from a positive list so local designs and traces cannot enter the archive.
'use strict';
const path = require('node:path');
const fs = require('node:fs/promises');

async function pack() {
  const {packager} = await import('@electron/packager');
  const {devDependencies,...manifest} = require('../package.json');
  const stage = path.resolve('dist','app');
  await fs.rm(stage,{recursive:true,force:true});
  await fs.mkdir(stage,{recursive:true});
  for (const file of ['LICENSE','Assets/AppIcon.png','Sample/Control.v','Sample/Control.rtlscope',
    'viewer.html','viewer.css','viewer.js','layout.js','layout-worker.js','bit-trace.js','camera.js','waveform.js',
    'desktop/main.js','desktop/preload.js','desktop/project.js','desktop/compiler.js','desktop/netlist.js','desktop/connectivity.js']) {
    await fs.mkdir(path.dirname(path.join(stage,file)),{recursive:true});
    await fs.copyFile(file,path.join(stage,file));
  }
  await fs.writeFile(path.join(stage,'package.json'),JSON.stringify(manifest));
  const [output] = await packager({dir:stage,name:'RTLScope',executableName:'RTLScope',
    electronVersion:require('electron/package.json').version,out:path.resolve('dist','packages'),
    overwrite:true,prune:false,asar:false});
  console.log('Built',output);
}
pack().catch(error=>{console.error(error);process.exitCode=1;});

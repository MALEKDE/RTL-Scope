'use strict';
const {app,BrowserWindow,Menu,dialog,ipcMain} = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const {createReadStream} = require('node:fs');
const {pathToFileURL} = require('node:url');
const project = require('./project');
const {compile} = require('./compiler');
const root = path.resolve(__dirname,'..');
const page = pathToFileURL(path.join(root,'viewer.html')).href;
let win, files=[], report, busy=false;

// Only application-owned function names are used. Source and waveform data are JSON values.
function call(name,...args) {
  if (!win || win.isDestroyed()) return Promise.resolve();
  return win.webContents.executeJavaScript(name+'('+args.map(v=>JSON.stringify(v)).join(',')+');void 0');
}

async function select(name,extensions,multiple=false) {
  const result = await dialog.showOpenDialog(win,{filters:[{name,extensions}],
    properties:multiple ? ['openFile','multiSelections'] : ['openFile']});
  return result.filePaths;
}

async function save(ext,contents) {
  const {filePath} = await dialog.showSaveDialog(win,{defaultPath:'RTL-Scope.'+ext,
    filters:[{name:ext.toUpperCase(),extensions:[ext]}]});
  if (!filePath) return;
  if (files.includes(filePath)) throw Error('Choose a different filename to protect your RTL sources.');
  await fs.writeFile(filePath,await contents(filePath));
}

async function load(selected,top='',options=project.settings()) {
  const names = await project.modules(selected);
  if (top && !names.includes(top)) names.unshift(top);
  files = selected;
  report = undefined;
  await call('projectFiles',{files:files.map(f=>path.basename(f)),modules:names,preferred:[top]});
  await call('projectOptions',options);
}

async function build(top,options) {
  await call('building');
  const result = await compile(files,top,options);
  report = result.report;
  await call('setConnectivity',report);
  await call('showDesign',result.scopes);
}

async function waveform() {
  const [file] = await select('Waveform',['vcd']);
  if (!file) return;
  const {size} = await fs.stat(file);
  await call('beginWaveform');
  try {
    const stream = createReadStream(file,{encoding:'utf8',highWaterMark:256*1024});
    for await (const chunk of stream) await call('appendWaveform',chunk,Math.floor(100*stream.bytesRead/Math.max(size,1)));
    await call('finishWaveform',path.basename(file));
  } catch (err) { await call('abortWaveform'); throw err; }
}

async function diagramPDF(png) {
  const preview = new BrowserWindow({show:false,webPreferences:{sandbox:true,nodeIntegration:false}});
  try {
    await preview.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(
      '<style>@page{margin:0}body{margin:0}img{width:100%;height:100vh;object-fit:contain;display:block}</style>'));
    await preview.webContents.executeJavaScript("const img = new Image(); document.body.append(img); img.src='data:image/png;base64,"+
      png.toString('base64')+"';img.decode()");
    return await preview.webContents.printToPDF({landscape:true,printBackground:true,pageRanges:'1'});
  } finally { preview.destroy(); }
}

async function handle(msg) {
  const top = msg.top || '';
  const options = project.settings(JSON.parse(msg.options || '{}'));
  switch (msg.action) {
    case 'open':
    case 'addSource':
    case 'folder': {
      const selected = msg.action === 'folder' ?
        (await dialog.showOpenDialog(win,{properties:['openDirectory']})).filePaths :
        await select('Verilog',['v','sv','vh','svh'],true);
      if (!selected.length) return;
      const paths = msg.action === 'folder' ? await project.folder(selected[0]) : selected;
      if (!paths.length) throw Error('No Verilog files in this folder.');
      return load([...new Set(msg.action === 'addSource' ? files.concat(paths) : paths)],top,options);
    }
    case 'sample':
      await load([path.join(root,'Sample','Control.v')],'Control');
      return build('Control',options);
    case 'openProject': {
      const [file] = await select('RTL Scope',['rtlscope']);
      if (!file) return;
      const saved = await project.readProject(file);
      return load(saved.files,saved.top,saved.options);
    }
    case 'saveProject':
      return save('rtlscope',file=>JSON.stringify(project.manifest(file,files,top,options),null,2));
    case 'sourceOrder':
      return load(JSON.parse(msg.indices).map(i=>files[i]),top,options);
    case 'source': {
      const file = files[Number(msg.index)];
      return call('showSource',[path.basename(file),await project.preview(file)]);
    }
    case 'sourceLocation': return call('showSource',await project.locate(files,msg.module,msg.signal));
    case 'build': return build(top,options);
    case 'loadVCD': return waveform();
    case 'exportConnectivity':
      if (!report) throw Error('Generate a diagram first.');
      return save('json',()=>JSON.stringify(report,null,2));
    case 'export':
      if (msg.format === 'svg') return save('svg',()=>msg.svg);
      if (['png','pdf'].includes(msg.format)) {
        const png = Buffer.from(msg.png,'base64');
        return save(msg.format,()=>msg.format === 'pdf' ? diagramPDF(png) : png);
      }
  }
}

async function dispatch(message) {
  if (busy) return;
  busy = true;
  try { await handle(message); }
  catch (err) { await call('failed',err.message); }
  finally { busy = false; }
}

function createWindow() {
  win = new BrowserWindow({title:'RTL Scope',width:1180,height:800,minWidth:760,minHeight:540,
    icon:path.join(root,'Assets','AppIcon.png'),webPreferences:{
      preload:path.join(__dirname,'preload.js'),sandbox:true,contextIsolation:true,nodeIntegration:false}});
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',event=>event.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));
  ipcMain.on('rtl-action',(event,message)=>{
    if (event.senderFrame && event.senderFrame === win.webContents.mainFrame && event.senderFrame.url === page) dispatch(message);
  });
  const control = (label,id,accelerator) => ({label,accelerator,click:()=>win.webContents.executeJavaScript(
    "if (!document.querySelector('dialog[open]')) document.getElementById('"+id+"').click()")});
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {label:'File',submenu:[control('Open RTL…','open','Ctrl+O'),
      {label:'Open Folder…',accelerator:'Ctrl+Shift+O',click:()=>dispatch({action:'folder'})},
      control('Open Project…','openProject'),control('Save Project…','saveProject','Ctrl+S'),
      control('Open Sample','sample'),control('Export…','export','Ctrl+E'),{role:'quit'}]},
    {role:'editMenu'},
    {label:'View',submenu:[control('Toggle Sidebar','sidebar','Ctrl+B'),control('Switch Appearance','theme'),
      control('Build Settings…','settings','Ctrl+,'),control('Fit Diagram','fit','Ctrl+0'),{role:'togglefullscreen'}]}
  ]));
  return win.loadFile(path.join(root,'viewer.html'));
}
app.whenReady().then(createWindow).then(()=>{
  if (process.argv.includes('--smoke-test')) return smoke();
}).catch(error=>{ console.error(error); app.exit(1); });
app.on('window-all-closed',()=>app.quit());

// Verify that the packaged preload, renderer, compiler and layout work together.
async function smoke() {
  const contents = win.webContents;
  await contents.executeJavaScript("document.getElementById('sample').click()");
  for (let attempt=0;attempt<150;attempt++) {
    const result = await contents.executeJavaScript(
      "({nets:document.querySelectorAll('#canvas [data-net]').length,status:document.getElementById('status').textContent})");
    if (result.nets === 6 && report?.top === 'Control') {
      console.log('Packaged Control diagram rendered six routed nets.');
      app.exit(0);
      return;
    }
    if (attempt === 149) throw Error('Sample render failed: '+JSON.stringify(result));
    await new Promise(resolve=>setTimeout(resolve,200));
  }
}

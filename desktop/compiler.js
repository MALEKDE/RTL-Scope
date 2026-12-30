'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {promisify} = require('node:util');
const exec = promisify(require('node:child_process').execFile);
const {parseNetlist} = require('./netlist');
const {connectivity} = require('./connectivity');

async function compilerPath() {
  const windows = process.platform === 'win32';
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(d=>path.isAbsolute(d));
  if (windows) dirs.push('C:\\iverilog\\bin');
  for (const dir of dirs) {
    const file = path.join(dir,windows ? 'iverilog.exe' : 'iverilog');
    try { await fs.access(file,fs.constants.X_OK); return file; } catch {}
  }
  throw Error('Install Icarus Verilog, add its bin directory to PATH and restart RTL Scope.');
}

async function compile(files,top,options) {
  if (!files.length || !/^[a-zA-Z_][\w$]*$/.test(top)) throw Error('Choose a valid top module.');
  const compiler = await compilerPath();
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(),'rtl-scope-'));
  try {
    const dump = path.join(tmp,'design.net');
    const args = ['-g2012','-s',top,'-N',dump,'-t','null'];
    for (const dir of new Set([...options.includes,...files.map(f=>path.dirname(f)).sort()])) args.push('-I',dir);
    for (const def of options.defines) args.push('-D',def);
    for (const param of options.parameters) args.push('-P',top+'.'+param);
    await exec(compiler,[...args,...files],{cwd:tmp,timeout:60000,windowsHide:true,maxBuffer:4*1024*1024});
    const scopes = parseNetlist(await fs.readFile(dump,'utf8'),top);
    return {scopes,report:connectivity(scopes,top)};
  } catch (error) {
    throw Error(error.killed ? 'Icarus timed out after 60 seconds.' : error.stderr || error.message);
  } finally { await fs.rm(tmp,{recursive:true,force:true}); }
}
module.exports = {compile};

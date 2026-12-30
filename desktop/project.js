'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const comments = /\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\.|[^"\\])*"/g;
const clean = text => text.replace(comments,s=>s.replace(/[^\n]/g,' '));
const rtl = /\.(svh?|vh?)$/i;

function settings(input={}) {
  const result = {};
  for (const key of ['includes','defines','parameters']) {
    const values = input[key] ?? [];
    if (!Array.isArray(values) || values.some(s=>typeof s !== 'string' || /[\r\n\0]/.test(s)))
      throw Error('Invalid project field '+key);
    result[key] = values;
  }
  return result;
}

async function readProject(file) {
  const project = JSON.parse(await fs.readFile(file,'utf8'));
  if (project.version !== 1 || !Array.isArray(project.sources) || typeof project.top !== 'string')
    throw Error('Unsupported RTL Scope project.');
  const resolve = s => path.resolve(path.dirname(file),s);
  const options = settings(project.options);
  options.includes = options.includes.map(resolve);
  return {files:project.sources.map(resolve),top:project.top,options};
}

function manifest(file,files,top,options) {
  const relative = s => (path.relative(path.dirname(file),s) || '.').split(path.sep).join('/');
  return {version:1,sources:files.map(relative),top,options:{...options,includes:options.includes.map(relative)}};
}

async function folder(dir) {
  const result = [];
  for (const entry of await fs.readdir(dir,{withFileTypes:true})) {
    const file = path.join(dir,entry.name);
    if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) result.push(...await folder(file));
    else if (entry.isFile() && /\.(v|sv)$/i.test(file)) result.push(file);
  }
  return result.sort();
}

async function modules(files) {
  const names = new Set();
  for (const f of files) {
    if (!rtl.test(f) || !(await fs.stat(f)).isFile()) throw Error('Invalid RTL source '+f);
    const text = clean(await fs.readFile(f,'utf8'));
    for (const m of text.matchAll(/\bmodule\s+(?:(?:automatic|static)\s+)?([a-zA-Z_][\w$]*)/g)) names.add(m[1]);
  }
  return [...names].sort();
}

async function preview(file) {
  if ((await fs.stat(file)).size > 5000000) throw Error('Source preview is limited to 5 MB.');
  return fs.readFile(file,'utf8');
}

async function locate(files,moduleName,signal) {
  const hits = [];
  for (const file of files) {
    if ((await fs.stat(file)).size > 5000000) continue;
    const code = await preview(file);
    const words = [...clean(code).matchAll(/\\\S+|[A-Za-z_$][\w$]*|\S/g)];
    const word = i => words[i]?.[0];
    const record = i => hits.push([path.basename(file),code,String(code.slice(0,words[i].index).split('\n').length)]);
    for (let i=0;i<words.length;i++) {
      if (word(i) !== 'module') continue;
      const name = i+(['automatic','static'].includes(word(i+1)) ? 2 : 1);
      if (word(name) !== moduleName) continue;
      if (!signal) { record(i); continue; }
      let scanning=false, initializer=false, depth=0;
      for (let k=name+1;k<words.length && word(k)!=='endmodule';k++) {
        const token = word(k);
        if (token === ';' || /^(input|output|inout|wire|reg|logic|tri|wand|wor|uwire)$/.test(token)) {
          scanning = token !== ';';
          depth = 0;
          initializer = false;
        } else if (scanning) {
          if ('[({'.includes(token)) depth++;
          else if (']})'.includes(token)) depth = Math.max(0,depth-1);
          else if (!depth && [',','='].includes(token)) initializer = token === '=';
          else if (!depth && !initializer && token === signal && [';',',','=','[',')'].includes(word(k+1))) record(k);
        }
      }
    }
  }
  if (hits.length !== 1) throw Error('No unique declaration found.');
  return hits[0];
}
module.exports = {readProject,manifest,modules,settings,folder,preview,locate};

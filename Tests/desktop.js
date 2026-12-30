'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const {compile} = require('../desktop/compiler');
const project = require('../desktop/project');
const plain = data => JSON.parse(JSON.stringify(data));

async function test() {
  for (const fixture of ['connectivity/Fixture','uncertain/Uncertain']) {
    const base = path.join(__dirname,'Fixtures',fixture);
    const file = base+'.rtlscope';
    const {files,top,options} = await project.readProject(file);
    assert.deepEqual(project.manifest(file,files,top,options),JSON.parse(fs.readFileSync(file,'utf8')));
    assert.ok((await project.modules(files)).includes(top));
    const result = await compile(files,top,options);
    assert.deepEqual(plain(result.report),require(base+'.expected.json'));
    console.log(top,'matches the canonical endpoint snapshot');
  }
  const sample = path.resolve(__dirname,'../Sample/Control.v');
  const opts = {defines:[],includes:[],parameters:[]};
  const result = await compile([sample],'Control',opts);
  assert.equal(result.report.scopes.length,4);
  assert.equal((await project.locate([sample],'Control','branch_code'))[2],'2');
  await assert.rejects(project.locate([sample],'Control','missing'));
  assert.deepEqual(await project.folder(path.dirname(sample)),[sample]);
  await assert.rejects(compile([sample],'not_present',opts));
  await assert.rejects(compile([sample],'-V',opts));
  console.log('Sample and invalid design checks passed');
}
test().catch(e=>{console.error(e);process.exitCode=1;});

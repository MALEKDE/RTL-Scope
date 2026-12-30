#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
app="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
test_file="$(mktemp -t rtlscope-viewer)"
trap 'rm -f "$test_file"' EXIT
cat Tests/viewer-check.js layout.js layout-worker.js bit-trace.js camera.js viewer.js waveform.js > "$test_file"
printf '\nconst sample = ' >> "$test_file"
"$app/Contents/MacOS/RTLScope" --check Control Sample/Control.v >> "$test_file"
cat >> "$test_file" <<'JS'
if (!byId('fit').disabled || !byId('search').disabled) throw Error('Empty diagram controls are active');
projectFiles({files:['empty.v'], modules:[], preferred:[]});
if (!byId('build').disabled || canvas.firstElementChild.getAttribute('role') !== 'alert')
  throw Error('Missing module diagnostic');
building();
if (canvas.getAttribute('aria-busy') !== 'true' || !byId('open').disabled) throw Error('Missing busy state');
failed('Invalid RTL');
if (canvas.getAttribute('aria-busy') !== 'false' || byId('open').disabled ||
    canvas.firstElementChild.children[1].textContent !== 'Invalid RTL') throw Error('Build error recovery failed');
showDesign(sample);
if (byId('fit').disabled || byId('search').disabled) throw Error('Diagram controls stayed disabled');
if (!svg.children.some(item => item.attributes['data-block'] === 'decoder' && item.attributes.fill === '#fffdf4'))
  throw Error('Missing light diagram block');
applyTheme('dark');
if (!svg.children.some(item => item.attributes['data-block'] === 'decoder' && item.attributes.fill === '#141412'))
  throw Error('Missing dark diagram block');
applyTheme('light');
if (active.path !== 'Control' ||
    svg.children.find(item => item.attributes.class === 'wires').children.length !== 6)
  throw Error('Unexpected sample diagram');
byId('sidebar').onclick();
if (!byId('project').hidden) throw Error('Sidebar did not collapse');
byId('sidebar').onclick();
if (byId('project').hidden) throw Error('Sidebar did not reopen');
byId('search').value = 'decoder';
updateTree();
if (!byId('tree').firstElementChild?.title.includes('Control.decoder')) throw Error('Hierarchy search failed');
byId('search').value = '';
render(instanceIndex.get('Control.decoder'));
if (byId('up').disabled) throw Error('Cannot navigate to parent');
const opcode = sample.find(item => item.path === 'Control.decoder').signals.find(pin => pin.name === 'opcode');
if (![...traceNets(opcode.net).adapters].some(cell => cell.type.includes('Slice'))) throw Error('Slice not traced');
const vcd = parseVCD(`$timescale 1 ns $end
$scope module Control $end
$var wire 3 ! branch_code [2:0] $end
$var wire 3 ! alias [2:0] $end
$upscope $end
$enddefinitions $end
#0
$dumpvars
b000 !
$end
#12
b101 !
`);
if (vcd.signals.get('Control.alias') !== '!' || vcd.events.get('!')[1][1] !== '101' || vcd.end !== 12)
  throw Error('VCD values or alias parsing incorrect');
print('Viewer and VCD regression checks passed.');
JS
if [[ ${2:-} ]]; then
  printf '\nconst cpu = ' >> "$test_file"
  "$app/Contents/MacOS/RTLScope" --check-project "$2" >> "$test_file"
  cat >> "$test_file" <<'JS'
showDesign(cpu);
const wires = svg.children.find(item => item.attributes.class === 'wires').children;
const pc = wires.find(item => item.attributes['data-net'] === 'pc');
if (!pc || pc.children.filter(item => item.tag === 'path').length < 4)
  throw Error('Program-counter net was not routed to its destinations');
const clock = wires.find(item => item.attributes['data-net'] === 'clk');
if (!clock?.children.some(item => item.tag === 'circle'))
  throw Error('Clock fan-out needs a shared trunk and junctions');
const rects = svg.children.filter(item => item.tag === 'rect' && 'data-block' in item.attributes);
for (const wire of wires) for (const segment of wire.children.filter(item => item.tag === 'path')) {
  const match = /^M([0-9]+) ([0-9]+) L([0-9]+) ([0-9]+)$/.exec(segment.attributes.d);
  if (!match) continue;
  const [x1,y1,x2,y2] = match.slice(1).map(Number);
  if (x1 !== x2 && y1 !== y2) throw Error('Route is not orthogonal');
  for (const {attributes:{x,y,width,height}} of rects) {
    const hits = x1 === x2 ? x1 > x && x1 < x+width && Math.max(y1,y2) > y && Math.min(y1,y2) < y+height :
      y1 > y && y1 < y+height && Math.max(x1,x2) > x && Math.min(x1,x2) < x+width;
    if (hits) throw Error('Wire crosses the interior of a CPU block');
  }
}
print('CPU fan-out, shared junctions and block clearance checks passed.');

JS
fi
printf '\nconst uncertainReport = ' >> "$test_file"
"$app/Contents/MacOS/RTLScope" --connectivity-project Tests/Fixtures/uncertain/Uncertain.rtlscope >> "$test_file"
printf '\nconst uncertainDesign = ' >> "$test_file"
"$app/Contents/MacOS/RTLScope" --check-project Tests/Fixtures/uncertain/Uncertain.rtlscope >> "$test_file"
cat >> "$test_file" <<'JS'
setConnectivity(uncertainReport);
showDesign(uncertainDesign);
if (byId('warnings').disabled || !/^[1-9]/.test(byId('warnings').textContent))
  throw Error('The diagram did not surface its warning summary');
for (const code of ['unsupported-operation', 'unsupported-port-shape', 'unattached-port']) {
  if (!svg.children.some(item => item.attributes['data-incomplete'] === code))
    throw Error('The diagram failed to mark ' + code);
}
print('Unsupported blocks, uncertain ports and warning summary are visible.');
const descending = portOffsets({width:16,range:{left:15,right:0}}, '15:11');
const ascending = portOffsets({width:6,range:{left:2,right:7}}, '[2:4]');
if (String(descending) !== '15,11' || String(ascending) !== '5,3') throw Error('Incorrect declared range handling');
JS
if [[ ${2:-} ]]; then
  printf '\nconst cpuReport = ' >> "$test_file"
  "$app/Contents/MacOS/RTLScope" --connectivity-project "$2" >> "$test_file"
  cat >> "$test_file" <<'JS'
const cpuTop = cpuReport.scopes.find(page => page.scope === 'NNU_CPU');
const fromOpcode = traceBitRanges(cpuTop, 'NNU_CPU.opcode', 0, 4);
const fromIR = traceBitRanges(cpuTop, 'NNU_CPU.ir', 11, 15);
for (const traced of [fromOpcode, fromIR]) {
  if (String(traced.get('NNU_CPU.ir')) !== '11,15' ||
      String(traced.get('NNU_CPU.opcode')) !== '0,4' ||
      traced.has('NNU_CPU.d') || traced.has('NNU_CPU.literal') || traced.has('NNU_CPU.bit_number'))
    throw Error('The opcode trace leaked into a neighboring instruction field');
}
print('Opcode traces are bit-accurate in both directions and exclude neighboring instruction fields.');
setConnectivity(cpuReport);
showDesign(cpu);
byId('hideTiming').checked = true;
byId('hideTiming').onchange();
const scopeWires = () => svg.children.find(item => item.attributes.class === 'wires').children;
if (scopeWires().find(item => item.attributes['data-net'] === 'clk').attributes.display !== 'none')
  throw Error('Clock/reset filter failed');
scopeWires().find(item => item.attributes['data-net'] === 'pc').onclick();
byId('isolate').onclick();
if (scopeWires().find(item => item.attributes['data-net'] === 'instruction').attributes.display !== 'none')
  throw Error('Path isolation failed');
diagramCamera.zoomBy(1.7);
const savedView = diagramCamera.snapshot();
render(instanceIndex.get('NNU_CPU.control'));
byId('up').onclick();
if (JSON.stringify(diagramCamera.snapshot()) !== JSON.stringify(savedView) ||
    scopeWires().find(item => item.attributes['data-net'] === 'pc').attributes.opacity !== '1')
  throw Error('Parent view did not restore zoom and selection');
print('Timing filter, path isolation, and parent viewport restoration passed.');
JS
fi
/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc "$test_file"

"""Verify source lookups and compare streamed VCD values with a local reference scan."""
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
binary = Path(sys.argv[1]).resolve() / "Contents/MacOS/RTLScope"
project = root / "Tests/Fixtures/nnu_cpu/NNU_CPU.rtlscope"
if project.exists():
    cases = (
        ("NNU_CPU", "pc", "NNU_CPU.v", 8),
        ("NNU_CPU", "instruction", "NNU_CPU.v", 23),
        ("nnu_control", "brcode", "nnu_control.v", 135),
        ("nnu_pc", None, "nnu_storage.v", 13),
    )
else:
    project = root / "Sample/Control.rtlscope"
    cases = (("Control", "branch_code", "Control.v", 2), ("Control", None, "Control.v", 1))
for module, signal, filename, line in cases:
    cmd = [binary, "--source-location", project, module, *([signal] if signal else [])]
    location = json.loads(subprocess.check_output(cmd, timeout=20))
    assert Path(location["file"]).name == filename and location["line"] == line, location
    assert re.search(r"\b"+(signal or module)+r"\b", Path(location["file"]).read_text().splitlines()[line-1])
print("Signal and module declaration links verified.")

if len(sys.argv) < 3:
    print("Pass the NNU CPU VCD path to also check the recorded branch values.")
    raise SystemExit(0)

vcd = Path(sys.argv[2]).read_text()
ticks = []
pc = None
read_definitions = True
scopes = []
timestamp = 0
for raw in vcd.splitlines():
    line = raw.split()
    if not line:
        continue
    if read_definitions:
        if line[0] == "$scope":
            scopes.append(line[2])
        elif line[0] == "$upscope":
            scopes.pop()
        elif line[0] == "$var" and ".".join(scopes + [line[4]]) == "tb_nnu_cpu.dut.pc":
            pc = line[3]
        elif line[0] == "$enddefinitions":
            read_definitions = False
    elif line[0].startswith("#"):
        timestamp = int(line[0][1:])
    elif len(line) == 2 and line[1] == pc and line[0].startswith("b") and not re.search("[xz]", line[0]):
        ticks.append((timestamp,int(line[0][1:],2)))
assert pc is not None
branches = [(t, a, b) for (_, a), (t, b) in zip(ticks, ticks[1:]) if b in (0x240,0x250,0x260)]
assert [b for _,_,b in branches] == [0x240,0x250,0x260], branches

harness = (root / "Tests/viewer-check.js").read_text() + "\nconst byId = id => document.getElementById(id);\n"
parser = (root / "waveform.js").read_text()
checks = """
const indexer = createVCDIndexer();
for (let offset = 0; offset < reference.length; offset += 31) indexer.append(reference.slice(offset,offset+31));
waveform = indexer.finish();
if (!vcdCandidates('NNU_CPU.pc').includes('tb_nnu_cpu.dut.pc'))
  throw Error('Could not find the CPU PC under its testbench instance name');
waveBindings.set('NNU_CPU.pc','tb_nnu_cpu.dut.pc');
for (const [tick, before, after] of branchCases) {
  if (parseInt(valueOnPath('NNU_CPU.pc',tick),2) !== after)
    throw Error('Bound wire value differs from the reference');
  const history = waveform.events.get(waveform.signals.get('tb_nnu_cpu.dut.pc'));
  if (parseInt(history[transitionAfter(history,tick-1)-1][1],2) !== before ||
      parseInt(history[transitionAfter(history,tick)-1][1],2) !== after)
    throw Error('PC differs from reference at tick ' + tick);
}
const oversized = createVCDIndexer();
oversized.append('$scope module top $end $var wire 1 ! pc $end $upscope $end $enddefinitions $end ');
const padding = '$comment ' + 'x'.repeat(1024) + ' $end ';
for (let count = 0; count < 13000; count++) oversized.append(padding);
oversized.append('#0 0! #20 1!');
waveform = oversized.finish();
if (valueOnPath('top.pc',20) !== '1') throw Error('Large stream did not retain values after 12 MB');
waveBindings.clear();
waveform = parseVCD('$scope module tb $end $scope module a $end $scope module core $end $var wire 1 ! pc $end $upscope $end $upscope $end $scope module b $end $scope module core $end $var wire 1 ? pc $end $upscope $end $upscope $end $upscope $end $enddefinitions $end #0 0! 1?');
if (vcdCandidates('core.pc').length !== 2 || valueOnPath('core.pc',0) !== null)
  throw Error('Ambiguous candidates were silently bound');
waveBindings.set('core.pc','tb.b.core.pc');
if (valueOnPath('core.pc',0) !== '1') throw Error('Selected waveform binding not used');
print('Streamed PC values match the reference, large streams and ambiguity checks passed.');
"""
with tempfile.TemporaryDirectory() as temp:
    script = Path(temp) / "wave-tests.js"
    script.write_text(harness + parser + chr(10) + "const reference = " + json.dumps(vcd) +
                      ";" + chr(10) + "const branchCases = " + json.dumps(branches) + ";" + chr(10) + checks)
    subprocess.run(["/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc", script],
                   timeout=30, check=True)
print("Reference PC branch values:", branches)

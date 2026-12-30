"""Local baseline. Viewer render time measures building SVG nodes, excluding WebKit paint."""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
binary = Path(sys.argv[1]).resolve() / "Contents/MacOS/RTLScope"
jsc = "/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc"
viewer = "\n".join((root / filename).read_text() for filename in (
    "Tests/viewer-check.js", "layout.js", "layout-worker.js", "bit-trace.js", "camera.js",
    "viewer.js", "waveform.js"
))
assertions = '''
showDesign(design);
const segments = [];
let bends = 0;
const wires = svg.children.find(item => item.attributes.class === 'wires').children;
for (const [net, wire] of wires.entries()) {
  const directions = new Map();
  for (const item of wire.children) {
    if (item.tag !== 'path' || item.attributes.stroke === 'transparent') continue;
    const values = /^M(-?\\d+) (-?\\d+) L(-?\\d+) (-?\\d+)$/.exec(item.attributes.d);
    if (!values) continue;
    const [x1,y1,x2,y2] = values.slice(1).map(Number);
    const axis = x1 === x2 ? 1 : 2;
    segments.push({net,axis,x1:Math.min(x1,x2),y1:Math.min(y1,y2),x2:Math.max(x1,x2),y2:Math.max(y1,y2)});
    for (const key of [x1+','+y1,x2+','+y2]) directions.set(key,(directions.get(key)||0)|axis);
  }
  // A horizontal stub terminates at its vertical track even when the track is a shared trunk.
  const current = segments.filter(segment => segment.net === net);
  for (const h of current.filter(segment => segment.axis === 2)) {
    for (const v of current.filter(segment => segment.axis === 1)) {
      if ((v.x1 === h.x1 || v.x1 === h.x2) && h.y1 >= v.y1 && h.y1 <= v.y2)
        directions.set(v.x1+','+h.y1,3);
    }
  }
  bends += [...directions.values()].filter(mask=>mask === 3).length;
}
const horizontal = segments.filter(segment=>segment.axis === 2);
const vertical = segments.filter(segment=>segment.axis === 1);
let crossings = 0;
for (const h of horizontal) for (const v of vertical) {
  if (h.net !== v.net && h.x1 < v.x1 && v.x1 < h.x2 && v.y1 < h.y1 && h.y1 < v.y2) crossings++;
}
print(JSON.stringify({...renderMetrics, nets:wires.length, crossings, bends}));
'''


def fixture(directory, count):
    top = directory / f"Bench{count}.v"
    project = top.with_suffix(".rtlscope")
    lines = [f"module Bench{count}(input [7:0] x, output [7:0] y);", f"wire [7:0] n [0:{count}];",
             "assign n[0] = x;", f"assign y = n[{count}];"]
    lines += [f"Stage u{i}(n[{i}],n[{i+1}]);" for i in range(count)]
    lines += ["endmodule", "module Stage(input [7:0] a, output [7:0] b); assign b = ~a; endmodule"]
    top.write_text("\n".join(lines))
    project.write_text(json.dumps({"version":1,"sources":[top.name],"top":top.stem,
                                  "options":{"includes":[],"defines":[],"parameters":[]}}))
    return project


with tempfile.TemporaryDirectory() as temp:
    directory = Path(temp)
    script = directory / "measure.js"
    cpu = Path(sys.argv[2]).resolve() if len(sys.argv) > 2 else root / "Sample/Control.rtlscope"
    for project in (cpu, fixture(directory,100), fixture(directory,1000)):
        timing = json.loads(subprocess.check_output([binary, "--timings-project", project], timeout=120))
        design = subprocess.check_output([binary, "--check-project", project], timeout=120).decode()
        script.write_text(viewer + "\nconst design = " + design + ";\n" + assertions)
        diagram = json.loads(subprocess.check_output([jsc, script], timeout=120))
        print(json.dumps({"design":project.stem, **timing, **diagram,
            "measuredTotalMS":timing["elaborationMS"] + timing["parsingMS"] + diagram["elapsedMS"]}))

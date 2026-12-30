"""Run with python3 Tests/check.py path/to/RTLScope.app."""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

app = Path(sys.argv[1]).resolve() / "Contents/MacOS/RTLScope"
sample = Path(__file__).resolve().parents[1] / "Sample/Control.v"

def run(top, *files):
    return subprocess.run([str(app), "--check", top, *map(str, files)],
                          capture_output=True, text=True, timeout=20)

def design(top, *files):
    result = run(top, *files)
    assert result.returncode == 0, result.stderr
    return json.loads(result.stdout)

def signal(scope, name):
    return next(pin for pin in scope["signals"] if pin["name"] == name)

sample_design = design("Control", sample)
instances = {item["path"]: item for item in sample_design if item["instance"]}
assert len(instances) == 4
assert signal(instances["Control.decoder"], "branch_code")["net"] == (
    signal(instances["Control.sequencer"], "branch_code")["net"])

with tempfile.TemporaryDirectory(prefix="rtl scope test ") as tmp:
    top = Path(tmp) / "Top.v"
    child = Path(tmp) / "Child.v"
    child.write_text("""
module Child #(parameter W=4)(input [W-1:0] a, input [3:0] mode, output [W-1:0] y, inout io);
assign y = a + {4'b0, mode};
endmodule
""")
    top.write_text("""
module Top(input [15:0] a, input [3:0] b, output [11:0] y, inout io);
wire [7:0] out;
Child #(.W(8)) u({a[7:4], b}, 4'h9, out, io);
assign y = {out,b};
endmodule
""")
    result = design("Top", top, child)
    top_scope, child_scope = (next(item for item in result if item["path"] == key) for key in ("Top", "Top.u"))
    assert signal(child_scope, "a")["width"] == 8
    assert signal(child_scope, "io")["direction"] == "inout"
    assert signal(child_scope, "io")["net"] == signal(top_scope, "io")["net"]
    adapters = [item for item in result if item.get("owner") == "Top" and item["adapter"]]
    assert {item["type"] for item in adapters} == {"Slice [7:4]", "Concatenate", "4'd9"}, adapters
    assert any(item.get("owner") == "Top.u" and "NetAddSub" in item["type"] for item in result)
    assert "Unable to find the root module" in run("Missing", top, child).stderr
    assert "Missing or unreadable source" in run("Top", top, Path(tmp) / "missing.v").stderr

    project = Path(tmp) / "Verification.rtlscope"
    project.write_text(json.dumps({"version": 1, "sources": ["Top.v", "Child.v"], "top": "Top",
                                   "options": {"includes": ["."], "defines": [], "parameters": []}}))
    restored = subprocess.run([str(app), "--check-project", str(project)], capture_output=True,
                              text=True, timeout=20)
    assert restored.returncode == 0, restored.stderr
    assert {item["path"] for item in json.loads(restored.stdout) if item["instance"]} == {"Top", "Top.u"}

print("Verified sample, multi-file RTL, parameterized ports, adapters, datapath and diagnostic errors.")

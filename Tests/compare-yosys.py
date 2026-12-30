"""Experimental, local comparison of Icarus reports and Yosys write_json."""
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

fixtures = Path(__file__).resolve().parent / "Fixtures"
backend = Path(sys.argv[1]).resolve()
app = Path(sys.argv[2]).resolve() / "Contents/MacOS/RTLScope"

for fixture in ("connectivity/Fixture", "nnu_cpu/NNU_CPU", "uncertain/Uncertain"):
    project = fixtures / (fixture + ".rtlscope")
    if not project.exists():
        continue
    config = json.loads(project.read_text())
    top = config["top"]
    with tempfile.TemporaryDirectory() as destination:
        result = Path(destination) / "out.json"
        options = config["options"]
        source_files = " ".join(json.dumps(str(project.parent / name)) for name in config["sources"])
        parameters = " ".join("-chparam " + setting.replace("=", " ", 1)
                              for setting in options["parameters"])
        command = f"read_verilog -sv {source_files}; hierarchy -check -top {top} {parameters}; proc; write_json {result}"
        run = subprocess.run([str(backend), "-Q", "-T", "-q", "-p", command], text=True,
                             capture_output=True, timeout=60)
        if run.returncode:
            print(f"{top}: Yosys did not accept the fixture: {run.stderr.strip()}")
            if top == "Uncertain" and re.search(r"syntax error|unexpected|unsupported", run.stderr, re.I):
                continue
            raise RuntimeError("Unexpected backend failure")
        design = json.loads(result.read_text())["modules"][top]
        output = subprocess.check_output([str(app), "--connectivity-project", str(project)], text=True)
        report = next(page for page in json.loads(output)["scopes"] if page["scope"] == top)
        comparisons = 0
        unmatched = set()

        def lookup(path):
            relative = path[len(top)+1:]
            if "__rtl_scope_cell_" in relative:
                return None
            if relative in design["netnames"]:
                return design["netnames"][relative]["bits"]
            child, dot, pin = relative.rpartition(".")
            if dot and child in design["cells"]:
                return design["cells"][child]["connections"].get(pin)
            return None

        for net in report["nets"]:
            named = set(net["aliases"])
            named.update(port["id"] for kind in ("drivers", "loads", "bidirectional") for port in net[kind])
            matches = []
            for endpoint in sorted(named):
                found = lookup(endpoint)
                if found is not None:
                    matches.append((endpoint, found))
                elif "__rtl_scope_cell_" not in endpoint and not net["issues"]:
                    unmatched.add(endpoint)
            for endpoint, bits in matches[1:]:
                assert matches[0][1] == bits, (top, net["id"], matches[0], endpoint, bits)
                comparisons += 1

        if top == "NNU_CPU":
            ir = design["netnames"]["ir"]["bits"]
            opcode = design["cells"]["control"]["connections"]["opcode"]
            assert ir[11:16] == opcode and set(opcode).isdisjoint(ir[:11])
        assert comparisons > 0, "No common endpoint pairs could be compared"
        print(f"{top}: {comparisons} named endpoint comparisons passed; "
              f"{len(unmatched)} named endpoints could not be matched.")
        if unmatched:
            print("Unmatched:", ", ".join(sorted(unmatched)))

"""Verify deterministic, layout-independent net exports against reviewed fixtures."""
import difflib
import json
import re
import subprocess
import sys
from pathlib import Path

fixtures = Path(__file__).resolve().parent / "Fixtures"
binary = Path(sys.argv[1]).resolve() / "Contents/MacOS/RTLScope"
projects = ("connectivity/Fixture", "uncertain/Uncertain", "nnu_cpu/NNU_CPU")


def get_report(project):
    return subprocess.check_output([str(binary), "--connectivity-project",
                                    str(fixtures / (project + ".rtlscope"))], text=True)


def endpoints(net, field):
    return {pin["id"] for pin in net[field]}


def find_net(page, pin, role):
    return next(net for net in page["nets"] if pin in endpoints(net, role))


for project in projects:
    if project.endswith("NNU_CPU") and not (fixtures / (project + ".rtlscope")).exists():
        continue
    output = get_report(project)
    assert output == get_report(project), "Export is not deterministic"
    assert not re.search(r"0x[0-9a-fA-F]{8,}", output), "Compiler memory address leaked into export"
    report = json.loads(output)
    pages = {page["scope"]: page for page in report["scopes"]}
    top = pages[report["top"]]
    assert not any("edge ->" in item["kind"] for page in pages.values() for item in page["constructs"])


    if project.endswith("Fixture"):
        first = "Fixture.lanes[0].first_lane.u"
        second = "Fixture.lanes[1].second_lane.u"
        assert set(pages) == {"Fixture", first, second}
        assert endpoints(find_net(top, "Fixture.io", "bidirectional"), "bidirectional") == {
            "Fixture.io", first + ".io", second + ".io"
        }
        data = find_net(top, first + ".data", "loads")
        assert data["loads"][0]["range"] == {"left": 2, "right": 7}, data
        assert {mapping["fromOffsets"]["right"] for mapping in top["mappings"]} == {0, 2}
        assert {item["kind"] for item in top["constructs"]} >= {"2'd1", "2'd2"}
        concat = pages[first]["mappings"]
        assert [item["toOffsets"] for item in concat] == [
            {"left": 5, "right": 0}, {"left": 7, "right": 6}
        ]

    if project.endswith("Uncertain"):
        warnings = [warning for page in pages.values() for warning in page["warnings"]]
        for code, evidence in (
            ("unsupported-operation", "NetArrayDq"),
            ("unsupported-operation", "tran bridge"),
            ("unsupported-port-shape", "array_port"),
            ("procedural-connectivity", "always process"),
            ("virtual-port", "Uncertain.stored"),
            ("unattached-port", "leaf.absent"),
            ("driver-not-observed", "leaf.undriven"),
        ):
            assert any(item["code"] == code and evidence in (item["target"] + item["message"])
                       for item in warnings), (code, evidence)
        bridge = next(item["id"] for item in top["constructs"] if "tran bridge" in item["kind"])
        assert any(pin.startswith(bridge + ".") for net in top["nets"]
                   for pin in endpoints(net, "bidirectional")), "Unrecognized bilateral pins disappeared"

    if project.endswith("NNU_CPU"):
        pc = find_net(top, "NNU_CPU.program_counter.address", "drivers")
        assert {"NNU_CPU.program_memory.read_address", "NNU_CPU.return_stack.return_address"} <= endpoints(pc, "loads")
        instruction = find_net(top, "NNU_CPU.program_memory.instruction", "drivers")
        assert "NNU_CPU.instruction_register.data_in" in endpoints(instruction, "loads")
        ir = find_net(top, "NNU_CPU.instruction_register.data_out", "drivers")
        opcode = find_net(top, "NNU_CPU.control.opcode", "loads")
        assert any(item["from"] == ir["id"] and item["to"] == opcode["id"] and
                   item["fromOffsets"] == {"left": 15, "right": 11} for item in top["mappings"])
        gates = {"pc_inc": "program_counter.increment", "pc_load": "program_counter.load",
                 "ir_wr": "instruction_register.write_enable", "ram_wr": "data_memory.write_enable",
                 "a_wr": "accumulator_register.write_enable", "flag_wr": "flags_register.write_enable"}
        for signal, target in gates.items():
            net = find_net(top, "NNU_CPU.control." + signal, "drivers")
            assert "NNU_CPU." + target in endpoints(net, "loads"), (signal, net)
        control = pages["NNU_CPU.control"]
        branch = find_net(control, "NNU_CPU.control.unit1.brcode", "drivers")
        assert {pin for pin in endpoints(branch, "loads") if ".__rtl_scope_cell_" not in pin} == {
            "NNU_CPU.control.unit2.brcode"
        }

    expected = (fixtures / (project + ".expected.json")).read_text()
    if output != expected:
        diff = difflib.unified_diff(expected.splitlines(), output.splitlines(),
                                    fromfile="expected", tofile="actual", lineterm="")
        raise AssertionError(project + "\n" + "\n".join(diff))
    print(project + ": deterministic endpoint, range, adapter and warning snapshot passed.")

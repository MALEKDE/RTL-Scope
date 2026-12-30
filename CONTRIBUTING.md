# Contributing

Build on macOS with Xcode Command Line Tools, Python 3, and Icarus Verilog.

```sh
./build.sh /tmp/RTLScope.app
python3 Tests/check.py /tmp/RTLScope.app
python3 Tests/check-connectivity.py /tmp/RTLScope.app
Tests/check-viewer.sh /tmp/RTLScope.app
python3 Tests/check-release-features.py /tmp/RTLScope.app
python3 Tests/benchmark.py /tmp/RTLScope.app
```

The app includes a small synthetic control-unit sample. Any local CPU and VCD fixtures are optional.

Report the Icarus version and share a minimal RTL example you have permission to disclose. When changing connectivity, compare full endpoint and bit-range snapshots, explain every changed endpoint, and keep a regression for the shortest reproduction. Review connectivity snapshots separately from drawing metrics.

The automatic tests keep the compiler external. Icarus 13.0, inspected locally, ships a GNU GPL v2 license document. The app package contains the Swift/WebKit viewer and sample, and locates the user's compiler under a standard Homebrew prefix. Before bundling, review the precise licenses of the compiler, helper executables and dependent libraries, and establish a compliant source distribution and notices.

## Mac packaging checks

- Build and run on clean Intel and Apple Silicon machines with the compiler installed at the architecture's Homebrew prefix.
- Verify file import, the sample, one multi-file project, all export formats, and the waveform importer.
- Use a Developer ID Application certificate for release signing and a configured Apple notarization account. Submit a signed package, staple the accepted ticket, and test its first launch on a clean machine.
- Cross-compilation verifies the executable architecture. Runtime checks require the matching host.

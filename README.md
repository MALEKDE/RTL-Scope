# RTL Scope

<img src="Assets/AppIcon.png" width="112" alt="RTL Scope app icon">

RTL Scope is a local Verilog diagram viewer for Windows, Linux and macOS. The Electron desktop host and native Mac app share the same diagram, tracing and waveform interface.

## Install

[Download a release](https://github.com/MALEKDE/RTL-Scope/releases/latest). On Windows and Mac, extract the full ZIP and install Icarus Verilog separately and check that `iverilog -V` works. Version 13 is recommended.

| Platform | Package and setup |
| --- | --- |
| Windows x64 | Extract the Windows ZIP. Add the folder containing iverilog.exe to PATH and start RTLScope.exe. MSYS2 UCRT64 users can install mingw-w64-ucrt-x86_64-iverilog. |
| Ubuntu / Debian x64 | Run **sudo apt install ./RTLScope-Linux-x64.deb** in the download directory. This installs Icarus Verilog and the Chromium sandbox helper. Start RTL Scope from the applications menu. |
| Intel macOS 15+ | Install icarus-verilog via Homebrew. Extract the macOS ZIP and open RTLScope.app. |

Open only trusted projects. Build settings and includes are passed to the local compiler. For portable projects, keep the RTL alongside the manifest so paths can remain relative.

## Use it

1. Open the app and click **Open Sample**, or choose **Open RTL…** and select Verilog files or a directory.
2. Choose your top module and click **Generate**. Use **Build settings** to configure include directories, defines, and top-module parameter overrides.
3. Drag the canvas to pan, scroll to zoom around the mouse pointer, and click **Fit** to center the full diagram. Click a wire to highlight the net and show its endpoints. Each shared net uses a trunk and marked junctions, with arrows at destination pins. Click a block to drill down. Enable **Internal logic** to include the compiler-reported operations, such as muxes and adders, in the same diagram.
4. Click **Add…** or **Manage files…** to manage the source list. Click a source filename to preview it, or save settings with **Save Project…**.
5. Use **Import VCD…** to index recorded transitions in chunks. Inspect a port, choose the correct recording if the name is ambiguous, and step between transitions. Turn on **Show values on wires** to see recorded values at the selected tick.
6. Ctrl-click (Command-click on Mac) a block or wire to open its source declaration. **Source** opens the current module or selected signal. Use **Export…** for vector SVG or raster PNG/PDF.

Project manifests store build settings and source paths relative to the saved manifest where possible. They reference the RTL files instead of embedding them. RTL and VCD files remain local and are opened read-only.

## Connectivity answer key

Choose **Export… → Connectivity JSON** for a deterministic, layout-independent report. It includes each scope's drivers, loads, bidirectional endpoints, declared packed ranges, named aliases, structural constructs and warnings. The report assigns directions relative to each drawing scope, so a top-level input acts as an external driver. Adapter mappings use zero-based offsets from the right-hand (least significant) end of the original vectors. Endpoint ranges retain the Verilog declaration order. The report makes no inference about unanalyzed procedural assignments.

Dashed warning blocks or highlighted port markers signal uncertainty. Click the warning counter for details. Missing structural evidence can result from an unconnected net, virtual Icarus pins, or a procedural construct outside the parser. The Connectivity JSON is also available through `--connectivity-project path/to/design.rtlscope`.

## Build and verify

### Windows and Linux

With Node.js 24, npm and Icarus Verilog installed, run these commands from the repository root.

    npm install
    npm test
    npm start
    npm run package

The unpacked desktop build is under dist/packages. On Linux run python3 desktop/debian.py and install the resulting Debian package before testing. Run python Tests/packaged.py with Python 3 to launch the sample in the installed Linux app or the unpacked Windows app. The Linux smoke test requires xvfb-run.

### macOS

With Xcode Command Line Tools and Icarus Verilog installed:

```sh
./build.sh ./RTLScope.app
python3 Tests/check.py ./RTLScope.app
python3 Tests/check-connectivity.py ./RTLScope.app
Tests/check-viewer.sh ./RTLScope.app
```

The tests exercise valid and invalid projects, parameterized ports, multi-file elaboration, project restore, connection adapters, basic datapath extraction, diagram rendering, signal tracing, and VCD parsing.

## Known limits


- This release reads the Icarus textual netlist. It shows available structural operations and shared nets. Procedural registers, recognized state machines, full bit-equivalence tracking, and synthesized cell views require an additional backend. Adapter traces show related nets, including neighboring inputs of a concatenation.
- VCD import indexes values in chunks. Memory use depends on the number of transitions. The picker lists the first 2,000 names, and matching ports can select signals outside that initial list.
- The Mac package is ad-hoc signed and tested on Intel. The Windows package is unsigned. Apple Silicon, Developer ID notarization, and redistribution with a bundled compiler remain to be verified.
- See ROADMAP.md for the production qualification plan.

## Student usability check

1. Open the NNU_CPU project. Hide clock/reset wires and identify the block that drives `pc[9:0]`.
2. Select that wire, isolate it, and name the program-memory input. Restore all paths, then trace the 16-bit instruction from program memory to the IR data input.
3. Zoom into the IR, open it, and use the breadcrumb to return. Check that the same position and signal remain selected.

Give the student 90 seconds without hints. Record the two endpoint names they choose, any wrong turns, and whether the parent view resumes where they left it. This is a test script for a future student session.


## Performance baseline

Local Intel Mac run. Rendering times measure construction of SVG elements in the benchmark harness, excluding WebKit painting and worker transfer time. The main app runs layout in a Web Worker where supported.

| Design | Elaboration | Parsing | Layout | SVG construction | Crossings | Bend or branch junctions |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| NNU_CPU | 40 ms | 51 ms | 7 ms | 6 ms | 747 | 192 |
| 100-instance chain | 42 ms | 76 ms | 12 ms | 7 ms | 0 | 206 |
| 1,000-instance chain | 190 ms | 634 ms | 169 ms | 33 ms | 0 | 2,006 |

Run `python3 Tests/benchmark.py /tmp/RTLScope.app` to measure your machine. The line counts and benchmark metrics use the current router. The local elkjs download was blocked by DNS resolution, so an elkjs comparison remains pending.

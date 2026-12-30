RTL Scope now runs on Windows and Linux as well as macOS. All three editions share the Brutalist diagram viewer, path isolation, source navigation, VCD inspection and connectivity export. Verilog and waveform files stay on your computer.

## Installation

On Windows and macOS, install **Icarus Verilog** separately before generating diagrams. Use version 13 when possible. Open only RTL and project manifests you trust.

- **Windows x64** — Extract the full ZIP, put the directory containing iverilog.exe on PATH, then run RTLScope.exe. The app also checks C:\iverilog\bin.
- **Ubuntu and Debian x64** — Run **sudo apt install ./RTLScope-Linux-x64.deb** from the download directory and open RTL Scope from your applications menu. The package depends on Icarus Verilog and installs Chromium’s sandbox helper under /opt/rtl-scope.
- **Intel macOS 15+** — Extract the Mac ZIP, install Icarus with Homebrew and open RTLScope.app.

Choose **Open Sample** for a first diagram. For your own design, choose **Open RTL**, select your source files, choose the top module and click **Generate**.

Windows binaries are unsigned. The Mac build is ad-hoc signed and not Apple-notarized. OS security checks may block launch. ARM packages are not included. Icarus netlist formats vary by version and procedural connectivity can be incomplete. Check the diagram warnings.

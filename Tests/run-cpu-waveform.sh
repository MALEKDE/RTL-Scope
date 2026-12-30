#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
workspace="$(pwd)"
if [[ ! -d Tests/Fixtures/nnu_cpu/sim ]]; then
  printf '%s\n' 'The optional local CPU fixture is required for this script.'
  exit 1
fi
app="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
temp="$(mktemp -d -t rtlscope-wave-ci)"
trap 'rm -rf "$temp"' EXIT
iverilog -g2005 -s tb_nnu_cpu -o "$temp/nnu_cpu.vvp" Tests/Fixtures/nnu_cpu/rtl/*.v Tests/Fixtures/nnu_cpu/sim/*.v
cd "$temp"
vvp nnu_cpu.vvp
python3 "$workspace/Tests/check-release-features.py" "$app" "$temp/nnu_cpu.vcd"

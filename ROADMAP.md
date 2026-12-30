# RTL Scope release plan

RTL Scope is a local Mac design viewer for students, FPGA developers, and RTL reviewers. The prototype loads Verilog, elaborates it with Icarus, navigates instance hierarchy, highlights directly shared nets, and exports SVG. It cannot explain intermediate connections, reopen project settings, or inspect RTL operations. Its text-based compiler adapter needs version-specific regression checks.

## P0 · Reliable project and hierarchy view

- Preserve source and folder import, top selection, bundled sample, hierarchy navigation, zoom, port selection, and SVG export.
- Save portable project manifests with ordered sources, top module, include paths, defines, and parameter overrides.
- Show source files read-only, enable search across instances, and show compiler diagnostics and missing source paths.
- Show explicit connection adapters for slices, concatenation, constants, and extensions when the compiler dump reports them.
- Add endpoint details, bidirectional port treatment, fit-to-window, and keyboard shortcuts.
- Test sample and multi-file elaboration, bus adapters, project round-trips, incomplete projects, and compiler errors.

## P1 · Analysis and export

- Inspect compiler-reported combinational datapath operations in each module.
- Inspect drivers, sinks, and connected adapter paths from a port.
- Search the hierarchy and display compiler-generated instance paths.
- Export SVG, PDF, and PNG and persist theme preference.
- Import VCD waveform transitions and show values on visible diagram ports at a selected tick.
- Preserve original source and waveform data.

## P2 · Production qualification and deeper analysis

- Add a versioned synthesis backend with bit-level equivalence, complete RTL operations, inferred registers, FSM extraction and state diagrams, and cell-level views.
- Verify bidirectional, split, reversed, multidimensional, generated, and parameterized interfaces across a broader regression corpus.
- Add source locations for instances and nets, external editor integration, structured diagnostics, and missing or multiply driven signal checks.
- Add hierarchical path tracing, shared fan-out routing, manual placement with undo, collapsible regions, minimap, and revision comparisons.
- Improve simulation browsing for large VCDs, timing windows, and signal aliases.
- Benchmark large designs, verify accessibility and keyboard navigation, validate toolchain compatibility, and test crash recovery.
- Produce signed, notarized Intel and Apple Silicon packages with a redistributable toolchain, then publish releases when the repository and signing credentials are available.

Local manifests can be shared through Git. User accounts, access roles, hosted sync, and push notifications are outside the plan because the app works entirely with local design files.

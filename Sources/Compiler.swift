import Foundation

struct BitRange: Codable, Equatable {
    let left: Int
    let right: Int
}

struct Signal: Codable {
    let name: String
    let direction: String
    let width: Int
    let net: String
    var range: BitRange? = nil
    var issue: String? = nil
}

struct Scope: Codable {
    let path: String
    let type: String
    let instance: Bool
    var signals: [Signal] = []
    var cellName: String? = nil
    var adapter: Bool? = nil
    var owner: String? = nil
    var issue: String? = nil
    var sliceOffset: Int? = nil
    var sliceWidth: Int? = nil
}

private let regexCache = NSCache<NSString, NSRegularExpression>()

func matches(_ pattern: String, in input: String) -> [[String]] {
    let key = pattern as NSString
    let regex: NSRegularExpression
    if let cached = regexCache.object(forKey: key) {
        regex = cached
    } else {
        regex = try! NSRegularExpression(pattern: pattern)
        regexCache.setObject(regex, forKey: key)
    }
    let string = input as NSString
    return regex.matches(in: input, range: NSRange(location: 0, length: string.length)).map { match in
        (0..<match.numberOfRanges).map {
            let range = match.range(at: $0)
            return range.location == NSNotFound ? "" : string.substring(with: range)
        }
    }
}

func parseNetlist(_ text: String) -> [Scope] {
    var scopes: [Scope] = []
    var pending: Signal?

    func finishPending(net: String? = nil) {
        guard var signal = pending else { return }
        defer { pending = nil }
        if let net {
            signal = Signal(name: signal.name, direction: signal.direction, width: signal.width,
                            net: net, range: signal.range, issue: signal.issue)
        } else if !signal.direction.isEmpty {
            signal.issue = signal.issue ?? "unattached-port"
        } else { return }
        scopes[scopes.count - 1].signals.append(signal)
    }

    var inScopes = false
    let declaration = #"^    (?:wire|reg|tri|uwire|wand|wor|tri0|tri1|supply0|supply1)[^:]*: (\S+) unpacked dims=(\d+) pin_count=(\d+) (?:\(local\) )?(?:(input|output|inout) )?(.*)"#
    for line in text.components(separatedBy: .newlines) {
        if line == "SCOPES:" { inScopes = true; continue }
        if line == "ELABORATED NODES:" { break }
        guard inScopes else { continue }
        if let pin = matches(#"^        \[0\]: (0x[0-9a-fA-F]+)(?: |$)"#, in: line).first {
            finishPending(net: pin[1])
            continue
        }
        finishPending()
        if let scope = matches(#"^(\S+) (\S+) <([^>]+)> .* children,"#, in: line).first {
            scopes.append(Scope(path: scope[1], type: scope[3], instance: scope[2] == "module"))
        } else if let scope = matches(#"^(\S+) (.+?) \d+ children,"#, in: line).first {
            scopes.append(Scope(path: scope[1], type: scope[2], instance: false))
        }
        guard let scope = scopes.last, let signal = matches(declaration, in: line).first else { continue }
        let range = matches(#"\[(-?\d+):(-?\d+)\]"#, in: signal[5]).first.flatMap { values -> BitRange? in
            guard let left = Int(values[1]), let right = Int(values[2]) else { return nil }
            return BitRange(left: left, right: right)
        }
        let width = matches(#"vector_width=(\d+)"#, in: signal[5]).first.flatMap { Int($0[1]) } ?? 0
        let missingNet = "unattached:" + scope.path + "." + signal[1]
        if signal[2] != "0" || signal[3] != "1" || width == 0 {
            if !signal[4].isEmpty {
                scopes[scopes.count - 1].signals.append(Signal(name: signal[1], direction: signal[4], width: width,
                    net: missingNet, range: range, issue: "unsupported-port-shape"))
            }
            continue
        }
        pending = Signal(name: signal[1], direction: signal[4], width: width, net: missingNet, range: range,
                         issue: signal[5].contains("pins_are_virtual") ? "virtual-port" : nil)
    }
    finishPending()
    return scopes
}

struct CompileError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

struct CompilerTiming: Encodable {
    let elaborationMS: Double
    let parsingMS: Double
}

func elaborate(_ files: [URL], top: String, options: BuildOptions = BuildOptions(),
               measure: ((CompilerTiming) -> Void)? = nil) throws -> [Scope] {
    guard matches(#"^[A-Za-z_][A-Za-z0-9_$]*$"#, in: top).count == 1 else {
        throw CompileError(message: "Enter a valid Verilog top module name.")
    }
    let inaccessible = files.filter { !FileManager.default.isReadableFile(atPath: $0.path) }
    guard inaccessible.isEmpty else {
        throw CompileError(message: "Missing or unreadable source files:\n" + inaccessible.map(\.path).joined(separator: "\n"))
    }
    let candidates = ["/usr/local/bin/iverilog", "/opt/homebrew/bin/iverilog"]
    guard let executable = candidates.first(where: { FileManager.default.isExecutableFile(atPath: $0) }) else {
        throw CompileError(message: "Icarus Verilog is required. Install it with brew install icarus-verilog.")
    }
    let temp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: temp, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: temp) }
    let dump = temp.appendingPathComponent("design.net")
    let log = temp.appendingPathComponent("compiler.log")
    _ = FileManager.default.createFile(atPath: log.path, contents: nil)
    let handle = try FileHandle(forWritingTo: log)
    defer { try? handle.close() }
    let compiler = Process()
    compiler.executableURL = URL(fileURLWithPath: executable)
    let includes = options.includes + Set(files.map { $0.deletingLastPathComponent().path }).sorted()
    var arguments = ["-g2012", "-s", top, "-N", dump.path, "-t", "null"]
    arguments += includes.flatMap { ["-I", $0] }
    arguments += options.defines.flatMap { ["-D", $0] }
    arguments += options.parameters.flatMap { ["-P", top + "." + $0] }
    arguments += files.map(\.path)
    compiler.arguments = arguments
    compiler.standardError = handle
    compiler.standardOutput = handle
    let finished = DispatchSemaphore(value: 0)
    compiler.terminationHandler = { _ in finished.signal() }
    let start = ProcessInfo.processInfo.systemUptime
    try compiler.run()
    if finished.wait(timeout: .now() + 60) == .timedOut {
        if compiler.isRunning { compiler.terminate() }
        throw CompileError(message: "Elaboration exceeded 60 seconds. Try a smaller source set or check for recursive module instantiation.")
    }
    guard compiler.terminationStatus == 0 else {
        let diagnostic = (try? String(contentsOf: log, encoding: .utf8)) ?? ""
        throw CompileError(message: diagnostic.isEmpty ? "Verilog elaboration failed." : diagnostic)
    }
    let parseStart = ProcessInfo.processInfo.systemUptime
    let netlist = try String(contentsOf: dump, encoding: .utf8)
    let scopes = parseNetlist(netlist)
    guard scopes.contains(where: { $0.instance && $0.path == top }) else {
        throw CompileError(message: "The compiler did not return a supported hierarchy for \(top).")
    }
    let operations = readOperations(netlist, scopes: scopes)
    let procedures = netlist.components(separatedBy: "\nELABORATED PROCESSES:\n").dropFirst().joined()
    let instances = Set(scopes.filter(\.instance).map(\.path))
    let diagnostics = procedures.components(separatedBy: .newlines).enumerated().compactMap { index, line -> Scope? in
        guard let process = matches(#"^(always\w*|initial|final)\s+/\* .* in (\S+) \*/"#, in: line).first else { return nil }
        var owner = process[2]
        while !instances.contains(owner), let dot = owner.lastIndex(of: ".") { owner = String(owner[..<dot]) }
        return Scope(path: owner + ".__rtl_process_" + String(index), type: process[1], instance: false,
                     owner: owner, issue: "procedural-connectivity")
    }
    measure?(CompilerTiming(elaborationMS:(parseStart-start)*1000,
                            parsingMS:(ProcessInfo.processInfo.systemUptime-parseStart)*1000))
    return scopes + operations + diagnostics
}

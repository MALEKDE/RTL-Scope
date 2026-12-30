import Foundation

struct Operation {
    let name: String
    let kind: String
    let explicitScope: String?
    let adapter: Bool
    var eventTrigger = false
    var issue: String? = nil
    var sliceOffset: Int? = nil
    var sliceWidth: Int? = nil
    var pins: [(name: String, direction: String, net: String)] = []
}

func operationHeader(_ line: String) -> Operation? {
    let scope = matches(#"\bscope=(\S+)"#, in: line).first?[1]
    if let event = matches(#"^(posedge|negedge|anyedge|edge)\s+->\s+(\S+);\s*$"#, in: line).first {
        return Operation(name: event[2], kind: event[1], explicitScope: nil, adapter: false, eventTrigger: true)
    }
    if let value = matches(#"^constant ([^:]+): (\S+)"#, in: line).first {
        return Operation(name: value[2], kind: value[1], explicitScope: scope, adapter: true)
    }
    if let value = matches(#"^NetPartSelect\((VP|PV)\): (\S+) .* off=(\d+) wid=(\d+)"#, in: line).first,
       let offset = Int(value[3]), let width = Int(value[4]), width > 0, offset <= Int.max - width {
        let kind = (value[1] == "VP" ? "Slice" : "Insert") + " [\(offset + width - 1):\(offset)]"
        return Operation(name: value[2], kind: kind, explicitScope: scope, adapter: true, sliceOffset: offset, sliceWidth: width)
    }
    if let value = matches(#"^NetConcat(?:8)?: (\S+)"#, in: line).first {
        return Operation(name: value[1], kind: "Concatenate", explicitScope: scope, adapter: true)
    }
    if let value = matches(#"^logic: (\S+) .*\s(\S+) scope="#, in: line).first {
        let adapter = ["buf", "bufz"].contains(value[1].lowercased())
        return Operation(name: value[2], kind: value[1].uppercased(), explicitScope: scope, adapter: adapter)
    }
    if let value = matches(#"^([^:]+): (\S+)"#, in: line).first {
        let kind = value[1]
        let recognized = ["NetAddSub", "NetMux", "NetCompare", "NetShift", "NetMult",
                          "NetDivide", "NetModulo", "NetPow", "NetSignExtend", "NetBUFZ"]
        let known = recognized.contains { kind == $0 || kind.contains("(" + $0 + ")") ||
            kind.hasPrefix("LPM_COMPARE (" + $0 + " ") }
        return Operation(name: value[2], kind: kind, explicitScope: scope,
                         adapter: kind == "NetBUFZ", issue: known ? nil : "unsupported-operation")
    }
    return Operation(name: "Unparsed construct", kind: line.replacingOccurrences(of: #"0x[0-9a-fA-F]+"#, with: "<address>", options: .regularExpression), explicitScope: scope,
                     adapter: false, issue: "unsupported-operation")
}

func readOperations(_ text: String, scopes: [Scope]) -> [Scope] {
    guard let nodes = text.range(of: "\nELABORATED NODES:\n") else { return [] }
    let section = text[nodes.upperBound...].prefix(upTo: text[nodes.upperBound...].range(of: "\nELABORATED PROCESSES:")?.lowerBound ?? text.endIndex)
    var operations: [Operation] = []
    var current: Operation?
    for line in section.components(separatedBy: .newlines) where !line.isEmpty {
        if !line.hasPrefix(" ") {
            if let current { operations.append(current) }
            current = line == "ELABORATED BRANCHES:" ? nil : operationHeader(line)
        } else if let pin = matches(#"^\s+\d+\s+(\S+)\s+([IOPp])\s+\([^)]*\): (0x[0-9A-Fa-f]+) "#, in: line).first {
            current?.pins.append((pin[1], pin[2] == "O" ? "output" : pin[2].uppercased() == "P" ? "inout" : "input", pin[3]))
        }
    }
    if let current { operations.append(current) }

    let instances = scopes.filter(\.instance)
    let knownPaths = Set(instances.map(\.path))
    var drivers: [String: [String: Int]] = [:]
    var loads: [String: [String: Int]] = [:]
    var widths: [String: Int] = [:]
    func record(_ table: inout [String: [String: Int]], net: String, owner: String, weight: Int) {
        table[net, default: [:]][owner] = max(table[net]?[owner] ?? 0, weight)
    }
    for scope in scopes {
        var enclosing = scope.path
        while let dot = enclosing.lastIndex(of: ".") {
            enclosing = String(enclosing[..<dot])
            if knownPaths.contains(enclosing) { break }
        }
        let local = scope.instance ? scope.path : enclosing
        for signal in scope.signals {
            if signal.direction != "input" { record(&drivers, net: signal.net, owner: local, weight: 4) }
            if signal.direction != "output" { record(&loads, net: signal.net, owner: local, weight: 4) }
            if signal.direction == "output" { record(&loads, net: signal.net, owner: local, weight: 1) }
            if knownPaths.contains(enclosing) && enclosing != local {
                if signal.direction == "input" || signal.direction == "inout" {
                    record(&drivers, net: signal.net, owner: enclosing, weight: 3)
                }
                if signal.direction == "output" || signal.direction == "inout" {
                    record(&loads, net: signal.net, owner: enclosing, weight: 3)
                }
            }
            widths[signal.net] = max(widths[signal.net] ?? 0, signal.width)
        }
    }
    let root = instances.first?.path ?? ""
    return operations.enumerated().compactMap { index, operation in
        // These nodes wake procedural blocks. Their real clock/reset nets are already represented by module ports.
        guard !operation.eventTrigger else { return nil }
        var issue = operation.issue
        var owner = root
        if var explicit = operation.explicitScope {
            while !knownPaths.contains(explicit), let dot = explicit.lastIndex(of: ".") {
                explicit = String(explicit[..<dot])
            }
            if knownPaths.contains(explicit) { owner = explicit }
            else { issue = issue ?? "unresolved-operation-scope" }
        } else {
            var scores: [String: Int] = [:]
            for pin in operation.pins {
                let candidates = pin.direction == "output" ? drivers[pin.net] : loads[pin.net]
                for (candidate, weight) in candidates ?? [:] where knownPaths.contains(candidate) {
                    scores[candidate, default: 0] += weight
                }
            }
            let ranked = scores.sorted { $0.value > $1.value }
            if let best = ranked.first, ranked.dropFirst().first?.value != best.value { owner = best.key }
            else { issue = issue ?? "unresolved-operation-scope" }
        }
        let pins = operation.pins.map { pin in
            Signal(name: pin.name, direction: pin.direction, width: widths[pin.net] ?? 0, net: pin.net)
        }
        return Scope(path: owner + ".__rtl_scope_cell_" + String(index), type: operation.kind, instance: false,
                     signals: pins, cellName: operation.name, adapter: operation.adapter, owner: owner,
                     issue: issue, sliceOffset: operation.sliceOffset, sliceWidth: operation.sliceWidth)
    }
}

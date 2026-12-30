import Foundation

struct NetEndpoint: Codable {
    let id: String
    let direction: String
    let width: Int
    let range: BitRange?
    let issue: String?
}

struct NetRecord: Codable {
    let id: String
    let aliases: [String]
    let drivers: [NetEndpoint]
    let loads: [NetEndpoint]
    let bidirectional: [NetEndpoint]
    let issues: [String]
}

struct AdapterMap: Codable {
    let operation: String
    let kind: String
    let from: String
    let fromOffsets: BitRange
    let to: String
    let toOffsets: BitRange
}

struct ConnectivityWarning: Codable {
    let code: String
    let target: String
    let message: String
}

struct ConnectivityConstruct: Codable {
    let id: String
    let kind: String
    let compilerName: String?
    let issue: String?
}

struct ConnectivityPage: Codable {
    let scope: String
    let nets: [NetRecord]
    let constructs: [ConnectivityConstruct]
    let mappings: [AdapterMap]
    let warnings: [ConnectivityWarning]
}

struct ConnectivityReport: Codable {
    let schemaVersion: Int
    let top: String
    let scopes: [ConnectivityPage]
}

private struct EndpointGroup {
    var aliases = Set<String>()
    var drivers: [NetEndpoint] = []
    var loads: [NetEndpoint] = []
    var bidirectional: [NetEndpoint] = []
}

func connectivityReport(_ scopes: [Scope], top: String) -> ConnectivityReport {
    let instances = scopes.filter(\.instance)
    let paths = Set(instances.map(\.path))
    var contents: [String: [Scope]] = [:]
    for scope in scopes {
        if let owner = scope.owner { contents[owner, default: []].append(scope); continue }
        guard scope.instance else { continue }
        var name = scope.path
        while let dot = name.lastIndex(of: ".") {
            name = String(name[..<dot])
            if paths.contains(name) { contents[name, default: []].append(scope); break }
        }
    }
    let pages = instances.sorted { $0.path < $1.path }.map { scope -> ConnectivityPage in
        let children = contents[scope.path] ?? []
        var grouped: [String: EndpointGroup] = [:]
        var warnings: [ConnectivityWarning] = []
        func add(_ node: Scope, boundary: Bool) {
            for pin in node.signals {
                let path = node.path + "." + pin.name
                if pin.direction.isEmpty {
                    if boundary, !pin.name.hasPrefix("_ivl_") { grouped[pin.net, default: EndpointGroup()].aliases.insert(path) }
                    continue
                }
                if boundary { grouped[pin.net, default: EndpointGroup()].aliases.insert(path) }
                let endpoint = NetEndpoint(id: path, direction: pin.direction, width: pin.width,
                    range: pin.range ?? (pin.width > 0 ? BitRange(left: pin.width - 1, right: 0) : nil), issue: pin.issue)
                if let issue = pin.issue {
                    warnings.append(ConnectivityWarning(code: issue, target: path,
                        message: issue == "unattached-port" ? "Icarus reports no attached nexus." :
                            issue == "virtual-port" ? "Icarus reports a virtual pin. Its connections may be procedural." :
                            "The port layout could not be represented as one packed vector."))
                }
                if pin.direction == "inout" {
                    grouped[pin.net, default: EndpointGroup()].bidirectional.append(endpoint)
                } else if (pin.direction == "input") == boundary {
                    grouped[pin.net, default: EndpointGroup()].drivers.append(endpoint)
                } else {
                    grouped[pin.net, default: EndpointGroup()].loads.append(endpoint)
                }
            }
        }
        add(scope, boundary: true)
        for child in children {
            add(child, boundary: false)
            if let issue = child.issue {
                warnings.append(ConnectivityWarning(code: issue, target: child.path,
                    message: child.type + (issue == "procedural-connectivity"
                        ? " process is present. Its internal assignments are outside the structural net model."
                        : " has incomplete structural information.")))
            }
        }
        var idByNet: [String: String] = [:]
        let nets = grouped.map { raw, endpoints -> NetRecord in
            let endpointsSorted = (endpoints.drivers + endpoints.loads + endpoints.bidirectional).map(\.id).sorted()
            let aliases = endpoints.aliases.sorted()
            let id = aliases.first ?? endpointsSorted.first ?? "unidentified"
            idByNet[raw] = id
            var issues = Set((endpoints.drivers + endpoints.loads + endpoints.bidirectional).compactMap(\.issue))
            if raw.hasPrefix("unattached:") && issues.isEmpty { issues.insert("unattached-port") }
            else if !raw.hasPrefix("unattached:") && endpoints.drivers.isEmpty && endpoints.bidirectional.isEmpty && !endpoints.loads.isEmpty {
                issues.insert("driver-not-observed")
            } else if !raw.hasPrefix("unattached:") && endpoints.loads.isEmpty && endpoints.bidirectional.isEmpty && !endpoints.drivers.isEmpty {
                issues.insert("load-not-observed")
            }
            for issue in issues.sorted() where issue == "driver-not-observed" || issue == "load-not-observed" {
                warnings.append(ConnectivityWarning(code: issue, target: id, message:
                    issue == "driver-not-observed" ? "No structural driver was observed in this scope."
                    : "No structural load was observed in this scope."))
            }
            let sort: (NetEndpoint, NetEndpoint) -> Bool = { $0.id < $1.id }
            return NetRecord(id: id, aliases: aliases, drivers: endpoints.drivers.sorted(by: sort),
                loads: endpoints.loads.sorted(by: sort), bidirectional: endpoints.bidirectional.sorted(by: sort),
                issues: issues.sorted())
        }.sorted { $0.id < $1.id }

        var mappings: [AdapterMap] = []
        for cell in children where cell.adapter == true && cell.issue == nil {
            let inputs = cell.signals.filter { $0.direction == "input" }
            guard let output = cell.signals.first(where: { $0.direction == "output" }),
                  let outputID = idByNet[output.net] else { continue }
            func append(_ input: Signal, from: BitRange, to: BitRange) {
                guard let inputID = idByNet[input.net] else { return }
                mappings.append(AdapterMap(operation: cell.path, kind: cell.type, from: inputID, fromOffsets: from,
                                           to: outputID, toOffsets: to))
            }
            if let input = inputs.first, let offset = cell.sliceOffset, let width = cell.sliceWidth {
                let slice = BitRange(left: offset + width - 1, right: offset)
                let narrow = BitRange(left: width - 1, right: 0)
                if cell.type.hasPrefix("Slice"), slice.left < input.width, width == output.width {
                    append(input, from: slice, to: narrow)
                } else if cell.type.hasPrefix("Insert"), slice.left < output.width, width == input.width {
                    append(input, from: narrow, to: slice)
                } else {
                    warnings.append(ConnectivityWarning(code: "unresolved-adapter-range", target: cell.path,
                                                        message: "The adapter range does not fit the observed pins."))
                }
            } else if cell.type == "Concatenate", !inputs.isEmpty,
                      inputs.allSatisfy({ $0.width > 0 }), inputs.reduce(0, { $0 + $1.width }) == output.width {
                var offset = 0
                for input in inputs {
                    append(input, from: BitRange(left: input.width - 1, right: 0),
                           to: BitRange(left: offset + input.width - 1, right: offset))
                    offset += input.width
                }
            } else if ["NetBUFZ", "BUF", "BUFZ"].contains(cell.type), inputs.count == 1,
                      let input = inputs.first, input.width > 0, input.width == output.width {
                let range = BitRange(left: input.width - 1, right: 0)
                append(input, from: range, to: range)
            } else if !inputs.isEmpty {
                warnings.append(ConnectivityWarning(code: "unresolved-adapter-range", target: cell.path,
                                                    message: "The adapter's bit mapping could not be verified."))
            }
        }
        let constructs = children.filter { !$0.instance }.map {
            ConnectivityConstruct(id: $0.path, kind: $0.type, compilerName: $0.cellName, issue: $0.issue)
        }.sorted { $0.id < $1.id }
        return ConnectivityPage(scope: scope.path, nets: nets, constructs: constructs, mappings: mappings.sorted {
            ($0.operation, $0.toOffsets.right, $0.from) < ($1.operation, $1.toOffsets.right, $1.from)
        }, warnings: warnings.sorted { ($0.target,$0.code,$0.message) < ($1.target,$1.code,$1.message) })
    }
    return ConnectivityReport(schemaVersion: 1, top: top, scopes: pages)
}

func encodeConnectivity(_ report: ConnectivityReport) throws -> Data {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
    return try encoder.encode(report)
}

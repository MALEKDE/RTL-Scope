import Foundation

struct BuildOptions: Codable, Equatable {
    var includes: [String] = []
    var defines: [String] = []
    var parameters: [String] = []
}

struct ProjectManifest: Codable {
    let version: Int
    let sources: [String]
    let top: String
    let options: BuildOptions

    init(files: [URL], top: String, options: BuildOptions, location: URL) {
        version = 1
        let root = location.deletingLastPathComponent()
        sources = files.map { Self.relative($0.path, to: root) }
        self.top = top
        self.options = BuildOptions(includes: options.includes.map { Self.relative($0, to: root) },
                                    defines: options.defines, parameters: options.parameters)
    }

    func resolved(at location: URL) throws -> ([URL], BuildOptions) {
        guard version == 1 else { throw CompileError(message: "This project format is newer than the app.") }
        let root = location.deletingLastPathComponent()
        func resolve(_ path: String) -> URL {
            (path.hasPrefix("/") ? URL(fileURLWithPath: path) : root.appendingPathComponent(path)).standardizedFileURL
        }
        return (sources.map(resolve), BuildOptions(includes: options.includes.map { resolve($0).path },
                                                   defines: options.defines, parameters: options.parameters))
    }

    private static func relative(_ path: String, to root: URL) -> String {
        let parts = URL(fileURLWithPath: path).standardizedFileURL.pathComponents
        let base = root.standardizedFileURL.pathComponents
        let shared = zip(parts, base).prefix { $0.0 == $0.1 }.count
        return (Array(repeating: "..", count: base.count - shared) + Array(parts.dropFirst(shared))).joined(separator: "/")
    }
}

func moduleNames(in urls: [URL]) -> [String] {
    let pattern = #"/\*[\s\S]*?\*/|//[^\n]*|"(?:\\.|[^"\\])*""#
    let declaration = #"\bmodule\s+(?:automatic\s+|static\s+)?([a-zA-Z_][a-zA-Z0-9_$]*)"#
    return Set(urls.flatMap { file -> [String] in
        guard let source = try? String(contentsOf: file, encoding: .utf8) else { return [] }
        let clean = source.replacingOccurrences(of: pattern, with: " ", options: .regularExpression)
        return matches(declaration, in: clean).map { $0[1] }
    }).sorted()
}

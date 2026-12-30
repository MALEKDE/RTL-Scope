import Foundation

struct RTLSourceLocation: Encodable {
    let file: String
    let line: Int
}

private let tokenPattern = try! NSRegularExpression(
    pattern: #"/\*[\s\S]*?\*/|//[^\r\n]*|"(?:\\.|[^"\\])*"|\\\S+|[A-Za-z_$][\w$]*|[^\s]"#)

func locateRTLSource(files: [URL], module: String, signal: String? = nil) -> RTLSourceLocation? {
    var locations: [RTLSourceLocation] = []
    for file in files {
        guard let size = try? file.resourceValues(forKeys: [.fileSizeKey]).fileSize, size <= 5_000_000,
              let contents = try? String(contentsOf: file, encoding: .utf8) else { continue }
        let text = contents as NSString
        let tokens = tokenPattern.matches(in: contents, range: NSRange(location: 0, length: text.length)).compactMap { result -> (String, Int)? in
            let value = text.substring(with: result.range)
            guard !value.hasPrefix("//"), !value.hasPrefix("/*"), !value.hasPrefix("\"") else { return nil }
            return (value, result.range.location)
        }
        let words = tokens.map { $0.0 }
        for index in words.indices where words[index] == "module" {
            var nameIndex = index + 1
            if nameIndex < words.count && ["automatic","static"].contains(words[nameIndex]) { nameIndex += 1 }
            guard nameIndex < words.count, words[nameIndex] == module else { continue }
            let end = words[(nameIndex+1)...].firstIndex(where: { $0 == "endmodule" }) ?? words.count
            let declarations = signal.map { declaredSignal($0, tokens: words, start: nameIndex + 1, end: end) } ?? [index]
            for declaration in declarations {
                let prefix = text.substring(to: tokens[declaration].1)
                let line = prefix.utf8.reduce(1) { $0 + ($1 == 10 ? 1 : 0) }
                locations.append(RTLSourceLocation(file: file.path, line: line))
            }
        }
    }
    return locations.count == 1 ? locations.first : nil
}

private func declaredSignal(_ name: String, tokens: [String], start: Int, end: Int) -> [Int] {
    let kinds: Set<String> = ["input","output","inout","wire","reg","logic","tri","wand","wor","uwire"]
    let suffix: Set<String> = [";",",","=","[",")"]
    var declared: [Int] = []
    var scanning = false
    var initializer = false
    var depth = 0
    for position in start..<end {
        let token = tokens[position]
        if token == ";" {
            scanning = false
            initializer = false
            depth = 0
        } else if kinds.contains(token) {
            scanning = true
            initializer = false
            depth = 0
        } else if scanning {
            if ["[","{","("].contains(token) { depth += 1 }
            else if ["]","}",")"].contains(token) { depth = max(0,depth - 1) }
            else if token == "=" && depth == 0 { initializer = true }
            else if token == "," && depth == 0 { initializer = false }
            else if token == name && !initializer && depth == 0 && position+1 < end &&
                    suffix.contains(tokens[position+1]) { declared.append(position) }
        }
    }
    return declared
}

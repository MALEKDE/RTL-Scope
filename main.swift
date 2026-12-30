import AppKit
import CoreGraphics
import ImageIO
import WebKit
import UniformTypeIdentifiers

final class App: NSObject, NSApplicationDelegate, WKScriptMessageHandler {
    var window: NSWindow!
    var browser: WKWebView!
    var files: [URL] = []
    var options = BuildOptions()
    var compiling = false
    var loadingWave = false
    var connectivity: ConnectivityReport?
    let projectType = UTType(exportedAs: "dev.rtlscope.project", conformingTo: .json)

    func applicationDidFinishLaunching(_ notification: Notification) {
        let config = WKWebViewConfiguration()
        config.userContentController.add(self, name: "native")
        browser = WKWebView(frame: .zero, configuration: config)
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1180, height: 760),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.minSize = NSSize(width: 760, height: 500)
        window.title = "RTL Scope"
        window.contentView = browser
        window.center()
        window.makeKeyAndOrderFront(nil)
        let main = NSMenu()
        let item = NSMenuItem()
        main.addItem(item)
        item.submenu = NSMenu()
        item.submenu?.addItem(withTitle: "Quit RTL Scope", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        func menu(_ title: String) -> NSMenu {
            let submenu = NSMenu(title: title)
            main.addItem(withTitle: title, action: nil, keyEquivalent: "").submenu = submenu
            return submenu
        }
        func command(_ menu: NSMenu, _ title: String, _ id: String, _ key: String) {
            let action = menu.addItem(withTitle: title, action: #selector(viewerCommand(_:)), keyEquivalent: key)
            action.target = self
            action.representedObject = id
        }
        let file = menu("File")
        command(file, "Open RTL…", "open", "o")
        command(file, "Open Project…", "openProject", "O")
        command(file, "Open Sample", "sample", "")
        file.addItem(.separator())
        file.addItem(withTitle: "Close Window", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        let edit = menu("Edit")
        for (name, selector, key) in [("Undo","undo:","z"), ("Redo","redo:","Z"),
                                      ("Cut","cut:","x"), ("Copy","copy:","c"),
                                      ("Paste","paste:","v"), ("Select All","selectAll:","a")] {
            edit.addItem(withTitle: name, action: NSSelectorFromString(selector), keyEquivalent: key)
        }
        let view = menu("View")
        command(view, "Toggle Sidebar", "sidebar", "b")
        command(view, "Switch Appearance", "theme", "")
        command(view, "Build Settings…", "settings", ",")
        NSApp.mainMenu = main
        NSApp.activate(ignoringOtherApps: true)
        let page = Bundle.main.url(forResource: "viewer", withExtension: "html")!
        browser.loadFileURL(page, allowingReadAccessTo: page.deletingLastPathComponent())
    }

    @objc private func viewerCommand(_ sender: NSMenuItem) {
        guard let id = sender.representedObject as? String else { return }
        browser.evaluateJavaScript("if (!document.querySelector('dialog[open]')) document.getElementById('\(id)').click()")
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func send(_ function: String, _ value: some Encodable) {
        guard let data = try? JSONEncoder().encode(value) else { return }
        browser.evaluateJavaScript("\(function)(\(String(decoding: data, as: UTF8.self)))")
    }

    func updateFiles(_ selected: [URL], preferredTop: String = "", options: BuildOptions = BuildOptions()) {
        files = selected
        connectivity = nil
        self.options = options
        var names = moduleNames(in: selected)
        if !preferredTop.isEmpty, !names.contains(preferredTop) { names.insert(preferredTop, at: 0) }
        send("projectFiles", ["files": selected.map(\.lastPathComponent), "modules": names, "preferred": [preferredTop]])
        send("projectOptions", options)
    }

    func readProject() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [projectType]
        panel.beginSheetModal(for: window) { response in
            guard response == .OK, let url = panel.url else { return }
            do {
                let manifest = try JSONDecoder().decode(ProjectManifest.self, from: Data(contentsOf: url))
                let (sources, options) = try manifest.resolved(at: url)
                self.updateFiles(sources, preferredTop: manifest.top, options: options)
            } catch { self.send("failed", error.localizedDescription) }
        }
    }

    func writeProject(top: String, options: BuildOptions) {
        let selected = files
        let panel = NSSavePanel()
        panel.allowedContentTypes = [projectType]
        panel.nameFieldStringValue = (top.isEmpty ? "Project" : top) + ".rtlscope"
        panel.beginSheetModal(for: window) { response in
            guard response == .OK, let url = panel.url else { return }
            do {
                let encoder = JSONEncoder()
                encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
                let manifest = ProjectManifest(files: selected, top: top, options: options, location: url)
                try encoder.encode(manifest).write(to: url, options: .atomic)
            } catch { self.send("failed", error.localizedDescription) }
        }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url?.isFileURL == true,
              let payload = message.body as? [String: String] else { return }
        let requestedOptions = payload["options"].flatMap {
            try? JSONDecoder().decode(BuildOptions.self, from: Data($0.utf8))
        } ?? options
        switch payload["action"] {
        case "openProject":
            if !compiling { readProject() }
        case "saveProject":
            if !files.isEmpty { writeProject(top: payload["top"] ?? "", options: requestedOptions) }
        case "sourceLocation":
            guard let module = payload["module"] else { return }
            let selected = files
            let signal = payload["signal"]
            DispatchQueue.global(qos: .userInitiated).async {
                let result = locateRTLSource(files: selected, module: module, signal: signal)
                let url = result.map { URL(fileURLWithPath: $0.file) }
                let code = url.flatMap { try? String(contentsOf: $0, encoding: .utf8) }
                DispatchQueue.main.async {
                    guard selected == self.files else { return }
                    if let location = result, let url, let code {
                        self.send("showSource", [url.lastPathComponent, code, String(location.line)])
                    } else {
                        self.send("failed", "No unique declaration was found in the project's source files.")
                    }
                }
            }
        case "source":
            guard let index = payload["index"].flatMap(Int.init), files.indices.contains(index) else { return }
            do {
                let file = files[index]
                let size = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
                guard size <= 5_000_000 else { throw CompileError(message: "Source preview is limited to 5 MB.") }
                send("showSource", [file.lastPathComponent, try String(contentsOf: file, encoding: .utf8)])
            } catch { send("failed", error.localizedDescription) }
        case "sourceOrder":
            guard !compiling, let json = payload["indices"],
                  let indices = try? JSONDecoder().decode([Int].self, from: Data(json.utf8)),
                  Set(indices).count == indices.count, indices.allSatisfy(files.indices.contains) else { return }
            updateFiles(indices.map { files[$0] }, preferredTop: payload["top"] ?? "", options: requestedOptions)
        case "open", "addSource":
            guard !compiling else { return }
            let adding = payload["action"] == "addSource"
            let panel = NSOpenPanel()
            panel.canChooseDirectories = true
            panel.allowsMultipleSelection = true
            panel.allowedContentTypes = ["v", "sv"].compactMap { UTType(filenameExtension: $0) }
            panel.beginSheetModal(for: window) { response in
                guard response == .OK else { return }
                let selected = panel.urls.flatMap { url -> [URL] in
                    guard url.hasDirectoryPath else { return [url] }
                    let children = FileManager.default.enumerator(at: url, includingPropertiesForKeys: [.isRegularFileKey], options: [.skipsHiddenFiles, .skipsPackageDescendants])
                    return (children?.allObjects as? [URL] ?? []).filter {
                        ["v", "sv"].contains($0.pathExtension.lowercased()) &&
                        (try? $0.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true
                    }
                }
                var seen: Set<URL> = []
                let candidates = adding ? self.files + selected : selected
                let ordered = candidates.filter { seen.insert($0.standardizedFileURL).inserted }
                self.updateFiles(ordered, preferredTop: adding ? payload["top"] ?? "" : "",
                                 options: adding ? requestedOptions : BuildOptions())
            }
        case "sample":
            guard !compiling else { return }
            if let url = Bundle.main.url(forResource: "Control", withExtension: "v") {
                updateFiles([url], preferredTop: "Control")
                build("Control")
            }
        case "build":
            if let top = payload["top"], !files.isEmpty, !compiling {
                options = requestedOptions
                build(top)
            }
        case "loadVCD":
            guard !loadingWave else { return }
            let panel = NSOpenPanel()
            panel.allowedContentTypes = [UTType(filenameExtension: "vcd") ?? .plainText]
            panel.beginSheetModal(for: window) { response in
                guard response == .OK, let url = panel.url else { return }
                do {
                    let reader = try FileHandle(forReadingFrom: url)
                    let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
                    self.loadingWave = true
                    self.browser.evaluateJavaScript("beginWaveform()") { _, error in
                        if let error { self.waveFailure(error, reader: reader) }
                        else { self.streamWave(reader: reader, size: size, name: url.lastPathComponent, position: 0) }
                    }
                } catch { self.send("failed", error.localizedDescription) }
            }
        case "exportConnectivity":
            guard let report = connectivity else { return }
            let panel = NSSavePanel()
            panel.allowedContentTypes = [.json]
            panel.nameFieldStringValue = report.top + "-connectivity.json"
            panel.beginSheetModal(for: window) { response in
                guard response == .OK, let url = panel.url else { return }
                do { try encodeConnectivity(report).write(to: url, options: .atomic) }
                catch { self.send("failed", error.localizedDescription) }
            }
        case "export":
            let format = payload["format"] ?? "svg"
            let type: UTType
            switch format {
            case "svg": type = .svg
            case "png": type = .png
            case "pdf": type = .pdf
            default: return
            }
            let panel = NSSavePanel()
            panel.allowedContentTypes = [type]
            panel.nameFieldStringValue = "rtl-diagram." + format
            panel.beginSheetModal(for: window) { response in
                guard response == .OK, let url = panel.url else { return }
                do {
                    if type == .svg, let source = payload["svg"] {
                        try source.write(to: url, atomically: true, encoding: .utf8)
                    } else if let image = payload["png"].flatMap({ Data(base64Encoded: $0) }) {
                        let data = try type == .pdf ? diagramPDF(from: image) : image
                        try data.write(to: url, options: .atomic)
                    } else {
                        throw CompileError(message: "The diagram could not be exported.")
                    }
                } catch { self.send("failed", error.localizedDescription) }
            }
        default: break
        }
    }

    func waveFailure(_ error: Error, reader: FileHandle) {
        try? reader.close()
        loadingWave = false
        browser.evaluateJavaScript("abortWaveform()")
        send("failed", error.localizedDescription)
    }

    func streamWave(reader: FileHandle, size: Int, name: String, position: Int) {
        DispatchQueue.global(qos: .userInitiated).async {
            let result = Result { try reader.read(upToCount: 256 * 1024) }
            DispatchQueue.main.async {
                switch result {
                case .failure(let error):
                    self.waveFailure(error, reader: reader)
                case .success(let contents):
                    if let data = contents, !data.isEmpty {
                        let next = position + data.count
                        let progress = size > 0 ? min(100, Int(100 * Double(next) / Double(size))) : 0
                        let chunk = String(decoding: data, as: UTF8.self)
                        self.browser.callAsyncJavaScript("appendWaveform(chunk, percent)", arguments: [
                            "chunk": chunk, "percent": progress
                        ], in: nil, in: .page) { response in
                            if case .failure(let error) = response { self.waveFailure(error, reader: reader) }
                            else { self.streamWave(reader: reader, size: size, name: name, position: next) }
                        }
                    } else {
                        self.browser.callAsyncJavaScript("finishWaveform(name)", arguments: [
                            "name": name
                        ], in: nil, in: .page) { response in
                            if case .failure(let error) = response { self.waveFailure(error, reader: reader) }
                            else { try? reader.close(); self.loadingWave = false }
                        }
                    }
                }
            }
        }
    }

    func build(_ top: String) {
        let selected = files
        let settings = options
        compiling = true
        browser.evaluateJavaScript("building()")
        DispatchQueue.global(qos: .userInitiated).async {
            let result = Result {
                let scopes = try elaborate(selected, top: top, options: settings)
                return (scopes, connectivityReport(scopes, top: top))
            }
            DispatchQueue.main.async {
                self.compiling = false
                guard selected == self.files else { return }
                switch result {
                case .success(let (scopes, report)):
                    self.connectivity = report
                    self.send("setConnectivity", report)
                    self.send("showDesign", scopes)
                case .failure(let error): self.send("failed", error.localizedDescription)
                }
            }
        }
    }
}

if (4...5).contains(CommandLine.arguments.count) && CommandLine.arguments[1] == "--source-location" {
    do {
        let url = URL(fileURLWithPath: CommandLine.arguments[2])
        let manifest = try JSONDecoder().decode(ProjectManifest.self, from: Data(contentsOf: url))
        let (sources, _) = try manifest.resolved(at: url)
        let signal = CommandLine.arguments.count == 5 ? CommandLine.arguments[4] : nil
        guard let location = locateRTLSource(files: sources, module: CommandLine.arguments[3], signal: signal) else {
            throw CompileError(message: "No unique source location.")
        }
        print(String(decoding: try JSONEncoder().encode(location), as: UTF8.self))
    } catch {
        FileHandle.standardError.write(Data((error.localizedDescription + "\n").utf8))
        exit(1)
    }
} else if CommandLine.arguments.count == 3 && ["--check-project", "--connectivity-project", "--timings-project"].contains(CommandLine.arguments[1]) {
    do {
        let url = URL(fileURLWithPath: CommandLine.arguments[2])
        let manifest = try JSONDecoder().decode(ProjectManifest.self, from: Data(contentsOf: url))
        let (sources, options) = try manifest.resolved(at: url)
        var timing: CompilerTiming?
        let design = try elaborate(sources, top: manifest.top, options: options) { timing = $0 }
        let data: Data
        switch CommandLine.arguments[1] {
        case "--connectivity-project": data = try encodeConnectivity(connectivityReport(design, top: manifest.top))
        case "--timings-project": data = try JSONEncoder().encode(timing)
        default: data = try JSONEncoder().encode(design)
        }
        print(String(decoding: data, as: UTF8.self))
    } catch {
        FileHandle.standardError.write(Data((error.localizedDescription + "\n").utf8))
        exit(1)
    }
} else if CommandLine.arguments.count > 3 && CommandLine.arguments[1] == "--check" {
    do {
        let scopes = try elaborate(CommandLine.arguments.dropFirst(3).map { URL(fileURLWithPath: $0) }, top: CommandLine.arguments[2])
        print(String(decoding: try JSONEncoder().encode(scopes), as: UTF8.self))
    } catch {
        FileHandle.standardError.write(Data((error.localizedDescription + "\n").utf8))
        exit(1)
    }
} else {
    let app = NSApplication.shared
    let controller = App()
    app.delegate = controller
    app.setActivationPolicy(.regular)
    app.run()
}

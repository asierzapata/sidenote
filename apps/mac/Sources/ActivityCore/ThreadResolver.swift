import Foundation

/// cwd -> thread. Runs `git rev-parse` once (toplevel, common dir, git dir), then reads two local
/// files: the worktree's HEAD for the branch and `<common-dir>/gh-stack` for the stack.
///
/// Stacks: `gh stack` keeps its catalog in `<git-common-dir>/gh-stack` (JSON, shared by all
/// worktrees of the repo): `{"schemaVersion":1,"stacks":[{"trunk":{...},"branches":[{"branch","base"}]}]}`.
/// It has no stack name, so the stack name is the bottom (first) branch of the stack that contains
/// the current branch. That is stable while layers are added on top.
public final class ThreadResolver: @unchecked Sendable {
    private struct CacheEntry { var info: ThreadInfo?; var at: Date }
    private var cache: [String: CacheEntry] = [:]
    private let lock = NSLock()
    private let ttl: TimeInterval
    private let gitPath: String?

    public init(cacheTTL: TimeInterval = 10, gitPath: String? = ThreadResolver.findGit()) {
        self.ttl = cacheTTL
        self.gitPath = gitPath
    }

    public static func findGit() -> String? {
        ["/opt/homebrew/bin/git", "/usr/local/bin/git", "/usr/bin/git"].first { FileManager.default.isExecutableFile(atPath: $0) }
    }

    public func resolve(cwd: String, now: Date = Date()) -> ThreadInfo? {
        lock.lock()
        if let hit = cache[cwd], now.timeIntervalSince(hit.at) < ttl { lock.unlock(); return hit.info }
        lock.unlock()
        let info = resolveUncached(cwd: cwd)
        lock.lock(); cache[cwd] = CacheEntry(info: info, at: now); lock.unlock()
        return info
    }

    func resolveUncached(cwd: String) -> ThreadInfo? {
        guard let gitPath, FileManager.default.fileExists(atPath: cwd) else { return nil }
        guard let out = Self.run(gitPath, ["-C", cwd, "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir", "--git-dir"]) else {
            return nil
        }
        let lines = out.split(separator: "\n").map(String.init)
        guard lines.count == 3 else { return nil }  // bare repos have no toplevel: no thread
        let (toplevel, commonDir, gitDir) = (lines[0], lines[1], lines[2])
        let worktree = (toplevel as NSString).lastPathComponent
        let repo = Self.repoName(commonDir: commonDir)
        let branch = Self.currentBranch(gitDir: gitDir)
        let stack = Self.stackName(commonDir: commonDir, branch: branch)
        return ThreadInfo(
            key: Self.key(repo: repo, worktree: worktree, branch: branch, stack: stack),
            repo: repo.lowercased(), worktree: worktree.lowercased(), branch: branch, stack: stack
        )
    }

    public static func key(repo: String, worktree: String, branch: String, stack: String?) -> String {
        let suffix = stack.map { "stack:\($0)" } ?? branch
        return "\(repo)/\(worktree)@\(suffix)".lowercased()
    }

    static func repoName(commonDir: String) -> String {
        let url = URL(fileURLWithPath: commonDir)
        if url.lastPathComponent == ".git" { return url.deletingLastPathComponent().lastPathComponent }
        let name = url.lastPathComponent
        return name.hasSuffix(".git") ? String(name.dropLast(4)) : name
    }

    static func currentBranch(gitDir: String) -> String {
        guard let head = try? String(contentsOfFile: gitDir + "/HEAD", encoding: .utf8) else { return "unknown" }
        let trimmed = head.trimmingCharacters(in: .whitespacesAndNewlines)
        let prefix = "ref: refs/heads/"
        if trimmed.hasPrefix(prefix) { return String(trimmed.dropFirst(prefix.count)) }
        return "detached-" + trimmed.prefix(7)  // detached HEAD: short sha, an identifier not free text
    }

    static func stackName(commonDir: String, branch: String) -> String? {
        guard let data = FileManager.default.contents(atPath: commonDir + "/gh-stack"),
            let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
            let stacks = root["stacks"] as? [[String: Any]]
        else { return nil }
        for stack in stacks {
            let names = (stack["branches"] as? [[String: Any]])?.compactMap { $0["branch"] as? String } ?? []
            if names.contains(branch), let bottom = names.first { return bottom }
        }
        return nil
    }

    /// Runs a command and returns stdout, or nil on failure/timeout. stderr is discarded.
    static func run(_ path: String, _ args: [String], timeout: TimeInterval = 2) -> String? {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: path)
        process.arguments = args
        process.environment = ["GIT_OPTIONAL_LOCKS": "0", "GIT_TERMINAL_PROMPT": "0", "PATH": "/usr/bin:/bin"]
        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = FileHandle.nullDevice
        process.standardInput = FileHandle.nullDevice
        // Wait on a semaphore, not waitUntilExit(): that polls a run loop and costs ~50 ms.
        let exited = DispatchSemaphore(value: 0)
        process.terminationHandler = { _ in exited.signal() }
        do { try process.run() } catch { return nil }
        let killer = DispatchWorkItem { if process.isRunning { process.terminate() } }
        DispatchQueue.global().asyncAfter(deadline: .now() + timeout, execute: killer)
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        exited.wait()
        killer.cancel()
        guard process.terminationStatus == 0 else { return nil }
        return String(decoding: data, as: UTF8.self)
    }
}

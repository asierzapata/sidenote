import Foundation
import Testing

@testable import ActivityCore

@Suite("ThreadResolver")
struct ThreadResolverTests {
    func git(_ dir: String, _ args: String...) throws {
        let r = try TestSupport.run("/usr/bin/git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false"] + args)
        try #require(r.status == 0, "git \(args) failed")
    }

    /// Repo `My-Repo` with `main` and `feature-a` in the main checkout, plus a worktree `wt-b` on `feature-b`.
    func makeRepo() throws -> (main: String, worktree: String) {
        let root = TestSupport.tempDir("repo").resolvingSymlinksInPath()
        let main = root.appending(path: "My-Repo").path
        try FileManager.default.createDirectory(atPath: main, withIntermediateDirectories: true)
        try git(main, "init", "-q", "-b", "main")
        try git(main, "commit", "-q", "--allow-empty", "-m", "init")
        try git(main, "branch", "feature-a")
        let wt = root.appending(path: "Wt-B").path
        try git(main, "worktree", "add", "-q", "-b", "feature-b", wt)
        return (main, wt)
    }

    @Test func `plain branch thread in the main checkout`() throws {
        let (main, _) = try makeRepo()
        let info = try #require(ThreadResolver(cacheTTL: 0).resolve(cwd: main))
        #expect(info.key == "my-repo/my-repo@main")
        #expect(info.repo == "my-repo" && info.worktree == "my-repo" && info.branch == "main" && info.stack == nil)
    }

    @Test func `worktree has its own thread and the repo name comes from the common dir`() throws {
        let (main, wt) = try makeRepo()
        let resolver = ThreadResolver(cacheTTL: 0)
        let sub = wt + "/sub/dir"
        try FileManager.default.createDirectory(atPath: sub, withIntermediateDirectories: true)
        let info = try #require(resolver.resolve(cwd: sub))
        #expect(info.key == "my-repo/wt-b@feature-b")
        #expect(info.repo == "my-repo" && info.worktree == "wt-b")
        #expect(info.key != resolver.resolve(cwd: main)?.key)
    }

    @Test func `switching branch in a worktree starts a new thread`() throws {
        let (main, _) = try makeRepo()
        let resolver = ThreadResolver(cacheTTL: 0)
        let before = try #require(resolver.resolve(cwd: main))
        try git(main, "checkout", "-q", "feature-a")
        let after = try #require(resolver.resolve(cwd: main))
        #expect(before.key == "my-repo/my-repo@main" && after.key == "my-repo/my-repo@feature-a")
    }

    @Test func `branches in the same gh stack share one thread, from any worktree`() throws {
        let (main, wt) = try makeRepo()
        // The catalog `gh stack init` writes into the common git dir, bottom branch first.
        let catalog = #"{"schemaVersion":1,"repository":"","stacks":[{"trunk":{"branch":"main","head":"x"},"branches":[{"branch":"feature-a","base":"x"},{"branch":"feature-b","base":"x"}]}]}"#
        try catalog.write(toFile: main + "/.git/gh-stack", atomically: true, encoding: .utf8)
        let resolver = ThreadResolver(cacheTTL: 0)
        let a = try #require(resolver.resolve(cwd: wt))  // feature-b, in the worktree
        #expect(a.key == "my-repo/wt-b@stack:feature-a" && a.stack == "feature-a" && a.branch == "feature-b")
        try git(wt, "checkout", "-q", "-b", "feature-c")  // leaves the stack
        let c = try #require(resolver.resolve(cwd: wt))
        #expect(c.key == "my-repo/wt-b@feature-c" && c.stack == nil)
    }

    @Test func `detached head and non-git directories`() throws {
        let (main, _) = try makeRepo()
        try git(main, "checkout", "-q", "--detach")
        let info = try #require(ThreadResolver(cacheTTL: 0).resolve(cwd: main))
        #expect(info.branch.hasPrefix("detached-"))
        #expect(ThreadResolver(cacheTTL: 0).resolve(cwd: TestSupport.tempDir("plain").path) == nil)
        #expect(ThreadResolver(cacheTTL: 0).resolve(cwd: "/definitely/not/here") == nil)
    }

    @Test func `results are cached briefly`() throws {
        let (main, _) = try makeRepo()
        let resolver = ThreadResolver(cacheTTL: 60)
        let t0 = Date()
        let first = try #require(resolver.resolve(cwd: main, now: t0))
        try git(main, "checkout", "-q", "feature-a")
        #expect(resolver.resolve(cwd: main, now: t0.addingTimeInterval(5))?.key == first.key)
        #expect(resolver.resolve(cwd: main, now: t0.addingTimeInterval(61))?.branch == "feature-a")
    }
}

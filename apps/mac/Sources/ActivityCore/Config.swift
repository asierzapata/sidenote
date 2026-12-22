import Foundation

public struct Config: Codable, Sendable, Equatable {
    public var url: String
    public var token: String

    public init(url: String, token: String) {
        self.url = url
        self.token = token
    }

    public enum LoadError: Error, Equatable, CustomStringConvertible {
        case missing(String)
        case insecurePermissions(String)
        case invalid(String)

        public var description: String {
            switch self {
            case .missing(let p): "config not found at \(p)"
            case .insecurePermissions(let p): "config \(p) must be mode 0600 (it holds the token)"
            case .invalid(let why): "config invalid: \(why)"
            }
        }
    }

    /// Reads `{"url","token"}`. Refuses a file that group or others can read.
    public static func load(from url: URL = Paths.config) throws(LoadError) -> Config {
        let path = url.path
        guard let attrs = try? FileManager.default.attributesOfItem(atPath: path) else { throw .missing(path) }
        if let mode = attrs[.posixPermissions] as? Int, mode & 0o077 != 0 { throw .insecurePermissions(path) }
        guard let data = try? Data(contentsOf: url) else { throw .missing(path) }
        guard let config = try? JSONDecoder().decode(Config.self, from: data) else {
            throw .invalid("expected {\"url\": ..., \"token\": ...}")
        }
        guard URL(string: config.url)?.scheme != nil, !config.token.isEmpty else {
            throw .invalid("url must be absolute and token non-empty")
        }
        return config
    }

    public var eventsEndpoint: URL? {
        var base = url
        while base.hasSuffix("/") { base.removeLast() }
        return URL(string: base + "/api/v1/activity/events")
    }

    public var screenTimeEndpoint: URL? {
        var base = url
        while base.hasSuffix("/") { base.removeLast() }
        return URL(string: base + "/api/v1/activity/screen-time")
    }
}

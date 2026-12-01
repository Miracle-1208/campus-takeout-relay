import Foundation

enum AppPolicy {
    static let home = URL(string: "https://lazyfrog.cn/")!
    static let maxImageBytes = 2 * 1024 * 1024
    static let maxExportBytes = 10 * 1024 * 1024

    static func isTrusted(_ url: URL?) -> Bool {
        guard let url else { return false }
        return url.scheme?.lowercased() == "https"
            && url.host?.lowercased() == "lazyfrog.cn"
            && url.user == nil && url.password == nil
            && (url.port == nil || url.port == 443)
    }

    static func isTrustedOrigin(scheme: String, host: String, port: Int) -> Bool {
        scheme.lowercased() == "https" && host.lowercased() == "lazyfrog.cn"
            && (port == 0 || port == 443)
    }

    static func canOpenExternal(_ url: URL, userClicked: Bool) -> Bool {
        guard userClicked, url.user == nil, url.password == nil else { return false }
        switch url.scheme?.lowercased() {
        case "https", "http": return url.host != nil
        case "tel", "mailto": return !url.absoluteString.hasSuffix(":")
        default: return false
        }
    }

    static func isTrustedBlob(_ url: URL) -> Bool {
        guard url.scheme == "blob" else { return false }
        return isTrusted(URL(string: String(url.absoluteString.dropFirst(5))))
    }

    static func imageData(_ url: URL) -> (mime: String, data: Data)? {
        let value = url.absoluteString
        guard value.utf8.count <= maxImageBytes * 4 / 3 + 128 else { return nil }
        for mime in ["image/png", "image/jpeg", "image/webp"] {
            let prefix = "data:\(mime);base64,"
            if value.hasPrefix(prefix),
               let data = Data(base64Encoded: String(value.dropFirst(prefix.count))),
               !data.isEmpty, data.count <= maxImageBytes { return (mime, data) }
        }
        return nil
    }

    static func downloadable(_ url: URL) -> Bool {
        isTrusted(url) || isTrustedBlob(url) || imageData(url) != nil
    }

    static func fileDetails(mime: String?) -> (name: String, limit: Int, image: Bool)? {
        switch mime?.lowercased().split(separator: ";").first.map(String.init) {
        case "image/png": return ("lanlewa-image.png", maxImageBytes, true)
        case "image/jpeg": return ("lanlewa-image.jpg", maxImageBytes, true)
        case "image/webp": return ("lanlewa-image.webp", maxImageBytes, true)
        case "application/json": return ("lanlewa-records.json", maxExportBytes, false)
        default: return nil
        }
    }
}

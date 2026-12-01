import XCTest
@testable import LanlewaPolicy

final class AppPolicyTests: XCTestCase {
    func testExactHTTPSOrigin() {
        for value in ["https://lazyfrog.cn/", "https://lazyfrog.cn/#/login",
                      "https://LAZYFROG.CN:443/api/export"] {
            XCTAssertTrue(AppPolicy.isTrusted(URL(string: value)), value)
        }
        for value in ["https://lazyfrog.cn.evil.test/", "https://evil.test/?lazyfrog.cn",
                      "https://lazyfrog.cn@evil.test/", "https://evil.test@lazyfrog.cn/",
                      "https://lazyfrog.cn:444/", "http://lazyfrog.cn/", "https://lazyfrog.cn./",
                      "https://www.lazyfrog.cn/", "//lazyfrog.cn/", "file:///private/data",
                      "javascript:alert(1)", "https://lazyfrog.cn%2Fevil.test/"] {
            XCTAssertFalse(AppPolicy.isTrusted(URL(string: value)), value)
        }
        XCTAssertFalse(AppPolicy.isTrusted(nil))
    }

    func testCameraOrigin() {
        XCTAssertTrue(AppPolicy.isTrustedOrigin(scheme: "https", host: "lazyfrog.cn", port: 0))
        XCTAssertTrue(AppPolicy.isTrustedOrigin(scheme: "https", host: "lazyfrog.cn", port: 443))
        XCTAssertFalse(AppPolicy.isTrustedOrigin(scheme: "http", host: "lazyfrog.cn", port: 0))
        XCTAssertFalse(AppPolicy.isTrustedOrigin(scheme: "https", host: "lazyfrog.cn.evil", port: 443))
        XCTAssertFalse(AppPolicy.isTrustedOrigin(scheme: "https", host: "lazyfrog.cn", port: 8443))
    }

    func testOnlyUserClickedSafeExternalLinks() {
        for value in ["https://example.com/", "http://example.com/", "tel:1234", "mailto:user@example.com"] {
            XCTAssertTrue(AppPolicy.canOpenExternal(URL(string: value)!, userClicked: true))
            XCTAssertFalse(AppPolicy.canOpenExternal(URL(string: value)!, userClicked: false))
        }
        for value in ["file:///etc/passwd", "javascript:alert(1)", "data:text/html,hello",
                      "intent://private", "https://user:password@example.com", "tel:"] {
            XCTAssertFalse(AppPolicy.canOpenExternal(URL(string: value)!, userClicked: true), value)
        }
    }

    func testBoundedImagesAndBlobOrigins() {
        let png = URL(string: "data:image/png;base64,aGVsbG8=")!
        XCTAssertEqual(AppPolicy.imageData(png)?.mime, "image/png")
        XCTAssertNil(AppPolicy.imageData(URL(string: "data:image/png;base64,invalid!")!))
        XCTAssertNil(AppPolicy.imageData(URL(string: "data:image/svg+xml;base64,aA==")!))
        let large = Data(repeating: 0, count: AppPolicy.maxImageBytes + 1).base64EncodedString()
        XCTAssertNil(AppPolicy.imageData(URL(string: "data:image/png;base64," + large)!))
        XCTAssertTrue(AppPolicy.isTrustedBlob(URL(string: "blob:https://lazyfrog.cn/123")!))
        for value in ["blob:https://evil.test/123", "blob:https://lazyfrog.cn.evil.test/123",
                      "blob:https://user@lazyfrog.cn/123", "blob:http://lazyfrog.cn/123"] {
            XCTAssertFalse(AppPolicy.isTrustedBlob(URL(string: value)!), value)
        }
        XCTAssertNil(AppPolicy.fileDetails(mime: "text/html"))
        XCTAssertNil(AppPolicy.fileDetails(mime: "image/svg+xml"))
        XCTAssertEqual(AppPolicy.fileDetails(mime: "application/json")?.limit, 10 * 1024 * 1024)
        XCTAssertEqual(AppPolicy.fileDetails(mime: "image/png")?.name, "lanlewa-image.png")
    }
}

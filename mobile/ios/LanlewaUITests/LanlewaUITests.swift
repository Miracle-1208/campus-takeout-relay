import XCTest

@MainActor final class LanlewaUITests: XCTestCase {
    override func setUpWithError() throws { continueAfterFailure = false }

    private func launch(offline: Bool = false) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["--ui-tests"] + (offline ? ["--ui-offline"] : [])
        app.launch()
        return app
    }
    private func attach(_ app: XCUIApplication, name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    func testNavigationAndDialogBack() {
        let app = launch()
        XCTAssertTrue(app.webViews.staticTexts["测试首页"].waitForExistence(timeout: 15))
        app.webViews.buttons["进入测试登录页"].tap()
        XCTAssertTrue(app.webViews.staticTexts["测试登录页"].waitForExistence(timeout: 5))
        app.buttons["native.back"].tap()
        XCTAssertTrue(app.webViews.staticTexts["测试首页"].waitForExistence(timeout: 5))
        app.webViews.buttons["打开测试弹窗"].tap()
        XCTAssertTrue(app.webViews.staticTexts["测试弹窗已打开"].waitForExistence(timeout: 5))
        app.buttons["native.back"].tap()
        XCTAssertTrue(app.webViews.buttons["进入测试登录页"].isHittable)
        attach(app, name: "native-navigation")
    }

    func testImageAndJSONDownloads() {
        let app = launch()
        XCTAssertTrue(app.webViews.buttons["保存测试图片"].waitForExistence(timeout: 15))
        app.webViews.buttons["保存测试图片"].tap()
        XCTAssertTrue(app.alerts["保存图片"].waitForExistence(timeout: 15))
        XCTAssertTrue(app.alerts.buttons["保存到相册"].exists)
        attach(app, name: "image-save-options")
        app.alerts.buttons["取消"].tap()
        app.webViews.buttons["导出测试记录"].tap()
        let saved = app.alerts["保存文件"].waitForExistence(timeout: 15)
        XCTAssertTrue(saved, app.debugDescription)
        XCTAssertTrue(app.alerts.buttons["存储到文件"].exists)
        attach(app, name: "json-save-options")
        app.alerts.buttons["取消"].tap()
        XCTAssertTrue(app.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "导出来源：blob:https://lazyfrog.cn/")).firstMatch.exists)
    }

    func testOfflineRetry() {
        let app = launch(offline: true)
        XCTAssertTrue(app.buttons["native.retry"].waitForExistence(timeout: 10))
        attach(app, name: "offline-retry")
        app.buttons["native.retry"].tap()
        XCTAssertTrue(app.webViews.staticTexts["测试首页"].waitForExistence(timeout: 15))
    }

    func testLiveWebsiteReadOnly() {
        let app = XCUIApplication()
        app.launch()
        XCTAssertTrue(app.webViews.staticTexts["外卖帮取"].firstMatch.waitForExistence(timeout: 45))
        attach(app, name: "live-home")
        // Read-only navigation: never request a code, log in, or create an order.
        let login = app.webViews.links.matching(NSPredicate(format: "label CONTAINS %@", "登录")).firstMatch
        if login.exists {
            login.tap()
            XCTAssertTrue(app.webViews.textFields.firstMatch.waitForExistence(timeout: 15))
            XCTAssertTrue(app.buttons["native.back"].isHittable, app.debugDescription)
            attach(app, name: "live-login")
            app.buttons["native.back"].tap()
            XCTAssertTrue(app.webViews.staticTexts["外卖帮取"].firstMatch.waitForExistence(timeout: 15))
        }
    }
}

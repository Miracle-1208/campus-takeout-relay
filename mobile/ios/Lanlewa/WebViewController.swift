import UIKit
import WebKit
import Photos

final class WebViewController: UIViewController, WKNavigationDelegate, WKUIDelegate,
                               WKDownloadDelegate, UIDocumentPickerDelegate {
    private let paper = UIColor(red: 248/255, green: 245/255, blue: 237/255, alpha: 1)
    private let ink = UIColor(red: 55/255, green: 50/255, blue: 43/255, alpha: 1)
    private var web: WKWebView!
    private let toolbar = UIToolbar()
    private let progress = UIProgressView(progressViewStyle: .bar)
    private let errorPanel = UIStackView()
    private let errorLabel = UILabel()
    private var backButton: UIBarButtonItem!
    private var observations: [NSKeyValueObservation] = []
    private var retryURL = AppPolicy.home
    private var showingError = false
    private var activeDownload: WKDownload?
    private var downloadObservation: NSKeyValueObservation?
    private var downloadURL: URL?
    private var downloadLimit = AppPolicy.maxExportBytes
    private var downloadIsImage = false
    private var pendingFile: URL?

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = paper
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.limitsNavigationsToAppBoundDomains = true
        config.allowsInlineMediaPlayback = true
        config.applicationNameForUserAgent = "LanlewaIOS/0.1.0"
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = true
        web.isOpaque = false
        web.backgroundColor = paper
        web.scrollView.backgroundColor = paper
        web.scrollView.contentInsetAdjustmentBehavior = .never
        if #available(iOS 16.4, *) {
            #if DEBUG
            web.isInspectable = true
            #else
            web.isInspectable = false
            #endif
        }
        configureToolbar()
        configureErrorPanel()
        for child in [toolbar, web!, progress, errorPanel] {
            child.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(child)
        }
        NSLayoutConstraint.activate([
            toolbar.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            toolbar.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            toolbar.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
            toolbar.heightAnchor.constraint(equalToConstant: 44),
            web.topAnchor.constraint(equalTo: toolbar.bottomAnchor),
            web.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
            web.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
            progress.topAnchor.constraint(equalTo: toolbar.bottomAnchor),
            progress.leadingAnchor.constraint(equalTo: web.leadingAnchor),
            progress.trailingAnchor.constraint(equalTo: web.trailingAnchor),
            errorPanel.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            errorPanel.centerYAnchor.constraint(equalTo: view.safeAreaLayoutGuide.centerYAnchor),
            errorPanel.leadingAnchor.constraint(greaterThanOrEqualTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 28),
            errorPanel.trailingAnchor.constraint(lessThanOrEqualTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -28),
            errorPanel.widthAnchor.constraint(lessThanOrEqualToConstant: 420)
        ])
        observations = [
            web.observe(\.estimatedProgress, options: [.new]) { [weak self] web, _ in
                self?.progress.progress = Float(web.estimatedProgress)
            },
            web.observe(\.canGoBack, options: [.new]) { [weak self] _, _ in self?.updateBackButton() }
        ]
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("--ui-offline") {
            showError("暂时连接不上，请检查网络后重试。账号和订单仍保存在服务器。")
            return
        }
        #endif
        openHome()
    }

    private func configureToolbar() {
        toolbar.tintColor = ink
        let appearance = UIToolbarAppearance()
        appearance.configureWithOpaqueBackground()
        appearance.backgroundColor = paper
        toolbar.standardAppearance = appearance
        toolbar.scrollEdgeAppearance = appearance
        backButton = UIBarButtonItem(image: UIImage(systemName: "chevron.left"), style: .plain,
                                     target: self, action: #selector(goBack))
        backButton.accessibilityLabel = "返回"
        backButton.accessibilityIdentifier = "native.back"
        let title = UILabel()
        title.text = "懒了蛙"
        title.font = .preferredFont(forTextStyle: .headline)
        title.textColor = ink
        let menu = UIMenu(children: [
            UIAction(title: "刷新页面", image: UIImage(systemName: "arrow.clockwise")) { [weak self] _ in self?.retry() },
            UIAction(title: "用 Safari 打开", image: UIImage(systemName: "safari")) { [weak self] _ in
                guard let self else { return }
                let url = AppPolicy.isTrusted(self.web.url) ? self.web.url! : AppPolicy.home
                UIApplication.shared.open(url)
            },
            UIAction(title: "关于测试版", image: UIImage(systemName: "info.circle")) { [weak self] _ in
                self?.message("懒了蛙 iOS 测试版", "0.1.0 · 与官网共用账号和订单，需要联网使用。后台订单推送尚未接入。")
            }
        ])
        let more = UIBarButtonItem(image: UIImage(systemName: "ellipsis.circle"), menu: menu)
        more.accessibilityLabel = "更多操作"
        toolbar.items = [backButton, .flexibleSpace(), UIBarButtonItem(customView: title), .flexibleSpace(), more]
    }

    private func configureErrorPanel() {
        errorPanel.axis = .vertical
        errorPanel.alignment = .center
        errorPanel.spacing = 20
        let frog = UIImageView(image: UIImage(named: "Frog"))
        frog.contentMode = .scaleAspectFit
        frog.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([frog.widthAnchor.constraint(equalToConstant: 120), frog.heightAnchor.constraint(equalToConstant: 120)])
        errorLabel.font = .preferredFont(forTextStyle: .body)
        errorLabel.textColor = ink
        errorLabel.numberOfLines = 0
        errorLabel.textAlignment = .center
        let button = UIButton(type: .system)
        var configuration = UIButton.Configuration.filled()
        configuration.title = "重新连接"
        configuration.baseBackgroundColor = UIColor(red: 84/255, green: 113/255, blue: 68/255, alpha: 1)
        configuration.cornerStyle = .medium
        button.configuration = configuration
        button.accessibilityIdentifier = "native.retry"
        button.addTarget(self, action: #selector(retry), for: .touchUpInside)
        [frog, errorLabel, button].forEach(errorPanel.addArrangedSubview)
        errorPanel.isHidden = true
    }

    @objc private func retry() {
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("--ui-tests") { openHome(); return }
        #endif
        web.load(URLRequest(url: AppPolicy.isTrusted(retryURL) ? retryURL : AppPolicy.home,
                            cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30))
    }

    private func openHome() {
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("--ui-tests") {
            // A simulated response gives Blob downloads the same HTTPS origin as
            // the real page; a local HTML string is not a network response.
            web.loadSimulatedRequest(URLRequest(url: AppPolicy.home), responseHTML: UITestFixture.html)
            return
        }
        #endif
        web.load(URLRequest(url: AppPolicy.home, timeoutInterval: 30))
    }

    @objc private func goBack() {
        guard !showingError else { openHome(); return }
        let script = """
        (() => { const d = document.querySelector('dialog[open]'); if (!d) return false;
        if (d.dispatchEvent(new Event('cancel', {cancelable:true}))) d.close(); return true; })()
        """
        web.evaluateJavaScript(script) { [weak self] result, _ in
            guard let self, (result as? Bool) != true else { return }
            if self.web.canGoBack { self.web.goBack() } else { self.openHome() }
        }
    }

    private func updateBackButton() {
        // Keep it available for HTML dialogs, including dialogs opened on the first page.
        backButton.isEnabled = true
    }

    private func showError(_ text: String) {
        showingError = true
        web.isHidden = true
        progress.isHidden = true
        errorLabel.text = text
        errorPanel.isHidden = false
        updateBackButton()
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        showingError = false
        web.isHidden = false
        errorPanel.isHidden = true
        progress.isHidden = false
        progress.progress = 0
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if !showingError { web.isHidden = false; errorPanel.isHidden = true }
        progress.isHidden = true
        updateBackButton()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        navigationFailed(error)
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { navigationFailed(error) }
    private func navigationFailed(_ error: Error) {
        guard (error as NSError).code != NSURLErrorCancelled else { return }
        showError("暂时连接不上，请检查网络和手机日期后重试。账号和订单仍保存在服务器。")
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { showError("页面暂时停止运行，点击重试重新打开。") }

    private func trusted(_ frame: WKFrameInfo) -> Bool {
        frame.isMainFrame && AppPolicy.isTrustedOrigin(scheme: frame.securityOrigin.protocol,
            host: frame.securityOrigin.host, port: frame.securityOrigin.port)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if trusted(action.sourceFrame), action.shouldPerformDownload || AppPolicy.isTrustedBlob(url) {
            guard AppPolicy.downloadable(url), activeDownload == nil, pendingFile == nil else {
                decisionHandler(.cancel); return
            }
            decisionHandler(.download); return
        }
        if trusted(action.sourceFrame), action.navigationType == .linkActivated,
           let image = AppPolicy.imageData(url) {
            decisionHandler(.cancel)
            prepareImage(image.data, mime: image.mime)
            return
        }
        if AppPolicy.isTrusted(url) {
            if action.targetFrame == nil {
                decisionHandler(.cancel); web.load(action.request); return
            }
            if action.targetFrame?.isMainFrame == true { retryURL = url }
            decisionHandler(.allow); return
        }
        decisionHandler(.cancel)
        if trusted(action.sourceFrame), AppPolicy.canOpenExternal(url, userClicked: action.navigationType == .linkActivated) {
            UIApplication.shared.open(url)
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        if response.isForMainFrame, let http = response.response as? HTTPURLResponse, http.statusCode >= 400 {
            decisionHandler(.cancel); showError("网站暂时无法打开，请稍后重试。"); return
        }
        if !response.canShowMIMEType {
            if let url = response.response.url, AppPolicy.downloadable(url),
               AppPolicy.fileDetails(mime: response.response.mimeType) != nil,
               activeDownload == nil, pendingFile == nil { decisionHandler(.download) }
            else { decisionHandler(.cancel) }
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        guard type == .camera, trusted(frame),
              AppPolicy.isTrustedOrigin(scheme: origin.protocol, host: origin.host, port: origin.port) else {
            decisionHandler(.deny); return
        }
        decisionHandler(.prompt)
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage text: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        guard trusted(frame), presentedViewController == nil else { completionHandler(); return }
        let alert = UIAlertController(title: "懒了蛙", message: text, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "知道了", style: .default) { _ in completionHandler() })
        present(alert, animated: true)
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage text: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        guard trusted(frame), presentedViewController == nil else { completionHandler(false); return }
        let alert = UIAlertController(title: "请确认", message: text, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "确认", style: .default) { _ in completionHandler(true) })
        present(alert, animated: true)
    }
    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        guard trusted(frame), presentedViewController == nil else { completionHandler(nil); return }
        let alert = UIAlertController(title: "懒了蛙", message: prompt, preferredStyle: .alert)
        alert.addTextField { $0.text = defaultText }
        alert.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in completionHandler(nil) })
        alert.addAction(UIAlertAction(title: "确认", style: .default) { [weak alert] _ in completionHandler(alert?.textFields?.first?.text) })
        present(alert, animated: true)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { start(download) }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { start(download) }
    private func start(_ download: WKDownload) {
        guard activeDownload == nil, pendingFile == nil else { download.cancel(nil); return }
        activeDownload = download
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
                  completionHandler: @escaping (URL?) -> Void) {
        guard download === activeDownload, let details = AppPolicy.fileDetails(mime: response.mimeType),
              response.expectedContentLength <= Int64(details.limit) else {
            completionHandler(nil); cleanupDownload(); message("无法保存", "仅支持大小合适的图片和个人记录文件。"); return
        }
        do {
            let url = try makeFileURL(name: details.name)
            downloadURL = url
            downloadLimit = details.limit
            downloadIsImage = details.image
            downloadObservation = download.progress.observe(\.completedUnitCount, options: [.new]) { [weak self, weak download] progress, _ in
                DispatchQueue.main.async {
                    guard let self, let download, download === self.activeDownload,
                          progress.completedUnitCount > Int64(self.downloadLimit) else { return }
                    download.cancel(nil)
                    self.cleanupDownload()
                    self.message("文件较大", "请使用浏览器保存此文件。")
                }
            }
            completionHandler(url)
        } catch { completionHandler(nil); cleanupDownload(); message("保存失败", "请检查手机存储空间后重试。") }
    }

    func download(_ download: WKDownload, willPerformHTTPRedirection response: HTTPURLResponse,
                  newRequest request: URLRequest, decisionHandler: @escaping (WKDownload.RedirectPolicy) -> Void) {
        decisionHandler(AppPolicy.isTrusted(request.url) ? .allow : .cancel)
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard download === activeDownload, let url = downloadURL else { return }
        let isImage = downloadIsImage, limit = downloadLimit
        downloadObservation = nil; activeDownload = nil; downloadURL = nil
        do {
            let bytes = try Data(contentsOf: url, options: .mappedIfSafe)
            guard !bytes.isEmpty, bytes.count <= limit else { throw FileError.invalid }
            if isImage {
                guard UIImage(data: bytes) != nil else { throw FileError.invalid }
            } else { _ = try JSONSerialization.jsonObject(with: bytes) }
            offerSave(url, image: isImage)
        } catch { removeFile(url); message("文件无法保存", "请重新打开图片或再次导出。") }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        guard download === activeDownload else { return }
        cleanupDownload()
        message("保存失败", "请检查网络后重试。")
    }

    private enum FileError: Error { case invalid }
    private func makeFileURL(name: String) throws -> URL {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("lanlewa-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        return directory.appendingPathComponent(name)
    }
    private func removeFile(_ url: URL) {
        let directory = url.deletingLastPathComponent()
        guard directory.deletingLastPathComponent().standardizedFileURL == FileManager.default.temporaryDirectory.standardizedFileURL,
              directory.lastPathComponent.hasPrefix("lanlewa-") else { return }
        try? FileManager.default.removeItem(at: directory)
    }
    private func cleanupDownload() {
        downloadObservation = nil; activeDownload = nil
        if let url = downloadURL { removeFile(url) }
        downloadURL = nil
    }
    private func clearPendingFile() { if let url = pendingFile { removeFile(url) }; pendingFile = nil }

    private func prepareImage(_ data: Data, mime: String) {
        guard pendingFile == nil, activeDownload == nil, let details = AppPolicy.fileDetails(mime: mime), UIImage(data: data) != nil else { return }
        do {
            let url = try makeFileURL(name: details.name)
            do { try data.write(to: url, options: .atomic) } catch { removeFile(url); throw error }
            offerSave(url, image: true)
        } catch { message("保存失败", "请检查手机存储空间后重试。") }
    }

    private func offerSave(_ url: URL, image: Bool) {
        guard presentedViewController == nil else { removeFile(url); return }
        pendingFile = url
        let alert = UIAlertController(title: image ? "保存图片" : "保存文件",
            message: image ? "保存到相册后，可在微信扫一扫中选择。" : "个人记录已准备好，请选择保存方式。", preferredStyle: .alert)
        if image { alert.addAction(UIAlertAction(title: "保存到相册", style: .default) { [weak self] _ in self?.saveToPhotos(url) }) }
        alert.addAction(UIAlertAction(title: "存储到文件", style: .default) { [weak self] _ in
            guard let self else { return }
            let picker = UIDocumentPickerViewController(forExporting: [url], asCopy: true)
            picker.delegate = self
            self.present(picker, animated: true)
        })
        alert.addAction(UIAlertAction(title: "分享", style: .default) { [weak self] _ in
            guard let self else { return }
            let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
            sheet.popoverPresentationController?.sourceView = self.toolbar
            sheet.popoverPresentationController?.sourceRect = self.toolbar.bounds
            sheet.completionWithItemsHandler = { [weak self] _, _, _, _ in self?.clearPendingFile() }
            self.present(sheet, animated: true)
        })
        alert.addAction(UIAlertAction(title: "取消", style: .cancel) { [weak self] _ in self?.clearPendingFile() })
        present(alert, animated: true)
    }

    private func saveToPhotos(_ url: URL) {
        PHPhotoLibrary.requestAuthorization(for: .addOnly) { [weak self] status in
            guard status == .authorized || status == .limited else {
                DispatchQueue.main.async { self?.clearPendingFile(); self?.message("未允许保存照片", "可在系统设置中开启照片添加权限，或重新选择存储到文件。") }
                return
            }
            PHPhotoLibrary.shared().performChanges({ PHAssetChangeRequest.creationRequestForAssetFromImage(atFileURL: url) }) { success, _ in
                DispatchQueue.main.async {
                    self?.clearPendingFile()
                    self?.message(success ? "已保存到相册" : "保存失败", success ? "可在微信扫一扫中从相册选择。" : "请检查手机存储空间后重试。")
                }
            }
        }
    }
    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { clearPendingFile() }
    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) { clearPendingFile() }

    private func message(_ title: String, _ text: String) {
        guard presentedViewController == nil else { return }
        let alert = UIAlertController(title: title, message: text, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "知道了", style: .default))
        present(alert, animated: true)
    }
}

import { abilityAccessCtrl, common } from '@kit.AbilityKit';
import { webview } from '@kit.ArkWeb';
import { HOME_URL, isTrustedUrl, isExternalLink, isImageDataUrl, isAllowedDownloadUrl } from '../security/AppPolicy';
import { Downloads, SavedDownload } from '../services/Downloads';

@Entry
@Component
struct Index {
  private controller: webview.WebviewController = new webview.WebviewController();
  private downloads: Downloads | undefined = undefined;
  private pending: SavedDownload | undefined = undefined;
  private askingCamera: boolean = false;
  private backBusy: boolean = false;
  @State private failed: boolean = false;
  @State private progress: number = 0;
  @State private showSave: boolean = false;
  @State private isImage: boolean = false;
  @State private saving: boolean = false;

  private context(): common.UIAbilityContext {
    return this.getUIContext().getHostContext() as common.UIAbilityContext;
  }

  aboutToAppear(): void {
    webview.WebviewController.setWebDebuggingAccess(false);
    webview.WebCookieManager.putAcceptCookieEnabled(true);
    webview.WebCookieManager.putAcceptThirdPartyCookieEnabled(false);
    this.downloads = new Downloads(this.context(), () => this.trustedPage(), (file: SavedDownload) => {
      this.pending = file;
      this.isImage = file.extension !== 'json';
      this.showSave = true;
    }, (message: string) => this.toast(message));
  }

  aboutToDisappear(): void {
    this.downloads?.dispose();
    webview.WebCookieManager.saveCookieAsync().catch(() => {});
  }

  private toast(message: string): void {
    this.getUIContext().getPromptAction().showToast({ message: message, duration: 2500 });
  }

  private trustedPage(): boolean {
    try { return isTrustedUrl(this.controller.getUrl()); } catch (_) { return false; }
  }

  private async openExternal(url: string): Promise<void> {
    if (!isExternalLink(url)) { this.toast('暂不支持打开这个链接。'); return; }
    try { await this.context().openLink(url); } catch (_) { this.toast('手机上没有可打开此链接的应用。'); }
  }

  private intercept(request: WebResourceRequest): boolean {
    const url: string = request.getRequestUrl();
    if (isTrustedUrl(url)) { return false; }
    if (request.isMainFrame() && this.trustedPage() &&
      (isImageDataUrl(url) || (url.startsWith('blob:') && isAllowedDownloadUrl(url)))) {
      try { this.controller.startDownload(url); } catch (_) { this.toast('图片暂时无法保存，请重试。'); }
      return true;
    }
    if (request.isMainFrame() && request.isRequestGesture() && this.trustedPage() && isExternalLink(url)) {
      this.openExternal(url);
    }
    return true;
  }

  private async camera(request: PermissionRequest): Promise<void> {
    const resources: Array<string> = request.getAccessibleResource();
    if (this.askingCamera || !this.trustedPage() || !isTrustedUrl(request.getOrigin()) ||
      resources.indexOf(ProtectedResourceType.VIDEO_CAPTURE) < 0) {
      request.deny();
      return;
    }
    this.askingCamera = true;
    try {
      const result = await abilityAccessCtrl.createAtManager().requestPermissionsFromUser(this.context(),
        ['ohos.permission.CAMERA']);
      if (result.authResults.length === 1 && result.authResults[0] === 0 && this.trustedPage() &&
        isTrustedUrl(request.getOrigin())) {
        request.grant([ProtectedResourceType.VIDEO_CAPTURE]);
      } else {
        request.deny();
        this.toast('未启用相机，你仍可选择已有图片。');
      }
    } catch (_) {
      request.deny();
      this.toast('相机未能开启，请使用选择图片。');
    } finally {
      this.askingCamera = false;
    }
  }

  onBackPress(): boolean {
    if (!this.backBusy) { this.goBack(); }
    return true;
  }

  private async goBack(): Promise<void> {
    if (this.saving) { return; }
    if (this.showSave) { this.cancelSave(); return; }
    this.backBusy = true;
    try {
      if (this.trustedPage()) {
        const closed: string = await this.controller.runJavaScript(
          "(() => { const d = document.querySelector('dialog[open]'); if (!d) return false; d.close(); return true; })()");
        if (closed === 'true') { return; }
      }
      if (this.controller.accessBackward()) { this.controller.backward(); }
      else { await this.context().moveAbilityToBackground(); }
    } catch (_) {
      await this.context().moveAbilityToBackground();
    } finally {
      this.backBusy = false;
    }
  }

  private retry(): void {
    this.failed = false;
    this.progress = 0;
    try { this.controller.loadUrl(HOME_URL); } catch (_) { this.failed = true; }
  }

  private cancelSave(): void {
    if (this.saving) { return; }
    if (this.pending) { this.downloads?.discard(this.pending); }
    this.pending = undefined;
    this.showSave = false;
  }

  private async save(toPhotos: boolean): Promise<void> {
    if (this.saving || !this.pending || !this.downloads) { return; }
    this.saving = true;
    try {
      const saved: boolean = await this.downloads.save(this.pending, toPhotos);
      if (saved) {
        this.pending = undefined;
        this.showSave = false;
        this.toast(toPhotos ? '图片已保存到相册。' : '文件已保存。');
      }
    } catch (_) {
      this.toast('未保存。可以重试，或选择“保存到文件”。');
    } finally {
      this.saving = false;
    }
  }

  build() {
    Column() {
      Row({ space: 8 }) {
        Button('返回').fontSize(15).fontColor('#315B31').backgroundColor('#FFF9E8')
          .height(40).onClick(() => { this.goBack(); })
        Image($r('app.media.app_icon')).width(28).height(28).borderRadius(8)
        Text('懒了蛙').fontSize(18).fontWeight(FontWeight.Bold).fontColor('#233D28').layoutWeight(1)
        Button('刷新').fontSize(15).fontColor('#315B31').backgroundColor('#FFF9E8')
          .height(40).onClick(() => {
            this.failed = false;
            try { this.controller.refresh(); } catch (_) { this.retry(); }
          })
      }.height(52).width('100%').padding({ left: 8, right: 8 })
      Progress({ value: this.progress, total: 100, type: ProgressType.Linear })
        .color('#759345').backgroundColor('#FFF9E8').height(2)
        .opacity(this.progress > 0 && this.progress < 100 ? 1 : 0)
      Stack() {
        Web({ src: HOME_URL, controller: this.controller })
          .width('100%').height('100%')
          .backgroundColor('#FFF9E8')
          .javaScriptAccess(true).domStorageAccess(true).databaseAccess(false)
          .fileAccess(false).mixedMode(MixedMode.None).geolocationAccess(false)
          .onControllerAttached(() => { this.downloads?.attach(this.controller); })
          .onLoadIntercept((event) => event ? this.intercept(event.data) : true)
          .onPermissionRequest((event) => { if (event) { this.camera(event.request); } })
          .onShowFileSelector((event) => {
            if (event && !this.trustedPage()) { event.result.handleFileList([]); return true; }
            return false;
          })
          .onSslErrorEventReceive((event) => { event?.handler.handleCancel(); this.failed = true; })
          .onPageBegin(() => { this.progress = 5; this.failed = false; })
          .onPageEnd(() => {
            this.progress = 100;
            webview.WebCookieManager.saveCookieAsync().catch(() => {});
          })
          .onProgressChange((event) => { if (event) { this.progress = event.newProgress; } })
          .onErrorReceive((event) => {
            if (event?.request.isMainFrame()) { this.failed = true; this.progress = 100; }
          })
          .onHttpErrorReceive((event) => {
            if (event?.request.isMainFrame() && event.response.getResponseCode() >= 400) {
              this.failed = true;
            }
          })
          .onAlert((event) => {
            if (!event) { return false; }
            this.getUIContext().showAlertDialog({ title: '懒了蛙', message: event.message.substring(0, 4096),
              confirm: { value: '知道了', action: () => event.result.handleConfirm() },
              cancel: () => event.result.handleCancel(), autoCancel: false });
            return true;
          })
          .onConfirm((event) => {
            if (!event) { return false; }
            this.getUIContext().showAlertDialog({ title: '请确认', message: event.message.substring(0, 4096),
              primaryButton: { value: '取消', action: () => event.result.handleCancel() },
              secondaryButton: { value: '确认', action: () => event.result.handleConfirm() },
              cancel: () => event.result.handleCancel(), autoCancel: false });
            return true;
          })
        if (this.failed) {
          Column({ space: 18 }) {
            Image($r('app.media.app_icon')).width(84).height(84).borderRadius(24)
            Text('暂时连不上懒了蛙').fontSize(22).fontWeight(FontWeight.Bold).fontColor('#233D28')
            Text('请检查网络连接后重试').fontSize(16).fontColor('#697564')
            Button('重新连接').backgroundColor('#315B31').fontColor(Color.White).onClick(() => this.retry())
            Button('在浏览器打开').fontColor('#315B31').backgroundColor('#F1EBD8')
              .onClick(() => { this.openExternal(HOME_URL); })
          }.width('100%').height('100%').justifyContent(FlexAlign.Center).backgroundColor('#FFF9E8')
        }
        if (this.showSave) {
          Column({ space: 16 }) {
            Text(this.isImage ? '保存收款码' : '导出个人记录').fontSize(22).fontWeight(FontWeight.Bold)
              .fontColor('#233D28')
            Text(this.isImage ? '保存后可到微信扫一扫，从相册选择。' : '选择保存位置，文件仅包含当前身份可见的记录。')
              .fontSize(16).fontColor('#697564').textAlign(TextAlign.Center)
            if (this.isImage) {
              Button('保存到相册').backgroundColor('#315B31').fontColor(Color.White)
                .enabled(!this.saving).onClick(() => { this.save(true); })
            }
            Button('保存到文件').backgroundColor('#315B31').fontColor(Color.White)
              .enabled(!this.saving).onClick(() => { this.save(false); })
            Button('取消').fontColor('#315B31').backgroundColor('#F1EBD8')
              .enabled(!this.saving).onClick(() => this.cancelSave())
          }.padding(28).width('100%').height('100%').justifyContent(FlexAlign.Center).backgroundColor('#FFF9E8')
        }
      }.layoutWeight(1).width('100%')
    }.width('100%').height('100%').backgroundColor('#FFF9E8')
  }
}

import { common } from '@kit.AbilityKit';
import { webview } from '@kit.ArkWeb';
import { fileIo as fs, fileUri, picker } from '@kit.CoreFileKit';
import { image } from '@kit.ImageKit';
import { photoAccessHelper } from '@kit.MediaLibraryKit';
import {
  downloadExtension, downloadLimit, isAllowedDownloadUrl, isAllowedSize, validImageDimensions, hasImageSignature
} from '../security/AppPolicy';

export class SavedDownload {
  path: string;
  extension: string;

  constructor(path: string, extension: string) {
    this.path = path;
    this.extension = extension;
  }
}

export class Downloads {
  private context: common.UIAbilityContext;
  private trustedPage: () => boolean;
  private ready: (file: SavedDownload) => void;
  private notify: (message: string) => void;
  private activeId: string = '';
  private activePath: string = '';
  private activeExtension: string = '';
  private activeItem: webview.WebDownloadItem | undefined = undefined;
  private validating: boolean = false;
  private pendingPath: string = '';
  // Keep the delegate alive for the lifetime of the controller.
  private delegate: webview.WebDownloadDelegate = new webview.WebDownloadDelegate();

  constructor(context: common.UIAbilityContext, trustedPage: () => boolean,
    ready: (file: SavedDownload) => void, notify: (message: string) => void) {
    this.context = context;
    this.trustedPage = trustedPage;
    this.ready = ready;
    this.notify = notify;
  }

  attach(controller: webview.WebviewController): void {
    this.delegate.onBeforeDownload((item: webview.WebDownloadItem) => {
      const extension: string = downloadExtension(item.getMimeType());
      if (this.activeId !== '' || this.pendingPath !== '' || !this.trustedPage() ||
        !isAllowedDownloadUrl(item.getUrl()) || extension === '' ||
        item.getTotalBytes() > downloadLimit(extension)) {
        item.cancel();
        this.notify('文件无法保存，请先完成当前操作；仅支持收款码图片和 JSON 记录。');
        return;
      }
      this.activeId = item.getGuid();
      this.activeExtension = extension;
      this.activePath = `${this.context.cacheDir}/lanlewa-download-${Date.now()}.${extension}`;
      this.activeItem = item;
      try {
        item.start(this.activePath);
      } catch (_) {
        this.fail('下载未能开始，请重试。');
      }
    });
    this.delegate.onDownloadUpdated((item: webview.WebDownloadItem) => {
      if (item.getGuid() !== this.activeId) { return; }
      if (!isAllowedDownloadUrl(item.getUrl()) || !this.trustedPage() ||
        item.getReceivedBytes() > downloadLimit(this.activeExtension) ||
        item.getTotalBytes() > downloadLimit(this.activeExtension)) {
        this.fail('下载已停止：文件超出大小限制或来源已变化。');
      }
    });
    this.delegate.onDownloadFailed((item: webview.WebDownloadItem) => {
      if (item.getGuid() === this.activeId) { this.fail('下载失败，请检查网络后重试。'); }
    });
    this.delegate.onDownloadFinish((item: webview.WebDownloadItem) => {
      if (item.getGuid() === this.activeId && !this.validating) { this.finish(item); }
    });
    controller.setDownloadDelegate(this.delegate);
  }

  private async finish(item: webview.WebDownloadItem): Promise<void> {
    this.validating = true;
    const id: string = this.activeId;
    const path: string = this.activePath;
    const extension: string = this.activeExtension;
    try {
      if (!this.trustedPage() || !isAllowedDownloadUrl(item.getUrl()) ||
        !isAllowedSize(fs.statSync(path).size, extension)) {
        throw new Error('Invalid download');
      }
      if (extension === 'json') {
        JSON.parse(fs.readTextSync(path));
      } else {
        const header: Uint8Array = new Uint8Array(12);
        const input: fs.File = fs.openSync(path, fs.OpenMode.READ_ONLY);
        let read: number = 0;
        try {
          read = fs.readSync(input.fd, header.buffer);
        } finally {
          fs.closeSync(input);
        }
        if (!hasImageSignature(header.slice(0, read), extension)) {
          throw new Error('Image content does not match MIME type');
        }
        const source: image.ImageSource = image.createImageSource(path);
        try {
          const info: image.ImageInfo = await source.getImageInfo();
          if (!validImageDimensions(info.size.width, info.size.height)) {
            throw new Error('Invalid image dimensions');
          }
        } finally {
          await source.release();
        }
      }
      if (id !== this.activeId) { return; }
      this.pendingPath = path;
      this.resetActive();
      this.ready(new SavedDownload(path, extension));
    } catch (_) {
      if (id === this.activeId) { this.fail('文件内容无效或过大，未保存。'); }
    }
  }

  async save(file: SavedDownload, toPhotos: boolean): Promise<boolean> {
    if (file.path !== this.pendingPath || !isAllowedSize(fs.statSync(file.path).size, file.extension)) {
      throw new Error('No pending file');
    }
    let destinations: Array<string> = [];
    if (toPhotos && file.extension !== 'json') {
      const helper: photoAccessHelper.PhotoAccessHelper = photoAccessHelper.getPhotoAccessHelper(this.context);
      const config: photoAccessHelper.PhotoCreationConfig = {
        title: '懒了蛙收款码', fileNameExtension: file.extension, photoType: photoAccessHelper.PhotoType.IMAGE
      };
      try {
        destinations = await helper.showAssetsCreationDialog([fileUri.getUriFromPath(file.path)], [config]);
      } finally {
        await helper.release();
      }
    } else {
      const options: picker.DocumentSaveOptions = new picker.DocumentSaveOptions();
      options.newFileNames = [file.extension === 'json' ? 'lanlewa-records.json' : `lanlewa-payment.${file.extension}`];
      const documentPicker: picker.DocumentViewPicker = new picker.DocumentViewPicker(this.context);
      destinations = await documentPicker.save(options);
    }
    if (destinations.length === 0) { return false; }
    const target: fs.File = fs.openSync(destinations[0], fs.OpenMode.WRITE_ONLY | fs.OpenMode.TRUNC);
    try {
      fs.copyFileSync(file.path, target.fd);
    } finally {
      fs.closeSync(target);
    }
    this.discard(file);
    return true;
  }

  discard(file: SavedDownload): void {
    if (file.path === this.pendingPath) {
      this.removeOwnedFile(this.pendingPath);
      this.pendingPath = '';
    }
  }

  dispose(): void {
    const item: webview.WebDownloadItem | undefined = this.activeItem;
    const path: string = this.activePath;
    this.resetActive();
    if (item) { try { item.cancel(); } catch (_) {} }
    this.removeOwnedFile(path);
    this.removeOwnedFile(this.pendingPath);
    this.pendingPath = '';
  }

  private fail(message: string): void {
    const item: webview.WebDownloadItem | undefined = this.activeItem;
    const path: string = this.activePath;
    this.resetActive();
    if (item) { try { item.cancel(); } catch (_) {} }
    this.removeOwnedFile(path);
    this.notify(message);
  }

  private resetActive(): void {
    this.activeId = '';
    this.activePath = '';
    this.activeExtension = '';
    this.activeItem = undefined;
    this.validating = false;
  }

  private removeOwnedFile(path: string): void {
    if (path.startsWith(`${this.context.cacheDir}/lanlewa-download-`)) {
      try { fs.unlinkSync(path); } catch (_) {}
    }
  }
}

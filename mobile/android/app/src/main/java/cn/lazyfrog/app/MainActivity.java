package cn.lazyfrog.app;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;
import android.window.OnBackInvokedDispatcher;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private static final int PICK_IMAGE = 101, SAVE_DOCUMENT = 102, CAMERA_PERMISSION = 103;
    private static final int PAPER = Color.rgb(248, 245, 237), INK = Color.rgb(55, 50, 43);
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private FrameLayout root;
    private WebView web;
    private ProgressBar progress;
    private LinearLayout errorPanel;
    private TextView errorText;
    private String retryUrl = AppPolicy.HOME;
    private boolean pageFailed;
    private ValueCallback<Uri[]> fileCallback;
    private PermissionRequest cameraRequest;
    private byte[] pendingDocument;
    private boolean exportInProgress;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        root = new FrameLayout(this);
        root.setBackgroundColor(PAPER);
        setContentView(root);
        configureInsets();
        createWebView();
        createErrorPanel();
        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        root.addView(progress, new FrameLayout.LayoutParams(-1, dp(3), Gravity.TOP));
        if (Build.VERSION.SDK_INT >= 33)
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::navigateBack);
        if (state == null || web.restoreState(state) == null || !AppPolicy.isTrusted(web.getUrl()))
            web.loadUrl(AppPolicy.HOME);
    }

    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }

    private void configureInsets() {
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets safe = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                Insets keyboard = insets.getInsets(WindowInsets.Type.ime());
                view.setPadding(safe.left, safe.top, safe.right, Math.max(safe.bottom, keyboard.bottom));
                return insets;
            });
            WindowInsetsController controller = getWindow().getInsetsController();
            if (controller != null) controller.setSystemBarsAppearance(
                WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS,
                WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS);
        } else {
            root.setFitsSystemWindows(true);
        }
    }

    private boolean trustedPage() { return web != null && AppPolicy.isTrusted(web.getUrl()); }

    private void createWebView() {
        web = new WebView(this);
        web.setBackgroundColor(PAPER);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true); // The system image picker supplies content:// URIs.
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSafeBrowsingEnabled(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setUserAgentString(settings.getUserAgentString() + " LanlewaAndroid/0.1.0");
        WebView.setWebContentsDebuggingEnabled((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (AppPolicy.isTrusted(url)) return false;
                if (request.isForMainFrame() && trustedPage()) {
                    if (AppPolicy.imageMime(url) != null && request.hasGesture()) {
                        confirmImageSave(url); return true;
                    }
                    // The website's only blob navigation is its personal JSON export.
                    if (url.startsWith("blob:https://lazyfrog.cn/")) { exportRecords(); return true; }
                }
                if (request.isForMainFrame() && AppPolicy.canOpenExternal(url, request.hasGesture())) openExternal(url);
                return true;
            }
            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
                if (!AppPolicy.isTrusted(url)) { view.stopLoading(); showError("无法打开此页面，请重新进入懒了蛙。"); return; }
                retryUrl = url;
                pageFailed = false;
                errorPanel.setVisibility(View.GONE);
                view.setVisibility(View.VISIBLE);
                progress.setVisibility(View.VISIBLE);
                cancelCameraRequest();
            }
            @Override public void onPageFinished(WebView view, String url) {
                progress.setVisibility(View.GONE);
                CookieManager.getInstance().flush();
                if (!pageFailed) errorPanel.setVisibility(View.GONE);
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) showError("暂时连接不上，请检查网络后重试。账号和订单仍保存在服务器。");
            }
            @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (request.isForMainFrame()) showError("网站暂时无法打开，请稍后重试。");
            }
            @Override public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                handler.cancel();
                showError("无法建立安全连接，请检查手机日期、网络，或稍后重试。");
            }
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                cancelCameraRequest();
                root.removeView(view);
                view.destroy();
                web = null;
                showError("页面暂时停止运行，点击重试重新打开。");
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onProgressChanged(WebView view, int value) {
                if (progress != null) { progress.setProgress(value); progress.setVisibility(value < 100 && !pageFailed ? View.VISIBLE : View.GONE); }
            }
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                if (!trustedPage()) { finishImageSelection(null); return true; }
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("image/*");
                intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                try { startActivityForResult(intent, PICK_IMAGE); }
                catch (ActivityNotFoundException error) { finishImageSelection(null); toast("未找到系统图片选择器"); }
                return true;
            }
            @Override public void onPermissionRequest(PermissionRequest request) {
                runOnUiThread(() -> {
                    cancelCameraRequest();
                    if (!trustedPage() || !AppPolicy.isTrusted(request.getOrigin().toString())
                        || !Arrays.asList(request.getResources()).contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) {
                        request.deny(); return;
                    }
                    cameraRequest = request;
                    if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) grantCamera();
                    else requestPermissions(new String[] { Manifest.permission.CAMERA }, CAMERA_PERMISSION);
                });
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest request) {
                if (cameraRequest == request) cameraRequest = null;
            }
        });
        web.setDownloadListener((url, userAgent, disposition, mime, length) -> {
            if (!trustedPage()) return;
            if (AppPolicy.imageMime(url) != null) confirmImageSave(url);
            else if (url.startsWith("blob:https://lazyfrog.cn/") && "application/json".equals(mime)) exportRecords();
            else toast("暂不支持此类文件，请在浏览器中下载");
        });
        web.setOnLongClickListener(view -> {
            WebView.HitTestResult hit = web.getHitTestResult();
            if (trustedPage() && hit != null && AppPolicy.imageMime(hit.getExtra()) != null) {
                confirmImageSave(hit.getExtra()); return true;
            }
            return false;
        });
        root.addView(web, 0, new FrameLayout.LayoutParams(-1, -1));
    }

    private void createErrorPanel() {
        errorPanel = new LinearLayout(this);
        errorPanel.setOrientation(LinearLayout.VERTICAL);
        errorPanel.setGravity(Gravity.CENTER);
        errorPanel.setPadding(dp(28), dp(24), dp(28), dp(24));
        errorPanel.setBackgroundColor(PAPER);
        ImageView frog = new ImageView(this);
        frog.setImageResource(R.drawable.frog);
        errorPanel.addView(frog, new LinearLayout.LayoutParams(dp(140), dp(140)));
        TextView title = new TextView(this);
        title.setText("懒了蛙"); title.setTextSize(26); title.setTextColor(INK); title.setGravity(Gravity.CENTER);
        errorPanel.addView(title);
        errorText = new TextView(this);
        errorText.setTextSize(16); errorText.setTextColor(INK); errorText.setGravity(Gravity.CENTER);
        errorText.setPadding(0, dp(16), 0, dp(24));
        errorPanel.addView(errorText);
        Button retry = new Button(this);
        retry.setText("重新连接");
        retry.setOnClickListener(view -> {
            if (web == null) createWebView();
            web.loadUrl(AppPolicy.isTrusted(retryUrl) ? retryUrl : AppPolicy.HOME);
        });
        errorPanel.addView(retry);
        Button browser = new Button(this);
        browser.setText("用浏览器打开");
        browser.setOnClickListener(view -> openExternal(AppPolicy.HOME));
        errorPanel.addView(browser);
        errorPanel.setVisibility(View.GONE);
        root.addView(errorPanel, new FrameLayout.LayoutParams(-1, -1));
    }

    private void showError(String message) {
        pageFailed = true;
        if (web != null) web.setVisibility(View.INVISIBLE);
        errorText.setText(message);
        errorPanel.setVisibility(View.VISIBLE);
        if (progress != null) progress.setVisibility(View.GONE);
    }

    private void openExternal(String url) {
        try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE)); }
        catch (ActivityNotFoundException error) { toast("手机上没有可以打开此链接的应用"); }
    }

    private void cancelCameraRequest() {
        if (cameraRequest != null) { cameraRequest.deny(); cameraRequest = null; }
    }

    private void grantCamera() {
        if (cameraRequest == null) return;
        if (trustedPage() && AppPolicy.isTrusted(cameraRequest.getOrigin().toString()))
            cameraRequest.grant(new String[] { PermissionRequest.RESOURCE_VIDEO_CAPTURE });
        else cameraRequest.deny();
        cameraRequest = null;
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code != CAMERA_PERMISSION) return;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) grantCamera();
        else { cancelCameraRequest(); toast("未开启相机权限，仍可选择上传照片"); }
    }

    private void finishImageSelection(Uri[] result) {
        if (fileCallback != null) { fileCallback.onReceiveValue(result); fileCallback = null; }
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code == PICK_IMAGE) {
            Uri[] uris = WebChromeClient.FileChooserParams.parseResult(result, data);
            if (!trustedPage() || (uris != null && Arrays.stream(uris).anyMatch(uri -> !"content".equals(uri.getScheme())))) uris = null;
            finishImageSelection(uris);
        } else if (code == SAVE_DOCUMENT) {
            byte[] bytes = pendingDocument;
            pendingDocument = null;
            if (result != RESULT_OK || data == null || data.getData() == null || bytes == null) return;
            Uri uri = data.getData();
            if (!"content".equals(uri.getScheme())) return;
            worker.execute(() -> {
                try (OutputStream stream = getContentResolver().openOutputStream(uri, "wt")) {
                    if (stream == null) throw new IllegalStateException("No output stream");
                    stream.write(bytes);
                    runOnUiThread(() -> toast("文件已保存"));
                } catch (Exception error) { runOnUiThread(() -> toast("保存失败，请重试")); }
            });
        }
    }

    private void confirmImageSave(String dataUrl) {
        String mime = AppPolicy.imageMime(dataUrl);
        if (mime == null) return;
        new AlertDialog.Builder(this).setTitle("保存图片")
            .setMessage(Build.VERSION.SDK_INT >= 29 ? "保存到手机相册后，可在微信扫一扫中选择。" : "选择图片的保存位置。")
            .setNegativeButton("取消", null).setPositiveButton("保存", (dialog, which) -> {
                try {
                    byte[] bytes = Base64.decode(dataUrl.substring(dataUrl.indexOf(',') + 1), Base64.DEFAULT);
                    if (bytes.length == 0 || bytes.length > AppPolicy.MAX_IMAGE_BYTES) throw new IllegalArgumentException();
                    String extension = mime.equals("image/jpeg") ? "jpg" : mime.equals("image/webp") ? "webp" : "png";
                    String name = "lanlewa-" + System.currentTimeMillis() + "." + extension;
                    if (Build.VERSION.SDK_INT >= 29) saveToGallery(bytes, mime, name);
                    else saveDocument(bytes, mime, name);
                } catch (IllegalArgumentException error) { toast("图片无法保存，请重新打开后重试"); }
            }).show();
    }

    private void saveToGallery(byte[] bytes, String mime, String name) {
        worker.execute(() -> {
            Uri uri = null;
            try {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Images.Media.DISPLAY_NAME, name);
                values.put(MediaStore.Images.Media.MIME_TYPE, mime);
                values.put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/Lanlewa");
                values.put(MediaStore.Images.Media.IS_PENDING, 1);
                uri = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
                if (uri == null) throw new IllegalStateException("No media URI");
                try (OutputStream stream = getContentResolver().openOutputStream(uri)) {
                    if (stream == null) throw new IllegalStateException("No output stream");
                    stream.write(bytes);
                }
                values.clear(); values.put(MediaStore.Images.Media.IS_PENDING, 0);
                getContentResolver().update(uri, values, null, null);
                runOnUiThread(() -> toast("图片已保存到相册"));
            } catch (Exception error) {
                if (uri != null) { try { getContentResolver().delete(uri, null, null); } catch (Exception ignored) { } }
                runOnUiThread(() -> toast("图片保存失败，请检查手机存储空间后重试"));
            }
        });
    }

    private void saveDocument(byte[] bytes, String mime, String name) {
        if (isFinishing() || isDestroyed()) return;
        if (pendingDocument != null) { toast("请先完成上一次保存"); return; }
        pendingDocument = bytes;
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(mime).putExtra(Intent.EXTRA_TITLE, name);
        try { startActivityForResult(intent, SAVE_DOCUMENT); }
        catch (ActivityNotFoundException error) { pendingDocument = null; toast("未找到系统文件保存工具"); }
    }

    private void exportRecords() {
        if (exportInProgress) return;
        exportInProgress = true;
        String cookies = CookieManager.getInstance().getCookie(AppPolicy.HOME);
        worker.execute(() -> {
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL(AppPolicy.HOME + "api/export").openConnection();
                connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(15000); connection.setReadTimeout(30000);
                connection.setRequestProperty("Accept", "application/json");
                if (cookies != null) connection.setRequestProperty("Cookie", cookies);
                if (connection.getResponseCode() != 200) throw new IllegalStateException("Export unavailable");
                ByteArrayOutputStream output = new ByteArrayOutputStream();
                try (InputStream input = connection.getInputStream()) {
                    byte[] buffer = new byte[8192]; int count;
                    while ((count = input.read(buffer)) != -1) {
                        if (output.size() + count > AppPolicy.MAX_EXPORT_BYTES) throw new IllegalStateException("Export too large");
                        output.write(buffer, 0, count);
                    }
                }
                // The existing endpoint returns {data: "<JSON text>"}.
                String records = new JSONObject(output.toString("UTF-8")).getString("data");
                new JSONObject(records); // Refuse to save a non-JSON error page.
                byte[] bytes = records.getBytes(StandardCharsets.UTF_8);
                runOnUiThread(() -> { exportInProgress = false; saveDocument(bytes, "application/json", "lanlewa-records.json"); });
            } catch (Exception error) {
                runOnUiThread(() -> { exportInProgress = false; toast("导出失败，请确认已登录并检查网络"); });
            } finally { if (connection != null) connection.disconnect(); }
        });
    }

    private void navigateBack() {
        if (web == null || pageFailed) { moveTaskToBack(true); return; }
        web.evaluateJavascript("(function(){var d=document.querySelector('dialog[open]');if(!d)return false;"
            + "if(d.dispatchEvent(new Event('cancel',{cancelable:true})))d.close();return true;})()", result -> {
                if (web == null || isDestroyed() || "true".equals(result)) return;
                if (web.canGoBack()) web.goBack(); else moveTaskToBack(true);
            });
    }

    @Override public void onBackPressed() { navigateBack(); }
    @Override protected void onSaveInstanceState(Bundle state) {
        if (web != null) web.saveState(state);
        super.onSaveInstanceState(state);
    }
    @Override protected void onResume() { super.onResume(); if (web != null) web.onResume(); }
    @Override protected void onPause() {
        CookieManager.getInstance().flush();
        if (web != null) web.onPause();
        super.onPause();
    }
    @Override protected void onDestroy() {
        cancelCameraRequest(); finishImageSelection(null); pendingDocument = null;
        if (web != null) { root.removeView(web); web.destroy(); web = null; }
        worker.shutdown();
        super.onDestroy();
    }
    private void toast(String message) {
        if (!isFinishing() && !isDestroyed()) Toast.makeText(this, message, Toast.LENGTH_SHORT).show();
    }
}

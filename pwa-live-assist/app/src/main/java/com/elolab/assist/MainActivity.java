package com.elolab.assist;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.DialogInterface;
import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.provider.Settings;
import android.text.TextUtils;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

/**
 * ELO LAB 赛前预测（单页）：内嵌本地 pre.html。
 * 自动采集完成后通过 intent 传入 roster_hash，加载 赛前预测 页并填入双方 10 名选手。
 */
public class MainActivity extends Activity {
    private static final String PWA_PKG = "com.pwrd.steam.esports";
    private WebView webView;

    /** 页面里的「去观将台采集」按钮调用：切回完美世界电竞 */
    private class AndroidBridge {
        @JavascriptInterface
        public void openArena() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    Intent launch = getPackageManager().getLaunchIntentForPackage(PWA_PKG);
                    if (launch != null) {
                        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(launch);
                    } else {
                        Toast.makeText(getApplicationContext(), "未找到完美世界电竞 App", Toast.LENGTH_SHORT).show();
                    }
                }
            });
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Window w = getWindow();
        w.setStatusBarColor(Color.parseColor("#060C17"));
        w.setNavigationBarColor(Color.parseColor("#060C17"));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#060C17"));
        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowFileAccessFromFileURLs(true);
        s.setAllowUniversalAccessFromFileURLs(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setTextZoom(100);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        webView.addJavascriptInterface(new AndroidBridge(), "Android");
        setContentView(webView);

        handleIntent(getIntent());
        maybePromptAccessibility();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
    }

    private void handleIntent(Intent intent) {
        String hash = intent != null ? intent.getStringExtra("roster_hash") : null;
        String url = "file:///android_asset/www/pre.html?t=" + System.currentTimeMillis();
        if (!TextUtils.isEmpty(hash)) url += "#roster=" + hash;
        webView.loadUrl(url);
    }

    private boolean isAccessibilityEnabled() {
        String enabled = Settings.Secure.getString(getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
        if (enabled == null) return false;
        String a = getPackageName() + "/" + LiveAssistService.class.getName();
        String b = getPackageName() + "/.LiveAssistService";
        return enabled.contains(a) || enabled.contains(b);
    }

    private void maybePromptAccessibility() {
        if (isAccessibilityEnabled()) return;
        new AlertDialog.Builder(this)
                .setTitle("开启自动采集")
                .setMessage("自动采集需要开启无障碍服务：\n\n设置 → 更多设置 → 无障碍 → 已下载的应用 → ELO LAB 自动采集 → 开启\n\n开启后打开观将台「队员对比」，屏幕左侧会出现「开始采集」悬浮球。")
                .setPositiveButton("去开启", new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface dialog, int which) {
                        try {
                            startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS));
                        } catch (Exception ignored) {
                        }
                    }
                })
                .setNegativeButton("稍后", null)
                .show();
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) webView.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}

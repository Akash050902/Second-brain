package com.secondbrain.app;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

public class MainActivity extends BridgeActivity {

    private String pendingSharePath = null;
    private boolean webViewListenerAttached = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(SecondBrainNativePlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        captureShareIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        captureShareIntent(intent);
        dispatchPendingShare();
    }

    @Override
    public void onStart() {
        super.onStart();
        attachSharePageListener();
        dispatchPendingShare();
    }

    private void attachSharePageListener() {
        if (webViewListenerAttached || getBridge() == null) {
            return;
        }
        webViewListenerAttached = true;
        getBridge().addWebViewListener(new WebViewListener() {
            @Override
            public void onPageLoaded(WebView webView) {
                dispatchPendingShare();
            }
        });
    }

    private void captureShareIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        String type = intent.getType();
        if (!Intent.ACTION_SEND.equals(action) || type == null || !type.startsWith("text/")) {
            return;
        }
        String sharedText = intent.getStringExtra(Intent.EXTRA_TEXT);
        String sharedTitle = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        if (sharedText == null && sharedTitle == null) {
            return;
        }

        Uri.Builder builder = new Uri.Builder().path("/share");
        if (sharedText != null) {
            builder.appendQueryParameter("text", sharedText);
        }
        if (sharedTitle != null) {
            builder.appendQueryParameter("title", sharedTitle);
        }
        pendingSharePath = builder.build().toString();
    }

    private void dispatchPendingShare() {
        if (pendingSharePath == null || getBridge() == null) return;
        final WebView webView = getBridge().getWebView();
        if (webView == null) return;

        final String currentUrl = webView.getUrl();
        if (currentUrl == null || !(currentUrl.startsWith("http://") || currentUrl.startsWith("https://"))) {
            // Wait for onPageLoaded once the remote Vercel origin is active
            return;
        }

        final String targetPath = pendingSharePath;
        pendingSharePath = null;
        webView.postDelayed(() -> {
            String escaped = targetPath
                .replace("\\", "\\\\")
                .replace("'", "\\'");
            webView.evaluateJavascript(
                "window.location.assign(window.location.origin + '" + escaped + "');",
                null
            );
        }, 250);
    }
}

package com.secondbrain.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;

public class InstagramSyncActivity extends AppCompatActivity {

    public static final String EXTRA_POSTS_JSON = "extra_posts_json";
    public static final String EXTRA_POSTS_FILE = "extra_posts_file";
    private static final String INSTAGRAM_SAVED_URL =
        "https://www.instagram.com/accounts/login/?next=%2Fsaved%2Fall-posts%2F";

    private WebView webView;
    private TextView statusText;
    private Button doneButton;
    private volatile String latestPostsJson = "[]";
    private volatile int capturedCount = 0;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setLayoutParams(new ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));
        root.setBackgroundColor(Color.parseColor("#fafafa"));

        // Top native control bar
        LinearLayout toolbar = new LinearLayout(this);
        toolbar.setOrientation(LinearLayout.HORIZONTAL);
        toolbar.setGravity(Gravity.CENTER_VERTICAL);
        toolbar.setBackgroundColor(Color.parseColor("#18181b"));
        int padH = dp(10);
        int padV = dp(10);
        toolbar.setPadding(padH, padV, padH, padV);

        Button closeButton = new Button(this);
        closeButton.setText("Close");
        closeButton.setAllCaps(false);
        closeButton.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        closeButton.setOnClickListener(v -> {
            setResult(Activity.RESULT_CANCELED);
            finish();
        });

        statusText = new TextView(this);
        statusText.setText("Log in, open Saved, then tap Sync");
        statusText.setTextColor(Color.WHITE);
        statusText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        statusText.setPadding(dp(8), 0, dp(8), 0);
        LinearLayout.LayoutParams textParams = new LinearLayout.LayoutParams(
            0,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            1f
        );
        statusText.setLayoutParams(textParams);

        Button syncButton = new Button(this);
        syncButton.setText("Sync");
        syncButton.setAllCaps(false);
        syncButton.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        syncButton.setOnClickListener(v -> triggerReadOnlySync());

        doneButton = new Button(this);
        doneButton.setText("Save (0)");
        doneButton.setAllCaps(false);
        doneButton.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        doneButton.setOnClickListener(v -> finishWithPosts());

        toolbar.addView(closeButton);
        toolbar.addView(statusText);
        toolbar.addView(syncButton);
        toolbar.addView(doneButton);

        webView = new WebView(this);
        webView.setLayoutParams(new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            0,
            1f
        ));

        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            Insets sys = insets.getInsets(WindowInsetsCompat.Type.systemBars());
            toolbar.setPadding(padH + sys.left, padV + sys.top, padH + sys.right, padV);
            root.setPadding(0, 0, 0, sys.bottom);
            return insets;
        });

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);

        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);

        webView.addJavascriptInterface(new Bridge(), "SecondBrainBridge");
        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String scheme = request.getUrl() != null ? request.getUrl().getScheme() : null;
                return !("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme));
            }
        });
        webView.loadUrl(INSTAGRAM_SAVED_URL);

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (webView != null && webView.canGoBack()) {
                    webView.goBack();
                } else {
                    setResult(Activity.RESULT_CANCELED);
                    finish();
                }
            }
        });

        root.addView(toolbar);
        root.addView(webView);
        setContentView(root);
    }

    private int dp(int value) {
        return Math.round(
            TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                value,
                getResources().getDisplayMetrics()
            )
        );
    }

    private void triggerReadOnlySync() {
        statusText.setText("Reading Saved posts...");
        String js =
            "(async function() {" +
            "  try {" +
            "    if (!location.hostname.includes('instagram.com')) {" +
            "      window.SecondBrainBridge.onStatus('Open instagram.com first');" +
            "      return;" +
            "    }" +
            "    const safeHttp = (u) => (typeof u === 'string' && /^https?:\\/\\//i.test(u.trim())) ? u.trim() : null;" +
            "    const map = window.__secondBrainIgMap instanceof Map ? window.__secondBrainIgMap : new Map();" +
            "    window.__secondBrainIgMap = map;" +
            "    const collectDom = () => {" +
            "      document.querySelectorAll('a[href*=\"/p/\"], a[href*=\"/reel/\"]').forEach(a => {" +
            "        const m = a.getAttribute('href')?.match(/\\/(p|reel)\\/([A-Za-z0-9_-]+)/);" +
            "        if (!m) return;" +
            "        const sc = m[2];" +
            "        const img = a.querySelector('img');" +
            "        if (!map.has(sc)) {" +
            "          map.set(sc, {" +
            "            shortcode: sc," +
            "            source_platform: 'instagram'," +
            "            url: 'https://www.instagram.com/' + m[1] + '/' + sc + '/'," +
            "            post_type: m[1] === 'reel' ? 'reel' : 'image'," +
            "            thumbnail_url: safeHttp(img && img.src)," +
            "            status: 'captured'" +
            "          });" +
            "        }" +
            "      });" +
            "    };" +
            "    collectDom();" +
            "    window.SecondBrainBridge.onPostsUpdated(JSON.stringify(Array.from(map.values())), map.size);" +
            "    let maxId = '';" +
            "    for (let page = 0; page < 20; page++) {" +
            "      const endpoint = 'https://www.instagram.com/api/v1/feed/saved/posts/' + (maxId ? ('?max_id=' + encodeURIComponent(maxId)) : '');" +
            "      const res = await fetch(endpoint, { credentials: 'include', headers: { 'x-ig-app-id': '936619743392459', 'x-requested-with': 'XMLHttpRequest' } });" +
            "      if (!res.ok) {" +
            "        window.SecondBrainBridge.onStatus('Page ' + (page + 1) + ' stopped (' + res.status + '). Captured ' + map.size + '.');" +
            "        break;" +
            "      }" +
            "      const json = await res.json();" +
            "      const items = Array.isArray(json.items) ? json.items : [];" +
            "      for (const entry of items) {" +
            "        const m = entry.media || entry;" +
            "        if (!m || !m.code || !/^[A-Za-z0-9_-]+$/.test(String(m.code))) continue;" +
            "        const isCarousel = Array.isArray(m.carousel_media) && m.carousel_media.length > 1;" +
            "        const isVideo = m.media_type === 2 || Boolean(m.video_versions && m.video_versions.length);" +
            "        const postType = isCarousel ? 'carousel' : (isVideo ? 'reel' : 'image');" +
            "        const thumb = safeHttp(m.image_versions2?.candidates?.[0]?.url) || safeHttp(m.carousel_media?.[0]?.image_versions2?.candidates?.[0]?.url);" +
            "        const mediaList = [];" +
            "        if (isCarousel) {" +
            "          m.carousel_media.slice(0, 30).forEach((cm, idx) => {" +
            "            const u = safeHttp(cm?.image_versions2?.candidates?.[0]?.url);" +
            "            if (u) mediaList.push({ kind: 'image', source_url: u, position: idx });" +
            "          });" +
            "        } else if (isVideo) {" +
            "          const vu = safeHttp(m.video_versions?.[0]?.url);" +
            "          if (vu) mediaList.push({ kind: 'video', source_url: vu, position: 0 });" +
            "          if (thumb) mediaList.push({ kind: 'thumbnail', source_url: thumb, position: 0 });" +
            "        } else if (thumb) {" +
            "          mediaList.push({ kind: 'image', source_url: thumb, position: 0 });" +
            "        }" +
            "        const rawAuthor = m.user?.username ? String(m.user.username).slice(0, 95) : null;" +
            "        const rawCaption = m.caption?.text ? String(m.caption.text).slice(0, 14500) : null;" +
            "        map.set(m.code, {" +
            "          shortcode: String(m.code)," +
            "          source_platform: 'instagram'," +
            "          url: 'https://www.instagram.com/' + (isVideo ? 'reel' : 'p') + '/' + m.code + '/'," +
            "          post_type: postType," +
            "          author_handle: rawAuthor," +
            "          caption: rawCaption," +
            "          thumbnail_url: thumb," +
            "          media: mediaList.length ? mediaList.slice(0, 30) : undefined," +
            "          status: 'captured'" +
            "        });" +
            "      }" +
            "      window.SecondBrainBridge.onPostsUpdated(JSON.stringify(Array.from(map.values())), map.size);" +
            "      if (!json.more_available || !json.next_max_id) break;" +
            "      maxId = String(json.next_max_id);" +
            "      await new Promise(r => setTimeout(r, 900));" +
            "    }" +
            "    window.SecondBrainBridge.onPostsUpdated(JSON.stringify(Array.from(map.values())), map.size);" +
            "    window.SecondBrainBridge.onStatus('Captured ' + map.size + ' item(s). Tap Save.');" +
            "  } catch (e) {" +
            "    window.SecondBrainBridge.onStatus('Sync error: ' + (e && e.message ? e.message : 'unknown'));" +
            "  }" +
            "})();";
        webView.evaluateJavascript(js, null);
    }

    private void finishWithPosts() {
        Intent data = new Intent();
        try {
            File outFile = new File(getCacheDir(), "ig_sync_posts.json");
            try (FileOutputStream fos = new FileOutputStream(outFile, false)) {
                fos.write(latestPostsJson.getBytes(StandardCharsets.UTF_8));
            }
            data.putExtra(EXTRA_POSTS_FILE, outFile.getAbsolutePath());
        } catch (Exception ex) {
            data.putExtra(EXTRA_POSTS_JSON, latestPostsJson);
        }
        setResult(Activity.RESULT_OK, data);
        finish();
    }

    private class Bridge {
        @JavascriptInterface
        public void onPostsUpdated(String json, int count) {
            latestPostsJson = json != null ? json : "[]";
            capturedCount = count;
            runOnUiThread(() -> {
                doneButton.setText("Save (" + capturedCount + ")");
                statusText.setText("Found " + capturedCount + " saved post(s)");
            });
        }

        @JavascriptInterface
        public void onStatus(String message) {
            runOnUiThread(() -> statusText.setText(message));
        }
    }
}

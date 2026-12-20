package com.secondbrain.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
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
    private static final String INSTAGRAM_ENTRY_URL = "https://www.instagram.com/";

    private WebView webView;
    private TextView statusText;
    private Button doneButton;
    private volatile String latestPostsJson = "[]";
    private volatile int capturedCount = 0;
    private volatile boolean redirectedToOwnSaved = false;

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
        statusText.setText("Log in to Instagram, then tap Sync");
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

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                maybeNavigateToOwnSavedTab(view, url);
            }
        });
        webView.loadUrl(INSTAGRAM_ENTRY_URL);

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

    private void maybeNavigateToOwnSavedTab(WebView view, String url) {
        if (redirectedToOwnSaved || view == null || url == null) {
            return;
        }
        Uri uri;
        try {
            uri = Uri.parse(url);
        } catch (Exception ex) {
            return;
        }
        String host = uri.getHost();
        String path = uri.getPath();
        if (host == null || !host.contains("instagram.com")) {
            return;
        }
        if (
            path != null &&
            (path.startsWith("/accounts/login") ||
                path.startsWith("/accounts/onetap") ||
                path.startsWith("/challenge") ||
                path.startsWith("/two_factor") ||
                path.startsWith("/consent"))
        ) {
            return;
        }
        // Already on /<username>/saved/... (and NOT on the @saved profile route /saved/...)
        if (path != null && path.matches("^/[^/]+/saved(/.*)?$") && !path.startsWith("/saved")) {
            redirectedToOwnSaved = true;
            return;
        }

        String cookies = CookieManager.getInstance().getCookie("https://www.instagram.com");
        if (cookies == null || !cookies.contains("ds_user_id=")) {
            return;
        }

        String js =
            "(async function() {" +
            "  try {" +
            "    if (window.__sbSavedNavStarted) return;" +
            "    window.__sbSavedNavStarted = true;" +
            "    const headers = { 'x-ig-app-id': '936619743392459', 'x-requested-with': 'XMLHttpRequest' };" +
            "    const cm = document.cookie.match(/(?:^|;\\s*)csrftoken=([^;]+)/);" +
            "    if (cm && cm[1]) headers['x-csrftoken'] = decodeURIComponent(cm[1]);" +
            "    let username = null;" +
            "    const uidMatch = document.cookie.match(/(?:^|;\\s*)ds_user_id=([^;]+)/);" +
            "    const uid = uidMatch && uidMatch[1] ? decodeURIComponent(uidMatch[1]) : null;" +
            "    if (uid) {" +
            "      try {" +
            "        const r = await fetch('https://www.instagram.com/api/v1/users/' + encodeURIComponent(uid) + '/info/', { credentials: 'include', headers });" +
            "        if (r.ok) { const j = await r.json(); username = j && j.user && j.user.username ? String(j.user.username) : null; }" +
            "      } catch (_) {}" +
            "    }" +
            "    if (!username) {" +
            "      try {" +
            "        const r = await fetch('https://www.instagram.com/api/v1/accounts/current_user/?edit=true', { credentials: 'include', headers });" +
            "        if (r.ok) { const j = await r.json(); username = (j && j.form_data && j.form_data.username) || (j && j.user && j.user.username) || null; }" +
            "      } catch (_) {}" +
            "    }" +
            "    if (!username) {" +
            "      const reserved = new Set(['explore','reels','direct','saved','accounts','stories','p','reel','tv','create','notifications']);" +
            "      const links = Array.from(document.querySelectorAll('a[href^=\"/\"]'));" +
            "      for (const a of links) {" +
            "        const img = a.querySelector('img[alt*=\"profile picture\"]');" +
            "        const href = a.getAttribute('href') || '';" +
            "        const m = href.match(/^\\/([A-Za-z0-9._]+)\\/?$/);" +
            "        if (img && m && m[1] && !reserved.has(m[1].toLowerCase())) { username = m[1]; break; }" +
            "      }" +
            "    }" +
            "    if (username && username.toLowerCase() !== 'saved') {" +
            "      window.SecondBrainBridge.onOwnSavedResolved(username);" +
            "      window.location.replace('https://www.instagram.com/' + encodeURIComponent(username) + '/saved/all-posts/');" +
            "    } else {" +
            "      window.__sbSavedNavStarted = false;" +
            "    }" +
            "  } catch (_) {" +
            "    window.__sbSavedNavStarted = false;" +
            "  }" +
            "})();";
        view.evaluateJavascript(js, null);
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
        statusText.setText("Reading collections & Saved posts...");
        String js =
            "(async function() {" +
            "  try {" +
            "    if (!location.hostname.includes('instagram.com')) {" +
            "      window.SecondBrainBridge.onStatus('Open instagram.com first');" +
            "      return;" +
            "    }" +
            "    const safeHttp = (u) => (typeof u === 'string' && /^https?:\\/\\//i.test(u.trim())) ? u.trim() : null;" +
            "    const sleep = (ms) => new Promise(r => setTimeout(r, ms));" +
            "    const getHeaders = () => {" +
            "      const h = { 'x-ig-app-id': '936619743392459', 'x-requested-with': 'XMLHttpRequest' };" +
            "      try {" +
            "        const cm = document.cookie.match(/(?:^|;\\s*)csrftoken=([^;]+)/);" +
            "        if (cm && cm[1]) h['x-csrftoken'] = decodeURIComponent(cm[1]);" +
            "      } catch (_) {}" +
            "      return h;" +
            "    };" +
            "    const pickBest = (list) => {" +
            "      if (!Array.isArray(list) || !list.length) return null;" +
            "      const sorted = [...list].sort((a, b) => ((b && b.width) || 0) - ((a && a.width) || 0));" +
            "      for (const c of sorted) { const u = safeHttp(c && c.url); if (u) return u; }" +
            "      return null;" +
            "    };" +
            "    const detectCurrentCollection = () => {" +
            "      try {" +
            "        const parts = location.pathname.split('/').filter(Boolean);" +
            "        const idx = parts.indexOf('saved');" +
            "        if (idx <= 0) return { slug: null, id: null, name: null };" +
            "        const slug = parts[idx + 1] || null;" +
            "        const cid = parts[idx + 2] || null;" +
            "        if (!slug || slug === 'all-posts' || slug === 'audio') return { slug: null, id: null, name: null };" +
            "        const ignored = new Set(['saved','all posts','collections','audio','instagram','edit collection']);" +
            "        let hName = null;" +
            "        const h = document.querySelector('main h1, main h2, header h1, header span[dir=\"auto\"]');" +
            "        const txt = h && h.textContent ? h.textContent.trim() : '';" +
            "        if (txt && !ignored.has(txt.toLowerCase()) && txt.length < 80) hName = txt;" +
            "        const fallback = decodeURIComponent(slug).replace(/[-_]+/g, ' ').trim();" +
            "        return { slug, id: cid, name: hName || fallback || null };" +
            "      } catch (_) { return { slug: null, id: null, name: null }; }" +
            "    };" +
            "    const map = window.__secondBrainIgMap instanceof Map ? window.__secondBrainIgMap : new Map();" +
            "    window.__secondBrainIgMap = map;" +
            "    const idToName = new Map();" +
            "    const codeToCols = new Map();" +
            "    const addColName = (code, colName) => {" +
            "      if (!code || !colName) return;" +
            "      const arr = codeToCols.get(code) || [];" +
            "      if (!arr.includes(colName)) arr.push(colName);" +
            "      codeToCols.set(code, arr);" +
            "    };" +
            "    const currentCol = detectCurrentCollection();" +
            "    const mergeMediaNode = (m, forcedColName) => {" +
            "      if (!m || !m.code || !/^[A-Za-z0-9_-]+$/.test(String(m.code))) return;" +
            "      const code = String(m.code);" +
            "      const rawIds = Array.isArray(m.saved_collection_ids) ? m.saved_collection_ids : (Array.isArray(m.collection_ids) ? m.collection_ids : []);" +
            "      for (const cid of rawIds) {" +
            "        const cn = idToName.get(String(cid));" +
            "        if (cn) addColName(code, cn);" +
            "      }" +
            "      if (forcedColName) addColName(code, forcedColName);" +
            "      const cols = codeToCols.get(code) || [];" +
            "      const resolvedCol = cols.length ? cols.join(', ') : (forcedColName || null);" +
            "      const isCarousel = (Array.isArray(m.carousel_media) && m.carousel_media.length > 1) || (m.edge_sidecar_to_children && Array.isArray(m.edge_sidecar_to_children.edges) && m.edge_sidecar_to_children.edges.length > 1);" +
            "      const isVideo = m.media_type === 2 || m.is_video === true || Boolean(m.video_url) || (Array.isArray(m.video_versions) && m.video_versions.length > 0);" +
            "      const postType = isCarousel ? 'carousel' : (isVideo ? 'reel' : 'image');" +
            "      const thumb = safeHttp(m.display_url) || pickBest(m.image_versions2 && m.image_versions2.candidates) || (Array.isArray(m.carousel_media) && m.carousel_media[0] ? pickBest(m.carousel_media[0].image_versions2 && m.carousel_media[0].image_versions2.candidates) : null);" +
            "      const mediaList = [];" +
            "      if (Array.isArray(m.carousel_media) && m.carousel_media.length > 0) {" +
            "        m.carousel_media.slice(0, 30).forEach((cm, idx) => {" +
            "          const vu = pickBest(cm && cm.video_versions);" +
            "          const iu = pickBest(cm && cm.image_versions2 && cm.image_versions2.candidates);" +
            "          if (vu) { mediaList.push({ kind: 'video', source_url: vu, position: idx }); if (iu) mediaList.push({ kind: 'thumbnail', source_url: iu, position: idx }); }" +
            "          else if (iu) mediaList.push({ kind: 'image', source_url: iu, position: idx });" +
            "        });" +
            "      } else if (m.edge_sidecar_to_children && Array.isArray(m.edge_sidecar_to_children.edges)) {" +
            "        m.edge_sidecar_to_children.edges.slice(0, 30).forEach((ed, idx) => {" +
            "          const c = ed && ed.node; if (!c) return;" +
            "          const vu = safeHttp(c.video_url) || pickBest(c.video_versions);" +
            "          const iu = safeHttp(c.display_url) || pickBest(c.image_versions2 && c.image_versions2.candidates);" +
            "          if (vu) { mediaList.push({ kind: 'video', source_url: vu, position: idx }); if (iu) mediaList.push({ kind: 'thumbnail', source_url: iu, position: idx }); }" +
            "          else if (iu) mediaList.push({ kind: 'image', source_url: iu, position: idx });" +
            "        });" +
            "      } else if (isVideo) {" +
            "        const vu = safeHttp(m.video_url) || pickBest(m.video_versions);" +
            "        if (vu) mediaList.push({ kind: 'video', source_url: vu, position: 0 });" +
            "        if (thumb) mediaList.push({ kind: 'thumbnail', source_url: thumb, position: 0 });" +
            "      } else if (thumb) {" +
            "        mediaList.push({ kind: 'image', source_url: thumb, position: 0 });" +
            "      }" +
            "      const rawUser = (m.user && m.user.username) || (m.owner && m.owner.username) || (m.caption && m.caption.user && m.caption.user.username) || null;" +
            "      const authorHandle = rawUser ? String(rawUser).replace(/^@+/, '').slice(0, 95) : null;" +
            "      let capText = null;" +
            "      if (m.caption && typeof m.caption.text === 'string') capText = m.caption.text;" +
            "      else if (typeof m.caption === 'string') capText = m.caption;" +
            "      else if (m.edge_media_to_caption && Array.isArray(m.edge_media_to_caption.edges) && m.edge_media_to_caption.edges[0] && m.edge_media_to_caption.edges[0].node) capText = m.edge_media_to_caption.edges[0].node.text;" +
            "      const rawCaption = capText && String(capText).trim() ? String(capText).slice(0, 14500) : null;" +
            "      const ts = typeof m.taken_at === 'number' ? m.taken_at : (typeof m.taken_at_timestamp === 'number' ? m.taken_at_timestamp : null);" +
            "      const postedAt = ts && ts > 0 ? new Date(ts * 1000).toISOString() : null;" +
            "      const prev = map.get(code);" +
            "      const mergedCols = new Set([...(prev && prev.saved_collection ? prev.saved_collection.split(', ') : []), ...(resolvedCol ? resolvedCol.split(', ') : [])].filter(Boolean));" +
            "      const finalCol = mergedCols.size ? Array.from(mergedCols).join(', ') : null;" +
            "      map.set(code, {" +
            "        shortcode: code," +
            "        source_platform: 'instagram'," +
            "        url: 'https://www.instagram.com/' + (isVideo ? 'reel' : 'p') + '/' + code + '/'," +
            "        post_type: postType," +
            "        author_handle: authorHandle || (prev && prev.author_handle) || null," +
            "        caption: rawCaption || (prev && prev.caption) || null," +
            "        posted_at: postedAt || (prev && prev.posted_at) || null," +
            "        saved_collection: finalCol," +
            "        thumbnail_url: thumb || (prev && prev.thumbnail_url) || null," +
            "        media: mediaList.length ? mediaList.slice(0, 30) : (prev && prev.media) || undefined," +
            "        status: 'captured'" +
            "      });" +
            "    };" +
            "    // 1. Only scrape DOM anchors when already viewing /<username>/saved/..." +
            "    const onOwnSavedDom = /^\\/[^\\/]+\\/saved(\\/|$)/i.test(location.pathname) && !/^\\/saved(\\/|$)/i.test(location.pathname);" +
            "    if (onOwnSavedDom) {" +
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
            "            saved_collection: currentCol.name || null," +
            "            thumbnail_url: safeHttp(img && (img.currentSrc || img.src))," +
            "            status: 'captured'" +
            "          });" +
            "        }" +
            "      });" +
            "      window.SecondBrainBridge.onPostsUpdated(JSON.stringify(Array.from(map.values())), map.size);" +
            "    }" +
            "    // 2. Fetch Saved Collections list" +
            "    window.SecondBrainBridge.onStatus('Fetching collections list...');" +
            "    const colListUrls = [" +
            "      'https://www.instagram.com/api/v1/collections/list/?collection_types=' + encodeURIComponent(JSON.stringify(['ALL_MEDIA_AUTO_COLLECTION','MEDIA','AUDIO_AUTO_COLLECTION']))," +
            "      'https://www.instagram.com/api/v1/collections/list/'" +
            "    ];" +
            "    for (const cu of colListUrls) {" +
            "      try {" +
            "        const cr = await fetch(cu, { credentials: 'include', headers: getHeaders() });" +
            "        if (!cr.ok) continue;" +
            "        const cj = await cr.json();" +
            "        const items = Array.isArray(cj && cj.items) ? cj.items : [];" +
            "        for (const it of items) {" +
            "          const cid = it && it.collection_id != null ? String(it.collection_id) : null;" +
            "          const cname = it && typeof it.collection_name === 'string' ? it.collection_name.trim() : '';" +
            "          const ctype = it && typeof it.collection_type === 'string' ? it.collection_type : '';" +
            "          if (!cid || !cname) continue;" +
            "          if (ctype === 'ALL_MEDIA_AUTO_COLLECTION' || ctype === 'AUDIO_AUTO_COLLECTION' || cname.toLowerCase() === 'all posts') continue;" +
            "          idToName.set(cid, cname);" +
            "        }" +
            "        if (idToName.size > 0 || items.length > 0) break;" +
            "      } catch (_) {}" +
            "    }" +
            "    // 3. Fetch posts from each named collection (populates saved_collection + author/caption/media)" +
            "    const colEntries = currentCol.id && currentCol.name ? [[currentCol.id, currentCol.name]] : Array.from(idToName.entries());" +
            "    for (const [cid, cname] of colEntries) {" +
            "      window.SecondBrainBridge.onStatus('Syncing collection: ' + cname + '...');" +
            "      let cMax = '';" +
            "      for (let page = 0; page < 15; page++) {" +
            "        const qs = cMax ? ('?max_id=' + encodeURIComponent(cMax)) : '';" +
            "        const res = await fetch('https://www.instagram.com/api/v1/feed/collection/' + encodeURIComponent(cid) + '/posts/' + qs, { credentials: 'include', headers: getHeaders() });" +
            "        if (!res.ok) break;" +
            "        const json = await res.json();" +
            "        const items = Array.isArray(json && json.items) ? json.items : [];" +
            "        for (const entry of items) { mergeMediaNode(entry.media || entry, cname); }" +
            "        window.SecondBrainBridge.onPostsUpdated(JSON.stringify(Array.from(map.values())), map.size);" +
            "        if (!json || !json.more_available || !json.next_max_id) break;" +
            "        cMax = String(json.next_max_id);" +
            "        await sleep(450);" +
            "      }" +
            "    }" +
            "    // 4. Fetch main Saved feed (unless scoped to single open collection URL)" +
            "    if (!currentCol.id) {" +
            "      let maxId = '';" +
            "      for (let page = 0; page < 20; page++) {" +
            "        window.SecondBrainBridge.onStatus('Reading Saved feed page ' + (page + 1) + ' (' + map.size + ' found)...');" +
            "        const endpoint = 'https://www.instagram.com/api/v1/feed/saved/posts/' + (maxId ? ('?max_id=' + encodeURIComponent(maxId)) : '');" +
            "        const res = await fetch(endpoint, { credentials: 'include', headers: getHeaders() });" +
            "        if (!res.ok) break;" +
            "        const json = await res.json();" +
            "        const items = Array.isArray(json && json.items) ? json.items : [];" +
            "        for (const entry of items) { mergeMediaNode(entry.media || entry, null); }" +
            "        window.SecondBrainBridge.onPostsUpdated(JSON.stringify(Array.from(map.values())), map.size);" +
            "        if (!json || !json.more_available || !json.next_max_id) break;" +
            "        maxId = String(json.next_max_id);" +
            "        await sleep(650);" +
            "      }" +
            "    }" +
            "    // 5. Enrich any remaining DOM-only items missing author or caption" +
            "    const needDetail = Array.from(map.values()).filter(p => !p.author_handle || !p.caption).slice(0, 40);" +
            "    for (let i = 0; i < needDetail.length; i++) {" +
            "      const item = needDetail[i];" +
            "      window.SecondBrainBridge.onStatus('Fetching details ' + (i + 1) + '/' + needDetail.length + '...');" +
            "      try {" +
            "        const dr = await fetch('https://www.instagram.com/p/' + encodeURIComponent(item.shortcode) + '/?__a=1&__d=dis', { credentials: 'include', headers: getHeaders() });" +
            "        if (dr.ok && (dr.headers.get('content-type') || '').includes('json')) {" +
            "          const dj = await dr.json();" +
            "          const node = (dj && dj.items && dj.items[0]) || (dj && dj.graphql && dj.graphql.shortcode_media) || (dj && dj.data && dj.data.xdt_shortcode_media) || null;" +
            "          if (node) mergeMediaNode(node, item.saved_collection);" +
            "        }" +
            "      } catch (_) {}" +
            "      await sleep(300);" +
            "    }" +
            "    window.SecondBrainBridge.onPostsUpdated(JSON.stringify(Array.from(map.values())), map.size);" +
            "    window.SecondBrainBridge.onStatus('Captured ' + map.size + ' item(s) across ' + idToName.size + ' collection(s). Tap Save.');" +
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
        public void onOwnSavedResolved(String username) {
            redirectedToOwnSaved = true;
            runOnUiThread(() -> statusText.setText("Opening @" + username + " Saved tab..."));
        }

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

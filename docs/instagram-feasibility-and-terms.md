# Instagram Saved Content Retrieval — Feasibility & Policy Assessment

This document fulfills **Section 3.2 (Instagram Retrieval Feasibility)** before any Instagram extraction adapter is implemented.

---

## 1. Official Instagram APIs & Permissions

- **Instagram Basic Display API**: Deprecated and shut down by Meta on **December 4, 2024**.
- **Instagram Graph API / Instagram API with Instagram Login**:
  - Designed for **Business and Creator (Professional)** accounts (scopes such as `instagram_basic`, `instagram_business_basic`, `instagram_content_publish`, `instagram_manage_comments`, `instagram_manage_insights`).
  - Supports managing a professional account's own published media, insights, and comments.
  - **Does NOT provide any endpoint or permission scope** to read a user's personal **Saved Posts** or **Saved Collections**.

**Conclusion:** There is **no official Instagram API** for retrieving a user's saved posts or collections.

---

## 2. Official Supported Mechanism for Personal Saved Content

Meta provides an official self-service data export:

- **Accounts Center → Your information and permissions → Export your information → Saved (JSON format)**.
- Produces `saved_posts.json` and `saved_collections.json` containing:
  - Post / Reel URL (`href`)
  - Creator username (`title`)
  - Save timestamp (`timestamp` / `value`)
  - Custom collection folder names (`saved_collections.json`)
- **Limitations of Official Export:**
  - Does **not** include post captions (or only limited metadata), carousel slide URLs, or downloadable image/video files for other users' posts.
  - Requires manual user export requests (not real-time or incremental).
  - Posts deleted or made private by their original authors after saving will not be retrievable from their URLs.

---

## 3. Platform Terms Applicable to Browser Extensions & Automated Access

- **Instagram Terms of Use** and **Meta Platform Terms** explicitly prohibit accessing or collecting data from Instagram products using **automated means** (bots, scrapers, crawlers, or automated scripts) without Meta's prior written permission.
- Browser extensions that programmatically scroll, crawl, or bulk-extract DOM/API data from an active logged-in `instagram.com` session are **not officially supported** by Meta and fall under automated data collection restrictions.

---

## 4. Documented Limitations & Account Risks

If automated browser-based extraction were used on `instagram.com`:

1. **Account Enforcement Risk**: Automated scrolling or repeated background requests against saved collections and post endpoints can trigger anti-automation defenses, resulting in rate-limit challenges ("Try again later"), forced logouts, temporary action blocks, or account suspension/restriction.
2. **Brittle Selectors / Undocumented Endpoints**: Instagram web DOM class names and internal GraphQL/web structures change frequently without notice.
3. **Incomplete / Unavailable Items**: Deleted posts, suspended creators, or accounts switched to private cannot be retrieved.
4. **Expiring Media CDN URLs**: Signed CDN URLs expire rapidly and cannot be treated as permanent media links.

---

## 5. Policy Gate Result & Compliant Alternatives

Because **automated browser scraping of Instagram violates Instagram Terms of Use / Meta Platform Terms**, automated grid crawling in `extension/adapters/instagram.ts` **does NOT pass the Step 3 policy check**.

### Recommended Compliant Alternatives

1. **Primary Bulk Import — Official Data Export (Step 5 First)**:
   - Use Instagram's official **Download Your Information** (`saved_posts.json` + `saved_collections.json`) via the web app's Import page to ingest the full history of saved post URLs, authors, timestamps, and collection names with zero account risk.
2. **Manual / User-Initiated Chrome Extension (Manifest V3, No Automated Scraping)**:
   - Build the Manifest V3 Chrome extension as a **manual, single-item save/capture assistant**:
     - Pairs securely with `POST /api/ingest` using the pairing token.
     - Captures **only the active tab's URL** (and user-initiated metadata/notes) when the user explicitly clicks **"Save Current Post to Second Brain"** while viewing a post, reel, or page—with **no automated scrolling, no background crawling, and no bulk DOM scraping**.
     - Includes an adapter boundary (`extension/adapters/`) so any future official API or supported platform adapter can plug in cleanly.
3. **Manual URL / Media Upload Enrichment**:
   - Allow the user to paste URLs or upload downloaded images/videos/screenshots directly in the web app for Gemini multimodal analysis when an imported `needs_detail` post needs richer content.

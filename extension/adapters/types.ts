export type PostType = "image" | "carousel" | "reel";

export interface DiscoveredGridPost {
  shortcode: string;
  source_platform: string;
  url: string;
  post_type: PostType;
  thumbnail_url: string | null;
  saved_collection: string | null;
  status: "captured";
  metadata: {
    captured_at: string;
    capture_pass: 1;
    source_adapter: string;
  };
}

export interface DetailMediaItem {
  kind: "image" | "video" | "thumbnail";
  source_url: string;
  mime_type?: string | null;
  position: number;
}

export interface DetailedPostPayload {
  shortcode: string;
  url: string;
  accessible: boolean;
  error?: string | null;
  post_type?: PostType | null;
  author_handle?: string | null;
  caption?: string | null;
  saved_collection?: string | null;
  posted_at?: string | null;
  media?: DetailMediaItem[];
  metadata?: Record<string, unknown>;
  rateLimited?: boolean;
  authBlocked?: boolean;
}

export interface SinglePostCaptureResult {
  supported: boolean;
  source_platform: string;
  shortcode?: string;
  url: string;
  post_type?: PostType | null;
  author_handle?: string | null;
  caption?: string | null;
  posted_at?: string | null;
  saved_collection?: string | null;
  thumbnail_url?: string | null;
  media?: DetailMediaItem[];
  metadata?: Record<string, unknown>;
  error?: string | null;
}

export interface AdapterPageContext {
  supportedHost: boolean;
  isOnSavedPage: boolean;
  isLoggedIn: boolean;
  isBlockedOrRateLimited: boolean;
  blockReason: string | null;
  collectionName: string | null;
  savedPageUrl: string;
  currentUrl: string;
}

export interface Pass1StepResult {
  context: AdapterPageContext;
  posts: DiscoveredGridPost[];
  isLoading: boolean;
  scrollHeight: number;
  atBottom: boolean;
}

export interface PlatformAdapter {
  readonly platform: string;
  getPageContext(): AdapterPageContext;
  extractVisibleGridPosts(): DiscoveredGridPost[];
  isGridLoading(): boolean;
  scrollForMore(): { previousHeight: number; atBottom: boolean };
  fetchPostDetail(postUrl: string, shortcode: string): Promise<DetailedPostPayload>;
}

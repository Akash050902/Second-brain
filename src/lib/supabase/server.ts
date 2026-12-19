import "server-only";
import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { getEnvStatus, getServerEnv } from "@/lib/env";

let adminClient: SupabaseClient | null = null;

export function createSupabaseAdminClient(): SupabaseClient {
  if (adminClient) {
    return adminClient;
  }

  const env = getServerEnv();
  if (!env.supabaseUrl || !env.supabaseServiceRoleKey) {
    throw new Error(
      "Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local."
    );
  }

  adminClient = createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  return adminClient;
}

export async function createSupabaseServerClient(): Promise<SupabaseClient> {
  const env = getServerEnv();
  if (!env.supabaseUrl || !env.supabaseAnonKey) {
    throw new Error(
      "Supabase Auth is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in .env.local."
    );
  }

  const cookieStore = await cookies();
  return createServerClient(env.supabaseUrl, env.supabaseAnonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options);
          });
        } catch {
          // Called from a read-only Server Component; proxy.ts handles token refresh
        }
      },
    },
  });
}

export interface ScopedDbContext {
  supabase?: SupabaseClient;
  userId?: string;
}

export async function resolveScopedDb(
  scope?: ScopedDbContext
): Promise<{ supabase: SupabaseClient; userId: string }> {
  if (scope?.supabase && scope?.userId) {
    return { supabase: scope.supabase, userId: scope.userId };
  }

  const supabase = scope?.supabase ?? (await createSupabaseServerClient());
  if (scope?.userId) {
    return { supabase, userId: scope.userId };
  }

  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    throw new Error("Unauthorized");
  }

  return { supabase, userId: user.id };
}

export interface DatabaseHealth {
  configured: boolean;
  connected: boolean;
  schemaReady: boolean;
  part2SchemaReady: boolean;
  part2Error: string | null;
  multiUserSchemaReady: boolean;
  multiUserError: string | null;
  postCount: number | null;
  error: string | null;
}

export async function checkDatabaseHealth(
  userClient?: SupabaseClient
): Promise<DatabaseHealth> {
  const status = getEnvStatus();
  if (!status.supabaseConfigured) {
    return {
      configured: false,
      connected: false,
      schemaReady: false,
      part2SchemaReady: false,
      part2Error: null,
      multiUserSchemaReady: false,
      multiUserError: null,
      postCount: null,
      error: "Supabase URL or service role key is missing in .env.local.",
    };
  }

  try {
    const admin = createSupabaseAdminClient();
    const [
      { count: adminCount, error },
      chatRes,
      messagesRes,
      relationsRes,
      chunksColsRes,
      multiPostsRes,
      multiCategoriesRes,
      multiSessionsRes,
    ] = await Promise.all([
      admin.from("posts").select("id", { count: "exact", head: true }),
      admin.from("chat_sessions").select("id").limit(1),
      admin.from("chat_messages").select("id").limit(1),
      admin.from("post_relations").select("id").limit(1),
      admin.from("knowledge_chunks").select("id, content_hash").limit(1),
      admin.from("posts").select("id, user_id").limit(1),
      admin.from("categories").select("id, user_id").limit(1),
      admin.from("chat_sessions").select("id, user_id").limit(1),
    ]);

    if (error) {
      return {
        configured: true,
        connected: true,
        schemaReady: false,
        part2SchemaReady: false,
        part2Error: null,
        multiUserSchemaReady: false,
        multiUserError: null,
        postCount: null,
        error: error.message,
      };
    }

    const firstPart2Err =
      chatRes.error?.message ??
      messagesRes.error?.message ??
      relationsRes.error?.message ??
      chunksColsRes.error?.message ??
      null;

    const firstMultiUserErr =
      multiPostsRes.error?.message ??
      multiCategoriesRes.error?.message ??
      multiSessionsRes.error?.message ??
      null;

    let postCount = adminCount ?? 0;
    if (firstMultiUserErr === null && userClient) {
      const userCountRes = await userClient
        .from("posts")
        .select("id", { count: "exact", head: true });
      if (!userCountRes.error && typeof userCountRes.count === "number") {
        postCount = userCountRes.count;
      }
    }

    return {
      configured: true,
      connected: true,
      schemaReady: true,
      part2SchemaReady: firstPart2Err === null,
      part2Error: firstPart2Err,
      multiUserSchemaReady: firstMultiUserErr === null,
      multiUserError: firstMultiUserErr,
      postCount,
      error: null,
    };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      schemaReady: false,
      part2SchemaReady: false,
      part2Error: null,
      multiUserSchemaReady: false,
      multiUserError: null,
      postCount: null,
      error: err instanceof Error ? err.message : "Unknown database error",
    };
  }
}

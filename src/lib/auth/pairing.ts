import "server-only";
import crypto from "node:crypto";
import {
  createSupabaseAdminClient,
  resolveScopedDb,
  type ScopedDbContext,
} from "@/lib/supabase/server";
import type { PairingTokenRow } from "@/lib/types/database";

const TOKEN_PREFIX = "sb_pair_";

export function hashPairingToken(plaintextToken: string): string {
  return crypto.createHash("sha256").update(plaintextToken, "utf8").digest("hex");
}

function generatePlaintextPairingToken(): {
  plaintext: string;
  hash: string;
  prefix: string;
} {
  const randomPart = crypto.randomBytes(32).toString("base64url");
  const plaintext = `${TOKEN_PREFIX}${randomPart}`;
  const hash = hashPairingToken(plaintext);
  const prefix = `${plaintext.slice(0, 14)}...${plaintext.slice(-4)}`;
  return { plaintext, hash, prefix };
}

export type PublicPairingToken = Omit<PairingTokenRow, "token_hash">;

export async function listPairingTokens(
  scope?: ScopedDbContext
): Promise<PublicPairingToken[]> {
  const { supabase, userId } = await resolveScopedDb(scope);
  const { data, error } = await supabase
    .from("pairing_tokens")
    .select("id, label, token_prefix, last_used_at, revoked_at, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });

  if (error) {
    throw new Error(`Failed to load pairing tokens: ${error.message}`);
  }

  return (data ?? []) as PublicPairingToken[];
}

export async function createPairingToken(
  options: {
    label?: string;
    revokeExisting?: boolean;
  },
  scope?: ScopedDbContext
): Promise<{ token: string; record: PublicPairingToken }> {
  const { supabase, userId } = await resolveScopedDb(scope);
  const label = options.label?.trim() || "Chrome Extension";

  if (options.revokeExisting) {
    const { error: revokeErr } = await supabase
      .from("pairing_tokens")
      .update({ revoked_at: new Date().toISOString() })
      .eq("user_id", userId)
      .is("revoked_at", null);

    if (revokeErr) {
      throw new Error(`Failed to revoke existing tokens: ${revokeErr.message}`);
    }
  }

  const generated = generatePlaintextPairingToken();

  const { data, error } = await supabase
    .from("pairing_tokens")
    .insert({
      user_id: userId,
      label,
      token_hash: generated.hash,
      token_prefix: generated.prefix,
    })
    .select("id, label, token_prefix, last_used_at, revoked_at, created_at")
    .single();

  if (error || !data) {
    throw new Error(`Failed to create pairing token: ${error?.message ?? "unknown error"}`);
  }

  return {
    token: generated.plaintext,
    record: data as PublicPairingToken,
  };
}

export async function revokePairingToken(
  id: string,
  scope?: ScopedDbContext
): Promise<PublicPairingToken> {
  const { supabase, userId } = await resolveScopedDb(scope);
  const { data, error } = await supabase
    .from("pairing_tokens")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", userId)
    .is("revoked_at", null)
    .select("id, label, token_prefix, last_used_at, revoked_at, created_at")
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to revoke pairing token: ${error.message}`);
  }
  if (!data) {
    throw new Error("Pairing token not found or already revoked.");
  }

  return data as PublicPairingToken;
}

export async function validatePairingToken(
  candidateToken: string
): Promise<{ valid: true; tokenId: string; userId: string } | { valid: false }> {
  if (!candidateToken || !candidateToken.startsWith(TOKEN_PREFIX)) {
    return { valid: false };
  }

  const tokenHash = hashPairingToken(candidateToken);
  const supabase = createSupabaseAdminClient();

  const { data, error } = await supabase
    .from("pairing_tokens")
    .select("id, user_id, revoked_at")
    .eq("token_hash", tokenHash)
    .is("revoked_at", null)
    .maybeSingle();

  if (error || !data || !data.user_id) {
    return { valid: false };
  }

  // Update last_used_at best-effort without blocking ingestion
  void supabase
    .from("pairing_tokens")
    .update({ last_used_at: new Date().toISOString() })
    .eq("id", data.id);

  return {
    valid: true,
    tokenId: data.id as string,
    userId: data.user_id as string,
  };
}

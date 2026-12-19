import "server-only";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  claimLegacyDataIfFirstUser,
  deriveInternalAuthPassword,
  isValidUsername,
  normalizeUsername,
  SYNTHETIC_EMAIL_DOMAIN,
  usernameToSyntheticEmail,
} from "@/lib/auth/session";
import { getEnvStatus } from "@/lib/env";
import {
  createSupabaseAdminClient,
  createSupabaseServerClient,
} from "@/lib/supabase/server";

const usernameSchema = z.object({
  username: z.string().trim().min(2, "Username must be at least 2 characters").max(40),
});

async function findSyntheticUserByEmail(email: string) {
  const admin = createSupabaseAdminClient();
  let page = 1;
  while (page <= 15) {
    const { data, error } = await admin.auth.admin.listUsers({
      page,
      perPage: 200,
    });
    if (error) return null;
    const match = (data?.users ?? []).find(
      (u) => u.email?.toLowerCase() === email.toLowerCase()
    );
    if (match) return match;
    if ((data?.users ?? []).length < 200) break;
    page += 1;
  }
  return null;
}

export async function handleUsernameAuthRequest(body: unknown) {
  const envStatus = getEnvStatus();
  if (
    !envStatus.supabaseUrlPresent ||
    !envStatus.supabaseAnonKeyPresent ||
    !envStatus.supabaseServiceKeyPresent
  ) {
    return NextResponse.json(
      {
        error:
          "Supabase Auth is not configured. Check NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY in .env.local.",
      },
      { status: 500 }
    );
  }

  const parsed = usernameSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Username is required" },
      { status: 400 }
    );
  }

  const rawLabel = parsed.data.username.trim().replace(/^@+/, "");
  const username = normalizeUsername(rawLabel);
  if (!isValidUsername(username)) {
    return NextResponse.json(
      {
        error:
          "Username must be 2–32 characters (letters, numbers, dots, underscores, or hyphens) and start with a letter or number.",
      },
      { status: 400 }
    );
  }

  const syntheticEmail = usernameToSyntheticEmail(username);
  const internalPassword = deriveInternalAuthPassword(username);

  try {
    const supabase = await createSupabaseServerClient();

    // 1. Existing username: sign straight into existing isolated DB
    const existingSignIn = await supabase.auth.signInWithPassword({
      email: syntheticEmail,
      password: internalPassword,
    });

    if (!existingSignIn.error && existingSignIn.data.user) {
      await claimLegacyDataIfFirstUser(existingSignIn.data.user.id);
      return NextResponse.json({
        authenticated: true,
        isNewAccount: false,
        user: {
          id: existingSignIn.data.user.id,
          username,
          email: syntheticEmail,
        },
      });
    }

    // 2. New username: create account silently and log right in
    const admin = createSupabaseAdminClient();
    const { data: created, error: createErr } =
      await admin.auth.admin.createUser({
        email: syntheticEmail,
        password: internalPassword,
        email_confirm: true,
        user_metadata: {
          username,
          full_name: rawLabel,
        },
      });

    if (createErr) {
      // Handle edge case where synthetic user already exists (e.g. session secret rotated)
      const existingUser = await findSyntheticUserByEmail(syntheticEmail);
      if (
        existingUser &&
        existingUser.email?.endsWith(`@${SYNTHETIC_EMAIL_DOMAIN}`)
      ) {
        await admin.auth.admin.updateUserById(existingUser.id, {
          password: internalPassword,
          email_confirm: true,
        });
        const retrySignIn = await supabase.auth.signInWithPassword({
          email: syntheticEmail,
          password: internalPassword,
        });
        if (!retrySignIn.error && retrySignIn.data.user) {
          await claimLegacyDataIfFirstUser(retrySignIn.data.user.id);
          return NextResponse.json({
            authenticated: true,
            isNewAccount: false,
            user: {
              id: retrySignIn.data.user.id,
              username,
              email: syntheticEmail,
            },
          });
        }
      }

      return NextResponse.json(
        { error: createErr.message || "Failed to create username account." },
        { status: 400 }
      );
    }

    if (!created.user) {
      return NextResponse.json(
        { error: "Unable to create user account." },
        { status: 500 }
      );
    }

    const newSignIn = await supabase.auth.signInWithPassword({
      email: syntheticEmail,
      password: internalPassword,
    });

    if (newSignIn.error || !newSignIn.data.user) {
      return NextResponse.json(
        {
          error:
            newSignIn.error?.message ??
            "Account created, but session initialization failed.",
        },
        { status: 500 }
      );
    }

    await claimLegacyDataIfFirstUser(newSignIn.data.user.id);

    return NextResponse.json({
      authenticated: true,
      isNewAccount: true,
      user: {
        id: newSignIn.data.user.id,
        username,
        email: syntheticEmail,
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Username authentication failed.",
      },
      { status: 500 }
    );
  }
}

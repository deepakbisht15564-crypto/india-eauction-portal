import { createClient, type SupabaseClient, type User } from "https://esm.sh/@supabase/supabase-js@2.49.1";

export interface AuthContext {
  admin: SupabaseClient;
  user: User;
  role: "user" | "owner";
}

export async function getAuthContext(request: Request): Promise<AuthContext | null> {
  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return null;

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceRoleKey) throw new Error("Supabase function environment is incomplete");

  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: { user }, error: userError } = await userClient.auth.getUser();
  if (userError || !user) return null;

  const admin = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("role")
    .eq("user_id", user.id)
    .single();
  if (profileError) throw new Error("User profile is unavailable");

  return { admin, user, role: profile.role === "owner" ? "owner" : "user" };
}

export async function currentSubscription(admin: SupabaseClient, userId: string) {
  const { data: activeRecord, error: activeError } = await admin
    .from("subscriptions")
    .select("razorpay_subscription_id,status,current_period_start,current_period_end,cancel_at_cycle_end")
    .eq("user_id", userId)
    .eq("status", "active")
    .gt("current_period_end", new Date().toISOString())
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (activeError) throw new Error("Subscription status is unavailable");
  if (activeRecord) return { record: activeRecord, active: true };

  const { data, error } = await admin
    .from("subscriptions")
    .select("razorpay_subscription_id,status,current_period_start,current_period_end,cancel_at_cycle_end")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error("Subscription status is unavailable");
  return { record: data, active: false };
}

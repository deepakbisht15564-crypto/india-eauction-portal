import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { errorResponse, handleOptions, jsonResponse, verifyHmacHex } from "../_shared/http.ts";
import { epochToIso, getRazorpayConfig, razorpayRequest } from "../_shared/razorpay.ts";

interface WebhookSubscription {
  id: string;
  status: string;
  current_start?: number;
  current_end?: number;
  cancel_at_cycle_end?: boolean;
}

Deno.serve(async (request) => {
  const options = handleOptions(request);
  if (options) return options;
  if (request.method !== "POST") return jsonResponse({ message: "Method not allowed" }, 405);

  try {
    const webhookSecret = Deno.env.get("RAZORPAY_WEBHOOK_SECRET");
    const signature = request.headers.get("x-razorpay-signature") || "";
    if (!webhookSecret) throw new Error("Razorpay webhook secret is not configured");
    const rawBody = await request.text();
    if (!await verifyHmacHex(webhookSecret, rawBody, signature)) {
      return jsonResponse({ message: "Invalid webhook signature." }, 401);
    }

    const event = JSON.parse(rawBody);
    const eventSubscription = event.payload?.subscription?.entity as WebhookSubscription | undefined;
    if (!eventSubscription?.id) return jsonResponse({ received: true, ignored: true });

    const url = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !serviceRoleKey) throw new Error("Supabase function environment is incomplete");
    const admin = createClient(url, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: saved, error: findError } = await admin.from("subscriptions")
      .select("id")
      .eq("razorpay_subscription_id", eventSubscription.id)
      .maybeSingle();
    if (findError) throw findError;
    if (!saved) return jsonResponse({ message: "Subscription record not found; retry this webhook." }, 503);

    const subscription = await razorpayRequest<WebhookSubscription>(
      getRazorpayConfig(),
      `/subscriptions/${encodeURIComponent(eventSubscription.id)}`,
    );
    const { error: updateError } = await admin.from("subscriptions").update({
      status: subscription.status,
      current_period_start: epochToIso(subscription.current_start),
      current_period_end: epochToIso(subscription.current_end),
      cancel_at_cycle_end: Boolean(subscription.cancel_at_cycle_end),
      updated_at: new Date().toISOString(),
    }).eq("id", saved.id);
    if (updateError) throw updateError;
    return jsonResponse({ received: true });
  } catch (error) {
    console.error("billing-webhook failed", error);
    return errorResponse(error);
  }
});

import { getAuthContext } from "../_shared/auth.ts";
import { errorResponse, handleOptions, jsonResponse, verifyHmacHex } from "../_shared/http.ts";
import { epochToIso, getRazorpayConfig, razorpayRequest } from "../_shared/razorpay.ts";

interface RazorpaySubscription {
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
    const context = await getAuthContext(request);
    if (!context) return jsonResponse({ code: "login_required", message: "Log in to confirm your payment." }, 401);
    const body = await request.json();
    const subscriptionId = typeof body.razorpay_subscription_id === "string" ? body.razorpay_subscription_id : "";
    const paymentId = typeof body.razorpay_payment_id === "string" ? body.razorpay_payment_id : "";
    const signature = typeof body.razorpay_signature === "string" ? body.razorpay_signature : "";
    if (!subscriptionId || !paymentId || !signature) {
      return jsonResponse({ message: "Razorpay did not return a complete payment confirmation." }, 400);
    }

    const { data: saved, error: savedError } = await context.admin
      .from("subscriptions")
      .select("id,razorpay_subscription_id")
      .eq("user_id", context.user.id)
      .eq("razorpay_subscription_id", subscriptionId)
      .maybeSingle();
    if (savedError) throw savedError;
    if (!saved) return jsonResponse({ message: "This checkout does not belong to your account." }, 403);

    const config = getRazorpayConfig();
    const validSignature = await verifyHmacHex(
      config.keySecret,
      `${subscriptionId}|${paymentId}`,
      signature,
    );
    if (!validSignature) return jsonResponse({ message: "Payment signature verification failed." }, 400);

    const subscription = await razorpayRequest<RazorpaySubscription>(
      config,
      `/subscriptions/${encodeURIComponent(subscriptionId)}`,
    );
    const { error: updateError } = await context.admin.from("subscriptions").update({
      status: subscription.status,
      current_period_start: epochToIso(subscription.current_start),
      current_period_end: epochToIso(subscription.current_end),
      cancel_at_cycle_end: Boolean(subscription.cancel_at_cycle_end),
      updated_at: new Date().toISOString(),
    }).eq("id", saved.id);
    if (updateError) throw updateError;

    return jsonResponse({
      verified: true,
      active: subscription.status === "active",
      message: subscription.status === "active"
        ? "Payment verified and subscription is active."
        : "Payment verified. Subscription activation is pending confirmation from Razorpay.",
    });
  } catch (error) {
    console.error("verify-payment failed", error);
    return errorResponse(error);
  }
});

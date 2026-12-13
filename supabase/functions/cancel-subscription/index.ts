import { getAuthContext, currentSubscription } from "../_shared/auth.ts";
import { errorResponse, handleOptions, jsonResponse } from "../_shared/http.ts";
import { getRazorpayConfig, razorpayRequest } from "../_shared/razorpay.ts";

Deno.serve(async (request) => {
  const options = handleOptions(request);
  if (options) return options;
  if (request.method !== "POST") return jsonResponse({ message: "Method not allowed" }, 405);

  try {
    const context = await getAuthContext(request);
    if (!context) return jsonResponse({ code: "login_required", message: "Log in to manage your subscription." }, 401);
    const { record, active } = await currentSubscription(context.admin, context.user.id);
    if (!active || !record?.razorpay_subscription_id) {
      return jsonResponse({ message: "There is no active subscription to cancel." }, 409);
    }
    if (record.cancel_at_cycle_end) {
      return jsonResponse({ message: "Subscription renewal is already cancelled." }, 409);
    }

    const config = getRazorpayConfig();
    await razorpayRequest(
      config,
      `/subscriptions/${encodeURIComponent(record.razorpay_subscription_id)}/cancel`,
      "POST",
      { cancel_at_cycle_end: 1 },
    );
    const { error: updateError } = await context.admin.from("subscriptions").update({
      cancel_at_cycle_end: true,
      updated_at: new Date().toISOString(),
    }).eq("razorpay_subscription_id", record.razorpay_subscription_id)
      .eq("user_id", context.user.id);
    if (updateError) throw updateError;

    return jsonResponse({ cancelled: true, message: "Renewal cancelled. Current access remains until the billing period ends." });
  } catch (error) {
    console.error("cancel-subscription failed", error);
    return errorResponse(error);
  }
});

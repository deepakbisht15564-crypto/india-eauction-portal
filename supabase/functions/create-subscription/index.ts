import { getAuthContext, currentSubscription } from "../_shared/auth.ts";
import { errorResponse, handleOptions, jsonResponse } from "../_shared/http.ts";
import { getRazorpayConfig, razorpayRequest } from "../_shared/razorpay.ts";

interface RazorpayPlan {
  period: string;
  interval: number;
  item: { amount: number; currency: string };
}

interface RazorpaySubscription {
  id: string;
  status: string;
}

Deno.serve(async (request) => {
  const options = handleOptions(request);
  if (options) return options;
  if (request.method !== "POST") return jsonResponse({ message: "Method not allowed" }, 405);

  try {
    const context = await getAuthContext(request);
    if (!context) return jsonResponse({ code: "login_required", message: "Log in before subscribing." }, 401);
    if (context.role === "owner") return jsonResponse({ message: "Owner accounts do not need a subscription." }, 400);

    const { active } = await currentSubscription(context.admin, context.user.id);
    if (active) return jsonResponse({ message: "Your subscription is already active." }, 409);

    const config = getRazorpayConfig();
    const { data: pending, error: pendingError } = await context.admin
      .from("subscriptions")
      .select("razorpay_subscription_id")
      .eq("user_id", context.user.id)
      .in("status", ["created", "authenticated"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (pendingError) throw pendingError;
    if (pending) {
      return jsonResponse({ keyId: config.keyId, subscriptionId: pending.razorpay_subscription_id });
    }

    const plan = await razorpayRequest<RazorpayPlan>(config, `/plans/${encodeURIComponent(config.planId)}`);
    if (plan.item?.amount !== 150000 || plan.item?.currency !== "INR" ||
        plan.period !== "monthly" || plan.interval !== 1) {
      return jsonResponse({ message: "The configured Razorpay plan must be ₹1,500 every month." }, 503);
    }

    const subscription = await razorpayRequest<RazorpaySubscription>(config, "/subscriptions", "POST", {
      plan_id: config.planId,
      total_count: 120,
      quantity: 1,
      customer_notify: 1,
      notes: { user_id: context.user.id },
    });

    const { error: saveError } = await context.admin.from("subscriptions").insert({
      user_id: context.user.id,
      razorpay_subscription_id: subscription.id,
      status: subscription.status || "created",
    });
    if (saveError) {
      try {
        await razorpayRequest(config, `/subscriptions/${encodeURIComponent(subscription.id)}/cancel`, "POST", {
          cancel_at_cycle_end: 0,
        });
      } catch (cancelError) {
        console.error("Could not cancel an unrecorded Razorpay subscription", cancelError);
      }
      throw new Error("The new subscription could not be saved. No payment was confirmed; please retry.");
    }

    return jsonResponse({ keyId: config.keyId, subscriptionId: subscription.id });
  } catch (error) {
    console.error("create-subscription failed", error);
    return errorResponse(error);
  }
});

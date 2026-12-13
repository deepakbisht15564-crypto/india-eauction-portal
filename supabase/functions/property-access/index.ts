import { getAuthContext, currentSubscription } from "../_shared/auth.ts";
import { errorResponse, handleOptions, jsonResponse } from "../_shared/http.ts";

Deno.serve(async (request) => {
  const options = handleOptions(request);
  if (options) return options;
  if (request.method !== "POST") return jsonResponse({ message: "Method not allowed" }, 405);

  try {
    const context = await getAuthContext(request);
    if (!context) return jsonResponse({ code: "login_required", message: "Log in to view property details." }, 401);
    const { admin, user, role } = context;
    const body = await request.json();
    const propertyId = typeof body.propertyId === "string" ? body.propertyId.trim() : "";
    if (!propertyId || propertyId.length > 200) {
      return jsonResponse({ message: "A valid property identifier is required." }, 400);
    }

    const { data: row, error: propertyError } = await admin
      .from("auction_properties")
      .select("payload")
      .eq("id", propertyId)
      .eq("is_active", true)
      .maybeSingle();
    if (propertyError) throw propertyError;
    if (!row) return jsonResponse({ message: "This listing is no longer available." }, 404);

    if (role === "owner") {
      return jsonResponse({ property: row.payload, usage: { remaining: "unlimited" } });
    }

    const { record: subscription, active } = await currentSubscription(admin, user.id);
    if (!active || !subscription?.current_period_start) {
      return jsonResponse({
        code: "subscription_required",
        message: "A BidEstate Plus subscription is required to unlock full property details and downloads.",
      }, 402);
    }

    const periodStart = new Date(subscription.current_period_start).toISOString().slice(0, 10);
    const { data: allowed, error: quotaError } = await admin.rpc("consume_property_access", {
      p_user_id: user.id,
      p_property_id: propertyId,
      p_period_start: periodStart,
    });
    if (quotaError) throw quotaError;
    if (!allowed) {
      return jsonResponse({
        code: "property_limit_reached",
        message: "You have unlocked 200 unique properties this billing period. Your limit resets with your next subscription period.",
      }, 429);
    }

    const { count, error: countError } = await admin
      .from("property_accesses")
      .select("property_id", { count: "exact", head: true })
      .eq("user_id", user.id)
      .eq("period_start", periodStart);
    if (countError) throw countError;
    return jsonResponse({
      property: row.payload,
      usage: { remaining: Math.max(0, 200 - (count || 0)) },
    });
  } catch (error) {
    console.error("property-access failed", error);
    return errorResponse(error);
  }
});

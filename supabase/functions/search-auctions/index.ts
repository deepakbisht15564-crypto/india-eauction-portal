import { getAuthContext, currentSubscription } from "../_shared/auth.ts";
import { errorResponse, handleOptions, jsonResponse } from "../_shared/http.ts";

Deno.serve(async (request) => {
  const options = handleOptions(request);
  if (options) return options;
  if (request.method !== "POST") return jsonResponse({ message: "Method not allowed" }, 405);

  try {
    const context = await getAuthContext(request);
    if (!context) return jsonResponse({ code: "login_required", message: "Log in to search auction properties." }, 401);
    const { admin, user, role } = context;
    const body = await request.json();
    const { record: subscription, active: subscriptionActive } = await currentSubscription(admin, user.id);
    const isOwner = role === "owner";

    if (body.action === "status") {
      const { data: usage, error: usageError } = await admin
        .from("free_search_usage")
        .select("searches_used")
        .eq("user_id", user.id)
        .maybeSingle();
      if (usageError) throw usageError;

      let detailsRemaining: number | null = null;
      if (subscriptionActive && subscription?.current_period_start) {
        const periodStart = new Date(subscription.current_period_start).toISOString().slice(0, 10);
        const { count, error: countError } = await admin
          .from("property_accesses")
          .select("property_id", { count: "exact", head: true })
          .eq("user_id", user.id)
          .eq("period_start", periodStart);
        if (countError) throw countError;
        detailsRemaining = Math.max(0, 200 - (count || 0));
      }

      return jsonResponse({
        isOwner,
        subscriptionActive,
        searchesRemaining: isOwner || subscriptionActive ? null : Math.max(0, 2 - (usage?.searches_used || 0)),
        detailsRemaining: isOwner ? null : detailsRemaining,
        canCancel: Boolean(subscriptionActive && subscription?.razorpay_subscription_id && !subscription.cancel_at_cycle_end),
      });
    }

    if (body.action !== "search") {
      return jsonResponse({ message: "Choose a supported search action." }, 400);
    }
    if (!isOwner && !subscriptionActive) {
      const { data: usedCount, error: usageError } = await admin.rpc("consume_free_search", { p_user_id: user.id });
      if (usageError) throw usageError;
      if (usedCount > 2) {
        return jsonResponse({
          code: "subscription_required",
          message: "Your two free searches are used. Subscribe to continue searching and unlock property details.",
        }, 402);
      }
    }

    let query = admin.from("auction_properties")
      .select("id,property_name,location,state,bank,asset_type,auction_date,reserve_price,payload")
      .eq("is_active", true);
    const keyword = typeof body.keyword === "string" ? body.keyword.trim().slice(0, 100) : "";
    const state = typeof body.state === "string" ? body.state.trim().slice(0, 80) : "";
    const bank = typeof body.bank === "string" ? body.bank.trim().slice(0, 100) : "";
    if (keyword) {
      const safeKeyword = keyword.replace(/[\\%_]/g, "\\$&");
      query = query.ilike("search_text", `%${safeKeyword}%`);
    }
    if (state) query = query.ilike("state", state);
    if (bank) query = query.ilike("bank", `%${bank.replace(/[\\%_]/g, "\\$&")}%`);

    const { data: rows, error: searchError } = await query.limit(30);
    if (searchError) throw searchError;
    let detailsRemaining: number | null = null;
    if (subscriptionActive && subscription?.current_period_start) {
      const periodStart = new Date(subscription.current_period_start).toISOString().slice(0, 10);
      const { count, error: countError } = await admin
        .from("property_accesses")
        .select("property_id", { count: "exact", head: true })
        .eq("user_id", user.id)
        .eq("period_start", periodStart);
      if (countError) throw countError;
      detailsRemaining = Math.max(0, 200 - (count || 0));
    }

    const { data: usage, error: usageError } = await admin
      .from("free_search_usage")
      .select("searches_used")
      .eq("user_id", user.id)
      .maybeSingle();
    if (usageError) throw usageError;

    return jsonResponse({
      properties: (rows || []).map((row) => ({
        id: row.id,
        property: row.property_name,
        location: row.location,
        state: row.state,
        bank: row.bank,
        assetType: row.asset_type,
        auctionDate: row.auction_date,
        reservePrice: row.reserve_price,
        imageUrl: row.payload?.imageUrl || null,
        imageAlt: row.payload?.imageAlt || null,
        noticeSourceType: row.payload?.noticeSourceType || "official",
        verificationLevel: row.payload?.verificationLevel || "official-bank-listing",
      })),
      isOwner,
      subscriptionActive,
      searchesRemaining: isOwner || subscriptionActive ? null : Math.max(0, 2 - (usage?.searches_used || 0)),
      detailsRemaining: isOwner ? null : detailsRemaining,
    });
  } catch (error) {
    console.error("search-auctions failed", error);
    return errorResponse(error);
  }
});

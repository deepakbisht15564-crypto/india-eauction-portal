import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { errorResponse, handleOptions, jsonResponse } from "../_shared/http.ts";

Deno.serve(async (request) => {
  const options = handleOptions(request);
  if (options) return options;
  if (request.method !== "POST") return jsonResponse({ message: "Method not allowed" }, 405);

  try {
    const configuredSecret = Deno.env.get("AUCTION_INGEST_SECRET");
    const providedSecret = request.headers.get("x-ingest-secret") || "";
    if (!configuredSecret || providedSecret.length !== configuredSecret.length) {
      return jsonResponse({ message: "Auction sync is not authorized." }, 401);
    }
    let difference = 0;
    for (let index = 0; index < configuredSecret.length; index += 1) {
      difference |= configuredSecret.charCodeAt(index) ^ providedSecret.charCodeAt(index);
    }
    if (difference !== 0) return jsonResponse({ message: "Auction sync is not authorized." }, 401);

    const url = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !serviceRoleKey) throw new Error("Supabase function environment is incomplete");
    const body = await request.json();
    const auctions = Array.isArray(body.auctions) ? body.auctions : [];
    if (body.isDemo) {
      return jsonResponse({ message: "Demo datasets are not accepted." }, 400);
    }
    if (auctions.length === 0 && body.collectionComplete !== true) {
      return jsonResponse({ message: "An empty dataset requires a completed collection result." }, 400);
    }
    const admin = createClient(url, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await admin.rpc("sync_auction_properties", { p_listings: auctions });
    if (error) throw error;
    return jsonResponse({ synced: data, checkedAt: body.checkedAt || body.updatedAt || null });
  } catch (error) {
    console.error("ingest-auctions failed", error);
    return errorResponse(error);
  }
});

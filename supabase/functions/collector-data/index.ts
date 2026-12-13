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
    const admin = createClient(url, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await admin.from("auction_properties")
      .select("payload")
      .eq("is_active", true)
      .range(0, 4999);
    if (error) throw error;
    return jsonResponse({ isDemo: false, auctions: (data || []).map((row) => row.payload) });
  } catch (error) {
    console.error("collector-data failed", error);
    return errorResponse(error);
  }
});

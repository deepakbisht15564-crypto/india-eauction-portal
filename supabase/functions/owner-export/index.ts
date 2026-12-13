import { getAuthContext } from "../_shared/auth.ts";
import { errorResponse, handleOptions, jsonResponse } from "../_shared/http.ts";

Deno.serve(async (request) => {
  const options = handleOptions(request);
  if (options) return options;
  if (request.method !== "POST") return jsonResponse({ message: "Method not allowed" }, 405);

  try {
    const context = await getAuthContext(request);
    if (!context) return jsonResponse({ code: "login_required", message: "Log in to access the owner export." }, 401);
    if (context.role !== "owner") {
      return jsonResponse({ message: "Owner access is required for the full-directory export." }, 403);
    }
    const { data, error } = await context.admin
      .from("auction_properties")
      .select("payload")
      .eq("is_active", true)
      .order("auction_date")
      .range(0, 4999);
    if (error) throw error;
    return jsonResponse({ properties: (data || []).map((row) => row.payload) });
  } catch (error) {
    console.error("owner-export failed", error);
    return errorResponse(error);
  }
});

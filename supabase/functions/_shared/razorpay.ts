export interface RazorpayConfig {
  keyId: string;
  keySecret: string;
  planId: string;
}

export function getRazorpayConfig(): RazorpayConfig {
  const keyId = Deno.env.get("RAZORPAY_KEY_ID");
  const keySecret = Deno.env.get("RAZORPAY_KEY_SECRET");
  const planId = Deno.env.get("RAZORPAY_PLAN_ID");
  if (!keyId || !keySecret || !planId) throw new Error("Razorpay subscription settings are incomplete");
  return { keyId, keySecret, planId };
}

export async function razorpayRequest<T>(
  config: RazorpayConfig,
  path: string,
  method = "GET",
  body?: Record<string, unknown>,
): Promise<T> {
  const response = await fetch(`https://api.razorpay.com/v1${path}`, {
    method,
    headers: {
      Authorization: `Basic ${btoa(`${config.keyId}:${config.keySecret}`)}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const result = await response.json();
  if (!response.ok) {
    const description = result?.error?.description || "Razorpay request failed";
    throw new Error(description);
  }
  return result as T;
}

export function epochToIso(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  return new Date(value * 1000).toISOString();
}

const config = window.BIDESTATE_CONFIG || {};
const configured = Boolean(config.supabaseUrl && config.supabaseAnonKey && window.supabase);
const supabase = configured ? window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey) : null;
const authForm = document.querySelector("#authForm");
const authMessage = document.querySelector("#authMessage");
const loginTab = document.querySelector("#loginTab");
const signupTab = document.querySelector("#signupTab");
let mode = location.hash === "#create-account" ? "signup" : "login";
let checkoutPending = false;

function setMessage(message, success = false) {
  authMessage.textContent = message;
  authMessage.classList.toggle("success", success);
}

function setMode(nextMode) {
  mode = nextMode;
  const isSignup = mode === "signup";
  loginTab.classList.toggle("active", !isSignup);
  signupTab.classList.toggle("active", isSignup);
  loginTab.setAttribute("aria-selected", String(!isSignup));
  signupTab.setAttribute("aria-selected", String(isSignup));
  document.querySelector("#nameField").hidden = !isSignup;
  document.querySelector("#fullName").required = isSignup;
  document.querySelector("#password").autocomplete = isSignup ? "new-password" : "current-password";
  document.querySelector("#authHeading").textContent = isSignup ? "Create your account" : "Welcome back";
  document.querySelector("#authIntro").textContent = isSignup
    ? "Create a free account to begin with two property searches."
    : "Log in to search auctions and manage your access.";
  document.querySelector("#authSubmit").innerHTML = isSignup ? "Create free account <span aria-hidden=\"true\">→</span>" : "Log in <span aria-hidden=\"true\">→</span>";
  setMessage("");
}

async function showAccount(user) {
  document.querySelector("#authTabs").hidden = true;
  authForm.hidden = true;
  document.querySelector("#accountCard").hidden = false;
  document.querySelector("#accountEmail").textContent = user.email || "Signed-in user";
  document.querySelector("#authHeading").textContent = "Your account";
  document.querySelector("#authIntro").textContent = "Manage your auction research access and subscription.";
  document.querySelector("#authMessage").textContent = "";
  try {
    const { data, error } = await supabase.functions.invoke("search-auctions", { body: { action: "status" } });
    if (error) throw error;
    const status = data.subscriptionActive
      ? `Plus active · ${data.detailsRemaining} of 200 property unlocks available this billing period.`
      : data.isOwner
        ? "Owner account · unlimited detail views and downloads."
        : `${data.searchesRemaining} of 2 free searches remaining.`;
    document.querySelector("#membershipStatus").textContent = status;
    document.querySelector("#subscribeButton").hidden = Boolean(data.isOwner || data.subscriptionActive);
    document.querySelector("#cancelButton").hidden = !data.canCancel;
    document.querySelector("#ownerLink").hidden = !data.isOwner;
    document.querySelector("#planButton").hidden = Boolean(data.isOwner || data.subscriptionActive);
  } catch (error) {
    document.querySelector("#membershipStatus").textContent = error.message || "Membership status could not be loaded.";
  }
}

async function continueAfterAuth(user) {
  const next = new URLSearchParams(location.search).get("next");
  if (next) {
    const destination = new URL(next, location.href);
    if (destination.origin === location.origin && !destination.pathname.endsWith("/login.html")) {
      location.assign(destination.href);
      return;
    }
  }
  await showAccount(user);
}

async function refreshSession() {
  if (!configured) {
    setMessage("Account service is not configured. Add the Supabase project URL and public anon key to supabase-config.js.");
    document.querySelector("#authSubmit").disabled = true;
    document.querySelector("#planButton").disabled = true;
    document.querySelector("#subscribeButton").disabled = true;
    return;
  }
  const { data: { session } } = await supabase.auth.getSession();
  if (session?.user) await showAccount(session.user);
}

authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!configured) return;
  const button = document.querySelector("#authSubmit");
  button.disabled = true;
  setMessage(mode === "signup" ? "Creating your account…" : "Signing in…");
  try {
    const email = document.querySelector("#email").value.trim();
    const password = document.querySelector("#password").value;
    if (mode === "signup") {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: { data: { full_name: document.querySelector("#fullName").value.trim() } }
      });
      if (error) throw error;
      if (data.session) {
        await continueAfterAuth(data.user);
      } else {
        setMessage("Account created. Check your email to confirm your address, then log in.", true);
      }
    } else {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      await continueAfterAuth(data.user);
    }
  } catch (error) {
    setMessage(error.message || "We could not complete that account request.");
  } finally {
    button.disabled = false;
  }
});

loginTab.addEventListener("click", () => setMode("login"));
signupTab.addEventListener("click", () => setMode("signup"));
document.querySelector("#logoutButton").addEventListener("click", async () => {
  const { error } = await supabase.auth.signOut();
  if (error) return setMessage(error.message);
  location.href = "index.html";
});

async function startSubscription() {
  if (checkoutPending) return;
  if (!configured) return setMessage("Subscription service is not configured yet.");
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) {
    setMode("login");
    setMessage("Log in or create a free account before subscribing.");
    document.querySelector("#email").focus();
    return;
  }
  if (!config.razorpayKeyId || !window.Razorpay) {
    setMessage("Secure checkout is not configured yet. Please try again later.");
    return;
  }
  checkoutPending = true;
  document.querySelectorAll("#subscribeButton, #planButton").forEach((button) => { button.disabled = true; });
  setMessage("Preparing secure checkout…");
  try {
    const { data, error } = await supabase.functions.invoke("create-subscription", { body: {} });
    if (error) throw error;
    const checkout = new Razorpay({
      key: data.keyId,
      subscription_id: data.subscriptionId,
      name: "BidEstate Plus",
      description: "Monthly access to Indian property auction details",
      prefill: { email: session.user.email },
      theme: { color: "#245c47" },
      handler: async (response) => {
        setMessage("Verifying payment securely…");
        try {
          const { data: verification, error: verifyError } = await supabase.functions.invoke("verify-payment", { body: response });
          if (verifyError) throw verifyError;
          await showAccount(session.user);
          setMessage(verification.message, verification.active);
        } catch (error) {
          setMessage(error.message || "Payment was received, but confirmation is still pending. Refresh your account in a moment.");
        } finally {
          checkoutPending = false;
          document.querySelectorAll("#subscribeButton, #planButton").forEach((button) => { button.disabled = false; });
        }
      },
      modal: {
        ondismiss: () => {
          checkoutPending = false;
          document.querySelectorAll("#subscribeButton, #planButton").forEach((button) => { button.disabled = false; });
          setMessage("Checkout closed. No subscription was confirmed.");
        }
      }
    });
    checkout.open();
  } catch (error) {
    checkoutPending = false;
    document.querySelectorAll("#subscribeButton, #planButton").forEach((button) => { button.disabled = false; });
    setMessage(error.message || "Secure checkout could not be started.");
  }
}

document.querySelector("#subscribeButton").addEventListener("click", startSubscription);
document.querySelector("#planButton").addEventListener("click", startSubscription);
document.querySelector("#cancelButton").addEventListener("click", async () => {
  if (!confirm("Cancel your subscription renewal? Access remains available until the current billing period ends.")) return;
  const { error } = await supabase.functions.invoke("cancel-subscription", { body: {} });
  if (error) return setMessage(error.message || "The renewal could not be cancelled.");
  await refreshSession();
  setMessage("Renewal cancellation requested. Your current access continues until the end of this billing period.", true);
});

setMode(mode);
refreshSession();

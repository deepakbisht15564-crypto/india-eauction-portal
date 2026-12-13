const config = window.BIDESTATE_CONFIG || {};
const backendReady = Boolean(config.supabaseUrl && config.supabaseAnonKey && window.supabase);
const supabase = backendReady
  ? window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey)
  : null;

const grid = document.querySelector("#propertyGrid");
const searchForm = document.querySelector("#auctionSearchForm");
const searchMessage = document.querySelector("#searchMessage");
const searchAllowance = document.querySelector("#searchAllowance");
const resultsHeading = document.querySelector("#resultsHeading");
const detailDialog = document.querySelector("#detailDialog");
const detailContent = document.querySelector("#detailContent");
const toast = document.querySelector("#toast");
let currentAccount = null;
let toastTimer;

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2800);
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
  })[char]);
}

function propertyImage(item) {
  let image = item.imageUrl || "";
  try {
    if (!image || new URL(image).protocol !== "https:") image = "assets/property-placeholder.svg";
  } catch {
    image = "assets/property-placeholder.svg";
  }
  return escapeHtml(image);
}

function addImageFallback(image) {
  image.addEventListener("error", () => {
    if (image.getAttribute("src") === "assets/property-placeholder.svg") return;
    image.src = "assets/property-placeholder.svg";
    image.closest(".property-card-image, .detail-image-wrap")
      ?.querySelector(".property-image-note")
      ?.replaceChildren(document.createTextNode("Official image unavailable"));
  }, { once: true });
}

function signIn() {
  const next = encodeURIComponent(`${location.pathname}${location.search}#auctions`);
  location.href = `login.html?next=${next}`;
}

async function invoke(name, body) {
  if (!supabase) throw new Error("The secure membership service is not configured yet.");
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) {
    let message = error.message || "The request could not be completed.";
    try {
      const detail = await error.context?.json();
      if (detail?.message) message = detail.message;
      if (detail?.code === "subscription_required") {
        location.href = "login.html#subscribe";
      }
      if (detail?.code === "login_required") signIn();
    } catch {
      if (error.context?.status === 401) signIn();
    }
    throw new Error(message);
  }
  return data;
}

async function updateAllowance() {
  if (!backendReady) {
    searchAllowance.textContent = "Secure search will be available after account setup";
    searchMessage.textContent = "Membership is not configured yet. Add the Supabase project settings to enable secure search and payments.";
    return;
  }
  const { data: sessionData } = await supabase.auth.getSession();
  currentAccount = sessionData.session?.user || null;
  if (!currentAccount) {
    searchAllowance.innerHTML = '<span class="allowance-dot"></span> Sign in to use your 2 free searches';
    return;
  }
  try {
    const status = await invoke("search-auctions", { action: "status" });
    if (status.isOwner) {
      searchAllowance.textContent = "Owner account · unlimited access";
    } else if (status.subscriptionActive) {
      searchAllowance.textContent = `${status.detailsRemaining} of 200 property unlocks remaining this billing month`;
    } else {
      searchAllowance.textContent = `${status.searchesRemaining} of 2 free searches remaining`;
    }
  } catch (error) {
    searchAllowance.textContent = error.message;
  }
}

function renderProperties(properties) {
  resultsHeading.hidden = false;
  document.querySelector("#resultsCount").textContent = `${properties.length} ${properties.length === 1 ? "property" : "properties"}`;
  if (!properties.length) {
    grid.innerHTML = '<div class="empty-results">No matching auction listings were found. Try a broader location or state.</div>';
    return;
  }
  grid.innerHTML = properties.map((item) => `
    <article class="property-card">
      <div class="property-card-image">
        <img src="${propertyImage(item)}" alt="${escapeHtml(item.imageUrl ? item.imageAlt || "Image from official listing" : "No official property photo available")}" loading="lazy" />
        <span class="property-type">${escapeHtml(item.assetType || "Property auction")}</span>
        ${item.imageUrl ? '<span class="property-image-note">Official listing image</span>' : '<span class="property-image-note">No official photo available</span>'}
      </div>
      <div class="property-card-body">
        <div class="property-meta"><span>${escapeHtml(item.bank || "Auction authority")}</span><span>${escapeHtml(item.auctionDate || "Date in notice")}</span></div>
        <h3>${escapeHtml(item.property || "Auction property")}</h3>
        <p class="property-card-location">${escapeHtml([item.location, item.state].filter(Boolean).join(", "))}</p>
        <p class="source-verification">${item.verificationLevel === "official-notice-text" ? "✓ Details parsed from official sale notice" : "✓ Official bank/portal listing"}</p>
        <div class="property-card-bottom">
          <div><span class="reserve-label">Reserve price</span><strong class="reserve-value">${escapeHtml(item.reservePrice || "See sale notice")}</strong></div>
          <button class="details-button" type="button" data-property-id="${escapeHtml(item.id)}">View details ↗</button>
        </div>
      </div>
    </article>
  `).join("");
  grid.querySelectorAll("[data-property-id]").forEach((button) => {
    button.addEventListener("click", () => openProperty(button.dataset.propertyId));
  });
  grid.querySelectorAll(".property-card-image img").forEach(addImageFallback);
}

async function openProperty(id) {
  try {
    searchMessage.className = "search-message";
    searchMessage.textContent = "Loading secure property details…";
    const result = await invoke("property-access", { propertyId: id });
    searchMessage.textContent = "";
    renderPropertyDetails(result.property, result.usage);
    detailDialog.showModal();
    document.body.classList.add("dialog-open");
  } catch (error) {
    searchMessage.className = "search-message error";
    searchMessage.textContent = error.message;
  }
}

function safeNoticeUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
}

function renderPropertyDetails(item, usage) {
  const facts = [
    ["Reserve price", item.reservePrice],
    ["EMD", item.emd],
    ["Auction date", item.auctionDate],
    ["Inspection date", item.inspectionDate],
    ["Area", item.area],
    ["Possession", item.possessionType],
    ["Bank / authority", item.bank],
    ["Source", item.sourceName]
  ].filter(([, value]) => value);
  const noticeUrl = safeNoticeUrl(item.noticeUrl);
  detailContent.innerHTML = `
    <div class="detail-image-wrap">
      <img class="detail-content-image" src="${propertyImage(item)}" alt="${escapeHtml(item.imageUrl ? item.imageAlt || "Image from official listing" : "No official property photo available")}" />
      <span class="property-image-note">${item.imageUrl ? "Official listing image" : "No official photo available"}</span>
    </div>
    <div class="detail-content-body">
      <p class="eyebrow">${escapeHtml(item.assetType || "PROPERTY AUCTION")} · ${escapeHtml(item.bank || "")}</p>
      <h2 id="detailTitle">${escapeHtml(item.property || "Auction property")}</h2>
      <p>${escapeHtml([item.location, item.state].filter(Boolean).join(", "))}</p>
      <div class="detail-facts">${facts.map(([label, value]) => `
        <div class="detail-fact"><small>${escapeHtml(label)}</small><strong>${escapeHtml(value)}</strong></div>
      `).join("")}</div>
      <div class="detail-actions">
        <button class="button button-green" id="downloadProperty" type="button">Download details ↓</button>
        ${noticeUrl ? `<a class="button button-dark" href="${escapeHtml(noticeUrl)}" target="_blank" rel="noopener noreferrer">Open sale notice ↗</a>` : ""}
      </div>
      <p class="source-note">${item.verificationLevel === "official-notice-text" ? "Details parsed from the original official sale notice." : "Listing details are from an official bank or auction portal page."} Access this property once; you can revisit and download it again during your current billing period. Remaining property unlocks: ${usage?.remaining ?? "unlimited"}. Confirm the current auction status with the issuing institution before taking action.</p>
    </div>
  `;
  addImageFallback(detailContent.querySelector(".detail-content-image"));
  document.querySelector("#downloadProperty").addEventListener("click", () => downloadSpreadsheet([item]));
}

function xmlEscape(value) {
  return String(value ?? "").replace(/[&<>"]/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"
  })[char]);
}

function downloadSpreadsheet(properties) {
  const columns = [
    ["Property", "property"], ["Asset type", "assetType"], ["Area", "area"],
    ["Location", "location"], ["State", "state"], ["Bank / authority", "bank"],
    ["Reserve price", "reservePrice"], ["Auction date", "auctionDate"],
    ["Inspection date", "inspectionDate"], ["EMD", "emd"],
    ["Possession", "possessionType"], ["Verification", "verificationLevel"],
    ["Source", "sourceName"], ["Sale notice URL", "noticeUrl"],
    ["Official image URL", "imageUrl"], ["Image source page", "imageSourceUrl"]
  ];
  const rows = properties.map((item) => `<Row>${columns.map(([, key]) =>
    `<Cell><Data ss:Type="String">${xmlEscape(item[key])}</Data></Cell>`
  ).join("")}</Row>`).join("");
  const headers = `<Row>${columns.map(([label]) =>
    `<Cell><Data ss:Type="String">${xmlEscape(label)}</Data></Cell>`
  ).join("")}</Row>`;
  const xml = `<?xml version="1.0"?>
    <Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
      <Worksheet ss:Name="Auction property"><Table>${headers}${rows}</Table></Worksheet>
    </Workbook>`;
  const blob = new Blob([xml], { type: "application/vnd.ms-excel" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `bidestate-auction-details-${new Date().toISOString().slice(0, 10)}.xls`;
  link.click();
  URL.revokeObjectURL(url);
}

searchForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const { data: sessionData } = await supabase?.auth.getSession() || { data: { session: null } };
  currentAccount = sessionData.session?.user || null;
  if (!currentAccount) {
    signIn();
    return;
  }
  const submit = searchForm.querySelector("button[type=submit]");
  submit.disabled = true;
  searchMessage.className = "search-message";
  searchMessage.textContent = "Searching upcoming auctions…";
  try {
    const result = await invoke("search-auctions", {
      action: "search",
      keyword: document.querySelector("#keywordInput").value.trim(),
      state: document.querySelector("#stateSelect").value,
      bank: document.querySelector("#bankSelect").value
    });
    searchMessage.className = "search-message success";
    searchMessage.textContent = result.isOwner
      ? "Owner access · no search limits."
      : result.subscriptionActive
        ? `Search complete · ${result.detailsRemaining} property unlocks remaining this billing month.`
        : `${result.searchesRemaining} free ${result.searchesRemaining === 1 ? "search" : "searches"} remaining.`;
    document.querySelector("#resultsTitle").textContent = "Auction properties";
    renderProperties(result.properties || []);
    await updateAllowance();
  } catch (error) {
    searchMessage.className = "search-message error";
    searchMessage.textContent = error.message;
    await updateAllowance();
  } finally {
    submit.disabled = false;
  }
});

document.querySelector("#closeDetail").addEventListener("click", () => detailDialog.close());
detailDialog.addEventListener("close", () => document.body.classList.remove("dialog-open"));
detailDialog.addEventListener("click", (event) => {
  if (event.target === detailDialog) detailDialog.close();
});

if (!backendReady) {
  searchForm.querySelectorAll("input, select, button").forEach((control) => { control.disabled = true; });
  searchMessage.className = "search-message error";
  searchMessage.textContent = "Secure membership setup is required before property searches can be enabled.";
}
updateAllowance();

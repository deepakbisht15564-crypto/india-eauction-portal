const toast = document.querySelector("#toast");

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove("show"), 2200);
}

document.querySelectorAll("[data-watch]").forEach((button) => {
  button.addEventListener("click", () => {
    button.classList.toggle("active");
    showToast(button.classList.contains("active") ? "Added to your watchlist" : "Removed from watchlist");
  });
});

document.querySelectorAll("[data-place-bid]").forEach((button) => {
  button.addEventListener("click", () => {
    const bid = document.querySelector("[data-bid]");
    const current = Number(bid.textContent.replace(/[^0-9]/g, ""));
    bid.textContent = `$${(current + 200).toLocaleString()}`;
    showToast("Bid placed successfully");
  });
});

const categories = document.querySelectorAll(".category");
const cards = document.querySelectorAll(".lot-card");
categories.forEach((category) => {
  category.addEventListener("click", () => {
    categories.forEach((item) => item.classList.remove("active"));
    category.classList.add("active");
    const selected = category.dataset.category;
    cards.forEach((card) => {
      card.classList.toggle("hidden", selected !== "All" && card.dataset.category !== selected);
    });
  });
});

const searchPanel = document.querySelector("#searchPanel");
document.querySelector("#searchButton").addEventListener("click", () => {
  searchPanel.classList.add("open");
  searchPanel.setAttribute("aria-hidden", "false");
  setTimeout(() => document.querySelector("#searchInput").focus(), 250);
});
document.querySelector("#closeSearch").addEventListener("click", () => {
  searchPanel.classList.remove("open");
  searchPanel.setAttribute("aria-hidden", "true");
});

document.querySelector("#searchInput").addEventListener("input", (event) => {
  const query = event.target.value.toLowerCase();
  cards.forEach((card) => {
    card.classList.toggle("hidden", query && !card.textContent.toLower().includes(query));
  });
});

document.querySelector("#sellButton").addEventListener("click", () => showToast("Seller application opened"));

document.querySelector("#prevLots").addEventListener("click", () => {
  document.querySelector("#lotsGrid").animate(
    [{ transform: "translateX(-8px)", opacity: 0.7 }, { transform: "translateX(0)", opacity: 1 }],
    { duration: 260 }
  );
});
document.querySelector("#nextLots").addEventListener("click", () => {
  document.querySelector("#lotsGrid").animate(
    [{ transform: "translateX(8px)", opacity: 0.7 }, { transform: "translateX(0)", opacity: 1 }],
    { duration: 260 }
  );
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    searchPanel.classList.remove("open");
    searchPanel.setAttribute("aria-hidden", "true");
  }
});

let indiaAuctions = [];

async function fetchAuctionData() {
  if (location.hostname.endsWith(".github.io")) {
    const staticResponse = await fetch("./auctions.json");
    if (!staticResponse.ok) throw new Error("Auction dataset unavailable");
    return staticResponse.json();
  }
  const apiResponse = await fetch("./api/auctions");
  if (apiResponse.ok) return apiResponse.json();
  const staticResponse = await fetch("./auctions.json");
  if (!staticResponse.ok) throw new Error("Auction dataset unavailable");
  return staticResponse.json();
}

async function loadIndiaAuctions() {
  const lastUpdated = document.querySelector("#lastUpdated");
  const note = document.querySelector("#dataNote");
  try {
    const data = await fetchAuctionData();
    indiaAuctions = (data.auctions || []).map((item) => ({ ...item, isDemo: Boolean(data.isDemo) }));
    const checkedAt = data.checkedAt ? new Date(data.checkedAt).toLocaleString("en-IN") : null;
    lastUpdated.textContent = checkedAt
      ? `${data.isDemo ? "Demo data" : "Source check"} · ${checkedAt}`
      : `${data.isDemo ? "Demo data" : "Updated"} · ${data.updatedAt ? new Date(data.updatedAt).toLocaleString("en-IN") : "recently"}`;
    const sourceSummary = (data.sources || [])
      .map((source) => `${source.name}: ${source.available ? `${source.listingsFound || 0} notices found` : "unavailable"}`)
      .join(" · ");
    note.textContent = [data.note, sourceSummary ? `Source checks: ${sourceSummary}.` : ""].filter(Boolean).join(" ");
    const banner = document.querySelector(".demo-banner");
    banner.classList.toggle("live-data-banner", !data.isDemo);
    banner.innerHTML = data.isDemo
      ? "<strong>DEMO DATA — NOT REAL AUCTIONS</strong><span>Sample properties below are fictional. Live listings appear only when an original official notice is found and parsed; verify every notice before acting.</span>"
      : "<strong>AUTO-COLLECTED — VERIFY NOTICE</strong><span>Listings were parsed from public bank/portal pages. Check the original official notice and confirm the auction is still active with the issuing bank.</span>";
  } catch (error) {
    lastUpdated.textContent = "Data service offline";
    note.textContent = "Unable to refresh official listings. Open the site through its server or configure the auction collector.";
  }
  populateIndiaFilters();
  renderIndiaAuctions();
}

function populateIndiaFilters() {
  const states = [...new Set(indiaAuctions.map((item) => item.state).filter(Boolean))].sort();
  const banks = [...new Set(indiaAuctions.map((item) => item.bank).filter(Boolean))].sort();
  const stateFilter = document.querySelector("#stateFilter");
  const bankFilter = document.querySelector("#bankFilter");
  stateFilter.innerHTML = '<option value="">All states</option>' + states.map((state) => `<option>${escapeHtml(state)}</option>`).join("");
  bankFilter.innerHTML = '<option value="">All banks</option>' + banks.map((bank) => `<option>${escapeHtml(bank)}</option>`).join("");
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[char]);
}

function renderIndiaAuctions() {
  const query = document.querySelector("#indiaSearch")?.value.toLowerCase() || "";
  const state = document.querySelector("#stateFilter")?.value || "";
  const bank = document.querySelector("#bankFilter")?.value || "";
  const filtered = indiaAuctions.filter((item) => {
    const searchable = `${item.property} ${item.location} ${item.bank} ${item.state}`.toLowerCase();
    return (!query || searchable.includes(query)) &&
      (!state || item.state === state) &&
      (!bank || item.bank === bank);
  });
  const rows = document.querySelector("#indiaAuctionRows");
  if (!rows) return;
  rows.innerHTML = filtered.length ? filtered.map((item) => `
    <tr>
      <td><span class="property-name">${escapeHtml(item.property)}</span><span class="property-location">${escapeHtml(item.location)}, ${escapeHtml(item.state)}</span></td>
      <td>${escapeHtml(item.bank)}</td>
      <td>${escapeHtml(item.reservePrice)}</td>
      <td>${escapeHtml(item.auctionDate)}</td>
      <td>${escapeHtml(item.emd)}</td>
      <td><a class="notice-link" href="${escapeHtml(item.noticeUrl)}" ${item.isDemo ? "" : 'target="_blank" rel="noopener"'}>${item.isDemo ? "Sample notice" : item.noticeSourceType === "aggregator" ? "Listing notice ↗" : "Official notice ↗"}</a></td>
    </tr>
  `).join("") : '<tr><td colspan="6">No matching official listings found.</td></tr>';
}

["indiaSearch", "stateFilter", "bankFilter"].forEach((id) => {
  const element = document.querySelector(`#${id}`);
  element?.addEventListener(id === "indiaSearch" ? "input" : "change", renderIndiaAuctions);
});

document.querySelector("#refreshAuctions")?.addEventListener("click", async () => {
  showToast("Refreshing official sources");
  const button = document.querySelector("#refreshAuctions");
  button.disabled = true;
  try {
    if (location.hostname.endsWith(".github.io")) {
      await loadIndiaAuctions();
      showToast("Demo data loaded; live refresh is not configured");
      return;
    }
    const response = await fetch("./api/refresh", { method: "POST" });
    if (!response.ok) throw new Error("Live refresh is not configured");
    await loadIndiaAuctions();
    showToast("Auction source check complete");
  } catch {
    await loadIndiaAuctions();
    showToast("Static demo data loaded; live refresh is not configured");
  } finally {
    button.disabled = false;
  }
});

function downloadExcel() {
  const query = document.querySelector("#indiaSearch")?.value.toLowerCase() || "";
  const state = document.querySelector("#stateFilter")?.value || "";
  const bank = document.querySelector("#bankFilter")?.value || "";
  const active = indiaAuctions.filter((item) => {
    const searchable = `${item.property} ${item.location} ${item.bank} ${item.state}`.toLowerCase();
    return (!query || searchable.includes(query)) &&
      (!state || item.state === state) &&
      (!bank || item.bank === bank);
  });
  const escapeXml = (value) => String(value ?? "").replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]);
  const rows = active.map((item) => `
    <Row>
      <Data ss:Type="String">${escapeXml(item.id)}</Data>
      <Data ss:Type="String">${escapeXml(item.property)}</Data>
      <Data ss:Type="String">${escapeXml(item.assetType)}</Data>
      <Data ss:Type="String">${escapeXml(item.area)}</Data>
      <Data ss:Type="String">${escapeXml(item.location)}</Data>
      <Data ss:Type="String">${escapeXml(item.state)}</Data>
      <Data ss:Type="String">${escapeXml(item.bank)}</Data>
      <Data ss:Type="String">${escapeXml(item.reservePrice)}</Data>
      <Data ss:Type="String">${escapeXml(item.auctionDate)}</Data>
      <Data ss:Type="String">${escapeXml(item.inspectionDate)}</Data>
      <Data ss:Type="String">${escapeXml(item.emd)}</Data>
      <Data ss:Type="String">${escapeXml(item.possessionType)}</Data>
      <Data ss:Type="String">${escapeXml(item.isDemo ? "DEMO ONLY - NOT A REAL SALE NOTICE" : item.noticeSourceType === "aggregator" ? "Aggregator listing; verify bank notice" : "Automatically parsed; verify official notice")}</Data>
      <Data ss:Type="String">${escapeXml(item.sourceName || "Demo data")}</Data>
      <Data ss:Type="String">${escapeXml(item.sourceUrl || "")}</Data>
      <Data ss:Type="String">${escapeXml(new URL(item.noticeUrl, window.location.href).href)}</Data>
    </Row>`).join("");
  const xml = `<?xml version="1.0"?>
  <Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
    <Worksheet ss:Name="Upcoming Auctions"><Table>
      <Row>
        <Data ss:Type="String">Demo ID</Data><Data ss:Type="String">Property</Data>
        <Data ss:Type="String">Asset Type</Data><Data ss:Type="String">Area</Data>
        <Data ss:Type="String">Location</Data><Data ss:Type="String">State</Data>
        <Data ss:Type="String">Bank / Authority</Data><Data ss:Type="String">Reserve Price</Data>
        <Data ss:Type="String">Auction Date</Data><Data ss:Type="String">Inspection Date</Data>
        <Data ss:Type="String">EMD</Data><Data ss:Type="String">Possession</Data>
        <Data ss:Type="String">Notice status</Data><Data ss:Type="String">Source</Data>
        <Data ss:Type="String">Source page</Data><Data ss:Type="String">Original notice URL</Data>
      </Row>${rows}
    </Table></Worksheet>
  </Workbook>`;
  const blob = new Blob([xml], { type: "application/vnd.ms-excel" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `demo-india-auctions-${new Date().toISOString().slice(0, 10)}.xls`;
  link.click();
  URL.revokeObjectURL(url);
  showToast("Excel file downloaded");
}

document.querySelector("#downloadExcel")?.addEventListener("click", downloadExcel);
loadIndiaAuctions();

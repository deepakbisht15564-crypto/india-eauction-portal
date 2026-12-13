const config = window.BIDESTATE_CONFIG || {};
const configured = Boolean(config.supabaseUrl && config.supabaseAnonKey && window.supabase);
const supabase = configured ? window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey) : null;
const message = document.querySelector("#ownerMessage");
const exportButton = document.querySelector("#exportButton");

function xmlEscape(value) {
  return String(value ?? "").replace(/[&<>"]/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"
  })[char]);
}

function exportProperties(properties) {
  const columns = [
    ["ID", "id"], ["Property", "property"], ["Asset type", "assetType"],
    ["Area", "area"], ["Location", "location"], ["State", "state"],
    ["Bank / authority", "bank"], ["Reserve price", "reservePrice"],
    ["Auction date", "auctionDate"], ["Inspection date", "inspectionDate"],
    ["EMD", "emd"], ["Possession", "possessionType"],
    ["Verification", "verificationLevel"], ["Source", "sourceName"],
    ["Source page", "sourceUrl"], ["Official image URL", "imageUrl"],
    ["Image source page", "imageSourceUrl"],
    ["Sale notice URL", "noticeUrl"]
  ];
  const row = (values) => `<Row>${values.map((value) =>
    `<Cell><Data ss:Type="String">${xmlEscape(value)}</Data></Cell>`
  ).join("")}</Row>`;
  const xml = `<?xml version="1.0"?>
    <Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
      <Worksheet ss:Name="All Auctions"><Table>
        ${row(columns.map(([label]) => label))}
        ${properties.map((item) => row(columns.map(([, key]) => item[key]))).join("")}
      </Table></Worksheet>
    </Workbook>`;
  const url = URL.createObjectURL(new Blob([xml], { type: "application/vnd.ms-excel" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `bidestate-owner-export-${new Date().toISOString().slice(0, 10)}.xls`;
  link.click();
  URL.revokeObjectURL(url);
}

async function checkOwner() {
  if (!configured) {
    message.textContent = "Supabase is not configured. Owner sign-in is unavailable.";
    exportButton.disabled = true;
    return;
  }
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) {
    location.href = "login.html?next=owner.html";
    return;
  }
  const { data, error } = await supabase.functions.invoke("search-auctions", { body: { action: "status" } });
  if (error || !data?.isOwner) {
    message.textContent = "This account does not have owner permissions. Sign in with an authorized owner account.";
    exportButton.disabled = true;
    return;
  }
  document.querySelector("#propertyCount").textContent = "Unlimited owner access enabled";
  message.textContent = `Signed in as ${session.user.email || "authorized owner"}.`;
}

exportButton.addEventListener("click", async () => {
  exportButton.disabled = true;
  message.textContent = "Loading all active property details…";
  try {
    const { data, error } = await supabase.functions.invoke("owner-export", { body: {} });
    if (error) throw error;
    const properties = data.properties || [];
    if (!properties.length) throw new Error("No active auction listings are available to export.");
    exportProperties(properties);
    document.querySelector("#propertyCount").textContent = `${properties.length} active properties exported`;
    message.textContent = "Your complete owner export has been downloaded.";
  } catch (error) {
    message.textContent = error.message || "The owner export could not be completed.";
  } finally {
    exportButton.disabled = false;
  }
});

document.querySelector("#logoutButton").addEventListener("click", async () => {
  await supabase?.auth.signOut();
  location.href = "index.html";
});

checkOwner();

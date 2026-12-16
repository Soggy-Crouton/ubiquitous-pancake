const KINDS = {
  ready: "Ready to eat",
  instant: "Instant",
  raw: "Ingredient",
  other: "Other"
};
const FROZEN_DAYS = 90;

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "class") node.className = value;
    else if (key.startsWith("on")) node[key] = value;
    else if (value === null || value === false) continue;
    else if (value === true) node.setAttribute(key, "");
    else if (key === "value" && (tag === "input" || tag === "select")) node.value = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.filter((child) => child !== null && child !== false));
  return node;
};

let client;
let user;
let householdId = localStorage.getItem("foodStockHousehold");
let household;
let items = [];
let places = [];
let tab = "stock";
let placeFilter = "";
let kindFilter = "";
let editing = null;
let itemChannel;
let placeChannel;
let barcodePrefill = null;
let formBarcode = "";
let scanRunId = 0;
let scanning = null;

function isConfigured() {
  return window.SUPABASE_URL && !window.SUPABASE_URL.includes("YOUR_PROJECT") &&
    window.SUPABASE_ANON_KEY && !window.SUPABASE_ANON_KEY.includes("YOUR_ANON");
}

if (!isConfigured()) {
  $("authMessage").hidden = false;
  $("authMessage").textContent = "Supabase is not configured yet. Follow the setup instructions in README.md.";
  $("authForm").querySelector("button").disabled = true;
} else {
  client = window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });
  initialize();
}

function today() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function days(a, b) {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
}

function nice(date) {
  return new Date(`${date}T12:00`).toLocaleDateString("en-GB", {
    day: "numeric", month: "short", year: "numeric"
  });
}

function toast(message) {
  $("toast").textContent = message;
  $("toast").hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { $("toast").hidden = true; }, 4000);
}

function placeName(id) {
  return places.find((place) => place.id === id)?.name || "No place";
}

function left(item) {
  if (!item.date) return null;
  if (item.date_type === "useby") return days(today(), item.date);
  if (item.date_type === "frozen") return FROZEN_DAYS - days(item.date, today());
  return null;
}

function dateTag(item) {
  const remaining = left(item);
  if (remaining === null || item.qty < 1) return null;
  if (item.date_type === "useby") {
    if (remaining < 0) return el("span", { class: "tag bad" }, "Past date");
    if (remaining <= 7) {
      return el("span", { class: "tag" }, remaining === 0 ? "Today" : remaining === 1 ? "1 day left" : `${remaining} days left`);
    }
  }
  if (item.date_type === "frozen" && remaining <= 0) {
    return el("span", { class: "tag" }, "Frozen 3+ months");
  }
  return null;
}

function meta(item, includePlace) {
  const parts = [];
  if (includePlace) parts.push(placeName(item.place_id));
  if (item.spot) parts.push(item.spot);
  parts.push(KINDS[item.kind] || "Other");
  if (item.date && item.date_type === "useby") parts.push(`use by ${nice(item.date)}`);
  if (item.date && item.date_type === "frozen") parts.push(`frozen ${nice(item.date)}`);
  if (item.unit) parts.push(item.unit);
  return parts.join(" · ");
}

const byName = (a, b) => String(a.name).localeCompare(String(b.name));
const lowItems = () => items
  .filter((item) => Number(item.min_qty) > 0 && item.qty < Number(item.min_qty))
  .sort(byName);

async function initialize() {
  client.auth.onAuthStateChange((_event, session) => {
    user = session?.user || null;
    if (user) restoreHousehold();
    else showAuth();
  });
  const { data: { session } } = await client.auth.getSession();
  user = session?.user || null;
  if (!user) showAuth();
  else await restoreHousehold();
}

function showAuth() {
  $("authView").hidden = false;
  $("householdView").hidden = true;
  $("appView").hidden = true;
  $("addButton").hidden = true;
  $("scanButton").hidden = true;
  $("nav").hidden = true;
  $("accountButton").hidden = true;
}

async function restoreHousehold() {
  if (!householdId) {
    const { data, error } = await client
      .from("household_members")
      .select("household_id")
      .eq("user_id", user.id)
      .limit(1);
    if (!error && data?.length) {
      householdId = data[0].household_id;
      localStorage.setItem("foodStockHousehold", householdId);
    }
  }

  if (!householdId) {
    $("authView").hidden = true;
    $("householdView").hidden = false;
    $("appView").hidden = true;
    $("addButton").hidden = true;
    $("scanButton").hidden = true;
    $("nav").hidden = true;
    $("accountButton").hidden = true;
    return;
  }

  const { data, error } = await client
    .from("households")
    .select("*")
    .eq("id", householdId)
    .single();

  if (error) {
    householdId = null;
    localStorage.removeItem("foodStockHousehold");
    await restoreHousehold();
    return;
  }

  household = data;
  $("authView").hidden = true;
  $("householdView").hidden = true;
  $("appView").hidden = false;
  $("addButton").hidden = false;
  $("scanButton").hidden = false;
  $("nav").hidden = false;
  $("accountButton").hidden = false;
  await loadHousehold();
}

async function loadHousehold() {
  await Promise.all([loadPlaces(), loadItems()]);
  subscribe();
  render();
}

async function loadPlaces() {
  const { data, error } = await client
    .from("places")
    .select("*")
    .eq("household_id", householdId)
    .order("sort_order", { ascending: true });
  if (error) throw error;
  places = data || [];
}

async function loadItems() {
  const { data, error } = await client
    .from("items")
    .select("*")
    .eq("household_id", householdId)
    .order("name", { ascending: true });
  if (error) throw error;
  items = data || [];
}

function subscribe() {
  if (itemChannel) client.removeChannel(itemChannel);
  if (placeChannel) client.removeChannel(placeChannel);
  itemChannel = client.channel(`items:${householdId}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "items", filter: `household_id=eq.${householdId}` }, () => loadItems().then(render))
    .subscribe();
  placeChannel = client.channel(`places:${householdId}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "places", filter: `household_id=eq.${householdId}` }, () => loadPlaces().then(render))
    .subscribe();
}

function chips(container, options, current, onChange) {
  container.replaceChildren(...options.map(([value, label]) => {
    const button = el("button", {
      "aria-pressed": String(value === current),
      onclick: () => { onChange(value); render(); }
    }, label);
    return button;
  }));
}

function itemRow(item, includePlace) {
  const qty = item.qty;
  return el("li", { class: qty ? "" : "zero" },
    el("button", { class: "info", onclick: () => openEditor(item) },
      el("span", { class: "name" }, item.name),
      el("span", { class: "meta" }, dateTag(item), meta(item, includePlace))
    ),
    el("div", { class: "step" },
      el("button", { "aria-label": `One less ${item.name}`, onclick: () => changeQty(item, -1) }, "−"),
      el("b", {}, String(qty)),
      el("button", { "aria-label": `One more ${item.name}`, onclick: () => changeQty(item, 1) }, "+")
    )
  );
}

async function changeQty(item, delta) {
  const qty = Math.max(0, item.qty + delta);
  item.qty = qty;
  render();
  const { error } = await client.from("items").update({ qty }).eq("id", item.id);
  if (error) {
    await loadItems();
    render();
    toast("Could not save the quantity.");
  }
}

function render() {
  if (!household) return;
  const navItems = [
    ["stock", "Stock"],
    ["first", "Eat first"],
    ["shop", `Shopping${lowItems().length ? ` (${lowItems().length})` : ""}`]
  ];
  $("nav").replaceChildren(...navItems.map(([value, label]) => {
    const button = el("button", { onclick: () => { tab = value; render(); scrollTo(0, 0); } }, label);
    if (value === tab) button.setAttribute("aria-current", "page");
    return button;
  }));
  $("filters").hidden = tab !== "stock";

  const output = [];
  if (tab === "stock") {
    chips($("placeChips"), [["", "All places"], ...places.map((place) => [place.id, place.name])], placeFilter, (value) => { placeFilter = value; });
    $("placeChips").append(el("button", { onclick: () => { drawPlaces(); $("placesDialog").showModal(); } }, "Edit places"));
    chips($("kindChips"), [["", "All types"], ...Object.entries(KINDS)], kindFilter, (value) => { kindFilter = value; });
    const search = $("search").value.trim().toLowerCase();
    const list = items.filter((item) =>
      (!placeFilter || item.place_id === placeFilter) &&
      (!kindFilter || item.kind === kindFilter) &&
      item.name.toLowerCase().includes(search)
    );

    if (!items.length) {
      output.push(el("p", { class: "empty" }, "Nothing here yet. Tap “Add food” and start with one drawer or shelf."));
    } else if (!list.length) {
      output.push(el("p", { class: "empty" }, "No food matches."));
    }

    const known = new Set(places.map((place) => place.id));
    for (const place of [...places, { id: null, name: "No place" }]) {
      const group = list.filter((item) => place.id ? item.place_id === place.id : !known.has(item.place_id)).sort(byName);
      if (group.length) {
        output.push(
          el("h2", {}, place.name, el("small", {}, `${group.length} ${group.length === 1 ? "item" : "items"}`)),
          el("ul", {}, ...group.map((item) => itemRow(item, false)))
        );
      }
    }
  } else if (tab === "first") {
    const list = items
      .filter((item) => item.qty > 0 && left(item) !== null)
      .sort((a, b) => left(a) - left(b));
    output.push(el("h2", {}, "Eat these first", el("small", {}, "most urgent on top")));
    output.push(list.length
      ? el("ul", {}, ...list.map((item) => itemRow(item, true)))
      : el("p", { class: "empty" }, "Food with a use-by or frozen date shows up here."));
  } else {
    const list = lowItems();
    output.push(el("h2", {}, "To buy", el("small", {}, "below your minimum")));
    output.push(list.length ? el("ul", {}, ...list.map((item) =>
      el("li", {},
        el("button", { class: "info", onclick: () => openEditor(item) },
          el("span", { class: "name" }, item.name),
          el("span", { class: "meta" }, `Buy ${item.min_qty - item.qty} ${item.unit || ""} · have ${item.qty}, keep ${item.min_qty}`)
        ),
        el("button", { onclick: () => openEditor(item, true) }, "Bought")
      )
    )) : el("p", { class: "empty" }, "Nothing to buy. Items appear when they drop below the minimum you set."));
  }
  $("view").replaceChildren(...output);
}

function openEditor(item = null, bought = false) {
  const prefill = item ? null : barcodePrefill;
  barcodePrefill = null;
  editing = item;
  formBarcode = item?.barcode || prefill?.barcode || "";
  $("formTitle").textContent = bought ? "Put it away" : item ? "Edit food" : "Add food";
  $("barcodeNote").hidden = !prefill;
  $("barcodeNote").textContent = prefill
    ? prefill.found
      ? "Found in Open Food Facts. Check the name, then pick a place and date."
      : prefill.offline
        ? "Couldn't reach the product database. Enter a name; this barcode will be saved."
        : "New barcode. Enter a name and it will be saved for next time."
    : "";
  $("itemKind").replaceChildren(...Object.entries(KINDS).map(([value, label]) => el("option", { value }, label)));
  $("itemPlace").replaceChildren(...places.map((place) => el("option", { value: place.id }, place.name)));
  $("itemName").value = item?.name || "";
  $("itemKind").value = item?.kind || "ready";
  $("itemPlace").value = item?.place_id || placeFilter || places[0]?.id || "";
  $("itemSpot").value = item?.spot || "";
  $("itemUnit").value = item?.unit || "";
  $("itemQty").value = bought ? Math.max(item.qty, item.min_qty) : item?.qty ?? 1;
  $("itemMin").value = item?.min_qty ?? 0;
  $("dateType").value = item?.date_type || "none";
  const resetFrozen = bought && item.qty === 0 && item.date_type === "frozen";
  $("itemDate").value = resetFrozen ? today() : item?.date || "";
  $("deleteButton").hidden = !item;
  $("deleteButton").textContent = "Delete";
  $("editor").showModal();
}

function drawPlaces() {
  $("placeList").replaceChildren(...places.map((place) => {
    const used = items.some((item) => item.place_id === place.id);
    const input = el("input", { maxlength: "40", "aria-label": "Place name", value: place.name });
    input.onchange = async () => {
      const name = input.value.trim();
      if (!name) { input.value = place.name; return; }
      const { error } = await client.from("places").update({ name }).eq("id", place.id);
      if (error) toast("Could not rename the place.");
    };
    const remove = el("button", { type: "button", disabled: used }, used ? "In use" : "Remove");
    remove.onclick = async () => {
      const { error } = await client.from("places").delete().eq("id", place.id);
      if (error) toast("Could not remove the place.");
    };
    return el("div", { class: "placeRow" }, input, remove);
  }));
}

$("authForm").onsubmit = async (event) => {
  event.preventDefault();
  const email = $("email").value.trim();
  const button = $("authForm").querySelector("button");
  button.disabled = true;
  button.textContent = "Sending…";
  $("authMessage").hidden = true;
  try {
    const { error } = await client.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: window.location.href }
    });
    $("authMessage").hidden = false;
    $("authMessage").textContent = error
      ? `Sign-in request failed: ${error.message}`
      : "Check your email for a sign-in link.";
  } catch (requestError) {
    $("authMessage").hidden = false;
    $("authMessage").textContent =
      `Could not contact Supabase: ${requestError?.message || "Network request failed"}`;
  } finally {
    button.disabled = false;
    button.textContent = "Send sign-in link";
  }
};

$("createForm").onsubmit = async (event) => {
  event.preventDefault();
  const name = $("householdName").value.trim();
  if (!name) return;
  const message = $("householdMessage");
  message.hidden = true;
  const button = $("createForm").querySelector("button");
  button.disabled = true;
  button.textContent = "Creating…";
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const joinCode = Array.from(bytes, (byte) => chars[byte % chars.length]).join("");
  try {
    const { data, error } = await client.rpc("create_household", {
      household_name: name,
      household_join_code: joinCode
    });
    if (error) throw error;
    householdId = data;
    localStorage.setItem("foodStockHousehold", householdId);
    await restoreHousehold();
  } catch (error) {
    message.hidden = false;
    message.textContent = `Could not create the household: ${error.message || "Unknown error"}`;
  } finally {
    button.disabled = false;
    button.textContent = "Create household";
  }
};

$("joinForm").onsubmit = async (event) => {
  event.preventDefault();
  const code = $("joinCode").value.trim().toUpperCase();
  const message = $("householdMessage");
  message.hidden = true;
  const button = $("joinForm").querySelector("button");
  button.disabled = true;
  button.textContent = "Joining…";
  try {
    const { data, error } = await client.rpc("join_household", {
      household_join_code: code
    });
    if (error) throw error;
    householdId = data;
    localStorage.setItem("foodStockHousehold", householdId);
    await restoreHousehold();
  } catch (error) {
    message.hidden = false;
    message.textContent = `Could not join the household: ${error.message || "Unknown error"}`;
  } finally {
    button.disabled = false;
    button.textContent = "Join household";
  }
};

$("search").oninput = render;
$("dateType").onchange = () => {
  if ($("dateType").value === "frozen" && !$("itemDate").value) {
    $("itemDate").value = today();
  }
};
$("addButton").onclick = () => openEditor();
$("scanButton").onclick = startBarcodeScan;
$("liveScanButton").onclick = startBarcodeScan;
$("scanDialog").addEventListener("close", () => {
  scanRunId += 1;
  stopBarcodeScan();
});
$("photoScanButton").onclick = () => {
  stopBarcodeScan();
  $("photoInput").click();
};
$("photoInput").onchange = async (event) => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  const runId = scanRunId;
  setScanMessage("Reading the photo…");
  try {
    const code = await decodeBarcodeFile(file);
    if (runId !== scanRunId) return;
    if (code) handleBarcode(code);
    else setScanMessage("No barcode found. Try a closer photo in good light, or type the number.");
  } catch {
    if (runId === scanRunId) {
      setScanMessage("Couldn't read the photo. Try another image or type the barcode number.");
    }
  }
};
$("barcodeForm").onsubmit = (event) => {
  event.preventDefault();
  const code = $("barcodeInput").value.replace(/\s/g, "");
  if (!validBarcode(code)) {
    setScanMessage("That number doesn't look right. Check every digit (8, 12 or 13 digits).");
    return;
  }
  handleBarcode(code);
};
document.querySelectorAll("[data-close]").forEach((button) => {
  button.onclick = () => button.closest("dialog").close();
});

$("itemForm").onsubmit = async (event) => {
  event.preventDefault();
  const name = $("itemName").value.trim();
  if (!name) return;
  const dateType = $("itemDate").value ? $("dateType").value : "none";
  const values = {
    household_id: householdId,
    name,
    kind: $("itemKind").value,
    place_id: $("itemPlace").value || null,
    spot: $("itemSpot").value.trim(),
    qty: Math.max(0, Math.round(Number($("itemQty").value) || 0)),
    unit: $("itemUnit").value.trim(),
    min_qty: Math.max(0, Math.round(Number($("itemMin").value) || 0)),
    date_type: dateType,
    date: dateType === "none" ? null : $("itemDate").value,
    barcode: formBarcode
  };

  $("editor").close();
  const query = editing
    ? client.from("items").update(values).eq("id", editing.id)
    : client.from("items").insert(values);
  const { error } = await query;
  if (error) toast("Could not save the food.");
};

let deleteArmed = false;
$("deleteButton").onclick = async () => {
  if (!deleteArmed) {
    deleteArmed = true;
    $("deleteButton").textContent = "Tap again to delete";
    setTimeout(() => {
      deleteArmed = false;
      if ($("deleteButton").isConnected) $("deleteButton").textContent = "Delete";
    }, 4000);
    return;
  }
  const id = editing.id;
  $("editor").close();
  deleteArmed = false;
  const { error } = await client.from("items").delete().eq("id", id);
  if (error) toast("Could not delete the food.");
};

$("placeForm").onsubmit = async (event) => {
  event.preventDefault();
  const name = $("placeName").value.trim();
  if (!name) return;
  $("placeName").value = "";
  const { error } = await client.from("places").insert({
    household_id: householdId,
    name,
    sort_order: places.length
  });
  if (error) toast("Could not add the place.");
  else await loadPlaces().then(drawPlaces);
};

$("accountButton").onclick = () => {
  $("householdInfo").textContent = `Household: ${household?.name || "Your household"}`;
  $("inviteInfo").textContent = household?.join_code
    ? `Invite code: ${household.join_code}`
    : "Invite code unavailable.";
  $("accountDialog").showModal();
};

$("signOutButton").onclick = async () => {
  await client.auth.signOut();
  householdId = null;
  household = null;
  localStorage.removeItem("foodStockHousehold");
  $("accountDialog").close();
  showAuth();
};

function validBarcode(code) {
  if (!/^(\d{8}|\d{12,13})$/.test(code)) return false;
  const digits = [...code].map(Number);
  const checkDigit = digits.pop();
  let sum = 0;
  digits.reverse().forEach((digit, index) => {
    sum += digit * (index % 2 ? 1 : 3);
  });
  return (10 - sum % 10) % 10 === checkDigit;
}

function normalizedBarcode(code) {
  return String(code || "").replace(/^0+/, "");
}

function setScanMessage(message) {
  $("scanMessage").textContent = message;
}

function cameraError(error) {
  setScanMessage(error?.name === "NotAllowedError"
    ? "Camera access is blocked. Allow it for this site, or type the number below."
    : error?.message === "Could not load barcode scanning support."
      ? "Couldn't load the scanner. Check your connection or type the barcode number."
      : "Couldn't start the camera. Type the number below or take a photo.");
}

function stopBarcodeScan() {
  if (scanning) {
    scanning.stop();
    scanning = null;
  }
}

async function supportedBarcodeFormats() {
  if (!("BarcodeDetector" in window) || !BarcodeDetector.getSupportedFormats) return [];
  try {
    const supported = await BarcodeDetector.getSupportedFormats();
    return ["ean_13", "ean_8", "upc_a"].filter((format) => supported.includes(format));
  } catch {
    return [];
  }
}

function loadZXing() {
  if (window.ZXing) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js";
    script.onload = () => window.ZXing
      ? resolve()
      : reject(new Error("Could not load barcode scanning support."));
    script.onerror = () => reject(new Error("Could not load barcode scanning support."));
    document.head.append(script);
  });
}

async function startBarcodeScan() {
  const runId = ++scanRunId;
  stopBarcodeScan();
  setScanMessage("Starting the camera…");
  if (!$("scanDialog").open) $("scanDialog").showModal();
  if (!navigator.mediaDevices?.getUserMedia) {
    setScanMessage("Camera access isn't available here. Type the number or take a photo.");
    return;
  }

  try {
    const formats = await supportedBarcodeFormats();
    if (runId !== scanRunId || !$("scanDialog").open) return;
    if (formats.length) await startNativeBarcodeScan(formats, runId);
    else {
      await loadZXing();
      if (runId === scanRunId && $("scanDialog").open) startZXingBarcodeScan();
    }
  } catch (error) {
    if (runId === scanRunId) cameraError(error);
  }
}

async function startNativeBarcodeScan(formats, runId) {
  const detector = new BarcodeDetector({ formats });
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: "environment" } },
    audio: false
  });
  if (runId !== scanRunId || !$("scanDialog").open) {
    stream.getTracks().forEach((track) => track.stop());
    return;
  }
  const video = $("scannerVideo");
  let live = true;
  video.srcObject = stream;
  scanning = {
    stop() {
      live = false;
      stream.getTracks().forEach((track) => track.stop());
      video.srcObject = null;
    }
  };
  try {
    await video.play();
  } catch (error) {
    stopBarcodeScan();
    throw error;
  }

  let lastScan = 0;
  const tick = async (time) => {
    if (!live) return;
    if (time - lastScan > 160) {
      lastScan = time;
      try {
        const results = await detector.detect(video);
        if (!live) return;
        const code = results.map((result) => result.rawValue).find(validBarcode);
        if (code) {
          live = false;
          handleBarcode(code);
          return;
        }
      } catch {
        // The next animation frame may succeed once the camera has settled.
      }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  setScanMessage("Point the camera at the barcode.");
}

function startZXingBarcodeScan() {
  const reader = new ZXing.BrowserMultiFormatReader();
  let live = true;
  scanning = { stop() { live = false; reader.reset(); } };
  reader.decodeFromConstraints(
    { video: { facingMode: { ideal: "environment" } }, audio: false },
    $("scannerVideo"),
    (result) => {
      if (!live || !result) return;
      const code = result.getText();
      if (validBarcode(code)) {
        live = false;
        handleBarcode(code);
      }
    }
  ).catch((error) => {
    stopBarcodeScan();
    cameraError(error);
  });
  setScanMessage("Point the camera at the barcode.");
}

async function decodeBarcodeFile(file) {
  const formats = await supportedBarcodeFormats();
  if (formats.length) {
    const detector = new BarcodeDetector({ formats });
    const bitmap = await createImageBitmap(file);
    try {
      const results = await detector.detect(bitmap);
      return results.map((result) => result.rawValue).find(validBarcode) || null;
    } finally {
      bitmap.close();
    }
  }
  await loadZXing();
  const url = URL.createObjectURL(file);
  try {
    const result = await new ZXing.BrowserMultiFormatReader().decodeFromImageUrl(url);
    const code = result.getText();
    return validBarcode(code) ? code : null;
  } catch (error) {
    if (error?.name === "NotFoundException") return null;
    throw error;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function lookupBarcode(code) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);
  try {
    const response = await fetch(
      `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=product_name,generic_name,brands,quantity,categories_tags`,
      { signal: controller.signal }
    );
    const result = await response.json();
    if (result.status !== 1 || !result.product) return { found: false };
    const product = result.product;
    const baseName = (product.product_name || product.generic_name || "").trim();
    if (!baseName) return { found: false };
    const brand = (product.brands || "").split(",")[0].trim();
    const quantity = (product.quantity || "").trim();
    const categories = product.categories_tags || [];
    const kind = categories.some((tag) => /frozen|ready-meal|prepared-meal/.test(tag))
      ? "ready"
      : categories.some((tag) => /instant/.test(tag)) ? "instant" : "raw";
    let name = baseName;
    if (brand && !baseName.toLowerCase().includes(brand.toLowerCase())) name += ` (${brand})`;
    if (quantity) name += `, ${quantity}`;
    return { found: true, name: name.slice(0, 80), kind };
  } catch {
    return { found: false, offline: true };
  } finally {
    clearTimeout(timeout);
  }
}

async function handleBarcode(code) {
  const runId = ++scanRunId;
  stopBarcodeScan();
  if (navigator.vibrate) navigator.vibrate(60);
  const existing = items.find((item) =>
    item.barcode && normalizedBarcode(item.barcode) === normalizedBarcode(code)
  );
  if (existing) {
    $("scanDialog").close();
    openEditor(existing);
    $("itemQty").value = existing.qty + 1;
    $("formTitle").textContent = `Add another: ${existing.name}`;
    return;
  }

  setScanMessage(`Looking up ${code}…`);
  const result = await lookupBarcode(code);
  if (runId !== scanRunId) return;
  $("scanDialog").close();
  barcodePrefill = { barcode: code, ...result };
  openEditor();
}

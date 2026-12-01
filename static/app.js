const state = {
  client: null,
  connected: false,
  files: [],
  formId: "send-file",
  downloadFile: "",
  upload: { filename: "", uuid: "" },
  callbackId: null,          // activity callback is registered only once
  defaultGatewayUrl: "",     // HTTPGW_URL from the server environment
};
const logBox = document.querySelector("#log");
const connectButton = document.querySelector("#connect");
const selectFileButton = document.querySelector("#select-file");
const uploadButton = document.querySelector("#upload");
const downloadButton = document.querySelector("#download");
const connection = document.querySelector("#connection");
const downloadFileSelect = document.querySelector("#download-file");
const docrootList = document.querySelector("#docroot-list");
const downloadList = document.querySelector("#download-list");
const uploadProgressWrap = document.querySelector("#upload-progress-wrap");
const uploadProgress = document.querySelector("#upload-progress");
const uploadProgressLabel = document.querySelector("#upload-progress-label");

function log(message, detail) {
  const time = new Date().toLocaleTimeString();
  const suffix = detail ? `\n${JSON.stringify(detail, null, 2)}` : "";
  logBox.textContent = `[${time}] ${message}${suffix}\n${logBox.textContent}`;
}

function normalizeGatewayUrl(value) {
  let url = (value || "").trim().replace(/\/+$/, "");
  if (!url) return "";
  if (url.endsWith("/v1")) url = url.slice(0, -3).replace(/\/+$/, "");
  if (!url.endsWith("/aspera/http-gwy")) url += "/aspera/http-gwy";
  return `${url}/v1/`;
}

function gatewayUrl() {
  // If the field is left empty, use the default from the server environment (HTTPGW_URL).
  const typed = document.querySelector("#gateway-url").value.trim();
  return normalizeGatewayUrl(typed || state.defaultGatewayUrl);
}

function nodeApiSettings() {
  return {
    node_api_url: document.querySelector("#node-api-url").value.trim(),
    node_api_user: document.querySelector("#node-api-user").value.trim(),
    node_api_password: document.querySelector("#node-api-password").value,
  };
}

async function loadDefaults() {
  try {
    const response = await fetch("/api/defaults");
    if (!response.ok) return null;
    const defaults = await response.json();
    state.defaultGatewayUrl = defaults.gateway_url || "";
    document.querySelector("#gateway-url").value = state.defaultGatewayUrl;
    document.querySelector("#node-api-url").value = defaults.node_api_url || "";
    document.querySelector("#node-api-user").value = defaults.node_api_user || "";
    return defaults;
  } catch (_) {
    // The page remains usable when defaults are unavailable.
    return null;
  }
}

async function postJson(path, requestBody = {}) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(requestBody),
  });
  const responsePayload = await response.json();
  if (!response.ok) throw new Error(responsePayload.detail || responsePayload.error || "Request failed");
  return responsePayload;
}

async function getSpec(path, requestBody = {}) {
  return postJson(path, requestBody);
}

function formatSize(size) {
  if (typeof size !== "number") return "";
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let value = size;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(unit ? 1 : 0)} ${units[unit]}`;
}

function renderEntries(list, entries, emptyText) {
  list.replaceChildren();
  if (!entries.length) {
    const item = document.createElement("li");
    item.textContent = emptyText;
    list.append(item);
    return;
  }
  for (const entry of entries) {
    const item = document.createElement("li");
    const name = document.createElement("strong");
    name.textContent = entry.name;
    const meta = document.createElement("span");
    meta.className = "entry-meta";
    meta.textContent = [entry.type, formatSize(entry.size)].filter(Boolean).join(" · ");
    item.append(name, meta);
    list.append(item);
  }
}

function renderDownloadFiles(entries) {
  const files = entries.filter((entry) => entry.type === "file");
  renderEntries(downloadList, files, "No downloadable files in this directory.");
  downloadFileSelect.replaceChildren();
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = files.length ? "Select a file" : "No downloadable files";
  downloadFileSelect.append(placeholder);
  for (const file of files) {
    const option = document.createElement("option");
    option.value = file.name;
    option.textContent = `${file.name}${formatSize(file.size) ? ` (${formatSize(file.size)})` : ""}`;
    downloadFileSelect.append(option);
  }
  state.downloadFile = "";
  downloadFileSelect.disabled = !files.length;
  downloadButton.disabled = true;
}

async function loadDirectoryListings() {
  const listing = await postJson("/api/browse", nodeApiSettings());
  document.querySelector("#download-directory-title").textContent = `Download directory (${listing.download_directory})`;
  renderEntries(docrootList, listing.docroot || [], "The docroot is empty.");
  renderDownloadFiles(listing.download || []);
  if (listing.download_error) {
    renderEntries(downloadList, [], `Cannot read the download directory: ${listing.download_error}`);
    log("Download directory could not be listed", { error: listing.download_error });
  }
  log("HSTS directory listings loaded", {
    docroot_entries: (listing.docroot || []).length,
    download_entries: (listing.download || []).length,
  });
}

function updateUploadProgress(percent, label) {
  uploadProgressWrap.hidden = false;
  uploadProgress.value = Math.max(0, Math.min(100, percent));
  uploadProgressLabel.textContent = label;
}

function progressBytes(transfer) {
  const keys = ["bytes_transferred", "bytes_completed", "bytes_written", "bytes_received", "bytes_processed"];
  for (const key of keys) {
    const value = Number(transfer[key]);
    if (Number.isFinite(value) && value >= 0) return value;
  }
  return 0;
}

function isCurrentUpload(transfer) {
  if (!state.upload.filename || transfer.transfer_spec?.direction !== "send") return false;
  if (state.upload.uuid && transfer.uuid === state.upload.uuid) return true;
  const name = transfer.current_file || transfer.files?.[0]?.name || transfer.transfer_spec?.paths?.[0]?.source;
  return name === state.upload.filename;
}

function updateFromTransferEvent(event) {
  const transfers = Array.isArray(event?.transfers) ? event.transfers : [];
  const transfer = transfers.find(isCurrentUpload);
  if (!transfer) return;

  if (transfer.uuid) state.upload.uuid = transfer.uuid;
  const expected = Number(transfer.bytes_expected);
  const transferred = progressBytes(transfer);
  const status = String(transfer.status || "running").toLowerCase();
  const percent = expected > 0 ? (transferred / expected) * 100 : 0;

  if (status === "completed" || status === "complete") {
    updateUploadProgress(100, `Upload completed: ${state.upload.filename}`);
    // The SDK removes its form after completion, so the file must be selected again.
    state.files = [];
    document.querySelector("#selected-file").textContent = "No file selected";
    loadDirectoryListings().catch(() => {});
  } else if (status === "failed" || status === "error" || status === "canceled" || status === "cancelled") {
    updateUploadProgress(percent, `Upload ${status}: ${state.upload.filename}`);
  } else if (expected > 0) {
    updateUploadProgress(percent, `Uploading ${state.upload.filename}: ${percent.toFixed(1)}% (${formatSize(transferred)} / ${formatSize(expected)})`);
  } else {
    updateUploadProgress(0, `Upload ${status}: ${state.upload.filename}`);
  }
}

function monitor(event) {
  updateFromTransferEvent(event);
  log("Transfer event", event);
}

function filePickCallback(data) {
  state.files = Array.from(data.dataTransfer.files || []);
  const file = state.files[0];
  document.querySelector("#selected-file").textContent = file
    ? `${file.name} (${file.size.toLocaleString()} bytes)`
    : "No file selected";
  if (file) {
    state.upload = { filename: file.name, uuid: "" };
    updateUploadProgress(0, `Ready to upload: ${file.name}`);
  }
  log(file ? "File selected" : "No file selected");
}

function selectFile() {
  if (!state.connected) throw new Error("Connect to HTTP Gateway before selecting a file.");
  // The HTTP Gateway SDK owns the browser file input. A native input element
  // cannot be used because the SDK must retain the selected File object.
  state.client.getFilesForUpload(filePickCallback, state.formId);
}

async function connect() {
  if (!window.asperaHttpGateway) {
    throw new Error("http-gateway.js was not found. Place the IBM SDK file in static/.");
  }
  const url = gatewayUrl();
  if (!url.startsWith("https://")) throw new Error("Enter an HTTPS Gateway URL.");

  // Reset the UI first so a failed reconnect never leaves a stale "Connected" state.
  state.connected = false;
  connection.textContent = "Connecting...";
  connection.classList.remove("ok");
  selectFileButton.disabled = true;
  uploadButton.disabled = true;

  state.client = window.asperaHttpGateway;
  try {
    await state.client.initHttpGateway(url);
  } catch (error) {
    connection.textContent = "Not connected";
    throw error;
  }
  if (state.callbackId === null) state.callbackId = state.client.registerActivityCallback(monitor);
  state.connected = true;
  connection.textContent = "Connected";
  connection.classList.add("ok");
  selectFileButton.disabled = false;
  uploadButton.disabled = false;
  downloadButton.disabled = true;
  log("Successfully connected to HTTP Gateway", { url });
  try {
    await loadDirectoryListings();
  } catch (error) {
    log("Gateway is connected, but HSTS directory browsing failed", { error: error.message });
  }
}

connectButton.addEventListener("click", async () => {
  try { await connect(); } catch (error) { log("Failed to connect to HTTP Gateway", { error: error.message }); }
});

selectFileButton.addEventListener("click", () => {
  try { selectFile(); } catch (error) { log("Failed to select file", { error: error.message }); }
});

downloadFileSelect.addEventListener("change", () => {
  state.downloadFile = downloadFileSelect.value;
  downloadButton.disabled = !state.downloadFile;
});

uploadButton.addEventListener("click", async () => {
  try {
    if (!state.connected) await connect();
    const file = state.files[0];
    if (!file) throw new Error("Select a file to upload.");
    if (file.size === 0) throw new Error("HTTP Gateway cannot upload 0-byte files.");
    state.upload = { filename: file.name, uuid: "" };
    updateUploadProgress(0, `Starting upload: ${file.name}`);
    const spec = await getSpec("/api/upload-spec", { filename: file.name, ...nodeApiSettings() });
    const started = await state.client.upload(spec, state.formId);
    if (started?.uuid) state.upload.uuid = started.uuid;
    log("Upload request was sent to HTTP Gateway.");
  } catch (error) {
    updateUploadProgress(0, `Failed to start upload: ${error.message}`);
    log("Failed to start upload", { error: error.message });
  }
});

downloadButton.addEventListener("click", async () => {
  try {
    if (!state.connected) await connect();
    if (!state.downloadFile) throw new Error("Select a file from the download directory.");
    const spec = await getSpec("/api/download-spec", {
      ...nodeApiSettings(),
      download_filename: state.downloadFile,
    });
    await state.client.download(spec);
    log("Download request was sent to HTTP Gateway.", { filename: state.downloadFile });
  } catch (error) { log("Failed to start download", { error: error.message }); }
});

loadDefaults().then(async (defaults) => {
  if (!defaults || !defaults.auto_connect) return;
  try {
    log("Connecting to the default HTTP Gateway", { url: state.defaultGatewayUrl });
    await connect();
  } catch (error) {
    log("Automatic connection failed. Check the URL and click Connect.", { error: error.message });
  }
});

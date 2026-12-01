#!/usr/bin/env python3
"""Minimal, safe-by-default transfer-spec broker for Aspera HTTP Gateway tests."""
import base64
import os
from pathlib import Path, PurePosixPath
from urllib.parse import urlparse

import requests
from flask import Flask, jsonify, request, send_from_directory

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"

NODE_API_URL = os.environ.get("HSTS_NODE_API_URL", "").rstrip("/")
NODE_API_USER = os.environ.get("HSTS_NODE_API_USER", "")
NODE_API_PASSWORD = os.environ.get("HSTS_NODE_API_PASSWORD", "")
ALLOWED_NODE_API_HOSTS = {
    host.strip().lower()
    for host in os.environ.get("HSTS_NODE_API_ALLOWED_HOSTS", "").split(",")
    if host.strip()
}
if NODE_API_URL:
    default_host = urlparse(NODE_API_URL).hostname
    if default_host:
        ALLOWED_NODE_API_HOSTS.add(default_host.lower())
UPLOAD_DESTINATION_ROOT = os.environ.get("UPLOAD_DESTINATION_ROOT", "/")


def normalize_gateway_url(value: str) -> str:
    """Return a Gateway URL in the form https://host:port/aspera/http-gwy/v1/ (or "")."""
    value = (value or "").strip().rstrip("/")
    if not value:
        return ""
    if value.endswith("/v1"):
        value = value[:-3].rstrip("/")
    if not value.endswith("/aspera/http-gwy"):
        value += "/aspera/http-gwy"
    return f"{value}/v1/"


# Default HTTP Gateway URL shown (and used) by the page when the user does not change it.
HTTPGW_URL = normalize_gateway_url(os.environ.get("HTTPGW_URL", ""))
# Connect to the default Gateway automatically when the page loads (only if HTTPGW_URL is set).
HTTPGW_AUTO_CONNECT = os.environ.get("HTTPGW_AUTO_CONNECT", "true").strip().lower() in {"1", "true", "yes", "on"}
DOWNLOAD_DIRECTORY = os.environ.get("DOWNLOAD_DIRECTORY", "/download").rstrip("/") or "/"

app = Flask(__name__, static_folder=None)

# HSTS Node API TLS verification.
# Certificate verification stays enabled by default. For isolated testing with
# a self-signed HSTS certificate, set HSTS_NODE_API_TLS_INSECURE=true.
ca_file = os.environ.get("HSTS_NODE_API_CA_FILE", "").strip()
tls_insecure = os.environ.get(
    "HSTS_NODE_API_TLS_INSECURE", "false"
).strip().lower() in {"1", "true", "yes", "on"}

# requests accepts True/False or a CA bundle path for its verify parameter.
# Explicit insecure test mode takes precedence over the configured CA bundle.
NODE_API_TLS_VERIFY = False if tls_insecure else (ca_file if ca_file else True)


def node_api_settings(payload: dict) -> tuple[str, str, str]:
    """Validate browser-supplied settings before the server contacts Node API."""
    node_api_url = (payload.get("node_api_url") or NODE_API_URL).strip().rstrip("/")
    node_api_user = (payload.get("node_api_user") or NODE_API_USER).strip()
    node_api_password = payload.get("node_api_password") or NODE_API_PASSWORD
    parsed = urlparse(node_api_url)

    if parsed.scheme != "https" or not parsed.hostname:
        raise ValueError("Node API URL must be a valid HTTPS URL")
    if not ALLOWED_NODE_API_HOSTS:
        raise ValueError("Set HSTS_NODE_API_ALLOWED_HOSTS before accepting browser settings")
    if parsed.hostname.lower() not in ALLOWED_NODE_API_HOSTS:
        raise ValueError("This HSTS Node API host is not in the allowed host list")
    if not node_api_user or not node_api_password:
        raise ValueError("Node API user and password are required")
    return node_api_url, node_api_user, node_api_password


def node_setup(endpoint: str, transfer_request: dict, settings: tuple[str, str, str]) -> dict:
    node_api_url, node_api_user, node_api_password = settings
    response = requests.post(
        f"{node_api_url}/files/{endpoint}",
        json={"transfer_requests": [{"transfer_request": transfer_request}]},
        auth=(node_api_user, node_api_password),
        verify=NODE_API_TLS_VERIFY,
        timeout=15,
    )
    response.raise_for_status()
    payload = response.json()
    specs = payload.get("transfer_specs", [])
    if not specs or "transfer_spec" not in specs[0]:
        raise RuntimeError("HSTS Node API did not return transfer_specs")
    spec = specs[0]["transfer_spec"]

    # HSTS returns a transfer token, but HTTP Gateway 2.3.x also requires the
    # authentication mechanism to be explicit when it builds the ascp command.
    # Without this field Gateway rejects both uploads and downloads before it
    # attempts a network connection to HSTS.
    if not spec.get("token"):
        raise RuntimeError("HSTS Node API returned a transfer spec without a token")
    spec["authentication"] = "token"
    return spec


def node_browse(directory: str, settings: tuple[str, str, str]) -> list[dict]:
    """Return only direct entries in one preconfigured Node API directory."""
    node_api_url, node_api_user, node_api_password = settings
    response = requests.post(
        f"{node_api_url}/files/browse",
        json={"path": directory},
        auth=(node_api_user, node_api_password),
        verify=NODE_API_TLS_VERIFY,
        timeout=15,
    )
    response.raise_for_status()
    payload = response.json()
    items = payload.get("items", [])
    if not isinstance(items, list):
        raise RuntimeError("HSTS Node API returned an invalid directory listing")

    entries = []
    for item in items:
        if not isinstance(item, dict):
            continue
        path = str(item.get("path", ""))
        name = str(item.get("basename") or PurePosixPath(path).name)
        if not name or name in {".", ".."}:
            continue
        entries.append({
            "name": name,
            "type": item.get("type", "unknown"),
            "size": item.get("size"),
            "mtime": item.get("mtime"),
        })
    return entries


def selected_download_name(value: str) -> str:
    name = str(value or "")
    path = PurePosixPath(name)
    if not name or path.name != name or name in {".", ".."}:
        raise ValueError("Select one file from the download directory")
    return name


@app.get("/")
def index():
    return send_from_directory(STATIC_DIR, "index.html")


@app.get("/<path:filename>")
def assets(filename):
    return send_from_directory(STATIC_DIR, filename)


@app.get("/api/health")
def health():
    return jsonify({"status": "ok"})


@app.get("/api/defaults")
def defaults():
    # Values returned here are non-secret only. Passwords are never returned.
    return jsonify({
        "gateway_url": HTTPGW_URL,
        "auto_connect": bool(HTTPGW_URL) and HTTPGW_AUTO_CONNECT,
        "node_api_url": NODE_API_URL,
        "node_api_user": NODE_API_USER,
        "download_directory": DOWNLOAD_DIRECTORY,
    })


@app.post("/api/browse")
def browse():
    payload = request.get_json(silent=True) or {}
    settings = node_api_settings(payload)
    # The docroot listing also validates the Node API account; let its errors propagate.
    result = {
        "docroot": node_browse("/", settings),
        "download_directory": DOWNLOAD_DIRECTORY,
        "download": [],
    }
    # A missing/unreadable download directory must not hide the docroot listing.
    try:
        result["download"] = node_browse(DOWNLOAD_DIRECTORY, settings)
    except requests.RequestException as error:
        result["download_error"] = describe_request_error(error)
    return jsonify(result)


@app.post("/api/upload-spec")
def upload_spec():
    payload = request.get_json(silent=True) or {}
    filename = payload.get("filename", "")
    # The source field must match the browser-selected file so that the HTTP
    # Gateway SDK can bind it to the HTML form. Do not accept path components.
    if not filename or Path(filename).name != filename:
        return jsonify({"error": "A single file name is required"}), 400

    # The destination remains server-controlled; users cannot select HSTS paths.
    settings = node_api_settings(payload)
    spec = node_setup("upload_setup", {
        "paths": [{"source": filename}],
        "destination_root": UPLOAD_DESTINATION_ROOT,
    }, settings)
    return jsonify(spec)


@app.post("/api/download-spec")
def download_spec():
    payload = request.get_json(silent=True) or {}
    settings = node_api_settings(payload)
    filename = selected_download_name(payload.get("download_filename", ""))
    spec = node_setup("download_setup", {
        "paths": [{"source": f"{DOWNLOAD_DIRECTORY}/{filename}"}],
    }, settings)
    return jsonify(spec)


def describe_request_error(error: requests.RequestException) -> str:
    response = getattr(error, "response", None)
    if response is not None:
        if response.status_code == 401:
            return "Node API authentication failed (check user/password)"
        if response.status_code == 403:
            return "Node API denied access (HTTP 403)"
        if response.status_code == 404:
            return "Path not found on HSTS (HTTP 404)"
        return f"HSTS Node API returned HTTP {response.status_code}"
    if isinstance(error, requests.exceptions.SSLError):
        return "TLS verification of the HSTS Node API failed (set HSTS_NODE_API_CA_FILE or enable HSTS_NODE_API_TLS_INSECURE=true for testing)"
    if isinstance(error, requests.exceptions.Timeout):
        return "HSTS Node API request timed out"
    return "Cannot connect to the HSTS Node API"


@app.errorhandler(requests.RequestException)
def node_api_error(error):
    return jsonify({"error": "HSTS Node API request failed", "detail": describe_request_error(error)}), 502


@app.errorhandler(RuntimeError)
def spec_error(error):
    return jsonify({"error": str(error)}), 502


@app.errorhandler(ValueError)
def input_error(error):
    return jsonify({"error": str(error)}), 400

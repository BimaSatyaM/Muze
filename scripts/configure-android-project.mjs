import fs from "node:fs";
import path from "node:path";

const androidRoot = path.resolve("apps/desktop/src-tauri/gen/android");
const appMain = path.join(androidRoot, "app/src/main");

if (!fs.existsSync(appMain)) {
  throw new Error(`Android project not found at ${appMain}. Run tauri android init first.`);
}

// 1. Write network_security_config.xml allowing cleartext HTTP only for local Rust Axum gateway
const xmlDir = path.join(appMain, "res/xml");
fs.mkdirSync(xmlDir, { recursive: true });
const networkConfigPath = path.join(xmlDir, "network_security_config.xml");
const networkConfigXml = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="false">127.0.0.1</domain>
    <domain includeSubdomains="false">localhost</domain>
  </domain-config>
</network-security-config>
`;
fs.writeFileSync(networkConfigPath, networkConfigXml, "utf8");

// 2. Patch AndroidManifest.xml with networkSecurityConfig, usesCleartextTraffic, and WAKE_LOCK
const manifestPath = path.join(appMain, "AndroidManifest.xml");
let manifest = fs.readFileSync(manifestPath, "utf8");

if (!manifest.includes("android.permission.WAKE_LOCK")) {
  manifest = manifest.replace(
    "<uses-permission android:name=\"android.permission.INTERNET\" />",
    "<uses-permission android:name=\"android.permission.INTERNET\" />\n    <uses-permission android:name=\"android.permission.WAKE_LOCK\" />",
  );
}

if (!manifest.includes("android:networkSecurityConfig")) {
  manifest = manifest.replace(
    "<application",
    "<application\n        android:networkSecurityConfig=\"@xml/network_security_config\"",
  );
}

if (!manifest.includes("android:usesCleartextTraffic")) {
  manifest = manifest.replace(
    "<application",
    "<application\n        android:usesCleartextTraffic=\"true\"",
  );
}

fs.writeFileSync(manifestPath, manifest, "utf8");

// 3. Patch MainActivity.kt to allow continuous queue autoplay and local gateway mixed content
const javaRoot = path.join(appMain, "java");
function findMainActivity(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findMainActivity(full);
      if (found) return found;
    } else if (entry.name === "MainActivity.kt") {
      return full;
    }
  }
  return null;
}

const mainActivityPath = findMainActivity(javaRoot);
if (!mainActivityPath) {
  throw new Error(`MainActivity.kt not found under ${javaRoot}`);
}

let kt = fs.readFileSync(mainActivityPath, "utf8");
if (!kt.includes("mediaPlaybackRequiresUserGesture")) {
  const pkgMatch = kt.match(/^package\s+([^\r\n]+)/m);
  const pkgLine = pkgMatch ? pkgMatch[0] : "package com.muze.player";
  const hasEdgeToEdge = kt.includes("enableEdgeToEdge");

  const imports = [
    ...(hasEdgeToEdge ? ["import android.os.Bundle", "import androidx.activity.enableEdgeToEdge"] : []),
    "import android.webkit.WebSettings",
    "import android.webkit.WebView",
  ];

  const onCreateBlock = hasEdgeToEdge
    ? `  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
  }

`
    : "";

  kt = `${pkgLine}

${imports.join("\n")}

class MainActivity : TauriActivity() {
${onCreateBlock}  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    webView.settings.mediaPlaybackRequiresUserGesture = false
    webView.settings.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
    webView.settings.domStorageEnabled = true
    webView.settings.databaseEnabled = true
  }
}
`;
  fs.writeFileSync(mainActivityPath, kt, "utf8");
}

// Self-check patched files
const finalManifest = fs.readFileSync(manifestPath, "utf8");
const finalKt = fs.readFileSync(mainActivityPath, "utf8");
if (!finalManifest.includes("network_security_config")) {
  throw new Error("Failed to patch AndroidManifest.xml with network_security_config");
}
if (!finalKt.includes("mediaPlaybackRequiresUserGesture = false")) {
  throw new Error("Failed to patch MainActivity.kt with mediaPlaybackRequiresUserGesture");
}

console.log("Configured Android project cleanly:");
console.log("  -", networkConfigPath);
console.log("  -", manifestPath);
console.log("  -", mainActivityPath);

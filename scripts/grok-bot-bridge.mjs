#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";

const INBOX = "/Users/dztb/Desktop/AGY-reset/ops/grok-inbox.json";
const LOG = "/Users/dztb/Desktop/AGY-reset/ops/grok-inbox-history.jsonl";

if (!fs.existsSync(INBOX)) process.exit(0);

let raw;
try {
  raw = fs.readFileSync(INBOX, "utf8").trim();
} catch {
  process.exit(0);
}
if (!raw) process.exit(0);

let item;
try {
  item = JSON.parse(raw);
} catch (err) {
  fs.appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), status: "parse_error", error: String(err) }) + "\n");
  fs.unlinkSync(INBOX);
  process.exit(1);
}

// Remove inbox file first to prevent duplicate delivery
fs.unlinkSync(INBOX);

const prompt = String(item.prompt || "").trim();
if (!prompt) process.exit(0);

const conversationId = item.conversationId ? String(item.conversationId).trim() : "";
const model = item.model ? String(item.model).trim() : "flash";

const args = conversationId
  ? ["send-message", "--as-user", `--model=${model}`, conversationId, prompt]
  : ["new-conversation", `--model=${model}`, "--", prompt];

let res;
if (process.platform === "darwin") {
  try {
    const keepAlive = spawn("caffeinate", ["-i", "-t", "600"], {
      detached: true,
      stdio: "ignore"
    });
    keepAlive.unref();
  } catch {
    // Non-fatal: still wrap agentapi directly
  }
  res = spawnSync("caffeinate", ["-i", "-t", "600", "agentapi", ...args], {
    encoding: "utf8",
    timeout: 30000
  });
} else {
  res = spawnSync("agentapi", args, { encoding: "utf8", timeout: 30000 });
}
fs.appendFileSync(
  LOG,
  JSON.stringify({
    at: new Date().toISOString(),
    conversationId: conversationId || "new",
    exitCode: res.status,
    stdout: String(res.stdout || "").slice(0, 400),
    stderr: String(res.stderr || "").slice(0, 400)
  }) + "\n"
);

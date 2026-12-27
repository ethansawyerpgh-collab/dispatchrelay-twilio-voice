// DispatchRelay — Zero-Dependency Node.js 22+ Twilio ConversationRelay Voice AI Server & Live Console
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { generateStreamingVoiceResponse } from "./llm-adapter.js";
import { DispatchStore, processDtmfDigit } from "./triage-engine.js";
import {
  attachWebSocket,
  buildConversationRelayTwiml,
  buildHandoffTwiml,
  verifyTwilioSignature,
} from "./twilio-protocol.js";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC_DIR = path.join(ROOT_DIR, "public");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function parseForm(raw) {
  const params = {};
  for (const [k, v] of new URLSearchParams(raw)) {
    params[k] = v;
  }
  return params;
}

export function createDispatchServer(options = {}) {
  const store = options.store || new DispatchStore();
  const twilioAuthToken = options.twilioAuthToken ?? (process.env.TWILIO_AUTH_TOKEN || "");
  const enforceSignature = options.enforceSignature ?? (process.env.ENFORCE_TWILIO_SIGNATURE === "true");
  const supervisorPhone = options.supervisorPhone ?? (process.env.SUPERVISOR_PHONE || "");
  const sseClients = new Set();

  store.subscribe((entry) => {
    const line = `data: ${JSON.stringify(entry)}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(line);
      } catch {
        sseClients.delete(res);
      }
    }
  });

  const server = createServer(async (req, res) => {
    const host = req.headers.host || "localhost:3000";
    const proto = req.headers["x-forwarded-proto"] || "http";
    const wsProto = proto === "https" ? "wss" : "ws";
    const parsedUrl = new URL(req.url || "/", `${proto}://${host}`);
    const pathname = parsedUrl.pathname;

    // 1. Health check
    if (pathname === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, service: "DispatchRelay", activeCalls: store.activeCalls.size, tickets: store.tickets.length }));
      return;
    }

    // 2. Twilio Inbound Voice Webhook -> returns <ConversationRelay> TwiML
    if (pathname === "/twiml" && (req.method === "POST" || req.method === "GET")) {
      const raw = req.method === "POST" ? await readBody(req) : "";
      const params = parseForm(raw);
      const fullUrl = `${proto}://${host}${req.url}`;
      if (enforceSignature && twilioAuthToken) {
        const sig = req.headers["x-twilio-signature"];
        if (!verifyTwilioSignature(twilioAuthToken, sig, fullUrl, params)) {
          res.writeHead(403, { "Content-Type": "text/plain" });
          res.end("Invalid X-Twilio-Signature");
          return;
        }
      }
      const wsUrl = process.env.PUBLIC_WS_URL || `${wsProto}://${host}/ws`;
      const handoffActionUrl = `${proto}://${host}/handoff`;
      const twiml = buildConversationRelayTwiml({ wsUrl, handoffActionUrl });
      store.emit({ kind: "twiml.issued", callSid: params.CallSid || "PREVIEW", from: params.From || "unknown", wsUrl });
      res.writeHead(200, { "Content-Type": "text/xml; charset=utf-8" });
      res.end(twiml);
      return;
    }

    // 3. Twilio <Connect action="/handoff"> Callback
    if (pathname === "/handoff" && req.method === "POST") {
      const raw = await readBody(req);
      const params = parseForm(raw);
      const twiml = buildHandoffTwiml(params.HandoffData || "", supervisorPhone);
      store.emit({ kind: "call.handoff", callSid: params.CallSid || "UNKNOWN", handoffData: params.HandoffData || "" });
      res.writeHead(200, { "Content-Type": "text/xml; charset=utf-8" });
      res.end(twiml);
      return;
    }

    // 4. Live Dashboard API + Server-Sent Events
    if (pathname === "/api/state" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" });
      res.end(JSON.stringify(store.snapshot()));
      return;
    }

    if (pathname === "/api/events" && req.method === "GET") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      res.write(`data: ${JSON.stringify({ kind: "connected", snapshot: store.snapshot() })}\n\n`);
      sseClients.add(res);
      req.on("close", () => sseClients.delete(res));
      return;
    }

    // 5. Static Dashboard & shared triage module
    const safePath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    const target = safePath.startsWith("src/")
      ? path.join(ROOT_DIR, safePath)
      : path.join(PUBLIC_DIR, safePath);

    if (!target.startsWith(PUBLIC_DIR) && !target.startsWith(path.join(ROOT_DIR, "src"))) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }
    try {
      const fileData = await readFile(target);
      const ext = path.extname(target);
      res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
      res.end(fileData);
    } catch {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not Found");
    }
  });

  // 6. Native RFC 6455 WebSocket Handler for Twilio ConversationRelay (/ws)
  server.on("upgrade", (req, socket) => {
    const pathname = new URL(req.url || "/", "http://localhost").pathname;
    if (pathname !== "/ws") {
      socket.destroy();
      return;
    }

    attachWebSocket(req, socket, (ws) => {
      const session = {
        callSid: `WS-${Date.now()}`,
        from: "+14125550199",
        to: "+14125550100",
        startedAt: new Date().toISOString(),
        urgency: "PENDING",
        trade: "PENDING",
        issueSummary: "",
        bookedTicketId: null,
        interruptCount: 0,
        transcript: [],
        activeAbort: null,
      };

      ws.onMessage = async (rawText) => {
        let msg;
        try {
          msg = JSON.parse(rawText);
        } catch {
          return;
        }

        if (msg.type === "setup") {
          session.callSid = msg.callSid || session.callSid;
          session.from = msg.from || session.from;
          session.to = msg.to || session.to;
          store.activeCalls.set(session.callSid, { ...session, activeAbort: undefined });
          store.emit({ kind: "relay.setup", callSid: session.callSid, from: session.from, to: session.to });
          return;
        }

        if (msg.type === "interrupt") {
          session.interruptCount += 1;
          if (session.activeAbort) {
            session.activeAbort.abort();
            session.activeAbort = null;
          }
          store.activeCalls.set(session.callSid, { ...session, activeAbort: undefined });
          store.emit({ kind: "relay.interrupt", callSid: session.callSid, utteranceUntilInterrupt: msg.utteranceUntilInterrupt || "" });
          return;
        }

        if (msg.type === "dtmf") {
          const digit = String(msg.digit || "");
          session.transcript.push({ role: "caller", text: `[DTMF ${digit}]` });
          const outcome = processDtmfDigit(session, digit, store);
          session.transcript.push({ role: "agent", text: outcome.reply });
          store.activeCalls.set(session.callSid, { ...session, activeAbort: undefined });
          store.emit({ kind: "relay.dtmf", callSid: session.callSid, digit, reply: outcome.reply });
          ws.sendJson({ type: "text", token: outcome.reply, last: true });
          if (outcome.shouldEnd) {
            ws.sendJson({ type: "end", handoffData: outcome.handoffData });
          }
          return;
        }

        if (msg.type === "prompt") {
          const utterance = String(msg.voicePrompt || "").trim();
          if (!utterance) return;
          if (session.activeAbort) {
            session.activeAbort.abort();
          }
          const controller = new AbortController();
          session.activeAbort = controller;
          session.transcript.push({ role: "caller", text: utterance });
          store.emit({ kind: "relay.prompt", callSid: session.callSid, voicePrompt: utterance });

          const outcome = await generateStreamingVoiceResponse({
            session,
            userText: utterance,
            store,
            signal: controller.signal,
            onToken(token, last) {
              ws.sendJson({ type: "text", token, last });
            },
          });

          if (!outcome.aborted) {
            session.transcript.push({ role: "agent", text: outcome.reply });
            store.activeCalls.set(session.callSid, { ...session, activeAbort: undefined });
            store.emit({
              kind: "relay.response",
              callSid: session.callSid,
              urgency: session.urgency,
              toolCalls: outcome.toolCalls,
              reply: outcome.reply,
            });
            if (outcome.shouldEnd) {
              ws.sendJson({ type: "end", handoffData: outcome.handoffData });
            }
          }
        }
      };

      ws.onClose = () => {
        if (session.activeAbort) session.activeAbort.abort();
        store.activeCalls.delete(session.callSid);
        store.emit({ kind: "relay.closed", callSid: session.callSid });
      };
    });
  });

  return { server, store };
}

if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, "/")}`) {
  const port = Number(process.env.PORT || 3000);
  const { server } = createDispatchServer();
  server.listen(port, "0.0.0.0", () => {
    console.log(`DispatchRelay Twilio ConversationRelay server listening on http://localhost:${port}`);
    console.log(`  TwiML webhook: POST http://localhost:${port}/twiml`);
    console.log(`  WebSocket URL: ws://localhost:${port}/ws`);
    console.log(`  Live Console:  http://localhost:${port}/`);
  });
}

// Spec-accurate Twilio ConversationRelay TwiML, X-Twilio-Signature HMAC-SHA1 validation,
// /handoff callback TwiML, and zero-dependency RFC 6455 WebSocket server framing.

import { createHash, createHmac, timingSafeEqual } from "node:crypto";

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

export function xmlEscape(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Generate official Twilio <ConversationRelay> TwiML response.
 */
export function buildConversationRelayTwiml({
  wsUrl,
  handoffActionUrl,
  welcomeGreeting = "Thanks for calling Ironclad Mechanical 24-7 dispatch. Tell me what went wrong, or press 1 for emergency service or 0 for a live supervisor.",
  ttsProvider = "ElevenLabs",
  voice = "UgBBYS2sOqTuMpoF3BR0",
}) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect action="${xmlEscape(handoffActionUrl)}">
    <ConversationRelay
      url="${xmlEscape(wsUrl)}"
      welcomeGreeting="${xmlEscape(welcomeGreeting)}"
      ttsProvider="${xmlEscape(ttsProvider)}"
      voice="${xmlEscape(voice)}"
      dtmfDetection="true"
      interruptible="true" />
  </Connect>
</Response>`;
}

/**
 * Handle Twilio <Connect action="/handoff"> callback after ConversationRelay sends {"type":"end","handoffData":...}.
 */
export function buildHandoffTwiml(rawHandoffData, fallbackPhone = "") {
  let parsed = null;
  try {
    parsed = rawHandoffData ? JSON.parse(rawHandoffData) : null;
  } catch {
    parsed = { reason: "unstructured_handoff", summary: String(rawHandoffData || "") };
  }
  const reason = parsed?.reason || "session_complete";
  if (reason === "life_safety_escalation" || reason === "caller_requested_human" || reason === "dtmf_0_supervisor") {
    if (fallbackPhone) {
      return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Matthew">Connecting you to the on-call supervisor now.</Say>
  <Dial>${xmlEscape(fallbackPhone)}</Dial>
</Response>`;
    }
    return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Matthew">Your priority escalation has been logged for our on-call supervisor. Stay safe and we will call right back.</Say>
  <Hangup />
</Response>`;
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Matthew">Thank you for calling DispatchRelay. Goodbye.</Say>
  <Hangup />
</Response>`;
}

/**
 * Verify official Twilio X-Twilio-Signature header (HMAC-SHA1 base64 of URL + sorted POST params).
 */
export function computeTwilioSignature(authToken, fullUrl, params = {}) {
  const keys = Object.keys(params).sort();
  let data = fullUrl;
  for (const k of keys) {
    data += k + String(params[k] ?? "");
  }
  return createHmac("sha1", authToken).update(data, "utf8").digest("base64");
}

export function verifyTwilioSignature(authToken, signatureHeader, fullUrl, params = {}) {
  if (!authToken || !signatureHeader) return false;
  const expected = Buffer.from(computeTwilioSignature(authToken, fullUrl, params), "utf8");
  const actual = Buffer.from(String(signatureHeader).trim(), "utf8");
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}

/**
 * Native zero-dependency RFC 6455 WebSocket upgrade & framing helper.
 */
export function encodeWsFrame(payload, opcode = 0x1) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), "utf8");
  const len = data.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, data]);
}

export function attachWebSocket(req, socket, onConnection) {
  const key = req.headers["sec-websocket-key"];
  if (!key) {
    socket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
    socket.destroy();
    return;
  }
  const accept = createHash("sha1").update(key + WS_GUID).digest("base64");
  socket.write(
    "HTTP/1.1 101 Switching Protocols\r\n"
    + "Upgrade: websocket\r\n"
    + "Connection: Upgrade\r\n"
    + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );

  let buffer = Buffer.alloc(0);
  const ws = {
    sendJson(obj) {
      if (!socket.destroyed) {
        socket.write(encodeWsFrame(JSON.stringify(obj), 0x1));
      }
    },
    close() {
      if (!socket.destroyed) {
        socket.write(encodeWsFrame(Buffer.alloc(0), 0x8));
        socket.end();
      }
    },
    onMessage: null,
    onClose: null,
  };

  socket.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 2) {
      const opcode = buffer[0] & 0x0f;
      const masked = (buffer[1] & 0x80) !== 0;
      let len = buffer[1] & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (buffer.length < 4) return;
        len = buffer.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (buffer.length < 10) return;
        len = Number(buffer.readBigUInt64BE(2));
        offset = 10;
      }
      const maskLen = masked ? 4 : 0;
      if (buffer.length < offset + maskLen + len) return;

      const mask = masked ? buffer.subarray(offset, offset + 4) : null;
      const payload = Buffer.from(buffer.subarray(offset + maskLen, offset + maskLen + len));
      if (mask) {
        for (let i = 0; i < payload.length; i += 1) {
          payload[i] ^= mask[i % 4];
        }
      }
      buffer = buffer.subarray(offset + maskLen + len);

      if (opcode === 0x8) {
        ws.close();
        if (ws.onClose) ws.onClose();
        return;
      }
      if (opcode === 0x9) {
        socket.write(encodeWsFrame(payload, 0xa)); // Pong
        continue;
      }
      if (opcode === 0x1 && ws.onMessage) {
        ws.onMessage(payload.toString("utf8"));
      }
    }
  });

  socket.on("close", () => {
    if (ws.onClose) ws.onClose();
  });
  socket.on("error", () => {
    if (ws.onClose) ws.onClose();
  });

  onConnection(ws);
}

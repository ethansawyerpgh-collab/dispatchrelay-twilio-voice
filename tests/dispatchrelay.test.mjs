// End-to-end automated tests for DispatchRelay: TwiML, HMAC-SHA1 signature, /handoff, live WebSocket ConversationRelay, barge-in, safety escalation, and ticket booking.
import assert from "node:assert/strict";
import test from "node:test";
import { createDispatchServer } from "../src/server.js";
import {
  buildConversationRelayTwiml,
  buildHandoffTwiml,
  computeTwilioSignature,
  verifyTwilioSignature,
} from "../src/twilio-protocol.js";

test("buildConversationRelayTwiml outputs valid Twilio ConversationRelay XML with dtmf & interruptible", () => {
  const xml = buildConversationRelayTwiml({
    wsUrl: "wss://dispatchrelay.example.com/ws",
    handoffActionUrl: "https://dispatchrelay.example.com/handoff",
  });
  assert.ok(xml.includes('<Connect action="https://dispatchrelay.example.com/handoff">'));
  assert.ok(xml.includes('<ConversationRelay'));
  assert.ok(xml.includes('url="wss://dispatchrelay.example.com/ws"'));
  assert.ok(xml.includes('dtmfDetection="true"'));
  assert.ok(xml.includes('interruptible="true"'));
});

test("Twilio X-Twilio-Signature HMAC-SHA1 validation accepts authentic signatures and rejects tampered params", () => {
  const token = "test_twilio_auth_token_12345";
  const url = "https://dispatchrelay.example.com/twiml";
  const params = { CallSid: "CA12345", From: "+14125550100", To: "+14125550199" };
  const sig = computeTwilioSignature(token, url, params);
  assert.equal(verifyTwilioSignature(token, sig, url, params), true);
  assert.equal(verifyTwilioSignature(token, sig, url, { ...params, From: "+19995550000" }), false);
  assert.equal(verifyTwilioSignature(token, "bad_sig", url, params), false);
});

test("buildHandoffTwiml routes life_safety_escalation to supervisor <Dial> when configured", () => {
  const xml = buildHandoffTwiml(JSON.stringify({ reason: "life_safety_escalation", urgency: "LIFE_SAFETY" }), "+14125550911");
  assert.ok(xml.includes("<Dial>+14125550911</Dial>"));
});

test("live HTTP /twiml + live RFC 6455 WebSocket ConversationRelay handles setup, P1 triage, booking, barge-in, and gas-leak handoff", async () => {
  const { server, store } = createDispatchServer({ supervisorPhone: "+14125550911" });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  let ws = null;
  try {
    // 1. Check /twiml webhook
    const twimlRes = await fetch(`http://127.0.0.1:${port}/twiml`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "CallSid=CA_LIVE_TEST&From=%2B14125550188",
    });
    assert.equal(twimlRes.status, 200);
    const xml = await twimlRes.text();
    assert.ok(xml.includes("<ConversationRelay"));

    // 2. Connect real WebSocket client to /ws (Node 24 built-in global WebSocket!)
    ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const received = [];
    await new Promise((resolve, reject) => {
      ws.addEventListener("open", resolve);
      ws.addEventListener("error", reject);
    });
    ws.addEventListener("message", (ev) => {
      received.push(JSON.parse(String(ev.data)));
    });

    const waitUntil = async (pred, ms = 2000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (pred()) return;
        await new Promise((r) => setTimeout(r, 20));
      }
      throw new Error("Timed out waiting for WebSocket message");
    };

    // Send setup
    ws.send(JSON.stringify({ type: "setup", callSid: "CA_WS_01", from: "+14125550188", to: "+14125550100" }));
    await waitUntil(() => store.activeCalls.has("CA_WS_01"));

    // Send P1 burst pipe prompt -> expect streamed text tokens ending in last: true
    ws.send(JSON.stringify({ type: "prompt", voicePrompt: "My basement pipe burst and water is gushing everywhere!" }));
    await waitUntil(() => received.some((m) => m.type === "text" && m.last === true));
    const reply1 = received.filter((m) => m.type === "text").map((m) => m.token).join("");
    assert.match(reply1, /P1 PLUMBING/);
    assert.match(reply1, /\$129/);

    // Send barge-in interrupt
    ws.send(JSON.stringify({ type: "interrupt", utteranceUntilInterrupt: "We have a Priority..." }));
    await waitUntil(() => store.activeCalls.get("CA_WS_01")?.interruptCount === 1);

    // Provide name + address -> expect ticket DR-1041 booked in store
    received.length = 0;
    ws.send(JSON.stringify({ type: "prompt", voicePrompt: "My name is Jordan Lee at 512 Liberty Ave Pittsburgh" }));
    await waitUntil(() => received.some((m) => m.type === "text" && m.last === true));
    const reply2 = received.filter((m) => m.type === "text").map((m) => m.token).join("");
    assert.match(reply2, /DR-1041/);
    assert.ok(store.tickets.some((t) => t.ticketId === "DR-1041"));

    // Send gas leak prompt -> MUST trigger immediate LIFE_SAFETY + {"type":"end","handoffData":...}
    received.length = 0;
    ws.send(JSON.stringify({ type: "prompt", voicePrompt: "Wait I also smell rotten eggs and natural gas!" }));
    await waitUntil(() => received.some((m) => m.type === "end"));
    const endFrame = received.find((m) => m.type === "end");
    const handoff = JSON.parse(endFrame.handoffData);
    assert.equal(handoff.reason, "life_safety_escalation");
    assert.equal(handoff.urgency, "LIFE_SAFETY");

  } finally {
    try { ws?.close(); } catch {}
    server.closeAllConnections?.();
    server.close();
  }
});

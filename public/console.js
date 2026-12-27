// DispatchRelay Browser Command Console & Interactive ConversationRelay Wire Simulator
// Works identically both on the live Node/Twilio server AND as a static preview on GitHub Pages!
import { DispatchStore, processDtmfDigit, processVoiceTurn } from "../src/triage-engine.js?v=2";

class ConsoleApp {
  constructor() {
    this.store = new DispatchStore();
    this.wireFrames = [];
    this.startFreshCall();
    this.bindEvents();
    this.tryAttachLiveServer();
    this.render();
  }

  byId(id) { return document.getElementById(id); }

  startFreshCall() {
    this.session = {
      callSid: `CA${Math.random().toString(16).slice(2, 12).toUpperCase()}`,
      from: "+14125550192",
      to: "+14125550100",
      urgency: "STANDBY",
      trade: "PENDING",
      issueSummary: "",
      bookedTicketId: null,
      interruptCount: 0,
      ended: false,
    };
    this.messages = [
      {
        role: "agent",
        text: "Thanks for calling Ironclad Mechanical 24-7 dispatch. Tell me what went wrong, or press 1 for emergency service or 0 for a live supervisor.",
      },
    ];
    this.wireFrames = [];
    this.pushWire("IN  <- Twilio", {
      type: "setup",
      callSid: this.session.callSid,
      from: this.session.from,
      to: this.session.to,
      direction: "inbound",
    });
    this.render();
  }

  pushWire(dir, payload) {
    this.wireFrames.unshift(`${dir}  ${JSON.stringify(payload)}`);
    if (this.wireFrames.length > 24) this.wireFrames.length = 24;
  }

  async tryAttachLiveServer() {
    if (window.location.hostname.endsWith("github.io") || window.location.protocol === "file:") {
      this.byId("mode-badge").textContent = "Static Browser Simulator";
      return;
    }
    try {
      const r = await fetch("/api/state", { signal: AbortSignal.timeout(1500) });
      if (r.ok) {
        const snap = await r.json();
        this.byId("mode-badge").textContent = "Live Twilio Node Server";
        if (Array.isArray(snap.tickets)) {
          this.store.tickets = snap.tickets;
          this.renderTickets();
        }
      }
    } catch {
      this.byId("mode-badge").textContent = "Static Browser Simulator";
    }
  }

  handleCallerPrompt(text) {
    const clean = String(text || "").trim();
    if (!clean || this.session.ended) return;
    this.messages.push({ role: "caller", text: clean });
    this.pushWire("IN  <- Twilio", { type: "prompt", voicePrompt: clean });

    const out = processVoiceTurn(this.session, clean, this.store);
    this.messages.push({ role: "agent", text: out.reply });
    this.pushWire("OUT -> Twilio", { type: "text", token: out.reply, last: true });
    if (out.shouldEnd) {
      this.session.ended = true;
      this.pushWire("OUT -> Twilio", { type: "end", handoffData: out.handoffData });
      this.messages.push({ role: "sys", text: `Session handed off to /handoff callback: ${out.handoffData}` });
    }
    this.render();
  }

  handleDtmf(digit) {
    if (this.session.ended) return;
    this.messages.push({ role: "caller", text: `[Keypad DTMF ${digit}]` });
    this.pushWire("IN  <- Twilio", { type: "dtmf", digit });
    const out = processDtmfDigit(this.session, digit, this.store);
    this.messages.push({ role: "agent", text: out.reply });
    this.pushWire("OUT -> Twilio", { type: "text", token: out.reply, last: true });
    if (out.shouldEnd) {
      this.session.ended = true;
      this.pushWire("OUT -> Twilio", { type: "end", handoffData: out.handoffData });
      this.messages.push({ role: "sys", text: `Warm transfer handoffData sent: ${out.handoffData}` });
    }
    this.render();
  }

  handleBargeIn() {
    this.session.interruptCount += 1;
    const frame = { type: "interrupt", utteranceUntilInterrupt: "We have a Priority Emergency Truck open..." };
    this.pushWire("IN  <- Twilio", frame);
    this.messages.push({ role: "sys", text: `Barge-in interrupt #${this.session.interruptCount}: active TTS stream aborted immediately via AbortController.` });
    this.render();
  }

  bindEvents() {
    this.byId("prompt-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const input = this.byId("prompt-input");
      this.handleCallerPrompt(input.value);
      input.value = "";
    });

    this.byId("btn-reset-call")?.addEventListener("click", () => this.startFreshCall());
    this.byId("btn-barge-in")?.addEventListener("click", () => this.handleBargeIn());

    for (const btn of document.querySelectorAll("button[data-preset]")) {
      btn.addEventListener("click", () => this.handleCallerPrompt(btn.dataset.preset));
    }
    for (const btn of document.querySelectorAll("button[data-digit]")) {
      btn.addEventListener("click", () => this.handleDtmf(btn.dataset.digit));
    }

    this.byId("btn-mic")?.addEventListener("click", () => {
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) {
        this.messages.push({ role: "sys", text: "Browser SpeechRecognition unavailable here — type or click a preset button above." });
        this.render();
        return;
      }
      const rec = new SR();
      rec.lang = "en-US";
      rec.onresult = (ev) => {
        const spoken = ev.results?.[0]?.[0]?.transcript || "";
        if (spoken) this.handleCallerPrompt(spoken);
      };
      rec.start();
    });
  }

  render() {
    const urgEl = this.byId("urgency-badge");
    urgEl.textContent = this.session.urgency;
    urgEl.className = this.session.urgency === "LIFE_SAFETY" ? "urgency-life" : this.session.urgency === "P1" ? "urgency-p1" : this.session.urgency === "P2" ? "urgency-p2" : "";
    this.byId("interrupt-badge").textContent = String(this.session.interruptCount);
    this.byId("ticket-count").textContent = String(this.store.tickets.length);

    const log = this.byId("transcript");
    log.textContent = "";
    for (const m of this.messages) {
      const div = document.createElement("div");
      div.className = `msg msg-${m.role}`;
      const label = document.createElement("strong");
      label.textContent = m.role === "caller" ? "Caller (Phone)" : m.role === "agent" ? "DispatchRelay AI" : "ConversationRelay Event";
      const body = document.createElement("div");
      body.textContent = m.text;
      div.append(label, body);
      log.append(div);
    }
    requestAnimationFrame(() => {
      log.scrollTop = log.scrollHeight;
    });

    this.renderTickets();
    this.byId("wire-log").textContent = this.wireFrames.join("\n\n");
  }

  renderTickets() {
    const host = this.byId("tickets-list");
    host.textContent = "";
    for (const t of this.store.tickets) {
      const div = document.createElement("div");
      div.className = `ticket${t.urgency === "P1" ? " is-p1" : ""}`;

      const top = document.createElement("div");
      top.className = "ticket-top";
      const idEl = document.createElement("strong");
      idEl.textContent = `${t.ticketId} · ${t.trade} (${t.urgency})`;
      const pill = document.createElement("span");
      pill.className = `pill${t.urgency === "P1" ? " pill-p1" : ""}`;
      pill.textContent = `${t.status} · $${t.diagnosticFeeUsd}`;
      top.append(idEl, pill);

      const who = document.createElement("div");
      const nameEl = document.createElement("strong");
      nameEl.textContent = t.callerName;
      who.append(nameEl, document.createTextNode(` · ${t.address}`));

      const detail = document.createElement("div");
      detail.style.cssText = "color:#94a3b8;margin-top:2px;";
      detail.textContent = `${t.slotLabel} — ${t.issueSummary}`;

      div.append(top, who, detail);
      host.append(div);
    }
  }
}

new ConsoleApp();

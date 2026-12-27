// Safety-first deterministic emergency triage, slot scheduling, DTMF routing, and live ticket ledger.
// Shared identically by the Node.js Twilio ConversationRelay server AND the browser preview console!

export const SERVICE_SLOTS = [
  { id: "EMERG-NOW", label: "Priority Emergency Truck (35–50 min ETA)", tier: "P1", diagnosticFeeUsd: 129, available: true },
  { id: "TODAY-PM", label: "Same-Day Afternoon Window (2:00 PM – 5:00 PM)", tier: "P2", diagnosticFeeUsd: 89, available: true },
  { id: "TOMORROW-AM", label: "Next-Morning Window (8:00 AM – 11:00 AM)", tier: "P3", diagnosticFeeUsd: 69, available: true },
  { id: "TOMORROW-PM", label: "Next-Afternoon Window (1:00 PM – 4:00 PM)", tier: "P3", diagnosticFeeUsd: 69, available: true },
];

export const SAFETY_PATTERNS = {
  LIFE_SAFETY: [
    /\bgas\s*(leak|smell|odor)\b/i,
    /\bsmell(s|ing)?\s*(like\s*)?(rotten\s*eggs|natural\s*gas|propane|gas)\b/i,
    /\bcarbon\s*monoxide\b/i,
    /\bco\s*alarm\b/i,
    /\belectrical\s*fire\b/i,
    /\bsparks?\s*(flying|coming|out\s*of)\b/i,
    /\bsmoke\s*(from|in)\s*(panel|breaker|furnace|outlet|wall)\b/i,
  ],
  URGENT_P1: [
    /\b(burst\s*pipe|pipe\s*(just\s*)?burst)\b/i,
    /\bflood(ing|ed)?\b/i,
    /\bwater\s*(is\s*)?(pouring|gushing|spraying|everywhere)\b/i,
    /\bno\s*heat\b/i,
    /\bfurnace\s*(is\s*)?(dead|out|stopped|won't\s*turn\s*on)\b/i,
    /\bsewage\s*(backup|overflow)\b/i,
    /\bpower\s*(is\s*)?out\b/i,
    /\bbreaker\s*box\s*(is\s*)?(hot|buzzing)\b/i,
  ],
  SAME_DAY_P2: [
    /\bleak(ing)?\b/i,
    /\bwater\s*heater\b/i,
    /\bac\s*(not\s*cooling|broken|out)\b/i,
    /\bair\s*conditioning\b/i,
    /\bclog(ged)?\b/i,
    /\bdrain\b/i,
  ],
};

export class DispatchStore {
  constructor() {
    this.nextTicketNum = 1041;
    this.tickets = [
      {
        ticketId: "DR-1040",
        callSid: "CA_SEED_DEMO_01",
        callerPhone: "+14125550148",
        callerName: "Dana Kowalski",
        address: "418 Cedar Ave, Pittsburgh PA",
        trade: "HVAC",
        urgency: "P1",
        slotId: "EMERG-NOW",
        slotLabel: "Priority Emergency Truck (35–50 min ETA)",
        diagnosticFeeUsd: 129,
        issueSummary: "Furnace ignition failed; indoor temp dropping to 51°F.",
        status: "DISPATCHED",
        createdAt: new Date(Date.now() - 18 * 60 * 1000).toISOString(),
      },
    ];
    this.activeCalls = new Map();
    this.eventLog = [];
    this.listeners = new Set();
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(event) {
    const entry = { ts: new Date().toISOString(), ...event };
    this.eventLog.unshift(entry);
    if (this.eventLog.length > 100) this.eventLog.length = 100;
    for (const fn of this.listeners) {
      try {
        fn(entry);
      } catch {}
    }
  }

  classifyUrgency(utterance) {
    const text = String(utterance || "");
    for (const rx of SAFETY_PATTERNS.LIFE_SAFETY) {
      if (rx.test(text)) {
        return {
          level: "LIFE_SAFETY",
          trade: /gas|propane|monoxide|co\s*alarm/i.test(text) ? "GAS/HVAC" : "ELECTRICAL",
          requires911: true,
          requiresWarmTransfer: true,
          recommendedSlot: null,
          safetyDirective: "STOP — Evacuate the building immediately, do not flip electrical switches, call 911 and your utility emergency line from outside, and stay on the line only if you are already safely outside while I connect our master on-call supervisor.",
        };
      }
    }
    for (const rx of SAFETY_PATTERNS.URGENT_P1) {
      if (rx.test(text)) {
        return {
          level: "P1",
          trade: /pipe|water|flood|sewage/i.test(text) ? "PLUMBING" : /heat|furnace/i.test(text) ? "HVAC" : "ELECTRICAL",
          requires911: false,
          requiresWarmTransfer: false,
          recommendedSlot: SERVICE_SLOTS[0],
          safetyDirective: /pipe|water|flood/i.test(text)
            ? "If safe, shut off your main water valve right now to stop further damage."
            : "Keep interior doors closed to conserve heat while we route the emergency truck.",
        };
      }
    }
    for (const rx of SAFETY_PATTERNS.SAME_DAY_P2) {
      if (rx.test(text)) {
        return {
          level: "P2",
          trade: /ac|air\s*conditioning/i.test(text) ? "HVAC" : "PLUMBING",
          requires911: false,
          requiresWarmTransfer: false,
          recommendedSlot: SERVICE_SLOTS[1],
          safetyDirective: "Standard same-day service recommended.",
        };
      }
    }
    return {
      level: "P3",
      trade: /electric|outlet|panel|wire/i.test(text) ? "ELECTRICAL" : /hvac|heat|ac|thermostat/i.test(text) ? "HVAC" : "PLUMBING",
      requires911: false,
      requiresWarmTransfer: false,
      recommendedSlot: SERVICE_SLOTS[2],
      safetyDirective: "Routine appointment or flat-rate estimate.",
    };
  }

  getAvailableSlots(urgencyLevel) {
    if (urgencyLevel === "P1") return SERVICE_SLOTS.filter((s) => s.available);
    if (urgencyLevel === "P2") return SERVICE_SLOTS.filter((s) => s.available && s.tier !== "P1");
    return SERVICE_SLOTS.filter((s) => s.available && s.tier === "P3");
  }

  bookTicket({ callSid, callerPhone, callerName, address, trade, urgency, slotId, issueSummary }) {
    const slot = SERVICE_SLOTS.find((s) => s.id === slotId) || SERVICE_SLOTS[0];
    const ticketId = `DR-${this.nextTicketNum}`;
    this.nextTicketNum += 1;
    const ticket = {
      ticketId,
      callSid: callSid || "SIMULATED",
      callerPhone: callerPhone || "+14125550199",
      callerName: String(callerName || "Caller").trim().slice(0, 60),
      address: String(address || "Address pending SMS confirmation").trim().slice(0, 120),
      trade: trade || "PLUMBING",
      urgency: urgency || slot.tier,
      slotId: slot.id,
      slotLabel: slot.label,
      diagnosticFeeUsd: slot.diagnosticFeeUsd,
      issueSummary: String(issueSummary || "After-hours service request").trim().slice(0, 200),
      status: urgency === "P1" ? "DISPATCHED" : "SCHEDULED",
      createdAt: new Date().toISOString(),
    };
    this.tickets.unshift(ticket);
    this.emit({ kind: "ticket.booked", ticket });
    return ticket;
  }

  lookupLatestTicket(phoneOrId) {
    const q = String(phoneOrId || "").replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
    return this.tickets.find((t) =>
      t.ticketId.replace(/[^A-Z0-9]/g, "") === q
      || t.callerPhone.replace(/[^0-9]/g, "").endsWith(q.slice(-4)),
    ) || null;
  }

  snapshot() {
    return {
      activeCalls: [...this.activeCalls.values()],
      tickets: this.tickets,
      slots: SERVICE_SLOTS,
      recentEvents: this.eventLog.slice(0, 25),
    };
  }
}

/**
 * Deterministic voice conversation state machine (also used as tool backend when an LLM is plugged in).
 */
export function processVoiceTurn(session, userText, store) {
  const clean = String(userText || "").trim();
  const triage = store.classifyUrgency(clean);

  // Escalate immediately on life-safety hazards regardless of step
  if (triage.requires911) {
    session.urgency = "LIFE_SAFETY";
    session.trade = triage.trade;
    session.issueSummary = clean;
    const handoffData = JSON.stringify({
      reason: "life_safety_escalation",
      urgency: "LIFE_SAFETY",
      trade: triage.trade,
      callerPhone: session.from,
      summary: clean,
    });
    return {
      reply: `${triage.safetyDirective} Transferring you to our on-call master supervisor right now.`,
      toolCalls: [{ tool: "classify_urgency_and_triage", result: triage }, { tool: "trigger_warm_transfer", result: { handoffData } }],
      shouldEnd: true,
      handoffData,
    };
  }

  // Operator transfer request
  if (/\b(human|person|operator|agent|representative|transfer)\b/i.test(clean)) {
    const handoffData = JSON.stringify({
      reason: "caller_requested_human",
      urgency: session.urgency || "P2",
      callerPhone: session.from,
      summary: session.issueSummary || clean,
    });
    return {
      reply: "Connecting you directly to our on-call dispatcher now with your details attached. Please hold one moment.",
      toolCalls: [{ tool: "trigger_warm_transfer", result: { handoffData } }],
      shouldEnd: true,
      handoffData,
    };
  }

  // Ticket status check
  const idMatch = clean.match(/\b(DR[-\s]?\d{4})\b/i);
  if (idMatch || /\bstatus\b/i.test(clean)) {
    const found = store.lookupLatestTicket(idMatch ? idMatch[1] : session.from);
    if (found) {
      return {
        reply: `Ticket ${found.ticketId} for ${found.address} is currently ${found.status} under the ${found.slotLabel}. Would you like to add notes or speak to the on-call dispatcher?`,
        toolCalls: [{ tool: "lookup_ticket_status", result: found }],
        shouldEnd: false,
      };
    }
  }

  // Capture issue & triage on first substantive utterance
  if (!session.issueSummary) {
    session.issueSummary = clean;
    session.urgency = triage.level;
    session.trade = triage.trade;
    session.recommendedSlot = triage.recommendedSlot;
    return {
      reply: `Got it — I've logged this as ${triage.level} ${triage.trade}. ${triage.safetyDirective} We have a ${triage.recommendedSlot.label} open with a $${triage.recommendedSlot.diagnosticFeeUsd} flat diagnostic fee. What is your name and street address so I can lock in the truck?`,
      toolCalls: [
        { tool: "classify_urgency_and_triage", result: triage },
        { tool: "check_dispatch_slots", result: store.getAvailableSlots(triage.level) },
      ],
      shouldEnd: false,
    };
  }

  // Capture name & address and book ticket
  if (!session.bookedTicketId) {
    const addrMatch = clean.match(/\d{2,5}\s+[A-Za-z0-9.\s]+(?:st|street|ave|avenue|rd|road|dr|drive|ln|lane|blvd|ct|way|pkwy)?/i);
    const nameMatch = clean.match(/(?:my name is|i'm|i am|this is)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)/i);
    const address = addrMatch ? addrMatch[0].trim() : clean;
    const callerName = nameMatch ? nameMatch[1].trim() : (session.callerName || "Verified Caller");
    const slot = session.recommendedSlot || SERVICE_SLOTS[0];

    const ticket = store.bookTicket({
      callSid: session.callSid,
      callerPhone: session.from,
      callerName,
      address,
      trade: session.trade,
      urgency: session.urgency,
      slotId: slot.id,
      issueSummary: session.issueSummary,
    });
    session.bookedTicketId = ticket.ticketId;

    return {
      reply: `Confirmed. Your dispatch ticket is ${ticket.ticketId} for ${ticket.address} in the ${ticket.slotLabel}, diagnostic fee $${ticket.diagnosticFeeUsd}. Press 0 anytime if you need our live supervisor, or hang up whenever you're ready.`,
      toolCalls: [{ tool: "book_dispatch_ticket", result: ticket }],
      shouldEnd: false,
    };
  }

  return {
    reply: `Your ticket ${session.bookedTicketId} is locked in and visible to our on-call technician. Press 0 to connect to a human dispatcher, or let me know if there's anything else to add to the notes.`,
    toolCalls: [],
    shouldEnd: false,
  };
}

export function processDtmfDigit(session, digit, store) {
  if (digit === "0") {
    const handoffData = JSON.stringify({
      reason: "dtmf_0_supervisor",
      urgency: session.urgency || "P1",
      callerPhone: session.from,
      ticketId: session.bookedTicketId || null,
    });
    return {
      reply: "Keypad zero received. Transferring you directly to our live on-call supervisor now.",
      toolCalls: [{ tool: "dtmf_route_supervisor", result: { digit } }],
      shouldEnd: true,
      handoffData,
    };
  }
  if (digit === "1") {
    session.urgency = "P1";
    session.recommendedSlot = SERVICE_SLOTS[0];
    return {
      reply: "Priority 1 emergency dispatch selected. If you smell gas or see electrical sparks, evacuate and call 911 immediately. Otherwise, tell me what failed and your street address.",
      toolCalls: [{ tool: "dtmf_select_emergency", result: { digit, slot: SERVICE_SLOTS[0] } }],
      shouldEnd: false,
    };
  }
  if (digit === "2") {
    const found = store.lookupLatestTicket(session.from);
    return {
      reply: found
        ? `Your latest ticket ${found.ticketId} at ${found.address} is ${found.status} (${found.slotLabel}).`
        : "I don't see an active ticket for this phone number yet. Tell me your issue and address to book a technician.",
      toolCalls: [{ tool: "dtmf_lookup_ticket", result: found }],
      shouldEnd: false,
    };
  }
  return {
    reply: `Received keypad ${digit}. Press 1 for emergency dispatch, 2 to check ticket status, or 0 for a live supervisor.`,
    toolCalls: [],
    shouldEnd: false,
  };
}

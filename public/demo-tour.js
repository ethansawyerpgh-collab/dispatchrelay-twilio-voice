// 90-Second Guided Judge Demo Presenter (`demo-tour.js`) — DispatchRelay ($30k Twilio Voice AI)
(function initDemoTour() {
  const STEPS = [
    {
      title: 'Step 1/4 · P1 Burst Pipe Emergency Triage',
      cue: 'Say: "Watch Twilio ConversationRelay receive the caller prompt, classify P1 urgent dispatch, and stream JSON wire frames in real time."',
      run: () => {
        document.querySelector('[data-preset*="burst"]')?.click();
      },
    },
    {
      title: 'Step 2/4 · Real-Time Barge-In Interruption',
      cue: 'Say: "Callers interrupt constantly during emergencies. Watch our ConversationRelay interrupt handler abort stale speech cleanly."',
      run: () => {
        document.getElementById('btn-barge-in')?.click();
      },
    },
    {
      title: 'Step 3/4 · Caller Address Capture & Live Ticket Dispatch',
      cue: 'Say: "Once the caller gives their name and address, DispatchRelay books a live field-service ticket synced over SSE."',
      run: () => {
        document.querySelector('[data-preset*="742 Penn Ave"]')?.click();
      },
    },
    {
      title: 'Step 4/4 · Deterministic Life-Safety Gas Leak Escalation',
      cue: 'Say: "For gas leaks, deterministic life-safety rules override LLM generation instantly: evacuate, call 911, zero hallucination risk."',
      run: () => {
        document.querySelector('[data-preset*="rotten eggs"]')?.click();
      },
    },
  ];

  function mount() {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:9999;font-family:inherit;max-width:340px;';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.textContent = '▶ 90s Demo Tour';
    toggle.style.cssText = 'background:#0f172a;color:#38bdf8;border:1px solid #38bdf8;border-radius:999px;padding:7px 14px;font-size:12px;font-weight:700;cursor:pointer;box-shadow:0 8px 24px rgba(0,0,0,.45);';
    const card = document.createElement('div');
    card.hidden = true;
    card.style.cssText = 'margin-bottom:8px;background:#0b1220;border:1px solid #38bdf8;border-radius:10px;padding:12px 14px;color:#e2e8f0;box-shadow:0 14px 36px rgba(0,0,0,.6);font-size:12.5px;';

    let idx = 0;
    const render = () => {
      const s = STEPS[idx];
      card.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;"><strong style="color:#38bdf8">${s.title}</strong><button type="button" id="dt-close" style="background:none;border:0;color:#94a3b8;cursor:pointer;font-size:15px;">&times;</button></div><p style="margin:0 0 10px;color:#cbd5e1;line-height:1.45;">${s.cue}</p><div style="display:flex;gap:6px;justify-content:flex-end;"><button type="button" id="dt-prev" style="background:#1e293b;color:#e2e8f0;border:1px solid #334155;border-radius:6px;padding:5px 10px;cursor:pointer;font-size:11.5px;">Back</button><button type="button" id="dt-next" style="background:#38bdf8;color:#06121f;border:0;border-radius:6px;padding:5px 12px;font-weight:700;cursor:pointer;font-size:11.5px;">${idx === STEPS.length - 1 ? 'Restart' : 'Next Step →'}</button></div>`;
      card.querySelector('#dt-close').onclick = () => { card.hidden = true; };
      card.querySelector('#dt-prev').onclick = () => { idx = (idx - 1 + STEPS.length) % STEPS.length; render(); STEPS[idx].run(); };
      card.querySelector('#dt-next').onclick = () => { idx = (idx + 1) % STEPS.length; render(); STEPS[idx].run(); };
    };
    toggle.onclick = () => { card.hidden = !card.hidden; if (!card.hidden) { render(); STEPS[idx].run(); } };
    wrap.append(card, toggle);
    document.body.append(wrap);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})();

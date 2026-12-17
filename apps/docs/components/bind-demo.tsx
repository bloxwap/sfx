'use client';

import { useEffect, useRef, useState } from 'react';
import { bind, play } from '@bloxwap/sfx';

/**
 * A small product UI wired entirely with data-sound-* attributes and one bind() call, scoped to
 * this card. The only imperative plays are the async outcomes (deposit success / error).
 */
export function BindDemo() {
  const root = useRef<HTMLDivElement>(null);
  const [dark, setDark] = useState(true);
  const [alerts, setAlerts] = useState(false);
  const [amount, setAmount] = useState('250');
  const [status, setStatus] = useState<'idle' | 'pending' | 'done' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [submitted, setSubmitted] = useState<number | null>(null);
  useEffect(() => () => { if (timer.current !== null) clearTimeout(timer.current); }, []);
  const [tab, setTab] = useState('Overview');

  useEffect(() => {
    if (!root.current) return;
    return bind(root.current);
  }, []);

  function deposit() {
    if (timer.current !== null) return;
    const value = Number(amount);
    setSubmitted(null);
    setStatus('pending');
    play('loading');
    timer.current = setTimeout(() => {
      timer.current = null;
      if (Number.isFinite(value) && value >= 1 && value <= 10_000) {
        setSubmitted(value);
        setStatus('done');
        play('deposit');
      } else {
        setStatus('failed');
        play('error');
      }
    }, 700);
  }

  return <div ref={root} className="demo-app">
    <div className="demo-tabs" role="radiogroup" aria-label="Demo view">
      {['Overview', 'Activity', 'Settings'].map((name) => <label key={name} className="demo-tab">
        <input
          type="radio" name="sfx-demo-view" value={name} checked={tab === name}
          data-sound-hover="tick" data-sound-press="page" onChange={() => setTab(name)}
        />
        <span>{name}</span>
      </label>)}
    </div>
    <div className="demo-grid">
      <div className="demo-card">
        <h3>Deposit</h3>
        <p id="deposit-help">Amounts from 1 to 10,000 succeed. Try 0 or 20000 to hear the error.</p>
        <div className="demo-row" data-hig-density="compact">
          <input
            className="hig-input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)}
            aria-label="Deposit amount" aria-invalid={status === 'failed'} aria-describedby="deposit-help deposit-status" data-sound-press="tick"
          />
          <button type="button" className="hig-button" data-sound-press data-sound-release onClick={deposit} disabled={status === 'pending'}>
            {status === 'pending' ? 'Depositing…' : 'Deposit'}
          </button>
        </div>
        <p id="deposit-status" className={`demo-status demo-status--${status}`} role="status">
          {status === 'done' ? `Deposited $${submitted}.` : status === 'failed' ? 'Enter an amount from 1 to 10,000.' : status === 'pending' ? 'Waiting for confirmation…' : ' '}
        </p>
      </div>
      <div className="demo-card">
        <h3>Preferences</h3>
        <label className="demo-switch"><span>Dark mode</span>
          <button type="button" role="switch" aria-checked={dark} data-sound-toggle onClick={() => setDark((d) => !d)}><i /></button>
        </label>
        <label className="demo-switch"><span>Price alerts</span>
          <button type="button" role="switch" aria-checked={alerts} data-sound-toggle onClick={() => { setAlerts((a) => !a); if (!alerts) play('notification'); }}><i /></button>
        </label>
        <div className="demo-row" data-hig-density="compact">
          <button type="button" className="hig-button" data-intent="secondary" data-sound-hover="whisper" data-sound-press="press" data-sound-release="release">Hover me</button>
          <button type="button" className="hig-button" data-intent="secondary" data-sound-press disabled>Disabled</button>
        </div>
      </div>
    </div>
    <p className="demo-caption">Everything above is wired with <code>data-sound-*</code> attributes and a single <code>bind(root)</code> call.</p>
  </div>;
}

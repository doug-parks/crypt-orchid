/** BLOCKER regression: release tails must stay COUNTED and KILLABLE until
 * truly silent. The old tracking evicted a voice the moment its off passed,
 * so (1) MAX_VOICES was defeated — a long pad at fast arp rates piled up
 * dozens of audible tails while the count read 2 — and (2) killAll missed
 * them: ⌘Tab mid-arp kept ringing for seconds. Pure ledger, fake clock. */
import { describe, expect, it } from 'vitest';
import { VoiceLedger, type LedgerVoice } from './voice-ledger';

class FakeVoice implements LedgerVoice {
  releasedAt: number | null = null;
  killed = false;
  constructor(private tail: number) {}
  release(when?: number): number {
    this.releasedAt = when ?? -1;
    return this.tail;
  }
  kill(): void {
    this.killed = true;
  }
}

interface Rig {
  ledger: VoiceLedger<FakeVoice>;
  clock: { t: number };
  stolen: number[];
}

function rig(max = 16): Rig {
  const clock = { t: 0 };
  const ledger = new VoiceLedger<FakeVoice>(() => clock.t, max);
  const stolen: number[] = [];
  ledger.onStolen = (id) => stolen.push(id);
  return { ledger, clock, stolen };
}

describe('VoiceLedger — the release-tail blocker', () => {
  it('a voice with a passed gate-off but a live tail stays counted and killable', () => {
    const r = rig();
    const voice = new FakeVoice(3.75); // LONG PAD: 2.5s release × 1.5
    r.ledger.add(1, voice, 0);
    r.ledger.release(1, 0.15); // arp gate-off at 0.15
    r.clock.t = 0.3; // offAt has passed; the tail rings until ~4.0
    r.ledger.makeRoom(); // any sweep opportunity
    expect(r.ledger.totalCount).toBe(1); // still counted
    expect(r.ledger.kill(1)).toBe(true); // still killable
    expect(voice.killed).toBe(true);
  });

  it('killAll silences ringing tails — nothing survives (⌘Tab mid-arp)', () => {
    const r = rig();
    const voices = [new FakeVoice(3.75), new FakeVoice(3.75), new FakeVoice(3.75)];
    voices.forEach((v, i) => {
      r.ledger.add(i + 1, v, i * 0.125);
      r.ledger.release(i + 1, i * 0.125 + 0.075);
    });
    r.clock.t = 0.5; // all offs passed, all tails ringing
    r.ledger.killAll();
    expect(r.ledger.totalCount).toBe(0);
    for (const v of voices) expect(v.killed).toBe(true);
  });

  it('MAX_VOICES bounds tails: a fast arp on a long pad steals instead of piling up', () => {
    // 1/16 @ 120 = 0.125 s steps, gate 60% → off at +0.075, tail 3.75 s.
    // 48 steps in 6 s: without tail-counting this is ~48 overlapping voices.
    const r = rig(16);
    for (let step = 0; step < 48; step++) {
      const t = step * 0.125;
      r.clock.t = t;
      r.ledger.makeRoom();
      const v = new FakeVoice(3.75);
      r.ledger.add(step + 1, v, t);
      r.ledger.release(step + 1, t + 0.075);
      expect(r.ledger.totalCount).toBeLessThanOrEqual(16);
    }
    expect(r.stolen.length).toBeGreaterThan(0); // stealing did the bounding
  });

  it('stealing takes the oldest releasing tail before any active voice', () => {
    const r = rig(2);
    const tail = new FakeVoice(5);
    const sounding = new FakeVoice(5);
    r.ledger.add(1, tail, 0);
    r.ledger.release(1, 0.1); // → releasing
    r.ledger.add(2, sounding, 0.2); // active
    r.clock.t = 0.3;
    r.ledger.makeRoom(); // room for one more: total 2 ≥ max 2 → steal one
    expect(tail.killed).toBe(true); // the quiet tail died…
    expect(sounding.killed).toBe(false); // …not the sounding voice
    expect(r.stolen).toEqual([1]);
  });

  it('truly-silent tails are swept without a kill', () => {
    const r = rig();
    const v = new FakeVoice(0.5);
    r.ledger.add(1, v, 0);
    r.ledger.release(1, 0.1); // silent at ~0.7
    r.clock.t = 1;
    r.ledger.makeRoom();
    expect(r.ledger.totalCount).toBe(0);
    expect(v.killed).toBe(false); // it ended naturally
  });

  it('a repeat release can only move the off earlier', () => {
    const r = rig();
    const v = new FakeVoice(1);
    r.ledger.add(1, v, 0);
    r.ledger.release(1, 5); // scheduled far out — silent at ~6.1
    r.ledger.release(1, 0.2); // stop() re-releases now
    r.clock.t = 2; // past the EARLIER silent point (~1.3), before ~6.1
    r.ledger.makeRoom();
    expect(r.ledger.totalCount).toBe(0); // swept on the earlier time
    expect(v.releasedAt).toBe(0.2);
  });

  it('releaseAll moves everything to tracked tails; killAll still reaches them', () => {
    const r = rig();
    const a = new FakeVoice(2);
    const b = new FakeVoice(2);
    r.ledger.add(1, a, 0);
    r.ledger.add(2, b, 0);
    r.ledger.releaseAll(); // preset change: graceful, tails ring
    expect(r.ledger.activeCount).toBe(0);
    expect(r.ledger.totalCount).toBe(2); // tracked, counted
    r.ledger.killAll(); // panic right after — must reach the tails
    expect(a.killed && b.killed).toBe(true);
    expect(r.ledger.totalCount).toBe(0);
  });

  it('unknown ids are refused politely', () => {
    const r = rig();
    expect(r.ledger.release(99)).toBe(false);
    expect(r.ledger.kill(99)).toBe(false);
  });
});

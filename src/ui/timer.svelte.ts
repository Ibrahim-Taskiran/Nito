// One study timer for the whole app: it keeps counting when the reader closes, until stopped or the app quits.
import {
  elapsed, isDone, newCountdown, newStopwatch, pauseCountdown, pauseWatch, remaining, startCountdown, startWatch,
  type Countdown, type Stopwatch,
} from "../core/timer";
import {
  DEFAULT_POMODORO, nextPhase, PHASE_LABEL, phaseMinutes, sanitiseConfig,
  type PomodoroConfig, type PomodoroPhase,
} from "../core/pomodoro";

const POMO_KEY = "nito.pomodoro";

function loadPomodoro(): PomodoroConfig {
  try {
    return sanitiseConfig(JSON.parse(localStorage.getItem(POMO_KEY) ?? "null"));
  } catch {
    return DEFAULT_POMODORO;
  }
}

interface PomoRun {
  phase: PomodoroPhase;
  /** Finished work blocks. */
  done: number;
  cd: Countdown;
}

class StudyTimer {
  now = $state(Date.now());
  watch = $state<Stopwatch>(newStopwatch());
  alarm = $state<Countdown | null>(null);
  pomoConfig = $state<PomodoroConfig>(loadPomodoro());
  pomo = $state<PomoRun | null>(null);
  /** Text of the end notice. */
  notice = $state("Süre doldu");
  /** True from the moment the alarm ends until the user closes the notice. */
  ringing = $state(false);
  private tick: ReturnType<typeof setInterval> | null = null;

  get watchMs(): number {
    return elapsed(this.watch, this.now);
  }
  get watchRunning(): boolean {
    return this.watch.startedAt !== null;
  }
  get alarmMs(): number {
    return this.alarm ? remaining(this.alarm, this.now) : 0;
  }
  get alarmRunning(): boolean {
    return this.alarm?.endsAt != null;
  }

  get pomoMs(): number {
    return this.pomo ? remaining(this.pomo.cd, this.now) : 0;
  }
  get pomoRunning(): boolean {
    return this.pomo?.cd.endsAt != null;
  }
  /** Time counts as study time: the stopwatch, or a Pomodoro work phase (never a break). */
  get studying(): boolean {
    return this.watchRunning || (this.pomoRunning && this.pomo?.phase === "work");
  }

  setPomoConfig(c: Partial<PomodoroConfig>): void {
    this.pomoConfig = sanitiseConfig({ ...this.pomoConfig, ...c });
    try {
      localStorage.setItem(POMO_KEY, JSON.stringify(this.pomoConfig));
    } catch {
      /* storage blocked: lasts for this session */
    }
  }

  private startPhase(phase: PomodoroPhase, done: number): void {
    const cd = startCountdown(newCountdown(phaseMinutes(this.pomoConfig, phase)), Date.now());
    this.pomo = { phase, done, cd };
  }

  startPomodoro(): void {
    this.ringing = false;
    this.startPhase("work", 0);
    this.sync();
  }

  togglePomo(): void {
    if (!this.pomo) return;
    const t = Date.now();
    const cd = this.pomoRunning ? pauseCountdown(this.pomo.cd, t) : startCountdown(this.pomo.cd, t);
    this.pomo = { ...this.pomo, cd };
    this.sync();
  }

  /** Jumps to the next phase now (e.g. ends a break early). */
  skipPomo(): void {
    if (!this.pomo) return;
    const n = nextPhase(this.pomoConfig, this.pomo.phase, this.pomo.done);
    this.startPhase(n.phase, n.done);
    this.sync();
  }

  stopPomo(): void {
    this.pomo = null;
    this.sync();
  }

  toggleWatch(): void {
    const t = Date.now();
    this.watch = this.watchRunning ? pauseWatch(this.watch, t) : startWatch(this.watch, t);
    this.sync();
  }

  resetWatch(): void {
    this.watch = newStopwatch();
    this.sync();
  }

  startAlarm(minutes: number): void {
    this.ringing = false;
    this.alarm = startCountdown(newCountdown(minutes), Date.now());
    this.sync();
  }

  toggleAlarm(): void {
    if (!this.alarm) return;
    const t = Date.now();
    this.alarm = this.alarmRunning ? pauseCountdown(this.alarm, t) : startCountdown(this.alarm, t);
    this.sync();
  }

  cancelAlarm(): void {
    this.alarm = null;
    this.ringing = false;
    this.sync();
  }

  /** Runs the 4 Hz tick only while something counts. */
  private sync(): void {
    this.now = Date.now();
    const busy = this.watchRunning || this.alarmRunning || this.pomoRunning;
    if (busy && !this.tick) this.tick = setInterval(() => this.onTick(), 250);
    if (!busy && this.tick) {
      clearInterval(this.tick);
      this.tick = null;
    }
  }

  private onTick(): void {
    this.now = Date.now();
    if (this.alarm && isDone(this.alarm, this.now)) {
      this.alarm = null;
      this.notice = "Süre doldu";
      this.ringing = true;
      beep();
      this.sync();
    }
    if (this.pomo && isDone(this.pomo.cd, this.now)) {
      const n = nextPhase(this.pomoConfig, this.pomo.phase, this.pomo.done);
      this.startPhase(n.phase, n.done);
      this.notice = n.phase === "work" ? "Mola bitti, çalışma başlıyor" : `Çalışma bitti: ${PHASE_LABEL[n.phase].toLowerCase()} başladı`;
      this.ringing = true;
      beep();
      this.sync();
    }
  }
}

/** Three short tones; silent if audio is blocked. */
function beep(): void {
  try {
    const ctx = new AudioContext();
    for (let i = 0; i < 3; i++) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const t = ctx.currentTime + i * 0.35;
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.3, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.3);
    }
    setTimeout(() => void ctx.close(), 1500);
  } catch {
    /* no audio: the on-screen notice still shows */
  }
  navigator.vibrate?.([200, 100, 200]);
}

export const studyTimer = new StudyTimer();

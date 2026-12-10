import * as THREE from 'three';

export const BALL_RADIUS = 0.045;
export const THROW_RANGE = 4.7;
export const GRAVITY = 9.81;
export const MIN_THROW_SPEED = 0.65;
export const PINCH_CLOSE = 0.028;
export const PINCH_OPEN = 0.036;

export interface Flight {
  start: THREE.Vector3;
  velocity: THREE.Vector3;
  duration: number;
  landing: THREE.Vector3;
}

/** Solve the release once, so the preview and actual flight share the same arc. */
export function planThrow(start: THREE.Vector3, measured: THREE.Vector3,
  owner: THREE.Vector3, ground: (x: number, z: number) => number | null): Flight | null {
  const floor = ground(start.x, start.z);
  if (floor === null || start.y < floor + BALL_RADIUS) return null;
  const velocity = measured.clone();
  velocity.y = THREE.MathUtils.clamp(velocity.y, 1, 4.5);
  const horizontal = new THREE.Vector3(velocity.x, 0, velocity.z);
  if (horizontal.length() < MIN_THROW_SPEED) return null;
  const floorTime = (velocity.y + Math.sqrt(velocity.y ** 2 + 2 * GRAVITY * (start.y - floor - BALL_RADIUS))) / GRAVITY;
  // A modest outward swing gets a short toss, keeping its measured direction.
  horizontal.setLength(Math.max(horizontal.length(), 1.1 / floorTime));
  horizontal.clampLength(0, 6);
  velocity.x = horizontal.x;
  velocity.z = horizontal.z;
  let duration = 0;
  const landing = start.clone();
  for (let i = 0; i < 5; i++) {
    const h = ground(landing.x, landing.z);
    if (h === null) return null;
    const discriminant = velocity.y ** 2 + 2 * GRAVITY * (start.y - h - BALL_RADIUS);
    if (discriminant <= 0) return null;
    duration = (velocity.y + Math.sqrt(discriminant)) / GRAVITY;
    landing.copy(start).addScaledVector(velocity, duration);
    const delta = new THREE.Vector3(landing.x - owner.x, 0, landing.z - owner.z);
    if (delta.length() > THROW_RANGE) {
      delta.setLength(THROW_RANGE);
      landing.x = owner.x + delta.x;
      landing.z = owner.z + delta.z;
      velocity.x = (landing.x - start.x) / duration;
      velocity.z = (landing.z - start.z) / duration;
    }
    landing.y = h + BALL_RADIUS;
  }
  if (Math.hypot(landing.x - owner.x, landing.z - owner.z) < 1 ||
    Math.hypot(landing.x - start.x, landing.z - start.z) < 0.8) return null;
  // Reject steep steps or intervening obstacles, rather than flying through terrain.
  for (let i = 1; i < 40; i++) {
    const point = flightPoint({ start, velocity, duration, landing }, duration * i / 40);
    const h = ground(point.x, point.z);
    if (h === null || point.y < h + BALL_RADIUS - 0.015) return null;
  }
  return { start: start.clone(), velocity, duration, landing };
}

export function flightPoint(flight: Flight, seconds: number): THREE.Vector3 {
  const t = THREE.MathUtils.clamp(seconds, 0, flight.duration);
  return flight.start.clone().addScaledVector(flight.velocity, t)
    .add(new THREE.Vector3(0, -0.5 * GRAVITY * t * t, 0));
}

/** A straight ground route is accepted only across continuous, gently sloping terrain. */
export function groundRoute(start: THREE.Vector3, end: THREE.Vector3,
  ground: (x: number, z: number) => number | null): THREE.Vector3[] | null {
  const count = Math.max(2, Math.ceil(Math.hypot(end.x - start.x, end.z - start.z) / 0.1));
  const points: THREE.Vector3[] = [];
  for (let i = 0; i <= count; i++) {
    const p = start.clone().lerp(end, i / count);
    const h = ground(p.x, p.z);
    if (h === null || (points.length && Math.abs(h - points[points.length - 1].y + 0.025) > 0.06)) return null;
    p.y = h + 0.025;
    points.push(p);
  }
  return points;
}

export function approachSpeed(distance: number, headingError: number, returning: boolean): number {
  const remaining = Math.max(0, distance - (returning ? 0.06 : 0.27));
  return Math.min(returning ? 0.35 : 0.5, remaining * 0.9,
    Math.sqrt(2 * 0.35 * remaining)) * Math.max(0, Math.cos(headingError)) ** 3;
}

/** Reset shortcuts require one isolated pinch and a fresh opening before another action. */
export class ResetGestures {
  private opened = false;
  private candidate: 'reset' | 'view' | null = null;
  private since = 0;

  reset(): void { this.opened = false; this.candidate = null; }

  feedback(time: number): { action: 'reset' | 'view' | null; progress: number } {
    return { action: this.candidate, progress: this.candidate ? THREE.MathUtils.clamp((time - this.since) / 0.6, 0, 1) : 0 };
  }

  sample(time: number, middle: number, ring: number, pinky: number): 'reset' | 'view' | null {
    if (Math.min(middle, ring, pinky) > 0.04) {
      this.opened = true; this.candidate = null; return null;
    }
    const candidate = middle > 0.04 && ring > 0.04 && pinky < 0.023 ? 'reset' :
      middle > 0.04 && pinky > 0.04 && ring < 0.023 ? 'view' : null;
    if (!this.opened || !candidate) { this.candidate = null; return null; }
    if (candidate !== this.candidate) { this.candidate = candidate; this.since = time; }
    if (time - this.since < 0.6) return null;
    this.opened = false; this.candidate = null;
    return candidate;
  }
}

/** Hysteresis, dwell and a fresh close after tracking resumes prevent accidental throws. */
export class ThrowGesture {
  private closeSince: number | null = null;
  private releaseSince: number | null = null;
  private previous: { time: number; point: THREE.Vector3 } | null = null;
  private armed = false;
  private opened = false;
  private readonly velocity = new THREE.Vector3();
  private motion: { time: number; point: THREE.Vector3; velocity: THREE.Vector3 }[] = [];
  get isArmed(): boolean { return this.armed; }
  progress(time: number): number {
    return this.armed ? 1 : this.closeSince === null ? 0 : THREE.MathUtils.clamp((time - this.closeSince) / 0.15, 0, 1);
  }
  reset(): void {
    this.closeSince = this.releaseSince = null; this.previous = null; this.armed = false;
    this.opened = false; this.velocity.set(0, 0, 0);
    this.motion = [];
  }
  sample(time: number, point: THREE.Vector3, gap: number): { summon: boolean; release: THREE.Vector3 | null } {
    let summon = false;
    let release: THREE.Vector3 | null = null;
    if (this.previous) {
      const dt = time - this.previous.time;
      if (dt > 0 && dt <= 0.12 && point.distanceTo(this.previous.point) < 0.3) {
        const measured = point.clone().sub(this.previous.point).divideScalar(dt);
        this.velocity.lerp(measured, 1 - Math.exp(-dt / 0.035));
      } else { this.reset(); }
    }
    this.motion = this.motion.filter((sample) => time - sample.time <= 0.28);
    this.motion.push({ time, point: point.clone(), velocity: this.velocity.clone() });
    if (gap >= PINCH_OPEN) {
      this.opened = true;
      if (this.armed) {
        this.releaseSince ??= time;
        if (time - this.releaseSince >= 0.03) {
          // Finger opening can arrive after the hand has already slowed down.
          const horizontal = (v: THREE.Vector3) => v.x * v.x + v.z * v.z;
          const candidates = this.motion.filter((sample) => time - sample.time <= 0.18 &&
            (horizontal(this.velocity) < MIN_THROW_SPEED ** 2 ||
            sample.velocity.x * this.velocity.x + sample.velocity.z * this.velocity.z >= 0));
          release = candidates.reduce((best, sample) => horizontal(sample.velocity) > horizontal(best) ? sample.velocity : best,
            this.velocity).clone();
          const direction = release.clone().setY(0).normalize();
          const travel = Math.max(...this.motion.map((sample) => point.clone().sub(sample.point).dot(direction)));
          if (travel < 0.055) release.set(0, 0, 0);
          this.armed = false; this.releaseSince = null; this.motion = [];
        }
      }
      this.closeSince = null;
    } else if (gap <= PINCH_CLOSE && this.opened) {
      this.releaseSince = null;
      this.closeSince ??= time;
      if (!this.armed && time - this.closeSince >= 0.15) {
        this.armed = true; summon = true;
        this.motion = [{ time, point: point.clone(), velocity: new THREE.Vector3() }];
        this.velocity.set(0, 0, 0);
      }
    } else this.releaseSince = null;
    this.previous = { time, point: point.clone() };
    return { summon, release };
  }
}

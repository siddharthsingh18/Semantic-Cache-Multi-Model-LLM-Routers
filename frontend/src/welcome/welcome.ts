import "../styles/tokens.css";
import "../styles/global.css";
import "../styles/fonts";
import "./welcome.css";
import { motionClock } from "../lib/motionClock";

interface Point3 {
  x: number;
  y: number;
  z: number;
  lane: 0 | 1 | 2;
}

function createLensSphere(count: number): Point3[] {
  const points: Point3[] = [];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i += 1) {
    const t = i / count;
    const y = 1 - 2 * t;
    const radius = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = goldenAngle * i;
    const lane: 0 | 1 | 2 = y > 0.2 ? 0 : y < -0.2 ? 2 : 1;
    points.push({
      x: Math.cos(theta) * radius,
      y,
      z: Math.sin(theta) * radius,
      lane,
    });
  }
  return points;
}

function laneRgba(lane: 0 | 1 | 2, alpha: number): string {
  if (lane === 0) return `rgba(45, 212, 191, ${alpha.toFixed(3)})`;
  if (lane === 1) return `rgba(124, 92, 255, ${alpha.toFixed(3)})`;
  return `rgba(91, 108, 255, ${alpha.toFixed(3)})`;
}

function initWelcomeOrb(): void {
  const canvas = document.getElementById("welcome-lens-canvas") as HTMLCanvasElement | null;
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const points = createLensSphere(640);
  const pointer = { tx: 0, ty: 0, cx: 0, cy: 0 };
  let isVisible = true;

  const sizeCanvas = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssSize = 240;
    canvas.width = Math.round(cssSize * dpr);
    canvas.height = Math.round(cssSize * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return cssSize;
  };

  let size = sizeCanvas();

  const renderFrame = (timeMs: number) => {
    const cx = size / 2;
    const cy = size / 2;
    const radius = size * 0.34;
    const rotY = reduced ? 0.35 : timeMs * 0.00032 + pointer.cx * 0.45;
    const rotX = reduced ? 0.14 : Math.sin(timeMs * 0.00045) * 0.14 - pointer.cy * 0.35;
    const cosY = Math.cos(rotY);
    const sinY = Math.sin(rotY);
    const cosX = Math.cos(rotX);
    const sinX = Math.sin(rotX);

    ctx.clearRect(0, 0, size, size);

    const halo = ctx.createRadialGradient(cx, cy, radius * 0.2, cx, cy, radius * 1.4);
    halo.addColorStop(0, "rgba(124, 92, 255, 0.24)");
    halo.addColorStop(0.55, "rgba(45, 212, 191, 0.10)");
    halo.addColorStop(1, "rgba(7, 5, 15, 0)");
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 1.4, 0, Math.PI * 2);
    ctx.fill();

    for (const p of points) {
      const rx = p.x * cosY - p.z * sinY;
      const rz = p.x * sinY + p.z * cosY;
      const ry = p.y * cosX - rz * sinX;
      const fz = p.y * sinX + rz * cosX;
      const depth = (fz + 1) * 0.5;
      const px = cx + rx * radius;
      const py = cy + ry * radius;
      const dotR = 1 + depth * 1.45;
      ctx.fillStyle = laneRgba(p.lane, 0.22 + depth * 0.7);
      ctx.beginPath();
      ctx.arc(px, py, dotR, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  renderFrame(0);
  if (reduced) return;

  const hoverCapable = window.matchMedia("(hover: hover)").matches;
  let unsubClock: (() => void) | null = null;
  const loop = (_dt: number, now: number) => {
    const moving =
      Math.abs(pointer.tx - pointer.cx) > 0.005 || Math.abs(pointer.ty - pointer.cy) > 0.005;
    if (!isVisible || document.hidden || !moving) {
      unsubClock = null;
      return false;
    }
    pointer.cx += (pointer.tx - pointer.cx) * 0.14;
    pointer.cy += (pointer.ty - pointer.cy) * 0.14;
    renderFrame(now);
    return true;
  };

  if (hoverCapable) {
    window.addEventListener(
      "pointermove",
      (ev) => {
        const rect = canvas.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return;
        pointer.tx = Math.max(-1, Math.min(1, ((ev.clientX - rect.left) / rect.width) * 2 - 1));
        pointer.ty = Math.max(-1, Math.min(1, ((ev.clientY - rect.top) / rect.height) * 2 - 1));
        if (isVisible && !document.hidden && !unsubClock) {
          unsubClock = motionClock.subscribe({
            id: "welcome-orb",
            phase: "render",
            priority: 70,
            tick: loop,
          });
        }
      },
      { passive: true },
    );
  }

  const io = new IntersectionObserver((entries) => {
    isVisible = entries[0]?.isIntersecting ?? true;
  });
  io.observe(canvas);

  window.addEventListener("resize", () => {
    size = sizeCanvas();
    renderFrame(0);
  });
}

function initReveals(): void {
  document
    .querySelectorAll<HTMLElement>(".revealLine")
    .forEach((el) => el.classList.add("isVisible"));
}

function initDesktopPointerEffects(): void {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const hoverCapable = window.matchMedia("(hover: hover)").matches;
  if (reduced || !hoverCapable) return;

  document.querySelectorAll<HTMLElement>(".tiltCard").forEach((card) => {
    card.addEventListener("pointermove", (ev) => {
      const r = card.getBoundingClientRect();
      const nx = (ev.clientX - r.left) / r.width - 0.5;
      const ny = (ev.clientY - r.top) / r.height - 0.5;
      card.style.transform = `perspective(900px) rotateX(${(-ny * 5).toFixed(2)}deg) rotateY(${(nx * 5).toFixed(2)}deg)`;
    });
    card.addEventListener("pointerleave", () => {
      card.style.transform = "";
    });
  });
}

function initStoryObserver(): void {
  const steps = Array.from(document.querySelectorAll<HTMLElement>(".storyStep"));
  const badgeEl = document.querySelector<HTMLElement>("[data-stage-badge]");
  const latencyEl = document.querySelector<HTMLElement>("[data-stage-latency]");
  const subEl = document.querySelector<HTMLElement>("[data-prism-sub]");
  const narrativeEl = document.querySelector<HTMLElement>("[data-stage-narrative]");
  const branches = Array.from(document.querySelectorAll<HTMLElement>("[data-branch]"));

  const activate = (step: HTMLElement) => {
    steps.forEach((s) => s.classList.toggle("is-active", s === step));
    if (badgeEl) badgeEl.textContent = step.dataset.storyBadge ?? "";
    if (latencyEl) latencyEl.textContent = step.dataset.storyLatency ?? "";
    if (subEl) subEl.textContent = step.dataset.storySub ?? "";
    if (narrativeEl) narrativeEl.textContent = step.dataset.storyNarrative ?? "";
    const targetBranch = step.dataset.storyBranch ?? "";
    branches.forEach((b) => b.classList.toggle("isActive", b.dataset.branch === targetBranch));
  };

  if (steps[0]) activate(steps[0]);

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          activate(entry.target as HTMLElement);
        }
      }
    },
    { rootMargin: "-30% 0px -45% 0px", threshold: 0.1 },
  );

  steps.forEach((step) => observer.observe(step));
}

function initFaqAndCopy(): void {
  document.querySelectorAll<HTMLButtonElement>(".faqTrigger").forEach((btn) => {
    btn.addEventListener("click", () => {
      const expanded = btn.getAttribute("aria-expanded") === "true";
      const targetId = btn.getAttribute("aria-controls");
      const panel = targetId ? document.getElementById(targetId) : null;
      const icon = btn.querySelector<HTMLElement>(".faqIcon");
      btn.setAttribute("aria-expanded", expanded ? "false" : "true");
      if (panel) panel.hidden = expanded;
      if (icon) icon.textContent = expanded ? "+" : "−";
    });
  });

  document.querySelectorAll<HTMLButtonElement>(".copyBtn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const text = btn.dataset.copy ?? "";
      if (!text || !navigator.clipboard) return;
      void navigator.clipboard.writeText(text).then(() => {
        btn.textContent = "Copied";
        window.setTimeout(() => {
          btn.textContent = "Copy";
        }, 1600);
      });
    });
  });
}

initReveals();
initWelcomeOrb();
initDesktopPointerEffects();
initStoryObserver();
initFaqAndCopy();

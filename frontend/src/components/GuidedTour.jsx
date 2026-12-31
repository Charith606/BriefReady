import { useCallback, useEffect, useState } from "react";

const PADDING = 8;

function computeTooltipPosition(rect) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const tooltipW = Math.min(340, vw - 24);
  const approxH = 195;
  const gap = 16;

  // Prefer placing to the right if target is a tall left-side panel on desktop
  if (rect.height > vh * 0.48 && rect.right + gap + tooltipW <= vw - 12) {
    return {
      top: Math.max(16, Math.min(rect.top + 24, vh - approxH - 16)),
      left: rect.right + gap,
      width: tooltipW,
    };
  }

  // Prefer below the target if there is room
  if (rect.bottom + gap + approxH <= vh - 12) {
    return {
      top: rect.bottom + gap,
      left: Math.max(12, Math.min(rect.left, vw - tooltipW - 12)),
      width: tooltipW,
    };
  }

  // Otherwise place above the target
  if (rect.top - gap - approxH >= 12) {
    return {
      top: rect.top - gap - approxH,
      left: Math.max(12, Math.min(rect.left, vw - tooltipW - 12)),
      width: tooltipW,
    };
  }

  // Fallback: bottom-right safe corner
  return {
    top: Math.max(12, vh - approxH - 16),
    left: Math.max(12, vw - tooltipW - 16),
    width: tooltipW,
  };
}

export default function GuidedTour({
  active,
  isPaused,
  steps,
  stepIndex,
  onNext,
  onSkip,
}) {
  const [rect, setRect] = useState(null);
  const step = active && !isPaused ? steps[stepIndex] : null;

  const updateRect = useCallback(() => {
    if (!step) {
      setRect(null);
      return;
    }
    const el = document.getElementById(step.targetId);
    if (!el) {
      setRect(null);
      return;
    }
    const box = el.getBoundingClientRect();
    setRect({
      top: Math.max(0, box.top - PADDING),
      left: Math.max(0, box.left - PADDING),
      right: Math.min(window.innerWidth, box.right + PADDING),
      bottom: Math.min(window.innerHeight, box.bottom + PADDING),
      width: box.width + PADDING * 2,
      height: box.height + PADDING * 2,
    });
  }, [step]);

  // Scroll target into view and track at 60fps during entrance animations
  useEffect(() => {
    if (!step) return;
    const el = document.getElementById(step.targetId);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
    }
    let rafId = 0;
    const start = performance.now();
    const tick = (now) => {
      updateRect();
      if (now - start < 650) {
        rafId = requestAnimationFrame(tick);
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [step, updateRect]);

  // Keep spotlight synced on scroll / resize
  useEffect(() => {
    if (!step) return;
    updateRect();
    window.addEventListener("resize", updateRect);
    window.addEventListener("scroll", updateRect, true);
    return () => {
      window.removeEventListener("resize", updateRect);
      window.removeEventListener("scroll", updateRect, true);
    };
  }, [step, updateRect]);

  // Escape key closes tour
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape") onSkip();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, onSkip]);

  if (!active || isPaused || !step || !rect) {
    return null;
  }

  const tooltipPos = computeTooltipPosition(rect);
  const isLast = stepIndex === steps.length - 1;

  return (
    <div className="tour-layer" role="dialog" aria-modal="false" aria-label="Interactive Guide">
      {/* 4 blurred backdrop panels surrounding the crisp clickable target */}
      <div
        className="tour-blur-panel"
        style={{ top: 0, left: 0, right: 0, height: `${rect.top}px` }}
      />
      <div
        className="tour-blur-panel"
        style={{
          top: `${rect.top}px`,
          left: 0,
          width: `${rect.left}px`,
          height: `${rect.height}px`,
        }}
      />
      <div
        className="tour-blur-panel"
        style={{
          top: `${rect.top}px`,
          left: `${rect.right}px`,
          right: 0,
          height: `${rect.height}px`,
        }}
      />
      <div
        className="tour-blur-panel"
        style={{ top: `${rect.bottom}px`, left: 0, right: 0, bottom: 0 }}
      />

      {/* Live running / pulsing spotlight ring */}
      <div
        className="tour-spotlight-ring"
        style={{
          top: `${rect.top}px`,
          left: `${rect.left}px`,
          width: `${rect.width}px`,
          height: `${rect.height}px`,
        }}
        aria-hidden="true"
      >
        <span className="tour-live-badge">Click here</span>
      </div>

      {/* Guide card with Skip / Continue */}
      <div
        className="tour-tooltip"
        style={{
          top: `${tooltipPos.top}px`,
          left: `${tooltipPos.left}px`,
          width: `${tooltipPos.width}px`,
        }}
      >
        <div className="tour-tooltip-meta">
          <span>
            Guide &middot; Step {stepIndex + 1} of {steps.length}
          </span>
          <button type="button" className="tour-close-x" onClick={onSkip} aria-label="Close guide">
            &times;
          </button>
        </div>
        <h4 className="tour-tooltip-title">{step.title}</h4>
        <p className="tour-tooltip-body">{step.description}</p>
        <div className="tour-tooltip-actions">
          <button type="button" className="btn btn-sm" onClick={onSkip}>
            Skip
          </button>
          <button type="button" className="btn btn-blue btn-sm" onClick={onNext}>
            {isLast ? "Finish" : step.nextLabel || "Continue →"}
          </button>
        </div>
      </div>
    </div>
  );
}

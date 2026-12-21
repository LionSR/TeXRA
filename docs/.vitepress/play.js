import { onBeforeUnmount, onMounted, ref, watch } from 'vue';

/**
 * Plays a demo once its element is in view: `step` goes from 0 to
 * `waits.length`, waiting `waits[step]` milliseconds before each next one. The
 * built page, and a reader who prefers less motion, gets the last step.
 */
export function usePlay(waits) {
  const element = ref(null);
  const step = ref(waits.length);
  let timer;
  let seen;
  const advance = () => {
    if (step.value >= waits.length) return;
    timer = setTimeout(() => {
      step.value += 1;
      advance();
    }, waits[step.value]);
  };
  const play = () => {
    clearTimeout(timer);
    step.value = 0;
    advance();
  };
  onMounted(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    step.value = 0;
    seen = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        seen.disconnect();
        play();
      },
      { threshold: 0.35 },
    );
    seen.observe(element.value);
  });
  onBeforeUnmount(() => {
    clearTimeout(timer);
    seen?.disconnect();
  });
  return { element, step, play };
}

/** Numbers that run to `targets()` over a second whenever it changes. */
export function useCounts(targets) {
  const shown = ref(targets());
  let frame;
  watch(targets, (to) => {
    cancelAnimationFrame(frame);
    const from = shown.value;
    const start = performance.now();
    const tick = (now) => {
      const t = Math.min(1, Math.max(0, (now - start) / 1000));
      const eased = 1 - (1 - t) ** 3;
      shown.value = to.map((n, i) =>
        Math.round((from[i] ?? 0) + (n - (from[i] ?? 0)) * eased),
      );
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
  });
  onBeforeUnmount(() => cancelAnimationFrame(frame));
  return shown;
}

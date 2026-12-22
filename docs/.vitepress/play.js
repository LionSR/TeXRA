import { onBeforeUnmount, onMounted, ref } from 'vue';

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

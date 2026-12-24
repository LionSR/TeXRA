<script setup>
// The app at work: pictures of its real interface at successive moments of one
// task, played in order once in view. packages/desktop/design-harness/
// shoot-site.mjs takes them.
import { withBase } from 'vitepress';
import { usePlay } from '../play.js';

const props = defineProps({
  name: { type: String, required: true },
  beats: { type: Number, required: true },
  alt: { type: String, required: true },
  width: { type: Number, default: 780 },
  height: { type: Number, default: 500 },
});
const { element, step } = usePlay([
  ...Array.from({ length: props.beats - 1 }, () => 1900),
]);
const source = (beat, scheme) =>
  withBase(`/app/${props.name}-${beat}-${scheme}.webp`);
</script>

<template>
  <div
    ref="element"
    class="shot"
    :class="{ wide: width > 1000 }"
    role="img"
    :aria-label="alt"
  >
    <template v-for="scheme in ['light', 'dark']" :key="scheme">
      <img
        v-for="beat in beats"
        :key="beat"
        :class="[scheme, { on: step >= beat - 1 }]"
        :src="source(beat, scheme)"
        :width="width"
        :height="height"
        alt=""
        loading="lazy"
        decoding="async"
      />
    </template>
  </div>
</template>

<style scoped>
.shot {
  display: grid;
  overflow: hidden;
  border: 1px solid var(--vp-c-divider);
  border-radius: 12px;
  box-shadow:
    0 2px 6px rgb(30 10 40 / 6%),
    0 30px 70px -24px rgb(30 10 40 / 35%);
}
.dark .shot {
  box-shadow: 0 30px 80px -20px rgb(0 0 0 / 80%);
}
.shot img {
  grid-area: 1 / 1;
  width: 100%;
  height: auto;
  margin: 0 !important;
  border-radius: 0 !important;
  opacity: 0;
  box-shadow: none !important;
  transition: opacity 0.35s ease;
}
.shot img.on {
  opacity: 1;
}
.dark .shot .light,
html:not(.dark) .shot .dark {
  display: none;
}
/* On a phone the picture keeps a readable size and shows the conversation. */
@media (max-width: 640px) {
  .shot img {
    height: 265px;
    object-fit: cover;
    object-position: 0 0;
  }
  .shot.wide img {
    height: 340px;
    object-position: 34% 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .shot img {
    transition: none;
  }
}
</style>

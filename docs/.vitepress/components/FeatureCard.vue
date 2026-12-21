<script setup>
// One claim in two lines beside the demo that shows it.
import { withBase } from 'vitepress';
import SocietyField from './SocietyField.vue';

defineProps({
  title: { type: String, required: true },
  text: { type: String, required: true },
  link: { type: String, required: true },
  more: { type: String, required: true },
  flip: Boolean,
  /** The part of the scene behind the demo. */
  view: { type: Object, required: true },
});
</script>

<template>
  <section class="card" :class="{ flip }">
    <div class="say">
      <h3>{{ title }}</h3>
      <p>{{ text }}</p>
      <slot name="aside" />
      <a :href="withBase(link)">{{ more }} →</a>
    </div>
    <div class="frame">
      <SocietyField backdrop v-bind="view" />
      <div class="shown"><slot /></div>
    </div>
  </section>
</template>

<style scoped>
.card {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 2.1fr);
  gap: 14px;
  padding: 14px;
  background: var(--vp-c-bg-soft);
  border-radius: 14px;
}
.card.flip {
  grid-template-columns: minmax(0, 2.1fr) minmax(0, 1fr);
}
.flip .say {
  order: 2;
}
.say {
  align-self: center;
  padding: 1.25rem;
}
.say h3 {
  margin: 0;
  font-size: 1.3rem;
  font-weight: 600;
  line-height: 1.35;
  letter-spacing: -0.01em;
}
.say p {
  margin: 0 0 1rem;
  font-size: 1.3rem;
  line-height: 1.35;
  letter-spacing: -0.01em;
  color: var(--vp-c-text-2);
}
.say a {
  font-size: 0.95rem;
  font-weight: 500;
  color: var(--vp-c-brand-1);
  text-decoration: none;
}
.say a:hover {
  text-decoration: underline;
}

.frame {
  position: relative;
  display: grid;
  align-items: center;
  min-height: 30rem;
  padding: 2.25rem;
  overflow: hidden;
  background: var(--sky);
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;

  --sky: var(--vp-c-bg);
}
.shown {
  position: relative;
  min-width: 0;
}
@media (max-width: 860px) {
  .card,
  .card.flip {
    grid-template-columns: minmax(0, 1fr);
  }
  .flip .say {
    order: 0;
  }
  .say {
    padding: 0.75rem 0.5rem;
  }
  .frame {
    min-height: 0;
    padding: 1rem;
  }
}
</style>

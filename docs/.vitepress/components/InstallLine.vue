<script setup>
// One command to copy.
import { ref } from 'vue';

const props = defineProps({ command: { type: String, required: true } });
const copied = ref(false);
async function copy() {
  await navigator.clipboard.writeText(props.command);
  copied.value = true;
  setTimeout(() => (copied.value = false), 1600);
}
</script>

<template>
  <button class="install" type="button" @click="copy">
    <code>{{ command }}</code>
    <span>{{ copied ? 'Copied' : 'Copy' }}</span>
  </button>
</template>

<style scoped>
.install {
  display: inline-flex;
  gap: 1.25rem;
  align-items: center;
  max-width: 100%;
  padding: 0.8rem 1.5rem;
  font-size: 1rem;
  text-align: left;
  color: var(--vp-c-bg);
  cursor: pointer;
  background: var(--vp-c-text-1);
  border-radius: 999px;
  transition: scale var(--tx-dur) var(--tx-ease);
}
.install:active {
  scale: var(--tx-press-scale);
}
.install:focus-visible {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: 2px;
}
.install code {
  padding: 0;
  font-size: inherit;
  color: inherit;
  white-space: nowrap;
  background: none;
}
.install span {
  min-width: 3.4em;
  font-weight: 600;
  text-align: right;
}
@media (max-width: 640px) {
  .install {
    padding: 0.8rem 1.1rem;
    gap: 0.75rem;
    font-size: 0.7rem;
    border-radius: 16px;
  }
}
</style>

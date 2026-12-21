<script setup>
// The makers whose models run in TeXRA, each with its mark. Every mark is its
// owner's trademark, shown only to name that owner.
import { MAKER_MARKS } from '../../../packages/texra/src/ui/wa/makerMarks';

defineProps({ /** One centered line instead of two columns. */ row: Boolean });

const MAKERS = {
  GPT: 'openai',
  Claude: 'claude',
  Gemini: 'gemini',
  DeepSeek: 'deepseek',
  Grok: 'xai',
  Kimi: 'moonshot',
  Qwen: 'qwen',
  GLM: 'zhipu',
  MiniMax: 'minimax',
  Muse: 'meta',
};
</script>

<template>
  <ul class="makers" :class="{ row }">
    <li v-for="(mark, name) in MAKERS" :key="name">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path fill-rule="evenodd" :d="MAKER_MARKS[`brand-${mark}`]" />
      </svg>
      {{ name }}
    </li>
  </ul>
</template>

<style scoped>
.makers {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.7rem 1rem;
  padding: 0;
  margin: 0 0 1.25rem;
  list-style: none;
}
.makers.row {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  gap: 1rem 2rem;
  justify-content: center;
  max-width: 1080px;
  margin: 3rem auto 0;
}
.makers li {
  display: flex;
  gap: 0.6rem;
  align-items: center;
  margin: 0;
  font-size: 1rem;
  font-weight: 500;
}
.makers svg {
  flex: none;
  width: 22px;
  height: 22px;
  fill: currentcolor;
}
</style>

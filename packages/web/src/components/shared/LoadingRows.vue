<template>
  <div class="loading-rows" :class="`loading-rows--${size}`" role="status" aria-label="Loading" aria-busy="true" data-testid="loading-rows">
    <span v-for="index in rows" :key="index" class="loading-rows__bar" :style="{ width: widthOf(index) }" />
  </div>
</template>

<script setup lang="ts">
/**
 * Grey bars in place of data that has not arrived. They hold the layout and
 * carry no text, so nothing on screen reads as empty, missing or zero.
 */
const props = withDefaults(
  defineProps<{
    rows?: number;
    /** `sm` for list rows and inline values; `md` for a pane. */
    size?: 'sm' | 'md';
  }>(),
  { rows: 3, size: 'sm' },
);

const WIDTHS = ['72%', '54%', '64%', '46%', '58%'];

function widthOf(index: number): string {
  return props.rows === 1 ? '100%' : WIDTHS[(index - 1) % WIDTHS.length]!;
}
</script>

<style scoped>
.loading-rows {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: var(--space-4) var(--space-5);
}

.loading-rows--md {
  gap: 14px;
  padding: var(--space-7);
}

.loading-rows__bar {
  display: block;
  height: 10px;
  border-radius: var(--radius-sm);
  background: var(--surface-raised);
  opacity: 0.6;
  animation: loading-rows-pulse 1.4s ease-in-out infinite;
}

.loading-rows--md .loading-rows__bar {
  height: 14px;
}

@keyframes loading-rows-pulse {
  50% { opacity: 0.3; }
}

@media (prefers-reduced-motion: reduce) {
  .loading-rows__bar { animation: none; }
}
</style>

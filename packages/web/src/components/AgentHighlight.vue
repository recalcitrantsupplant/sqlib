<template>
  <div class="agent-overlay" aria-hidden="true">
    <div
      v-if="ring"
      :key="ring.key"
      class="agent-ring"
      data-testid="agent-highlight"
      :style="ringStyle"
    >
      <span class="agent-ring-label">{{ ring.label }}</span>
    </div>
  </div>
  <div
    v-if="activity"
    class="agent-activity"
    data-testid="agent-activity"
    role="status"
  >
    <Bot :size="14" />
    <span>{{ activity }}</span>
  </div>
</template>

<script setup lang="ts">
/**
 * The agent highlight: a ring on the element a page tool acts on, with the
 * tool's title, and a pill that names the running tool.
 *
 * State lives in `useAgentHighlight`. The ring follows its element with a
 * frame loop while it shows, because the target can move as panels open and
 * the page scrolls. The overlay takes no pointer events.
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { Bot } from '@lucide/vue';
import { findTarget, useAgentHighlight } from '../composables/useAgentHighlight';

const { mark, activity } = useAgentHighlight();

const rect = ref<{ top: number; left: number; width: number; height: number } | null>(null);
let frame: number | null = null;

const PAD = 4;

function measure() {
  const current = mark.value;
  if (!current) {
    rect.value = null;
    frame = null;
    return;
  }
  const element = findTarget(current.selector);
  if (element) {
    const box = element.getBoundingClientRect();
    rect.value = { top: box.top - PAD, left: box.left - PAD, width: box.width + PAD * 2, height: box.height + PAD * 2 };
  } else {
    rect.value = null;
  }
  frame = requestAnimationFrame(measure);
}

watch(mark, (value) => {
  if (value && frame === null) frame = requestAnimationFrame(measure);
  if (!value) rect.value = null;
}, { immediate: true });

onBeforeUnmount(() => {
  if (frame !== null) cancelAnimationFrame(frame);
});

const ring = computed(() => (mark.value && rect.value ? { key: mark.value.key, label: mark.value.label } : null));

const ringStyle = computed(() => {
  const box = rect.value;
  if (!box) return {};
  return {
    top: `${box.top}px`,
    left: `${box.left}px`,
    width: `${box.width}px`,
    height: `${box.height}px`,
  };
});
</script>

<style scoped>
.agent-overlay {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 10000;
}

.agent-ring {
  position: fixed;
  border: 2px solid var(--violet-500);
  border-radius: var(--radius-lg);
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--violet-500) 20%, transparent);
  animation: agent-pulse 900ms ease-out 1;
}

.agent-ring::after {
  content: '';
  position: absolute;
  inset: -2px;
  border-radius: var(--radius-lg);
  border: 2px solid var(--violet-500);
  animation: agent-ripple 900ms ease-out 1;
  opacity: 0;
}

.agent-ring-label {
  position: absolute;
  top: -24px;
  left: -2px;
  padding: var(--space-1) var(--space-4);
  border-radius: var(--radius-panel);
  background: var(--violet-500);
  color: var(--ink-inverse);
  font-size: var(--text-body);
  font-weight: 500;
  line-height: 18px;
  white-space: nowrap;
}

.agent-activity {
  position: fixed;
  top: var(--space-5);
  left: 50%;
  transform: translateX(-50%);
  z-index: 10001;
  display: inline-flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-2) var(--space-5);
  border-radius: var(--radius-full);
  background: var(--violet-500);
  color: var(--ink-inverse);
  font-size: var(--text-body);
  font-weight: 500;
  pointer-events: none;
  box-shadow: 0 2px 8px rgb(0 0 0 / 15%);
}

@keyframes agent-pulse {
  from { transform: scale(1.04); opacity: 0.4; }
  to { transform: scale(1); opacity: 1; }
}

@keyframes agent-ripple {
  from { transform: scale(1); opacity: 0.8; }
  to { transform: scale(1.12); opacity: 0; }
}

@media (prefers-reduced-motion: reduce) {
  .agent-ring,
  .agent-ring::after {
    animation: none;
  }
}
</style>

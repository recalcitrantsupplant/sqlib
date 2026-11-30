<template>
  <slot v-if="status === 'error'" name="error" :error="error">
    <p class="notice notice--error" data-testid="loadable-error">
      {{ error ?? 'This could not be loaded.' }}
      <button v-if="retryable" type="button" class="btn-compact" data-testid="loadable-retry" @click="emit('retry')">Retry</button>
    </p>
  </slot>
  <slot v-else-if="status !== 'ready'" name="loading">
    <LoadingRows :rows="rows" :size="size" />
  </slot>
  <slot v-else-if="empty" name="empty" />
  <slot v-else />
</template>

<script setup lang="ts">
/**
 * The one place a screen chooses between loading, error, empty and its data.
 *
 * The empty slot shows only when the status is `ready`. Before that the
 * loading slot shows, so a list that has not answered never reads as empty.
 */
import type { LoadStatus } from '../../lib/loadState';
import LoadingRows from './LoadingRows.vue';

withDefaults(
  defineProps<{
    status: LoadStatus;
    /** True when the ready data holds nothing. Read only once `status` is `ready`. */
    empty?: boolean;
    error?: string | null;
    /** Offer Retry on an error. The parent loads again on `retry`. */
    retryable?: boolean;
    rows?: number;
    size?: 'sm' | 'md';
  }>(),
  { empty: false, error: null, retryable: false, rows: 3, size: 'sm' },
);

const emit = defineEmits<{ (e: 'retry'): void }>();
</script>

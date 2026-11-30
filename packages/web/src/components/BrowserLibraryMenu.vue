<template>
  <!--
    The library this browser keeps, when the API runs in this tab. Opening a
    file or resetting replaces it, so each asks first.
  -->
  <DropdownMenu v-if="available">
    <DropdownMenuTrigger as-child>
      <button
        class="rail-icon-button"
        type="button"
        title="Library in this browser"
        aria-label="Library in this browser"
        data-testid="browser-library-button"
      >
        <HardDrive :size="16" />
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" side="right" :side-offset="6" class="min-w-[240px]" data-testid="browser-library-menu">
      <DropdownMenuItem class="browser-library-action" data-testid="browser-library-open" @select="chooseFile()">
        <FolderOpen :size="14" aria-hidden="true" />Open library file…
      </DropdownMenuItem>
      <DropdownMenuItem
        v-if="persistent"
        class="browser-library-action"
        data-testid="browser-library-reset"
        @select="ask('reset')"
      >
        <RotateCcw :size="14" aria-hidden="true" />Reset library
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
  <input
    ref="fileInput"
    class="browser-library-file"
    type="file"
    accept=".sqlite,.sqlite3,.db,application/vnd.sqlite3,application/x-sqlite3"
    data-testid="browser-library-file"
    @change="fileChosen"
  >

  <AlertDialog :open="dialogOpen" @update:open="(open: boolean) => { if (!open) close(); }">
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>{{ confirm === 'open' ? `Open ${file?.name}?` : 'Reset library?' }}</AlertDialogTitle>
        <AlertDialogDescription v-if="confirm === 'open'">
          It replaces the library in this browser. Every change you made here is deleted.
        </AlertDialogDescription>
        <AlertDialogDescription v-else>
          Every change you made in this browser is deleted, and the library starts again from this site's copy.
        </AlertDialogDescription>
      </AlertDialogHeader>
      <p v-if="error" class="browser-library-error" data-testid="browser-library-error">{{ error }}</p>
      <AlertDialogFooter>
        <AlertDialogCancel :disabled="busy">{{ error ? 'Close' : 'Cancel' }}</AlertDialogCancel>
        <AlertDialogAction
          v-if="!error"
          :data-testid="confirm === 'open' ? 'browser-library-open-confirm' : 'browser-library-reset-confirm'"
          :disabled="busy"
          @click.prevent="run()"
        >
          {{ confirm === 'open' ? 'Open library' : 'Reset library' }}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { FolderOpen, HardDrive, RotateCcw } from '@lucide/vue';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from './ui/alert-dialog';
import { browserApi } from '../lib/browserApi';
import { useDeploymentMode } from '../composables/useDeploymentMode';

const { isReadOnly } = useDeploymentMode();
const inBrowser = browserApi() !== null;
const persistent = ref(false);
onMounted(async () => {
  const api = browserApi();
  if (!api) return;
  try {
    persistent.value = (await api.ready).persistent;
  } catch {
    persistent.value = false;
  }
});
const available = computed(() => inBrowser && !isReadOnly.value);

const fileInput = ref<HTMLInputElement | null>(null);
const file = ref<File | null>(null);
// What the dialog asks about. It stays set while the dialog closes, because
// the dialog's action button closes it before its click handler runs.
const confirm = ref<'open' | 'reset' | null>(null);
const dialogOpen = ref(false);
const busy = ref(false);
const error = ref<string | null>(null);

function ask(kind: 'open' | 'reset') {
  confirm.value = kind;
  error.value = null;
  dialogOpen.value = true;
}

function chooseFile() {
  fileInput.value?.click();
}

function fileChosen(event: Event) {
  const input = event.target as HTMLInputElement;
  file.value = input.files?.[0] ?? null;
  input.value = '';
  if (file.value) ask('open');
}

function close() {
  if (busy.value) return;
  dialogOpen.value = false;
  // A failed open has already dropped the file and wiped this browser's copy.
  if (error.value !== null) window.location.reload();
}

async function run() {
  const api = browserApi();
  const kind = confirm.value;
  const chosen = file.value;
  if (!api || !kind) return;
  busy.value = true;
  try {
    if (kind === 'open') {
      if (!chosen) return;
      try {
        await api.openLibrary(new Uint8Array(await chosen.arrayBuffer()));
      } catch {
        error.value = `${chosen.name} is not a sqlib library. Close to load this site's library again.`;
        dialogOpen.value = true;
        return;
      }
    } else {
      await api.reset();
    }
    window.location.reload();
  } finally {
    busy.value = false;
  }
}
</script>

<style scoped>
.rail-icon-button {
  width: 44px;
  height: var(--control-h-lg);
  display: flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: var(--radius-panel);
  background: transparent;
  color: var(--ink-muted);
  cursor: pointer;
}

.rail-icon-button:hover,
.rail-icon-button[data-state='open'] {
  background: var(--surface-subtle);
  color: var(--ink-secondary);
}

.browser-library-action {
  min-height: var(--control-h);
  padding: 0 var(--space-5);
  font-size: var(--text-body-lg);
}

.browser-library-file {
  display: none;
}

.browser-library-error {
  color: var(--danger-ink);
  font-size: var(--text-body);
}
</style>

<template>
  <q-layout view="hHh lpR fFf" class="mlt-layout">
    <q-header class="mlt-header text-white">
      <q-toolbar class="mlt-toolbar">
        <q-icon :name="isPower ? 'power' : 'bolt'" class="mlt-header-icon" size="30px" />
        <q-toolbar-title v-if="isPower" class="mlt-title">Power</q-toolbar-title>
        <q-toolbar-title v-else class="text-weight-bold" style="letter-spacing: 0.04em; font-size: 17px">
          {{ store.device?.type?.toUpperCase() || 'APEX POWERSTAR' }}
          <div class="text-caption text-dim" style="letter-spacing: 0">
            <span :class="online ? 'text-positive' : 'text-warning'">●</span>
            {{ online ? 'Online' : 'Offline' }}
            <template v-if="store.live?.deviceTime"> · {{ store.live.deviceTime }}</template>
            <template v-if="store.device"> · S/N {{ store.device.serial }}</template>
          </div>
        </q-toolbar-title>
        <q-btn flat round dense icon="refresh" color="primary" :loading="store.liveLoading" aria-label="Refresh" @click="refresh" />
        <q-btn flat round dense icon="key" color="grey-5" aria-label="Access token" @click="tokenDialog = true" />
      </q-toolbar>
    </q-header>

    <q-page-container>
      <router-view :token-dialog="tokenDialog" @close-token="tokenDialog = false" />
    </q-page-container>

    <q-footer class="mlt-footer">
      <q-tabs
        dense no-caps indicator-color="primary" active-color="primary" class="text-dim"
        align="justify"
      >
        <q-route-tab to="/" exact icon="speed" label="Power" />
        <q-route-tab to="/dashboard" icon="dashboard" label="Dashboard" />
      </q-tabs>
    </q-footer>
  </q-layout>
</template>

<script setup>
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import { useInverterStore } from '@/stores/inverter.js'

const store = useInverterStore()
const route = useRoute()
const tokenDialog = ref(false)
const isPower = computed(() => route.path === '/')
const online = computed(() => !!store.lastOk && !store.liveError && Date.now() - store.lastOk.getTime() < 120000)
function refresh() {
  store.loadLive()
  store.loadSolar()
  store.loadEnergy()
  store.loadLifetimeLoad({ force: true })
}
</script>

<style scoped>
.mlt-layout { background: var(--mlt-bg); }
.mlt-header { background: var(--mlt-header); border-bottom: 1px solid var(--mlt-card-border); }
.mlt-toolbar { min-height: 60px; }
.mlt-header-icon { color: #f1f5ff; }
.mlt-title { font-size: 30px; font-weight: 400; letter-spacing: 0.01em; padding-left: 10px; }
.mlt-footer { background: var(--mlt-header); border-top: 1px solid var(--mlt-card-border); padding-bottom: env(safe-area-inset-bottom); }
</style>

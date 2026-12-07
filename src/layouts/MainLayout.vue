<template>
  <q-layout view="hHh lpR fFf" class="bg-black">
    <q-header class="bg-black text-white" bordered style="border-color: #222">
      <q-toolbar>
        <q-icon name="bolt" color="primary" size="28px" />
        <q-toolbar-title class="text-weight-bold" style="letter-spacing: 0.04em; font-size: 17px">
          {{ store.device?.type?.toUpperCase() || 'APEX POWERSTAR' }}
          <div class="text-caption text-dim" style="letter-spacing: 0">
            <span :class="online ? 'text-positive' : 'text-negative'">●</span>
            {{ online ? 'Online' : 'Offline' }}
            <template v-if="store.live?.deviceTime"> · {{ store.live.deviceTime }}</template>
            <template v-if="store.device"> · S/N {{ store.device.serial }}</template>
          </div>
        </q-toolbar-title>
        <q-btn flat round dense icon="refresh" color="primary" :loading="store.liveLoading" @click="refresh" />
        <q-btn flat round dense icon="key" color="grey-6" @click="tokenDialog = true" />
      </q-toolbar>
    </q-header>

    <q-page-container>
      <router-view :token-dialog="tokenDialog" @close-token="tokenDialog = false" />
    </q-page-container>
  </q-layout>
</template>

<script setup>
import { computed, ref } from 'vue'
import { useInverterStore } from '@/stores/inverter.js'

const store = useInverterStore()
const tokenDialog = ref(false)
const online = computed(() => !!store.lastOk && !store.liveError && Date.now() - store.lastOk.getTime() < 120000)
function refresh() {
  store.loadLive()
  store.loadEnergy()
}
</script>

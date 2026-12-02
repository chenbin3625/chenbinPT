<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { useRoute, useRouter } from "vue-router";

const { t } = useI18n();
const route = useRoute();
const router = useRouter();

const tabs = [
  { name: "MediaServerEntity", label: "search" },
  { name: "MediaServerContinueWatching", label: "resume" },
  { name: "MediaServerFavorite", label: "favorite" },
  { name: "MediaServerLibrary", label: "library" },
] as const;
</script>

<template>
  <a-tabs
    :active-key="String(route.name ?? '')"
    destroy-inactive-tab-pane
    @change="(name: string | number) => router.push({ name: String(name) })"
  >
    <a-tab-pane v-for="tab in tabs" :key="tab.name" :tab="t(`MediaServerEntity.tabs.${tab.label}`)">
      <router-view v-if="route.name === tab.name" />
    </a-tab-pane>
  </a-tabs>
</template>

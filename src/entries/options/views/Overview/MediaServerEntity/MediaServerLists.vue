<script setup lang="ts">
import { FolderOpenOutlined, ReloadOutlined } from "@ant-design/icons-vue";
import { computed, onBeforeUnmount, ref, shallowReactive, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { getMediaServerIcon, type IMediaServerItem, type IMediaServerLibrary } from "@ptd/mediaServer";

import { sendMessage } from "@/messages.ts";
import NoDataPlaceholder from "@/options/components/NoDataPlaceholder.vue";
import { useStoreHydrating } from "@/options/composables/useStoreHydrating.ts";
import { useMetadataStore } from "@/options/stores/metadata.ts";

import ItemInformationDialog from "./ItemInformationDialog.vue";
import MediaServerItemCard from "./MediaServerItemCard.vue";

const { section } = defineProps<{ section: "resume" | "favorite" | "library" }>();
const { t } = useI18n();
const metadataStore = useMetadataStore();
const isHydrating = useStoreHydrating(metadataStore);

interface IMediaGroup {
  status: "loading" | "ready" | "unsupported" | "error";
  items?: IMediaServerItem[];
  libraries?: IMediaServerLibrary[];
}

const groups = shallowReactive(new Map<string, IMediaGroup>());
const servers = computed(() =>
  metadataStore.getEnabledMediaServers.toSorted((a, b) => (b.sortIndex ?? 100) - (a.sortIndex ?? 100)),
);
const serverGroups = computed(() => servers.value.map((server) => ({ server, data: groups.get(server.id) })));

const selectedItem = shallowRef<IMediaServerItem | null>(null);
const showDialog = ref(false);
const hoverItemUrl = ref<string | null>(null);

function showDetails(item: IMediaServerItem) {
  selectedItem.value = item;
  showDialog.value = true;
}

async function refresh(mediaServerId: string) {
  const pending: IMediaGroup = { status: "loading" };
  groups.set(mediaServerId, pending);

  let result: IMediaGroup;
  try {
    if (section === "library") {
      const libraries = await sendMessage("getMediaServerLibraries", { mediaServerId });
      result = libraries === null ? { status: "unsupported" } : { status: "ready", libraries };
    } else {
      const message = section === "resume" ? "getMediaServerResumeItems" : "getMediaServerFavoriteItems";
      const items = await sendMessage(message, { mediaServerId });
      result = items === null ? { status: "unsupported" } : { status: "ready", items };
    }
  } catch {
    result = { status: "error" };
  }
  if (groups.get(mediaServerId) === pending) {
    groups.set(mediaServerId, result);
  }
}

watch(
  servers,
  (current, previous) => {
    for (const id of groups.keys()) {
      if (!current.some((server) => server.id === id)) groups.delete(id);
    }
    for (const server of current) {
      if (!previous?.includes(server)) void refresh(server.id);
    }
  },
  { immediate: true },
);
onBeforeUnmount(() => groups.clear());

function itemRows(items: IMediaServerItem[]) {
  if (section === "resume") return [{ label: "", items }];

  const movies: IMediaServerItem[] = [];
  const series: IMediaServerItem[] = [];
  for (const item of items) {
    const isSeries = /^(series|show|tvshow|season|episode)$/i.test(item.type);
    (isSeries ? series : movies).push(item);
  }
  return [
    { label: t("MediaServerEntity.favoriteMovies"), items: movies },
    { label: t("MediaServerEntity.favoriteSeries"), items: series },
  ].filter((row) => row.items.length > 0);
}
</script>

<template>
  <a-spin v-if="isHydrating" size="small" />
  <NoDataPlaceholder v-else-if="!serverGroups.length" :description="t('MediaServerEntity.noServers')">
    <a-button type="primary" @click="$router.push({ name: 'SetMediaServer' })">
      {{ t("common.goToMediaServerSettings") }}
    </a-button>
  </NoDataPlaceholder>

  <section
    v-for="{ server, data } in serverGroups"
    :key="server.id"
    :aria-busy="data?.status === 'loading'"
    class="media-server-group"
  >
    <a-flex align="center" :gap="8" class="media-server-group-heading">
      <a-avatar :src="getMediaServerIcon(server.type)" :size="22" />
      <h2>{{ server.name }}</h2>
      <a-button
        :aria-label="t('MediaServerEntity.refreshServer', { name: server.name })"
        :title="t('MediaServerEntity.refreshServer', { name: server.name })"
        :disabled="data?.status === 'loading'"
        size="small"
        type="text"
        @click="refresh(server.id)"
      >
        <template #icon><ReloadOutlined /></template>
      </a-button>
    </a-flex>

    <a-spin v-if="!data || data.status === 'loading'" size="small" />
    <a-alert v-else-if="data.status === 'error'" :message="t('MediaServerEntity.loadFailed')" show-icon type="error" />
    <a-alert
      v-else-if="data.status === 'unsupported'"
      :message="
        t(
          server.type === 'emby' || server.type === 'jellyfin'
            ? 'MediaServerEntity.viewRequiresUserId'
            : 'MediaServerEntity.viewUnsupported',
        )
      "
      show-icon
      type="info"
    />
    <template v-else-if="section === 'library'">
      <div v-if="data.libraries?.length" class="media-server-libraries">
        <a
          v-for="library in data.libraries"
          :key="library.id"
          :href="/^https?:\/\//i.test(library.url) ? library.url : undefined"
          class="media-server-library"
          target="_blank"
          rel="noopener noreferrer"
        >
          <div class="media-server-library-image">
            <FolderOpenOutlined />
            <img
              v-if="library.poster"
              :src="library.poster"
              alt=""
              loading="lazy"
              decoding="async"
              @error="($event.target as HTMLImageElement).hidden = true"
            />
          </div>
          <strong>{{ library.name }}</strong>
          <small v-if="library.collectionType">{{ library.collectionType }}</small>
        </a>
      </div>
      <NoDataPlaceholder v-else compact :description="t('MediaServerEntity.noLibraries')" />
    </template>
    <template v-else-if="data.items?.length">
      <div v-for="row in itemRows(data.items)" :key="row.label" class="media-server-row">
        <h3 v-if="row.label">{{ row.label }}</h3>
        <div class="media-server-cards">
          <MediaServerItemCard
            v-for="item in row.items"
            :key="item.id ?? item.url"
            v-model:preview="hoverItemUrl"
            :dialog-open="showDialog"
            :item="item"
            @detail="showDetails"
          />
        </div>
      </div>
    </template>
    <NoDataPlaceholder
      v-else
      compact
      :description="t(section === 'resume' ? 'MediaServerEntity.noResumeItems' : 'MediaServerEntity.noFavoriteItems')"
    />
  </section>

  <ItemInformationDialog v-if="selectedItem" v-model="showDialog" :item="selectedItem" />
</template>

<style scoped>
.media-server-group {
  margin-bottom: 24px;
  min-width: 0;
}

.media-server-group-heading {
  margin-bottom: 8px;
}

.media-server-group-heading h2,
.media-server-row h3 {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}

.media-server-row h3 {
  margin: 10px 0 6px;
  color: var(--ptd-text-secondary);
}

.media-server-cards {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: 168px;
  gap: 12px;
  overflow-x: auto;
  padding-bottom: 6px;
}

.media-server-libraries {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 152px), 1fr));
  gap: 12px;
}

.media-server-library {
  display: flex;
  min-width: 0;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--ptd-border);
  border-radius: 6px;
  background: var(--ptd-surface);
  color: var(--ptd-text);
}

.media-server-library:hover {
  border-color: var(--ptd-primary);
}

.media-server-library-image {
  position: relative;
  display: grid;
  aspect-ratio: 16 / 9;
  place-items: center;
  background: var(--ptd-bg);
  color: var(--ptd-text-secondary);
  font-size: 28px;
}

.media-server-library-image img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.media-server-library strong,
.media-server-library small {
  overflow: hidden;
  margin: 6px 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.media-server-library small {
  margin-top: 0;
  color: var(--ptd-text-secondary);
}
</style>

<script setup lang="ts">
import {
  ExportOutlined,
  HeartFilled,
  InfoCircleOutlined,
  StarFilled,
  VideoCameraOutlined,
} from "@ant-design/icons-vue";
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { getMediaServerIcon, type IMediaServerItem } from "@ptd/mediaServer";

import { useMetadataStore } from "@/options/stores/metadata.ts";
import { formatSize } from "@/options/utils.ts";

import PlayedStateIcon from "./PlayedStateIcon.vue";
import { seriesText, videoRangeBadge, videoSummary } from "./itemDisplay.ts";

const { item, dialogOpen = false } = defineProps<{ item: IMediaServerItem; dialogOpen?: boolean }>();
const emit = defineEmits<{ detail: [item: IMediaServerItem] }>();
const preview = defineModel<string | null>("preview", { default: null });

const { t } = useI18n();
const metadataStore = useMetadataStore();
const mediaServer = computed(() => metadataStore.mediaServers[item.server]);
const posterFailed = ref(false);
const cardTitle = computed(() => {
  const title = item.seriesName?.trim();
  if (!title || item.type?.toLowerCase() !== "episode") return { title: item.name, full: item.name };

  const name = item.name.trim();
  const prefix = `${title} (`;
  const episode = name.startsWith(prefix) && name.endsWith(")") ? name.slice(prefix.length, -1) : name;
  const subtitle = episode !== title ? episode : "";
  return { title, subtitle, full: subtitle ? `${title} · ${subtitle}` : title };
});

watch(
  () => item,
  () => (posterFailed.value = false),
);

function showItemInformation() {
  preview.value = null;
  emit("detail", item);
}
</script>

<template>
  <article class="masonry-item media-card">
    <a-popover
      :trigger="['hover', 'focus']"
      placement="rightTop"
      :mouse-enter-delay="0.3"
      :destroy-tooltip-on-hide="true"
      :open="preview === item.url && !dialogOpen"
      @open-change="(open: boolean) => (preview = open ? item.url : preview === item.url ? null : preview)"
    >
      <template #content>
        <div class="media-hover-preview">
          <strong>{{ cardTitle.full }}</strong>
          <div class="media-hover-summary">{{ item.description || t("MediaServerEntity.noDescription") }}</div>
          <div class="media-hover-links">
            <a-button
              v-for="externalUrl in item.externalUrls ?? []"
              :key="externalUrl.url"
              :href="externalUrl.url"
              size="small"
              target="_blank"
              rel="noopener noreferrer nofollow"
            >
              {{ externalUrl.name }}
              <ExportOutlined />
            </a-button>
          </div>
          <a-flex :gap="8">
            <a-button type="primary" @click="showItemInformation">
              <template #icon><InfoCircleOutlined /></template>
              {{ t("MediaServerEntity.detail") }}
            </a-button>
            <a-button :href="item.url" target="_blank" rel="noopener noreferrer nofollow">
              <template #icon><ExportOutlined /></template>
              {{ t("common.visit") }}
            </a-button>
          </a-flex>
        </div>
      </template>
      <button
        type="button"
        class="media-poster-button"
        :aria-label="`${t('MediaServerEntity.detail')}: ${cardTitle.full}`"
        @click="showItemInformation"
      >
        <img
          v-if="item.poster && !posterFailed"
          :src="item.poster"
          alt=""
          loading="lazy"
          decoding="async"
          @error="posterFailed = true"
        />
        <span v-else class="media-poster-fallback">
          <VideoCameraOutlined />
          <span>{{ t("MediaServerEntity.noPoster") }}</span>
        </span>
        <span
          v-if="item.user?.IsPlayed || item.user?.playedPercentage || item.user?.IsFavorite"
          class="media-card-user"
        >
          <PlayedStateIcon
            v-if="item.user?.IsPlayed || item.user?.playedPercentage"
            :is-played="item.user?.IsPlayed"
            :percent="item.user?.playedPercentage"
          />
          <HeartFilled v-if="item.user?.IsFavorite" class="media-card-favorite" />
        </span>
        <span v-if="typeof item.rating === 'number'" class="media-card-rating">
          <StarFilled /> {{ item.rating.toFixed(1) }}
        </span>
      </button>
    </a-popover>
    <div class="media-card-body">
      <button
        type="button"
        class="media-card-title"
        :class="{ 'media-card-title--episode': cardTitle.subtitle }"
        :title="cardTitle.full"
        @click="showItemInformation"
      >
        <span>{{ cardTitle.title }}</span>
        <span v-if="cardTitle.subtitle" class="media-card-episode">{{ cardTitle.subtitle }}</span>
      </button>
      <div class="media-card-meta">
        <span v-if="item.productionYear">{{ item.productionYear }}</span>
        <span v-if="seriesText(item)">{{ seriesText(item) }}</span>
        <span v-if="(item.mediaSourceCount ?? 0) > 1">{{
          t("MediaServerEntity.versions", { count: item.mediaSourceCount })
        }}</span>
      </div>
      <div
        class="media-card-technical"
        :title="
          [
            item.format?.toUpperCase(),
            videoSummary(item),
            videoRangeBadge(item),
            item.size ? formatSize(item.size) : undefined,
          ]
            .filter(Boolean)
            .join(' · ')
        "
      >
        {{
          [
            item.format?.toUpperCase(),
            videoSummary(item),
            videoRangeBadge(item),
            item.size ? formatSize(item.size) : undefined,
          ]
            .filter(Boolean)
            .join(" · ")
        }}
      </div>
      <div class="media-card-footer">
        <span v-if="mediaServer" class="media-card-server" :title="mediaServer.name">
          <a-avatar :src="getMediaServerIcon(mediaServer.type)" :size="16" />
          <span>{{ mediaServer.name }}</span>
        </span>
        <a-tooltip :title="t('MediaServerEntity.detail')">
          <a-button
            type="text"
            :aria-label="`${t('MediaServerEntity.detail')}: ${item.name}`"
            @click="showItemInformation"
          >
            <template #icon><InfoCircleOutlined /></template>
          </a-button>
        </a-tooltip>
        <a-tooltip :title="t('common.visit')">
          <a-button
            type="text"
            :href="item.url"
            :aria-label="`${t('common.visit')}: ${item.name}`"
            rel="noopener noreferrer nofollow"
            target="_blank"
          >
            <template #icon><ExportOutlined /></template>
          </a-button>
        </a-tooltip>
      </div>
    </div>
  </article>
</template>

<style scoped>
.media-card {
  min-width: 0;
  margin: 0;
  overflow: hidden;
  border: 1px solid var(--ptd-border);
  border-radius: 6px;
  background: var(--ptd-surface);
}

.media-poster-button {
  position: relative;
  display: block;
  width: 100%;
  aspect-ratio: 2 / 3;
  padding: 0;
  border: 0;
  background: var(--ptd-bg);
  color: var(--ptd-text-secondary);
  cursor: pointer;
}

.media-poster-button > img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.media-poster-button:focus-visible,
.media-card-title:focus-visible {
  outline: 2px solid var(--ptd-primary);
  outline-offset: -2px;
}

.media-poster-fallback {
  display: flex;
  height: 100%;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  font-size: 12px;
}

.media-poster-fallback > .anticon {
  font-size: 32px;
}

.media-card-user,
.media-card-rating {
  position: absolute;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 6px;
  border-radius: 4px;
  /* 这两组浮标压在任意海报图片（可能是亮色）上，必须保持深底白字才保证对比度。
     它们不跟随深色模式是有意的：浅色模式下海报也不会变亮，跟随主题反而可能白底压白图。 */
  background: rgba(0, 0, 0, 0.76);
  color: #fff;
  font-size: 12px;
}

.media-card-user {
  top: 8px;
  right: 8px;
}

.media-card-rating {
  bottom: 8px;
  left: 8px;
}

.media-card-rating > .anticon {
  /* 星星同样压在深色遮罩上：用固定金色而不是 --ptd-warning，后者在深色主题下是
     深橙黄色，压在这块遮罩上会与白字/深底混在一起、失去辨识度。 */
  color: #ffc53d;
}

.media-card-favorite {
  color: var(--ptd-danger);
}

.media-card-body {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px;
}

.media-card-title {
  display: -webkit-box;
  height: 40px;
  padding: 0;
  overflow: hidden;
  border: 0;
  background: transparent;
  color: var(--ptd-text);
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  line-height: 20px;
  text-align: left;
  overflow-wrap: anywhere;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  cursor: pointer;
}

.media-card-title:hover {
  color: var(--ptd-primary);
}

.media-card-title--episode {
  display: flex;
  flex-direction: column;
  justify-content: center;
  line-height: 18px;
}

.media-card-title--episode > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.media-card-episode {
  color: var(--ptd-text-secondary);
  font-size: 12px;
  font-weight: 400;
}

.media-card-meta,
.media-card-technical {
  overflow: hidden;
  color: var(--ptd-text-secondary);
  font-size: 12px;
  line-height: 18px;
}

.media-card-meta {
  display: flex;
  gap: 8px;
  height: 18px;
  white-space: nowrap;
}

.media-card-technical {
  display: -webkit-box;
  height: 36px;
  overflow-wrap: anywhere;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.media-card-footer {
  display: flex;
  align-items: center;
  min-width: 0;
}

.media-card-server {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 6px;
  min-width: 0;
  color: var(--ptd-text-secondary);
  font-size: 12px;
}

.media-card-server > span:last-child {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.media-card-footer > .ant-btn {
  flex: 0 0 28px;
  width: 28px;
  height: 28px;
  padding: 0;
}

.media-hover-preview {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: min(300px, calc(100vw - 64px));
  overflow-wrap: anywhere;
}

.media-hover-preview > strong {
  font-size: 14px;
}

.media-hover-summary {
  display: -webkit-box;
  overflow: hidden;
  color: var(--ptd-text-secondary);
  line-height: 1.6;
  white-space: pre-line;
  -webkit-line-clamp: 4;
  -webkit-box-orient: vertical;
}

.media-hover-links {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.media-hover-links > .ant-btn {
  max-width: 100%;
  height: auto;
  min-height: 24px;
  white-space: normal;
  overflow-wrap: anywhere;
}
</style>

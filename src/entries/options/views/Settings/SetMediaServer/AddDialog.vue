<script setup lang="ts">
import { ref } from "vue";
import { useI18n } from "vue-i18n";
import { computedAsync } from "@vueuse/core";
import { nanoid } from "nanoid";
import {
  getMediaServerDefaultConfig,
  getMediaServerMetaData,
  entityList,
  getMediaServerIcon,
  type IMediaServerMetadata,
} from "@ptd/mediaServer";

import { useMetadataStore } from "@/options/stores/metadata.ts";
import { useRuntimeStore } from "@/options/stores/runtime.ts";
import type {
  IMediaServerMetadata as IMediaServerUserConfig,
  TDownloaderKey,
  TMediaServerKey,
} from "@/shared/types.ts";

import Editor from "./Editor.vue";

const showDialog = defineModel<boolean>();

const { t } = useI18n();
const metadataStore = useMetadataStore();
const runtimeStore = useRuntimeStore();

const currentStep = ref<0 | 1>(0);
const selectedMediaServerType = ref<TMediaServerKey | null>(null);
const storedMediaServerConfig = ref<Partial<IMediaServerUserConfig>>({});
const isMediaServerConfigValid = ref<boolean>(false);
const isSaving = ref(false);

function resetDialog() {
  currentStep.value = 0;
  selectedMediaServerType.value = null;
  storedMediaServerConfig.value = {};
  isMediaServerConfigValid.value = false;
}

interface MediaServerMetaData extends IMediaServerMetadata {
  type: TMediaServerKey;
}

const allMediaServerMetaData = computedAsync(async () => {
  const mediaServerMetaData: Record<TMediaServerKey, MediaServerMetaData> = {};
  for (const type of entityList) {
    mediaServerMetaData[type] = { type, ...(await getMediaServerMetaData(type)) } as MediaServerMetaData;
  }
  return mediaServerMetaData;
}, {});

async function updateStoredMediaServerConfigByDefault(e: TDownloaderKey) {
  storedMediaServerConfig.value = {
    ...(await getMediaServerDefaultConfig(e)),
    enabled: true,
    sortIndex: 100,
    id: nanoid(),
  };
}

async function saveStoredMediaServerConfig() {
  // F2-Medium-15：校验未通过不保存；写盘/实体验证失败要有提示，而不是把 promise 丢成 unhandled rejection。
  if (!isMediaServerConfigValid.value || isSaving.value) return;
  isSaving.value = true;
  try {
    await metadataStore.addMediaServer(storedMediaServerConfig.value as IMediaServerUserConfig);
    showDialog.value = false;
  } catch {
    runtimeStore.showSnackbar(t("common.saveFailed"), { color: "error" });
  } finally {
    isSaving.value = false;
  }
}
</script>

<template>
  <a-modal
    v-model:open="showDialog"
    :closable="!isSaving"
    :keyboard="!isSaving"
    :mask-closable="!isSaving"
    :title="t('SetMediaServer.add.title')"
    :width="800"
    :after-close="resetDialog"
  >
    <div v-if="currentStep === 0">
      <a-select
        v-model:value="selectedMediaServerType"
        :placeholder="t('SetDownloader.add.selectPlaceholder')"
        option-label-prop="children"
        show-search
        style="width: 100%"
        @change="(e: any) => updateStoredMediaServerConfigByDefault(e)"
      >
        <a-select-option
          v-for="mediaServer in Object.values(allMediaServerMetaData)"
          :key="mediaServer.type"
          :value="mediaServer.type"
        >
          <a-avatar :size="20" :src="getMediaServerIcon(mediaServer.type)" />
          {{ mediaServer.type }}
        </a-select-option>
      </a-select>
      <div style="margin-top: 4px">
        <a-typography-text type="secondary">
          {{ allMediaServerMetaData[selectedMediaServerType!]?.description ?? t("SetDownloader.add.NoneSelectNotice") }}
        </a-typography-text>
      </div>
    </div>
    <div v-if="currentStep === 1">
      <Editor
        v-if="storedMediaServerConfig.type"
        v-model="storedMediaServerConfig as IMediaServerUserConfig"
        @update:config-valid="(e: any) => (isMediaServerConfigValid = e)"
      />
    </div>

    <template #footer>
      <a-flex align="center" justify="flex-end" :gap="8">
        <a-button :disabled="isSaving" @click="showDialog = false">{{ t("common.dialog.cancel") }}</a-button>
        <a-button v-if="currentStep === 1" :disabled="isSaving" @click="currentStep--">{{
          t("common.dialog.prev")
        }}</a-button>
        <a-button
          v-if="currentStep === 0"
          :disabled="selectedMediaServerType == null"
          type="primary"
          @click="currentStep++"
        >
          {{ t("common.dialog.next") }}
        </a-button>
        <a-button
          v-if="currentStep === 1"
          :disabled="!isMediaServerConfigValid"
          :loading="isSaving"
          type="primary"
          @click="saveStoredMediaServerConfig"
        >
          {{ t("common.dialog.ok") }}
        </a-button>
      </a-flex>
    </template>
  </a-modal>
</template>

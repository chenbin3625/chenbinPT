<script setup lang="ts">
import { EyeInvisibleOutlined, EyeOutlined } from "@ant-design/icons-vue";
import { computedAsync } from "@vueuse/core";
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { getMediaServer, getMediaServerMetaData, IMediaServerMetadata } from "@ptd/mediaServer";

import type { IMediaServerMetadata as IMediaServerConfig } from "@/shared/types.ts";
import { formValidateRules, isInsecureAddress } from "@/options/utils.ts";

import ConnectCheckButton from "@/options/components/ConnectCheckButton.vue";

const { t } = useI18n();

const clientConfig = defineModel<IMediaServerConfig>();
const emits = defineEmits<{
  (e: "update:configValid", value: boolean): void;
}>();

const clientMeta = computedAsync<IMediaServerMetadata>(
  // clientConfig 在编辑对话框 after-enter 时才赋值，computedAsync 首次求值可能尚未就绪，需空值短路
  async () =>
    clientConfig.value?.type ? await getMediaServerMetaData(clientConfig.value.type) : ({} as IMediaServerMetadata),
  {} as IMediaServerMetadata,
);

function formatDurationMmSs(durationMs: number | undefined): string {
  const totalSeconds = Math.max(0, Math.floor((Number.isFinite(durationMs) ? Number(durationMs) : 0) / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

// V-9：原先复用 `SetDownloader.editor.*` 的文案，于是媒体服务器对话框会显示
// 「为这个**下载服务器**取个好记的名字」——术语与场景都不对。已补 `SetMediaServer.Editor.*` 专属文案。
const nameRules = [formValidateRules.require(t("SetMediaServer.Editor.nameTip"))];
const addressRules = [formValidateRules.url(t("SetMediaServer.Editor.addressTip"))];

function firstError(rules: ((v: unknown) => boolean | string)[], value: unknown): string | undefined {
  for (const rule of rules) {
    const result = rule(value);
    if (result !== true) return typeof result === "string" ? result : String(result);
  }
  return undefined;
}

const nameError = computed(() => firstError(nameRules, clientConfig.value?.name));
const addressError = computed(() => firstError(addressRules, clientConfig.value?.address));

function authFieldName(authField: string | { name: string }) {
  return typeof authField === "string" ? authField : authField.name;
}

// B-31：媒体服务器凭据（fnOS 的 password、emby/jellyfin/plex 的 apikey ...）默认掩码显示，
// 与 SetDownloader/Editor.vue 的密码框保持一致，可按字段切换明文。
const revealedAuthFields = ref<Set<string>>(new Set());

// 编辑对话框会复用同一个 Editor 实例：切换到另一个服务器时清除上一台的明文显示状态，
// 避免新服务器的凭据在一打开时就以明文渲染；同时为缺失 auth 的旧配置补齐对象，避免模板绑定抛 TypeError。
watch(
  clientConfig,
  (config) => {
    revealedAuthFields.value = new Set();
    if (config && !config.auth) {
      config.auth = {};
    }
  },
  { immediate: true, deep: false },
);

const SECRET_AUTH_FIELD_PATTERN = /passw|passwd|password|pwd|apikey|api[_-]?key|token|cookie|secret|access[_-]?code/i;

function isSecretAuthField(authField: string | { name: string }): boolean {
  return SECRET_AUTH_FIELD_PATTERN.test(authFieldName(authField));
}

/** 该字段当前是否以掩码显示 */
function isAuthFieldMasked(authField: string | { name: string }): boolean {
  // revealedAuthFields 是 ref：在 <script setup> 的普通函数体里不会自动解包（模板里才会）
  return isSecretAuthField(authField) && !revealedAuthFields.value.has(authFieldName(authField));
}

function toggleAuthFieldReveal(authField: string | { name: string }) {
  const name = authFieldName(authField);
  const next = new Set(revealedAuthFields.value);
  if (next.has(name)) {
    next.delete(name);
  } else {
    next.add(name);
  }
  revealedAuthFields.value = next;
}

function authFieldRules(authField: string | { name: string; required?: boolean }) {
  return typeof authField === "string" || authField.required ? [formValidateRules.require()] : [];
}

function authFieldError(authField: string | { name: string; required?: boolean }) {
  const name = authFieldName(authField);
  return firstError(authFieldRules(authField), clientConfig.value?.auth?.[name]);
}

// 与迁移前 PtdForm 广播的「表单是否合法」语义一致：任一字段的 rules 未通过即为不合法
const formValid = computed(() => {
  if (nameError.value || addressError.value) return false;
  return (clientMeta.value?.auth_field ?? []).every((authField) => !authFieldError(authField));
});

// F2-Medium-15 / Low-04：表单有效性持续驱动保存门禁；旧实现只在测试连接后 emit 且 `formValid && true` 恒真。
watch(
  formValid,
  (valid) => {
    emits("update:configValid", valid);
  },
  { immediate: true },
);

async function checkConnect() {
  if (formValid.value) {
    const client = await getMediaServer(clientConfig.value!);
    return await client.ping();
  }
  return false;
}
</script>

<template>
  <a-card class="ptd-editor-card">
    <a-form v-if="clientConfig" layout="vertical">
      <div>
        <a-row :gutter="16">
          <a-col :md="8" :xs="24">
            <a-form-item :label="t('common.type')">
              <a-input v-model:value="clientConfig.type" disabled />
            </a-form-item>
          </a-col>
          <a-col :md="8" :xs="24">
            <a-form-item :help="nameError" :label="t('SetDownloader.common.name')" required>
              <a-input
                v-model:value="clientConfig.name"
                :placeholder="t('SetDownloader.common.name')"
                :status="nameError ? 'error' : undefined"
              />
            </a-form-item>
          </a-col>
          <a-col :md="8" :xs="24">
            <a-form-item :label="t('SetDownloader.common.uid') + t('SetDownloader.editor.uidPlaceholder')">
              <a-input v-model:value="clientConfig.id" disabled />
            </a-form-item>
          </a-col>
        </a-row>
        <a-row>
          <a-col :span="24">
            <a-form-item :help="addressError" :label="t('SetDownloader.common.address')" required>
              <a-input v-model:value="clientConfig.address" :status="addressError ? 'error' : undefined" />
            </a-form-item>
            <!-- M-10：http:// 地址下 apikey / password 会明文传输，明确提示而不是静默拦截 -->
            <a-alert
              v-if="isInsecureAddress(clientConfig.address)"
              :message="t('common.insecureAddressWarning')"
              show-icon
              class="ptd-editor-alert"
              type="warning"
            />
          </a-col>
        </a-row>

        <a-row v-if="clientConfig.auth">
          <a-col class="ptd-editor-col-flush" :span="24">
            <a-typography-text strong>{{ t("SetMediaServer.Editor.authInfo") }}</a-typography-text>
          </a-col>
          <a-col v-for="authField in clientMeta!.auth_field" :key="authFieldName(authField)" :span="24">
            <a-form-item
              v-if="typeof authField === 'string'"
              :help="authFieldError(authField)"
              :label="authField"
              required
            >
              <a-input
                v-model:value="clientConfig.auth[authField]"
                :status="authFieldError(authField) ? 'error' : undefined"
                :type="isAuthFieldMasked(authField) ? 'password' : 'text'"
              >
                <template v-if="isSecretAuthField(authField)" #suffix>
                  <EyeOutlined
                    v-if="revealedAuthFields.has(authField)"
                    class="ptd-editor-secret-toggle"
                    @click="toggleAuthFieldReveal(authField)"
                  />
                  <EyeInvisibleOutlined
                    v-else
                    class="ptd-editor-secret-toggle"
                    @click="toggleAuthFieldReveal(authField)"
                  />
                </template>
              </a-input>
            </a-form-item>
            <a-form-item
              v-else
              :help="authFieldError(authField) ?? authField.message"
              :label="authField.name"
              :required="Boolean(authField.required)"
            >
              <a-input
                v-model:value="clientConfig.auth[authField.name]"
                :status="authFieldError(authField) ? 'error' : undefined"
                :type="isAuthFieldMasked(authField) ? 'password' : 'text'"
              >
                <template v-if="isSecretAuthField(authField)" #suffix>
                  <EyeOutlined
                    v-if="revealedAuthFields.has(authField.name)"
                    class="ptd-editor-secret-toggle"
                    @click="toggleAuthFieldReveal(authField)"
                  />
                  <EyeInvisibleOutlined
                    v-else
                    class="ptd-editor-secret-toggle"
                    @click="toggleAuthFieldReveal(authField)"
                  />
                </template>
              </a-input>
            </a-form-item>
          </a-col>
        </a-row>

        <a-row :gutter="16">
          <a-col :md="16" :xs="24">
            <a-form-item :label="t('SetDownloader.editor.timeout')" class="ptd-editor-form-item--tight">
              <a-flex align="center" :gap="8">
                <a-slider
                  v-model:value="clientConfig.timeout"
                  :max="10 * 60e3"
                  :min="0"
                  :step="1e3"
                  class="ptd-editor-grow"
                />
                <a-button type="text" @click="clientConfig.timeout = 60e3">
                  {{ formatDurationMmSs(clientConfig.timeout) }}
                </a-button>
              </a-flex>
            </a-form-item>
          </a-col>
          <a-col :md="8" :xs="24">
            <a-form-item :label="t('common.sortIndex')" :extra="t('SetMediaServer.Editor.sortIndexHint')">
              <a-input-number
                :value="clientConfig.sortIndex ?? 100"
                :min="0"
                :precision="0"
                @update:value="(value: number | string | null) => (clientConfig!.sortIndex = Number(value ?? 100))"
              />
            </a-form-item>
          </a-col>
        </a-row>

        <!-- 「测试连接」只负责连通性提示；保存门禁由上面的 formValid 持续驱动 -->
        <ConnectCheckButton :check-fn="checkConnect" :reset-timeout="3e3" />

        <a-alert v-if="clientMeta?.warning" show-icon type="warning">
          <template #message>
            <a-list size="small">
              <a-list-item v-for="data in clientMeta.warning" :key="data">● {{ data }}</a-list-item>
            </a-list>
          </template>
        </a-alert>
      </div>
    </a-form>
  </a-card>
</template>

<style lang="scss" scoped>
/* 媒体服务器编辑器里重复出现的静态行内样式；动态绑定保持原样。 */
.ptd-editor-card {
  margin-bottom: 20px;
}

.ptd-editor-alert {
  margin-bottom: 16px;
}

/* 「认证信息」标题行：去掉 a-col 默认的上下内边距，让标题紧贴上方表单 */
.ptd-editor-col-flush {
  padding-block: 0;
}

.ptd-editor-form-item--tight {
  padding-inline: 8px;
}

.ptd-editor-grow {
  flex: 1 1 auto;
}

/* 凭据字段的明密文切换图标 */
.ptd-editor-secret-toggle {
  cursor: pointer;
}
</style>

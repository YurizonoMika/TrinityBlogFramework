<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Copyright (C) 2026 YurizonoMika (https://github.com/YurizonoMika) -->

<script setup lang="ts">
import { computed, onUnmounted, reactive, ref } from 'vue'
import AppIcon from './AppIcon.vue'
import BaseDialog from './BaseDialog.vue'
import { api } from '@/lib/api'
import { formatBytes, formatDate } from '@/lib/format'
import { notify } from '@/stores/toast'

interface BackupJob {
  id: string
  status: 'packing' | 'ready' | 'error'
  phase: string
  progress: number
  processedFiles: number
  totalFiles: number
  processedBytes: number
  totalRawBytes: number
  estimatedZipBytes: number
  finalBytes: number
  filename: string
  error: string | null
}

interface BackupPreview {
  filename: string
  zipBytes: number
  backupVersion: number
  sdkVersion: string | null
  currentSdkVersion: string
  exportedAt: string | null
  site: {
    title: string
    subtitle: string
    hasLogo: boolean
    hasFavicon: boolean
  }
  counts: {
    users: number
    posts: number
    publishedPosts: number
    draftPosts: number
    moments: number
    cards: number
    notifications: number
    siteSettings: number
    userSettings: number
    themes: number
    plugins: number
    miniapps: number
    uploadFiles: number
    uploadBytes: number
    sharedPluginDataFiles: number
    otherDataFiles: number
    totalFiles: number
  }
  usersList: { username: string; displayName: string; role: string }[]
  themesList: { id: string; name: string; version: string }[]
  pluginsList: { id: string; name: string; version: string; type: string; ownerId: string | number | null }[]
  miniappsList: { id: string; name: string; version: string; type: string; ownerId: string | number | null }[]
  warnings: string[]
}

const emit = defineEmits<{ (e: 'restored', counts: Record<string, number>): void }>()

const exportModal = reactive<{
  open: boolean
  starting: boolean
  job: BackupJob | null
}>({
  open: false,
  starting: false,
  job: null,
})

const inspectProgress = reactive<{ active: boolean; value: number | null }>({
  active: false,
  value: null,
})
const inspecting = ref(false)
const importing = ref(false)
const importResult = ref<Record<string, number> | null>(null)

const previewModal = reactive<{
  open: boolean
  token: string
  preview: BackupPreview | null
}>({
  open: false,
  token: '',
  preview: null,
})

let pollTimer: number | null = null
let downloadTriggered = false

function stopPolling() {
  if (pollTimer !== null) {
    window.clearTimeout(pollTimer)
    pollTimer = null
  }
}

onUnmounted(() => {
  stopPolling()
})

const exportPercent = computed(() => {
  if (!exportModal.job) return 0
  return Math.max(0, Math.min(100, Math.round(exportModal.job.progress * 100)))
})

const downloadUrl = computed(() => {
  if (!exportModal.job) return ''
  return `/api/backup/jobs/${encodeURIComponent(exportModal.job.id)}/download`
})

function triggerBrowserDownload(url: string, filename: string) {
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  a.remove()
}

async function pollExportJob(jobId: string) {
  stopPolling()
  if (!exportModal.open) return
  try {
    const res = await api<{ job: BackupJob }>(`/backup/jobs/${encodeURIComponent(jobId)}`)
    if (!exportModal.open || exportModal.job?.id !== jobId) return
    exportModal.job = res.job

    if (res.job.status === 'packing') {
      pollTimer = window.setTimeout(() => pollExportJob(jobId), 300)
    } else if (res.job.status === 'ready') {
      if (!downloadTriggered) {
        downloadTriggered = true
        triggerBrowserDownload(downloadUrl.value, res.job.filename)
        notify('打包完成，已交由浏览器下载', 'success')
      }
    } else if (res.job.status === 'error') {
      notify(res.job.error || '备份打包失败', 'error')
    }
  } catch (e: any) {
    if (!exportModal.open) return
    if (exportModal.job) {
      exportModal.job = {
        ...exportModal.job,
        status: 'error',
        phase: '打包状态查询失败',
        error: e?.message || '网络异常',
      }
    }
    notify(e?.message || '备份状态查询失败', 'error')
  }
}

async function startExport() {
  if (exportModal.starting || exportModal.job?.status === 'packing') return
  stopPolling()
  downloadTriggered = false
  exportModal.open = true
  exportModal.starting = true
  exportModal.job = null

  try {
    const res = await api<{ job: BackupJob }>('/backup/jobs', { method: 'POST' })
    if (!exportModal.open) {
      api(`/backup/jobs/${encodeURIComponent(res.job.id)}`, { method: 'DELETE' }).catch(() => {})
      return
    }
    exportModal.job = res.job
    exportModal.starting = false
    if (res.job.status === 'ready') {
      downloadTriggered = true
      triggerBrowserDownload(downloadUrl.value, res.job.filename)
      notify('打包完成，已交由浏览器下载', 'success')
    } else if (res.job.status === 'packing') {
      pollTimer = window.setTimeout(() => pollExportJob(res.job.id), 250)
    }
  } catch (e: any) {
    exportModal.starting = false
    exportModal.open = false
    notify(e?.message || '发起备份失败', 'error')
  }
}

async function cancelExport() {
  stopPolling()
  const id = exportModal.job?.id
  exportModal.open = false
  exportModal.starting = false
  exportModal.job = null
  if (id) {
    api(`/backup/jobs/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {})
  }
}

function closeExportModal() {
  if (exportModal.job?.status === 'packing') return
  stopPolling()
  exportModal.open = false
  exportModal.starting = false
  exportModal.job = null
}

function showInspectProgress(val: number | null) {
  inspectProgress.active = true
  inspectProgress.value = val
}

function finishInspectProgress() {
  inspectProgress.value = 1
  window.setTimeout(() => {
    inspectProgress.active = false
    inspectProgress.value = null
  }, 450)
}

async function onSelectImportFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || inspecting.value || importing.value) return

  inspecting.value = true
  showInspectProgress(0)

  const form = new FormData()
  form.append('file', file)

  await new Promise<void>((resolve) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', '/api/backup/inspect')
    xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest')
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) showInspectProgress(ev.loaded / ev.total)
    }
    xhr.upload.onload = () => showInspectProgress(null)
    xhr.onload = () => {
      let data: any = null
      try {
        data = JSON.parse(xhr.responseText)
      } catch {
        data = null
      }
      if (xhr.status >= 200 && xhr.status < 300 && data?.token && data?.preview) {
        previewModal.token = data.token
        previewModal.preview = data.preview
        previewModal.open = true
      } else {
        notify(data?.error || `解析备份失败 (${xhr.status})`, 'error')
      }
      finishInspectProgress()
      inspecting.value = false
      resolve()
    }
    xhr.onerror = () => {
      notify('上传备份文件失败', 'error')
      inspectProgress.active = false
      inspectProgress.value = null
      inspecting.value = false
      resolve()
    }
    xhr.send(form)
  })
}

function cancelPreview() {
  if (importing.value) return
  const token = previewModal.token
  previewModal.open = false
  previewModal.token = ''
  previewModal.preview = null
  if (token) {
    api(`/backup/inspect/${encodeURIComponent(token)}`, { method: 'DELETE' }).catch(() => {})
  }
}

async function confirmImport() {
  if (!previewModal.token || importing.value) return
  importing.value = true
  try {
    const res = await api<{ ok: boolean; counts: Record<string, number> }>('/backup/import', {
      method: 'POST',
      body: { token: previewModal.token },
    })
    importResult.value = res.counts
    previewModal.open = false
    previewModal.token = ''
    previewModal.preview = null
    notify('全量数据导入成功', 'success')
    emit('restored', res.counts)
  } catch (e: any) {
    notify(e?.message || '导入失败', 'error')
  } finally {
    importing.value = false
  }
}

function roleLabel(role: string) {
  if (role === 'super') return '站长'
  if (role === 'admin') return '管理员'
  return '用户'
}
</script>

<template>
  <div>
    <h2 class="panel-title">备份与迁移</h2>
    <p class="md-muted panel-hint">
      全量导入或导出站点的全部数据与文件资源（ZIP 格式）
    </p>

    <div class="backup-block">
      <h3><AppIcon name="save" :size="18" />全量导出备份</h3>
      <p class="md-muted tiny">
        包含：站点设置、用户账户（含密码哈希）与用户设置、文章与动态、首页卡片、站内通知、已安装主题、插件与小程序及其数据、全部上传文件，以及其他站点数据。
      </p>
      <button
        class="btn btn-filled"
        :disabled="exportModal.starting || exportModal.job?.status === 'packing'"
        @click="startExport"
      >
        <AppIcon name="download" :size="17" />
        导出全量备份
      </button>
    </div>

    <div class="divider" />

    <div class="backup-block">
      <h3><AppIcon name="history" :size="18" />预览并导入备份</h3>
      <p class="md-muted tiny danger-text">
        选择备份文件后将先解析并展示备份详情，确认后才会<strong>覆盖</strong>当前站点的全部数据，且不可撤销。请提前做好当前备份。
      </p>

      <div
        class="backup-progress inspect-bar"
        :class="{ show: inspectProgress.active, indeterminate: inspectProgress.value === null }"
      >
        <div
          class="backup-progress-fill"
          :style="{ width: inspectProgress.value !== null ? `${Math.max(4, Math.round(inspectProgress.value * 100))}%` : '' }"
        />
      </div>

      <label class="btn btn-danger" :class="{ disabled: inspecting || importing }">
        <span v-if="inspecting" class="spinner" style="width: 15px; height: 15px" />
        <AppIcon v-else name="upload" :size="17" />
        {{ inspecting ? '正在解析备份…' : '选择备份文件导入' }}
        <input
          type="file"
          accept=".zip,application/zip"
          hidden
          :disabled="inspecting || importing"
          @change="onSelectImportFile"
        />
      </label>

      <div v-if="importResult" class="import-result">
        <div class="import-result-title">
          <AppIcon name="check" :size="16" />已全量导入站点数据
        </div>
        <div class="import-result-detail">
          用户 {{ importResult.users }} · 站点设置 {{ importResult.siteSettings }} · 用户设置 {{ importResult.userSettings }} ·
          文章 {{ importResult.posts }} · 动态 {{ importResult.moments }} · 卡片 {{ importResult.cards }} ·
          通知 {{ importResult.notifications || 0 }} · 上传文件 {{ importResult.files }} ·
          主题文件 {{ importResult.themeFiles || 0 }} · 插件及数据 {{ (importResult.userDataFiles || 0) + (importResult.pluginDataFiles || 0) + (importResult.plugins || 0) }} ·
          其他文件 {{ importResult.otherDataFiles || 0 }}
        </div>
      </div>
    </div>

    <!-- Export Progress Dialog -->
    <BaseDialog
      :open="exportModal.open"
      title="站点全量备份"
      :close-on-scrim="exportModal.job?.status !== 'packing'"
      :hide-close="exportModal.job?.status === 'packing'"
      @close="closeExportModal"
    >
      <div v-if="exportModal.starting || !exportModal.job" class="pack-box">
        <div class="pack-head">
          <span class="spinner" style="width: 18px; height: 18px" />
          <span>正在扫描站点数据与文件大小…</span>
        </div>
      </div>

      <div v-else class="pack-box">
        <div class="pack-meta-grid">
          <div class="pack-stat">
            <span class="pack-stat-label">预计备份包大小</span>
            <strong class="pack-stat-val">{{ formatBytes(exportModal.job.estimatedZipBytes) }}</strong>
          </div>
          <div class="pack-stat">
            <span class="pack-stat-label">{{ exportModal.job.status === 'ready' ? '实际生成大小' : '已处理文件' }}</span>
            <strong class="pack-stat-val">
              {{
                exportModal.job.status === 'ready'
                  ? formatBytes(exportModal.job.finalBytes)
                  : `${exportModal.job.processedFiles} / ${exportModal.job.totalFiles} 个`
              }}
            </strong>
          </div>
        </div>

        <div class="pack-phase-row">
          <span class="pack-phase">{{ exportModal.job.phase }}</span>
          <span class="pack-pct">{{ exportPercent }}%</span>
        </div>

        <div class="pack-track" role="progressbar" :aria-valuenow="exportPercent" aria-valuemin="0" aria-valuemax="100">
          <div
            class="pack-fill"
            :class="{
              ready: exportModal.job.status === 'ready',
              error: exportModal.job.status === 'error',
            }"
            :style="{ width: `${Math.max(3, exportPercent)}%` }"
          />
        </div>

        <p class="md-muted pack-sub">
          原始数据合计 {{ formatBytes(exportModal.job.totalRawBytes) }}
          <template v-if="exportModal.job.status === 'packing'">
            · 已读取 {{ formatBytes(exportModal.job.processedBytes) }}
          </template>
          <template v-else-if="exportModal.job.status === 'ready'">
            · 已交由浏览器下载管理器开始下载
          </template>
        </p>

        <div v-if="exportModal.job.status === 'error' && exportModal.job.error" class="pack-error">
          {{ exportModal.job.error }}
        </div>
      </div>

      <template #actions>
        <template v-if="exportModal.job?.status === 'packing'">
          <button class="btn btn-outlined" @click="cancelExport">取消打包</button>
        </template>
        <template v-else-if="exportModal.job?.status === 'ready'">
          <a class="btn btn-filled" :href="downloadUrl" :download="exportModal.job.filename">
            <AppIcon name="download" :size="17" />下载备份包
          </a>
          <button class="btn btn-outlined" @click="closeExportModal">关闭</button>
        </template>
        <template v-else-if="exportModal.job?.status === 'error'">
          <button class="btn btn-outlined" @click="closeExportModal">关闭</button>
        </template>
      </template>
    </BaseDialog>

    <!-- Import Preview Dialog -->
    <BaseDialog
      :open="previewModal.open"
      title="备份详情预览"
      :wide="true"
      :close-on-scrim="!importing"
      :hide-close="importing"
      @close="cancelPreview"
    >
      <div v-if="previewModal.preview" class="preview-body">
        <div class="preview-banner">
          <div class="preview-file">
            <strong>{{ previewModal.preview.filename }}</strong>
            <span class="md-muted">
              {{ formatBytes(previewModal.preview.zipBytes) }} · 格式 v{{ previewModal.preview.backupVersion }}
              <template v-if="previewModal.preview.sdkVersion">
                · SDK {{ previewModal.preview.sdkVersion }}
              </template>
            </span>
          </div>
          <div class="preview-site md-muted">
            <span>来源站点：{{ previewModal.preview.site.title || '未命名站点' }}</span>
            <span v-if="previewModal.preview.exportedAt">
              导出时间：{{ formatDate(previewModal.preview.exportedAt, true) }}
            </span>
          </div>
        </div>

        <div v-if="previewModal.preview.warnings.length" class="preview-warnings">
          <p v-for="(w, i) in previewModal.preview.warnings" :key="i">{{ w }}</p>
        </div>

        <div class="preview-grid">
          <div class="preview-cell">
            <span class="cell-label">站点设置</span>
            <strong>{{ previewModal.preview.counts.siteSettings }} 项</strong>
          </div>
          <div class="preview-cell">
            <span class="cell-label">用户 / 用户设置</span>
            <strong>{{ previewModal.preview.counts.users }} 人 / {{ previewModal.preview.counts.userSettings }} 项</strong>
          </div>
          <div class="preview-cell">
            <span class="cell-label">文章</span>
            <strong>
              {{ previewModal.preview.counts.posts }} 篇
              <small v-if="previewModal.preview.counts.draftPosts">
                ({{ previewModal.preview.counts.publishedPosts }} 公开 / {{ previewModal.preview.counts.draftPosts }} 草稿)
              </small>
            </strong>
          </div>
          <div class="preview-cell">
            <span class="cell-label">动态 / 卡片</span>
            <strong>{{ previewModal.preview.counts.moments }} 条 / {{ previewModal.preview.counts.cards }} 张</strong>
          </div>
          <div class="preview-cell">
            <span class="cell-label">站内通知</span>
            <strong>{{ previewModal.preview.counts.notifications }} 条</strong>
          </div>
          <div class="preview-cell">
            <span class="cell-label">主题</span>
            <strong>{{ previewModal.preview.counts.themes }} 套</strong>
          </div>
          <div class="preview-cell">
            <span class="cell-label">插件 / 小程序</span>
            <strong>{{ previewModal.preview.counts.plugins }} 个 / {{ previewModal.preview.counts.miniapps }} 个</strong>
          </div>
          <div class="preview-cell">
            <span class="cell-label">上传文件</span>
            <strong>
              {{ previewModal.preview.counts.uploadFiles }} 个
              <small>({{ formatBytes(previewModal.preview.counts.uploadBytes) }})</small>
            </strong>
          </div>
          <div class="preview-cell">
            <span class="cell-label">共享插件与其他数据</span>
            <strong>
              {{ previewModal.preview.counts.sharedPluginDataFiles + previewModal.preview.counts.otherDataFiles }} 个文件
            </strong>
          </div>
        </div>

        <div v-if="previewModal.preview.themesList.length" class="preview-group">
          <h4>包含主题（{{ previewModal.preview.themesList.length }}）</h4>
          <div class="chip-list">
            <span v-for="t in previewModal.preview.themesList" :key="t.id" class="chip">
              {{ t.name }} <small>{{ t.id }}{{ t.version ? ` v${t.version}` : '' }}</small>
            </span>
          </div>
        </div>

        <div v-if="previewModal.preview.pluginsList.length" class="preview-group">
          <h4>包含插件（{{ previewModal.preview.pluginsList.length }}）</h4>
          <div class="chip-list">
            <span v-for="p in previewModal.preview.pluginsList" :key="`${p.ownerId}-${p.id}`" class="chip">
              {{ p.name }} <small>{{ p.type === 'home-theme' ? '主屏幕主题 · ' : '' }}{{ p.id }}{{ p.version ? ` v${p.version}` : '' }}</small>
            </span>
          </div>
        </div>

        <div v-if="previewModal.preview.miniappsList.length" class="preview-group">
          <h4>包含小程序（{{ previewModal.preview.miniappsList.length }}）</h4>
          <div class="chip-list">
            <span v-for="m in previewModal.preview.miniappsList" :key="`${m.ownerId}-${m.id}`" class="chip">
              {{ m.name }} <small>{{ m.id }}{{ m.version ? ` v${m.version}` : '' }}</small>
            </span>
          </div>
        </div>

        <div v-if="previewModal.preview.usersList.length" class="preview-group">
          <h4>包含账户（{{ previewModal.preview.counts.users }}）</h4>
          <div class="chip-list">
            <span v-for="u in previewModal.preview.usersList" :key="u.username" class="chip">
              {{ u.displayName || u.username }} <small>@{{ u.username }} · {{ roleLabel(u.role) }}</small>
            </span>
          </div>
        </div>

        <div class="preview-danger-note">
          确认导入后将<strong>清空并覆盖</strong>当前站点的全部数据与资源文件（包含设置、账户、文章、动态、卡片、通知、主题、插件、小程序及上传文件），此操作不可撤销。
        </div>
      </div>

      <template #actions>
        <button class="btn btn-outlined" :disabled="importing" @click="cancelPreview">取消</button>
        <button class="btn btn-danger" :disabled="importing" @click="confirmImport">
          <span v-if="importing" class="spinner" style="width: 15px; height: 15px" />
          {{ importing ? '正在恢复站点数据…' : '确认导入并覆盖' }}
        </button>
      </template>
    </BaseDialog>
  </div>
</template>

<style scoped>
.backup-block {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
}
.backup-block h3 {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 1rem;
  font-weight: 700;
}
.backup-block .tiny {
  font-size: 0.8rem;
  max-width: 64ch;
}
.danger-text strong {
  color: var(--md-error);
}
.inspect-bar {
  width: 100%;
  margin: 2px 0;
}
.inspect-bar:not(.show) {
  display: none;
}
.backup-progress {
  height: 4px;
  border-radius: var(--md-shape-full);
  background: var(--md-surface-container-highest);
  overflow: hidden;
}
.backup-progress-fill {
  height: 100%;
  width: 0;
  border-radius: var(--md-shape-full);
  background: var(--md-primary);
  transition: width 0.2s var(--md-ease-standard);
}
.backup-progress.indeterminate .backup-progress-fill {
  width: 40%;
  animation: backup-indet 1.1s var(--md-ease-standard) infinite;
}
@keyframes backup-indet {
  0% { transform: translateX(-120%); }
  100% { transform: translateX(320%); }
}
label.btn.disabled {
  opacity: 0.6;
  pointer-events: none;
}
.import-result {
  margin-top: 4px;
  padding: 12px 14px;
  border-radius: var(--md-shape-lg);
  background: var(--md-success-container);
  color: var(--md-on-success-container);
  font-size: 0.82rem;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.import-result-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 700;
}
.import-result-detail {
  line-height: 1.5;
  opacity: 0.92;
}
.pack-box {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: min(360px, 75vw);
}
.pack-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 0;
  font-size: 0.92rem;
}
.pack-meta-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.pack-stat {
  padding: 10px 12px;
  border-radius: var(--md-shape-lg);
  background: var(--md-surface-container-low);
  border: 1px solid var(--md-outline-variant);
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.pack-stat-label {
  font-size: 0.74rem;
  color: var(--md-on-surface-variant);
}
.pack-stat-val {
  font-size: 1rem;
  font-weight: 700;
}
.pack-phase-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 0.85rem;
}
.pack-pct {
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.pack-track {
  height: 8px;
  border-radius: var(--md-shape-full);
  background: var(--md-surface-container-highest);
  overflow: hidden;
}
.pack-fill {
  height: 100%;
  border-radius: var(--md-shape-full);
  background: var(--md-primary);
  transition: width 0.25s var(--md-ease-standard);
}
.pack-fill.ready {
  background: var(--md-success, #2e7d32);
}
.pack-fill.error {
  background: var(--md-error);
}
.pack-sub {
  font-size: 0.78rem;
  margin: 0;
}
.pack-error {
  padding: 10px 12px;
  border-radius: var(--md-shape-md);
  background: var(--md-error-container);
  color: var(--md-on-error-container);
  font-size: 0.82rem;
}
.preview-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.preview-banner {
  padding: 12px 14px;
  border-radius: var(--md-shape-lg);
  background: var(--md-surface-container-low);
  border: 1px solid var(--md-outline-variant);
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.preview-file {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  font-size: 0.92rem;
}
.preview-file span,
.preview-site {
  font-size: 0.78rem;
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}
.preview-warnings {
  padding: 10px 12px;
  border-radius: var(--md-shape-md);
  background: var(--md-tertiary-container, var(--md-surface-container-high));
  color: var(--md-on-tertiary-container, var(--md-on-surface));
  font-size: 0.8rem;
}
.preview-warnings p {
  margin: 0;
}
.preview-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
  gap: 8px;
}
.preview-cell {
  padding: 10px 12px;
  border-radius: var(--md-shape-md);
  background: var(--md-surface-container-low);
  border: 1px solid var(--md-outline-variant);
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.preview-cell .cell-label {
  font-size: 0.73rem;
  color: var(--md-on-surface-variant);
}
.preview-cell strong {
  font-size: 0.9rem;
}
.preview-cell small {
  font-weight: 500;
  color: var(--md-on-surface-variant);
}
.preview-group h4 {
  font-size: 0.8rem;
  font-weight: 700;
  color: var(--md-on-surface-variant);
  margin: 0 0 6px;
}
.chip-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.chip {
  display: inline-flex;
  align-items: baseline;
  gap: 5px;
  padding: 4px 10px;
  border-radius: var(--md-shape-full);
  background: var(--md-surface-container);
  border: 1px solid var(--md-outline-variant);
  font-size: 0.78rem;
}
.chip small {
  color: var(--md-on-surface-variant);
  font-size: 0.72rem;
}
.preview-danger-note {
  padding: 10px 12px;
  border-radius: var(--md-shape-md);
  background: var(--md-error-container);
  color: var(--md-on-error-container);
  font-size: 0.8rem;
  line-height: 1.5;
}
</style>

// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 YurizonoMika (https://github.com/YurizonoMika)

export interface UserPermissions {
  post?: boolean
  moment?: boolean
  plugins?: boolean
}

export interface User {
  id: number
  username: string
  display_name: string
  email: string
  avatar: string
  bio: string
  role: 'super' | 'admin' | 'user'
  permissions: UserPermissions
  pluginPermissions: string[]
  created_at: string
}

export interface Post {
  id: number
  title: string
  slug: string
  summary: string
  content: string
  cover: string
  tags: string[]
  category?: string
  status: 'published' | 'hidden' | 'draft'
  author_id: number | null
  author_name?: string
  author_username?: string
  author_avatar?: string
  views: number
  created_at: string
  updated_at: string
}

export interface Moment {
  id: number
  content: string
  images: string[]
  author_id: number | null
  created_at: string
  updated_at: string
}

export type CardType =
  | 'profile'
  | 'activity'
  | 'posts'
  | 'markdown'
  | 'links'
  | 'plugin'
  | 'plugin-widget'

export interface PluginPage {
  id: string
  title: string
  icon?: string
}
export interface PluginOverlay {
  id: string
  pages: string[]
}
export interface PluginTopbar {
  id: string
  title: string
}
export interface PluginEditorTool {
  id: string
  label: string
  icon: string
}

export interface PluginApiEndpoint {
  name: string
  path: string
  methods: string[]
  auth: 'public' | 'owner' | 'admin' | 'token'
  cors: boolean
}

/** A plugin with `type: "miniapp"` is a launchable mini program. */
export type PluginType = 'plugin' | 'miniapp' | 'home-theme'
export interface MiniappMeta {
  /** Material icon name, or a bundled asset path (contains '/' or '.') */
  icon: string
  /** optional #rrggbb accent for the card icon tile */
  accent: string
  summary: string
  launch: 'card' | 'fullscreen' | 'both'
  /** app requests browser-fullscreen support (shell title bar toggle) */
  fullscreen?: boolean
  /** shell body layout: padded (default) or edge-to-edge bleed for canvases */
  layout?: 'padded' | 'bleed'
}

export interface RuntimePlugin {
  id: string
  visitor?: boolean
  description?: string
  owner?: string
  name: string
  version: string
  rev: string
  hasUi: boolean
  hasJs: boolean
  assetBase: string
  type?: PluginType
  hasHomeScript?: boolean
  miniapp?: MiniappMeta | null
  capabilities: Record<string, boolean>
  pages: PluginPage[]
  widgets: PluginPage[]
  overlays: PluginOverlay[]
  topbars: PluginTopbar[]
  footer: PluginPage[]
  postModules: PluginPage[]
  editorTools: PluginEditorTool[]
  settings: PluginSettingsPanel[]
  notificationSettings: PluginNotificationSetting[]
  notifications: boolean
  api: PluginApiEndpoint[]
  cardSources: { id: string }[]
}

export interface PluginSettingsPanel {
  id: string
  title: string
  icon?: string
  adminOnly?: boolean
}

export interface PluginNotificationSetting {
  id: string
  title: string
  icon: string
}

export interface InstalledPlugin {
  id: string
  owner?: string
  name: string
  version: string
  description: string
  author: string
  type?: PluginType
  hasHomeScript?: boolean
  miniapp?: MiniappMeta | null
  capabilities: Record<string, boolean>
  requestedPermissions: string[]
  api: PluginApiEndpoint[]
  hasUi: boolean
  hasSources: boolean
  hasApp: boolean
  enabled: boolean
  visitor: boolean
  locked?: boolean
  permissions: string[]
  token?: string
  loaded: boolean
  error: string | null
  widgets: PluginPage[]
  pages: PluginPage[]
  postModules: PluginPage[]
  editorTools: PluginEditorTool[]
  overlays: PluginOverlay[]
  topbars: PluginTopbar[]
  notificationSettings: PluginNotificationSetting[]
  notifications: boolean
  cardSources: { id: string }[]
}
export interface Card {
  id: string
  user_id?: number
  type: CardType
  title: string
  config: Record<string, any>
  position: number
  width: 'half' | 'full'
  visible: boolean
}

export interface SiteSettings {
  title?: string
  subtitle?: string
  description?: string
  accent?: string
  footer?: string
  icon?: string
  banner?: string
  themeMode?: 'preset' | 'dynamic'
  themeSource?: 'icon' | 'banner' | 'custom'
  themeSeed?: string
  themeSeedColor?: string
}

export interface ThemeOption {
  id: string
  label: string
  type: 'color' | 'text' | 'select' | 'boolean' | 'image'
  default: unknown
  options?: string[]
  whenSet?: Record<string, string>
  contrast?: boolean
}

export interface ThemeScheme {
  id: string
  label: string
  color: string
  vars: Record<string, string>
}

export interface Theme {
  id: string
  name: string
  version: string
  author: string
  description: string
  preview?: string
  minSdkVersion?: string
  options?: ThemeOption[]
  schemes?: ThemeScheme[]
}

export interface HomepageSettings {
  homeThemeId?: string
  banner?: string
  subtitle?: string
  description?: string
}

export interface Integrations {
  github?: { username?: string; token?: string }
  steam?: { steamId?: string; apiKey?: string }
  nintendo?: {
    friendCode?: string
    games?: { name: string; playtime?: string }[]
    zncaApiUrl?: string
    clientId?: string
    clientSecret?: string
    provider?: 'auto' | 'imink' | 'flapg'
    remoteConfig?: boolean
    configUrl?: string
  }
}

export interface LinkItem {
  label: string
  url: string
  icon?: string
}

export interface ProfileTag {
  label: string
  icon?: string
}

export interface PublicProfile {
  id?: number
  display_name: string
  username: string
  avatar: string
  bio: string
  email: string
  role?: 'admin' | 'user'
  links: LinkItem[]
  tags: ProfileTag[]
}

export interface ActivityGithub {
  configured: boolean
  ok?: boolean
  username?: string
  avatar?: string
  name?: string
  bio?: string
  repos?: number
  followers?: number
  following?: number
  events?: { id: string; type: string; repo: string; createdAt: string; action: string }[]
  latestCommit?: {
    repo: string
    sha: string
    fullSha: string
    message: string
    url: string
    branch: string
    date: string
    count: number
  } | null
  error?: string
}

export interface SteamGame {
  appid: number
  name: string
  playtime: number
  total: number
  icon: string
}

export interface ActivitySteam {
  configured: boolean
  ok?: boolean
  steamId?: string
  player?: { name: string; avatar: string; state: number } | null
  games?: SteamGame[]
  error?: string
}

export type NsoPresenceState = 'OFFLINE' | 'INACTIVE' | 'ONLINE' | 'PLAYING'

export interface NsoGame {
  name: string
  imageUri: string
  shopUri: string
  totalPlayTime: number
}

export interface NsoFriend {
  nsaId: string
  name: string
  imageUri: string
  isFavoriteFriend: boolean
  state: NsoPresenceState
  updatedAt: number
  game: NsoGame | null
}

export interface NsoUser {
  nsaId: string
  name: string
  imageUri: string
  friendCode: string
  membershipActive: boolean
}

export interface NsoNowPlaying {
  source: 'self' | 'friend'
  game: NsoGame
  user: string
}

export interface ActivityNintendo {
  configured: boolean
  ok?: boolean
  linked?: boolean
  degraded?: boolean
  user?: NsoUser | null
  friendCode?: string
  recent?: NsoGame | null
  recentGames?: NsoGame[]
  nowPlaying?: NsoNowPlaying | null
  games?: { name: string; playtime?: string }[]
  note?: string
  error?: string
  errorCode?: 'reauth' | 'fgen' | 'clientsetup' | 'update' | 'error' | string
}

export interface ActivityResponse {
  activity: {
    github?: ActivityGithub
    steam?: ActivitySteam
    nintendo?: ActivityNintendo
  }
  fetchedAt: string
}

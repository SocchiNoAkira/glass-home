import { GRID_BREAKPOINTS, isValidConstrainedLayout, type GridColumns, type LayoutItem } from '@/src/domain/grid/model';
import { validateShortcut } from '@/src/domain/shortcuts/shortcut';
import { validateSearchTemplate } from '@/src/domain/search/search';
import { normalizeWorkspace } from './migration';
import {
  BUILTIN_WIDGET_IDS,
  WIDGET_NAMESPACE_QUOTA_BYTES,
  WORKSPACE_SCHEMA_VERSION,
  type Workspace,
  type WorkspaceBackup,
} from './model';

/**
 * Hand-written runtime validation.
 *
 * Keeping this dependency-free is deliberate: the schema runs on every new-tab
 * load, so a general-purpose validation library was the largest non-React cost
 * in the startup bundle. These checks preserve the previous shape, bounds and
 * strictness rules without shipping a parser the extension never needs.
 */

export const MAX_BACKUP_BYTES = 12 * 1024 * 1024;
export const MAX_ASSET_BYTES = 4 * 1024 * 1024;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const BASE64 = /^[a-z\d+/]*={0,2}$/i;

function fail(message: string): never {
  throw new Error(message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function object(value: unknown, required: readonly string[], optional: readonly string[], path: string): Record<string, unknown> {
  if (!isRecord(value)) fail(`${path} 必须是对象。`);
  for (const key of required) {
    if (!(key in value)) fail(`${path}.${key} 不能为空。`);
  }
  const allowed = new Set([...required, ...optional]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) fail(`${path}.${key} 不是允许的字段。`);
  }
  return value;
}

function string(value: unknown, min: number, max: number, path: string): string {
  if (typeof value !== 'string' || value.length < min || value.length > max) {
    fail(`${path} 必须是 ${min}-${max} 个字符的字符串。`);
  }
  return value;
}

function nullableString(value: unknown, max: number, path: string): string | null {
  if (value === null) return null;
  return string(value, 0, max, path);
}

function number(value: unknown, min: number, max: number, path: string, integer = true): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || (integer && !Number.isInteger(value)) || value < min || value > max) {
    fail(`${path} 必须是 ${min}-${max} 的数字。`);
  }
  return value;
}

function boolean(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') fail(`${path} 必须是布尔值。`);
  return value;
}

function oneOf<T extends string | number>(value: unknown, options: readonly T[], path: string): T {
  if ((typeof value !== 'string' && typeof value !== 'number') || !options.includes(value as T)) fail(`${path} 的取值无效。`);
  return value as T;
}

function array(value: unknown, max: number, path: string): readonly unknown[] {
  if (!Array.isArray(value) || value.length > max) fail(`${path} 必须是数组且不能超过 ${max} 项。`);
  return value;
}

function isoDate(value: unknown, path: string): string {
  const text = string(value, 20, 40, path);
  if (!ISO_DATE.test(text) || !Number.isFinite(Date.parse(text))) fail(`${path} 不是有效的时间。`);
  return text;
}

function recordOfStrings(value: unknown, path: string): Record<string, unknown> {
  if (!isRecord(value)) fail(`${path} 必须是对象。`);
  for (const [key, entry] of Object.entries(value)) {
    string(key, 1, 200, `${path} 的键`);
    void entry;
  }
  return value;
}

function parseLayoutItem(value: unknown, path: string): LayoutItem {
  const raw = object(value,
    ['instanceId', 'kind', 'breakpoint', 'locked', 'order', 'x', 'y', 'w', 'h'],
    ['groupId'], path);
  return {
    instanceId: string(raw.instanceId, 1, 160, `${path}.instanceId`),
    kind: oneOf(raw.kind, ['shortcut', 'widget'], `${path}.kind`),
    breakpoint: oneOf(raw.breakpoint, GRID_BREAKPOINTS, `${path}.breakpoint`),
    locked: boolean(raw.locked, `${path}.locked`),
    order: number(raw.order, 0, Number.MAX_SAFE_INTEGER, `${path}.order`),
    ...(raw.groupId === undefined ? {} : { groupId: string(raw.groupId, 0, 100, `${path}.groupId`) }),
    x: number(raw.x, 0, 1000, `${path}.x`),
    y: number(raw.y, 0, 10000, `${path}.y`),
    w: number(raw.w, 1, 16, `${path}.w`),
    h: number(raw.h, 1, 8, `${path}.h`),
  };
}

function parseShortcut(value: unknown, path: string): Workspace['shortcuts'][number] {
  const raw = object(value,
    ['id', 'title', 'url', 'icon', 'openTarget', 'accentColor', 'createdAt', 'updatedAt'],
    ['iconAssetId'], path);
  const accentColor = string(raw.accentColor, 7, 7, `${path}.accentColor`);
  if (!HEX_COLOR.test(accentColor)) fail(`${path}.accentColor 必须是十六进制颜色。`);
  return {
    id: string(raw.id, 1, 160, `${path}.id`),
    title: string(raw.title, 1, 40, `${path}.title`),
    url: string(raw.url, 0, 2048, `${path}.url`),
    icon: string(raw.icon, 0, 24, `${path}.icon`),
    ...(raw.iconAssetId === undefined ? {} : { iconAssetId: string(raw.iconAssetId, 1, 160, `${path}.iconAssetId`) }),
    openTarget: oneOf(raw.openTarget, ['current', 'new'], `${path}.openTarget`),
    accentColor,
    createdAt: isoDate(raw.createdAt, `${path}.createdAt`),
    updatedAt: isoDate(raw.updatedAt, `${path}.updatedAt`),
  };
}

function parseWidgetInstance(value: unknown, path: string): Workspace['widgets'][number] {
  const raw = object(value,
    ['instanceId', 'widgetId', 'widgetVersion', 'enabled', 'settings', 'grantedPermissions', 'storageNamespace'],
    ['lastRefreshAt', 'errorState'], path);
  return {
    instanceId: string(raw.instanceId, 1, 160, `${path}.instanceId`),
    widgetId: string(raw.widgetId, 1, 160, `${path}.widgetId`),
    widgetVersion: string(raw.widgetVersion, 1, 40, `${path}.widgetVersion`),
    enabled: boolean(raw.enabled, `${path}.enabled`),
    settings: recordOfStrings(raw.settings, `${path}.settings`),
    grantedPermissions: array(raw.grantedPermissions, 30, `${path}.grantedPermissions`).map(
      (item, index) => string(item, 0, 100, `${path}.grantedPermissions[${index}]`),
    ),
    storageNamespace: string(raw.storageNamespace, 1, 200, `${path}.storageNamespace`),
    ...(raw.lastRefreshAt === undefined ? {} : { lastRefreshAt: isoDate(raw.lastRefreshAt, `${path}.lastRefreshAt`) }),
    ...(raw.errorState === undefined ? {} : { errorState: string(raw.errorState, 0, 200, `${path}.errorState`) }),
  };
}

function parseSettings(value: unknown, path: string): Workspace['settings'] {
  const raw = object(value, [
    'theme', 'materialQuality', 'reducedMotion', 'searchEngine', 'customSearchTemplate',
    'openTarget', 'timeFormat', 'timeZone', 'showSeconds', 'showDate', 'showWeekday',
    'calendarMode', 'weekStartsOn', 'wallpaperGradient', 'wallpaperAssetId',
    'wallpaperBlur', 'wallpaperOverlay',
  ], [], path);
  return {
    theme: oneOf(raw.theme, ['system', 'light', 'dark'], `${path}.theme`),
    materialQuality: oneOf(raw.materialQuality, ['high', 'balanced', 'low', 'off'], `${path}.materialQuality`),
    reducedMotion: boolean(raw.reducedMotion, `${path}.reducedMotion`),
    searchEngine: oneOf(raw.searchEngine, ['google', 'bing', 'baidu', 'duckduckgo', 'custom'], `${path}.searchEngine`),
    customSearchTemplate: string(raw.customSearchTemplate, 0, 2048, `${path}.customSearchTemplate`),
    openTarget: oneOf(raw.openTarget, ['current', 'new'], `${path}.openTarget`),
    timeFormat: oneOf(raw.timeFormat, ['system', '12h', '24h'], `${path}.timeFormat`),
    timeZone: string(raw.timeZone, 0, 100, `${path}.timeZone`),
    showSeconds: boolean(raw.showSeconds, `${path}.showSeconds`),
    showDate: boolean(raw.showDate, `${path}.showDate`),
    showWeekday: boolean(raw.showWeekday, `${path}.showWeekday`),
    calendarMode: oneOf(raw.calendarMode, ['compact', 'month'], `${path}.calendarMode`),
    weekStartsOn: oneOf(raw.weekStartsOn, [0, 1] as const, `${path}.weekStartsOn`),
    wallpaperGradient: oneOf(raw.wallpaperGradient, ['dawn', 'dusk', 'sage'], `${path}.wallpaperGradient`),
    wallpaperAssetId: nullableString(raw.wallpaperAssetId, 160, `${path}.wallpaperAssetId`),
    wallpaperBlur: number(raw.wallpaperBlur, 0, 30, `${path}.wallpaperBlur`),
    wallpaperOverlay: number(raw.wallpaperOverlay, 0, 70, `${path}.wallpaperOverlay`),
  };
}

function parseWorkspace(value: unknown): Workspace {
  const raw = object(value, [
    'schemaVersion', 'workspaceId', 'revision', 'createdAt', 'updatedAt',
    'settings', 'layouts', 'shortcuts', 'widgets', 'installedWidgets',
  ], [], 'workspace');
  if (raw.schemaVersion !== WORKSPACE_SCHEMA_VERSION) fail('workspace.schemaVersion 不匹配。');
  const layoutsRaw = object(raw.layouts, ['16', '12', '8', '5'], [], 'workspace.layouts');
  const layouts = Object.fromEntries(GRID_BREAKPOINTS.map((columns) => [
    columns,
    array(layoutsRaw[columns], 300, `workspace.layouts.${columns}`).map(
      (item, index) => parseLayoutItem(item, `workspace.layouts.${columns}[${index}]`),
    ),
  ])) as unknown as Workspace['layouts'];

  return {
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    workspaceId: string(raw.workspaceId, 1, 160, 'workspace.workspaceId'),
    revision: number(raw.revision, 0, Number.MAX_SAFE_INTEGER, 'workspace.revision'),
    createdAt: isoDate(raw.createdAt, 'workspace.createdAt'),
    updatedAt: isoDate(raw.updatedAt, 'workspace.updatedAt'),
    settings: parseSettings(raw.settings, 'workspace.settings'),
    layouts,
    shortcuts: array(raw.shortcuts, 200, 'workspace.shortcuts').map(
      (item, index) => parseShortcut(item, `workspace.shortcuts[${index}]`),
    ),
    widgets: array(raw.widgets, 100, 'workspace.widgets').map(
      (item, index) => parseWidgetInstance(item, `workspace.widgets[${index}]`),
    ),
    installedWidgets: array(raw.installedWidgets, 100, 'workspace.installedWidgets').map((item, index) => {
      const entry = object(item, ['widgetId', 'version'], [], `workspace.installedWidgets[${index}]`);
      return {
        widgetId: string(entry.widgetId, 0, 160, `workspace.installedWidgets[${index}].widgetId`),
        version: string(entry.version, 0, 40, `workspace.installedWidgets[${index}].version`),
      };
    }),
  };
}

function parseBackup(value: unknown): WorkspaceBackup {
  const raw = object(value, ['format', 'version', 'exportedAt', 'workspace', 'assets'], ['widgetData'], 'backup');
  if (raw.format !== 'glass-home-backup') fail('备份格式无效。');
  if (raw.version !== 1) fail('备份版本无效。');
  return {
    format: 'glass-home-backup',
    version: 1,
    exportedAt: isoDate(raw.exportedAt, 'backup.exportedAt'),
    workspace: parseWorkspace(raw.workspace),
    assets: array(raw.assets, 210, 'backup.assets').map((item, index) => {
      const asset = object(item, ['id', 'mimeType', 'dataUrl'], [], `backup.assets[${index}]`);
      return {
        id: string(asset.id, 1, 160, `backup.assets[${index}].id`),
        mimeType: oneOf(asset.mimeType, ['image/png', 'image/jpeg', 'image/webp'], `backup.assets[${index}].mimeType`),
        dataUrl: string(asset.dataUrl, 0, 6 * 1024 * 1024, `backup.assets[${index}].dataUrl`),
      };
    }),
    ...(raw.widgetData === undefined ? {} : {
      widgetData: array(raw.widgetData, 1000, 'backup.widgetData').map((item, index) => {
        const record = object(item, ['namespace', 'key', 'payload', 'updatedAt'], [], `backup.widgetData[${index}]`);
        return {
          namespace: string(record.namespace, 1, 200, `backup.widgetData[${index}].namespace`),
          key: string(record.key, 1, 400, `backup.widgetData[${index}].key`),
          payload: string(record.payload, 2, WIDGET_NAMESPACE_QUOTA_BYTES, `backup.widgetData[${index}].payload`),
          updatedAt: isoDate(record.updatedAt, `backup.widgetData[${index}].updatedAt`),
        };
      }),
    }),
  };
}

function isValidTimeZone(value: string): boolean {
  if (value === 'system') return true;
  try { new Intl.DateTimeFormat('zh-CN', { timeZone: value }).format(); return true; } catch { return false; }
}

function unique(values: readonly string[]): boolean {
  return new Set(values).size === values.length;
}

export function validateWorkspace(value: unknown): Workspace {
  const candidate = parseWorkspace(value);
  const shortcutIds = candidate.shortcuts.map((item) => item.id);
  const widgetIds = candidate.widgets.map((item) => item.instanceId);
  if (!unique(shortcutIds) || !unique(widgetIds)) throw new Error('实例 ID 不能重复。');
  if (shortcutIds.some((id) => widgetIds.includes(id))) throw new Error('快捷方式与组件不能使用相同实例 ID。');
  for (const item of candidate.shortcuts) {
    const error = validateShortcut(item.title, item.url);
    if (error) throw new Error(error);
  }
  if (!isValidTimeZone(candidate.settings.timeZone)) throw new Error('时区设置无效。');
  if (candidate.settings.searchEngine === 'custom') {
    const error = validateSearchTemplate(candidate.settings.customSearchTemplate);
    if (error) throw new Error(error);
  }
  const expectedIds = [...shortcutIds, ...widgetIds];
  for (const widget of candidate.widgets) {
    if (!BUILTIN_WIDGET_IDS.includes(widget.widgetId as (typeof BUILTIN_WIDGET_IDS)[number])) {
      throw new Error('此版本只能导入已支持的内置组件，不能导入可执行第三方组件。');
    }
    if (!candidate.installedWidgets.some((declared) => declared.widgetId === widget.widgetId)) {
      throw new Error(`缺少内置组件声明：${widget.widgetId}`);
    }
  }
  if (!unique(candidate.widgets.map((widget) => widget.storageNamespace))) {
    throw new Error('组件数据命名空间不能重复。');
  }
  for (const breakpoint of GRID_BREAKPOINTS) {
    const items = candidate.layouts[breakpoint];
    const ids = items.map((item) => item.instanceId);
    if (!isValidConstrainedLayout(items, breakpoint)) throw new Error(`${breakpoint} 列布局或尺寸不合法。`);
    if (ids.length !== expectedIds.length || !expectedIds.every((id) => ids.includes(id))) {
      throw new Error(`${breakpoint} 列布局与实例数据不完整。`);
    }
    for (const item of items) {
      const correctKind = shortcutIds.includes(item.instanceId) ? 'shortcut' : 'widget';
      if (item.kind !== correctKind) throw new Error('布局对象类型与实例不匹配。');
    }
  }
  return candidate;
}

export function validateBackup(value: unknown): WorkspaceBackup {
  const normalised = isRecord(value) && 'workspace' in value
    ? normalizeWorkspace(value.workspace, WORKSPACE_SCHEMA_VERSION)
    : undefined;
  const candidate = parseBackup(normalised?.ok && normalised.migrated
    ? { ...(value as Record<string, unknown>), workspace: normalised.workspace }
    : value);
  validateWorkspace(candidate.workspace);
  const referenced = new Set([
    candidate.workspace.settings.wallpaperAssetId,
    ...candidate.workspace.shortcuts.map((shortcut) => shortcut.iconAssetId),
  ].filter((id): id is string => Boolean(id)));
  const ids = candidate.assets.map((asset) => asset.id);
  if (!unique(ids)) throw new Error('备份中的资源 ID 不能重复。');
  if (!ids.every((id) => referenced.has(id)) || !referenced.isSubsetOf(new Set(ids))) {
    throw new Error('备份图片与 Workspace 引用不一致，请重新导出。');
  }
  for (const asset of candidate.assets) {
    const prefix = `data:${asset.mimeType};base64,`;
    if (!asset.dataUrl.startsWith(prefix)) throw new Error('图片资源编码或类型不匹配。');
    const base64 = asset.dataUrl.slice(prefix.length);
    if (!BASE64.test(base64) || base64.length % 4 !== 0) throw new Error('图片资源不是有效的 Base64。');
    if (Math.floor(base64.length * 3 / 4) > MAX_ASSET_BYTES) throw new Error('单张图片不能超过 4MB。');
  }
  return {
    ...candidate,
    ...(candidate.widgetData === undefined ? {} : { widgetData: validateWidgetData(candidate.workspace, candidate.widgetData) }),
  };
}

function validateWidgetData(
  workspace: Workspace,
  widgetData: WorkspaceBackup['widgetData'],
): NonNullable<WorkspaceBackup['widgetData']> {
  if (!widgetData?.length) return [];
  const declared = new Set(workspace.widgets.map((widget) => widget.storageNamespace));
  const seen = new Set<string>();
  const bytesPerNamespace = new Map<string, number>();
  for (const record of widgetData) {
    if (!declared.has(record.namespace)) throw new Error(`备份包含未声明的组件数据命名空间：${record.namespace}`);
    if (record.key.includes(record.namespace + ':')) throw new Error('组件数据的键不能包含命名空间前缀。');
    const identity = `${record.namespace}\u0000${record.key}`;
    if (seen.has(identity)) throw new Error('备份中的组件数据不能重复。');
    seen.add(identity);
    const bytes = payloadBytesOf(record.payload);
    const total = (bytesPerNamespace.get(record.namespace) ?? 0) + bytes;
    if (total > WIDGET_NAMESPACE_QUOTA_BYTES) {
      throw new Error(`组件数据超出单个组件配额（${WIDGET_NAMESPACE_QUOTA_BYTES} 字节）。`);
    }
    bytesPerNamespace.set(record.namespace, total);
    try { JSON.parse(record.payload); } catch { throw new Error('组件数据不是有效的 JSON。'); }
  }
  return widgetData;
}

function payloadBytesOf(payload: string): number {
  return new TextEncoder().encode(payload).byteLength;
}

export async function validateAssetImage(asset: WorkspaceBackup['assets'][number]): Promise<Blob> {
  const response = await fetch(asset.dataUrl);
  const blob = await response.blob();
  if (blob.type !== asset.mimeType || blob.size === 0 || blob.size > MAX_ASSET_BYTES) throw new Error('图片资源大小或类型不符合要求。');
  const bitmap = await createImageBitmap(blob);
  if (bitmap.width > 6000 || bitmap.height > 6000 || bitmap.width * bitmap.height > 24_000_000) {
    bitmap.close();
    throw new Error('图片像素尺寸过大，请选择 2400 万像素以内的图片。');
  }
  bitmap.close();
  return blob;
}

export function isGridColumns(value: number): value is GridColumns {
  return GRID_BREAKPOINTS.includes(value as GridColumns);
}

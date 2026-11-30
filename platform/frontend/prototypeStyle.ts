export type PrototypePlatform = 'mini-program' | 'desktop'
export interface PrototypeColors { primary: string; secondary: string; background: string }
export interface DesignReference { attachment: string; name?: string; note?: string }
export interface PrototypeStyle {
  platform: PrototypePlatform; preset: string; palette: string; colors?: PrototypeColors; references?: DesignReference[]
}
export const prototypePlatforms = { 'mini-program': '手机小程序', desktop: '企业 B/S' }
export const prototypePresets = {
  'mini-program': { services: '服务入口', workflow: '流程办理' },
  desktop: { admin: '运营后台', dashboard: '数据看板' }
}
export const prototypePalettes = {
  blue: '清爽蓝', green: '青竹绿', purple: '静雅紫', slate: '石板灰', navy: '商务蓝', indigo: '靛紫',
  teal: '湖水青', amber: '暖橙', graphite: '石墨灰', night: '深夜蓝', custom: '自定义配色', reference: '沿用参考配色'
}
export const paletteColors: Record<string, PrototypeColors> = {
  blue: { primary: '#2056C7', secondary: '#3B82AE', background: '#EDF3FA' },
  green: { primary: '#087656', secondary: '#0F766E', background: '#ECF6F1' },
  purple: { primary: '#6845B0', secondary: '#8B5BB5', background: '#F4EFFA' },
  slate: { primary: '#405670', secondary: '#25647C', background: '#EEF1F5' },
  navy: { primary: '#164080', secondary: '#246790', background: '#EDF2FA' },
  indigo: { primary: '#4635A9', secondary: '#5551C4', background: '#F0EFFC' },
  teal: { primary: '#006C70', secondary: '#147B59', background: '#EAF7F5' },
  amber: { primary: '#A54B12', secondary: '#9B5E19', background: '#FCF3E7' },
  graphite: { primary: '#2D394B', secondary: '#6C495C', background: '#F1F3F6' },
  night: { primary: '#8DB6FF', secondary: '#7BD9CC', background: '#111827' }
}

export const defaultPrototypeStyle = (platform: PrototypePlatform): PrototypeStyle => platform === 'mini-program'
  ? { platform, preset: 'services', palette: 'green' }
  : { platform, preset: 'admin', palette: 'blue' }

export function styleLabel(style: PrototypeStyle) {
  const presets: Record<string, string> = prototypePresets[style.platform]
  const palettes: Record<string, string> = prototypePalettes
  return `${prototypePlatforms[style.platform]} · ${presets[style.preset]} · ${palettes[style.palette]}`
}

import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

function parseHex(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '')
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean
  const value = Number.parseInt(full, 16)
  return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 }
}

/**
 * 十六进制颜色转 rgba 字符串，用于按 Agent 主题色生成辉光的多层
 * box-shadow（`growth-run-*` 荧光效果，design.md 无对应章节、系新增）。
 */
export function hexToRgba(hex: string, alpha: number): string {
  const { r, g, b } = parseHex(hex)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

/** 按比例 t（0..1，hexB 的权重）混合两个十六进制颜色，用于把辉光压深或提亮。 */
export function mixHex(hexA: string, hexB: string, t: number): string {
  const a = parseHex(hexA)
  const b = parseHex(hexB)
  const mix = (x: number, y: number) => Math.round(x + (y - x) * t)
  const toHex = (n: number) => n.toString(16).padStart(2, '0')
  return `#${toHex(mix(a.r, b.r))}${toHex(mix(a.g, b.g))}${toHex(mix(a.b, b.b))}`
}

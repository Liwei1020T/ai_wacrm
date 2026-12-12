import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * True while an input method (Chinese/Japanese/Korean IME) is composing: the
 * Enter that confirms the typed letters must not also send or submit.
 */
export function isComposing(e: { nativeEvent: KeyboardEvent }): boolean {
  return e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229
}

import { EventEmitter } from 'events'
import type { UiEvent } from '@shared/types'

class Bus extends EventEmitter {
  ui(event: UiEvent): void {
    this.emit('ui', event)
  }
  toast(level: 'info' | 'success' | 'warning' | 'error', message: string): void {
    this.ui({ type: 'toast', level, message })
  }
}

/** Process-wide event bus; src/main/index.ts forwards `ui` events to renderer windows. */
export const bus = new Bus()
bus.setMaxListeners(100)

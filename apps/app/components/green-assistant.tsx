'use client'

// The one seam between the green shell and the Asistan panel, which another part of the app owns
// (components/assistant-panel.tsx, lib/assistant/store.ts). The shell needs two things from it:
//
//   useAssistant(): { open: boolean; toggle(): void }    the store, from lib/assistant/store.ts
//   <AssistantPanel />                                   the panel, from components/assistant-panel.tsx
//
// The shell renders <AssistantPanel /> inside its dock (`.gs-dock`, see green.css): docked beside
// the page at ≥1200px, a sheet from the right below that. The panel fills the dock (100% height,
// a flex column) and does not position itself. The shell owns the "Asistan" button and the ⌘. /
// Ctrl+. shortcut, and closes the sheet on its scrim; the panel only renders its content and calls
// `toggle()` from its own close button.
//
export { useAssistant } from '@/lib/assistant/store'
export { AssistantPanel } from './assistant-panel'

/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_APP_SHELL_SW?: boolean
  readonly VITE_APP_COMMIT_HASH?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
